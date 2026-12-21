import { Decimal } from 'decimal.js';
import { describe, expect, it, vi } from 'vitest';
import {
  amcBillingSchedules,
  amcContracts,
  amcInstalledAssets,
  amcVisits,
  customers,
  notifications,
  outboxJobs,
} from '../../infrastructure/database/schema/index.js';
import type { AuthenticatedPrincipal } from '../auth/auth.types.js';
import { InvoiceService } from '../finance/invoice.service.js';
import { AmcRepository, processAmcScheduledAlerts } from './amc.repository.js';
import { consumeSpareSchema } from './amc.schemas.js';
import { AmcService, generateScheduleDates } from './amc.service.js';
import { AmcTemplateService } from './amcTemplate.service.js';
import { AmcTicketService } from './amcTicket.service.js';
import { AmcVisitService } from './amcVisit.service.js';

vi.mock('../../infrastructure/documents/amcReport.pdf.js', () => ({
  renderAmcServiceReportPdf: vi.fn(async () =>
    Buffer.from('%PDF-1.4\n%mock-amc-visit-report\n'),
  ),
}));

vi.mock('../../infrastructure/documents/documentNumberPrefix.js', () => ({
  resolveCompanyDocumentPrefix: vi.fn(async () => 'FS'),
  formatCompanyPrefixedCode: vi.fn((prefix: string, code: string) => `${prefix}-${code}`),
}));

const COMPANY_ID = '11111111-1111-4111-8111-111111111111';
const CUSTOMER_ID = '22222222-2222-4222-8222-222222222222';
const SITE_ID = '33333333-3333-4333-8333-333333333333';
const CONTRACT_ID = '44444444-4444-4444-8444-444444444444';
const VISIT_ID = '55555555-5555-4555-8555-555555555555';
const TICKET_ID = '55555555-5555-4555-8555-555555555599';
const WAREHOUSE_ID = '66666666-6666-4666-8666-666666666666';
const ITEM_ID = '77777777-7777-4777-8777-777777777777';
const OFFERING_ID = '77777777-7777-4777-8777-777777777701';
const TEMPLATE_ID = '99999999-9999-4999-8999-999999999901';
const TECH_USER_ID = '88888888-8888-4888-8888-888888888801';
const MANAGER_USER_ID = '88888888-8888-4888-8888-888888888802';
const CREATOR_USER_ID = '88888888-8888-4888-8888-888888888803';
const ADMIN_USER_ID = '88888888-8888-4888-8888-888888888899';

function makePrincipal(
  userId: string,
  permissionCodes: string[],
): AuthenticatedPrincipal {
  return {
    sessionId: `sess-${userId}`,
    userId,
    companyId: COMPANY_ID,
    name: `User ${userId}`,
    email: `${userId}@example.test`,
    mustChangePassword: false,
    grants: permissionCodes.map((permissionCode) => ({
      permissionCode,
      scopeKind: 'company',
      scopeId: null,
      source: 'role',
    })),
  };
}

const technician = makePrincipal(TECH_USER_ID, [
  'amc.contract.read',
  'amc.visit.read',
  'amc.visit.execute',
  'amc.visit.verify',
  'amc.ticket.read',
  'amc.ticket.manage',
  'amc.spares.consume',
]);

const manager = makePrincipal(MANAGER_USER_ID, [
  'amc.contract.read',
  'amc.contract.manage',
  'amc.visit.read',
  'amc.visit.execute',
  'amc.visit.verify',
  'amc.ticket.read',
  'amc.ticket.manage',
  'amc.spares.consume',
  'finance.invoice.read',
  'finance.invoice.manage',
  'finance.invoice.approve',
]);

const admin = makePrincipal(ADMIN_USER_ID, ['system.access.all']);

