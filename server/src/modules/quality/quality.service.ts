import { Decimal } from 'decimal.js';
import { AppError } from '../../core/errors/appError.js';
import { isAdministrator } from '../../core/security/administrator.js';
import { hasPermission } from '../auth/auth.middleware.js';
import type { AuthenticatedPrincipal } from '../auth/auth.types.js';
import { assertAdminDualApprovalInTx } from '../platform/dualApproval.service.js';
import { isCompanyManagementOrAdmin } from '../platform/auditWriter.js';
import { getBusinessDayString } from '../platform/platform.businessDays.js';
import {
  rejectExternalUrl,
  type ProjectPrivateFileCategory,
} from '../projects/projectFiles.service.js';
import { assertProjectWritable, type ProjectWriteAction } from '../projects/projectWriteLock.js';
import { validateProjectLocationInTx } from '../projects/projectLocations.service.js';
import { resolveActiveDelegationInTx } from '../projects/reviewDelegation.js';
import {
  onHandoverCertifiedInTx,
  onNocStatusChangedInTx,
  recomputeQualityGatedTasksAfterTestRejectInTx,
} from '../execution/systemHooks.service.js';
import { validateAndCleanupProjectMaterials } from '../inventory/projectClosureCleanup.js';
import { QualityRepository } from './quality.repository.js';
import {
  computeSuggestedLiquidatedDamages,
  evaluateTestReportCriteria,
} from './qualityCriteria.js';
import {
  cancelPunchItemSchema,
  certifyOperationalCompletionSchema,
  closePunchItemSchema,
  createChecklistTemplateSchema,
  createInspectionSchema,
  createPunchItemFromFailureSchema,
  createPunchItemSchema,
  createTestReportSchema,
  decideLdSchema,
  executeCommercialClosureSchema,
  executeInspectionSchema,
  handoverDocTypeEnum,
  rectifyPunchItemSchema,
  reviewHandoverDocumentSchema,
  reviewInspectionSchema,
  updateChecklistTemplateSchema,
  updateClearanceCertificateSchema,
  updateCompletionDocumentSchema,
  updateNocCertificateSchema,
  updatePunchItemSchema,
  updateRequiredTestsSchema,
  updateTestReportSchema,
  waiveHandoverDocumentSchema,
} from './quality.schemas.js';

