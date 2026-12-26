import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, ne, sql } from 'drizzle-orm';
import { Decimal } from 'decimal.js';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { AppError } from '../../core/errors/appError.js';
import { addWorkingDays, loadActiveHolidayDatesSet } from '../../core/date/workingDays.js';
import {
  assertTaskProgressAllowedAndQualityGateMet,
  syncPackMilestoneAndPaymentsInTx,
} from './systemHooks.service.js';
import { createAuthRepository } from '../auth/auth.repository.js';
import { createNotificationRepository } from '../notifications/notification.repository.js';
import { recordAuditEvent } from '../platform/auditWriter.js';
import { getBusinessDayString } from '../platform/platform.businessDays.js';
import { acquireProjectBoqLock, boqScopeKey, getProjectBoqBalances } from '../inventory/boqBalance.service.js';
import { projectAccessCondition } from '../projects/project.repository.js';
import {
  brands,
  companyCommercialSettings,
  dailyProgressReports,
  dailyReportMaterialConsumption,
  dailyReportRevisions,
  dailyReportTaskProgress,
  documentCounters,
  dprStockReservations,
  itemBrandOfferings,
  items,
  materialIssueRequestLines,
  materialIssueRequests,
  procurementRequisitionLines,
  procurementRequisitions,
  projectCommercialBaselines,
  projectDelays,
  projectExpenses,
  projectMembers,
  projectMilestones,
  projectPaymentMilestones,
  projects,
  projectTasks,
  projectVariationLines,
  projectVariations,
  quotationRevisions,
  roles,
  stockBalances,
  stockLedgerEntries,
  stockLocations,
  stockReservations,
  units,
  userRoleAssignments,
  users,
  vendorBills,
  warehouses,
} from '../../infrastructure/database/schema/index.js';

function addDaysIso(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d! + days));
  return dt.toISOString().slice(0, 10);
}

export type TxOrDb = NodePgDatabase<Record<string, unknown>>;

export class ExecutionRepository {
  constructor(private readonly db: NodePgDatabase<Record<string, unknown>>) {}

  getDb() {
    return this.db;
  }

  async appendAuditEvent(
    data: {
      companyId: string;
      actorUserId: string;
      action: string;
      targetType: string;
      targetId: string;
      requestId: string;
      metadata: Record<string, unknown>;
    },
    executor: TxOrDb = this.db,
  ) {
    await recordAuditEvent(executor, data);
  }

  async withTransaction<T>(callback: (tx: TxOrDb) => Promise<T>): Promise<T> {
    return this.db.transaction(async (tx) => callback(tx as TxOrDb));
  }

  async allocateDocumentNumber(
    companyId: string,
    documentType: string,
    prefix: string,
    executor: TxOrDb = this.db,
  ): Promise<string> {
    const year = new Date().getFullYear();
    const periodKey = `${year}`;
    const now = new Date();

    const [counter] = await executor
      .insert(documentCounters)
      .values({ companyId, documentType, periodKey, nextValue: 2, updatedAt: now })
      .onConflictDoUpdate({
        target: [documentCounters.companyId, documentCounters.documentType, documentCounters.periodKey],
        set: { nextValue: sql`${documentCounters.nextValue} + 1`, updatedAt: now },
      })
      .returning({ allocated: sql<number>`${documentCounters.nextValue} - 1` });

    if (!counter) {
      throw new Error(`Failed to allocate document number for ${documentType}`);
    }

    const seq = String(counter.allocated).padStart(5, '0');
    return `${prefix}-${year}-${seq}`;
  }

  async checkProjectAccess(companyId: string, userId: string, projectId: string): Promise<boolean> {
    const [row] = await this.db
      .select({ id: projects.id })
      .from(projects)
      .where(
        and(
          eq(projects.companyId, companyId),
          eq(projects.id, projectId),
          projectAccessCondition(companyId, userId),
        ),
      )
      .limit(1);

    return Boolean(row);
  }

  async getProject(companyId: string, projectId: string) {
    const [row] = await this.db
      .select({
        id: projects.id,
        projectNumber: projects.projectNumber,
        title: projects.title,
        status: projects.status,
        startDate: projects.startDate,
        targetCompletionDate: projects.targetCompletionDate,
        rowVersion: projects.rowVersion,
      })
      .from(projects)
      .where(and(eq(projects.companyId, companyId), eq(projects.id, projectId)))
      .limit(1);

    return row ?? null;
  }

  // --- Milestones ---

  async listMilestones(companyId: string, projectId: string) {
    return this.db
      .select()
      .from(projectMilestones)
      .where(and(eq(projectMilestones.companyId, companyId), eq(projectMilestones.projectId, projectId)))
      .orderBy(asc(projectMilestones.orderIndex), asc(projectMilestones.targetDate));
  }

  async findMilestone(companyId: string, milestoneId: string) {
    const [row] = await this.db
      .select()
      .from(projectMilestones)
      .where(and(eq(projectMilestones.companyId, companyId), eq(projectMilestones.id, milestoneId)))
      .limit(1);
    return row ?? null;
  }

  async createMilestone(
    data: {
      companyId: string;
      projectId: string;
      milestoneNumber: string;
      name: string;
      description?: string | null;
      targetDate: string;
      billingPercentage: string;
      billingStatus?: string;
      billingReadyAt?: Date | null;
      orderIndex: number;
    },
    executor: TxOrDb = this.db,
  ) {
    const [row] = await executor
      .insert(projectMilestones)
      .values(data)
      .returning();
    return row!;
  }

  async updateMilestone(
    companyId: string,
    milestoneId: string,
    data: Partial<{
      name: string;
      description: string | null;
      targetDate: string;
      actualDate: string | null;
      status: string;
      billingPercentage: string;
      billingStatus: string;
      billingReadyAt: Date | null;
      orderIndex: number;
    }>,
    executor: TxOrDb = this.db,
    expectedVersion?: number,
  ) {
    const [row] = await executor
      .update(projectMilestones)
      .set({
        ...data,
        updatedAt: new Date(),
        rowVersion: sql`${projectMilestones.rowVersion} + 1`,
      })
      .where(
        and(
          eq(projectMilestones.companyId, companyId),
          eq(projectMilestones.id, milestoneId),
          ...(expectedVersion !== undefined ? [eq(projectMilestones.rowVersion, expectedVersion)] : []),
        ),
      )
      .returning();
    return row ?? null;
  }

  async reorderMilestones(
    companyId: string,
    projectId: string,
    orderedIds: string[],
    executor: TxOrDb = this.db,
  ) {
    const existing = await executor
      .select({ id: projectMilestones.id, orderIndex: projectMilestones.orderIndex })
      .from(projectMilestones)
      .where(and(eq(projectMilestones.companyId, companyId), eq(projectMilestones.projectId, projectId)))
      .orderBy(asc(projectMilestones.orderIndex))
      .for('update');

    const existingIds = new Set(existing.map((m) => m.id));
    if (
      orderedIds.length !== existingIds.size ||
      new Set(orderedIds).size !== orderedIds.length ||
      orderedIds.some((id) => !existingIds.has(id))
    ) {
      throw new AppError(
        'VALIDATION_ERROR',
        'orderedIds must include every project milestone exactly once without duplicates.',
        422,
      );
    }

    // Two-phase update avoids unique (project_id, order_index) collision while swapping
    for (let i = 0; i < orderedIds.length; i++) {
      await executor
        .update(projectMilestones)
        .set({ orderIndex: -(i + 1) })
        .where(and(eq(projectMilestones.companyId, companyId), eq(projectMilestones.id, orderedIds[i]!)));
    }
    const now = new Date();
    for (let i = 0; i < orderedIds.length; i++) {
      await executor
        .update(projectMilestones)
        .set({
          orderIndex: i + 1,
          updatedAt: now,
          rowVersion: sql`${projectMilestones.rowVersion} + 1`,
        })
        .where(and(eq(projectMilestones.companyId, companyId), eq(projectMilestones.id, orderedIds[i]!)));
    }

    return executor
      .select()
      .from(projectMilestones)
      .where(and(eq(projectMilestones.companyId, companyId), eq(projectMilestones.projectId, projectId)))
      .orderBy(asc(projectMilestones.orderIndex), asc(projectMilestones.targetDate));
  }

  async listMilestoneTasksForCompletionCheck(companyId: string, milestoneId: string, executor: TxOrDb = this.db) {
    return executor
      .select({
        id: projectTasks.id,
        status: projectTasks.status,
        assignedUserId: projectTasks.assignedUserId,
      })
      .from(projectTasks)
      .where(and(eq(projectTasks.companyId, companyId), eq(projectTasks.milestoneId, milestoneId)));
  }

  async syncMilestoneBillingReadiness(
    companyId: string,
    projectId: string,
    milestoneId: string,
    actorUserId: string,
    executor: TxOrDb = this.db,
  ) {
    const milestone = await this.findMilestone(companyId, milestoneId);
    if (!milestone || milestone.projectId !== projectId) return null;

    const tasks = await executor
      .select({ id: projectTasks.id, status: projectTasks.status })
      .from(projectTasks)
      .where(and(eq(projectTasks.companyId, companyId), eq(projectTasks.milestoneId, milestoneId)));

    if (tasks.length === 0 || !tasks.every((t) => t.status === 'completed')) {
      return milestone;
    }

    const now = new Date();
    const todayIso = now.toISOString().slice(0, 10);
    const hasBilling = new Decimal(milestone.billingPercentage).gt(0);
    const nextBillingStatus =
      milestone.billingStatus === 'invoiced'
        ? 'invoiced'
        : hasBilling
          ? 'ready_for_invoicing'
          : milestone.billingStatus;

    const needsUpdate =
      milestone.status !== 'completed' || milestone.billingStatus !== nextBillingStatus;

    if (!needsUpdate) return milestone;

    const updated = await this.updateMilestone(
      companyId,
      milestoneId,
      {
        status: 'completed',
        actualDate: milestone.actualDate ?? todayIso,
        billingStatus: nextBillingStatus,
        billingReadyAt:
          nextBillingStatus === 'ready_for_invoicing'
            ? (milestone.billingReadyAt ?? now)
            : milestone.billingReadyAt,
      },
      executor,
    );

    if (nextBillingStatus === 'ready_for_invoicing' && milestone.billingStatus !== 'ready_for_invoicing') {
      const recipients = await this.listProjectNotificationRecipients(
        companyId,
        projectId,
        ['project_manager'],
        true,
        executor,
      );
      if (recipients.length > 0) {
        await createNotificationRepository(executor as never).createMany(
          recipients.map((recipientUserId) => ({
            companyId,
            recipientUserId,
            type: 'execution.milestone_billing_ready',
            severity: 'info' as const,
            title: 'Milestone ready for invoicing',
            message: `${milestone.milestoneNumber} (${milestone.name}) reached 100% completion and is ready for invoicing (${milestone.billingPercentage}%).`,
            link: `/projects/${projectId}?tab=tasks`,
            targetType: 'project_milestone',
            targetId: milestoneId,
            dedupKey: `milestone-billing-ready:${milestoneId}`,
          })),
        );
      }
      await createAuthRepository(executor as never).appendAuditEvent({
        companyId,
        actorUserId,
        action: 'execution.milestone_ready_for_invoicing',
        targetType: 'project_milestone',
        targetId: milestoneId,
        requestId: `ms-bill-${milestoneId}`,
        metadata: {
          projectId,
          milestoneNumber: milestone.milestoneNumber,
          billingPercentage: milestone.billingPercentage,
        },
      });
    }

    await syncPackMilestoneAndPaymentsInTx(executor as never, {
      companyId,
      projectId,
      milestoneId,
      actorUserId,
      requestId: `ms-sync-${milestoneId}`,
    });

    return updated;
  }

  async listProjectNotificationRecipients(
    companyId: string,
    projectId: string,
    memberRoles: string[] = ['project_manager'],
    includeManagement = true,
    executor: TxOrDb = this.db,
  ): Promise<string[]> {
    const memberRows = await executor
      .select({ userId: projectMembers.userId, role: projectMembers.role })
      .from(projectMembers)
      .where(and(eq(projectMembers.companyId, companyId), eq(projectMembers.projectId, projectId)));
    const ids = new Set<string>(
      memberRows.filter((m) => memberRoles.includes(m.role)).map((m) => m.userId),
    );
    if (includeManagement) {
      const mgmtRows = await executor
        .select({ userId: userRoleAssignments.userId })
        .from(userRoleAssignments)
        .innerJoin(roles, eq(roles.id, userRoleAssignments.roleId))
        .where(
          and(
            eq(userRoleAssignments.companyId, companyId),
            inArray(roles.code, ['management', 'system_admin']),
          ),
        );
      for (const row of mgmtRows) ids.add(row.userId);
    }
    return Array.from(ids);
  }

  // --- Tasks ---

  async listTasks(
    companyId: string,
    projectId: string,
    filters?: { milestoneId?: string; assignedUserId?: string; status?: string },
  ) {
    const conditions = [
      eq(projectTasks.companyId, companyId),
      eq(projectTasks.projectId, projectId),
    ];
    if (filters?.milestoneId) conditions.push(eq(projectTasks.milestoneId, filters.milestoneId));
    if (filters?.assignedUserId) conditions.push(eq(projectTasks.assignedUserId, filters.assignedUserId));
    if (filters?.status) conditions.push(eq(projectTasks.status, filters.status));

    const rows = await this.db
      .select({
        id: projectTasks.id,
        projectId: projectTasks.projectId,
        milestoneId: projectTasks.milestoneId,
        milestoneNumber: projectMilestones.milestoneNumber,
        milestoneName: projectMilestones.name,
        dependsOnTaskId: projectTasks.dependsOnTaskId,
        taskNumber: projectTasks.taskNumber,
        title: projectTasks.title,
        description: projectTasks.description,
        assignedUserId: projectTasks.assignedUserId,
        assignedUserName: users.name,
        plannedStartDate: projectTasks.plannedStartDate,
        plannedEndDate: projectTasks.plannedEndDate,
        actualStartDate: projectTasks.actualStartDate,
        actualEndDate: projectTasks.actualEndDate,
        status: projectTasks.status,
        progressPercentage: projectTasks.progressPercentage,
        weightage: projectTasks.weightage,
        plannedQuantity: projectTasks.plannedQuantity,
        actualQuantity: projectTasks.actualQuantity,
        unitSymbol: projectTasks.unitSymbol,
        blockedReason: projectTasks.blockedReason,
        rowVersion: projectTasks.rowVersion,
        createdAt: projectTasks.createdAt,
        updatedAt: projectTasks.updatedAt,
      })
      .from(projectTasks)
      .leftJoin(projectMilestones, eq(projectMilestones.id, projectTasks.milestoneId))
      .leftJoin(users, eq(users.id, projectTasks.assignedUserId))
      .where(and(...conditions))
      .orderBy(asc(projectTasks.plannedStartDate), asc(projectTasks.taskNumber));

    const dependencyIds = [
      ...new Set(rows.map((r) => r.dependsOnTaskId).filter((id): id is string => Boolean(id))),
    ];
    const predecessorMap = new Map<string, { taskNumber: string; title: string }>();
    for (const r of rows) {
      predecessorMap.set(r.id, { taskNumber: r.taskNumber, title: r.title });
    }
    const missingPredecessors = dependencyIds.filter((id) => !predecessorMap.has(id));
    if (missingPredecessors.length > 0) {
      const extraRows = await this.db
        .select({
          id: projectTasks.id,
          taskNumber: projectTasks.taskNumber,
          title: projectTasks.title,
        })
        .from(projectTasks)
        .where(
          and(
            eq(projectTasks.companyId, companyId),
            eq(projectTasks.projectId, projectId),
            inArray(projectTasks.id, missingPredecessors),
          ),
        );
      for (const extra of extraRows) {
        predecessorMap.set(extra.id, { taskNumber: extra.taskNumber, title: extra.title });
      }
    }

    return rows.map((row) => {
      const predecessor = row.dependsOnTaskId
        ? predecessorMap.get(row.dependsOnTaskId) ?? null
        : null;
      return {
        ...row,
        milestoneCode: row.milestoneNumber ?? null,
        dependsOnTaskNumber: predecessor?.taskNumber ?? null,
        dependsOnTaskTitle: predecessor?.title ?? null,
      };
    });
  }

