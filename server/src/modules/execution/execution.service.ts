import { Decimal } from 'decimal.js';
import { AppError } from '../../core/errors/appError.js';
import { isAdministrator } from '../../core/security/administrator.js';
import { hasPermission } from '../auth/auth.middleware.js';
import type { AuthenticatedPrincipal } from '../auth/auth.types.js';
import { executeWithIdempotency, hashIdempotencyPayload } from '../platform/idempotency.js';
import { isCompanyManagementOrAdmin } from '../platform/auditWriter.js';
import { getBusinessDayString } from '../platform/platform.businessDays.js';
import { rejectExternalUrl, validateProjectFileId } from '../projects/projectFiles.service.js';
import { validateProjectLocationInTx } from '../projects/projectLocations.service.js';
import { assertProjectWritable, type ProjectWriteAction } from '../projects/projectWriteLock.js';
import { resolveActiveDelegationInTx } from '../projects/reviewDelegation.js';
import {
  assertTaskProgressAllowedAndQualityGateMet,
  syncPackMilestoneAndPaymentsInTx,
} from './systemHooks.service.js';
import { ExecutionRepository } from './execution.repository.js';
import {
  cancelExecutionEntitySchema,
  createDailyReportSchema,
  createDelaySchema,
  createExpenseSchema,
  createMilestoneSchema,
  createTaskSchema,
  createVariationSchema,
  recordCustomerVariationSchema,
  reorderMilestonesSchema,
  reverseDelayCascadeSchema,
  reviewDailyReportSchema,
  reviewDelaySchema,
  reviewExpenseSchema,
  reviewMilestoneCompletionSchema,
  reviewVariationSchema,
  revokeVariationSchema,
  submitDailyReportRevisionSchema,
  submitVariationToCustomerSchema,
  triggerVariationMaterialPlanSchema,
  updateMilestoneSchema,
  updateTaskSchema,
  withdrawVariationSchema,
} from './execution.schemas.js';

function addDaysIso(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d! + days));
  return dt.toISOString().slice(0, 10);
}

function serializeVariationForPrincipal<
  T extends {
    costImpactAmount?: string | null;
    variationLines?: Array<{
      unitRate?: string | null;
      lineTotal?: string | null;
      [k: string]: unknown;
    }>;
  },
>(
  row: T,
  principal: AuthenticatedPrincipal,
): Omit<T, 'costImpactAmount'> & { costImpactAmount?: string } {
  if (isAdministrator(principal)) {
    return row as Omit<T, 'costImpactAmount'> & { costImpactAmount?: string };
  }
  const { costImpactAmount: _stripped, variationLines, ...rest } = row;
  if (Array.isArray(variationLines)) {
    return {
      ...rest,
      variationLines: variationLines.map(({ unitRate: _r, lineTotal: _t, ...lineRest }) => lineRest),
    } as unknown as Omit<T, 'costImpactAmount'> & { costImpactAmount?: string };
  }
  return rest as Omit<T, 'costImpactAmount'> & { costImpactAmount?: string };
}

export class ExecutionService {
  constructor(private readonly repo: ExecutionRepository) {}

  private assertPermission(principal: AuthenticatedPrincipal, permission: string) {
    if (
      hasPermission(principal, 'system.access.all') ||
      hasPermission(principal, permission)
    ) {
      return;
    }
    const err: any = new Error(`Forbidden: missing required permission ${permission}`);
    err.statusCode = 403;
    throw err;
  }

  private async assertProjectAccess(principal: AuthenticatedPrincipal, projectId: string) {
    const hasAccess = await this.repo.checkProjectAccess(
      principal.companyId,
      principal.userId,
      projectId,
    );
    if (!hasAccess && !isAdministrator(principal)) {
      const err: any = new Error('Forbidden: you do not have assigned access to this project.');
      err.statusCode = 403;
      throw err;
    }
  }

  private async assertProjectWritableForAction(
    principal: AuthenticatedPrincipal,
    projectId: string,
    action: ProjectWriteAction,
  ) {
    if (typeof this.repo.getProject !== 'function') return null;
    const project = await this.repo.getProject(principal.companyId, projectId);
    if (project?.status) {
      assertProjectWritable(project.status, action);
    }
    return project;
  }

  // --- Milestones ---

  async listMilestones(principal: AuthenticatedPrincipal, projectId: string) {
    this.assertPermission(principal, 'project.execution.read');
    await this.assertProjectAccess(principal, projectId);
    return this.repo.listMilestones(principal.companyId, projectId);
  }

  async createMilestone(principal: AuthenticatedPrincipal, projectId: string, payload: unknown) {
    this.assertPermission(principal, 'project.task.manage');
    await this.assertProjectAccess(principal, projectId);
    await this.assertProjectWritableForAction(principal, projectId, 'milestone_create');
    const parsed = createMilestoneSchema.parse(payload);

    const existing = await this.repo.listMilestones(principal.companyId, projectId);
    const currentBillingTotal = existing.reduce(
      (sum, m) => sum.plus(m.billingPercentage ?? '0'),
      new Decimal(0),
    );
    const nextPct = new Decimal(parsed.billingPercentage);
    if (currentBillingTotal.plus(nextPct).gt(100)) {
      throw new AppError(
        'MILESTONE_BILLING_EXCEEDS_100',
        `Total milestone billing percentage (${currentBillingTotal.plus(nextPct).toFixed(2)}%) cannot exceed 100.00%.`,
        422,
      );
    }

    const maxOrder = existing.reduce((max, m) => Math.max(max, m.orderIndex ?? 0), 0);
    const orderIndex =
      payload && typeof payload === 'object' && 'orderIndex' in payload
        ? parsed.orderIndex
        : maxOrder + 1;
    const milestoneNumber = `MS-${String(existing.length + 1).padStart(2, '0')}`;

    return this.repo.createMilestone({
      companyId: principal.companyId,
      projectId,
      milestoneNumber,
      name: parsed.name,
      description: parsed.description ?? null,
      targetDate: parsed.targetDate,
      billingPercentage: nextPct.toFixed(2),
      billingStatus: parsed.billingPercentage > 0 ? 'pending' : 'not_applicable',
      orderIndex,
    });
  }

  async updateMilestone(
    principal: AuthenticatedPrincipal,
    projectId: string,
    milestoneId: string,
    payload: unknown,
  ) {
    this.assertPermission(principal, 'project.task.manage');
    await this.assertProjectAccess(principal, projectId);
    const parsed = updateMilestoneSchema.parse(payload);

    const existing = await this.repo.findMilestone(principal.companyId, milestoneId);
    if (!existing || existing.projectId !== projectId) {
      const err: any = new Error('Milestone not found.');
      err.statusCode = 404;
      throw err;
    }

    await this.assertProjectWritableForAction(
      principal,
      projectId,
      parsed.status === 'completed' ? 'milestone_complete' : 'milestone_update',
    );

    if (parsed.expectedVersion !== undefined && existing.rowVersion !== parsed.expectedVersion) {
      throw new AppError('STALE_VERSION', 'Milestone was modified concurrently. Refresh and retry.', 409);
    }

    if (
      existing.billingStatus === 'invoiced' &&
      ((parsed.status !== undefined && parsed.status !== 'completed') ||
        (parsed.billingPercentage !== undefined &&
          !new Decimal(parsed.billingPercentage).eq(existing.billingPercentage)))
    ) {
      throw new AppError(
        'MILESTONE_ALREADY_INVOICED',
        'Cannot un-complete or modify billing percentage of an already invoiced milestone.',
        409,
      );
    }

    const nextStatus = parsed.status ?? existing.status;
    const nextBillingPct = new Decimal(parsed.billingPercentage ?? existing.billingPercentage);

    if (parsed.billingPercentage !== undefined) {
      const allMilestones = await this.repo.listMilestones(principal.companyId, projectId);
      const otherTotal = allMilestones
        .filter((m) => m.id !== milestoneId)
        .reduce((sum, m) => sum.plus(m.billingPercentage ?? '0'), new Decimal(0));
      if (otherTotal.plus(nextBillingPct).gt(100)) {
        throw new AppError(
          'MILESTONE_BILLING_EXCEEDS_100',
          `Total milestone billing percentage (${otherTotal.plus(nextBillingPct).toFixed(2)}%) cannot exceed 100.00%.`,
          422,
        );
      }
    }

    // Do not bypass manager completion review (B-09) directly via edit when billingPercentage > 0
    const nextBillingStatus =
      existing.billingStatus === 'invoiced'
        ? 'invoiced'
        : existing.billingStatus === 'ready_for_invoicing' && nextStatus === 'completed' && nextBillingPct.gt(0)
          ? 'ready_for_invoicing'
          : nextBillingPct.gt(0)
            ? 'pending'
            : 'not_applicable';

    const updated = await this.repo.updateMilestone(
      principal.companyId,
      milestoneId,
      {
        ...(parsed.name ? { name: parsed.name } : {}),
        ...(parsed.description !== undefined ? { description: parsed.description } : {}),
        ...(parsed.targetDate ? { targetDate: parsed.targetDate } : {}),
        ...(parsed.actualDate !== undefined ? { actualDate: parsed.actualDate } : {}),
        ...(parsed.status ? { status: parsed.status } : {}),
        ...(parsed.billingPercentage !== undefined
          ? { billingPercentage: nextBillingPct.toFixed(2) }
          : {}),
        ...(parsed.status !== undefined || parsed.billingPercentage !== undefined
          ? {
              billingStatus: nextBillingStatus,
              billingReadyAt:
                nextBillingStatus === 'ready_for_invoicing'
                  ? (existing.billingReadyAt ?? new Date())
                  : null,
            }
          : {}),
        ...(parsed.orderIndex !== undefined ? { orderIndex: parsed.orderIndex } : {}),
      },
      undefined,
      parsed.expectedVersion,
    );
    if (!updated) {
      throw new AppError('STALE_VERSION', 'Milestone was modified concurrently. Refresh and retry.', 409);
    }
    return updated;
  }

