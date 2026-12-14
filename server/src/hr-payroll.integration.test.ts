import { createHash } from 'node:crypto';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import ExcelJS from 'exceljs';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { activeCompanyProfile, type CompanyProfile } from './config/profiles/index.js';
import { hashPassword } from './core/security/password.js';
import {
  accountantPermissionCodes,
  hrManagerPermissionCodes,
  managementPermissionCodes,
} from './core/security/permissions.js';
import { closeDatabase, db, pool } from './infrastructure/database/db.js';
import { closePdfBrowser } from './infrastructure/documents/pdfBrowser.js';
import { uploadRoot } from './infrastructure/storage/localFileStorage.js';
import { seedDefaultHrMastersInTx } from './modules/hr/defaultHrMasters.js';
import { createWorkerId, processOneOutboxJob } from './infrastructure/jobs/outboxWorker.js';
import { getActiveWorkWeekDays, isWorkingDay } from './modules/platform/platform.businessDays.js';
import { cleanupTestAuditEvents } from './test-helpers/cleanupAuditEvents.js';

const origin = 'http://localhost:5173';
const adminEmail = 'hr4-int-admin@example.test';
const hrEmail = 'hr4-int-hrmgr@example.test';
const mgmtEmail = 'hr4-int-mgmt@example.test';
const accEmail = 'hr4-int-acc@example.test';
const eng1Email = 'hr4-int-eng1@example.test';
const eng2Email = 'hr4-int-eng2@example.test';
const testPassword = 'Hr4TestPassword123!';

function csrfFrom(response: request.Response) {
  const setCookie = response.headers['set-cookie'];
  const cookies = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  const csrfCookie = cookies.find((cookie) => cookie.startsWith('fs_csrf='));
  if (!csrfCookie) throw new Error('CSRF cookie was not returned.');
  return decodeURIComponent(csrfCookie.split(';', 1)[0]!.slice('fs_csrf='.length));
}

function getIstMonthOffset(monthsAgo: number): {
  year: number;
  month: number;
  yearMonth: string;
  firstDay: string;
  lastDay: string;
} {
  const istNow = new Date(Date.now() + 330 * 60_000);
  let year = istNow.getUTCFullYear();
  let month = istNow.getUTCMonth() + 1 - monthsAgo;
  while (month <= 0) {
    month += 12;
    year -= 1;
  }
  const lastDayNum = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const mm = String(month).padStart(2, '0');
  return {
    year,
    month,
    yearMonth: `${year}-${mm}`,
    firstDay: `${year}-${mm}-01`,
    lastDay: `${year}-${mm}-${String(lastDayNum).padStart(2, '0')}`,
  };
}

function getPreviousIstMonth() {
  return getIstMonthOffset(1);
}

function binaryParser(res: request.Response, callback: (err: Error | null, data: Buffer) => void) {
  const chunks: Buffer[] = [];
  res.on('data', (chunk: Buffer) => chunks.push(chunk));
  res.on('end', () => callback(null, Buffer.concat(chunks)));
}

async function cleanupHr4CompanyFixtures(companyId: string): Promise<void> {
  await cleanupTestAuditEvents(pool, companyId);
  const statements = [
    'delete from admin_override_countersigns where company_id = $1',
    'delete from approval_escalation_logs where company_id = $1',
    'delete from idempotency_records where company_id = $1',
    'delete from hr_advance_ledger where company_id = $1',
    'delete from hr_payroll_line_adjustments where company_id = $1',
    'delete from hr_payroll_lines where company_id = $1',
    'delete from hr_payroll_runs where company_id = $1',
    'delete from hr_employee_advances where company_id = $1',
    'delete from hr_salary_structures where company_id = $1',
    'delete from hr_pt_slabs where company_id = $1',
    'delete from hr_statutory_configs where company_id = $1',
    'delete from accounting_export_runs where company_id = $1',
    'delete from hr_leave_balance_ledger where company_id = $1',
    'delete from hr_leave_request_days where company_id = $1',
    'delete from hr_daily_attendance where company_id = $1',
    'delete from hr_attendance_punches where company_id = $1',
    'delete from hr_attendance_regularizations where company_id = $1',
    'delete from hr_attendance_month_locks where company_id = $1',
    'delete from hr_leave_requests where company_id = $1',
    'delete from hr_employee_leave_balances where company_id = $1',
    'delete from hr_leave_types where company_id = $1',
    'delete from hr_employee_documents where company_id = $1',
    'delete from hr_employees where company_id = $1',
    'delete from hr_designations where company_id = $1',
    'delete from hr_departments where company_id = $1',
    'delete from hr_shifts where company_id = $1',
    'delete from document_counters where company_id = $1',
    'delete from notification_deliveries where company_id = $1',
    'delete from notifications where company_id = $1',
    'delete from outbox_jobs where company_id = $1',
    'delete from company_commercial_settings where company_id = $1',
    'delete from branches where company_id = $1',
    'delete from auth_sessions where user_id in (select id from users where company_id = $1)',
    'delete from user_role_assignments where company_id = $1',
    'delete from role_permissions where role_id in (select id from roles where company_id = $1)',
    'delete from roles where company_id = $1',
    'delete from users where company_id = $1',
  ];
  for (const stmt of statements) {
    await pool.query(stmt, [companyId]);
  }
}

