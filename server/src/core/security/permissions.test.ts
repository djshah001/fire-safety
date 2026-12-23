import { describe, expect, it } from 'vitest';
import {
  accountantPermissionCodes,
  boqAdminApproverPermissionCodes,
  designEngineerPermissionCodes,
  designHeadPermissionCodes,
  hrManagerPermissionCodes,
  managementPermissionCodes,
  permissionCatalog,
  projectManagerPermissionCodes,
  purchaseExecutivePermissionCodes,
  purchaseManagerPermissionCodes,
  receiverPermissionCodes,
  salesExecutivePermissionCodes,
  salesManagerPermissionCodes,
  siteEngineerPermissionCodes,
  storekeeperPermissionCodes,
  systemAdminPermissionCodes,
} from './permissions.js';

describe('inventory & procurement role permission boundaries', () => {
  it('defines all six new inventory workflow permissions in permissionCatalog', () => {
    expect(permissionCatalog['inventory.threshold.manage']).toBeDefined();
    expect(permissionCatalog['inventory.request.create']).toBeDefined();
    expect(permissionCatalog['inventory.dispatch.execute']).toBeDefined();
    expect(permissionCatalog['inventory.pod.verify']).toBeDefined();
    expect(permissionCatalog['inventory.discrepancy.resolve']).toBeDefined();
    expect(permissionCatalog['inventory.replenishment.request']).toBeDefined();
  });

  it('enforces zero PO or requisition write permissions for storekeeper, receiver, and site_engineer', () => {
    const forbiddenWritePrefixes = [
      'procurement.requisition.',
      'procurement.rfq.',
      'procurement.offer.',
      'procurement.comparison.',
      'procurement.purchase_order.create',
      'procurement.purchase_order.approve',
      'procurement.purchase_order.issue',
      'procurement.purchase_order.amend',
    ];

    for (const [roleName, perms] of [
      ['storekeeper', storekeeperPermissionCodes],
      ['receiver', receiverPermissionCodes],
      ['site_engineer', siteEngineerPermissionCodes],
    ] as const) {
      for (const perm of perms) {
        const hasForbidden = forbiddenWritePrefixes.some((prefix) => perm.startsWith(prefix));
        expect(hasForbidden, `${roleName} must not have ${perm}`).toBe(false);
      }
    }
  });

  it('grants expected inventory & procurement boundary permissions', () => {
    expect(purchaseExecutivePermissionCodes).toContain('inventory.stock.read');
    expect(purchaseExecutivePermissionCodes).toContain('inventory.request.create');

    expect(purchaseManagerPermissionCodes).toContain('inventory.stock.read');
    expect(purchaseManagerPermissionCodes).toContain('inventory.threshold.manage');
    expect(purchaseManagerPermissionCodes).toContain('inventory.request.create');
    expect(purchaseManagerPermissionCodes).toContain('inventory.discrepancy.resolve');

    expect(storekeeperPermissionCodes).toContain('inventory.stock.read');
    expect(storekeeperPermissionCodes).toContain('inventory.threshold.manage');
    expect(storekeeperPermissionCodes).toContain('inventory.dispatch.execute');
    expect(storekeeperPermissionCodes).toContain('inventory.replenishment.request');

    expect(siteEngineerPermissionCodes).toContain('inventory.stock.read');
    expect(siteEngineerPermissionCodes).toContain('inventory.request.create');
    expect(siteEngineerPermissionCodes).toContain('inventory.pod.verify');
    expect(siteEngineerPermissionCodes).not.toContain('procurement.requisition.create');

    expect(projectManagerPermissionCodes).toContain('inventory.pod.verify');
    expect(projectManagerPermissionCodes).toContain('inventory.discrepancy.resolve');
    expect(managementPermissionCodes).toContain('inventory.discrepancy.resolve');

    expect(accountantPermissionCodes).toContain('inventory.opening_stock.export');
    expect(accountantPermissionCodes).not.toContain('inventory.opening_stock.import');
    expect(projectManagerPermissionCodes).toContain('inventory.opening_stock.export');
    expect(projectManagerPermissionCodes).not.toContain('inventory.opening_stock.import');
    expect(storekeeperPermissionCodes).toContain('inventory.opening_stock.import');
  });
});

