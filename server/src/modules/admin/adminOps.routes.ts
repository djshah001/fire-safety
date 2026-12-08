import path from 'node:path';
import type { Router } from 'express';
import { AppError } from '../../core/errors/appError.js';
import { getRequestId } from '../../core/http/requestContext.js';
import { sendData } from '../../core/http/response.js';
import {
  createPrivateUpload,
  removePrivateFile,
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
  updateHolidayInputSchema,
} from './adminOps.schemas.js';
import {
  buildOverrideReportCsv,
  buildOverrideReportXlsx,
} from '../platform/overrideReport.js';
import { adminOpsService } from './adminOps.service.js';

const logoUpload = createPrivateUpload({
  policy: 'companyLogo',
});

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
    logoUpload.single('logo'),
    async (request, response) => {
      if (!request.file) {
        throw new AppError('VALIDATION_ERROR', 'Upload a PNG or JPEG company logo (max 256 KiB).', 422);
      }
      try {
        const settings = await adminOpsService.uploadCompanyLogo(
          getPrincipal(request),
          request.file.filename,
          getRequestId(request),
        );
        sendData(request, response, { settings });
      } catch (err) {
        await removePrivateFile(request.file.filename);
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
    const mimeType = ext === '.png' ? 'image/png' : 'image/jpeg';
    await sendPrivateFile(request, response, {
      storageName: settings.logoStorageName,
      mimeType,
      originalName: `company-logo${ext || '.png'}`,
      inline: true,
    });
  });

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
