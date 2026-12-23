import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AuthenticatedPrincipal } from '../auth/auth.types.js';
import { QuotationService } from './quotation.service.js';

const companyId = '00000000-0000-4000-8000-000000000001';
const jobId = '00000000-0000-4000-8000-000000000002';
const quotationId = '00000000-0000-4000-8000-000000000003';
const revisionId = '00000000-0000-4000-8000-000000000004';
const lineId = '00000000-0000-4000-8000-000000000005';
const boqLineId = '00000000-0000-4000-8000-000000000006';
const offering1Id = '00000000-0000-4000-8000-000000000007';
const offering2Id = '00000000-0000-4000-8000-000000000008';
const costOpt1Id = '00000000-0000-4000-8000-000000000009';
const costOpt2Id = '00000000-0000-4000-8000-000000000010';
const userId = '00000000-0000-4000-8000-000000000099';

const salesPrincipal: AuthenticatedPrincipal = {
  sessionId: 'sess-1',
  userId,
  companyId,
  name: 'Purchase Executive',
  email: 'purchase@example.test',
  mustChangePassword: false,
  grants: [
    { permissionCode: 'engineering.quotation.read', scopeKind: 'company', scopeId: null, source: 'role' },
    { permissionCode: 'engineering.quotation.write', scopeKind: 'company', scopeId: null, source: 'role' },
  ],
};

function makeFakeDb() {
  return {
    transaction: async <T>(fn: (tx: never) => Promise<T>) => fn({} as never),
  } as never;
}