  async reorderMilestones(principal: AuthenticatedPrincipal, projectId: string, payload: unknown) {
    this.assertPermission(principal, 'project.task.manage');
    await this.assertProjectAccess(principal, projectId);
    await this.assertProjectWritableForAction(principal, projectId, 'milestone_reorder');
    const parsed = reorderMilestonesSchema.parse(payload);

    return this.repo.withTransaction(async (tx) =>
      this.repo.reorderMilestones(principal.companyId, projectId, parsed.orderedIds, tx),
    );
  }

  async reviewCompleteMilestone(
    principal: AuthenticatedPrincipal,
    projectId: string,
    milestoneId: string,
    payload: unknown,
  ) {
    this.assertPermission(principal, 'project.task.manage');
    await this.assertProjectAccess(principal, projectId);
    await this.assertProjectWritableForAction(principal, projectId, 'milestone_complete');
    const parsed = reviewMilestoneCompletionSchema.parse(payload ?? {});

    const existing = await this.repo.findMilestone(principal.companyId, milestoneId);
    if (!existing || existing.projectId !== projectId) {
      const err: any = new Error('Milestone not found.');
      err.statusCode = 404;
      throw err;
    }
    if (parsed.expectedVersion !== undefined && existing.rowVersion !== parsed.expectedVersion) {
      throw new AppError('STALE_VERSION', 'Milestone was modified concurrently. Refresh and retry.', 409);
    }
    if (existing.billingStatus === 'invoiced') {
      return existing;
    }

    const tasks =
      typeof this.repo.listMilestoneTasksForCompletionCheck === 'function'
        ? await this.repo.listMilestoneTasksForCompletionCheck(principal.companyId, milestoneId)
        : [];
    if (tasks.some((t) => t.status !== 'completed')) {
      throw new AppError(
        'CONFLICT',
        'All tasks linked to this milestone must be completed before signing off milestone completion.',
        409,
      );
    }

    const isSelfAssignedTasks =
      tasks.length > 0 && tasks.every((t) => t.assignedUserId === principal.userId);
    if (isSelfAssignedTasks && !isAdministrator(principal)) {
      throw new AppError(
        'FORBIDDEN',
        'Self-approval policy violation: non-administrators cannot approve billing readiness for a milestone whose tasks were solely executed by themselves.',
        403,
      );
    }

    const todayIso = getBusinessDayString(new Date(), 'Asia/Kolkata');
    const hasBilling = new Decimal(existing.billingPercentage).gt(0);
    const updated = await this.repo.updateMilestone(
      principal.companyId,
      milestoneId,
      {
        status: 'completed',
        actualDate: existing.actualDate ?? todayIso,
        billingStatus: hasBilling ? 'ready_for_invoicing' : existing.billingStatus,
        billingReadyAt: hasBilling ? (existing.billingReadyAt ?? new Date()) : existing.billingReadyAt,
      },
      undefined,
      parsed.expectedVersion,
    );
    if (!updated) {
      throw new AppError('STALE_VERSION', 'Milestone was modified concurrently. Refresh and retry.', 409);
    }
    return updated;
  }

  // --- Tasks ---

  async listTasks(
    principal: AuthenticatedPrincipal,
    projectId: string,
    filters?: { milestoneId?: string; assignedUserId?: string; status?: string },
  ) {
    this.assertPermission(principal, 'project.execution.read');
    await this.assertProjectAccess(principal, projectId);
    const [tasks, overallProgress] = await Promise.all([
      this.repo.listTasks(principal.companyId, projectId, filters),
      this.repo.getOverallProgress(principal.companyId, projectId),
    ]);
    return { tasks, overallProgress };
  }

  async createTask(principal: AuthenticatedPrincipal, projectId: string, payload: unknown) {
    this.assertPermission(principal, 'project.task.manage');
    await this.assertProjectAccess(principal, projectId);
    await this.assertProjectWritableForAction(principal, projectId, 'task_create');
    const parsed = createTaskSchema.parse(payload);

    if (parsed.weightage <= 0) {
      throw new AppError('VALIDATION_ERROR', 'Task weightage must be greater than zero.', 422);
    }

    if (parsed.dependsOnTaskId && typeof this.repo.findTask === 'function') {
      const pred = await this.repo.findTask(principal.companyId, parsed.dependsOnTaskId);
      if (!pred || pred.projectId !== projectId) {
        const err: any = new Error('Predecessor dependency task not found in this project.');
        err.statusCode = 422;
        throw err;
      }
    }

    const taskNumber = await this.repo.allocateDocumentNumber(
      principal.companyId,
      'project_task',
      'TSK',
    );

    const dbExecTask =
      typeof this.repo.getDb === 'function' ? (this.repo.getDb() as never) : undefined;
    const resolvedTaskLoc =
      parsed.projectStructureId || parsed.projectFloorId
        ? await validateProjectLocationInTx(
            dbExecTask as never,
            principal.companyId,
            projectId,
            {
              projectStructureId: parsed.projectStructureId,
              projectFloorId: parsed.projectFloorId,
            },
          )
        : { projectStructureId: null, projectFloorId: null };

    return this.repo.createTask({
      companyId: principal.companyId,
      projectId,
      milestoneId: parsed.milestoneId ?? null,
      dependsOnTaskId: parsed.dependsOnTaskId ?? null,
      projectStructureId: resolvedTaskLoc.projectStructureId,
      projectFloorId: resolvedTaskLoc.projectFloorId,
      taskNumber,
      title: parsed.title,
      description: parsed.description ?? null,
      assignedUserId: parsed.assignedUserId ?? null,
      plannedStartDate: parsed.plannedStartDate,
      plannedEndDate: parsed.plannedEndDate,
      weightage: new Decimal(parsed.weightage).toFixed(2),
      plannedQuantity: parsed.plannedQuantity !== undefined && parsed.plannedQuantity !== null
        ? new Decimal(parsed.plannedQuantity).toFixed(4)
        : null,
      unitSymbol: parsed.unitSymbol ?? null,
    });
  }

  async updateTask(
    principal: AuthenticatedPrincipal,
    projectId: string,
    taskId: string,
    payload: unknown,
  ) {
    this.assertPermission(principal, 'project.task.manage');
    await this.assertProjectAccess(principal, projectId);
    await this.assertProjectWritableForAction(principal, projectId, 'task_update');
    const parsed = updateTaskSchema.parse(payload);

    const existing = await this.repo.findTask(principal.companyId, taskId);
    if (!existing || existing.projectId !== projectId) {
      const err: any = new Error('Task not found.');
      err.statusCode = 404;
      throw err;
    }

    if (parsed.expectedVersion !== undefined && existing.rowVersion !== parsed.expectedVersion) {
      throw new AppError('STALE_VERSION', 'Task was modified concurrently. Refresh and retry.', 409);
    }

    if (parsed.weightage !== undefined && parsed.weightage <= 0) {
      throw new AppError('VALIDATION_ERROR', 'Task weightage must be greater than zero.', 422);
    }

    if (parsed.dependsOnTaskId) {
      if (parsed.dependsOnTaskId === taskId) {
        throw new AppError('TASK_DEPENDENCY_CYCLE', 'A task cannot depend on itself.', 422);
      }
      const pred = await this.repo.findTask(principal.companyId, parsed.dependsOnTaskId);
      if (!pred || pred.projectId !== projectId) {
        const err: any = new Error('Predecessor dependency task not found in this project.');
        err.statusCode = 422;
        throw err;
      }
      if (typeof this.repo.listTasks === 'function') {
        const allTasks = await this.repo.listTasks(principal.companyId, projectId);
        const byId = new Map(allTasks.map((t) => [t.id, t.dependsOnTaskId]));
        const visited = new Set<string>([taskId]);
        let cursor: string | null | undefined = parsed.dependsOnTaskId;
        while (cursor) {
          if (visited.has(cursor)) {
            throw new AppError(
              'TASK_DEPENDENCY_CYCLE',
              'Task dependency would introduce a circular dependency cycle.',
              422,
            );
          }
          visited.add(cursor);
          cursor = byId.get(cursor);
        }
      }
    }

    let status = parsed.status ?? existing.status;
    let actualStartDate: string | null = parsed.actualStartDate !== undefined ? (parsed.actualStartDate ?? null) : existing.actualStartDate;
    let actualEndDate: string | null = parsed.actualEndDate !== undefined ? (parsed.actualEndDate ?? null) : existing.actualEndDate;

    if (parsed.progressPercentage !== undefined) {
      if (parsed.progressPercentage > 0 && status === 'not_started') {
        status = 'in_progress';
        if (!actualStartDate) {
          actualStartDate = getBusinessDayString(new Date(), 'Asia/Kolkata');
        }
      }
      if (parsed.progressPercentage === 100 && status !== 'completed') {
        status = 'completed';
        if (!actualEndDate) {
          actualEndDate = getBusinessDayString(new Date(), 'Asia/Kolkata');
        }
      }
    }

    const effectivePredecessorId =
      parsed.dependsOnTaskId !== undefined ? parsed.dependsOnTaskId : existing.dependsOnTaskId;
    const isProgressing =
      status === 'in_progress' ||
      status === 'completed' ||
      (parsed.progressPercentage !== undefined && parsed.progressPercentage > 0);
    const dbExec = typeof this.repo.getDb === 'function' ? (this.repo.getDb() as never) : undefined;
    if (dbExec) {
      const modifyingProgressOrStatus =
        parsed.progressPercentage !== undefined ||
        (parsed.status !== undefined && parsed.status !== existing.status);
      await assertTaskProgressAllowedAndQualityGateMet(dbExec, principal.companyId, projectId, taskId, {
        modifyingProgressOrStatus,
        targetStatus: status,
        targetProgress: parsed.progressPercentage,
      });
    }
    if (effectivePredecessorId && isProgressing && typeof this.repo.findTask === 'function') {
      const pred = await this.repo.findTask(principal.companyId, effectivePredecessorId);
      if (pred && pred.status !== 'completed') {
        throw new AppError(
          'PREDECESSOR_NOT_COMPLETED',
          `Cannot start or complete this task until predecessor task "${pred.title}" is completed.`,
          422,
        );
      }
    }

    const effectiveBlockedReason =
      parsed.blockedReason !== undefined ? parsed.blockedReason : existing.blockedReason;
    if (status === 'blocked' && (!effectiveBlockedReason || !effectiveBlockedReason.trim())) {
      throw new AppError(
        'VALIDATION_ERROR',
        'blockedReason is required when marking a task as blocked.',
        422,
      );
    }

    const updated = await this.repo.updateTask(
      principal.companyId,
      taskId,
      {
        ...(parsed.milestoneId !== undefined ? { milestoneId: parsed.milestoneId } : {}),
        ...(parsed.dependsOnTaskId !== undefined ? { dependsOnTaskId: parsed.dependsOnTaskId } : {}),
        ...(parsed.title ? { title: parsed.title } : {}),
        ...(parsed.description !== undefined ? { description: parsed.description } : {}),
        ...(parsed.assignedUserId !== undefined ? { assignedUserId: parsed.assignedUserId } : {}),
        ...(parsed.plannedStartDate ? { plannedStartDate: parsed.plannedStartDate } : {}),
        ...(parsed.plannedEndDate ? { plannedEndDate: parsed.plannedEndDate } : {}),
        actualStartDate,
        actualEndDate,
        status,
        ...(parsed.progressPercentage !== undefined ? { progressPercentage: parsed.progressPercentage } : {}),
        ...(parsed.weightage !== undefined ? { weightage: new Decimal(parsed.weightage).toFixed(2) } : {}),
        ...(parsed.plannedQuantity !== undefined
          ? { plannedQuantity: parsed.plannedQuantity ? new Decimal(parsed.plannedQuantity).toFixed(4) : null }
          : {}),
        ...(parsed.actualQuantity !== undefined && parsed.actualQuantity !== null
          ? { actualQuantity: new Decimal(parsed.actualQuantity).toFixed(4) }
          : {}),
        ...(parsed.unitSymbol !== undefined ? { unitSymbol: parsed.unitSymbol } : {}),
        ...(parsed.blockedReason !== undefined ? { blockedReason: parsed.blockedReason } : {}),
      },
      undefined,
      parsed.expectedVersion,
    );
    if (!updated) {
      throw new AppError('STALE_VERSION', 'Task was modified concurrently. Refresh and retry.', 409);
    }

    if (updated.milestoneId && dbExec && typeof this.repo.withTransaction === 'function') {
      await this.repo.withTransaction(async (tx) => {
        await syncPackMilestoneAndPaymentsInTx(tx, {
          companyId: principal.companyId,
          projectId,
          milestoneId: updated.milestoneId!,
          actorUserId: principal.userId,
          requestId: `task-update-${updated.id}`,
        });
      });
    }

    return updated;
  }

