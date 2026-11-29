import { Decimal } from 'decimal.js';
import { describe, expect, it, vi } from 'vitest';
import {
  amcBillingSchedules,
  amcContracts,
  amcInstalledAssets,
  customers,
  notifications,
  outboxJobs,
} from '../../infrastructure/database/schema/index.js';
import type { AuthenticatedPrincipal } from '../auth/auth.types.js';
import { AmcRepository, processAmcScheduledAlerts } from './amc.repository.js';
import { AmcService } from './amc.service.js';
import { AmcTicketService } from './amcTicket.service.js';
import { AmcVisitService } from './amcVisit.service.js';

vi.mock('../../infrastructure/documents/amcReport.pdf.js', () => ({
  renderAmcServiceReportPdf: vi.fn(async () =>
    Buffer.from('%PDF-1.4\n%mock-amc-visit-report\n'),
  ),
}));

const COMPANY_ID = '11111111-1111-4111-8111-111111111111';
const CUSTOMER_ID = '22222222-2222-4222-8222-222222222222';
const SITE_ID = '33333333-3333-4333-8333-333333333333';
const CONTRACT_ID = '44444444-4444-4444-8444-444444444444';
const VISIT_ID = '55555555-5555-4555-8555-555555555555';
const WAREHOUSE_ID = '66666666-6666-4666-8666-666666666666';
const ITEM_ID = '77777777-7777-4777-8777-777777777777';
const TECH_USER_ID = '88888888-8888-4888-8888-888888888801';
const MANAGER_USER_ID = '88888888-8888-4888-8888-888888888802';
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
      createdByUserId: MANAGER_USER_ID,
      rowVersion: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
    }),
    findContractDetail: vi.fn().mockResolvedValue({
      id: CONTRACT_ID,
      amcNumber: 'AMC-2026-00001',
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

describe('Phase 10 AMC Module Unit Tests', () => {
  it('activates quarterly 12-month AMC with 4 visits and exact decimal billing installments', async () => {
    const insertVisits = vi.fn().mockResolvedValue([]);
    const insertBillingSchedules = vi.fn().mockResolvedValue([]);
    const repo = createMockRepo({ insertVisits, insertBillingSchedules });
    const service = new AmcService(repo);

    await service.activateContract(manager, CONTRACT_ID, { expectedVersion: 1 });

    expect(insertVisits).toHaveBeenCalledTimes(1);
    const visits = insertVisits.mock.calls[0]![0] as Array<{
      scheduledDate: string;
    }>;
    expect(visits).toHaveLength(4);
    expect(visits.map((v) => v.scheduledDate)).toEqual([
      '2026-01-01',
      '2026-04-01',
      '2026-07-01',
      '2026-10-01',
    ]);

    expect(insertBillingSchedules).toHaveBeenCalledTimes(1);
    const schedules = insertBillingSchedules.mock.calls[0]![0] as Array<{
      amount: string;
      dueDate: string;
    }>;
    expect(schedules).toHaveLength(4);
    const totalSum = schedules.reduce(
      (acc, s) => acc.plus(s.amount),
      new Decimal(0),
    );
    expect(totalSum.toFixed(2)).toBe('10000.01');
  });

  it('blocks non-admin technician from self-verifying PM visit and generates SHA-256 PDF on manager verify', async () => {
    const updateVisit = vi.fn().mockResolvedValue({
      id: VISIT_ID,
      visitNumber: 'AMCV-2026-00001',
      status: 'verified',
      photoStorageNamesJson: [],
      reportPdfStorageName: 'mock.pdf',
    });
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
    expect(updateVisit).toHaveBeenCalledWith(
      COMPANY_ID,
      VISIT_ID,
      expect.objectContaining({
        status: 'verified',
        reportPdfChecksumSha256: expect.stringMatching(/^[0-9a-f]{64}$/),
      }),
      2,
      expect.anything(),
    );

    const adminVerified = await visitService.verifyVisit(admin, VISIT_ID, {
      expectedVersion: 2,
    });
    expect(adminVerified.status).toBe('verified');
  });

  it('deducts warehouse stock on spare consumption, blocks on insufficient stock (409), and separates comprehensive vs non-comprehensive billing', async () => {
    const updateStockBalanceOnHand = vi.fn().mockResolvedValue({});
    const insertStockLedgerEntry = vi.fn().mockResolvedValue({ id: 'sle-1' });
    const insertSpareConsumption = vi
      .fn()
      .mockImplementation(async (data) => ({ id: 'spare-1', ...data }));
    const evaluateLowStockThresholds = vi.fn().mockResolvedValue(undefined);

    const makeTicketSvc = (
      contractType: 'comprehensive' | 'non_comprehensive',
      onHand: string,
    ) => {
      const repo = createMockRepo({
        findContractById: vi.fn().mockResolvedValue({
          id: CONTRACT_ID,
          amcNumber: 'AMC-2026-00001',
          contractType,
          status: 'active',
        }),
        findVisitById: vi.fn().mockResolvedValue({
          id: VISIT_ID,
          visitNumber: 'AMCV-2026-00001',
          amcContractId: CONTRACT_ID,
        }),
        findWarehouseAndMainLocation: vi.fn().mockResolvedValue({
          warehouse: { id: WAREHOUSE_ID, name: 'Central Warehouse' },
          mainLocation: { id: 'loc-main' },
        }),
        findActiveItemAndRate: vi.fn().mockResolvedValue({
          item: { id: ITEM_ID, code: 'DEMO-SMOKE', name: 'Optical Smoke Detector' },
          resolvedOfferingId: null,
          defaultRate: '950.00',
        }),
        lockMainStockBalance: vi.fn().mockResolvedValue({
          id: 'bal-1',
          quantityOnHand: onHand,
          quantityReserved: '0.0000',
        }),
        updateStockBalanceOnHand,
        insertStockLedgerEntry,
        insertSpareConsumption,
      });
      return new AmcTicketService(repo, { evaluateLowStockThresholds } as any);
    };

    // Insufficient stock blocks with 409 Conflict
    const lowStockSvc = makeTicketSvc('comprehensive', '1.0000');
    await expect(
      lowStockSvc.consumeSparePart(technician, {
        amcContractId: CONTRACT_ID,
        visitId: VISIT_ID,
        warehouseId: WAREHOUSE_ID,
        itemId: ITEM_ID,
        quantity: '3',
      }),
    ).rejects.toMatchObject({ statusCode: 409 });

    // Comprehensive contract marks isBillable = false / not_billable
    const compSvc = makeTicketSvc('comprehensive', '10.0000');
    const compResult = await compSvc.consumeSparePart(technician, {
      amcContractId: CONTRACT_ID,
      visitId: VISIT_ID,
      warehouseId: WAREHOUSE_ID,
      itemId: ITEM_ID,
      quantity: '2',
    });
    expect(compResult.isBillable).toBe(false);
    expect(compResult.billingStatus).toBe('not_billable');
    expect(updateStockBalanceOnHand).toHaveBeenCalledWith(
      'bal-1',
      '8.0000',
      expect.anything(),
    );
    expect(evaluateLowStockThresholds).toHaveBeenCalledTimes(1);

    // Non-Comprehensive contract marks isBillable = true / ready_for_invoicing
    const nonCompSvc = makeTicketSvc('non_comprehensive', '10.0000');
    const nonCompResult = await nonCompSvc.consumeSparePart(technician, {
      amcContractId: CONTRACT_ID,
      visitId: VISIT_ID,
      warehouseId: WAREHOUSE_ID,
      itemId: ITEM_ID,
      quantity: '2',
    });
    expect(nonCompResult.isBillable).toBe(true);
    expect(nonCompResult.billingStatus).toBe('ready_for_invoicing');
  });

  it('renews an active AMC with active assets and deduplicates 60d/30d expiry & refill alerts', async () => {
    const createContract = vi.fn().mockResolvedValue({
      id: 'renewed-id',
      amcNumber: 'AMC-2026-00002',
    });
    const createAssets = vi.fn().mockResolvedValue([]);
    const repo = createMockRepo({
      findContractById: vi.fn().mockResolvedValue({
        id: CONTRACT_ID,
        amcNumber: 'AMC-2026-00001',
        companyId: COMPANY_ID,
        customerId: CUSTOMER_ID,
        siteId: SITE_ID,
        sourceProjectId: null,
        contractType: 'comprehensive',
        status: 'active',
        startDate: '2026-01-01',
        endDate: '2026-12-31',
        visitFrequency: 'quarterly',
        billingFrequency: 'quarterly',
        contractValue: '50000.00',
        currency: 'INR',
        assignedManagerUserId: MANAGER_USER_ID,
        defaultTechnicianUserId: TECH_USER_ID,
        termsNotes: 'Standard SLA',
        rowVersion: 1,
      }),
      createContract,
      createAssets,
    });
    const service = new AmcService(repo);
    await service.renewContract(manager, CONTRACT_ID);
    expect(createContract).toHaveBeenCalledWith(
      expect.objectContaining({
        renewedFromAmcId: CONTRACT_ID,
        startDate: '2027-01-01',
        endDate: '2027-12-31',
        status: 'draft',
      }),
      expect.anything(),
    );
    expect(createAssets).toHaveBeenCalledTimes(1);

    // Scheduled alert worker test + repeat-run deduplication
    const now = new Date('2026-11-29T08:00:00+05:30');
    const insertedOutbox: any[] = [];
    const insertedNotifs: any[] = [];
    const contractUpdates: any[] = [];
    const assetUpdates: any[] = [];

    let firstRunContracts: Array<{
      contract: {
        id: string;
        amcNumber: string;
        companyId: string;
        endDate: string;
        assignedManagerUserId: string;
        createdByUserId: string;
        expiryAlert60dSentAt: Date | null;
        expiryAlert30dSentAt: Date | null;
      };
      customerName: string;
    }> = [
      {
        contract: {
          id: 'c-45d',
          amcNumber: 'AMC-45D',
          companyId: COMPANY_ID,
          endDate: '2027-01-10',
          assignedManagerUserId: MANAGER_USER_ID,
          createdByUserId: MANAGER_USER_ID,
          expiryAlert60dSentAt: null,
          expiryAlert30dSentAt: null,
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
          expiryAlert30dSentAt: null,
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

    const makeMockDb = () =>
      ({
        select: () => ({
          from: (tbl: unknown) => {
            const chain: any = {
              innerJoin: () => chain,
              where: () => {
                if (tbl === amcBillingSchedules) return Promise.resolve([]);
                if (tbl === amcContracts) {
                  return Promise.resolve(firstRunContracts);
                }
                if (tbl === amcInstalledAssets) {
                  return Promise.resolve(firstRunAssets);
                }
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
              if (tbl === amcInstalledAssets) assetUpdates.push(patch);
            },
          }),
        }),
      }) as any;

    const first = await processAmcScheduledAlerts(makeMockDb(), now);
    expect(first.expiryAlerts).toBe(2);
    expect(first.refillAlerts).toBe(1);
    expect(insertedOutbox).toHaveLength(3);
    expect(contractUpdates).toHaveLength(2);
    expect(assetUpdates).toHaveLength(1);

    // Second run with stamped timestamps produces 0 duplicate alerts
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
});
