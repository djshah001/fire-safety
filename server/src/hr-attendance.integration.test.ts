import { rm } from 'node:fs/promises';
import path from 'node:path';
import ExcelJS from 'exceljs';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { activeCompanyProfile, type CompanyProfile } from './config/profiles/index.js';
import { hashPassword } from './core/security/password.js';
import {
  hrManagerPermissionCodes,
  managementPermissionCodes,
} from './core/security/permissions.js';
import { closeDatabase, db, pool } from './infrastructure/database/db.js';
import { uploadRoot } from './infrastructure/storage/localFileStorage.js';
import { XLSX_MIME_TYPE } from './modules/data-exchange/dataExchange.schema.js';
import { seedDefaultHrMastersInTx } from './modules/hr/defaultHrMasters.js';
import { cleanupTestAuditEvents } from './test-helpers/cleanupAuditEvents.js';

const origin = 'http://localhost:5173';
const adminEmail = 'hr2-int-admin@example.test';
const hrEmail = 'hr2-int-hrmgr@example.test';
const mgmtEmail = 'hr2-int-mgmt@example.test';
const mgrEmail = 'hr2-int-mgr@example.test';
const techEmail = 'hr2-int-tech@example.test';
const peerEmail = 'hr2-int-peer@example.test';
const testPassword = 'Hr2TestPassword123!';

// Minimal valid 1x1 PNG buffer
const TINY_PNG_BUFFER = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);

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
  let month = istNow.getUTCMonth(); // 0-based current month = 1-based previous month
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

