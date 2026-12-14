import { rm } from 'node:fs/promises';
import path from 'node:path';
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
import { uploadRoot } from './infrastructure/storage/localFileStorage.js';
import { seedDefaultHrMastersInTx } from './modules/hr/defaultHrMasters.js';
import { addCalendarDays } from './modules/hr/leave.calculator.js';
import {
  getActiveWorkWeekDays,
  getBusinessDayString,
  isWorkingDay,
} from './modules/platform/platform.businessDays.js';
import { cleanupTestAuditEvents } from './test-helpers/cleanupAuditEvents.js';

const origin = 'http://localhost:5173';
const adminEmail = 'hr3-int-admin@example.test';
const hrEmail = 'hr3-int-hrmgr@example.test';
const mgmtEmail = 'hr3-int-mgmt@example.test';
const mgrEmail = 'hr3-int-mgr@example.test';
const engEmail = 'hr3-int-eng@example.test';
const eng2Email = 'hr3-int-eng2@example.test';
const accEmail = 'hr3-int-acc@example.test';
const testPassword = 'Hr3TestPassword123!';

const TINY_PDF_BUFFER = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n', 'utf8');

function csrfFrom(response: request.Response) {
  const setCookie = response.headers['set-cookie'];
  const cookies = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  const csrfCookie = cookies.find((cookie) => cookie.startsWith('fs_csrf='));
  if (!csrfCookie) throw new Error('CSRF cookie was not returned.');
  return decodeURIComponent(csrfCookie.split(';', 1)[0]!.slice('fs_csrf='.length));
}

function getPreviousIstMonth(): { year: number; month: number; yearMonth: string } {
  const istNow = new Date(Date.now() + 330 * 60_000);
  let year = istNow.getUTCFullYear();
  let month = istNow.getUTCMonth();
  if (month === 0) {
    month = 12;
    year -= 1;
  }
  return {
    year,
    month,
    yearMonth: `${year}-${String(month).padStart(2, '0')}`,
  };
}

function collectWorkingDays(startFrom: string, needed: number): string[] {
  const workingDays = getActiveWorkWeekDays();
  const emptyHolidays = new Set<string>();
  const out: string[] = [];
  let cursor = startFrom;
  while (out.length < needed) {
    if (isWorkingDay(cursor, { workingDays, holidayDates: emptyHolidays })) {
      out.push(cursor);
    }
    cursor = addCalendarDays(cursor, 1);
  }
  return out;
}

async function cleanupHr3CompanyFixtures(companyId: string): Promise<void> {
  await pool.query(`delete from approval_escalation_logs where company_id = $1`, [companyId]);
  await pool.query(`delete from idempotency_records where company_id = $1`, [companyId]);
  await pool.query(`delete from hr_leave_balance_ledger where company_id = $1`, [companyId]);
  await pool.query(`delete from hr_leave_request_days where company_id = $1`, [companyId]);
  await pool.query(`delete from hr_daily_attendance where company_id = $1`, [companyId]);
  await pool.query(`delete from hr_attendance_punches where company_id = $1`, [companyId]);
  await pool.query(`delete from hr_attendance_regularizations where company_id = $1`, [companyId]);
  await pool.query(`delete from hr_attendance_month_locks where company_id = $1`, [companyId]);
  await pool.query(`delete from hr_leave_requests where company_id = $1`, [companyId]);
  await pool.query(`delete from hr_employee_leave_balances where company_id = $1`, [companyId]);
  await pool.query(`delete from hr_leave_types where company_id = $1`, [companyId]);
  await pool.query(`delete from hr_employee_documents where company_id = $1`, [companyId]);
  await pool.query(`delete from hr_employees where company_id = $1`, [companyId]);
  await pool.query(`delete from hr_designations where company_id = $1`, [companyId]);
  await pool.query(`delete from hr_departments where company_id = $1`, [companyId]);
  await pool.query(`delete from hr_shifts where company_id = $1`, [companyId]);
  await pool.query(`delete from document_counters where company_id = $1`, [companyId]);
  await pool.query(`delete from notifications where company_id = $1`, [companyId]);
  await pool.query(`delete from outbox_jobs where company_id = $1`, [companyId]);
  await cleanupTestAuditEvents(pool, companyId);
  await pool.query(`delete from branches where company_id = $1`, [companyId]);
  await pool.query(
    `delete from auth_sessions where user_id in (select id from users where company_id = $1)`,
    [companyId],
  );
  await pool.query(`delete from user_role_assignments where company_id = $1`, [companyId]);
  await pool.query(
    `delete from role_permissions where role_id in (select id from roles where company_id = $1)`,
    [companyId],
  );
  await pool.query(`delete from roles where company_id = $1`, [companyId]);
  await pool.query(`delete from users where company_id = $1`, [companyId]);
}

