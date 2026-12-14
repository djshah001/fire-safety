import { Router, type RequestHandler } from 'express';
import { ForbiddenError } from '../../core/errors/appError.js';
import { createPrivateUpload } from '../../infrastructure/storage/localFileStorage.js';
import {
  hasPermission,
  requireAuthentication,
  requireCsrf,
  requirePermission,
} from '../auth/auth.middleware.js';
import { getPrincipal } from '../auth/auth.types.js';
import { hrController } from './hr.controller.js';
import { registerAttendanceRoutes } from './attendance.routes.js';
import { registerLeaveRoutes } from './leave.routes.js';
import { registerPayrollRoutes } from './payroll.routes.js';
import { hrEntityIdParamsSchema } from './hr.schemas.js';
import { hrService } from './hr.service.js';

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

const requireAuthenticatedActiveUser: RequestHandler = (request, _response, next) => {
  const principal = getPrincipal(request);
  if (principal.mustChangePassword) {
    next(new ForbiddenError('Change the temporary password before using this feature.'));
    return;
  }
  next();
};

const kycDocumentUpload = createPrivateUpload({
  policy: 'hr_kyc',
  preValidate: async (request) => {
    const { id } = hrEntityIdParamsSchema.parse(request.params);
    await hrService.assertDocumentTargetExists(getPrincipal(request), id);
  },
});

export function createHrRouter() {
  const router = Router();
  router.use(requireAuthentication);

  // Self-service profile
  router.get('/me', requireAuthenticatedActiveUser, hrController.getMe);

  // Masters & lookups
  router.get(
    '/masters/lookups',
    requireAnyPermission('hr.employee.read', 'hr.master.manage'),
    hrController.getLookups,
  );

  router.get(
    '/masters/departments',
    requireAnyPermission('hr.employee.read', 'hr.master.manage'),
    hrController.listDepartments,
  );
  router.post(
    '/masters/departments',
    requireCsrf,
    requirePermission('hr.master.manage'),
    hrController.createDepartment,
  );
  router.patch(
    '/masters/departments/:id',
    requireCsrf,
    requirePermission('hr.master.manage'),
    hrController.updateDepartment,
  );
  router.post(
    '/masters/departments/:id/toggle-active',
    requireCsrf,
    requirePermission('hr.master.manage'),
    hrController.toggleDepartmentActive,
  );

  router.get(
    '/masters/designations',
    requireAnyPermission('hr.employee.read', 'hr.master.manage'),
    hrController.listDesignations,
  );
  router.post(
    '/masters/designations',
    requireCsrf,
    requirePermission('hr.master.manage'),
    hrController.createDesignation,
  );
  router.patch(
    '/masters/designations/:id',
    requireCsrf,
    requirePermission('hr.master.manage'),
    hrController.updateDesignation,
  );
  router.post(
    '/masters/designations/:id/toggle-active',
    requireCsrf,
    requirePermission('hr.master.manage'),
    hrController.toggleDesignationActive,
  );

  router.get(
    '/masters/shifts',
    requireAnyPermission('hr.employee.read', 'hr.master.manage'),
    hrController.listShifts,
  );
  router.post(
    '/masters/shifts',
    requireCsrf,
    requirePermission('hr.master.manage'),
    hrController.createShift,
  );
  router.patch(
    '/masters/shifts/:id',
    requireCsrf,
    requirePermission('hr.master.manage'),
    hrController.updateShift,
  );
  router.post(
    '/masters/shifts/:id/toggle-active',
    requireCsrf,
    requirePermission('hr.master.manage'),
    hrController.toggleShiftActive,
  );

  // Employees
  router.get('/employees', requirePermission('hr.employee.read'), hrController.listEmployees);
  router.get(
    '/employees/linkable-users',
    requirePermission('hr.employee.manage'),
    hrController.listLinkableUsers,
  );
  router.get('/employees/:id', requirePermission('hr.employee.read'), hrController.getEmployee);
  router.post(
    '/employees',
    requireCsrf,
    requirePermission('hr.employee.manage'),
    hrController.createEmployee,
  );
  router.patch(
    '/employees/:id',
    requireCsrf,
    requirePermission('hr.employee.manage'),
    hrController.updateEmployee,
  );
  router.post(
    '/employees/:id/bank/verify',
    requireCsrf,
    requirePermission('hr.employee.bank.verify'),
    hrController.verifyEmployeeBank,
  );

  // Private KYC Document Vault
  router.get(
    '/employees/:id/documents',
    requirePermission('hr.document.read'),
    hrController.listEmployeeDocuments,
  );
  router.post(
    '/employees/:id/documents',
    requireCsrf,
    requirePermission('hr.document.manage'),
    kycDocumentUpload.single('file'),
    hrController.uploadEmployeeDocument,
  );
  router.get(
    '/employees/:id/documents/:documentId/download',
    requirePermission('hr.document.read'),
    hrController.downloadEmployeeDocument,
  );
  router.post(
    '/employees/:id/documents/:documentId/archive',
    requireCsrf,
    requirePermission('hr.document.manage'),
    hrController.archiveEmployeeDocument,
  );

  // HR-2 Attendance Management
  registerAttendanceRoutes(router);

  // HR-3 Leave Management
  registerLeaveRoutes(router);

  // HR-4 Payroll, Salary Structures & Advances
  registerPayrollRoutes(router);

  return router;
}
