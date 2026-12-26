import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { isModuleEnabled } from "../../core/http/moduleGate.js";
import { getEffectiveLeaveUserIdSetOnDate } from "../hr/effectiveLeave.js";
import { recordAuditEvent } from "../platform/auditWriter.js";
import { getBusinessDayString } from "../platform/platform.businessDays.js";
import { projectAccessCondition } from "../projects/project.repository.js";
import { validateProjectFileId, type ProjectPrivateFileCategory } from "../projects/projectFiles.service.js";
import {
  dailyProgressReports,
  deliveryChallans,
  discrepancyReports,
  documentCounters,
  invoices,
  items,
  materialIssueRequests,
  notifications,
  outboxJobs,
  projectCommercialBaselines,
  projectDelays,
  projectExpenses,
  projectHandoverDocuments,
  projectHandoverRecords,
  projectMembers,
  projectPaymentMilestones,
  projectPunchItems,
  projects,
  projectVariations,
  purchaseOrders,
  qualityChecklistTemplates,
  qualityInspections,
  qualityTestReports,
  roles,
  siteReturns,
  stockBalances,
  stockLocations,
  units,
  userRoleAssignments,
  users,
  vendorBills,
  warehouses,
} from "../../infrastructure/database/schema/index.js";

export type TxOrDb = NodePgDatabase<Record<string, unknown>>;

export class QualityRepository {
  constructor(private readonly db: NodePgDatabase<Record<string, unknown>>) {}

  getDb(): TxOrDb {
    return this.db;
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
      .values({
        companyId,
        documentType,
        periodKey,
        nextValue: 2,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [
          documentCounters.companyId,
          documentCounters.documentType,
          documentCounters.periodKey,
        ],
        set: {
          nextValue: sql`${documentCounters.nextValue} + 1`,
          updatedAt: now,
        },
      })
      .returning({ allocated: sql<number>`${documentCounters.nextValue} - 1` });

    if (!counter) {
      throw new Error(`Failed to allocate document number for ${documentType}`);
    }

    const seq = String(counter.allocated).padStart(5, "0");
    return `${prefix}-${year}-${seq}`;
  }

