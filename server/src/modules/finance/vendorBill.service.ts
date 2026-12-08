import { Decimal } from 'decimal.js';
import { AppError, ConflictError, NotFoundError } from '../../core/errors/appError.js';
import { relocateUploadedFileIfPresent } from '../../infrastructure/storage/folderResolver.js';
import { removePrivateFile, resolvePrivateFile } from '../../infrastructure/storage/localFileStorage.js';
import type { AuthenticatedPrincipal } from '../auth/auth.types.js';
import { assertAdminDualApprovalInTx } from '../platform/dualApproval.service.js';
import { FinanceRepository } from './finance.repository.js';
import {
  approveVendorBillSchema,
  createVendorBillSchema,
  createVendorPaymentSchema,
  listVendorBillsQuerySchema,
  versionGuardSchema,
} from './finance.schemas.js';
import {
  assertFinancePermission,
  assertFinanceProjectScope,
  assertNonSelfApproval,
  hasCompanyFinanceVisibility,
  resolveAllowedProjectIds,
} from './financeScope.js';
import type { UploadedProof } from './receipt.service.js';

export class VendorBillService {
  constructor(private readonly repo: FinanceRepository) {}

  async listVendorBills(principal: AuthenticatedPrincipal, rawQuery: unknown) {
    assertFinancePermission(principal, 'finance.vendor_bill.read');
    const query = listVendorBillsQuerySchema.parse(rawQuery);
    if (query.projectId) {
      await assertFinanceProjectScope(this.repo, principal, query.projectId);
    }
    const allowedProjectIds = await resolveAllowedProjectIds(this.repo, principal);
    const res = await this.repo.listVendorBills(principal.companyId, {
      projectId: query.projectId,
      vendorId: query.vendorId,
      purchaseOrderId: query.purchaseOrderId,
      status: query.status,
      matchStatus: query.matchStatus,
      search: query.search,
      allowedProjectIds,
      limit: query.pageSize,
      offset: (query.page - 1) * query.pageSize,
      sort: query.sort,
      direction: query.direction,
    });
    return {
      items: res.items,
      total: res.total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async getVendorBill(principal: AuthenticatedPrincipal, vendorBillId: string) {
    assertFinancePermission(principal, 'finance.vendor_bill.read');
    const detail = await this.repo.findVendorBillDetail(principal.companyId, vendorBillId);
    if (!detail) throw new NotFoundError('Vendor bill not found.');
    if (detail.bill.projectId) {
      await assertFinanceProjectScope(this.repo, principal, detail.bill.projectId);
    } else if (!hasCompanyFinanceVisibility(principal)) {
      throw new AppError('FORBIDDEN', 'Forbidden: no access to non-project vendor bill.', 403);
    }
    return {
      ...detail.bill,
      vendorName: detail.vendorName,
      vendorCode: detail.vendorCode,
      poNumber: detail.poNumber,
      projectNumber: detail.projectNumber,
      projectTitle: detail.projectTitle,
      attachmentStorageName: undefined,
      hasAttachment: Boolean(detail.bill.attachmentStorageName),
      lines: detail.lines,
      payments: detail.payments,
    };
  }

  async getPoMatchingPreview(principal: AuthenticatedPrincipal, purchaseOrderId: string) {
    assertFinancePermission(principal, 'finance.vendor_bill.read');
    const poData = await this.repo.findPurchaseOrderWithLinesForMatch(
      principal.companyId,
      purchaseOrderId,
    );
    if (!poData) throw new NotFoundError('Purchase order not found.');
    if (poData.po.projectId) {
      await assertFinanceProjectScope(this.repo, principal, poData.po.projectId);
    } else if (!hasCompanyFinanceVisibility(principal)) {
      throw new AppError('FORBIDDEN', 'Forbidden: no access to purchase order.', 403);
    }

    const acceptedByPoLine = new Map<string, Decimal>();
    for (const g of poData.grnRows) {
      acceptedByPoLine.set(
        g.purchaseOrderLineId,
        (acceptedByPoLine.get(g.purchaseOrderLineId) ?? new Decimal(0)).plus(g.acceptedQuantity),
      );
    }

    const billedByPoLine = new Map<string, Decimal>();
    for (const b of poData.priorBilledRows) {
      billedByPoLine.set(
        b.purchaseOrderLineId,
        (billedByPoLine.get(b.purchaseOrderLineId) ?? new Decimal(0)).plus(b.billedQuantity),
      );
    }

    const latestRevId = poData.poLines[0]?.revisionId;
    const currentLines = latestRevId
      ? poData.poLines.filter((l) => l.revisionId === latestRevId)
      : poData.poLines;

    return {
      purchaseOrder: {
        id: poData.po.id,
        poNumber: poData.po.poNumber,
        vendorId: poData.po.vendorId,
        projectId: poData.po.projectId,
        status: poData.po.status,
      },
      lines: currentLines.map((line) => {
        const cumulativeAccepted = acceptedByPoLine.get(line.id) ?? new Decimal(line.acceptedQuantity);
        const priorBilled = billedByPoLine.get(line.id) ?? new Decimal(0);
        const unbilledAccepted = Decimal.max(0, cumulativeAccepted.minus(priorBilled));
        return {
          purchaseOrderLineId: line.id,
          lineNumber: line.lineNumber,
          itemId: line.itemId,
          itemCode: line.itemCodeSnapshot,
          itemName: line.itemNameSnapshot,
          unitSymbol: line.unitSymbolSnapshot,
          orderedQty: line.quantity,
          poUnitRate: line.unitRate,
          taxPercent: line.taxPercent,
          acceptedGrnQty: cumulativeAccepted.toFixed(4),
          priorBilledQty: priorBilled.toFixed(4),
          unbilledAcceptedQty: unbilledAccepted.toFixed(4),
        };
      }),
    };
  }

  async createVendorBill(
    principal: AuthenticatedPrincipal,
    payload: unknown,
    attachment?: UploadedProof,
    requestId = 'vb-create',
  ) {
    assertFinancePermission(principal, 'finance.vendor_bill.manage');
    const parsed = createVendorBillSchema.parse(payload);
    if (parsed.dueDate < parsed.billDate) {
      throw new AppError('VALIDATION_ERROR', 'Due date cannot precede bill date.', 422);
    }

    const poData = await this.repo.findPurchaseOrderWithLinesForMatch(
      principal.companyId,
      parsed.purchaseOrderId,
    );
    if (!poData) throw new NotFoundError('Purchase order not found.');

    const { po, poLines, grnRows, priorBilledRows } = poData;
    if (po.projectId) {
      await assertFinanceProjectScope(this.repo, principal, po.projectId);
    } else if (!hasCompanyFinanceVisibility(principal)) {
      throw new AppError('FORBIDDEN', 'Forbidden: no access to purchase order.', 403);
    }

    if (po.status === 'draft' || po.status === 'pending_approval' || po.status === 'cancelled') {
      throw new ConflictError(`Cannot record vendor bill for purchase order in status ${po.status}.`);
    }

    const poLineMap = new Map(poLines.map((l) => [l.id, l]));
    const grnLineMap = new Map(grnRows.map((g) => [g.grnLineId, g]));

    const acceptedByPoLine = new Map<string, Decimal>();
    for (const g of grnRows) {
      acceptedByPoLine.set(
        g.purchaseOrderLineId,
        (acceptedByPoLine.get(g.purchaseOrderLineId) ?? new Decimal(0)).plus(g.acceptedQuantity),
      );
    }

    const billedByPoLine = new Map<string, Decimal>();
    for (const b of priorBilledRows) {
      billedByPoLine.set(
        b.purchaseOrderLineId,
        (billedByPoLine.get(b.purchaseOrderLineId) ?? new Decimal(0)).plus(b.billedQuantity),
      );
    }

    let hasVariance = false;
    const varianceReasons: string[] = [];

    const billLinesToInsert = parsed.lines.map((inputLine) => {
      const poLine = poLineMap.get(inputLine.purchaseOrderLineId);
      if (!poLine) {
        throw new NotFoundError(`PO line ${inputLine.purchaseOrderLineId} not found on this PO.`);
      }
      if (inputLine.goodsReceiptLineId) {
        const grnLine = grnLineMap.get(inputLine.goodsReceiptLineId);
        if (!grnLine || grnLine.purchaseOrderLineId !== poLine.id) {
          throw new AppError(
            'INVALID_GRN_LINE',
            'Provided GRN line does not match the PO line or is not inspected.',
            422,
          );
        }
      }

      const billedQty = new Decimal(inputLine.billedQuantity).toDecimalPlaces(4, Decimal.ROUND_HALF_UP);
      const billedRate = new Decimal(inputLine.billedUnitRate).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      const poRate = new Decimal(poLine.unitRate).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      const cumulativeAccepted = acceptedByPoLine.get(poLine.id) ?? new Decimal(poLine.acceptedQuantity);
      const priorBilled = billedByPoLine.get(poLine.id) ?? new Decimal(0);
      const unbilledAccepted = Decimal.max(0, cumulativeAccepted.minus(priorBilled));

      // Accumulate within the same payload if same PO line appears across GRNs
      billedByPoLine.set(poLine.id, priorBilled.plus(billedQty));

      if (billedQty.gt(unbilledAccepted)) {
        hasVariance = true;
        varianceReasons.push(
          `${poLine.itemCodeSnapshot}: billed qty ${billedQty.toFixed(4)} exceeds unbilled accepted GRN qty ${unbilledAccepted.toFixed(4)}`,
        );
      }
      if (billedRate.gt(poRate)) {
        hasVariance = true;
        varianceReasons.push(
          `${poLine.itemCodeSnapshot}: billed rate ${billedRate.toFixed(2)} exceeds PO rate ${poRate.toFixed(2)}`,
        );
      }

      const taxPct = new Decimal(inputLine.taxPercent);
      const base = billedQty.mul(billedRate).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      const lineTax = base.mul(taxPct).div(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      const lineTotal = base.plus(lineTax).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

      return {
        companyId: principal.companyId,
        purchaseOrderLineId: poLine.id,
        goodsReceiptLineId: inputLine.goodsReceiptLineId ?? null,
        itemId: poLine.itemId,
        descriptionSnapshot: `${poLine.itemCodeSnapshot} — ${poLine.itemNameSnapshot}`,
        billedQuantity: billedQty.toFixed(4),
        billedUnitRate: billedRate.toFixed(2),
        poUnitRate: poRate.toFixed(2),
        acceptedGrnQuantity: cumulativeAccepted.toFixed(4),
        taxPercent: taxPct.toFixed(2),
        taxAmount: lineTax.toFixed(2),
        lineTotal: lineTotal.toFixed(2),
        _base: base,
        _tax: lineTax,
      };
    });

    const subtotal = billLinesToInsert.reduce((s, l) => s.plus(l._base), new Decimal(0));
    const taxTotal = billLinesToInsert.reduce((s, l) => s.plus(l._tax), new Decimal(0));
    const deduction = new Decimal(parsed.deductionAmount).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    const grandTotal = subtotal.plus(taxTotal).minus(deduction).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

    if (grandTotal.lt(0)) {
      throw new AppError(
        'VALIDATION_ERROR',
        'Vendor bill grand total cannot be negative after deductions.',
        422,
      );
    }

    const matchStatus = hasVariance ? 'variance_flagged' : 'matched';
    const combinedVarianceNotes = parsed.varianceNotes?.trim()
      ? parsed.varianceNotes.trim()
      : varianceReasons.length > 0
        ? varianceReasons.join('; ')
        : null;

    const relocatedAttachmentName = attachment?.storageName
      ? await relocateUploadedFileIfPresent(attachment.storageName, {
          entityName: po.title || po.poNumber || 'Finance',
          subfolder: 'finance',
        })
      : null;

    try {
      return await this.repo.withTransaction(async (tx) => {
      const billEntryNumber = await this.repo.allocateDocumentNumber(
        principal.companyId,
        'VENDOR_BILL',
        'FS-VB',
        6,
        tx,
      );

      let created;
      try {
        created = await this.repo.createVendorBill(
          {
            billEntryNumber,
            companyId: principal.companyId,
            projectId: po.projectId ?? null,
            vendorId: po.vendorId,
            purchaseOrderId: po.id,
            vendorInvoiceNumber: parsed.vendorInvoiceNumber.trim(),
            billDate: parsed.billDate,
            dueDate: parsed.dueDate,
            status: 'pending_approval',
            subtotal: subtotal.toFixed(2),
            taxAmount: taxTotal.toFixed(2),
            deductionAmount: deduction.toFixed(2),
            grandTotal: grandTotal.toFixed(2),
            amountPaid: '0.00',
            balanceDue: grandTotal.toFixed(2),
            matchStatus,
            varianceNotes: combinedVarianceNotes,
            attachmentStorageName: relocatedAttachmentName,
            attachmentChecksumSha256: attachment?.checksumSha256 ?? null,
            attachmentMimeType: attachment?.mimeType ?? null,
            attachmentOriginalName: attachment?.originalName ?? null,
            createdByUserId: principal.userId,
          },
          billLinesToInsert.map(({ _base: _b, _tax: _t, ...line }) => line),
          tx,
        );
      } catch (err: any) {
        if (err?.code === '23505') {
          throw new ConflictError(
            `Duplicate vendor invoice number '${parsed.vendorInvoiceNumber}' for this vendor.`,
          );
        }
        throw err;
      }

      await this.repo.appendAuditEvent(
        {
          companyId: principal.companyId,
          actorUserId: principal.userId,
          action: 'finance.vendor_bill_created',
          targetType: 'vendor_bill',
          targetId: created.bill.id,
          requestId,
          metadata: {
            billEntryNumber,
            vendorInvoiceNumber: parsed.vendorInvoiceNumber,
            purchaseOrderId: po.id,
            matchStatus,
            grandTotal: created.bill.grandTotal,
          },
        },
        tx,
      );

      return created;
      });
    } catch (error) {
      if (relocatedAttachmentName) await removePrivateFile(relocatedAttachmentName).catch(() => {});
      throw error;
    }
  }

  async approveVendorBill(
    principal: AuthenticatedPrincipal,
    vendorBillId: string,
    payload: unknown = {},
    requestId = 'vb-approve',
  ) {
    assertFinancePermission(principal, 'finance.vendor_bill.approve');
    const parsed = approveVendorBillSchema.parse(payload ?? {});

    return this.repo.withTransaction(async (tx) => {
      const locked = await this.repo.findVendorBillById(principal.companyId, vendorBillId, tx, true);
      if (!locked) throw new NotFoundError('Vendor bill not found.');
      if (locked.projectId) {
        await assertFinanceProjectScope(this.repo, principal, locked.projectId, tx);
      } else if (!hasCompanyFinanceVisibility(principal)) {
        throw new AppError('FORBIDDEN', 'Forbidden: no access to vendor bill.', 403);
      }

      if (locked.status !== 'draft' && locked.status !== 'pending_approval') {
        throw new ConflictError(`Vendor bill ${locked.billEntryNumber} is already ${locked.status}.`);
      }
      if (parsed.expectedVersion !== undefined && parsed.expectedVersion !== locked.rowVersion) {
        throw new ConflictError('Vendor bill was updated concurrently. Reload and retry.');
      }

      const { administratorOverride } = assertNonSelfApproval(
        principal,
        locked.createdByUserId,
        'approve',
      );

      const finalVarianceNotes = parsed.varianceNotes?.trim() || locked.varianceNotes?.trim() || null;
      if (
        locked.matchStatus === 'variance_flagged' &&
        (!finalVarianceNotes || finalVarianceNotes.length < 5)
      ) {
        throw new AppError(
          'VARIANCE_NOTES_REQUIRED',
          'Variance notes (minimum 5 characters) are required to approve a 3-way match variance.',
          422,
        );
      }

      let countersignId: string | null = null;
      if (administratorOverride) {
        const dualApproval = await assertAdminDualApprovalInTx(tx, {
          companyId: principal.companyId,
          initiatorUserId: principal.userId,
          entityType: 'vendor_bill',
          entityId: vendorBillId,
          action: 'finance.vendor_bill_approved',
          amount: locked.grandTotal,
          currency: 'INR',
          payload: {
            vendorBillId,
            rowVersion: locked.rowVersion,
            grandTotal: locked.grandTotal,
            varianceNotes: finalVarianceNotes,
          },
          reason: finalVarianceNotes,
          requestId,
        });
        countersignId = dualApproval.countersignId;
      }

      const updated = await this.repo.updateVendorBill(
        principal.companyId,
        vendorBillId,
        {
          status: 'approved',
          varianceNotes: finalVarianceNotes,
          approvedByUserId: principal.userId,
          approvedAt: new Date(),
        },
        locked.rowVersion,
        tx,
      );
      if (!updated) throw new ConflictError('Concurrent vendor bill update detected.');

      await this.repo.appendAuditEvent(
        {
          companyId: principal.companyId,
          actorUserId: principal.userId,
          action: 'finance.vendor_bill_approved',
          targetType: 'vendor_bill',
          targetId: vendorBillId,
          requestId,
          metadata: {
            billEntryNumber: locked.billEntryNumber,
            matchStatus: locked.matchStatus,
            varianceNotes: finalVarianceNotes,
            administratorOverride,
            countersignId,
          },
        },
        tx,
      );

      return updated;
    });
  }

  async recordVendorPayment(
    principal: AuthenticatedPrincipal,
    payload: unknown,
    requestId = 'vp-create',
  ) {
    assertFinancePermission(principal, 'finance.vendor_bill.manage');
    const parsed = createVendorPaymentSchema.parse(payload);

    return this.repo.withTransaction(async (tx) => {
      const lockedBill = await this.repo.findVendorBillById(
        principal.companyId,
        parsed.vendorBillId,
        tx,
        true,
      );
      if (!lockedBill) throw new NotFoundError('Vendor bill not found.');
      if (lockedBill.projectId) {
        await assertFinanceProjectScope(this.repo, principal, lockedBill.projectId, tx);
      } else if (!hasCompanyFinanceVisibility(principal)) {
        throw new AppError('FORBIDDEN', 'Forbidden: no access to vendor bill.', 403);
      }

      if (lockedBill.status !== 'approved' && lockedBill.status !== 'partially_paid') {
        throw new ConflictError(
          `Vendor bill must be approved before recording payment (current: ${lockedBill.status}).`,
        );
      }

      const amt = new Decimal(parsed.amount).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      const balanceDue = new Decimal(lockedBill.balanceDue);
      if (amt.gt(balanceDue)) {
        throw new AppError(
          'PAYMENT_EXCEEDS_BALANCE',
          `Vendor payment (${amt.toFixed(2)}) exceeds bill balance due (${balanceDue.toFixed(2)}).`,
          422,
        );
      }

      const paymentNumber = await this.repo.allocateDocumentNumber(
        principal.companyId,
        'VENDOR_PAYMENT',
        'FS-VP',
        6,
        tx,
      );

      const created = await this.repo.createVendorPayment(
        {
          paymentNumber,
          companyId: principal.companyId,
          vendorId: lockedBill.vendorId,
          vendorBillId: lockedBill.id,
          paymentDate: parsed.paymentDate,
          paymentMethod: parsed.paymentMethod,
          amount: amt.toFixed(2),
          referenceNumber: parsed.referenceNumber ?? null,
          status: 'recorded',
          recordedByUserId: principal.userId,
          notes: parsed.notes ?? null,
        },
        tx,
      );

      await this.repo.appendAuditEvent(
        {
          companyId: principal.companyId,
          actorUserId: principal.userId,
          action: 'finance.vendor_payment_recorded',
          targetType: 'vendor_payment',
          targetId: created.id,
          requestId,
          metadata: {
            paymentNumber,
            vendorBillId: lockedBill.id,
            amount: created.amount,
          },
        },
        tx,
      );

      return created;
    });
  }

  async verifyVendorPayment(
    principal: AuthenticatedPrincipal,
    paymentId: string,
    payload: unknown = {},
    requestId = 'vp-verify',
  ) {
    assertFinancePermission(principal, 'finance.vendor_bill.approve');
    const parsed = versionGuardSchema.parse(payload ?? {});

    return this.repo.withTransaction(async (tx) => {
      const lockedPayment = await this.repo.findVendorPaymentById(
        principal.companyId,
        paymentId,
        tx,
        true,
      );
      if (!lockedPayment) throw new NotFoundError('Vendor payment not found.');

      const lockedBill = await this.repo.findVendorBillById(
        principal.companyId,
        lockedPayment.vendorBillId,
        tx,
        true,
      );
      if (!lockedBill) throw new NotFoundError('Parent vendor bill not found.');
      if (lockedBill.projectId) {
        await assertFinanceProjectScope(this.repo, principal, lockedBill.projectId, tx);
      }

      if (lockedPayment.status !== 'recorded') {
        throw new ConflictError(`Vendor payment ${lockedPayment.paymentNumber} is already ${lockedPayment.status}.`);
      }
      if (
        parsed.expectedVersion !== undefined &&
        parsed.expectedVersion !== lockedPayment.rowVersion
      ) {
        throw new ConflictError('Vendor payment was modified concurrently.');
      }

      const { administratorOverride } = assertNonSelfApproval(
        principal,
        lockedPayment.recordedByUserId,
        'verify',
      );

      const payAmt = new Decimal(lockedPayment.amount);
      const billBalance = new Decimal(lockedBill.balanceDue);
      if (payAmt.gt(billBalance)) {
        throw new AppError(
          'PAYMENT_EXCEEDS_BALANCE',
          `Payment amount (${payAmt.toFixed(2)}) exceeds current bill balance due (${billBalance.toFixed(2)}).`,
          422,
        );
      }

      const nextPaid = new Decimal(lockedBill.amountPaid)
        .plus(payAmt)
        .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      const nextBalance = billBalance.minus(payAmt).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      const nextBillStatus = nextBalance.eq(0) ? 'paid' : 'partially_paid';

      await this.repo.updateVendorBill(
        principal.companyId,
        lockedBill.id,
        {
          amountPaid: nextPaid.toFixed(2),
          balanceDue: nextBalance.toFixed(2),
          status: nextBillStatus,
        },
        lockedBill.rowVersion,
        tx,
      );

      const verified = await this.repo.updateVendorPayment(
        principal.companyId,
        paymentId,
        {
          status: 'verified',
          verifiedByUserId: principal.userId,
          verifiedAt: new Date(),
        },
        lockedPayment.rowVersion,
        tx,
      );

      await this.repo.appendAuditEvent(
        {
          companyId: principal.companyId,
          actorUserId: principal.userId,
          action: 'finance.vendor_payment_verified',
          targetType: 'vendor_payment',
          targetId: paymentId,
          requestId,
          metadata: {
            paymentNumber: lockedPayment.paymentNumber,
            vendorBillId: lockedBill.id,
            amount: lockedPayment.amount,
            administratorOverride,
          },
        },
        tx,
      );

      return verified!;
    });
  }

  async getVendorBillAttachmentFile(principal: AuthenticatedPrincipal, vendorBillId: string) {
    assertFinancePermission(principal, 'finance.vendor_bill.read');
    const bill = await this.repo.findVendorBillById(principal.companyId, vendorBillId);
    if (!bill) throw new NotFoundError('Vendor bill not found.');
    if (bill.projectId) {
      await assertFinanceProjectScope(this.repo, principal, bill.projectId);
    } else if (!hasCompanyFinanceVisibility(principal)) {
      throw new AppError('FORBIDDEN', 'Forbidden: no access to vendor bill.', 403);
    }
    if (!bill.attachmentStorageName) {
      throw new NotFoundError('No attachment uploaded on this vendor bill.');
    }
    return {
      filePath: resolvePrivateFile(bill.attachmentStorageName),
      filename: bill.attachmentOriginalName || `${bill.billEntryNumber}-bill`,
      mimeType: bill.attachmentMimeType || 'application/octet-stream',
    };
  }
}
