import { and, asc, count, desc, eq, ilike, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import type { DatabaseExecutor } from '../../infrastructure/database/db.js';
import {
  deliveryChallanLines,
  deliveryChallans,
  goodsReceiptLines,
  goodsReceipts,
  procurementRequisitions,
  procurementRfqs,
  projectMembers,
  projects,
  purchaseOrderDispatches,
  purchaseOrderLines,
  purchaseOrderRevisions,
  purchaseOrders,
  stockLedgerEntries,
  supplierReturnLines,
  supplierReturns,
  units,
  users,
  vendorContacts,
  vendors,
} from '../../infrastructure/database/schema/index.js';
import { administratorScope } from '../../core/security/administrator.js';

/** Single source of truth for purchase-order record scope. Reused by services, search and the approvals inbox. */
export const purchaseOrderAccess = (companyId: string, userId: string) =>
  and(
    eq(purchaseOrders.companyId, companyId),
    or(
      administratorScope(companyId, userId),
      eq(purchaseOrders.createdByUserId, userId),
      and(
        isNull(purchaseOrders.projectId),
        sql`exists (
          select 1 from user_role_assignments po_ura
          join roles po_role on po_role.id = po_ura.role_id
          join role_permissions po_rp on po_rp.role_id = po_role.id
          where po_ura.company_id = ${companyId}
            and po_ura.user_id = ${userId}
            and po_role.company_id = ${companyId}
            and po_role.is_active = true
            and po_ura.valid_from <= now()
            and (po_ura.valid_until is null or po_ura.valid_until > now())
            and po_rp.permission_code in (
              'procurement.purchase_order.manage',
              'procurement.purchase_order.approve',
              'procurement.purchase_order.issue'
            )
        )`,
      ),
      sql`exists (
        select 1 from ${projectMembers} pm
        where pm.project_id = ${purchaseOrders.projectId}
          and pm.user_id = ${userId}
      )`,
    ),
  );

export function createPurchaseOrderRepository(executor: DatabaseExecutor) {
  return {
    async allocatePoNumber(companyId: string, now: Date) {
      const periodKey = String(now.getUTCFullYear());
      const { documentCounters } = await import('../../infrastructure/database/schema/index.js');
      const [counter] = await executor
        .insert(documentCounters)
        .values({
          companyId,
          documentType: 'PO',
          periodKey,
          nextValue: 2,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [documentCounters.companyId, documentCounters.documentType, documentCounters.periodKey],
          set: { nextValue: sql`${documentCounters.nextValue} + 1`, updatedAt: now },
        })
        .returning({ allocated: sql<number>`${documentCounters.nextValue} - 1` });
      return `PO-${periodKey}-${String(counter!.allocated).padStart(4, '0')}`;
    },

    async allocateGrnNumber(companyId: string, now: Date) {
      const periodKey = String(now.getUTCFullYear());
      const { documentCounters } = await import('../../infrastructure/database/schema/index.js');
      const [counter] = await executor
        .insert(documentCounters)
        .values({
          companyId,
          documentType: 'GRN',
          periodKey,
          nextValue: 2,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [documentCounters.companyId, documentCounters.documentType, documentCounters.periodKey],
          set: { nextValue: sql`${documentCounters.nextValue} + 1`, updatedAt: now },
        })
        .returning({ allocated: sql<number>`${documentCounters.nextValue} - 1` });
      return `GRN-${periodKey}-${String(counter!.allocated).padStart(4, '0')}`;
    },

    async allocateRtvNumber(companyId: string, now: Date) {
      const periodKey = String(now.getUTCFullYear());
      const { documentCounters } = await import('../../infrastructure/database/schema/index.js');
      const [counter] = await executor
        .insert(documentCounters)
        .values({
          companyId,
          documentType: 'RTV',
          periodKey,
          nextValue: 2,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [documentCounters.companyId, documentCounters.documentType, documentCounters.periodKey],
          set: { nextValue: sql`${documentCounters.nextValue} + 1`, updatedAt: now },
        })
        .returning({ allocated: sql<number>`${documentCounters.nextValue} - 1` });
      return `RTV-${periodKey}-${String(counter!.allocated).padStart(5, '0')}`;
    },

    async list(
      companyId: string,
      userId: string,
      input: {
        search?: string;
        status?: string;
        vendorId?: string;
        projectId?: string;
        limit: number;
        offset: number;
        sort: 'poNumber' | 'title' | 'status' | 'grandTotal' | 'deliveryDueDate' | 'createdAt' | 'updatedAt';
        direction: 'asc' | 'desc';
      },
    ) {
      const filters = [purchaseOrderAccess(companyId, userId)];
      if (input.status) filters.push(eq(purchaseOrders.status, input.status as never));
      if (input.vendorId) filters.push(eq(purchaseOrders.vendorId, input.vendorId));
      if (input.projectId) filters.push(eq(purchaseOrders.projectId, input.projectId));
      if (input.search) {
        filters.push(
          or(
            ilike(purchaseOrders.poNumber, `%${input.search}%`),
            ilike(purchaseOrders.title, `%${input.search}%`),
            ilike(vendors.displayName, `%${input.search}%`),
            ilike(vendors.code, `%${input.search}%`),
          )!,
        );
      }

      const sortColumn = {
        poNumber: purchaseOrders.poNumber,
        title: purchaseOrders.title,
        status: purchaseOrders.status,
        grandTotal: purchaseOrders.grandTotal,
        deliveryDueDate: purchaseOrders.deliveryDueDate,
        createdAt: purchaseOrders.createdAt,
        updatedAt: purchaseOrders.updatedAt,
      }[input.sort];
      const order = input.direction === 'asc' ? asc(sortColumn) : desc(sortColumn);

      const [totalResult] = await executor
        .select({ value: count() })
        .from(purchaseOrders)
        .innerJoin(vendors, eq(vendors.id, purchaseOrders.vendorId))
        .where(and(...filters));

      const items = await executor
        .select({
          id: purchaseOrders.id,
          poNumber: purchaseOrders.poNumber,
          title: purchaseOrders.title,
          status: purchaseOrders.status,
          currency: purchaseOrders.currency,
          subtotal: purchaseOrders.subtotal,
          taxAmount: purchaseOrders.taxAmount,
          grandTotal: purchaseOrders.grandTotal,
          currentRevisionNumber: purchaseOrders.currentRevisionNumber,
          deliveryDueDate: purchaseOrders.deliveryDueDate,
          deliveryLocation: purchaseOrders.deliveryLocation,
          projectId: purchaseOrders.projectId,
          projectNumber: projects.projectNumber,
          projectTitle: projects.title,
          vendorId: purchaseOrders.vendorId,
          vendorName: vendors.displayName,
          vendorCode: vendors.code,
          rowVersion: purchaseOrders.rowVersion,
          createdAt: purchaseOrders.createdAt,
          updatedAt: purchaseOrders.updatedAt,
        })
        .from(purchaseOrders)
        .leftJoin(projects, eq(projects.id, purchaseOrders.projectId))
        .innerJoin(vendors, eq(vendors.id, purchaseOrders.vendorId))
        .where(and(...filters))
        .orderBy(order)
        .limit(input.limit)
        .offset(input.offset);

      return {
        items,
        total: totalResult?.value ?? 0,
      };
    },

    async getById(companyId: string, userId: string, poId: string) {
      const [po] = await executor
        .select({
          id: purchaseOrders.id,
          companyId: purchaseOrders.companyId,
          projectId: purchaseOrders.projectId,
          projectNumber: projects.projectNumber,
          projectTitle: projects.title,
          vendorId: purchaseOrders.vendorId,
          vendorName: vendors.displayName,
          vendorCode: vendors.code,
          vendorGstin: vendors.gstin,
          vendorAddress: sql<string | null>`nullif(concat_ws(', ', ${vendors.addressLine1}, ${vendors.addressLine2}, ${vendors.city}, ${vendors.state}), '')`,
          requisitionId: purchaseOrders.requisitionId,
          requisitionNumber: procurementRequisitions.requisitionNumber,
          quotationRevisionId: procurementRequisitions.quotationRevisionId,
          rfqId: procurementRfqs.id,
          rfqNumber: procurementRfqs.rfqNumber,
          poNumber: purchaseOrders.poNumber,
          title: purchaseOrders.title,
          status: purchaseOrders.status,
          currency: purchaseOrders.currency,
          paymentTerms: purchaseOrders.paymentTerms,
          deliveryTerms: purchaseOrders.deliveryTerms,
          deliveryLocation: purchaseOrders.deliveryLocation,
          deliveryDueDate: purchaseOrders.deliveryDueDate,
          billingAddress: purchaseOrders.billingAddress,
          shippingAddress: purchaseOrders.shippingAddress,
          notes: purchaseOrders.notes,
          currentRevisionNumber: purchaseOrders.currentRevisionNumber,
          subtotal: purchaseOrders.subtotal,
          taxAmount: purchaseOrders.taxAmount,
          grandTotal: purchaseOrders.grandTotal,
          createdByUserId: purchaseOrders.createdByUserId,
          createdByName: users.name,
          shortClosedAt: purchaseOrders.shortClosedAt,
          shortClosedByUserId: purchaseOrders.shortClosedByUserId,
          shortCloseReason: purchaseOrders.shortCloseReason,
          rowVersion: purchaseOrders.rowVersion,
          createdAt: purchaseOrders.createdAt,
          updatedAt: purchaseOrders.updatedAt,
        })
        .from(purchaseOrders)
        .leftJoin(projects, eq(projects.id, purchaseOrders.projectId))
        .innerJoin(vendors, eq(vendors.id, purchaseOrders.vendorId))
        .innerJoin(users, eq(users.id, purchaseOrders.createdByUserId))
        .leftJoin(procurementRequisitions, eq(procurementRequisitions.id, purchaseOrders.requisitionId))
        .leftJoin(procurementRfqs, eq(procurementRfqs.requisitionId, procurementRequisitions.id))
        .where(and(eq(purchaseOrders.id, poId), purchaseOrderAccess(companyId, userId)));

      return po ?? null;
    },

    async getRevisions(companyId: string, poId: string) {
      return executor
        .select({
          id: purchaseOrderRevisions.id,
          revisionNumber: purchaseOrderRevisions.revisionNumber,
          status: purchaseOrderRevisions.status,
          subtotal: purchaseOrderRevisions.subtotal,
          taxAmount: purchaseOrderRevisions.taxAmount,
          grandTotal: purchaseOrderRevisions.grandTotal,
          changeReason: purchaseOrderRevisions.changeReason,
          preparedByUserId: purchaseOrderRevisions.preparedByUserId,
          preparedByName: users.name,
          submittedAt: purchaseOrderRevisions.submittedAt,
          approvedByUserId: purchaseOrderRevisions.approvedByUserId,
          approvedByName: sql<string | null>`(select ${users.name} from ${users} where ${users.id} = ${purchaseOrderRevisions.approvedByUserId})`,
          approvedAt: purchaseOrderRevisions.approvedAt,
          approvalNotes: purchaseOrderRevisions.approvalNotes,
          issuedAt: purchaseOrderRevisions.issuedAt,
          issuedPdfStorageId: purchaseOrderRevisions.issuedPdfStorageId,
          issuedPdfChecksum: purchaseOrderRevisions.issuedPdfChecksum,
          rowVersion: purchaseOrderRevisions.rowVersion,
          createdAt: purchaseOrderRevisions.createdAt,
          updatedAt: purchaseOrderRevisions.updatedAt,
        })
        .from(purchaseOrderRevisions)
        .innerJoin(users, eq(users.id, purchaseOrderRevisions.preparedByUserId))
        .where(and(eq(purchaseOrderRevisions.companyId, companyId), eq(purchaseOrderRevisions.purchaseOrderId, poId)))
        .orderBy(desc(purchaseOrderRevisions.revisionNumber));
    },

    async getLinesForRevision(companyId: string, revisionId: string) {
      return executor
        .select({
          id: purchaseOrderLines.id,
          purchaseOrderId: purchaseOrderLines.purchaseOrderId,
          revisionId: purchaseOrderLines.revisionId,
          lineNumber: purchaseOrderLines.lineNumber,
          itemId: purchaseOrderLines.itemId,
          brandOfferingId: purchaseOrderLines.brandOfferingId,
          quotationLineId: purchaseOrderLines.quotationLineId,
          variationLineId: purchaseOrderLines.variationLineId,
          srrId: purchaseOrderLines.srrId,
          itemCode: purchaseOrderLines.itemCodeSnapshot,
          itemName: purchaseOrderLines.itemNameSnapshot,
          specification: purchaseOrderLines.specificationSnapshot,
          brandOffered: purchaseOrderLines.brandOffered,
          model: purchaseOrderLines.modelSnapshot,
          unitId: purchaseOrderLines.unitId,
          unitSymbol: purchaseOrderLines.unitSymbolSnapshot,
          quantity: purchaseOrderLines.quantity,
          projectAllocationQty: purchaseOrderLines.projectAllocationQty,
          storeReplenishmentQty: purchaseOrderLines.storeReplenishmentQty,
          allocatedReceivedQty: purchaseOrderLines.allocatedReceivedQty,
          storeReceivedQty: purchaseOrderLines.storeReceivedQty,
          destinationType: purchaseOrderLines.destinationType,
          unitRate: purchaseOrderLines.unitRate,
          taxPercent: purchaseOrderLines.taxPercent,
          taxAmount: purchaseOrderLines.taxAmount,
          lineTotal: purchaseOrderLines.lineTotal,
          receivedQuantity: purchaseOrderLines.receivedQuantity,
          acceptedQuantity: purchaseOrderLines.acceptedQuantity,
          rejectedQuantity: purchaseOrderLines.rejectedQuantity,
          shortClosedQuantity: purchaseOrderLines.shortClosedQuantity,
          requisitionLineId: purchaseOrderLines.requisitionLineId,
          createdAt: purchaseOrderLines.createdAt,
        })
        .from(purchaseOrderLines)
        .where(and(eq(purchaseOrderLines.companyId, companyId), eq(purchaseOrderLines.revisionId, revisionId)))
        .orderBy(asc(purchaseOrderLines.lineNumber));
    },

    async getGoodsReceiptsForPo(companyId: string, poId: string) {
      const receipts = await executor
        .select({
          id: goodsReceipts.id,
          grnNumber: goodsReceipts.grnNumber,
          vendorChallanNumber: goodsReceipts.vendorChallanNumber,
          vendorChallanDate: goodsReceipts.vendorChallanDate,
          receivedAt: goodsReceipts.receivedAt,
          receivedByUserId: goodsReceipts.receivedByUserId,
          receivedByName: users.name,
          status: goodsReceipts.status,
          deliveryLocation: goodsReceipts.deliveryLocation,
          vehicleNumber: goodsReceipts.vehicleNumber,
          transporterName: goodsReceipts.transporterName,
          notes: goodsReceipts.notes,
          rowVersion: goodsReceipts.rowVersion,
          createdAt: goodsReceipts.createdAt,
        })
        .from(goodsReceipts)
        .innerJoin(users, eq(users.id, goodsReceipts.receivedByUserId))
        .where(and(eq(goodsReceipts.companyId, companyId), eq(goodsReceipts.purchaseOrderId, poId)))
        .orderBy(desc(goodsReceipts.createdAt));

      if (receipts.length === 0) return [];

      const receiptIds = receipts.map((r) => r.id);
      const lines = await executor
        .select({
          id: goodsReceiptLines.id,
          goodsReceiptId: goodsReceiptLines.goodsReceiptId,
          purchaseOrderLineId: goodsReceiptLines.purchaseOrderLineId,
          lineNumber: goodsReceiptLines.lineNumber,
          deliveredQuantity: goodsReceiptLines.deliveredQuantity,
          acceptedQuantity: goodsReceiptLines.acceptedQuantity,
          rejectedQuantity: goodsReceiptLines.rejectedQuantity,
          rejectionReason: goodsReceiptLines.rejectionReason,
          inspectionNotes: goodsReceiptLines.inspectionNotes,
          inspectedByUserId: goodsReceiptLines.inspectedByUserId,
          inspectedAt: goodsReceiptLines.inspectedAt,
          excessQuantity: goodsReceiptLines.excessQuantity,
          excessApprovalReason: goodsReceiptLines.excessApprovalReason,
          excessApprovedByUserId: goodsReceiptLines.excessApprovedByUserId,
        })
        .from(goodsReceiptLines)
        .where(and(eq(goodsReceiptLines.companyId, companyId), inArray(goodsReceiptLines.goodsReceiptId, receiptIds)))
        .orderBy(asc(goodsReceiptLines.lineNumber));

      const grnLineIds = lines.map((l) => l.id);
      const postedGrnLineIds = new Set<string>();
      if (grnLineIds.length > 0) {
        const postedRows = await executor
          .select({ sourceId: stockLedgerEntries.sourceId })
          .from(stockLedgerEntries)
          .where(
            and(
              eq(stockLedgerEntries.companyId, companyId),
              eq(stockLedgerEntries.sourceType, 'goods_receipt_line'),
              inArray(stockLedgerEntries.sourceId, grnLineIds),
            ),
          );
        postedRows.forEach((p) => postedGrnLineIds.add(p.sourceId));
      }

      const linkedDcs = await executor
        .select({
          id: deliveryChallans.id,
          dcNumber: deliveryChallans.dcNumber,
          goodsReceiptId: deliveryChallans.goodsReceiptId,
        })
        .from(deliveryChallans)
        .where(
          and(
            eq(deliveryChallans.companyId, companyId),
            inArray(deliveryChallans.goodsReceiptId, receiptIds),
            ne(deliveryChallans.status, 'cancelled'),
          ),
        );
      const linkedDcMap = new Map(
        linkedDcs
          .filter((d) => Boolean(d.goodsReceiptId))
          .map((d) => [d.goodsReceiptId!, { id: d.id, dcNumber: d.dcNumber }]),
      );

      return receipts.map((r) => {
        const rLines = lines.filter((l) => l.goodsReceiptId === r.id);
        const linked = linkedDcMap.get(r.id);
        return {
          ...r,
          isPostedToInventory: rLines.some((l) => postedGrnLineIds.has(l.id)),
          linkedDcId: linked?.id ?? null,
          linkedDcNumber: linked?.dcNumber ?? null,
          lines: rLines,
        };
      });
    },

    async getDirectDeliveryChallansForPo(companyId: string, poId: string) {
      const headers = await executor
        .select({
          id: deliveryChallans.id,
          dcNumber: deliveryChallans.dcNumber,
          sourceType: deliveryChallans.sourceType,
          purchaseOrderId: deliveryChallans.purchaseOrderId,
          goodsReceiptId: deliveryChallans.goodsReceiptId,
          vendorChallanNumber: deliveryChallans.vendorChallanNumber,
          projectId: deliveryChallans.projectId,
          status: deliveryChallans.status,
          dispatchedByUserId: deliveryChallans.dispatchedByUserId,
          dispatchedByName: users.name,
          dispatchedAt: deliveryChallans.dispatchedAt,
          transporterName: deliveryChallans.transporterName,
          vehicleNumber: deliveryChallans.vehicleNumber,
          receiverName: deliveryChallans.receiverName,
          hasPdf: sql<boolean>`${deliveryChallans.pdfStorageName} is not null`,
          hasPodPhoto: sql<boolean>`${deliveryChallans.podPhotoStorageName} is not null`,
          verifiedAt: deliveryChallans.verifiedAt,
          verificationNotes: deliveryChallans.verificationNotes,
          rowVersion: deliveryChallans.rowVersion,
          createdAt: deliveryChallans.createdAt,
        })
        .from(deliveryChallans)
        .innerJoin(users, eq(users.id, deliveryChallans.dispatchedByUserId))
        .where(
          and(
            eq(deliveryChallans.companyId, companyId),
            eq(deliveryChallans.purchaseOrderId, poId),
            eq(deliveryChallans.sourceType, 'po_direct'),
          ),
        )
        .orderBy(desc(deliveryChallans.createdAt));

      if (headers.length === 0) return [];
      const dcIds = headers.map((h) => h.id);
      const dcLines = await executor
        .select({
          id: deliveryChallanLines.id,
          dcId: deliveryChallanLines.dcId,
          purchaseOrderLineId: deliveryChallanLines.purchaseOrderLineId,
          lineNumber: deliveryChallanLines.lineNumber,
          itemId: deliveryChallanLines.itemId,
          itemCode: purchaseOrderLines.itemCodeSnapshot,
          itemName: purchaseOrderLines.itemNameSnapshot,
          unitSymbol: sql<string>`coalesce(${purchaseOrderLines.unitSymbolSnapshot}, ${units.symbol})`,
          dispatchedQty: deliveryChallanLines.dispatchedQty,
          verifiedReceivedQty: deliveryChallanLines.verifiedReceivedQty,
          damagedOrShortQty: deliveryChallanLines.damagedOrShortQty,
        })
        .from(deliveryChallanLines)
        .leftJoin(purchaseOrderLines, eq(purchaseOrderLines.id, deliveryChallanLines.purchaseOrderLineId))
        .leftJoin(units, eq(units.id, purchaseOrderLines.unitId))
        .where(
          and(
            eq(deliveryChallanLines.companyId, companyId),
            inArray(deliveryChallanLines.dcId, dcIds),
          ),
        )
        .orderBy(asc(deliveryChallanLines.lineNumber));

      return headers.map((h) => ({
        ...h,
        lines: dcLines.filter((l) => l.dcId === h.id),
      }));
    },

    async getPrimaryVendorContact(companyId: string, vendorId: string) {
      const [contact] = await executor
        .select({
          name: vendorContacts.name,
          email: vendorContacts.email,
          phone: vendorContacts.phone,
        })
        .from(vendorContacts)
        .where(and(eq(vendorContacts.companyId, companyId), eq(vendorContacts.vendorId, vendorId)))
        .orderBy(desc(vendorContacts.isPrimary), asc(vendorContacts.createdAt))
        .limit(1);
      return contact ?? null;
    },

    async getDispatchesForPo(companyId: string, poId: string) {
      return executor
        .select({
          id: purchaseOrderDispatches.id,
          purchaseOrderId: purchaseOrderDispatches.purchaseOrderId,
          revisionId: purchaseOrderDispatches.revisionId,
          channel: purchaseOrderDispatches.channel,
          recipientName: purchaseOrderDispatches.recipientName,
          recipientContact: purchaseOrderDispatches.recipientContact,
          status: purchaseOrderDispatches.status,
          providerMessageId: purchaseOrderDispatches.providerMessageId,
          sentByUserId: purchaseOrderDispatches.sentByUserId,
          sentByName: users.name,
          sentAt: purchaseOrderDispatches.sentAt,
          errorMessage: purchaseOrderDispatches.errorMessage,
          createdAt: purchaseOrderDispatches.createdAt,
        })
        .from(purchaseOrderDispatches)
        .innerJoin(users, eq(users.id, purchaseOrderDispatches.sentByUserId))
        .where(and(eq(purchaseOrderDispatches.companyId, companyId), eq(purchaseOrderDispatches.purchaseOrderId, poId)))
        .orderBy(desc(purchaseOrderDispatches.createdAt));
    },

    async getSupplierReturnsForPo(companyId: string, poId: string) {
      const returns = await executor
        .select({
          id: supplierReturns.id,
          rtvNumber: supplierReturns.rtvNumber,
          purchaseOrderId: supplierReturns.purchaseOrderId,
          goodsReceiptId: supplierReturns.goodsReceiptId,
          grnNumber: goodsReceipts.grnNumber,
          vendorId: supplierReturns.vendorId,
          projectId: supplierReturns.projectId,
          status: supplierReturns.status,
          resolutionType: supplierReturns.resolutionType,
          transporterName: supplierReturns.transporterName,
          vehicleNumber: supplierReturns.vehicleNumber,
          dispatchDate: supplierReturns.dispatchDate,
          reason: supplierReturns.reason,
          creditNoteReference: supplierReturns.creditNoteReference,
          settledAt: supplierReturns.settledAt,
          hasPdf: sql<boolean>`${supplierReturns.pdfStorageName} is not null`,
          createdByUserId: supplierReturns.createdByUserId,
          createdByName: users.name,
          rowVersion: supplierReturns.rowVersion,
          createdAt: supplierReturns.createdAt,
          updatedAt: supplierReturns.updatedAt,
        })
        .from(supplierReturns)
        .innerJoin(goodsReceipts, eq(goodsReceipts.id, supplierReturns.goodsReceiptId))
        .innerJoin(users, eq(users.id, supplierReturns.createdByUserId))
        .where(and(eq(supplierReturns.companyId, companyId), eq(supplierReturns.purchaseOrderId, poId)))
        .orderBy(desc(supplierReturns.createdAt));

      if (returns.length === 0) return [];
      const rtvIds = returns.map((r) => r.id);
      const rtvLines = await executor
        .select({
          id: supplierReturnLines.id,
          supplierReturnId: supplierReturnLines.supplierReturnId,
          goodsReceiptLineId: supplierReturnLines.goodsReceiptLineId,
          purchaseOrderLineId: supplierReturnLines.purchaseOrderLineId,
          itemId: supplierReturnLines.itemId,
          brandOfferingId: supplierReturnLines.brandOfferingId,
          itemCode: purchaseOrderLines.itemCodeSnapshot,
          itemName: purchaseOrderLines.itemNameSnapshot,
          brandOffered: purchaseOrderLines.brandOffered,
          unitSymbol: purchaseOrderLines.unitSymbolSnapshot,
          returnQuantity: supplierReturnLines.returnQuantity,
          replacementReceivedQuantity: supplierReturnLines.replacementReceivedQuantity,
          remarks: supplierReturnLines.remarks,
        })
        .from(supplierReturnLines)
        .innerJoin(purchaseOrderLines, eq(purchaseOrderLines.id, supplierReturnLines.purchaseOrderLineId))
        .where(and(eq(supplierReturnLines.companyId, companyId), inArray(supplierReturnLines.supplierReturnId, rtvIds)));

      return returns.map((ret) => ({
        ...ret,
        lines: rtvLines.filter((l) => l.supplierReturnId === ret.id),
      }));
    },
  };
}