describe('HR Phase 1 role permission boundaries', () => {
  it('defines all nine hr.* permissions in permissionCatalog', () => {
    expect(permissionCatalog['hr.employee.read']).toBeDefined();
    expect(permissionCatalog['hr.employee.manage']).toBeDefined();
    expect(permissionCatalog['hr.employee.sensitive.read']).toBeDefined();
    expect(permissionCatalog['hr.employee.bank.verify']).toBeDefined();
    expect(permissionCatalog['hr.document.read']).toBeDefined();
    expect(permissionCatalog['hr.document.manage']).toBeDefined();
    expect(permissionCatalog['hr.master.manage']).toBeDefined();
    expect(permissionCatalog['hr.employee.export']).toBeDefined();
    expect(permissionCatalog['hr.employee.import']).toBeDefined();
  });

  it('grants hr_manager HR operations without hr.employee.bank.verify and grants bank verify to management & accountant', () => {
    expect(hrManagerPermissionCodes).toContain('hr.employee.read');
    expect(hrManagerPermissionCodes).toContain('hr.employee.manage');
    expect(hrManagerPermissionCodes).toContain('hr.employee.sensitive.read');
    expect(hrManagerPermissionCodes).toContain('hr.document.read');
    expect(hrManagerPermissionCodes).toContain('hr.document.manage');
    expect(hrManagerPermissionCodes).toContain('hr.master.manage');
    expect(hrManagerPermissionCodes).toContain('hr.employee.export');
    expect(hrManagerPermissionCodes).toContain('hr.employee.import');
    expect(hrManagerPermissionCodes).not.toContain('hr.employee.bank.verify');

    expect(managementPermissionCodes).toContain('hr.employee.read');
    expect(managementPermissionCodes).toContain('hr.employee.sensitive.read');
    expect(managementPermissionCodes).toContain('hr.employee.bank.verify');
    expect(managementPermissionCodes).toContain('hr.document.read');
    expect(managementPermissionCodes).toContain('hr.employee.export');

    expect(accountantPermissionCodes).toContain('hr.employee.bank.verify');
    expect(accountantPermissionCodes).not.toContain('hr.employee.manage');
  });
});

describe('HR Phase 2 attendance role permission boundaries', () => {
  const attendanceKeys = [
    'hr.attendance.self.read',
    'hr.attendance.self.punch',
    'hr.attendance.self.regularize',
    'hr.attendance.team.read',
    'hr.attendance.approve',
    'hr.attendance.read',
    'hr.attendance.manage',
    'hr.attendance.lock',
    'hr.attendance.unlock',
    'hr.attendance.export',
    'hr.attendance.import',
  ] as const;

  it('defines all eleven hr.attendance.* permissions in permissionCatalog', () => {
    for (const key of attendanceKeys) {
      expect(permissionCatalog[key], `missing permission ${key}`).toBeDefined();
    }
  });

  it('segregates hr.attendance.unlock from hr_manager and grants scoped self/team/admin attendance permissions', () => {
    for (const key of attendanceKeys) {
      if (key === 'hr.attendance.unlock') {
        expect(hrManagerPermissionCodes).not.toContain(key);
      } else {
        expect(hrManagerPermissionCodes).toContain(key);
      }
    }

    for (const key of [
      'hr.attendance.self.read',
      'hr.attendance.self.punch',
      'hr.attendance.self.regularize',
      'hr.attendance.team.read',
      'hr.attendance.approve',
      'hr.attendance.read',
      'hr.attendance.lock',
      'hr.attendance.unlock',
      'hr.attendance.export',
    ] as const) {
      expect(managementPermissionCodes).toContain(key);
    }
    expect(managementPermissionCodes).not.toContain('hr.attendance.manage');
    expect(managementPermissionCodes).not.toContain('hr.attendance.import');

    expect(accountantPermissionCodes).toContain('hr.attendance.self.read');
    expect(accountantPermissionCodes).toContain('hr.attendance.self.punch');
    expect(accountantPermissionCodes).toContain('hr.attendance.self.regularize');
    expect(accountantPermissionCodes).toContain('hr.attendance.read');
    expect(accountantPermissionCodes).toContain('hr.attendance.export');
    expect(accountantPermissionCodes).not.toContain('hr.attendance.lock');
    expect(accountantPermissionCodes).not.toContain('hr.attendance.unlock');

    for (const mgrPerms of [
      salesManagerPermissionCodes,
      designHeadPermissionCodes,
      purchaseManagerPermissionCodes,
      projectManagerPermissionCodes,
    ]) {
      expect(mgrPerms).toContain('hr.attendance.self.read');
      expect(mgrPerms).toContain('hr.attendance.self.punch');
      expect(mgrPerms).toContain('hr.attendance.self.regularize');
      expect(mgrPerms).toContain('hr.attendance.team.read');
      expect(mgrPerms).toContain('hr.attendance.approve');
    }

    for (const opPerms of [
      salesExecutivePermissionCodes,
      designEngineerPermissionCodes,
      purchaseExecutivePermissionCodes,
      storekeeperPermissionCodes,
      siteEngineerPermissionCodes,
    ]) {
      expect(opPerms).toContain('hr.attendance.self.read');
      expect(opPerms).toContain('hr.attendance.self.punch');
      expect(opPerms).toContain('hr.attendance.self.regularize');
      expect(opPerms).not.toContain('hr.attendance.team.read');
      expect(opPerms).not.toContain('hr.attendance.approve');
      expect(opPerms).not.toContain('hr.attendance.manage');
    }
  });
});