  // --- Daily Progress Reports ---

  async listDailyReports(
    principal: AuthenticatedPrincipal,
    projectId: string,
    limit?: number,
    offset?: number,
  ) {
    this.assertPermission(principal, 'project.execution.read');
    await this.assertProjectAccess(principal, projectId);
    return this.repo.listDailyReports(principal.companyId, projectId, limit, offset);
  }

  async getDailyReport(
    principal: AuthenticatedPrincipal,
    projectId: string,
    reportId: string,
  ) {
    this.assertPermission(principal, 'project.execution.read');
    await this.assertProjectAccess(principal, projectId);
    const report = await this.repo.findDailyReport(principal.companyId, reportId);
    if (!report || report.report.projectId !== projectId) {
      const err: any = new Error('Daily progress report not found.');
      err.statusCode = 404;
      throw err;
    }
    return report;
  }

  async createDailyReport(
    principal: AuthenticatedPrincipal,
    projectId: string,
    payload: unknown,
  ) {
    this.assertPermission(principal, 'project.daily_report.create');
    await this.assertProjectAccess(principal, projectId);
    const project = await this.assertProjectWritableForAction(principal, projectId, 'dpr_submit');
    const parsed = createDailyReportSchema.parse(payload);

    for (const photo of parsed.sitePhotos) {
      rejectExternalUrl(photo.url, 'sitePhotos[].url');
    }

    const dbExecForGate =
      typeof this.repo.getDb === 'function' ? (this.repo.getDb() as never) : undefined;
    if (dbExecForGate && parsed.taskProgress.length > 0) {
      for (const tp of parsed.taskProgress) {
        await assertTaskProgressAllowedAndQualityGateMet(
          dbExecForGate,
          principal.companyId,
          projectId,
          tp.taskId,
          {
            modifyingProgressOrStatus: true,
            targetProgress: tp.progressPercentage,
          },
        );
      }
    }

    const todayIst = getBusinessDayString(new Date(), 'Asia/Kolkata');
    if (parsed.reportDate > todayIst) {
      throw new AppError(
        'INVALID_REPORT_DATE',
        `DPR date (${parsed.reportDate}) cannot be in the future (today is ${todayIst} IST).`,
        422,
      );
    }
    if (project?.startDate && parsed.reportDate < project.startDate) {
      throw new AppError(
        'INVALID_REPORT_DATE',
        `DPR date (${parsed.reportDate}) cannot precede project start date (${project.startDate}).`,
        422,
      );
    }

    const payloadHash = hashIdempotencyPayload({
      projectId,
      reportDate: parsed.reportDate,
      workAreaOrShift: parsed.workAreaOrShift,
      weatherCondition: parsed.weatherCondition,
      workSummary: parsed.workSummary,
      taskProgress: parsed.taskProgress,
      materialConsumption: parsed.materialConsumption,
    });

    const runCreate = async (tx?: unknown) => {
      const locExec =
        tx && typeof tx === 'object' && 'select' in tx
          ? tx
          : typeof this.repo.getDb === 'function'
            ? this.repo.getDb()
            : undefined;
      const resolvedDprLoc =
        parsed.projectStructureId || parsed.projectFloorId
          ? await validateProjectLocationInTx(
              locExec as never,
              principal.companyId,
              projectId,
              {
                projectStructureId: parsed.projectStructureId,
                projectFloorId: parsed.projectFloorId,
              },
            )
          : { projectStructureId: null, projectFloorId: null };

      if (tx && typeof tx === 'object' && 'select' in tx) {
        for (const photo of parsed.sitePhotos) {
          if (photo.fileId) {
            await validateProjectFileId(tx as never, principal.companyId, projectId, photo.fileId);
          }
        }
      }

      const existing = await this.repo.findDailyReportByDate(
        principal.companyId,
        projectId,
        parsed.reportDate,
        parsed.workAreaOrShift,
      );
      if (existing) {
        const err: any = new Error(
          `A daily progress report already exists for ${parsed.reportDate} (${parsed.workAreaOrShift}, ${existing.reportNumber}). Edit or revise the existing report.`,
        );
        err.statusCode = 409;
        throw err;
      }

      const reportNumber = await this.repo.allocateDocumentNumber(
        principal.companyId,
        'daily_progress_report',
        'DPR',
        tx as never,
      );

      // Submit DPR stores taskProgress ONLY as proposed on revision (do NOT update project_tasks until manager approval)
      const report = await this.repo.createDailyReport(
        {
          companyId: principal.companyId,
          projectId,
          reportNumber,
          reportDate: parsed.reportDate,
          workAreaOrShift: parsed.workAreaOrShift,
          projectStructureId: resolvedDprLoc.projectStructureId,
          projectFloorId: resolvedDprLoc.projectFloorId,
          siteEngineerUserId: principal.userId,
          status: 'submitted',
          submittedAt: new Date(),
        },
        {
          weatherCondition: parsed.weatherCondition,
          workSummary: parsed.workSummary,
          obstaclesEncountered: parsed.obstaclesEncountered ?? null,
          correctiveActions: parsed.correctiveActions ?? null,
          generalNotes: parsed.generalNotes ?? null,
          manpowerCount: parsed.manpowerCount,
          manpowerDetails: parsed.manpowerDetails,
          equipmentDetails: parsed.equipmentDetails,
          sitePhotos: parsed.sitePhotos,
          submittedByUserId: principal.userId,
        },
        parsed.taskProgress.map((tp) => ({
          taskId: tp.taskId,
          workCompletedToday: tp.workCompletedToday,
          progressPercentage: tp.progressPercentage,
          quantityCompletedToday: new Decimal(tp.quantityCompletedToday).toFixed(4),
          unitSymbol: tp.unitSymbol ?? null,
          notes: tp.notes ?? null,
        })),
        parsed.materialConsumption.map((m) => ({
          itemId: m.itemId,
          brandOfferingId: m.brandOfferingId ?? null,
          quantityConsumed: new Decimal(m.quantityConsumed).toFixed(4),
          notes: m.notes ?? null,
        })),
        tx as never,
      );

      if (
        parsed.materialConsumption.length > 0 &&
        tx &&
        typeof this.repo.reserveDprSiteStock === 'function'
      ) {
        await this.repo.reserveDprSiteStock(
          principal.companyId,
          projectId,
          report.id,
          report.latestRevisionId,
          reportNumber,
          parsed.materialConsumption.map((m) => ({
            itemId: m.itemId,
            brandOfferingId: m.brandOfferingId ?? null,
            quantityConsumed: new Decimal(m.quantityConsumed).toFixed(4),
          })),
          tx as never,
        );
      }

      return report;
    };

    if (typeof this.repo.withTransaction !== 'function') {
      return runCreate();
    }

    return this.repo.withTransaction(async (tx) => {
      if (tx && typeof tx === 'object' && 'insert' in tx) {
        const result = await executeWithIdempotency({
          tx: tx as never,
          companyId: principal.companyId,
          actorUserId: principal.userId,
          action: 'execution.dpr.submit',
          idempotencyKey: parsed.idempotencyKey,
          payloadHash,
          statusCode: 201,
          run: async () => ({ report: await runCreate(tx) }),
        });
        return result.body.report as Awaited<ReturnType<typeof runCreate>>;
      }
      return runCreate(tx);
    });
  }

