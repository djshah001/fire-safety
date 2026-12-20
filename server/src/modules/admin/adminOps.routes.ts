import path from 'node:path';
import type { RequestHandler, Router } from 'express';
import { AppError } from '../../core/errors/appError.js';
import { getRequestId } from '../../core/http/requestContext.js';
import { sendData } from '../../core/http/response.js';
import {
  createPrivateUpload,
  removePrivateFile,
  removeStagedFile,
  sendPrivateFile,
} from '../../infrastructure/storage/localFileStorage.js';
import {
  hasCompanyPermission,
  hasPermission,
  requireCsrf,
  requirePermission,
} from '../auth/auth.middleware.js';
import { getPrincipal } from '../auth/auth.types.js';
import {
  auditLogsQuerySchema,
  branchListQuerySchema,
  branchParamsSchema,
  brandingSlotParamsSchema,
  createBranchInputSchema,
  createHolidayInputSchema,
  deactivateUserInputSchema,
  holidayListQuerySchema,
  holidayParamsSchema,
  outboxJobParamsSchema,
  outboxJobsQuerySchema,
  overrideReportQuerySchema,
  seedDefaultHolidaysInputSchema,
  updateBranchInputSchema,
  updateCompanySettingsInputSchema,
  updateDocumentBrandingInputSchema,
  updateHolidayInputSchema,
} from './adminOps.schemas.js';
import {
  buildOverrideReportCsv,
  buildOverrideReportXlsx,
} from '../platform/overrideReport.js';
import { adminOpsService } from './adminOps.service.js';

const brandingUploaders = {
  full_letterhead: createPrivateUpload({ policy: 'companyFullLetterhead' }),
  full_footer: createPrivateUpload({ policy: 'companyFullFooter' }),
  brochure_page: createPrivateUpload({ policy: 'companyBrochurePage' }),
  logo: createPrivateUpload({ policy: 'companyLogo' }),
  signature: createPrivateUpload({ policy: 'companySignature' }),
  stamp: createPrivateUpload({ policy: 'companyStamp' }),
} as const;

type BrandingSlot = keyof typeof brandingUploaders;

function handleBrandingUpload(
  getSlot: (req: Parameters<RequestHandler>[0]) => BrandingSlot,
): RequestHandler {
  return (request, response, next) => {
    let slot: BrandingSlot;
    try {
      slot = getSlot(request);
    } catch (err) {
      next(err);
      return;
    }
    const mw = brandingUploaders[slot].any();
    mw(request, response, (err?: unknown) => {
      if (!err) {
        next();
        return;
      }
      if (
        err instanceof AppError &&
        ['UPLOAD_CONTENT_MISMATCH', 'UPLOAD_TYPE_NOT_ALLOWED', 'UPLOAD_FILE_TOO_LARGE'].includes(
          err.code,
        )
      ) {
        next(new AppError('INVALID_IMAGE_FILE', err.message, 422));
        return;
      }
      next(err);
    });
  };
}

function resolveUploadedSingleFile(request: Parameters<RequestHandler>[0]) {
  if (request.file) return request.file;
  if (Array.isArray(request.files) && request.files.length > 0) return request.files[0];
  return undefined;
}

function brandingMimeFromStorageName(storageName: string) {
  const ext = path.extname(storageName).toLowerCase();
  if (ext === '.webp') return 'image/webp';
  if (ext === '.png') return 'image/png';
  return 'image/jpeg';
}

