import { describe, expect, it } from 'vitest';
import {
  auditEvents,
  deliveryChallans,
  invoices,
  notifications,
  outboxJobs,
  projectHandoverRecords,
  projectMembers,
  projectPunchItems,
  projects,
  purchaseOrders,
  qualityInspections,
  qualityTestReports,
  roles,
  stockBalances,
  stockLocations,
  userRoleAssignments,
  users,
  vendorBills,
  warehouses,
} from '../../infrastructure/database/schema/index.js';
import type { AuthenticatedPrincipal } from '../auth/auth.types.js';
import { QualityRepository, processNocExpiryAlerts } from './quality.repository.js';
import { QualityService } from './quality.service.js';

const COMPANY_ID = '11111111-1111-4111-8111-111111111111';
const PROJECT_ID = '22222222-2222-4222-8222-222222222222';
const QA_ENGINEER_ID = '33333333-3333-4333-8333-333333333301';
const PM_USER_ID = '33333333-3333-4333-8333-333333333302';
const FAILED_TEST_ID = '44444444-4444-4444-8444-444444444401';
const RETEST_PASSED_ID = '44444444-4444-4444-8444-444444444402';
const RETEST_FAILED_ID = '44444444-4444-4444-8444-444444444403';
const PUNCH_ID = '55555555-5555-4555-8555-555555555501';
const HANDOVER_ID = '66666666-6666-4666-8666-666666666601';

function makePrincipal(userId: string, permissionCodes: string[]): AuthenticatedPrincipal {
  return {
    sessionId: `sess-${userId}`,
    userId,
    companyId: COMPANY_ID,
    name: `User ${userId}`,
    email: `${userId}@example.com`,
    mustChangePassword: false,
    grants: permissionCodes.map((permissionCode) => ({
      permissionCode,
      scopeKind: 'company',
      scopeId: null,
      source: 'role',
    })),
  };
}

const qualityManager = makePrincipal(PM_USER_ID, [
  'projects.project.read',
  'project.quality.read',
  'project.quality.manage',
  'project.punch_item.manage',
  'project.punch_item.close',
  'project.handover.manage',
  'project.handover.certify',
  'project.closure.execute',
]);

const MGMT_USER_ID = '33333333-3333-4333-8333-333333333303';
const managementPrincipal = makePrincipal(MGMT_USER_ID, [
  'projects.project.read',
  'project.handover.manage',
  'project.closure.execute',
  'project.closure.exception',
]);

type TableHandler = {
  selectQueue?: unknown[][];
  selectDefault?: unknown[];
};

function createTableMockDb(handlers: Map<object, TableHandler> = new Map()) {
  const inserted = new Map<object, Record<string, unknown>[]>();
  const updated = new Map<object, Record<string, unknown>[]>();
  let idSeq = 1;

  function attachPromise<T extends Record<string, unknown>>(
    buildMethods: (target: Record<string, unknown>) => T,
    resolveValue: () => unknown,
  ): T {
    const promise = Promise.resolve().then(() => resolveValue()) as unknown as Record<string, unknown>;
    return Object.assign(promise, buildMethods(promise)) as T;
  }

  function makeSelectChain(table: object) {
    return attachPromise(
      (target) => ({
        innerJoin: () => target,
        leftJoin: () => target,
        where: () => target,
        groupBy: () => target,
        orderBy: () => target,
        limit: () => target,
        for: () => target,
      }),
      () => {
        const entry = handlers.get(table);
        return entry?.selectQueue && entry.selectQueue.length > 0
          ? (entry.selectQueue.shift() ?? [])
          : (entry?.selectDefault ?? []);
      },
    );
  }

  const executor: Record<string, unknown> = {
    select: () => ({ from: (table: object) => makeSelectChain(table) }),
    selectDistinct: () => ({ from: (table: object) => makeSelectChain(table) }),
    insert: (table: object) => ({
      values: (values: Record<string, unknown> | Record<string, unknown>[]) => {
        const rows = (Array.isArray(values) ? values : [values]).map((row) => ({
          id: `00000000-0000-4000-8000-${String(idSeq++).padStart(12, '0')}`,
          createdAt: new Date(),
          updatedAt: new Date(),
          ...row,
        }));
        const existing = inserted.get(table) ?? [];
        existing.push(...rows);
        inserted.set(table, existing);

        return attachPromise(
          (target) => ({
            onConflictDoNothing: () => target,
            onConflictDoUpdate: () => target,
            returning: () => Promise.resolve(rows),
          }),
          () => rows,
        );
      },
    }),
    update: (table: object) => ({
      set: (values: Record<string, unknown>) => {
        const existing = updated.get(table) ?? [];
        existing.push(values);
        updated.set(table, existing);
        const rows = [{ id: HANDOVER_ID, ...values }];
        return attachPromise(
          (target) => ({
            where: () => target,
            returning: () => Promise.resolve(rows),
          }),
          () => rows,
        );
      },
    }),
    transaction: async <T>(fn: (tx: unknown) => Promise<T>) => fn(executor),
  };

  return { db: executor as never, inserted, updated };
}