export class QualityService {
  constructor(private readonly repo: QualityRepository) {}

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
    context?: { isDlpItem?: boolean },
  ) {
    if (typeof this.repo.getProject !== 'function') return null;
    const project = await this.repo.getProject(principal.companyId, projectId);
    if (project?.status) {
      assertProjectWritable(project.status, action, context);
    }
    return project;
  }

  private async validateOptionalPrivateFile(
    companyId: string,
    projectId: string,
    fileId: string | null | undefined,
    allowedCategories?: readonly ProjectPrivateFileCategory[],
  ) {
    if (!fileId || typeof this.repo.validatePrivateFile !== 'function') return;
    await this.repo.validatePrivateFile(companyId, projectId, fileId, allowedCategories);
  }

  // ==========================================
  // Checklist Templates
  // ==========================================

  async listTemplates(principal: AuthenticatedPrincipal, category?: string) {
    this.assertPermission(principal, 'project.quality.read');
    return this.repo.listTemplates(principal.companyId, category);
  }

  async getTemplate(principal: AuthenticatedPrincipal, templateId: string) {
    this.assertPermission(principal, 'project.quality.read');
    const template = await this.repo.findTemplateById(principal.companyId, templateId);
    if (!template) {
      const err: any = new Error('Checklist template not found.');
      err.statusCode = 404;
      throw err;
    }
    return template;
  }

  async createTemplate(principal: AuthenticatedPrincipal, payload: unknown) {
    this.assertPermission(principal, 'project.quality.manage');
    const parsed = createChecklistTemplateSchema.parse(payload);

    return this.repo.createTemplate({
      companyId: principal.companyId,
      code: parsed.code,
      title: parsed.title,
      category: parsed.category,
      description: parsed.description ?? null,
      items: parsed.items,
      isActive: true,
    });
  }

  async updateTemplate(principal: AuthenticatedPrincipal, templateId: string, payload: unknown) {
    this.assertPermission(principal, 'project.quality.manage');
    const parsed = updateChecklistTemplateSchema.parse(payload);

    const existing = await this.repo.findTemplateById(principal.companyId, templateId);
    if (!existing) {
      const err: any = new Error('Checklist template not found.');
      err.statusCode = 404;
      throw err;
    }

    return this.repo.updateTemplate(principal.companyId, templateId, {
      ...(parsed.title !== undefined ? { title: parsed.title } : {}),
      ...(parsed.category !== undefined ? { category: parsed.category } : {}),
      ...(parsed.description !== undefined ? { description: parsed.description } : {}),
      ...(parsed.items !== undefined ? { items: parsed.items } : {}),
      ...(parsed.isActive !== undefined ? { isActive: parsed.isActive } : {}),
    });
  }

  // ==========================================
  // Quality Inspections
  // ==========================================

  async listInspections(principal: AuthenticatedPrincipal, projectId: string, status?: string) {
    this.assertPermission(principal, 'project.quality.read');
    await this.assertProjectAccess(principal, projectId);
    return this.repo.listInspections(principal.companyId, projectId, status);
  }

  async getInspection(principal: AuthenticatedPrincipal, projectId: string, inspectionId: string) {
    this.assertPermission(principal, 'project.quality.read');
    await this.assertProjectAccess(principal, projectId);

    const inspection = await this.repo.findInspectionById(principal.companyId, inspectionId);
    if (!inspection || inspection.projectId !== projectId) {
      const err: any = new Error('Inspection not found.');
      err.statusCode = 404;
      throw err;
    }
    return inspection;
  }

  async createInspection(principal: AuthenticatedPrincipal, projectId: string, payload: unknown) {
    this.assertPermission(principal, 'project.quality.manage');
    await this.assertProjectAccess(principal, projectId);
    const parsed = createInspectionSchema.parse(payload);
    await this.assertProjectWritableForAction(
      principal,
      projectId,
      parsed.isDlpItem ? 'quality_dlp_mutation' : 'quality_non_dlp_mutation',
      { isDlpItem: parsed.isDlpItem },
    );

    let initialResults: any[] = [];
    let checklistSnapshot: Array<{ itemCode?: string | null; description: string; status: string; remarks?: string | null }> = [];
    if (parsed.templateId) {
      const template = await this.repo.findTemplateById(principal.companyId, parsed.templateId);
      if (template && Array.isArray(template.items)) {
        const itemsArr = template.items as Array<{ itemKey: string; title: string; description?: string; acceptanceCriteria?: string }>;
        initialResults = itemsArr.map((item) => ({
          itemKey: item.itemKey,
          title: item.title,
          status: 'na',
          remarks: null,
          photoFileId: null,
          photoUrl: null,
        }));
        checklistSnapshot = itemsArr.map((item) => ({
          itemCode: item.itemKey,
          description: `${item.title}${item.acceptanceCriteria ? ` — ${item.acceptanceCriteria}` : ''}`,
          status: 'na',
          remarks: null,
        }));
      }
    }

    const resolvedLoc =
      parsed.projectStructureId || parsed.projectFloorId
        ? await validateProjectLocationInTx(
            (typeof this.repo.getDb === 'function' ? this.repo.getDb() : undefined) as never,
            principal.companyId,
            projectId,
            {
              projectStructureId: parsed.projectStructureId,
              projectFloorId: parsed.projectFloorId,
            },
          )
        : { projectStructureId: null, projectFloorId: null };

    const inspectionNumber = await this.repo.allocateDocumentNumber(
      principal.companyId,
      'quality_inspection',
      'INS',
    );

    return this.repo.createInspection({
      companyId: principal.companyId,
      projectId,
      templateId: parsed.templateId ?? null,
      projectStructureId: resolvedLoc.projectStructureId,
      projectFloorId: resolvedLoc.projectFloorId,
      inspectionNumber,
      title: parsed.title,
      category: parsed.category,
      inspectionDate: parsed.inspectionDate,
      inspectorUserId: parsed.inspectorUserId ?? principal.userId,
      witnessName: parsed.witnessName ?? null,
      isDlpItem: parsed.isDlpItem,
      status: 'scheduled',
      checklistSnapshotJsonb: checklistSnapshot,
      executorOutcome: null,
      reviewerDecision: 'pending',
      results: initialResults,
      summaryRemarks: null,
    });
  }

  async executeInspection(
    principal: AuthenticatedPrincipal,
    projectId: string,
    inspectionId: string,
    payload: unknown,
  ) {
    this.assertPermission(principal, 'project.quality.manage');
    await this.assertProjectAccess(principal, projectId);
    const parsed = executeInspectionSchema.parse(payload);

    for (const r of parsed.results) {
      rejectExternalUrl(r.photoUrl, 'results[].photoUrl');
      await this.validateOptionalPrivateFile(
        principal.companyId,
        projectId,
        r.photoFileId,
        ['inspection_photo', 'general'],
      );
    }

    const inspection = await this.repo.findInspectionById(principal.companyId, inspectionId);
    if (!inspection || inspection.projectId !== projectId) {
      const err: any = new Error('Inspection not found.');
      err.statusCode = 404;
      throw err;
    }

    const isDlp = Boolean((inspection as { isDlpItem?: boolean }).isDlpItem);
    await this.assertProjectWritableForAction(
      principal,
      projectId,
      isDlp ? 'quality_dlp_mutation' : 'quality_non_dlp_mutation',
      { isDlpItem: isDlp },
    );

    if (parsed.expectedVersion !== undefined && inspection.rowVersion !== parsed.expectedVersion) {
      throw new AppError('STALE_VERSION', 'Inspection was modified concurrently. Refresh and retry.', 409);
    }

    const checklistSnapshot = parsed.results.map((r) => ({
      itemCode: r.itemKey,
      description: r.title,
      status: r.status,
      remarks: r.remarks ?? null,
    }));

    const updated = await this.repo.updateInspection(
      principal.companyId,
      inspectionId,
      {
        results: parsed.results,
        checklistSnapshotJsonb: checklistSnapshot,
        executorOutcome: parsed.status === 'in_progress' ? null : parsed.status,
        summaryRemarks: parsed.summaryRemarks ?? null,
        witnessName: parsed.witnessName ?? inspection.witnessName,
        status: parsed.status,
      },
      undefined,
      parsed.expectedVersion,
    );
    if (!updated) {
      throw new AppError('STALE_VERSION', 'Inspection was modified concurrently. Refresh and retry.', 409);
    }

    if (
      (parsed.status === 'failed_with_punch_items' || parsed.status === 'rejected') &&
      typeof this.repo.listPunchItems === 'function'
    ) {
      await this.spawnPunchItemsForFailedInspection(
        principal,
        projectId,
        inspection,
        parsed.results,
        parsed.status,
      );
    }
    return updated;
  }

  private async spawnPunchItemsForFailedInspection(
    principal: AuthenticatedPrincipal,
    projectId: string,
    inspection: {
      id: string;
      inspectionNumber: string;
      title: string;
      inspectorUserId: string;
      isDlpItem?: boolean | null;
    },
    results: Array<{ itemKey: string; title: string; status: string; remarks?: string | null }>,
    outcomeStatus: string,
  ) {
    const existingPunches = await this.repo.listPunchItems(principal.companyId, projectId, {});
    const alreadyLinked = existingPunches.some(
      (p) => p.sourceInspectionId === inspection.id || p.inspectionId === inspection.id,
    );
    if (alreadyLinked) return;

    const failedItems = results.filter((r) => r.status === 'fail');
    const itemsToCreate =
      failedItems.length > 0
        ? failedItems
        : [{ itemKey: inspection.inspectionNumber, title: inspection.title, status: 'fail', remarks: null }];

    for (const item of itemsToCreate) {
      const itemNumber = await this.repo.allocateDocumentNumber(
        principal.companyId,
        'punch_item',
        'PCH',
      );
      await this.repo.createPunchItem({
        companyId: principal.companyId,
        projectId,
        inspectionId: inspection.id,
        sourceInspectionId: inspection.id,
        itemNumber,
        title: `${inspection.inspectionNumber}: ${item.title}`.slice(0, 200),
        description:
          item.remarks?.trim() ||
          `Failed checklist item (${item.itemKey}) in inspection ${inspection.inspectionNumber}.`,
        location: `Inspection ${inspection.inspectionNumber}`,
        severity: outcomeStatus === 'rejected' ? 'critical' : 'major',
        isDlpItem: Boolean(inspection.isDlpItem),
        status: 'assigned',
        assignedToUserId: inspection.inspectorUserId,
        reportedByUserId: principal.userId,
      });
    }
  }

  async reviewInspection(
    principal: AuthenticatedPrincipal,
    projectId: string,
    inspectionId: string,
    payload: unknown,
  ) {
    this.assertPermission(principal, 'project.quality.review');
    await this.assertProjectAccess(principal, projectId);
    const parsed = reviewInspectionSchema.parse(payload);

    const inspection = await this.repo.findInspectionById(principal.companyId, inspectionId);
    if (!inspection || inspection.projectId !== projectId) {
      const err: any = new Error('Inspection not found.');
      err.statusCode = 404;
      throw err;
    }

    const isDlp = Boolean((inspection as { isDlpItem?: boolean }).isDlpItem);
    await this.assertProjectWritableForAction(
      principal,
      projectId,
      isDlp ? 'quality_dlp_mutation' : 'quality_non_dlp_mutation',
      { isDlpItem: isDlp },
    );

    if (parsed.expectedVersion !== undefined && inspection.rowVersion !== parsed.expectedVersion) {
      throw new AppError('STALE_VERSION', 'Inspection was modified concurrently. Refresh and retry.', 409);
    }

    // Independent review invariant: Inspector cannot review their own inspection unless administrator
    if (inspection.inspectorUserId === principal.userId && !isAdministrator(principal)) {
      const err: any = new Error(
        'Forbidden: independent review required. An inspector cannot review or sign off their own inspection.',
      );
      err.statusCode = 403;
      throw err;
    }

    const delegation = await resolveActiveDelegationInTx((this.repo as unknown as { db?: never }).db, {
      companyId: principal.companyId,
      projectId,
      actorUserId: principal.userId,
      permissionCode: 'project.quality.review',
      submitterUserId: isAdministrator(principal) ? null : inspection.inspectorUserId,
    });

    const derivedDecision =
      parsed.reviewerDecision ?? (parsed.status === 'passed' ? 'approved' : 'returned');

    const updated = await this.repo.updateInspection(
      principal.companyId,
      inspectionId,
      {
        status: parsed.status,
        reviewerDecision: derivedDecision,
        summaryRemarks: parsed.summaryRemarks ?? inspection.summaryRemarks,
        reviewedByUserId: principal.userId,
        reviewedAt: new Date(),
      },
      undefined,
      parsed.expectedVersion,
    );
    if (!updated) {
      throw new AppError('STALE_VERSION', 'Inspection was modified concurrently. Refresh and retry.', 409);
    }

    if (
      (parsed.status === 'failed_with_punch_items' || parsed.status === 'rejected') &&
      typeof this.repo.listPunchItems === 'function'
    ) {
      await this.spawnPunchItemsForFailedInspection(
        principal,
        projectId,
        inspection,
        Array.isArray(inspection.results)
          ? (inspection.results as Array<{ itemKey: string; title: string; status: string; remarks?: string | null }>)
          : [],
        parsed.status,
      );
    }

    if (typeof this.repo.appendAuditEvent === 'function') {
      await this.repo.appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'quality.inspection_reviewed',
        targetType: 'quality_inspection',
        targetId: inspectionId,
        requestId: `ins-review-${inspectionId}`,
        metadata: {
          projectId,
          status: parsed.status,
          reviewerDecision: derivedDecision,
          ...(delegation
            ? {
                delegatedFromUserId: delegation.delegatorUserId,
                delegationId: delegation.delegationId,
              }
            : {}),
        },
      });
    }
    return updated;
  }

  // ==========================================
  // Test Reports
  // ==========================================

  async listTestReports(principal: AuthenticatedPrincipal, projectId: string, testType?: string) {
    this.assertPermission(principal, 'project.quality.read');
    await this.assertProjectAccess(principal, projectId);
    return this.repo.listTestReports(principal.companyId, projectId, testType);
  }

  async getTestReport(principal: AuthenticatedPrincipal, projectId: string, reportId: string) {
    this.assertPermission(principal, 'project.quality.read');
    await this.assertProjectAccess(principal, projectId);

    const report = await this.repo.findTestReportById(principal.companyId, reportId);
    if (!report || report.projectId !== projectId) {
      const err: any = new Error('Test report not found.');
      err.statusCode = 404;
      throw err;
    }
    return report;
  }

  async createTestReport(principal: AuthenticatedPrincipal, projectId: string, payload: unknown) {
    this.assertPermission(principal, 'project.quality.manage');
    await this.assertProjectAccess(principal, projectId);
    const parsed = createTestReportSchema.parse(payload);
    rejectExternalUrl(parsed.certificateUrl, 'certificateUrl');
    await this.validateOptionalPrivateFile(
      principal.companyId,
      projectId,
      parsed.certificateFileId,
      ['test_certificate', 'general'],
    );
    await this.assertProjectWritableForAction(
      principal,
      projectId,
      parsed.isDlpItem ? 'quality_dlp_mutation' : 'quality_non_dlp_mutation',
      { isDlpItem: parsed.isDlpItem },
    );

    const evalResult = evaluateTestReportCriteria(parsed.testType, parsed.parameters);
    if (evalResult.validationErrors.length > 0 && parsed.status === 'verified') {
      throw new AppError(
        'TEST_ACCEPTANCE_CRITERIA_FAILED',
        `Test parameters failed validation: ${evalResult.validationErrors.join('; ')}`,
        422,
        evalResult,
      );
    }
    if (parsed.status === 'verified' && evalResult.computedResult !== 'pass') {
      throw new AppError(
        'TEST_ACCEPTANCE_CRITERIA_FAILED',
        `Only passing test reports can be marked verified (computedResult=${evalResult.computedResult}).`,
        422,
        evalResult,
      );
    }

    const resolvedTestLoc =
      parsed.projectStructureId || parsed.projectFloorId
        ? await validateProjectLocationInTx(
            (typeof this.repo.getDb === 'function' ? this.repo.getDb() : undefined) as never,
            principal.companyId,
            projectId,
            {
              projectStructureId: parsed.projectStructureId,
              projectFloorId: parsed.projectFloorId,
            },
          )
        : { projectStructureId: null, projectFloorId: null };

    const reportNumber = await this.repo.allocateDocumentNumber(
      principal.companyId,
      'test_report',
      'TR',
    );

    const created = await this.repo.createTestReport({
      companyId: principal.companyId,
      projectId,
      inspectionId: parsed.inspectionId ?? null,
      projectStructureId: resolvedTestLoc.projectStructureId,
      projectFloorId: resolvedTestLoc.projectFloorId,
      reportNumber,
      testType: parsed.testType,
      testDate: parsed.testDate,
      testLocation: parsed.testLocation,
      linkedTaskId: parsed.linkedTaskId ?? null,
      systemPackCode: parsed.systemPackCode ?? null,
      parameters: parsed.parameters,
      acceptanceCriteriaJsonb: evalResult.acceptanceCriteria,
      computedResult: evalResult.computedResult,
      conductedByUserId: principal.userId,
      witnessedBy: parsed.witnessedBy ?? null,
      isDlpItem: parsed.isDlpItem,
      status: parsed.status,
      certificateFileId: parsed.certificateFileId ?? null,
      certificateUrl: parsed.certificateUrl ?? null,
      remarks: parsed.remarks ?? null,
    });

    if (
      (parsed.status === 'rejected' || evalResult.computedResult === 'fail') &&
      created &&
      typeof this.repo.listPunchItems === 'function'
    ) {
      await this.spawnPunchItemForFailedTestReport(principal, projectId, {
        id: created.id,
        reportNumber,
        testType: parsed.testType,
        testLocation: parsed.testLocation,
        conductedByUserId: principal.userId,
        isDlpItem: parsed.isDlpItem,
      });
    }
    return created;
  }

  private async spawnPunchItemForFailedTestReport(
    principal: AuthenticatedPrincipal,
    projectId: string,
    report: {
      id: string;
      reportNumber: string;
      testType: string;
      testLocation: string;
      conductedByUserId: string;
      isDlpItem?: boolean | null;
    },
  ) {
    const existingPunches = await this.repo.listPunchItems(principal.companyId, projectId, {});
    if (existingPunches.some((p) => p.sourceTestReportId === report.id)) {
      return;
    }
    const itemNumber = await this.repo.allocateDocumentNumber(principal.companyId, 'punch_item', 'PCH');
    await this.repo.createPunchItem({
      companyId: principal.companyId,
      projectId,
      sourceTestReportId: report.id,
      itemNumber,
      title: `Failed ${report.testType.replaceAll('_', ' ')} test (${report.reportNumber})`.slice(0, 200),
      description: `Commissioning test ${report.reportNumber} at ${report.testLocation} failed acceptance criteria.`,
      location: report.testLocation,
      severity: 'critical',
      isDlpItem: Boolean(report.isDlpItem),
      status: 'assigned',
      assignedToUserId: report.conductedByUserId,
      reportedByUserId: principal.userId,
    });
  }

  async updateTestReport(
    principal: AuthenticatedPrincipal,
    projectId: string,
    reportId: string,
    payload: unknown,
  ) {
    this.assertPermission(principal, 'project.quality.manage');
    await this.assertProjectAccess(principal, projectId);
    const parsed = updateTestReportSchema.parse(payload);
    rejectExternalUrl(parsed.certificateUrl, 'certificateUrl');
    await this.validateOptionalPrivateFile(
      principal.companyId,
      projectId,
      parsed.certificateFileId,
      ['test_certificate', 'general'],
    );

    const report = await this.repo.findTestReportById(principal.companyId, reportId);
    if (!report || report.projectId !== projectId) {
      const err: any = new Error('Test report not found.');
      err.statusCode = 404;
      throw err;
    }

    const isDlp = Boolean((report as { isDlpItem?: boolean }).isDlpItem);
    await this.assertProjectWritableForAction(
      principal,
      projectId,
      isDlp ? 'quality_dlp_mutation' : 'quality_non_dlp_mutation',
      { isDlpItem: isDlp },
    );

    if (parsed.expectedVersion !== undefined && report.rowVersion !== parsed.expectedVersion) {
      throw new AppError('STALE_VERSION', 'Test report was modified concurrently. Refresh and retry.', 409);
    }

    // Invariant: Non-admin who conducted the test cannot verify it
    if (
      parsed.status === 'verified' &&
      report.conductedByUserId === principal.userId &&
      !isAdministrator(principal)
    ) {
      throw new AppError(
        'INDEPENDENT_VERIFICATION_REQUIRED',
        'Forbidden: independent verification required. The engineer who conducted the test cannot verify it.',
        403,
      );
    }

    const mergedParams =
      parsed.parameters !== undefined
        ? parsed.parameters
        : ((report.parameters as Record<string, unknown> | null) ?? {});
    const evalResult = evaluateTestReportCriteria(report.testType, mergedParams);

    if (evalResult.validationErrors.length > 0 && (parsed.status === 'verified' || parsed.parameters !== undefined)) {
      throw new AppError(
        'TEST_ACCEPTANCE_CRITERIA_FAILED',
        `Test parameters failed validation: ${evalResult.validationErrors.join('; ')}`,
        422,
        evalResult,
      );
    }

    const effectiveStatus = parsed.status ?? report.status;
    if (effectiveStatus === 'verified' && evalResult.computedResult !== 'pass') {
      throw new AppError(
        'TEST_ACCEPTANCE_CRITERIA_FAILED',
        `Only passing test reports can be marked verified (computedResult=${evalResult.computedResult}).`,
        422,
        evalResult,
      );
    }

    const updated = await this.repo.withTransaction(async (tx) => {
      const nextUpdated = await this.repo.updateTestReport(
        principal.companyId,
        reportId,
        {
          ...(parsed.testLocation !== undefined ? { testLocation: parsed.testLocation } : {}),
          ...(parsed.linkedTaskId !== undefined ? { linkedTaskId: parsed.linkedTaskId } : {}),
          ...(parsed.systemPackCode !== undefined ? { systemPackCode: parsed.systemPackCode } : {}),
          ...(parsed.parameters !== undefined ? { parameters: parsed.parameters } : {}),
          acceptanceCriteriaJsonb: evalResult.acceptanceCriteria,
          computedResult: evalResult.computedResult,
          ...(parsed.witnessedBy !== undefined ? { witnessedBy: parsed.witnessedBy } : {}),
          ...(parsed.certificateFileId !== undefined ? { certificateFileId: parsed.certificateFileId } : {}),
          ...(parsed.certificateUrl !== undefined ? { certificateUrl: parsed.certificateUrl } : {}),
          ...(parsed.remarks !== undefined ? { remarks: parsed.remarks } : {}),
          ...(parsed.status !== undefined ? { status: parsed.status } : {}),
        },
        tx,
        parsed.expectedVersion,
      );
      if (!nextUpdated) {
        throw new AppError('STALE_VERSION', 'Test report was modified concurrently. Refresh and retry.', 409);
      }

      if (effectiveStatus === 'rejected' || evalResult.computedResult === 'fail') {
        await recomputeQualityGatedTasksAfterTestRejectInTx(tx, {
          companyId: principal.companyId,
          projectId,
          testReportId: reportId,
          actorUserId: principal.userId,
          requestId: `test-reject-${reportId}`,
        });
      }

      return nextUpdated;
    });

    if (
      (effectiveStatus === 'rejected' || evalResult.computedResult === 'fail') &&
      typeof this.repo.listPunchItems === 'function'
    ) {
      await this.spawnPunchItemForFailedTestReport(principal, projectId, {
        id: report.id,
        reportNumber: report.reportNumber,
        testType: report.testType,
        testLocation: parsed.testLocation ?? report.testLocation,
        conductedByUserId: report.conductedByUserId,
        isDlpItem: isDlp,
      });
    }
    return updated;
  }

  // ==========================================
  // Punch Items
  // ==========================================

  async listPunchItems(
    principal: AuthenticatedPrincipal,
    projectId: string,
    filters?: { severity?: string; status?: string; assignedToUserId?: string },
  ) {
    this.assertPermission(principal, 'project.quality.read');
    await this.assertProjectAccess(principal, projectId);
    return this.repo.listPunchItems(principal.companyId, projectId, filters);
  }

  async getPunchItem(principal: AuthenticatedPrincipal, projectId: string, itemId: string) {
    this.assertPermission(principal, 'project.quality.read');
    await this.assertProjectAccess(principal, projectId);

    const punchItem = await this.repo.findPunchItemById(principal.companyId, itemId);
    if (!punchItem || punchItem.projectId !== projectId) {
      const err: any = new Error('Punch item not found.');
      err.statusCode = 404;
      throw err;
    }
    return punchItem;
  }

  async createPunchItem(principal: AuthenticatedPrincipal, projectId: string, payload: unknown) {
    this.assertPermission(principal, 'project.punch_item.manage');
    await this.assertProjectAccess(principal, projectId);
    const parsed = createPunchItemSchema.parse(payload);
    rejectExternalUrl(parsed.photoUrl, 'photoUrl');
    await this.validateOptionalPrivateFile(
      principal.companyId,
      projectId,
      parsed.photoFileId,
      ['punch_photo', 'general'],
    );
    await this.assertProjectWritableForAction(
      principal,
      projectId,
      parsed.isDlpItem ? 'quality_dlp_mutation' : 'quality_non_dlp_mutation',
      { isDlpItem: parsed.isDlpItem },
    );

    const resolvedPunchLoc =
      parsed.projectStructureId || parsed.projectFloorId
        ? await validateProjectLocationInTx(
            (typeof this.repo.getDb === 'function' ? this.repo.getDb() : undefined) as never,
            principal.companyId,
            projectId,
            {
              projectStructureId: parsed.projectStructureId,
              projectFloorId: parsed.projectFloorId,
            },
          )
        : { projectStructureId: null, projectFloorId: null };

    const itemNumber = await this.repo.allocateDocumentNumber(
      principal.companyId,
      'punch_item',
      'PCH',
    );

    return this.repo.createPunchItem({
      companyId: principal.companyId,
      projectId,
      inspectionId: parsed.inspectionId ?? parsed.sourceInspectionId ?? null,
      sourceInspectionId: parsed.sourceInspectionId ?? null,
      sourceTestReportId: parsed.sourceTestReportId ?? null,
      projectStructureId: resolvedPunchLoc.projectStructureId,
      projectFloorId: resolvedPunchLoc.projectFloorId,
      itemNumber,
      title: parsed.title,
      description: parsed.description,
      location: parsed.location,
      severity: parsed.severity,
      isDlpItem: parsed.isDlpItem,
      status: parsed.assignedToUserId ? 'assigned' : 'open',
      assignedToUserId: parsed.assignedToUserId ?? null,
      dueDate: parsed.dueDate ?? null,
      photoFileId: parsed.photoFileId ?? null,
      photoUrl: parsed.photoUrl ?? null,
      reportedByUserId: principal.userId,
    });
  }

  async createPunchItemFromQualityFailure(
    principal: AuthenticatedPrincipal,
    projectId: string,
    payload: unknown,
  ) {
    this.assertPermission(principal, 'project.punch_item.manage');
    await this.assertProjectAccess(principal, projectId);
    const parsed = createPunchItemFromFailureSchema.parse(payload);

    let derivedLocation = parsed.location?.trim() ?? '';
    let isDlp = Boolean(parsed.isDlpItem);

    if (parsed.sourceInspectionId) {
      const inspection = await this.repo.findInspectionById(
        principal.companyId,
        parsed.sourceInspectionId,
      );
      if (!inspection || inspection.projectId !== projectId) {
        const err: any = new Error('Source inspection not found on this project.');
        err.statusCode = 404;
        throw err;
      }
      if ((inspection as { isDlpItem?: boolean }).isDlpItem) isDlp = true;
      const hasFailedChecklistItem =
        Array.isArray(inspection.results) &&
        (inspection.results as Array<{ status?: string }>).some((r) => r.status === 'fail');
      if (
        inspection.status !== 'failed_with_punch_items' &&
        inspection.status !== 'rejected' &&
        !hasFailedChecklistItem
      ) {
        const err: any = new Error(
          'Punch items can only be auto-linked from inspections with a failed checklist item or failed/rejected status.',
        );
        err.statusCode = 422;
        throw err;
      }
      if (!derivedLocation) {
        derivedLocation = `Inspection ${inspection.inspectionNumber}`;
      }
    }

    if (parsed.sourceTestReportId) {
      const report = await this.repo.findTestReportById(
        principal.companyId,
        parsed.sourceTestReportId,
      );
      if (!report || report.projectId !== projectId) {
        const err: any = new Error('Source test report not found on this project.');
        err.statusCode = 404;
        throw err;
      }
      if ((report as { isDlpItem?: boolean }).isDlpItem) isDlp = true;
      const paramResult = (report.parameters as { result?: string } | null)?.result;
      if (report.status !== 'rejected' && paramResult !== 'fail') {
        const err: any = new Error(
          'Punch items from protocol tests require a rejected or failed test report.',
        );
        err.statusCode = 422;
        throw err;
      }
      if (!derivedLocation) {
        derivedLocation = report.testLocation;
      }
    }

    await this.assertProjectWritableForAction(
      principal,
      projectId,
      isDlp ? 'quality_dlp_mutation' : 'quality_non_dlp_mutation',
      { isDlpItem: isDlp },
    );

    const itemNumber = await this.repo.allocateDocumentNumber(
      principal.companyId,
      'punch_item',
      'PCH',
    );

    return this.repo.createPunchItem({
      companyId: principal.companyId,
      projectId,
      inspectionId: parsed.sourceInspectionId ?? null,
      sourceInspectionId: parsed.sourceInspectionId ?? null,
      sourceTestReportId: parsed.sourceTestReportId ?? null,
      itemNumber,
      title: parsed.title,
      description: parsed.description,
      location: derivedLocation || 'Site Defect',
      severity: parsed.severity,
      isDlpItem: isDlp,
      status: parsed.assignedToUserId ? 'assigned' : 'open',
      assignedToUserId: parsed.assignedToUserId ?? null,
      dueDate: parsed.dueDate ?? null,
      reportedByUserId: principal.userId,
    });
  }

  async updatePunchItem(
    principal: AuthenticatedPrincipal,
    projectId: string,
    itemId: string,
    payload: unknown,
  ) {
    this.assertPermission(principal, 'project.punch_item.manage');
    await this.assertProjectAccess(principal, projectId);
    const parsed = updatePunchItemSchema.parse(payload);
    rejectExternalUrl(parsed.photoUrl, 'photoUrl');
    await this.validateOptionalPrivateFile(
      principal.companyId,
      projectId,
      parsed.photoFileId,
      ['punch_photo', 'general'],
    );

    const existing = await this.repo.findPunchItemById(principal.companyId, itemId);
    if (!existing || existing.projectId !== projectId) {
      const err: any = new Error('Punch item not found.');
      err.statusCode = 404;
      throw err;
    }

    const isDlp = Boolean((existing as { isDlpItem?: boolean }).isDlpItem);
    await this.assertProjectWritableForAction(
      principal,
      projectId,
      isDlp ? 'quality_dlp_mutation' : 'quality_non_dlp_mutation',
      { isDlpItem: isDlp },
    );

    if (parsed.expectedVersion !== undefined && existing.rowVersion !== parsed.expectedVersion) {
      throw new AppError('STALE_VERSION', 'Punch item was modified concurrently. Refresh and retry.', 409);
    }

    const updated = await this.repo.updatePunchItem(
      principal.companyId,
      itemId,
      {
        ...(parsed.title !== undefined ? { title: parsed.title } : {}),
        ...(parsed.description !== undefined ? { description: parsed.description } : {}),
        ...(parsed.location !== undefined ? { location: parsed.location } : {}),
        ...(parsed.severity !== undefined ? { severity: parsed.severity } : {}),
        ...(parsed.assignedToUserId !== undefined
          ? {
              assignedToUserId: parsed.assignedToUserId,
              status: parsed.assignedToUserId ? 'assigned' : existing.status,
            }
          : {}),
        ...(parsed.dueDate !== undefined ? { dueDate: parsed.dueDate } : {}),
        ...(parsed.photoFileId !== undefined ? { photoFileId: parsed.photoFileId } : {}),
        ...(parsed.photoUrl !== undefined ? { photoUrl: parsed.photoUrl } : {}),
      },
      undefined,
      parsed.expectedVersion,
    );
    if (!updated) {
      throw new AppError('STALE_VERSION', 'Punch item was modified concurrently. Refresh and retry.', 409);
    }
    return updated;
  }

  async rectifyPunchItem(
    principal: AuthenticatedPrincipal,
    projectId: string,
    itemId: string,
    payload: unknown,
  ) {
    this.assertPermission(principal, 'project.punch_item.manage');
    await this.assertProjectAccess(principal, projectId);
    const parsed = rectifyPunchItemSchema.parse(payload);
    rejectExternalUrl(parsed.rectificationPhotoUrl, 'rectificationPhotoUrl');
    await this.validateOptionalPrivateFile(
      principal.companyId,
      projectId,
      parsed.rectificationPhotoFileId,
      ['punch_photo', 'general'],
    );

    const existing = await this.repo.findPunchItemById(principal.companyId, itemId);
    if (!existing || existing.projectId !== projectId) {
      const err: any = new Error('Punch item not found.');
      err.statusCode = 404;
      throw err;
    }

    const isDlp = Boolean((existing as { isDlpItem?: boolean }).isDlpItem);
    await this.assertProjectWritableForAction(
      principal,
      projectId,
      isDlp ? 'quality_dlp_mutation' : 'quality_non_dlp_mutation',
      { isDlpItem: isDlp },
    );

    if (parsed.expectedVersion !== undefined && existing.rowVersion !== parsed.expectedVersion) {
      throw new AppError('STALE_VERSION', 'Punch item was modified concurrently. Refresh and retry.', 409);
    }

    const updated = await this.repo.updatePunchItem(
      principal.companyId,
      itemId,
      {
        status: 'rectified',
        rectifiedAt: new Date(),
        rectificationNotes: parsed.rectificationNotes,
        ...(parsed.rectificationPhotoFileId !== undefined
          ? { rectificationPhotoFileId: parsed.rectificationPhotoFileId }
          : {}),
        rectificationPhotoUrl: parsed.rectificationPhotoUrl ?? existing.rectificationPhotoUrl,
      },
      undefined,
      parsed.expectedVersion,
    );
    if (!updated) {
      throw new AppError('STALE_VERSION', 'Punch item was modified concurrently. Refresh and retry.', 409);
    }
    return updated;
  }

  async closePunchItem(
    principal: AuthenticatedPrincipal,
    projectId: string,
    itemId: string,
    payload: unknown,
  ) {
    this.assertPermission(principal, 'project.punch_item.close');
    await this.assertProjectAccess(principal, projectId);
    const parsed = closePunchItemSchema.parse(payload);

    const existing = await this.repo.findPunchItemById(principal.companyId, itemId);
    if (!existing || existing.projectId !== projectId) {
      const err: any = new Error('Punch item not found.');
      err.statusCode = 404;
      throw err;
    }

    const isDlp = Boolean((existing as { isDlpItem?: boolean }).isDlpItem);
    await this.assertProjectWritableForAction(
      principal,
      projectId,
      isDlp ? 'quality_dlp_mutation' : 'quality_non_dlp_mutation',
      { isDlpItem: isDlp },
    );

    if (parsed.expectedVersion !== undefined && existing.rowVersion !== parsed.expectedVersion) {
      throw new AppError('STALE_VERSION', 'Punch item was modified concurrently. Refresh and retry.', 409);
    }

    // Invariant: Non-administrator cannot verify and close their own punch item or one they rectified
    if (
      (existing.reportedByUserId === principal.userId ||
        existing.assignedToUserId === principal.userId) &&
      !isAdministrator(principal)
    ) {
      const err: any = new Error(
        'Forbidden: independent verification required. The author or assigned engineer cannot close this punch item.',
      );
      err.statusCode = 403;
      throw err;
    }

    // Retest Loop Enforcement: critical/major defects linked to a failed inspection or test require a passed/verified retest
    const requiresRetest =
      parsed.status === 'verified_closed' &&
      (existing.severity === 'critical' || existing.severity === 'major') &&
      Boolean(existing.sourceInspectionId || existing.sourceTestReportId);

    if (requiresRetest) {
      if (!parsed.retestInspectionId && !parsed.retestTestReportId) {
        const err: any = new Error(
          'Retest verification required: link a passed re-inspection or verified passing protocol test report before closing this critical/major snag.',
        );
        err.statusCode = 422;
        throw err;
      }

      if (parsed.retestInspectionId) {
        if (parsed.retestInspectionId === existing.sourceInspectionId) {
          const err: any = new Error('Retest inspection cannot be the same failed source inspection.');
          err.statusCode = 422;
          throw err;
        }
        const retestIns = await this.repo.findInspectionById(
          principal.companyId,
          parsed.retestInspectionId,
        );
        if (!retestIns || retestIns.projectId !== projectId) {
          const err: any = new Error('Linked re-inspection not found on this project.');
          err.statusCode = 404;
          throw err;
        }
        if (retestIns.status !== 'passed') {
          const err: any = new Error(
            `Linked re-inspection (${retestIns.inspectionNumber}) must have status "passed" (current: ${retestIns.status}).`,
          );
          err.statusCode = 422;
          throw err;
        }
        if (!retestIns.reviewedByUserId && !isAdministrator(principal)) {
          const err: any = new Error(
            `Linked re-inspection (${retestIns.inspectionNumber}) must be independently signed off by a reviewer first.`,
          );
          err.statusCode = 422;
          throw err;
        }
        if (existing.assignedToUserId && retestIns.inspectorUserId === existing.assignedToUserId) {
          throw new AppError(
            'SELF_RETEST_FORBIDDEN',
            'The engineer assigned to rectify the snag cannot perform the independent passing re-inspection.',
            403,
          );
        }
        if (existing.rectifiedAt) {
          const rectifiedDay = getBusinessDayString(new Date(existing.rectifiedAt));
          const createdBeforeRectify =
            retestIns.createdAt &&
            new Date(retestIns.createdAt).getTime() <= new Date(existing.rectifiedAt).getTime();
          if (retestIns.inspectionDate < rectifiedDay || createdBeforeRectify) {
            throw new AppError(
              'INDEPENDENT_RETEST_REQUIRED',
              'Retest inspection must be performed strictly after the snag was rectified.',
              422,
            );
          }
        }
      }

      if (parsed.retestTestReportId) {
        if (parsed.retestTestReportId === existing.sourceTestReportId) {
          const err: any = new Error('Retest report cannot be the same failed source test report.');
          err.statusCode = 422;
          throw err;
        }
        const retestTr = await this.repo.findTestReportById(
          principal.companyId,
          parsed.retestTestReportId,
        );
        if (!retestTr || retestTr.projectId !== projectId) {
          const err: any = new Error('Linked re-test report not found on this project.');
          err.statusCode = 404;
          throw err;
        }
        const retestParamResult = (retestTr.parameters as { result?: string } | null)?.result;
        const retestComputed = (retestTr as { computedResult?: string | null }).computedResult;
        if (retestTr.status !== 'verified' || retestParamResult === 'fail' || retestComputed === 'fail') {
          const err: any = new Error(
            `Linked re-test report (${retestTr.reportNumber}) must be verified and passing.`,
          );
          err.statusCode = 422;
          throw err;
        }
        if (existing.assignedToUserId && retestTr.conductedByUserId === existing.assignedToUserId) {
          throw new AppError(
            'SELF_RETEST_FORBIDDEN',
            'Independent verification required: the engineer assigned to rectify the snag cannot conduct the passing re-test.',
            403,
          );
        }
        if (existing.rectifiedAt) {
          const rectifiedDay = getBusinessDayString(new Date(existing.rectifiedAt));
          const createdBeforeRectify =
            retestTr.createdAt &&
            new Date(retestTr.createdAt).getTime() <= new Date(existing.rectifiedAt).getTime();
          if (retestTr.testDate < rectifiedDay || createdBeforeRectify) {
            throw new AppError(
              'INDEPENDENT_RETEST_REQUIRED',
              'Retest report must be conducted strictly after the snag was rectified.',
              422,
            );
          }
        }
      }
    }

    const closed = await this.repo.updatePunchItem(
      principal.companyId,
      itemId,
      {
        status: parsed.status,
        closedByUserId: parsed.status === 'verified_closed' ? principal.userId : null,
        closedAt: parsed.status === 'verified_closed' ? new Date() : null,
        closureRemarks: parsed.closureRemarks,
        ...(parsed.retestInspectionId !== undefined
          ? { retestInspectionId: parsed.retestInspectionId }
          : {}),
        ...(parsed.retestTestReportId !== undefined
          ? { retestTestReportId: parsed.retestTestReportId }
          : {}),
      },
      undefined,
      parsed.expectedVersion,
    );
    if (!closed) {
      throw new AppError('STALE_VERSION', 'Punch item was modified concurrently. Refresh and retry.', 409);
    }
    return closed;
  }

  async cancelPunchItem(
    principal: AuthenticatedPrincipal,
    projectId: string,
    itemId: string,
    payload: unknown,
  ) {
    this.assertPermission(principal, 'project.punch_item.manage');
    await this.assertProjectAccess(principal, projectId);
    const parsed = cancelPunchItemSchema.parse(payload);

    const existing = await this.repo.findPunchItemById(principal.companyId, itemId);
    if (!existing || existing.projectId !== projectId) {
      const err: any = new Error('Punch item not found.');
      err.statusCode = 404;
      throw err;
    }

    const isDlp = Boolean((existing as { isDlpItem?: boolean }).isDlpItem);
    await this.assertProjectWritableForAction(
      principal,
      projectId,
      isDlp ? 'quality_dlp_mutation' : 'quality_non_dlp_mutation',
      { isDlpItem: isDlp },
    );

    if (existing.status === 'verified_closed' || existing.status === 'cancelled') {
      throw new AppError(
        'INVALID_STATUS_TRANSITION',
        `Punch item in status "${existing.status}" cannot be cancelled.`,
        409,
      );
    }
    if (parsed.expectedVersion !== undefined && existing.rowVersion !== parsed.expectedVersion) {
      throw new AppError('STALE_VERSION', 'Punch item was modified concurrently. Refresh and retry.', 409);
    }

    const cancelled = await this.repo.updatePunchItem(
      principal.companyId,
      itemId,
      {
        status: 'cancelled',
        cancelledAt: new Date(),
        cancelledBy: principal.userId,
        cancellationReason: parsed.cancellationReason,
      },
      undefined,
      parsed.expectedVersion,
    );
    if (!cancelled) {
      throw new AppError('STALE_VERSION', 'Punch item was modified concurrently. Refresh and retry.', 409);
    }
    return cancelled;
  }

  // ==========================================
  // Handover & Statutory Documents
  // ==========================================

  async getHandoverRecord(principal: AuthenticatedPrincipal, projectId: string) {
    this.assertPermission(principal, 'project.quality.read');
    await this.assertProjectAccess(principal, projectId);

    const record = await this.repo.getOrCreateHandoverRecord(principal.companyId, projectId);
    const unresolvedCriticalMajorCount =
      await this.repo.countUnresolvedCriticalMajorPunchItems(principal.companyId, projectId);
    const requiredTests =
      ((record as { requiredTestTypesJsonb?: string[] }).requiredTestTypesJsonb) ?? ['hydrostatic_pressure'];
    const [qualityGate, documentVersions, commercialBaseline] = await Promise.all([
      typeof this.repo.evaluateHandoverQualityGate === 'function'
        ? this.repo.evaluateHandoverQualityGate(principal.companyId, projectId, requiredTests)
        : Promise.resolve(null),
      typeof this.repo.listHandoverDocuments === 'function'
        ? this.repo.listHandoverDocuments(principal.companyId, record.id)
        : Promise.resolve([]),
      typeof this.repo.getProjectCommercialBaseline === 'function'
        ? this.repo.getProjectCommercialBaseline(principal.companyId, projectId)
        : Promise.resolve(null),
    ]);

    const todayStr = getBusinessDayString(new Date());
    const suggestedLd = commercialBaseline
      ? computeSuggestedLiquidatedDamages({
          contractualCompletionDate: commercialBaseline.contractualCompletionDate,
          actualCompletionDate: todayStr,
          revisedContractValue:
            commercialBaseline.revisedContractValue ?? commercialBaseline.originalContractValue ?? '0',
          ldEnabled: commercialBaseline.ldEnabled,
          ldRatePercentPerWeek: commercialBaseline.ldRatePercentPerWeek,
          ldCapPercent: commercialBaseline.ldCapPercent,
        })
      : { applicable: false, delayDays: 0, delayWeeks: 0, suggestedLdAmount: '0.00', cappedAmount: '0.00' };

    const hasClearanceFile = Boolean(
      (record as { clearanceCertificateFileId?: string | null }).clearanceCertificateFileId ||
        record.clearanceCertificateFileUrl,
    );
    const hasNocFile = Boolean(
      (record as { nocFileId?: string | null }).nocFileId || record.nocFileUrl,
    );
    const hasCompletionFile = Boolean(
      (record as { completionDocumentFileId?: string | null }).completionDocumentFileId ||
        record.completionDocumentFileUrl,
    );

    const clearanceSatisfied =
      record.clearanceCertificateStatus === 'waived' ||
      (record.clearanceCertificateStatus === 'accepted' &&
        Boolean(record.clearanceCertificateNumber) &&
        hasClearanceFile);
    const nocSatisfied =
      record.nocStatus === 'waived' ||
      (record.nocStatus === 'accepted' && Boolean(record.nocNumber) && hasNocFile);
    const completionSatisfied =
      record.completionDocumentStatus === 'waived' ||
      (record.completionDocumentStatus === 'accepted' &&
        Boolean(record.completionDocumentNumber) &&
        hasCompletionFile);

    const gateClear = qualityGate ? qualityGate.isClear : unresolvedCriticalMajorCount === 0;

    return {
      ...record,
      documentVersions,
      qualityGate,
      suggestedLd,
      unresolvedCriticalMajorCount,
      isReadyForOperationalCompletion:
        clearanceSatisfied && nocSatisfied && completionSatisfied && gateClear,
    };
  }

  async getHandoverQualityGate(principal: AuthenticatedPrincipal, projectId: string) {
    this.assertPermission(principal, 'project.quality.read');
    await this.assertProjectAccess(principal, projectId);
    const record = await this.repo.getOrCreateHandoverRecord(principal.companyId, projectId);
    const requiredTests =
      ((record as { requiredTestTypesJsonb?: string[] }).requiredTestTypesJsonb) ?? ['hydrostatic_pressure'];
    return this.repo.evaluateHandoverQualityGate(principal.companyId, projectId, requiredTests);
  }

  private assertHandoverUnlocked(record: { status?: string; isLocked?: boolean }) {
    if (record.isLocked || record.status === 'operationally_complete' || record.status === 'closed') {
      throw new AppError(
        'HANDOVER_DOCUMENT_LOCKED',
        'Statutory handover documents are locked after operational completion.',
        409,
      );
    }
  }

  async updateClearanceCertificate(
    principal: AuthenticatedPrincipal,
    projectId: string,
    payload: unknown,
  ) {
    this.assertPermission(principal, 'project.handover.manage');
    await this.assertProjectAccess(principal, projectId);
    await this.assertProjectWritableForAction(principal, projectId, 'handover_mutation');
    const parsed = updateClearanceCertificateSchema.parse(payload);
    rejectExternalUrl(parsed.clearanceCertificateFileUrl, 'clearanceCertificateFileUrl');
    await this.validateOptionalPrivateFile(
      principal.companyId,
      projectId,
      parsed.clearanceCertificateFileId,
      ['handover_clearance', 'general'],
    );

    const record = await this.repo.getOrCreateHandoverRecord(principal.companyId, projectId);
    this.assertHandoverUnlocked(record);
    if (parsed.expectedVersion !== undefined && record.rowVersion !== parsed.expectedVersion) {
      throw new AppError('STALE_VERSION', 'Handover record modified concurrently. Refresh and retry.', 409);
    }

    if (typeof this.repo.checkDuplicateHandoverDocNumber === 'function') {
      const dup = await this.repo.checkDuplicateHandoverDocNumber(
        principal.companyId,
        projectId,
        'clearance',
        parsed.clearanceCertificateNumber,
      );
      if (dup) {
        throw new AppError(
          'DUPLICATE_HANDOVER_DOC_NUMBER',
          `Clearance Certificate number "${parsed.clearanceCertificateNumber}" is already assigned to another active project.`,
          409,
        );
      }
    }

    return this.repo.withTransaction(async (tx) => {
      const updated = await this.repo.updateHandoverRecord(
        principal.companyId,
        projectId,
        {
          clearanceCertificateNumber: parsed.clearanceCertificateNumber,
          clearanceCertificateIssuer: parsed.clearanceCertificateIssuer,
          clearanceCertificateDate: parsed.clearanceCertificateDate,
          ...(parsed.clearanceCertificateFileId !== undefined
            ? { clearanceCertificateFileId: parsed.clearanceCertificateFileId }
            : {}),
          clearanceCertificateFileUrl: parsed.clearanceCertificateFileUrl ?? null,
          clearanceCertificateStatus: 'pending_review',
          clearanceUploadedByUserId: principal.userId,
          clearanceAcceptedByUserId: null,
          clearanceAcceptedAt: null,
        },
        tx,
        parsed.expectedVersion,
      );
      if (!updated) {
        throw new AppError('STALE_VERSION', 'Handover record modified concurrently. Refresh and retry.', 409);
      }
      if (typeof this.repo.upsertHandoverDocumentVersion === 'function') {
        await this.repo.upsertHandoverDocumentVersion(
          {
            companyId: principal.companyId,
            projectId,
            handoverRecordId: record.id,
            documentType: 'clearance',
            documentNumber: parsed.clearanceCertificateNumber,
            issuerOrSignatory: parsed.clearanceCertificateIssuer,
            documentDate: parsed.clearanceCertificateDate,
            fileId: parsed.clearanceCertificateFileId ?? null,
            uploadedByUserId: principal.userId,
          },
          tx,
        );
      }
      return updated;
    });
  }

  async updateNocCertificate(
    principal: AuthenticatedPrincipal,
    projectId: string,
    payload: unknown,
  ) {
    this.assertPermission(principal, 'project.handover.manage');
    await this.assertProjectAccess(principal, projectId);
    await this.assertProjectWritableForAction(principal, projectId, 'handover_mutation');
    const parsed = updateNocCertificateSchema.parse(payload);
    if (parsed.nocExpiryDate && parsed.nocExpiryDate <= parsed.nocDate) {
      throw new AppError(
        'NOC_EXPIRY_BEFORE_ISSUE',
        'NOC expiry date must be strictly after the NOC issue date.',
        422,
      );
    }
    rejectExternalUrl(parsed.nocFileUrl, 'nocFileUrl');
    await this.validateOptionalPrivateFile(
      principal.companyId,
      projectId,
      parsed.nocFileId,
      ['handover_noc', 'general'],
    );

    const record = await this.repo.getOrCreateHandoverRecord(principal.companyId, projectId);
    this.assertHandoverUnlocked(record);
    if (parsed.expectedVersion !== undefined && record.rowVersion !== parsed.expectedVersion) {
      throw new AppError('STALE_VERSION', 'Handover record modified concurrently. Refresh and retry.', 409);
    }

    if (typeof this.repo.checkDuplicateHandoverDocNumber === 'function') {
      const dup = await this.repo.checkDuplicateHandoverDocNumber(
        principal.companyId,
        projectId,
        'noc',
        parsed.nocNumber,
      );
      if (dup) {
        throw new AppError(
          'DUPLICATE_HANDOVER_DOC_NUMBER',
          `Fire NOC number "${parsed.nocNumber}" is already assigned to another active project.`,
          409,
        );
      }
    }

    return this.repo.withTransaction(async (tx) => {
      const updated = await this.repo.updateHandoverRecord(
        principal.companyId,
        projectId,
        {
          nocNumber: parsed.nocNumber,
          nocIssuer: parsed.nocIssuer,
          nocDate: parsed.nocDate,
          nocExpiryDate: parsed.nocExpiryDate ?? null,
          ...(parsed.nocFileId !== undefined ? { nocFileId: parsed.nocFileId } : {}),
          nocFileUrl: parsed.nocFileUrl ?? null,
          nocStatus: 'pending_review',
          nocUploadedByUserId: principal.userId,
          nocAcceptedByUserId: null,
          nocAcceptedAt: null,
        },
        tx,
        parsed.expectedVersion,
      );
      if (!updated) {
        throw new AppError('STALE_VERSION', 'Handover record modified concurrently. Refresh and retry.', 409);
      }
      if (typeof this.repo.upsertHandoverDocumentVersion === 'function') {
        await this.repo.upsertHandoverDocumentVersion(
          {
            companyId: principal.companyId,
            projectId,
            handoverRecordId: record.id,
            documentType: 'noc',
            documentNumber: parsed.nocNumber,
            issuerOrSignatory: parsed.nocIssuer,
            documentDate: parsed.nocDate,
            expiryDate: parsed.nocExpiryDate ?? null,
            fileId: parsed.nocFileId ?? null,
            uploadedByUserId: principal.userId,
          },
          tx,
        );
      }
      return updated;
    });
  }

  async updateCompletionDocument(
    principal: AuthenticatedPrincipal,
    projectId: string,
    payload: unknown,
  ) {
    this.assertPermission(principal, 'project.handover.manage');
    await this.assertProjectAccess(principal, projectId);
    await this.assertProjectWritableForAction(principal, projectId, 'handover_mutation');
    const parsed = updateCompletionDocumentSchema.parse(payload);
    rejectExternalUrl(parsed.completionDocumentFileUrl, 'completionDocumentFileUrl');
    await this.validateOptionalPrivateFile(
      principal.companyId,
      projectId,
      parsed.completionDocumentFileId,
      ['handover_completion', 'general'],
    );

    const record = await this.repo.getOrCreateHandoverRecord(principal.companyId, projectId);
    this.assertHandoverUnlocked(record);
    if (parsed.expectedVersion !== undefined && record.rowVersion !== parsed.expectedVersion) {
      throw new AppError('STALE_VERSION', 'Handover record modified concurrently. Refresh and retry.', 409);
    }

    if (typeof this.repo.checkDuplicateHandoverDocNumber === 'function') {
      const dup = await this.repo.checkDuplicateHandoverDocNumber(
        principal.companyId,
        projectId,
        'completion',
        parsed.completionDocumentNumber,
      );
      if (dup) {
        throw new AppError(
          'DUPLICATE_HANDOVER_DOC_NUMBER',
          `Completion document number "${parsed.completionDocumentNumber}" is already assigned to another active project.`,
          409,
        );
      }
    }

    return this.repo.withTransaction(async (tx) => {
      const updated = await this.repo.updateHandoverRecord(
        principal.companyId,
        projectId,
        {
          completionDocumentNumber: parsed.completionDocumentNumber,
          completionSignatoryName: parsed.completionSignatoryName,
          completionDate: parsed.completionDate,
          ...(parsed.completionDocumentFileId !== undefined
            ? { completionDocumentFileId: parsed.completionDocumentFileId }
            : {}),
          completionDocumentFileUrl: parsed.completionDocumentFileUrl ?? null,
          completionDocumentStatus: 'pending_review',
          completionUploadedByUserId: principal.userId,
          completionAcceptedByUserId: null,
          completionAcceptedAt: null,
        },
        tx,
        parsed.expectedVersion,
      );
      if (!updated) {
        throw new AppError('STALE_VERSION', 'Handover record modified concurrently. Refresh and retry.', 409);
      }
      if (typeof this.repo.upsertHandoverDocumentVersion === 'function') {
        await this.repo.upsertHandoverDocumentVersion(
          {
            companyId: principal.companyId,
            projectId,
            handoverRecordId: record.id,
            documentType: 'completion',
            documentNumber: parsed.completionDocumentNumber,
            issuerOrSignatory: parsed.completionSignatoryName,
            documentDate: parsed.completionDate,
            fileId: parsed.completionDocumentFileId ?? null,
            uploadedByUserId: principal.userId,
          },
          tx,
        );
      }
      return updated;
    });
  }

  async reviewHandoverDocument(
    principal: AuthenticatedPrincipal,
    projectId: string,
    docTypeRaw: string,
    payload: unknown,
  ) {
    this.assertPermission(principal, 'project.handover.certify');
    await this.assertProjectAccess(principal, projectId);
    await this.assertProjectWritableForAction(principal, projectId, 'handover_mutation');
    const docType = handoverDocTypeEnum.parse(docTypeRaw);
    const parsed = reviewHandoverDocumentSchema.parse(payload);

    const record = await this.repo.getOrCreateHandoverRecord(principal.companyId, projectId);
    this.assertHandoverUnlocked(record);
    if (parsed.expectedVersion !== undefined && record.rowVersion !== parsed.expectedVersion) {
      throw new AppError('STALE_VERSION', 'Handover record modified concurrently. Refresh and retry.', 409);
    }

    const uploadedBy =
      docType === 'clearance'
        ? record.clearanceUploadedByUserId
        : docType === 'noc'
          ? record.nocUploadedByUserId
          : record.completionUploadedByUserId;
    const currentStatus =
      docType === 'clearance'
        ? record.clearanceCertificateStatus
        : docType === 'noc'
          ? record.nocStatus
          : record.completionDocumentStatus;

    if (currentStatus === 'pending') {
      throw new AppError(
        'VALIDATION_ERROR',
        `Upload the ${docType} statutory document before reviewing it.`,
        422,
      );
    }
    if (parsed.decision === 'accepted' && uploadedBy && uploadedBy === principal.userId && !isAdministrator(principal)) {
      throw new AppError(
        'HANDOVER_SELF_APPROVAL_FORBIDDEN',
        'Four-eyes control: the uploader of a statutory handover document cannot accept it.',
        403,
      );
    }

    const now = new Date();
    return this.repo.withTransaction(async (tx) => {
      if (parsed.decision === 'accepted' && uploadedBy && uploadedBy === principal.userId && isAdministrator(principal)) {
        await assertAdminDualApprovalInTx(tx, {
          companyId: principal.companyId,
          initiatorUserId: principal.userId,
          entityType: 'project_handover',
          entityId: record.id,
          action: `quality.handover_${docType}_accept`,
          requireUnconditional: true,
          payload: { projectId, docType, handoverId: record.id },
          reason: parsed.reviewNotes ?? 'Admin self-accept statutory handover document',
          requestId: `handover-review-${record.id}-${docType}`,
        });
      }

      const patch =
        docType === 'clearance'
          ? {
              clearanceCertificateStatus: parsed.decision,
              clearanceAcceptedByUserId: parsed.decision === 'accepted' ? principal.userId : null,
              clearanceAcceptedAt: parsed.decision === 'accepted' ? now : null,
            }
          : docType === 'noc'
            ? {
                nocStatus: parsed.decision,
                nocAcceptedByUserId: parsed.decision === 'accepted' ? principal.userId : null,
                nocAcceptedAt: parsed.decision === 'accepted' ? now : null,
              }
            : {
                completionDocumentStatus: parsed.decision,
                completionAcceptedByUserId: parsed.decision === 'accepted' ? principal.userId : null,
                completionAcceptedAt: parsed.decision === 'accepted' ? now : null,
              };

      const updated = await this.repo.updateHandoverRecord(
        principal.companyId,
        projectId,
        patch,
        tx,
        parsed.expectedVersion,
      );
      if (!updated) {
        throw new AppError('STALE_VERSION', 'Handover record modified concurrently. Refresh and retry.', 409);
      }

      const currentDoc = await this.repo.getCurrentHandoverDocument(
        principal.companyId,
        record.id,
        docType,
        tx,
      );
      if (currentDoc) {
        await this.repo.updateCurrentHandoverDocument(
          principal.companyId,
          currentDoc.id,
          {
            reviewStatus: parsed.decision,
            reviewNotes: parsed.reviewNotes ?? null,
            acceptedByUserId: parsed.decision === 'accepted' ? principal.userId : null,
            acceptedAt: parsed.decision === 'accepted' ? now : null,
          },
          tx,
        );
      }

      await this.repo.appendAuditEvent(
        {
          companyId: principal.companyId,
          actorUserId: principal.userId,
          action: `quality.handover_${docType}_${parsed.decision}`,
          targetType: 'project_handover',
          targetId: record.id,
          requestId: `handover-review-${record.id}-${docType}`,
          metadata: { projectId, docType, decision: parsed.decision, reviewNotes: parsed.reviewNotes ?? null },
        },
        tx,
      );
      if (docType === 'noc') {
        await onNocStatusChangedInTx(tx, {
          companyId: principal.companyId,
          projectId,
          nocStatus: parsed.decision,
          actorUserId: principal.userId,
          requestId: `handover-review-${record.id}-noc`,
        });
      }
      return updated;
    });
  }

  async waiveHandoverDocument(
    principal: AuthenticatedPrincipal,
    projectId: string,
    docTypeRaw: string,
    payload: unknown,
  ) {
    this.assertPermission(principal, 'project.handover.certify');
    const dbExec = (this.repo as unknown as { db?: never }).db;
    const isMgmt =
      isAdministrator(principal) ||
      hasPermission(principal, 'project.closure.exception') ||
      hasPermission(principal, 'project.status.manage') ||
      (dbExec ? await isCompanyManagementOrAdmin(dbExec, principal.companyId, principal.userId) : false);
    if (!isMgmt) {
      throw new AppError(
        'FORBIDDEN',
        'Only Management or System Admin can waive a statutory handover document.',
        403,
      );
    }
    await this.assertProjectAccess(principal, projectId);
    await this.assertProjectWritableForAction(principal, projectId, 'handover_mutation');
    const docType = handoverDocTypeEnum.parse(docTypeRaw);
    const parsed = waiveHandoverDocumentSchema.parse(payload);

    const record = await this.repo.getOrCreateHandoverRecord(principal.companyId, projectId);
    this.assertHandoverUnlocked(record);
    if (parsed.expectedVersion !== undefined && record.rowVersion !== parsed.expectedVersion) {
      throw new AppError('STALE_VERSION', 'Handover record modified concurrently. Refresh and retry.', 409);
    }

    const uploadedBy =
      docType === 'clearance'
        ? record.clearanceUploadedByUserId
        : docType === 'noc'
          ? record.nocUploadedByUserId
          : record.completionUploadedByUserId;

    if (uploadedBy && uploadedBy === principal.userId && !isAdministrator(principal)) {
      throw new AppError(
        'HANDOVER_SELF_APPROVAL_FORBIDDEN',
        'Second approver required: the document uploader cannot waive it.',
        403,
      );
    }

    const now = new Date();
    return this.repo.withTransaction(async (tx) => {
      if (isAdministrator(principal)) {
        await assertAdminDualApprovalInTx(tx, {
          companyId: principal.companyId,
          initiatorUserId: principal.userId,
          entityType: 'project_handover',
          entityId: record.id,
          action: `quality.handover_${docType}_waive`,
          requireUnconditional: true,
          payload: { projectId, docType, waiverReason: parsed.waiverReason },
          reason: parsed.waiverReason,
          requestId: `handover-waive-${record.id}-${docType}`,
        });
      }

      const patch =
        docType === 'clearance'
          ? {
              clearanceCertificateStatus: 'waived',
              clearanceAcceptedByUserId: principal.userId,
              clearanceAcceptedAt: now,
            }
          : docType === 'noc'
            ? {
                nocStatus: 'waived',
                nocAcceptedByUserId: principal.userId,
                nocAcceptedAt: now,
              }
            : {
                completionDocumentStatus: 'waived',
                completionAcceptedByUserId: principal.userId,
                completionAcceptedAt: now,
              };

      const updated = await this.repo.updateHandoverRecord(
        principal.companyId,
        projectId,
        patch,
        tx,
        parsed.expectedVersion,
      );
      if (!updated) {
        throw new AppError('STALE_VERSION', 'Handover record modified concurrently. Refresh and retry.', 409);
      }

      const currentDoc = await this.repo.getCurrentHandoverDocument(
        principal.companyId,
        record.id,
        docType,
        tx,
      );
      if (currentDoc) {
        await this.repo.updateCurrentHandoverDocument(
          principal.companyId,
          currentDoc.id,
          {
            reviewStatus: 'waived',
            waiverReason: parsed.waiverReason,
            waiverApprovedByUserId: principal.userId,
            waiverApprovedAt: now,
          },
          tx,
        );
      }

      await this.repo.appendAuditEvent(
        {
          companyId: principal.companyId,
          actorUserId: principal.userId,
          action: `quality.handover_${docType}_waived`,
          targetType: 'project_handover',
          targetId: record.id,
          requestId: `handover-waive-${record.id}-${docType}`,
          metadata: { projectId, docType, waiverReason: parsed.waiverReason },
        },
        tx,
      );
      if (docType === 'noc') {
        await onNocStatusChangedInTx(tx, {
          companyId: principal.companyId,
          projectId,
          nocStatus: 'waived',
          actorUserId: principal.userId,
          requestId: `handover-waive-${record.id}-noc`,
        });
      }
      return updated;
    });
  }

  async updateRequiredTestTypes(
    principal: AuthenticatedPrincipal,
    projectId: string,
    payload: unknown,
  ) {
    this.assertPermission(principal, 'project.handover.manage');
    await this.assertProjectAccess(principal, projectId);
    await this.assertProjectWritableForAction(principal, projectId, 'handover_mutation');
    const parsed = updateRequiredTestsSchema.parse(payload);
    const record = await this.repo.getOrCreateHandoverRecord(principal.companyId, projectId);
    this.assertHandoverUnlocked(record);

    const updated = await this.repo.updateHandoverRecord(
      principal.companyId,
      projectId,
      { requiredTestTypesJsonb: [...new Set(parsed.requiredTestTypes)] },
      undefined,
      parsed.expectedVersion,
    );
    if (!updated) {
      throw new AppError('STALE_VERSION', 'Handover record modified concurrently. Refresh and retry.', 409);
    }
    return updated;
  }

  async decideLiquidatedDamages(
    principal: AuthenticatedPrincipal,
    projectId: string,
    payload: unknown,
  ) {
    this.assertPermission(principal, 'project.handover.certify');
    const dbExec = (this.repo as unknown as { db?: never }).db;
    const isMgmt =
      isAdministrator(principal) ||
      hasPermission(principal, 'project.closure.exception') ||
      hasPermission(principal, 'project.status.manage') ||
      (dbExec ? await isCompanyManagementOrAdmin(dbExec, principal.companyId, principal.userId) : false);
    if (!isMgmt) {
      throw new AppError('FORBIDDEN', 'Only Management or System Admin can confirm or waive Liquidated Damages.', 403);
    }
    await this.assertProjectAccess(principal, projectId);
    const parsed = decideLdSchema.parse(payload);
    const record = await this.repo.getOrCreateHandoverRecord(principal.companyId, projectId);
    if (parsed.expectedVersion !== undefined && record.rowVersion !== parsed.expectedVersion) {
      throw new AppError('STALE_VERSION', 'Handover record modified concurrently. Refresh and retry.', 409);
    }

    const updated = await this.repo.updateHandoverRecord(
      principal.companyId,
      projectId,
      {
        ldDecision: parsed.ldDecision,
        ldAmount:
          parsed.ldDecision === 'waived'
            ? '0.00'
            : (parsed.ldAmount ?? record.ldAmount ?? '0.00'),
        ldNotes: parsed.ldNotes ?? null,
        ldDecidedByUserId: principal.userId,
        ldDecidedAt: new Date(),
      },
      undefined,
      parsed.expectedVersion,
    );
    if (!updated) {
      throw new AppError('STALE_VERSION', 'Handover record modified concurrently. Refresh and retry.', 409);
    }
    if (typeof this.repo.appendAuditEvent === 'function') {
      await this.repo.appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: `quality.handover_ld_${parsed.ldDecision}`,
        targetType: 'project_handover',
        targetId: record.id,
        requestId: `handover-ld-${record.id}`,
        metadata: {
          projectId,
          ldDecision: parsed.ldDecision,
          ldAmount: updated.ldAmount,
          ldNotes: parsed.ldNotes ?? null,
        },
      });
    }
    return updated;
  }

  // ==========================================
  // Operational Completion & Commercial Closure Gates
  // ==========================================

  async certifyOperationalCompletion(
    principal: AuthenticatedPrincipal,
    projectId: string,
    payload: unknown,
  ) {
    this.assertPermission(principal, 'project.handover.certify');
    await this.assertProjectAccess(principal, projectId);
    await this.assertProjectWritableForAction(principal, projectId, 'handover_mutation');
    const parsed = certifyOperationalCompletionSchema.parse(payload);

    const handover = await this.repo.getOrCreateHandoverRecord(principal.companyId, projectId);
    if (parsed.expectedVersion !== undefined && handover.rowVersion !== parsed.expectedVersion) {
      throw new AppError('STALE_VERSION', 'Handover record modified concurrently. Refresh and retry.', 409);
    }

    const hasClearanceFile = Boolean(
      (handover as { clearanceCertificateFileId?: string | null }).clearanceCertificateFileId ||
        handover.clearanceCertificateFileUrl,
    );
    const hasNocFile = Boolean(
      (handover as { nocFileId?: string | null }).nocFileId || handover.nocFileUrl,
    );
    const hasCompletionFile = Boolean(
      (handover as { completionDocumentFileId?: string | null }).completionDocumentFileId ||
        handover.completionDocumentFileUrl,
    );

    // Business Invariant 10: Mandatory Accepted (or Audited Waived) Statutory Evidence
    // 1. Fire Department Clearance Certificate
    if (
      handover.clearanceCertificateStatus !== 'waived' &&
      (handover.clearanceCertificateStatus !== 'accepted' ||
        !handover.clearanceCertificateNumber ||
        !hasClearanceFile)
    ) {
      throw new AppError(
        'HANDOVER_CLEARANCE_REQUIRED',
        'Operational completion blocked: Fire Department Clearance Certificate must be uploaded and accepted.',
        400,
      );
    }

    // 2. Fire Department NOC
    if (
      handover.nocStatus !== 'waived' &&
      (handover.nocStatus !== 'accepted' ||
        !handover.nocNumber ||
        !hasNocFile)
    ) {
      throw new AppError(
        'HANDOVER_NOC_REQUIRED',
        'Operational completion blocked: Fire Department No Objection Certificate (NOC) must be uploaded and accepted.',
        400,
      );
    }

    // 3. Practical Completion Document
    if (
      handover.completionDocumentStatus !== 'waived' &&
      (handover.completionDocumentStatus !== 'accepted' ||
        !handover.completionDocumentNumber ||
        !hasCompletionFile)
    ) {
      throw new AppError(
        'HANDOVER_COMPLETION_DOC_REQUIRED',
        'Operational completion blocked: Practical Completion Document signed by client must be uploaded and accepted.',
        400,
      );
    }

    // 4. Punch List + Full Handover Quality Gate
    const unresolvedSnags = await this.repo.countUnresolvedCriticalMajorPunchItems(
      principal.companyId,
      projectId,
    );
    if (unresolvedSnags > 0) {
      throw new AppError(
        'HANDOVER_UNRESOLVED_SNAGS',
        `Operational completion blocked: ${unresolvedSnags} critical or major punch item(s) remain unresolved.`,
        400,
      );
    }

    if (typeof this.repo.evaluateHandoverQualityGate === 'function') {
      const requiredTests =
        ((handover as { requiredTestTypesJsonb?: string[] }).requiredTestTypesJsonb) ?? [
          'hydrostatic_pressure',
        ];
      const gate = await this.repo.evaluateHandoverQualityGate(
        principal.companyId,
        projectId,
        requiredTests,
      );
      if (!gate.isClear) {
        throw new AppError(
          'HANDOVER_QUALITY_GATE_FAILED',
          'Operational completion blocked by open quality failures or missing required commissioning tests.',
          409,
          gate,
        );
      }
    }

    const commercialBaseline =
      typeof this.repo.getProjectCommercialBaseline === 'function'
        ? await this.repo.getProjectCommercialBaseline(principal.companyId, projectId)
        : null;
    if (typeof this.repo.getPaymentScheduleCompletionCheck === 'function') {
      const schedCheck = await this.repo.getPaymentScheduleCompletionCheck(
        principal.companyId,
        projectId,
      );
      if (schedCheck.billingMode === 'payment_schedule' && !schedCheck.isValid) {
        throw new AppError(
          'PAYMENT_SCHEDULE_INCOMPLETE',
          `Operational completion blocked: base payment schedule must equal 100.00% (${schedCheck.basePctSum}%) and scheduled total (${schedCheck.totalScheduledAmount}) must reconcile with revised contract value (${schedCheck.revisedContractValue}).`,
          422,
        );
      }
    }
    const suggestedLd = commercialBaseline
      ? computeSuggestedLiquidatedDamages({
          contractualCompletionDate: commercialBaseline.contractualCompletionDate,
          actualCompletionDate: getBusinessDayString(new Date()),
          revisedContractValue:
            commercialBaseline.revisedContractValue ?? commercialBaseline.originalContractValue ?? '0',
          ldEnabled: commercialBaseline.ldEnabled,
          ldRatePercentPerWeek: commercialBaseline.ldRatePercentPerWeek,
          ldCapPercent: commercialBaseline.ldCapPercent,
        })
      : null;

    return this.repo.withTransaction(async (tx) => {
      let materialCleanupSummary = null;
      if (typeof (tx as { select?: unknown })?.select === 'function') {
        materialCleanupSummary = await validateAndCleanupProjectMaterials(
          tx as never,
          principal.companyId,
          projectId,
          principal.userId,
          {
            mode: 'completed',
            reason: parsed.completionNotes ?? 'Operational completion handover certified',
            requestId: `handover-certify-${projectId}`,
            confirmLeftoverSiteStock: parsed.confirmLeftoverSiteStock,
          },
        );
      }

      const updatedHandover = await this.repo.updateHandoverRecord(
        principal.companyId,
        projectId,
        {
          status: 'operationally_complete',
          isLocked: true,
          operationalCompletionDate: new Date(),
          completedByUserId: principal.userId,
          completionNotes: parsed.completionNotes ?? null,
          ...(suggestedLd?.applicable && (handover as { ldDecision?: string }).ldDecision === 'pending'
            ? { ldAmount: suggestedLd.suggestedLdAmount }
            : {}),
        },
        tx,
      );

      if (typeof this.repo.lockAllCurrentHandoverDocuments === 'function') {
        await this.repo.lockAllCurrentHandoverDocuments(principal.companyId, handover.id, tx);
      }

      // Transition project status to completed
      await this.repo.updateProjectStatus(principal.companyId, projectId, 'completed', tx);

      await onHandoverCertifiedInTx(tx, {
        companyId: principal.companyId,
        projectId,
        actorUserId: principal.userId,
        requestId: `handover-certify-${projectId}`,
      });

      return materialCleanupSummary
        ? { ...updatedHandover, materialCleanupSummary }
        : updatedHandover;
    });
  }

  private splitRetentionFromInvoices(
    rawInvoices: Array<{
      id: string;
      invoiceNumber: string;
      status: string;
      dueDate?: string | null;
      retentionAmount?: string | null;
      grandTotal: string;
      balanceDue: string;
    }>,
  ) {
    const today = getBusinessDayString(new Date());
    const blockingInvoices: typeof rawInvoices = [];
    const retentionReceivables: Array<(typeof rawInvoices)[number] & { scheduledRetention: string }> = [];
    const overdueRetention: Array<(typeof rawInvoices)[number] & { retentionDue: string }> = [];

    for (const inv of rawInvoices) {
      const bal = new Decimal(inv.balanceDue || '0');
      const ret = new Decimal(inv.retentionAmount || '0');
      if (bal.lte(0)) continue;
      if (ret.gt(0)) {
        const retPortion = Decimal.min(bal, ret);
        const regularBal = bal.minus(retPortion);
        if (inv.dueDate && inv.dueDate < today) {
          overdueRetention.push({ ...inv, retentionDue: retPortion.toFixed(2) });
        } else {
          retentionReceivables.push({ ...inv, scheduledRetention: retPortion.toFixed(2) });
        }
        if (regularBal.gt(0)) {
          blockingInvoices.push({ ...inv, balanceDue: regularBal.toFixed(2) });
        }
      } else {
        blockingInvoices.push(inv);
      }
    }

    return { blockingInvoices, retentionReceivables, overdueRetention };
  }

  async getClosureReadiness(principal: AuthenticatedPrincipal, projectId: string) {
    this.assertPermission(principal, 'project.quality.read');
    await this.assertProjectAccess(principal, projectId);

    const [handover, checks, extra] = await Promise.all([
      this.getHandoverRecord(principal, projectId),
      typeof this.repo.getClosureReadiness === 'function'
        ? this.repo.getClosureReadiness(principal.companyId, projectId)
        : Promise.resolve({
            openPurchaseOrders: [],
            unverifiedDeliveryChallans: [],
            leftoverSiteStock: [],
            unpaidCustomerInvoices: [],
            unpaidVendorBills: [],
          }),
      typeof this.repo.getExtraClosureBlockers === 'function'
        ? this.repo.getExtraClosureBlockers(principal.companyId, projectId)
        : Promise.resolve({
            openMirs: [],
            openDiscrepancies: [],
            pendingRtns: [],
            openDprs: [],
            pendingDelays: [],
            pendingVariations: [],
            pendingExpenses: [],
            openInspections: [],
            openPunches: [],
          }),
    ]);

    const { blockingInvoices, retentionReceivables, overdueRetention } =
      this.splitRetentionFromInvoices((checks as any).unpaidCustomerInvoices ?? []);
    const unpaidVendorBills = (checks as any).unpaidVendorBills ?? [];
    const operationalCompletionCertified =
      handover.status === 'operationally_complete' || handover.status === 'closed';
    const hasBlockers =
      checks.openPurchaseOrders.length > 0 ||
      checks.unverifiedDeliveryChallans.length > 0 ||
      checks.leftoverSiteStock.length > 0 ||
      blockingInvoices.length > 0 ||
      overdueRetention.length > 0 ||
      unpaidVendorBills.length > 0 ||
      extra.openMirs.length > 0 ||
      extra.openDiscrepancies.length > 0 ||
      extra.pendingRtns.length > 0 ||
      extra.openDprs.length > 0 ||
      extra.pendingDelays.length > 0 ||
      extra.pendingVariations.length > 0 ||
      extra.pendingExpenses.length > 0 ||
      extra.openInspections.length > 0 ||
      extra.openPunches.length > 0;

    return {
      operationalCompletionCertified,
      openPurchaseOrders: checks.openPurchaseOrders,
      unverifiedDeliveryChallans: checks.unverifiedDeliveryChallans,
      leftoverSiteStock: checks.leftoverSiteStock,
      unpaidCustomerInvoices: blockingInvoices,
      retentionReceivables,
      overdueRetention,
      unpaidVendorBills,
      ...extra,
      hasBlockers,
      isReadyForCleanClosure: operationalCompletionCertified && !hasBlockers,
    };
  }

  async executeCommercialClosure(
    principal: AuthenticatedPrincipal,
    projectId: string,
    payload: unknown,
  ) {
    this.assertPermission(principal, 'project.closure.execute');
    await this.assertProjectAccess(principal, projectId);
    await this.assertProjectWritableForAction(principal, projectId, 'commercial_closure');
    const parsed = executeCommercialClosureSchema.parse(payload);

    const handover = await this.repo.getOrCreateHandoverRecord(principal.companyId, projectId);
    if (parsed.expectedVersion !== undefined && handover.rowVersion !== parsed.expectedVersion) {
      throw new AppError('STALE_VERSION', 'Handover record modified concurrently. Refresh and retry.', 409);
    }

    if (handover.status !== 'operationally_complete' && handover.status !== 'closed') {
      throw new AppError(
        'COMMERCIAL_CLOSURE_PRECONDITION',
        'Commercial closure blocked: Project must be operationally complete first.',
        400,
      );
    }

    const [checks, extra] = await Promise.all([
      typeof this.repo.getClosureReadiness === 'function'
        ? this.repo.getClosureReadiness(principal.companyId, projectId)
        : Promise.resolve({
            openPurchaseOrders: [],
            unverifiedDeliveryChallans: [],
            leftoverSiteStock: [],
            unpaidCustomerInvoices: [],
            unpaidVendorBills: [],
          }),
      typeof this.repo.getExtraClosureBlockers === 'function'
        ? this.repo.getExtraClosureBlockers(principal.companyId, projectId)
        : Promise.resolve({
            openMirs: [],
            openDiscrepancies: [],
            pendingRtns: [],
            openDprs: [],
            pendingDelays: [],
            pendingVariations: [],
            pendingExpenses: [],
            openInspections: [],
            openPunches: [],
          }),
    ]);

    const { blockingInvoices: unpaidCustomerInvoices, retentionReceivables, overdueRetention } =
      this.splitRetentionFromInvoices((checks as any).unpaidCustomerInvoices ?? []);
    const unpaidVendorBills: any[] = (checks as any).unpaidVendorBills ?? [];

    const hasBlockers =
      checks.openPurchaseOrders.length > 0 ||
      checks.unverifiedDeliveryChallans.length > 0 ||
      checks.leftoverSiteStock.length > 0 ||
      unpaidCustomerInvoices.length > 0 ||
      overdueRetention.length > 0 ||
      unpaidVendorBills.length > 0 ||
      extra.openMirs.length > 0 ||
      extra.openDiscrepancies.length > 0 ||
      extra.pendingRtns.length > 0 ||
      extra.openDprs.length > 0 ||
      extra.pendingDelays.length > 0 ||
      extra.pendingVariations.length > 0 ||
      extra.pendingExpenses.length > 0 ||
      extra.openInspections.length > 0 ||
      extra.openPunches.length > 0;

    if (hasBlockers) {
      if (!hasPermission(principal, 'project.closure.exception') && !isAdministrator(principal)) {
        throw new AppError(
          'CLOSURE_EXCEPTION_FORBIDDEN',
          'Commercial closure with unresolved blockers requires project.closure.exception permission (Management / System Admin only).',
          403,
        );
      }
      if (!parsed.closureExceptionReason) {
        const parts: string[] = [];
        if (checks.openPurchaseOrders.length > 0) parts.push(`${checks.openPurchaseOrders.length} open PO(s)`);
        if (checks.unverifiedDeliveryChallans.length > 0) parts.push(`${checks.unverifiedDeliveryChallans.length} unverified/discrepant DC(s)`);
        if (checks.leftoverSiteStock.length > 0) parts.push(`${checks.leftoverSiteStock.length} leftover site stock line(s)`);
        if (unpaidCustomerInvoices.length > 0) parts.push(`${unpaidCustomerInvoices.length} unpaid customer invoice(s)`);
        if (overdueRetention.length > 0) parts.push(`${overdueRetention.length} overdue retention receivable(s)`);
        if (unpaidVendorBills.length > 0) parts.push(`${unpaidVendorBills.length} unpaid vendor bill(s)`);
        if (extra.openMirs.length > 0) parts.push(`${extra.openMirs.length} open MIR(s)`);
        if (extra.openDiscrepancies.length > 0) parts.push(`${extra.openDiscrepancies.length} open POD discrepancy(ies)`);
        if (extra.pendingRtns.length > 0) parts.push(`${extra.pendingRtns.length} pending RTN(s)`);
        if (extra.openDprs.length > 0) parts.push(`${extra.openDprs.length} unapproved DPR(s)`);
        if (extra.pendingDelays.length > 0) parts.push(`${extra.pendingDelays.length} pending delay(s)`);
        if (extra.pendingVariations.length > 0) parts.push(`${extra.pendingVariations.length} pending variation(s)`);
        if (extra.pendingExpenses.length > 0) parts.push(`${extra.pendingExpenses.length} pending expense(s)`);
        if (extra.openInspections.length > 0) parts.push(`${extra.openInspections.length} open inspection(s)`);
        if (extra.openPunches.length > 0) parts.push(`${extra.openPunches.length} open punch item(s)`);
        throw new AppError(
          'CLOSURE_BLOCKED',
          `Commercial closure blocked: unresolved reconciliation items remain (${parts.join(', ')}). Resolve them or provide an audited exception reason.`,
          409,
          { ...checks, overdueRetention, ...extra },
        );
      }
    }

    const snapshot = {
      checkedAt: new Date().toISOString(),
      openPurchaseOrdersCount: checks.openPurchaseOrders.length,
      unverifiedDeliveryChallansCount: checks.unverifiedDeliveryChallans.length,
      leftoverSiteStockCount: checks.leftoverSiteStock.length,
      unpaidCustomerInvoicesCount: unpaidCustomerInvoices.length,
      overdueRetentionCount: overdueRetention.length,
      retentionReceivablesCount: retentionReceivables.length,
      unpaidVendorBillsCount: unpaidVendorBills.length,
      usedException: hasBlockers,
      closureExceptionCategory: hasBlockers ? (parsed.closureExceptionCategory ?? null) : null,
      closureExceptionItems: hasBlockers ? (parsed.closureExceptionItems ?? []) : [],
      openPurchaseOrders: checks.openPurchaseOrders.map((p) => p.poNumber),
      unverifiedDeliveryChallans: checks.unverifiedDeliveryChallans.map((d) => d.dcNumber),
      unpaidCustomerInvoices: unpaidCustomerInvoices.map((i) => ({
        invoiceNumber: i.invoiceNumber,
        balanceDue: i.balanceDue,
      })),
      retentionReceivables: retentionReceivables.map((r) => ({
        invoiceNumber: r.invoiceNumber,
        scheduledRetention: r.scheduledRetention,
      })),
      unpaidVendorBills: unpaidVendorBills.map((b) => ({
        billEntryNumber: b.billEntryNumber,
        balanceDue: b.balanceDue,
      })),
      leftoverSiteItems: checks.leftoverSiteStock.map((s) => ({
        itemCode: s.itemCode,
        quantityOnHand: s.quantityOnHand,
      })),
    };

    const updated = await this.repo.withTransaction(async (tx) => {
      if (!hasBlockers && typeof (tx as { select?: unknown })?.select === 'function') {
        await validateAndCleanupProjectMaterials(
          tx as never,
          principal.companyId,
          projectId,
          principal.userId,
          {
            mode: 'completed',
            reason: parsed.commercialClosureNotes ?? 'Commercial closure executed',
            requestId: `closure-${projectId}`,
            confirmLeftoverSiteStock: false,
          },
        );
      }

      if (hasBlockers && isAdministrator(principal)) {
        await assertAdminDualApprovalInTx(tx, {
          companyId: principal.companyId,
          initiatorUserId: principal.userId,
          entityType: 'project_handover',
          entityId: handover.id,
          action: 'quality.commercial_closure_exception',
          requireUnconditional: true,
          payload: {
            projectId,
            closureExceptionReason: parsed.closureExceptionReason ?? null,
            snapshot,
          },
          reason: parsed.closureExceptionReason ?? 'Admin commercial closure with exception',
          requestId: `closure-${projectId}`,
        });
      }

      const ho = await this.repo.updateHandoverRecord(
        principal.companyId,
        projectId,
        {
          status: 'closed',
          isLocked: true,
          commercialClosureDate: new Date(),
          commercialClosureNotes: parsed.commercialClosureNotes ?? null,
          closureExceptionReason: hasBlockers ? (parsed.closureExceptionReason ?? null) : null,
          closureExceptionApprovedByUserId: hasBlockers ? principal.userId : null,
          closureReconciliationSnapshot: snapshot,
        },
        tx,
        parsed.expectedVersion,
      );
      if (!ho) {
        throw new AppError('STALE_VERSION', 'Handover record modified concurrently. Refresh and retry.', 409);
      }
      if (typeof this.repo.updateProjectStatus === 'function') {
        await this.repo.updateProjectStatus(principal.companyId, projectId, 'commercial_closed', tx);
      }
      return ho;
    });

    if (typeof this.repo.appendAuditEvent === 'function') {
      await this.repo.appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: hasBlockers
          ? 'quality.commercial_closure_with_exception'
          : 'quality.commercial_closure_completed',
        targetType: 'project_handover',
        targetId: handover.id,
        requestId: `closure-${projectId}`,
        metadata: {
          projectId,
          usedException: hasBlockers,
          closureExceptionReason: hasBlockers ? parsed.closureExceptionReason : null,
          snapshot,
        },
      });
    }

    return updated;
  }
}