  async findTask(companyId: string, taskId: string) {
    const [row] = await this.db
      .select({
        id: projectTasks.id,
        projectId: projectTasks.projectId,
        milestoneId: projectTasks.milestoneId,
        milestoneNumber: projectMilestones.milestoneNumber,
        milestoneName: projectMilestones.name,
        dependsOnTaskId: projectTasks.dependsOnTaskId,
        taskNumber: projectTasks.taskNumber,
        title: projectTasks.title,
        description: projectTasks.description,
        assignedUserId: projectTasks.assignedUserId,
        assignedUserName: users.name,
        plannedStartDate: projectTasks.plannedStartDate,
        plannedEndDate: projectTasks.plannedEndDate,
        actualStartDate: projectTasks.actualStartDate,
        actualEndDate: projectTasks.actualEndDate,
        status: projectTasks.status,
        progressPercentage: projectTasks.progressPercentage,
        weightage: projectTasks.weightage,
        plannedQuantity: projectTasks.plannedQuantity,
        actualQuantity: projectTasks.actualQuantity,
        unitSymbol: projectTasks.unitSymbol,
        blockedReason: projectTasks.blockedReason,
        rowVersion: projectTasks.rowVersion,
        createdAt: projectTasks.createdAt,
        updatedAt: projectTasks.updatedAt,
      })
      .from(projectTasks)
      .leftJoin(projectMilestones, eq(projectMilestones.id, projectTasks.milestoneId))
      .leftJoin(users, eq(users.id, projectTasks.assignedUserId))
      .where(and(eq(projectTasks.companyId, companyId), eq(projectTasks.id, taskId)))
      .limit(1);

    if (!row) return null;
    let predecessor: { taskNumber: string; title: string } | null = null;
    if (row.dependsOnTaskId) {
      const [dep] = await this.db
        .select({ taskNumber: projectTasks.taskNumber, title: projectTasks.title })
        .from(projectTasks)
        .where(and(eq(projectTasks.companyId, companyId), eq(projectTasks.id, row.dependsOnTaskId)))
        .limit(1);
      predecessor = dep ?? null;
    }
    return {
      ...row,
      milestoneCode: row.milestoneNumber ?? null,
      dependsOnTaskNumber: predecessor?.taskNumber ?? null,
      dependsOnTaskTitle: predecessor?.title ?? null,
    };
  }

  async createTask(
    data: {
      companyId: string;
      projectId: string;
      milestoneId?: string | null;
      dependsOnTaskId?: string | null;
      taskNumber: string;
      title: string;
      description?: string | null;
      assignedUserId?: string | null;
      plannedStartDate: string;
      plannedEndDate: string;
      weightage: string;
      plannedQuantity?: string | null;
      unitSymbol?: string | null;
      projectStructureId?: string | null;
      projectFloorId?: string | null;
    },
    executor: TxOrDb = this.db,
  ) {
    const [row] = await executor
      .insert(projectTasks)
      .values(data)
      .returning();
    return row!;
  }

  async updateTask(
    companyId: string,
    taskId: string,
    data: Partial<{
      milestoneId: string | null;
      dependsOnTaskId: string | null;
      title: string;
      description: string | null;
      assignedUserId: string | null;
      plannedStartDate: string;
      plannedEndDate: string;
      actualStartDate: string | null;
      actualEndDate: string | null;
      status: string;
      progressPercentage: number;
      weightage: string;
      plannedQuantity: string | null;
      actualQuantity: string;
      unitSymbol: string | null;
      blockedReason: string | null;
    }>,
    executor: TxOrDb = this.db,
    expectedVersion?: number,
  ) {
    const [row] = await executor
      .update(projectTasks)
      .set({
        ...data,
        updatedAt: new Date(),
        rowVersion: sql`${projectTasks.rowVersion} + 1`,
      })
      .where(
        and(
          eq(projectTasks.companyId, companyId),
          eq(projectTasks.id, taskId),
          ...(expectedVersion !== undefined ? [eq(projectTasks.rowVersion, expectedVersion)] : []),
        ),
      )
      .returning();
    return row ?? null;
  }

  async getOverallProgress(companyId: string, projectId: string) {
    const [milestones, tasks] = await Promise.all([
      this.db
        .select({
          id: projectMilestones.id,
          progressWeight: projectMilestones.progressWeight,
          status: projectMilestones.status,
        })
        .from(projectMilestones)
        .where(
          and(
            eq(projectMilestones.companyId, companyId),
            eq(projectMilestones.projectId, projectId),
            ne(projectMilestones.status, 'cancelled'),
          ),
        ),
      this.db
        .select({
          milestoneId: projectTasks.milestoneId,
          progress: projectTasks.progressPercentage,
          weight: projectTasks.weightage,
        })
        .from(projectTasks)
        .where(
          and(
            eq(projectTasks.companyId, companyId),
            eq(projectTasks.projectId, projectId),
            ne(projectTasks.status, 'cancelled'),
          ),
        ),
    ]);

    const packMilestones = milestones.filter((m) => Number(m.progressWeight) > 0);
    const totalPackWeight = packMilestones.reduce(
      (sum, m) => sum.plus(new Decimal(m.progressWeight)),
      new Decimal(0),
    );

    if (totalPackWeight.gt(0)) {
      let weightedSum = new Decimal(0);
      for (const ms of packMilestones) {
        const msTasks = tasks.filter((t) => t.milestoneId === ms.id);
        let msProgress = new Decimal(ms.status === 'completed' ? 100 : 0);
        if (msTasks.length > 0) {
          const msTaskWeightSum = msTasks.reduce(
            (sum, t) => sum.plus(new Decimal(t.weight)),
            new Decimal(0),
          );
          if (msTaskWeightSum.gt(0)) {
            const msWeighted = msTasks.reduce(
              (sum, t) => sum.plus(new Decimal(t.progress).mul(new Decimal(t.weight))),
              new Decimal(0),
            );
            msProgress = msWeighted.div(msTaskWeightSum);
          }
        }
        weightedSum = weightedSum.plus(msProgress.mul(new Decimal(ms.progressWeight)));
      }
      return weightedSum.div(totalPackWeight).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toNumber();
    }

    if (tasks.length === 0) return 0;

    let totalWeightedProgress = 0;
    let totalWeight = 0;
    for (const t of tasks) {
      const weight = Number(t.weight);
      totalWeightedProgress += t.progress * weight;
      totalWeight += weight;
    }

    if (totalWeight === 0) return 0;
    return Math.round((totalWeightedProgress / totalWeight) * 100) / 100;
  }

  // --- Daily Progress Reports ---

  async listDailyReports(companyId: string, projectId: string, limit = 50, offset = 0) {
    return this.db
      .select({
        id: dailyProgressReports.id,
        projectId: dailyProgressReports.projectId,
        reportNumber: dailyProgressReports.reportNumber,
        reportDate: dailyProgressReports.reportDate,
        workAreaOrShift: dailyProgressReports.workAreaOrShift,
        status: dailyProgressReports.status,
        currentRevisionNumber: dailyProgressReports.currentRevisionNumber,
        siteEngineerUserId: dailyProgressReports.siteEngineerUserId,
        siteEngineerName: users.name,
        submittedAt: dailyProgressReports.submittedAt,
        reviewedAt: dailyProgressReports.reviewedAt,
        reviewNotes: dailyProgressReports.reviewNotes,
        rowVersion: dailyProgressReports.rowVersion,
        createdAt: dailyProgressReports.createdAt,
      })
      .from(dailyProgressReports)
      .innerJoin(users, eq(users.id, dailyProgressReports.siteEngineerUserId))
      .where(and(eq(dailyProgressReports.companyId, companyId), eq(dailyProgressReports.projectId, projectId)))
      .orderBy(desc(dailyProgressReports.reportDate), desc(dailyProgressReports.createdAt))
      .limit(limit)
      .offset(offset);
  }