  async submitDailyReportRevision(
    principal: AuthenticatedPrincipal,
    projectId: string,
    reportId: string,
    payload: unknown,
  ) {
    this.assertPermission(principal, 'project.daily_report.create');
    await this.assertProjectAccess(principal, projectId);
    await this.assertProjectWritableForAction(principal, projectId, 'dpr_submit');
    const parsed = submitDailyReportRevisionSchema.parse(payload);

    for (const photo of parsed.sitePhotos) {
      rejectExternalUrl(photo.url, 'sitePhotos[].url');
    }

    const dbExecForGate =
      typeof this.repo.getDb === 'function' ? (this.repo.getDb() as never) : undefined;
    if (dbExecForGate && parsed.taskProgress.length > 0) {
      for (const tp of parsed.taskProgress) {
        await assertTaskProgressAllowedAndQualityGateMet(
          dbExecForGate,
          principal.companyId,
          projectId,
          tp.taskId,
          {
            modifyingProgressOrStatus: true,
            targetProgress: tp.progressPercentage,
          },
        );
      }
    }

    const existing = await this.repo.findDailyReport(principal.companyId, reportId);
    if (!existing || existing.report.projectId !== projectId) {
      const err: any = new Error('Daily progress report not found.');
      err.statusCode = 404;
      throw err;
    }

    if (parsed.expectedVersion !== undefined && existing.report.rowVersion !== parsed.expectedVersion) {
      throw new AppError('STALE_VERSION', 'DPR was modified concurrently. Refresh and retry.', 409);
    }

    if (existing.report.status === 'approved') {
      throw new AppError(
        'DPR_MUST_BE_RETURNED_FIRST',
        'Cannot revise an approved daily progress report directly. Return it first.',
        409,
      );
    }

    if (existing.report.status !== 'returned' && existing.report.status !== 'draft') {
      const err: any = new Error(
        `Cannot revise a daily report with status "${existing.report.status}". Only returned or draft reports can be revised.`,
      );
      err.statusCode = 400;
      throw err;
    }

    const nextRevision = existing.report.currentRevisionNumber + 1;
    const payloadHash = hashIdempotencyPayload({
      reportId,
      weatherCondition: parsed.weatherCondition,
      workSummary: parsed.workSummary,
      taskProgress: parsed.taskProgress,
      materialConsumption: parsed.materialConsumption,
    });

    return this.repo.withTransaction(async (tx) => {
      const runRevise = async () => {
        if (tx && typeof tx === 'object' && 'select' in tx) {
          for (const photo of parsed.sitePhotos) {
            if (photo.fileId) {
              await validateProjectFileId(tx as never, principal.companyId, projectId, photo.fileId);
            }
          }
        }

        const report = await this.repo.addDailyReportRevision(
          reportId,
          principal.companyId,
          projectId,
          nextRevision,
          {
            weatherCondition: parsed.weatherCondition,
            workSummary: parsed.workSummary,
            obstaclesEncountered: parsed.obstaclesEncountered ?? null,
            correctiveActions: parsed.correctiveActions ?? null,
            generalNotes: parsed.generalNotes ?? null,
            manpowerCount: parsed.manpowerCount,
            manpowerDetails: parsed.manpowerDetails,
            equipmentDetails: parsed.equipmentDetails,
            sitePhotos: parsed.sitePhotos,
            submittedByUserId: principal.userId,
          },
          parsed.taskProgress.map((tp) => ({
            taskId: tp.taskId,
            workCompletedToday: tp.workCompletedToday,
            progressPercentage: tp.progressPercentage,
            quantityCompletedToday: new Decimal(tp.quantityCompletedToday).toFixed(4),
            unitSymbol: tp.unitSymbol ?? null,
            notes: tp.notes ?? null,
          })),
          parsed.materialConsumption.map((m) => ({
            itemId: m.itemId,
            brandOfferingId: m.brandOfferingId ?? null,
            quantityConsumed: new Decimal(m.quantityConsumed).toFixed(4),
            notes: m.notes ?? null,
          })),
          tx,
        );

        if (typeof this.repo.reserveDprSiteStock === 'function') {
          await this.repo.reserveDprSiteStock(
            principal.companyId,
            projectId,
            reportId,
            report.latestRevisionId,
            existing.report.reportNumber,
            parsed.materialConsumption.map((m) => ({
              itemId: m.itemId,
              brandOfferingId: m.brandOfferingId ?? null,
              quantityConsumed: new Decimal(m.quantityConsumed).toFixed(4),
            })),
            tx,
          );
        }

        return report;
      };

      if (tx && typeof tx === 'object' && 'insert' in tx) {
        const result = await executeWithIdempotency({
          tx: tx as never,
          companyId: principal.companyId,
          actorUserId: principal.userId,
          action: 'execution.dpr.revise',
          idempotencyKey: parsed.idempotencyKey,
          payloadHash,
          statusCode: 201,
          run: async () => ({ report: await runRevise() }),
        });
        return result.body.report as Awaited<ReturnType<typeof runRevise>>;
      }
      return runRevise();
    });
  }

  async reviewDailyReport(
    principal: AuthenticatedPrincipal,
    projectId: string,
    reportId: string,
    payload: unknown,
  ) {
    this.assertPermission(principal, 'project.daily_report.review');
    await this.assertProjectAccess(principal, projectId);
    const parsed = reviewDailyReportSchema.parse(payload);

    const existing = await this.repo.findDailyReport(principal.companyId, reportId);
    if (!existing || existing.report.projectId !== projectId) {
      const err: any = new Error('Daily progress report not found.');
      err.statusCode = 404;
      throw err;
    }

    await this.assertProjectWritableForAction(
      principal,
      projectId,
      parsed.action === 'return' && existing.report.status === 'approved'
        ? 'dpr_return_approved'
        : 'dpr_review',
    );

    if (parsed.expectedVersion !== undefined && existing.report.rowVersion !== parsed.expectedVersion) {
      throw new AppError('STALE_VERSION', 'DPR was modified concurrently. Refresh and retry.', 409);
    }

    if (parsed.action === 'approve' && existing.report.status !== 'submitted') {
      const err: any = new Error(`Only submitted daily reports can be reviewed. Current status is ${existing.report.status}.`);
      err.statusCode = 400;
      throw err;
    }
    if (
      parsed.action === 'return' &&
      existing.report.status !== 'submitted' &&
      existing.report.status !== 'approved'
    ) {
      const err: any = new Error(`Only submitted or approved daily reports can be returned. Current status is ${existing.report.status}.`);
      err.statusCode = 400;
      throw err;
    }

    // No self-approval rule for non-administrators (B-09)
    const submitterId = existing.latestRevision?.submittedByUserId ?? existing.report.siteEngineerUserId;
    if (
      (existing.report.siteEngineerUserId === principal.userId || submitterId === principal.userId) &&
      !isAdministrator(principal)
    ) {
      const err: any = new Error('Self-approval policy violation: you cannot approve your own submitted daily progress report.');
      err.statusCode = 403;
      throw err;
    }

    const delegation = await resolveActiveDelegationInTx(
      typeof this.repo.getDb === 'function' ? (this.repo.getDb() as never) : undefined,
      {
        companyId: principal.companyId,
        projectId,
        actorUserId: principal.userId,
        permissionCode: 'project.daily_report.review',
        submitterUserId: isAdministrator(principal) ? null : submitterId,
      },
    );

    const newStatus = parsed.action === 'approve' ? 'approved' : 'returned';

    if (typeof this.repo.withTransaction !== 'function') {
      return this.repo.reviewDailyReport(
        principal.companyId,
        reportId,
        newStatus,
        principal.userId,
        parsed.reviewNotes,
      );
    }

    return this.repo.withTransaction(async (tx) => {
      if (parsed.action === 'approve' && existing.latestRevision) {
        if (typeof this.repo.postDprSiteStockConsumption === 'function') {
          await this.repo.postDprSiteStockConsumption(
            principal.companyId,
            projectId,
            reportId,
            existing.latestRevision.id,
            existing.report.reportNumber,
            principal.userId,
            tx,
          );
        }
        if (typeof this.repo.consumeDprStockReservations === 'function') {
          await this.repo.consumeDprStockReservations(
            principal.companyId,
            reportId,
            existing.latestRevision.id,
            tx,
          );
        }
        if (typeof this.repo.applyApprovedDprTaskProgress === 'function') {
          await this.repo.applyApprovedDprTaskProgress(
            principal.companyId,
            projectId,
            existing.latestRevision.id,
            principal.userId,
            tx,
          );
        }
      } else if (parsed.action === 'return') {
        if (existing.report.status === 'approved' && existing.latestRevision) {
          if (typeof this.repo.hasInvoicedMilestoneForRevisionTasks === 'function') {
            const invoiced = await this.repo.hasInvoicedMilestoneForRevisionTasks(
              principal.companyId,
              projectId,
              existing.latestRevision.id,
              tx,
            );
            if (invoiced) {
              throw new AppError(
                'MILESTONE_ALREADY_INVOICED',
                'Cannot return an approved DPR because an affected milestone has already been invoiced.',
                409,
              );
            }
          }
          if (typeof this.repo.reverseDprConsumptionRows === 'function') {
            await this.repo.reverseDprConsumptionRows(
              principal.companyId,
              reportId,
              existing.report.reportNumber,
              principal.userId,
              null,
              tx,
            );
          }
          if (typeof this.repo.recomputeTasksProgressAfterDprReturn === 'function') {
            await this.repo.recomputeTasksProgressAfterDprReturn(
              principal.companyId,
              projectId,
              reportId,
              existing.latestRevision.id,
              tx,
            );
          }
        }
        if (typeof this.repo.releaseDprStockReservations === 'function') {
          await this.repo.releaseDprStockReservations(principal.companyId, reportId, tx);
        }
      }

      const reviewed = await this.repo.reviewDailyReport(
        principal.companyId,
        reportId,
        newStatus,
        principal.userId,
        parsed.reviewNotes,
        tx,
      );
      if (delegation && typeof this.repo.appendAuditEvent === 'function') {
        await this.repo.appendAuditEvent(
          {
            companyId: principal.companyId,
            actorUserId: principal.userId,
            action: 'execution.dpr_reviewed',
            targetType: 'daily_progress_report',
            targetId: reportId,
            requestId: `dpr-review-${reportId}`,
            metadata: {
              projectId,
              status: newStatus,
              delegatedFromUserId: delegation.delegatorUserId,
              delegationId: delegation.delegationId,
            },
          },
          tx,
        );
      }
      return reviewed;
    });
  }