describe('HR Module Phase 4 (HR-4) — PostgreSQL Integration & Concurrency Tests', () => {
  const app = createApp();
  let companyId = '';
  let branchId = '';
  let shiftId = '';
  let hrEmpId = '';
  let eng1EmpId = '';
  let eng2EmpId = '';
  const createdStorageNames: string[] = [];

  const prevMonth = getPreviousIstMonth();
  const twoMonthsAgo = getIstMonthOffset(2);

  beforeAll(async () => {
    const passwordHash = await hashPassword(testPassword);
    const existingCo = await pool.query<{ id: string }>(
      `select id from companies where name = 'HR4 Payroll Integration Co' limit 1`,
    );
    if (existingCo.rowCount && existingCo.rows[0]) {
      companyId = existingCo.rows[0].id;
    } else {
      const coInsert = await pool.query<{ id: string }>(
        `insert into companies (name) values ('HR4 Payroll Integration Co') returning id`,
      );
      companyId = coInsert.rows[0]!.id;
    }

    await cleanupHr4CompanyFixtures(companyId);

    const branchRes = await pool.query<{ id: string }>(
      `insert into branches (company_id, code, name, is_active) values ($1, 'MAIN', 'Main Branch', true) returning id`,
      [companyId],
    );
    branchId = branchRes.rows[0]!.id;

    await pool.query(
      `insert into company_commercial_settings (company_id, admin_override_dual_approval_threshold, is_production_commercial_enabled)
       values ($1, '500000.00', false)`,
      [companyId],
    );

    await db.transaction(async (tx) => {
      await seedDefaultHrMastersInTx(tx, { companyId });
    });

    const shiftRes = await pool.query<{ id: string }>(
      `select id from hr_shifts where company_id = $1 and is_default = true limit 1`,
      [companyId],
    );
    shiftId = shiftRes.rows[0]!.id;

    const [adminRes, hrRes, mgmtRes, accRes, eng1Res, eng2Res] = await Promise.all([
      pool.query<{ id: string }>(
        `insert into users (company_id, employee_code, name, email, email_normalized, password_hash, status, must_change_password)
         values ($1, 'ADM-4', 'Admin Four', $2, $2, $3, 'active', false) returning id`,
        [companyId, adminEmail, passwordHash],
      ),
      pool.query<{ id: string }>(
        `insert into users (company_id, employee_code, name, email, email_normalized, password_hash, status, must_change_password)
         values ($1, 'HRM-4', 'HR Manager Four', $2, $2, $3, 'active', false) returning id`,
        [companyId, hrEmail, passwordHash],
      ),
      pool.query<{ id: string }>(
        `insert into users (company_id, employee_code, name, email, email_normalized, password_hash, status, must_change_password)
         values ($1, 'MGMT-4', 'Director Four', $2, $2, $3, 'active', false) returning id`,
        [companyId, mgmtEmail, passwordHash],
      ),
      pool.query<{ id: string }>(
        `insert into users (company_id, employee_code, name, email, email_normalized, password_hash, status, must_change_password)
         values ($1, 'ACC-4', 'Accountant Four', $2, $2, $3, 'active', false) returning id`,
        [companyId, accEmail, passwordHash],
      ),
      pool.query<{ id: string }>(
        `insert into users (company_id, employee_code, name, email, email_normalized, password_hash, status, must_change_password)
         values ($1, 'ENG-4A', 'Engineer Verified', $2, $2, $3, 'active', false) returning id`,
        [companyId, eng1Email, passwordHash],
      ),
      pool.query<{ id: string }>(
        `insert into users (company_id, employee_code, name, email, email_normalized, password_hash, status, must_change_password)
         values ($1, 'ENG-4B', 'Engineer Unverified', $2, $2, $3, 'active', false) returning id`,
        [companyId, eng2Email, passwordHash],
      ),
    ]);

    const adminUserId = adminRes.rows[0]!.id;
    const hrUserId = hrRes.rows[0]!.id;
    const mgmtUserId = mgmtRes.rows[0]!.id;
    const accUserId = accRes.rows[0]!.id;
    const eng1UserId = eng1Res.rows[0]!.id;
    const eng2UserId = eng2Res.rows[0]!.id;

    const [adminRoleRes, hrRoleRes, mgmtRoleRes, accRoleRes, staffRoleRes] = await Promise.all([
      pool.query<{ id: string }>(
        `insert into roles (company_id, code, name, description, is_system, is_active)
         values ($1, 'system_admin', 'System Admin', 'Full access', true, true) returning id`,
        [companyId],
      ),
      pool.query<{ id: string }>(
        `insert into roles (company_id, code, name, description, is_system, is_active)
         values ($1, 'hr_manager', 'HR Manager', 'HR operations', true, true) returning id`,
        [companyId],
      ),
      pool.query<{ id: string }>(
        `insert into roles (company_id, code, name, description, is_system, is_active)
         values ($1, 'management', 'Management', 'Director', true, true) returning id`,
        [companyId],
      ),
      pool.query<{ id: string }>(
        `insert into roles (company_id, code, name, description, is_system, is_active)
         values ($1, 'accountant', 'Accountant', 'Finance & Payroll', true, true) returning id`,
        [companyId],
      ),
      pool.query<{ id: string }>(
        `insert into roles (company_id, code, name, description, is_system, is_active)
         values ($1, 'field_staff_hr4', 'Field Staff', 'Self service', false, true) returning id`,
        [companyId],
      ),
    ]);

    const roleGrantPairs: Array<[string, readonly string[]]> = [
      [adminRoleRes.rows[0]!.id, ['system.access.all']],
      [hrRoleRes.rows[0]!.id, hrManagerPermissionCodes],
      [mgmtRoleRes.rows[0]!.id, managementPermissionCodes],
      [accRoleRes.rows[0]!.id, accountantPermissionCodes],
      [
        staffRoleRes.rows[0]!.id,
        [
          'hr.attendance.self.read',
          'hr.leave.self.read',
          'hr.payslip.self.read',
        ],
      ],
    ];
    for (const [roleId, codes] of roleGrantPairs) {
      for (const code of codes) {
        await pool.query(
          `insert into role_permissions (role_id, permission_code) values ($1, $2) on conflict do nothing`,
          [roleId, code],
        );
      }
    }

    const userRoles: Array<[string, string]> = [
      [adminUserId, adminRoleRes.rows[0]!.id],
      [hrUserId, hrRoleRes.rows[0]!.id],
      [mgmtUserId, mgmtRoleRes.rows[0]!.id],
      [accUserId, accRoleRes.rows[0]!.id],
      [eng1UserId, staffRoleRes.rows[0]!.id],
      [eng2UserId, staffRoleRes.rows[0]!.id],
    ];
    for (const [uid, rid] of userRoles) {
      await pool.query(
        `insert into user_role_assignments (company_id, user_id, role_id) values ($1, $2, $3)`,
        [companyId, uid, rid],
      );
    }

    // Create HR employees
    const hrEmpRes = await pool.query<{ id: string }>(
      `insert into hr_employees (
         company_id, user_id, employee_code, full_name, branch_id, default_shift_id,
         employment_type, employment_status, joining_date
       ) values ($1, $2, 'HRM-4', 'HR Manager Four', $3, $4, 'permanent', 'active', '2024-01-01') returning id`,
      [companyId, hrUserId, branchId, shiftId],
    );
    hrEmpId = hrEmpRes.rows[0]!.id;

    const eng1EmpRes = await pool.query<{ id: string }>(
      `insert into hr_employees (
         company_id, user_id, employee_code, full_name, branch_id, default_shift_id,
         employment_type, employment_status, joining_date,
         pan, pf_uan, esic_number,
         bank_account_holder_name, bank_name, bank_branch, bank_account_number, bank_ifsc_code,
         bank_verification_status, bank_verified_by_user_id, bank_verified_at
       ) values (
         $1, $2, 'ENG-4A', 'Engineer Verified', $3, $4,
         'permanent', 'active', '2024-01-01',
         'ABCDE1234F', '100998877665', '3100112233',
         'Engineer Verified', 'State Bank of India', 'Ahmedabad', '123456789012', 'SBIN0001234',
         'verified', $5, now()
       ) returning id`,
      [companyId, eng1UserId, branchId, shiftId, mgmtUserId],
    );
    eng1EmpId = eng1EmpRes.rows[0]!.id;

    const eng2EmpRes = await pool.query<{ id: string }>(
      `insert into hr_employees (
         company_id, user_id, employee_code, full_name, branch_id, default_shift_id,
         employment_type, employment_status, joining_date,
         bank_account_holder_name, bank_name, bank_branch, bank_account_number, bank_ifsc_code,
         bank_verification_status
       ) values (
         $1, $2, 'ENG-4B', 'Engineer Unverified', $3, $4,
         'permanent', 'active', '2024-01-01',
         'Engineer Unverified', 'HDFC Bank', 'Surat', '998877665544', 'HDFC0001234',
         'pending_verification'
       ) returning id`,
      [companyId, eng2UserId, branchId, shiftId],
    );
    eng2EmpId = eng2EmpRes.rows[0]!.id;

    // Populate raw attendance punches for prevMonth so lockMonth recalculates real present & 1 missed_punch
    const daysInPrev = Number(prevMonth.lastDay.slice(8, 10));
    const workingDays = getActiveWorkWeekDays();
    const emptyHolidays = new Set<string>();
    let missedPunchPicked = false;
    for (let d = 1; d <= daysInPrev; d += 1) {
      const dateStr = `${prevMonth.yearMonth}-${String(d).padStart(2, '0')}`;
      const isWork = isWorkingDay(dateStr, { workingDays, holidayDates: emptyHolidays });
      if (!isWork) continue;

      const inTs = `${dateStr}T09:30:00+05:30`;
      const outTs = `${dateStr}T18:30:00+05:30`;
      for (const empId of [hrEmpId, eng1EmpId]) {
        await pool.query(
          `insert into hr_attendance_punches (company_id, employee_id, punched_at, attendance_date, direction, source)
           values ($1, $2, $3::timestamptz, $4::date, 'in', 'biometric_import'),
                  ($1, $2, $5::timestamptz, $4::date, 'out', 'biometric_import')`,
          [companyId, empId, inTs, dateStr, outTs],
        );
      }
      if (!missedPunchPicked) {
        missedPunchPicked = true;
        await pool.query(
          `insert into hr_attendance_punches (company_id, employee_id, punched_at, attendance_date, direction, source)
           values ($1, $2, $3::timestamptz, $4::date, 'in', 'biometric_import')`,
          [companyId, eng2EmpId, inTs, dateStr],
        );
      } else {
        await pool.query(
          `insert into hr_attendance_punches (company_id, employee_id, punched_at, attendance_date, direction, source)
           values ($1, $2, $3::timestamptz, $4::date, 'in', 'biometric_import'),
                  ($1, $2, $5::timestamptz, $4::date, 'out', 'biometric_import')`,
          [companyId, eng2EmpId, inTs, dateStr, outTs],
        );
      }
    }
  });

  afterAll(async () => {
    for (const rel of createdStorageNames) {
      await rm(path.join(uploadRoot, rel), { force: true }).catch(() => undefined);
    }
    if (companyId) {
      await cleanupHr4CompanyFixtures(companyId);
    }
    await closePdfBrowser();
    await closeDatabase();
  });

  async function signIn(email: string) {
    const agent = request.agent(app);
    const res = await agent
      .post('/api/v1/auth/login')
      .set('Origin', origin)
      .send({ email, password: testPassword });
    expect(res.status).toBe(200);
    return { agent, csrf: csrfFrom(res) };
  }

  it('enforces requireEnabledModule("hr") 404 gate when hr module is disabled', async () => {
    const hrSession = await signIn(hrEmail);
    const mutableModules = activeCompanyProfile.enabledModules as CompanyProfile['enabledModules'];
    const originalHrFlag = mutableModules.hr;
    mutableModules.hr = false;
    try {
      const r1 = await hrSession.agent.get('/api/v1/hr/payroll/runs').set('Origin', origin);
      const r2 = await hrSession.agent.get('/api/v1/hr/advances').set('Origin', origin);
      expect(r1.status).toBe(404);
      expect(r2.status).toBe(404);
    } finally {
      mutableModules.hr = originalHrFlag;
    }
  });

  it('enforces statutory config, 1st-of-month & anti-self salary structure, advance ledger invariant, HR-2 unlock guard, dual approval, NEFT/Tally exports & payslip PDF caching', async () => {
    const adminSession = await signIn(adminEmail);
    const hrSession = await signIn(hrEmail);
    const mgmtSession = await signIn(mgmtEmail);
    const accSession = await signIn(accEmail);
    const eng1Session = await signIn(eng1Email);
    const eng2Session = await signIn(eng2Email);

    // 1. Enable EPF, ESIC, PT on statutory config as HR Manager
    const cfgRes = await hrSession.agent.get('/api/v1/hr/payroll/statutory-config').set('Origin', origin);
    expect(cfgRes.status).toBe(200);
    const cfgVer = cfgRes.body.data.config.rowVersion as number;

    const cfgUpdate = await hrSession.agent
      .put('/api/v1/hr/payroll/statutory-config')
      .set('Origin', origin)
      .set('X-CSRF-Token', hrSession.csrf)
      .send({
        ...cfgRes.body.data.config,
        epfEnabled: true,
        esicEnabled: true,
        ptEnabled: true,
        expectedVersion: cfgVer,
      });
    expect(cfgUpdate.status).toBe(200);
    expect(cfgUpdate.body.data.config.epfEnabled).toBe(true);

    // 2. Salary structures: reject non-1st date (422) & non-admin self-edit (403)
    const badDate = await hrSession.agent
      .post('/api/v1/hr/payroll/salary-structures')
      .set('Origin', origin)
      .set('X-CSRF-Token', hrSession.csrf)
      .send({
        employeeId: eng1EmpId,
        effectiveFrom: `${prevMonth.yearMonth}-15`,
        basicSalary: '10000.00',
        hra: '4000.00',
        specialAllowance: '4000.00',
      });
    expect(badDate.status).toBe(422);

    const selfSalaryBlocked = await hrSession.agent
      .post('/api/v1/hr/payroll/salary-structures')
      .set('Origin', origin)
      .set('X-CSRF-Token', hrSession.csrf)
      .send({
        employeeId: hrEmpId,
        effectiveFrom: prevMonth.firstDay,
        basicSalary: '25000.00',
      });
    expect(selfSalaryBlocked.status).toBe(403);

    // Create salary structure for HRM-4 as Admin so only ENG-4B's unresolved missed punch blocks submission
    const ssHrRes = await adminSession.agent
      .post('/api/v1/hr/payroll/salary-structures')
      .set('Origin', origin)
      .set('X-CSRF-Token', adminSession.csrf)
      .send({
        employeeId: hrEmpId,
        effectiveFrom: twoMonthsAgo.firstDay,
        basicSalary: '20000.00',
        hra: '10000.00',
        specialAllowance: '5000.00',
        pfApplicable: false,
        esicApplicable: false,
        ptApplicable: false,
        defaultPayoutMode: 'cheque_cash',
      });
    expect(ssHrRes.status).toBe(201);

    // Create salary structures for ENG-4A (ESIC eligible <= 21000) and ENG-4B (Basic < 50% warning)
    const ss1Res = await hrSession.agent
      .post('/api/v1/hr/payroll/salary-structures')
      .set('Origin', origin)
      .set('X-CSRF-Token', hrSession.csrf)
      .send({
        employeeId: eng1EmpId,
        effectiveFrom: twoMonthsAgo.firstDay,
        basicSalary: '10000.00',
        hra: '4000.00',
        specialAllowance: '4000.00',
        pfApplicable: true,
        pfCappedAtCeiling: true,
        epsEligible: true,
        esicApplicable: true,
        ptApplicable: true,
        defaultPayoutMode: 'bank_transfer',
      });
    expect(ss1Res.status).toBe(201);
    expect(ss1Res.body.data.salaryStructure.monthlyGross).toBe('18000.00');
    expect(ss1Res.body.data.salaryStructure.basicBelowFiftyPercent).toBe(false);
    const ss1Id = ss1Res.body.data.salaryStructure.id as string;

    const ss2Res = await hrSession.agent
      .post('/api/v1/hr/payroll/salary-structures')
      .set('Origin', origin)
      .set('X-CSRF-Token', hrSession.csrf)
      .send({
        employeeId: eng2EmpId,
        effectiveFrom: twoMonthsAgo.firstDay,
        basicSalary: '12000.00',
        hra: '8000.00',
        specialAllowance: '10000.00',
        pfApplicable: true,
        pfCappedAtCeiling: true,
        epsEligible: true,
        esicApplicable: false,
        ptApplicable: true,
        defaultPayoutMode: 'bank_transfer',
      });
    expect(ss2Res.status).toBe(201);
    expect(ss2Res.body.data.salaryStructure.basicBelowFiftyPercent).toBe(true);

    // 3. Employee Advance lifecycle, segregation of duties & HR-1 exit block
    const advCreate = await hrSession.agent
      .post('/api/v1/hr/advances')
      .set('Origin', origin)
      .set('X-CSRF-Token', hrSession.csrf)
      .send({
        employeeId: eng1EmpId,
        principalAmount: '10000.00',
        monthlyEmiAmount: '3000.00',
        recoveryStartMonth: twoMonthsAgo.yearMonth,
        reason: 'Medical family hospital advance',
      });
    expect(advCreate.status).toBe(201);
    const advId = advCreate.body.data.advance.id as string;
    const advVer1 = advCreate.body.data.advance.rowVersion as number;

    // HR Manager lacks hr.advance.approve -> 403
    const hrCannotApprove = await hrSession.agent
      .post(`/api/v1/hr/advances/${advId}/decide`)
      .set('Origin', origin)
      .set('X-CSRF-Token', hrSession.csrf)
      .send({ decision: 'approved', expectedVersion: advVer1 });
    expect(hrCannotApprove.status).toBe(403);

    // Management approves & disburses advance
    const advApprove = await mgmtSession.agent
      .post(`/api/v1/hr/advances/${advId}/decide`)
      .set('Origin', origin)
      .set('X-CSRF-Token', mgmtSession.csrf)
      .send({ decision: 'approved', disbursedAt: twoMonthsAgo.firstDay, expectedVersion: advVer1 });
    expect(advApprove.status).toBe(200);
    expect(advApprove.body.data.advance.status).toBe('active');
    expect(advApprove.body.data.advance.remainingBalance).toBe('10000.00');

    // Also test Admin dual-approval on high-value advance self-approval
    const bigAdvCreate = await adminSession.agent
      .post('/api/v1/hr/advances')
      .set('Origin', origin)
      .set('X-CSRF-Token', adminSession.csrf)
      .send({
        employeeId: eng2EmpId,
        principalAmount: '600000.00',
        monthlyEmiAmount: '50000.00',
        recoveryStartMonth: prevMonth.yearMonth,
        reason: 'Emergency relocation support advance',
      });
    expect(bigAdvCreate.status).toBe(201);
    const bigAdvId = bigAdvCreate.body.data.advance.id as string;
    const bigAdvVer = bigAdvCreate.body.data.advance.rowVersion as number;

    const bigAdvBlocked = await adminSession.agent
      .post(`/api/v1/hr/advances/${bigAdvId}/decide`)
      .set('Origin', origin)
      .set('X-CSRF-Token', adminSession.csrf)
      .send({ decision: 'approved', expectedVersion: bigAdvVer });
    expect(bigAdvBlocked.status).toBe(409);
    expect(bigAdvBlocked.body.error.code).toBe('DUAL_APPROVAL_REQUIRED');
    const bigCountersignId = bigAdvBlocked.body.error.details.countersignId as string;

    const signBig = await mgmtSession.agent
      .post(`/api/v1/approvals/dual-approvals/${bigCountersignId}/approve`)
      .set('Origin', origin)
      .set('X-CSRF-Token', mgmtSession.csrf)
      .send({ reason: 'Approved relocation advance countersignature' });
    expect(signBig.status).toBe(200);

    // Reject/cancel bigAdv cleanly so it doesn't interfere with main monthly run
    const rejectBig = await mgmtSession.agent
      .post(`/api/v1/hr/advances/${bigAdvId}/decide`)
      .set('Origin', origin)
      .set('X-CSRF-Token', mgmtSession.csrf)
      .send({ decision: 'rejected', decisionReason: 'Test complete cancel', expectedVersion: bigAdvVer });
    expect(rejectBig.status).toBe(200);

    // HR-1 exit guard requires explicit acknowledgment while ENG-4A has open advance balance > 0
    const empRowRes = await pool.query<{ row_version: number }>(
      `select row_version from hr_employees where id = $1`,
      [eng1EmpId],
    );
    const exitBlocked = await hrSession.agent
      .patch(`/api/v1/hr/employees/${eng1EmpId}`)
      .set('Origin', origin)
      .set('X-CSRF-Token', hrSession.csrf)
      .send({
        employmentStatus: 'exited',
        exitDate: prevMonth.lastDay,
        expectedVersion: empRowRes.rows[0]!.row_version,
      });
    expect(exitBlocked.status).toBe(409);
    expect(exitBlocked.body.error.code).toBe('OPEN_EMPLOYEE_ADVANCES_REQUIRE_ACKNOWLEDGMENT');
    expect(exitBlocked.body.error.details.openAdvanceCount).toBe(1);
    expect(exitBlocked.body.error.details.totalRemainingBalance).toBe('10000.00');

    // 4. Lock prevMonth attendance, verify parallel run generation prevents duplicate regular runs
    const genBeforeLock = await hrSession.agent
      .post('/api/v1/hr/payroll/runs/generate')
      .set('Origin', origin)
      .set('X-CSRF-Token', hrSession.csrf)
      .send({ year: prevMonth.year, month: prevMonth.month, runType: 'regular' });
    expect(genBeforeLock.status).toBe(409);
    expect(genBeforeLock.body.error.code).toBe('ATTENDANCE_MONTH_NOT_LOCKED');

    const lockRes = await hrSession.agent
      .post('/api/v1/hr/attendance/month-locks/lock')
      .set('Origin', origin)
      .set('X-CSRF-Token', hrSession.csrf)
      .send({ year: prevMonth.year, month: prevMonth.month });
    expect(lockRes.status).toBe(200);

    const [genA, genB] = await Promise.all([
      hrSession.agent
        .post('/api/v1/hr/payroll/runs/generate')
        .set('Origin', origin)
        .set('X-CSRF-Token', hrSession.csrf)
        .send({ year: prevMonth.year, month: prevMonth.month, runType: 'regular' }),
      hrSession.agent
        .post('/api/v1/hr/payroll/runs/generate')
        .set('Origin', origin)
        .set('X-CSRF-Token', hrSession.csrf)
        .send({ year: prevMonth.year, month: prevMonth.month, runType: 'regular' }),
    ]);
    const genStatuses = [genA.status, genB.status].sort();
    expect(genStatuses).toEqual([201, 409]);
    const okGen = genA.status === 201 ? genA : genB;
    let runId = okGen.body.data.run.id as string;
    let runVer = okGen.body.data.run.rowVersion as number;

    // HR-2 unlockMonth is blocked while non-cancelled payroll run exists
    const unlockBlocked = await mgmtSession.agent
      .post('/api/v1/hr/attendance/month-locks/unlock')
      .set('Origin', origin)
      .set('X-CSRF-Token', mgmtSession.csrf)
      .send({
        year: prevMonth.year,
        month: prevMonth.month,
        reason: 'Testing unlock guard while payroll run exists',
      });
    expect(unlockBlocked.status).toBe(409);
    expect(unlockBlocked.body.error.code).toBe('PAYROLL_RUN_EXISTS_FOR_MONTH');

    // Submit fails due to unresolved missed_punch on ENG-4B
    const submitBlocked = await hrSession.agent
      .post(`/api/v1/hr/payroll/runs/${runId}/submit`)
      .set('Origin', origin)
      .set('X-CSRF-Token', hrSession.csrf)
      .send({ expectedVersion: runVer });
    expect(submitBlocked.status).toBe(422);
    expect(submitBlocked.body.error.code).toBe('UNRESOLVED_MISSED_PUNCHES');

    // Put ENG-4B line on hold with reason OR fix missed punch; test putting ENG-4B on hold for submit, or resolve day!
    // Let's fix missed_punch directly via HR attendance override after noting HR-2 requires open month,
    // OR set ENG-4B payoutMode = 'hold' first, OR add an arrears earning on ENG-4A and hold ENG-4B.
    const linesBefore = okGen.body.data.lines as Array<{ id: string; employeeCode: string; rowVersion: number }>;
    const eng1Line = linesBefore.find((l) => l.employeeCode === 'ENG-4A')!;
    const eng2Line = linesBefore.find((l) => l.employeeCode === 'ENG-4B')!;

    const adjRes = await hrSession.agent
      .post(`/api/v1/hr/payroll/runs/${runId}/lines/${eng1Line.id}/adjustments`)
      .set('Origin', origin)
      .set('X-CSRF-Token', hrSession.csrf)
      .send({
        adjustmentType: 'arrears',
        direction: 'earning',
        isEsicTaxable: true,
        amount: '1000.00',
        description: 'Prior month travel arrears',
      });
    expect(adjRes.status).toBe(201);
    runVer = adjRes.body.data.run.rowVersion as number;

    // Hold ENG-4B so unresolved missed punch can be processed next month while paying ENG-4A cleanly
    const holdRes = await hrSession.agent
      .patch(`/api/v1/hr/payroll/runs/${runId}/lines/${eng2Line.id}`)
      .set('Origin', origin)
      .set('X-CSRF-Token', hrSession.csrf)
      .send({
        payoutMode: 'hold',
        holdReason: 'Pending attendance regularization clarification',
        expectedVersion: eng2Line.rowVersion,
      });
    expect(holdRes.status).toBe(200);
    runVer = holdRes.body.data.run.rowVersion as number;

    // Submit payroll run -> 200
    const submitOk = await hrSession.agent
      .post(`/api/v1/hr/payroll/runs/${runId}/submit`)
      .set('Origin', origin)
      .set('X-CSRF-Token', hrSession.csrf)
      .send({ expectedVersion: runVer });
    expect(submitOk.status).toBe(200);
    expect(submitOk.body.data.run.status).toBe('submitted');
    runVer = submitOk.body.data.run.rowVersion as number;

    // Verify /api/v1/approvals/pending lists hr_payroll_run without salary/bank PII
    const pendingApprovals = await mgmtSession.agent.get('/api/v1/approvals/pending').set('Origin', origin);
    expect(pendingApprovals.status).toBe(200);
    const payrollApprovalItem = (
      pendingApprovals.body.data.items as Array<{ entityType: string; documentNumber: string; title: string; subtitle: string }>
    ).find((i) => i.entityType === 'hr_payroll_run');
    expect(payrollApprovalItem).toBeDefined();
    expect(JSON.stringify(payrollApprovalItem)).not.toContain('123456789012');

    // Concurrent approve vs approve (only one succeeds, advance recovery committed ONCE)
    const [appA, appB] = await Promise.all([
      mgmtSession.agent
        .post(`/api/v1/hr/payroll/runs/${runId}/decide`)
        .set('Origin', origin)
        .set('X-CSRF-Token', mgmtSession.csrf)
        .send({ decision: 'approved', reason: 'Approve regular payroll', expectedVersion: runVer }),
      mgmtSession.agent
        .post(`/api/v1/hr/payroll/runs/${runId}/decide`)
        .set('Origin', origin)
        .set('X-CSRF-Token', mgmtSession.csrf)
        .send({ decision: 'approved', reason: 'Duplicate click', expectedVersion: runVer }),
    ]);
    expect([appA.status, appB.status].sort()).toEqual([200, 409]);
    const approvedRunRes = appA.status === 200 ? appA : appB;
    expect(approvedRunRes.body.data.run.status).toBe('approved');
    runVer = approvedRunRes.body.data.run.rowVersion as number;

    // Check advance ledger invariant: SUM(amount_delta) === remaining_balance === latest balance_after ('7000.00')
    const advAfterRes = await pool.query<{ remaining_balance: string; status: string }>(
      `select remaining_balance::text, status from hr_employee_advances where id = $1`,
      [advId],
    );
    expect(advAfterRes.rows[0]?.remaining_balance).toBe('7000.00');
    expect(advAfterRes.rows[0]?.status).toBe('active');

    const ledgerInvariant = await pool.query<{ sum_delta: string; latest_after: string; cnt: string }>(
      `select
         sum(amount_delta)::text as sum_delta,
         (array_agg(balance_after::text order by created_at desc, id desc))[1] as latest_after,
         count(*)::text as cnt
       from hr_advance_ledger
       where advance_id = $1`,
      [advId],
    );
    expect(Number(ledgerInvariant.rows[0]!.cnt)).toBe(2); // disbursement (+10000) + payroll_recovery (-3000)
    expect(Number(ledgerInvariant.rows[0]!.sum_delta)).toBe(7000);
    expect(ledgerInvariant.rows[0]!.latest_after).toBe('7000.00');

    // Paid-period lock blocks editing ENG-4A's salary structure in approved month
    const ssVerRes = await pool.query<{ row_version: number }>(
      `select row_version from hr_salary_structures where id = $1`,
      [ss1Id],
    );
    const editPaidSs = await hrSession.agent
      .patch(`/api/v1/hr/payroll/salary-structures/${ss1Id}`)
      .set('Origin', origin)
      .set('X-CSRF-Token', hrSession.csrf)
      .send({ basicSalary: '11000.00', expectedVersion: ssVerRes.rows[0]!.row_version });
    expect(editPaidSs.status).toBe(409);
    expect(editPaidSs.body.error.code).toBe('SALARY_EFFECTIVE_DATE_IN_PAID_PERIOD');

    // ESIC 6-month contribution lock-in persisted on hr_employees (NOT hr_salary_structures)
    const esicLockCheck = await pool.query<{ esic_covered_until_period_end: string | null }>(
      `select esic_covered_until_period_end::text from hr_employees where id = $1`,
      [eng1EmpId],
    );
    expect(esicLockCheck.rows[0]?.esic_covered_until_period_end).toBeTruthy();

    // Segregation of duties: mgmtSession approved the run so cannot mark it paid (403)
    const mgmtMarkPaidBlocked = await mgmtSession.agent
      .post(`/api/v1/hr/payroll/runs/${runId}/mark-paid`)
      .set('Origin', origin)
      .set('X-CSRF-Token', mgmtSession.csrf)
      .send({
        paymentDate: prevMonth.lastDay,
        paymentReference: 'NEFT-SELF-BLOCKED',
        expectedVersion: runVer,
      });
    expect(mgmtMarkPaidBlocked.status).toBe(403);

    // ENG-4A cannot view unpaid/unmarked-paid payslip before mark-paid
    const slipsBeforePaid = await eng1Session.agent.get('/api/v1/hr/payroll/me/payslips').set('Origin', origin);
    expect(slipsBeforePaid.status).toBe(200);
    expect(slipsBeforePaid.body.data.items).toHaveLength(0);

    // 5. Accountant marks run as paid -> queues hr.payslip.generate_batch outbox job
    const markPaidRes = await accSession.agent
      .post(`/api/v1/hr/payroll/runs/${runId}/mark-paid`)
      .set('Origin', origin)
      .set('X-CSRF-Token', accSession.csrf)
      .send({
        paymentDate: prevMonth.lastDay,
        paymentReference: 'NEFT-BATCH-HR4-001',
        expectedVersion: runVer,
      });
    expect(markPaidRes.status).toBe(200);
    expect(markPaidRes.body.data.run.status).toBe('paid');

    // Run outbox worker batch so payslip PDFs are rendered and cached
    const workerId = createWorkerId();
    for (let i = 0; i < 10; i += 1) {
      const processed = await processOneOutboxJob(pool, workerId);
      if (!processed) break;
    }

    // Accountant exports NEFT CSV (only ENG-4A exported; ENG-4B is held -> skippedHoldOrCashCount = 1)
    const hrNeftBlocked = await hrSession.agent
      .get(`/api/v1/hr/payroll/runs/${runId}/export/neft?format=csv`)
      .set('Origin', origin);
    expect(hrNeftBlocked.status).toBe(403);

    const neftRes = await accSession.agent
      .get(`/api/v1/hr/payroll/runs/${runId}/export/neft?format=csv`)
      .set('Origin', origin);
    expect(neftRes.status).toBe(200);
    expect(neftRes.headers['x-exported-count']).toBe('1');
    expect(neftRes.text).toContain('123456789012');
    expect(neftRes.text).not.toContain('998877665544');

    // Ensure NEFT audit event does not leak raw bank account number
    const neftAudit = await pool.query<{ metadata: Record<string, unknown> }>(
      `select metadata from audit_events where company_id = $1 and action = 'hr.payroll.payout_exported' order by occurred_at desc limit 1`,
      [companyId],
    );
    expect(JSON.stringify(neftAudit.rows[0]?.metadata ?? {})).not.toContain('123456789012');

    // Accountant exports Tally XML voucher and logs accounting_export_runs
    const tallyRes = await accSession.agent
      .post(`/api/v1/hr/payroll/runs/${runId}/export/tally`)
      .set('Origin', origin)
      .set('X-CSRF-Token', accSession.csrf)
      .send({ format: 'tally_xml' });
    expect(tallyRes.status).toBe(200);
    expect(tallyRes.headers['x-export-number']).toBeTruthy();
    expect(tallyRes.text).toContain('ENVELOPE');

    const accExportRows = await pool.query<{
      export_number: string;
      export_format: string;
      file_storage_name: string;
    }>(
      `select export_number, export_format, file_storage_name from accounting_export_runs where company_id = $1`,
      [companyId],
    );
    expect(accExportRows.rowCount).toBe(1);
    expect(accExportRows.rows[0]?.export_format).toBe('tally_xml');
    if (accExportRows.rows[0]?.file_storage_name) {
      createdStorageNames.push(accExportRows.rows[0].file_storage_name);
    }

    // 6. Self-service payslip visible after mark-paid; cached PDF downloadable by self & blocked for other employee
    const slipsAfterPaid = await eng1Session.agent.get('/api/v1/hr/payroll/me/payslips').set('Origin', origin);
    expect(slipsAfterPaid.status).toBe(200);
    expect(slipsAfterPaid.body.data.items).toHaveLength(1);
    const slipLineId = slipsAfterPaid.body.data.items[0].lineId as string;

    const otherSlipBlocked = await eng2Session.agent
      .get(`/api/v1/hr/payroll/me/payslips/${slipLineId}/download`)
      .set('Origin', origin);
    expect(otherSlipBlocked.status).toBe(404);

    const pdfRes = await eng1Session.agent
      .get(`/api/v1/hr/payroll/me/payslips/${slipLineId}/download`)
      .set('Origin', origin)
      .buffer(true)
      .parse(binaryParser);
    expect(pdfRes.status).toBe(200);
    const pdfBuf = pdfRes.body as Buffer;
    expect(pdfBuf.subarray(0, 5).toString('utf8')).toBe('%PDF-');

    const storedLine = await pool.query<{
      payslip_storage_name: string | null;
      payslip_checksum_sha256: string | null;
      employee_name_snapshot: string;
      pan_snapshot: string | null;
      pf_uan_snapshot: string | null;
      eps_wages: string;
      edli_wages: string;
      net_before_advance: string;
    }>(
      `select payslip_storage_name, payslip_checksum_sha256, employee_name_snapshot, pan_snapshot,
              pf_uan_snapshot, eps_wages::text, edli_wages::text, net_before_advance::text
       from hr_payroll_lines where id = $1`,
      [slipLineId],
    );
    expect(storedLine.rows[0]?.employee_name_snapshot).toBe('Engineer Verified');
    expect(storedLine.rows[0]?.pan_snapshot).toBe('ABCDE1234F');
    expect(storedLine.rows[0]?.pf_uan_snapshot).toBe('100998877665');
    expect(Number(storedLine.rows[0]?.eps_wages)).toBeGreaterThan(0);
    expect(Number(storedLine.rows[0]?.edli_wages)).toBeGreaterThan(0);
    expect(Number(storedLine.rows[0]?.net_before_advance)).toBeGreaterThan(0);
    const storageName = storedLine.rows[0]?.payslip_storage_name;
    expect(storageName).toMatch(/\/hr_payslips\//);
    if (storageName) createdStorageNames.push(storageName);
    expect(storedLine.rows[0]?.payslip_checksum_sha256).toBe(
      createHash('sha256').update(pdfBuf).digest('hex'),
    );

    // Accountant (hr.payroll.read WITHOUT hr.employee.sensitive.read) downloads cross-person payslip -> masked PAN & audit logged
    const accSlipRes = await accSession.agent
      .get(`/api/v1/hr/payroll/runs/${runId}/lines/${slipLineId}/payslip`)
      .set('Origin', origin)
      .buffer(true)
      .parse(binaryParser);
    expect(accSlipRes.status).toBe(200);
    expect((accSlipRes.body as Buffer).subarray(0, 5).toString('utf8')).toBe('%PDF-');

    const slipAudit = await pool.query<{ metadata: Record<string, unknown> }>(
      `select metadata from audit_events where company_id = $1 and action = 'hr.payslip.downloaded' order by occurred_at desc limit 1`,
      [companyId],
    );
    expect(slipAudit.rowCount).toBe(1);
    expect(slipAudit.rows[0]?.metadata.panMasked).toBe(true);
    expect(JSON.stringify(slipAudit.rows[0]?.metadata ?? {})).not.toContain('ABCDE1234F');

    // Data Exchange salary structures & payroll register exports write audit events cleanly
    const ssExportRes = await hrSession.agent
      .get('/api/v1/data-exchange/hr-salary-structures/export?format=csv')
      .set('Origin', origin);
    expect(ssExportRes.status).toBe(200);

    const regExportRes = await hrSession.agent
      .get(`/api/v1/data-exchange/hr-payroll-register/export?year=${prevMonth.year}`)
      .set('Origin', origin)
      .buffer(true)
      .parse(binaryParser);
    expect(regExportRes.status).toBe(200);
    const regWb = new ExcelJS.Workbook();
    await regWb.xlsx.load(regExportRes.body as unknown as ArrayBuffer);
    const regSheet = regWb.worksheets[0]!;
    const regHeaders = (regSheet.getRow(1).values as Array<unknown>).map((v) => String(v ?? ''));
    expect(regHeaders).toContain('Non-Employed Days');
    expect(regHeaders).toContain('UAN');
    expect(regHeaders).toContain('EPS Wages');
    expect(regHeaders).toContain('EDLI Wages');

    const exportAudits = await pool.query<{ action: string }>(
      `select action from audit_events
       where company_id = $1
         and action in ('hr.salary_structure.exported', 'hr.payroll.register_exported', 'hr.payroll.payout_exported', 'hr.payroll.tally_exported')`,
      [companyId],
    );
    const seenActions = new Set(exportAudits.rows.map((r) => r.action));
    expect(seenActions.has('hr.salary_structure.exported')).toBe(true);
    expect(seenActions.has('hr.payroll.register_exported')).toBe(true);
    expect(seenActions.has('hr.payroll.payout_exported')).toBe(true);
    expect(seenActions.has('hr.payroll.tally_exported')).toBe(true);
  });

  it('enforces regular-only runType, never-structured exclusion, recalculation preservation, negative-net draft/submit block, advance-changed-before-approve 409, live NEFT bank check & exit advance acknowledgment', async () => {
    const hrSession = await signIn(hrEmail);
    const mgmtSession = await signIn(mgmtEmail);
    const accSession = await signIn(accEmail);

    // 1. Reject off_cycle payroll run generation (422)
    const offCycleRes = await hrSession.agent
      .post('/api/v1/hr/payroll/runs/generate')
      .set('Origin', origin)
      .set('X-CSRF-Token', hrSession.csrf)
      .send({ year: twoMonthsAgo.year, month: twoMonthsAgo.month, runType: 'off_cycle' });
    expect(offCycleRes.status).toBe(422);

    // 2. Add a never-structured Intern + enable company ESIC off warning check for twoMonthsAgo
    const internRes = await pool.query<{ id: string }>(
      `insert into hr_employees (
         company_id, employee_code, full_name, branch_id, default_shift_id,
         employment_type, employment_status, joining_date
       ) values ($1, 'INT-4C', 'Never Structured Intern', $2, $3, 'intern', 'active', '2024-01-01') returning id`,
      [companyId, branchId, shiftId],
    );
    const internId = internRes.rows[0]!.id;

    // Give ENG-4A a raise in prevMonth only? No, turn off company esicEnabled temporarily to check statutorySwitchWarnings
    const cfgRes = await hrSession.agent.get('/api/v1/hr/payroll/statutory-config').set('Origin', origin);
    const cfgRowVer = cfgRes.body.data.config.rowVersion as number;
    await hrSession.agent
      .put('/api/v1/hr/payroll/statutory-config')
      .set('Origin', origin)
      .set('X-CSRF-Token', hrSession.csrf)
      .send({
        ...cfgRes.body.data.config,
        esicEnabled: false,
        expectedVersion: cfgRowVer,
      });

    // Populate clean punches for ENG-4A, ENG-4B, HRM-4, INT-4C in twoMonthsAgo and lock twoMonthsAgo
    const daysInTwoAgo = Number(twoMonthsAgo.lastDay.slice(8, 10));
    const workingDays = getActiveWorkWeekDays();
    const emptyHolidays = new Set<string>();
    for (let d = 1; d <= daysInTwoAgo; d += 1) {
      const dateStr = `${twoMonthsAgo.yearMonth}-${String(d).padStart(2, '0')}`;
      if (!isWorkingDay(dateStr, { workingDays, holidayDates: emptyHolidays })) continue;
      for (const empId of [hrEmpId, eng1EmpId, eng2EmpId, internId]) {
        await pool.query(
          `insert into hr_attendance_punches (company_id, employee_id, punched_at, attendance_date, direction, source)
           values ($1, $2, $3::timestamptz, $4::date, 'in', 'biometric_import'),
                  ($1, $2, $5::timestamptz, $4::date, 'out', 'biometric_import')
           on conflict do nothing`,
          [companyId, empId, `${dateStr}T09:30:00+05:30`, dateStr, `${dateStr}T18:30:00+05:30`],
        );
      }
    }

    const lock2Res = await hrSession.agent
      .post('/api/v1/hr/attendance/month-locks/lock')
      .set('Origin', origin)
      .set('X-CSRF-Token', hrSession.csrf)
      .send({ year: twoMonthsAgo.year, month: twoMonthsAgo.month });
    expect(lock2Res.status).toBe(200);

    const gen2Res = await hrSession.agent
      .post('/api/v1/hr/payroll/runs/generate')
      .set('Origin', origin)
      .set('X-CSRF-Token', hrSession.csrf)
      .send({ year: twoMonthsAgo.year, month: twoMonthsAgo.month, runType: 'regular' });
    expect(gen2Res.status).toBe(201);
    const run2Id = gen2Res.body.data.run.id as string;
    let run2Ver = gen2Res.body.data.run.rowVersion as number;

    // Never-structured INT-4C is excluded & listed in warnings.excludedNoStructureEmployees
    const excludedIds = (
      gen2Res.body.data.warnings.excludedNoStructureEmployees as Array<{ employeeCode: string }>
    ).map((e) => e.employeeCode);
    expect(excludedIds).toContain('INT-4C');
    expect(
      (gen2Res.body.data.lines as Array<{ employeeCode: string }>).some(
        (l) => l.employeeCode === 'INT-4C',
      ),
    ).toBe(false);

    // Company-off / employee-on statutory switch warning emitted for ENG-4A (esicApplicable=true, company esicEnabled=false)
    const switchWarn = (
      gen2Res.body.data.warnings.statutorySwitchWarnings as Array<{
        employeeCode: string;
        disabledCompanySwitches: string[];
      }>
    ).find((w) => w.employeeCode === 'ENG-4A');
    expect(switchWarn?.disabledCompanySwitches).toContain('ESIC');

    const eng1Line2 = (
      gen2Res.body.data.lines as Array<{
        id: string;
        employeeCode: string;
        rowVersion: number;
      }>
    ).find((l) => l.employeeCode === 'ENG-4A')!;

    // 3. Test recalculation preservation + negative net_before_advance blocks submit
    const updLineRes = await hrSession.agent
      .patch(`/api/v1/hr/payroll/runs/${run2Id}/lines/${eng1Line2.id}`)
      .set('Origin', origin)
      .set('X-CSRF-Token', hrSession.csrf)
      .send({
        tdsAmount: '250.00',
        expectedVersion: eng1Line2.rowVersion,
      });
    expect(updLineRes.status).toBe(200);
    run2Ver = updLineRes.body.data.run.rowVersion as number;

    const penAdjRes = await hrSession.agent
      .post(`/api/v1/hr/payroll/runs/${run2Id}/lines/${eng1Line2.id}/adjustments`)
      .set('Origin', origin)
      .set('X-CSRF-Token', hrSession.csrf)
      .send({
        adjustmentType: 'penalty',
        direction: 'deduction',
        isEsicTaxable: false,
        amount: '30000.00',
        description: 'Huge temporary penalty test',
      });
    expect(penAdjRes.status).toBe(201);
    run2Ver = penAdjRes.body.data.run.rowVersion as number;
    const penLine = (
      penAdjRes.body.data.lines as Array<{
        id: string;
        tdsAmount: string;
        netBeforeAdvance: string;
        netPay: string;
        adjustments: Array<{ id: string }>;
      }>
    ).find((l) => l.id === eng1Line2.id)!;
    expect(Number(penLine.netBeforeAdvance)).toBeLessThan(0);
    expect(penLine.netPay).toBe('0.00');

    // Submit blocked with 422 NEGATIVE_NET_BEFORE_ADVANCE
    const submitNegRes = await hrSession.agent
      .post(`/api/v1/hr/payroll/runs/${run2Id}/submit`)
      .set('Origin', origin)
      .set('X-CSRF-Token', hrSession.csrf)
      .send({ expectedVersion: run2Ver });
    expect(submitNegRes.status).toBe(422);
    expect(submitNegRes.body.error.code).toBe('NEGATIVE_NET_BEFORE_ADVANCE');

    // Recalculate must preserve line ID, adjustment & TDS!
    const recalcRes = await hrSession.agent
      .post(`/api/v1/hr/payroll/runs/${run2Id}/recalculate`)
      .set('Origin', origin)
      .set('X-CSRF-Token', hrSession.csrf)
      .send({ expectedVersion: run2Ver });
    expect(recalcRes.status).toBe(200);
    run2Ver = recalcRes.body.data.run.rowVersion as number;
    const recalcLine = (
      recalcRes.body.data.lines as Array<{
        id: string;
        tdsAmount: string;
        adjustments: Array<{ id: string }>;
      }>
    ).find((l) => l.id === eng1Line2.id)!;
    expect(recalcLine.tdsAmount).toBe('250.00');
    expect(recalcLine.adjustments).toHaveLength(1);

    // Delete penalty adjustment and submit cleanly
    const delAdjRes = await hrSession.agent
      .delete(`/api/v1/hr/payroll/runs/${run2Id}/lines/${eng1Line2.id}/adjustments/${recalcLine.adjustments[0]!.id}`)
      .set('Origin', origin)
      .set('X-CSRF-Token', hrSession.csrf);
    expect(delAdjRes.status).toBe(200);
    run2Ver = delAdjRes.body.data.run.rowVersion as number;

    const sub2Res = await hrSession.agent
      .post(`/api/v1/hr/payroll/runs/${run2Id}/submit`)
      .set('Origin', origin)
      .set('X-CSRF-Token', hrSession.csrf)
      .send({ expectedVersion: run2Ver });
    expect(sub2Res.status).toBe(200);
    run2Ver = sub2Res.body.data.run.rowVersion as number;

    // 4. Modify ENG-4A advance via manual repayment while run is submitted -> approve rejects 409 ADVANCE_BALANCE_CHANGED
    const advsRes = await hrSession.agent.get(`/api/v1/hr/advances?employeeId=${eng1EmpId}`).set('Origin', origin);
    const activeAdv = (advsRes.body.data.items as Array<{ id: string; status: string; remainingBalance: string; rowVersion: number }>).find(
      (a) => a.status === 'active',
    )!;
    const repayRes = await hrSession.agent
      .post(`/api/v1/hr/advances/${activeAdv.id}/repay`)
      .set('Origin', origin)
      .set('X-CSRF-Token', hrSession.csrf)
      .send({
        amount: '3500.00',
        reason: 'Partial cash repayment before payroll approval',
        expectedVersion: activeAdv.rowVersion,
      });
    expect(repayRes.status).toBe(200);

    const approveConflict = await mgmtSession.agent
      .post(`/api/v1/hr/payroll/runs/${run2Id}/decide`)
      .set('Origin', origin)
      .set('X-CSRF-Token', mgmtSession.csrf)
      .send({ decision: 'approved', reason: 'Attempt approve after advance repayment', expectedVersion: run2Ver });
    expect(approveConflict.status).toBe(409);
    expect(approveConflict.body.error.code).toBe('ADVANCE_BALANCE_CHANGED');

    // Reject to draft -> acknowledge open advance on exit (final month) -> recalculate -> submit -> approve settles remaining advance in full
    const rejectToDraft = await mgmtSession.agent
      .post(`/api/v1/hr/payroll/runs/${run2Id}/decide`)
      .set('Origin', origin)
      .set('X-CSRF-Token', mgmtSession.csrf)
      .send({ decision: 'rejected', reason: 'Sync updated advance balance', expectedVersion: run2Ver });
    expect(rejectToDraft.status).toBe(200);
    run2Ver = rejectToDraft.body.data.run.rowVersion as number;

    // Exit ENG-4A with acknowledgeOpenAdvances = true in twoMonthsAgo
    const emp1VerRes = await pool.query<{ row_version: number }>(
      `select row_version from hr_employees where id = $1`,
      [eng1EmpId],
    );
    const exitAckRes = await hrSession.agent
      .patch(`/api/v1/hr/employees/${eng1EmpId}`)
      .set('Origin', origin)
      .set('X-CSRF-Token', hrSession.csrf)
      .send({
        employmentStatus: 'exited',
        exitDate: twoMonthsAgo.lastDay,
        acknowledgeOpenAdvances: true,
        expectedVersion: emp1VerRes.rows[0]!.row_version,
      });
    expect(exitAckRes.status).toBe(200);

    // Recalculate in final exit month schedules full remaining advance (3500.00 remaining after 10000 - 3000 - 3500 = 3500.00)
    const recalcFinalRes = await hrSession.agent
      .post(`/api/v1/hr/payroll/runs/${run2Id}/recalculate`)
      .set('Origin', origin)
      .set('X-CSRF-Token', hrSession.csrf)
      .send({ expectedVersion: run2Ver });
    expect(recalcFinalRes.status).toBe(200);
    run2Ver = recalcFinalRes.body.data.run.rowVersion as number;
    const finalEng1Line = (
      recalcFinalRes.body.data.lines as Array<{ id: string; employeeCode: string; advanceRecoveryAmount: string }>
    ).find((l) => l.employeeCode === 'ENG-4A')!;
    expect(finalEng1Line.advanceRecoveryAmount).toBe('3500.00');

    const subFinalRes = await hrSession.agent
      .post(`/api/v1/hr/payroll/runs/${run2Id}/submit`)
      .set('Origin', origin)
      .set('X-CSRF-Token', hrSession.csrf)
      .send({ expectedVersion: run2Ver });
    expect(subFinalRes.status).toBe(200);
    run2Ver = subFinalRes.body.data.run.rowVersion as number;

    const approveFinalRes = await mgmtSession.agent
      .post(`/api/v1/hr/payroll/runs/${run2Id}/decide`)
      .set('Origin', origin)
      .set('X-CSRF-Token', mgmtSession.csrf)
      .send({ decision: 'approved', reason: 'Final settlement approval', expectedVersion: run2Ver });
    expect(approveFinalRes.status).toBe(200);

    const settledAdv = await pool.query<{ remaining_balance: string; status: string }>(
      `select remaining_balance::text, status from hr_employee_advances where id = $1`,
      [activeAdv.id],
    );
    expect(settledAdv.rows[0]?.remaining_balance).toBe('0.00');
    expect(settledAdv.rows[0]?.status).toBe('settled');

    // 5. Live bank change after payroll approval excludes ENG-4A from NEFT payout export cleanly
    const emp1Ver2Res = await pool.query<{ row_version: number }>(
      `select row_version from hr_employees where id = $1`,
      [eng1EmpId],
    );
    const bankChangeRes = await hrSession.agent
      .patch(`/api/v1/hr/employees/${eng1EmpId}`)
      .set('Origin', origin)
      .set('X-CSRF-Token', hrSession.csrf)
      .send({
        bankAccountNumber: '555544443333',
        bankIfscCode: 'SBIN0001234',
        expectedVersion: emp1Ver2Res.rows[0]!.row_version,
      });
    expect(bankChangeRes.status).toBe(200);
    expect(bankChangeRes.body.data.employee.bankVerificationStatus).toBe('pending_verification');

    const neftAfterChange = await accSession.agent
      .get(`/api/v1/hr/payroll/runs/${run2Id}/export/neft?format=xlsx`)
      .set('Origin', origin);
    expect(neftAfterChange.status).toBe(200);
    expect(neftAfterChange.headers['x-exported-count']).toBe('0');
    expect(Number(neftAfterChange.headers['x-skipped-changed-after-approval-count'])).toBeGreaterThanOrEqual(1);
  });
});