function createQualityHarness(handlers: Map<object, TableHandler>) {
  if (!handlers.has(projects)) {
    handlers.set(projects, { selectDefault: [{ id: PROJECT_ID }] });
  }
  const { db, inserted, updated } = createTableMockDb(handlers);
  const repo = new QualityRepository(db);
  const service = new QualityService(repo);
  return { db, service, repo, inserted, updated };
}

describe('Quality & Handover P8 End-to-End Integration', () => {
  it('spawns punch item from failed hydrostatic test and enforces passed retest before closing critical/major snag', async () => {
    const handlers = new Map<object, TableHandler>([
      [
        qualityTestReports,
        {
          selectQueue: [
            // createPunchItemFromFailure checks source test exists
            [
              {
                id: FAILED_TEST_ID,
                projectId: PROJECT_ID,
                reportNumber: 'TR-2026-00001',
                status: 'rejected',
              },
            ],
            // closePunchItemAttempt 2 checks retestTestReportId (rejected!)
            [
              {
                id: RETEST_FAILED_ID,
                projectId: PROJECT_ID,
                reportNumber: 'TR-2026-00002',
                status: 'rejected',
                parameters: { result: 'fail' },
              },
            ],
            // closePunchItemAttempt 3 checks retestTestReportId (verified passing!)
            [
              {
                id: RETEST_PASSED_ID,
                projectId: PROJECT_ID,
                reportNumber: 'TR-2026-00003',
                status: 'verified',
                conductedByUserId: PM_USER_ID,
                parameters: { result: 'pass' },
              },
            ],
          ],
        },
      ],
      [
        projectPunchItems,
        {
          selectDefault: [
            {
              id: PUNCH_ID,
              projectId: PROJECT_ID,
              itemNumber: 'SNAG-2026-00001',
              severity: 'critical',
              status: 'rectified',
              reportedByUserId: QA_ENGINEER_ID,
              assignedToUserId: QA_ENGINEER_ID,
              rectifiedByUserId: QA_ENGINEER_ID,
              sourceInspectionId: null,
              sourceTestReportId: FAILED_TEST_ID,
            },
          ],
        },
      ],
    ]);

    const { service, inserted, updated } = createQualityHarness(handlers);

    await service.createPunchItemFromQualityFailure(qualityManager, PROJECT_ID, {
      sourceTestReportId: FAILED_TEST_ID,
      title: 'Failed Hydrostatic Pressure Drop',
      description: 'Pressure dropped 1.5 bar on Riser A',
      location: 'Tower A Riser 1',
      severity: 'critical',
    });

    const createdPunches = inserted.get(projectPunchItems) ?? [];
    expect(createdPunches).toHaveLength(1);
    expect(createdPunches[0]).toMatchObject({ sourceTestReportId: FAILED_TEST_ID, severity: 'critical' });

    // Attempt 1: Missing retest reference -> 422 error
    await expect(
      service.closePunchItem(qualityManager, PROJECT_ID, PUNCH_ID, {
        status: 'verified_closed',
        closureRemarks: 'Looks okay',
      }),
    ).rejects.toThrow(/Retest verification required/);

    // Attempt 2: Rejected retest reference -> 422 error
    await expect(
      service.closePunchItem(qualityManager, PROJECT_ID, PUNCH_ID, {
        status: 'verified_closed',
        closureRemarks: 'Checked second attempt',
        retestTestReportId: RETEST_FAILED_ID,
      }),
    ).rejects.toThrow(/must be verified and passing/);

    // Attempt 3: Verified passing retest -> succeeds and persists retestTestReportId
    await service.closePunchItem(qualityManager, PROJECT_ID, PUNCH_ID, {
      status: 'verified_closed',
      closureRemarks: 'Verified 10.5 bar held 2 hours',
      retestTestReportId: RETEST_PASSED_ID,
    });

    const punchUpdates = updated.get(projectPunchItems) ?? [];
    expect(punchUpdates.at(-1)).toMatchObject({
      status: 'verified_closed',
      retestTestReportId: RETEST_PASSED_ID,
    });
  });

  it('blocks commercial closure with 409 when open PO, unverified DC, or leftover site stock remain, unless audited exception is provided', async () => {
    const baseHandover = {
      id: HANDOVER_ID,
      companyId: COMPANY_ID,
      projectId: PROJECT_ID,
      status: 'operationally_complete',
      clearanceCertificateStatus: 'accepted',
      nocStatus: 'accepted',
      completionDocumentStatus: 'accepted',
    };

    const handlers = new Map<object, TableHandler>([
      [projectHandoverRecords, { selectDefault: [baseHandover] }],
      [
        purchaseOrders,
        {
          selectDefault: [
            { id: 'po-1', poNumber: 'PO-2026-00010', title: 'Sprinklers', status: 'issued', grandTotal: '50000.00' },
          ],
        },
      ],
      [
        deliveryChallans,
        {
          selectDefault: [
            { id: 'dc-1', dcNumber: 'DC-2026-00004', status: 'dispatched', warehouseId: 'wh-1' },
          ],
        },
      ],
      [
        stockBalances,
        {
          selectDefault: [
            {
              balanceId: 'bal-1',
              warehouseId: 'wh-1',
              warehouseName: 'Central Store',
              itemId: 'item-1',
              itemCode: 'VALVE-50',
              itemName: '50mm NRV',
              unitSymbol: 'Nos',
              quantityOnHand: '2.0000',
            },
          ],
        },
      ],
      [stockLocations, { selectDefault: [] }],
      [warehouses, { selectDefault: [] }],
    ]);

    const { service, inserted, updated } = createQualityHarness(handlers);

    const readiness = await service.getClosureReadiness(qualityManager, PROJECT_ID);
    expect(readiness.hasBlockers).toBe(true);
    expect(readiness.isReadyForCleanClosure).toBe(false);
    expect(readiness.openPurchaseOrders).toHaveLength(1);
    expect(readiness.unverifiedDeliveryChallans).toHaveLength(1);
    expect(readiness.leftoverSiteStock).toHaveLength(1);

    // Non-management PM without project.closure.exception -> 403 block
    await expect(
      service.executeCommercialClosure(qualityManager, PROJECT_ID, {
        commercialClosureNotes: 'Closing',
        closureExceptionReason: 'Attempted PM override without exception permission',
      }),
    ).rejects.toThrow(/requires project\.closure\.exception/);

    // Management with project.closure.exception but without exception reason -> 409 block
    await expect(
      service.executeCommercialClosure(managementPrincipal, PROJECT_ID, {
        commercialClosureNotes: 'Closing',
      }),
    ).rejects.toThrow(/Commercial closure blocked: unresolved reconciliation items remain/);

    // Management with audited exception -> succeeds & records snapshot + audit event
    await service.executeCommercialClosure(managementPrincipal, PROJECT_ID, {
      commercialClosureNotes: 'Final retention invoiced',
      closureExceptionReason: 'PO-00010 short-closed pending supplier memo; 2 valves billed as spares.',
    });

    const hoUpdates = updated.get(projectHandoverRecords) ?? [];
    expect(hoUpdates.at(-1)).toMatchObject({
      status: 'closed',
      closureExceptionApprovedByUserId: MGMT_USER_ID,
      closureExceptionReason: 'PO-00010 short-closed pending supplier memo; 2 valves billed as spares.',
    });
    expect(hoUpdates.at(-1)!.closureReconciliationSnapshot).toMatchObject({
      usedException: true,
      openPurchaseOrdersCount: 1,
      unverifiedDeliveryChallansCount: 1,
      leftoverSiteStockCount: 1,
    });

    const audits = inserted.get(auditEvents) ?? [];
    expect(audits.some((a) => a.action === 'quality.commercial_closure_with_exception')).toBe(true);
  });

  it('blocks commercial closure when unpaid customer invoices or unpaid vendor bills exist (Phase 9 closure hook)', async () => {
    const handlers = new Map<object, TableHandler>([
      [
        projectHandoverRecords,
        {
          selectDefault: [
            {
              id: HANDOVER_ID,
              companyId: COMPANY_ID,
              projectId: PROJECT_ID,
              status: 'operationally_complete',
            },
          ],
        },
      ],
      [
        invoices,
        {
          selectDefault: [
            { id: 'inv-1', invoiceNumber: 'FS-INV-2026-000001', status: 'issued', grandTotal: '50000.00', balanceDue: '25000.00' },
          ],
        },
      ],
      [
        vendorBills,
        {
          selectDefault: [
            { id: 'vb-1', billEntryNumber: 'FS-VB-2026-000001', vendorInvoiceNumber: 'SUP-9', status: 'approved', grandTotal: '18000.00', balanceDue: '18000.00' },
          ],
        },
      ],
    ]);

    const { service } = createQualityHarness(handlers);
    const readiness = await service.getClosureReadiness(qualityManager, PROJECT_ID);
    expect(readiness.hasBlockers).toBe(true);
    expect(readiness.unpaidCustomerInvoices).toHaveLength(1);
    expect(readiness.unpaidVendorBills).toHaveLength(1);

    await expect(
      service.executeCommercialClosure(managementPrincipal, PROJECT_ID, {}),
    ).rejects.toThrow(/1 unpaid customer invoice\(s\).*1 unpaid vendor bill\(s\)/);
  });

  it('never waives statutory handover certificates (Invariant 10)', async () => {
    const handlers = new Map<object, TableHandler>([
      [
        projectHandoverRecords,
        {
          selectDefault: [
            {
              id: HANDOVER_ID,
              status: 'not_started',
              clearanceCertificateStatus: 'accepted',
              clearanceCertificateNumber: 'CLR-1',
              clearanceCertificateFileUrl: 'https://example.com/clr.pdf',
              nocStatus: 'pending',
              nocNumber: null,
              nocFileUrl: null,
              completionDocumentStatus: 'accepted',
              completionDocumentNumber: 'CMP-1',
              completionDocumentFileUrl: 'https://example.com/cmp.pdf',
            },
          ],
        },
      ],
    ]);

    const { service } = createQualityHarness(handlers);
    await expect(
      service.certifyOperationalCompletion(qualityManager, PROJECT_ID, {}),
    ).rejects.toThrow(/Fire Department No Objection Certificate \(NOC\) must be uploaded and accepted/);
  });

  it('emits deduplicated 60d and 30d NOC expiry alerts and suppresses already-sent windows', async () => {
    const now = new Date('2026-11-28T00:00:00Z');
    const handlers = new Map<object, TableHandler>([
      [
        projectHandoverRecords,
        {
          selectQueue: [
            [
              {
                handoverId: 'ho-45d',
                companyId: COMPANY_ID,
                projectId: 'proj-45d',
                projectNumber: 'PRJ-2026-01',
                projectTitle: 'Alpha Tower',
                nocNumber: 'NOC-101',
                nocExpiryDate: '2027-01-12', // 45 days from 2026-11-28
                alert60dSentAt: null,
                alert30dSentAt: null,
              },
              {
                handoverId: 'ho-20d',
                companyId: COMPANY_ID,
                projectId: 'proj-20d',
                projectNumber: 'PRJ-2026-02',
                projectTitle: 'Beta Mall',
                nocNumber: 'NOC-202',
                nocExpiryDate: '2026-12-18', // 20 days from 2026-11-28
                alert60dSentAt: new Date('2026-10-20T00:00:00Z'),
                alert30dSentAt: null,
              },
              {
                handoverId: 'ho-already-sent',
                companyId: COMPANY_ID,
                projectId: 'proj-done',
                projectNumber: 'PRJ-2026-03',
                projectTitle: 'Gamma Plant',
                nocNumber: 'NOC-303',
                nocExpiryDate: '2026-12-10',
                alert60dSentAt: new Date('2026-10-15T00:00:00Z'),
                alert30dSentAt: new Date('2026-11-15T00:00:00Z'),
              },
            ],
          ],
        },
      ],
      [projectMembers, { selectDefault: [{ userId: PM_USER_ID, email: 'pm@example.com' }] }],
      [userRoleAssignments, { selectDefault: [] }],
      [projects, { selectDefault: [] }],
      [roles, { selectDefault: [] }],
      [users, { selectDefault: [] }],
      [qualityInspections, { selectDefault: [] }],
    ]);

    const { db, inserted, updated } = createQualityHarness(handlers);
    const alertsSent = await processNocExpiryAlerts(db, now);
    expect(alertsSent).toBe(2);

    const jobRows = inserted.get(outboxJobs) ?? [];
    expect(jobRows).toHaveLength(2);
    expect(jobRows[0]).toMatchObject({
      type: 'quality.noc_expiry_alert',
      dedupKey: 'noc-expiry-60d:ho-45d:2027-01-12',
    });
    expect(jobRows[1]).toMatchObject({
      type: 'quality.noc_expiry_alert',
      dedupKey: 'noc-expiry-30d:ho-20d:2026-12-18',
    });

    const notifRows = inserted.get(notifications) ?? [];
    expect(notifRows).toHaveLength(2);
    expect(notifRows[0]).toMatchObject({ severity: 'info', type: 'quality.noc_expiry_alert' });
    expect(notifRows[1]).toMatchObject({ severity: 'warning', type: 'quality.noc_expiry_alert' });

    const hoUpdates = updated.get(projectHandoverRecords) ?? [];
    expect(hoUpdates).toHaveLength(2);
    expect(hoUpdates[0]!.nocExpiryAlert60dSentAt).toBe(now);
    expect(hoUpdates[1]!.nocExpiryAlert30dSentAt).toBe(now);
  });
});