  // --- Delays ---

  async listDelays(principal: AuthenticatedPrincipal, projectId: string) {
    this.assertPermission(principal, 'project.execution.read');
    await this.assertProjectAccess(principal, projectId);
    return this.repo.listDelays(principal.companyId, projectId);
  }

  async createDelay(principal: AuthenticatedPrincipal, projectId: string, payload: unknown) {
    this.assertPermission(principal, 'project.delay.manage');
    await this.assertProjectAccess(principal, projectId);
    await this.assertProjectWritableForAction(principal, projectId, 'delay_report');
    const parsed = createDelaySchema.parse(payload);

    const expectedRevised = addDaysIso(parsed.originalTargetDate, parsed.delayDays);
    if (parsed.revisedTargetDate !== expectedRevised) {
      throw new AppError(
        'DELAY_DATE_MISMATCH',
        `revisedTargetDate (${parsed.revisedTargetDate}) must equal originalTargetDate + delayDays (${expectedRevised}).`,
        422,
      );
    }

    if (parsed.isEotRequest) {
      const validEotSource =
        parsed.responsibleParty === 'customer' ||
        parsed.responsibleParty === 'third_party' ||
        parsed.reasonCategory === 'force_majeure' ||
        parsed.reasonCategory === 'client_delay';
      if (!validEotSource) {
        throw new AppError(
          'INVALID_EOT_CATEGORY',
          'Extension of Time (EOT) requests apply only to customer, third-party, or force-majeure delays.',
          422,
        );
      }
      if (!parsed.eotEvidenceFileId) {
        throw new AppError(
          'EOT_EVIDENCE_REQUIRED',
          'Supporting EOT evidence (client approval/letter file) is mandatory for EOT delay requests.',
          422,
        );
      }
    }

    if (parsed.eotEvidenceFileId && typeof this.repo.getDb === 'function') {
      await validateProjectFileId(
        this.repo.getDb() as never,
        principal.companyId,
        projectId,
        parsed.eotEvidenceFileId,
        ['eot_evidence', 'general'],
      );
    }

    const delayNumber = await this.repo.allocateDocumentNumber(
      principal.companyId,
      'project_delay',
      'DEL',
    );

    return this.repo.createDelay({
      companyId: principal.companyId,
      projectId,
      taskId: parsed.taskId ?? null,
      affectedMilestoneId: parsed.affectedMilestoneId ?? null,
      delayNumber,
      reasonCategory: parsed.reasonCategory,
      responsibleParty: parsed.responsibleParty,
      delayDays: parsed.delayDays,
      originalTargetDate: parsed.originalTargetDate,
      revisedTargetDate: parsed.revisedTargetDate,
      impactDescription: parsed.impactDescription,
      mitigationPlan: parsed.mitigationPlan,
      reportedByUserId: principal.userId,
      isEotRequest: Boolean(parsed.isEotRequest),
      eotEvidenceFileId: parsed.eotEvidenceFileId ?? null,
    });
  }

  async reviewDelay(
    principal: AuthenticatedPrincipal,
    projectId: string,
    delayId: string,
    payload: unknown,
  ) {
    this.assertPermission(principal, 'project.delay.review');
    await this.assertProjectAccess(principal, projectId);
    await this.assertProjectWritableForAction(principal, projectId, 'delay_review');
    const parsed = reviewDelaySchema.parse(payload);

    const existing = await this.repo.findDelay(principal.companyId, delayId);
    if (!existing || existing.projectId !== projectId) {
      const err: any = new Error('Delay record not found.');
      err.statusCode = 404;
      throw err;
    }

    // No self-approval rule for non-administrators
    if (existing.reportedByUserId === principal.userId && !isAdministrator(principal)) {
      const err: any = new Error('Self-approval policy violation: you cannot review your own reported delay.');
      err.statusCode = 403;
      throw err;
    }

    const delegation = await resolveActiveDelegationInTx(
      typeof this.repo.getDb === 'function' ? (this.repo.getDb() as never) : undefined,
      {
        companyId: principal.companyId,
        projectId,
        actorUserId: principal.userId,
        permissionCode: 'project.delay.review',
        submitterUserId: isAdministrator(principal) ? null : existing.reportedByUserId,
      },
    );

    const status = parsed.action === 'approve' ? 'approved' : 'rejected';
    const isEot = Boolean((existing as { isEotRequest?: boolean }).isEotRequest);
    if (status === 'approved' && isEot) {
      const dbExec = typeof this.repo.getDb === 'function' ? this.repo.getDb() : null;
      const isMgmt =
        isAdministrator(principal) ||
        hasPermission(principal, 'project.closure.exception') ||
        hasPermission(principal, 'project.status.manage') ||
        (dbExec ? await isCompanyManagementOrAdmin(dbExec as never, principal.companyId, principal.userId) : false);
      if (!isMgmt) {
        throw new AppError(
          'EOT_MANAGEMENT_APPROVAL_REQUIRED',
          'Extension of Time (EOT) approvals shift contractual completion dates and require Management or System Admin approval.',
          403,
        );
      }
    }

    const hasAnchor = Boolean(existing.affectedMilestoneId || existing.taskId);
    if (status === 'approved' && parsed.cascadeSchedule === true && !hasAnchor) {
      throw new AppError(
        'CASCADE_ANCHOR_MILESTONE_REQUIRED',
        'Cannot cascade schedule without an affected milestone or task anchor on the delay.',
        422,
      );
    }

    const shouldCascade =
      status === 'approved' &&
      parsed.cascadeSchedule !== false &&
      existing.delayDays > 0 &&
      hasAnchor;

    return this.repo.withTransaction(async (tx) => {
      let appliedShifts: Array<{
        entityType: 'milestone' | 'task' | 'project';
        entityId: string;
        previousStartDate?: string;
        previousDate: string;
        shiftedStartDate?: string;
        shiftedDate: string;
      }> = [];

      if (shouldCascade && typeof this.repo.cascadeDelaySchedule === 'function') {
        const cascadeRes = await this.repo.cascadeDelaySchedule(
          principal.companyId,
          projectId,
          delayId,
          existing.delayDays,
          existing.taskId,
          existing.affectedMilestoneId,
          principal.userId,
          tx,
        );
        appliedShifts = cascadeRes.appliedShifts ?? [];
      } else if (status === 'approved' && existing.taskId) {
        await this.repo.updateTask(
          principal.companyId,
          existing.taskId,
          { plannedEndDate: existing.revisedTargetDate },
          tx,
        );
      }

      if (status === 'approved' && isEot && typeof this.repo.approveEotContractualDate === 'function') {
        await this.repo.approveEotContractualDate(
          principal.companyId,
          projectId,
          existing.delayDays,
          tx,
        );
      }

      const reviewed = await this.repo.reviewDelay(
        principal.companyId,
        delayId,
        status,
        principal.userId,
        parsed.reviewNotes,
        tx,
        shouldCascade,
        {
          ...(shouldCascade ? { appliedShiftsJsonb: appliedShifts } : {}),
          ...(status === 'approved' && isEot
            ? { eotApprovedBy: principal.userId, eotApprovedAt: new Date() }
            : {}),
        },
      );

      if (delegation && typeof this.repo.appendAuditEvent === 'function') {
        await this.repo.appendAuditEvent(
          {
            companyId: principal.companyId,
            actorUserId: principal.userId,
            action: 'execution.delay_reviewed',
            targetType: 'project_delay',
            targetId: delayId,
            requestId: `delay-review-${delayId}`,
            metadata: {
              projectId,
              status,
              delegatedFromUserId: delegation.delegatorUserId,
              delegationId: delegation.delegationId,
            },
          },
          tx,
        );
      }

      return reviewed;
    });
  }

  async reverseDelayCascade(
    principal: AuthenticatedPrincipal,
    projectId: string,
    delayId: string,
    payload: unknown,
  ) {
    this.assertPermission(principal, 'project.delay.review');
    await this.assertProjectAccess(principal, projectId);
    await this.assertProjectWritableForAction(principal, projectId, 'delay_review');
    const parsed = reverseDelayCascadeSchema.parse(payload);

    return this.repo.withTransaction(async (tx) =>
      this.repo.reverseDelayCascade(
        principal.companyId,
        projectId,
        delayId,
        parsed.reason,
        principal.userId,
        tx,
        parsed.expectedVersion,
      ),
    );
  }

