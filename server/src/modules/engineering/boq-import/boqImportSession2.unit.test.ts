import ExcelJS from 'exceljs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AuthenticatedPrincipal } from '../../auth/auth.types.js';
import { ProjectService } from '../../projects/project.service.js';
import { renderCustomerBoqOrQuotationExcel } from '../customerExcel.js';
import { computeQuotationReadiness, QuotationService } from '../quotation.service.js';
import { buildQuotationHtml } from '../quotation.template.js';

const companyId = '00000000-0000-4000-8000-000000000001';
const jobId = '00000000-0000-4000-8000-000000000002';
const quotationId = '00000000-0000-4000-8000-000000000003';
const revisionId = '00000000-0000-4000-8000-000000000004';
const boqRevisionId = '00000000-0000-4000-8000-000000000005';
const userId = '00000000-0000-4000-8000-000000000099';

const salesPrincipal: AuthenticatedPrincipal = {
  sessionId: 'sess-s2',
  userId,
  companyId,
  name: 'Sales Manager',
  email: 'sales@example.test',
  mustChangePassword: false,
  grants: [
    { permissionCode: 'engineering.quotation.read', scopeKind: 'company', scopeId: null, source: 'role' },
    { permissionCode: 'engineering.quotation.write', scopeKind: 'company', scopeId: null, source: 'role' },
    { permissionCode: 'engineering.quotation.customer_decision', scopeKind: 'company', scopeId: null, source: 'role' },
    { permissionCode: 'project.read', scopeKind: 'company', scopeId: null, source: 'role' },
    { permissionCode: 'project.start', scopeKind: 'company', scopeId: null, source: 'role' },
  ],
};

function makeFakeDb() {
  return {
    transaction: async <T>(fn: (tx: never) => Promise<T>) => fn({} as never),
  } as never;
}

