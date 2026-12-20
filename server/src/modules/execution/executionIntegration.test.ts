import { describe, expect, it } from 'vitest';
import {
  auditEvents,
  dailyProgressReports,
  dailyReportMaterialConsumption,
  dailyReportRevisions,
  dailyReportTaskProgress,
  documentCounters,
  items,
  materialIssueRequestLines,
  materialIssueRequests,
  notifications,
  procurementRequisitionLines,
  procurementRequisitions,
  projectCommercialBaselines,
  projectDelays,
  projectMembers,
  projectMilestones,
  projects,
  projectTasks,
  projectVariations,
  roles,
  stockBalances,
  stockLedgerEntries,
  stockLocations,
  stockReservations,
  userRoleAssignments,
  users,
  warehouses,
} from '../../infrastructure/database/schema/index.js';
import type { AuthenticatedPrincipal } from '../auth/auth.types.js';
import { ExecutionRepository } from './execution.repository.js';
import { ExecutionService } from './execution.service.js';

const COMPANY_ID = '11111111-1111-4111-8111-111111111111';
const PROJECT_ID = '22222222-2222-4222-8222-222222222222';
const SUBMITTER_ID = '33333333-3333-4333-8333-333333333301';
const MANAGER_ID = '33333333-3333-4333-8333-333333333302';
const ITEM_ID = '44444444-4444-4444-8444-444444444401';
const UNIT_ID = '55555555-5555-4555-8555-555555555501';
const WAREHOUSE_ID = '66666666-6666-4666-8666-666666666601';
const MAIN_LOC_ID = '77777777-7777-4777-8777-777777777701';
const SITE_LOC_ID = '77777777-7777-4777-8777-777777777702';
const DPR_ID = '88888888-8888-4888-8888-888888888801';
const CONSUMPTION_ID = '88888888-8888-4888-8888-888888888802';
const DELAY_ID = '99999999-9999-4999-8999-999999999901';
const MS_1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const MS_2 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
const TASK_1 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';
const TASK_2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2';
const VAR_ID = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1';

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

