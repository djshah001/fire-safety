import { createHash, randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { Decimal } from 'decimal.js';
import {
  AppError,
  ConflictError,
  NotFoundError,
} from '../../core/errors/appError.js';
import { getPdfTemplates } from '../../infrastructure/documents/templates/registry.js';
import {
  relocateUploadedFileIfPresent,
  resolvePrivateDocumentPath,
} from '../../infrastructure/storage/folderResolver.js';
import {
  removePrivateFile,
  resolvePrivateFile,
} from '../../infrastructure/storage/localFileStorage.js';
import type { AmcVisitChecklistResult } from '../../infrastructure/database/schema/amc.js';
import type { AuthenticatedPrincipal } from '../auth/auth.types.js';
import { getBusinessDayString } from '../platform/platform.businessDays.js';
import { AmcRepository } from './amc.repository.js';
import {
  assignVisitSchema,
  cancelVisitSchema,
  completeVisitSchema,
  INVALID_CHECKLIST_JSON_SENTINEL,
  listVisitsQuerySchema,
  returnVisitSchema,
  startVisitSchema,
  verifyVisitSchema,
} from './amc.schemas.js';
import {
  assertAmcContractScope,
  assertAmcPermission,
  assertNonSelfAmcAction,
  hasCompanyAmcVisibility,
} from './amcScope.js';

export type UploadedAmcPhoto = {
  storageName: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  checksumSha256: string;
};

type TemplateItemDefinition = {
  itemKey: string;
  sectionKey?: string | null;
  sectionTitle?: string | null;
  itemType?: 'boolean_status' | 'numeric_reading' | 'select' | 'text';
  title: string;
  unit?: string | null;
  minValue?: number | null;
  maxValue?: number | null;
  options?: string[];
  isMandatory?: boolean;
  requirePhotoOnFail?: boolean;
};

function computeHealthScorePct(results: AmcVisitChecklistResult[]): string {
  const passCount = results.filter((r) => r.status === 'pass').length;
  const failCount = results.filter((r) => r.status === 'fail').length;
  const scoredTotal = passCount + failCount;
  if (scoredTotal === 0) return '100.00';
  return new Decimal(passCount)
    .div(scoredTotal)
    .mul(100)
    .toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
    .toFixed(2);
}

function normalizeAndValidateChecklistResults(
  submitted: AmcVisitChecklistResult[],
  templateItems: TemplateItemDefinition[] | null,
  totalPhotoCount: number,
): AmcVisitChecklistResult[] {
  const templateByKey = new Map(
    (templateItems ?? []).map((it) => [it.itemKey, it]),
  );

  const normalized: AmcVisitChecklistResult[] = submitted.map((row) => {
    const def = templateByKey.get(row.itemKey);
    const minValue =
      def?.minValue !== undefined && def?.minValue !== null
        ? Number(def.minValue)
        : row.minValue !== undefined && row.minValue !== null
          ? Number(row.minValue)
          : null;
    const maxValue =
      def?.maxValue !== undefined && def?.maxValue !== null
        ? Number(def.maxValue)
        : row.maxValue !== undefined && row.maxValue !== null
          ? Number(row.maxValue)
          : null;
    const itemType = def?.itemType ?? row.itemType ?? 'boolean_status';
    let status = row.status;
    let outOfRange = Boolean(row.outOfRange);

    if (
      itemType === 'numeric_reading' &&
      row.numericValue !== undefined &&
      row.numericValue !== null
    ) {
      const belowMin = minValue !== null && row.numericValue < minValue;
      const aboveMax = maxValue !== null && row.numericValue > maxValue;
      outOfRange = belowMin || aboveMax;
      if (outOfRange) {
        status = 'fail';
      }
    }

    return {
      ...row,
      sectionKey: def?.sectionKey ?? row.sectionKey ?? null,
      sectionTitle: def?.sectionTitle ?? row.sectionTitle ?? null,
      itemType,
      unit: def?.unit ?? row.unit ?? null,
      minValue,
      maxValue,
      outOfRange,
      isMandatory: def?.isMandatory ?? row.isMandatory ?? false,
      requirePhotoOnFail:
        def?.requirePhotoOnFail ?? row.requirePhotoOnFail ?? false,
      status,
    };
  });

  if (templateItems && templateItems.length > 0) {
    const answeredByKey = new Map(normalized.map((r) => [r.itemKey, r]));
    const missingMandatory: string[] = [];
    for (const def of templateItems) {
      if (!def.isMandatory) continue;
      const ans = answeredByKey.get(def.itemKey);
      if (!ans) {
        missingMandatory.push(def.title);
        continue;
      }
      if (
        def.itemType === 'numeric_reading' &&
        ans.status !== 'na' &&
        (ans.numericValue === undefined || ans.numericValue === null)
      ) {
        missingMandatory.push(`${def.title} (numeric reading required)`);
      }
      if (
        def.itemType === 'select' &&
        ans.status !== 'na' &&
        !ans.selectedOption?.trim()
      ) {
        missingMandatory.push(`${def.title} (selection required)`);
      }
    }
    if (missingMandatory.length > 0) {
      throw new AppError(
        'MANDATORY_CHECKLIST_ITEMS_MISSING',
        `Complete all mandatory checklist items before submitting: ${missingMandatory.join(', ')}.`,
        422,
      );
    }
  }

  const failedRequiringPhoto = normalized.filter(
    (r) => r.status === 'fail' && r.requirePhotoOnFail,
  );
  if (failedRequiringPhoto.length > 0 && totalPhotoCount === 0) {
    throw new AppError(
      'PHOTO_REQUIRED_ON_FAIL',
      `At least one site photo is required because the following check(s) failed: ${failedRequiringPhoto
        .map((r) => r.title)
        .join(', ')}.`,
      422,
    );
  }

  return normalized;
}

export class AmcVisitService {
  constructor(private readonly repo = new AmcRepository()) {}

  private sanitizeVisit<
    T extends {
      photoStorageNamesJson?: Array<{
        originalName: string;
        mimeType: string;
        sizeBytes: number;
      }>;
      reportPdfStorageName?: string | null;
    },
  >(visit: T) {
    const { photoStorageNamesJson, reportPdfStorageName, ...rest } = visit;
    return {
      ...rest,
      hasPdf: Boolean(reportPdfStorageName),
      photos: (photoStorageNamesJson ?? []).map((p, index) => ({
        index,
        originalName: p.originalName,
        mimeType: p.mimeType,
        sizeBytes: p.sizeBytes,
      })),
    };
  }

  async listVisits(principal: AuthenticatedPrincipal, rawQuery: unknown) {
    assertAmcPermission(principal, 'amc.visit.read');
    const query = listVisitsQuerySchema.parse(rawQuery ?? {});
    const allowedIds = hasCompanyAmcVisibility(principal)
      ? null
      : await this.repo.listAllowedContractIds(
          principal.companyId,
          principal.userId,
        );
    const offset = (query.page - 1) * query.limit;

    const { items, total } = await this.repo.listVisits(principal.companyId, {
      amcContractId: query.amcContractId,
      status: query.status,
      technicianUserId: query.technicianUserId,
      search: query.search,
      allowedContractIds: allowedIds,
      limit: query.limit,
      offset,
      sort: query.sort ?? 'scheduledDate',
      direction: query.direction,
    });

    return { items, total, page: query.page, limit: query.limit };
  }

  async getVisit(principal: AuthenticatedPrincipal, visitId: string) {
    assertAmcPermission(principal, 'amc.visit.read');
    const reportCtx = await this.repo.findVisitForReport(
      principal.companyId,
      visitId,
    );
    if (!reportCtx) throw new NotFoundError('AMC PM visit not found.');
    await assertAmcContractScope(
      this.repo,
      principal,
      reportCtx.visit.amcContractId,
    );
    return {
      ...this.sanitizeVisit(reportCtx.visit),
      amcNumber: reportCtx.amcNumber,
      contractType: reportCtx.contractType,
      customerDisplayName: reportCtx.customerDisplayName,
      siteName: reportCtx.siteName,
      siteAddress: reportCtx.siteAddress,
      technicianName: reportCtx.technicianName,
      sparesConsumed: reportCtx.spares,
    };
  }

  async assignVisit(
    principal: AuthenticatedPrincipal,
    visitId: string,
    payload: unknown,
    requestId = 'amc-visit-assign',
  ) {
    assertAmcPermission(principal, 'amc.visit.execute');
    const parsed = assignVisitSchema.parse(payload ?? {});

    const tech = await this.repo.findActiveUser(
      principal.companyId,
      parsed.assignedTechnicianUserId,
    );
    if (!tech) {
      throw new AppError(
        'VALIDATION_ERROR',
        'Assigned technician must be an active employee.',
        422,
      );
    }

    const updated = await this.repo.withTransaction(async (tx) => {
      const visit = await this.repo.findVisitById(
        principal.companyId,
        visitId,
        tx,
        true,
      );
      if (!visit) throw new NotFoundError('AMC PM visit not found.');
      await assertAmcContractScope(
        this.repo,
        principal,
        visit.amcContractId,
        tx,
      );

      if (visit.status === 'verified' || visit.status === 'cancelled') {
        throw new ConflictError(
          `Cannot reassign a ${visit.status} AMC PM visit.`,
        );
      }
      if (
        parsed.expectedVersion !== undefined &&
        parsed.expectedVersion !== visit.rowVersion
      ) {
        throw new ConflictError('AMC visit was modified concurrently.');
      }

      const wasMissed = visit.status === 'missed';
      const next = await this.repo.updateVisit(
        principal.companyId,
        visitId,
        {
          assignedTechnicianUserId: parsed.assignedTechnicianUserId,
          ...(wasMissed ? { status: 'scheduled' as const } : {}),
          ...(parsed.scheduledDate
            ? { scheduledDate: parsed.scheduledDate }
            : {}),
          ...(parsed.checklistTemplateId !== undefined
            ? { checklistTemplateId: parsed.checklistTemplateId }
            : {}),
        },
        visit.rowVersion,
        tx,
      );
      if (!next) {
        throw new ConflictError('Concurrent AMC visit update detected.');
      }

      await this.repo.appendAuditEvent(
        {
          companyId: principal.companyId,
          actorUserId: principal.userId,
          action: wasMissed ? 'amc.visit_rescheduled' : 'amc.visit_assigned',
          targetType: 'amc_visit',
          targetId: visit.id,
          requestId,
          metadata: {
            visitNumber: visit.visitNumber,
            technicianUserId: parsed.assignedTechnicianUserId,
            previousStatus: visit.status,
            scheduledDate: parsed.scheduledDate ?? visit.scheduledDate,
          },
        },
        tx,
      );

      await this.repo.insertNotification(
        {
          companyId: principal.companyId,
          recipientUserId: parsed.assignedTechnicianUserId,
          type: 'amc.visit_assigned',
          severity: 'info',
          title: wasMissed
            ? `AMC PM Visit Rescheduled: ${visit.visitNumber}`
            : `AMC PM Visit Assigned: ${visit.visitNumber}`,
          message: `You have been assigned PM visit ${visit.visitNumber} scheduled for ${parsed.scheduledDate ?? visit.scheduledDate}.`,
          link: `/amc/contracts/${visit.amcContractId}?tab=visits`,
          targetType: 'amc_visit',
          targetId: visit.id,
          dedupKey: `amc-visit-assigned:${visit.id}:${parsed.assignedTechnicianUserId}:${next.rowVersion}`,
        },
        tx,
      );

      return next;
    });

    return this.sanitizeVisit(updated);
  }

  async startVisit(
    principal: AuthenticatedPrincipal,
    visitId: string,
    payload: unknown = {},
    requestId = 'amc-visit-start',
  ) {
    assertAmcPermission(principal, 'amc.visit.execute');
    const parsed = startVisitSchema.parse(payload ?? {});

    const updated = await this.repo.withTransaction(async (tx) => {
      const visit = await this.repo.findVisitById(
        principal.companyId,
        visitId,
        tx,
        true,
      );
      if (!visit) throw new NotFoundError('AMC PM visit not found.');
      await assertAmcContractScope(
        this.repo,
        principal,
        visit.amcContractId,
        tx,
      );

      if (visit.status !== 'scheduled') {
        throw new ConflictError(
          `Only scheduled PM visits can be started (current status: ${visit.status}).`,
        );
      }
      if (
        parsed.expectedVersion !== undefined &&
        parsed.expectedVersion !== visit.rowVersion
      ) {
        throw new ConflictError('AMC visit was modified concurrently.');
      }

      const next = await this.repo.updateVisit(
        principal.companyId,
        visitId,
        {
          status: 'in_progress',
          startedAt: visit.startedAt ?? new Date(),
          assignedTechnicianUserId:
            visit.assignedTechnicianUserId ?? principal.userId,
        },
        visit.rowVersion,
        tx,
      );
      if (!next) throw new ConflictError('Concurrent AMC visit update detected.');

      await this.repo.appendAuditEvent(
        {
          companyId: principal.companyId,
          actorUserId: principal.userId,
          action: 'amc.visit_started',
          targetType: 'amc_visit',
          targetId: visit.id,
          requestId,
          metadata: { visitNumber: visit.visitNumber },
        },
        tx,
      );
      return next;
    });

    return this.sanitizeVisit(updated);
  }

  async returnVisit(
    principal: AuthenticatedPrincipal,
    visitId: string,
    payload: unknown,
    requestId = 'amc-visit-return',
  ) {
    assertAmcPermission(principal, 'amc.visit.verify');
    const parsed = returnVisitSchema.parse(payload ?? {});

    const updated = await this.repo.withTransaction(async (tx) => {
      const visit = await this.repo.findVisitById(
        principal.companyId,
        visitId,
        tx,
        true,
      );
      if (!visit) throw new NotFoundError('AMC PM visit not found.');
      await assertAmcContractScope(
        this.repo,
        principal,
        visit.amcContractId,
        tx,
      );

      if (visit.status !== 'completed') {
        throw new ConflictError(
          `Only completed PM visits can be returned for rework (current status: ${visit.status}).`,
        );
      }
      if (
        parsed.expectedVersion !== undefined &&
        parsed.expectedVersion !== visit.rowVersion
      ) {
        throw new ConflictError('AMC visit was modified concurrently.');
      }

      const next = await this.repo.updateVisit(
        principal.companyId,
        visitId,
        {
          status: 'in_progress',
          rejectionRemarks: parsed.rejectionRemarks,
        },
        visit.rowVersion,
        tx,
      );
      if (!next) throw new ConflictError('Concurrent AMC visit update detected.');

      await this.repo.appendAuditEvent(
        {
          companyId: principal.companyId,
          actorUserId: principal.userId,
          action: 'amc.visit_returned',
          targetType: 'amc_visit',
          targetId: visit.id,
          requestId,
          metadata: {
            visitNumber: visit.visitNumber,
            rejectionRemarks: parsed.rejectionRemarks,
          },
        },
        tx,
      );

      const recipientId =
        visit.completedByUserId ?? visit.assignedTechnicianUserId;
      if (recipientId) {
        await this.repo.insertNotification(
          {
            companyId: principal.companyId,
            recipientUserId: recipientId,
            type: 'amc.visit_returned',
            severity: 'warning',
            title: `PM Visit Returned for Rework: ${visit.visitNumber}`,
            message: `Manager remarks: ${parsed.rejectionRemarks.slice(0, 180)}`,
            link: `/amc/contracts/${visit.amcContractId}?tab=visits`,
            targetType: 'amc_visit',
            targetId: visit.id,
            dedupKey: `amc-visit-returned:${visit.id}:${next.rowVersion}`,
          },
          tx,
        );
      }

      return next;
    });

    return this.sanitizeVisit(updated);
  }

  async cancelVisit(
    principal: AuthenticatedPrincipal,
    visitId: string,
    payload: unknown,
    requestId = 'amc-visit-cancel',
  ) {
    assertAmcPermission(principal, 'amc.contract.manage');
    const parsed = cancelVisitSchema.parse(payload ?? {});

    const updated = await this.repo.withTransaction(async (tx) => {
      const visit = await this.repo.findVisitById(
        principal.companyId,
        visitId,
        tx,
        true,
      );
      if (!visit) throw new NotFoundError('AMC PM visit not found.');
      await assertAmcContractScope(
        this.repo,
        principal,
        visit.amcContractId,
        tx,
      );

      if (visit.status !== 'scheduled' && visit.status !== 'in_progress') {
        throw new ConflictError(
          `Only scheduled or in-progress PM visits can be cancelled (current status: ${visit.status}).`,
        );
      }
      if (
        parsed.expectedVersion !== undefined &&
        parsed.expectedVersion !== visit.rowVersion
      ) {
        throw new ConflictError('AMC visit was modified concurrently.');
      }

      const next = await this.repo.updateVisit(
        principal.companyId,
        visitId,
        {
          status: 'cancelled',
          cancelledAt: new Date(),
          cancellationReason: parsed.reason,
        },
        visit.rowVersion,
        tx,
      );
      if (!next) throw new ConflictError('Concurrent AMC visit update detected.');

      await this.repo.appendAuditEvent(
        {
          companyId: principal.companyId,
          actorUserId: principal.userId,
          action: 'amc.visit_cancelled',
          targetType: 'amc_visit',
          targetId: visit.id,
          requestId,
          metadata: {
            visitNumber: visit.visitNumber,
            reason: parsed.reason,
          },
        },
        tx,
      );

      return next;
    });

    return this.sanitizeVisit(updated);
  }

  async assertCanCompleteVisit(principal: AuthenticatedPrincipal, visitId: string) {
    assertAmcPermission(principal, 'amc.visit.execute');
    const visit = await this.repo.findVisitById(principal.companyId, visitId);
    if (!visit) throw new NotFoundError('AMC PM visit not found.');
    await assertAmcContractScope(this.repo, principal, visit.amcContractId);
    if (visit.status === 'missed') {
      throw new AppError(
        'AMC_VISIT_MISSED_RESCHEDULE_REQUIRED',
        `PM visit ${visit.visitNumber} is marked missed. Reschedule it via Assign Visit before completing.`,
        409,
      );
    }
    if (visit.status !== 'scheduled' && visit.status !== 'in_progress') {
      throw new ConflictError(
        `AMC PM visit ${visit.visitNumber} cannot be completed from status ${visit.status}.`,
      );
    }
  }

  async completeVisit(
    principal: AuthenticatedPrincipal,
    visitId: string,
    payload: unknown,
    uploadedPhotos: UploadedAmcPhoto[] = [],
    requestId = 'amc-visit-complete',
  ) {
    assertAmcPermission(principal, 'amc.visit.execute');

    if (
      payload &&
      typeof payload === 'object' &&
      'checklistResults' in payload &&
      typeof (payload as { checklistResults?: unknown }).checklistResults ===
        'string'
    ) {
      const rawStr = (payload as { checklistResults: string }).checklistResults.trim();
      if (rawStr.length > 0) {
        try {
          JSON.parse(rawStr);
        } catch {
          throw new AppError(
            'INVALID_CHECKLIST_JSON',
            'checklistResults must be valid JSON.',
            422,
          );
        }
      }
    }

    const parsedResult = completeVisitSchema.safeParse(payload ?? {});
    if (!parsedResult.success) {
      const hasInvalidJson = parsedResult.error.issues.some((i) =>
        i.message.includes(INVALID_CHECKLIST_JSON_SENTINEL),
      );
      if (hasInvalidJson) {
        throw new AppError(
          'INVALID_CHECKLIST_JSON',
          'checklistResults must be valid JSON.',
          422,
        );
      }
      throw parsedResult.error;
    }
    const parsed = parsedResult.data;
    const trackedKeys = new Set(uploadedPhotos.map((p) => p.storageName));

    try {
      const updated = await this.repo.withTransaction(async (tx) => {
        const visit = await this.repo.findVisitById(
          principal.companyId,
          visitId,
          tx,
          true,
        );
        if (!visit) throw new NotFoundError('AMC PM visit not found.');
        await assertAmcContractScope(
          this.repo,
          principal,
          visit.amcContractId,
          tx,
        );

        if (visit.status === 'missed') {
          throw new AppError(
            'AMC_VISIT_MISSED_RESCHEDULE_REQUIRED',
            `PM visit ${visit.visitNumber} is marked missed. Reschedule it via Assign Visit before completing.`,
            409,
          );
        }
        if (visit.status !== 'scheduled' && visit.status !== 'in_progress') {
          throw new ConflictError(
            `AMC PM visit ${visit.visitNumber} cannot be completed from status ${visit.status}.`,
          );
        }
        if (
          parsed.expectedVersion !== undefined &&
          parsed.expectedVersion !== visit.rowVersion
        ) {
          throw new ConflictError('AMC visit was modified concurrently.');
        }

        const totalPhotos =
          (visit.photoStorageNamesJson ?? []).length + uploadedPhotos.length;
        const effectiveTemplateId =
          parsed.checklistTemplateId ?? visit.checklistTemplateId ?? null;
        let templateItems: TemplateItemDefinition[] | null = null;
        if (
          effectiveTemplateId &&
          typeof this.repo.findChecklistTemplateById === 'function'
        ) {
          const tpl = await this.repo.findChecklistTemplateById(
            principal.companyId,
            effectiveTemplateId,
            tx,
          );
          if (tpl && Array.isArray(tpl.items)) {
            templateItems = tpl.items as TemplateItemDefinition[];
          }
        }

        const normalizedResults = normalizeAndValidateChecklistResults(
          parsed.checklistResults,
          templateItems,
          totalPhotos,
        );
        const healthScorePct = computeHealthScorePct(normalizedResults);

        const contractDetail = await this.repo.findContractDetail(
          principal.companyId,
          visit.amcContractId,
          tx,
        );
        const relocatedPhotos: UploadedAmcPhoto[] = [];
        for (const p of uploadedPhotos) {
          const nextName = await relocateUploadedFileIfPresent(p.storageName, {
            entityName: contractDetail?.customerDisplayName || 'AMC',
            subfolder: 'amc',
          });
          trackedKeys.add(nextName);
          relocatedPhotos.push({ ...p, storageName: nextName });
        }

        const mergedPhotos = [
          ...(visit.photoStorageNamesJson ?? []),
          ...relocatedPhotos,
        ];
        const actualDate =
          parsed.actualVisitDate ?? getBusinessDayString(new Date());

        const next = await this.repo.updateVisit(
          principal.companyId,
          visitId,
          {
            actualVisitDate: actualDate,
            checklistTemplateId: effectiveTemplateId,
            checklistResultsJson: normalizedResults,
            healthScorePct,
            findingsSummary: parsed.findingsSummary,
            clientSignatoryName: parsed.clientSignatoryName,
            ...(parsed.clientSignatureDataUrl !== undefined
              ? { clientSignatureDataUrl: parsed.clientSignatureDataUrl }
              : {}),
            clientRemarks: parsed.clientRemarks ?? null,
            photoStorageNamesJson: mergedPhotos,
            assignedTechnicianUserId:
              visit.assignedTechnicianUserId ?? principal.userId,
            completedByUserId: principal.userId,
            completedAt: new Date(),
            status: 'completed',
          },
          visit.rowVersion,
          tx,
        );
        if (!next) {
          throw new ConflictError('Concurrent AMC visit update detected.');
        }

        await this.repo.appendAuditEvent(
          {
            companyId: principal.companyId,
            actorUserId: principal.userId,
            action: 'amc.visit_completed',
            targetType: 'amc_visit',
            targetId: visit.id,
            requestId,
            metadata: {
              visitNumber: visit.visitNumber,
              photoCount: mergedPhotos.length,
              checklistCount: normalizedResults.length,
              healthScorePct,
            },
          },
          tx,
        );

        return next;
      });

      return this.sanitizeVisit(updated);
    } catch (error) {
      await Promise.all(
        [...trackedKeys].map((key) => removePrivateFile(key).catch(() => {})),
      );
      throw error;
    }
  }

  async verifyVisit(
    principal: AuthenticatedPrincipal,
    visitId: string,
    payload: unknown = {},
    requestId = 'amc-visit-verify',
  ) {
    assertAmcPermission(principal, 'amc.visit.verify');
    const parsed = verifyVisitSchema.parse(payload ?? {});

    // Phase A: Lock visit FOR UPDATE, verify guards, transition to 'verified' FIRST
    // (blocks concurrent spare consumption/returns with 409 AMC_VISIT_LOCKED),
    // and capture the exact immutable snapshot for PDF rendering outside DB locks.
    const lockedCtx = await this.repo.withTransaction(async (tx) => {
      const locked = await this.repo.findVisitById(
        principal.companyId,
        visitId,
        tx,
        true,
      );
      if (!locked) throw new NotFoundError('AMC PM visit not found.');
      await assertAmcContractScope(
        this.repo,
        principal,
        locked.amcContractId,
        tx,
      );
      if (locked.status !== 'completed') {
        throw new ConflictError(
          `Only completed AMC PM visits can be verified (current status: ${locked.status}).`,
        );
      }
      if (
        parsed.expectedVersion !== undefined &&
        parsed.expectedVersion !== locked.rowVersion
      ) {
        throw new ConflictError('AMC visit was modified concurrently.');
      }

      const performerId =
        locked.completedByUserId ??
        locked.assignedTechnicianUserId ??
        principal.userId;
      const { administratorOverride } = assertNonSelfAmcAction(
        principal,
        performerId,
        'verify',
      );

      const snapshotCtx = await this.repo.findVisitForReport(
        principal.companyId,
        visitId,
        tx,
      );
      if (!snapshotCtx) throw new NotFoundError('AMC PM visit not found.');

      const verifiedAt = new Date();
      const transitioned = await this.repo.updateVisit(
        principal.companyId,
        visitId,
        {
          status: 'verified',
          verifiedByUserId: principal.userId,
          verifiedAt,
        },
        locked.rowVersion,
        tx,
      );
      if (!transitioned) {
        throw new ConflictError('Concurrent AMC visit update detected.');
      }

      const primaryContact =
        snapshotCtx.customerId &&
        typeof this.repo.findPrimaryCustomerContactEmail === 'function'
          ? await this.repo.findPrimaryCustomerContactEmail(
              principal.companyId,
              snapshotCtx.customerId,
              tx,
            )
          : null;

      return {
        snapshotCtx,
        transitionedVersion: transitioned.rowVersion ?? locked.rowVersion + 1,
        previousVersion: locked.rowVersion,
        verifiedAt,
        administratorOverride,
        primaryContact,
      };
    });

    const v = lockedCtx.snapshotCtx.visit;
    const checklistResults = v.checklistResultsJson ?? [];
    const healthScorePct =
      v.healthScorePct ?? computeHealthScorePct(checklistResults);

    let storageName: string | null = null;
    try {
      // Phase B: Render PDF outside DB lock from the exact locked snapshot
      const pdfBytes = await getPdfTemplates().amcReportPdf(
        {
          visitNumber: v.visitNumber,
          amcNumber: lockedCtx.snapshotCtx.amcNumber,
          contractType: lockedCtx.snapshotCtx.contractType,
          status: 'verified',
          scheduledDate: v.scheduledDate,
          actualVisitDate: v.actualVisitDate ?? v.scheduledDate,
          companyName: lockedCtx.snapshotCtx.companyName,
          customer: {
            displayName: lockedCtx.snapshotCtx.customerDisplayName,
            legalName: lockedCtx.snapshotCtx.customerLegalName,
            gstin: lockedCtx.snapshotCtx.customerGstin,
          },
          site: {
            name: lockedCtx.snapshotCtx.siteName,
            address: lockedCtx.snapshotCtx.siteAddress,
          },
          technicianName: lockedCtx.snapshotCtx.technicianName ?? principal.name,
          verifiedByName: principal.name,
          clientSignatoryName: v.clientSignatoryName,
          clientSignatureDataUrl: v.clientSignatureDataUrl ?? null,
          clientRemarks: v.clientRemarks,
          findingsSummary: v.findingsSummary,
          healthScorePct,
          checklistResults,
          sparesConsumed: lockedCtx.snapshotCtx.spares,
        },
        principal.companyId,
      );

      const resolved = await resolvePrivateDocumentPath({
        entityName: lockedCtx.snapshotCtx.customerDisplayName,
        subfolder: 'amc',
        generatedFilename: `${randomUUID()}.pdf`,
      });
      storageName = resolved.storageName;
      const checksumSha256 = createHash('sha256')
        .update(pdfBytes)
        .digest('hex');
      await writeFile(resolved.absolutePath, pdfBytes);

      // Phase C: Persist PDF path + checksum + audit + outbox email dispatch
      const finalized = await this.repo.withTransaction(async (tx) => {
        const next = await this.repo.updateVisit(
          principal.companyId,
          visitId,
          {
            status: 'verified',
            verifiedByUserId: principal.userId,
            verifiedAt: lockedCtx.verifiedAt,
            healthScorePct,
            reportPdfStorageName: storageName,
            reportPdfChecksumSha256: checksumSha256,
          },
          lockedCtx.transitionedVersion,
          tx,
        );
        if (!next) {
          throw new ConflictError('Concurrent AMC visit update detected.');
        }

        await this.repo.appendAuditEvent(
          {
            companyId: principal.companyId,
            actorUserId: principal.userId,
            action: 'amc.visit_verified',
            targetType: 'amc_visit',
            targetId: visitId,
            requestId,
            metadata: {
              visitNumber: v.visitNumber,
              administratorOverride: lockedCtx.administratorOverride,
              pdfChecksumSha256: checksumSha256,
              healthScorePct,
            },
          },
          tx,
        );

        if (lockedCtx.primaryContact?.email) {
          await this.repo.enqueueOutboxEvent(
            {
              companyId: principal.companyId,
              type: 'amc.visit_report_email',
              dedupKey: `amc-visit-report-email:${visitId}:${checksumSha256.slice(0, 12)}`,
              payload: {
                visitId,
                visitNumber: v.visitNumber,
                amcContractId: v.amcContractId,
                amcNumber: lockedCtx.snapshotCtx.amcNumber,
                customerName: lockedCtx.snapshotCtx.customerDisplayName,
                siteName: lockedCtx.snapshotCtx.siteName,
                recipientName: lockedCtx.primaryContact.name,
                recipientEmail: lockedCtx.primaryContact.email,
                pdfStorageName: storageName,
                pdfChecksumSha256: checksumSha256,
                actualVisitDate: v.actualVisitDate ?? v.scheduledDate,
                healthScorePct,
              },
            },
            tx,
          );
        }

        return next;
      });

      return this.sanitizeVisit(finalized);
    } catch (error) {
      if (storageName) {
        await removePrivateFile(storageName).catch(() => {});
      }
      // Compensate transition back to 'completed' so the user can retry cleanly
      await this.repo
        .withTransaction(async (tx) => {
          await this.repo.updateVisit(
            principal.companyId,
            visitId,
            {
              status: 'completed',
              verifiedByUserId: null,
              verifiedAt: null,
            },
            lockedCtx.transitionedVersion,
            tx,
          );
        })
        .catch(() => {});
      throw error;
    }
  }

  async getVisitPdfFile(principal: AuthenticatedPrincipal, visitId: string) {
    assertAmcPermission(principal, 'amc.visit.read');
    const visit = await this.repo.findVisitById(principal.companyId, visitId);
    if (!visit) throw new NotFoundError('AMC PM visit not found.');
    await assertAmcContractScope(this.repo, principal, visit.amcContractId);
    if (!visit.reportPdfStorageName) {
      throw new NotFoundError(
        'AMC service report PDF has not been generated yet (verify the visit first).',
      );
    }
    return {
      filePath: resolvePrivateFile(visit.reportPdfStorageName),
      filename: `${visit.visitNumber}.pdf`,
      mimeType: 'application/pdf',
    };
  }

  async getVisitPhotoFile(
    principal: AuthenticatedPrincipal,
    visitId: string,
    photoIndex: number,
  ) {
    assertAmcPermission(principal, 'amc.visit.read');
    const visit = await this.repo.findVisitById(principal.companyId, visitId);
    if (!visit) throw new NotFoundError('AMC PM visit not found.');
    await assertAmcContractScope(this.repo, principal, visit.amcContractId);
    const photo = visit.photoStorageNamesJson?.[photoIndex];
    if (!photo) throw new NotFoundError('Visit photo not found.');
    return {
      filePath: resolvePrivateFile(photo.storageName),
      filename: photo.originalName,
      mimeType: photo.mimeType,
    };
  }
}