describe('BOQ Import Session 2 — Downstream Gates, Rate-Only & PDF Long-Text Hardening', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('surfaces draft_custom_items missing readiness item when unresolved Draft Custom items exist', () => {
    const readiness = computeQuotationReadiness({
      revision: {
        id: revisionId,
        quotationId,
        boqRevisionId,
        revisionNumber: 1,
        status: 'issued',
        title: 'Test Quote',
        customerNameSnapshot: 'Client A',
        currency: 'INR',
        validityDays: 7,
        exclusions: 'Standard exclusions apply',
        deliveryTerms: 'Within 4 weeks',
        paymentTerms: '100% against delivery',
        subtotal: '10000.00',
        lineDiscountTotal: '0.00',
        additionalDiscount: '0.00',
        taxLabel: null,
        taxAmount: '0.00',
        roundingAdjustment: '0.00',
        grandTotal: '10000.00',
        cashPercentage: null,
        nonCashPercentage: null,
      } as never,
      lines: [],
      hasEligibleReviewer: true,
      hasApprovedCad: true,
      hasActiveSite: true,
      projectStarted: false,
      unresolvedDraftItemsCount: 2,
    });

    const blocker = readiness.items.find((i) => i.key === 'draft_custom_items');
    expect(blocker).toMatchObject({
      status: 'missing',
    });
    expect(blocker?.detail).toContain('2 line(s)');
  });

  it('hard-blocks customer acceptance (409 UNRESOLVED_DRAFT_CUSTOM_ITEMS) when Draft Custom items remain unresolved', async () => {
    const service = new QuotationService(makeFakeDb());

    vi.spyOn(await import('../engineering.repository.js'), 'createEngineeringRepository').mockReturnValue({
      findJob: vi.fn().mockResolvedValue({ id: jobId, companyId }),
    } as never);

    vi.spyOn(await import('../quotation.repository.js'), 'createQuotationRepository').mockReturnValue({
      findRevision: vi.fn().mockResolvedValue({
        quotation: { id: quotationId, quotationNumber: 'QT-1' },
        revision: { id: revisionId, status: 'issued', rowVersion: 1, revisionNumber: 1 },
      }),
      findContext: vi.fn().mockResolvedValue({
        opportunityId: 'opp-1',
        leadId: 'lead-1',
      }),
      listUnresolvedDraftCustomLines: vi.fn().mockResolvedValue([
        {
          quotationLineId: 'qline-1',
          boqLineId: 'bline-1',
          lineNumber: 1,
          section: 'General',
          itemId: 'item-draft-1',
          itemCode: 'IMP-DEADBEAF',
          itemName: 'Unresolved Deluge Controller',
        },
      ]),
    } as never);

    await expect(
      service.recordCustomerDecision(
        salesPrincipal,
        jobId,
        revisionId,
        {
          decision: 'accepted',
          evidenceReference: 'PO-999 Signed Copy',
          expectedVersion: 1,
        },
        'req-1',
      ),
    ).rejects.toMatchObject({
      code: 'UNRESOLVED_DRAFT_CUSTOM_ITEMS',
      statusCode: 409,
    });
  });

  it('allows submitting an all-Rate-Only quotation when quotedUnitRate > 0', async () => {
    const service = new QuotationService(makeFakeDb());
    const transition = vi.fn().mockResolvedValue({ id: revisionId, status: 'submitted', rowVersion: 2 });

    vi.spyOn(await import('../engineering.repository.js'), 'createEngineeringRepository').mockReturnValue({
      findJob: vi.fn().mockResolvedValue({ id: jobId, companyId }),
    } as never);

    vi.spyOn(await import('../../auth/auth.repository.js'), 'createAuthRepository').mockReturnValue({
      appendAuditEvent: vi.fn().mockResolvedValue({}),
    } as never);

    vi.spyOn(await import('../quotation.repository.js'), 'createQuotationRepository').mockReturnValue({
      findRevision: vi.fn().mockResolvedValue({
        quotation: { id: quotationId, quotationNumber: 'QT-RO' },
        revision: { id: revisionId, status: 'draft', rowVersion: 1, currency: 'INR', grandTotal: '0.00' },
      }),
      listLines: vi.fn().mockResolvedValue([
        {
          id: 'ql-1',
          boqLineId: 'bl-1',
          offeringId: 'off-1',
          isRateOnly: true,
          quantity: '0.0000',
          quotedUnitRate: '450.0000',
        },
      ]),
      listMasterOfferingOptionsForBoqLines: vi.fn().mockResolvedValue([
        { id: 'off-1', boqLineId: 'bl-1' },
      ]),
      listCostOptionsForBoqLines: vi.fn().mockResolvedValue([]),
      transition,
      addContributor: vi.fn().mockResolvedValue(undefined),
    } as never);

    const res = await service.submit(salesPrincipal, jobId, revisionId, 1, 'req-ro');
    expect(res.status).toBe('submitted');
    expect(transition).toHaveBeenCalledTimes(1);
  });

  it('hard-blocks project start (409 UNRESOLVED_DRAFT_CUSTOM_ITEMS) when accepted quotation BOQ has Draft Custom items', async () => {
    const service = new ProjectService(makeFakeDb());

    vi.spyOn(await import('../engineering.repository.js'), 'createEngineeringRepository').mockReturnValue({
      findJob: vi.fn().mockResolvedValue({ id: jobId, companyId }),
    } as never);

    vi.spyOn(await import('../../projects/project.repository.js'), 'createProjectRepository').mockReturnValue({
      startContext: vi.fn().mockResolvedValue({
        jobId,
        opportunityId: 'opp-1',
        customerId: 'cust-1',
        siteId: 'site-1',
        siteName: 'Site A',
        siteStatus: 'active',
        siteCustomerId: 'cust-1',
      }),
      acceptedQuotation: vi.fn().mockResolvedValue({
        revisionId,
        boqRevisionId,
      }),
      listUnresolvedDraftCustomItemsForBoq: vi.fn().mockResolvedValue([
        { boqLineId: 'bl-1', lineNumber: 1, itemId: 'i-1', itemCode: 'IMP-1', itemName: 'Draft Item' },
      ]),
    } as never);

    await expect(
      service.start(
        salesPrincipal,
        jobId,
        {
          idempotencyKey: 'idem-1',
          designRevisionId: 'drev-1',
          boqRevisionId,
          title: 'Project Test',
          startDate: '2026-12-23',
          targetCompletionDate: '2027-03-01',
          startReason: 'Accepted order',
          projectManagerUserId: userId,
          memberUserIds: [],
        } as never,
        'req-proj',
      ),
    ).rejects.toMatchObject({
      code: 'UNRESOLVED_DRAFT_CUSTOM_ITEMS',
      statusCode: 409,
    });
  });

  it('renders long 2000+ char tender descriptions with row-allow-split pagination CSS and Rate Only pills in HTML/PDF', () => {
    const veryLongSpec = 'Supply, installation, testing and commissioning of heavy duty ductile iron UL/FM listed sprinkler riser manifold assembly with tamper switch, flow switch, drain assembly, test valve, pressure gauge, butterfly isolation valve and seismic bracing. '.repeat(9);

    const html = buildQuotationHtml({
      quotationNumber: 'QT-LONG-1',
      revisionNumber: 1,
      customerName: 'Apex Mall Ltd',
      title: 'Tender Fire Protection System',
      currency: 'INR',
      validityDays: 7,
      exclusions: 'GST extra',
      deliveryTerms: '4 weeks',
      paymentTerms: 'Standard',
      subtotal: '0.00',
      lineDiscountTotal: '0.00',
      additionalDiscount: '0.00',
      taxLabel: null,
      taxAmount: '0.00',
      roundingAdjustment: '0.00',
      grandTotal: '0.00',
      lines: [
        {
          section: 'Hydrant System',
          lineNumber: 1,
          itemCode: 'HDR-001',
          itemName: 'Main Sprinkler Riser Assembly',
          specification: veryLongSpec,
          brandName: 'HD Fire',
          quantity: '0.0000',
          unitSymbol: 'Set',
          unitRate: '45000.00',
          supplyRate: '40000.0000',
          labourRate: '5000.0000',
          miscellaneousRate: '0.0000',
          markupPercent: '0',
          markupAmount: '0',
          quotedUnitRate: '45000.0000',
          discountAmount: '0.00',
          lineTotal: '0.00',
          isRateOnly: true,
        },
      ],
    });

    expect(html).toContain('.fs-doc .scope tr[data-allow-split="true"] { break-inside: auto; page-break-inside: auto; }');
    expect(html).toContain('data-allow-split="true"');
    expect(html).toContain('Continued description');
    expect(html).toContain('Rate Only');
  });

  it('writes Rate Only text in Customer Excel export for isRateOnly lines', async () => {
    const buffer = await renderCustomerBoqOrQuotationExcel({
      mode: 'quotation',
      doc: {
        quotationNumber: 'QT-XLS-RO',
        revisionNumber: 1,
        customerName: 'Excel Test Customer',
        title: 'Rate Only Export',
        currency: 'INR',
        validityDays: 7,
        exclusions: 'None',
        deliveryTerms: 'Standard',
        paymentTerms: 'Standard',
        subtotal: '0.00',
        lineDiscountTotal: '0.00',
        additionalDiscount: '0.00',
        taxLabel: null,
        taxAmount: '0.00',
        roundingAdjustment: '0.00',
        grandTotal: '0.00',
        lines: [
          {
            section: 'Optional Items',
            lineNumber: 1,
            itemCode: 'OPT-01',
            itemName: 'Optional MS Bracket',
            specification: 'Optional wall mounting bracket',
            brandName: 'Generic',
            quantity: '0.0000',
            unitSymbol: 'Nos',
            unitRate: '1200.00',
            supplyRate: '1200.0000',
            labourRate: '0.0000',
            miscellaneousRate: '0.0000',
            markupPercent: '0',
            markupAmount: '0',
            quotedUnitRate: '1200.0000',
            discountAmount: '0.00',
            lineTotal: '0.00',
            isRateOnly: true,
          },
        ],
      },
    });

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as unknown as Parameters<ExcelJS.Workbook['xlsx']['load']>[0]);
    const boqSheet = wb.getWorksheet('BOQ');
    expect(boqSheet).toBeDefined();
    let foundRateOnly = 0;
    boqSheet?.eachRow((row) => {
      row.eachCell((cell) => {
        if (cell.value === 'Rate Only') foundRateOnly += 1;
      });
    });
    expect(foundRateOnly).toBeGreaterThanOrEqual(2);
  });
});
