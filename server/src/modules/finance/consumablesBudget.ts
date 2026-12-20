import { Decimal } from 'decimal.js';
import { and, desc, eq, inArray, isNotNull, ne, sql } from 'drizzle-orm';
import type { DatabaseExecutor } from '../../infrastructure/database/db.js';
import {
  itemRateVersions,
  materialIssueRequestLines,
  materialIssueRequests,
  procurementRequisitions,
  projectCommercialBaselines,
  purchaseOrders,
  quotationLines,
  quotationRevisions,
  stockLedgerEntries,
} from '../../infrastructure/database/schema/index.js';

export interface ConsumablesBudgetSummary {
  spentSoFar: string;
  allowance: string;
  willExceedAllowance: boolean;
}

export interface MirCostLineInput {
  itemId: string;
  brandOfferingId?: string | null;
  requestedQty: string;
}

async function buildItemUnitCostMapInTx(
  tx: DatabaseExecutor,
  companyId: string,
  itemIds: string[],
  preferredWarehouseId?: string,
): Promise<Map<string, Decimal>> {
  const uniqueItemIds = Array.from(new Set(itemIds));
  const costMap = new Map<string, Decimal>();
  if (uniqueItemIds.length === 0) return costMap;

  const [ledgerRows, rateRows] = await Promise.all([
    tx
      .select({
        warehouseId: stockLedgerEntries.warehouseId,
        itemId: stockLedgerEntries.itemId,
        brandOfferingId: stockLedgerEntries.brandOfferingId,
        unitCost: stockLedgerEntries.unitCost,
      })
      .from(stockLedgerEntries)
      .where(
        and(
          eq(stockLedgerEntries.companyId, companyId),
          inArray(stockLedgerEntries.itemId, uniqueItemIds),
          isNotNull(stockLedgerEntries.unitCost),
        ),
      )
      .orderBy(desc(stockLedgerEntries.postingDate), desc(stockLedgerEntries.createdAt)),
    tx
      .select({
        itemId: itemRateVersions.itemId,
        supplyRate: itemRateVersions.supplyRate,
        labourRate: itemRateVersions.labourRate,
        miscellaneousRate: itemRateVersions.miscellaneousRate,
      })
      .from(itemRateVersions)
      .where(
        and(
          eq(itemRateVersions.companyId, companyId),
          inArray(itemRateVersions.itemId, uniqueItemIds),
        ),
      )
      .orderBy(desc(itemRateVersions.effectiveFrom), desc(itemRateVersions.createdAt)),
  ]);

  const whOfferingMap = new Map<string, Decimal>();
  const whItemMap = new Map<string, Decimal>();
  const offeringMap = new Map<string, Decimal>();
  const itemLedgerMap = new Map<string, Decimal>();

  for (const row of ledgerRows) {
    if (!row.unitCost) continue;
    const cost = new Decimal(row.unitCost);
    if (cost.lt(0)) continue;
    const whOfferingKey = `${row.warehouseId}::${row.itemId}::${row.brandOfferingId ?? ''}`;
    if (!whOfferingMap.has(whOfferingKey)) whOfferingMap.set(whOfferingKey, cost);
    const whItemKey = `${row.warehouseId}::${row.itemId}`;
    if (!whItemMap.has(whItemKey)) whItemMap.set(whItemKey, cost);
    const offKey = `${row.itemId}::${row.brandOfferingId ?? ''}`;
    if (!offeringMap.has(offKey)) offeringMap.set(offKey, cost);
    if (!itemLedgerMap.has(row.itemId)) itemLedgerMap.set(row.itemId, cost);
  }

  const rateMap = new Map<string, Decimal>();
  for (const row of rateRows) {
    if (!rateMap.has(row.itemId)) {
      rateMap.set(
        row.itemId,
        new Decimal(row.supplyRate).plus(row.labourRate).plus(row.miscellaneousRate),
      );
    }
  }

  for (const itemId of uniqueItemIds) {
    const resolved =
      (preferredWarehouseId ? whItemMap.get(`${preferredWarehouseId}::${itemId}`) : undefined) ??
      itemLedgerMap.get(itemId) ??
      rateMap.get(itemId) ??
      new Decimal(0);
    costMap.set(itemId, resolved);
  }

  // Store compound keys for exact warehouse/offering lookups when queried via helper
  for (const [k, v] of whOfferingMap) costMap.set(`wh_off::${k}`, v);
  for (const [k, v] of offeringMap) costMap.set(`off::${k}`, v);
  return costMap;
}

function resolveUnitCost(
  costMap: Map<string, Decimal>,
  itemId: string,
  warehouseId?: string,
  brandOfferingId?: string | null,
): Decimal {
  if (warehouseId) {
    const whOff = costMap.get(`wh_off::${warehouseId}::${itemId}::${brandOfferingId ?? ''}`);
    if (whOff) return whOff;
  }
  const off = costMap.get(`off::${itemId}::${brandOfferingId ?? ''}`);
  if (off) return off;
  return costMap.get(itemId) ?? new Decimal(0);
}