  async findDailyReportByDate(
    companyId: string,
    projectId: string,
    reportDate: string,
    workAreaOrShift = 'general',
  ) {
    const [row] = await this.db
      .select()
      .from(dailyProgressReports)
      .where(
        and(
          eq(dailyProgressReports.companyId, companyId),
          eq(dailyProgressReports.projectId, projectId),
          eq(dailyProgressReports.reportDate, reportDate),
          eq(dailyProgressReports.workAreaOrShift, workAreaOrShift),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  async findDailyReport(companyId: string, reportId: string) {
    const [report] = await this.db
      .select({
        id: dailyProgressReports.id,
        projectId: dailyProgressReports.projectId,
        reportNumber: dailyProgressReports.reportNumber,
        reportDate: dailyProgressReports.reportDate,
        workAreaOrShift: dailyProgressReports.workAreaOrShift,
        status: dailyProgressReports.status,
        currentRevisionNumber: dailyProgressReports.currentRevisionNumber,
        siteEngineerUserId: dailyProgressReports.siteEngineerUserId,
        siteEngineerName: users.name,
        submittedAt: dailyProgressReports.submittedAt,
        reviewedAt: dailyProgressReports.reviewedAt,
        reviewedByUserId: dailyProgressReports.reviewedByUserId,
        reviewNotes: dailyProgressReports.reviewNotes,
        rowVersion: dailyProgressReports.rowVersion,
        createdAt: dailyProgressReports.createdAt,
      })
      .from(dailyProgressReports)
      .innerJoin(users, eq(users.id, dailyProgressReports.siteEngineerUserId))
      .where(and(eq(dailyProgressReports.companyId, companyId), eq(dailyProgressReports.id, reportId)))
      .limit(1);

    if (!report) return null;

    const revisions = await this.db
      .select({
        id: dailyReportRevisions.id,
        revisionNumber: dailyReportRevisions.revisionNumber,
        weatherCondition: dailyReportRevisions.weatherCondition,
        workSummary: dailyReportRevisions.workSummary,
        obstaclesEncountered: dailyReportRevisions.obstaclesEncountered,
        correctiveActions: dailyReportRevisions.correctiveActions,
        generalNotes: dailyReportRevisions.generalNotes,
        manpowerCount: dailyReportRevisions.manpowerCount,
        manpowerDetails: dailyReportRevisions.manpowerDetails,
        equipmentDetails: dailyReportRevisions.equipmentDetails,
        sitePhotos: dailyReportRevisions.sitePhotos,
        submittedAt: dailyReportRevisions.submittedAt,
        submittedByUserId: dailyReportRevisions.submittedByUserId,
        submittedByName: users.name,
      })
      .from(dailyReportRevisions)
      .innerJoin(users, eq(users.id, dailyReportRevisions.submittedByUserId))
      .where(
        and(
          eq(dailyReportRevisions.companyId, companyId),
          eq(dailyReportRevisions.dailyReportId, reportId),
        ),
      )
      .orderBy(desc(dailyReportRevisions.revisionNumber));

    const latestRevision = revisions[0];
    let taskProgress: Array<{
      taskId: string;
      taskNumber: string;
      taskTitle: string;
      workCompletedToday: string;
      progressPercentage: number;
      quantityCompletedToday: string;
      unitSymbol: string | null;
      notes: string | null;
    }> = [];
    let materialConsumption: Array<{
      id: string;
      itemId: string;
      itemCode: string;
      itemName: string;
      brandOfferingId: string | null;
      brandName: string | null;
      quantityConsumed: string;
      notes: string | null;
      stockLedgerEntryId: string | null;
      isReversed: boolean;
      uniqueConsumptionKey: string;
    }> = [];

    if (latestRevision) {
      taskProgress = await this.db
        .select({
          taskId: dailyReportTaskProgress.taskId,
          taskNumber: projectTasks.taskNumber,
          taskTitle: projectTasks.title,
          workCompletedToday: dailyReportTaskProgress.workCompletedToday,
          progressPercentage: dailyReportTaskProgress.progressPercentage,
          quantityCompletedToday: dailyReportTaskProgress.quantityCompletedToday,
          unitSymbol: dailyReportTaskProgress.unitSymbol,
          notes: dailyReportTaskProgress.notes,
        })
        .from(dailyReportTaskProgress)
        .innerJoin(projectTasks, eq(projectTasks.id, dailyReportTaskProgress.taskId))
        .where(
          and(
            eq(dailyReportTaskProgress.companyId, companyId),
            eq(dailyReportTaskProgress.dailyReportRevisionId, latestRevision.id),
          ),
        );

      materialConsumption = await this.db
        .select({
          id: dailyReportMaterialConsumption.id,
          itemId: dailyReportMaterialConsumption.itemId,
          itemCode: items.code,
          itemName: items.name,
          brandOfferingId: dailyReportMaterialConsumption.brandOfferingId,
          brandName: brands.name,
          quantityConsumed: dailyReportMaterialConsumption.quantityConsumed,
          notes: dailyReportMaterialConsumption.notes,
          stockLedgerEntryId: dailyReportMaterialConsumption.stockLedgerEntryId,
          isReversed: dailyReportMaterialConsumption.isReversed,
          uniqueConsumptionKey: dailyReportMaterialConsumption.uniqueConsumptionKey,
        })
        .from(dailyReportMaterialConsumption)
        .innerJoin(items, eq(items.id, dailyReportMaterialConsumption.itemId))
        .leftJoin(itemBrandOfferings, eq(itemBrandOfferings.id, dailyReportMaterialConsumption.brandOfferingId))
        .leftJoin(brands, eq(brands.id, itemBrandOfferings.brandId))
        .where(
          and(
            eq(dailyReportMaterialConsumption.companyId, companyId),
            eq(dailyReportMaterialConsumption.dailyReportRevisionId, latestRevision.id),
          ),
        );
    }

    return {
      report,
      revisions,
      latestRevision: latestRevision ?? null,
      taskProgress,
      materialConsumption,
    };
  }

  async createDailyReport(
    reportData: {
      companyId: string;
      projectId: string;
      reportNumber: string;
      reportDate: string;
      workAreaOrShift?: string;
      projectStructureId?: string | null;
      projectFloorId?: string | null;
      siteEngineerUserId: string;
      status: string;
      submittedAt?: Date | null;
    },
    revisionData: {
      weatherCondition: string;
      workSummary: string;
      obstaclesEncountered?: string | null;
      correctiveActions?: string | null;
      generalNotes?: string | null;
      manpowerCount: number;
      manpowerDetails: unknown[];
      equipmentDetails: unknown[];
      sitePhotos: unknown[];
      submittedByUserId: string;
    },
    taskProgressData: Array<{
      taskId: string;
      workCompletedToday: string;
      progressPercentage: number;
      quantityCompletedToday: string;
      unitSymbol?: string | null;
      notes?: string | null;
    }>,
    materialData: Array<{
      itemId: string;
      brandOfferingId?: string | null;
      quantityConsumed: string;
      notes?: string | null;
    }>,
    executor: TxOrDb = this.db,
  ) {
    const [report] = await executor
      .insert(dailyProgressReports)
      .values({
        ...reportData,
        currentRevisionNumber: 1,
      })
      .returning();

    const [revision] = await executor
      .insert(dailyReportRevisions)
      .values({
        companyId: reportData.companyId,
        dailyReportId: report!.id,
        revisionNumber: 1,
        ...revisionData,
      })
      .returning();

    if (taskProgressData.length > 0) {
      await executor.insert(dailyReportTaskProgress).values(
        taskProgressData.map((tp) => ({
          companyId: reportData.companyId,
          dailyReportRevisionId: revision!.id,
          taskId: tp.taskId,
          workCompletedToday: tp.workCompletedToday,
          progressPercentage: tp.progressPercentage,
          quantityCompletedToday: tp.quantityCompletedToday,
          unitSymbol: tp.unitSymbol ?? null,
          notes: tp.notes ?? null,
        })),
      );
    }

    if (materialData.length > 0) {
      await executor.insert(dailyReportMaterialConsumption).values(
        materialData.map((m) => ({
          companyId: reportData.companyId,
          dailyReportRevisionId: revision!.id,
          projectId: reportData.projectId,
          itemId: m.itemId,
          brandOfferingId: m.brandOfferingId ?? null,
          quantityConsumed: m.quantityConsumed,
          notes: m.notes ?? null,
          uniqueConsumptionKey: `${reportData.projectId}-${revision!.id}-${m.itemId}-${m.brandOfferingId ?? 'unbranded'}`,
        })),
      );
    }

    return { ...report!, latestRevisionId: revision!.id };
  }

  async addDailyReportRevision(
    reportId: string,
    companyId: string,
    projectId: string,
    newRevisionNumber: number,
    revisionData: {
      weatherCondition: string;
      workSummary: string;
      obstaclesEncountered?: string | null;
      correctiveActions?: string | null;
      generalNotes?: string | null;
      manpowerCount: number;
      manpowerDetails: unknown[];
      equipmentDetails: unknown[];
      sitePhotos: unknown[];
      submittedByUserId: string;
    },
    taskProgressData: Array<{
      taskId: string;
      workCompletedToday: string;
      progressPercentage: number;
      quantityCompletedToday: string;
      unitSymbol?: string | null;
      notes?: string | null;
    }>,
    materialData: Array<{
      itemId: string;
      brandOfferingId?: string | null;
      quantityConsumed: string;
      notes?: string | null;
    }>,
    executor: TxOrDb = this.db,
  ) {
    const [report] = await executor
      .update(dailyProgressReports)
      .set({
        currentRevisionNumber: newRevisionNumber,
        status: 'submitted',
        submittedAt: new Date(),
        reviewedAt: null,
        reviewedByUserId: null,
        reviewNotes: null,
        updatedAt: new Date(),
        rowVersion: sql`${dailyProgressReports.rowVersion} + 1`,
      })
      .where(and(eq(dailyProgressReports.companyId, companyId), eq(dailyProgressReports.id, reportId)))
      .returning();

    const [revision] = await executor
      .insert(dailyReportRevisions)
      .values({
        companyId,
        dailyReportId: reportId,
        revisionNumber: newRevisionNumber,
        ...revisionData,
      })
      .returning();

    if (taskProgressData.length > 0) {
      await executor.insert(dailyReportTaskProgress).values(
        taskProgressData.map((tp) => ({
          companyId,
          dailyReportRevisionId: revision!.id,
          taskId: tp.taskId,
          workCompletedToday: tp.workCompletedToday,
          progressPercentage: tp.progressPercentage,
          quantityCompletedToday: tp.quantityCompletedToday,
          unitSymbol: tp.unitSymbol ?? null,
          notes: tp.notes ?? null,
        })),
      );
    }

    if (materialData.length > 0) {
      await executor.insert(dailyReportMaterialConsumption).values(
        materialData.map((m) => ({
          companyId,
          dailyReportRevisionId: revision!.id,
          projectId,
          itemId: m.itemId,
          brandOfferingId: m.brandOfferingId ?? null,
          quantityConsumed: m.quantityConsumed,
          notes: m.notes ?? null,
          uniqueConsumptionKey: `${projectId}-${revision!.id}-${m.itemId}-${m.brandOfferingId ?? 'unbranded'}`,
        })),
      );
    }

    return { ...report!, latestRevisionId: revision!.id };
  }

  async reserveDprSiteStock(
    companyId: string,
    projectId: string,
    dailyReportId: string,
    revisionId: string,
    reportNumber: string,
    materialData: Array<{
      itemId: string;
      brandOfferingId?: string | null;
      quantityConsumed: string;
    }>,
    executor: TxOrDb,
  ) {
    // Release any prior active reservations on this DPR (e.g., revising a returned report)
    await executor
      .update(dprStockReservations)
      .set({ status: 'released', releasedAt: new Date(), updatedAt: new Date() })
      .where(
        and(
          eq(dprStockReservations.companyId, companyId),
          eq(dprStockReservations.dailyReportId, dailyReportId),
          eq(dprStockReservations.status, 'active'),
        ),
      );

    if (materialData.length === 0) return;

    const siteLocations = await executor
      .select({ id: stockLocations.id })
      .from(stockLocations)
      .where(
        and(
          eq(stockLocations.companyId, companyId),
          eq(stockLocations.projectId, projectId),
          eq(stockLocations.locationType, 'site'),
        ),
      );
    if (siteLocations.length === 0) {
      throw new AppError(
        'INSUFFICIENT_SITE_STOCK',
        `Insufficient verified site stock for ${reportNumber}. Verify pending Delivery Challans on the Materials tab first.`,
        422,
      );
    }

    const siteLocationIds = siteLocations.map((l) => l.id);
    const itemIds = Array.from(new Set(materialData.map((m) => m.itemId)));
    const lockedBalances = await executor
      .select()
      .from(stockBalances)
      .where(
        and(
          eq(stockBalances.companyId, companyId),
          inArray(stockBalances.locationId, siteLocationIds),
          inArray(stockBalances.itemId, itemIds),
        ),
      )
      .orderBy(asc(stockBalances.warehouseId), asc(stockBalances.locationId), asc(stockBalances.itemId))
      .for('update');

    const activeReservations = await executor
      .select({
        itemId: dprStockReservations.itemId,
        brandOfferingId: dprStockReservations.brandOfferingId,
        quantity: dprStockReservations.quantity,
      })
      .from(dprStockReservations)
      .where(
        and(
          eq(dprStockReservations.companyId, companyId),
          eq(dprStockReservations.projectId, projectId),
          eq(dprStockReservations.status, 'active'),
          inArray(dprStockReservations.itemId, itemIds),
        ),
      );

    const keyOf = (itemId: string, brandOfferingId: string | null | undefined) =>
      `${itemId}::${brandOfferingId ?? 'unbranded'}`;

    const reservedByKey = new Map<string, Decimal>();
    for (const r of activeReservations) {
      const k = keyOf(r.itemId, r.brandOfferingId);
      reservedByKey.set(k, (reservedByKey.get(k) ?? new Decimal(0)).plus(r.quantity));
    }

    const requestedByKey = new Map<string, { itemId: string; brandOfferingId: string | null; qty: Decimal }>();
    for (const m of materialData) {
      const k = keyOf(m.itemId, m.brandOfferingId);
      const prev = requestedByKey.get(k);
      if (prev) {
        prev.qty = prev.qty.plus(m.quantityConsumed);
      } else {
        requestedByKey.set(k, {
          itemId: m.itemId,
          brandOfferingId: m.brandOfferingId ?? null,
          qty: new Decimal(m.quantityConsumed),
        });
      }
    }

    for (const reqLine of requestedByKey.values()) {
      const matchingBalances = lockedBalances.filter((b) => {
        if (b.itemId !== reqLine.itemId) return false;
        if (reqLine.brandOfferingId) return b.brandOfferingId === reqLine.brandOfferingId;
        return b.brandOfferingId === null || lockedBalances.filter((x) => x.itemId === reqLine.itemId).length === 1;
      });
      const onHand = matchingBalances.reduce((s, b) => s.plus(b.quantityOnHand), new Decimal(0));
      const reservedElsewhere = reqLine.brandOfferingId
        ? (reservedByKey.get(keyOf(reqLine.itemId, reqLine.brandOfferingId)) ?? new Decimal(0))
        : Array.from(reservedByKey.entries())
            .filter(([k]) => k.startsWith(`${reqLine.itemId}::`))
            .reduce((s, [, v]) => s.plus(v), new Decimal(0));
      const available = onHand.minus(reservedElsewhere);
      if (available.lt(reqLine.qty)) {
        throw new AppError(
          'INSUFFICIENT_SITE_STOCK',
          `Insufficient returnable/unreserved site stock to submit ${reportNumber}: required ${reqLine.qty.toFixed(4)}, available ${Decimal.max(0, available).toFixed(4)}.`,
          422,
        );
      }
    }

    await executor.insert(dprStockReservations).values(
      Array.from(requestedByKey.values()).map((r) => ({
        companyId,
        projectId,
        dailyReportId,
        dailyReportRevisionId: revisionId,
        itemId: r.itemId,
        brandOfferingId: r.brandOfferingId,
        quantity: r.qty.toFixed(4),
        status: 'active' as const,
      })),
    );
  }

  async consumeDprStockReservations(
    companyId: string,
    dailyReportId: string,
    revisionId: string,
    executor: TxOrDb,
  ) {
    const now = new Date();
    await executor
      .update(dprStockReservations)
      .set({ status: 'consumed', consumedAt: now, updatedAt: now })
      .where(
        and(
          eq(dprStockReservations.companyId, companyId),
          eq(dprStockReservations.dailyReportId, dailyReportId),
          eq(dprStockReservations.dailyReportRevisionId, revisionId),
          eq(dprStockReservations.status, 'active'),
        ),
      );
  }

  async releaseDprStockReservations(
    companyId: string,
    dailyReportId: string,
    executor: TxOrDb,
  ) {
    const now = new Date();
    await executor
      .update(dprStockReservations)
      .set({ status: 'released', releasedAt: now, updatedAt: now })
      .where(
        and(
          eq(dprStockReservations.companyId, companyId),
          eq(dprStockReservations.dailyReportId, dailyReportId),
          eq(dprStockReservations.status, 'active'),
        ),
      );
  }

  async hasInvoicedMilestoneForRevisionTasks(
    companyId: string,
    projectId: string,
    revisionId: string,
    executor: TxOrDb,
  ): Promise<boolean> {
    const progressRows = await executor
      .select({ taskId: dailyReportTaskProgress.taskId })
      .from(dailyReportTaskProgress)
      .where(
        and(
          eq(dailyReportTaskProgress.companyId, companyId),
          eq(dailyReportTaskProgress.dailyReportRevisionId, revisionId),
        ),
      );
    const taskIds = Array.from(new Set(progressRows.map((p) => p.taskId)));
    if (taskIds.length === 0) return false;

    const invoiced = await executor
      .select({ milestoneId: projectMilestones.id })
      .from(projectTasks)
      .innerJoin(projectMilestones, eq(projectMilestones.id, projectTasks.milestoneId))
      .where(
        and(
          eq(projectTasks.companyId, companyId),
          eq(projectTasks.projectId, projectId),
          inArray(projectTasks.id, taskIds),
          eq(projectMilestones.billingStatus, 'invoiced'),
        ),
      )
      .limit(1);

    return invoiced.length > 0;
  }

  async applyApprovedDprTaskProgress(
    companyId: string,
    projectId: string,
    revisionId: string,
    actorUserId: string,
    executor: TxOrDb,
  ) {
    const rows = await executor
      .select()
      .from(dailyReportTaskProgress)
      .where(
        and(
          eq(dailyReportTaskProgress.companyId, companyId),
          eq(dailyReportTaskProgress.dailyReportRevisionId, revisionId),
        ),
      );
    if (rows.length === 0) return;

    const completedMilestoneIds = new Set<string>();
    const todayIso = new Date().toISOString().slice(0, 10);

    for (const tp of rows) {
      const [task] = await executor
        .select()
        .from(projectTasks)
        .where(and(eq(projectTasks.companyId, companyId), eq(projectTasks.id, tp.taskId)))
        .limit(1);
      if (!task) continue;

      await assertTaskProgressAllowedAndQualityGateMet(executor as never, companyId, projectId, task.id, {
        modifyingProgressOrStatus: true,
        targetProgress: tp.progressPercentage,
      });

      if (tp.progressPercentage > 0 && task.dependsOnTaskId) {
        const [pred] = await executor
          .select({ id: projectTasks.id, status: projectTasks.status })
          .from(projectTasks)
          .where(and(eq(projectTasks.companyId, companyId), eq(projectTasks.id, task.dependsOnTaskId)))
          .limit(1);
        if (pred && pred.status !== 'completed') {
          throw new AppError(
            'PREDECESSOR_NOT_COMPLETED',
            `Cannot progress task ${task.taskNumber} until its predecessor task is completed.`,
            422,
          );
        }
      }

      const nextStatus =
        tp.progressPercentage === 100
          ? 'completed'
          : tp.progressPercentage > 0
            ? 'in_progress'
            : task.status;

      const updatedTask = await this.updateTask(
        companyId,
        tp.taskId,
        {
          progressPercentage: tp.progressPercentage,
          status: nextStatus,
          ...(nextStatus !== 'not_started' && !task.actualStartDate ? { actualStartDate: todayIso } : {}),
          ...(nextStatus === 'completed' && !task.actualEndDate ? { actualEndDate: todayIso } : {}),
        },
        executor,
      );
      if (tp.progressPercentage === 100 && updatedTask?.milestoneId) {
        completedMilestoneIds.add(updatedTask.milestoneId);
      }
    }

    for (const msId of completedMilestoneIds) {
      await this.syncMilestoneBillingReadiness(companyId, projectId, msId, actorUserId, executor);
      await syncPackMilestoneAndPaymentsInTx(executor as never, {
        companyId,
        projectId,
        milestoneId: msId,
        actorUserId,
        requestId: `ms-sync-${msId}`,
      });
    }
  }

  async recomputeTasksProgressAfterDprReturn(
    companyId: string,
    projectId: string,
    returnedReportId: string,
    returnedRevisionId: string,
    executor: TxOrDb,
  ) {
    const returnedProgressRows = await executor
      .select({ taskId: dailyReportTaskProgress.taskId })
      .from(dailyReportTaskProgress)
      .where(
        and(
          eq(dailyReportTaskProgress.companyId, companyId),
          eq(dailyReportTaskProgress.dailyReportRevisionId, returnedRevisionId),
        ),
      );
    const affectedTaskIds = Array.from(new Set(returnedProgressRows.map((r) => r.taskId)));
    if (affectedTaskIds.length === 0) return;

    const affectedMilestoneIds = new Set<string>();
    for (const taskId of affectedTaskIds) {
      const [task] = await executor
        .select()
        .from(projectTasks)
        .where(and(eq(projectTasks.companyId, companyId), eq(projectTasks.id, taskId)))
        .limit(1);
      if (!task) continue;
      if (task.milestoneId) affectedMilestoneIds.add(task.milestoneId);

      // Find latest remaining approved DPR entry for this task
      const [latestApproved] = await executor
        .select({
          progressPercentage: dailyReportTaskProgress.progressPercentage,
        })
        .from(dailyReportTaskProgress)
        .innerJoin(dailyReportRevisions, eq(dailyReportRevisions.id, dailyReportTaskProgress.dailyReportRevisionId))
        .innerJoin(dailyProgressReports, eq(dailyProgressReports.id, dailyReportRevisions.dailyReportId))
        .where(
          and(
            eq(dailyReportTaskProgress.companyId, companyId),
            eq(dailyReportTaskProgress.taskId, taskId),
            eq(dailyProgressReports.projectId, projectId),
            eq(dailyProgressReports.status, 'approved'),
            ne(dailyProgressReports.id, returnedReportId),
            sql`${dailyReportRevisions.revisionNumber} = ${dailyProgressReports.currentRevisionNumber}`,
          ),
        )
        .orderBy(desc(dailyProgressReports.reportDate), desc(dailyReportRevisions.submittedAt))
        .limit(1);

      const nextPct = latestApproved?.progressPercentage ?? 0;
      const nextStatus =
        nextPct === 100 ? 'completed' : nextPct > 0 ? 'in_progress' : 'not_started';

      await this.updateTask(
        companyId,
        taskId,
        {
          progressPercentage: nextPct,
          status: nextStatus,
          ...(nextPct < 100 ? { actualEndDate: null } : {}),
          ...(nextPct === 0 ? { actualStartDate: null } : {}),
        },
        executor,
      );
    }

    for (const msId of affectedMilestoneIds) {
      const [ms] = await executor
        .select()
        .from(projectMilestones)
        .where(and(eq(projectMilestones.companyId, companyId), eq(projectMilestones.id, msId)))
        .limit(1);
      if (!ms || ms.billingStatus === 'invoiced') continue;

      const msTasks = await executor
        .select({ status: projectTasks.status })
        .from(projectTasks)
        .where(and(eq(projectTasks.companyId, companyId), eq(projectTasks.milestoneId, msId)));

      if (msTasks.length > 0 && !msTasks.every((t) => t.status === 'completed')) {
        const hasBilling = new Decimal(ms.billingPercentage).gt(0);
        await this.updateMilestone(
          companyId,
          msId,
          {
            status: 'in_progress',
            actualDate: null,
            billingStatus: hasBilling ? 'pending' : 'not_applicable',
            billingReadyAt: null,
          },
          executor,
        );
      }
    }
  }

  async reverseDprConsumptionRows(
    companyId: string,
    reportId: string,
    reportNumber: string,
    actorUserId: string,
    onlyRevisionIds: string[] | null,
    executor: TxOrDb,
  ) {
    const revRows = await executor
      .select({ id: dailyReportRevisions.id, revisionNumber: dailyReportRevisions.revisionNumber })
      .from(dailyReportRevisions)
      .where(
        and(
          eq(dailyReportRevisions.companyId, companyId),
          eq(dailyReportRevisions.dailyReportId, reportId),
          onlyRevisionIds && onlyRevisionIds.length > 0
            ? inArray(dailyReportRevisions.id, onlyRevisionIds)
            : sql`true`,
        ),
      );
    if (revRows.length === 0) return;

    const revIds = revRows.map((r) => r.id);
    const postedRows = await executor
      .select()
      .from(dailyReportMaterialConsumption)
      .where(
        and(
          eq(dailyReportMaterialConsumption.companyId, companyId),
          inArray(dailyReportMaterialConsumption.dailyReportRevisionId, revIds),
          isNotNull(dailyReportMaterialConsumption.stockLedgerEntryId),
          eq(dailyReportMaterialConsumption.isReversed, false),
        ),
      )
      .orderBy(asc(dailyReportMaterialConsumption.id));

    for (const row of postedRows) {
      const [existingReversal] = await executor
        .select({ id: stockLedgerEntries.id })
        .from(stockLedgerEntries)
        .where(
          and(
            eq(stockLedgerEntries.companyId, companyId),
            eq(stockLedgerEntries.sourceType, 'site_consumption_reversal'),
            eq(stockLedgerEntries.sourceId, row.id),
            eq(stockLedgerEntries.direction, 'in'),
          ),
        )
        .limit(1);

      if (!existingReversal && row.stockLedgerEntryId) {
        const [origEntry] = await executor
          .select()
          .from(stockLedgerEntries)
          .where(eq(stockLedgerEntries.id, row.stockLedgerEntryId))
          .limit(1);

        if (origEntry) {
          const [bal] = await executor
            .select()
            .from(stockBalances)
            .where(
              and(
                eq(stockBalances.companyId, companyId),
                eq(stockBalances.warehouseId, origEntry.warehouseId),
                eq(stockBalances.locationId, origEntry.locationId),
                eq(stockBalances.itemId, origEntry.itemId),
                origEntry.brandOfferingId
                  ? eq(stockBalances.brandOfferingId, origEntry.brandOfferingId)
                  : isNull(stockBalances.brandOfferingId),
              ),
            )
            .for('update')
            .limit(1);

          if (bal) {
            const before = new Decimal(bal.quantityOnHand);
            const qty = new Decimal(origEntry.quantity);
            const after = before.plus(qty);
            await executor
              .update(stockBalances)
              .set({
                quantityOnHand: after.toFixed(4),
                lastMovementAt: new Date(),
                updatedAt: new Date(),
                rowVersion: sql`${stockBalances.rowVersion} + 1`,
              })
              .where(eq(stockBalances.id, bal.id));

            const entryNumber = await this.allocateDocumentNumber(
              companyId,
              'STOCK_LEDGER_ENTRY',
              'STK',
              executor,
            );
            await executor.insert(stockLedgerEntries).values({
              companyId,
              entryNumber,
              postingDate: new Date(),
              sourceType: 'site_consumption_reversal',
              sourceId: row.id,
              sourceReference: reportNumber,
              warehouseId: origEntry.warehouseId,
              locationId: origEntry.locationId,
              itemId: origEntry.itemId,
              brandOfferingId: origEntry.brandOfferingId,
              direction: 'in',
              quantity: qty.toFixed(4),
              balanceBefore: before.toFixed(4),
              balanceAfter: after.toFixed(4),
              notes: `DPR consumption reversal for ${reportNumber} (${row.uniqueConsumptionKey})`,
              postedByUserId: actorUserId,
            });
          }
        }
      }

      await executor
        .update(dailyReportMaterialConsumption)
        .set({ isReversed: true })
        .where(eq(dailyReportMaterialConsumption.id, row.id));
    }
  }

  async postDprSiteStockConsumption(
    companyId: string,
    projectId: string,
    reportId: string,
    revisionId: string,
    reportNumber: string,
    actorUserId: string,
    executor: TxOrDb,
  ) {
    // 1. Reverse any unreversed consumption from older revisions of this DPR first
    const allRevisions = await executor
      .select({ id: dailyReportRevisions.id })
      .from(dailyReportRevisions)
      .where(and(eq(dailyReportRevisions.companyId, companyId), eq(dailyReportRevisions.dailyReportId, reportId)));
    const olderRevIds = allRevisions.map((r) => r.id).filter((id) => id !== revisionId);
    if (olderRevIds.length > 0) {
      await this.reverseDprConsumptionRows(companyId, reportId, reportNumber, actorUserId, olderRevIds, executor);
    }

    // 2. Load current revision material rows in deterministic sort order
    const consumptionRows = await executor
      .select({
        id: dailyReportMaterialConsumption.id,
        itemId: dailyReportMaterialConsumption.itemId,
        brandOfferingId: dailyReportMaterialConsumption.brandOfferingId,
        quantityConsumed: dailyReportMaterialConsumption.quantityConsumed,
        stockLedgerEntryId: dailyReportMaterialConsumption.stockLedgerEntryId,
        isReversed: dailyReportMaterialConsumption.isReversed,
        uniqueConsumptionKey: dailyReportMaterialConsumption.uniqueConsumptionKey,
        itemCode: items.code,
        itemName: items.name,
      })
      .from(dailyReportMaterialConsumption)
      .innerJoin(items, eq(items.id, dailyReportMaterialConsumption.itemId))
      .where(
        and(
          eq(dailyReportMaterialConsumption.companyId, companyId),
          eq(dailyReportMaterialConsumption.dailyReportRevisionId, revisionId),
        ),
      )
      .orderBy(asc(dailyReportMaterialConsumption.itemId), asc(dailyReportMaterialConsumption.id));

    if (consumptionRows.length === 0) return;

    // 3. Resolve all project site locations
    const siteLocations = await executor
      .select({ id: stockLocations.id, warehouseId: stockLocations.warehouseId })
      .from(stockLocations)
      .where(
        and(
          eq(stockLocations.companyId, companyId),
          eq(stockLocations.projectId, projectId),
          eq(stockLocations.locationType, 'site'),
        ),
      )
      .orderBy(asc(stockLocations.id));

    const siteLocationIds = siteLocations.map((l) => l.id);
    if (siteLocationIds.length === 0) {
      throw new AppError(
        'CONFLICT',
        `Insufficient site stock: no site stock location has verified materials for ${reportNumber}. Verify pending Delivery Challans on the Materials tab first.`,
        409,
        { shortages: consumptionRows.map((c) => ({ itemId: c.itemId, itemName: c.itemName, required: c.quantityConsumed, available: '0.0000' })) },
      );
    }

    // 4. Lock all relevant site balances in deterministic order
    const itemIds = Array.from(new Set(consumptionRows.map((c) => c.itemId)));
    const lockedBalances = await executor
      .select()
      .from(stockBalances)
      .where(
        and(
          eq(stockBalances.companyId, companyId),
          inArray(stockBalances.locationId, siteLocationIds),
          inArray(stockBalances.itemId, itemIds),
        ),
      )
      .orderBy(asc(stockBalances.warehouseId), asc(stockBalances.locationId), asc(stockBalances.itemId))
      .for('update');

    const shortages: Array<{ itemId: string; itemName: string; required: string; available: string }> = [];
    const balanceState = new Map(lockedBalances.map((b) => [b.id, new Decimal(b.quantityOnHand)]));

    for (const row of consumptionRows) {
      if (row.stockLedgerEntryId && !row.isReversed) continue;
      const [existingOut] = await executor
        .select({ id: stockLedgerEntries.id })
        .from(stockLedgerEntries)
        .where(
          and(
            eq(stockLedgerEntries.companyId, companyId),
            eq(stockLedgerEntries.sourceType, 'site_consumption'),
            eq(stockLedgerEntries.sourceId, row.id),
            eq(stockLedgerEntries.direction, 'out'),
          ),
        )
        .limit(1);
      if (existingOut) {
        await executor
          .update(dailyReportMaterialConsumption)
          .set({ stockLedgerEntryId: existingOut.id, isReversed: false })
          .where(eq(dailyReportMaterialConsumption.id, row.id));
        continue;
      }

      const matchingBalances = lockedBalances.filter((b) => {
        if (b.itemId !== row.itemId) return false;
        if (row.brandOfferingId) return b.brandOfferingId === row.brandOfferingId;
        return b.brandOfferingId === null || lockedBalances.filter((x) => x.itemId === row.itemId).length === 1;
      });

      const available = matchingBalances.reduce(
        (sum, b) => sum.plus(balanceState.get(b.id) ?? 0),
        new Decimal(0),
      );
      const required = new Decimal(row.quantityConsumed);
      if (available.lt(required)) {
        shortages.push({
          itemId: row.itemId,
          itemName: `${row.itemCode} - ${row.itemName}`,
          required: required.toFixed(4),
          available: available.toFixed(4),
        });
      }
    }

    if (shortages.length > 0) {
      const summary = shortages
        .map((s) => `${s.itemName}: needed ${s.required}, available ${s.available}`)
        .join('; ');
      throw new AppError(
        'CONFLICT',
        `Insufficient verified site stock for DPR approval (${summary}). Verify pending Delivery Challans on the Materials tab first.`,
        409,
        { shortages },
      );
    }

    // 5. Deduct balances & write idempotent stock_ledger_entries
    for (const row of consumptionRows) {
      if (row.stockLedgerEntryId && !row.isReversed) continue;

      const matchingBalances = lockedBalances.filter((b) => {
        if (b.itemId !== row.itemId) return false;
        if (row.brandOfferingId) return b.brandOfferingId === row.brandOfferingId;
        return b.brandOfferingId === null || lockedBalances.filter((x) => x.itemId === row.itemId).length === 1;
      });

      let remaining = new Decimal(row.quantityConsumed);
      let firstLedgerId: string | null = null;

      for (const bal of matchingBalances) {
        if (remaining.lte(0)) break;
        const currentQty = balanceState.get(bal.id) ?? new Decimal(0);
        if (currentQty.lte(0)) continue;

        const deduct = Decimal.min(currentQty, remaining);
        const after = currentQty.minus(deduct);
        balanceState.set(bal.id, after);
        remaining = remaining.minus(deduct);

        await executor
          .update(stockBalances)
          .set({
            quantityOnHand: after.toFixed(4),
            lastMovementAt: new Date(),
            updatedAt: new Date(),
            rowVersion: sql`${stockBalances.rowVersion} + 1`,
          })
          .where(eq(stockBalances.id, bal.id));

        const entryNumber = await this.allocateDocumentNumber(
          companyId,
          'STOCK_LEDGER_ENTRY',
          'STK',
          executor,
        );
        const [entry] = await executor
          .insert(stockLedgerEntries)
          .values({
            companyId,
            entryNumber,
            postingDate: new Date(),
            sourceType: 'site_consumption',
            sourceId: row.id,
            sourceReference: reportNumber,
            warehouseId: bal.warehouseId,
            locationId: bal.locationId,
            itemId: bal.itemId,
            brandOfferingId: bal.brandOfferingId,
            direction: 'out',
            quantity: deduct.toFixed(4),
            balanceBefore: currentQty.toFixed(4),
            balanceAfter: after.toFixed(4),
            notes: `DPR ${reportNumber} consumption (${row.uniqueConsumptionKey})`,
            postedByUserId: actorUserId,
          })
          .returning();

        if (!firstLedgerId && entry) {
          firstLedgerId = entry.id;
        }
      }

      if (firstLedgerId) {
        await executor
          .update(dailyReportMaterialConsumption)
          .set({ stockLedgerEntryId: firstLedgerId, isReversed: false })
          .where(eq(dailyReportMaterialConsumption.id, row.id));
      }
    }
  }

  async reviewDailyReport(
    companyId: string,
    reportId: string,
    status: 'approved' | 'returned',
    reviewedByUserId: string,
    reviewNotes: string,
    executor: TxOrDb = this.db,
  ) {
    const [row] = await executor
      .update(dailyProgressReports)
      .set({
        status,
        reviewedByUserId,
        reviewNotes,
        reviewedAt: new Date(),
        updatedAt: new Date(),
        rowVersion: sql`${dailyProgressReports.rowVersion} + 1`,
      })
      .where(and(eq(dailyProgressReports.companyId, companyId), eq(dailyProgressReports.id, reportId)))
      .returning();
    return row ?? null;
  }

  // --- Delays ---

  async listDelays(companyId: string, projectId: string) {
    return this.db
      .select({
        id: projectDelays.id,
        projectId: projectDelays.projectId,
        taskId: projectDelays.taskId,
        taskTitle: projectTasks.title,
        affectedMilestoneId: projectDelays.affectedMilestoneId,
        affectedMilestoneName: projectMilestones.name,
        cascadeApplied: projectDelays.cascadeApplied,
        appliedShiftsJsonb: projectDelays.appliedShiftsJsonb,
        isEotRequest: projectDelays.isEotRequest,
        eotEvidenceFileId: projectDelays.eotEvidenceFileId,
        eotApprovedBy: projectDelays.eotApprovedBy,
        eotApprovedAt: projectDelays.eotApprovedAt,
        isReversed: projectDelays.isReversed,
        delayNumber: projectDelays.delayNumber,
        reasonCategory: projectDelays.reasonCategory,
        responsibleParty: projectDelays.responsibleParty,
        delayDays: projectDelays.delayDays,
        originalTargetDate: projectDelays.originalTargetDate,
        revisedTargetDate: projectDelays.revisedTargetDate,
        impactDescription: projectDelays.impactDescription,
        mitigationPlan: projectDelays.mitigationPlan,
        status: projectDelays.status,
        reportedByUserId: projectDelays.reportedByUserId,
        reportedByName: users.name,
        reviewedByUserId: projectDelays.reviewedByUserId,
        reviewedAt: projectDelays.reviewedAt,
        reviewNotes: projectDelays.reviewNotes,
        cancelledAt: projectDelays.cancelledAt,
        cancellationReason: projectDelays.cancellationReason,
        createdAt: projectDelays.createdAt,
      })
      .from(projectDelays)
      .leftJoin(projectTasks, eq(projectTasks.id, projectDelays.taskId))
      .leftJoin(projectMilestones, eq(projectMilestones.id, projectDelays.affectedMilestoneId))
      .innerJoin(users, eq(users.id, projectDelays.reportedByUserId))
      .where(and(eq(projectDelays.companyId, companyId), eq(projectDelays.projectId, projectId)))
      .orderBy(desc(projectDelays.createdAt));
  }

  async findDelay(companyId: string, delayId: string) {
    const [row] = await this.db
      .select({
        id: projectDelays.id,
        projectId: projectDelays.projectId,
        taskId: projectDelays.taskId,
        taskTitle: projectTasks.title,
        affectedMilestoneId: projectDelays.affectedMilestoneId,
        affectedMilestoneName: projectMilestones.name,
        cascadeApplied: projectDelays.cascadeApplied,
        appliedShiftsJsonb: projectDelays.appliedShiftsJsonb,
        isEotRequest: projectDelays.isEotRequest,
        eotEvidenceFileId: projectDelays.eotEvidenceFileId,
        eotApprovedBy: projectDelays.eotApprovedBy,
        eotApprovedAt: projectDelays.eotApprovedAt,
        isReversed: projectDelays.isReversed,
        delayNumber: projectDelays.delayNumber,
        reasonCategory: projectDelays.reasonCategory,
        responsibleParty: projectDelays.responsibleParty,
        delayDays: projectDelays.delayDays,
        originalTargetDate: projectDelays.originalTargetDate,
        revisedTargetDate: projectDelays.revisedTargetDate,
        impactDescription: projectDelays.impactDescription,
        mitigationPlan: projectDelays.mitigationPlan,
        status: projectDelays.status,
        reportedByUserId: projectDelays.reportedByUserId,
        reportedByName: users.name,
        reviewedByUserId: projectDelays.reviewedByUserId,
        reviewedAt: projectDelays.reviewedAt,
        reviewNotes: projectDelays.reviewNotes,
        cancelledAt: projectDelays.cancelledAt,
        cancellationReason: projectDelays.cancellationReason,
        rowVersion: projectDelays.rowVersion,
        createdAt: projectDelays.createdAt,
      })
      .from(projectDelays)
      .leftJoin(projectTasks, eq(projectTasks.id, projectDelays.taskId))
      .leftJoin(projectMilestones, eq(projectMilestones.id, projectDelays.affectedMilestoneId))
      .innerJoin(users, eq(users.id, projectDelays.reportedByUserId))
      .where(and(eq(projectDelays.companyId, companyId), eq(projectDelays.id, delayId)))
      .limit(1);

    return row ?? null;
  }

  async createDelay(
    data: {
      companyId: string;
      projectId: string;
      taskId?: string | null;
      affectedMilestoneId?: string | null;
      delayNumber: string;
      reasonCategory: string;
      responsibleParty: string;
      delayDays: number;
      originalTargetDate: string;
      revisedTargetDate: string;
      impactDescription: string;
      mitigationPlan: string;
      reportedByUserId: string;
      isEotRequest?: boolean;
      eotEvidenceFileId?: string | null;
    },
    executor: TxOrDb = this.db,
  ) {
    const [row] = await executor
      .insert(projectDelays)
      .values(data)
      .returning();
    return row!;
  }

  async reviewDelay(
    companyId: string,
    delayId: string,
    status: 'approved' | 'rejected',
    reviewedByUserId: string,
    reviewNotes: string,
    executor: TxOrDb = this.db,
    cascadeApplied = false,
    extra: {
      appliedShiftsJsonb?: Array<{ entityType: 'milestone' | 'task' | 'project'; entityId: string; previousStartDate?: string; previousDate: string; shiftedStartDate?: string; shiftedDate: string }>;
      eotApprovedBy?: string | null;
      eotApprovedAt?: Date | null;
    } = {},
  ) {
    const [row] = await executor
      .update(projectDelays)
      .set({
        status,
        reviewedByUserId,
        reviewNotes,
        reviewedAt: new Date(),
        cascadeApplied,
        isReversed: false,
        ...(extra.appliedShiftsJsonb !== undefined ? { appliedShiftsJsonb: extra.appliedShiftsJsonb } : {}),
        ...(extra.eotApprovedBy !== undefined ? { eotApprovedBy: extra.eotApprovedBy } : {}),
        ...(extra.eotApprovedAt !== undefined ? { eotApprovedAt: extra.eotApprovedAt } : {}),
        updatedAt: new Date(),
        rowVersion: sql`${projectDelays.rowVersion} + 1`,
      })
      .where(and(eq(projectDelays.companyId, companyId), eq(projectDelays.id, delayId)))
      .returning();
    return row ?? null;
  }

  async cascadeDelaySchedule(
    companyId: string,
    projectId: string,
    delayId: string,
    delayDays: number,
    taskId: string | null | undefined,
    affectedMilestoneId: string | null | undefined,
    actorUserId: string,
    executor: TxOrDb,
  ) {
    if (delayDays <= 0) {
      return { shiftedMilestones: 0, shiftedTasks: 0, appliedShifts: [] };
    }

    const holidayDates = await loadActiveHolidayDatesSet(executor, companyId);

    const appliedShifts: Array<{
      entityType: 'milestone' | 'task' | 'project';
      entityId: string;
      previousStartDate?: string;
      previousDate: string;
      shiftedStartDate?: string;
      shiftedDate: string;
    }> = [];
    const shiftedMilestoneIds = new Set<string>();
    let shiftedMilestones = 0;

    if (affectedMilestoneId) {
      const [anchor] = await executor
        .select()
        .from(projectMilestones)
        .where(
          and(
            eq(projectMilestones.companyId, companyId),
            eq(projectMilestones.projectId, projectId),
            eq(projectMilestones.id, affectedMilestoneId),
          ),
        )
        .limit(1);

      if (anchor) {
        const subsequentMilestones = await executor
          .select()
          .from(projectMilestones)
          .where(
            and(
              eq(projectMilestones.companyId, companyId),
              eq(projectMilestones.projectId, projectId),
              gte(projectMilestones.orderIndex, anchor.orderIndex),
              ne(projectMilestones.status, 'completed'),
              ne(projectMilestones.status, 'cancelled'),
            ),
          )
          .orderBy(asc(projectMilestones.orderIndex));

        for (const ms of subsequentMilestones) {
          const nextTarget = addWorkingDays(ms.targetDate, delayDays, holidayDates);
          shiftedMilestoneIds.add(ms.id);
          appliedShifts.push({
            entityType: 'milestone',
            entityId: ms.id,
            previousDate: ms.targetDate,
            shiftedDate: nextTarget,
          });
          await executor
            .update(projectMilestones)
            .set({
              targetDate: nextTarget,
              updatedAt: new Date(),
              rowVersion: sql`${projectMilestones.rowVersion} + 1`,
            })
            .where(eq(projectMilestones.id, ms.id));
          shiftedMilestones++;
        }
      }
    }

    const allTasks = await executor
      .select()
      .from(projectTasks)
      .where(and(eq(projectTasks.companyId, companyId), eq(projectTasks.projectId, projectId)));

    const tasksToShift = new Set<string>();
    const queue: string[] = [];

    if (taskId) {
      tasksToShift.add(taskId);
      queue.push(taskId);
    }
    for (const t of allTasks) {
      if (t.milestoneId && shiftedMilestoneIds.has(t.milestoneId) && t.status !== 'completed' && t.status !== 'cancelled') {
        if (!tasksToShift.has(t.id)) {
          tasksToShift.add(t.id);
          queue.push(t.id);
        }
      }
    }

    // BFS along depends_on_task_id dependency edges
    while (queue.length > 0) {
      const currentId = queue.shift()!;
      for (const child of allTasks) {
        if (
          child.dependsOnTaskId === currentId &&
          !tasksToShift.has(child.id) &&
          child.status !== 'completed' &&
          child.status !== 'cancelled'
        ) {
          tasksToShift.add(child.id);
          queue.push(child.id);
        }
      }
    }

    let shiftedTasks = 0;
    for (const t of allTasks) {
      if (!tasksToShift.has(t.id) || t.status === 'completed' || t.status === 'cancelled') continue;
      const nextStart =
        t.status === 'not_started'
          ? addWorkingDays(t.plannedStartDate, delayDays, holidayDates)
          : t.plannedStartDate;
      const candidateEnd = addWorkingDays(t.plannedEndDate, delayDays, holidayDates);
      const nextEnd = candidateEnd < nextStart ? nextStart : candidateEnd;

      appliedShifts.push({
        entityType: 'task',
        entityId: t.id,
        previousStartDate: t.plannedStartDate,
        previousDate: t.plannedEndDate,
        shiftedStartDate: nextStart,
        shiftedDate: nextEnd,
      });

      await executor
        .update(projectTasks)
        .set({
          plannedStartDate: nextStart,
          plannedEndDate: nextEnd,
          updatedAt: new Date(),
          rowVersion: sql`${projectTasks.rowVersion} + 1`,
        })
        .where(eq(projectTasks.id, t.id));
      shiftedTasks++;
    }

    const [projRow] = await executor
      .select({ targetCompletionDate: projects.targetCompletionDate })
      .from(projects)
      .where(and(eq(projects.companyId, companyId), eq(projects.id, projectId)))
      .limit(1);
    if (projRow?.targetCompletionDate && (shiftedMilestones > 0 || shiftedTasks > 0)) {
      const nextProjTarget = addWorkingDays(projRow.targetCompletionDate, delayDays, holidayDates);
      appliedShifts.push({
        entityType: 'project',
        entityId: projectId,
        previousDate: projRow.targetCompletionDate,
        shiftedDate: nextProjTarget,
      });
      await executor
        .update(projects)
        .set({
          targetCompletionDate: nextProjTarget,
          updatedAt: new Date(),
          rowVersion: sql`${projects.rowVersion} + 1`,
        })
        .where(eq(projects.id, projectId));
    }

    if (shiftedMilestones > 0 || shiftedTasks > 0) {
      await recordAuditEvent(executor, {
        companyId,
        actorUserId,
        action: 'execution.delay_schedule_cascaded',
        targetType: 'project_delay',
        targetId: delayId,
        requestId: `delay-cascade-${delayId}`,
        metadata: { projectId, delayDays, shiftedMilestones, shiftedTasks, appliedShifts },
      });
    }

    return { shiftedMilestones, shiftedTasks, appliedShifts };
  }

  async reverseDelayCascade(
    companyId: string,
    projectId: string,
    delayId: string,
    reason: string,
    actorUserId: string,
    executor: TxOrDb,
    expectedVersion?: number,
  ) {
    const [delay] = await executor
      .select()
      .from(projectDelays)
      .where(
        and(
          eq(projectDelays.companyId, companyId),
          eq(projectDelays.projectId, projectId),
          eq(projectDelays.id, delayId),
        ),
      )
      .for('update')
      .limit(1);
    if (!delay) {
      throw new AppError('NOT_FOUND', 'Delay record not found.', 404);
    }
    if (expectedVersion !== undefined && delay.rowVersion !== expectedVersion) {
      throw new AppError('STALE_VERSION', 'Delay was modified concurrently. Refresh and retry.', 409);
    }
    if (!delay.cascadeApplied || delay.isReversed) {
      throw new AppError(
        'CONFLICT',
        delay.isReversed
          ? 'Delay schedule cascade has already been reversed.'
          : 'No schedule cascade was applied on this delay.',
        409,
      );
    }

    const shifts = (delay.appliedShiftsJsonb ?? []) as Array<{
      entityType: 'milestone' | 'task' | 'project';
      entityId: string;
      previousStartDate?: string;
      previousDate: string;
    }>;

    const now = new Date();
    for (const shift of shifts) {
      if (shift.entityType === 'milestone') {
        await executor
          .update(projectMilestones)
          .set({
            targetDate: shift.previousDate,
            updatedAt: now,
            rowVersion: sql`${projectMilestones.rowVersion} + 1`,
          })
          .where(and(eq(projectMilestones.companyId, companyId), eq(projectMilestones.id, shift.entityId)));
      } else if (shift.entityType === 'task') {
        await executor
          .update(projectTasks)
          .set({
            ...(shift.previousStartDate ? { plannedStartDate: shift.previousStartDate } : {}),
            plannedEndDate: shift.previousDate,
            updatedAt: now,
            rowVersion: sql`${projectTasks.rowVersion} + 1`,
          })
          .where(and(eq(projectTasks.companyId, companyId), eq(projectTasks.id, shift.entityId)));
      } else if (shift.entityType === 'project') {
        await executor
          .update(projects)
          .set({
            targetCompletionDate: shift.previousDate,
            updatedAt: now,
            rowVersion: sql`${projects.rowVersion} + 1`,
          })
          .where(and(eq(projects.companyId, companyId), eq(projects.id, shift.entityId)));
      }
    }

    if (delay.isEotRequest && delay.eotApprovedAt) {
      const [baseline] = await executor
        .select()
        .from(projectCommercialBaselines)
        .where(
          and(
            eq(projectCommercialBaselines.companyId, companyId),
            eq(projectCommercialBaselines.projectId, projectId),
          ),
        )
        .limit(1);
      if (baseline?.contractualCompletionDate) {
        await executor
          .update(projectCommercialBaselines)
          .set({
            contractualCompletionDate: addDaysIso(baseline.contractualCompletionDate, -delay.delayDays),
            updatedAt: now,
            rowVersion: sql`${projectCommercialBaselines.rowVersion} + 1`,
          })
          .where(eq(projectCommercialBaselines.id, baseline.id));
      }
    }

    const [updated] = await executor
      .update(projectDelays)
      .set({
        isReversed: true,
        cascadeApplied: false,
        eotApprovedBy: null,
        eotApprovedAt: null,
        reviewNotes: `${delay.reviewNotes ? `${delay.reviewNotes} | ` : ''}Cascade Reversed: ${reason}`.slice(0, 1000),
        updatedAt: now,
        rowVersion: sql`${projectDelays.rowVersion} + 1`,
      })
      .where(eq(projectDelays.id, delayId))
      .returning();

    await recordAuditEvent(executor, {
      companyId,
      actorUserId,
      action: 'execution.delay_cascade_reversed',
      targetType: 'project_delay',
      targetId: delayId,
      requestId: `delay-reverse-${delayId}`,
      metadata: { projectId, reason, reversedShiftsCount: shifts.length },
    });

    return updated!;
  }

  async approveEotContractualDate(
    companyId: string,
    projectId: string,
    delayDays: number,
    executor: TxOrDb,
  ) {
    const [baseline] = await executor
      .select()
      .from(projectCommercialBaselines)
      .where(
        and(
          eq(projectCommercialBaselines.companyId, companyId),
          eq(projectCommercialBaselines.projectId, projectId),
        ),
      )
      .limit(1);
    if (baseline?.contractualCompletionDate) {
      await executor
        .update(projectCommercialBaselines)
        .set({
          contractualCompletionDate: addDaysIso(baseline.contractualCompletionDate, delayDays),
          updatedAt: new Date(),
          rowVersion: sql`${projectCommercialBaselines.rowVersion} + 1`,
        })
        .where(eq(projectCommercialBaselines.id, baseline.id));
    }
  }

  // --- Variations ---

  private async loadVariationLinesByVariationIds(
    companyId: string,
    variationIds: string[],
    executor: TxOrDb = this.db,
  ) {
    const byVar = new Map<
      string,
      Array<{
        id: string;
        variationId: string;
        lineNumber: number;
        itemId: string;
        itemCode: string;
        itemName: string;
        brandOfferingId: string | null;
        brandName: string | null;
        unitId: string | null;
        unitSymbol: string;
        quantity: string;
        unitRate: string | null;
        lineTotal: string | null;
        notes: string | null;
      }>
    >();
    if (variationIds.length === 0) return byVar;
    const rows = await executor
      .select({
        id: projectVariationLines.id,
        variationId: projectVariationLines.variationId,
        lineNumber: projectVariationLines.lineNumber,
        itemId: projectVariationLines.itemId,
        itemCode: items.code,
        itemName: items.name,
        brandOfferingId: projectVariationLines.brandOfferingId,
        brandName: brands.name,
        unitId: sql<string>`coalesce(${projectVariationLines.unitId}, ${items.unitId})`,
        unitSymbol: units.symbol,
        quantity: projectVariationLines.quantity,
        unitRate: projectVariationLines.unitRate,
        lineTotal: projectVariationLines.lineTotal,
        notes: projectVariationLines.notes,
      })
      .from(projectVariationLines)
      .innerJoin(items, eq(items.id, projectVariationLines.itemId))
      .innerJoin(
        units,
        eq(units.id, sql`coalesce(${projectVariationLines.unitId}, ${items.unitId})`),
      )
      .leftJoin(itemBrandOfferings, eq(itemBrandOfferings.id, projectVariationLines.brandOfferingId))
      .leftJoin(brands, eq(brands.id, itemBrandOfferings.brandId))
      .where(
        and(
          eq(projectVariationLines.companyId, companyId),
          inArray(projectVariationLines.variationId, variationIds),
        ),
      )
      .orderBy(asc(projectVariationLines.lineNumber), asc(projectVariationLines.id));

    for (const r of rows) {
      const list = byVar.get(r.variationId) ?? [];
      list.push(r);
      byVar.set(r.variationId, list);
    }
    return byVar;
  }

  async listVariations(companyId: string, projectId: string) {
    const rows = await this.db
      .select({
        id: projectVariations.id,
        projectId: projectVariations.projectId,
        variationNumber: projectVariations.variationNumber,
        title: projectVariations.title,
        description: projectVariations.description,
        reasonCategory: projectVariations.reasonCategory,
        scopeDeltaSummary: projectVariations.scopeDeltaSummary,
        scheduleImpactDays: projectVariations.scheduleImpactDays,
        costImpactAmount: projectVariations.costImpactAmount,
        status: projectVariations.status,
        initiatorUserId: projectVariations.initiatorUserId,
        initiatorName: users.name,
        designReviewNotes: projectVariations.designReviewNotes,
        designReviewedAt: projectVariations.designReviewedAt,
        customerEvidenceSnapshot: projectVariations.customerEvidenceSnapshot,
        customerEvidenceFileId: projectVariations.customerEvidenceFileId,
        customerApprovedAt: projectVariations.customerApprovedAt,
        revisedBoqRevisionId: projectVariations.revisedBoqRevisionId,
        revisedDesignRevisionId: projectVariations.revisedDesignRevisionId,
        baselineUpdatedAt: projectVariations.baselineUpdatedAt,
        extraMaterialItems: projectVariations.extraMaterialItems,
        materialPlanTriggeredAt: projectVariations.materialPlanTriggeredAt,
        materialPlanStatusJsonb: projectVariations.materialPlanStatusJsonb,
        linkedRequisitionId: projectVariations.linkedRequisitionId,
        cancelledAt: projectVariations.cancelledAt,
        cancellationReason: projectVariations.cancellationReason,
        createdAt: projectVariations.createdAt,
      })
      .from(projectVariations)
      .innerJoin(users, eq(users.id, projectVariations.initiatorUserId))
      .where(and(eq(projectVariations.companyId, companyId), eq(projectVariations.projectId, projectId)))
      .orderBy(desc(projectVariations.createdAt));

    const linesByVar = await this.loadVariationLinesByVariationIds(
      companyId,
      rows.map((r) => r.id),
    );
    return rows.map((row) => ({
      ...row,
      variationLines: linesByVar.get(row.id) ?? [],
    }));
  }

  async findVariation(companyId: string, variationId: string) {
    const [row] = await this.db
      .select({
        id: projectVariations.id,
        projectId: projectVariations.projectId,
        variationNumber: projectVariations.variationNumber,
        title: projectVariations.title,
        description: projectVariations.description,
        reasonCategory: projectVariations.reasonCategory,
        scopeDeltaSummary: projectVariations.scopeDeltaSummary,
        scheduleImpactDays: projectVariations.scheduleImpactDays,
        costImpactAmount: projectVariations.costImpactAmount,
        status: projectVariations.status,
        initiatorUserId: projectVariations.initiatorUserId,
        initiatorName: users.name,
        designReviewNotes: projectVariations.designReviewNotes,
        designReviewedByUserId: projectVariations.designReviewedByUserId,
        designReviewedAt: projectVariations.designReviewedAt,
        customerEvidenceSnapshot: projectVariations.customerEvidenceSnapshot,
        customerEvidenceFileId: projectVariations.customerEvidenceFileId,
        customerApprovedAt: projectVariations.customerApprovedAt,
        revisedBoqRevisionId: projectVariations.revisedBoqRevisionId,
        revisedDesignRevisionId: projectVariations.revisedDesignRevisionId,
        baselineUpdatedAt: projectVariations.baselineUpdatedAt,
        extraMaterialItems: projectVariations.extraMaterialItems,
        materialPlanTriggeredAt: projectVariations.materialPlanTriggeredAt,
        materialPlanStatusJsonb: projectVariations.materialPlanStatusJsonb,
        linkedRequisitionId: projectVariations.linkedRequisitionId,
        cancelledAt: projectVariations.cancelledAt,
        cancellationReason: projectVariations.cancellationReason,
        rowVersion: projectVariations.rowVersion,
        createdAt: projectVariations.createdAt,
      })
      .from(projectVariations)
      .innerJoin(users, eq(users.id, projectVariations.initiatorUserId))
      .where(and(eq(projectVariations.companyId, companyId), eq(projectVariations.id, variationId)))
      .limit(1);

    if (!row) return null;
    const linesByVar = await this.loadVariationLinesByVariationIds(companyId, [row.id]);
    return {
      ...row,
      variationLines: linesByVar.get(row.id) ?? [],
    };
  }

  async createVariation(
    data: {
      companyId: string;
      projectId: string;
      variationNumber: string;
      title: string;
      description: string;
      reasonCategory: string;
      scopeDeltaSummary: string;
      scheduleImpactDays: number;
      costImpactAmount: string;
      initiatorUserId: string;
      extraMaterialItems?: Array<{
        itemId: string;
        brandOfferingId?: string | null;
        unitId?: string | null;
        deltaQty: string;
        unitRate?: number | null;
        notes?: string;
      }>;
    },
    executor: TxOrDb = this.db,
  ) {
    const { extraMaterialItems = [], ...rest } = data;
    const normalizedExtra = extraMaterialItems.map((line) => ({
      itemId: line.itemId,
      brandOfferingId: line.brandOfferingId ?? null,
      unitId: line.unitId ?? null,
      deltaQty: line.deltaQty,
      notes: line.notes,
    }));
    const [row] = await executor
      .insert(projectVariations)
      .values({ ...rest, extraMaterialItems: normalizedExtra })
      .returning();

    if (extraMaterialItems.length > 0) {
      const itemIds = Array.from(new Set(extraMaterialItems.map((l) => l.itemId)));
      const itemRows = await executor
        .select({ id: items.id, unitId: items.unitId })
        .from(items)
        .where(and(eq(items.companyId, data.companyId), inArray(items.id, itemIds)));
      const defaultUnitByItem = new Map(itemRows.map((i) => [i.id, i.unitId]));

      await executor.insert(projectVariationLines).values(
        extraMaterialItems.map((line, index) => {
          const qtyDec = new Decimal(line.deltaQty);
          const rateDec =
            line.unitRate !== undefined && line.unitRate !== null
              ? new Decimal(line.unitRate)
              : null;
          return {
            companyId: data.companyId,
            variationId: row!.id,
            lineNumber: index + 1,
            itemId: line.itemId,
            brandOfferingId: line.brandOfferingId ?? null,
            unitId: line.unitId ?? defaultUnitByItem.get(line.itemId) ?? null,
            quantity: qtyDec.toFixed(4),
            unitRate: rateDec ? rateDec.toFixed(2) : null,
            lineTotal: rateDec ? qtyDec.times(rateDec).toFixed(2) : null,
            notes: line.notes ?? null,
          };
        }),
      );
    }

    const linesByVar = await this.loadVariationLinesByVariationIds(
      data.companyId,
      [row!.id],
      executor,
    );
    return {
      ...row!,
      variationLines: linesByVar.get(row!.id) ?? [],
    };
  }

  async reviewVariationInternal(
    companyId: string,
    variationId: string,
    data: {
      status: 'approved_internal' | 'rejected';
      designReviewNotes: string;
      designReviewedByUserId: string;
      revisedBoqRevisionId?: string | null;
      revisedDesignRevisionId?: string | null;
    },
    executor: TxOrDb = this.db,
  ) {
    const [row] = await executor
      .update(projectVariations)
      .set({
        ...data,
        designReviewedAt: new Date(),
        updatedAt: new Date(),
        rowVersion: sql`${projectVariations.rowVersion} + 1`,
      })
      .where(and(eq(projectVariations.companyId, companyId), eq(projectVariations.id, variationId)))
      .returning();
    return row ?? null;
  }

  async recordVariationCustomerApproval(
    companyId: string,
    variationId: string,
    data: {
      customerEvidenceSnapshot: string;
      customerEvidenceFileId?: string | null;
      customerApprovedAt: Date;
      actorUserId?: string;
      projectId?: string;
      variationNumber?: string;
    },
    executor: TxOrDb = this.db,
    expectedVersion?: number,
  ) {
    const now = new Date();
    const todayStr = getBusinessDayString(now);

    const varLines = await executor
      .select({
        itemId: projectVariationLines.itemId,
        brandOfferingId: projectVariationLines.brandOfferingId,
        quantity: projectVariationLines.quantity,
      })
      .from(projectVariationLines)
      .where(
        and(
          eq(projectVariationLines.companyId, companyId),
          eq(projectVariationLines.variationId, variationId),
        ),
      );

    if (varLines.some((l) => new Decimal(l.quantity).lt(0))) {
      let targetProjectId = data.projectId;
      let targetVarNumber = data.variationNumber ?? variationId;
      if (!targetProjectId) {
        const [vMeta] = await executor
          .select({
            projectId: projectVariations.projectId,
            variationNumber: projectVariations.variationNumber,
          })
          .from(projectVariations)
          .where(and(eq(projectVariations.companyId, companyId), eq(projectVariations.id, variationId)))
          .limit(1);
        targetProjectId = vMeta?.projectId;
        targetVarNumber = vMeta?.variationNumber ?? targetVarNumber;
      }

      if (targetProjectId) {
        await acquireProjectBoqLock(executor as never, companyId, targetProjectId);
        const balances = await getProjectBoqBalances(
          executor as never,
          companyId,
          targetProjectId,
        );
        const balByExact = new Map(
          balances.map((b) => [boqScopeKey(b.itemId, b.brandOfferingId), b]),
        );
        const keysByItem = new Map<string, string[]>();
        for (const b of balances) {
          const k = boqScopeKey(b.itemId, b.brandOfferingId);
          const list = keysByItem.get(b.itemId) ?? [];
          list.push(k);
          keysByItem.set(b.itemId, list);
        }

        const deltaByScope = new Map<string, Decimal>();
        for (const vl of varLines) {
          const exactKey = boqScopeKey(vl.itemId, vl.brandOfferingId ?? null);
          let resolvedKey = exactKey;
          if (!balByExact.has(exactKey) && !vl.brandOfferingId) {
            const matches = keysByItem.get(vl.itemId) ?? [];
            if (matches.length === 1) resolvedKey = matches[0]!;
          }
          deltaByScope.set(
            resolvedKey,
            (deltaByScope.get(resolvedKey) ?? new Decimal(0)).plus(vl.quantity),
          );
        }

        for (const [scopeKey, delta] of deltaByScope.entries()) {
          if (delta.gte(0)) continue;
          const bal = balByExact.get(scopeKey);
          if (!bal) {
            throw new AppError(
              'VARIATION_DEDUCTION_CONFLICT',
              `Cannot approve negative variation ${targetVarNumber}: item/brand is not in the project BOQ or cannot be deducted below 0.`,
              409,
              { scopeKey, deduction: delta.toFixed(4) },
            );
          }
          const newApproved = new Decimal(bal.approved).plus(delta);
          const committedFloor = Decimal.max(
            new Decimal(bal.netDelivered),
            new Decimal(bal.grossDelivered).minus(bal.usableReturned),
          ).plus(bal.pending);
          if (newApproved.lt(0) || newApproved.lt(committedFloor)) {
            throw new AppError(
              'VARIATION_DEDUCTION_CONFLICT',
              `Cannot approve negative variation ${targetVarNumber} for ${bal.itemCode} - ${bal.itemName}: reduced BOQ quantity (${newApproved.toFixed(4)}) would fall below delivered + pending quantities (${committedFloor.toFixed(4)}).`,
              409,
              {
                itemId: bal.itemId,
                brandOfferingId: bal.brandOfferingId,
                currentApproved: bal.approved,
                proposedApproved: newApproved.toFixed(4),
                committedFloor: committedFloor.toFixed(4),
              },
            );
          }
        }
      }
    }

    const [row] = await executor
      .update(projectVariations)
      .set({
        status: 'customer_approved',
        customerEvidenceSnapshot: data.customerEvidenceSnapshot,
        ...(data.customerEvidenceFileId !== undefined ? { customerEvidenceFileId: data.customerEvidenceFileId } : {}),
        customerApprovedAt: data.customerApprovedAt,
        baselineUpdatedAt: now,
        updatedAt: now,
        rowVersion: sql`${projectVariations.rowVersion} + 1`,
      })
      .where(
        and(
          eq(projectVariations.companyId, companyId),
          eq(projectVariations.id, variationId),
          ...(expectedVersion !== undefined ? [eq(projectVariations.rowVersion, expectedVersion)] : []),
        ),
      )
      .returning();
    if (!row) return null;

    // Lock baseline FOR UPDATE & recompute revised_contract_value without altering original immutable quote snapshot
    const [baseline] = await executor
      .select({
        id: projectCommercialBaselines.id,
        originalContractValue: projectCommercialBaselines.originalContractValue,
        contractualCompletionDate: projectCommercialBaselines.contractualCompletionDate,
        quotationGrandTotal: quotationRevisions.grandTotal,
      })
      .from(projectCommercialBaselines)
      .innerJoin(quotationRevisions, eq(quotationRevisions.id, projectCommercialBaselines.quotationRevisionId))
      .where(and(eq(projectCommercialBaselines.companyId, companyId), eq(projectCommercialBaselines.projectId, row.projectId)))
      .for('update')
      .limit(1);

    const approvedVariations = await executor
      .select({ costImpactAmount: projectVariations.costImpactAmount })
      .from(projectVariations)
      .where(
        and(
          eq(projectVariations.companyId, companyId),
          eq(projectVariations.projectId, row.projectId),
          eq(projectVariations.status, 'customer_approved'),
        ),
      );

    const totalDelta = approvedVariations.reduce(
      (sum, v) => sum.plus(v.costImpactAmount ?? '0.00'),
      new Decimal(0),
    );

    const scheduleShift = Number(row.scheduleImpactDays ?? 0);
    if (baseline) {
      const original = new Decimal(baseline.originalContractValue ?? baseline.quotationGrandTotal ?? '0.00');
      const revised = original.plus(totalDelta);
      if (revised.lt(0)) {
        throw new AppError(
          'NEGATIVE_CONTRACT_VALUE',
          `Approving variation ${row.variationNumber} would make the revised contract value negative (${revised.toFixed(2)}).`,
          422,
        );
      }
      await executor
        .update(projectCommercialBaselines)
        .set({
          originalContractValue: original.toFixed(2),
          variationCostDelta: totalDelta.toFixed(2),
          revisedContractValue: revised.toFixed(2),
          ...(scheduleShift !== 0 && baseline.contractualCompletionDate
            ? { contractualCompletionDate: addDaysIso(baseline.contractualCompletionDate, scheduleShift) }
            : {}),
          rowVersion: sql`${projectCommercialBaselines.rowVersion} + 1`,
          updatedAt: now,
        })
        .where(eq(projectCommercialBaselines.id, baseline.id));
    }

    if (scheduleShift !== 0) {
      const [projRow] = await executor
        .select({ targetCompletionDate: projects.targetCompletionDate })
        .from(projects)
        .where(and(eq(projects.companyId, companyId), eq(projects.id, row.projectId)))
        .limit(1);
      if (projRow) {
        await executor
          .update(projects)
          .set({
            targetCompletionDate: addDaysIso(projRow.targetCompletionDate, scheduleShift),
            updatedAt: now,
            rowVersion: sql`${projects.rowVersion} + 1`,
          })
          .where(eq(projects.id, row.projectId));
      }
    }

    // Auto-create Variation billing entry when costImpactAmount != 0
    const impact = new Decimal(row.costImpactAmount ?? '0.00');
    const [projMeta] = await executor
      .select({ billingMode: projects.billingMode })
      .from(projects)
      .where(and(eq(projects.companyId, companyId), eq(projects.id, row.projectId)))
      .limit(1);

    if (projMeta?.billingMode === 'payment_schedule' && !impact.eq(0)) {
      const [existingVarPm] = await executor
        .select({ id: projectPaymentMilestones.id })
        .from(projectPaymentMilestones)
        .where(
          and(
            eq(projectPaymentMilestones.companyId, companyId),
            eq(projectPaymentMilestones.projectId, row.projectId),
            eq(projectPaymentMilestones.variationId, row.id),
          ),
        )
        .limit(1);
      if (!existingVarPm) {
        const existingPmRows = await executor
          .select({ orderIndex: projectPaymentMilestones.orderIndex })
          .from(projectPaymentMilestones)
          .where(
            and(
              eq(projectPaymentMilestones.companyId, companyId),
              eq(projectPaymentMilestones.projectId, row.projectId),
            ),
          );
        const maxPmOrder = existingPmRows.reduce((m, r) => Math.max(m, r.orderIndex ?? 0), 0);
        await executor.insert(projectPaymentMilestones).values({
          companyId,
          projectId: row.projectId,
          orderIndex: maxPmOrder + 1,
          rowType: impact.gt(0) ? 'variation_addition' : 'variation_credit',
          title: `${impact.gt(0) ? 'Variation' : 'Variation Credit'} ${row.variationNumber}: ${row.title}`.slice(
            0,
            180,
          ),
          billingPercentage: '0.00',
          amount: impact.toFixed(2),
          nonCashAmount: impact.toFixed(2),
          cashAmount: '0.00',
          triggerType: 'variation',
          billingStatus: impact.gt(0) ? 'ready_for_invoicing' : 'credited',
          variationId: row.id,
        });
      }
    } else if (impact.gt(0)) {
      const varMilestoneNumber = `MS-${row.variationNumber}`.slice(0, 40);
      const [existingVarMs] = await executor
        .select({ id: projectMilestones.id })
        .from(projectMilestones)
        .where(
          and(
            eq(projectMilestones.companyId, companyId),
            eq(projectMilestones.projectId, row.projectId),
            eq(projectMilestones.milestoneNumber, varMilestoneNumber),
          ),
        )
        .limit(1);

      if (!existingVarMs) {
        const existingMsRows = await executor
          .select({ orderIndex: projectMilestones.orderIndex })
          .from(projectMilestones)
          .where(and(eq(projectMilestones.companyId, companyId), eq(projectMilestones.projectId, row.projectId)));
        const maxOrder = existingMsRows.reduce(
          (max, m) => Math.max(max, m.orderIndex ?? 0),
          0,
        );
        await executor.insert(projectMilestones).values({
          companyId,
          projectId: row.projectId,
          milestoneNumber: varMilestoneNumber,
          name: `Variation: ${row.title}`.slice(0, 200),
          description: `Approved variation ${row.variationNumber} (${row.scopeDeltaSummary.slice(0, 400)}) [VARIATION_AMOUNT:${impact.toFixed(2)}]`,
          targetDate: todayStr,
          actualDate: todayStr,
          status: 'completed',
          billingPercentage: '0.00',
          billingStatus: 'ready_for_invoicing',
          billingReadyAt: now,
          orderIndex: maxOrder + 1,
        });
      }
    }

    if (data.actorUserId) {
      await recordAuditEvent(executor, {
        companyId,
        actorUserId: data.actorUserId,
        action: 'execution.variation_baseline_updated',
        targetType: 'project_variation',
        targetId: row.id,
        requestId: `var-approve-${row.id}`,
        metadata: {
          projectId: row.projectId,
          variationNumber: row.variationNumber,
          variationCostDelta: totalDelta.toFixed(2),
        },
      });
    }

    return row;
  }

  async revokeVariation(
    companyId: string,
    projectId: string,
    variationId: string,
    reason: string,
    actorUserId: string,
    executor: TxOrDb,
    expectedVersion?: number,
  ) {
    const [variation] = await executor
      .select()
      .from(projectVariations)
      .where(
        and(
          eq(projectVariations.companyId, companyId),
          eq(projectVariations.projectId, projectId),
          eq(projectVariations.id, variationId),
        ),
      )
      .for('update')
      .limit(1);

    if (!variation) {
      throw new AppError('NOT_FOUND', 'Variation record not found.', 404);
    }
    if (expectedVersion !== undefined && variation.rowVersion !== expectedVersion) {
      throw new AppError('STALE_VERSION', 'Variation was modified concurrently. Refresh and retry.', 409);
    }
    if (variation.status === 'superseded' || variation.status === 'rejected' || variation.status === 'revoked') {
      throw new AppError('CONFLICT', `Variation is already ${variation.status}.`, 409);
    }

    const wasCustomerApproved = variation.status === 'customer_approved';
    if (wasCustomerApproved) {
      const varMilestoneNumber = `MS-${variation.variationNumber}`.slice(0, 40);
      const [varMs] = await executor
        .select()
        .from(projectMilestones)
        .where(
          and(
            eq(projectMilestones.companyId, companyId),
            eq(projectMilestones.projectId, projectId),
            eq(projectMilestones.milestoneNumber, varMilestoneNumber),
          ),
        )
        .limit(1);

      if (varMs?.billingStatus === 'invoiced') {
        throw new AppError(
          'VARIATION_ALREADY_INVOICED',
          `Cannot revoke variation ${variation.variationNumber} because milestone ${varMs.milestoneNumber} has already been invoiced.`,
          409,
        );
      }

      if (varMs) {
        await executor
          .update(projectMilestones)
          .set({
            status: 'cancelled',
            billingStatus: 'not_applicable',
            billingPercentage: '0.00',
            billingReadyAt: null,
            cancelledAt: new Date(),
            cancelledBy: actorUserId,
            cancellationReason: `Variation revoked: ${reason}`,
            description: `${varMs.description ?? ''} [REVOKED: ${reason}]`.slice(0, 1000),
            updatedAt: new Date(),
            rowVersion: sql`${projectMilestones.rowVersion} + 1`,
          })
          .where(eq(projectMilestones.id, varMs.id));
      }

      const [varPm] = await executor
        .select()
        .from(projectPaymentMilestones)
        .where(
          and(
            eq(projectPaymentMilestones.companyId, companyId),
            eq(projectPaymentMilestones.projectId, projectId),
            eq(projectPaymentMilestones.variationId, variationId),
          ),
        )
        .limit(1);
      if (varPm) {
        if (varPm.billingStatus === 'invoiced' || varPm.invoiceId !== null) {
          throw new AppError(
            'VARIATION_ALREADY_INVOICED',
            `Cannot revoke variation ${variation.variationNumber} because its payment schedule row has already been invoiced.`,
            409,
          );
        }
        await executor
          .delete(projectPaymentMilestones)
          .where(eq(projectPaymentMilestones.id, varPm.id));
      }
    }

    const now = new Date();
    const [updated] = await executor
      .update(projectVariations)
      .set({
        status: 'revoked',
        designReviewNotes: `${variation.designReviewNotes ? `${variation.designReviewNotes} | ` : ''}Revoked: ${reason}`.slice(0, 1000),
        updatedAt: now,
        rowVersion: sql`${projectVariations.rowVersion} + 1`,
      })
      .where(eq(projectVariations.id, variationId))
      .returning();

    // Recompute baseline delta & reverse schedule shift cleanly after revocation
    const [baseline] = await executor
      .select({
        id: projectCommercialBaselines.id,
        originalContractValue: projectCommercialBaselines.originalContractValue,
        contractualCompletionDate: projectCommercialBaselines.contractualCompletionDate,
        quotationGrandTotal: quotationRevisions.grandTotal,
      })
      .from(projectCommercialBaselines)
      .innerJoin(quotationRevisions, eq(quotationRevisions.id, projectCommercialBaselines.quotationRevisionId))
      .where(and(eq(projectCommercialBaselines.companyId, companyId), eq(projectCommercialBaselines.projectId, projectId)))
      .for('update')
      .limit(1);

    const scheduleShift = wasCustomerApproved ? Number(variation.scheduleImpactDays ?? 0) : 0;
    if (baseline) {
      const remainingApproved = await executor
        .select({ costImpactAmount: projectVariations.costImpactAmount })
        .from(projectVariations)
        .where(
          and(
            eq(projectVariations.companyId, companyId),
            eq(projectVariations.projectId, projectId),
            eq(projectVariations.status, 'customer_approved'),
          ),
        );
      const totalDelta = remainingApproved.reduce(
        (sum, v) => sum.plus(v.costImpactAmount ?? '0.00'),
        new Decimal(0),
      );
      const original = new Decimal(baseline.originalContractValue ?? baseline.quotationGrandTotal ?? '0.00');
      const revised = original.plus(totalDelta);
      if (revised.lt(0)) {
        throw new AppError(
          'NEGATIVE_CONTRACT_VALUE',
          'Revoking this variation would make the revised contract value negative.',
          422,
        );
      }
      await executor
        .update(projectCommercialBaselines)
        .set({
          originalContractValue: original.toFixed(2),
          variationCostDelta: totalDelta.toFixed(2),
          revisedContractValue: revised.toFixed(2),
          ...(scheduleShift !== 0 && baseline.contractualCompletionDate
            ? { contractualCompletionDate: addDaysIso(baseline.contractualCompletionDate, -scheduleShift) }
            : {}),
          rowVersion: sql`${projectCommercialBaselines.rowVersion} + 1`,
          updatedAt: now,
        })
        .where(eq(projectCommercialBaselines.id, baseline.id));
    }

    if (scheduleShift !== 0) {
      const [projRow] = await executor
        .select({ targetCompletionDate: projects.targetCompletionDate })
        .from(projects)
        .where(and(eq(projects.companyId, companyId), eq(projects.id, projectId)))
        .limit(1);
      if (projRow) {
        await executor
          .update(projects)
          .set({
            targetCompletionDate: addDaysIso(projRow.targetCompletionDate, -scheduleShift),
            updatedAt: now,
            rowVersion: sql`${projects.rowVersion} + 1`,
          })
          .where(eq(projects.id, projectId));
      }
    }

    await recordAuditEvent(executor, {
      companyId,
      actorUserId,
      action: 'execution.variation_revoked',
      targetType: 'project_variation',
      targetId: variationId,
      requestId: `var-revoke-${variationId}`,
      metadata: { projectId, variationNumber: variation.variationNumber, reason },
    });

    return updated!;
  }

  async triggerVariationMaterialPlan(
    companyId: string,
    projectId: string,
    variationId: string,
    actorUserId: string,
    isAdmin: boolean,
    options: {
      mode: 'mir' | 'requisition' | 'auto';
      warehouseId?: string;
      purchaseManagerUserId?: string;
      deliveryLocation?: string;
      notes?: string;
    },
    executor: TxOrDb,
  ) {
    const [variation] = await executor
      .select()
      .from(projectVariations)
      .where(
        and(
          eq(projectVariations.companyId, companyId),
          eq(projectVariations.projectId, projectId),
          eq(projectVariations.id, variationId),
        ),
      )
      .for('update')
      .limit(1);

    if (!variation) {
      throw new AppError('NOT_FOUND', 'Variation not found.', 404);
    }
    if (variation.status !== 'customer_approved') {
      throw new AppError('CONFLICT', 'Only customer-approved variations can trigger extra material procurement/issue.', 409);
    }

    const extraItems = (variation.extraMaterialItems ?? []) as Array<{
      itemId: string;
      brandOfferingId?: string | null;
      unitId?: string | null;
      deltaQty: string;
      notes?: string;
    }>;
    if (extraItems.length === 0) {
      throw new AppError('VALIDATION_ERROR', 'Add at least one extra material item on this variation first.', 422);
    }

    const prevStatuses = (variation.materialPlanStatusJsonb ?? []) as Array<{
      lineIndex: number;
      itemId: string;
      brandOfferingId?: string | null;
      deltaQty: string;
      status: string;
      targetType?: string | null;
      targetId?: string | null;
      error?: string | null;
    }>;
    const completedSet = new Set(
      prevStatuses
        .filter((s) => s.status === 'fulfilled' || s.status === 'reduction_recorded')
        .map((s) => s.lineIndex),
    );
    const pendingEntries = extraItems
      .map((line, lineIndex) => ({ line, lineIndex }))
      .filter(({ lineIndex }) => !completedSet.has(lineIndex));

    if (variation.materialPlanTriggeredAt && pendingEntries.length === 0) {
      throw new AppError('CONFLICT', 'Extra material plan has already been completed for this variation.', 409);
    }

    const itemIds = Array.from(new Set(extraItems.map((i) => i.itemId)));
    const itemRows = await executor
      .select({
        id: items.id,
        code: items.code,
        name: items.name,
        specification: items.specification,
        unitId: items.unitId,
        unitSymbol: units.symbol,
      })
      .from(items)
      .innerJoin(units, eq(units.id, items.unitId))
      .where(and(eq(items.companyId, companyId), inArray(items.id, itemIds)));
    const itemMap = new Map(itemRows.map((r) => [r.id, r]));

    // Resolve central/default warehouse & main location if Store issuance is possible
    let warehouseRow: { id: string; name: string } | undefined;
    if (options.warehouseId) {
      const [wh] = await executor
        .select({ id: warehouses.id, name: warehouses.name })
        .from(warehouses)
        .where(and(eq(warehouses.companyId, companyId), eq(warehouses.id, options.warehouseId)))
        .limit(1);
      warehouseRow = wh;
    } else {
      const [wh] = await executor
        .select({ id: warehouses.id, name: warehouses.name })
        .from(warehouses)
        .where(and(eq(warehouses.companyId, companyId), eq(warehouses.isActive, 1)))
        .orderBy(asc(warehouses.createdAt))
        .limit(1);
      warehouseRow = wh;
    }

    const [mainLocation] = warehouseRow
      ? await executor
          .select()
          .from(stockLocations)
          .where(
            and(
              eq(stockLocations.companyId, companyId),
              eq(stockLocations.warehouseId, warehouseRow.id),
              eq(stockLocations.locationType, 'main'),
            ),
          )
          .limit(1)
      : [];

    const mirItems: Array<{ lineIndex: number; itemId: string; brandOfferingId: string | null; qty: Decimal; deltaQty: string; balanceId: string; unitId: string; balanceReserved: Decimal }> = [];
    const reqItems: Array<{ lineIndex: number; itemId: string; brandOfferingId: string | null; qty: Decimal; deltaQty: string; notes?: string }> = [];
    const nextStatusesMap = new Map(prevStatuses.map((s) => [s.lineIndex, s]));

    if (options.mode !== 'requisition' && warehouseRow && mainLocation) {
      const balances = await executor
        .select()
        .from(stockBalances)
        .where(
          and(
            eq(stockBalances.companyId, companyId),
            eq(stockBalances.warehouseId, warehouseRow.id),
            eq(stockBalances.locationId, mainLocation.id),
            inArray(stockBalances.itemId, itemIds),
          ),
        )
        .orderBy(asc(stockBalances.itemId))
        .for('update');

      for (const { line, lineIndex } of pendingEntries) {
        const needed = new Decimal(line.deltaQty);
        const itemMaster = itemMap.get(line.itemId);
        if (!itemMaster) {
          throw new AppError('VALIDATION_ERROR', `Unknown item ${line.itemId} in variation material items.`, 422);
        }
        if (needed.lt(0)) {
          // Scope reduction (-deltaQty): release matching unissued reservation qty where available
          let toRelease = needed.abs();
          const activeRes = await executor
            .select()
            .from(stockReservations)
            .where(
              and(
                eq(stockReservations.companyId, companyId),
                eq(stockReservations.projectId, projectId),
                eq(stockReservations.itemId, line.itemId),
                eq(stockReservations.status, 'active'),
              ),
            );
          for (const res of activeRes) {
            if (toRelease.lte(0)) break;
            const availRes = Decimal.max(0, new Decimal(res.quantityReserved).minus(res.quantityIssued));
            const rel = Decimal.min(toRelease, availRes);
            if (rel.gt(0)) {
              const remainingRes = new Decimal(res.quantityReserved).minus(rel);
              await executor
                .update(stockReservations)
                .set({
                  quantityReserved: remainingRes.gt(0) ? remainingRes.toFixed(4) : res.quantityIssued,
                  status: remainingRes.lte(new Decimal(res.quantityIssued)) ? 'released' : 'active',
                  updatedAt: new Date(),
                })
                .where(eq(stockReservations.id, res.id));
              await executor
                .update(stockBalances)
                .set({
                  quantityReserved: sql`GREATEST(0, ${stockBalances.quantityReserved} - ${rel.toFixed(4)})`,
                  updatedAt: new Date(),
                })
                .where(
                  and(
                    eq(stockBalances.companyId, companyId),
                    eq(stockBalances.warehouseId, res.warehouseId),
                    eq(stockBalances.itemId, line.itemId),
                  ),
                );
              toRelease = toRelease.minus(rel);
            }
          }
          nextStatusesMap.set(lineIndex, {
            lineIndex,
            itemId: line.itemId,
            brandOfferingId: line.brandOfferingId ?? null,
            deltaQty: line.deltaQty,
            status: 'reduction_recorded',
            targetType: toRelease.gt(0) ? 'site_return_or_po_reduction_advisory' : 'reservation_reduced',
            targetId: null,
            error: toRelease.gt(0)
              ? `Remaining ${toRelease.toFixed(4)} requires Site Return (RTN) or PO short-close.`
              : null,
          });
          continue;
        }

        const bal = balances.find(
          (b) =>
            b.itemId === line.itemId &&
            (line.brandOfferingId ? b.brandOfferingId === line.brandOfferingId : b.brandOfferingId === null),
        );
        const free = bal ? Decimal.max(new Decimal(0), new Decimal(bal.quantityOnHand).minus(bal.quantityReserved)) : new Decimal(0);
        const issueQty = options.mode === 'mir' ? Decimal.min(needed, free) : Decimal.min(needed, free);
        const shortfall = needed.minus(issueQty);

        if (issueQty.gt(0) && bal) {
          mirItems.push({
            lineIndex,
            itemId: line.itemId,
            brandOfferingId: line.brandOfferingId ?? null,
            qty: issueQty,
            deltaQty: line.deltaQty,
            balanceId: bal.id,
            unitId: line.unitId ?? itemMaster.unitId,
            balanceReserved: new Decimal(bal.quantityReserved),
          });
        }
        if (shortfall.gt(0)) {
          reqItems.push({
            lineIndex,
            itemId: line.itemId,
            brandOfferingId: line.brandOfferingId ?? null,
            qty: shortfall,
            deltaQty: line.deltaQty,
            notes: line.notes,
          });
        }
      }
    } else {
      for (const { line, lineIndex } of pendingEntries) {
        const needed = new Decimal(line.deltaQty);
        if (needed.lt(0)) {
          nextStatusesMap.set(lineIndex, {
            lineIndex,
            itemId: line.itemId,
            brandOfferingId: line.brandOfferingId ?? null,
            deltaQty: line.deltaQty,
            status: 'reduction_recorded',
            targetType: 'site_return_or_po_reduction_advisory',
            targetId: null,
            error: 'Requires Site Return (RTN) or PO amendment.',
          });
        } else {
          reqItems.push({
            lineIndex,
            itemId: line.itemId,
            brandOfferingId: line.brandOfferingId ?? null,
            qty: needed,
            deltaQty: line.deltaQty,
            notes: line.notes,
          });
        }
      }
    }

    let createdMir: { id: string; mirNumber: string } | null = null;
    if (mirItems.length > 0 && warehouseRow) {
      const [baseline] = await executor
        .select({ quotationRevisionId: projectCommercialBaselines.quotationRevisionId })
        .from(projectCommercialBaselines)
        .where(and(eq(projectCommercialBaselines.companyId, companyId), eq(projectCommercialBaselines.projectId, projectId)))
        .limit(1);
      const mirNumber = await this.allocateDocumentNumber(companyId, 'MATERIAL_ISSUE_REQUEST', 'MIR', executor);
      const [mir] = await executor
        .insert(materialIssueRequests)
        .values({
          companyId,
          mirNumber,
          projectId,
          quotationRevisionId: baseline?.quotationRevisionId ?? null,
          warehouseId: warehouseRow.id,
          requestedByUserId: actorUserId,
          status: 'open',
          notes: options.notes ?? `Variation ${variation.variationNumber}: ${variation.title}`,
        })
        .returning();

      for (const [idx, m] of mirItems.entries()) {
        await executor
          .update(stockBalances)
          .set({
            quantityReserved: m.balanceReserved.plus(m.qty).toFixed(4),
            updatedAt: new Date(),
            rowVersion: sql`${stockBalances.rowVersion} + 1`,
          })
          .where(eq(stockBalances.id, m.balanceId));

        const reservationNumber = await this.allocateDocumentNumber(companyId, 'STOCK_RESERVATION', 'RES', executor);
        const [resRow] = await executor
          .insert(stockReservations)
          .values({
            companyId,
            reservationNumber,
            projectId,
            warehouseId: warehouseRow.id,
            itemId: m.itemId,
            brandOfferingId: m.brandOfferingId,
            quantityReserved: m.qty.toFixed(4),
            reservedByUserId: actorUserId,
          })
          .returning();

        await executor.insert(materialIssueRequestLines).values({
          companyId,
          mirId: mir!.id,
          lineNumber: idx + 1,
          quotationLineId: null,
          itemId: m.itemId,
          brandOfferingId: m.brandOfferingId,
          unitId: m.unitId,
          requestedQty: m.qty.toFixed(4),
          reservedQty: m.qty.toFixed(4),
          reservationId: resRow?.id ?? null,
        });

        nextStatusesMap.set(m.lineIndex, {
          lineIndex: m.lineIndex,
          itemId: m.itemId,
          brandOfferingId: m.brandOfferingId,
          deltaQty: m.deltaQty,
          status: reqItems.some((r) => r.lineIndex === m.lineIndex) ? 'partial_shortfall' : 'fulfilled',
          targetType: 'mir',
          targetId: mir!.id,
          error: null,
        });
      }
      createdMir = { id: mir!.id, mirNumber: mir!.mirNumber };
    }

    let createdReq: { id: string; requisitionNumber: string } | null = null;
    if (reqItems.length > 0) {
      const mgrRows = await executor
        .select({ userId: users.id })
        .from(users)
        .where(and(eq(users.companyId, companyId), eq(users.status, 'active')));
      const purchaseManagerUserId =
        options.purchaseManagerUserId ??
        mgrRows.find((u) => u.userId !== actorUserId)?.userId ??
        (isAdmin ? actorUserId : undefined);
      if (!purchaseManagerUserId) {
        throw new AppError(
          'VALIDATION_ERROR',
          'A distinct Purchase Manager account is required to raise a supplementary variation requisition.',
          422,
        );
      }

      const requisitionNumber = await this.allocateDocumentNumber(companyId, 'REQUISITION', 'REQ', executor);
      const [reqRow] = await executor
        .insert(procurementRequisitions)
        .values({
          companyId,
          requisitionNumber,
          projectId,
          boqRevisionId: variation.revisedBoqRevisionId ?? null,
          title: `Variation ${variation.variationNumber} Extra Material`,
          buyerUserId: actorUserId,
          purchaseManagerUserId,
          requiredBy: addDaysIso(getBusinessDayString(new Date()), 7),
          deliveryLocation: options.deliveryLocation ?? warehouseRow?.name ?? 'Project Site Store',
          notes: options.notes ?? `Triggered from customer-approved variation ${variation.variationNumber}`,
        })
        .returning();

      await executor.insert(procurementRequisitionLines).values(
        reqItems.map((item, idx) => {
          const master = itemMap.get(item.itemId)!;
          return {
            companyId,
            requisitionId: reqRow!.id,
            boqLineId: null,
            lineNumber: idx + 1,
            itemId: item.itemId,
            brandOfferingId: item.brandOfferingId,
            itemCodeSnapshot: master.code,
            itemNameSnapshot: master.name,
            specificationSnapshot: item.notes || master.specification || variation.scopeDeltaSummary.slice(0, 500),
            unitId: master.unitId,
            unitSymbolSnapshot: master.unitSymbol,
            quantity: item.qty.toFixed(4),
            projectAllocationQty: item.qty.toFixed(4),
            storeReplenishmentQty: '0.0000',
            destinationType: 'direct_to_site' as const,
          };
        }),
      );
      createdReq = { id: reqRow!.id, requisitionNumber: reqRow!.requisitionNumber };
      for (const reqItem of reqItems) {
        nextStatusesMap.set(reqItem.lineIndex, {
          lineIndex: reqItem.lineIndex,
          itemId: reqItem.itemId,
          brandOfferingId: reqItem.brandOfferingId,
          deltaQty: reqItem.deltaQty,
          status: 'fulfilled',
          targetType: 'requisition',
          targetId: reqRow!.id,
          error: null,
        });
      }
    }

    const materialPlanStatusJsonb = Array.from(nextStatusesMap.values()).sort(
      (a, b) => a.lineIndex - b.lineIndex,
    );
    const now = new Date();
    await executor
      .update(projectVariations)
      .set({
        materialPlanTriggeredAt: now,
        linkedRequisitionId: createdReq?.id ?? variation.linkedRequisitionId ?? null,
        materialPlanStatusJsonb,
        updatedAt: now,
        rowVersion: sql`${projectVariations.rowVersion} + 1`,
      })
      .where(eq(projectVariations.id, variationId));

    await recordAuditEvent(executor, {
      companyId,
      actorUserId,
      action: 'execution.variation_material_plan_triggered',
      targetType: 'project_variation',
      targetId: variationId,
      requestId: `var-mat-${variationId}`,
      metadata: {
        projectId,
        variationNumber: variation.variationNumber,
        mirId: createdMir?.id ?? null,
        mirNumber: createdMir?.mirNumber ?? null,
        requisitionId: createdReq?.id ?? null,
        requisitionNumber: createdReq?.requisitionNumber ?? null,
        lineStatusesCount: materialPlanStatusJsonb.length,
      },
    });

    return {
      variationId,
      mir: createdMir,
      requisition: createdReq,
      materialPlanStatus: materialPlanStatusJsonb,
    };
  }

  // --- Expenses ---

  async listExpenses(companyId: string, projectId: string) {
    return this.db
      .select({
        id: projectExpenses.id,
        projectId: projectExpenses.projectId,
        expenseNumber: projectExpenses.expenseNumber,
        category: projectExpenses.category,
        amount: projectExpenses.amount,
        expenseDate: projectExpenses.expenseDate,
        description: projectExpenses.description,
        receiptFileId: projectExpenses.receiptFileId,
        receiptFileUrl: projectExpenses.receiptFileUrl,
        paymentMode: projectExpenses.paymentMode,
        linkedVendorBillId: projectExpenses.linkedVendorBillId,
        approvalThresholdTier: projectExpenses.approvalThresholdTier,
        status: projectExpenses.status,
        submittedByUserId: projectExpenses.submittedByUserId,
        submittedByName: users.name,
        approvedByUserId: projectExpenses.approvedByUserId,
        approvedAt: projectExpenses.approvedAt,
        reviewNotes: projectExpenses.reviewNotes,
        cancelledAt: projectExpenses.cancelledAt,
        cancellationReason: projectExpenses.cancellationReason,
        rowVersion: projectExpenses.rowVersion,
        createdAt: projectExpenses.createdAt,
      })
      .from(projectExpenses)
      .innerJoin(users, eq(users.id, projectExpenses.submittedByUserId))
      .where(and(eq(projectExpenses.companyId, companyId), eq(projectExpenses.projectId, projectId)))
      .orderBy(desc(projectExpenses.expenseDate), desc(projectExpenses.createdAt));
  }

  async findExpense(companyId: string, expenseId: string) {
    const [row] = await this.db
      .select()
      .from(projectExpenses)
      .where(and(eq(projectExpenses.companyId, companyId), eq(projectExpenses.id, expenseId)))
      .limit(1);
    return row ?? null;
  }

  async createExpense(
    data: {
      companyId: string;
      projectId: string;
      expenseNumber: string;
      category: string;
      amount: string;
      expenseDate: string;
      description: string;
      paymentMode?: string;
      linkedVendorBillId?: string | null;
      approvalThresholdTier?: string | null;
      receiptFileId?: string | null;
      receiptFileUrl?: string | null;
      submittedByUserId: string;
    },
    executor: TxOrDb = this.db,
  ) {
    const [row] = await executor
      .insert(projectExpenses)
      .values(data)
      .returning();
    return row!;
  }

  async getExpenseValidationContext(
    companyId: string,
    projectId: string,
    submittedByUserId: string,
    category: string,
    amountStr: string,
    expenseDate: string,
    linkedVendorBillId: string | null | undefined,
    executor: TxOrDb = this.db,
  ) {
    const minDate = addDaysIso(expenseDate, -7);
    const maxDate = addDaysIso(expenseDate, 7);

    const [settingsRows, dupRows] = await Promise.all([
      executor
        .select({ expenseReceiptThreshold: companyCommercialSettings.expenseReceiptThreshold })
        .from(companyCommercialSettings)
        .where(eq(companyCommercialSettings.companyId, companyId))
        .limit(1),
      executor
        .select({ id: projectExpenses.id, expenseNumber: projectExpenses.expenseNumber, expenseDate: projectExpenses.expenseDate })
        .from(projectExpenses)
        .where(
          and(
            eq(projectExpenses.companyId, companyId),
            eq(projectExpenses.projectId, projectId),
            eq(projectExpenses.submittedByUserId, submittedByUserId),
            eq(projectExpenses.category, category),
            eq(projectExpenses.amount, amountStr),
            sql`${projectExpenses.expenseDate} between ${minDate} and ${maxDate}`,
            sql`${projectExpenses.status} not in ('rejected', 'cancelled')`,
          ),
        )
        .limit(1),
    ]);

    let billValid = true;
    let billAlreadyLinked = false;
    if (linkedVendorBillId) {
      const [billRow] = await executor
        .select({ id: vendorBills.id, status: vendorBills.status })
        .from(vendorBills)
        .where(
          and(
            eq(vendorBills.companyId, companyId),
            eq(vendorBills.projectId, projectId),
            eq(vendorBills.id, linkedVendorBillId),
            ne(vendorBills.status, 'cancelled'),
          ),
        )
        .limit(1);
      billValid = Boolean(billRow);
      if (billValid) {
        const [linkedExp] = await executor
          .select({ id: projectExpenses.id })
          .from(projectExpenses)
          .where(
            and(
              eq(projectExpenses.companyId, companyId),
              eq(projectExpenses.linkedVendorBillId, linkedVendorBillId),
              sql`${projectExpenses.status} not in ('rejected', 'cancelled')`,
            ),
          )
          .limit(1);
        billAlreadyLinked = Boolean(linkedExp);
      }
    }

    return {
      expenseReceiptThreshold: settingsRows[0]?.expenseReceiptThreshold ?? '500.00',
      duplicateExpense: dupRows[0] ?? null,
      billValid,
      billAlreadyLinked,
    };
  }

  async transitionVariationStatus(
    companyId: string,
    variationId: string,
    data: Partial<typeof projectVariations.$inferInsert>,
    executor: TxOrDb = this.db,
    expectedVersion?: number,
  ) {
    const [row] = await executor
      .update(projectVariations)
      .set({
        ...data,
        updatedAt: new Date(),
        rowVersion: sql`${projectVariations.rowVersion} + 1`,
      })
      .where(
        and(
          eq(projectVariations.companyId, companyId),
          eq(projectVariations.id, variationId),
          ...(expectedVersion !== undefined ? [eq(projectVariations.rowVersion, expectedVersion)] : []),
        ),
      )
      .returning();
    return row ?? null;
  }

  async cancelDelay(
    companyId: string,
    delayId: string,
    actorUserId: string,
    reason: string,
    executor: TxOrDb = this.db,
    expectedVersion?: number,
  ) {
    const [row] = await executor
      .update(projectDelays)
      .set({
        status: 'cancelled',
        cancelledAt: new Date(),
        cancelledBy: actorUserId,
        cancellationReason: reason,
        updatedAt: new Date(),
        rowVersion: sql`${projectDelays.rowVersion} + 1`,
      })
      .where(
        and(
          eq(projectDelays.companyId, companyId),
          eq(projectDelays.id, delayId),
          ...(expectedVersion !== undefined ? [eq(projectDelays.rowVersion, expectedVersion)] : []),
        ),
      )
      .returning();
    return row ?? null;
  }

  async cancelExpense(
    companyId: string,
    expenseId: string,
    actorUserId: string,
    reason: string,
    executor: TxOrDb = this.db,
    expectedVersion?: number,
  ) {
    const [row] = await executor
      .update(projectExpenses)
      .set({
        status: 'cancelled',
        cancelledAt: new Date(),
        cancelledBy: actorUserId,
        cancellationReason: reason,
        updatedAt: new Date(),
        rowVersion: sql`${projectExpenses.rowVersion} + 1`,
      })
      .where(
        and(
          eq(projectExpenses.companyId, companyId),
          eq(projectExpenses.id, expenseId),
          ...(expectedVersion !== undefined ? [eq(projectExpenses.rowVersion, expectedVersion)] : []),
        ),
      )
      .returning();
    return row ?? null;
  }

  async reviewExpense(
    companyId: string,
    expenseId: string,
    status: 'approved' | 'rejected',
    approvedByUserId: string,
    reviewNotes?: string | null,
    executor: TxOrDb = this.db,
    expectedVersion?: number,
  ) {
    const [row] = await executor
      .update(projectExpenses)
      .set({
        status,
        approvedByUserId,
        approvedAt: new Date(),
        reviewNotes: reviewNotes ?? null,
        updatedAt: new Date(),
        rowVersion: sql`${projectExpenses.rowVersion} + 1`,
      })
      .where(
        and(
          eq(projectExpenses.companyId, companyId),
          eq(projectExpenses.id, expenseId),
          ...(expectedVersion !== undefined ? [eq(projectExpenses.rowVersion, expectedVersion)] : []),
        ),
      )
      .returning();
    return row ?? null;
  }

  async cancelMilestone(
    companyId: string,
    milestoneId: string,
    actorUserId: string,
    reason: string,
    executor: TxOrDb = this.db,
    expectedVersion?: number,
  ) {
    const [row] = await executor
      .update(projectMilestones)
      .set({
        status: 'cancelled',
        billingStatus: 'not_applicable',
        cancelledAt: new Date(),
        cancelledBy: actorUserId,
        cancellationReason: reason,
        updatedAt: new Date(),
        rowVersion: sql`${projectMilestones.rowVersion} + 1`,
      })
      .where(
        and(
          eq(projectMilestones.companyId, companyId),
          eq(projectMilestones.id, milestoneId),
          ...(expectedVersion !== undefined ? [eq(projectMilestones.rowVersion, expectedVersion)] : []),
        ),
      )
      .returning();
    return row ?? null;
  }

  async cancelTask(
    companyId: string,
    taskId: string,
    actorUserId: string,
    reason: string,
    executor: TxOrDb = this.db,
    expectedVersion?: number,
  ) {
    const [row] = await executor
      .update(projectTasks)
      .set({
        status: 'cancelled',
        cancelledAt: new Date(),
        cancelledBy: actorUserId,
        cancellationReason: reason,
        updatedAt: new Date(),
        rowVersion: sql`${projectTasks.rowVersion} + 1`,
      })
      .where(
        and(
          eq(projectTasks.companyId, companyId),
          eq(projectTasks.id, taskId),
          ...(expectedVersion !== undefined ? [eq(projectTasks.rowVersion, expectedVersion)] : []),
        ),
      )
      .returning();
    return row ?? null;
  }
}

