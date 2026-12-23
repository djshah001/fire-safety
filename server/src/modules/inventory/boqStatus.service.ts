import ExcelJS from "exceljs";
import { Decimal } from "decimal.js";
import { and, asc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { NotFoundError } from "../../core/errors/appError.js";
import { neutralizeSpreadsheetCell } from "../data-exchange/utils/excel-builder.js";
import { isAdministrator } from "../../core/security/administrator.js";
import { db } from "../../infrastructure/database/db.js";
import {
  deliveryChallanLines,
  deliveryChallans,
  goodsReceiptLines,
  goodsReceipts,
  materialIssueRequestLines,
  materialIssueRequests,
  procurementRequisitionLines,
  procurementRequisitions,
  projects,
  purchaseOrderLines,
  purchaseOrders,
  siteReturnLines,
  siteReturns,
  stockBalances,
  stockLedgerEntries,
  stockLocations,
  users,
  vendors,
  warehouses,
} from "../../infrastructure/database/schema/index.js";
import { hasPermission } from "../auth/auth.middleware.js";
import type { AuthenticatedPrincipal } from "../auth/auth.types.js";
import {
  ACTIVE_BOQ_MIR_STATUSES,
  boqScopeKey,
  getProjectBoqBalances,
  type BoqItemBalance,
} from "./boqBalance.service.js";
import { assertStoreProjectAccess } from "./inventoryScope.js";

export type BoqStatusCode =
  | "complete"
  | "disputed"
  | "pending_delivery"
  | "available"
  | "partial"
  | "awaiting_purchase";

export type ProjectBoqStatusItem = BoqItemBalance & {
  requested: string;
  inTransit: string;
  disputedQty: string;
  onOrder: string;
  storeAvailable: string;
  remainingQty: string;
  shortageQty: string;
  deliveryPct: number;
  status: BoqStatusCode;
};

export type ProjectBoqStatusSortField =
  | "default"
  | "itemCode"
  | "itemName"
  | "section"
  | "approved"
  | "requested"
  | "inTransit"
  | "delivered"
  | "consumed"
  | "onSite"
  | "onOrder"
  | "storeAvailable"
  | "requestable"
  | "shortage"
  | "remaining"
  | "deliveryPct"
  | "status";

export type ProjectBoqStatusQueryInput = {
  search?: string;
  status?: BoqStatusCode;
  section?: string;
  hideComplete?: boolean;
  actionableOnly?: boolean;
  sort?: ProjectBoqStatusSortField;
  direction?: "asc" | "desc";
};

export type ProjectBoqStatusSummary = {
  totalLines: number;
  actionableCount: number;
  overallDeliveryPct: number;
  statusCounts: Record<BoqStatusCode, number>;
};

const BOQ_STATUS_SORT_RANK: Record<BoqStatusCode, number> = {
  disputed: 1,
  awaiting_purchase: 2,
  partial: 3,
  available: 4,
  pending_delivery: 5,
  complete: 6,
};

export function summarizeProjectBoqStatusRows(
  items: ProjectBoqStatusItem[],
): { sections: string[]; summary: ProjectBoqStatusSummary } {
  const statusCounts: Record<BoqStatusCode, number> = {
    complete: 0,
    available: 0,
    partial: 0,
    pending_delivery: 0,
    disputed: 0,
    awaiting_purchase: 0,
  };
  const sectionsSet = new Set<string>();
  let actionableCount = 0;
  let pctSum = 0;

  for (const row of items) {
    statusCounts[row.status] = (statusCounts[row.status] ?? 0) + 1;
    if (row.section) sectionsSet.add(row.section);
    if (Number(row.requestable) > 0 || Number(row.disputedQty) > 0) {
      actionableCount += 1;
    }
    pctSum += row.deliveryPct;
  }

  return {
    sections: Array.from(sectionsSet),
    summary: {
      totalLines: items.length,
      actionableCount,
      overallDeliveryPct:
        items.length > 0 ? Math.round(pctSum / items.length) : 0,
      statusCounts,
    },
  };
}

export function filterAndSortProjectBoqStatusRows(
  items: ProjectBoqStatusItem[],
  query?: ProjectBoqStatusQueryInput,
): ProjectBoqStatusItem[] {
  if (!query) return items;
  const term = query.search?.trim().toLowerCase() ?? "";
  const filtered = items.filter((row) => {
    if (query.status && row.status !== query.status) return false;
    if (query.section && row.section !== query.section) return false;
    if (query.hideComplete && row.status === "complete") return false;
    if (
      query.actionableOnly &&
      Number(row.requestable) <= 0 &&
      Number(row.disputedQty) <= 0
    ) {
      return false;
    }
    if (!term) return true;
    return (
      row.itemCode.toLowerCase().includes(term) ||
      row.itemName.toLowerCase().includes(term) ||
      row.section.toLowerCase().includes(term) ||
      (row.brandName ?? "").toLowerCase().includes(term)
    );
  });

  const sortField = query.sort ?? "default";
  if (sortField === "default") return filtered;
  const dir = query.direction === "desc" ? -1 : 1;

  return [...filtered].sort((a, b) => {
    let cmp = 0;
    switch (sortField) {
      case "itemCode":
        cmp = a.itemCode.localeCompare(b.itemCode);
        break;
      case "itemName":
        cmp = a.itemName.localeCompare(b.itemName);
        break;
      case "section":
        cmp = a.section.localeCompare(b.section);
        break;
      case "approved":
        cmp = Number(a.approved) - Number(b.approved);
        break;
      case "requested":
        cmp = Number(a.requested) - Number(b.requested);
        break;
      case "inTransit":
        cmp = Number(a.inTransit) - Number(b.inTransit);
        break;
      case "delivered":
        cmp = Number(a.netDelivered) - Number(b.netDelivered);
        break;
      case "consumed":
        cmp = Number(a.consumed) - Number(b.consumed);
        break;
      case "onSite":
        cmp = Number(a.onSite) - Number(b.onSite);
        break;
      case "onOrder":
        cmp = Number(a.onOrder) - Number(b.onOrder);
        break;
      case "storeAvailable":
        cmp = Number(a.storeAvailable) - Number(b.storeAvailable);
        break;
      case "requestable":
        cmp = Number(a.requestable) - Number(b.requestable);
        break;
      case "shortage":
        cmp = Number(a.shortageQty) - Number(b.shortageQty);
        break;
      case "remaining":
        cmp = Number(a.remainingQty) - Number(b.remainingQty);
        break;
      case "deliveryPct":
        cmp = a.deliveryPct - b.deliveryPct;
        break;
      case "status":
        cmp = BOQ_STATUS_SORT_RANK[a.status] - BOQ_STATUS_SORT_RANK[b.status];
        break;
    }
    return cmp !== 0 ? cmp * dir : a.itemCode.localeCompare(b.itemCode);
  });
}

export type BoqFulfillmentHistoryEvent = {
  eventType: "mir" | "delivery_challan" | "pod_verified" | "site_return";
  documentId: string;
  documentNumber: string;
  parentDocumentNumber?: string | null;
  date: string;
  actorName: string | null;
  quantity: string;
  verifiedQuantity?: string | null;
  damagedQuantity?: string | null;
  status: string;
  notes?: string | null;
};

export type BoqProcurementHistoryEvent = {
  eventType: "requisition" | "po" | "grn";
  documentId: string;
  documentNumber: string;
  poId?: string | null;
  poNumber?: string | null;
  date: string;
  actorName: string | null;
  quantity: string;
  acceptedQuantity?: string | null;
  rejectedQuantity?: string | null;
  destinationType?: string | null;
  brandOffered?: string | null;
  postedToInventory?: boolean;
  status: string;
  vendorId?: string | null;
  vendorName?: string | null;
  unitRate?: string | null;
  taxAmount?: string | null;
  lineTotal?: string | null;
  poTotalValue?: string | null;
};

export function canViewCommercialFields(
  principal: AuthenticatedPrincipal,
): boolean {
  if (isAdministrator(principal)) return true;
  return (
    hasPermission(principal, "procurement.purchase_order.read") ||
    hasPermission(principal, "finance.vendor_bill.read") ||
    hasPermission(principal, "finance.pnl.read")
  );
}

function deriveBoqStatus(params: {
  approved: Decimal;
  netDelivered: Decimal;
  pending: Decimal;
  requestable: Decimal;
  storeAvailable: Decimal;
  disputedQty: Decimal;
}): BoqStatusCode {
  const {
    approved,
    netDelivered,
    pending,
    requestable,
    storeAvailable,
    disputedQty,
  } = params;

  if (approved.gt(0) && netDelivered.gte(approved)) {
    return "complete";
  }
  if (disputedQty.gt(0)) {
    return "disputed";
  }
  if (requestable.lte(0) && pending.gt(0)) {
    return "pending_delivery";
  }
  if (requestable.gt(0) && storeAvailable.gte(requestable)) {
    return "available";
  }
  if (requestable.gt(0) && storeAvailable.gt(0)) {
    return "partial";
  }
  return "awaiting_purchase";
}

function serializeProcurementEvent(
  event: Omit<
    BoqProcurementHistoryEvent,
    "vendorId" | "vendorName" | "unitRate" | "taxAmount" | "lineTotal" | "poTotalValue"
  > & {
    vendorId?: string | null;
    vendorName?: string | null;
    unitRate?: string | null;
    taxAmount?: string | null;
    lineTotal?: string | null;
    poTotalValue?: string | null;
  },
  canViewCommercial: boolean,
): BoqProcurementHistoryEvent {
  const base: BoqProcurementHistoryEvent = {
    eventType: event.eventType,
    documentId: event.documentId,
    documentNumber: event.documentNumber,
    ...(event.poId !== undefined ? { poId: event.poId } : {}),
    ...(event.poNumber !== undefined ? { poNumber: event.poNumber } : {}),
    date: event.date,
    actorName: event.actorName,
    quantity: event.quantity,
    ...(event.acceptedQuantity !== undefined
      ? { acceptedQuantity: event.acceptedQuantity }
      : {}),
    ...(event.rejectedQuantity !== undefined
      ? { rejectedQuantity: event.rejectedQuantity }
      : {}),
    ...(event.destinationType !== undefined
      ? { destinationType: event.destinationType }
      : {}),
    ...(event.brandOffered !== undefined
      ? { brandOffered: event.brandOffered }
      : {}),
    ...(event.postedToInventory !== undefined
      ? { postedToInventory: event.postedToInventory }
      : {}),
    status: event.status,
  };

  if (!canViewCommercial) {
    return base;
  }

  return {
    ...base,
    vendorId: event.vendorId ?? null,
    vendorName: event.vendorName ?? null,
    unitRate: event.unitRate ?? null,
    taxAmount: event.taxAmount ?? null,
    lineTotal: event.lineTotal ?? null,
    poTotalValue: event.poTotalValue ?? null,
  };
}

export class BoqStatusService {
  private async computeProjectBoqStatusRows(
    tx: typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0],
    companyId: string,
    projectId: string,
  ): Promise<ProjectBoqStatusItem[]> {
    const balances = await getProjectBoqBalances(tx, companyId, projectId);
    if (balances.length === 0) {
      return [];
    }

    const qLineToScope = new Map<string, string>();
    const validScopes = new Set<string>();
    const itemKeys = new Map<string, Set<string>>();

    for (const row of balances) {
      const key = boqScopeKey(row.itemId, row.brandOfferingId);
      validScopes.add(key);
      for (const qLineId of row.quotationLineIds) {
        qLineToScope.set(qLineId, key);
      }
      let set = itemKeys.get(row.itemId);
      if (!set) {
        set = new Set<string>();
        itemKeys.set(row.itemId, set);
      }
      set.add(key);
    }

    const uniqueItemScope = new Map<string, string>();
    for (const [itemId, keys] of itemKeys.entries()) {
      if (keys.size === 1) {
        const [onlyKey] = keys;
        if (onlyKey) uniqueItemScope.set(itemId, onlyKey);
      }
    }

    const resolveScope = (
      quotationLineId: string | null | undefined,
      itemId: string,
      brandOfferingId: string | null | undefined,
    ): string | null => {
      if (quotationLineId) {
        const mapped = qLineToScope.get(quotationLineId);
        if (mapped) return mapped;
      }
      const exact = boqScopeKey(itemId, brandOfferingId ?? null);
      if (validScopes.has(exact)) return exact;
      return uniqueItemScope.get(itemId) ?? null;
    };

    const requestedMap = new Map<string, Decimal>();
    const inTransitMap = new Map<string, Decimal>();
    const disputedMap = new Map<string, Decimal>();
    const onOrderMap = new Map<string, Decimal>();
    const storeAvailableMap = new Map<string, Decimal>();

    const activeStatusesSql = sql.join(
      ACTIVE_BOQ_MIR_STATUSES.map((s) => sql`${s}`),
      sql`, `,
    );

    const mirLines = await tx
      .select({
        quotationLineId: materialIssueRequestLines.quotationLineId,
        itemId: materialIssueRequestLines.itemId,
        brandOfferingId: materialIssueRequestLines.brandOfferingId,
        requestedQty: materialIssueRequestLines.requestedQty,
        dispatchedQty: materialIssueRequestLines.dispatchedQty,
        directInTransitQty: materialIssueRequestLines.directInTransitQty,
        directFulfilledQty: materialIssueRequestLines.directFulfilledQty,
      })
      .from(materialIssueRequestLines)
      .innerJoin(
        materialIssueRequests,
        eq(materialIssueRequests.id, materialIssueRequestLines.mirId),
      )
      .where(
        and(
          eq(materialIssueRequests.companyId, companyId),
          eq(materialIssueRequests.projectId, projectId),
          eq(materialIssueRequests.requestCategory, "boq_scope"),
          sql`${materialIssueRequests.status}::text in (${activeStatusesSql})`,
        ),
      );

    for (const row of mirLines) {
      const scope = resolveScope(
        row.quotationLineId,
        row.itemId,
        row.brandOfferingId,
      );
      if (!scope) continue;
      const openQty = Decimal.max(
        new Decimal(0),
        new Decimal(row.requestedQty)
          .minus(row.dispatchedQty)
          .minus(row.directInTransitQty ?? "0")
          .minus(row.directFulfilledQty ?? "0"),
      );
      requestedMap.set(scope, (requestedMap.get(scope) ?? new Decimal(0)).plus(openQty));
    }

    const dcLines = await tx
      .select({
        sourceType: deliveryChallans.sourceType,
        dcStatus: deliveryChallans.status,
        quotationLineId: sql<string | null>`coalesce(${materialIssueRequestLines.quotationLineId}, ${purchaseOrderLines.quotationLineId})`,
        itemId: deliveryChallanLines.itemId,
        brandOfferingId: deliveryChallanLines.brandOfferingId,
        dispatchedQty: deliveryChallanLines.dispatchedQty,
        damagedOrShortQty: deliveryChallanLines.damagedOrShortQty,
      })
      .from(deliveryChallanLines)
      .innerJoin(deliveryChallans, eq(deliveryChallans.id, deliveryChallanLines.dcId))
      .leftJoin(
        materialIssueRequests,
        eq(materialIssueRequests.id, deliveryChallans.mirId),
      )
      .leftJoin(
        materialIssueRequestLines,
        eq(materialIssueRequestLines.id, deliveryChallanLines.mirLineId),
      )
      .leftJoin(
        purchaseOrders,
        eq(purchaseOrders.id, deliveryChallans.purchaseOrderId),
      )
      .leftJoin(
        purchaseOrderLines,
        eq(purchaseOrderLines.id, deliveryChallanLines.purchaseOrderLineId),
      )
      .leftJoin(
        procurementRequisitions,
        eq(procurementRequisitions.id, purchaseOrders.requisitionId),
      )
      .where(
        and(
          eq(deliveryChallans.companyId, companyId),
          eq(deliveryChallans.projectId, projectId),
          inArray(deliveryChallans.status, ["dispatched", "discrepancy_pending"]),
          or(
            and(
              inArray(deliveryChallans.sourceType, [
                "store_mir",
                "discrepancy_replacement",
              ]),
              eq(materialIssueRequests.requestCategory, "boq_scope"),
            ),
            and(
              eq(deliveryChallans.sourceType, "po_direct"),
              or(
                isNull(procurementRequisitions.id),
                eq(procurementRequisitions.requestCategory, "boq_scope"),
              ),
            ),
          ),
        ),
      );

    for (const row of dcLines) {
      const scope = resolveScope(
        row.quotationLineId,
        row.itemId,
        row.brandOfferingId,
      );
      if (!scope) continue;
      if (row.dcStatus === "dispatched") {
        inTransitMap.set(
          scope,
          (inTransitMap.get(scope) ?? new Decimal(0)).plus(row.dispatchedQty),
        );
      } else if (row.dcStatus === "discrepancy_pending" && row.sourceType !== "po_direct") {
        const damaged = new Decimal(row.damagedOrShortQty);
        inTransitMap.set(
          scope,
          (inTransitMap.get(scope) ?? new Decimal(0)).plus(damaged),
        );
        disputedMap.set(
          scope,
          (disputedMap.get(scope) ?? new Decimal(0)).plus(damaged),
        );
      }
    }

    const openPoLines = await tx
      .select({
        quotationLineId: purchaseOrderLines.quotationLineId,
        itemId: purchaseOrderLines.itemId,
        brandOfferingId: purchaseOrderLines.brandOfferingId,
        projectAllocationQty: purchaseOrderLines.projectAllocationQty,
        allocatedReceivedQty: purchaseOrderLines.allocatedReceivedQty,
        acceptedQuantity: purchaseOrderLines.acceptedQuantity,
        shortClosedQuantity: purchaseOrderLines.shortClosedQuantity,
      })
      .from(purchaseOrderLines)
      .innerJoin(purchaseOrders, eq(purchaseOrders.id, purchaseOrderLines.purchaseOrderId))
      .leftJoin(
        procurementRequisitions,
        eq(procurementRequisitions.id, purchaseOrders.requisitionId),
      )
      .where(
        and(
          eq(purchaseOrders.companyId, companyId),
          eq(purchaseOrders.projectId, projectId),
          inArray(purchaseOrders.status, [
            "pending_approval",
            "approved",
            "issued",
            "partially_delivered",
          ]),
          or(
            isNull(procurementRequisitions.id),
            eq(procurementRequisitions.requestCategory, "boq_scope"),
          ),
        ),
      );

    for (const row of openPoLines) {
      const scope = resolveScope(
        row.quotationLineId,
        row.itemId,
        row.brandOfferingId,
      );
      if (!scope) continue;
      const alloc = new Decimal(row.projectAllocationQty);
      const alreadyAcceptedForAlloc = Decimal.max(
        new Decimal(row.allocatedReceivedQty),
        Decimal.min(alloc, new Decimal(row.acceptedQuantity)),
      );
      const openQty = Decimal.max(
        new Decimal(0),
        alloc.minus(alreadyAcceptedForAlloc).minus(row.shortClosedQuantity),
      );
      onOrderMap.set(scope, (onOrderMap.get(scope) ?? new Decimal(0)).plus(openQty));
    }

    const itemIds = Array.from(new Set(balances.map((b) => b.itemId)));
    const mainBalances = await tx
      .select({
        itemId: stockBalances.itemId,
        brandOfferingId: stockBalances.brandOfferingId,
        quantityOnHand: stockBalances.quantityOnHand,
        quantityReserved: stockBalances.quantityReserved,
      })
      .from(stockBalances)
      .innerJoin(stockLocations, eq(stockLocations.id, stockBalances.locationId))
      .innerJoin(warehouses, eq(warehouses.id, stockBalances.warehouseId))
      .where(
        and(
          eq(stockBalances.companyId, companyId),
          eq(warehouses.isActive, 1),
          eq(stockLocations.locationType, "main"),
          eq(stockLocations.isActive, 1),
          inArray(stockBalances.itemId, itemIds),
        ),
      );

    for (const bal of mainBalances) {
      const key = boqScopeKey(bal.itemId, bal.brandOfferingId);
      const free = Decimal.max(
        new Decimal(0),
        new Decimal(bal.quantityOnHand).minus(bal.quantityReserved),
      );
      storeAvailableMap.set(
        key,
        (storeAvailableMap.get(key) ?? new Decimal(0)).plus(free),
      );
    }

    return balances.map((b) => {
      const key = boqScopeKey(b.itemId, b.brandOfferingId);
      const requested = requestedMap.get(key) ?? new Decimal(0);
      const inTransit = inTransitMap.get(key) ?? new Decimal(0);
      const disputedQty = disputedMap.get(key) ?? new Decimal(0);
      const onOrder = onOrderMap.get(key) ?? new Decimal(0);
      const storeAvailable = storeAvailableMap.get(key) ?? new Decimal(0);

      const approvedDec = new Decimal(b.approved);
      const netDeliveredDec = new Decimal(b.netDelivered);
      const requestableDec = new Decimal(b.requestable);
      const remainingQty = Decimal.max(new Decimal(0), approvedDec.minus(netDeliveredDec));
      const shortageQty = Decimal.max(new Decimal(0), requestableDec.minus(storeAvailable));
      const deliveryPct = approvedDec.gt(0)
        ? Math.min(100, Math.max(0, Math.round(netDeliveredDec.div(approvedDec).mul(100).toNumber())))
        : 0;

      const status = deriveBoqStatus({
        approved: approvedDec,
        netDelivered: netDeliveredDec,
        pending: new Decimal(b.pending),
        requestable: requestableDec,
        storeAvailable,
        disputedQty,
      });

      return {
        ...b,
        requested: requested.toFixed(4),
        inTransit: inTransit.toFixed(4),
        disputedQty: disputedQty.toFixed(4),
        onOrder: onOrder.toFixed(4),
        storeAvailable: storeAvailable.toFixed(4),
        remainingQty: remainingQty.toFixed(4),
        shortageQty: shortageQty.toFixed(4),
        deliveryPct,
        status,
      };
    });
  }

  async getProjectBoqStatus(
    principal: AuthenticatedPrincipal,
    projectId: string,
    query?: ProjectBoqStatusQueryInput,
  ) {
    const canViewCommercial = canViewCommercialFields(principal);

    return db.transaction(async (tx) => {
      const [projectRow] = await tx
        .select({ id: projects.id })
        .from(projects)
        .where(
          and(
            eq(projects.companyId, principal.companyId),
            eq(projects.id, projectId),
          ),
        )
        .limit(1);
      if (!projectRow) {
        throw new NotFoundError("Project not found.");
      }

      await assertStoreProjectAccess(tx, principal, projectId);

      const allItems = await this.computeProjectBoqStatusRows(
        tx,
        principal.companyId,
        projectId,
      );
      const { sections, summary } = summarizeProjectBoqStatusRows(allItems);
      const items = filterAndSortProjectBoqStatusRows(allItems, query);

      return {
        projectId,
        quotationRevisionId: allItems[0]?.quotationRevisionId ?? null,
        canViewCommercial,
        sections,
        summary,
        items,
      };
    });
  }

  async exportProjectBoqStatusExcel(
    principal: AuthenticatedPrincipal,
    projectId: string,
    query?: ProjectBoqStatusQueryInput,
  ): Promise<{ buffer: Buffer; filename: string }> {
    const { projectRow, rows, summary } = await db.transaction(async (tx) => {
      const [proj] = await tx
        .select({
          id: projects.id,
          projectNumber: projects.projectNumber,
          title: projects.title,
        })
        .from(projects)
        .where(
          and(
            eq(projects.companyId, principal.companyId),
            eq(projects.id, projectId),
          ),
        )
        .limit(1);
      if (!proj) {
        throw new NotFoundError("Project not found.");
      }
      await assertStoreProjectAccess(tx, principal, projectId);
      const allItems = await this.computeProjectBoqStatusRows(
        tx,
        principal.companyId,
        projectId,
      );
      const meta = summarizeProjectBoqStatusRows(allItems);
      const filtered = filterAndSortProjectBoqStatusRows(allItems, query);
      return { projectRow: proj, rows: filtered, summary: meta.summary };
    });

    const workbook = new ExcelJS.Workbook();
    workbook.creator = "Fire Safety ERP";
    const sheet = workbook.addWorksheet("BOQ Material Status", {
      views: [{ state: "frozen", ySplit: 4 }],
    });

    sheet.addRow([
      neutralizeSpreadsheetCell(`Project: ${projectRow.projectNumber} — ${projectRow.title}`),
    ]);
    sheet.getRow(1).font = { bold: true, size: 12 };
    sheet.addRow([
      neutralizeSpreadsheetCell(
        `Lines: ${rows.length} (Project Total: ${summary.totalLines}) · Avg Delivered: ${summary.overallDeliveryPct}% · Actionable: ${summary.actionableCount}`,
      ),
    ]);
    sheet.addRow([]);

    const headerRow = sheet.addRow([
      "Section",
      "Item Code",
      "Item Name",
      "Brand",
      "UoM",
      "Approved",
      "Base BOQ",
      "Variation",
      "Requested",
      "In Transit",
      "Net Delivered",
      "Returned",
      "Consumed",
      "At Site",
      "On Order",
      "Store Available",
      "Requestable",
      "Shortage",
      "Remaining",
      "Disputed",
      "Delivery %",
      "Status",
    ]);
    headerRow.font = { bold: true };
    headerRow.eachCell((cell) => {
      cell.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: "FFE2E8F0" },
      };
    });

    for (const r of rows) {
      sheet.addRow([
        neutralizeSpreadsheetCell(r.section),
        neutralizeSpreadsheetCell(r.itemCode),
        neutralizeSpreadsheetCell(r.itemName),
        neutralizeSpreadsheetCell(r.brandName ?? "Any / Generic"),
        neutralizeSpreadsheetCell(r.unitSymbol),
        Number(r.approved),
        Number(r.baseApproved),
        Number(r.variationApproved),
        Number(r.requested),
        Number(r.inTransit),
        Number(r.netDelivered),
        Number(r.returned),
        Number(r.consumed),
        Number(r.onSite),
        Number(r.onOrder),
        Number(r.storeAvailable),
        Number(r.requestable),
        Number(r.shortageQty),
        Number(r.remainingQty),
        Number(r.disputedQty),
        r.deliveryPct / 100,
        neutralizeSpreadsheetCell(r.status.replace(/_/g, " ")),
      ]);
      const lastRow = sheet.lastRow;
      if (lastRow) {
        lastRow.getCell(21).numFmt = "0%";
      }
    }

    sheet.columns.forEach((col, idx) => {
      if (idx === 0) col.width = 22;
      else if (idx === 1) col.width = 16;
      else if (idx === 2) col.width = 36;
      else if (idx === 3) col.width = 18;
      else col.width = 13;
    });

    const rawBuffer = await workbook.xlsx.writeBuffer();
    return {
      buffer: Buffer.from(rawBuffer as ArrayBuffer),
      filename: `${projectRow.projectNumber}-BOQ-Material-Status.xlsx`,
    };
  }

  async getProjectBoqItemHistory(
    principal: AuthenticatedPrincipal,
    projectId: string,
    itemId: string,
    opts?: { brandId?: string | null; brandOfferingId?: string | null },
  ) {
    const canViewCommercial = canViewCommercialFields(principal);

    return db.transaction(async (tx) => {
      const [projectRow] = await tx
        .select({ id: projects.id })
        .from(projects)
        .where(
          and(
            eq(projects.companyId, principal.companyId),
            eq(projects.id, projectId),
          ),
        )
        .limit(1);
      if (!projectRow) {
        throw new NotFoundError("Project not found.");
      }

      await assertStoreProjectAccess(tx, principal, projectId);

      const statusRows = await this.computeProjectBoqStatusRows(
        tx,
        principal.companyId,
        projectId,
      );
      const itemRows = statusRows.filter((r) => r.itemId === itemId);
      if (itemRows.length === 0) {
        throw new NotFoundError("BOQ item not found in this project's accepted baseline.");
      }

      const rawFilter = opts?.brandOfferingId ?? opts?.brandId ?? undefined;
      const filteredRows =
        rawFilter === undefined
          ? itemRows
          : rawFilter === "null" || rawFilter === "none"
            ? itemRows.filter((r) => r.brandOfferingId === null)
            : itemRows.filter(
                (r) =>
                  r.brandOfferingId === rawFilter || r.brandId === rawFilter,
              );

      if (filteredRows.length === 0) {
        throw new NotFoundError("Matching item/brand row not found in project BOQ.");
      }

      const matchedQLineIds = new Set<string>();
      const matchedOfferingIds = new Set<string | null>();
      for (const row of filteredRows) {
        for (const qlId of row.quotationLineIds) matchedQLineIds.add(qlId);
        matchedOfferingIds.add(row.brandOfferingId ?? null);
      }

      const singleScopeForItem = itemRows.length === 1;
      const matchesScope = (
        quotationLineId: string | null | undefined,
        offeringId: string | null | undefined,
      ): boolean => {
        if (quotationLineId && matchedQLineIds.has(quotationLineId)) {
          return true;
        }
        if (matchedOfferingIds.has(offeringId ?? null)) {
          return true;
        }
        return singleScopeForItem && rawFilter === undefined;
      };

      const fulfillmentEvents: BoqFulfillmentHistoryEvent[] = [];
      const procurementEvents: BoqProcurementHistoryEvent[] = [];

      // 1. MIR creation history
      const mirRows = await tx
        .select({
          mirId: materialIssueRequests.id,
          mirNumber: materialIssueRequests.mirNumber,
          mirStatus: materialIssueRequests.status,
          mirCreatedAt: materialIssueRequests.createdAt,
          mirNotes: materialIssueRequests.notes,
          requestedByName: users.name,
          quotationLineId: materialIssueRequestLines.quotationLineId,
          brandOfferingId: materialIssueRequestLines.brandOfferingId,
          requestedQty: materialIssueRequestLines.requestedQty,
        })
        .from(materialIssueRequestLines)
        .innerJoin(
          materialIssueRequests,
          eq(materialIssueRequests.id, materialIssueRequestLines.mirId),
        )
        .leftJoin(users, eq(users.id, materialIssueRequests.requestedByUserId))
        .where(
          and(
            eq(materialIssueRequests.companyId, principal.companyId),
            eq(materialIssueRequests.projectId, projectId),
            eq(materialIssueRequests.requestCategory, "boq_scope"),
            eq(materialIssueRequestLines.itemId, itemId),
          ),
        )
        .orderBy(asc(materialIssueRequests.createdAt));

      for (const row of mirRows) {
        if (!matchesScope(row.quotationLineId, row.brandOfferingId)) continue;
        fulfillmentEvents.push({
          eventType: "mir",
          documentId: row.mirId,
          documentNumber: row.mirNumber,
          date: row.mirCreatedAt.toISOString(),
          actorName: row.requestedByName ?? null,
          quantity: row.requestedQty,
          status: row.mirStatus,
          notes: row.mirNotes ?? null,
        });
      }

      // 2. DC Dispatch & POD Verification history
      const dcRows = await tx
        .select({
          dcId: deliveryChallans.id,
          dcNumber: deliveryChallans.dcNumber,
          dcStatus: deliveryChallans.status,
          dispatchedAt: deliveryChallans.dispatchedAt,
          verifiedAt: deliveryChallans.verifiedAt,
          verificationNotes: deliveryChallans.verificationNotes,
          mirNumber: materialIssueRequests.mirNumber,
          poNumber: purchaseOrders.poNumber,
          quotationLineId: sql<string | null>`coalesce(${materialIssueRequestLines.quotationLineId}, ${purchaseOrderLines.quotationLineId})`,
          brandOfferingId: deliveryChallanLines.brandOfferingId,
          dispatchedQty: deliveryChallanLines.dispatchedQty,
          verifiedReceivedQty: deliveryChallanLines.verifiedReceivedQty,
          damagedOrShortQty: deliveryChallanLines.damagedOrShortQty,
          dispatchedByUserId: deliveryChallans.dispatchedByUserId,
          verifiedByUserId: deliveryChallans.verifiedByUserId,
        })
        .from(deliveryChallanLines)
        .innerJoin(deliveryChallans, eq(deliveryChallans.id, deliveryChallanLines.dcId))
        .leftJoin(
          materialIssueRequests,
          eq(materialIssueRequests.id, deliveryChallans.mirId),
        )
        .leftJoin(
          materialIssueRequestLines,
          eq(materialIssueRequestLines.id, deliveryChallanLines.mirLineId),
        )
        .leftJoin(
          purchaseOrders,
          eq(purchaseOrders.id, deliveryChallans.purchaseOrderId),
        )
        .leftJoin(
          purchaseOrderLines,
          eq(purchaseOrderLines.id, deliveryChallanLines.purchaseOrderLineId),
        )
        .leftJoin(
          procurementRequisitions,
          eq(procurementRequisitions.id, purchaseOrders.requisitionId),
        )
        .where(
          and(
            eq(deliveryChallans.companyId, principal.companyId),
            eq(deliveryChallans.projectId, projectId),
            eq(deliveryChallanLines.itemId, itemId),
            or(
              and(
                inArray(deliveryChallans.sourceType, [
                  "store_mir",
                  "discrepancy_replacement",
                ]),
                eq(materialIssueRequests.requestCategory, "boq_scope"),
              ),
              and(
                eq(deliveryChallans.sourceType, "po_direct"),
                or(
                  isNull(procurementRequisitions.id),
                  eq(procurementRequisitions.requestCategory, "boq_scope"),
                ),
              ),
            ),
          ),
        )
        .orderBy(asc(deliveryChallans.dispatchedAt));

      const dcActorIds = Array.from(
        new Set(
          dcRows
            .flatMap((r) => [r.dispatchedByUserId, r.verifiedByUserId])
            .filter((id): id is string => Boolean(id)),
        ),
      );
      const dcActorMap = new Map<string, string>();
      if (dcActorIds.length > 0) {
        const actorRows = await tx
          .select({ id: users.id, name: users.name })
          .from(users)
          .where(inArray(users.id, dcActorIds));
        for (const a of actorRows) dcActorMap.set(a.id, a.name);
      }

      for (const row of dcRows) {
        if (!matchesScope(row.quotationLineId, row.brandOfferingId)) continue;
        const parentRef = row.mirNumber ?? row.poNumber ?? "Direct PO";
        fulfillmentEvents.push({
          eventType: "delivery_challan",
          documentId: row.dcId,
          documentNumber: row.dcNumber,
          parentDocumentNumber: parentRef,
          date: row.dispatchedAt.toISOString(),
          actorName: dcActorMap.get(row.dispatchedByUserId) ?? null,
          quantity: row.dispatchedQty,
          status: row.dcStatus,
        });
        if (row.verifiedAt) {
          fulfillmentEvents.push({
            eventType: "pod_verified",
            documentId: row.dcId,
            documentNumber: row.dcNumber,
            parentDocumentNumber: parentRef,
            date: row.verifiedAt.toISOString(),
            actorName: row.verifiedByUserId
              ? (dcActorMap.get(row.verifiedByUserId) ?? null)
              : null,
            quantity: row.dispatchedQty,
            verifiedQuantity: row.verifiedReceivedQty,
            damagedQuantity: row.damagedOrShortQty,
            status: row.dcStatus,
            notes: row.verificationNotes ?? null,
          });
        }
      }

      // 3. Site Return history
      const srRows = await tx
        .select({
          returnId: siteReturns.id,
          returnNumber: siteReturns.returnNumber,
          status: siteReturns.status,
          submittedAt: siteReturns.submittedAt,
          acceptedAt: siteReturns.acceptedAt,
          reason: siteReturns.reason,
          submittedByUserId: siteReturns.submittedByUserId,
          acceptedByUserId: siteReturns.acceptedByUserId,
          brandOfferingId: siteReturnLines.brandOfferingId,
          quantity: siteReturnLines.quantity,
        })
        .from(siteReturnLines)
        .innerJoin(siteReturns, eq(siteReturns.id, siteReturnLines.siteReturnId))
        .where(
          and(
            eq(siteReturns.companyId, principal.companyId),
            eq(siteReturns.projectId, projectId),
            eq(siteReturnLines.itemId, itemId),
          ),
        )
        .orderBy(asc(siteReturns.submittedAt));

      const srActorIds = Array.from(
        new Set(
          srRows
            .flatMap((r) => [r.submittedByUserId, r.acceptedByUserId])
            .filter((id): id is string => Boolean(id)),
        ),
      );
      const srActorMap = new Map<string, string>();
      if (srActorIds.length > 0) {
        const actorRows = await tx
          .select({ id: users.id, name: users.name })
          .from(users)
          .where(inArray(users.id, srActorIds));
        for (const a of actorRows) srActorMap.set(a.id, a.name);
      }

      for (const row of srRows) {
        if (!matchesScope(null, row.brandOfferingId)) continue;
        const effectiveDate = row.acceptedAt ?? row.submittedAt;
        const effectiveActor =
          row.status === "accepted" && row.acceptedByUserId
            ? (srActorMap.get(row.acceptedByUserId) ?? null)
            : (srActorMap.get(row.submittedByUserId) ?? null);
        fulfillmentEvents.push({
          eventType: "site_return",
          documentId: row.returnId,
          documentNumber: row.returnNumber,
          date: effectiveDate.toISOString(),
          actorName: effectiveActor,
          quantity: row.quantity,
          status: row.status,
          notes: row.reason,
        });
      }

      fulfillmentEvents.sort((a, b) => a.date.localeCompare(b.date));

      // 4. Procurement Requisitions history
      const reqRows = await tx
        .select({
          reqId: procurementRequisitions.id,
          reqNumber: procurementRequisitions.requisitionNumber,
          status: procurementRequisitions.status,
          createdAt: procurementRequisitions.createdAt,
          buyerName: users.name,
          quotationLineId: procurementRequisitionLines.quotationLineId,
          brandOfferingId: procurementRequisitionLines.brandOfferingId,
          requestedQty: procurementRequisitionLines.projectAllocationQty,
          lineQuantity: procurementRequisitionLines.quantity,
        })
        .from(procurementRequisitionLines)
        .innerJoin(
          procurementRequisitions,
          eq(procurementRequisitions.id, procurementRequisitionLines.requisitionId),
        )
        .leftJoin(users, eq(users.id, procurementRequisitions.buyerUserId))
        .where(
          and(
            eq(procurementRequisitions.companyId, principal.companyId),
            eq(procurementRequisitions.projectId, projectId),
            eq(procurementRequisitions.requestCategory, "boq_scope"),
            eq(procurementRequisitionLines.itemId, itemId),
          ),
        )
        .orderBy(asc(procurementRequisitions.createdAt));

      for (const row of reqRows) {
        if (!matchesScope(row.quotationLineId, row.brandOfferingId)) continue;
        const effectiveReqQty = new Decimal(row.requestedQty).gt(0)
          ? row.requestedQty
          : row.lineQuantity;
        procurementEvents.push(
          serializeProcurementEvent(
            {
              eventType: "requisition",
              documentId: row.reqId,
              documentNumber: row.reqNumber,
              date: row.createdAt.toISOString(),
              actorName: row.buyerName ?? null,
              quantity: effectiveReqQty,
              status: row.status,
            },
            canViewCommercial,
          ),
        );
      }

      // 5. Purchase Order lines & GRN history
      const poRows = await tx
        .select({
          poId: purchaseOrders.id,
          poLineId: purchaseOrderLines.id,
          poNumber: purchaseOrders.poNumber,
          poStatus: purchaseOrders.status,
          poCreatedAt: purchaseOrders.createdAt,
          poGrandTotal: purchaseOrders.grandTotal,
          vendorId: vendors.id,
          vendorName: vendors.displayName,
          creatorName: users.name,
          quotationLineId: purchaseOrderLines.quotationLineId,
          brandOfferingId: purchaseOrderLines.brandOfferingId,
          quantity: purchaseOrderLines.projectAllocationQty,
          destinationType: purchaseOrderLines.destinationType,
          brandOffered: purchaseOrderLines.brandOffered,
          unitRate: purchaseOrderLines.unitRate,
          taxAmount: purchaseOrderLines.taxAmount,
          lineTotal: purchaseOrderLines.lineTotal,
        })
        .from(purchaseOrderLines)
        .innerJoin(
          purchaseOrders,
          eq(purchaseOrders.id, purchaseOrderLines.purchaseOrderId),
        )
        .leftJoin(
          procurementRequisitions,
          eq(procurementRequisitions.id, purchaseOrders.requisitionId),
        )
        .innerJoin(vendors, eq(vendors.id, purchaseOrders.vendorId))
        .leftJoin(users, eq(users.id, purchaseOrders.createdByUserId))
        .where(
          and(
            eq(purchaseOrders.companyId, principal.companyId),
            eq(purchaseOrders.projectId, projectId),
            eq(purchaseOrderLines.itemId, itemId),
            or(
              isNull(procurementRequisitions.id),
              eq(procurementRequisitions.requestCategory, "boq_scope"),
            ),
          ),
        )
        .orderBy(asc(purchaseOrders.createdAt));

      const matchedPoLineIds: string[] = [];
      const poMetaByLineId = new Map<
        string,
        (typeof poRows)[number]
      >();

      for (const row of poRows) {
        if (!matchesScope(row.quotationLineId, row.brandOfferingId)) continue;
        matchedPoLineIds.push(row.poLineId);
        poMetaByLineId.set(row.poLineId, row);
        procurementEvents.push(
          serializeProcurementEvent(
            {
              eventType: "po",
              documentId: row.poId,
              documentNumber: row.poNumber,
              poId: row.poId,
              poNumber: row.poNumber,
              date: row.poCreatedAt.toISOString(),
              actorName: row.creatorName ?? null,
              quantity: row.quantity,
              destinationType: row.destinationType,
              brandOffered: row.brandOffered,
              status: row.poStatus,
              vendorId: row.vendorId,
              vendorName: row.vendorName,
              unitRate: row.unitRate,
              taxAmount: row.taxAmount,
              lineTotal: row.lineTotal,
              poTotalValue: row.poGrandTotal,
            },
            canViewCommercial,
          ),
        );
      }

      if (matchedPoLineIds.length > 0) {
        const grnRows = await tx
          .select({
            grnId: goodsReceipts.id,
            grnLineId: goodsReceiptLines.id,
            grnNumber: goodsReceipts.grnNumber,
            grnStatus: goodsReceipts.status,
            receivedAt: goodsReceipts.receivedAt,
            receiverName: users.name,
            poLineId: goodsReceiptLines.purchaseOrderLineId,
            deliveredQuantity: goodsReceiptLines.deliveredQuantity,
            acceptedQuantity: goodsReceiptLines.acceptedQuantity,
            rejectedQuantity: goodsReceiptLines.rejectedQuantity,
            ledgerEntryId: stockLedgerEntries.id,
          })
          .from(goodsReceiptLines)
          .innerJoin(
            goodsReceipts,
            eq(goodsReceipts.id, goodsReceiptLines.goodsReceiptId),
          )
          .leftJoin(users, eq(users.id, goodsReceipts.receivedByUserId))
          .leftJoin(
            stockLedgerEntries,
            and(
              eq(stockLedgerEntries.companyId, principal.companyId),
              eq(stockLedgerEntries.sourceType, "goods_receipt_line"),
              eq(stockLedgerEntries.sourceId, goodsReceiptLines.id),
              eq(stockLedgerEntries.direction, "in"),
            ),
          )
          .where(
            and(
              eq(goodsReceipts.companyId, principal.companyId),
              inArray(goodsReceiptLines.purchaseOrderLineId, matchedPoLineIds),
            ),
          )
          .orderBy(asc(goodsReceipts.receivedAt));

        for (const grn of grnRows) {
          const poMeta = poMetaByLineId.get(grn.poLineId);
          procurementEvents.push(
            serializeProcurementEvent(
              {
                eventType: "grn",
                documentId: grn.grnId,
                documentNumber: grn.grnNumber,
                poId: poMeta?.poId ?? null,
                poNumber: poMeta?.poNumber ?? null,
                date: grn.receivedAt.toISOString(),
                actorName: grn.receiverName ?? null,
                quantity: grn.deliveredQuantity,
                acceptedQuantity: grn.acceptedQuantity,
                rejectedQuantity: grn.rejectedQuantity,
                destinationType: poMeta?.destinationType ?? null,
                brandOffered: poMeta?.brandOffered ?? null,
                postedToInventory: Boolean(grn.ledgerEntryId),
                status: grn.grnStatus,
                vendorId: poMeta?.vendorId ?? null,
                vendorName: poMeta?.vendorName ?? null,
                unitRate: poMeta?.unitRate ?? null,
              },
              canViewCommercial,
            ),
          );
        }
      }

      procurementEvents.sort((a, b) => a.date.localeCompare(b.date));

      const primary = filteredRows[0]!;
      return {
        projectId,
        itemId: primary.itemId,
        itemCode: primary.itemCode,
        itemName: primary.itemName,
        unitSymbol: primary.unitSymbol,
        brandOfferingId: filteredRows.length === 1 ? primary.brandOfferingId : null,
        brandName: filteredRows.length === 1 ? primary.brandName : null,
        canViewCommercial,
        summary: filteredRows.length === 1 ? primary : null,
        fulfillmentHistory: fulfillmentEvents,
        procurementHistory: procurementEvents,
      };
    });
  }
}

export const boqStatusService = new BoqStatusService();