const pmPrincipal = makePrincipal(MANAGER_ID, [
  'projects.project.read',
  'project.execution.read',
  'project.execution.manage',
  'project.daily_report.review',
  'project.delay.review',
  'project.variation.create',
  'project.variation.manage',
  'project.variation.review',
  'project.variation.approve',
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
            returning: () =>
              Promise.resolve(
                rows.map((r) => ({
                  ...(table === documentCounters ? { lastValue: 1 } : {}),
                  ...r,
                })),
              ),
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
        const rows = [{ id: `upd-${idSeq++}`, ...values }];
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

function createServiceHarness(handlers: Map<object, TableHandler>) {
  if (!handlers.has(projects)) {
    handlers.set(projects, { selectDefault: [{ id: PROJECT_ID }] });
  }
  const { db, inserted, updated } = createTableMockDb(handlers);
  const repo = new ExecutionRepository(db);
  const service = new ExecutionService(repo);
  return { service, repo, inserted, updated };
}

describe('Execution P7 End-to-End Integration', () => {
  it('deducts exact site stock and writes site_consumption ledger on DPR approval', async () => {
    const handlers = new Map<object, TableHandler>([
      [
        dailyProgressReports,
        {
          selectQueue: [
            [
              {
                id: DPR_ID,
                companyId: COMPANY_ID,
                projectId: PROJECT_ID,
                reportNumber: 'DPR-2026-00001',
                reportDate: '2026-11-28',
                status: 'submitted',
                submittedByUserId: SUBMITTER_ID,
                currentRevisionId: 'rev-1',
              },
            ],
            [
              {
                id: DPR_ID,
                projectId: PROJECT_ID,
                reportNumber: 'DPR-2026-00001',
                reportDate: '2026-11-28',
                status: 'approved',
                submittedByUserId: SUBMITTER_ID,
                submittedByName: 'Site Engineer',
                currentRevisionId: 'rev-1',
                rowVersion: 2,
              },
            ],
          ],
        },
      ],
      [
        dailyReportRevisions,
        {
          selectQueue: [
            [{ id: 'rev-1', reportId: DPR_ID, revisionNumber: 1, workSummary: 'Pipes laid' }],
            [{ id: 'rev-1', reportId: DPR_ID, revisionNumber: 1, workSummary: 'Pipes laid' }],
          ],
        },
      ],
      [
        dailyReportTaskProgress,
        { selectDefault: [] },
      ],
      [
        dailyReportMaterialConsumption,
        {
          selectDefault: [
            {
              id: CONSUMPTION_ID,
              itemId: ITEM_ID,
              brandOfferingId: null,
              quantityConsumed: '3.0000',
              uniqueConsumptionKey: 'key-1',
              stockLedgerEntryId: null,
              isReversed: false,
              itemCode: 'MS-PIPE-65',
              itemName: 'MS Pipe 65mm',
            },
          ],
        },
      ],
      [stockLocations, { selectDefault: [{ id: SITE_LOC_ID }] }],
      [
        stockBalances,
        {
          selectDefault: [
            {
              id: 'bal-site-1',
              companyId: COMPANY_ID,
              warehouseId: WAREHOUSE_ID,
              locationId: SITE_LOC_ID,
              itemId: ITEM_ID,
              brandOfferingId: null,
              quantityOnHand: '10.0000',
            },
          ],
        },
      ],
      [stockLedgerEntries, { selectDefault: [] }],
    ]);

    const { service, inserted, updated } = createServiceHarness(handlers);
    await service.reviewDailyReport(pmPrincipal, PROJECT_ID, DPR_ID, {
      action: 'approve',
      reviewNotes: 'Verified on site',
    });

    const balUpdates = updated.get(stockBalances) ?? [];
    expect(balUpdates).toHaveLength(1);
    expect(balUpdates[0]).toMatchObject({ quantityOnHand: '7.0000' });

    const ledgerRows = inserted.get(stockLedgerEntries) ?? [];
    expect(ledgerRows).toHaveLength(1);
    expect(ledgerRows[0]).toMatchObject({
      sourceType: 'site_consumption',
      sourceId: CONSUMPTION_ID,
      direction: 'out',
      quantity: '3.0000',
      balanceBefore: '10.0000',
      balanceAfter: '7.0000',
      locationId: SITE_LOC_ID,
    });

    const consumptionUpdates = updated.get(dailyReportMaterialConsumption) ?? [];
    expect(consumptionUpdates.some((u) => u.isReversed === false && u.stockLedgerEntryId)).toBe(true);
  });

  it('prevents double deduction when stockLedgerEntryId already exists for DPR line', async () => {
    const handlers = new Map<object, TableHandler>([
      [
        dailyProgressReports,
        {
          selectQueue: [
            [
              {
                id: DPR_ID,
                companyId: COMPANY_ID,
                projectId: PROJECT_ID,
                reportNumber: 'DPR-2026-00001',
                status: 'submitted',
                submittedByUserId: SUBMITTER_ID,
                currentRevisionId: 'rev-1',
              },
            ],
            [{ id: DPR_ID, projectId: PROJECT_ID, status: 'approved', submittedByUserId: SUBMITTER_ID }],
          ],
        },
      ],
      [dailyReportRevisions, { selectDefault: [{ id: 'rev-1', revisionNumber: 1 }] }],
      [dailyReportTaskProgress, { selectDefault: [] }],
      [
        dailyReportMaterialConsumption,
        {
          selectQueue: [
            [
              {
                id: CONSUMPTION_ID,
                itemId: ITEM_ID,
                brandOfferingId: null,
                quantityConsumed: '3.0000',
                uniqueConsumptionKey: 'key-1',
                stockLedgerEntryId: 'existing-ledger-id',
                isReversed: false,
                itemCode: 'MS-PIPE-65',
                itemName: 'MS Pipe 65mm',
              },
            ],
            [],
          ],
        },
      ],
      [stockLocations, { selectDefault: [{ id: SITE_LOC_ID }] }],
      [stockBalances, { selectDefault: [{ id: 'bal-site-1', itemId: ITEM_ID, brandOfferingId: null, quantityOnHand: '7.0000' }] }],
      [stockLedgerEntries, { selectDefault: [] }],
    ]);

    const { service, inserted, updated } = createServiceHarness(handlers);
    await service.reviewDailyReport(pmPrincipal, PROJECT_ID, DPR_ID, {
      action: 'approve',
      reviewNotes: 'Idempotent replay check',
    });

    expect(updated.get(stockBalances) ?? []).toHaveLength(0);
    expect(inserted.get(stockLedgerEntries) ?? []).toHaveLength(0);
  });

  it('blocks DPR approval with 409 Conflict when project site stock is insufficient', async () => {
    const handlers = new Map<object, TableHandler>([
      [
        dailyProgressReports,
        {
          selectDefault: [
            {
              id: DPR_ID,
              companyId: COMPANY_ID,
              projectId: PROJECT_ID,
              reportNumber: 'DPR-2026-00002',
              status: 'submitted',
              submittedByUserId: SUBMITTER_ID,
              currentRevisionId: 'rev-2',
            },
          ],
        },
      ],
      [dailyReportRevisions, { selectDefault: [{ id: 'rev-2', revisionNumber: 1 }] }],
      [
        dailyReportMaterialConsumption,
        {
          selectDefault: [
            {
              id: CONSUMPTION_ID,
              itemId: ITEM_ID,
              brandOfferingId: null,
              quantityConsumed: '15.0000',
              uniqueConsumptionKey: 'key-2',
              stockLedgerEntryId: null,
              isReversed: false,
              itemCode: 'MS-PIPE-65',
              itemName: 'MS Pipe 65mm',
            },
          ],
        },
      ],
      [stockLocations, { selectDefault: [{ id: SITE_LOC_ID }] }],
      [
        stockBalances,
        {
          selectDefault: [
            {
              id: 'bal-site-1',
              warehouseId: WAREHOUSE_ID,
              locationId: SITE_LOC_ID,
              itemId: ITEM_ID,
              brandOfferingId: null,
              quantityOnHand: '4.0000',
            },
          ],
        },
      ],
    ]);

    const { service, updated } = createServiceHarness(handlers);
    await expect(
      service.reviewDailyReport(pmPrincipal, PROJECT_ID, DPR_ID, {
        action: 'approve',
        reviewNotes: 'Attempt over-consumption',
      }),
    ).rejects.toThrow(/Insufficient verified site stock/);

    expect(updated.get(stockBalances) ?? []).toHaveLength(0);
  });

  it('posts site_consumption_reversal and restores site stock when returning an approved DPR', async () => {
    const handlers = new Map<object, TableHandler>([
      [
        dailyProgressReports,
        {
          selectQueue: [
            [
              {
                id: DPR_ID,
                companyId: COMPANY_ID,
                projectId: PROJECT_ID,
                reportNumber: 'DPR-2026-00001',
                status: 'approved',
                submittedByUserId: SUBMITTER_ID,
                currentRevisionId: 'rev-1',
              },
            ],
            [{ id: DPR_ID, projectId: PROJECT_ID, status: 'returned', submittedByUserId: SUBMITTER_ID }],
          ],
        },
      ],
      [dailyReportRevisions, { selectDefault: [{ id: 'rev-1', revisionNumber: 1 }] }],
      [dailyReportTaskProgress, { selectDefault: [] }],
      [
        dailyReportMaterialConsumption,
        {
          selectDefault: [
            {
              id: CONSUMPTION_ID,
              revisionId: 'rev-1',
              itemId: ITEM_ID,
              brandOfferingId: null,
              quantityConsumed: '3.0000',
              stockLedgerEntryId: 'ledger-out-1',
              isReversed: false,
            },
          ],
        },
      ],
      [
        stockLedgerEntries,
        {
          selectQueue: [
            // 1. Check existingReversal (none yet)
            [],
            // 2. Fetch origEntry for reversal
            [
              {
                id: 'ledger-out-1',
                warehouseId: WAREHOUSE_ID,
                locationId: SITE_LOC_ID,
                itemId: ITEM_ID,
                brandOfferingId: null,
                quantity: '3.0000',
                direction: 'out',
                sourceType: 'site_consumption',
                sourceId: CONSUMPTION_ID,
              },
            ],
          ],
        },
      ],
      [
        stockBalances,
        {
          selectDefault: [
            {
              id: 'bal-site-1',
              warehouseId: WAREHOUSE_ID,
              locationId: SITE_LOC_ID,
              itemId: ITEM_ID,
              brandOfferingId: null,
              quantityOnHand: '7.0000',
            },
          ],
        },
      ],
    ]);

    const { service, inserted, updated } = createServiceHarness(handlers);
    await service.reviewDailyReport(pmPrincipal, PROJECT_ID, DPR_ID, {
      action: 'return',
      reviewNotes: 'Quantity typo, please revise',
    });

    const balUpdates = updated.get(stockBalances) ?? [];
    expect(balUpdates[0]).toMatchObject({ quantityOnHand: '10.0000' });

    const ledgerRows = inserted.get(stockLedgerEntries) ?? [];
    expect(ledgerRows).toHaveLength(1);
    expect(ledgerRows[0]).toMatchObject({
      sourceType: 'site_consumption_reversal',
      direction: 'in',
      quantity: '3.0000',
      balanceBefore: '7.0000',
      balanceAfter: '10.0000',
    });

    const consumptionUpdates = updated.get(dailyReportMaterialConsumption) ?? [];
    expect(consumptionUpdates.some((u) => u.isReversed === true)).toBe(true);
  });

  it('cascades delayDays across affected milestones and dependent open tasks on delay approval', async () => {
    const handlers = new Map<object, TableHandler>([
      [
        projectDelays,
        {
          selectDefault: [
            {
              id: DELAY_ID,
              projectId: PROJECT_ID,
              taskId: TASK_1,
              affectedMilestoneId: MS_1,
              delayNumber: 'DEL-2026-00001',
              delayDays: 5,
              status: 'reported',
              reportedByUserId: SUBMITTER_ID,
            },
          ],
        },
      ],
      [
        projectMilestones,
        {
          selectQueue: [
            // Anchor milestone
            [{ id: MS_1, orderIndex: 1, targetDate: '2026-12-01', status: 'in_progress' }],
            // Subsequent uncompleted milestones >= orderIndex 1
            [
              { id: MS_1, orderIndex: 1, targetDate: '2026-12-01', status: 'in_progress' },
              { id: MS_2, orderIndex: 2, targetDate: '2026-12-10', status: 'pending' },
            ],
          ],
        },
      ],
      [
        projectTasks,
        {
          selectDefault: [
            {
              id: TASK_1,
              milestoneId: MS_1,
              dependsOnTaskId: null,
              status: 'not_started',
              plannedStartDate: '2026-12-01',
              plannedEndDate: '2026-12-05',
            },
            {
              id: TASK_2,
              milestoneId: null,
              dependsOnTaskId: TASK_1,
              status: 'not_started',
              plannedStartDate: '2026-12-06',
              plannedEndDate: '2026-12-10',
            },
          ],
        },
      ],
    ]);

    const { service, inserted, updated } = createServiceHarness(handlers);
    await service.reviewDelay(pmPrincipal, PROJECT_ID, DELAY_ID, {
      action: 'approve',
      reviewNotes: 'Client shutdown confirmed',
      cascadeSchedule: true,
    });

    const msUpdates = updated.get(projectMilestones) ?? [];
    expect(msUpdates.map((u) => u.targetDate)).toEqual(['2026-12-07', '2026-12-16']);

    const taskUpdates = updated.get(projectTasks) ?? [];
    expect(taskUpdates).toHaveLength(2);
    expect(taskUpdates[0]).toMatchObject({
      plannedStartDate: '2026-12-07',
      plannedEndDate: '2026-12-11',
    });
    expect(taskUpdates[1]).toMatchObject({
      plannedStartDate: '2026-12-11',
      plannedEndDate: '2026-12-16',
    });

    const delayUpdates = updated.get(projectDelays) ?? [];
    expect(delayUpdates[0]).toMatchObject({ status: 'approved', cascadeApplied: true });

    const auditRows = inserted.get(auditEvents) ?? [];
    expect(auditRows.some((a) => a.action === 'execution.delay_schedule_cascaded')).toBe(true);
  });

  it('updates commercial baseline revisedContractValue on variation customer approval and triggers Store MIR + Purchase Requisition split', async () => {
    const handlers = new Map<object, TableHandler>([
      [
        projectVariations,
        {
          selectQueue: [
            // findVariation
            [
              {
                id: VAR_ID,
                projectId: PROJECT_ID,
                variationNumber: 'VAR-2026-00001',
                status: 'approved_internal',
                costImpactAmount: '25000.00',
              },
            ],
            // recordVariationCustomerApproval: customer_approved variations list
            [{ costImpactAmount: '25000.00' }],
            // triggerVariationMaterialPlan: locked variation row
            [
              {
                id: VAR_ID,
                projectId: PROJECT_ID,
                variationNumber: 'VAR-2026-00001',
                title: 'Extra Smoke Detectors',
                scopeDeltaSummary: 'Basement 2 addition',
                status: 'customer_approved',
                materialPlanTriggeredAt: null,
                revisedBoqRevisionId: null,
                extraMaterialItems: [
                  { itemId: ITEM_ID, unitId: UNIT_ID, deltaQty: '10.0000', notes: 'B2 detectors' },
                ],
              },
            ],
          ],
        },
      ],
      [
        projectCommercialBaselines,
        {
          selectDefault: [
            {
              id: 'base-1',
              originalContractValue: '100000.00',
              quotationGrandTotal: '100000.00',
              quotationRevisionId: 'qrev-1',
            },
          ],
        },
      ],
      [
        items,
        {
          selectDefault: [
            {
              id: ITEM_ID,
              code: 'SMK-01',
              name: 'Photoelectric Smoke Detector',
              specification: 'EN54',
              unitId: UNIT_ID,
              unitSymbol: 'Nos',
            },
          ],
        },
      ],
      [warehouses, { selectDefault: [{ id: WAREHOUSE_ID, name: 'Central Store' }] }],
      [stockLocations, { selectDefault: [{ id: MAIN_LOC_ID, warehouseId: WAREHOUSE_ID, locationType: 'main' }] }],
      [
        stockBalances,
        {
          selectDefault: [
            {
              id: 'bal-main-1',
              itemId: ITEM_ID,
              brandOfferingId: null,
              quantityOnHand: '6.0000',
              quantityReserved: '2.0000',
            },
          ],
        },
      ],
      [users, { selectDefault: [{ userId: SUBMITTER_ID }] }],
    ]);

    const { service, inserted, updated } = createServiceHarness(handlers);
    await service.recordVariationCustomerApproval(pmPrincipal, PROJECT_ID, VAR_ID, {
      customerEvidenceSnapshot: 'Signed addendum PDF',
    });

    const baseUpdates = updated.get(projectCommercialBaselines) ?? [];
    expect(baseUpdates).toHaveLength(1);
    expect(baseUpdates[0]).toMatchObject({
      originalContractValue: '100000.00',
      variationCostDelta: '25000.00',
      revisedContractValue: '125000.00',
    });

    const planResult = await service.triggerVariationMaterialPlan(pmPrincipal, PROJECT_ID, VAR_ID, {
      mode: 'auto',
    });
    expect(planResult.mir).not.toBeNull();
    expect(planResult.requisition).not.toBeNull();

    // Free stock in main store = 6 - 2 = 4 reserved into MIR; remaining 6 into Requisition
    const mirLineRows = inserted.get(materialIssueRequestLines) ?? [];
    expect(mirLineRows[0]).toMatchObject({ requestedQty: '4.0000', reservedQty: '4.0000' });
    const reqLineRows = inserted.get(procurementRequisitionLines) ?? [];
    expect(reqLineRows[0]).toMatchObject({ quantity: '6.0000', destinationType: 'direct_to_site' });

    const resRows = inserted.get(stockReservations) ?? [];
    expect(resRows[0]).toMatchObject({ quantityReserved: '4.0000' });
    expect((inserted.get(materialIssueRequests) ?? []).length).toBe(1);
    expect((inserted.get(procurementRequisitions) ?? []).length).toBe(1);
  });

  it('flags completed billable milestone as ready_for_invoicing', async () => {
    const handlers = new Map<object, TableHandler>([
      [
        projectMilestones,
        {
          selectQueue: [
            [
              {
                id: MS_1,
                companyId: COMPANY_ID,
                projectId: PROJECT_ID,
                milestoneNumber: 'MS-001',
                name: 'Riser Installation Complete',
                status: 'in_progress',
                completionPercentage: 100,
                billingPercentage: '25.00',
                billingStatus: 'not_applicable',
              },
            ],
          ],
        },
      ],
      [projectTasks, { selectDefault: [{ id: TASK_1, status: 'completed' }] }],
      [projectMembers, { selectDefault: [{ userId: MANAGER_ID, role: 'project_manager' }] }],
      [userRoleAssignments, { selectDefault: [] }],
      [projects, { selectDefault: [{ id: PROJECT_ID }] }],
      [roles, { selectDefault: [] }],
    ]);

    const { repo, inserted, updated } = createServiceHarness(handlers);
    await repo.syncMilestoneBillingReadiness(COMPANY_ID, PROJECT_ID, MS_1, MANAGER_ID);

    const msUpdates = updated.get(projectMilestones) ?? [];
    expect(msUpdates[0]).toMatchObject({ billingStatus: 'ready_for_invoicing' });
    expect(msUpdates[0]!.billingReadyAt).toBeInstanceOf(Date);
    expect((inserted.get(notifications) ?? []).some((n) => n.type === 'execution.milestone_billing_ready')).toBe(true);
    expect((inserted.get(auditEvents) ?? []).some((a) => a.action === 'execution.milestone_ready_for_invoicing')).toBe(true);
  });

  it('accepts negative extraMaterialItems deltaQty for deductions and rejects zero/invalid quantities', async () => {
    const { service } = createServiceHarness(
      new Map([
        [projects, { selectDefault: [{ id: PROJECT_ID, targetCompletionDate: '2026-12-30' }] }],
      ]),
    );
    const negativeVar = await service.createVariation(pmPrincipal, PROJECT_ID, {
      title: 'Scope Deduction',
      description: 'Remove redundant loop',
      reasonCategory: 'customer_request',
      scopeDeltaSummary: 'Deduct 5 items',
      extraMaterialItems: [{ itemId: ITEM_ID, deltaQty: '-5' }],
      idempotencyKey: 'neg-delta-key',
    });
    expect(negativeVar.extraMaterialItems).toHaveLength(1);
    expect(negativeVar.extraMaterialItems[0]?.deltaQty).toBe('-5.0000');

    await expect(
      service.createVariation(pmPrincipal, PROJECT_ID, {
        title: 'Bad delta zero',
        description: 'Zero item qty',
        reasonCategory: 'customer_request',
        scopeDeltaSummary: 'Summary',
        extraMaterialItems: [{ itemId: ITEM_ID, deltaQty: '0' }],
        idempotencyKey: 'bad-delta-zero-key',
      }),
    ).rejects.toThrow(/Quantity change must be non-zero/);
  });
});