/**
 * Estimates stock value for candidate MIR lines before/during MIR creation using the latest
 * stock ledger unit cost in the warehouse, falling back to item rate versions.
 */
export async function estimateMirConsumablesCostInTx(
  tx: DatabaseExecutor,
  companyId: string,
  warehouseId: string,
  lines: MirCostLineInput[],
): Promise<string> {
  if (lines.length === 0) return '0.00';
  const costMap = await buildItemUnitCostMapInTx(
    tx,
    companyId,
    lines.map((line) => line.itemId),
    warehouseId,
  );
  const total = lines.reduce((sum, line) => {
    const unitCost = resolveUnitCost(costMap, line.itemId, warehouseId, line.brandOfferingId);
    return sum.plus(new Decimal(line.requestedQty).mul(unitCost));
  }, new Decimal(0));
  return total.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
}

/**
 * Computes live project site-consumables spend vs. the Accepted quotation's miscellaneous
 * rate allowance using decimal.js with half-up paisa rounding.
 */
export async function computeProjectConsumablesBudgetInTx(
  tx: DatabaseExecutor,
  companyId: string,
  projectId: string,
  additionalEstimatedSpend: string | Decimal = '0',
): Promise<ConsumablesBudgetSummary> {
  const [baseline] = await tx
    .select({ quotationRevisionId: projectCommercialBaselines.quotationRevisionId })
    .from(projectCommercialBaselines)
    .innerJoin(
      quotationRevisions,
      and(
        eq(quotationRevisions.id, projectCommercialBaselines.quotationRevisionId),
        eq(quotationRevisions.companyId, companyId),
        eq(quotationRevisions.status, 'accepted'),
      ),
    )
    .where(
      and(
        eq(projectCommercialBaselines.companyId, companyId),
        eq(projectCommercialBaselines.projectId, projectId),
      ),
    )
    .limit(1);

  const [acceptedLines, consumablePoRows, consumableMirLines] = await Promise.all([
    baseline
      ? tx
          .select({
            quantity: quotationLines.quantity,
            miscellaneousRate: quotationLines.miscellaneousRate,
          })
          .from(quotationLines)
          .where(
            and(
              eq(quotationLines.companyId, companyId),
              eq(quotationLines.quotationRevisionId, baseline.quotationRevisionId),
            ),
          )
      : Promise.resolve([]),
    tx
      .select({
        grandTotal: purchaseOrders.grandTotal,
      })
      .from(purchaseOrders)
      .innerJoin(
        procurementRequisitions,
        and(
          eq(procurementRequisitions.id, purchaseOrders.requisitionId),
          eq(procurementRequisitions.companyId, companyId),
        ),
      )
      .where(
        and(
          eq(purchaseOrders.companyId, companyId),
          eq(purchaseOrders.projectId, projectId),
          eq(procurementRequisitions.requestCategory, 'site_consumable'),
          ne(purchaseOrders.status, 'cancelled'),
          sql`${purchaseOrders.status} <> 'draft'`,
        ),
      ),
    tx
      .select({
        warehouseId: materialIssueRequests.warehouseId,
        itemId: materialIssueRequestLines.itemId,
        brandOfferingId: materialIssueRequestLines.brandOfferingId,
        requestedQty: materialIssueRequestLines.requestedQty,
      })
      .from(materialIssueRequestLines)
      .innerJoin(
        materialIssueRequests,
        and(
          eq(materialIssueRequests.id, materialIssueRequestLines.mirId),
          eq(materialIssueRequests.companyId, companyId),
        ),
      )
      .where(
        and(
          eq(materialIssueRequestLines.companyId, companyId),
          eq(materialIssueRequests.projectId, projectId),
          eq(materialIssueRequests.requestCategory, 'site_consumable'),
          ne(materialIssueRequests.status, 'cancelled'),
        ),
      ),
  ]);

  const allowance = acceptedLines
    .reduce(
      (sum, line) => sum.plus(new Decimal(line.quantity).mul(line.miscellaneousRate)),
      new Decimal(0),
    )
    .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

  const poSpend = consumablePoRows.reduce(
    (sum, po) => sum.plus(po.grandTotal),
    new Decimal(0),
  );

  const costMap = await buildItemUnitCostMapInTx(
    tx,
    companyId,
    consumableMirLines.map((line) => line.itemId),
  );
  const mirSpend = consumableMirLines.reduce((sum, line) => {
    const unitCost = resolveUnitCost(
      costMap,
      line.itemId,
      line.warehouseId,
      line.brandOfferingId,
    );
    return sum.plus(new Decimal(line.requestedQty).mul(unitCost));
  }, new Decimal(0));

  const spentSoFar = poSpend.plus(mirSpend).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  const projectedSpend = spentSoFar
    .plus(additionalEstimatedSpend)
    .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

  return {
    spentSoFar: spentSoFar.toFixed(2),
    allowance: allowance.toFixed(2),
    willExceedAllowance: projectedSpend.gt(allowance),
  };
}