  // --- Variations ---

  async listVariations(principal: AuthenticatedPrincipal, projectId: string) {
    this.assertPermission(principal, 'project.execution.read');
    await this.assertProjectAccess(principal, projectId);
    const rows = await this.repo.listVariations(principal.companyId, projectId);
    return rows.map((row) => serializeVariationForPrincipal(row, principal));
  }

  async createVariation(principal: AuthenticatedPrincipal, projectId: string, payload: unknown) {
    this.assertPermission(principal, 'project.variation.create');
    await this.assertProjectAccess(principal, projectId);
    await this.assertProjectWritableForAction(principal, projectId, 'variation_submit');
    const parsed = createVariationSchema.parse(payload);
    const allowCommercial = isAdministrator(principal);
    const sanitizedCostImpact = allowCommercial
      ? new Decimal(parsed.costImpactAmount ?? 0).toFixed(2)
      : '0.00';
    const sanitizedExtraMaterials = parsed.extraMaterialItems.map((line) => ({
      ...line,
      unitRate: allowCommercial ? (line.unitRate ?? null) : null,
    }));

    const payloadHash = hashIdempotencyPayload({
      projectId,
      title: parsed.title,
      description: parsed.description,
      reasonCategory: parsed.reasonCategory,
      scopeDeltaSummary: parsed.scopeDeltaSummary,
      scheduleImpactDays: parsed.scheduleImpactDays,
      costImpactAmount: Number(sanitizedCostImpact),
      extraMaterialItems: sanitizedExtraMaterials,
    });

    const runCreate = async (tx?: unknown) => {
      const variationNumber = await this.repo.allocateDocumentNumber(
        principal.companyId,
        'project_variation',
        'VAR',
        tx as never,
      );

      return this.repo.createVariation(
        {
          companyId: principal.companyId,
          projectId,
          variationNumber,
          title: parsed.title,
          description: parsed.description,
          reasonCategory: parsed.reasonCategory,
          scopeDeltaSummary: parsed.scopeDeltaSummary,
          scheduleImpactDays: parsed.scheduleImpactDays,
          costImpactAmount: sanitizedCostImpact,
          initiatorUserId: principal.userId,
          extraMaterialItems: sanitizedExtraMaterials,
        },
        tx as never,
      );
    };

    if (typeof this.repo.withTransaction !== 'function') {
      const created = await runCreate();
      return serializeVariationForPrincipal(created, principal);
    }

    const variation = await this.repo.withTransaction(async (tx) => {
      if (tx && typeof tx === 'object' && 'insert' in tx) {
        const result = await executeWithIdempotency({
          tx: tx as never,
          companyId: principal.companyId,
          actorUserId: principal.userId,
          action: 'execution.variation.submit',
          idempotencyKey: parsed.idempotencyKey,
          payloadHash,
          statusCode: 201,
          run: async () => ({ variation: await runCreate(tx) }),
        });
        return result.body.variation as Awaited<ReturnType<typeof runCreate>>;
      }
      return runCreate(tx);
    });
    return serializeVariationForPrincipal(variation, principal);
  }