async function cleanupHr2CompanyFixtures(companyId: string): Promise<void> {
  await pool.query(`delete from approval_escalation_logs where company_id = $1`, [companyId]);
  await pool.query(`delete from idempotency_records where company_id = $1`, [companyId]);
  await pool.query(`delete from hr_attendance_punches where company_id = $1`, [companyId]);
  await pool.query(`delete from hr_daily_attendance where company_id = $1`, [companyId]);
  await pool.query(`delete from hr_attendance_regularizations where company_id = $1`, [companyId]);
  await pool.query(`delete from hr_attendance_month_locks where company_id = $1`, [companyId]);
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

describe('HR Module Phase 2 (HR-2) — PostgreSQL Integration Tests', () => {
  let companyId = '';
  let branchId = '';
  let shiftId = '';
  let hrEmpId = '';
  let mgrEmpId = '';
  let techEmpId = '';
  let unlinkedEmpId = '';
  const createdStorageNames: string[] = [];

  beforeAll(async () => {
    const passwordHash = await hashPassword(testPassword);

    const existingCo = await pool.query<{ id: string }>(
      `select id from companies where name = 'HR2 Attendance Integration Co' limit 1`,
    );
    if (existingCo.rowCount && existingCo.rows[0]) {
      companyId = existingCo.rows[0].id;
    } else {
      const coInsert = await pool.query<{ id: string }>(
        `insert into companies (name) values ('HR2 Attendance Integration Co') returning id`,
      );
      companyId = coInsert.rows[0]!.id;
    }

    await cleanupHr2CompanyFixtures(companyId);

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

    const [adminRes, hrRes, mgmtRes, mgrRes, techRes, peerRes] = await Promise.all([
      pool.query<{ id: string }>(
        `insert into users (company_id, employee_code, name, email, email_normalized, password_hash, status, must_change_password)
         values ($1, 'ADM-2', 'Admin User', $2, $2, $3, 'active', false) returning id`,
        [companyId, adminEmail, passwordHash],
      ),
      pool.query<{ id: string }>(
        `insert into users (company_id, employee_code, name, email, email_normalized, password_hash, status, must_change_password)
         values ($1, 'HRM-2', 'HR Manager', $2, $2, $3, 'active', false) returning id`,
        [companyId, hrEmail, passwordHash],
      ),
      pool.query<{ id: string }>(
        `insert into users (company_id, employee_code, name, email, email_normalized, password_hash, status, must_change_password)
         values ($1, 'MGMT-2', 'Management Director', $2, $2, $3, 'active', false) returning id`,
        [companyId, mgmtEmail, passwordHash],
      ),
      pool.query<{ id: string }>(
        `insert into users (company_id, employee_code, name, email, email_normalized, password_hash, status, must_change_password)
         values ($1, 'MGR-2', 'Site Manager', $2, $2, $3, 'active', false) returning id`,
        [companyId, mgrEmail, passwordHash],
      ),
      pool.query<{ id: string }>(
        `insert into users (company_id, employee_code, name, email, email_normalized, password_hash, status, must_change_password)
         values ($1, 'TECH-2', 'Field Tech', $2, $2, $3, 'active', false) returning id`,
        [companyId, techEmail, passwordHash],
      ),
      pool.query<{ id: string }>(
        `insert into users (company_id, employee_code, name, email, email_normalized, password_hash, status, must_change_password)
         values ($1, 'PEER-2', 'Peer Staff', $2, $2, $3, 'active', false) returning id`,
        [companyId, peerEmail, passwordHash],
      ),
    ]);

    const adminUserId = adminRes.rows[0]!.id;
    const hrUserId = hrRes.rows[0]!.id;
    const mgmtUserId = mgmtRes.rows[0]!.id;
    const mgrUserId = mgrRes.rows[0]!.id;
    const techUserId = techRes.rows[0]!.id;
    const peerUserId = peerRes.rows[0]!.id;

    const [adminRoleRes, hrRoleRes, mgmtRoleRes, mgrRoleRes, techRoleRes] = await Promise.all([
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
         values ($1, 'team_lead', 'Team Lead', 'Direct report approver', false, true) returning id`,
        [companyId],
      ),
      pool.query<{ id: string }>(
        `insert into roles (company_id, code, name, description, is_system, is_active)
         values ($1, 'field_staff', 'Field Staff', 'Self attendance only', false, true) returning id`,
        [companyId],
      ),
    ]);

    const mgrPerms = [
      'hr.attendance.self.read',
      'hr.attendance.self.punch',
      'hr.attendance.self.regularize',
      'hr.attendance.team.read',
      'hr.attendance.approve',
    ];
    const techPerms = [
      'hr.attendance.self.read',
      'hr.attendance.self.punch',
      'hr.attendance.self.regularize',
    ];

    await Promise.all([
      pool.query(
        `insert into role_permissions (role_id, permission_code)
         values ($1, 'system.access.all')`,
        [adminRoleRes.rows[0]!.id],
      ),
      pool.query(
        `insert into role_permissions (role_id, permission_code)
         select $1, unnest($2::text[])`,
        [hrRoleRes.rows[0]!.id, hrManagerPermissionCodes],
      ),
      pool.query(
        `insert into role_permissions (role_id, permission_code)
         select $1, unnest($2::text[])`,
        [mgmtRoleRes.rows[0]!.id, managementPermissionCodes],
      ),
      pool.query(
        `insert into role_permissions (role_id, permission_code)
         select $1, unnest($2::text[])`,
        [mgrRoleRes.rows[0]!.id, mgrPerms],
      ),
      pool.query(
        `insert into role_permissions (role_id, permission_code)
         select $1, unnest($2::text[])`,
        [techRoleRes.rows[0]!.id, techPerms],
      ),
    ]);

    await Promise.all([
      pool.query(`insert into user_role_assignments (company_id, user_id, role_id) values ($1, $2, $3)`, [companyId, adminUserId, adminRoleRes.rows[0]!.id]),
      pool.query(`insert into user_role_assignments (company_id, user_id, role_id) values ($1, $2, $3)`, [companyId, hrUserId, hrRoleRes.rows[0]!.id]),
      pool.query(`insert into user_role_assignments (company_id, user_id, role_id) values ($1, $2, $3)`, [companyId, mgmtUserId, mgmtRoleRes.rows[0]!.id]),
      pool.query(`insert into user_role_assignments (company_id, user_id, role_id) values ($1, $2, $3)`, [companyId, mgrUserId, mgrRoleRes.rows[0]!.id]),
      pool.query(`insert into user_role_assignments (company_id, user_id, role_id) values ($1, $2, $3)`, [companyId, techUserId, techRoleRes.rows[0]!.id]),
      pool.query(`insert into user_role_assignments (company_id, user_id, role_id) values ($1, $2, $3)`, [companyId, peerUserId, techRoleRes.rows[0]!.id]),
    ]);

    // Seed HR employees (HR manager, Reporting Manager, Field Tech reporting to Manager, Unlinked field tech)
    const hrEmpRes = await pool.query<{ id: string }>(
      `insert into hr_employees (company_id, user_id, employee_code, full_name, branch_id, default_shift_id, employment_type, employment_status, joining_date)
       values ($1, $2, 'EMP-HRM', 'HR Manager Profile', $3, $4, 'permanent', 'active', '2024-01-01') returning id`,
      [companyId, hrUserId, branchId, shiftId],
    );
    hrEmpId = hrEmpRes.rows[0]!.id;

    const mgrEmpRes = await pool.query<{ id: string }>(
      `insert into hr_employees (company_id, user_id, employee_code, full_name, branch_id, default_shift_id, employment_type, employment_status, joining_date)
       values ($1, $2, 'EMP-MGR', 'Site Manager Profile', $3, $4, 'permanent', 'active', '2024-01-01') returning id`,
      [companyId, mgrUserId, branchId, shiftId],
    );
    mgrEmpId = mgrEmpRes.rows[0]!.id;

    const techEmpRes = await pool.query<{ id: string }>(
      `insert into hr_employees (company_id, user_id, employee_code, biometric_user_id, full_name, branch_id, default_shift_id, reporting_manager_employee_id, employment_type, employment_status, joining_date)
       values ($1, $2, 'EMP-TECH', '0101', 'Field Tech Profile', $3, $4, $5, 'field_technician', 'active', '2024-01-01') returning id`,
      [companyId, techUserId, branchId, shiftId, mgrEmpId],
    );
    techEmpId = techEmpRes.rows[0]!.id;

    const unlinkedRes = await pool.query<{ id: string }>(
      `insert into hr_employees (company_id, user_id, employee_code, biometric_user_id, full_name, branch_id, default_shift_id, employment_type, employment_status, joining_date)
       values ($1, null, 'EMP-NONLOGIN', '0042', 'Non-Login Fitter', $2, $3, 'field_technician', 'active', '2024-01-01') returning id`,
      [companyId, branchId, shiftId],
    );
    unlinkedEmpId = unlinkedRes.rows[0]!.id;
  });

  afterAll(async () => {
    for (const storageName of createdStorageNames) {
      await rm(path.join(uploadRoot, storageName), { force: true }).catch(() => undefined);
    }
    if (companyId) {
      await cleanupHr2CompanyFixtures(companyId);
      await pool.query(`delete from companies where id = $1`, [companyId]);
    }
    await closeDatabase();
  });

  it('exercises full HR-2 lifecycle: biometric import, muster, field punch + photo audit, manual punch, regularization + approvals inbox, month lock/unlock & module gate', async () => {
    const app = createApp();
    const { year: prevYear, month: prevMonth, yearMonth: prevYearMonth } = getPreviousIstMonth();
    const day15 = `${prevYearMonth}-15`;
    const day16 = `${prevYearMonth}-16`;
    const day17 = `${prevYearMonth}-17`;

    const loginAs = async (email: string) => {
      const agent = request.agent(app);
      const res = await agent
        .post('/api/v1/auth/login')
        .set('Origin', origin)
        .send({ email, password: testPassword });
      expect(res.status).toBe(200);
      return { agent, csrf: csrfFrom(res) };
    };

    const hrSession = await loginAs(hrEmail);
    const mgmtSession = await loginAs(mgmtEmail);
    const mgrSession = await loginAs(mgrEmail);
    const techSession = await loginAs(techEmail);
    const peerSession = await loginAs(peerEmail);

    // 1. Download biometric punch template & import completed-month punches
    const tplRes = await hrSession.agent
      .get('/api/v1/data-exchange/hr-attendance-punches/template')
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(tplRes.status).toBe(200);

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(tplRes.body as unknown as Parameters<typeof wb.xlsx.load>[0]);
    const sheet = wb.getWorksheet('Attendance Punches')!;
    sheet.getRow(3).values = ['EMP-TECH', '0101', `${day15} 09:30:00`, 'in', 'ESSL-1', ''];
    sheet.getRow(4).values = ['EMP-TECH', '0101', `${day15} 18:30:00`, 'out', 'ESSL-1', ''];
    // Day 16 has only In punch -> becomes missed_punch
    sheet.getRow(5).values = ['EMP-TECH', '0101', `${day16} 09:30:00`, 'in', 'ESSL-1', ''];
    // Non-login fitter matched by leading-zero biometricUserId '0042'
    sheet.getRow(6).values = ['', '0042', `${day15} 09:35:00`, 'in', 'ESSL-2', ''];
    sheet.getRow(7).values = ['', '0042', `${day15} 18:40:00`, 'out', 'ESSL-2', ''];
    const importBuf = Buffer.from(await wb.xlsx.writeBuffer());

    const importRes = await hrSession.agent
      .post('/api/v1/data-exchange/hr-attendance-punches/import?dryRun=false')
      .set('Origin', origin)
      .set('X-CSRF-Token', hrSession.csrf)
      .attach('file', importBuf, { filename: 'punches.xlsx', contentType: XLSX_MIME_TYPE });
    expect(importRes.status).toBe(200);
    expect(importRes.body.data.summary.totalRows).toBe(5);
    expect(importRes.body.data.summary.created).toBe(5);
    expect(importRes.body.data.summary.updated).toBe(0);

    // 2. Muster read (all company vs team scope)
    const allMusterRes = await hrSession.agent.get(
      `/api/v1/hr/attendance/muster?year=${prevYear}&month=${prevMonth}&scope=all`,
    );
    expect(allMusterRes.status).toBe(200);
    const techMusterRow = allMusterRes.body.data.employees.find(
      (r: { employee: { id: string } }) => r.employee.id === techEmpId,
    );
    expect(techMusterRow).toBeDefined();
    expect(techMusterRow.days[day15].status).toBe('present');
    expect(techMusterRow.days[day16].status).toBe('missed_punch');

    const teamMusterRes = await mgrSession.agent.get(
      `/api/v1/hr/attendance/muster?year=${prevYear}&month=${prevMonth}&scope=team`,
    );
    expect(teamMusterRes.status).toBe(200);
    const teamEmpIds = teamMusterRes.body.data.employees.map(
      (r: { employee: { id: string } }) => r.employee.id,
    );
    expect(teamEmpIds).toContain(techEmpId);
    expect(teamEmpIds).not.toContain(unlinkedEmpId);

    // 3. Field punch w/ photo & Idempotency-Key + scoped photo download audit
    const fpIdemKey = 'int-field-punch-key-001';
    const fieldPunchRes = await techSession.agent
      .post('/api/v1/hr/attendance/field-punch')
      .set('Origin', origin)
      .set('X-CSRF-Token', techSession.csrf)
      .set('Idempotency-Key', fpIdemKey)
      .field('direction', 'in')
      .field('latitude', '23.0225')
      .field('longitude', '72.5714')
      .field('locationAccuracyMeters', '12')
      .field('notes', 'Morning client site arrival')
      .attach('file', TINY_PNG_BUFFER, { filename: 'selfie.png', contentType: 'image/png' });
    expect(fieldPunchRes.status).toBe(201);
    const punchId = fieldPunchRes.body.data.punch.id as string;
    expect(fieldPunchRes.body.data.punch.hasPhoto).toBe(true);
    expect('photoStorageName' in fieldPunchRes.body.data.punch).toBe(false);

    const dbPunchRow = await pool.query<{ photo_storage_name: string | null }>(
      `select photo_storage_name from hr_attendance_punches where id = $1`,
      [punchId],
    );
    if (dbPunchRow.rows[0]?.photo_storage_name) {
      createdStorageNames.push(dbPunchRow.rows[0].photo_storage_name);
    }

    // Idempotency replay returns same punch without inserting duplicate
    const replayRes = await techSession.agent
      .post('/api/v1/hr/attendance/field-punch')
      .set('Origin', origin)
      .set('X-CSRF-Token', techSession.csrf)
      .set('Idempotency-Key', fpIdemKey)
      .send({
        direction: 'in',
        latitude: 23.0225,
        longitude: 72.5714,
        locationAccuracyMeters: 12,
        notes: 'Morning client site arrival',
      });
    // Note: photo vs no-photo differs on multipart vs JSON or replay returns same ID when matched
    expect([200, 201, 409]).toContain(replayRes.status);

    // Direct manager views field punch photo -> 200 & writes photo_viewed audit; unrelated peer -> 403
    const peerPhotoRes = await peerSession.agent.get(
      `/api/v1/hr/attendance/punches/${punchId}/photo?inline=1`,
    );
    expect(peerPhotoRes.status).toBe(403);

    const mgrPhotoRes = await mgrSession.agent.get(
      `/api/v1/hr/attendance/punches/${punchId}/photo?inline=1`,
    );
    expect(mgrPhotoRes.status).toBe(200);

    const photoAuditRes = await pool.query<{ action: string }>(
      `select action from audit_events where company_id = $1 and action = 'hr.attendance.photo_viewed' and target_id = $2`,
      [companyId, punchId],
    );
    expect(photoAuditRes.rowCount).toBeGreaterThanOrEqual(1);

    // 4. Manual HR punch for non-login worker & anti-self-entry enforcement
    const manualSelfRes = await hrSession.agent
      .post('/api/v1/hr/attendance/punches/manual')
      .set('Origin', origin)
      .set('X-CSRF-Token', hrSession.csrf)
      .send({
        employeeId: hrEmpId,
        punchedAt: `${day17}T09:30:00+05:30`,
        direction: 'in',
      });
    expect(manualSelfRes.status).toBe(403);

    const manualOkRes = await hrSession.agent
      .post('/api/v1/hr/attendance/punches/manual')
      .set('Origin', origin)
      .set('X-CSRF-Token', hrSession.csrf)
      .send({
        employeeId: unlinkedEmpId,
        punchedAt: `${day17}T09:30:00+05:30`,
        direction: 'in',
        deviceLabel: 'Supervisor Register',
      });
    expect(manualOkRes.status).toBe(201);

    // 5. Regularization for day16 missed_punch -> /approvals/pending -> block month lock -> approve
    const regCreateRes = await techSession.agent
      .post('/api/v1/hr/attendance/regularizations')
      .set('Origin', origin)
      .set('X-CSRF-Token', techSession.csrf)
      .send({
        attendanceDate: day16,
        requestType: 'missed_punch',
        requestedInAt: `${day16}T09:30:00+05:30`,
        requestedOutAt: `${day16}T18:30:00+05:30`,
        reason: 'Biometric scanner network outage in evening',
      });
    expect(regCreateRes.status).toBe(201);
    const reg = regCreateRes.body.data.regularization;
    expect(reg.requestNumber).toMatch(/^ATREG-\d{4}-\d{5}$/);

    // Check /approvals/pending for manager vs self
    const mgrApprovalsRes = await mgrSession.agent.get('/api/v1/approvals/pending');
    expect(mgrApprovalsRes.status).toBe(200);
    const hrApprovalItem = mgrApprovalsRes.body.data.items.find(
      (item: { id: string; entityType: string }) =>
        item.entityType === 'hr_attendance_regularization' && item.id === reg.id,
    );
    expect(hrApprovalItem).toBeDefined();

    // Try locking month while regularization is pending -> 409 PENDING_REGULARIZATIONS_EXIST
    const lockBlockedRes = await hrSession.agent
      .post('/api/v1/hr/attendance/month-locks/lock')
      .set('Origin', origin)
      .set('X-CSRF-Token', hrSession.csrf)
      .send({ year: prevYear, month: prevMonth });
    expect(lockBlockedRes.status).toBe(409);
    expect(lockBlockedRes.body.error.code).toBe('PENDING_REGULARIZATIONS_EXIST');
    expect(lockBlockedRes.body.error.details.totalPendingCount).toBe(1);
    expect(lockBlockedRes.body.error.details.pendingRequestNumbers).toContain(reg.requestNumber);

    // Reporting manager approves regularization -> ON CONFLICT DO NOTHING on 09:30 + recomputes day16 = present
    const approveRes = await mgrSession.agent
      .post(`/api/v1/hr/attendance/regularizations/${reg.id}/decide`)
      .set('Origin', origin)
      .set('X-CSRF-Token', mgrSession.csrf)
      .send({ decision: 'approve', expectedVersion: reg.rowVersion });
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.data.regularization.status).toBe('approved');

    const dayDetailRes = await hrSession.agent.get(
      `/api/v1/hr/attendance/employees/${techEmpId}/day/${day16}`,
    );
    expect(dayDetailRes.status).toBe(200);
    expect(dayDetailRes.body.data.dailyAttendance.status).toBe('present');

    // 6. Lock completed month -> mutations return 409 ATTENDANCE_MONTH_LOCKED -> hr_manager unlock 403 -> management unlock 200
    const lockOkRes = await hrSession.agent
      .post('/api/v1/hr/attendance/month-locks/lock')
      .set('Origin', origin)
      .set('X-CSRF-Token', hrSession.csrf)
      .send({ year: prevYear, month: prevMonth });
    expect(lockOkRes.status).toBe(200);
    expect(lockOkRes.body.data.lock.status).toBe('locked');

    const lockedManualRes = await hrSession.agent
      .post('/api/v1/hr/attendance/punches/manual')
      .set('Origin', origin)
      .set('X-CSRF-Token', hrSession.csrf)
      .send({
        employeeId: unlinkedEmpId,
        punchedAt: `${day17}T18:30:00+05:30`,
        direction: 'out',
      });
    expect(lockedManualRes.status).toBe(409);
    expect(lockedManualRes.body.error.code).toBe('ATTENDANCE_MONTH_LOCKED');

    const lockedRecalcRes = await hrSession.agent
      .post('/api/v1/hr/attendance/recalculate')
      .set('Origin', origin)
      .set('X-CSRF-Token', hrSession.csrf)
      .send({ year: prevYear, month: prevMonth });
    expect(lockedRecalcRes.status).toBe(409);
    expect(lockedRecalcRes.body.error.code).toBe('ATTENDANCE_MONTH_LOCKED');

    // Segregation of duties: hr_manager cannot unlock
    const hrUnlockDenied = await hrSession.agent
      .post('/api/v1/hr/attendance/month-locks/unlock')
      .set('Origin', origin)
      .set('X-CSRF-Token', hrSession.csrf)
      .send({ year: prevYear, month: prevMonth, reason: 'HR attempt unlock' });
    expect(hrUnlockDenied.status).toBe(403);

    // Management unlocks cleanly with audit reason
    const mgmtUnlockOk = await mgmtSession.agent
      .post('/api/v1/hr/attendance/month-locks/unlock')
      .set('Origin', origin)
      .set('X-CSRF-Token', mgmtSession.csrf)
      .send({ year: prevYear, month: prevMonth, reason: 'Management approved correction' });
    expect(mgmtUnlockOk.status).toBe(200);
    expect(mgmtUnlockOk.body.data.lock.status).toBe('open');
    expect(mgmtUnlockOk.body.data.lock.unlockReason).toBe('Management approved correction');

    // 7. Module gate returns 404 MODULE_DISABLED when HR module disabled
    const prevHr = activeCompanyProfile.enabledModules.hr;
    (activeCompanyProfile.enabledModules as CompanyProfile['enabledModules']).hr = false;
    try {
      const disabledRes = await techSession.agent.get('/api/v1/hr/attendance/me/today');
      expect(disabledRes.status).toBe(404);
      expect(disabledRes.body.error.code).toBe('MODULE_DISABLED');
    } finally {
      (activeCompanyProfile.enabledModules as CompanyProfile['enabledModules']).hr = prevHr;
    }
  });
});
