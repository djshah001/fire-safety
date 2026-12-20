import { createHash } from "node:crypto";
import { Decimal } from "decimal.js";
import { and, count, desc, eq, gt, inArray, isNotNull, isNull, lt, lte, ne, or, sql } from "drizzle-orm";
import {
  AppError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from "../../core/errors/appError.js";
import { db, type Database } from "../../infrastructure/database/db.js";
import {
  creditNotes,
  dailyProgressReports,
  deliveryChallans,
  discrepancyReports,
  documentCounters,
  invoiceLines,
  invoices,
  projectCommercialBaselines,
  projectDelays,
  projectExpenses,
  projectHandoverRecords,
  projectMembers,
  projectMilestones,
  projectPaymentMilestones,
  projectPunchItems,
  projectReviewDelegates,
  projectTasks,
  projectVariations,
  purchaseOrderLines,
  purchaseOrders,
  qualityInspections,
  receipts,
  siteReturns,
  stockBalances,
  stockLocations,
  stockReservations,
} from "../../infrastructure/database/schema/index.js";
import { isAdministrator } from "../../core/security/administrator.js";
import { createAuthRepository } from "../auth/auth.repository.js";
import { hasPermission } from "../auth/auth.middleware.js";
import type { AuthenticatedPrincipal } from "../auth/auth.types.js";
import { createCrmRepository } from '../crm/crm.repository.js';
import { createEngineeringRepository } from '../engineering/engineering.repository.js';
import { createNotificationRepository } from '../notifications/notification.repository.js';
import { QualityRepository } from '../quality/quality.repository.js';
import { systemPacksService } from '../execution/systemPacks.service.js';
import {
  paymentScheduleService,
  type PaymentScheduleStartRowInput,
} from '../finance/paymentSchedule.service.js';
import {
  formatCompanyPrefixedCode,
  resolveCompanyDocumentPrefix,
} from '../../infrastructure/documents/documentNumberPrefix.js';
import { isCompanyManagementOrAdmin } from '../platform/auditWriter.js';
import { getBusinessDayString } from '../platform/platform.businessDays.js';
import { createProjectRepository } from './project.repository.js';
import { assertProjectWritable } from './projectWriteLock.js';

type StartInput = {
  title: string;
  designRevisionId: string;
  boqRevisionId?: string;
  manualFulfillmentPlan?: boolean;
  projectManagerUserId: string;
  memberUserIds: string[];
  startDate: string;
  targetCompletionDate: string;
  contractualCompletionDate?: string;
  ldEnabled?: boolean;
  ldRatePercentPerWeek?: string;
  ldCapPercent?: string;
  retentionPercent?: string;
  startReason: string;
  allowBackdateOverride?: boolean;
  backdateOverrideReason?: string;
  billingMode?: 'payment_schedule' | 'legacy_milestone';
  selectedPackIds?: string[];
  paceFactor?: number;
  paymentScheduleRows?: PaymentScheduleStartRowInput[];
  idempotencyKey: string;
};

type SettlementLineInput = {
  description: string;
  hsnSacCode?: string;
  taxableAmount: string;
  gstRatePercent: string;
};

function payloadHash(input: StartInput) {
  return createHash('sha256')
    .update(
      JSON.stringify({
        ...input,
        manualFulfillmentPlan: Boolean(input.manualFulfillmentPlan),
        allowBackdateOverride: Boolean(input.allowBackdateOverride),
        backdateOverrideReason: input.backdateOverrideReason?.trim() ?? null,
        billingMode: input.billingMode ?? null,
        selectedPackIds: input.selectedPackIds ?? null,
        paceFactor: input.paceFactor ?? null,
        paymentScheduleRows: input.paymentScheduleRows ?? null,
        memberUserIds: [...input.memberUserIds].sort(),
      }),
    )
    .digest('hex');
}

function subtractCalendarDays(isoDate: string, days: number): string {
  const anchor = new Date(`${isoDate}T12:00:00Z`);
  anchor.setUTCDate(anchor.getUTCDate() - days);
  return anchor.toISOString().slice(0, 10);
}

function isOpportunityConflict(error: unknown) {
  return Boolean(
    error &&
    typeof error === "object" &&
    "code" in error &&
    error.code === "23505" &&
    "constraint" in error &&
    error.constraint === "projects_company_opportunity_uidx",
  );
}

export class ProjectService {
  constructor(private readonly database: Database = db) {}

  private assert(
    principal: AuthenticatedPrincipal,
    permission: 'project.read' | 'project.start' | 'project.status.manage' | 'project.reopen',
  ) {
    if (principal.mustChangePassword)
      throw new ForbiddenError(
        'Change the temporary password before using this feature.',
      );
    if (!hasPermission(principal, permission)) throw new ForbiddenError();
  }

  private async assertMemberManageAccess(
    principal: AuthenticatedPrincipal,
    projectId: string,
  ) {
    if (principal.mustChangePassword)
      throw new ForbiddenError(
        "Change the temporary password before using this feature.",
      );
    if (isAdministrator(principal)) return;
    if (hasPermission(principal, "project.member.manage")) return;

    // Assigned project manager can manage members on their own project
    const member = await createProjectRepository(this.database).findMember(
      principal.companyId,
      projectId,
      principal.userId,
    );
    if (member?.role === "project_manager") return;

    throw new ForbiddenError(
      "Only the Project Manager or authorized administrators can manage project team members.",
    );
  }

  async getEligibleMembers(
    principal: AuthenticatedPrincipal,
    projectId: string,
  ) {
    this.assert(principal, "project.read");
    await this.assertMemberManageAccess(principal, projectId);
    const repository = createProjectRepository(this.database);
    const [allEligible, currentMembers] = await Promise.all([
      createCrmRepository(this.database).listEligibleUsers(
        principal.companyId,
        "project.read",
      ),
      repository.listMemberIds(principal.companyId, projectId),
    ]);
    const currentMemberIds = new Set(currentMembers.map((m) => m.userId));
    return allEligible.filter((u) => !currentMemberIds.has(u.id));
  }

  async addMember(
    principal: AuthenticatedPrincipal,
    projectId: string,
    input: {
      userId: string;
      role:
        | "project_manager"
        | "sales"
        | "design"
        | "purchase"
        | "site_engineer"
        | "member"
        | "viewer";
    },
    requestId: string,
  ) {
    this.assert(principal, "project.read");
    await this.assertMemberManageAccess(principal, projectId);
    const repository = createProjectRepository(this.database);
    const project = await repository.find(
      principal.companyId,
      principal.userId,
      projectId,
    );
    if (!project) throw new NotFoundError("Project not found.");
    if (project.status) {
      assertProjectWritable(project.status, "member_manage");
    }

    const eligible = await createCrmRepository(this.database).findEligibleUser(
      principal.companyId,
      input.userId,
      "project.read",
    );
    if (!eligible)
      throw new AppError(
        "VALIDATION_ERROR",
        "The selected employee is not an active user eligible for project access.",
        422,
      );

    await this.database.transaction(async (tx) => {
      const repo = createProjectRepository(tx);
      await repo.addMember({
        companyId: principal.companyId,
        projectId,
        userId: input.userId,
        role: input.role,
        assignedByUserId: principal.userId,
      });

      await createNotificationRepository(tx).createMany([
        {
          companyId: principal.companyId,
          recipientUserId: input.userId,
          type: "project.started",
          severity: "info",
          title: "Added to project team",
          message: `You were assigned as ${input.role.replaceAll("_", " ")} on ${project.projectNumber} · ${project.title}.`,
          link: `/projects/${project.id}`,
          targetType: "project",
          targetId: project.id,
          dedupKey: `project-member-added:${project.id}:${input.userId}:${Date.now()}`,
        },
      ]);

      await createAuthRepository(tx).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: "project.member_added",
        targetType: "project",
        targetId: project.id,
        requestId,
        metadata: { memberUserId: input.userId, role: input.role },
      });
    });

    return this.get(principal, projectId);
  }

  async removeMember(
    principal: AuthenticatedPrincipal,
    projectId: string,
    targetUserId: string,
    options: { reassignToUserId?: string } | string,
    maybeRequestId?: string,
  ) {
    const opts = typeof options === 'string' ? {} : options;
    const requestId = typeof options === 'string' ? options : (maybeRequestId ?? '');
    this.assert(principal, "project.read");
    await this.assertMemberManageAccess(principal, projectId);
    const repository = createProjectRepository(this.database);
    const project = await repository.find(
      principal.companyId,
      principal.userId,
      projectId,
    );
    if (!project) throw new NotFoundError("Project not found.");
    if (project.status) {
      assertProjectWritable(project.status, "member_manage");
    }

    const member = await repository.findMember(
      principal.companyId,
      projectId,
      targetUserId,
    );
    if (!member)
      throw new NotFoundError("Team member not found on this project.");

    if (member.role === "project_manager") {
      const pmCount = await repository.countProjectManagers(
        principal.companyId,
        projectId,
      );
      if (pmCount <= 1) {
        throw new AppError(
          "VALIDATION_ERROR",
          "Cannot remove the sole Project Manager. Use Transfer PM first.",
          422,
        );
      }
    }

    const [openTasks, openInspections, openPunches, openDiscrepancies] = await Promise.all([
      this.database
        .select({ id: projectTasks.id })
        .from(projectTasks)
        .where(
          and(
            eq(projectTasks.companyId, principal.companyId),
            eq(projectTasks.projectId, projectId),
            eq(projectTasks.assignedUserId, targetUserId),
            inArray(projectTasks.status, ['not_started', 'in_progress', 'blocked']),
          ),
        ),
      this.database
        .select({ id: qualityInspections.id })
        .from(qualityInspections)
        .where(
          and(
            eq(qualityInspections.companyId, principal.companyId),
            eq(qualityInspections.projectId, projectId),
            eq(qualityInspections.inspectorUserId, targetUserId),
            inArray(qualityInspections.status, ['scheduled', 'in_progress']),
          ),
        ),
      this.database
        .select({ id: projectPunchItems.id })
        .from(projectPunchItems)
        .where(
          and(
            eq(projectPunchItems.companyId, principal.companyId),
            eq(projectPunchItems.projectId, projectId),
            eq(projectPunchItems.assignedToUserId, targetUserId),
            inArray(projectPunchItems.status, ['open', 'assigned']),
          ),
        ),
      this.database
        .select({ id: discrepancyReports.id })
        .from(discrepancyReports)
        .where(
          and(
            eq(discrepancyReports.companyId, principal.companyId),
            eq(discrepancyReports.projectId, projectId),
            eq(discrepancyReports.ownerUserId, targetUserId),
            eq(discrepancyReports.status, 'open'),
          ),
        ),
    ]);

    const openWorkTotal =
      openTasks.length + openInspections.length + openPunches.length + openDiscrepancies.length;
    if (openWorkTotal > 0 && !opts.reassignToUserId) {
      throw new AppError(
        'MEMBER_HAS_OPEN_WORK',
        'Member has open assigned tasks, quality inspections, punch items, or POD discrepancies. Specify reassignToUserId to hand over work before removal.',
        422,
        {
          openTasksCount: openTasks.length,
          openInspectionsCount: openInspections.length,
          openPunchItemsCount: openPunches.length,
          openDiscrepancyReportsCount: openDiscrepancies.length,
        },
      );
    }

    if (opts.reassignToUserId) {
      if (opts.reassignToUserId === targetUserId) {
        throw new AppError(
          'VALIDATION_ERROR',
          'reassignToUserId must be different from the member being removed.',
          422,
        );
      }
      const eligibleTarget = await createCrmRepository(this.database).findEligibleUser(
        principal.companyId,
        opts.reassignToUserId,
        'project.read',
      );
      if (!eligibleTarget) {
        throw new AppError(
          'VALIDATION_ERROR',
          'Selected replacement user is not active or eligible for project access.',
          422,
        );
      }
    }

    await this.database.transaction(async (tx) => {
      const repo = createProjectRepository(tx);
      if (opts.reassignToUserId) {
        const existingTargetMember = await repo.findMember(
          principal.companyId,
          projectId,
          opts.reassignToUserId,
        );
        if (!existingTargetMember) {
          await repo.addMember({
            companyId: principal.companyId,
            projectId,
            userId: opts.reassignToUserId,
            role: 'member',
            assignedByUserId: principal.userId,
          });
        }
        const now = new Date();
        if (openTasks.length > 0) {
          await tx
            .update(projectTasks)
            .set({ assignedUserId: opts.reassignToUserId, updatedAt: now })
            .where(inArray(projectTasks.id, openTasks.map((t) => t.id)));
        }
        if (openInspections.length > 0) {
          await tx
            .update(qualityInspections)
            .set({ inspectorUserId: opts.reassignToUserId, updatedAt: now })
            .where(inArray(qualityInspections.id, openInspections.map((i) => i.id)));
        }
        if (openPunches.length > 0) {
          await tx
            .update(projectPunchItems)
            .set({ assignedToUserId: opts.reassignToUserId, updatedAt: now })
            .where(inArray(projectPunchItems.id, openPunches.map((p) => p.id)));
        }
        if (openDiscrepancies.length > 0) {
          await tx
            .update(discrepancyReports)
            .set({ ownerUserId: opts.reassignToUserId, updatedAt: now })
            .where(inArray(discrepancyReports.id, openDiscrepancies.map((d) => d.id)));
          await tx
            .update(deliveryChallans)
            .set({ ownerUserId: opts.reassignToUserId, updatedAt: now })
            .where(
              and(
                eq(deliveryChallans.companyId, principal.companyId),
                eq(deliveryChallans.projectId, projectId),
                eq(deliveryChallans.ownerUserId, targetUserId),
                eq(deliveryChallans.status, 'discrepancy_pending'),
              ),
            );
        }
      }

      await repo.removeMember(principal.companyId, projectId, targetUserId);

      await createAuthRepository(tx).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: "project.member_removed",
        targetType: "project",
        targetId: project.id,
        requestId,
        metadata: {
          removedUserId: targetUserId,
          role: member.role,
          reassignedToUserId: opts.reassignToUserId ?? null,
          reassignedCounts: {
            tasks: openTasks.length,
            inspections: openInspections.length,
            punchItems: openPunches.length,
            discrepancies: openDiscrepancies.length,
          },
        },
      });
    });

    return this.get(principal, projectId);
  }

  async list(
    principal: AuthenticatedPrincipal,
    input: {
      search?: string;
      status?: string;
      commercialState?: string;
      page: number;
      pageSize: number;
      sort:
        | "projectNumber"
        | "title"
        | "status"
        | "startDate"
        | "targetCompletionDate"
        | "createdAt";
      direction: "asc" | "desc";
    },
  ) {
    this.assert(principal, "project.read");
    const result = await createProjectRepository(this.database).list(
      principal.companyId,
      principal.userId,
      {
        ...input,
        limit: input.pageSize,
        offset: (input.page - 1) * input.pageSize,
      },
    );
    return { ...result, page: input.page, pageSize: input.pageSize };
  }

  async getWorkspaceSummary(principal: AuthenticatedPrincipal, projectId: string) {
    this.assert(principal, 'project.read');
    const repository = createProjectRepository(this.database);
    const project = await repository.find(principal.companyId, principal.userId, projectId);
    if (!project) throw new NotFoundError('Project not found.');

    const now = new Date();
    const isAdmin = isAdministrator(principal);
    const [member, delegateRows] = await Promise.all([
      typeof repository.findMember === 'function'
        ? repository.findMember(principal.companyId, projectId, principal.userId)
        : Promise.resolve(null),
      typeof this.database?.select === 'function'
        ? this.database
            .select({ permissionCode: projectReviewDelegates.permissionCode })
            .from(projectReviewDelegates)
            .where(
              and(
                eq(projectReviewDelegates.companyId, principal.companyId),
                eq(projectReviewDelegates.delegateUserId, principal.userId),
                eq(projectReviewDelegates.isActive, true),
                lte(projectReviewDelegates.validFrom, now),
                gt(projectReviewDelegates.validTo, now),
                or(
                  isNull(projectReviewDelegates.projectId),
                  eq(projectReviewDelegates.projectId, projectId),
                ),
              ),
            )
        : Promise.resolve([]),
    ]);

    const delegatedCodes = new Set(delegateRows.map((d) => d.permissionCode));
    const isFullMember = isAdmin || Boolean(member) || delegatedCodes.size > 0;
    const hasFinanceCrossAccess =
      hasPermission(principal, 'finance.invoice.read') ||
      hasPermission(principal, 'finance.invoice.approve') ||
      hasPermission(principal, 'finance.receipt.read') ||
      hasPermission(principal, 'finance.vendor_bill.read');

    const canReview = (code: string) =>
      isFullMember && (isAdmin || hasPermission(principal, code) || delegatedCodes.has(code));

    const canReadExecution = isFullMember && (isAdmin || hasPermission(principal, 'project.execution.read'));
    const canReadQuality = isFullMember && (isAdmin || hasPermission(principal, 'project.quality.read'));
    const canReadMilestonesForBilling = canReadExecution || hasFinanceCrossAccess || hasPermission(principal, 'finance.invoice.read');

    const todayIst = getBusinessDayString(now, 'Asia/Kolkata');

    const canReviewDpr = canReview('project.daily_report.review');
    const canReviewDelay = canReview('project.delay.review');
    const canReviewVariation =
      canReview('project.variation.review') || canReview('project.variation.approve');
    const canReviewExpense = canReview('project.expense.review');
    const canReviewQuality = canReview('project.quality.review');
    const canInspectAnyReviews =
      canReviewDpr || canReviewDelay || canReviewVariation || canReviewExpense || canReviewQuality;

    const scalarCount = async (
      enabled: boolean,
      queryFn: () => Promise<Array<{ value: number }>>,
    ): Promise<number> => {
      if (!enabled) return 0;
      const [row] = await queryFn();
      return Number(row?.value ?? 0);
    };

    const [
      dprPending,
      delayPending,
      variationPending,
      expensePending,
      qualityPending,
      overdueMilestonesCount,
      readyToInvoiceMilestonesCount,
      openCriticalMajorSnagsCount,
      handoverRow,
    ] = await Promise.all([
      scalarCount(canReviewDpr, () =>
        this.database
          .select({ value: count() })
          .from(dailyProgressReports)
          .where(
            and(
              eq(dailyProgressReports.companyId, principal.companyId),
              eq(dailyProgressReports.projectId, projectId),
              eq(dailyProgressReports.status, 'submitted'),
            ),
          ),
      ),
      scalarCount(canReviewDelay, () =>
        this.database
          .select({ value: count() })
          .from(projectDelays)
          .where(
            and(
              eq(projectDelays.companyId, principal.companyId),
              eq(projectDelays.projectId, projectId),
              inArray(projectDelays.status, ['reported', 'under_review']),
            ),
          ),
      ),
      scalarCount(canReviewVariation, () =>
        this.database
          .select({ value: count() })
          .from(projectVariations)
          .where(
            and(
              eq(projectVariations.companyId, principal.companyId),
              eq(projectVariations.projectId, projectId),
              inArray(projectVariations.status, ['under_review', 'submitted_to_customer']),
            ),
          ),
      ),
      scalarCount(canReviewExpense, () =>
        this.database
          .select({ value: count() })
          .from(projectExpenses)
          .where(
            and(
              eq(projectExpenses.companyId, principal.companyId),
              eq(projectExpenses.projectId, projectId),
              eq(projectExpenses.status, 'submitted'),
            ),
          ),
      ),
      scalarCount(canReviewQuality, () =>
        this.database
          .select({ value: count() })
          .from(qualityInspections)
          .where(
            and(
              eq(qualityInspections.companyId, principal.companyId),
              eq(qualityInspections.projectId, projectId),
              isNotNull(qualityInspections.executorOutcome),
              eq(qualityInspections.reviewerDecision, 'pending'),
            ),
          ),
      ),
      canReadExecution
        ? scalarCount(true, () =>
            this.database
              .select({ value: count() })
              .from(projectMilestones)
              .where(
                and(
                  eq(projectMilestones.companyId, principal.companyId),
                  eq(projectMilestones.projectId, projectId),
                  inArray(projectMilestones.status, ['pending', 'in_progress', 'delayed']),
                  lt(projectMilestones.targetDate, todayIst),
                ),
              ),
          )
        : Promise.resolve(null),
      canReadMilestonesForBilling
        ? scalarCount(true, () =>
            this.database
              .select({ value: count() })
              .from(projectMilestones)
              .where(
                and(
                  eq(projectMilestones.companyId, principal.companyId),
                  eq(projectMilestones.projectId, projectId),
                  eq(projectMilestones.billingStatus, 'ready_for_invoicing'),
                ),
              ),
          )
        : Promise.resolve(null),
      canReadQuality
        ? scalarCount(true, () =>
            this.database
              .select({ value: count() })
              .from(projectPunchItems)
              .where(
                and(
                  eq(projectPunchItems.companyId, principal.companyId),
                  eq(projectPunchItems.projectId, projectId),
                  inArray(projectPunchItems.severity, ['critical', 'major']),
                  ne(projectPunchItems.status, 'verified_closed'),
                  ne(projectPunchItems.status, 'cancelled'),
                ),
              ),
          )
        : Promise.resolve(null),
      canReadQuality
        ? this.database
            .select()
            .from(projectHandoverRecords)
            .where(
              and(
                eq(projectHandoverRecords.companyId, principal.companyId),
                eq(projectHandoverRecords.projectId, projectId),
              ),
            )
            .limit(1)
            .then((rows) => rows[0] ?? null)
        : Promise.resolve(null),
    ]);

    let handoverReadiness: {
      acceptedDocsCount: number;
      totalRequiredDocs: number;
      docsAcceptedCount: number;
      docsRequiredCount: number;
      testsVerifiedCount: number;
      testsRequiredCount: number;
      openSnagsCount: number;
      openBlockersCount: number;
      blockers: string[];
      isReadyForOperationalCompletion: boolean;
      status: string;
    } | null = null;

    if (canReadQuality) {
      const requiredTestTypes = handoverRow?.requiredTestTypesJsonb ?? ['hydrostatic_pressure'];
      const effectiveRequiredTests = requiredTestTypes.length > 0 ? requiredTestTypes : ['hydrostatic_pressure'];
      const qualityRepo = new QualityRepository(this.database);
      const gate = await qualityRepo.evaluateHandoverQualityGate(
        principal.companyId,
        projectId,
        effectiveRequiredTests,
      );

      const clearanceReady =
        handoverRow?.clearanceCertificateStatus === 'waived' ||
        (handoverRow?.clearanceCertificateStatus === 'accepted' &&
          Boolean(handoverRow.clearanceCertificateNumber) &&
          Boolean(handoverRow.clearanceCertificateFileId || handoverRow.clearanceCertificateFileUrl));
      const nocReady =
        handoverRow?.nocStatus === 'waived' ||
        (handoverRow?.nocStatus === 'accepted' &&
          Boolean(handoverRow.nocNumber) &&
          Boolean(handoverRow.nocFileId || handoverRow.nocFileUrl));
      const completionReady =
        handoverRow?.completionDocumentStatus === 'waived' ||
        (handoverRow?.completionDocumentStatus === 'accepted' &&
          Boolean(handoverRow.completionDocumentNumber) &&
          Boolean(handoverRow.completionDocumentFileId || handoverRow.completionDocumentFileUrl));

      const acceptedDocsCount = Number(clearanceReady) + Number(nocReady) + Number(completionReady);
      const blockers: string[] = [];
      if (!clearanceReady) blockers.push('Fire Clearance Certificate not accepted');
      if (!nocReady) blockers.push('Fire Department NOC not accepted');
      if (!completionReady) blockers.push('Practical Completion Document not accepted');
      if (gate.openFailedInspections.length > 0) {
        blockers.push(`${gate.openFailedInspections.length} failed inspection(s) unresolved`);
      }
      if (gate.unreplacedRejectedTestReports.length > 0) {
        blockers.push(`${gate.unreplacedRejectedTestReports.length} rejected test report(s) awaiting retest`);
      }
      if (gate.missingRequiredTestTypes.length > 0) {
        blockers.push(`Missing verified commissioning tests: ${gate.missingRequiredTestTypes.join(', ')}`);
      }
      if (gate.unresolvedCriticalMajorPunchItems.length > 0) {
        blockers.push(`${gate.unresolvedCriticalMajorPunchItems.length} open Critical/Major snag(s)`);
      }

      const openBlockersCount =
        (3 - acceptedDocsCount) +
        gate.openFailedInspections.length +
        gate.unreplacedRejectedTestReports.length +
        gate.missingRequiredTestTypes.length +
        gate.unresolvedCriticalMajorPunchItems.length;

      handoverReadiness = {
        acceptedDocsCount,
        totalRequiredDocs: 3,
        docsAcceptedCount: acceptedDocsCount,
        docsRequiredCount: 3,
        testsRequiredCount: effectiveRequiredTests.length,
        testsVerifiedCount: Math.max(0, effectiveRequiredTests.length - gate.missingRequiredTestTypes.length),
        openSnagsCount: gate.unresolvedCriticalMajorPunchItems.length,
        openBlockersCount,
        blockers,
        isReadyForOperationalCompletion: acceptedDocsCount === 3 && gate.isClear,
        status: handoverRow?.status ?? 'in_progress',
      };
    }

    const pendingReviewsCount = canInspectAnyReviews
      ? dprPending + delayPending + variationPending + expensePending + qualityPending
      : null;

    return {
      projectId,
      pendingReviewsCount,
      pendingReviewsBreakdown: canInspectAnyReviews
        ? {
            dpr: canReviewDpr ? dprPending : null,
            delays: canReviewDelay ? delayPending : null,
            variations: canReviewVariation ? variationPending : null,
            expenses: canReviewExpense ? expensePending : null,
            quality: canReviewQuality ? qualityPending : null,
          }
        : null,
      overdueMilestonesCount,
      openCriticalMajorSnagsCount,
      readyToInvoiceMilestonesCount,
      handoverReadiness,
    };
  }

  async get(principal: AuthenticatedPrincipal, projectId: string) {
    this.assert(principal, "project.read");
    const repository = createProjectRepository(this.database);
    const project = await repository.find(
      principal.companyId,
      principal.userId,
      projectId,
    );
    if (!project) throw new NotFoundError("Project not found.");

    const now = new Date();
    const isAdmin = isAdministrator(principal);
    const [member, delegateMatch] = await Promise.all([
      typeof repository.findMember === 'function'
        ? repository.findMember(principal.companyId, projectId, principal.userId)
        : Promise.resolve(null),
      typeof this.database?.select === 'function'
        ? this.database
            .select({ id: projectReviewDelegates.id })
            .from(projectReviewDelegates)
            .where(
              and(
                eq(projectReviewDelegates.companyId, principal.companyId),
                eq(projectReviewDelegates.delegateUserId, principal.userId),
                eq(projectReviewDelegates.isActive, true),
                lte(projectReviewDelegates.validFrom, now),
                gt(projectReviewDelegates.validTo, now),
                or(
                  isNull(projectReviewDelegates.projectId),
                  eq(projectReviewDelegates.projectId, projectId),
                ),
              ),
            )
            .limit(1)
        : Promise.resolve([]),
    ]);

    const isFullMember = isAdmin || Boolean(member) || delegateMatch.length > 0;
    const hasFinanceCrossAccess =
      hasPermission(principal, 'finance.invoice.read') ||
      hasPermission(principal, 'finance.invoice.approve') ||
      hasPermission(principal, 'finance.receipt.read') ||
      hasPermission(principal, 'finance.vendor_bill.read');
    const hasStoreCrossAccess =
      hasPermission(principal, 'inventory.dispatch.execute') ||
      hasPermission(principal, 'inventory.warehouse.manage') ||
      hasPermission(principal, 'inventory.receipt.post') ||
      hasPermission(principal, 'inventory.reservation.manage');

    const visibleTabs: string[] = ['overview'];
    if (isFullMember) {
      if (hasPermission(principal, 'project.execution.read')) visibleTabs.push('execution');
      visibleTabs.push('materials');
      if (hasPermission(principal, 'project.quality.read')) visibleTabs.push('quality', 'handover');
      if (hasFinanceCrossAccess || hasPermission(principal, 'finance.pnl.read')) visibleTabs.push('finance');
      visibleTabs.push('documents', 'team');
    } else {
      if (hasFinanceCrossAccess) visibleTabs.push('finance');
      if (hasStoreCrossAccess) visibleTabs.push('materials');
    }

    const parts = await repository.detailParts(principal.companyId, projectId);
    return {
      project,
      members: isFullMember ? parts.members : [],
      designBaseline: isFullMember ? parts.designBaseline : null,
      commercialBaseline: isFullMember || hasFinanceCrossAccess ? parts.commercialBaseline : null,
      accessScope: {
        isMember: Boolean(member),
        isAdmin,
        hasDelegateAccess: delegateMatch.length > 0,
        hasFinanceCrossAccess,
        hasStoreCrossAccess,
        visibleTabs: [...new Set(visibleTabs)],
      },
    };
  }

  async assertStrictMemberOrAdminAccess(
    principal: AuthenticatedPrincipal,
    projectId: string,
  ) {
    this.assert(principal, 'project.read');
    if (isAdministrator(principal)) return;
    const member = await createProjectRepository(this.database).findMember(
      principal.companyId,
      projectId,
      principal.userId,
    );
    if (member) return;
    const now = new Date();
    const [delegateRow] = await this.database
      .select({ id: projectReviewDelegates.id })
      .from(projectReviewDelegates)
      .where(
        and(
          eq(projectReviewDelegates.companyId, principal.companyId),
          eq(projectReviewDelegates.delegateUserId, principal.userId),
          eq(projectReviewDelegates.isActive, true),
          lte(projectReviewDelegates.validFrom, now),
          gt(projectReviewDelegates.validTo, now),
          or(
            isNull(projectReviewDelegates.projectId),
            eq(projectReviewDelegates.projectId, projectId),
          ),
        ),
      )
      .limit(1);
    if (!delegateRow) {
      throw new ForbiddenError('Full project documents require project membership.');
    }
  }

  private async scopedJob(principal: AuthenticatedPrincipal, jobId: string) {
    this.assert(principal, "project.start");
    this.assert(principal, "project.read");
    const job = await createEngineeringRepository(this.database).findJob(
      { companyId: principal.companyId, userId: principal.userId },
      jobId,
    );
    if (!job)
      throw new NotFoundError("Design job not found in your assigned scope.");
    return job;
  }

  async startOptions(principal: AuthenticatedPrincipal, jobId: string) {
    await this.scopedJob(principal, jobId);
    const repository = createProjectRepository(this.database);
    const context = await repository.startContext(principal.companyId, jobId);
    if (!context) throw new NotFoundError("Design job not found.");
    const [
      designRevisions,
      boqRevisions,
      acceptedQuotation,
      eligibleMembers,
      existing,
    ] = await Promise.all([
      repository.listApprovedDesigns(principal.companyId, jobId),
      repository.listApprovedBoqs(principal.companyId, jobId),
      repository.acceptedQuotation(principal.companyId, context.opportunityId),
      createCrmRepository(this.database).listEligibleUsers(
        principal.companyId,
        "project.read",
      ),
      repository.findByOpportunity(principal.companyId, context.opportunityId),
    ]);
    return {
      context,
      designRevisions,
      boqRevisions,
      acceptedQuotation: acceptedQuotation ?? null,
      eligibleMembers,
      existingProjectId: existing?.id ?? null,
    };
  }

  async previewPacksForDesignJob(
    principal: AuthenticatedPrincipal,
    jobId: string,
    payload: unknown,
  ) {
    await this.scopedJob(principal, jobId);
    return systemPacksService.previewForDesignJob(principal.companyId, payload);
  }

  async start(
    principal: AuthenticatedPrincipal,
    jobId: string,
    input: StartInput,
    requestId: string,
  ) {
    await this.scopedJob(principal, jobId);
    const repository = createProjectRepository(this.database);
    const context = await repository.startContext(principal.companyId, jobId);
    if (!context) throw new NotFoundError("Design job not found.");
    const preflightAccepted = await repository.acceptedQuotation(
      principal.companyId,
      context.opportunityId,
    );
    if (!preflightAccepted) {
      throw new ConflictError(
        "An accepted quotation revision is required before starting a project.",
        {
          missingRequirements: ["accepted_quotation"],
        },
      );
    }
    if (
      !context.siteId ||
      !context.siteName ||
      context.siteStatus !== "active" ||
      context.siteCustomerId !== context.customerId
    )
      throw new AppError(
        "VALIDATION_ERROR",
        "An active site belonging to the opportunity customer is required before project start.",
        422,
      );
    if (input.startDate > getBusinessDayString(new Date(), 'Asia/Kolkata')) {
      throw new AppError(
        'VALIDATION_ERROR',
        'Actual project start date cannot be in the future.',
        422,
      );
    }
    const todayIst = getBusinessDayString(new Date(), 'Asia/Kolkata');
    const backdateLimitDays =
      typeof repository.getProjectStartBackdateLimitDays === 'function'
        ? await repository.getProjectStartBackdateLimitDays(principal.companyId)
        : 30;
    const earliestAllowed = subtractCalendarDays(todayIst, backdateLimitDays);
    const isBackdatedBeyondLimit = input.startDate < earliestAllowed;
    if (isBackdatedBeyondLimit) {
      const canOverrideBackdate =
        isAdministrator(principal) || hasPermission(principal, 'project.status.manage');
      if (
        !canOverrideBackdate ||
        !input.allowBackdateOverride ||
        !input.backdateOverrideReason?.trim()
      ) {
        throw new AppError(
          'VALIDATION_ERROR',
          `Project start date cannot be backdated more than ${backdateLimitDays} days without an authorized Management/Admin override reason.`,
          422,
        );
      }
    }

    if (!input.boqRevisionId && !input.manualFulfillmentPlan) {
      throw new AppError(
        'VALIDATION_ERROR',
        'Select an approved BOQ revision or explicitly enable manualFulfillmentPlan.',
        422,
      );
    }

    const designs = await repository.listApprovedDesigns(
      principal.companyId,
      jobId,
    );
    const design = designs.find((item) => item.id === input.designRevisionId);
    if (!design)
      throw new AppError(
        "VALIDATION_ERROR",
        "Choose an exact customer-approved design revision.",
        422,
      );

    if (
      preflightAccepted.designRevisionId &&
      preflightAccepted.designRevisionId !== design.id
    ) {
      throw new AppError(
        'QUOTATION_DESIGN_MISMATCH',
        'The accepted quotation belongs to a different approved design revision.',
        422,
      );
    }

    const boqs = await repository.listApprovedBoqs(principal.companyId, jobId);
    const boq = input.boqRevisionId
      ? boqs.find((item) => item.id === input.boqRevisionId)
      : undefined;
    if (input.boqRevisionId && (!boq || boq.designRevisionId !== design.id))
      throw new AppError(
        "VALIDATION_ERROR",
        "The approved BOQ must belong to the selected design revision.",
        422,
      );
    if (
      boq &&
      preflightAccepted.boqRevisionId &&
      preflightAccepted.boqRevisionId !== boq.id
    ) {
      throw new AppError(
        'QUOTATION_DESIGN_MISMATCH',
        'The accepted quotation was raised against a different approved BOQ revision.',
        422,
      );
    }

    const requestedMembers = [
      ...new Set([
        input.projectManagerUserId,
        ...input.memberUserIds,
        principal.userId,
      ]),
    ];
    const eligible = await Promise.all(
      requestedMembers.map((userId) =>
        createCrmRepository(this.database).findEligibleUser(
          principal.companyId,
          userId,
          "project.read",
        ),
      ),
    );
    if (eligible.some((user) => !user))
      throw new AppError(
        "VALIDATION_ERROR",
        "Every project member must be an active employee eligible for project access.",
        422,
      );
    const hash = payloadHash(input);

    try {
      const projectId = await this.database.transaction(async (transaction) => {
        const tx = createProjectRepository(transaction);
        const reservation = await tx.reserveIdempotency({
          companyId: principal.companyId,
          actorUserId: principal.userId,
          action: "project.start",
          idempotencyKey: input.idempotencyKey,
          payloadHash: hash,
          expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1_000),
        });
        if (!reservation) {
          const existingRequest = await tx.findIdempotency(
            principal.companyId,
            principal.userId,
            input.idempotencyKey,
          );
          if (!existingRequest || existingRequest.payloadHash !== hash)
            throw new AppError(
              "IDEMPOTENCY_CONFLICT",
              "This project-start idempotencyKey was already used with different details.",
              409,
            );
          const existingId = existingRequest.responseBody?.projectId;
          if (typeof existingId !== "string")
            throw new AppError(
              "IDEMPOTENCY_CONFLICT",
              "The matching project start is still being processed. Retry shortly.",
              409,
            );
          return existingId;
        }
        if (
          await tx.findByOpportunity(principal.companyId, context.opportunityId)
        )
          throw new ConflictError("This opportunity already has a project.");
        const accepted = await tx.acceptedQuotation(
          principal.companyId,
          context.opportunityId,
        );
        if (!accepted) {
          throw new ConflictError(
            "An accepted quotation revision is required before starting a project.",
            {
              missingRequirements: ["accepted_quotation"],
            },
          );
        }
        if (
          (accepted.designRevisionId && accepted.designRevisionId !== design.id) ||
          (boq && accepted.boqRevisionId && accepted.boqRevisionId !== boq.id)
        ) {
          throw new AppError(
            'QUOTATION_DESIGN_MISMATCH',
            'The accepted quotation belongs to a different approved design or BOQ revision.',
            422,
          );
        }
        const now = new Date();
        const resolvedBillingMode =
          input.billingMode ??
          ((input.selectedPackIds && input.selectedPackIds.length > 0) ||
          (input.paymentScheduleRows && input.paymentScheduleRows.length > 0)
            ? 'payment_schedule'
            : 'legacy_milestone');
        const project = await tx.create({
          companyId: principal.companyId,
          projectNumber: await tx.allocateNumber(principal.companyId, now),
          opportunityId: context.opportunityId,
          customerId: context.customerId,
          siteId: context.siteId!,
          title: input.title,
          startDate: input.startDate,
          targetCompletionDate: input.targetCompletionDate,
          startReason: input.startReason,
          startedByUserId: principal.userId,
          manualFulfillmentPlan: Boolean(input.manualFulfillmentPlan),
          billingMode: resolvedBillingMode,
        });
        await tx.createMembers(
          requestedMembers.map((userId) => ({
            companyId: principal.companyId,
            projectId: project.id,
            userId,
            assignedByUserId: principal.userId,
            role:
              userId === input.projectManagerUserId
                ? "project_manager"
                : userId === principal.userId
                  ? "sales"
                  : "member",
          })),
        );
        await tx.createDesignBaseline({
          companyId: principal.companyId,
          projectId: project.id,
          designJobId: jobId,
          designRevisionId: design.id,
          designCustomerDecisionId: design.decisionId,
          boqRevisionId: boq?.id,
          customerEvidenceSnapshot: design.evidenceReference,
          createdByUserId: principal.userId,
        });
        await tx.attachCommercialBaseline({
          companyId: principal.companyId,
          projectId: project.id,
          quotationRevisionId: accepted.revisionId,
          quotationCustomerDecisionId: accepted.decisionId,
          customerEvidenceSnapshot: accepted.evidenceReference,
          customerOrderReference: accepted.customerOrderReference,
          originalContractValue: accepted.grandTotal ?? "0.00",
          variationCostDelta: "0.00",
          revisedContractValue: accepted.grandTotal ?? "0.00",
          contractualCompletionDate:
            input.contractualCompletionDate ?? input.targetCompletionDate,
          ldEnabled: Boolean(input.ldEnabled),
          ldRatePercentPerWeek: input.ldRatePercentPerWeek ?? "0.50",
          ldCapPercent: input.ldCapPercent ?? "5.00",
          retentionPercent: input.retentionPercent ?? "0.00",
          acceptedAt: accepted.recordedAt,
          createdByUserId: principal.userId,
        });
        if (input.selectedPackIds !== undefined) {
          await systemPacksService.applyPacksInsideTx(transaction, {
            companyId: principal.companyId,
            projectId: project.id,
            actorUserId: principal.userId,
            packIds: input.selectedPackIds,
            anchorStartDate: input.startDate,
            paceFactor: input.paceFactor ?? 1.0,
            includeCoreDefaults: true,
            requestId,
          });
        }
        if (resolvedBillingMode === 'payment_schedule') {
          await paymentScheduleService.createDefaultPaymentScheduleInTx(transaction, {
            companyId: principal.companyId,
            projectId: project.id,
            actorUserId: principal.userId,
            contractValue: accepted.grandTotal ?? '0.00',
            nonCashPercentage: accepted.nonCashPercentage,
            cashPercentage: accepted.cashPercentage,
            paymentTerms: accepted.paymentTerms,
            customRows: input.paymentScheduleRows,
            requestId,
          });
        }
        await createNotificationRepository(transaction).createMany(
          requestedMembers
            .filter((userId) => userId !== principal.userId)
            .map((recipientUserId) => ({
              companyId: principal.companyId,
              recipientUserId,
              type: "project.started",
              severity: "success" as const,
              title: "Project started",
              message: `${project.projectNumber} · ${project.title} was assigned to you.`,
              link: `/projects/${project.id}`,
              targetType: "project",
              targetId: project.id,
              dedupKey: `project-started:${project.id}`,
            })),
        );
        await createAuthRepository(transaction).appendAuditEvent({
          companyId: principal.companyId,
          actorUserId: principal.userId,
          action: "project.started",
          targetType: "project",
          targetId: project.id,
          requestId,
          metadata: {
            opportunityId: context.opportunityId,
            designRevisionId: design.id,
            boqRevisionId: boq?.id,
            quotationRevisionId: accepted.revisionId,
            commercialStateAtStart: context.commercialState,
            startDate: input.startDate,
            targetCompletionDate: input.targetCompletionDate,
            manualFulfillmentPlan: Boolean(input.manualFulfillmentPlan),
            ...(isBackdatedBeyondLimit
              ? {
                  backdateOverride: true,
                  backdateOverrideReason: input.backdateOverrideReason,
                  backdateLimitDays,
                }
              : {}),
          },
        });
        await tx.completeIdempotency(reservation.id, project.id);
        return project.id;
      });
      return this.get(principal, projectId);
    } catch (error) {
      if (isOpportunityConflict(error))
        throw new ConflictError("This opportunity already has a project.");
      throw error;
    }
  }

  async updateProjectStatus(
    principal: AuthenticatedPrincipal,
    projectId: string,
    input: { status: 'on_hold' | 'started' | 'cancelled'; reason: string; expectedVersion: number },
    requestId: string,
  ) {
    this.assert(principal, 'project.read');
    this.assert(principal, 'project.status.manage');
    const readable = await createProjectRepository(this.database).find(
      principal.companyId,
      principal.userId,
      projectId,
    );
    if (!readable) throw new NotFoundError('Project not found.');

    await this.database.transaction(async (transaction) => {
      const tx = createProjectRepository(transaction);
      const locked = await tx.lockProjectForUpdate(principal.companyId, projectId);
      if (!locked) throw new NotFoundError('Project not found.');
      if (locked.rowVersion !== input.expectedVersion) {
        throw new AppError(
          'STALE_VERSION',
          'Project was modified concurrently. Refresh and retry.',
          409,
        );
      }

      const validTransition =
        (locked.status === 'started' && (input.status === 'on_hold' || input.status === 'cancelled')) ||
        (locked.status === 'on_hold' && (input.status === 'started' || input.status === 'cancelled'));
      if (!validTransition) {
        throw new AppError(
          'INVALID_STATUS_TRANSITION',
          `Cannot transition project from "${locked.status}" to "${input.status}".`,
          409,
        );
      }

      if (input.status === 'cancelled') {
        const isMgmt =
          isAdministrator(principal) ||
          hasPermission(principal, 'project.closure.exception') ||
          (await isCompanyManagementOrAdmin(transaction, principal.companyId, principal.userId));
        if (!isMgmt) {
          throw new ForbiddenError('Only Management or System Admin can cancel a project.');
        }

        const unverifiedTransitDcs = await transaction
          .select({ id: deliveryChallans.id })
          .from(deliveryChallans)
          .where(
            and(
              eq(deliveryChallans.companyId, principal.companyId),
              eq(deliveryChallans.projectId, projectId),
              inArray(deliveryChallans.status, ['dispatched', 'discrepancy_pending']),
            ),
          )
          .limit(1);
        const openDiscrepancies = await transaction
          .select({ id: discrepancyReports.id })
          .from(discrepancyReports)
          .where(
            and(
              eq(discrepancyReports.companyId, principal.companyId),
              eq(discrepancyReports.projectId, projectId),
              eq(discrepancyReports.status, 'open'),
            ),
          )
          .limit(1);
        if (unverifiedTransitDcs.length > 0 || openDiscrepancies.length > 0) {
          throw new AppError(
            'UNVERIFIED_TRANSIT_DCS_EXIST',
            'Cannot cancel project while IN_TRANSIT Delivery Challans or open POD discrepancies exist. Verify POD or resolve discrepancies first.',
            409,
          );
        }

        const hasActivity = await tx.hasExecutionOrCommercialActivity(principal.companyId, projectId);
        if (hasActivity) {
          throw new AppError(
            'PROJECT_CANCEL_BLOCKED',
            'Cannot directly cancel a project after DPRs, MIRs, POs, quality records, or invoices exist. Use Cancellation Settlement.',
            409,
          );
        }
      }

      const updated = await tx.updateProjectStatus(principal.companyId, projectId, locked.rowVersion, {
        status: input.status,
      });
      if (!updated) {
        throw new AppError('STALE_VERSION', 'Project was modified concurrently.', 409);
      }

      await createAuthRepository(transaction).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'project.status_changed',
        targetType: 'project',
        targetId: projectId,
        requestId,
        metadata: {
          previousStatus: locked.status,
          nextStatus: input.status,
          reason: input.reason,
        },
      });
    });

    return this.get(principal, projectId);
  }

  async reopenDlp(
    principal: AuthenticatedPrincipal,
    projectId: string,
    input: { reason: string; expectedVersion: number },
    requestId: string,
  ) {
    this.assert(principal, 'project.read');
    this.assert(principal, 'project.reopen');
    const readable = await createProjectRepository(this.database).find(
      principal.companyId,
      principal.userId,
      projectId,
    );
    if (!readable) throw new NotFoundError('Project not found.');

    await this.database.transaction(async (transaction) => {
      const tx = createProjectRepository(transaction);
      const locked = await tx.lockProjectForUpdate(principal.companyId, projectId);
      if (!locked) throw new NotFoundError('Project not found.');
      if (locked.rowVersion !== input.expectedVersion) {
        throw new AppError(
          'STALE_VERSION',
          'Project was modified concurrently. Refresh and retry.',
          409,
        );
      }
      if (locked.status !== 'completed') {
        throw new AppError(
          'INVALID_STATUS_TRANSITION',
          'Only an operationally completed project can be reopened for DLP remediation.',
          409,
        );
      }

      const nowIso = new Date().toISOString();
      const snapshots = [...(locked.dlpRemediationSnapshotsJsonb ?? [])];
      snapshots.push({
        reopenedAt: nowIso,
        reopenedByUserId: principal.userId,
        reason: input.reason,
        closedAt: null,
        closedByUserId: null,
      });

      const updated = await tx.updateProjectStatus(principal.companyId, projectId, locked.rowVersion, {
        status: 'dlp_reopened',
        dlpRemediationSnapshotsJsonb: snapshots,
      });
      if (!updated) {
        throw new AppError('STALE_VERSION', 'Project was modified concurrently.', 409);
      }

      await createAuthRepository(transaction).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'project.dlp_reopened',
        targetType: 'project',
        targetId: projectId,
        requestId,
        metadata: {
          reason: input.reason,
          reopenedAt: nowIso,
        },
      });
    });

    return this.get(principal, projectId);
  }

  async closeDlp(
    principal: AuthenticatedPrincipal,
    projectId: string,
    input: { notes?: string; expectedVersion: number },
    requestId: string,
  ) {
    this.assert(principal, 'project.read');
    this.assert(principal, 'project.reopen');
    const readable = await createProjectRepository(this.database).find(
      principal.companyId,
      principal.userId,
      projectId,
    );
    if (!readable) throw new NotFoundError('Project not found.');

    await this.database.transaction(async (transaction) => {
      const tx = createProjectRepository(transaction);
      const locked = await tx.lockProjectForUpdate(principal.companyId, projectId);
      if (!locked) throw new NotFoundError('Project not found.');
      if (locked.rowVersion !== input.expectedVersion) {
        throw new AppError(
          'STALE_VERSION',
          'Project was modified concurrently. Refresh and retry.',
          409,
        );
      }
      if (locked.status !== 'dlp_reopened') {
        throw new AppError(
          'INVALID_STATUS_TRANSITION',
          'Only a DLP-reopened project can close DLP remediation.',
          409,
        );
      }

      const snapshots = [...(locked.dlpRemediationSnapshotsJsonb ?? [])];
      const latestOpenIdx = [...snapshots].reverse().findIndex((s) => !s.closedAt);
      const actualIdx = latestOpenIdx === -1 ? -1 : snapshots.length - 1 - latestOpenIdx;
      const reopenedAtIso = actualIdx >= 0 ? snapshots[actualIdx]!.reopenedAt : null;

      const blockers = await tx.findOpenDlpBlockers(principal.companyId, projectId, reopenedAtIso);
      if (
        blockers.openPunchItems.length > 0 ||
        blockers.unverifiedWarrantyDcs.length > 0 ||
        blockers.excessWarrantyItems.length > 0
      ) {
        throw new AppError(
          'DLP_CLOSURE_BLOCKED',
          'Cannot close DLP remediation until all DLP punch items are closed, warranty DCs are verified, and excess warranty site stock is zero.',
          409,
          {
            openPunchItemCount: blockers.openPunchItems.length,
            unverifiedWarrantyDcCount: blockers.unverifiedWarrantyDcs.length,
            excessWarrantyItems: blockers.excessWarrantyItems,
          },
        );
      }

      const closedAtIso = new Date().toISOString();
      if (actualIdx >= 0) {
        snapshots[actualIdx] = {
          ...snapshots[actualIdx]!,
          closedAt: closedAtIso,
          closedByUserId: principal.userId,
          closureNotes: input.notes ?? null,
          openPunchItemIds: blockers.allDlpPunchItemIds,
          warrantyMirIds: blockers.warrantyMirIds,
          warrantyDcIds: blockers.warrantyDcIds,
        };
      } else {
        snapshots.push({
          reopenedAt: locked.updatedAt.toISOString(),
          reopenedByUserId: principal.userId,
          reason: 'DLP remediation',
          closedAt: closedAtIso,
          closedByUserId: principal.userId,
          closureNotes: input.notes ?? null,
          openPunchItemIds: blockers.allDlpPunchItemIds,
          warrantyMirIds: blockers.warrantyMirIds,
          warrantyDcIds: blockers.warrantyDcIds,
        });
      }

      const updated = await tx.updateProjectStatus(principal.companyId, projectId, locked.rowVersion, {
        status: 'completed',
        dlpRemediationSnapshotsJsonb: snapshots,
      });
      if (!updated) {
        throw new AppError('STALE_VERSION', 'Project was modified concurrently.', 409);
      }

      await createAuthRepository(transaction).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'project.dlp_closed',
        targetType: 'project',
        targetId: projectId,
        requestId,
        metadata: {
          closedAt: closedAtIso,
          notes: input.notes ?? null,
          punchItemCount: blockers.allDlpPunchItemIds.length,
          warrantyDcCount: blockers.warrantyDcIds.length,
        },
      });
    });

    return this.get(principal, projectId);
  }

  async releaseReservedStock(
    principal: AuthenticatedPrincipal,
    projectId: string,
    input: { expectedVersion: number; reason: string },
    requestId: string,
  ) {
    this.assert(principal, 'project.read');
    this.assert(principal, 'project.status.manage');
    const hasStoreOrManagementSignoff =
      isAdministrator(principal) ||
      hasPermission(principal, 'project.closure.exception') ||
      hasPermission(principal, 'inventory.reservation.manage') ||
      (await isCompanyManagementOrAdmin(this.database, principal.companyId, principal.userId));
    if (!hasStoreOrManagementSignoff) {
      throw new ForbiddenError(
        'Storekeeper reservation authority or Management sign-off is required to release reserved stock.',
      );
    }

    const repository = createProjectRepository(this.database);
    const readable = await repository.find(principal.companyId, principal.userId, projectId);
    if (!readable) throw new NotFoundError('Project not found.');

    const result = await this.database.transaction(async (tx) => {
      const repo = createProjectRepository(tx);
      const locked = await repo.lockProjectForUpdate(principal.companyId, projectId);
      if (!locked) throw new NotFoundError('Project not found.');
      if (locked.rowVersion !== input.expectedVersion) {
        throw new AppError('STALE_VERSION', 'Project was modified concurrently. Refresh and retry.', 409);
      }
      if (locked.status !== 'on_hold') {
        throw new AppError(
          'INVALID_STATUS_TRANSITION',
          'Reserved stock release from hold requires the project to be in on_hold status.',
          409,
        );
      }

      const activeReservations = await tx
        .select()
        .from(stockReservations)
        .where(
          and(
            eq(stockReservations.companyId, principal.companyId),
            eq(stockReservations.projectId, projectId),
            eq(stockReservations.status, 'active'),
          ),
        );

      const now = new Date();
      let releasedTotalQty = new Decimal(0);
      for (const res of activeReservations) {
        const remainingQty = Decimal.max(
          0,
          new Decimal(res.quantityReserved).minus(new Decimal(res.quantityIssued)),
        );
        releasedTotalQty = releasedTotalQty.plus(remainingQty);
        await tx
          .update(stockReservations)
          .set({ status: 'released', updatedAt: now })
          .where(eq(stockReservations.id, res.id));

        if (remainingQty.gt(0)) {
          const [mainLoc] = await tx
            .select({ id: stockLocations.id })
            .from(stockLocations)
            .where(
              and(
                eq(stockLocations.companyId, principal.companyId),
                eq(stockLocations.warehouseId, res.warehouseId),
                eq(stockLocations.locationType, 'main'),
              ),
            )
            .limit(1);
          if (mainLoc) {
            await tx
              .update(stockBalances)
              .set({
                quantityReserved: sql`GREATEST(0, ${stockBalances.quantityReserved} - ${remainingQty.toFixed(4)})`,
                updatedAt: now,
              })
              .where(
                and(
                  eq(stockBalances.companyId, principal.companyId),
                  eq(stockBalances.warehouseId, res.warehouseId),
                  eq(stockBalances.locationId, mainLoc.id),
                  eq(stockBalances.itemId, res.itemId),
                  res.brandOfferingId
                    ? eq(stockBalances.brandOfferingId, res.brandOfferingId)
                    : isNull(stockBalances.brandOfferingId),
                ),
              );
          }
        }
      }

      await createAuthRepository(tx).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'project.reserved_stock.released',
        targetType: 'project',
        targetId: projectId,
        requestId,
        metadata: {
          reason: input.reason,
          releasedCount: activeReservations.length,
          releasedTotalQty: releasedTotalQty.toFixed(4),
        },
      });

      return {
        projectId,
        releasedCount: activeReservations.length,
        releasedTotalQty: releasedTotalQty.toFixed(4),
        reason: input.reason,
      };
    });

    return result;
  }

  async transferPm(
    principal: AuthenticatedPrincipal,
    projectId: string,
    input: { newPmUserId: string; fromUserId?: string; reason: string },
    requestId: string,
  ) {
    this.assert(principal, 'project.read');
    await this.assertMemberManageAccess(principal, projectId);
    const repository = createProjectRepository(this.database);
    const project = await repository.find(principal.companyId, principal.userId, projectId);
    if (!project) throw new NotFoundError('Project not found.');
    if (project.status) {
      assertProjectWritable(project.status, 'member_manage');
    }

    const [eligibleRead, eligibleExec] = await Promise.all([
      createCrmRepository(this.database).findEligibleUser(principal.companyId, input.newPmUserId, 'project.read'),
      createCrmRepository(this.database).findEligibleUser(principal.companyId, input.newPmUserId, 'project.execution.read'),
    ]);
    if (!eligibleRead || !eligibleExec) {
      throw new AppError(
        'VALIDATION_ERROR',
        'Incoming Project Manager must be an active user holding project.read and project.execution.read permissions.',
        422,
      );
    }

    await this.database.transaction(async (tx) => {
      const repo = createProjectRepository(tx);
      const locked = await repo.lockProjectForUpdate(principal.companyId, projectId);
      if (!locked) throw new NotFoundError('Project not found.');
      if (locked.status) {
        assertProjectWritable(locked.status, 'member_manage');
      }

      const currentPms = await tx
        .select({ userId: projectMembers.userId })
        .from(projectMembers)
        .where(
          and(
            eq(projectMembers.companyId, principal.companyId),
            eq(projectMembers.projectId, projectId),
            eq(projectMembers.role, 'project_manager'),
            ...(input.fromUserId ? [eq(projectMembers.userId, input.fromUserId)] : []),
          ),
        );

      const demotedIds = currentPms
        .map((pm) => pm.userId)
        .filter((uid) => uid !== input.newPmUserId);

      if (demotedIds.length > 0) {
        await tx
          .update(projectMembers)
          .set({ role: 'member' })
          .where(
            and(
              eq(projectMembers.companyId, principal.companyId),
              eq(projectMembers.projectId, projectId),
              inArray(projectMembers.userId, demotedIds),
            ),
          );
      }

      await repo.addMember({
        companyId: principal.companyId,
        projectId,
        userId: input.newPmUserId,
        role: 'project_manager',
        assignedByUserId: principal.userId,
      });

      await createNotificationRepository(tx).createMany([
        {
          companyId: principal.companyId,
          recipientUserId: input.newPmUserId,
          type: 'project.pm_transferred',
          severity: 'info',
          title: 'Assigned as Project Manager',
          message: `You were appointed Project Manager for ${project.projectNumber} (${project.title}). Reason: ${input.reason}`,
          link: `/projects/${projectId}`,
          targetType: 'project',
          targetId: projectId,
          dedupKey: `pm-transfer:${projectId}:${input.newPmUserId}:${Date.now()}`,
        },
      ]);

      await createAuthRepository(tx).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'project.pm_transferred',
        targetType: 'project',
        targetId: projectId,
        requestId,
        metadata: {
          newPmUserId: input.newPmUserId,
          demotedUserIds: demotedIds,
          reason: input.reason,
        },
      });
    });

    return this.get(principal, projectId);
  }

  async updateCommercialTerms(
    principal: AuthenticatedPrincipal,
    projectId: string,
    input: {
      contractualCompletionDate?: string;
      ldEnabled?: boolean;
      ldRatePercentPerWeek?: string;
      ldCapPercent?: string;
      retentionPercent?: string;
    },
    requestId: string,
  ) {
    this.assert(principal, 'project.read');
    if (
      !isAdministrator(principal) &&
      !hasPermission(principal, 'project.closure.exception') &&
      !(await isCompanyManagementOrAdmin(this.database, principal.companyId, principal.userId))
    ) {
      throw new ForbiddenError('Only Management or System Admin can update contractual LD or retention terms.');
    }
    const readable = await createProjectRepository(this.database).find(principal.companyId, principal.userId, projectId);
    if (!readable) throw new NotFoundError('Project not found.');

    await this.database.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(projectCommercialBaselines)
        .where(
          and(
            eq(projectCommercialBaselines.companyId, principal.companyId),
            eq(projectCommercialBaselines.projectId, projectId),
          ),
        )
        .limit(1);
      if (!existing) throw new NotFoundError('Commercial baseline not found for this project.');

      await tx
        .update(projectCommercialBaselines)
        .set({
          ...(input.contractualCompletionDate !== undefined
            ? { contractualCompletionDate: input.contractualCompletionDate }
            : {}),
          ...(input.ldEnabled !== undefined ? { ldEnabled: input.ldEnabled } : {}),
          ...(input.ldRatePercentPerWeek !== undefined
            ? { ldRatePercentPerWeek: input.ldRatePercentPerWeek }
            : {}),
          ...(input.ldCapPercent !== undefined ? { ldCapPercent: input.ldCapPercent } : {}),
          ...(input.retentionPercent !== undefined ? { retentionPercent: input.retentionPercent } : {}),
          updatedAt: new Date(),
        })
        .where(eq(projectCommercialBaselines.id, existing.id));

      await createAuthRepository(tx).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'project.commercial_terms.updated',
        targetType: 'project',
        targetId: projectId,
        requestId,
        metadata: input,
      });
    });

    return this.get(principal, projectId);
  }

  async cancellationSettlement(
    principal: AuthenticatedPrincipal,
    projectId: string,
    input: {
      expectedVersion: number;
      reason: string;
      cancellationDate?: string;
      workDoneLines: SettlementLineInput[];
      cancellationChargeLines: SettlementLineInput[];
      notes?: string;
    },
    requestId: string,
  ) {
    this.assert(principal, 'project.read');
    this.assert(principal, 'project.status.manage');
    if (
      !isAdministrator(principal) &&
      !hasPermission(principal, 'project.closure.exception') &&
      !(await isCompanyManagementOrAdmin(this.database, principal.companyId, principal.userId))
    ) {
      throw new ForbiddenError('Only Management or System Admin can execute project cancellation settlement.');
    }

    const readable = await createProjectRepository(this.database).find(principal.companyId, principal.userId, projectId);
    if (!readable) throw new NotFoundError('Project not found.');

    const settlementDate = input.cancellationDate ?? getBusinessDayString(new Date());

    const summary = await this.database.transaction(async (tx) => {
      const repo = createProjectRepository(tx);
      const locked = await repo.lockProjectForUpdate(principal.companyId, projectId);
      if (!locked) throw new NotFoundError('Project not found.');
      if (locked.rowVersion !== input.expectedVersion) {
        throw new AppError('STALE_VERSION', 'Project was modified concurrently. Refresh and retry.', 409);
      }
      if (locked.status !== 'started' && locked.status !== 'on_hold') {
        throw new AppError(
          'INVALID_STATUS_TRANSITION',
          `Project in status "${locked.status}" cannot run cancellation settlement.`,
          409,
        );
      }

      const [unverifiedTransitDcs, openDiscrepancies] = await Promise.all([
        tx
          .select({ id: deliveryChallans.id })
          .from(deliveryChallans)
          .where(
            and(
              eq(deliveryChallans.companyId, principal.companyId),
              eq(deliveryChallans.projectId, projectId),
              inArray(deliveryChallans.status, ['dispatched', 'discrepancy_pending']),
            ),
          )
          .limit(1),
        tx
          .select({ id: discrepancyReports.id })
          .from(discrepancyReports)
          .where(
            and(
              eq(discrepancyReports.companyId, principal.companyId),
              eq(discrepancyReports.projectId, projectId),
              eq(discrepancyReports.status, 'open'),
            ),
          )
          .limit(1),
      ]);
      if (unverifiedTransitDcs.length > 0 || openDiscrepancies.length > 0) {
        throw new AppError(
          'UNVERIFIED_TRANSIT_DCS_EXIST',
          'Cannot cancel project while IN_TRANSIT Delivery Challans or open POD discrepancies exist.',
          409,
        );
      }

      const [siteBalances, pendingRtns] = await Promise.all([
        tx
          .select({
            itemId: stockBalances.itemId,
            quantityOnHand: stockBalances.quantityOnHand,
          })
          .from(stockBalances)
          .innerJoin(stockLocations, eq(stockLocations.id, stockBalances.locationId))
          .where(
            and(
              eq(stockBalances.companyId, principal.companyId),
              eq(stockLocations.locationType, 'site'),
              eq(stockLocations.projectId, projectId),
            ),
          ),
        tx
          .select({ id: siteReturns.id })
          .from(siteReturns)
          .where(
            and(
              eq(siteReturns.companyId, principal.companyId),
              eq(siteReturns.projectId, projectId),
              eq(siteReturns.status, 'submitted'),
            ),
          )
          .limit(1),
      ]);
      const leftoverSiteQty = siteBalances.reduce(
        (acc, b) => acc.plus(new Decimal(b.quantityOnHand)),
        new Decimal(0),
      );
      if (leftoverSiteQty.gt('0.0001') || pendingRtns.length > 0) {
        throw new AppError(
          'SITE_STOCK_RETURN_REQUIRED',
          'All remaining SITE stock must be returned to Main Store via accepted Site Return (RTN) before project cancellation.',
          409,
          { leftoverSiteQty: leftoverSiteQty.toFixed(4), pendingRtnExists: pendingRtns.length > 0 },
        );
      }

      const now = new Date();
      // 1. Short-close all open vendor Purchase Orders for this project
      const openPos = await tx
        .select()
        .from(purchaseOrders)
        .where(
          and(
            eq(purchaseOrders.companyId, principal.companyId),
            eq(purchaseOrders.projectId, projectId),
            inArray(purchaseOrders.status, ['draft', 'pending_approval', 'approved', 'issued', 'partially_delivered']),
          ),
        );
      for (const po of openPos) {
        await tx
          .update(purchaseOrders)
          .set({
            status: 'short_closed',
            shortClosedAt: now,
            shortClosedByUserId: principal.userId,
            shortCloseReason: `Project cancelled: ${input.reason}`,
            updatedAt: now,
            rowVersion: po.rowVersion + 1,
          })
          .where(eq(purchaseOrders.id, po.id));

        const poLines = await tx
          .select()
          .from(purchaseOrderLines)
          .where(eq(purchaseOrderLines.purchaseOrderId, po.id));
        for (const line of poLines) {
          const remaining = Decimal.max(
            0,
            new Decimal(line.quantity).minus(new Decimal(line.receivedQuantity)),
          );
          if (remaining.gt(0)) {
            await tx
              .update(purchaseOrderLines)
              .set({ shortClosedQuantity: remaining.toFixed(4) })
              .where(eq(purchaseOrderLines.id, line.id));
          }
        }
      }

      // 2. Release active MAIN stock reservations
      const activeReservations = await tx
        .select()
        .from(stockReservations)
        .where(
          and(
            eq(stockReservations.companyId, principal.companyId),
            eq(stockReservations.projectId, projectId),
            eq(stockReservations.status, 'active'),
          ),
        );
      for (const res of activeReservations) {
        const remainingQty = Decimal.max(
          0,
          new Decimal(res.quantityReserved).minus(new Decimal(res.quantityIssued)),
        );
        await tx
          .update(stockReservations)
          .set({ status: 'released', updatedAt: now })
          .where(eq(stockReservations.id, res.id));

        if (remainingQty.gt(0)) {
          const [mainLoc] = await tx
            .select({ id: stockLocations.id })
            .from(stockLocations)
            .where(
              and(
                eq(stockLocations.companyId, principal.companyId),
                eq(stockLocations.warehouseId, res.warehouseId),
                eq(stockLocations.locationType, 'main'),
              ),
            )
            .limit(1);
          if (mainLoc) {
            await tx
              .update(stockBalances)
              .set({
                quantityReserved: sql`GREATEST(0, ${stockBalances.quantityReserved} - ${remainingQty.toFixed(4)})`,
                updatedAt: now,
              })
              .where(
                and(
                  eq(stockBalances.companyId, principal.companyId),
                  eq(stockBalances.warehouseId, res.warehouseId),
                  eq(stockBalances.locationId, mainLoc.id),
                  eq(stockBalances.itemId, res.itemId),
                  res.brandOfferingId
                    ? eq(stockBalances.brandOfferingId, res.brandOfferingId)
                    : isNull(stockBalances.brandOfferingId),
                ),
              );
          }
        }
      }

      // 3. Compute Work Done + Cancellation Charges vs Collected Receipts
      const computeLine = (line: SettlementLineInput) => {
        const taxable = new Decimal(line.taxableAmount).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
        const gstRate = new Decimal(line.gstRatePercent).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
        const tax = taxable.times(gstRate).dividedBy(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
        const total = taxable.plus(tax).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
        return { ...line, taxable, gstRate, tax, total };
      };
      const workDoneComputed = input.workDoneLines.map(computeLine);
      const chargesComputed = input.cancellationChargeLines.map(computeLine);
      const allLinesComputed = [...workDoneComputed, ...chargesComputed];

      const workDoneValue = workDoneComputed.reduce((a, l) => a.plus(l.total), new Decimal(0));
      const cancellationCharges = chargesComputed.reduce((a, l) => a.plus(l.total), new Decimal(0));
      const grossTotal = workDoneValue.plus(cancellationCharges);

      const receiptRows = await tx
        .select({ amount: receipts.amount })
        .from(receipts)
        .where(
          and(
            eq(receipts.companyId, principal.companyId),
            eq(receipts.projectId, projectId),
            inArray(receipts.status, ['recorded', 'verified']),
          ),
        );
      const collectedReceipts = receiptRows.reduce(
        (acc, r) => acc.plus(new Decimal(r.amount)),
        new Decimal(0),
      );

      let invoicedScheduleTotal = new Decimal(0);
      let invoicedAdvanceAmount = new Decimal(0);
      if (locked.billingMode === 'payment_schedule') {
        const schedInvRows = await tx
          .select({
            id: projectPaymentMilestones.id,
            orderIndex: projectPaymentMilestones.orderIndex,
            triggerType: projectPaymentMilestones.triggerType,
            billingStatus: projectPaymentMilestones.billingStatus,
            invoiceId: projectPaymentMilestones.invoiceId,
            invGrandTotal: invoices.grandTotal,
            invCnTotal: invoices.creditNoteTotal,
            invStatus: invoices.status,
          })
          .from(projectPaymentMilestones)
          .leftJoin(invoices, eq(invoices.id, projectPaymentMilestones.invoiceId))
          .where(
            and(
              eq(projectPaymentMilestones.companyId, principal.companyId),
              eq(projectPaymentMilestones.projectId, projectId),
            ),
          );

        for (const r of schedInvRows) {
          if (r.invoiceId && r.invStatus && r.invStatus !== 'cancelled') {
            const netBilled = Decimal.max(
              0,
              new Decimal(r.invGrandTotal ?? '0').minus(r.invCnTotal ?? '0'),
            );
            invoicedScheduleTotal = invoicedScheduleTotal.plus(netBilled);
            if (r.triggerType === 'on_project_start' || r.orderIndex === 1) {
              invoicedAdvanceAmount = invoicedAdvanceAmount.plus(netBilled);
            }
          } else if (r.billingStatus === 'pending' || r.billingStatus === 'ready_for_invoicing') {
            // Leave invoiced rows untouched; non-invoiced pending/ready rows need no cancellation status overwrite
          }
        }
      }

      const creditBasis =
        locked.billingMode === 'payment_schedule'
          ? Decimal.max(collectedReceipts, invoicedScheduleTotal)
          : collectedReceipts;
      const netSettlement = grossTotal.minus(creditBasis).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

      const periodKey = settlementDate.slice(0, 4);
      const prefix = await resolveCompanyDocumentPrefix(tx, principal.companyId);

      let settlementDocumentType: 'invoice' | 'credit_note' | 'settled_zero' = 'settled_zero';
      let invoiceId: string | null = null;
      let creditNoteId: string | null = null;

      if (netSettlement.gt(0)) {
        settlementDocumentType = 'invoice';
        const [invCounter] = await tx
          .insert(documentCounters)
          .values({ companyId: principal.companyId, documentType: 'INVOICE', periodKey, nextValue: 2, updatedAt: now })
          .onConflictDoUpdate({
            target: [documentCounters.companyId, documentCounters.documentType, documentCounters.periodKey],
            set: { nextValue: sql`${documentCounters.nextValue} + 1`, updatedAt: now },
          })
          .returning({ allocated: sql<number>`${documentCounters.nextValue} - 1` });
        const invoiceNumber = `${formatCompanyPrefixedCode(prefix, 'INV')}-${periodKey}-${String(invCounter!.allocated).padStart(6, '0')}`;

        const rawLines =
          allLinesComputed.length > 0
            ? allLinesComputed
            : [
                computeLine({
                  description: 'Project Cancellation Final Settlement',
                  taxableAmount: netSettlement.toFixed(2),
                  gstRatePercent: '0.00',
                }),
              ];
        const ratio = grossTotal.gt(0) && collectedReceipts.gt(0) ? netSettlement.dividedBy(grossTotal) : new Decimal(1);
        let runningTotal = new Decimal(0);
        const scaledLines = rawLines.map((line, idx) => {
          const isLast = idx === rawLines.length - 1;
          if (ratio.eq(1)) {
            return {
              description: line.description,
              hsnSacCode: line.hsnSacCode ?? null,
              taxPercent: line.gstRate,
              taxable: line.taxable,
              tax: line.tax,
              total: line.total,
            };
          }
          const scaledTotal = isLast
            ? netSettlement.minus(runningTotal).toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
            : line.total.times(ratio).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
          runningTotal = runningTotal.plus(scaledTotal);
          const divisor = new Decimal(1).plus(line.gstRate.dividedBy(100));
          const scaledTaxable = scaledTotal.dividedBy(divisor).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
          const scaledTax = scaledTotal.minus(scaledTaxable).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
          return {
            description: line.description,
            hsnSacCode: line.hsnSacCode ?? null,
            taxPercent: line.gstRate,
            taxable: scaledTaxable,
            tax: scaledTax,
            total: scaledTotal,
          };
        });

        const subtotal = scaledLines.reduce((a, l) => a.plus(l.taxable), new Decimal(0));
        const taxAmount = scaledLines.reduce((a, l) => a.plus(l.tax), new Decimal(0));
        const grandTotal = scaledLines.reduce((a, l) => a.plus(l.total), new Decimal(0));

        const [createdInvoice] = await tx
          .insert(invoices)
          .values({
            companyId: principal.companyId,
            projectId,
            customerId: locked.customerId,
            invoiceNumber,
            status: 'issued',
            invoiceDate: settlementDate,
            dueDate: settlementDate,
            currency: 'INR',
            subtotal: subtotal.toFixed(2),
            discountAmount: '0.00',
            taxAmount: taxAmount.toFixed(2),
            retentionAmount: '0.00',
            roundingAdjustment: '0.00',
            grandTotal: grandTotal.toFixed(2),
            creditNoteTotal: '0.00',
            amountPaid: '0.00',
            balanceDue: grandTotal.toFixed(2),
            taxBreakdownJson: scaledLines.map((l) => ({
              label: l.description,
              ratePercent: l.taxPercent.toFixed(2),
              taxableAmount: l.taxable.toFixed(2),
              taxAmount: l.tax.toFixed(2),
            })),
            notes: input.notes ?? `Project Cancellation Settlement: ${input.reason}`,
            createdByUserId: principal.userId,
            approvedByUserId: principal.userId,
            issuedAt: now,
          })
          .returning();
        invoiceId = createdInvoice!.id;

        await tx.insert(invoiceLines).values(
          scaledLines.map((l, idx) => ({
            companyId: principal.companyId,
            invoiceId: createdInvoice!.id,
            lineNumber: idx + 1,
            description: l.description,
            hsnSacCode: l.hsnSacCode,
            quantity: '1.0000',
            unitSymbol: 'LS',
            unitRate: l.taxable.toFixed(2),
            taxPercent: l.taxPercent.toFixed(2),
            taxAmount: l.tax.toFixed(2),
            lineTotal: l.total.toFixed(2),
          })),
        );
      } else if (netSettlement.lt(0)) {
        settlementDocumentType = 'credit_note';
        const refundAmount = netSettlement.abs().toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

        const [latestInvoice] = await tx
          .select()
          .from(invoices)
          .where(
            and(
              eq(invoices.companyId, principal.companyId),
              eq(invoices.projectId, projectId),
              inArray(invoices.status, ['issued', 'partially_paid', 'paid']),
              ...(locked.billingMode === 'payment_schedule'
                ? [isNotNull(invoices.paymentScheduleRowId)]
                : []),
            ),
          )
          .orderBy(desc(invoices.issuedAt), desc(invoices.createdAt))
          .limit(1);

        let targetInvoice = latestInvoice;
        if (!targetInvoice) {
          const [invCounter] = await tx
            .insert(documentCounters)
            .values({ companyId: principal.companyId, documentType: 'INVOICE', periodKey, nextValue: 2, updatedAt: now })
            .onConflictDoUpdate({
              target: [documentCounters.companyId, documentCounters.documentType, documentCounters.periodKey],
              set: { nextValue: sql`${documentCounters.nextValue} + 1`, updatedAt: now },
            })
            .returning({ allocated: sql<number>`${documentCounters.nextValue} - 1` });
          const baseInvoiceNumber = `${formatCompanyPrefixedCode(prefix, 'INV')}-${periodKey}-${String(invCounter!.allocated).padStart(6, '0')}`;
          const [baseInv] = await tx
            .insert(invoices)
            .values({
              companyId: principal.companyId,
              projectId,
              customerId: locked.customerId,
              invoiceNumber: baseInvoiceNumber,
              status: 'paid',
              invoiceDate: settlementDate,
              dueDate: settlementDate,
              currency: 'INR',
              subtotal: collectedReceipts.toFixed(2),
              discountAmount: '0.00',
              taxAmount: '0.00',
              retentionAmount: '0.00',
              roundingAdjustment: '0.00',
              grandTotal: collectedReceipts.toFixed(2),
              creditNoteTotal: '0.00',
              amountPaid: collectedReceipts.toFixed(2),
              balanceDue: '0.00',
              notes: 'Advance settlement baseline prior to project cancellation credit note.',
              createdByUserId: principal.userId,
              approvedByUserId: principal.userId,
              issuedAt: now,
            })
            .returning();
          targetInvoice = baseInv!;
          await tx.insert(invoiceLines).values([
            {
              companyId: principal.companyId,
              invoiceId: targetInvoice.id,
              lineNumber: 1,
              description: 'Advance Collected Settlement Baseline',
              quantity: '1.0000',
              unitSymbol: 'LS',
              unitRate: collectedReceipts.toFixed(2),
              taxPercent: '0.00',
              taxAmount: '0.00',
              lineTotal: collectedReceipts.toFixed(2),
            },
          ]);
        }

        const [cnCounter] = await tx
          .insert(documentCounters)
          .values({ companyId: principal.companyId, documentType: 'CREDIT_NOTE', periodKey, nextValue: 2, updatedAt: now })
          .onConflictDoUpdate({
            target: [documentCounters.companyId, documentCounters.documentType, documentCounters.periodKey],
            set: { nextValue: sql`${documentCounters.nextValue} + 1`, updatedAt: now },
          })
          .returning({ allocated: sql<number>`${documentCounters.nextValue} - 1` });
        const creditNoteNumber = `${formatCompanyPrefixedCode(prefix, 'CN')}-${periodKey}-${String(cnCounter!.allocated).padStart(6, '0')}`;

        const [createdCn] = await tx
          .insert(creditNotes)
          .values({
            companyId: principal.companyId,
            creditNoteNumber,
            invoiceId: targetInvoice.id,
            projectId,
            customerId: locked.customerId,
            status: 'issued',
            creditDate: settlementDate,
            reason: `Project cancellation refund settlement: ${input.reason}`,
            subtotal: refundAmount.toFixed(2),
            taxAmount: '0.00',
            totalAmount: refundAmount.toFixed(2),
            createdByUserId: principal.userId,
            approvedByUserId: principal.userId,
            issuedAt: now,
          })
          .returning();
        creditNoteId = createdCn!.id;
        invoiceId = targetInvoice.id;

        const nextCnTotal = new Decimal(targetInvoice.creditNoteTotal).plus(refundAmount);
        const nextBalance = Decimal.max(0, new Decimal(targetInvoice.balanceDue).minus(refundAmount));
        await tx
          .update(invoices)
          .set({
            creditNoteTotal: nextCnTotal.toFixed(2),
            balanceDue: nextBalance.toFixed(2),
            updatedAt: now,
          })
          .where(eq(invoices.id, targetInvoice.id));
      }

      const updated = await repo.updateProjectStatus(principal.companyId, projectId, locked.rowVersion, {
        status: 'cancelled',
      });
      if (!updated) {
        throw new AppError('STALE_VERSION', 'Project was modified concurrently.', 409);
      }

      await createAuthRepository(tx).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'project.cancellation_settled',
        targetType: 'project',
        targetId: projectId,
        requestId,
        metadata: {
          reason: input.reason,
          settlementDate,
          workDoneValue: workDoneValue.toFixed(2),
          cancellationCharges: cancellationCharges.toFixed(2),
          collectedReceipts: collectedReceipts.toFixed(2),
          invoicedAdvanceAmount: invoicedAdvanceAmount.toFixed(2),
          invoicedScheduleTotal: invoicedScheduleTotal.toFixed(2),
          netSettlement: netSettlement.toFixed(2),
          settlementDocumentType,
          invoiceId,
          creditNoteId,
          shortClosedPoCount: openPos.length,
          releasedReservationCount: activeReservations.length,
        },
      });

      return {
        workDoneValue: workDoneValue.toFixed(2),
        cancellationCharges: cancellationCharges.toFixed(2),
        collectedReceipts: collectedReceipts.toFixed(2),
        invoicedAdvanceAmount: invoicedAdvanceAmount.toFixed(2),
        invoicedScheduleTotal: invoicedScheduleTotal.toFixed(2),
        netSettlement: netSettlement.toFixed(2),
        settlementDocumentType,
        invoiceId,
        creditNoteId,
        shortClosedPoCount: openPos.length,
        releasedReservationCount: activeReservations.length,
      };
    });

    const projectDetail = await this.get(principal, projectId);
    return { ...projectDetail, settlement: summary };
  }
}

export const projectService = new ProjectService();