describe('HR Phase 3 leave role permission boundaries', () => {
  const leaveKeys = [
    'hr.leave.self.read',
    'hr.leave.self.apply',
    'hr.leave.team.read',
    'hr.leave.approve',
    'hr.leave.read',
    'hr.leave.manage',
    'hr.leave.export',
    'hr.leave.import',
  ] as const;

  it('defines all eight hr.leave.* permissions in permissionCatalog', () => {
    for (const key of leaveKeys) {
      expect(permissionCatalog[key], `missing permission ${key}`).toBeDefined();
    }
  });

  it('maps hr.leave.* across hr_manager, management, accountant, managers, and operational staff', () => {
    for (const key of leaveKeys) {
      expect(hrManagerPermissionCodes).toContain(key);
    }

    for (const key of [
      'hr.leave.self.read',
      'hr.leave.self.apply',
      'hr.leave.team.read',
      'hr.leave.approve',
      'hr.leave.read',
      'hr.leave.export',
    ] as const) {
      expect(managementPermissionCodes).toContain(key);
    }
    expect(managementPermissionCodes).not.toContain('hr.leave.manage');
    expect(managementPermissionCodes).not.toContain('hr.leave.import');

    expect(accountantPermissionCodes).toContain('hr.leave.self.read');
    expect(accountantPermissionCodes).toContain('hr.leave.self.apply');
    expect(accountantPermissionCodes).toContain('hr.leave.read');
    expect(accountantPermissionCodes).toContain('hr.leave.export');
    expect(accountantPermissionCodes).not.toContain('hr.leave.manage');
    expect(accountantPermissionCodes).not.toContain('hr.leave.approve');

    for (const mgrPerms of [
      salesManagerPermissionCodes,
      designHeadPermissionCodes,
      purchaseManagerPermissionCodes,
      projectManagerPermissionCodes,
    ]) {
      expect(mgrPerms).toContain('hr.leave.self.read');
      expect(mgrPerms).toContain('hr.leave.self.apply');
      expect(mgrPerms).toContain('hr.leave.team.read');
      expect(mgrPerms).toContain('hr.leave.approve');
    }

    for (const opPerms of [
      salesExecutivePermissionCodes,
      designEngineerPermissionCodes,
      purchaseExecutivePermissionCodes,
      storekeeperPermissionCodes,
      siteEngineerPermissionCodes,
    ]) {
      expect(opPerms).toContain('hr.leave.self.read');
      expect(opPerms).toContain('hr.leave.self.apply');
      expect(opPerms).not.toContain('hr.leave.team.read');
      expect(opPerms).not.toContain('hr.leave.approve');
      expect(opPerms).not.toContain('hr.leave.manage');
    }
  });
});

