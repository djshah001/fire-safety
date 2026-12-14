import type { RequestHandler, Router } from 'express';
import { ForbiddenError } from '../../core/errors/appError.js';
import { hasPermission, requireCsrf, requirePermission } from '../auth/auth.middleware.js';
import { getPrincipal } from '../auth/auth.types.js';
import { payrollController } from './payroll.controller.js';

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

export function registerPayrollRoutes(router: Router) {
  // Statutory Config & PT Slabs
  router.get(
    '/payroll/statutory-config',
    requireAnyPermission('hr.payroll.read', 'hr.payroll.prepare'),
    payrollController.getStatutoryConfig,
  );
  router.put(
    '/payroll/statutory-config',
    requireCsrf,
    requirePermission('hr.payroll.prepare'),
    payrollController.updateStatutoryConfig,
  );
  router.put(
    '/payroll/pt-slabs',
    requireCsrf,
    requirePermission('hr.payroll.prepare'),
    payrollController.updatePtSlabs,
  );

  // Salary Structures
  router.get(
    '/payroll/salary-structures',
    requireAnyPermission('hr.payroll.read', 'hr.payroll.prepare'),
    payrollController.listSalaryStructures,
  );
  router.post(
    '/payroll/salary-structures',
    requireCsrf,
    requirePermission('hr.payroll.prepare'),
    payrollController.createSalaryStructure,
  );
  router.patch(
    '/payroll/salary-structures/:id',
    requireCsrf,
    requirePermission('hr.payroll.prepare'),
    payrollController.updateSalaryStructure,
  );
  router.post(
    '/payroll/salary-structures/:id/deactivate',
    requireCsrf,
    requirePermission('hr.payroll.prepare'),
    payrollController.deactivateSalaryStructure,
  );

  // Employee Advances & Append-Only Ledger
  router.get(
    '/advances/me',
    requirePermission('hr.payslip.self.read'),
    payrollController.listMyAdvances,
  );
  router.get(
    '/advances',
    requireAnyPermission(
      'hr.payroll.read',
      'hr.payroll.prepare',
      'hr.advance.manage',
      'hr.advance.approve',
    ),
    payrollController.listAdvances,
  );
  router.get(
    '/advances/:id/ledger',
    requireAnyPermission(
      'hr.payslip.self.read',
      'hr.payroll.read',
      'hr.payroll.prepare',
      'hr.advance.manage',
      'hr.advance.approve',
    ),
    payrollController.getAdvanceLedger,
  );
  router.post(
    '/advances',
    requireCsrf,
    requirePermission('hr.advance.manage'),
    payrollController.createAdvance,
  );
  router.post(
    '/advances/:id/decide',
    requireCsrf,
    requirePermission('hr.advance.approve'),
    payrollController.decideAdvance,
  );
  router.post(
    '/advances/:id/cancel',
    requireCsrf,
    requirePermission('hr.advance.manage'),
    payrollController.cancelAdvance,
  );
  router.post(
    '/advances/:id/repay',
    requireCsrf,
    requirePermission('hr.advance.manage'),
    payrollController.repayAdvance,
  );
  router.post(
    '/advances/:id/waive',
    requireCsrf,
    requirePermission('hr.advance.approve'),
    payrollController.waiveAdvance,
  );

  // Payroll Runs
  router.get(
    '/payroll/runs',
    requireAnyPermission('hr.payroll.read', 'hr.payroll.prepare'),
    payrollController.listPayrollRuns,
  );
  router.get(
    '/payroll/runs/:id',
    requireAnyPermission('hr.payroll.read', 'hr.payroll.prepare'),
    payrollController.getPayrollRun,
  );
  router.post(
    '/payroll/runs/generate',
    requireCsrf,
    requirePermission('hr.payroll.prepare'),
    payrollController.generatePayrollRun,
  );
  router.post(
    '/payroll/runs/:id/recalculate',
    requireCsrf,
    requirePermission('hr.payroll.prepare'),
    payrollController.recalculatePayrollRun,
  );
  router.patch(
    '/payroll/runs/:id/lines/:lineId',
    requireCsrf,
    requirePermission('hr.payroll.prepare'),
    payrollController.updatePayrollLine,
  );
  router.post(
    '/payroll/runs/:id/lines/:lineId/adjustments',
    requireCsrf,
    requirePermission('hr.payroll.prepare'),
    payrollController.addPayrollAdjustment,
  );
  router.delete(
    '/payroll/runs/:id/lines/:lineId/adjustments/:adjId',
    requireCsrf,
    requirePermission('hr.payroll.prepare'),
    payrollController.deletePayrollAdjustment,
  );
  router.post(
    '/payroll/runs/:id/submit',
    requireCsrf,
    requirePermission('hr.payroll.prepare'),
    payrollController.submitPayrollRun,
  );
  router.post(
    '/payroll/runs/:id/decide',
    requireCsrf,
    requirePermission('hr.payroll.approve'),
    payrollController.decidePayrollRun,
  );
  router.post(
    '/payroll/runs/:id/cancel',
    requireCsrf,
    requirePermission('hr.payroll.prepare'),
    payrollController.cancelPayrollRun,
  );
  router.post(
    '/payroll/runs/:id/mark-paid',
    requireCsrf,
    requirePermission('hr.payroll.mark_paid'),
    payrollController.markPayrollPaid,
  );
  router.get(
    '/payroll/runs/:id/export/neft',
    requirePermission('hr.payroll.payout.export'),
    payrollController.exportNeftPayout,
  );
  router.post(
    '/payroll/runs/:id/export/tally',
    requireCsrf,
    requirePermission('hr.payroll.tally.export'),
    payrollController.exportTallyVoucher,
  );
  router.get(
    '/payroll/runs/:id/lines/:lineId/payslip',
    requirePermission('hr.payroll.read'),
    payrollController.downloadRunPayslip,
  );

  // Self-service Payslips (paid runs only)
  router.get(
    '/payroll/me/payslips',
    requirePermission('hr.payslip.self.read'),
    payrollController.listMyPayslips,
  );
  router.get(
    '/payroll/me/payslips/:lineId/download',
    requirePermission('hr.payslip.self.read'),
    payrollController.downloadMyPayslip,
  );
}
