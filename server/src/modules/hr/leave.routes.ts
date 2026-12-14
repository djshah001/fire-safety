import type { RequestHandler, Router } from 'express';
import { z } from 'zod';
import { ForbiddenError } from '../../core/errors/appError.js';
import { createPrivateUpload } from '../../infrastructure/storage/localFileStorage.js';
import { hasPermission, requireCsrf, requirePermission } from '../auth/auth.middleware.js';
import { getPrincipal } from '../auth/auth.types.js';
import { leaveController } from './leave.controller.js';
import { leaveRequestIdParamsSchema } from './leave.schemas.js';
import { leaveService } from './leave.service.js';

function requireAnyPermission(...permissionCodes: string[]): RequestHandler {
  return (request, _response, next) => {
    const principal = getPrincipal(request);
    if (principal.mustChangePassword) {
      next(new ForbiddenError('Change the temporary password before using this feature.'));
      return;
    }
    if (!permissionCodes.some((code) => hasPermission(principal, code))) {
      next(new ForbiddenError());
      return;
    }
    next();
  };
}

const createLeavePreSchema = z.object({
  employeeId: z.string().uuid().optional(),
});

const createLeaveAttachmentUpload = createPrivateUpload({
  policy: 'hr_leave_attachment',
  preValidate: async (request) => {
    const rawEmpId =
      request.query.employeeId ?? (request.body as Record<string, unknown> | undefined)?.employeeId;
    const parsed = createLeavePreSchema.parse({
      employeeId: typeof rawEmpId === 'string' && rawEmpId.trim() ? rawEmpId.trim() : undefined,
    });
    await leaveService.assertCanCreateLeaveRequestPreValidation(
      getPrincipal(request),
      parsed.employeeId,
    );
  },
});

const uploadLeaveAttachment = createPrivateUpload({
  policy: 'hr_leave_attachment',
  preValidate: async (request) => {
    const { id } = leaveRequestIdParamsSchema.parse(request.params);
    await leaveService.assertAttachmentTargetValid(getPrincipal(request), id);
  },
});

export function registerLeaveRoutes(router: Router) {
  // Leave Policies
  router.get(
    '/leaves/types',
    requireAnyPermission(
      'hr.leave.self.read',
      'hr.leave.team.read',
      'hr.leave.read',
      'hr.leave.manage',
    ),
    leaveController.listLeaveTypes,
  );
  router.post(
    '/leaves/types',
    requireCsrf,
    requirePermission('hr.leave.manage'),
    leaveController.createLeaveType,
  );
  router.patch(
    '/leaves/types/:id',
    requireCsrf,
    requirePermission('hr.leave.manage'),
    leaveController.updateLeaveType,
  );
  router.post(
    '/leaves/types/:id/toggle-active',
    requireCsrf,
    requirePermission('hr.leave.manage'),
    leaveController.toggleLeaveTypeActive,
  );

  // Balances & Ledger
  router.get(
    '/leaves/balances/me',
    requirePermission('hr.leave.self.read'),
    leaveController.getMyBalances,
  );
  router.get(
    '/leaves/balances',
    requireAnyPermission('hr.leave.team.read', 'hr.leave.read', 'hr.leave.manage'),
    leaveController.listBalances,
  );
  router.get(
    '/leaves/balances/:balanceId/ledger',
    requireAnyPermission(
      'hr.leave.self.read',
      'hr.leave.team.read',
      'hr.leave.read',
      'hr.leave.manage',
    ),
    leaveController.getBalanceLedger,
  );
  router.post(
    '/leaves/balances/initialize-year',
    requireCsrf,
    requirePermission('hr.leave.manage'),
    leaveController.initializeYear,
  );
  router.post(
    '/leaves/balances/carry-forward',
    requireCsrf,
    requirePermission('hr.leave.manage'),
    leaveController.carryForward,
  );
  router.post(
    '/leaves/balances/adjust',
    requireCsrf,
    requirePermission('hr.leave.manage'),
    leaveController.adjustBalance,
  );

  // Leave Requests, Preview, Attachments & Calendar
  router.post(
    '/leaves/requests/preview',
    requireCsrf,
    requireAnyPermission('hr.leave.self.apply', 'hr.leave.manage'),
    leaveController.previewRequest,
  );
  router.get(
    '/leaves/requests',
    requireAnyPermission(
      'hr.leave.self.read',
      'hr.leave.team.read',
      'hr.leave.approve',
      'hr.leave.read',
      'hr.leave.manage',
    ),
    leaveController.listRequests,
  );
  router.post(
    '/leaves/requests',
    requireCsrf,
    requireAnyPermission('hr.leave.self.apply', 'hr.leave.manage'),
    createLeaveAttachmentUpload.single('file'),
    leaveController.createRequest,
  );
  router.post(
    '/leaves/requests/:id/attachment',
    requireCsrf,
    requireAnyPermission('hr.leave.self.apply', 'hr.leave.manage'),
    uploadLeaveAttachment.single('file'),
    leaveController.uploadRequestAttachment,
  );
  router.get(
    '/leaves/requests/:id/attachment',
    requireAnyPermission('hr.leave.self.read', 'hr.leave.self.apply', 'hr.leave.manage'),
    leaveController.downloadRequestAttachment,
  );
  router.post(
    '/leaves/requests/:id/decide',
    requireCsrf,
    requireAnyPermission('hr.leave.approve', 'hr.leave.manage'),
    leaveController.decideRequest,
  );
  router.post(
    '/leaves/requests/:id/cancel',
    requireCsrf,
    requireAnyPermission('hr.leave.self.apply', 'hr.leave.manage'),
    leaveController.cancelRequest,
  );
  router.post(
    '/leaves/requests/:id/revoke',
    requireCsrf,
    requireAnyPermission('hr.leave.approve', 'hr.leave.manage'),
    leaveController.revokeRequest,
  );
  router.get(
    '/leaves/calendar',
    requireAnyPermission('hr.leave.team.read', 'hr.leave.read', 'hr.leave.manage'),
    leaveController.getCalendar,
  );
}
