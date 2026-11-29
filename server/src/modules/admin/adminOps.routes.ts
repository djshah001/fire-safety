import type { Router } from 'express';
import { AppError } from '../../core/errors/appError.js';
import { getRequestId } from '../../core/http/requestContext.js';
import { sendData } from '../../core/http/response.js';
import {
  createPrivateUpload,
  removePrivateFile,
  resolvePrivateFile,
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
  deactivateUserInputSchema,
  outboxJobParamsSchema,
  outboxJobsQuerySchema,
  updateBranchInputSchema,
  updateCompanySettingsInputSchema,
} from './adminOps.schemas.js';
import { adminOpsService } from './adminOps.service.js';

const logoUpload = createPrivateUpload({
  allowedMimeTypes: new Set(['image/png', 'image/jpeg']),
  maxFileBytes: 256 * 1_024,
  maxFiles: 1,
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

  router.get('/company-settings/logo', async (request, response, next) => {
    const settings = await adminOpsService.getCompanyCommercialSettings(
      getPrincipal(request).companyId,
    );
    if (!settings.logoStorageName) {
      response.status(404).end();
      return;
    }
    response.sendFile(
      resolvePrivateFile(settings.logoStorageName),
      { dotfiles: 'allow' },
      (err) => {
        if (err && !response.headersSent) next(err);
      },
    );
  });
}