  async reviewVariationInternal(
    principal: AuthenticatedPrincipal,
    projectId: string,
    variationId: string,
    payload: unknown,
  ) {
    this.assertPermission(principal, 'project.variation.review');
    await this.assertProjectAccess(principal, projectId);
    await this.assertProjectWritableForAction(principal, projectId, 'variation_approve');
    const parsed = reviewVariationSchema.parse(payload);

    const existing = await this.repo.findVariation(principal.companyId, variationId);
    if (!existing || existing.projectId !== projectId) {
      const err: any = new Error('Variation record not found.');
      err.statusCode = 404;
      throw err;
    }
    if (parsed.expectedVersion !== undefined && existing.rowVersion !== parsed.expectedVersion) {
      throw new AppError('STALE_VERSION', 'Variation was modified concurrently. Refresh and retry.', 409);
    }

    // No self-approval rule for non-administrators
    if (existing.initiatorUserId === principal.userId && !isAdministrator(principal)) {
      const err: any = new Error('Self-approval policy violation: you cannot conduct the technical review for your own initiated variation.');
      err.statusCode = 403;
      throw err;
    }

    const delegation = await resolveActiveDelegationInTx(
      typeof this.repo.getDb === 'function' ? (this.repo.getDb() as never) : undefined,
      {
        companyId: principal.companyId,
        projectId,
        actorUserId: principal.userId,
        permissionCode: 'project.variation.review',
        submitterUserId: isAdministrator(principal) ? null : existing.initiatorUserId,
      },
    );

    const status = parsed.action === 'approve_internal' ? 'approved_internal' : 'rejected';

    const reviewed = await this.repo.reviewVariationInternal(principal.companyId, variationId, {
      status,
      designReviewNotes: parsed.designReviewNotes,
      designReviewedByUserId: principal.userId,
      revisedBoqRevisionId: parsed.revisedBoqRevisionId ?? null,
      revisedDesignRevisionId: parsed.revisedDesignRevisionId ?? null,
    });
    if (delegation && typeof this.repo.appendAuditEvent === 'function') {
      await this.repo.appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'execution.variation_reviewed_internal',
        targetType: 'project_variation',
        targetId: variationId,
        requestId: `var-review-${variationId}`,
        metadata: {
          projectId,
          status,
          delegatedFromUserId: delegation.delegatorUserId,
          delegationId: delegation.delegationId,
        },
      });
    }
    return reviewed ? serializeVariationForPrincipal(reviewed, principal) : reviewed;
  }

  async submitVariationToCustomer(
    principal: AuthenticatedPrincipal,
    projectId: string,
    variationId: string,
    payload: unknown,
  ) {
    if (
      !isAdministrator(principal) &&
      !hasPermission(principal, 'project.variation.review') &&
      !hasPermission(principal, 'project.variation.approve')
    ) {
      this.assertPermission(principal, 'project.variation.approve');
    }
    await this.assertProjectAccess(principal, projectId);
    await this.assertProjectWritableForAction(principal, projectId, 'variation_submit');
    const parsed = submitVariationToCustomerSchema.parse(payload ?? {});

    const existing = await this.repo.findVariation(principal.companyId, variationId);
    if (!existing || existing.projectId !== projectId) {
      const err: any = new Error('Variation record not found.');
      err.statusCode = 404;
      throw err;
    }
    if (existing.status !== 'approved_internal') {
      throw new AppError(
        'INVALID_STATUS_TRANSITION',
        `Variation must be internally approved before submitting to customer (current status: ${existing.status}).`,
        409,
      );
    }

    const updated = await this.repo.transitionVariationStatus(
      principal.companyId,
      variationId,
      {
        status: 'submitted_to_customer',
        ...(parsed.submissionNotes
          ? {
              designReviewNotes: `${existing.designReviewNotes ? `${existing.designReviewNotes} | ` : ''}Submitted to customer: ${parsed.submissionNotes}`.slice(0, 1000),
            }
          : {}),
      },
      undefined,
      parsed.expectedVersion,
    );
    if (!updated) {
      throw new AppError('STALE_VERSION', 'Variation was modified concurrently. Refresh and retry.', 409);
    }
    return serializeVariationForPrincipal(updated, principal);
  }

  async withdrawVariation(
    principal: AuthenticatedPrincipal,
    projectId: string,
    variationId: string,
    payload: unknown,
  ) {
    this.assertPermission(principal, 'project.variation.create');
    await this.assertProjectAccess(principal, projectId);
    await this.assertProjectWritableForAction(principal, projectId, 'variation_submit');
    const parsed = withdrawVariationSchema.parse(payload);

    const existing = await this.repo.findVariation(principal.companyId, variationId);
    if (!existing || existing.projectId !== projectId) {
      const err: any = new Error('Variation record not found.');
      err.statusCode = 404;
      throw err;
    }
    if (
      existing.status !== 'draft' &&
      existing.status !== 'under_review' &&
      existing.status !== 'approved_internal' &&
      existing.status !== 'submitted_to_customer'
    ) {
      throw new AppError(
        'INVALID_STATUS_TRANSITION',
        `Variation in status "${existing.status}" cannot be withdrawn.`,
        409,
      );
    }
    const updated = await this.repo.transitionVariationStatus(
      principal.companyId,
      variationId,
      {
        status: 'withdrawn',
        designReviewNotes: `${existing.designReviewNotes ? `${existing.designReviewNotes} | ` : ''}Withdrawn: ${parsed.reason}`.slice(0, 1000),
      },
      undefined,
      parsed.expectedVersion,
    );
    if (!updated) {
      throw new AppError('STALE_VERSION', 'Variation was modified concurrently. Refresh and retry.', 409);
    }
    return serializeVariationForPrincipal(updated, principal);
  }

  async recordVariationCustomerApproval(
    principal: AuthenticatedPrincipal,
    projectId: string,
    variationId: string,
    payload: unknown,
  ) {
    this.assertPermission(principal, 'project.variation.approve');
    await this.assertProjectAccess(principal, projectId);
    await this.assertProjectWritableForAction(principal, projectId, 'variation_approve');
    const parsed = recordCustomerVariationSchema.parse(payload);

    const existing = await this.repo.findVariation(principal.companyId, variationId);
    if (!existing || existing.projectId !== projectId) {
      const err: any = new Error('Variation record not found.');
      err.statusCode = 404;
      throw err;
    }
    if (parsed.expectedVersion !== undefined && existing.rowVersion !== parsed.expectedVersion) {
      throw new AppError('STALE_VERSION', 'Variation was modified concurrently. Refresh and retry.', 409);
    }

    // B-09 SoD: Initiator cannot record final customer approval for their own variation unless admin
    if (existing.initiatorUserId === principal.userId && !isAdministrator(principal)) {
      throw new AppError(
        'VARIATION_SELF_APPROVAL_FORBIDDEN',
        'Self-approval policy violation: variation initiator cannot approve customer acceptance for their own variation.',
        403,
      );
    }

    const delegation = await resolveActiveDelegationInTx(
      typeof this.repo.getDb === 'function' ? (this.repo.getDb() as never) : undefined,
      {
        companyId: principal.companyId,
        projectId,
        actorUserId: principal.userId,
        permissionCode: 'project.variation.approve',
        submitterUserId: isAdministrator(principal) ? null : existing.initiatorUserId,
      },
    );

    if (existing.status !== 'approved_internal' && existing.status !== 'submitted_to_customer') {
      const err: any = new Error(
        `Cannot record customer approval: variation must be internally approved first. Current status is ${existing.status}.`,
      );
      err.statusCode = 400;
      throw err;
    }

    if (parsed.customerEvidenceFileId && typeof this.repo.getDb === 'function') {
      await validateProjectFileId(
        this.repo.getDb() as never,
        principal.companyId,
        projectId,
        parsed.customerEvidenceFileId,
        ['variation_evidence', 'general'],
      );
    }

    if (typeof this.repo.withTransaction !== 'function') {
      const updated = await this.repo.recordVariationCustomerApproval(principal.companyId, variationId, {
        customerEvidenceSnapshot: parsed.customerEvidenceSnapshot,
        customerEvidenceFileId: parsed.customerEvidenceFileId ?? null,
        customerApprovedAt: parsed.customerApprovedAt ? new Date(parsed.customerApprovedAt) : new Date(),
        actorUserId: principal.userId,
      });
      return updated ? serializeVariationForPrincipal(updated, principal) : updated;
    }

    const updated = await this.repo.withTransaction(async (tx) => {
      const row = await this.repo.recordVariationCustomerApproval(
        principal.companyId,
        variationId,
        {
          customerEvidenceSnapshot: parsed.customerEvidenceSnapshot,
          customerEvidenceFileId: parsed.customerEvidenceFileId ?? null,
          customerApprovedAt: parsed.customerApprovedAt ? new Date(parsed.customerApprovedAt) : new Date(),
          actorUserId: principal.userId,
          projectId: existing.projectId,
          variationNumber: existing.variationNumber,
        },
        tx,
        parsed.expectedVersion,
      );
      if (!row) {
        throw new AppError('STALE_VERSION', 'Variation was modified concurrently. Refresh and retry.', 409);
      }
      if (delegation && typeof this.repo.appendAuditEvent === 'function') {
        await this.repo.appendAuditEvent(
          {
            companyId: principal.companyId,
            actorUserId: principal.userId,
            action: 'execution.variation_customer_approved',
            targetType: 'project_variation',
            targetId: variationId,
            requestId: `var-cust-approve-${variationId}`,
            metadata: {
              projectId,
              delegatedFromUserId: delegation.delegatorUserId,
              delegationId: delegation.delegationId,
            },
          },
          tx,
        );
      }
      return row;
    });
    return serializeVariationForPrincipal(updated, principal);
  }

  async revokeVariation(
    principal: AuthenticatedPrincipal,
    projectId: string,
    variationId: string,
    payload: unknown,
  ) {
    this.assertPermission(principal, 'project.variation.approve');
    await this.assertProjectAccess(principal, projectId);
    await this.assertProjectWritableForAction(principal, projectId, 'variation_revoke');
    const parsed = revokeVariationSchema.parse(payload);

    const revoked = await this.repo.withTransaction(async (tx) =>
      this.repo.revokeVariation(
        principal.companyId,
        projectId,
        variationId,
        parsed.reason,
        principal.userId,
        tx,
        parsed.expectedVersion,
      ),
    );
    return revoked ? serializeVariationForPrincipal(revoked, principal) : revoked;
  }

  async triggerVariationMaterialPlan(
    principal: AuthenticatedPrincipal,
    projectId: string,
    variationId: string,
    payload: unknown,
  ) {
    if (
      !isAdministrator(principal) &&
      !hasPermission(principal, 'project.variation.approve') &&
      !hasPermission(principal, 'procurement.requisition.create') &&
      !hasPermission(principal, 'inventory.request.create')
    ) {
      const err: any = new Error('Forbidden: variation approval, requisition, or MIR permission required.');
      err.statusCode = 403;
      throw err;
    }
    await this.assertProjectAccess(principal, projectId);
    await this.assertProjectWritableForAction(principal, projectId, 'procurement_project_create');
    const parsed = triggerVariationMaterialPlanSchema.parse(payload ?? {});
    return this.repo.withTransaction(async (tx) =>
      this.repo.triggerVariationMaterialPlan(
        principal.companyId,
        projectId,
        variationId,
        principal.userId,
        isAdministrator(principal),
        parsed,
        tx,
      ),
    );
  }

  // --- Expenses ---

  async listExpenses(principal: AuthenticatedPrincipal, projectId: string) {
    this.assertPermission(principal, 'project.execution.read');
    await this.assertProjectAccess(principal, projectId);
    return this.repo.listExpenses(principal.companyId, projectId);
  }

  async createExpense(principal: AuthenticatedPrincipal, projectId: string, payload: unknown) {
    this.assertPermission(principal, 'project.expense.manage');
    await this.assertProjectAccess(principal, projectId);
    await this.assertProjectWritableForAction(principal, projectId, 'expense_submit');
    const parsed = createExpenseSchema.parse(payload);
    rejectExternalUrl(parsed.receiptFileUrl, 'receiptFileUrl');

    const amountStr = new Decimal(parsed.amount).toFixed(2);
    if (parsed.paymentMode === 'direct_vendor' && !parsed.linkedVendorBillId) {
      throw new AppError(
        'DIRECT_VENDOR_BILL_REQUIRED',
        'Direct-vendor project expenses must reference linkedVendorBillId to prevent double-counting in Project P&L.',
        422,
      );
    }
    if (parsed.paymentMode !== 'direct_vendor' && parsed.linkedVendorBillId) {
      throw new AppError(
        'VALIDATION_ERROR',
        'linkedVendorBillId is only valid when paymentMode is direct_vendor.',
        422,
      );
    }

    if (typeof this.repo.getExpenseValidationContext === 'function') {
      const valCtx = await this.repo.getExpenseValidationContext(
        principal.companyId,
        projectId,
        principal.userId,
        parsed.category,
        amountStr,
        parsed.expenseDate,
        parsed.linkedVendorBillId,
      );
      if (new Decimal(amountStr).gt(new Decimal(valCtx.expenseReceiptThreshold)) && !parsed.receiptFileId && !parsed.receiptFileUrl) {
        throw new AppError(
          'RECEIPT_REQUIRED_ABOVE_THRESHOLD',
          `Receipt attachment is mandatory for expenses exceeding ${valCtx.expenseReceiptThreshold}.`,
          422,
        );
      }
      if (valCtx.duplicateExpense) {
        throw new AppError(
          'DUPLICATE_EXPENSE_DETECTED',
          `Potential duplicate expense: ${valCtx.duplicateExpense.expenseNumber} for ${amountStr} in category ${parsed.category} was submitted on ${valCtx.duplicateExpense.expenseDate}.`,
          409,
        );
      }
      if (parsed.linkedVendorBillId) {
        if (!valCtx.billValid) {
          throw new AppError(
            'VALIDATION_ERROR',
            'Referenced vendor bill was not found on this project or is cancelled.',
            422,
          );
        }
        if (valCtx.billAlreadyLinked) {
          throw new AppError(
            'VENDOR_BILL_ALREADY_LINKED_TO_EXPENSE',
            'This vendor bill is already linked to an active project expense.',
            409,
          );
        }
      }
    }

    const approvalThresholdTier = new Decimal(amountStr).lte('5000.00') ? 'pm_level' : 'senior_level';

    const payloadHash = hashIdempotencyPayload({
      projectId,
      category: parsed.category,
      amount: amountStr,
      expenseDate: parsed.expenseDate,
      description: parsed.description,
      paymentMode: parsed.paymentMode,
      linkedVendorBillId: parsed.linkedVendorBillId ?? null,
      receiptFileId: parsed.receiptFileId ?? null,
    });

    const runCreate = async (tx?: unknown) => {
      if (parsed.receiptFileId && tx && typeof tx === 'object' && 'select' in tx) {
        await validateProjectFileId(tx as never, principal.companyId, projectId, parsed.receiptFileId, [
          'expense_receipt',
          'general',
        ]);
      }

      const expenseNumber = await this.repo.allocateDocumentNumber(
        principal.companyId,
        'project_expense',
        'EXP',
        tx as never,
      );

      return this.repo.createExpense(
        {
          companyId: principal.companyId,
          projectId,
          expenseNumber,
          category: parsed.category,
          amount: amountStr,
          expenseDate: parsed.expenseDate,
          description: parsed.description,
          paymentMode: parsed.paymentMode,
          linkedVendorBillId: parsed.linkedVendorBillId ?? null,
          approvalThresholdTier,
          receiptFileId: parsed.receiptFileId ?? null,
          receiptFileUrl: parsed.receiptFileUrl ?? null,
          submittedByUserId: principal.userId,
        },
        tx as never,
      );
    };

    if (typeof this.repo.withTransaction !== 'function') {
      return runCreate();
    }

    return this.repo.withTransaction(async (tx) => {
      if (tx && typeof tx === 'object' && 'insert' in tx) {
        const result = await executeWithIdempotency({
          tx: tx as never,
          companyId: principal.companyId,
          actorUserId: principal.userId,
          action: 'execution.expense.submit',
          idempotencyKey: parsed.idempotencyKey,
          payloadHash,
          statusCode: 201,
          run: async () => ({ expense: await runCreate(tx) }),
        });
        return result.body.expense as Awaited<ReturnType<typeof runCreate>>;
      }
      return runCreate(tx);
    });
  }

  async reviewExpense(
    principal: AuthenticatedPrincipal,
    projectId: string,
    expenseId: string,
    payload: unknown,
  ) {
    this.assertPermission(principal, 'project.expense.review');
    await this.assertProjectAccess(principal, projectId);
    await this.assertProjectWritableForAction(principal, projectId, 'expense_review');
    const parsed = reviewExpenseSchema.parse(payload);

    const existing = await this.repo.findExpense(principal.companyId, expenseId);
    if (!existing || existing.projectId !== projectId) {
      const err: any = new Error('Expense record not found.');
      err.statusCode = 404;
      throw err;
    }

    if (parsed.expectedVersion !== undefined && existing.rowVersion !== parsed.expectedVersion) {
      throw new AppError('STALE_VERSION', 'Expense was modified concurrently. Refresh and retry.', 409);
    }

    if (existing.submittedByUserId === principal.userId && !isAdministrator(principal)) {
      const err: any = new Error('Self-approval policy violation: you cannot approve your own submitted expense.');
      err.statusCode = 403;
      throw err;
    }

    const delegation = await resolveActiveDelegationInTx(
      typeof this.repo.getDb === 'function' ? (this.repo.getDb() as never) : undefined,
      {
        companyId: principal.companyId,
        projectId,
        actorUserId: principal.userId,
        permissionCode: 'project.expense.review',
        submitterUserId: isAdministrator(principal) ? null : existing.submittedByUserId,
      },
    );

    const isSeniorTier =
      new Decimal(existing.amount).gt('5000.00') ||
      (existing as { approvalThresholdTier?: string | null }).approvalThresholdTier === 'senior_level';
    if (isSeniorTier) {
      const dbExec = typeof this.repo.getDb === 'function' ? this.repo.getDb() : null;
      const canApproveSenior =
        isAdministrator(principal) ||
        hasPermission(principal, 'finance.invoice.approve') ||
        hasPermission(principal, 'finance.vendor_bill.approve') ||
        hasPermission(principal, 'project.closure.exception') ||
        (dbExec ? await isCompanyManagementOrAdmin(dbExec as never, principal.companyId, principal.userId) : false);
      if (!canApproveSenior) {
        throw new AppError(
          'EXPENSE_APPROVAL_TIER_EXCEEDED',
          'Expenses above ₹5,000 require Management or Accountant approval.',
          403,
        );
      }
    }

    const status = parsed.action === 'approve' ? 'approved' : 'rejected';
    const updated = await this.repo.reviewExpense(
      principal.companyId,
      expenseId,
      status,
      principal.userId,
      parsed.reviewNotes,
      undefined,
      parsed.expectedVersion,
    );
    if (!updated) {
      throw new AppError('STALE_VERSION', 'Expense was modified concurrently. Refresh and retry.', 409);
    }
    if (delegation && typeof this.repo.appendAuditEvent === 'function') {
      await this.repo.appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'execution.expense_reviewed',
        targetType: 'project_expense',
        targetId: expenseId,
        requestId: `expense-review-${expenseId}`,
        metadata: {
          projectId,
          status,
          delegatedFromUserId: delegation.delegatorUserId,
          delegationId: delegation.delegationId,
        },
      });
    }
    return updated;
  }

  // --- Cancel / Void Actions ---

  async cancelMilestone(principal: AuthenticatedPrincipal, projectId: string, milestoneId: string, payload: unknown) {
    this.assertPermission(principal, 'project.task.manage');
    await this.assertProjectAccess(principal, projectId);
    await this.assertProjectWritableForAction(principal, projectId, 'milestone_update');
    const parsed = cancelExecutionEntitySchema.parse(payload);
    const existing = await this.repo.findMilestone(principal.companyId, milestoneId);
    if (!existing || existing.projectId !== projectId) {
      const err: any = new Error('Milestone not found.');
      err.statusCode = 404;
      throw err;
    }
    if (existing.billingStatus === 'invoiced' || existing.status === 'completed' || existing.status === 'cancelled') {
      throw new AppError(
        'INVALID_STATUS_TRANSITION',
        `Milestone in status "${existing.status}" (billingStatus "${existing.billingStatus}") cannot be cancelled.`,
        409,
      );
    }
    const cancelled = await this.repo.cancelMilestone(
      principal.companyId,
      milestoneId,
      principal.userId,
      parsed.cancellationReason,
      undefined,
      parsed.expectedVersion,
    );
    if (!cancelled) throw new AppError('STALE_VERSION', 'Milestone modified concurrently.', 409);
    return cancelled;
  }

  async cancelTask(principal: AuthenticatedPrincipal, projectId: string, taskId: string, payload: unknown) {
    this.assertPermission(principal, 'project.task.manage');
    await this.assertProjectAccess(principal, projectId);
    await this.assertProjectWritableForAction(principal, projectId, 'task_update');
    const parsed = cancelExecutionEntitySchema.parse(payload);
    const existing = await this.repo.findTask(principal.companyId, taskId);
    if (!existing || existing.projectId !== projectId) {
      const err: any = new Error('Task not found.');
      err.statusCode = 404;
      throw err;
    }
    if (existing.status === 'completed' || existing.status === 'cancelled') {
      throw new AppError('INVALID_STATUS_TRANSITION', `Task in status "${existing.status}" cannot be cancelled.`, 409);
    }
    const cancelled = await this.repo.cancelTask(
      principal.companyId,
      taskId,
      principal.userId,
      parsed.cancellationReason,
      undefined,
      parsed.expectedVersion,
    );
    if (!cancelled) throw new AppError('STALE_VERSION', 'Task modified concurrently.', 409);
    return cancelled;
  }

  async cancelDelay(principal: AuthenticatedPrincipal, projectId: string, delayId: string, payload: unknown) {
    this.assertPermission(principal, 'project.delay.manage');
    await this.assertProjectAccess(principal, projectId);
    await this.assertProjectWritableForAction(principal, projectId, 'delay_report');
    const parsed = cancelExecutionEntitySchema.parse(payload);
    const existing = await this.repo.findDelay(principal.companyId, delayId);
    if (!existing || existing.projectId !== projectId) {
      const err: any = new Error('Delay record not found.');
      err.statusCode = 404;
      throw err;
    }
    if (existing.status === 'cancelled') {
      throw new AppError('INVALID_STATUS_TRANSITION', 'Delay record is already cancelled.', 409);
    }
    return this.repo.withTransaction(async (tx) => {
      if (existing.cascadeApplied && !existing.isReversed) {
        await this.repo.reverseDelayCascade(
          principal.companyId,
          projectId,
          delayId,
          `Cancelled delay: ${parsed.cancellationReason}`,
          principal.userId,
          tx,
          parsed.expectedVersion,
        );
      }
      const cancelled = await this.repo.cancelDelay(
        principal.companyId,
        delayId,
        principal.userId,
        parsed.cancellationReason,
        tx,
      );
      if (!cancelled) throw new AppError('STALE_VERSION', 'Delay modified concurrently.', 409);
      return cancelled;
    });
  }

  async cancelVariation(principal: AuthenticatedPrincipal, projectId: string, variationId: string, payload: unknown) {
    this.assertPermission(principal, 'project.variation.create');
    await this.assertProjectAccess(principal, projectId);
    await this.assertProjectWritableForAction(principal, projectId, 'variation_submit');
    const parsed = cancelExecutionEntitySchema.parse(payload);
    const existing = await this.repo.findVariation(principal.companyId, variationId);
    if (!existing || existing.projectId !== projectId) {
      const err: any = new Error('Variation record not found.');
      err.statusCode = 404;
      throw err;
    }
    if (
      existing.status === 'customer_approved' ||
      existing.status === 'revoked' ||
      existing.status === 'superseded' ||
      existing.status === 'cancelled'
    ) {
      throw new AppError(
        'INVALID_STATUS_TRANSITION',
        `Variation in status "${existing.status}" cannot be cancelled (use Revoke for approved variations).`,
        409,
      );
    }
    const cancelled = await this.repo.transitionVariationStatus(
      principal.companyId,
      variationId,
      {
        status: 'cancelled',
        cancelledAt: new Date(),
        cancelledBy: principal.userId,
        cancellationReason: parsed.cancellationReason,
      },
      undefined,
      parsed.expectedVersion,
    );
    if (!cancelled) throw new AppError('STALE_VERSION', 'Variation modified concurrently.', 409);
    return serializeVariationForPrincipal(cancelled, principal);
  }

  async cancelExpense(principal: AuthenticatedPrincipal, projectId: string, expenseId: string, payload: unknown) {
    this.assertPermission(principal, 'project.expense.manage');
    await this.assertProjectAccess(principal, projectId);
    await this.assertProjectWritableForAction(principal, projectId, 'expense_submit');
    const parsed = cancelExecutionEntitySchema.parse(payload);
    const existing = await this.repo.findExpense(principal.companyId, expenseId);
    if (!existing || existing.projectId !== projectId) {
      const err: any = new Error('Expense record not found.');
      err.statusCode = 404;
      throw err;
    }
    if (existing.status === 'reimbursed' || existing.status === 'cancelled') {
      throw new AppError('INVALID_STATUS_TRANSITION', `Expense in status "${existing.status}" cannot be cancelled.`, 409);
    }
    const cancelled = await this.repo.cancelExpense(
      principal.companyId,
      expenseId,
      principal.userId,
      parsed.cancellationReason,
      undefined,
      parsed.expectedVersion,
    );
    if (!cancelled) throw new AppError('STALE_VERSION', 'Expense modified concurrently.', 409);
    return cancelled;
  }
}
