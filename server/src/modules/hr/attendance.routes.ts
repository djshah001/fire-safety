import type { RequestHandler, Router } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { ForbiddenError } from '../../core/errors/appError.js';
import { createPrivateUpload } from '../../infrastructure/storage/localFileStorage.js';
import {
  hasPermission,
  requireCsrf,
  requirePermission,
} from '../auth/auth.middleware.js';
import { getPrincipal } from '../auth/auth.types.js';
import { attendanceController } from './attendance.controller.js';
import { attendanceService } from './attendance.service.js';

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

const preValidateContextSchema = z.object({
  projectId: z.string().uuid().optional(),
  amcVisitId: z.string().uuid().optional(),
});

const fieldPunchPhotoUpload = createPrivateUpload({
  policy: 'hr_attendance_photo',
  preValidate: async (request) => {
    const rawProjectId = request.query.projectId ?? (request.body as Record<string, unknown> | undefined)?.projectId;
    const rawAmcVisitId = request.query.amcVisitId ?? (request.body as Record<string, unknown> | undefined)?.amcVisitId;
    const parsed = preValidateContextSchema.parse({
      projectId: typeof rawProjectId === 'string' && rawProjectId.trim() ? rawProjectId.trim() : undefined,
      amcVisitId: typeof rawAmcVisitId === 'string' && rawAmcVisitId.trim() ? rawAmcVisitId.trim() : undefined,
    });
    await attendanceService.assertFieldPunchPreValidation(
      getPrincipal(request),
      parsed.projectId,
      parsed.amcVisitId,
    );
  },
});

const fieldPunchRateLimiter = rateLimit({
  windowMs: 60_000,
  limit: 20,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (request) => {
    const maybePrincipal = (request as { principal?: { userId?: string } }).principal;
    if (maybePrincipal?.userId) return `hr-punch:${maybePrincipal.userId}`;
    return ipKeyGenerator(request.ip ?? '127.0.0.1');
  },
});

export function registerAttendanceRoutes(router: Router) {
  router.get(
    '/attendance/me/today',
    requirePermission('hr.attendance.self.read'),
    attendanceController.getMeToday,
  );
  router.get(
    '/attendance/me/monthly',
    requirePermission('hr.attendance.self.read'),
    attendanceController.getMeMonthly,
  );
  router.post(
    '/attendance/field-punch',
    requireCsrf,
    requirePermission('hr.attendance.self.punch'),
    fieldPunchRateLimiter,
    fieldPunchPhotoUpload.single('file'),
    attendanceController.fieldPunch,
  );
  router.post(
    '/attendance/punches/manual',
    requireCsrf,
    requirePermission('hr.attendance.manage'),
    attendanceController.recordManualPunch,
  );
  router.get(
    '/attendance/punches/:punchId/photo',
    requireAnyPermission('hr.attendance.self.read', 'hr.attendance.team.read', 'hr.attendance.read'),
    attendanceController.downloadPunchPhoto,
  );
  router.get(
    '/attendance/muster',
    requireAnyPermission('hr.attendance.read', 'hr.attendance.team.read'),
    attendanceController.getMuster,
  );
  router.get(
    '/attendance/employees/:employeeId/day/:date',
    requireAnyPermission('hr.attendance.self.read', 'hr.attendance.team.read', 'hr.attendance.read'),
    attendanceController.getEmployeeDayDetail,
  );
  router.put(
    '/attendance/employees/:employeeId/day/:date/override',
    requireCsrf,
    requirePermission('hr.attendance.manage'),
    attendanceController.overrideEmployeeDay,
  );
  router.post(
    '/attendance/recalculate',
    requireCsrf,
    requirePermission('hr.attendance.manage'),
    attendanceController.recalculateMonth,
  );
  router.get(
    '/attendance/month-locks',
    requireAnyPermission(
      'hr.attendance.self.read',
      'hr.attendance.team.read',
      'hr.attendance.read',
      'hr.attendance.lock',
      'hr.attendance.unlock',
    ),
    attendanceController.listMonthLocks,
  );
  router.post(
    '/attendance/month-locks/lock',
    requireCsrf,
    requirePermission('hr.attendance.lock'),
    attendanceController.lockMonth,
  );
  router.post(
    '/attendance/month-locks/unlock',
    requireCsrf,
    requirePermission('hr.attendance.unlock'),
    attendanceController.unlockMonth,
  );

  // Regularizations
  router.get(
    '/attendance/regularizations',
    requireAnyPermission(
      'hr.attendance.self.read',
      'hr.attendance.team.read',
      'hr.attendance.read',
      'hr.attendance.approve',
      'hr.attendance.manage',
    ),
    attendanceController.listRegularizations,
  );
  router.post(
    '/attendance/regularizations',
    requireCsrf,
    requireAnyPermission('hr.attendance.self.regularize', 'hr.attendance.manage'),
    attendanceController.createRegularization,
  );
  router.post(
    '/attendance/regularizations/:id/decide',
    requireCsrf,
    requireAnyPermission('hr.attendance.approve', 'hr.attendance.manage'),
    attendanceController.decideRegularization,
  );
  router.post(
    '/attendance/regularizations/:id/cancel',
    requireCsrf,
    requireAnyPermission('hr.attendance.self.regularize', 'hr.attendance.manage'),
    attendanceController.cancelRegularization,
  );
}