export function registerAdminOpsRoutes(router: Router) {
  // Extended workload & permanent employee offboarding cascade
  router.get(
    '/employees/:id/workload-full',
    requirePermission('identity.users.manage'),
    async (request, response) => {
      const { id } = branchParamsSchema.parse(request.params);
      const principal = getPrincipal(request);
      const workload = await adminOpsService.inspectExtendedWorkload(principal.companyId, id);
      sendData(request, response, { workload });
    },
  );

  router.post(
    '/employees/:id/deactivate',
    requireCsrf,
    requirePermission('identity.users.manage'),
    async (request, response) => {
      const { id } = branchParamsSchema.parse(request.params);
      const input = deactivateUserInputSchema.parse(request.body);
      const result = await adminOpsService.deactivateEmployeeWithHandover(
        getPrincipal(request),
        id,
        input,
        getRequestId(request),
      );
      sendData(request, response, {
        user: {
          id: result.user.id,
          status: result.user.status,
          rowVersion: result.user.rowVersion,
        },
        reassignedCount: result.reassignedCount,
      });
    },
  );

  // Company Branches CRUD
  router.get('/branches', async (request, response) => {
    const principal = getPrincipal(request);
    if (
      !hasCompanyPermission(principal, 'system.access.all') &&
      !hasPermission(principal, 'configuration.manage') &&
      !hasPermission(principal, 'identity.users.read')
    ) {
      throw new AppError('FORBIDDEN', 'You do not have permission to view branches.', 403);
    }
    const { includeInactive } = branchListQuerySchema.parse(request.query);
    const items = await adminOpsService.listBranches(principal.companyId, includeInactive);
    sendData(request, response, { items });
  });

  router.post(
    '/branches',
    requireCsrf,
    requirePermission('configuration.manage'),
    async (request, response) => {
      const input = createBranchInputSchema.parse(request.body);
      const branch = await adminOpsService.createBranch(
        getPrincipal(request),
        input,
        getRequestId(request),
      );
      sendData(request, response, { branch }, 201);
    },
  );

  router.patch(
    '/branches/:id',
    requireCsrf,
    requirePermission('configuration.manage'),
    async (request, response) => {
      const { id } = branchParamsSchema.parse(request.params);
      const input = updateBranchInputSchema.parse(request.body);
      const branch = await adminOpsService.updateBranch(
        getPrincipal(request),
        id,
        input,
        getRequestId(request),
      );
      sendData(request, response, { branch });
    },
  );

  // Audit Logs Viewer
  router.get('/audit-logs', async (request, response) => {
    const principal = getPrincipal(request);
    if (
      !hasCompanyPermission(principal, 'system.access.all') &&
      !hasPermission(principal, 'identity.users.read') &&
      !hasPermission(principal, 'configuration.manage')
    ) {
      throw new AppError('FORBIDDEN', 'You do not have permission to view audit logs.', 403);
    }
    const query = auditLogsQuerySchema.parse(request.query);
    const data = await adminOpsService.listAuditLogs(principal.companyId, query);
    sendData(request, response, data);
  });

  router.get('/audit-logs/override-report', async (request, response) => {
    const principal = getPrincipal(request);
    const query = overrideReportQuerySchema.parse(request.query);
    const report = await adminOpsService.getMonthlyOverrideReport(principal, {
      month: query.month,
    });
    if (query.format === 'csv') {
      const csv = buildOverrideReportCsv(report);
      response.setHeader('Content-Type', 'text/csv; charset=utf-8');
      response.setHeader(
        'Content-Disposition',
        `attachment; filename="admin-override-report-${report.month}.csv"`,
      );
      response.status(200).send(csv);
      return;
    }
    if (query.format === 'xlsx') {
      const buffer = await buildOverrideReportXlsx(report);
      response.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );
      response.setHeader(
        'Content-Disposition',
        `attachment; filename="admin-override-report-${report.month}.xlsx"`,
      );
      response.status(200).send(buffer);
      return;
    }
    sendData(request, response, { report });
  });

  // Background Worker Outbox Jobs
  router.get(
    '/jobs',
    requirePermission('jobs.read'),
    async (request, response) => {
      const query = outboxJobsQuerySchema.parse(request.query);
      const data = await adminOpsService.listOutboxJobs(
        getPrincipal(request).companyId,
        query,
      );
      sendData(request, response, data);
    },
  );

  router.post(
    '/jobs/:jobId/retry',
    requireCsrf,
    requirePermission('jobs.read'),
    async (request, response) => {
      const { jobId } = outboxJobParamsSchema.parse(request.params);
      const job = await adminOpsService.retryOutboxJob(
        getPrincipal(request),
        jobId,
        getRequestId(request),
      );
      sendData(request, response, { job });
    },
  );

  // Company Commercial Profile & Production Mode Settings
  router.get(
    '/company-settings',
    requirePermission('configuration.manage'),
    async (request, response) => {
      const settings = await adminOpsService.getCompanyCommercialSettings(
        getPrincipal(request).companyId,
      );
      sendData(request, response, { settings });
    },
  );

  router.put(
    '/company-settings',
    requireCsrf,
    requirePermission('configuration.manage'),
    async (request, response) => {
      const input = updateCompanySettingsInputSchema.parse(request.body);
      const settings = await adminOpsService.updateCompanyCommercialSettings(
        getPrincipal(request),
        input,
        getRequestId(request),
      );
      sendData(request, response, { settings });
    },
  );

  router.post(
    '/company-settings/logo',
    requireCsrf,
    requirePermission('configuration.manage'),
    handleBrandingUpload(() => 'logo'),
    async (request, response) => {
      const uploaded = resolveUploadedSingleFile(request);
      if (!uploaded) {
        throw new AppError(
          'INVALID_IMAGE_FILE',
          'Upload a PNG, JPEG, or WebP company logo (max 5 MiB).',
          422,
        );
      }
      try {
        const settings = await adminOpsService.uploadCompanyLogo(
          getPrincipal(request),
          uploaded.filename,
          getRequestId(request),
        );
        sendData(request, response, { settings });
      } catch (err) {
        await removeStagedFile(uploaded.filename).catch(() => undefined);
        await removePrivateFile(uploaded.filename).catch(() => undefined);
        throw err;
      }
    },
  );

  router.get('/company-settings/logo', async (request, response) => {
    const settings = await adminOpsService.getCompanyCommercialSettings(
      getPrincipal(request).companyId,
    );
    if (!settings.logoStorageName) {
      response.status(404).end();
      return;
    }
    const ext = path.extname(settings.logoStorageName).toLowerCase();
    await sendPrivateFile(request, response, {
      storageName: settings.logoStorageName,
      mimeType: brandingMimeFromStorageName(settings.logoStorageName),
      originalName: `company-logo${ext || '.webp'}`,
      inline: true,
    });
  });

  router.get(
    '/company-settings/document-branding',
    requirePermission('configuration.manage'),
    async (request, response) => {
      const branding = await adminOpsService.getDocumentBrandingSettings(
        getPrincipal(request).companyId,
      );
      sendData(request, response, { branding });
    },
  );

  router.put(
    '/company-settings/document-branding',
    requireCsrf,
    requirePermission('configuration.manage'),
    async (request, response) => {
      const input = updateDocumentBrandingInputSchema.parse(request.body);
      const branding = await adminOpsService.updateDocumentBrandingSettings(
        getPrincipal(request),
        input,
        getRequestId(request),
      );
      sendData(request, response, { branding });
    },
  );

  router.post(
    '/company-settings/branding/:slot',
    requireCsrf,
    requirePermission('configuration.manage'),
    handleBrandingUpload((req) => brandingSlotParamsSchema.parse(req.params).slot),
    async (request, response) => {
      const { slot } = brandingSlotParamsSchema.parse(request.params);
      const uploaded = resolveUploadedSingleFile(request);
      if (!uploaded) {
        throw new AppError(
          'INVALID_IMAGE_FILE',
          'Upload a PNG, JPEG, or WebP branding image (max 5 MiB).',
          422,
        );
      }
      try {
        const result = await adminOpsService.uploadCompanyBrandingImage(
          getPrincipal(request),
          slot,
          uploaded.filename,
          getRequestId(request),
        );
        sendData(request, response, result);
      } catch (err) {
        await removeStagedFile(uploaded.filename).catch(() => undefined);
        await removePrivateFile(uploaded.filename).catch(() => undefined);
        throw err;
      }
    },
  );

  router.get('/company-settings/branding/:slot', async (request, response) => {
    const { slot } = brandingSlotParamsSchema.parse(request.params);
    const settings = await adminOpsService.getCompanyCommercialSettings(
      getPrincipal(request).companyId,
    );
    const slotColumnMap: Record<BrandingSlot, string | null> = {
      full_letterhead: settings.fullLetterheadStorageName,
      full_footer: settings.fullFooterStorageName,
      brochure_page: settings.brochureStorageName,
      logo: settings.logoStorageName,
      signature: settings.signatureStorageName,
      stamp: settings.stampStorageName,
    };
    const storageName = slotColumnMap[slot];
    if (!storageName) {
      response.status(404).end();
      return;
    }
    const ext = path.extname(storageName).toLowerCase();
    await sendPrivateFile(request, response, {
      storageName,
      mimeType: brandingMimeFromStorageName(storageName),
      originalName: `company-${slot}${ext || '.webp'}`,
      inline: true,
    });
  });

  router.delete(
    '/company-settings/branding/:slot',
    requireCsrf,
    requirePermission('configuration.manage'),
    async (request, response) => {
      const { slot } = brandingSlotParamsSchema.parse(request.params);
      const branding = await adminOpsService.removeCompanyBrandingImage(
        getPrincipal(request),
        slot,
        getRequestId(request),
      );
      sendData(request, response, { branding });
    },
  );

  // Company Holiday Calendar CRUD
  router.get(
    '/holidays',
    requirePermission('configuration.manage'),
    async (request, response) => {
      const query = holidayListQuerySchema.parse(request.query);
      const data = await adminOpsService.listHolidays(getPrincipal(request).companyId, query);
      sendData(request, response, data);
    },
  );

  router.post(
    '/holidays',
    requireCsrf,
    requirePermission('configuration.manage'),
    async (request, response) => {
      const input = createHolidayInputSchema.parse(request.body);
      const holiday = await adminOpsService.createHoliday(
        getPrincipal(request),
        input,
        getRequestId(request),
      );
      sendData(request, response, { holiday }, 201);
    },
  );

  router.post(
    '/holidays/seed-defaults',
    requireCsrf,
    requirePermission('configuration.manage'),
    async (request, response) => {
      const input = seedDefaultHolidaysInputSchema.parse(request.body);
      const result = await adminOpsService.seedDefaultHolidays(
        getPrincipal(request),
        input.year,
        getRequestId(request),
      );
      sendData(request, response, result);
    },
  );

  router.patch(
    '/holidays/:id',
    requireCsrf,
    requirePermission('configuration.manage'),
    async (request, response) => {
      const { id } = holidayParamsSchema.parse(request.params);
      const input = updateHolidayInputSchema.parse(request.body);
      const holiday = await adminOpsService.updateHoliday(
        getPrincipal(request),
        id,
        input,
        getRequestId(request),
      );
      sendData(request, response, { holiday });
    },
  );
}
