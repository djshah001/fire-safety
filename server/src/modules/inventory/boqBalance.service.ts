import { Decimal } from "decimal.js";
import { and, asc, eq, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import {
  boqLines,
  brands,
  dailyReportMaterialConsumption,
  deliveryChallanLines,
  deliveryChallans,
  goodsReceiptLines,
  goodsReceipts,
  itemBrandOfferings,
  items,
  materialIssueRequestLines,
  materialIssueRequests,
  procurementRequisitions,
  projectCommercialBaselines,
  projectVariationLines,
  projectVariations,
  purchaseOrderLines,
  purchaseOrders,
  quotationLines,
  quotationRevisions,
  siteReturnLines,
  siteReturns,
  stockLedgerEntries,
  units,
} from "../../infrastructure/database/schema/index.js";
import type { TxOrDb } from "./inventory.repository.js";

/**
 * All non-terminal BOQ-scope MIR statuses whose un-dispatched quantities still
 * hold BOQ requestable capacity.
 *
 * Compared via SQL `::text` in queries so this constant safely spans both the
 * initial Phase 1-3 PostgreSQL enum and Phase 4 shortage-aware MIR enum states.
 */
export const ACTIVE_BOQ_MIR_STATUSES = [
  "pending_approval",
  "open",
  "partially_dispatched",
  "ready_for_dispatch",
  "awaiting_stock",
  "partially_dispatched_awaiting_stock",
] as const;

export type BoqItemBalance = {
  projectId: string;
  quotationRevisionId: string;
  quotationLineIds: string[];
  variationLineIds: string[];
  isVariationOnly: boolean;
  itemId: string;
  itemCode: string;
  itemName: string;
  unitId: string;
  unitSymbol: string;
  section: string;
  brandOfferingId: string | null;
  brandId: string | null;
  brandName: string | null;
  baseApproved: string;
  variationApproved: string;
  approved: string;
  grossDelivered: string;
  usableReturned: string;
  damagedReturned: string;
  returned: string;
  netDelivered: string;
  pending: string;
  requestable: string;
  consumed: string;
  onSite: string;
};

type BoqAccumulator = {
  projectId: string;
  quotationRevisionId: string;
  quotationLineIds: string[];
  variationLineIds: string[];
  isVariationOnly: boolean;
  itemId: string;
  itemCode: string;
  itemName: string;
  unitId: string;
  unitSymbol: string;
  section: string;
  brandOfferingId: string | null;
  brandId: string | null;
  brandName: string | null;
  baseApproved: Decimal;
  variationApproved: Decimal;
  grossDelivered: Decimal;
  usableReturned: Decimal;
  damagedReturned: Decimal;
  pending: Decimal;
  consumed: Decimal;
};

export function boqScopeKey(
  itemId: string,
  brandOfferingId: string | null | undefined,
): string {
  return `${itemId}:${brandOfferingId ?? ""}`;
}

/**
 * Acquires the project-level transactional advisory lock protecting BOQ-scope
 * balance checks and state changes across `createMir`, `postGoodsReceiptToInventory`,
 * and `cancelMir`.
 */
export async function acquireProjectBoqLock(
  tx: TxOrDb,
  companyId: string,
  projectId: string,
): Promise<void> {
  if (typeof (tx as { execute?: unknown }).execute !== "function") {
    return;
  }
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtext(${`mir_boq:${companyId}`}), hashtext(${projectId}))`,
  );
}

/**
 * Computes exact per-(itemId, brandOfferingId) BOQ fulfillment and site-stock
 * balances for a project from its accepted quotation commercial baseline.
 */
export async function getProjectBoqBalances(
  tx: TxOrDb,
  companyId: string,
  projectId: string,
): Promise<BoqItemBalance[]> {
  const [baseline] = await tx
    .select({
      quotationRevisionId: projectCommercialBaselines.quotationRevisionId,
    })
    .from(projectCommercialBaselines)
    .innerJoin(
      quotationRevisions,
      eq(quotationRevisions.id, projectCommercialBaselines.quotationRevisionId),
    )
    .where(
      and(
        eq(projectCommercialBaselines.companyId, companyId),
        eq(projectCommercialBaselines.projectId, projectId),
        eq(quotationRevisions.status, "accepted"),
      ),
    )
    .limit(1);

  if (!baseline) {
    return [];
  }

  const acceptedLines = await tx
    .select({
      quotationLineId: quotationLines.id,
      itemId: boqLines.itemId,
      itemCode: items.code,
      itemName: items.name,
      unitId: boqLines.unitId,
      unitSymbol: units.symbol,
      section: boqLines.section,
      brandOfferingId: quotationLines.offeringId,
      brandId: itemBrandOfferings.brandId,
      brandNameSnapshot: quotationLines.brandNameSnapshot,
      joinedBrandName: brands.name,
      quantity: quotationLines.quantity,
    })
    .from(quotationLines)
    .innerJoin(boqLines, eq(boqLines.id, quotationLines.boqLineId))
    .innerJoin(items, eq(items.id, boqLines.itemId))
    .innerJoin(units, eq(units.id, boqLines.unitId))
    .leftJoin(
      itemBrandOfferings,
      eq(itemBrandOfferings.id, quotationLines.offeringId),
    )
    .leftJoin(brands, eq(brands.id, itemBrandOfferings.brandId))
    .where(
      and(
        eq(quotationLines.companyId, companyId),
        eq(quotationLines.quotationRevisionId, baseline.quotationRevisionId),
      ),
    )
    .orderBy(asc(quotationLines.sortOrder), asc(quotationLines.id));

  const accumulators = new Map<string, BoqAccumulator>();
  const quotationLineScopeMap = new Map<string, string>();
  const variationLineScopeMap = new Map<string, string>();
  const itemKeysMap = new Map<string, Set<string>>();

  const registerScopeKey = (itemId: string, key: string) => {
    let keysForItem = itemKeysMap.get(itemId);
    if (!keysForItem) {
      keysForItem = new Set<string>();
      itemKeysMap.set(itemId, keysForItem);
    }
    keysForItem.add(key);
  };

  for (const line of acceptedLines) {
    const brandOfferingId = line.brandOfferingId ?? null;
    const key = boqScopeKey(line.itemId, brandOfferingId);
    quotationLineScopeMap.set(line.quotationLineId, key);
    registerScopeKey(line.itemId, key);

    const existing = accumulators.get(key);
    if (existing) {
      existing.quotationLineIds.push(line.quotationLineId);
      if ((!existing.section || existing.section === "General") && line.section?.trim()) {
        existing.section = line.section.trim();
      }
      existing.baseApproved = existing.baseApproved.plus(line.quantity);
      continue;
    }

    accumulators.set(key, {
      projectId,
      quotationRevisionId: baseline.quotationRevisionId,
      quotationLineIds: [line.quotationLineId],
      variationLineIds: [],
      isVariationOnly: false,
      itemId: line.itemId,
      itemCode: line.itemCode,
      itemName: line.itemName,
      unitId: line.unitId,
      unitSymbol: line.unitSymbol,
      section: line.section?.trim() || "General",
      brandOfferingId,
      brandId: line.brandId ?? null,
      brandName: line.joinedBrandName ?? line.brandNameSnapshot ?? null,
      baseApproved: new Decimal(line.quantity),
      variationApproved: new Decimal(0),
      grossDelivered: new Decimal(0),
      usableReturned: new Decimal(0),
      damagedReturned: new Decimal(0),
      pending: new Decimal(0),
      consumed: new Decimal(0),
    });
  }

  // Fold itemized lines from customer_approved Variations into base BOQ scopes or create variation-only scopes
  const approvedVariationLines = await tx
    .select({
      variationLineId: projectVariationLines.id,
      itemId: projectVariationLines.itemId,
      itemCode: items.code,
      itemName: items.name,
      unitId: sql<string>`coalesce(${projectVariationLines.unitId}, ${items.unitId})`,
      unitSymbol: units.symbol,
      brandOfferingId: projectVariationLines.brandOfferingId,
      brandId: itemBrandOfferings.brandId,
      brandName: brands.name,
      quantity: projectVariationLines.quantity,
    })
    .from(projectVariationLines)
    .innerJoin(
      projectVariations,
      eq(projectVariations.id, projectVariationLines.variationId),
    )
    .innerJoin(items, eq(items.id, projectVariationLines.itemId))
    .innerJoin(
      units,
      eq(units.id, sql`coalesce(${projectVariationLines.unitId}, ${items.unitId})`),
    )
    .leftJoin(
      itemBrandOfferings,
      eq(itemBrandOfferings.id, projectVariationLines.brandOfferingId),
    )
    .leftJoin(brands, eq(brands.id, itemBrandOfferings.brandId))
    .where(
      and(
        eq(projectVariations.companyId, companyId),
        eq(projectVariations.projectId, projectId),
        eq(projectVariations.status, "customer_approved"),
      ),
    )
    .orderBy(asc(projectVariationLines.lineNumber), asc(projectVariationLines.id));

  for (const vLine of approvedVariationLines) {
    const brandOfferingId = vLine.brandOfferingId ?? null;
    const exactKey = boqScopeKey(vLine.itemId, brandOfferingId);
    let targetKey = accumulators.has(exactKey) ? exactKey : null;
    if (!targetKey && !brandOfferingId) {
      const existingKeys = itemKeysMap.get(vLine.itemId);
      if (existingKeys && existingKeys.size === 1) {
        const [onlyKey] = existingKeys;
        if (onlyKey) targetKey = onlyKey;
      }
    }
    const finalKey = targetKey ?? exactKey;
    variationLineScopeMap.set(vLine.variationLineId, finalKey);
    registerScopeKey(vLine.itemId, finalKey);

    const existing = accumulators.get(finalKey);
    if (existing) {
      existing.variationLineIds.push(vLine.variationLineId);
      existing.variationApproved = existing.variationApproved.plus(
        vLine.quantity,
      );
      continue;
    }

    accumulators.set(finalKey, {
      projectId,
      quotationRevisionId: baseline.quotationRevisionId,
      quotationLineIds: [],
      variationLineIds: [vLine.variationLineId],
      isVariationOnly: true,
      itemId: vLine.itemId,
      itemCode: vLine.itemCode,
      itemName: vLine.itemName,
      unitId: vLine.unitId,
      unitSymbol: vLine.unitSymbol,
      section: "Variation Scope",
      brandOfferingId,
      brandId: vLine.brandId ?? null,
      brandName: vLine.brandName ?? null,
      baseApproved: new Decimal(0),
      variationApproved: new Decimal(vLine.quantity),
      grossDelivered: new Decimal(0),
      usableReturned: new Decimal(0),
      damagedReturned: new Decimal(0),
      pending: new Decimal(0),
      consumed: new Decimal(0),
    });
  }

  const uniqueItemScopeMap = new Map<string, string>();
  for (const [itemId, keys] of itemKeysMap.entries()) {
    if (keys.size === 1) {
      const [onlyKey] = keys;
      if (onlyKey) uniqueItemScopeMap.set(itemId, onlyKey);
    }
  }

  const resolveScopeKey = (
    quotationLineId: string | null | undefined,
    itemId: string,
    brandOfferingId: string | null | undefined,
    variationLineId?: string | null,
  ): string | null => {
    if (quotationLineId) {
      const byQLine = quotationLineScopeMap.get(quotationLineId);
      if (byQLine) return byQLine;
    }
    if (variationLineId) {
      const byVLine = variationLineScopeMap.get(variationLineId);
      if (byVLine) return byVLine;
    }
    const exactKey = boqScopeKey(itemId, brandOfferingId ?? null);
    if (accumulators.has(exactKey)) return exactKey;
    return uniqueItemScopeMap.get(itemId) ?? null;
  };

  const activeStatusesSql = sql.join(
    ACTIVE_BOQ_MIR_STATUSES.map((status) => sql`${status}`),
    sql`, `,
  );

  if (accumulators.size === 0) {
    return [];
  }

  // 1. Open BOQ-scope MIR lines (un-dispatched and not covered by po_direct in-transit quantities)
  const mirLineRows = await tx
    .select({
      quotationLineId: materialIssueRequestLines.quotationLineId,
      variationLineId: materialIssueRequestLines.variationLineId,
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

  for (const row of mirLineRows) {
    const key = resolveScopeKey(
      row.quotationLineId,
      row.itemId,
      row.brandOfferingId,
      row.variationLineId,
    );
    const acc = key ? accumulators.get(key) : undefined;
    if (!acc) continue;
    const unDispatched = Decimal.max(
      new Decimal(0),
      new Decimal(row.requestedQty)
        .minus(row.dispatchedQty)
        .minus(row.directInTransitQty ?? "0")
        .minus(row.directFulfilledQty ?? "0"),
    );
    acc.pending = acc.pending.plus(unDispatched);
  }

  // 2. BOQ-scope Delivery Challans:
  // - store_mir / discrepancy_replacement:
  //   - dispatched => in-transit pending
  //   - discrepancy_pending => verifiedReceivedQty in grossDelivered + damagedOrShortQty stays pending until resolved
  //   - verified / resolved => verifiedReceivedQty in grossDelivered
  // - po_direct:
  //   - dispatched => in-transit pending (avoiding double-count via MIR directInTransitQty)
  //   - NEVER included in grossDelivered (linked direct_to_site GRN already accounts for delivered qty)
  const dcLineRows = await tx
    .select({
      sourceType: deliveryChallans.sourceType,
      dcStatus: deliveryChallans.status,
      quotationLineId: sql<string | null>`coalesce(${materialIssueRequestLines.quotationLineId}, ${purchaseOrderLines.quotationLineId})`,
      variationLineId: sql<string | null>`coalesce(${materialIssueRequestLines.variationLineId}, ${purchaseOrderLines.variationLineId})`,
      itemId: deliveryChallanLines.itemId,
      brandOfferingId: deliveryChallanLines.brandOfferingId,
      dispatchedQty: deliveryChallanLines.dispatchedQty,
      verifiedReceivedQty: deliveryChallanLines.verifiedReceivedQty,
      damagedOrShortQty: deliveryChallanLines.damagedOrShortQty,
    })
    .from(deliveryChallanLines)
    .innerJoin(
      deliveryChallans,
      eq(deliveryChallans.id, deliveryChallanLines.dcId),
    )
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
        ne(deliveryChallans.status, "cancelled"),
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

  for (const row of dcLineRows) {
    const key = resolveScopeKey(
      row.quotationLineId,
      row.itemId,
      row.brandOfferingId,
      row.variationLineId,
    );
    const acc = key ? accumulators.get(key) : undefined;
    if (!acc) continue;

    if (row.sourceType === "po_direct") {
      if (row.dcStatus === "dispatched") {
        acc.pending = acc.pending.plus(row.dispatchedQty);
      }
      continue;
    }

    if (row.dcStatus === "dispatched") {
      acc.pending = acc.pending.plus(row.dispatchedQty);
    } else if (row.dcStatus === "discrepancy_pending") {
      acc.grossDelivered = acc.grossDelivered.plus(row.verifiedReceivedQty);
      acc.pending = acc.pending.plus(row.damagedOrShortQty);
    } else if (row.dcStatus === "verified" || row.dcStatus === "resolved") {
      acc.grossDelivered = acc.grossDelivered.plus(row.verifiedReceivedQty);
    }
  }

  // 3. Direct-to-site PO GRNs (counted ONLY once posted to stock ledger, excluding site_consumable POs)
  const directGrnRows = await tx
    .select({
      quotationLineId: purchaseOrderLines.quotationLineId,
      variationLineId: purchaseOrderLines.variationLineId,
      itemId: purchaseOrderLines.itemId,
      brandOfferingId: purchaseOrderLines.brandOfferingId,
      postedQty: stockLedgerEntries.quantity,
    })
    .from(stockLedgerEntries)
    .innerJoin(
      goodsReceiptLines,
      eq(goodsReceiptLines.id, stockLedgerEntries.sourceId),
    )
    .innerJoin(
      goodsReceipts,
      eq(goodsReceipts.id, goodsReceiptLines.goodsReceiptId),
    )
    .innerJoin(
      purchaseOrderLines,
      eq(purchaseOrderLines.id, goodsReceiptLines.purchaseOrderLineId),
    )
    .innerJoin(
      purchaseOrders,
      eq(purchaseOrders.id, purchaseOrderLines.purchaseOrderId),
    )
    .leftJoin(
      procurementRequisitions,
      eq(procurementRequisitions.id, purchaseOrders.requisitionId),
    )
    .where(
      and(
        eq(stockLedgerEntries.companyId, companyId),
        eq(stockLedgerEntries.sourceType, "goods_receipt_line"),
        eq(stockLedgerEntries.direction, "in"),
        eq(purchaseOrders.projectId, projectId),
        eq(purchaseOrderLines.destinationType, "direct_to_site"),
        inArray(goodsReceipts.status, ["accepted", "partially_rejected"]),
        or(
          isNull(procurementRequisitions.id),
          eq(procurementRequisitions.requestCategory, "boq_scope"),
        ),
      ),
    );

  for (const row of directGrnRows) {
    const key = resolveScopeKey(
      row.quotationLineId,
      row.itemId,
      row.brandOfferingId,
      row.variationLineId,
    );
    const acc = key ? accumulators.get(key) : undefined;
    if (!acc) continue;
    acc.grossDelivered = acc.grossDelivered.plus(row.postedQty);
  }

  // 4. Verified Site Returns to Store ('usable' reopens requestable; 'damaged' quarantines to DAMAGED without reopening BOQ capacity)
  const returnRows = await tx
    .select({
      itemId: siteReturnLines.itemId,
      brandOfferingId: siteReturnLines.brandOfferingId,
      quantity: siteReturnLines.quantity,
      returnCondition: siteReturnLines.returnCondition,
    })
    .from(siteReturnLines)
    .innerJoin(siteReturns, eq(siteReturns.id, siteReturnLines.siteReturnId))
    .where(
      and(
        eq(siteReturns.companyId, companyId),
        eq(siteReturns.projectId, projectId),
        eq(siteReturns.status, "accepted"),
      ),
    );

  for (const row of returnRows) {
    const key = resolveScopeKey(null, row.itemId, row.brandOfferingId);
    const acc = key ? accumulators.get(key) : undefined;
    if (!acc) continue;
    if (row.returnCondition === "damaged") {
      acc.damagedReturned = acc.damagedReturned.plus(row.quantity);
    } else {
      acc.usableReturned = acc.usableReturned.plus(row.quantity);
    }
  }

  // 5. Posted, unreversed DPR material consumption
  const consumptionRows = await tx
    .select({
      itemId: dailyReportMaterialConsumption.itemId,
      brandOfferingId: dailyReportMaterialConsumption.brandOfferingId,
      quantityConsumed: dailyReportMaterialConsumption.quantityConsumed,
    })
    .from(dailyReportMaterialConsumption)
    .where(
      and(
        eq(dailyReportMaterialConsumption.companyId, companyId),
        eq(dailyReportMaterialConsumption.projectId, projectId),
        isNotNull(dailyReportMaterialConsumption.stockLedgerEntryId),
        eq(dailyReportMaterialConsumption.isReversed, false),
      ),
    );

  for (const row of consumptionRows) {
    const key = resolveScopeKey(null, row.itemId, row.brandOfferingId);
    const acc = key ? accumulators.get(key) : undefined;
    if (!acc) continue;
    acc.consumed = acc.consumed.plus(row.quantityConsumed);
  }

  return Array.from(accumulators.values())
    .map((acc) => {
      const approved = Decimal.max(
        new Decimal(0),
        acc.baseApproved.plus(acc.variationApproved),
      );
      const returned = acc.usableReturned.plus(acc.damagedReturned);
      const netDelivered = Decimal.max(
        new Decimal(0),
        acc.grossDelivered.minus(returned),
      );
      // Damaged returns reduce onSite to 0 without reopening BOQ requestable replacement capacity
      const effectiveDeliveredForRequestable = Decimal.max(
        new Decimal(0),
        acc.grossDelivered.minus(acc.usableReturned),
      );
      const requestable = Decimal.max(
        new Decimal(0),
        approved.minus(effectiveDeliveredForRequestable).minus(acc.pending),
      );
      const onSite = Decimal.max(
        new Decimal(0),
        netDelivered.minus(acc.consumed),
      );

      return {
        projectId: acc.projectId,
        quotationRevisionId: acc.quotationRevisionId,
        quotationLineIds: acc.quotationLineIds,
        variationLineIds: acc.variationLineIds,
        isVariationOnly: acc.isVariationOnly,
        itemId: acc.itemId,
        itemCode: acc.itemCode,
        itemName: acc.itemName,
        unitId: acc.unitId,
        unitSymbol: acc.unitSymbol,
        section: acc.section,
        brandOfferingId: acc.brandOfferingId,
        brandId: acc.brandId,
        brandName: acc.brandName,
        baseApproved: acc.baseApproved.toFixed(4),
        variationApproved: acc.variationApproved.toFixed(4),
        approved: approved.toFixed(4),
        grossDelivered: acc.grossDelivered.toFixed(4),
        usableReturned: acc.usableReturned.toFixed(4),
        damagedReturned: acc.damagedReturned.toFixed(4),
        returned: returned.toFixed(4),
        netDelivered: netDelivered.toFixed(4),
        pending: acc.pending.toFixed(4),
        requestable: requestable.toFixed(4),
        consumed: acc.consumed.toFixed(4),
        onSite: onSite.toFixed(4),
      };
    })
    .filter(
      (b) =>
        !b.isVariationOnly ||
        new Decimal(b.approved).gt(0) ||
        new Decimal(b.grossDelivered).gt(0) ||
        new Decimal(b.pending).gt(0) ||
        new Decimal(b.consumed).gt(0),
    );
}