  async checkProjectAccess(
    companyId: string,
    userId: string,
    projectId: string,
  ): Promise<boolean> {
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

  async validatePrivateFile(
    companyId: string,
    projectId: string,
    fileId: string,
    allowedCategories?: readonly ProjectPrivateFileCategory[],
    executor: TxOrDb = this.db,
  ) {
    return validateProjectFileId(
      executor as never,
      companyId,
      projectId,
      fileId,
      allowedCategories,
    );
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

  async updateProjectStatus(
    companyId: string,
    projectId: string,
    status: "started" | "on_hold" | "completed" | "dlp_reopened" | "commercial_closed" | "cancelled",
    executor: TxOrDb = this.db,
  ) {
    const [row] = await executor
      .update(projects)
      .set({
        status,
        rowVersion: sql`${projects.rowVersion} + 1`,
        updatedAt: new Date(),
      })
      .where(and(eq(projects.companyId, companyId), eq(projects.id, projectId)))
      .returning();
    return row ?? null;
  }

  // ==========================================
  // Checklist Templates
  // ==========================================

  async listTemplates(companyId: string, category?: string) {
    const conditions = [eq(qualityChecklistTemplates.companyId, companyId)];
    if (category) {
      conditions.push(eq(qualityChecklistTemplates.category, category));
    }

    return this.db
      .select()
      .from(qualityChecklistTemplates)
      .where(and(...conditions))
      .orderBy(
        asc(qualityChecklistTemplates.category),
        asc(qualityChecklistTemplates.title),
      );
  }

  async findTemplateById(companyId: string, templateId: string) {
    const [row] = await this.db
      .select()
      .from(qualityChecklistTemplates)
      .where(
        and(
          eq(qualityChecklistTemplates.companyId, companyId),
          eq(qualityChecklistTemplates.id, templateId),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  async createTemplate(
    data: typeof qualityChecklistTemplates.$inferInsert,
    executor: TxOrDb = this.db,
  ) {
    const [row] = await executor
      .insert(qualityChecklistTemplates)
      .values(data)
      .returning();
    return row;
  }

  async updateTemplate(
    companyId: string,
    templateId: string,
    data: Partial<typeof qualityChecklistTemplates.$inferInsert>,
    executor: TxOrDb = this.db,
  ) {
    const [row] = await executor
      .update(qualityChecklistTemplates)
      .set({
        ...data,
        rowVersion: sql`${qualityChecklistTemplates.rowVersion} + 1`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(qualityChecklistTemplates.companyId, companyId),
          eq(qualityChecklistTemplates.id, templateId),
        ),
      )
      .returning();
    return row ?? null;
  }

  // ==========================================
  // Quality Inspections
  // ==========================================

  async listInspections(companyId: string, projectId: string, status?: string) {
    const conditions = [
      eq(qualityInspections.companyId, companyId),
      eq(qualityInspections.projectId, projectId),
    ];
    if (status) {
      conditions.push(eq(qualityInspections.status, status));
    }

    return this.db
      .select({
        id: qualityInspections.id,
        inspectionNumber: qualityInspections.inspectionNumber,
        projectId: qualityInspections.projectId,
        templateId: qualityInspections.templateId,
        title: qualityInspections.title,
        category: qualityInspections.category,
        inspectionDate: qualityInspections.inspectionDate,
        inspectorUserId: qualityInspections.inspectorUserId,
        inspectorName: users.name,
        witnessName: qualityInspections.witnessName,
        isDlpItem: qualityInspections.isDlpItem,
        status: qualityInspections.status,
        checklistSnapshotJsonb: qualityInspections.checklistSnapshotJsonb,
        executorOutcome: qualityInspections.executorOutcome,
        reviewerDecision: qualityInspections.reviewerDecision,
        results: qualityInspections.results,
        summaryRemarks: qualityInspections.summaryRemarks,
        reviewedByUserId: qualityInspections.reviewedByUserId,
        reviewedAt: qualityInspections.reviewedAt,
        rowVersion: qualityInspections.rowVersion,
        createdAt: qualityInspections.createdAt,
      })
      .from(qualityInspections)
      .leftJoin(users, eq(qualityInspections.inspectorUserId, users.id))
      .where(and(...conditions))
      .orderBy(
        desc(qualityInspections.inspectionDate),
        desc(qualityInspections.createdAt),
      );
  }

  async findInspectionById(companyId: string, inspectionId: string) {
    const [row] = await this.db
      .select({
        id: qualityInspections.id,
        inspectionNumber: qualityInspections.inspectionNumber,
        companyId: qualityInspections.companyId,
        projectId: qualityInspections.projectId,
        templateId: qualityInspections.templateId,
        title: qualityInspections.title,
        category: qualityInspections.category,
        inspectionDate: qualityInspections.inspectionDate,
        inspectorUserId: qualityInspections.inspectorUserId,
        inspectorName: users.name,
        witnessName: qualityInspections.witnessName,
        isDlpItem: qualityInspections.isDlpItem,
        status: qualityInspections.status,
        checklistSnapshotJsonb: qualityInspections.checklistSnapshotJsonb,
        executorOutcome: qualityInspections.executorOutcome,
        reviewerDecision: qualityInspections.reviewerDecision,
        results: qualityInspections.results,
        summaryRemarks: qualityInspections.summaryRemarks,
        reviewedByUserId: qualityInspections.reviewedByUserId,
        reviewedAt: qualityInspections.reviewedAt,
        rowVersion: qualityInspections.rowVersion,
        createdAt: qualityInspections.createdAt,
      })
      .from(qualityInspections)
      .leftJoin(users, eq(qualityInspections.inspectorUserId, users.id))
      .where(
        and(
          eq(qualityInspections.companyId, companyId),
          eq(qualityInspections.id, inspectionId),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  async createInspection(
    data: typeof qualityInspections.$inferInsert,
    executor: TxOrDb = this.db,
  ) {
    const [row] = await executor
      .insert(qualityInspections)
      .values(data)
      .returning();
    return row;
  }

  async updateInspection(
    companyId: string,
    inspectionId: string,
    data: Partial<typeof qualityInspections.$inferInsert>,
    executor: TxOrDb = this.db,
    expectedVersion?: number,
  ) {
    const [row] = await executor
      .update(qualityInspections)
      .set({
        ...data,
        rowVersion: sql`${qualityInspections.rowVersion} + 1`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(qualityInspections.companyId, companyId),
          eq(qualityInspections.id, inspectionId),
          ...(expectedVersion !== undefined ? [eq(qualityInspections.rowVersion, expectedVersion)] : []),
        ),
      )
      .returning();
    return row ?? null;
  }

  // ==========================================
  // Test Reports
  // ==========================================

  async listTestReports(
    companyId: string,
    projectId: string,
    testType?: string,
  ) {
    const conditions = [
      eq(qualityTestReports.companyId, companyId),
      eq(qualityTestReports.projectId, projectId),
    ];
    if (testType) {
      conditions.push(eq(qualityTestReports.testType, testType));
    }

    return this.db
      .select({
        id: qualityTestReports.id,
        reportNumber: qualityTestReports.reportNumber,
        projectId: qualityTestReports.projectId,
        inspectionId: qualityTestReports.inspectionId,
        testType: qualityTestReports.testType,
        testDate: qualityTestReports.testDate,
        testLocation: qualityTestReports.testLocation,
        parameters: qualityTestReports.parameters,
        acceptanceCriteriaJsonb: qualityTestReports.acceptanceCriteriaJsonb,
        computedResult: qualityTestReports.computedResult,
        conductedByUserId: qualityTestReports.conductedByUserId,
        conductedByName: users.name,
        witnessedBy: qualityTestReports.witnessedBy,
        isDlpItem: qualityTestReports.isDlpItem,
        status: qualityTestReports.status,
        certificateUrl: qualityTestReports.certificateUrl,
        certificateFileId: qualityTestReports.certificateFileId,
        remarks: qualityTestReports.remarks,
        rowVersion: qualityTestReports.rowVersion,
        createdAt: qualityTestReports.createdAt,
      })
      .from(qualityTestReports)
      .leftJoin(users, eq(qualityTestReports.conductedByUserId, users.id))
      .where(and(...conditions))
      .orderBy(
        desc(qualityTestReports.testDate),
        desc(qualityTestReports.createdAt),
      );
  }

  async findTestReportById(companyId: string, reportId: string) {
    const [row] = await this.db
      .select({
        id: qualityTestReports.id,
        reportNumber: qualityTestReports.reportNumber,
        companyId: qualityTestReports.companyId,
        projectId: qualityTestReports.projectId,
        inspectionId: qualityTestReports.inspectionId,
        testType: qualityTestReports.testType,
        testDate: qualityTestReports.testDate,
        testLocation: qualityTestReports.testLocation,
        parameters: qualityTestReports.parameters,
        acceptanceCriteriaJsonb: qualityTestReports.acceptanceCriteriaJsonb,
        computedResult: qualityTestReports.computedResult,
        conductedByUserId: qualityTestReports.conductedByUserId,
        conductedByName: users.name,
        witnessedBy: qualityTestReports.witnessedBy,
        isDlpItem: qualityTestReports.isDlpItem,
        status: qualityTestReports.status,
        certificateUrl: qualityTestReports.certificateUrl,
        certificateFileId: qualityTestReports.certificateFileId,
        remarks: qualityTestReports.remarks,
        rowVersion: qualityTestReports.rowVersion,
        createdAt: qualityTestReports.createdAt,
      })
      .from(qualityTestReports)
      .leftJoin(users, eq(qualityTestReports.conductedByUserId, users.id))
      .where(
        and(
          eq(qualityTestReports.companyId, companyId),
          eq(qualityTestReports.id, reportId),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  async createTestReport(
    data: typeof qualityTestReports.$inferInsert,
    executor: TxOrDb = this.db,
  ) {
    const [row] = await executor
      .insert(qualityTestReports)
      .values(data)
      .returning();
    return row;
  }

  async updateTestReport(
    companyId: string,
    reportId: string,
    data: Partial<typeof qualityTestReports.$inferInsert>,
    executor: TxOrDb = this.db,
    expectedVersion?: number,
  ) {
    const [row] = await executor
      .update(qualityTestReports)
      .set({
        ...data,
        rowVersion: sql`${qualityTestReports.rowVersion} + 1`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(qualityTestReports.companyId, companyId),
          eq(qualityTestReports.id, reportId),
          ...(expectedVersion !== undefined ? [eq(qualityTestReports.rowVersion, expectedVersion)] : []),
        ),
      )
      .returning();
    return row ?? null;
  }

  async evaluateHandoverQualityGate(
    companyId: string,
    projectId: string,
    requiredTestTypes: string[] = ['hydrostatic_pressure'],
  ) {
    const [inspections, testReports, punches] = await Promise.all([
      this.db
        .select({
          id: qualityInspections.id,
          inspectionNumber: qualityInspections.inspectionNumber,
          title: qualityInspections.title,
          category: qualityInspections.category,
          inspectionDate: qualityInspections.inspectionDate,
          status: qualityInspections.status,
          executorOutcome: qualityInspections.executorOutcome,
          reviewerDecision: qualityInspections.reviewerDecision,
          isDlpItem: qualityInspections.isDlpItem,
          createdAt: qualityInspections.createdAt,
        })
        .from(qualityInspections)
        .where(
          and(
            eq(qualityInspections.companyId, companyId),
            eq(qualityInspections.projectId, projectId),
            eq(qualityInspections.isDlpItem, false),
          ),
        ),
      this.db
        .select({
          id: qualityTestReports.id,
          reportNumber: qualityTestReports.reportNumber,
          testType: qualityTestReports.testType,
          testDate: qualityTestReports.testDate,
          testLocation: qualityTestReports.testLocation,
          status: qualityTestReports.status,
          computedResult: qualityTestReports.computedResult,
          isDlpItem: qualityTestReports.isDlpItem,
          createdAt: qualityTestReports.createdAt,
        })
        .from(qualityTestReports)
        .where(
          and(
            eq(qualityTestReports.companyId, companyId),
            eq(qualityTestReports.projectId, projectId),
            eq(qualityTestReports.isDlpItem, false),
          ),
        ),
      this.db
        .select({
          id: projectPunchItems.id,
          itemNumber: projectPunchItems.itemNumber,
          title: projectPunchItems.title,
          severity: projectPunchItems.severity,
          status: projectPunchItems.status,
          inspectionId: projectPunchItems.inspectionId,
          sourceInspectionId: projectPunchItems.sourceInspectionId,
          sourceTestReportId: projectPunchItems.sourceTestReportId,
          isDlpItem: projectPunchItems.isDlpItem,
        })
        .from(projectPunchItems)
        .where(
          and(
            eq(projectPunchItems.companyId, companyId),
            eq(projectPunchItems.projectId, projectId),
            eq(projectPunchItems.isDlpItem, false),
          ),
        ),
    ]);

    const openFailedInspections = inspections.filter((ins) => {
      const isFailed =
        ins.status === 'failed_with_punch_items' ||
        ins.status === 'rejected' ||
        ins.reviewerDecision === 'returned';
      if (!isFailed) return false;

      const linkedPunches = punches.filter(
        (p) => p.sourceInspectionId === ins.id || p.inspectionId === ins.id,
      );
      const hasUnclosedLinkedPunch = linkedPunches.some(
        (p) => p.status !== 'verified_closed' && p.status !== 'cancelled',
      );
      if (hasUnclosedLinkedPunch) return true;

      if (linkedPunches.some((p) => p.status === 'verified_closed')) {
        return false;
      }

      const hasNewerPassing = inspections.some(
        (other) =>
          other.id !== ins.id &&
          other.category === ins.category &&
          other.status === 'passed' &&
          (other.inspectionDate > ins.inspectionDate ||
            new Date(other.createdAt).getTime() > new Date(ins.createdAt).getTime()),
      );
      return !hasNewerPassing;
    });

    const unreplacedRejectedTestReports = testReports.filter((tr) => {
      if (tr.status !== 'rejected') return false;
      const normLoc = tr.testLocation.trim().toLowerCase();
      return !testReports.some(
        (other) =>
          other.id !== tr.id &&
          other.status === 'verified' &&
          other.computedResult !== 'fail' &&
          other.testType === tr.testType &&
          other.testLocation.trim().toLowerCase() === normLoc &&
          (other.testDate > tr.testDate ||
            new Date(other.createdAt).getTime() > new Date(tr.createdAt).getTime()),
      );
    });

    const effectiveRequired =
      requiredTestTypes.length > 0 ? requiredTestTypes : ['hydrostatic_pressure'];
    const verifiedTestTypes = new Set(
      testReports
        .filter((tr) => tr.status === 'verified' && tr.computedResult !== 'fail')
        .map((tr) => tr.testType),
    );
    const missingRequiredTestTypes = effectiveRequired.filter((tt) => !verifiedTestTypes.has(tt));

    const unresolvedCriticalMajorPunchItems = punches.filter(
      (p) =>
        (p.severity === 'critical' || p.severity === 'major') &&
        p.status !== 'verified_closed' &&
        p.status !== 'cancelled',
    );

    const isClear =
      openFailedInspections.length === 0 &&
      unreplacedRejectedTestReports.length === 0 &&
      missingRequiredTestTypes.length === 0 &&
      unresolvedCriticalMajorPunchItems.length === 0;

    return {
      isClear,
      requiredTestTypes: effectiveRequired,
      openFailedInspections,
      unreplacedRejectedTestReports,
      missingRequiredTestTypes,
      unresolvedCriticalMajorPunchItems,
    };
  }

  async listHandoverDocuments(companyId: string, handoverRecordId: string) {
    return this.db
      .select()
      .from(projectHandoverDocuments)
      .where(
        and(
          eq(projectHandoverDocuments.companyId, companyId),
          eq(projectHandoverDocuments.handoverRecordId, handoverRecordId),
        ),
      )
      .orderBy(asc(projectHandoverDocuments.documentType), desc(projectHandoverDocuments.versionNumber));
  }

  async upsertHandoverDocumentVersion(
    params: {
      companyId: string;
      projectId: string;
      handoverRecordId: string;
      documentType: 'clearance' | 'noc' | 'completion';
      documentNumber: string | null;
      issuerOrSignatory: string | null;
      documentDate: string | null;
      expiryDate?: string | null;
      fileId: string | null;
      uploadedByUserId: string;
    },
    executor: TxOrDb = this.db,
  ) {
    const existing = await executor
      .select({ versionNumber: projectHandoverDocuments.versionNumber, id: projectHandoverDocuments.id })
      .from(projectHandoverDocuments)
      .where(
        and(
          eq(projectHandoverDocuments.handoverRecordId, params.handoverRecordId),
          eq(projectHandoverDocuments.documentType, params.documentType),
        ),
      )
      .orderBy(desc(projectHandoverDocuments.versionNumber));

    const nextVersion = existing.length > 0 ? existing[0]!.versionNumber + 1 : 1;
    if (existing.length > 0) {
      await executor
        .update(projectHandoverDocuments)
        .set({ isCurrent: false, updatedAt: new Date() })
        .where(
          and(
            eq(projectHandoverDocuments.handoverRecordId, params.handoverRecordId),
            eq(projectHandoverDocuments.documentType, params.documentType),
            eq(projectHandoverDocuments.isCurrent, true),
          ),
        );
    }

    const [created] = await executor
      .insert(projectHandoverDocuments)
      .values({
        companyId: params.companyId,
        projectId: params.projectId,
        handoverRecordId: params.handoverRecordId,
        documentType: params.documentType,
        versionNumber: nextVersion,
        isCurrent: true,
        documentNumber: params.documentNumber?.trim() || null,
        issuerOrSignatory: params.issuerOrSignatory?.trim() || null,
        documentDate: params.documentDate,
        expiryDate: params.expiryDate ?? null,
        fileId: params.fileId,
        reviewStatus: 'pending_review',
        uploadedByUserId: params.uploadedByUserId,
        isLocked: false,
      })
      .returning();

    return created ?? null;
  }

  async getCurrentHandoverDocument(
    companyId: string,
    handoverRecordId: string,
    documentType: 'clearance' | 'noc' | 'completion',
    executor: TxOrDb = this.db,
  ) {
    const [row] = await executor
      .select()
      .from(projectHandoverDocuments)
      .where(
        and(
          eq(projectHandoverDocuments.companyId, companyId),
          eq(projectHandoverDocuments.handoverRecordId, handoverRecordId),
          eq(projectHandoverDocuments.documentType, documentType),
          eq(projectHandoverDocuments.isCurrent, true),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  async updateCurrentHandoverDocument(
    companyId: string,
    docId: string,
    data: Partial<typeof projectHandoverDocuments.$inferInsert>,
    executor: TxOrDb = this.db,
  ) {
    const [row] = await executor
      .update(projectHandoverDocuments)
      .set({ ...data, updatedAt: new Date() })
      .where(and(eq(projectHandoverDocuments.companyId, companyId), eq(projectHandoverDocuments.id, docId)))
      .returning();
    return row ?? null;
  }

  async lockAllCurrentHandoverDocuments(
    companyId: string,
    handoverRecordId: string,
    executor: TxOrDb = this.db,
  ) {
    await executor
      .update(projectHandoverDocuments)
      .set({ isLocked: true, updatedAt: new Date() })
      .where(
        and(
          eq(projectHandoverDocuments.companyId, companyId),
          eq(projectHandoverDocuments.handoverRecordId, handoverRecordId),
        ),
      );
  }

  async getProjectCommercialBaseline(companyId: string, projectId: string) {
    const [row] = await this.db
      .select()
      .from(projectCommercialBaselines)
      .where(
        and(
          eq(projectCommercialBaselines.companyId, companyId),
          eq(projectCommercialBaselines.projectId, projectId),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  async getPaymentScheduleCompletionCheck(companyId: string, projectId: string) {
    const [proj] = await this.db
      .select({
        billingMode: projects.billingMode,
        revisedContractValue: projectCommercialBaselines.revisedContractValue,
        originalContractValue: projectCommercialBaselines.originalContractValue,
      })
      .from(projects)
      .leftJoin(projectCommercialBaselines, eq(projectCommercialBaselines.projectId, projects.id))
      .where(and(eq(projects.companyId, companyId), eq(projects.id, projectId)))
      .limit(1);
    if (!proj || proj.billingMode !== 'payment_schedule') {
      return { billingMode: proj?.billingMode ?? 'legacy_milestone', isValid: true };
    }
    const rows = await this.db
      .select({
        rowType: projectPaymentMilestones.rowType,
        billingPercentage: projectPaymentMilestones.billingPercentage,
        amount: projectPaymentMilestones.amount,
        billingStatus: projectPaymentMilestones.billingStatus,
      })
      .from(projectPaymentMilestones)
      .where(
        and(
          eq(projectPaymentMilestones.companyId, companyId),
          eq(projectPaymentMilestones.projectId, projectId),
        ),
      );
    let basePctSum = 0;
    let totalAmount = 0;
    for (const r of rows) {
      totalAmount += Number(r.amount ?? 0);
      if (r.rowType === 'base_contract') {
        basePctSum += Number(r.billingPercentage ?? 0);
      }
    }
    const contractCeiling = Number(proj.revisedContractValue ?? proj.originalContractValue ?? 0);
    return {
      billingMode: proj.billingMode,
      basePctSum: basePctSum.toFixed(2),
      totalScheduledAmount: totalAmount.toFixed(2),
      revisedContractValue: contractCeiling.toFixed(2),
      isValid: Math.abs(basePctSum - 100) <= 0.05 && Math.abs(totalAmount - contractCeiling) <= 0.05,
    };
  }

  async getExtraClosureBlockers(companyId: string, projectId: string) {
    const [
      openMirs,
      openDiscrepancies,
      pendingRtns,
      openDprs,
      pendingDelays,
      pendingVariations,
      pendingExpenses,
      openInspections,
      openPunches,
    ] = await Promise.all([
      this.db
        .select({ id: materialIssueRequests.id, mirNumber: materialIssueRequests.mirNumber, status: materialIssueRequests.status })
        .from(materialIssueRequests)
        .where(
          and(
            eq(materialIssueRequests.companyId, companyId),
            eq(materialIssueRequests.projectId, projectId),
            inArray(materialIssueRequests.status, [
              'pending_approval',
              'open',
              'ready_for_dispatch',
              'awaiting_stock',
              'partially_dispatched',
              'partially_dispatched_awaiting_stock',
              'dispatched',
              'fulfilled_direct',
            ]),
          ),
        ),
      this.db
        .select({ id: discrepancyReports.id, dcId: discrepancyReports.dcId })
        .from(discrepancyReports)
        .where(
          and(
            eq(discrepancyReports.companyId, companyId),
            eq(discrepancyReports.projectId, projectId),
            eq(discrepancyReports.status, 'open'),
          ),
        ),
      this.db
        .select({ id: siteReturns.id, returnNumber: siteReturns.returnNumber })
        .from(siteReturns)
        .where(
          and(
            eq(siteReturns.companyId, companyId),
            eq(siteReturns.projectId, projectId),
            eq(siteReturns.status, 'submitted'),
          ),
        ),
      this.db
        .select({ id: dailyProgressReports.id, reportNumber: dailyProgressReports.reportNumber, status: dailyProgressReports.status })
        .from(dailyProgressReports)
        .where(
          and(
            eq(dailyProgressReports.companyId, companyId),
            eq(dailyProgressReports.projectId, projectId),
            inArray(dailyProgressReports.status, ['draft', 'submitted', 'returned']),
          ),
        ),
      this.db
        .select({ id: projectDelays.id, delayNumber: projectDelays.delayNumber, status: projectDelays.status })
        .from(projectDelays)
        .where(
          and(
            eq(projectDelays.companyId, companyId),
            eq(projectDelays.projectId, projectId),
            inArray(projectDelays.status, ['reported', 'under_review']),
          ),
        ),
      this.db
        .select({ id: projectVariations.id, variationNumber: projectVariations.variationNumber, status: projectVariations.status })
        .from(projectVariations)
        .where(
          and(
            eq(projectVariations.companyId, companyId),
            eq(projectVariations.projectId, projectId),
            inArray(projectVariations.status, ['under_review', 'approved_internal', 'submitted_to_customer']),
          ),
        ),
      this.db
        .select({ id: projectExpenses.id, expenseNumber: projectExpenses.expenseNumber, status: projectExpenses.status })
        .from(projectExpenses)
        .where(
          and(
            eq(projectExpenses.companyId, companyId),
            eq(projectExpenses.projectId, projectId),
            eq(projectExpenses.status, 'submitted'),
          ),
        ),
      this.db
        .select({ id: qualityInspections.id, inspectionNumber: qualityInspections.inspectionNumber, status: qualityInspections.status })
        .from(qualityInspections)
        .where(
          and(
            eq(qualityInspections.companyId, companyId),
            eq(qualityInspections.projectId, projectId),
            inArray(qualityInspections.status, ['scheduled', 'in_progress']),
          ),
        ),
      this.db
        .select({ id: projectPunchItems.id, itemNumber: projectPunchItems.itemNumber, status: projectPunchItems.status })
        .from(projectPunchItems)
        .where(
          and(
            eq(projectPunchItems.companyId, companyId),
            eq(projectPunchItems.projectId, projectId),
            inArray(projectPunchItems.status, ['open', 'assigned', 'rectified']),
          ),
        ),
    ]);

    return {
      openMirs,
      openDiscrepancies,
      pendingRtns,
      openDprs,
      pendingDelays,
      pendingVariations,
      pendingExpenses,
      openInspections,
      openPunches,
    };
  }

  async checkDuplicateHandoverDocNumber(
    companyId: string,
    projectId: string,
    documentType: 'clearance' | 'noc' | 'completion',
    documentNumber: string,
    executor: TxOrDb = this.db,
  ) {
    const trimmed = documentNumber.trim();
    if (!trimmed) return null;
    const [dup] = await executor
      .select({ projectId: projectHandoverDocuments.projectId, id: projectHandoverDocuments.id })
      .from(projectHandoverDocuments)
      .where(
        and(
          eq(projectHandoverDocuments.companyId, companyId),
          eq(projectHandoverDocuments.documentType, documentType),
          eq(projectHandoverDocuments.documentNumber, trimmed),
          eq(projectHandoverDocuments.isCurrent, true),
          sql`${projectHandoverDocuments.projectId} <> ${projectId}`,
        ),
      )
      .limit(1);
    return dup ?? null;
  }

  // ==========================================
  // Punch Items
  // ==========================================

  async listPunchItems(
    companyId: string,
    projectId: string,
    filters?: { severity?: string; status?: string; assignedToUserId?: string },
  ) {
    const conditions = [
      eq(projectPunchItems.companyId, companyId),
      eq(projectPunchItems.projectId, projectId),
    ];
    if (filters?.severity) {
      conditions.push(eq(projectPunchItems.severity, filters.severity));
    }
    if (filters?.status) {
      conditions.push(eq(projectPunchItems.status, filters.status));
    }
    if (filters?.assignedToUserId) {
      conditions.push(
        eq(projectPunchItems.assignedToUserId, filters.assignedToUserId),
      );
    }

    return this.db
      .select({
        id: projectPunchItems.id,
        itemNumber: projectPunchItems.itemNumber,
        projectId: projectPunchItems.projectId,
        inspectionId: projectPunchItems.inspectionId,
        sourceInspectionId: projectPunchItems.sourceInspectionId,
        sourceTestReportId: projectPunchItems.sourceTestReportId,
        retestInspectionId: projectPunchItems.retestInspectionId,
        retestTestReportId: projectPunchItems.retestTestReportId,
        title: projectPunchItems.title,
        description: projectPunchItems.description,
        location: projectPunchItems.location,
        severity: projectPunchItems.severity,
        isDlpItem: projectPunchItems.isDlpItem,
        status: projectPunchItems.status,
        assignedToUserId: projectPunchItems.assignedToUserId,
        assignedToName: users.name,
        dueDate: projectPunchItems.dueDate,
        photoUrl: projectPunchItems.photoUrl,
        photoFileId: projectPunchItems.photoFileId,
        rectifiedAt: projectPunchItems.rectifiedAt,
        rectificationNotes: projectPunchItems.rectificationNotes,
        rectificationPhotoUrl: projectPunchItems.rectificationPhotoUrl,
        rectificationPhotoFileId: projectPunchItems.rectificationPhotoFileId,
        closedByUserId: projectPunchItems.closedByUserId,
        closedAt: projectPunchItems.closedAt,
        closureRemarks: projectPunchItems.closureRemarks,
        reportedByUserId: projectPunchItems.reportedByUserId,
        rowVersion: projectPunchItems.rowVersion,
        createdAt: projectPunchItems.createdAt,
      })
      .from(projectPunchItems)
      .leftJoin(users, eq(projectPunchItems.assignedToUserId, users.id))
      .where(and(...conditions))
      .orderBy(desc(projectPunchItems.createdAt));
  }

  async findPunchItemById(companyId: string, itemId: string) {
    const [row] = await this.db
      .select({
        id: projectPunchItems.id,
        itemNumber: projectPunchItems.itemNumber,
        companyId: projectPunchItems.companyId,
        projectId: projectPunchItems.projectId,
        inspectionId: projectPunchItems.inspectionId,
        sourceInspectionId: projectPunchItems.sourceInspectionId,
        sourceTestReportId: projectPunchItems.sourceTestReportId,
        retestInspectionId: projectPunchItems.retestInspectionId,
        retestTestReportId: projectPunchItems.retestTestReportId,
        title: projectPunchItems.title,
        description: projectPunchItems.description,
        location: projectPunchItems.location,
        severity: projectPunchItems.severity,
        isDlpItem: projectPunchItems.isDlpItem,
        status: projectPunchItems.status,
        assignedToUserId: projectPunchItems.assignedToUserId,
        assignedToName: users.name,
        dueDate: projectPunchItems.dueDate,
        photoUrl: projectPunchItems.photoUrl,
        photoFileId: projectPunchItems.photoFileId,
        rectifiedAt: projectPunchItems.rectifiedAt,
        rectificationNotes: projectPunchItems.rectificationNotes,
        rectificationPhotoUrl: projectPunchItems.rectificationPhotoUrl,
        rectificationPhotoFileId: projectPunchItems.rectificationPhotoFileId,
        closedByUserId: projectPunchItems.closedByUserId,
        closedAt: projectPunchItems.closedAt,
        closureRemarks: projectPunchItems.closureRemarks,
        reportedByUserId: projectPunchItems.reportedByUserId,
        rowVersion: projectPunchItems.rowVersion,
        createdAt: projectPunchItems.createdAt,
      })
      .from(projectPunchItems)
      .leftJoin(users, eq(projectPunchItems.assignedToUserId, users.id))
      .where(
        and(
          eq(projectPunchItems.companyId, companyId),
          eq(projectPunchItems.id, itemId),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  async createPunchItem(
    data: typeof projectPunchItems.$inferInsert,
    executor: TxOrDb = this.db,
  ) {
    const [row] = await executor
      .insert(projectPunchItems)
      .values(data)
      .returning();
    return row;
  }

  async updatePunchItem(
    companyId: string,
    itemId: string,
    data: Partial<typeof projectPunchItems.$inferInsert>,
    executor: TxOrDb = this.db,
    expectedVersion?: number,
  ) {
    const [row] = await executor
      .update(projectPunchItems)
      .set({
        ...data,
        rowVersion: sql`${projectPunchItems.rowVersion} + 1`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(projectPunchItems.companyId, companyId),
          eq(projectPunchItems.id, itemId),
          ...(expectedVersion !== undefined ? [eq(projectPunchItems.rowVersion, expectedVersion)] : []),
        ),
      )
      .returning();
    return row ?? null;
  }

  async countUnresolvedCriticalMajorPunchItems(
    companyId: string,
    projectId: string,
    executor: TxOrDb = this.db,
  ): Promise<number> {
    const [result] = await executor
      .select({ count: sql<number>`count(*)::int` })
      .from(projectPunchItems)
      .where(
        and(
          eq(projectPunchItems.companyId, companyId),
          eq(projectPunchItems.projectId, projectId),
          inArray(projectPunchItems.severity, ["critical", "major"]),
          inArray(projectPunchItems.status, ["open", "assigned", "rectified"]),
        ),
      );
    return result?.count ?? 0;
  }

  // ==========================================
  // Handover & Statutory Documents
  // ==========================================

  async getOrCreateHandoverRecord(
    companyId: string,
    projectId: string,
    executor: TxOrDb = this.db,
  ) {
    const [existing] = await executor
      .select()
      .from(projectHandoverRecords)
      .where(
        and(
          eq(projectHandoverRecords.companyId, companyId),
          eq(projectHandoverRecords.projectId, projectId),
        ),
      )
      .limit(1);

    if (existing) {
      return existing;
    }

    const [created] = await executor
      .insert(projectHandoverRecords)
      .values({
        companyId,
        projectId,
        status: "in_progress",
      })
      .onConflictDoNothing()
      .returning();

    if (created) {
      return created;
    }

    // If another request created it concurrently
    const [retried] = await executor
      .select()
      .from(projectHandoverRecords)
      .where(
        and(
          eq(projectHandoverRecords.companyId, companyId),
          eq(projectHandoverRecords.projectId, projectId),
        ),
      )
      .limit(1);
    return retried!;
  }

  async updateHandoverRecord(
    companyId: string,
    projectId: string,
    data: Partial<typeof projectHandoverRecords.$inferInsert>,
    executor: TxOrDb = this.db,
    expectedVersion?: number,
  ) {
    const [row] = await executor
      .update(projectHandoverRecords)
      .set({
        ...data,
        rowVersion: sql`${projectHandoverRecords.rowVersion} + 1`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(projectHandoverRecords.companyId, companyId),
          eq(projectHandoverRecords.projectId, projectId),
          ...(expectedVersion !== undefined ? [eq(projectHandoverRecords.rowVersion, expectedVersion)] : []),
        ),
      )
      .returning();
    return row ?? null;
  }

  async getClosureReadiness(companyId: string, projectId: string) {
    const [
      openPurchaseOrders,
      unverifiedDeliveryChallans,
      leftoverSiteStock,
      unpaidCustomerInvoices,
      unpaidVendorBills,
    ] = await Promise.all([
      this.db
        .select({
          id: purchaseOrders.id,
          poNumber: purchaseOrders.poNumber,
          title: purchaseOrders.title,
          status: purchaseOrders.status,
          grandTotal: purchaseOrders.grandTotal,
        })
        .from(purchaseOrders)
        .where(
          and(
            eq(purchaseOrders.companyId, companyId),
            eq(purchaseOrders.projectId, projectId),
            inArray(purchaseOrders.status, [
              "draft",
              "pending_approval",
              "approved",
              "issued",
              "partially_delivered",
            ]),
          ),
        )
        .orderBy(asc(purchaseOrders.poNumber)),
      this.db
        .select({
          id: deliveryChallans.id,
          dcNumber: deliveryChallans.dcNumber,
          status: deliveryChallans.status,
          warehouseId: deliveryChallans.warehouseId,
          dispatchedAt: deliveryChallans.dispatchedAt,
        })
        .from(deliveryChallans)
        .where(
          and(
            eq(deliveryChallans.companyId, companyId),
            eq(deliveryChallans.projectId, projectId),
            inArray(deliveryChallans.status, [
              "dispatched",
              "discrepancy_pending",
            ]),
          ),
        )
        .orderBy(asc(deliveryChallans.dcNumber)),
      this.db
        .select({
          balanceId: stockBalances.id,
          warehouseId: stockBalances.warehouseId,
          warehouseName: warehouses.name,
          itemId: stockBalances.itemId,
          itemCode: items.code,
          itemName: items.name,
          unitSymbol: units.symbol,
          quantityOnHand: stockBalances.quantityOnHand,
        })
        .from(stockBalances)
        .innerJoin(
          stockLocations,
          eq(stockLocations.id, stockBalances.locationId),
        )
        .innerJoin(warehouses, eq(warehouses.id, stockBalances.warehouseId))
        .innerJoin(items, eq(items.id, stockBalances.itemId))
        .innerJoin(units, eq(units.id, items.unitId))
        .where(
          and(
            eq(stockBalances.companyId, companyId),
            eq(stockLocations.projectId, projectId),
            eq(stockLocations.locationType, "site"),
            gt(stockBalances.quantityOnHand, "0.0000"),
          ),
        )
        .orderBy(asc(items.code)),
      this.db
        .select({
          id: invoices.id,
          invoiceNumber: invoices.invoiceNumber,
          status: invoices.status,
          dueDate: invoices.dueDate,
          retentionAmount: invoices.retentionAmount,
          grandTotal: invoices.grandTotal,
          balanceDue: invoices.balanceDue,
        })
        .from(invoices)
        .where(
          and(
            eq(invoices.companyId, companyId),
            eq(invoices.projectId, projectId),
            inArray(invoices.status, ["issued", "partially_paid"]),
            gt(invoices.balanceDue, "0.00"),
          ),
        )
        .orderBy(asc(invoices.invoiceNumber)),
      this.db
        .select({
          id: vendorBills.id,
          billEntryNumber: vendorBills.billEntryNumber,
          vendorInvoiceNumber: vendorBills.vendorInvoiceNumber,
          status: vendorBills.status,
          grandTotal: vendorBills.grandTotal,
          balanceDue: vendorBills.balanceDue,
        })
        .from(vendorBills)
        .where(
          and(
            eq(vendorBills.companyId, companyId),
            eq(vendorBills.projectId, projectId),
            inArray(vendorBills.status, ["approved", "partially_paid"]),
            gt(vendorBills.balanceDue, "0.00"),
          ),
        )
        .orderBy(asc(vendorBills.billEntryNumber)),
    ]);

    return {
      openPurchaseOrders,
      unverifiedDeliveryChallans,
      leftoverSiteStock,
      unpaidCustomerInvoices,
      unpaidVendorBills,
    };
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
}

export async function processNocExpiryAlerts(
  database: TxOrDb,
  now: Date = new Date(),
): Promise<number> {
  if (!isModuleEnabled("quality")) return 0;

  const candidates = await database
    .select({
      handoverId: projectHandoverRecords.id,
      companyId: projectHandoverRecords.companyId,
      projectId: projectHandoverRecords.projectId,
      projectNumber: projects.projectNumber,
      projectTitle: projects.title,
      nocNumber: projectHandoverRecords.nocNumber,
      nocExpiryDate: projectHandoverRecords.nocExpiryDate,
      alert60dSentAt: projectHandoverRecords.nocExpiryAlert60dSentAt,
      alert30dSentAt: projectHandoverRecords.nocExpiryAlert30dSentAt,
    })
    .from(projectHandoverRecords)
    .innerJoin(projects, eq(projects.id, projectHandoverRecords.projectId))
    .where(
      and(
        eq(projectHandoverRecords.nocStatus, "accepted"),
        isNotNull(projectHandoverRecords.nocExpiryDate),
      ),
    );

  const todayStr = getBusinessDayString(now);
  const [ty, tm, td] = todayStr.split("-").map(Number);
  const todayUtcMs = Date.UTC(ty!, tm! - 1, td!);
  let alertCount = 0;

  for (const row of candidates) {
    if (!row.nocExpiryDate || !row.nocNumber) continue;
    const [y, m, d] = row.nocExpiryDate.split("-").map(Number);
    if (!y || !m || !d) continue;
    const expiryUtcMs = Date.UTC(y, m - 1, d);
    const daysUntil = Math.ceil((expiryUtcMs - todayUtcMs) / 86_400_000);
    if (daysUntil > 60) continue;

    let windowDays: 60 | 30 | null = null;
    if (daysUntil <= 30 && !row.alert30dSentAt) {
      windowDays = 30;
    } else if (daysUntil > 30 && daysUntil <= 60 && !row.alert60dSentAt) {
      windowDays = 60;
    }
    if (!windowDays) continue;

    const pmMembers = await database
      .select({
        userId: projectMembers.userId,
        email: users.email,
        isOnLeave: users.isOnLeave,
        leaveStartDate: users.leaveStartDate,
        leaveEndDate: users.leaveEndDate,
      })
      .from(projectMembers)
      .innerJoin(users, eq(users.id, projectMembers.userId))
      .where(
        and(
          eq(projectMembers.companyId, row.companyId),
          eq(projectMembers.projectId, row.projectId),
          eq(projectMembers.role, "project_manager"),
          eq(users.status, "active"),
          isNull(users.disabledAt),
        ),
      );
    const mgmtUsers = await database
      .select({
        userId: userRoleAssignments.userId,
        email: users.email,
        isOnLeave: users.isOnLeave,
        leaveStartDate: users.leaveStartDate,
        leaveEndDate: users.leaveEndDate,
      })
      .from(userRoleAssignments)
      .innerJoin(roles, eq(roles.id, userRoleAssignments.roleId))
      .innerJoin(users, eq(users.id, userRoleAssignments.userId))
      .where(
        and(
          eq(userRoleAssignments.companyId, row.companyId),
          eq(roles.companyId, row.companyId),
          eq(roles.isActive, true),
          isNull(userRoleAssignments.branchId),
          inArray(roles.code, ["management", "system_admin"]),
          eq(users.status, "active"),
          isNull(users.disabledAt),
          or(isNull(userRoleAssignments.validFrom), lte(userRoleAssignments.validFrom, now)),
          or(isNull(userRoleAssignments.validUntil), gt(userRoleAssignments.validUntil, now)),
        ),
      );

    const combinedUsers = [...pmMembers, ...mgmtUsers];
    const onLeaveUserIds = await getEffectiveLeaveUserIdSetOnDate(
      database,
      row.companyId,
      combinedUsers.map((r) => ({
        id: r.userId,
        isOnLeave: r.isOnLeave,
        leaveStartDate: r.leaveStartDate,
        leaveEndDate: r.leaveEndDate,
      })),
      todayStr,
    );

    const recipients = new Map<string, string>();
    for (const r of combinedUsers) {
      if (!onLeaveUserIds.has(r.userId)) {
        recipients.set(r.userId, r.email);
      }
    }
    if (recipients.size === 0) continue;

    const didClaim = await database.transaction(async (tx) => {
      // Atomic conditional claim BEFORE inserting notifications or outbox jobs
      const claimed = await tx
        .update(projectHandoverRecords)
        .set(
          windowDays === 30
            ? {
                nocExpiryAlert30dSentAt: now,
                nocExpiryAlert60dSentAt: row.alert60dSentAt ?? now,
                updatedAt: now,
              }
            : {
                nocExpiryAlert60dSentAt: now,
                updatedAt: now,
              },
        )
        .where(
          and(
            eq(projectHandoverRecords.id, row.handoverId),
            windowDays === 30
              ? isNull(projectHandoverRecords.nocExpiryAlert30dSentAt)
              : isNull(projectHandoverRecords.nocExpiryAlert60dSentAt),
          ),
        )
        .returning({ id: projectHandoverRecords.id });

      if (claimed.length === 0) return false;

      const dedupBase = `noc-expiry-${windowDays}d:${row.handoverId}:${row.nocExpiryDate}`;
      const title =
        windowDays === 30
          ? `Urgent: Fire NOC expiring within ${Math.max(0, daysUntil)} days`
          : `Fire NOC expiring within ${daysUntil} days`;
      const message = `NOC ${row.nocNumber} for ${row.projectNumber} (${row.projectTitle}) expires on ${row.nocExpiryDate}. Initiate renewal.`;

      await tx
        .insert(notifications)
        .values(
          Array.from(recipients.keys()).map((recipientUserId) => ({
            companyId: row.companyId,
            recipientUserId,
            type: "quality.noc_expiry_alert",
            severity: windowDays === 30 ? ("warning" as const) : ("info" as const),
            title: title.slice(0, 160),
            message: message.slice(0, 500),
            link: `/projects/${row.projectId}?tab=handover`,
            targetType: "project_handover",
            targetId: row.handoverId,
            dedupKey: dedupBase,
          })),
        )
        .onConflictDoNothing();

      await tx
        .insert(outboxJobs)
        .values({
          companyId: row.companyId,
          type: "quality.noc_expiry_alert",
          payload: {
            handoverId: row.handoverId,
            projectId: row.projectId,
            projectNumber: row.projectNumber,
            projectTitle: row.projectTitle,
            nocNumber: row.nocNumber,
            nocExpiryDate: row.nocExpiryDate,
            windowDays,
            recipientEmails: Array.from(new Set(recipients.values())),
          },
          dedupKey: dedupBase,
          dueAt: now,
        })
        .onConflictDoNothing();

      return true;
    });
    if (didClaim) alertCount++;
  }

  return alertCount;
}
