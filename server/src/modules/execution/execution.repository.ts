import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, ne, sql } from 'drizzle-orm';
import { Decimal } from 'decimal.js';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { AppError } from '../../core/errors/appError.js';
import { administratorScope } from '../../core/security/administrator.js';
import { createAuthRepository } from '../auth/auth.repository.js';
import { createNotificationRepository } from '../notifications/notification.repository.js';
import { recordAuditEvent } from '../platform/auditWriter.js';
import {
  brands,
  dailyProgressReports,
  dailyReportMaterialConsumption,
  dailyReportRevisions,
  dailyReportTaskProgress,
  documentCounters,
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
  projects,
  projectTasks,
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
      .leftJoin(
        projectMembers,
        and(
          eq(projectMembers.projectId, projects.id),
          eq(projectMembers.userId, userId),
          eq(projectMembers.companyId, companyId),
        ),
      )
      .where(
        and(
          eq(projects.companyId, companyId),
          eq(projects.id, projectId),
          sql`(${projectMembers.userId} is not null or ${administratorScope(companyId, userId)})`,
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
  ) {
    const [row] = await executor
      .update(projectMilestones)
      .set({
        ...data,
        updatedAt: new Date(),
        rowVersion: sql`${projectMilestones.rowVersion} + 1`,
      })
      .where(and(eq(projectMilestones.companyId, companyId), eq(projectMilestones.id, milestoneId)))
      .returning();
    return row ?? null;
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

    return this.db
      .select({
        id: projectTasks.id,
        projectId: projectTasks.projectId,
        milestoneId: projectTasks.milestoneId,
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
  }

  async findTask(companyId: string, taskId: string) {
    const [row] = await this.db
      .select({
        id: projectTasks.id,
        projectId: projectTasks.projectId,
        milestoneId: projectTasks.milestoneId,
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

    return row ?? null;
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
  ) {
    const [row] = await executor
      .update(projectTasks)
      .set({
        ...data,
        updatedAt: new Date(),
        rowVersion: sql`${projectTasks.rowVersion} + 1`,
      })
      .where(and(eq(projectTasks.companyId, companyId), eq(projectTasks.id, taskId)))
      .returning();
    return row ?? null;
  }

  async getOverallProgress(companyId: string, projectId: string) {
    const tasks = await this.db
      .select({
        progress: projectTasks.progressPercentage,
        weight: projectTasks.weightage,
      })
      .from(projectTasks)
      .where(and(eq(projectTasks.companyId, companyId), eq(projectTasks.projectId, projectId)));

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
        status: dailyProgressReports.status,
        currentRevisionNumber: dailyProgressReports.currentRevisionNumber,
        siteEngineerUserId: dailyProgressReports.siteEngineerUserId,
        siteEngineerName: users.name,
        submittedAt: dailyProgressReports.submittedAt,
        reviewedAt: dailyProgressReports.reviewedAt,
        reviewNotes: dailyProgressReports.reviewNotes,
        createdAt: dailyProgressReports.createdAt,
      })
      .from(dailyProgressReports)
      .innerJoin(users, eq(users.id, dailyProgressReports.siteEngineerUserId))
      .where(and(eq(dailyProgressReports.companyId, companyId), eq(dailyProgressReports.projectId, projectId)))
      .orderBy(desc(dailyProgressReports.reportDate), desc(dailyProgressReports.createdAt))
      .limit(limit)
      .offset(offset);
  }

  async findDailyReportByDate(companyId: string, projectId: string, reportDate: string) {
    const [row] = await this.db
      .select()
      .from(dailyProgressReports)
      .where(
        and(
          eq(dailyProgressReports.companyId, companyId),
          eq(dailyProgressReports.projectId, projectId),
          eq(dailyProgressReports.reportDate, reportDate),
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

    return report!;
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

    return report!;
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
  ) {
    const [row] = await executor
      .update(projectDelays)
      .set({
        status,
        reviewedByUserId,
        reviewNotes,
        reviewedAt: new Date(),
        cascadeApplied,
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
    if (delayDays <= 0) return { shiftedMilestones: 0, shiftedTasks: 0 };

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
            ),
          )
          .orderBy(asc(projectMilestones.orderIndex));

        for (const ms of subsequentMilestones) {
          shiftedMilestoneIds.add(ms.id);
          await executor
            .update(projectMilestones)
            .set({
              targetDate: addDaysIso(ms.targetDate, delayDays),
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
      if (t.milestoneId && shiftedMilestoneIds.has(t.milestoneId) && t.status !== 'completed') {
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
        if (child.dependsOnTaskId === currentId && !tasksToShift.has(child.id) && child.status !== 'completed') {
          tasksToShift.add(child.id);
          queue.push(child.id);
        }
      }
    }

    let shiftedTasks = 0;
    for (const t of allTasks) {
      if (!tasksToShift.has(t.id) || t.status === 'completed') continue;
      const nextStart = t.status === 'not_started' ? addDaysIso(t.plannedStartDate, delayDays) : t.plannedStartDate;
      const candidateEnd = addDaysIso(t.plannedEndDate, delayDays);
      const nextEnd = candidateEnd < nextStart ? nextStart : candidateEnd;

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

    if (shiftedMilestones > 0 || shiftedTasks > 0) {
      await recordAuditEvent(executor, {
        companyId,
        actorUserId,
        action: 'execution.delay_schedule_cascaded',
        targetType: 'project_delay',
        targetId: delayId,
        requestId: `delay-cascade-${delayId}`,
        metadata: { projectId, delayDays, shiftedMilestones, shiftedTasks },
      });
    }

    return { shiftedMilestones, shiftedTasks };
  }

  // --- Variations ---

  async listVariations(companyId: string, projectId: string) {
    return this.db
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
        customerApprovedAt: projectVariations.customerApprovedAt,
        revisedBoqRevisionId: projectVariations.revisedBoqRevisionId,
        revisedDesignRevisionId: projectVariations.revisedDesignRevisionId,
        baselineUpdatedAt: projectVariations.baselineUpdatedAt,
        extraMaterialItems: projectVariations.extraMaterialItems,
        materialPlanTriggeredAt: projectVariations.materialPlanTriggeredAt,
        linkedRequisitionId: projectVariations.linkedRequisitionId,
        createdAt: projectVariations.createdAt,
      })
      .from(projectVariations)
      .innerJoin(users, eq(users.id, projectVariations.initiatorUserId))
      .where(and(eq(projectVariations.companyId, companyId), eq(projectVariations.projectId, projectId)))
      .orderBy(desc(projectVariations.createdAt));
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
        customerApprovedAt: projectVariations.customerApprovedAt,
        revisedBoqRevisionId: projectVariations.revisedBoqRevisionId,
        revisedDesignRevisionId: projectVariations.revisedDesignRevisionId,
        baselineUpdatedAt: projectVariations.baselineUpdatedAt,
        extraMaterialItems: projectVariations.extraMaterialItems,
        materialPlanTriggeredAt: projectVariations.materialPlanTriggeredAt,
        linkedRequisitionId: projectVariations.linkedRequisitionId,
        rowVersion: projectVariations.rowVersion,
        createdAt: projectVariations.createdAt,
      })
      .from(projectVariations)
      .innerJoin(users, eq(users.id, projectVariations.initiatorUserId))
      .where(and(eq(projectVariations.companyId, companyId), eq(projectVariations.id, variationId)))
      .limit(1);

    return row ?? null;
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
        notes?: string;
      }>;
    },
    executor: TxOrDb = this.db,
  ) {
    const [row] = await executor
      .insert(projectVariations)
      .values(data)
      .returning();
    return row!;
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
      customerApprovedAt: Date;
      actorUserId?: string;
    },
    executor: TxOrDb = this.db,
  ) {
    const now = new Date();
    const [row] = await executor
      .update(projectVariations)
      .set({
        status: 'customer_approved',
        customerEvidenceSnapshot: data.customerEvidenceSnapshot,
        customerApprovedAt: data.customerApprovedAt,
        baselineUpdatedAt: now,
        updatedAt: now,
        rowVersion: sql`${projectVariations.rowVersion} + 1`,
      })
      .where(and(eq(projectVariations.companyId, companyId), eq(projectVariations.id, variationId)))
      .returning();
    if (!row) return null;

    // Recompute revised_contract_value on commercial baseline without altering original immutable quote snapshot
    const [baseline] = await executor
      .select({
        id: projectCommercialBaselines.id,
        originalContractValue: projectCommercialBaselines.originalContractValue,
        quotationGrandTotal: quotationRevisions.grandTotal,
      })
      .from(projectCommercialBaselines)
      .innerJoin(quotationRevisions, eq(quotationRevisions.id, projectCommercialBaselines.quotationRevisionId))
      .where(and(eq(projectCommercialBaselines.companyId, companyId), eq(projectCommercialBaselines.projectId, row.projectId)))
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

    if (baseline) {
      const original = new Decimal(baseline.originalContractValue ?? baseline.quotationGrandTotal ?? '0.00');
      const revised = original.plus(totalDelta);
      await executor
        .update(projectCommercialBaselines)
        .set({
          originalContractValue: original.toFixed(2),
          variationCostDelta: totalDelta.toFixed(2),
          revisedContractValue: revised.toFixed(2),
          updatedAt: now,
        })
        .where(eq(projectCommercialBaselines.id, baseline.id));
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
    if (variation.materialPlanTriggeredAt) {
      throw new AppError('CONFLICT', 'Extra material plan has already been triggered for this variation.', 409);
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

    const mirItems: Array<{ itemId: string; brandOfferingId: string | null; qty: Decimal; balanceId: string; unitId: string; balanceReserved: Decimal }> = [];
    const reqItems: Array<{ itemId: string; brandOfferingId: string | null; qty: Decimal; notes?: string }> = [];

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

      for (const line of extraItems) {
        const needed = new Decimal(line.deltaQty);
        const bal = balances.find(
          (b) =>
            b.itemId === line.itemId &&
            (line.brandOfferingId ? b.brandOfferingId === line.brandOfferingId : b.brandOfferingId === null),
        );
        const itemMaster = itemMap.get(line.itemId);
        if (!itemMaster) {
          throw new AppError('VALIDATION_ERROR', `Unknown item ${line.itemId} in variation material items.`, 422);
        }
        const free = bal ? Decimal.max(new Decimal(0), new Decimal(bal.quantityOnHand).minus(bal.quantityReserved)) : new Decimal(0);
        const issueQty = Decimal.min(needed, free);
        const shortfall = needed.minus(issueQty);

        if (issueQty.gt(0) && bal) {
          mirItems.push({
            itemId: line.itemId,
            brandOfferingId: line.brandOfferingId ?? null,
            qty: issueQty,
            balanceId: bal.id,
            unitId: line.unitId ?? itemMaster.unitId,
            balanceReserved: new Decimal(bal.quantityReserved),
          });
        }
        if (shortfall.gt(0)) {
          reqItems.push({
            itemId: line.itemId,
            brandOfferingId: line.brandOfferingId ?? null,
            qty: shortfall,
            notes: line.notes,
          });
        }
      }
    } else {
      for (const line of extraItems) {
        reqItems.push({
          itemId: line.itemId,
          brandOfferingId: line.brandOfferingId ?? null,
          qty: new Decimal(line.deltaQty),
          notes: line.notes,
        });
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
          requiredBy: addDaysIso(new Date().toISOString().slice(0, 10), 7),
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
    }

    const now = new Date();
    await executor
      .update(projectVariations)
      .set({
        materialPlanTriggeredAt: now,
        linkedRequisitionId: createdReq?.id ?? null,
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
      },
    });

    return {
      variationId,
      mir: createdMir,
      requisition: createdReq,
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
        receiptFileUrl: projectExpenses.receiptFileUrl,
        status: projectExpenses.status,
        submittedByUserId: projectExpenses.submittedByUserId,
        submittedByName: users.name,
        approvedByUserId: projectExpenses.approvedByUserId,
        approvedAt: projectExpenses.approvedAt,
        reviewNotes: projectExpenses.reviewNotes,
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

  async reviewExpense(
    companyId: string,
    expenseId: string,
    status: 'approved' | 'rejected',
    approvedByUserId: string,
    reviewNotes?: string | null,
    executor: TxOrDb = this.db,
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
      .where(and(eq(projectExpenses.companyId, companyId), eq(projectExpenses.id, expenseId)))
      .returning();
    return row ?? null;
  }
}