describe('HR Module Phase 3 (HR-3) — PostgreSQL Integration & Concurrency Tests', () => {
  let companyId = '';
  let branchId = '';
  let shiftId = '';
  let engEmpId = '';
  let eng2EmpId = '';
  const createdStorageNames: string[] = [];

  const todayIst = getBusinessDayString(new Date());
  const currentYear = Number(todayIst.slice(0, 4));
  const prevMonth = getPreviousIstMonth();

  beforeAll(async () => {
    const passwordHash = await hashPassword(testPassword);
    const existingCo = await pool.query<{ id: string }>(
      `select id from companies where name = 'HR3 Leave Integration Co' limit 1`,
    );
    if (existingCo.rowCount && existingCo.rows[0]) {
      companyId = existingCo.rows[0].id;
    } else {
      const coInsert = await pool.query<{ id: string }>(
        `insert into companies (name) values ('HR3 Leave Integration Co') returning id`,
      );
      companyId = coInsert.rows[0]!.id;
    }

    await cleanupHr3CompanyFixtures(companyId);

    const branchRes = await pool.query<{ id: string }>(
      `insert into branches (company_id, code, name, is_active) values ($1, 'MAIN', 'Main Branch', true) returning id`,
      [companyId],
    );
    branchId = branchRes.rows[0]!.id;

    await db.transaction(async (tx) => {
      await seedDefaultHrMastersInTx(tx, { companyId });
    });

    const shiftRes = await pool.query<{ id: string }>(
      `select id from hr_shifts where company_id = $1 and is_default = true limit 1`,
      [companyId],
    );
    shiftId = shiftRes.rows[0]!.id;

    const [adminRes, hrRes, mgmtRes, mgrRes, engRes, eng2Res, accRes] = await Promise.all([
      pool.query<{ id: string }>(
        `insert into users (company_id, employee_code, name, email, email_normalized, password_hash, status, must_change_password)
         values ($1, 'ADM-3', 'Admin User', $2, $2, $3, 'active', false) returning id`,
        [companyId, adminEmail, passwordHash],
      ),
      pool.query<{ id: string }>(
        `insert into users (company_id, employee_code, name, email, email_normalized, password_hash, status, must_change_password)
         values ($1, 'HRM-3', 'HR Manager', $2, $2, $3, 'active', false) returning id`,
        [companyId, hrEmail, passwordHash],
      ),
      pool.query<{ id: string }>(
        `insert into users (company_id, employee_code, name, email, email_normalized, password_hash, status, must_change_password)
         values ($1, 'MGMT-3', 'Management Director', $2, $2, $3, 'active', false) returning id`,
        [companyId, mgmtEmail, passwordHash],
      ),
      pool.query<{ id: string }>(
        `insert into users (company_id, employee_code, name, email, email_normalized, password_hash, status, must_change_password)
         values ($1, 'MGR-3', 'Team Manager', $2, $2, $3, 'active', false) returning id`,
        [companyId, mgrEmail, passwordHash],
      ),
      pool.query<{ id: string }>(
        `insert into users (company_id, employee_code, name, email, email_normalized, password_hash, status, must_change_password)
         values ($1, 'ENG-3A', 'Engineer Alpha', $2, $2, $3, 'active', false) returning id`,
        [companyId, engEmail, passwordHash],
      ),
      pool.query<{ id: string }>(
        `insert into users (company_id, employee_code, name, email, email_normalized, password_hash, status, must_change_password)
         values ($1, 'ENG-3B', 'Engineer Beta', $2, $2, $3, 'active', false) returning id`,
        [companyId, eng2Email, passwordHash],
      ),
      pool.query<{ id: string }>(
        `insert into users (company_id, employee_code, name, email, email_normalized, password_hash, status, must_change_password)
         values ($1, 'ACC-3', 'Accountant', $2, $2, $3, 'active', false) returning id`,
        [companyId, accEmail, passwordHash],
      ),
    ]);

    const adminUserId = adminRes.rows[0]!.id;
    const hrUserId = hrRes.rows[0]!.id;
    const mgmtUserId = mgmtRes.rows[0]!.id;
    const mgrUserId = mgrRes.rows[0]!.id;
    const engUserId = engRes.rows[0]!.id;
    const eng2UserId = eng2Res.rows[0]!.id;
    const accUserId = accRes.rows[0]!.id;

    const [adminRoleRes, hrRoleRes, mgmtRoleRes, mgrRoleRes, staffRoleRes, accRoleRes] =
      await Promise.all([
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
           values ($1, 'team_lead_hr3', 'Team Lead', 'Direct report approver', false, true) returning id`,
          [companyId],
        ),
        pool.query<{ id: string }>(
          `insert into roles (company_id, code, name, description, is_system, is_active)
           values ($1, 'field_staff_hr3', 'Staff', 'Self leave & attendance', false, true) returning id`,
          [companyId],
        ),
        pool.query<{ id: string }>(
          `insert into roles (company_id, code, name, description, is_system, is_active)
           values ($1, 'accountant', 'Accountant', 'Finance & HR read', true, true) returning id`,
          [companyId],
        ),
      ]);

    const mgrPerms = [
      'hr.attendance.self.read',
      'hr.attendance.self.punch',
      'hr.attendance.self.regularize',
      'hr.attendance.team.read',
      'hr.attendance.approve',
      'hr.leave.self.read',
      'hr.leave.self.apply',
      'hr.leave.team.read',
      'hr.leave.approve',
    ];
    const staffPerms = [
      'hr.attendance.self.read',
      'hr.attendance.self.punch',
      'hr.attendance.self.regularize',
      'hr.leave.self.read',
      'hr.leave.self.apply',
    ];

    const roleGrantPairs: Array<[string, readonly string[]]> = [
      [adminRoleRes.rows[0]!.id, ['system.access.all']],
      [hrRoleRes.rows[0]!.id, hrManagerPermissionCodes],
      [mgmtRoleRes.rows[0]!.id, managementPermissionCodes],
      [mgrRoleRes.rows[0]!.id, mgrPerms],
      [staffRoleRes.rows[0]!.id, staffPerms],
      [accRoleRes.rows[0]!.id, accountantPermissionCodes],
    ];
    for (const [roleId, codes] of roleGrantPairs) {
      for (const code of codes) {
        await pool.query(
          `insert into role_permissions (role_id, permission_code) values ($1, $2) on conflict do nothing`,
          [roleId, code],
        );
      }
    }

    const userRolePairs: Array<[string, string]> = [
      [adminUserId, adminRoleRes.rows[0]!.id],
      [hrUserId, hrRoleRes.rows[0]!.id],
      [mgmtUserId, mgmtRoleRes.rows[0]!.id],
      [mgrUserId, mgrRoleRes.rows[0]!.id],
      [engUserId, staffRoleRes.rows[0]!.id],
      [eng2UserId, staffRoleRes.rows[0]!.id],
      [accUserId, accRoleRes.rows[0]!.id],
    ];
    for (const [uid, roleId] of userRolePairs) {
      await pool.query(
        `insert into user_role_assignments (company_id, user_id, role_id) values ($1, $2, $3)`,
        [companyId, uid, roleId],
      );
    }

    const mgrEmpRes = await pool.query<{ id: string }>(
      `insert into hr_employees (company_id, user_id, employee_code, full_name, branch_id, default_shift_id, employment_type, employment_status, joining_date)
       values ($1, $2, 'HR3-MGR', 'Manager Three', $3, $4, 'permanent', 'active', $5) returning id`,
      [companyId, mgrUserId, branchId, shiftId, `${currentYear - 1}-01-01`],
    );
    const mgrEmpId = mgrEmpRes.rows[0]!.id;

    await pool.query(
      `insert into hr_employees (company_id, user_id, employee_code, full_name, branch_id, default_shift_id, reporting_manager_employee_id, employment_type, employment_status, joining_date)
       values ($1, $2, 'HR3-HRM', 'HR Officer Three', $3, $4, null, 'permanent', 'active', $5)`,
      [companyId, hrUserId, branchId, shiftId, `${currentYear - 1}-01-01`],
    );

    const engEmpRes = await pool.query<{ id: string }>(
      `insert into hr_employees (company_id, user_id, employee_code, full_name, branch_id, default_shift_id, reporting_manager_employee_id, employment_type, employment_status, joining_date)
       values ($1, $2, 'HR3-ENG1', 'Engineer Alpha', $3, $4, $5, 'permanent', 'active', $6) returning id`,
      [companyId, engUserId, branchId, shiftId, mgrEmpId, `${currentYear - 1}-01-01`],
    );
    engEmpId = engEmpRes.rows[0]!.id;

    const eng2EmpRes = await pool.query<{ id: string }>(
      `insert into hr_employees (company_id, user_id, employee_code, full_name, branch_id, default_shift_id, reporting_manager_employee_id, employment_type, employment_status, joining_date)
       values ($1, $2, 'HR3-ENG2', 'Engineer Beta', $3, $4, $5, 'permanent', 'active', $6) returning id`,
      [companyId, eng2UserId, branchId, shiftId, mgrEmpId, `${currentYear - 1}-01-01`],
    );
    eng2EmpId = eng2EmpRes.rows[0]!.id;
  });

  afterAll(async () => {
    for (const storageName of createdStorageNames) {
      await rm(path.join(uploadRoot, storageName), { force: true }).catch(() => undefined);
    }
    if (companyId) {
      await cleanupHr3CompanyFixtures(companyId);
      await pool.query(`delete from companies where id = $1`, [companyId]);
    }
    await closeDatabase();
  });

  async function loginAgent(app: ReturnType<typeof createApp>, email: string) {
    const agent = request.agent(app);
    const loginRes = await agent
      .post('/api/v1/auth/login')
      .set('Origin', origin)
      .send({ email, password: testPassword });
    expect(loginRes.status).toBe(200);
    const csrf = csrfFrom(loginRes);
    return { agent, csrf };
  }

  it('executes full HR-3 leave lifecycle, medical privacy, ledger sum invariant, concurrent overlap/double-spend, carry-forward, lockMonth block & exit hook against real PostgreSQL', async () => {
    const app = createApp();
    const [hr, mgmt, mgr, eng, eng2, acc] = await Promise.all([
      loginAgent(app, hrEmail),
      loginAgent(app, mgmtEmail),
      loginAgent(app, mgrEmail),
      loginAgent(app, engEmail),
      loginAgent(app, eng2Email),
      loginAgent(app, accEmail),
    ]);

    // 1. Initialize year -> skips 0.0 ledger rows (COMP_OFF, LOP)
    const initRes = await hr.agent
      .post('/api/v1/hr/leaves/balances/initialize-year')
      .set('Origin', origin)
      .set('x-csrf-token', hr.csrf)
      .send({ leaveYear: currentYear, proRataForMidYearJoiners: true });
    expect(initRes.status).toBe(200);
    expect(initRes.body.data.ledgerEntriesWritten).toBeGreaterThan(0);

    const zeroLedger = await pool.query<{ count: string }>(
      `select count(*)::text as count from hr_leave_balance_ledger l
       join hr_leave_types t on t.id = l.leave_type_id
       where l.company_id = $1 and (l.days_delta = 0 or t.code in ('COMP_OFF', 'LOP'))`,
      [companyId],
    );
    expect(zeroLedger.rows[0]!.count).toBe('0');

    const typesRes = await eng.agent.get('/api/v1/hr/leaves/types');
    expect(typesRes.status).toBe(200);
    const types = typesRes.body.data.items as Array<{ id: string; code: string }>;
    const clTypeId = types.find((t) => t.code === 'CL')!.id;
    const slTypeId = types.find((t) => t.code === 'SL')!.id;

    // Pick distinct working days in early January & February of currentYear (safely <= todayIst)
    const slDays = collectWorkingDays(`${currentYear}-02-02`, 3);
    const overlapDay = collectWorkingDays(`${currentYear}-03-02`, 1)[0]!;
    const doubleSpendDays = collectWorkingDays(`${currentYear}-04-06`, 3);
    const concurrentAppDays = collectWorkingDays(`${currentYear}-05-04`, 2);
    const exitDay = collectWorkingDays(`${currentYear}-06-15`, 1)[0]!;
    const postExitDays = collectWorkingDays(addCalendarDays(exitDay, 2), 2);

    // 2. Post-submit medical attachment & privacy gates
    const slCreate = await eng.agent
      .post('/api/v1/hr/leaves/requests')
      .set('Origin', origin)
      .set('x-csrf-token', eng.csrf)
      .field('leaveTypeId', slTypeId)
      .field('startDate', slDays[0]!)
      .field('endDate', slDays[2]!)
      .field('startSession', 'full')
      .field('endSession', 'full')
      .field('reason', 'Private chest X-ray medical procedure');
    expect(slCreate.status).toBe(201);
    const slReqId = slCreate.body.data.request.id as string;

    // Approval blocked until document attached -> 422 SUPPORTING_DOCUMENT_REQUIRED
    const blockedApp = await mgr.agent
      .post(`/api/v1/hr/leaves/requests/${slReqId}/decide`)
      .set('Origin', origin)
      .set('x-csrf-token', mgr.csrf)
      .send({ decision: 'approved', expectedVersion: 1 });
    expect(blockedApp.status).toBe(422);
    expect(blockedApp.body.error.code).toBe('SUPPORTING_DOCUMENT_REQUIRED');

    // Upload medical PDF post-submit
    const attachUpload = await eng.agent
      .post(`/api/v1/hr/leaves/requests/${slReqId}/attachment`)
      .set('Origin', origin)
      .set('x-csrf-token', eng.csrf)
      .attach('file', TINY_PDF_BUFFER, { filename: 'medical.pdf', contentType: 'application/pdf' });
    expect(attachUpload.status).toBe(200);
    const storRow = await pool.query<{ attachment_storage_name: string | null }>(
      `select attachment_storage_name from hr_leave_requests where id = $1`,
      [slReqId],
    );
    if (storRow.rows[0]?.attachment_storage_name) {
      createdStorageNames.push(storRow.rows[0].attachment_storage_name);
    }

    // Privacy check: manager & accountant CANNOT download attachment -> 403; accountant does NOT see reason; HR downloads -> 200
    const mgrDl = await mgr.agent.get(`/api/v1/hr/leaves/requests/${slReqId}/attachment`);
    expect(mgrDl.status).toBe(403);
    const accDl = await acc.agent.get(`/api/v1/hr/leaves/requests/${slReqId}/attachment`);
    expect(accDl.status).toBe(403);
    const accList = await acc.agent.get(`/api/v1/hr/leaves/requests?scope=all&status=pending&year=${currentYear}`);
    expect(accList.status).toBe(200);
    expect('reason' in accList.body.data.items[0]).toBe(false);
    const hrDl = await hr.agent.get(`/api/v1/hr/leaves/requests/${slReqId}/attachment`);
    expect(hrDl.status).toBe(200);

    // Approve SL request -> verify daily attendance synced + revoke -> verify refunded
    const slApp = await mgr.agent
      .post(`/api/v1/hr/leaves/requests/${slReqId}/decide`)
      .set('Origin', origin)
      .set('x-csrf-token', mgr.csrf)
      .send({ decision: 'approved', expectedVersion: 2 });
    expect(slApp.status).toBe(200);

    const dailyRes = await pool.query<{ status: string; paid_leave_fraction: string }>(
      `select status, paid_leave_fraction from hr_daily_attendance where employee_id = $1 and attendance_date = $2`,
      [engEmpId, slDays[0]!],
    );
    if (slDays[0]! <= todayIst) {
      expect(dailyRes.rows[0]!.status).toBe('on_leave');
      expect(dailyRes.rows[0]!.paid_leave_fraction).toBe('1.0');
    }

    // Check PostgreSQL Ledger Invariant: SUM(days_delta) === posted balance === latest balance_after
    const invariantRes = await pool.query<{
      sum_delta: string;
      posted_formula: string;
    }>(
      `select coalesce(sum(l.days_delta), 0)::text as sum_delta,
              (b.opening_days + b.accrued_days + b.carry_forward_days + b.adjusted_days - b.used_days)::text as posted_formula
       from hr_employee_leave_balances b
       left join hr_leave_balance_ledger l on l.balance_id = b.id
       where b.employee_id = $1 and b.leave_type_id = $2 and b.leave_year = $3
       group by b.id`,
      [engEmpId, slTypeId, currentYear],
    );
    expect(Number(invariantRes.rows[0]!.sum_delta)).toBe(Number(invariantRes.rows[0]!.posted_formula));

    // Revoke SL leave -> refunds used_days and clears attendance on_leave
    const slRev = await mgr.agent
      .post(`/api/v1/hr/leaves/requests/${slReqId}/revoke`)
      .set('Origin', origin)
      .set('x-csrf-token', mgr.csrf)
      .send({ revokeReason: 'Returned to duty early', expectedVersion: 3 });
    expect(slRev.status).toBe(200);

    // 3. Concurrency test 1: Concurrent overlapping submits -> exactly 1 succeeds (201) + 1 fails (409 LEAVE_DATE_OVERLAP)
    const [ov1, ov2] = await Promise.all([
      eng.agent
        .post('/api/v1/hr/leaves/requests')
        .set('Origin', origin)
        .set('x-csrf-token', eng.csrf)
        .send({
          leaveTypeId: clTypeId,
          startDate: overlapDay,
          endDate: overlapDay,
          startSession: 'full',
          endSession: 'full',
          reason: 'Concurrent overlap race 1',
        }),
      eng.agent
        .post('/api/v1/hr/leaves/requests')
        .set('Origin', origin)
        .set('x-csrf-token', eng.csrf)
        .send({
          leaveTypeId: slTypeId,
          startDate: overlapDay,
          endDate: overlapDay,
          startSession: 'first_half',
          endSession: 'first_half',
          reason: 'Concurrent overlap race 2',
        }),
    ]);
    const ovStatuses = [ov1.status, ov2.status].sort((a, b) => a - b);
    expect(ovStatuses).toEqual([201, 409]);
    const winnerOvId = (ov1.status === 201 ? ov1 : ov2).body.data.request.id as string;
    const winnerVer = (ov1.status === 201 ? ov1 : ov2).body.data.request.rowVersion as number;

    // 4. Concurrency test 2: Double-spend balance (set eng2 CL adjusted so available === 1.0, fire two 1.0d submits concurrently)
    await hr.agent
      .post('/api/v1/hr/leaves/balances/adjust')
      .set('Origin', origin)
      .set('x-csrf-token', hr.csrf)
      .send({
        employeeId: eng2EmpId,
        leaveTypeId: clTypeId,
        leaveYear: currentYear,
        daysDelta: '-11.0',
        reason: 'Leave exactly 1.0 day for double-spend concurrency test',
      });
    const [ds1, ds2] = await Promise.all([
      eng2.agent
        .post('/api/v1/hr/leaves/requests')
        .set('Origin', origin)
        .set('x-csrf-token', eng2.csrf)
        .send({
          leaveTypeId: clTypeId,
          startDate: doubleSpendDays[0]!,
          endDate: doubleSpendDays[0]!,
          startSession: 'full',
          endSession: 'full',
          reason: 'Concurrent balance race 1',
        }),
      eng2.agent
        .post('/api/v1/hr/leaves/requests')
        .set('Origin', origin)
        .set('x-csrf-token', eng2.csrf)
        .send({
          leaveTypeId: clTypeId,
          startDate: doubleSpendDays[1]!,
          endDate: doubleSpendDays[1]!,
          startSession: 'full',
          endSession: 'full',
          reason: 'Concurrent balance race 2',
        }),
    ]);
    const dsStatuses = [ds1.status, ds2.status].sort((a, b) => a - b);
    expect(dsStatuses).toEqual([201, 422]);
    const dsWinner = ds1.status === 201 ? ds1.body.data.request : ds2.body.data.request;

    // 5. Concurrency test 3: Concurrent approvals in same month -> both succeed with zero deadlocks
    const [cSub1, cSub2] = await Promise.all([
      eng.agent
        .post('/api/v1/hr/leaves/requests')
        .set('Origin', origin)
        .set('x-csrf-token', eng.csrf)
        .send({
          leaveTypeId: slTypeId,
          startDate: concurrentAppDays[0]!,
          endDate: concurrentAppDays[0]!,
          startSession: 'full',
          endSession: 'full',
          reason: 'Same month approval A',
        }),
      eng2.agent
        .post('/api/v1/hr/leaves/requests')
        .set('Origin', origin)
        .set('x-csrf-token', eng2.csrf)
        .send({
          leaveTypeId: slTypeId,
          startDate: concurrentAppDays[1]!,
          endDate: concurrentAppDays[1]!,
          startSession: 'full',
          endSession: 'full',
          reason: 'Same month approval B',
        }),
    ]);
    expect(cSub1.status).toBe(201);
    expect(cSub2.status).toBe(201);

    const [cApp1, cApp2] = await Promise.all([
      mgr.agent
        .post(`/api/v1/hr/leaves/requests/${cSub1.body.data.request.id}/decide`)
        .set('Origin', origin)
        .set('x-csrf-token', mgr.csrf)
        .send({ decision: 'approved', expectedVersion: 1 }),
      mgr.agent
        .post(`/api/v1/hr/leaves/requests/${cSub2.body.data.request.id}/decide`)
        .set('Origin', origin)
        .set('x-csrf-token', mgr.csrf)
        .send({ decision: 'approved', expectedVersion: 1 }),
    ]);
    expect(cApp1.status).toBe(200);
    expect(cApp2.status).toBe(200);

    // 6. Carry-forward blocked by pending requests -> resolve pending -> retry succeeds
    const cfBlocked = await hr.agent
      .post('/api/v1/hr/leaves/balances/carry-forward')
      .set('Origin', origin)
      .set('x-csrf-token', hr.csrf)
      .send({ fromYear: currentYear, toYear: currentYear + 1 });
    expect(cfBlocked.status).toBe(409);
    expect(cfBlocked.body.error.code).toBe('PENDING_LEAVE_REQUESTS_EXIST');

    // Also test lockMonth pending-leave 409 if prevMonth is in currentYear
    if (prevMonth.year === currentYear) {
      const prevDay = collectWorkingDays(`${prevMonth.yearMonth}-01`, 1)[0]!;
      const prevReq = await eng.agent
        .post('/api/v1/hr/leaves/requests')
        .set('Origin', origin)
        .set('x-csrf-token', eng.csrf)
        .send({
          leaveTypeId: clTypeId,
          startDate: prevDay,
          endDate: prevDay,
          startSession: 'full',
          endSession: 'full',
          reason: 'Pending request blocking month lock',
        });
      expect(prevReq.status).toBe(201);

      const lockBlocked = await mgmt.agent
        .post('/api/v1/hr/attendance/month-locks/lock')
        .set('Origin', origin)
        .set('x-csrf-token', mgmt.csrf)
        .send({ year: prevMonth.year, month: prevMonth.month });
      expect(lockBlocked.status).toBe(409);
      expect(lockBlocked.body.error.code).toBe('PENDING_LEAVE_REQUESTS_EXIST');

      await eng.agent
        .post(`/api/v1/hr/leaves/requests/${prevReq.body.data.request.id}/cancel`)
        .set('Origin', origin)
        .set('x-csrf-token', eng.csrf)
        .send({ expectedVersion: 1 });
    }

    // Cancel remaining pending requests -> carry-forward now succeeds
    await eng.agent
      .post(`/api/v1/hr/leaves/requests/${winnerOvId}/cancel`)
      .set('Origin', origin)
      .set('x-csrf-token', eng.csrf)
      .send({ expectedVersion: winnerVer });
    await eng2.agent
      .post(`/api/v1/hr/leaves/requests/${dsWinner.id}/cancel`)
      .set('Origin', origin)
      .set('x-csrf-token', eng2.csrf)
      .send({ expectedVersion: dsWinner.rowVersion });

    const cfOk = await hr.agent
      .post('/api/v1/hr/leaves/balances/carry-forward')
      .set('Origin', origin)
      .set('x-csrf-token', hr.csrf)
      .send({ fromYear: currentYear, toYear: currentYear + 1 });
    expect(cfOk.status).toBe(200);
    expect(cfOk.body.data.ledgerEntriesWritten).toBeGreaterThan(0);

    // 7. Employee exit hook: approve strictly post-exit leave -> PATCH employee to exited auto-revokes & refunds
    const postExitReq = await eng2.agent
      .post('/api/v1/hr/leaves/requests')
      .set('Origin', origin)
      .set('x-csrf-token', eng2.csrf)
      .send({
        leaveTypeId: slTypeId,
        startDate: postExitDays[0]!,
        endDate: postExitDays[1]!,
        startSession: 'full',
        endSession: 'full',
        reason: 'Approved before resignation',
      });
    expect(postExitReq.status).toBe(201);
    await mgr.agent
      .post(`/api/v1/hr/leaves/requests/${postExitReq.body.data.request.id}/decide`)
      .set('Origin', origin)
      .set('x-csrf-token', mgr.csrf)
      .send({ decision: 'approved', expectedVersion: 1 });

    const empRow = await pool.query<{ row_version: number }>(
      `select row_version from hr_employees where id = $1`,
      [eng2EmpId],
    );
    const exitRes = await hr.agent
      .patch(`/api/v1/hr/employees/${eng2EmpId}`)
      .set('Origin', origin)
      .set('x-csrf-token', hr.csrf)
      .send({
        employmentStatus: 'exited',
        exitDate: exitDay,
        expectedVersion: empRow.rows[0]!.row_version,
      });
    expect(exitRes.status).toBe(200);

    const autoRevoked = await pool.query<{ status: string }>(
      `select status from hr_leave_requests where id = $1`,
      [postExitReq.body.data.request.id],
    );
    expect(autoRevoked.rows[0]!.status).toBe('revoked');

    // 8. Module gate 404 when 'hr' disabled
    const prevHr = activeCompanyProfile.enabledModules.hr;
    (activeCompanyProfile.enabledModules as CompanyProfile['enabledModules']).hr = false;
    try {
      const gateRes = await hr.agent.get('/api/v1/hr/leaves/types');
      expect(gateRes.status).toBe(404);
      expect(gateRes.body.error.code).toBe('MODULE_DISABLED');
    } finally {
      (activeCompanyProfile.enabledModules as CompanyProfile['enabledModules']).hr = prevHr;
    }
  });
});