describe('quotationService inline pricing workflow', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('recalculates line markup, unit rate, line amount, and revision totals on batch inline save', async () => {
    const updateLine = vi.fn().mockImplementation(async (_c, _r, _l, _v, values) => ({
      id: lineId,
      rowVersion: 2,
      ...values,
    }));
    const updateDraft = vi.fn().mockImplementation(async (_c, _r, _v, values) => ({
      id: revisionId,
      rowVersion: 2,
      ...values,
    }));
    const addContributor = vi.fn().mockResolvedValue(undefined);
    const appendAuditEvent = vi.fn().mockResolvedValue({});

    const service = new QuotationService(makeFakeDb());

    vi.spyOn(await import('./engineering.repository.js'), 'createEngineeringRepository').mockReturnValue({
      findJob: vi.fn().mockResolvedValue({ id: jobId, companyId }),
    } as never);

    const draftLine = {
      id: lineId,
      boqLineId,
      lineNumber: 1,
      sortOrder: 1,
      offeringId: offering1Id,
      boqCostOptionId: costOpt1Id,
      brandId: 'brand-1',
      brandNameSnapshot: 'Make A',
      manufacturerModelSnapshot: 'MOD-1',
      manufacturerSkuSnapshot: 'SKU-1',
      quantity: '10.0000',
      supplyRate: '100.0000',
      labourRate: '20.0000',
      miscellaneousRate: '5.0000',
      markupPercent: '10.0000',
      markupAmount: '12.0000',
      quotedUnitRate: '137.0000',
      unitRate: '137.00',
      discountAmount: '0.00',
      lineSubtotal: '1370.00',
      lineTotal: '1370.00',
      notes: null,
      rowVersion: 1,
    };

    vi.spyOn(await import('./quotation.repository.js'), 'createQuotationRepository').mockReturnValue({
      findRevision: vi.fn().mockResolvedValue({
        revision: {
          id: revisionId,
          status: 'draft',
          rowVersion: 1,
          additionalDiscount: '50.00',
          taxAmount: '0.00',
          roundingAdjustment: '0.00',
        },
        quotation: { id: quotationId, quotationNumber: 'FS-QUO-2026-000001' },
      }),
      listLines: vi.fn().mockResolvedValue([draftLine]),
      listCostOptionsForBoqLines: vi.fn().mockResolvedValue([
        {
          id: costOpt1Id,
          boqLineId,
          offeringId: offering1Id,
          brandId: 'brand-1',
          brandName: 'Make A',
          manufacturerModel: 'MOD-1',
          manufacturerSku: 'SKU-1',
          isPreferred: true,
          supplyRate: '100.0000',
          labourRate: '20.0000',
          miscellaneousRate: '5.0000',
          markupPercent: '10.0000',
          markupAmount: '12.0000',
          quotedUnitRate: '137.0000',
          lineTotal: '1370.00',
        },
        {
          id: costOpt2Id,
          boqLineId,
          offeringId: offering2Id,
          brandId: 'brand-2',
          brandName: 'Make B',
          manufacturerModel: 'MOD-2',
          manufacturerSku: 'SKU-2',
          isPreferred: false,
          supplyRate: '150.0000',
          labourRate: '30.0000',
          miscellaneousRate: '10.0000',
          markupPercent: '20.0000',
          markupAmount: '36.0000',
          quotedUnitRate: '226.0000',
          lineTotal: '2260.00',
        },
      ]),
      updateDraft,
      updateLine,
      addContributor,
    } as never);

    vi.spyOn(await import('../auth/auth.repository.js'), 'createAuthRepository').mockReturnValue({
      appendAuditEvent,
    } as never);

    // Edit supplyRate=200, labourRate=50, misc=10, markupPercent=20:
    // markupAmount = (200 + 50) * 20% = 50.0000
    // quotedUnitRate = 200 + 50 + 50 + 10 = 310.0000
    // lineTotal = 10 * 310 = 3100.00
    // revision grandTotal = 3100 - 50 (additionalDiscount) = 3050.00
    const result = await service.updateLinesPricingBatch(
      salesPrincipal,
      jobId,
      revisionId,
      {
        expectedVersion: 1,
        updates: [
          {
            lineId,
            expectedLineVersion: 1,
            supplyRate: '200',
            labourRate: '50',
            miscellaneousRate: '10',
            markupPercent: '20',
            notes: 'Revised in place',
          },
        ],
      },
      'req-inline-1',
    );

    expect(updateLine).toHaveBeenCalledWith(
      companyId,
      revisionId,
      lineId,
      1,
      expect.objectContaining({
        supplyRate: '200.0000',
        labourRate: '50.0000',
        miscellaneousRate: '10.0000',
        markupPercent: '20.0000',
        markupAmount: '50.0000',
        quotedUnitRate: '310.0000',
        unitRate: '310.00',
        lineSubtotal: '3100.00',
        lineTotal: '3100.00',
        notes: 'Revised in place',
      }),
    );
    expect(updateDraft).toHaveBeenCalledWith(
      companyId,
      revisionId,
      1,
      expect.objectContaining({
        subtotal: '3100.00',
        grandTotal: '3050.00',
      }),
    );
    expect(addContributor).toHaveBeenCalledWith(companyId, revisionId, userId);
    expect(appendAuditEvent).toHaveBeenCalledOnce();
    expect(result.revision.grandTotal).toBe('3050.00');
  });

  it('rejects stale revision version on inline batch save with 409 conflict', async () => {
    const service = new QuotationService(makeFakeDb());

    vi.spyOn(await import('./engineering.repository.js'), 'createEngineeringRepository').mockReturnValue({
      findJob: vi.fn().mockResolvedValue({ id: jobId, companyId }),
    } as never);

    vi.spyOn(await import('./quotation.repository.js'), 'createQuotationRepository').mockReturnValue({
      findRevision: vi.fn().mockResolvedValue({
        revision: {
          id: revisionId,
          status: 'draft',
          rowVersion: 2,
          additionalDiscount: '0.00',
          taxAmount: '0.00',
          roundingAdjustment: '0.00',
        },
        quotation: { id: quotationId, quotationNumber: 'FS-QUO-2026-000001' },
      }),
      listLines: vi.fn().mockResolvedValue([
        {
          id: lineId,
          boqLineId,
          offeringId: offering1Id,
          boqCostOptionId: costOpt1Id,
          quantity: '10.0000',
          supplyRate: '100.0000',
          labourRate: '20.0000',
          miscellaneousRate: '5.0000',
          markupPercent: '10.0000',
          discountAmount: '0.00',
          lineSubtotal: '1370.00',
          notes: null,
          rowVersion: 1,
        },
      ]),
      listCostOptionsForBoqLines: vi.fn().mockResolvedValue([]),
      updateDraft: vi.fn().mockResolvedValue(undefined),
    } as never);

    await expect(
      service.updateLinesPricingBatch(
        salesPrincipal,
        jobId,
        revisionId,
        { expectedVersion: 1, updates: [{ lineId, supplyRate: '120' }] },
        'req-inline-2',
      ),
    ).rejects.toMatchObject({ statusCode: 409 });
  });

  it('auto-fetches active master offering rates on createRevision, tracks isRateOverridden, and resets override when switching Brand/Make', async () => {
    const boqId = '00000000-0000-4000-8000-000000000021';
    const createdLines: Array<Record<string, unknown>> = [];
    const service = new QuotationService(makeFakeDb());

    vi.spyOn(await import('./engineering.repository.js'), 'createEngineeringRepository').mockReturnValue({
      findJob: vi.fn().mockResolvedValue({ id: jobId, companyId }),
    } as never);

    vi.spyOn(await import('./quotation.repository.js'), 'createQuotationRepository').mockReturnValue({
      findContext: vi.fn().mockResolvedValue({
        opportunityId: 'opp-1',
        customerName: 'Apex Client',
        companyName: 'Shield Fire',
      }),
      findApprovedBoq: vi.fn().mockResolvedValue({
        id: boqId,
        estimateCurrency: 'INR',
        roundingVersion: 'half-up-line-2-v1',
      }),
      findQuotation: vi.fn().mockResolvedValue(null),
      listBoqLines: vi.fn().mockResolvedValue([{
        id: boqLineId,
        sortOrder: 1,
        section: 'Hydrant',
        itemCodeSnapshot: 'HYD-1',
        itemNameSnapshot: 'Landing Valve',
        specificationSnapshot: 'IS 5290',
        unitSymbolSnapshot: 'Nos',
        quantity: '4.0000',
      }]),
      listMasterOfferingOptionsForBoqLines: vi.fn().mockResolvedValue([
        {
          id: offering1Id,
          costOptionId: costOpt1Id,
          boqLineId,
          rateVersionId: 'rv-1',
          brandId: 'brand-1',
          brandName: 'NewAge',
          manufacturerModel: 'NA-63',
          manufacturerSku: 'SKU-NA',
          isPreferred: true,
          supplyRate: '500.0000',
          labourRate: '100.0000',
          miscellaneousRate: '20.0000',
          markupPercent: '15.0000',
          markupAmount: '90.0000',
          quotedUnitRate: '710.0000',
          lineTotal: '2840.00',
        },
        {
          id: offering2Id,
          costOptionId: costOpt2Id,
          boqLineId,
          rateVersionId: 'rv-2',
          brandId: 'brand-2',
          brandName: 'Minimax',
          manufacturerModel: 'MM-63',
          manufacturerSku: 'SKU-MM',
          isPreferred: false,
          supplyRate: '600.0000',
          labourRate: '120.0000',
          miscellaneousRate: '30.0000',
          markupPercent: '15.0000',
          markupAmount: '108.0000',
          quotedUnitRate: '858.0000',
          lineTotal: '3432.00',
        },
      ]),
      listCostOptionsForBoqLines: vi.fn().mockResolvedValue([]),
      allocateQuotationNumber: vi.fn().mockResolvedValue('FS-QUO-2026-000009'),
      createQuotation: vi.fn().mockResolvedValue({ id: quotationId, quotationNumber: 'FS-QUO-2026-000009' }),
      nextRevisionNumber: vi.fn().mockResolvedValue(1),
      createRevision: vi.fn().mockResolvedValue({ id: revisionId, revisionNumber: 1, rowVersion: 1, currency: 'INR' }),
      createLine: vi.fn().mockImplementation(async (val) => {
        createdLines.push(val);
        return { id: lineId, ...val };
      }),
      listLines: vi.fn().mockImplementation(async () => createdLines.map((l) => ({
        lineSubtotal: l.lineSubtotal ?? '2840.00',
        discountAmount: '0.00',
        ...l,
      }))),
      updateDraft: vi.fn().mockResolvedValue({ id: revisionId, revisionNumber: 1, status: 'draft', grandTotal: '2840.00', rowVersion: 2 }),
      addContributor: vi.fn().mockResolvedValue(undefined),
    } as never);
    vi.spyOn(await import('../auth/auth.repository.js'), 'createAuthRepository').mockReturnValue({
      appendAuditEvent: vi.fn().mockResolvedValue({}),
    } as never);

    const created = await service.createRevision(salesPrincipal, jobId, {
      boqRevisionId: boqId,
      title: 'Commercial Offer R1',
      exclusions: 'Civil works excluded',
      deliveryTerms: '2 weeks',
      paymentTerms: '50% advance',
    }, 'req-create-master');

    expect(created.revision.grandTotal).toBe('2840.00');
    expect(createdLines[0]).toMatchObject({
      offeringId: offering1Id,
      defaultRateVersionId: 'rv-1',
      defaultSupplyRate: '500.0000',
      defaultLabourRate: '100.0000',
      defaultMiscRate: '20.0000',
      supplyRate: '500.0000',
      markupPercent: '15.0000',
      isRateOverridden: false,
    });

    // Editing supplyRate in draft marks isRateOverridden = true without touching master data;
    // switching Brand/Make resets default* and clears isRateOverridden = false.
    const updateLine = vi.fn().mockImplementation(async (_c, _r, _l, _v, values) => ({ id: lineId, ...values }));
    vi.spyOn(await import('./quotation.repository.js'), 'createQuotationRepository').mockReturnValue({
      findRevision: vi.fn().mockResolvedValue({
        revision: { id: revisionId, status: 'draft', currency: 'INR', rowVersion: 2, additionalDiscount: '0.00', taxAmount: '0.00', roundingAdjustment: '0.00' },
        quotation: { id: quotationId, quotationNumber: 'FS-QUO-2026-000009' },
      }),
      listLines: vi.fn().mockResolvedValue([{
        id: lineId, boqLineId, lineNumber: 1, sortOrder: 1, sectionSnapshot: 'Hydrant',
        offeringId: offering1Id, boqCostOptionId: costOpt1Id,
        defaultRateVersionId: 'rv-1', defaultSupplyRate: '500.0000', defaultLabourRate: '100.0000', defaultMiscRate: '20.0000',
        isRateOverridden: false, quantity: '4.0000',
        supplyRate: '500.0000', labourRate: '100.0000', miscellaneousRate: '20.0000',
        markupPercent: '15.0000', discountAmount: '0.00', lineSubtotal: '2840.00', notes: null, rowVersion: 1,
      }]),
      listMasterOfferingOptionsForBoqLines: vi.fn().mockResolvedValue([
        {
          id: offering1Id, costOptionId: costOpt1Id, boqLineId, rateVersionId: 'rv-1',
          brandId: 'brand-1', brandName: 'NewAge', manufacturerModel: 'NA-63', manufacturerSku: 'SKU-NA',
          isPreferred: true, supplyRate: '500.0000', labourRate: '100.0000', miscellaneousRate: '20.0000',
          markupPercent: '15.0000', markupAmount: '90.0000', quotedUnitRate: '710.0000', lineTotal: '2840.00',
        },
        {
          id: offering2Id, costOptionId: costOpt2Id, boqLineId, rateVersionId: 'rv-2',
          brandId: 'brand-2', brandName: 'Minimax', manufacturerModel: 'MM-63', manufacturerSku: 'SKU-MM',
          isPreferred: false, supplyRate: '600.0000', labourRate: '120.0000', miscellaneousRate: '30.0000',
          markupPercent: '15.0000', markupAmount: '108.0000', quotedUnitRate: '858.0000', lineTotal: '3432.00',
        },
      ]),
      listCostOptionsForBoqLines: vi.fn().mockResolvedValue([]),
      updateDraft: vi.fn().mockResolvedValue({ id: revisionId, rowVersion: 3, grandTotal: '2500.00' }),
      updateLine,
      addContributor: vi.fn().mockResolvedValue(undefined),
    } as never);

    await service.updateLinesPricingBatch(salesPrincipal, jobId, revisionId, {
      expectedVersion: 2,
      updates: [{ lineId, supplyRate: '550' }],
    }, 'req-override');
    expect(updateLine).toHaveBeenCalledWith(companyId, revisionId, lineId, 1, expect.objectContaining({
      supplyRate: '550.0000',
      defaultSupplyRate: '500.0000',
      isRateOverridden: true,
    }));

    await service.updateLinesPricingBatch(salesPrincipal, jobId, revisionId, {
      expectedVersion: 2,
      updates: [{ lineId, offeringId: offering2Id }],
    }, 'req-switch-brand');
    expect(updateLine).toHaveBeenCalledWith(companyId, revisionId, lineId, 1, expect.objectContaining({
      offeringId: offering2Id,
      defaultRateVersionId: 'rv-2',
      defaultSupplyRate: '600.0000',
      supplyRate: '600.0000',
      isRateOverridden: false,
    }));
  });

  it('applies exact decimal.js bulk markup by section and computes nextStepReadiness checklist in getRevisionDetail', async () => {
    const updateLine = vi.fn().mockImplementation(async (_c, _r, _l, _v, values) => ({ id: lineId, ...values }));
    const service = new QuotationService(makeFakeDb());

    vi.spyOn(await import('./engineering.repository.js'), 'createEngineeringRepository').mockReturnValue({
      findJob: vi.fn().mockResolvedValue({ id: jobId, companyId }),
    } as never);
    vi.spyOn(await import('./quotation.repository.js'), 'createQuotationRepository').mockReturnValue({
      findRevision: vi.fn().mockResolvedValue({
        revision: { id: revisionId, status: 'draft', currency: 'INR', rowVersion: 1, additionalDiscount: '0.00', taxAmount: '0.00', roundingAdjustment: '0.00', documentDetails: null, exclusions: '', deliveryTerms: '', paymentTerms: '' },
        quotation: { id: quotationId, quotationNumber: 'FS-QUO-2026-000009' },
      }),
      findRevisionById: vi.fn().mockResolvedValue({
        revision: {
          id: revisionId, quotationId, boqRevisionId: 'b-1', revisionNumber: 1, status: 'draft', title: 'R1',
          customerNameSnapshot: 'Apex', currency: 'INR', validityDays: 30,
          exclusions: '', deliveryTerms: '', paymentTerms: '', taxLabel: null,
          subtotal: '1000.00', lineDiscountTotal: '0.00', additionalDiscount: '0.00', taxAmount: '0.00',
          roundingAdjustment: '0.00', grandTotal: '1000.00', cashPercentage: null, nonCashPercentage: null,
          documentDetails: {}, createdByUserId: userId, submittedByUserId: null, submittedAt: null,
          approvedByUserId: null, approvedAt: null, issuedByUserId: null, issuedAt: null,
          rowVersion: 1, createdAt: new Date(), updatedAt: new Date(),
        },
        quotation: { id: quotationId, quotationNumber: 'FS-QUO-2026-000009', designJobId: jobId },
      }),
      findContext: vi.fn().mockResolvedValue({ opportunityId: 'opp-1', siteId: 'site-1', customerName: 'Apex' }),
      listLines: vi.fn().mockResolvedValue([{
        id: lineId, boqLineId, lineNumber: 1, sortOrder: 1, sectionSnapshot: 'Sprinklers',
        itemCodeSnapshot: 'SPK-1', itemNameSnapshot: 'Pendent', specificationSnapshot: 'UL',
        offeringId: offering1Id, boqCostOptionId: costOpt1Id, brandId: 'b-1', brandNameSnapshot: 'HD',
        manufacturerModelSnapshot: 'M', manufacturerSkuSnapshot: null,
        defaultRateVersionId: 'rv-1', defaultSupplyRate: '100.0000', defaultLabourRate: '0.0000', defaultMiscRate: '0.0000',
        isRateOverridden: false, unitSymbolSnapshot: 'Nos', quantity: '10.0000',
        supplyRate: '100.0000', labourRate: '0.0000', miscellaneousRate: '0.0000',
        markupPercent: '0.0000', markupAmount: '0.0000', quotedUnitRate: '100.0000', unitRate: '100.00',
        discountAmount: '0.00', lineSubtotal: '1000.00', lineTotal: '1000.00', notes: null, rowVersion: 1,
      }]),
      listMasterOfferingOptionsForBoqLines: vi.fn().mockResolvedValue([]),
      listCostOptionsForBoqLines: vi.fn().mockResolvedValue([]),
      hasCustomerApprovedDesignRevision: vi.fn().mockResolvedValue(true),
      hasStartedProjectForOpportunity: vi.fn().mockResolvedValue(false),
      findReview: vi.fn().mockResolvedValue(null),
      findIssueDocument: vi.fn().mockResolvedValue(null),
      findCustomerDecision: vi.fn().mockResolvedValue(null),
      hasContributor: vi.fn().mockResolvedValue(true),
      listContributorIds: vi.fn().mockResolvedValue([userId]),
      listPermittedApproverUserIds: vi.fn().mockResolvedValue([]),
      updateDraft: vi.fn().mockResolvedValue({ id: revisionId, rowVersion: 2, subtotal: '1250.00', grandTotal: '1250.00' }),
      updateLine,
      addContributor: vi.fn().mockResolvedValue(undefined),
    } as never);
    vi.spyOn(await import('../auth/auth.repository.js'), 'createAuthRepository').mockReturnValue({
      appendAuditEvent: vi.fn().mockResolvedValue({}),
    } as never);

    const bulkResult = await service.bulkMarkup(salesPrincipal, jobId, revisionId, {
      expectedVersion: 1,
      sectionName: 'Sprinklers',
      markupPercent: '25',
    }, 'req-bulk');
    expect(updateLine).toHaveBeenCalledWith(companyId, revisionId, lineId, 1, expect.objectContaining({
      markupPercent: '25.0000',
      markupAmount: '25.0000',
      quotedUnitRate: '125.0000',
      lineSubtotal: '1250.00',
    }));
    expect(bulkResult.revision.grandTotal).toBe('1250.00');

    const detail = await service.getRevisionDetail(salesPrincipal, revisionId);
    expect(detail.revision.nextStepReadiness.isReady).toBe(false);
    expect(detail.revision.nextStepReadiness.items.find((i) => i.key === 'document_details')?.status).toBe('missing');
    expect(detail.revision.nextStepReadiness.items.find((i) => i.key === 'terms')?.status).toBe('missing');
    expect(detail.revision.nextStepReadiness.items.find((i) => i.key === 'reviewer_available')?.status).toBe('missing');
  });

  it('rolls up internal_bundled accessories into parent on customer PDF while keeping exact paisa total & locks lump_sum_parent child rates to 0', async () => {
    const childLineId = '70000000-0000-4000-8000-000000000002';
    const childBoqLineId = '50000000-0000-4000-8000-000000000002';
    const childOfferingId = '80000000-0000-4000-8000-000000000003';
    const updateLine = vi.fn().mockImplementation(async (_c, _r, id, _v, values) => ({ id, ...values }));
    const updateDraft = vi.fn().mockResolvedValue({ id: revisionId, rowVersion: 2, subtotal: '1000.00', grandTotal: '1000.00' });

    const parentRow = {
      id: lineId,
      boqLineId,
      parentLineId: null,
      lineVisibility: 'customer',
      bundlePricingMode: 'rollup_children',
      lineNumber: 1,
      sortOrder: 1,
      sectionSnapshot: 'Hydrant',
      itemCodeSnapshot: 'HYD-1',
      itemNameSnapshot: 'Hydrant Valve',
      specificationSnapshot: 'Gunmetal 63mm',
      offeringId: offering1Id,
      boqCostOptionId: costOpt1Id,
      brandId: 'b-1',
      brandNameSnapshot: 'NewAge',
      manufacturerModelSnapshot: 'NA-63',
      manufacturerSkuSnapshot: null,
      defaultRateVersionId: 'rv-1',
      defaultSupplyRate: '500.0000',
      defaultLabourRate: '0.0000',
      defaultMiscRate: '0.0000',
      isRateOverridden: false,
      unitSymbolSnapshot: 'Nos',
      quantity: '2.0000',
      supplyRate: '500.0000',
      labourRate: '0.0000',
      miscellaneousRate: '0.0000',
      markupPercent: '0.0000',
      markupAmount: '0.0000',
      quotedUnitRate: '500.0000',
      unitRate: '500.00',
      discountAmount: '0.00',
      lineSubtotal: '1000.00',
      lineTotal: '1000.00',
      notes: null,
      rowVersion: 1,
    };

    const childRow = {
      ...parentRow,
      id: childLineId,
      boqLineId: childBoqLineId,
      parentLineId: lineId,
      lineVisibility: 'internal_bundled',
      lineNumber: 2,
      sortOrder: 2,
      itemCodeSnapshot: 'ACC-1',
      itemNameSnapshot: 'Flange Gasket Kit',
      offeringId: childOfferingId,
      quantity: '4.0000',
      defaultSupplyRate: '50.0000',
      supplyRate: '50.0000',
      quotedUnitRate: '50.0000',
      unitRate: '50.00',
      lineSubtotal: '200.00',
      lineTotal: '200.00',
    };

    const service = new QuotationService(makeFakeDb());
    vi.spyOn(await import('./engineering.repository.js'), 'createEngineeringRepository').mockReturnValue({
      findJob: vi.fn().mockResolvedValue({ id: jobId, companyId }),
    } as never);
    vi.spyOn(await import('./quotation.repository.js'), 'createQuotationRepository').mockReturnValue({
      findRevision: vi.fn().mockResolvedValue({
        revision: {
          id: revisionId, status: 'draft', currency: 'INR', rowVersion: 1,
          additionalDiscount: '0.00', taxAmount: '0.00', roundingAdjustment: '0.00',
          subtotal: '1200.00', lineDiscountTotal: '0.00', grandTotal: '1200.00',
          title: 'R1', customerNameSnapshot: 'Apex', validityDays: 7,
          exclusions: 'Std', deliveryTerms: 'Std', paymentTerms: 'Std', taxLabel: null,
          documentDetails: { senderName: 'Fire Safety' },
        },
        quotation: { id: quotationId, quotationNumber: 'FS-QUO-2026-000010', designJobId: jobId },
      }),
      findRevisionById: vi.fn().mockResolvedValue({
        revision: {
          id: revisionId, status: 'draft', currency: 'INR', rowVersion: 1,
          additionalDiscount: '0.00', taxAmount: '0.00', roundingAdjustment: '0.00',
          subtotal: '1200.00', lineDiscountTotal: '0.00', grandTotal: '1200.00',
          title: 'R1', customerNameSnapshot: 'Apex', validityDays: 7,
          exclusions: 'Std', deliveryTerms: 'Std', paymentTerms: 'Std', taxLabel: null,
          documentDetails: { senderName: 'Fire Safety' },
        },
        quotation: { id: quotationId, quotationNumber: 'FS-QUO-2026-000010', designJobId: jobId },
      }),
      findContext: vi.fn().mockResolvedValue({ quotationNumber: 'FS-QUO-2026-000010' }),
      listLines: vi.fn().mockResolvedValue([parentRow, childRow]),
      listMasterOfferingOptionsForBoqLines: vi.fn().mockResolvedValue([]),
      listCostOptionsForBoqLines: vi.fn().mockResolvedValue([]),
      updateDraft,
      updateLine,
      addContributor: vi.fn().mockResolvedValue(undefined),
    } as never);
    vi.spyOn(await import('../auth/auth.repository.js'), 'createAuthRepository').mockReturnValue({
      appendAuditEvent: vi.fn().mockResolvedValue({}),
    } as never);

    // 1. Customer PDF hides child and rolls child 200.00 into parent (1000 + 200 = 1200.00 -> quotedUnitRate 600.0000)
    const pdfRevision = {
      id: revisionId,
      title: 'R1',
      customerNameSnapshot: 'Apex',
      currency: 'INR',
      revisionNumber: 1,
      validityDays: 7,
      exclusions: 'Std',
      deliveryTerms: 'Std',
      paymentTerms: 'Std',
      taxLabel: null,
      subtotal: '1200.00',
      lineDiscountTotal: '0.00',
      additionalDiscount: '0.00',
      taxAmount: '0.00',
      roundingAdjustment: '0.00',
      grandTotal: '1200.00',
      documentDetails: { senderName: 'Fire Safety' },
    };
    const pdfPayload = (service as unknown as {
      document: (
        r: typeof pdfRevision,
        qNum: string,
        lines: unknown[],
        p: boolean,
        opts?: { includeBundledChildren?: boolean },
      ) => {
        grandTotal: string;
        lines: Array<{ itemCode: string; lineTotal: string; quotedUnitRate: string }>;
      };
    }).document(pdfRevision, 'FS-QUO-2026-000010', [parentRow, childRow], true);
    expect(pdfPayload.lines).toHaveLength(1);
    expect(pdfPayload.lines[0]!.itemCode).toBe('HYD-1');
    expect(pdfPayload.lines[0]!.lineTotal).toBe('1200.00');
    expect(pdfPayload.lines[0]!.quotedUnitRate).toBe('600.0000');
    expect(pdfPayload.grandTotal).toBe('1200.00');

    // Internal Excel retains both parent and child lines
    const excelPayload = (service as unknown as {
      document: (
        r: typeof pdfRevision,
        qNum: string,
        lines: unknown[],
        p: boolean,
        opts?: { includeBundledChildren?: boolean },
      ) => {
        lines: Array<{ itemCode: string }>;
      };
    }).document(pdfRevision, 'FS-QUO-2026-000010', [parentRow, childRow], true, { includeBundledChildren: true });
    expect(excelPayload.lines).toHaveLength(2);

    // 2. Switching parent to lump_sum_parent zeroes & locks bundled children
    await service.updateLinesPricingBatch(salesPrincipal, jobId, revisionId, {
      expectedVersion: 1,
      updates: [{ lineId, bundlePricingMode: 'lump_sum_parent' }],
    }, 'req-lump-sum');

    expect(updateLine).toHaveBeenCalledWith(companyId, revisionId, childLineId, 1, expect.objectContaining({
      supplyRate: '0.0000',
      labourRate: '0.0000',
      miscellaneousRate: '0.0000',
      lineTotal: '0.00',
    }));
  });

  it('applies preferred master offerings cleanly across lines and exports valid queue XLSX', async () => {
    const lineId = 'f0000000-0000-4000-8000-000000000001';
    const boqLineId = 'e1000000-0000-4000-8000-000000000001';
    const prefOfferingId = '11000000-0000-4000-8000-000000000001';
    const updateLine = vi.fn().mockResolvedValue({ id: lineId, rowVersion: 2 });
    const updateDraft = vi.fn().mockResolvedValue({
      id: revisionId,
      rowVersion: 2,
      status: 'draft',
      currency: 'INR',
      subtotal: '1150.00',
      lineDiscountTotal: '0.00',
      grandTotal: '1150.00',
    });

    const service = new QuotationService(makeFakeDb());
    vi.spyOn(await import('./engineering.repository.js'), 'createEngineeringRepository').mockReturnValue({
      findJob: vi.fn().mockResolvedValue({ id: jobId, companyId }),
    } as never);
    vi.spyOn(await import('./quotation.repository.js'), 'createQuotationRepository').mockReturnValue({
      listQueue: vi.fn().mockResolvedValue({
        items: [
          {
            jobId,
            jobTitle: 'Industrial Plant Fire Protection',
            leadNumber: 'LD-2026-0001',
            customerName: 'Apex Industries',
            sectorName: 'Industrial',
            quotationNumber: 'FS-QUO-2026-000010',
            revisionNumber: 2,
            quotationStatusBucket: 'issued',
            opportunityCommercialState: 'quoted',
            approvedBoqRevisionNumber: 1,
            lineCount: 1,
            zeroRateCount: 0,
            missingOfferingCount: 0,
            currency: 'INR',
            grandTotal: '1150.00',
            validUntil: '2026-12-30',
            updatedAt: '2026-12-23T10:00:00.000Z',
          },
        ],
        total: 1,
        quoteSummary: {
          notPrepared: 0,
          readyToQuote: 0,
          draft: 0,
          submitted: 0,
          returned: 0,
          approved: 0,
          issued: 1,
          accepted: 0,
          declined: 0,
          pipelineValue: '1150.00',
        },
      }),
      findRevision: vi.fn().mockResolvedValue({
        revision: {
          id: revisionId,
          status: 'draft',
          currency: 'INR',
          rowVersion: 1,
          markupBasis: 'supply_and_labour',
          hideMiscellaneous: false,
          additionalDiscount: '0.00',
          taxAmount: '0.00',
          roundingAdjustment: '0.00',
          subtotal: '0.00',
          grandTotal: '0.00',
        },
        quotation: { id: quotationId, quotationNumber: 'FS-QUO-2026-000010', designJobId: jobId },
      }),
      listLines: vi.fn().mockResolvedValue([
        {
          id: lineId,
          boqLineId,
          parentLineId: null,
          lineVisibility: 'customer',
          bundlePricingMode: 'rollup_children',
          quantity: '1.0000',
          offeringId: null,
          supplyRate: '0.0000',
          labourRate: '0.0000',
          miscellaneousRate: '0.0000',
          markupPercent: '0.0000',
          isRateOverridden: false,
          lineSubtotal: '0.00',
          discountAmount: '0.00',
          lineTotal: '0.00',
          notes: null,
          rowVersion: 1,
        },
      ]),
      listMasterOfferingOptionsForBoqLines: vi.fn().mockResolvedValue([
        {
          boqLineId,
          id: prefOfferingId,
          costOptionId: 'cost-1',
          brandId: 'brand-1',
          brandName: 'Kirloskar',
          manufacturerModel: 'KDS-2280',
          manufacturerSku: 'KIR-1',
          isPreferred: true,
          supplyRate: '1000.0000',
          labourRate: '150.0000',
          miscellaneousRate: '0.0000',
          markupPercent: '0.0000',
        },
      ]),
      listCostOptionsForBoqLines: vi.fn().mockResolvedValue([]),
      updateDraft,
      updateLine,
      addContributor: vi.fn().mockResolvedValue(undefined),
    } as never);
    vi.spyOn(await import('../auth/auth.repository.js'), 'createAuthRepository').mockReturnValue({
      appendAuditEvent: vi.fn().mockResolvedValue({}),
    } as never);

    const applied = await service.applyPreferredOfferings(salesPrincipal, jobId, revisionId, {
      expectedVersion: 1,
      lineIds: [lineId],
    }, 'req-pref-1');
    expect(applied.appliedCount).toBe(1);
    expect(updateLine).toHaveBeenCalledWith(companyId, revisionId, lineId, 1, expect.objectContaining({
      offeringId: prefOfferingId,
      brandNameSnapshot: 'Kirloskar',
      supplyRate: '1000.0000',
      labourRate: '150.0000',
      lineTotal: '1150.00',
    }));

    const exported = await service.exportQueueExcel(salesPrincipal, {
      sort: 'updatedAt',
      direction: 'desc',
    });
    expect(exported.filename).toBe('Quotation-Status-Pipeline.xlsx');
    expect(exported.buffer.subarray(0, 2).toString('utf8')).toBe('PK');
  });
});
