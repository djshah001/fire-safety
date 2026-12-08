import { createHash, randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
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
import type { AuthenticatedPrincipal } from '../auth/auth.types.js';
import { getBusinessDayString } from '../platform/platform.businessDays.js';
import { AmcRepository } from './amc.repository.js';
import {
  assignVisitSchema,
  completeVisitSchema,
  listVisitsQuerySchema,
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

      const next = await this.repo.updateVisit(
        principal.companyId,
        visitId,
        {
          assignedTechnicianUserId: parsed.assignedTechnicianUserId,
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
          action: 'amc.visit_assigned',
          targetType: 'amc_visit',
          targetId: visit.id,
          requestId,
          metadata: {
            visitNumber: visit.visitNumber,
            technicianUserId: parsed.assignedTechnicianUserId,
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
    if (
      visit.status !== 'scheduled' &&
      visit.status !== 'in_progress' &&
      visit.status !== 'missed'
    ) {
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
    const parsed = completeVisitSchema.parse(payload ?? {});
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

        if (
          visit.status !== 'scheduled' &&
          visit.status !== 'in_progress' &&
          visit.status !== 'missed'
        ) {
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
            checklistTemplateId:
              parsed.checklistTemplateId ?? visit.checklistTemplateId,
            checklistResultsJson: parsed.checklistResults,
            findingsSummary: parsed.findingsSummary,
            clientSignatoryName: parsed.clientSignatoryName,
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
              checklistCount: parsed.checklistResults.length,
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

    const v = reportCtx.visit;
    if (v.status !== 'completed') {
      throw new ConflictError(
        `Only completed AMC PM visits can be verified (current status: ${v.status}).`,
      );
    }
    if (
      parsed.expectedVersion !== undefined &&
      parsed.expectedVersion !== v.rowVersion
    ) {
      throw new ConflictError('AMC visit was modified concurrently.');
    }

    const performerId =
      v.completedByUserId ?? v.assignedTechnicianUserId ?? principal.userId;
    const { administratorOverride } = assertNonSelfAmcAction(
      principal,
      performerId,
      'verify',
    );

    const pdfBytes = await getPdfTemplates().amcReportPdf({
      visitNumber: v.visitNumber,
      amcNumber: reportCtx.amcNumber,
      contractType: reportCtx.contractType,
      status: 'verified',
      scheduledDate: v.scheduledDate,
      actualVisitDate: v.actualVisitDate ?? v.scheduledDate,
      companyName: reportCtx.companyName,
      customer: {
        displayName: reportCtx.customerDisplayName,
        legalName: reportCtx.customerLegalName,
        gstin: reportCtx.customerGstin,
      },
      site: {
        name: reportCtx.siteName,
        address: reportCtx.siteAddress,
      },
      technicianName: reportCtx.technicianName ?? principal.name,
      verifiedByName: principal.name,
      clientSignatoryName: v.clientSignatoryName,
      clientRemarks: v.clientRemarks,
      findingsSummary: v.findingsSummary,
      checklistResults: v.checklistResultsJson ?? [],
      sparesConsumed: reportCtx.spares,
    }, principal.companyId);

    const { storageName, absolutePath } = await resolvePrivateDocumentPath({
      entityName: reportCtx.customerDisplayName,
      subfolder: 'amc',
      generatedFilename: `${randomUUID()}.pdf`,
    });
    const checksumSha256 = createHash('sha256').update(pdfBytes).digest('hex');
    await writeFile(absolutePath, pdfBytes);

    try {
      const updated = await this.repo.withTransaction(async (tx) => {
        const locked = await this.repo.findVisitById(
          principal.companyId,
          visitId,
          tx,
          true,
        );
        if (!locked) throw new NotFoundError('AMC PM visit not found.');
        if (locked.status !== 'completed') {
          throw new ConflictError('Visit status changed before verification.');
        }

        const next = await this.repo.updateVisit(
          principal.companyId,
          visitId,
          {
            status: 'verified',
            verifiedByUserId: principal.userId,
            verifiedAt: new Date(),
            reportPdfStorageName: storageName,
            reportPdfChecksumSha256: checksumSha256,
          },
          locked.rowVersion,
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
              visitNumber: locked.visitNumber,
              administratorOverride,
              pdfChecksumSha256: checksumSha256,
            },
          },
          tx,
        );

        return next;
      });

      return this.sanitizeVisit(updated);
    } catch (error) {
      await removePrivateFile(storageName).catch(() => {});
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
