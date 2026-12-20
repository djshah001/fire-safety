import { Decimal } from 'decimal.js';
import { NotFoundError } from '../../core/errors/appError.js';
import type { AuthenticatedPrincipal } from '../auth/auth.types.js';
import { FinanceRepository } from './finance.repository.js';
import { assertFinancePermission, assertFinanceProjectScope } from './financeScope.js';

export class FinancePnlService {
  constructor(private readonly repo: FinanceRepository) {}

  async getProjectPnl(principal: AuthenticatedPrincipal, projectId: string) {
    assertFinancePermission(principal, 'finance.pnl.read');
    await assertFinanceProjectScope(this.repo, principal, projectId);

    const projectCtx = await this.repo.findCompanyAndProjectContext(principal.companyId, projectId);
    if (!projectCtx) throw new NotFoundError('Project not found.');

    const inputs = await this.repo.getProjectPnlInputs(principal.companyId, projectId);

    // Revenue Side
    const originalContractValue = new Decimal(
      projectCtx.originalContractValue ?? projectCtx.quotationGrandTotal ?? '0',
    ).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    const variationCostDelta = new Decimal(projectCtx.variationCostDelta ?? '0').toDecimalPlaces(
      2,
      Decimal.ROUND_HALF_UP,
    );
    const revisedContractValue = projectCtx.revisedContractValue
      ? new Decimal(projectCtx.revisedContractValue).toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
      : originalContractValue.plus(variationCostDelta).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

    const validInvoices = inputs.projectInvoices.filter((inv) =>
      ['issued', 'partially_paid', 'paid'].includes(inv.status),
    );
    const totalInvoiced = validInvoices
      .reduce((acc, inv) => acc.plus(inv.grandTotal), new Decimal(0))
      .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    const totalCreditNotes = inputs.projectCreditNotes
      .reduce((acc, cn) => acc.plus(cn.totalAmount), new Decimal(0))
      .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    const netBilled = totalInvoiced.minus(totalCreditNotes).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    const totalRetentionHeld = validInvoices
      .reduce((acc, inv) => acc.plus(inv.retentionAmount), new Decimal(0))
      .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    const outstandingReceivables = validInvoices
      .reduce((acc, inv) => acc.plus(inv.balanceDue), new Decimal(0))
      .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

    const verifiedReceipts = inputs.projectReceipts.filter((r) => r.status === 'verified');
    const collectedCash = verifiedReceipts
      .filter((r) => r.paymentBucket === 'cash')
      .reduce((acc, r) => acc.plus(r.amount), new Decimal(0))
      .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    const collectedNonCash = verifiedReceipts
      .filter((r) => r.paymentBucket === 'non_cash')
      .reduce((acc, r) => acc.plus(r.amount), new Decimal(0))
      .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    const totalCollected = collectedCash.plus(collectedNonCash).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    const unallocatedAdvances = verifiedReceipts
      .reduce((acc, r) => acc.plus(r.unallocatedAmount), new Decimal(0))
      .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

    const cashPct = projectCtx.cashPercentage ? new Decimal(projectCtx.cashPercentage) : null;
    const nonCashPct = projectCtx.nonCashPercentage
      ? new Decimal(projectCtx.nonCashPercentage)
      : null;
    const plannedCashAmount = cashPct
      ? revisedContractValue.mul(cashPct).div(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
      : null;
    const plannedNonCashAmount = nonCashPct
      ? revisedContractValue.mul(nonCashPct).div(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
      : null;

    // Cost Side
    const activePos = inputs.projectPos.filter(
      (po) => !['draft', 'cancelled'].includes(po.status),
    );
    const poCommitments = activePos
      .reduce((acc, po) => acc.plus(po.grandTotal), new Decimal(0))
      .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

    const approvedBills = inputs.projectVendorBills.filter((vb) =>
      ['approved', 'partially_paid', 'paid'].includes(vb.status),
    );
    const approvedVendorBills = approvedBills
      .reduce((acc, vb) => acc.plus(vb.grandTotal), new Decimal(0))
      .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    const vendorBillsPaid = approvedBills
      .reduce((acc, vb) => acc.plus(vb.amountPaid), new Decimal(0))
      .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    const unpaidVendorPayables = approvedBills
      .reduce((acc, vb) => acc.plus(vb.balanceDue), new Decimal(0))
      .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

    const fallbackRateMap = new Map<string, Decimal>();
    for (const rate of inputs.fallbackRates ?? []) {
      if (!fallbackRateMap.has(rate.itemId)) {
        fallbackRateMap.set(
          rate.itemId,
          new Decimal(rate.supplyRate).plus(rate.labourRate),
        );
      }
    }

    const mirLedgerCostMap = new Map<string, Decimal>();
    for (const row of (inputs as { mirLedgerCosts?: Array<{ warehouseId: string; itemId: string; brandOfferingId?: string | null; unitCost: string | null }> }).mirLedgerCosts ?? []) {
      if (!row.unitCost) continue;
      const cost = new Decimal(row.unitCost);
      const exactKey = `${row.warehouseId}::${row.itemId}::${row.brandOfferingId ?? ''}`;
      if (!mirLedgerCostMap.has(exactKey)) mirLedgerCostMap.set(exactKey, cost);
      const itemKey = row.itemId;
      if (!mirLedgerCostMap.has(itemKey)) mirLedgerCostMap.set(itemKey, cost);
    }

    const resolveMirUnitCost = (warehouseId: string, itemId: string, brandOfferingId?: string | null) =>
      mirLedgerCostMap.get(`${warehouseId}::${itemId}::${brandOfferingId ?? ''}`) ??
      mirLedgerCostMap.get(itemId) ??
      fallbackRateMap.get(itemId) ??
      new Decimal(0);

    const siteConsumedStockValue = inputs.siteConsumptionEntries
      .reduce((acc, entry) => {
        const unitCost = entry.unitCost
          ? new Decimal(entry.unitCost)
          : fallbackRateMap.get(entry.itemId) ?? new Decimal(0);
        const lineVal = new Decimal(entry.quantity).mul(unitCost);
        return entry.sourceType === 'site_consumption_reversal'
          ? acc.minus(lineVal)
          : acc.plus(lineVal);
      }, new Decimal(0))
      .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

    const siteConsumablePoCost = activePos
      .filter((po) => (po as { requestCategory?: string }).requestCategory === 'site_consumable')
      .reduce((acc, po) => acc.plus(po.grandTotal), new Decimal(0))
      .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

    const activeMirLines = ((inputs as {
      projectMirLines?: Array<{
        mirStatus: string;
        warehouseId: string;
        requestCategory: string;
        quotationLineId: string | null;
        itemId: string;
        brandOfferingId?: string | null;
        requestedQty: string;
      }>;
    }).projectMirLines ?? []).filter((line) => line.mirStatus !== 'cancelled');

    const siteConsumableMirCost = activeMirLines
      .filter((line) => line.requestCategory === 'site_consumable')
      .reduce(
        (acc, line) =>
          acc.plus(
            new Decimal(line.requestedQty).mul(
              resolveMirUnitCost(line.warehouseId, line.itemId, line.brandOfferingId),
            ),
          ),
        new Decimal(0),
      )
      .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

    const consumablesSpent = siteConsumablePoCost
      .plus(siteConsumableMirCost)
      .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

    const acceptedQuotationLines = (inputs as {
      acceptedQuotationLines?: Array<{
        id: string;
        parentLineId: string | null;
        lineVisibility: string;
        bundlePricingMode: string;
        lineNumber: number;
        itemCodeSnapshot: string;
        itemNameSnapshot: string;
        quantity: string;
        miscellaneousRate: string;
        lineTotal: string;
      }>;
    }).acceptedQuotationLines ?? [];

    const projectMiscAllowance = acceptedQuotationLines
      .reduce(
        (acc, line) => acc.plus(new Decimal(line.quantity).mul(line.miscellaneousRate)),
        new Decimal(0),
      )
      .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

    // Bundle Cost Variance Rollup: aggregate PO + MIR costs for internal_bundled children onto their parent line
    const rootByQuotationLineId = new Map<string, string>();
    const childrenByParentId = new Map<string, typeof acceptedQuotationLines>();
    for (const qLine of acceptedQuotationLines) {
      const rootId = qLine.parentLineId ?? qLine.id;
      rootByQuotationLineId.set(qLine.id, rootId);
      if (qLine.parentLineId) {
        const list = childrenByParentId.get(qLine.parentLineId) ?? [];
        list.push(qLine);
        childrenByParentId.set(qLine.parentLineId, list);
      }
    }

    const poCostByRootLine = new Map<string, Decimal>();
    for (const poLine of (inputs as {
      projectPoLines?: Array<{
        poStatus: string;
        quotationLineId: string | null;
        lineTotal: string;
      }>;
    }).projectPoLines ?? []) {
      if (['draft', 'cancelled'].includes(poLine.poStatus) || !poLine.quotationLineId) continue;
      const rootId = rootByQuotationLineId.get(poLine.quotationLineId) ?? poLine.quotationLineId;
      poCostByRootLine.set(rootId, (poCostByRootLine.get(rootId) ?? new Decimal(0)).plus(poLine.lineTotal));
    }

    const mirCostByRootLine = new Map<string, Decimal>();
    for (const mirLine of activeMirLines) {
      if (!mirLine.quotationLineId) continue;
      const rootId = rootByQuotationLineId.get(mirLine.quotationLineId) ?? mirLine.quotationLineId;
      const val = new Decimal(mirLine.requestedQty).mul(
        resolveMirUnitCost(mirLine.warehouseId, mirLine.itemId, mirLine.brandOfferingId),
      );
      mirCostByRootLine.set(rootId, (mirCostByRootLine.get(rootId) ?? new Decimal(0)).plus(val));
    }

    const bundleCostVariances = acceptedQuotationLines
      .filter((line) => !line.parentLineId && (childrenByParentId.get(line.id)?.length ?? 0) > 0)
      .map((parent) => {
        const children = childrenByParentId.get(parent.id) ?? [];
        const quotedRevenue = new Decimal(parent.lineTotal)
          .plus(children.reduce((sum, c) => sum.plus(c.lineTotal), new Decimal(0)))
          .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
        const actualPoCost = (poCostByRootLine.get(parent.id) ?? new Decimal(0)).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
        const actualMirCost = (mirCostByRootLine.get(parent.id) ?? new Decimal(0)).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
        const actualBundledCost = actualPoCost.plus(actualMirCost).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
        const variance = quotedRevenue.minus(actualBundledCost).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
        return {
          parentQuotationLineId: parent.id,
          lineNumber: parent.lineNumber,
          itemCode: parent.itemCodeSnapshot,
          itemName: parent.itemNameSnapshot,
          bundlePricingMode: parent.bundlePricingMode,
          childCount: children.length,
          quotedRevenue: quotedRevenue.toFixed(2),
          actualPoCost: actualPoCost.toFixed(2),
          actualMirCost: actualMirCost.toFixed(2),
          actualBundledCost: actualBundledCost.toFixed(2),
          variance: variance.toFixed(2),
        };
      });

    const projectMaterialCost = Decimal.max(poCommitments, approvedVendorBills)
      .plus(siteConsumedStockValue)
      .plus(siteConsumableMirCost)
      .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

    const approvedPettyExpenses = inputs.projectPettyExpenses
      .filter((e) => e.status === 'approved' || e.status === 'reimbursed')
      .reduce((acc, e) => acc.plus(e.amount), new Decimal(0))
      .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

    const totalActualCost = approvedVendorBills
      .plus(siteConsumedStockValue)
      .plus(siteConsumableMirCost)
      .plus(approvedPettyExpenses)
      .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

    // Margins
    const projectedCost = projectMaterialCost.plus(approvedPettyExpenses);
    const projectedGrossMargin = revisedContractValue
      .minus(projectedCost)
      .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    const projectedMarginPercent = revisedContractValue.gt(0)
      ? projectedGrossMargin.div(revisedContractValue).mul(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
      : new Decimal(0);

    const realizedGrossMargin = netBilled
      .minus(totalActualCost)
      .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    const realizedMarginPercent = netBilled.gt(0)
      ? realizedGrossMargin.div(netBilled).mul(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
      : new Decimal(0);

    return {
      projectId: projectCtx.projectId,
      projectNumber: projectCtx.projectNumber,
      projectTitle: projectCtx.projectTitle,
      currency: 'INR',
      revenue: {
        originalContractValue: originalContractValue.toFixed(2),
        variationCostDelta: variationCostDelta.toFixed(2),
        revisedContractValue: revisedContractValue.toFixed(2),
        totalInvoiced: totalInvoiced.toFixed(2),
        totalCreditNotes: totalCreditNotes.toFixed(2),
        netBilled: netBilled.toFixed(2),
        totalRetentionHeld: totalRetentionHeld.toFixed(2),
        outstandingReceivables: outstandingReceivables.toFixed(2),
      },
      collections: {
        collectedCash: collectedCash.toFixed(2),
        collectedNonCash: collectedNonCash.toFixed(2),
        totalCollected: totalCollected.toFixed(2),
        unallocatedAdvances: unallocatedAdvances.toFixed(2),
        paymentPlan: {
          cashPercentage: cashPct ? cashPct.toFixed(2) : null,
          nonCashPercentage: nonCashPct ? nonCashPct.toFixed(2) : null,
          plannedCashAmount: plannedCashAmount ? plannedCashAmount.toFixed(2) : null,
          plannedNonCashAmount: plannedNonCashAmount ? plannedNonCashAmount.toFixed(2) : null,
          isProvisionalPlan: !projectCtx.quotationRevisionId,
        },
      },
      costs: {
        poCommitments: poCommitments.toFixed(2),
        approvedVendorBills: approvedVendorBills.toFixed(2),
        vendorBillsPaid: vendorBillsPaid.toFixed(2),
        unpaidVendorPayables: unpaidVendorPayables.toFixed(2),
        siteConsumedStockValue: siteConsumedStockValue.toFixed(2),
        siteConsumablePoCost: siteConsumablePoCost.toFixed(2),
        siteConsumableMirCost: siteConsumableMirCost.toFixed(2),
        projectMaterialCost: projectMaterialCost.toFixed(2),
        consumablesSpent: consumablesSpent.toFixed(2),
        projectMiscAllowance: projectMiscAllowance.toFixed(2),
        approvedPettyExpenses: approvedPettyExpenses.toFixed(2),
        totalActualCost: totalActualCost.toFixed(2),
      },
      bundleCostVariances,
      margins: {
        projectedGrossMargin: projectedGrossMargin.toFixed(2),
        projectedMarginPercent: projectedMarginPercent.toFixed(2),
        realizedGrossMargin: realizedGrossMargin.toFixed(2),
        realizedMarginPercent: realizedMarginPercent.toFixed(2),
      },
      billableMilestones: inputs.billableMilestones.filter(
        (m) => m.billingStatus === 'ready_for_invoicing',
      ),
    };
  }
}