function createMockRepo(overrides: Partial<AmcRepository> = {}): AmcRepository {
  let seq = 1;
  return {
    withTransaction: async <T>(fn: (tx: any) => Promise<T>) => fn({} as any),
    allocateDocumentNumber: vi
      .fn()
      .mockImplementation(async (_c, _t, prefix, digits = 5) => {
        const next = seq++;
        return `${prefix}-2026-${String(next).padStart(digits, '0')}`;
      }),
    checkUserContractAccess: vi.fn().mockResolvedValue(true),
    listAllowedContractIds: vi.fn().mockResolvedValue([CONTRACT_ID]),
    findActiveUser: vi.fn().mockImplementation(async (_c, id) => ({
      id,
      name: `Active User ${id}`,
      email: `${id}@example.test`,
    })),
    findContractById: vi.fn().mockResolvedValue({
      id: CONTRACT_ID,
      amcNumber: 'AMC-2026-00001',
      companyId: COMPANY_ID,
      customerId: CUSTOMER_ID,
      siteId: SITE_ID,
      sourceProjectId: null,
      renewedFromAmcId: null,
      contractType: 'comprehensive',
      status: 'draft',
      startDate: '2026-01-01',
      endDate: '2026-12-31',
      visitFrequency: 'quarterly',
      billingFrequency: 'quarterly',
      contractValue: '10000.01',
      currency: 'INR',
      assignedManagerUserId: MANAGER_USER_ID,
      defaultTechnicianUserId: TECH_USER_ID,
      termsNotes: null,
      expiryAlert60dSentAt: null,
      expiryAlert30dSentAt: null,
      createdByUserId: CREATOR_USER_ID,
      rowVersion: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
    }),
    findContractDetail: vi.fn().mockResolvedValue({
      id: CONTRACT_ID,
      amcNumber: 'AMC-2026-00001',
      customerDisplayName: 'Alpha Realty',
      status: 'active',
      assets: [],
      visits: [],
      billingSchedules: [],
      tickets: [],
      spares: [],
    }),
    listAssets: vi.fn().mockResolvedValue([
      {
        id: 'asset-1',
        companyId: COMPANY_ID,
        amcContractId: CONTRACT_ID,
        siteId: SITE_ID,
        itemId: ITEM_ID,
        assetName: 'Main Hydrant Pump',
        assetCategory: 'fire_pump',
        brandMake: 'Kirloskar',
        modelSerialNo: 'KP-100',
        locationTag: 'Pump Room',
        quantity: '1.0000',
        warrantyEndDate: null,
        nextRefillOrHydrotestDate: null,
        refillAlertSentAt: null,
        status: 'active',
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ]),
    createContract: vi.fn().mockResolvedValue({
      id: 'renewed-contract-id',
      amcNumber: 'AMC-2026-00002',
    }),
    createAssets: vi.fn().mockResolvedValue([]),
    insertVisits: vi.fn().mockResolvedValue([]),
    insertBillingSchedules: vi.fn().mockResolvedValue([]),
    updateContract: vi.fn().mockResolvedValue({ id: CONTRACT_ID }),
    appendAuditEvent: vi.fn().mockResolvedValue(undefined),
    enqueueOutboxEvent: vi.fn().mockResolvedValue(undefined),
    insertNotification: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  } as unknown as AmcRepository;
}

describe('AMC Module Remediation & Upgrade Tests', () => {
  it('activates quarterly 12-month AMC with 4 visits, exact decimal billing, and blocks non-admin self-activation', async () => {
    const insertVisits = vi.fn().mockResolvedValue([]);
    const insertBillingSchedules = vi.fn().mockResolvedValue([]);
    const repo = createMockRepo({ insertVisits, insertBillingSchedules });
    const service = new AmcService(repo);

    await service.activateContract(manager, CONTRACT_ID, { expectedVersion: 1 });
    expect(insertVisits).toHaveBeenCalledTimes(1);
    const visits = insertVisits.mock.calls[0]![0] as Array<{
      scheduledDate: string;
    }>;
    expect(visits.map((v) => v.scheduledDate)).toEqual([
      '2026-01-01',
      '2026-04-01',
      '2026-07-01',
      '2026-10-01',
    ]);
    const schedules = insertBillingSchedules.mock.calls[0]![0] as Array<{
      amount: string;
    }>;
    const totalSum = schedules.reduce(
      (acc, s) => acc.plus(s.amount),
      new Decimal(0),
    );
    expect(totalSum.toFixed(2)).toBe('10000.01');

    // Non-admin self-activation must fail with 403 SELF_APPROVAL_FORBIDDEN
    const selfRepo = createMockRepo({
      findContractById: vi.fn().mockResolvedValue({
        id: CONTRACT_ID,
        amcNumber: 'AMC-2026-00001',
        companyId: COMPANY_ID,
        status: 'draft',
        startDate: '2026-01-01',
        endDate: '2026-12-31',
        visitFrequency: 'quarterly',
        billingFrequency: 'quarterly',
        contractValue: '10000.00',
        currency: 'INR',
        createdByUserId: MANAGER_USER_ID,
        rowVersion: 1,
      }),
    });
    const selfSvc = new AmcService(selfRepo);
    await expect(
      selfSvc.activateContract(manager, CONTRACT_ID, { expectedVersion: 1 }),
    ).rejects.toMatchObject({ statusCode: 403, code: 'SELF_APPROVAL_FORBIDDEN' });
  });

  it('rejects silent schedule caps with explicit 422 VALIDATION_ERROR', () => {
    expect(() =>
      generateScheduleDates('2026-01-01', '2040-01-01', 1),
    ).toThrowError(/cannot exceed 10 years/i);
    expect(() =>
      generateScheduleDates('2026-01-01', '2026-01-01', 3),
    ).toThrowError(/strictly after/i);
  });

  it('enforces strict XOR on visitId/ticketId in consumeSpareSchema', () => {
    const both = consumeSpareSchema.safeParse({
      amcContractId: CONTRACT_ID,
      visitId: VISIT_ID,
      ticketId: TICKET_ID,
      warehouseId: WAREHOUSE_ID,
      itemId: ITEM_ID,
      quantity: '1',
    });
    expect(both.success).toBe(false);

    const neither = consumeSpareSchema.safeParse({
      amcContractId: CONTRACT_ID,
      warehouseId: WAREHOUSE_ID,
      itemId: ITEM_ID,
      quantity: '1',
    });
    expect(neither.success).toBe(false);

    const valid = consumeSpareSchema.safeParse({
      amcContractId: CONTRACT_ID,
      visitId: VISIT_ID,
      warehouseId: WAREHOUSE_ID,
      itemId: ITEM_ID,
      quantity: '1',
    });
    expect(valid.success).toBe(true);
  });

  it('blocks spare consumption on verified visits (409 AMC_VISIT_LOCKED) and closed tickets (409 AMC_TICKET_LOCKED)', async () => {
    const repo = createMockRepo({
      findContractById: vi.fn().mockResolvedValue({
        id: CONTRACT_ID,
        amcNumber: 'AMC-2026-00001',
        contractType: 'comprehensive',
        status: 'active',
        currency: 'INR',
      }),
      findVisitById: vi.fn().mockResolvedValue({
        id: VISIT_ID,
        visitNumber: 'AMCV-2026-00001',
        amcContractId: CONTRACT_ID,
        status: 'verified',
      }),
      findTicketById: vi.fn().mockResolvedValue({
        id: TICKET_ID,
        ticketNumber: 'TKT-2026-00001',
        amcContractId: CONTRACT_ID,
        status: 'closed',
      }),
    });
    const ticketSvc = new AmcTicketService(repo, {
      evaluateLowStockThresholds: vi.fn(),
    } as any);

    await expect(
      ticketSvc.consumeSparePart(technician, {
        amcContractId: CONTRACT_ID,
        visitId: VISIT_ID,
        warehouseId: WAREHOUSE_ID,
        itemId: ITEM_ID,
        quantity: '1',
      }),
    ).rejects.toMatchObject({ statusCode: 409, code: 'AMC_VISIT_LOCKED' });

    await expect(
      ticketSvc.consumeSparePart(technician, {
        amcContractId: CONTRACT_ID,
        ticketId: TICKET_ID,
        warehouseId: WAREHOUSE_ID,
        itemId: ITEM_ID,
        quantity: '1',
      }),
    ).rejects.toMatchObject({ statusCode: 409, code: 'AMC_TICKET_LOCKED' });
  });

  it('blocks non-admin resolver from self-closing a ticket (403 SELF_APPROVAL_FORBIDDEN)', async () => {
    const repo = createMockRepo({
      findTicketById: vi.fn().mockResolvedValue({
        id: TICKET_ID,
        ticketNumber: 'TKT-2026-00001',
        amcContractId: CONTRACT_ID,
        status: 'resolved',
        resolvedByUserId: TECH_USER_ID,
        assignedTechnicianUserId: TECH_USER_ID,
        rowVersion: 2,
      }),
    });
    const ticketSvc = new AmcTicketService(repo, {
      evaluateLowStockThresholds: vi.fn(),
    } as any);

    await expect(
      ticketSvc.closeTicket(technician, TICKET_ID, { expectedVersion: 2 }),
    ).rejects.toMatchObject({ statusCode: 403, code: 'SELF_APPROVAL_FORBIDDEN' });
  });

  it('throws 422 BRAND_SELECTION_REQUIRED when stock is held under other brands, and reverses ledger on spare return', async () => {
    const repoBrandReq = createMockRepo({
      findContractById: vi.fn().mockResolvedValue({
        id: CONTRACT_ID,
        amcNumber: 'AMC-2026-00001',
        contractType: 'non_comprehensive',
        status: 'active',
        currency: 'INR',
      }),
      findVisitById: vi.fn().mockResolvedValue({
        id: VISIT_ID,
        visitNumber: 'AMCV-2026-00001',
        amcContractId: CONTRACT_ID,
        status: 'in_progress',
      }),
      findWarehouseAndMainLocation: vi.fn().mockResolvedValue({
        warehouse: { id: WAREHOUSE_ID, name: 'Central Warehouse' },
        mainLocation: { id: 'loc-main' },
      }),
      findActiveItemAndRate: vi.fn().mockResolvedValue({
        item: { id: ITEM_ID, code: 'SP-01', name: 'Pressure Switch' },
        resolvedOfferingId: null,
        supplyRate: '500.00',
        labourRate: '0.00',
        miscellaneousRate: '0.00',
        defaultRate: '500.00',
      }),
      lockMainStockBalance: vi.fn().mockResolvedValue(null),
      listMainStockBalancesForItem: vi.fn().mockResolvedValue([
        {
          balanceId: 'bal-branded',
          brandOfferingId: OFFERING_ID,
          brandName: 'Honeywell',
          freeAvailable: '5.0000',
          unitRate: '750.00',
        },
      ]),
    });
    const svcBrand = new AmcTicketService(repoBrandReq, {
      evaluateLowStockThresholds: vi.fn(),
    } as any);

    await expect(
      svcBrand.consumeSparePart(technician, {
        amcContractId: CONTRACT_ID,
        visitId: VISIT_ID,
        warehouseId: WAREHOUSE_ID,
        itemId: ITEM_ID,
        quantity: '1',
      }),
    ).rejects.toMatchObject({
      statusCode: 422,
      code: 'BRAND_SELECTION_REQUIRED',
    });

    // Spare return reverses stock back to MAIN with amc_spare_return ledger entry
    const updateStockBalanceOnHand = vi.fn().mockResolvedValue({});
    const insertStockLedgerEntry = vi.fn().mockResolvedValue({ id: 'sle-ret-1' });
    const updateSpareConsumption = vi
      .fn()
      .mockImplementation(async (_c, _id, patch) => ({
        id: 'spare-1',
        ...patch,
      }));
    const repoReturn = createMockRepo({
      findSpareConsumptionById: vi.fn().mockResolvedValue({
        id: 'spare-1',
        amcContractId: CONTRACT_ID,
        visitId: VISIT_ID,
        ticketId: null,
        warehouseId: WAREHOUSE_ID,
        itemId: ITEM_ID,
        brandOfferingId: OFFERING_ID,
        quantity: '2.0000',
        unitRate: '750.00',
        billingStatus: 'ready_for_invoicing',
        linkedInvoiceId: null,
        returnedAt: null,
      }),
      findVisitById: vi.fn().mockResolvedValue({
        id: VISIT_ID,
        visitNumber: 'AMCV-2026-00001',
        status: 'in_progress',
      }),
      findWarehouseAndMainLocation: vi.fn().mockResolvedValue({
        warehouse: { id: WAREHOUSE_ID, name: 'Central Warehouse' },
        mainLocation: { id: 'loc-main' },
      }),
      lockMainStockBalance: vi.fn().mockResolvedValue({
        id: 'bal-branded',
        quantityOnHand: '8.0000',
        quantityReserved: '0.0000',
      }),
      updateStockBalanceOnHand,
      insertStockLedgerEntry,
      updateSpareConsumption,
    });
    const svcReturn = new AmcTicketService(repoReturn, {
      evaluateLowStockThresholds: vi.fn(),
    } as any);
    await svcReturn.returnSparePart(technician, 'spare-1', {
      reason: 'Unused spare returned to store',
    });

    expect(updateStockBalanceOnHand).toHaveBeenCalledWith(
      'bal-branded',
      '10.0000',
      expect.anything(),
    );
    expect(insertStockLedgerEntry).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceType: 'amc_spare_return',
        direction: 'in',
        quantity: '2.0000',
        balanceBefore: '8.0000',
        balanceAfter: '10.0000',
      }),
      expect.anything(),
    );
  });

  it('blocks non-admin technician from self-verifying PM visit, validates transition-first verify & SHA-256 PDF', async () => {
    const updateVisit = vi.fn().mockImplementation(async (_c, _v, patch) => ({
      id: VISIT_ID,
      visitNumber: 'AMCV-2026-00001',
      status: patch.status,
      photoStorageNamesJson: [],
      reportPdfStorageName: patch.reportPdfStorageName ?? null,
      rowVersion: 3,
    }));
    const repo = createMockRepo({
      findVisitForReport: vi.fn().mockResolvedValue({
        visit: {
          id: VISIT_ID,
          visitNumber: 'AMCV-2026-00001',
          amcContractId: CONTRACT_ID,
          scheduledDate: '2026-01-01',
          actualVisitDate: '2026-01-02',
          assignedTechnicianUserId: TECH_USER_ID,
          completedByUserId: TECH_USER_ID,
          checklistResultsJson: [],
          findingsSummary: 'All gauges nominal.',
          clientSignatoryName: 'Rakesh Mehta',
          clientRemarks: null,
          photoStorageNamesJson: [],
          status: 'completed',
          rowVersion: 2,
        },
        amcNumber: 'AMC-2026-00001',
        contractType: 'comprehensive',
        customerId: CUSTOMER_ID,
        companyName: 'Fire Safety Corp',
        customerDisplayName: 'Alpha Realty',
        customerLegalName: 'Alpha Realty Pvt Ltd',
        customerGstin: null,
        siteName: 'Alpha Tower',
        siteAddress: 'SG Highway, Ahmedabad',
        technicianName: 'Tech User',
        spares: [],
      }),
      findVisitById: vi.fn().mockResolvedValue({
        id: VISIT_ID,
        visitNumber: 'AMCV-2026-00001',
        amcContractId: CONTRACT_ID,
        status: 'completed',
        completedByUserId: TECH_USER_ID,
        rowVersion: 2,
      }),
      updateVisit,
    });

    const visitService = new AmcVisitService(repo);

    await expect(
      visitService.verifyVisit(technician, VISIT_ID, { expectedVersion: 2 }),
    ).rejects.toMatchObject({ statusCode: 403, code: 'SELF_APPROVAL_FORBIDDEN' });

    const verified = await visitService.verifyVisit(manager, VISIT_ID, {
      expectedVersion: 2,
    });
    expect(verified.status).toBe('verified');
    expect(verified.hasPdf).toBe(true);
    // First update transitions status to 'verified' BEFORE rendering PDF
    expect(updateVisit.mock.calls[0]![2]).toMatchObject({
      status: 'verified',
    });
    // Second update persists reportPdfStorageName & checksum
    expect(updateVisit.mock.calls[1]![2]).toMatchObject({
      status: 'verified',
      reportPdfChecksumSha256: expect.stringMatching(/^[0-9a-f]{64}$/),
    });

    const adminVerified = await visitService.verifyVisit(admin, VISIT_ID, {
      expectedVersion: 2,
    });
    expect(adminVerified.status).toBe('verified');
  });

  it('rejects malformed checklist JSON, missing mandatory items, and missing photo on fail', async () => {
    const repo = createMockRepo({
      findVisitById: vi.fn().mockResolvedValue({
        id: VISIT_ID,
        visitNumber: 'AMCV-2026-00001',
        amcContractId: CONTRACT_ID,
        status: 'in_progress',
        checklistTemplateId: TEMPLATE_ID,
        photoStorageNamesJson: [],
        rowVersion: 1,
      }),
      findChecklistTemplateById: vi.fn().mockResolvedValue({
        id: TEMPLATE_ID,
        items: [
          {
            itemKey: 'pump_pressure',
            sectionTitle: 'Fire Pump Room',
            itemType: 'numeric_reading',
            title: 'Header Pressure',
            minValue: 5.5,
            maxValue: 8.5,
            isMandatory: true,
            requirePhotoOnFail: true,
          },
        ],
      }),
    });
    const visitService = new AmcVisitService(repo);

    await expect(
      visitService.completeVisit(technician, VISIT_ID, {
        checklistResults: '{not-valid-json',
        findingsSummary: 'Checked site',
        clientSignatoryName: 'Rakesh Mehta',
      }),
    ).rejects.toMatchObject({ statusCode: 422, code: 'INVALID_CHECKLIST_JSON' });

    await expect(
      visitService.completeVisit(technician, VISIT_ID, {
        checklistResults: [],
        findingsSummary: 'Checked site',
        clientSignatoryName: 'Rakesh Mehta',
      }),
    ).rejects.toMatchObject({
      statusCode: 422,
      code: 'MANDATORY_CHECKLIST_ITEMS_MISSING',
    });

    // Out-of-range numeric reading auto-flags as fail -> requires photo!
    await expect(
      visitService.completeVisit(technician, VISIT_ID, {
        checklistTemplateId: TEMPLATE_ID,
        checklistResults: [
          {
            itemKey: 'pump_pressure',
            title: 'Header Pressure',
            status: 'pass',
            numericValue: 2.0,
          },
        ],
        findingsSummary: 'Low pressure found',
        clientSignatoryName: 'Rakesh Mehta',
      }),
    ).rejects.toMatchObject({
      statusCode: 422,
      code: 'PHOTO_REQUIRED_ON_FAIL',
    });
  });

  it('supports standalone unbilled spares invoicing and draft invoice cancel reopening', async () => {
    const linkAmcBillingDraftToInvoice = vi.fn().mockResolvedValue(undefined);
    const reopenAmcBillingOnInvoiceCancelOrCreditNote = vi
      .fn()
      .mockResolvedValue({
        reopenedScheduleIds: ['sched-1'],
        reopenedSpareIds: ['spare-1'],
      });
    const financeRepo = {
      withTransaction: async <T>(fn: (tx: any) => Promise<T>) => fn({} as any),
      findAmcContractForSpareInvoicing: vi.fn().mockResolvedValue({
        id: CONTRACT_ID,
        amcNumber: 'AMC-2026-00001',
        contractType: 'non_comprehensive',
        contractStatus: 'active',
        customerId: CUSTOMER_ID,
        sourceProjectId: null,
        currency: 'INR',
      }),
      listUnbilledAmcSparesForInvoice: vi.fn().mockResolvedValue([
        {
          id: 'spare-1',
          itemCode: 'SP-01',
          itemName: 'Pressure Switch',
          unitSymbol: 'NOS',
          quantity: '2.0000',
          unitRate: '500.00',
        },
      ]),
      allocateDocumentNumber: vi.fn().mockResolvedValue('FS-INV-2026-000001'),
      createInvoice: vi.fn().mockImplementation(async (inv, lines) => ({
        invoice: { id: 'inv-1', ...inv },
        lines,
      })),
      linkAmcBillingDraftToInvoice,
      appendAuditEvent: vi.fn().mockResolvedValue(undefined),
      findInvoiceById: vi.fn().mockResolvedValue({
        id: 'inv-1',
        invoiceNumber: 'FS-INV-2026-000001',
        projectId: null,
        amcContractId: CONTRACT_ID,
        status: 'draft',
        rowVersion: 1,
      }),
      updateInvoice: vi.fn().mockResolvedValue({
        id: 'inv-1',
        status: 'cancelled',
      }),
      reopenAmcBillingOnInvoiceCancelOrCreditNote,
    };

    const invoiceService = new InvoiceService(financeRepo as any);
    const created = await invoiceService.createInvoiceFromAmcSpares(
      manager,
      CONTRACT_ID,
      { taxPercent: '18.00', taxLabel: 'GST 18%' },
    );
    expect(created.invoice.grandTotal).toBe('1180.00');
    expect(linkAmcBillingDraftToInvoice).toHaveBeenCalledWith(
      COMPANY_ID,
      null,
      ['spare-1'],
      'inv-1',
      expect.anything(),
    );

    await invoiceService.cancelInvoice(manager, 'inv-1', {
      reason: 'Draft raised in error',
    });
    expect(reopenAmcBillingOnInvoiceCancelOrCreditNote).toHaveBeenCalledWith(
      COMPANY_ID,
      'inv-1',
      expect.anything(),
    );
  });

  it('auto-expires overdue contracts, escalates missed visits (>7d), and deduplicates expiry/refill alerts', async () => {
    const now = new Date('2026-11-29T08:00:00+05:30');
    const insertedOutbox: any[] = [];
    const insertedNotifs: any[] = [];
    const contractUpdates: any[] = [];
    const visitUpdates: any[] = [];
    const assetUpdates: any[] = [];

    const firstRunExpired = [
      {
        id: 'c-expired',
        companyId: COMPANY_ID,
        amcNumber: 'AMC-OLD',
        endDate: '2026-11-20',
        assignedManagerUserId: MANAGER_USER_ID,
      },
    ];
    const firstRunMissedVisits = [
      {
        visitId: 'v-overdue',
        visitNumber: 'AMCV-OLD',
        companyId: COMPANY_ID,
        amcContractId: CONTRACT_ID,
        scheduledDate: '2026-11-10',
        amcNumber: 'AMC-2026-00001',
        managerId: MANAGER_USER_ID,
      },
    ];
    let firstRunContracts = [
      {
        contract: {
          id: 'c-45d',
          amcNumber: 'AMC-45D',
          companyId: COMPANY_ID,
          endDate: '2027-01-10',
          assignedManagerUserId: MANAGER_USER_ID,
          createdByUserId: MANAGER_USER_ID,
          expiryAlert60dSentAt: null as Date | null,
          expiryAlert30dSentAt: null as Date | null,
        },
        customerName: 'Alpha Realty',
      },
      {
        contract: {
          id: 'c-15d',
          amcNumber: 'AMC-15D',
          companyId: COMPANY_ID,
          endDate: '2026-12-10',
          assignedManagerUserId: MANAGER_USER_ID,
          createdByUserId: MANAGER_USER_ID,
          expiryAlert60dSentAt: new Date('2026-10-15T00:00:00Z'),
          expiryAlert30dSentAt: null as Date | null,
        },
        customerName: 'Beta Hospital',
      },
    ];
    let firstRunAssets = [
      {
        asset: {
          id: 'asset-refill',
          companyId: COMPANY_ID,
          amcContractId: 'c-45d',
          assetName: 'CO2 4.5kg Extinguisher',
          nextRefillOrHydrotestDate: '2026-12-15',
          refillAlertSentAt: null,
        },
        amcNumber: 'AMC-45D',
        managerId: MANAGER_USER_ID,
        technicianId: TECH_USER_ID,
      },
    ];

    let amcContractSelectCount = 0;
    const makeMockDb = () => {
      amcContractSelectCount = 0;
      return {
        select: () => ({
          from: (tbl: unknown) => {
            const chain: any = {
              innerJoin: () => chain,
              where: () => {
                if (tbl === amcContracts) {
                  amcContractSelectCount++;
                  return Promise.resolve(
                    amcContractSelectCount === 1
                      ? firstRunExpired
                      : firstRunContracts,
                  );
                }
                if (tbl === amcVisits) return Promise.resolve(firstRunMissedVisits);
                if (tbl === amcBillingSchedules) return Promise.resolve([]);
                if (tbl === amcInstalledAssets) return Promise.resolve(firstRunAssets);
                if (tbl === customers) return Promise.resolve([]);
                return Promise.resolve([]);
              },
            };
            return chain;
          },
        }),
        insert: (tbl: unknown) => ({
          values: (row: unknown) => ({
            onConflictDoNothing: async () => {
              if (tbl === outboxJobs) insertedOutbox.push(row);
              if (tbl === notifications) insertedNotifs.push(row);
            },
          }),
        }),
        update: (tbl: unknown) => ({
          set: (patch: unknown) => ({
            where: async () => {
              if (tbl === amcContracts) contractUpdates.push(patch);
              if (tbl === amcVisits) visitUpdates.push(patch);
              if (tbl === amcInstalledAssets) assetUpdates.push(patch);
            },
          }),
        }),
      } as any;
    };

    const first = await processAmcScheduledAlerts(makeMockDb(), now);
    expect(first.expiredContractsCount).toBe(1);
    expect(first.missedVisitsCount).toBe(1);
    expect(first.expiryAlerts).toBe(2);
    expect(first.refillAlerts).toBe(1);
    expect(insertedOutbox).toHaveLength(3);
    expect(visitUpdates).toHaveLength(1);
    expect(assetUpdates).toHaveLength(1);

    // Repeat run with stamped timestamps produces 0 duplicate expiry/refill alerts
    firstRunContracts = firstRunContracts.map((entry, idx) => ({
      ...entry,
      contract: {
        ...entry.contract,
        expiryAlert60dSentAt: now,
        expiryAlert30dSentAt: idx === 1 ? now : null,
      },
    }));
    firstRunAssets = [];
    const second = await processAmcScheduledAlerts(makeMockDb(), now);
    expect(second.expiryAlerts).toBe(0);
    expect(second.refillAlerts).toBe(0);
  });

  it('validates, creates, updates with version bump, clones, and enforces permissions in AmcTemplateService', async () => {
    const inserted: any[] = [];
    const repo = createMockRepo({
      findChecklistTemplateByCode: vi.fn().mockResolvedValue(null),
      insertChecklistTemplate: vi.fn().mockImplementation(async (row) => {
        const saved = {
          id: TEMPLATE_ID,
          ...row,
          rowVersion: 1,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        inserted.push(saved);
        return saved;
      }),
      findChecklistTemplateById: vi.fn().mockResolvedValue({
        id: TEMPLATE_ID,
        companyId: COMPANY_ID,
        code: 'AMC-TPL-2026-0001',
        title: 'Custom Hydrant Check',
        category: 'hydrant_piping',
        moduleScope: 'amc_pm',
        version: 1,
        description: null,
        items: [
          {
            itemKey: 'hydrant_pressure',
            sectionKey: 'pump_room',
            sectionTitle: 'Pump Room',
            itemType: 'numeric_reading',
            title: 'Static Header Pressure',
            acceptanceCriteria: '5.5 to 8.5 kg/cm²',
            unit: 'kg/cm²',
            minValue: 5.5,
            maxValue: 8.5,
            isMandatory: true,
            requirePhotoOnFail: true,
          },
        ],
        isActive: true,
        rowVersion: 1,
      }),
      countVisitsUsingChecklistTemplate: vi.fn().mockResolvedValue(2),
      updateChecklistTemplate: vi.fn().mockImplementation(async (_c, _id, patch) => ({
        id: TEMPLATE_ID,
        companyId: COMPANY_ID,
        code: patch.code ?? 'AMC-TPL-2026-0001',
        title: patch.title ?? 'Updated Hydrant Check',
        category: patch.category ?? 'hydrant_piping',
        moduleScope: patch.moduleScope ?? 'amc_pm',
        version: patch.version ?? 1,
        description: patch.description ?? null,
        items: patch.items ?? [],
        isActive: patch.isActive ?? true,
        rowVersion: 2,
      })),
    });

    const service = new AmcTemplateService(repo);

    // Technician without amc.contract.manage cannot create templates
    await expect(
      service.createTemplate(technician, {
        title: 'Blocked Check',
        category: 'general',
        moduleScope: 'amc_pm',
        items: [
          {
            itemKey: 'c1',
            sectionKey: 'sec_1',
            sectionTitle: 'General',
            itemType: 'boolean_status',
            title: 'Panel Power',
            acceptanceCriteria: 'Green LED ON',
          },
        ],
      }),
    ).rejects.toMatchObject({ statusCode: 403 });

    // Rejects numeric reading with min > max
    await expect(
      service.createTemplate(manager, {
        title: 'Bad Range Template',
        items: [
          {
            itemKey: 'pressure',
            sectionKey: 'pump_room',
            sectionTitle: 'Pump Room',
            itemType: 'numeric_reading',
            title: 'Header Pressure',
            acceptanceCriteria: 'Valid range',
            minValue: 10,
            maxValue: 5,
          },
        ],
      }),
    ).rejects.toThrow(/Minimum reading/);

    // Rejects duplicate itemKey
    await expect(
      service.createTemplate(manager, {
        title: 'Dup Key Template',
        items: [
          {
            itemKey: 'same_key',
            sectionKey: 'sec_1',
            sectionTitle: 'General',
            itemType: 'boolean_status',
            title: 'Check 1',
            acceptanceCriteria: 'OK',
          },
          {
            itemKey: 'same_key',
            sectionKey: 'sec_1',
            sectionTitle: 'General',
            itemType: 'boolean_status',
            title: 'Check 2',
            acceptanceCriteria: 'OK',
          },
        ],
      }),
    ).rejects.toThrow(/Duplicate check key/);

    // Creates template with auto-generated code
    const created = await service.createTemplate(manager, {
      title: 'Custom Hydrant Check',
      category: 'hydrant_piping',
      moduleScope: 'amc_pm',
      items: [
        {
          itemKey: 'hydrant_pressure',
          sectionKey: 'pump_room',
          sectionTitle: 'Pump Room',
          itemType: 'numeric_reading',
          title: 'Static Header Pressure',
          acceptanceCriteria: '5.5 to 8.5 kg/cm²',
          unit: 'kg/cm²',
          minValue: 5.5,
          maxValue: 8.5,
          isMandatory: true,
          requirePhotoOnFail: true,
        },
      ],
    });
    expect(created.code).toBe('AMC-TPL-2026-0001');
    expect(inserted).toHaveLength(1);

    // Rejects stale expectedVersion on update
    await expect(
      service.updateTemplate(manager, TEMPLATE_ID, {
        title: 'Stale',
        expectedVersion: 99,
      }),
    ).rejects.toMatchObject({ statusCode: 409 });

    // Bumps template version when items are updated
    const updated = await service.updateTemplate(manager, TEMPLATE_ID, {
      title: 'Updated Hydrant Check',
      expectedVersion: 1,
      items: [
        {
          itemKey: 'hydrant_pressure',
          sectionKey: 'pump_room',
          sectionTitle: 'Pump Room',
          itemType: 'numeric_reading',
          title: 'Static Header Pressure',
          acceptanceCriteria: '5.5 to 8.5 kg/cm²',
          unit: 'kg/cm²',
          minValue: 5.5,
          maxValue: 8.5,
          isMandatory: true,
          requirePhotoOnFail: true,
        },
      ],
    });
    expect(updated.version).toBe(2);

    // Clones template cleanly
    const cloned = await service.cloneTemplate(manager, TEMPLATE_ID);
    expect(cloned.code).toBe('AMC-TPL-2026-0001-COPY');
    expect(cloned.title).toBe('Custom Hydrant Check (Copy)');
  });
});
