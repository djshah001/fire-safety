import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { isModuleEnabled } from "../../core/http/moduleGate.js";
import { administratorScope } from "../../core/security/administrator.js";
import { getEffectiveLeaveUserIdSetOnDate } from "../hr/effectiveLeave.js";
import { recordAuditEvent } from "../platform/auditWriter.js";
import { getBusinessDayString } from "../platform/platform.businessDays.js";
import {
  deliveryChallans,
  documentCounters,
  invoices,
  items,
  notifications,
  outboxJobs,
  projectHandoverRecords,
  projectMembers,
  projectPunchItems,
  projects,
  purchaseOrders,
  qualityChecklistTemplates,
  qualityInspections,
  qualityTestReports,
  roles,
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

  async updateProjectStatus(
    companyId: string,
    projectId: string,
    status: "started" | "on_hold" | "completed" | "cancelled",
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
        status: qualityInspections.status,
        results: qualityInspections.results,
        summaryRemarks: qualityInspections.summaryRemarks,
        reviewedByUserId: qualityInspections.reviewedByUserId,
        reviewedAt: qualityInspections.reviewedAt,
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
        status: qualityInspections.status,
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
        conductedByUserId: qualityTestReports.conductedByUserId,
        conductedByName: users.name,
        witnessedBy: qualityTestReports.witnessedBy,
        status: qualityTestReports.status,
        certificateUrl: qualityTestReports.certificateUrl,
        remarks: qualityTestReports.remarks,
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
        conductedByUserId: qualityTestReports.conductedByUserId,
        conductedByName: users.name,
        witnessedBy: qualityTestReports.witnessedBy,
        status: qualityTestReports.status,
        certificateUrl: qualityTestReports.certificateUrl,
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
        ),
      )
      .returning();
    return row ?? null;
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
        status: projectPunchItems.status,
        assignedToUserId: projectPunchItems.assignedToUserId,
        assignedToName: users.name,
        dueDate: projectPunchItems.dueDate,
        photoUrl: projectPunchItems.photoUrl,
        rectifiedAt: projectPunchItems.rectifiedAt,
        rectificationNotes: projectPunchItems.rectificationNotes,
        rectificationPhotoUrl: projectPunchItems.rectificationPhotoUrl,
        closedByUserId: projectPunchItems.closedByUserId,
        closedAt: projectPunchItems.closedAt,
        closureRemarks: projectPunchItems.closureRemarks,
        reportedByUserId: projectPunchItems.reportedByUserId,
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
        status: projectPunchItems.status,
        assignedToUserId: projectPunchItems.assignedToUserId,
        assignedToName: users.name,
        dueDate: projectPunchItems.dueDate,
        photoUrl: projectPunchItems.photoUrl,
        rectifiedAt: projectPunchItems.rectifiedAt,
        rectificationNotes: projectPunchItems.rectificationNotes,
        rectificationPhotoUrl: projectPunchItems.rectificationPhotoUrl,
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