describe('HR Phase 4 payroll & advance role permission boundaries', () => {
  const payrollKeys = [
    'hr.payslip.self.read',
    'hr.payroll.read',
    'hr.payroll.prepare',
    'hr.payroll.approve',
    'hr.payroll.mark_paid',
    'hr.payroll.payout.export',
    'hr.payroll.tally.export',
    'hr.payroll.export',
    'hr.payroll.import',
    'hr.advance.manage',
    'hr.advance.approve',
  ] as const;

  it('defines all eleven HR Phase 4 permissions in permissionCatalog', () => {
    for (const key of payrollKeys) {
      expect(permissionCatalog[key], `missing permission ${key}`).toBeDefined();
    }
  });

  it('enforces segregation of duties across hr_manager, management, accountant, managers, and operational staff', () => {
    for (const key of [
      'hr.payslip.self.read',
      'hr.payroll.read',
      'hr.payroll.prepare',
      'hr.payroll.export',
      'hr.payroll.import',
      'hr.advance.manage',
    ] as const) {
      expect(hrManagerPermissionCodes).toContain(key);
    }
    for (const forbiddenForHr of [
      'hr.payroll.approve',
      'hr.payroll.mark_paid',
      'hr.payroll.payout.export',
      'hr.payroll.tally.export',
      'hr.advance.approve',
    ] as const) {
      expect(hrManagerPermissionCodes).not.toContain(forbiddenForHr);
    }

    for (const key of [
      'hr.payslip.self.read',
      'hr.payroll.read',
      'hr.payroll.approve',
      'hr.payroll.mark_paid',
      'hr.payroll.payout.export',
      'hr.payroll.export',
      'hr.advance.approve',
    ] as const) {
      expect(managementPermissionCodes).toContain(key);
    }
    expect(managementPermissionCodes).not.toContain('hr.payroll.prepare');

    for (const key of [
      'hr.payslip.self.read',
      'hr.payroll.read',
      'hr.payroll.mark_paid',
      'hr.payroll.payout.export',
      'hr.payroll.tally.export',
      'hr.payroll.export',
      'hr.advance.approve',
    ] as const) {
      expect(accountantPermissionCodes).toContain(key);
    }
    expect(accountantPermissionCodes).not.toContain('hr.payroll.prepare');
    expect(accountantPermissionCodes).not.toContain('hr.payroll.import');

    for (const rolePerms of [
      salesExecutivePermissionCodes,
      salesManagerPermissionCodes,
      designEngineerPermissionCodes,
      designHeadPermissionCodes,
      purchaseExecutivePermissionCodes,
      purchaseManagerPermissionCodes,
      projectManagerPermissionCodes,
      storekeeperPermissionCodes,
      siteEngineerPermissionCodes,
    ]) {
      expect(rolePerms).toContain('hr.payslip.self.read');
      expect(rolePerms).not.toContain('hr.payroll.read');
      expect(rolePerms).not.toContain('hr.payroll.prepare');
      expect(rolePerms).not.toContain('hr.payroll.approve');
    }
  });

  it('contains zero duplicate permission codes within any system role definition', () => {
    for (const [roleName, rolePerms] of [
      ['system_admin', systemAdminPermissionCodes],
      ['sales_executive', salesExecutivePermissionCodes],
      ['sales_manager', salesManagerPermissionCodes],
      ['design_engineer', designEngineerPermissionCodes],
      ['design_head', designHeadPermissionCodes],
      ['purchase_executive', purchaseExecutivePermissionCodes],
      ['purchase_manager', purchaseManagerPermissionCodes],
      ['boq_admin_approver', boqAdminApproverPermissionCodes],
      ['receiver', receiverPermissionCodes],
      ['storekeeper', storekeeperPermissionCodes],
      ['site_engineer', siteEngineerPermissionCodes],
      ['management', managementPermissionCodes],
      ['project_manager', projectManagerPermissionCodes],
      ['accountant', accountantPermissionCodes],
      ['hr_manager', hrManagerPermissionCodes],
    ] as const) {
      expect(new Set(rolePerms).size, `duplicate permission in ${roleName}`).toBe(rolePerms.length);
    }
  });
});
