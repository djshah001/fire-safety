import { describe, expect, it, vi } from 'vitest';
import { ExecutionService } from './execution.service.js';
import type { ExecutionRepository } from './execution.repository.js';
import type { AuthenticatedPrincipal } from '../auth/auth.types.js';

describe('ExecutionService', () => {
  const companyId = 'b0000000-0000-4000-8000-000000000001';
  const projectId = 'f0000000-0000-4000-8000-000000000001';
  const adminUserId = 'a0000000-0000-4000-8000-000000000001';
  const engineerUserId = 'a0000000-0000-4000-8000-000000000002';
  const managerUserId = 'a0000000-0000-4000-8000-000000000003';

  const adminPrincipal: AuthenticatedPrincipal = {
    sessionId: 'session-admin',
    userId: adminUserId,
    companyId,
    name: 'Admin User',
    email: 'admin@firesafety.test',
    mustChangePassword: false,
    grants: [
      {
        permissionCode: 'system.access.all',
        scopeKind: 'company',
        scopeId: null,
        source: 'role',
      },
    ],
  };

  const engineerPrincipal: AuthenticatedPrincipal = {
    sessionId: 'session-engineer',
    userId: engineerUserId,
    companyId,
    name: 'Site Engineer',
    email: 'engineer@firesafety.test',
    mustChangePassword: false,
    grants: [
      {
        permissionCode: 'project.execution.read',
        scopeKind: 'company',
        scopeId: null,
        source: 'role',
      },
      {
        permissionCode: 'project.daily_report.create',
        scopeKind: 'company',
        scopeId: null,
        source: 'role',
      },
      {
        permissionCode: 'project.delay.manage',
        scopeKind: 'company',
        scopeId: null,
        source: 'role',
      },
      {
        permissionCode: 'project.variation.create',
        scopeKind: 'company',
        scopeId: null,
        source: 'role',
      },
    ],
  };

  const managerPrincipal: AuthenticatedPrincipal = {
    sessionId: 'session-pm',
    userId: managerUserId,
    companyId,
    name: 'Project Manager',
    email: 'pm@firesafety.test',
    mustChangePassword: false,
    grants: [
      {
        permissionCode: 'project.execution.read',
        scopeKind: 'company',
        scopeId: null,
        source: 'role',
      },
      {
        permissionCode: 'project.task.manage',
        scopeKind: 'company',
        scopeId: null,
        source: 'role',
      },
      {
        permissionCode: 'project.daily_report.review',
        scopeKind: 'company',
        scopeId: null,
        source: 'role',
      },
      {
        permissionCode: 'project.delay.review',
        scopeKind: 'company',
        scopeId: null,
        source: 'role',
      },
      {
        permissionCode: 'project.variation.review',
        scopeKind: 'company',
        scopeId: null,
        source: 'role',
      },
      {
        permissionCode: 'project.variation.approve',
        scopeKind: 'company',
        scopeId: null,
        source: 'role',
      },
    ],
  };

  const validMilestoneId = 'c0000000-0000-4000-8000-000000000001';

  it('creates milestones and tasks with weighted progress calculation', async () => {
    const mockRepo = {
      checkProjectAccess: vi.fn().mockResolvedValue(true),
      listMilestones: vi.fn().mockResolvedValue([]),
      createMilestone: vi.fn().mockImplementation(async (data) => ({ id: validMilestoneId, ...data })),
      allocateDocumentNumber: vi.fn().mockResolvedValue('TSK-2026-00001'),
      createTask: vi.fn().mockImplementation(async (data) => ({ id: 'tsk-1', ...data })),
      listTasks: vi.fn().mockResolvedValue([
        { id: 'tsk-1', progressPercentage: 50, weightage: '2.00' },
        { id: 'tsk-2', progressPercentage: 100, weightage: '1.00' },
      ]),
      getOverallProgress: vi.fn().mockResolvedValue(66.67),
    } as unknown as ExecutionRepository;

    const service = new ExecutionService(mockRepo);

    const milestone = await service.createMilestone(managerPrincipal, projectId, {
      name: 'Rough-in & Piping',
      targetDate: '2026-12-01',
      billingPercentage: 30,
      orderIndex: 1,
    });

    expect(milestone.milestoneNumber).toBe('MS-01');
    expect(milestone.name).toBe('Rough-in & Piping');

    const task = await service.createTask(managerPrincipal, projectId, {
      milestoneId: validMilestoneId,
      title: 'Lay riser pipes Block A',
      plannedStartDate: '2026-11-15',
      plannedEndDate: '2026-11-25',
      weightage: 2,
    });

    expect(task.taskNumber).toBe('TSK-2026-00001');
    expect(task.weightage).toBe('2.00');

    const tasksResult = await service.listTasks(managerPrincipal, projectId);
    expect(tasksResult.overallProgress).toBe(66.67);
  });

  it('rejects duplicate daily reports for the same date', async () => {
    const mockRepo = {
      checkProjectAccess: vi.fn().mockResolvedValue(true),
      findDailyReportByDate: vi.fn().mockResolvedValue({
        id: 'dpr-1',
        reportNumber: 'DPR-2026-00001',
        reportDate: '2026-11-15',
      }),
    } as unknown as ExecutionRepository;

    const service = new ExecutionService(mockRepo);

    await expect(
      service.createDailyReport(engineerPrincipal, projectId, {
        reportDate: '2026-11-15',
        workSummary: 'Installation of detectors on 2nd floor.',
        idempotencyKey: 'dpr-dup-key-1',
      }),
    ).rejects.toThrow('A daily progress report already exists for 2026-11-15');
  });

  it('enforces no self-approval for non-administrators on DPR review', async () => {
    const mockRepo = {
      checkProjectAccess: vi.fn().mockResolvedValue(true),
      findDailyReport: vi.fn().mockResolvedValue({
        report: {
          id: 'dpr-1',
          projectId,
          siteEngineerUserId: engineerUserId, // Submitted by site engineer
          status: 'submitted',
        },
      }),
    } as unknown as ExecutionRepository;

    const service = new ExecutionService(mockRepo);

    // Engineer attempts to review/approve their own report
    await expect(
      service.reviewDailyReport(engineerPrincipal, projectId, 'dpr-1', {
        action: 'approve',
        reviewNotes: 'Self approved',
      }),
    ).rejects.toThrow(); // missing permission or self-approval
  });

  it('allows project manager to approve a report submitted by engineer', async () => {
    const mockRepo = {
      checkProjectAccess: vi.fn().mockResolvedValue(true),
      findDailyReport: vi.fn().mockResolvedValue({
        report: {
          id: 'dpr-1',
          projectId,
          siteEngineerUserId: engineerUserId, // Submitted by site engineer
          status: 'submitted',
        },
      }),
      reviewDailyReport: vi.fn().mockResolvedValue({
        id: 'dpr-1',
        status: 'approved',
        reviewNotes: 'Verified against site progress.',
      }),
    } as unknown as ExecutionRepository;

    const service = new ExecutionService(mockRepo);

    const result = await service.reviewDailyReport(managerPrincipal, projectId, 'dpr-1', {
      action: 'approve',
      reviewNotes: 'Verified against site progress.',
    });

    expect(result?.status).toBe('approved');
  });

  it('allows system administrator self-approval override per 2026-10-30 policy', async () => {
    const mockRepo = {
      checkProjectAccess: vi.fn().mockResolvedValue(true),
      findDailyReport: vi.fn().mockResolvedValue({
        report: {
          id: 'dpr-admin',
          projectId,
          siteEngineerUserId: adminUserId, // Submitted by admin
          status: 'submitted',
        },
      }),
      reviewDailyReport: vi.fn().mockResolvedValue({
        id: 'dpr-admin',
        status: 'approved',
        reviewNotes: 'Administrator override approval.',
      }),
    } as unknown as ExecutionRepository;

    const service = new ExecutionService(mockRepo);

    // Admin can approve their own submitted report
    const result = await service.reviewDailyReport(adminPrincipal, projectId, 'dpr-admin', {
      action: 'approve',
      reviewNotes: 'Administrator override approval.',
    });

    expect(result?.status).toBe('approved');
  });

  it('handles variations through internal review and customer approval', async () => {
    const mockRepo = {
      checkProjectAccess: vi.fn().mockResolvedValue(true),
      allocateDocumentNumber: vi.fn().mockResolvedValue('VAR-2026-00001'),
      createVariation: vi.fn().mockImplementation(async (data) => ({ id: 'var-1', status: 'draft', ...data })),
      findVariation: vi.fn()
        .mockResolvedValueOnce({
          id: 'var-1',
          projectId,
          initiatorUserId: engineerUserId,
          status: 'draft',
        })
        .mockResolvedValueOnce({
          id: 'var-1',
          projectId,
          initiatorUserId: engineerUserId,
          status: 'approved_internal',
        }),
      reviewVariationInternal: vi.fn().mockResolvedValue({
        id: 'var-1',
        status: 'approved_internal',
        designReviewNotes: 'Technically sound. Extra 10 detectors approved.',
      }),
      recordVariationCustomerApproval: vi.fn().mockResolvedValue({
        id: 'var-1',
        status: 'customer_approved',
        customerEvidenceSnapshot: 'Customer signed change order email dated 2026-11-12',
      }),
    } as unknown as ExecutionRepository;

    const service = new ExecutionService(mockRepo);

    // 1. Engineer creates variation
    const variation = await service.createVariation(engineerPrincipal, projectId, {
      title: 'Basement car park expansion',
      description: 'Customer added 10 smoke detectors in newly excavated area.',
      reasonCategory: 'customer_request',
      scopeDeltaSummary: '+10 smoke detectors, 120m cabling.',
      costImpactAmount: 25000,
      scheduleImpactDays: 3,
      idempotencyKey: 'var-key-1',
    });

    expect(variation.variationNumber).toBe('VAR-2026-00001');
    expect('costImpactAmount' in variation).toBe(false);

    // 2. Project Manager performs technical review
    const reviewed = await service.reviewVariationInternal(managerPrincipal, projectId, 'var-1', {
      action: 'approve_internal',
      designReviewNotes: 'Technically sound. Extra 10 detectors approved.',
    });

    expect(reviewed?.status).toBe('approved_internal');
    expect('costImpactAmount' in (reviewed ?? {})).toBe(false);

    // 3. Customer approval recorded
    const approved = await service.recordVariationCustomerApproval(managerPrincipal, projectId, 'var-1', {
      customerEvidenceSnapshot: 'Customer signed change order email dated 2026-11-12',
    });

    expect(approved?.status).toBe('customer_approved');
    expect('costImpactAmount' in (approved ?? {})).toBe(false);
  });

  it('strips variation costImpactAmount on read/write for non-Admin and exposes it strictly to system_admin', async () => {
    const mockRepo = {
      checkProjectAccess: vi.fn().mockResolvedValue(true),
      allocateDocumentNumber: vi.fn().mockResolvedValue('VAR-2026-00002'),
      createVariation: vi.fn().mockImplementation(async (data) => ({ id: 'var-2', status: 'draft', ...data })),
      listVariations: vi.fn().mockResolvedValue([
        {
          id: 'var-2',
          projectId,
          variationNumber: 'VAR-2026-00002',
          title: 'Extra cabling',
          costImpactAmount: '45000.00',
          status: 'draft',
        },
      ]),
    } as unknown as ExecutionRepository;
    const service = new ExecutionService(mockRepo);

    // Non-admin list strips costImpactAmount
    const seList = await service.listVariations(engineerPrincipal, projectId);
    expect(seList).toHaveLength(1);
    expect('costImpactAmount' in seList[0]!).toBe(false);

    // Non-admin create forces stored costImpactAmount to 0.00 even if supplied and strips from response
    const seCreated = await service.createVariation(engineerPrincipal, projectId, {
      title: 'Site loop extension',
      description: 'Extended ground floor detector loop.',
      reasonCategory: 'site_condition',
      scopeDeltaSummary: '+4 detectors',
      costImpactAmount: 99999,
      scheduleImpactDays: 1,
      idempotencyKey: 'var-key-non-admin',
    });
    expect('costImpactAmount' in seCreated).toBe(false);
    expect((mockRepo.createVariation as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]?.costImpactAmount).toBe('0.00');

    // Admin list & create preserve costImpactAmount
    const adminList = await service.listVariations(adminPrincipal, projectId);
    expect(adminList[0]?.costImpactAmount).toBe('45000.00');

    const adminCreated = await service.createVariation(adminPrincipal, projectId, {
      title: 'Admin priced variation',
      description: 'Approved commercial variation.',
      reasonCategory: 'customer_request',
      scopeDeltaSummary: '+20m riser',
      costImpactAmount: 18500,
      scheduleImpactDays: 2,
      idempotencyKey: 'var-key-admin',
    });
    expect(adminCreated.costImpactAmount).toBe('18500.00');
  });

  it('rejects milestone billing sum > 100%, task dependency cycles, and un-completed predecessors', async () => {
    const task1Id = 'd0000000-0000-4000-8000-000000000001';
    const task2Id = 'd0000000-0000-4000-8000-000000000002';
    const mockRepo = {
      checkProjectAccess: vi.fn().mockResolvedValue(true),
      listMilestones: vi.fn().mockResolvedValue([
        { id: validMilestoneId, billingPercentage: '70.00', orderIndex: 1 },
      ]),
      listTasks: vi.fn().mockResolvedValue([
        { id: task1Id, dependsOnTaskId: task2Id, status: 'not_started', title: 'Task 1' },
        { id: task2Id, dependsOnTaskId: null, status: 'not_started', title: 'Task 2' },
      ]),
      findTask: vi.fn().mockImplementation(async (_companyId: string, id: string) =>
        id === task1Id
          ? { id: task1Id, projectId, dependsOnTaskId: task2Id, status: 'not_started', title: 'Task 1', rowVersion: 1 }
          : { id: task2Id, projectId, dependsOnTaskId: null, status: 'not_started', title: 'Task 2', rowVersion: 1 },
      ),
    } as unknown as ExecutionRepository;

    const service = new ExecutionService(mockRepo);

    await expect(
      service.createMilestone(managerPrincipal, projectId, {
        name: 'Final Handover',
        targetDate: '2026-12-30',
        billingPercentage: 40,
      }),
    ).rejects.toMatchObject({ statusCode: 422, code: 'MILESTONE_BILLING_EXCEEDS_100' });

    await expect(
      service.updateTask(managerPrincipal, projectId, task2Id, {
        dependsOnTaskId: task1Id,
      }),
    ).rejects.toMatchObject({ statusCode: 422, code: 'TASK_DEPENDENCY_CYCLE' });

    await expect(
      service.updateTask(managerPrincipal, projectId, task1Id, {
        status: 'in_progress',
      }),
    ).rejects.toMatchObject({ statusCode: 422, code: 'PREDECESSOR_NOT_COMPLETED' });
  });

  it('rejects future DPR dates and direct revision on approved DPRs', async () => {
    const mockRepo = {
      checkProjectAccess: vi.fn().mockResolvedValue(true),
      findDailyReport: vi.fn().mockResolvedValue({
        report: {
          id: 'dpr-approved',
          projectId,
          status: 'approved',
          currentRevisionNumber: 1,
          rowVersion: 1,
        },
      }),
    } as unknown as ExecutionRepository;
    const service = new ExecutionService(mockRepo);

    await expect(
      service.createDailyReport(engineerPrincipal, projectId, {
        reportDate: '2099-01-01',
        workSummary: 'Future date attempt',
        idempotencyKey: 'dpr-future-1',
      }),
    ).rejects.toMatchObject({ statusCode: 422, code: 'INVALID_REPORT_DATE' });

    await expect(
      service.submitDailyReportRevision(engineerPrincipal, projectId, 'dpr-approved', {
        workSummary: 'Trying to revise approved DPR directly',
        idempotencyKey: 'dpr-rev-approved-1',
      }),
    ).rejects.toMatchObject({ statusCode: 409, code: 'DPR_MUST_BE_RETURNED_FIRST' });
  });
});
