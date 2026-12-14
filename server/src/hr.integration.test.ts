import { rm } from 'node:fs/promises';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { activeCompanyProfile, type CompanyProfile } from './config/profiles/index.js';
import { hashPassword } from './core/security/password.js';
import { hrManagerPermissionCodes } from './core/security/permissions.js';
import { closeDatabase, db, pool } from './infrastructure/database/db.js';
import { seedDefaultHrMastersInTx } from './modules/hr/defaultHrMasters.js';
import { uploadRoot } from './infrastructure/storage/localFileStorage.js';
import { cleanupTestAuditEvents } from './test-helpers/cleanupAuditEvents.js';

const origin = 'http://localhost:5173';
const adminEmail = 'hr-int-admin@example.test';
const hrEmail = 'hr-int-manager@example.test';
const accEmail = 'hr-int-accountant@example.test';
const readEmail = 'hr-int-reader@example.test';
const linkEmail = 'hr-int-linked@example.test';
const testPassword = 'HrTestPassword123!';

function csrfFrom(response: request.Response) {
  const setCookie = response.headers['set-cookie'];
  const cookies = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  const csrfCookie = cookies.find((cookie) => cookie.startsWith('fs_csrf='));
  if (!csrfCookie) throw new Error('CSRF cookie was not returned.');
  return decodeURIComponent(csrfCookie.split(';', 1)[0]!.slice('fs_csrf='.length));
}

function makeMinimalPdfBuffer(label: string): Buffer {
  return Buffer.from(
    `%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>\nendobj\n% ${label}\n%%EOF\n`,
    'utf8',
  );
}

describe('HR Module Phase 1 (HR-1) — PostgreSQL Integration Tests', () => {
  let companyId = '';
  let branchId = '';
  let adminUserId = '';
  let hrUserId = '';
  let accUserId = '';
  let linkUserId = '';
  let hrRoleId = '';
  const createdStorageNames: string[] = [];

  beforeAll(async () => {
    const passwordHash = await hashPassword(testPassword);

    const existingCo = await pool.query<{ id: string }>(
      `select id from companies where name = 'HR Integration Co' limit 1`,
    );
    if (existingCo.rowCount && existingCo.rows[0]) {
      companyId = existingCo.rows[0].id;
    } else {
      const coInsert = await pool.query<{ id: string }>(
        `insert into companies (name) values ('HR Integration Co') returning id`,
      );
      companyId = coInsert.rows[0]!.id;
    }

    // Cleanup prior fixtures ONLY for this isolated test company
    await pool.query(`delete from hr_employee_documents where company_id = $1`, [companyId]);
    await pool.query(`delete from hr_employees where company_id = $1`, [companyId]);
    await pool.query(`delete from hr_designations where company_id = $1`, [companyId]);
    await pool.query(`delete from hr_departments where company_id = $1`, [companyId]);
    await pool.query(`delete from hr_shifts where company_id = $1`, [companyId]);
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

    const branchRes = await pool.query<{ id: string }>(
      `insert into branches (company_id, code, name, is_active) values ($1, 'MAIN', 'Main Branch', true) returning id`,
      [companyId],
    );
    branchId = branchRes.rows[0]!.id;

    // Seed baseline HR departments & General Day Shift idempotently
    await db.transaction(async (tx) => {
      await seedDefaultHrMastersInTx(tx, { companyId });
    });

    const [adminRes, hrRes, accRes, readRes, linkRes] = await Promise.all([
      pool.query<{ id: string }>(
        `insert into users (company_id, employee_code, name, email, email_normalized, password_hash, status, must_change_password)
         values ($1, 'ADM-1', 'HR Test Admin', $2, $2, $3, 'active', false) returning id`,
        [companyId, adminEmail, passwordHash],
      ),
      pool.query<{ id: string }>(
        `insert into users (company_id, employee_code, name, email, email_normalized, password_hash, status, must_change_password)
         values ($1, 'HRM-1', 'HR Manager User', $2, $2, $3, 'active', false) returning id`,
        [companyId, hrEmail, passwordHash],
      ),
      pool.query<{ id: string }>(
        `insert into users (company_id, employee_code, name, email, email_normalized, password_hash, status, must_change_password)
         values ($1, 'ACC-1', 'Accountant User', $2, $2, $3, 'active', false) returning id`,
        [companyId, accEmail, passwordHash],
      ),
      pool.query<{ id: string }>(
        `insert into users (company_id, employee_code, name, email, email_normalized, password_hash, status, must_change_password)
         values ($1, 'READ-1', 'Reader User', $2, $2, $3, 'active', false) returning id`,
        [companyId, readEmail, passwordHash],
      ),
      pool.query<{ id: string }>(
        `insert into users (company_id, employee_code, name, email, email_normalized, password_hash, status, must_change_password)
         values ($1, 'USR-LNK-01', 'Linked Employee User', $2, $2, $3, 'active', false) returning id`,
        [companyId, linkEmail, passwordHash],
      ),
    ]);
    adminUserId = adminRes.rows[0]!.id;
    hrUserId = hrRes.rows[0]!.id;
    accUserId = accRes.rows[0]!.id;
    const readUserId = readRes.rows[0]!.id;
    linkUserId = linkRes.rows[0]!.id;

    const [adminRoleRes, hrRoleRes, accRoleRes, readRoleRes] = await Promise.all([
      pool.query<{ id: string }>(
        `insert into roles (company_id, code, name, description, is_system, is_active)
         values ($1, 'system_admin', 'System Administrator', 'Full access', true, true) returning id`,
        [companyId],
      ),
      pool.query<{ id: string }>(
        `insert into roles (company_id, code, name, description, is_system, is_active)
         values ($1, 'hr_manager', 'HR Manager', 'HR operations', true, true) returning id`,
        [companyId],
      ),
      pool.query<{ id: string }>(
        `insert into roles (company_id, code, name, description, is_system, is_active)
         values ($1, 'accountant', 'Accountant', 'Finance + bank verification', true, true) returning id`,
        [companyId],
      ),
      pool.query<{ id: string }>(
        `insert into roles (company_id, code, name, description, is_system, is_active)
         values ($1, 'hr_reader', 'HR Reader', 'Basic HR read only', false, true) returning id`,
        [companyId],
      ),
    ]);
    hrRoleId = hrRoleRes.rows[0]!.id;

    await Promise.all([
      pool.query(
        `insert into role_permissions (role_id, permission_code)
         select $1, code from permissions where code in ('system.access.all', 'identity.roles.manage', 'hr.employee.read', 'hr.employee.manage', 'hr.employee.sensitive.read', 'hr.employee.bank.verify')`,
        [adminRoleRes.rows[0]!.id],
      ),
      pool.query(
        `insert into role_permissions (role_id, permission_code)
         select $1, unnest($2::text[])`,
        [hrRoleId, hrManagerPermissionCodes],
      ),
      pool.query(
        `insert into role_permissions (role_id, permission_code)
         values ($1, 'hr.employee.bank.verify'), ($1, 'hr.employee.read')`,
        [accRoleRes.rows[0]!.id],
      ),
      pool.query(
        `insert into role_permissions (role_id, permission_code)
         values ($1, 'hr.employee.read')`,
        [readRoleRes.rows[0]!.id],
      ),
    ]);

    await Promise.all([
      pool.query(
        `insert into user_role_assignments (company_id, user_id, role_id) values ($1, $2, $3)`,
        [companyId, adminUserId, adminRoleRes.rows[0]!.id],
      ),
      pool.query(
        `insert into user_role_assignments (company_id, user_id, role_id) values ($1, $2, $3)`,
        [companyId, hrUserId, hrRoleId],
      ),
      pool.query(
        `insert into user_role_assignments (company_id, user_id, role_id) values ($1, $2, $3)`,
        [companyId, accUserId, accRoleRes.rows[0]!.id],
      ),
      pool.query(
        `insert into user_role_assignments (company_id, user_id, role_id) values ($1, $2, $3)`,
        [companyId, readUserId, readRoleRes.rows[0]!.id],
      ),
    ]);
  });

  afterAll(async () => {
    for (const storageName of createdStorageNames) {
      await rm(path.join(uploadRoot, storageName), { force: true }).catch(() => undefined);
    }
    await closeDatabase();
  });

  it('exercises full HR masters, employee lifecycle, DB constraints, biometric non-reuse, cycles, bank verification, and KYC vault', async () => {
    const app = createApp();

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
    const accSession = await loginAs(accEmail);
    const readSession = await loginAs(readEmail);
    const linkSession = await loginAs(linkEmail);
    const adminSession = await loginAs(adminEmail);

    // 1. Seeded lookups + default shift deactivation guard
    const lookupsRes = await hrSession.agent.get('/api/v1/hr/masters/lookups');
    expect(lookupsRes.status).toBe(200);
    const genDayShift = lookupsRes.body.data.shifts.find(
      (s: { code: string }) => s.code === 'GEN-DAY',
    );
    const salesDept = lookupsRes.body.data.departments.find(
      (d: { code: string }) => d.code === 'SALES',
    );
    expect(genDayShift).toBeDefined();
    expect(salesDept).toBeDefined();

    const defaultShiftDeactivate = await hrSession.agent
      .post(`/api/v1/hr/masters/shifts/${genDayShift.id}/toggle-active`)
      .set('Origin', origin)
      .set('X-CSRF-Token', hrSession.csrf)
      .send({ expectedVersion: genDayShift.rowVersion });
    expect(defaultShiftDeactivate.status).toBe(409);
    expect(defaultShiftDeactivate.body.error.code).toBe('DEFAULT_SHIFT_CANNOT_BE_DEACTIVATED');

    // Create designation
    const desigRes = await hrSession.agent
      .post('/api/v1/hr/masters/designations')
      .set('Origin', origin)
      .set('X-CSRF-Token', hrSession.csrf)
      .send({ code: 'FIRE-TECH', name: 'Fire Technician', departmentId: salesDept.id });
    expect(desigRes.status).toBe(201);
    const designationId = desigRes.body.data.designation.id as string;

    // 2. linkable-users gated by hr.employee.manage (403 for read-only)
    const linkableDenied = await readSession.agent.get('/api/v1/hr/employees/linkable-users');
    expect(linkableDenied.status).toBe(403);

    // 3. Create field technician with userId = NULL and leading-zero biometricUserId = '0042'
    const techRes = await hrSession.agent
      .post('/api/v1/hr/employees')
      .set('Origin', origin)
      .set('X-CSRF-Token', hrSession.csrf)
      .send({
        employeeCode: 'TECH-001',
        fullName: 'Ramesh Field Tech',
        employmentType: 'field_technician',
        employmentStatus: 'active',
        joiningDate: '2026-12-01',
        biometricUserId: '0042',
        branchId,
        departmentId: salesDept.id,
        designationId,
        defaultShiftId: genDayShift.id,
      });
    expect(techRes.status).toBe(201);
    const techId = techRes.body.data.employee.id as string;

    // Department in use by active employee cannot be deactivated (409 RESOURCE_IN_USE)
    const deptDeactivateRes = await hrSession.agent
      .post(`/api/v1/hr/masters/departments/${salesDept.id}/toggle-active`)
      .set('Origin', origin)
      .set('X-CSRF-Token', hrSession.csrf)
      .send({ expectedVersion: salesDept.rowVersion });
    expect(deptDeactivateRes.status).toBe(409);
    expect(deptDeactivateRes.body.error.code).toBe('RESOURCE_IN_USE');

    // 4. Create second employee linked to linkUserId with mismatched employeeCode + bank details
    const linkedEmpRes = await hrSession.agent
      .post('/api/v1/hr/employees')
      .set('Origin', origin)
      .set('X-CSRF-Token', hrSession.csrf)
      .send({
        employeeCode: 'HR-LINK-01',
        fullName: 'Linked Staff Member',
        userId: linkUserId,
        employmentType: 'permanent',
        employmentStatus: 'active',
        joiningDate: '2026-12-01',
        pan: 'ABCDE1234F',
        aadhaarLast4: '4321',
        bankAccountHolderName: 'Linked Staff Member',
        bankName: 'State Bank of India',
        bankAccountNumber: '123456789012',
        bankIfscCode: 'SBIN0001234',
        notes: 'Private HR note',
      });
    expect(linkedEmpRes.status).toBe(201);
    const linkedEmp = linkedEmpRes.body.data.employee;
    expect(linkedEmp.linkedUserCodeMismatch).toBe(true);
    expect(linkedEmp.bankVerificationStatus).toBe('pending_verification');

    // Self-service /me returns linked profile with masked bank and no notes
    const meRes = await linkSession.agent.get('/api/v1/hr/me');
    expect(meRes.status).toBe(200);
    expect(meRes.body.data.employee.employeeCode).toBe('HR-LINK-01');
    expect(meRes.body.data.employee.bankAccountNumberMasked).toBe('••••••••9012');
    expect('notes' in meRes.body.data.employee).toBe(false);

    // Manager hierarchy cycle detection
    const assignMgrRes = await hrSession.agent
      .patch(`/api/v1/hr/employees/${techId}`)
      .set('Origin', origin)
      .set('X-CSRF-Token', hrSession.csrf)
      .send({
        expectedVersion: techRes.body.data.employee.rowVersion,
        reportingManagerEmployeeId: linkedEmp.id,
      });
    expect(assignMgrRes.status).toBe(200);

    const cycleRes = await hrSession.agent
      .patch(`/api/v1/hr/employees/${linkedEmp.id}`)
      .set('Origin', origin)
      .set('X-CSRF-Token', hrSession.csrf)
      .send({
        expectedVersion: linkedEmp.rowVersion,
        reportingManagerEmployeeId: techId,
      });
    expect(cycleRes.status).toBe(422);

    // 5. Bank verification: hr_manager lacks permission (403), accountant verifies (200)
    const hrVerifyDenied = await hrSession.agent
      .post(`/api/v1/hr/employees/${linkedEmp.id}/bank/verify`)
      .set('Origin', origin)
      .set('X-CSRF-Token', hrSession.csrf)
      .send({});
    expect(hrVerifyDenied.status).toBe(403);

    const accVerifyRes = await accSession.agent
      .post(`/api/v1/hr/employees/${linkedEmp.id}/bank/verify`)
      .set('Origin', origin)
      .set('X-CSRF-Token', accSession.csrf)
      .send({});
    expect(accVerifyRes.status).toBe(200);
    expect(accVerifyRes.body.data.employee.pan).toBeUndefined();
    expect(accVerifyRes.body.data.employee.bankVerificationStatus).toBeUndefined();

    const hrDetailAfterVerify = await hrSession.agent.get(`/api/v1/hr/employees/${linkedEmp.id}`);
    expect(hrDetailAfterVerify.status).toBe(200);
    expect(hrDetailAfterVerify.body.data.employee.bankVerificationStatus).toBe('verified');

    // Admin self-update + self-verify triggers administratorOverride + management alert notification
    const adminEmpRes = await adminSession.agent
      .post('/api/v1/hr/employees')
      .set('Origin', origin)
      .set('X-CSRF-Token', adminSession.csrf)
      .send({
        employeeCode: 'HR-ADM-01',
        fullName: 'Admin Self Bank',
        employmentType: 'permanent',
        employmentStatus: 'active',
        joiningDate: '2026-12-01',
        bankAccountHolderName: 'Admin Self Bank',
        bankName: 'HDFC Bank',
        bankAccountNumber: '999900001111',
        bankIfscCode: 'HDFC0001234',
      });
    expect(adminEmpRes.status).toBe(201);
    const adminVerifyRes = await adminSession.agent
      .post(`/api/v1/hr/employees/${adminEmpRes.body.data.employee.id}/bank/verify`)
      .set('Origin', origin)
      .set('X-CSRF-Token', adminSession.csrf)
      .send({});
    expect(adminVerifyRes.status).toBe(200);
    const adminOverrideAudit = await pool.query<{ metadata: { administratorOverride?: boolean } }>(
      `select metadata from audit_events where company_id = $1 and action = 'hr.employee.bank_verified' and target_id = $2`,
      [companyId, adminEmpRes.body.data.employee.id],
    );
    expect(adminOverrideAudit.rows[0]?.metadata.administratorOverride).toBe(true);

    // 6. Exited employee + exitedWithActiveLogin + biometric non-reuse
    const exitRes = await hrSession.agent
      .patch(`/api/v1/hr/employees/${linkedEmp.id}`)
      .set('Origin', origin)
      .set('X-CSRF-Token', hrSession.csrf)
      .send({
        expectedVersion: accVerifyRes.body.data.employee.rowVersion,
        employmentStatus: 'exited',
        exitDate: '2026-12-05',
      });
    expect(exitRes.status).toBe(200);
    expect(exitRes.body.data.employee.exitedWithActiveLogin).toBe(true);

    // Biometric ID '0042' cannot be reused even after exit
    await hrSession.agent
      .patch(`/api/v1/hr/employees/${techId}`)
      .set('Origin', origin)
      .set('X-CSRF-Token', hrSession.csrf)
      .send({
        expectedVersion: assignMgrRes.body.data.employee.rowVersion,
        employmentStatus: 'exited',
        exitDate: '2026-12-05',
      });
    const bioCollisionRes = await hrSession.agent
      .post('/api/v1/hr/employees')
      .set('Origin', origin)
      .set('X-CSRF-Token', hrSession.csrf)
      .send({
        employeeCode: 'TECH-002',
        fullName: 'New Technician',
        employmentType: 'field_technician',
        employmentStatus: 'active',
        joiningDate: '2026-12-06',
        biometricUserId: '0042',
      });
    expect(bioCollisionRes.status).toBe(409);
    expect(bioCollisionRes.body.error.code).toBe('BIOMETRIC_ID_IN_USE');

    // 7. DB CHECK constraints directly verified
    await expect(
      pool.query(
        `insert into hr_employees (company_id, employee_code, full_name, joining_date, employment_status)
         values ($1, 'CHK-1', 'Missing Exit', '2026-12-01', 'exited')`,
        [companyId],
      ),
    ).rejects.toThrow();
    await expect(
      pool.query(
        `insert into hr_employees (company_id, employee_code, full_name, joining_date, aadhaar_last4)
         values ($1, 'CHK-2', 'Bad Aadhaar', '2026-12-01', '12AB')`,
        [companyId],
      ),
    ).rejects.toThrow();

    // 8. KYC Document Vault: upload, 409 DUPLICATE_UPLOAD, download audit, ON DELETE RESTRICT, archive
    const pdfBuf = makeMinimalPdfBuffer('HR-KYC-DOC-1');
    const uploadRes = await hrSession.agent
      .post(`/api/v1/hr/employees/${techId}/documents`)
      .set('Origin', origin)
      .set('X-CSRF-Token', hrSession.csrf)
      .field('documentType', 'pan_card')
      .field('title', 'Ramesh PAN Card')
      .attach('file', pdfBuf, { filename: 'pan.pdf', contentType: 'application/pdf' });
    expect(uploadRes.status).toBe(201);
    const docId = uploadRes.body.data.document.id as string;
    expect('storageName' in uploadRes.body.data.document).toBe(false);

    const dbDocRow = await pool.query<{ storage_name: string }>(
      `select storage_name from hr_employee_documents where id = $1`,
      [docId],
    );
    if (dbDocRow.rows[0]?.storage_name) {
      createdStorageNames.push(dbDocRow.rows[0].storage_name);
    }

    // Duplicate upload returns 409 DUPLICATE_UPLOAD
    const dupUploadRes = await hrSession.agent
      .post(`/api/v1/hr/employees/${techId}/documents`)
      .set('Origin', origin)
      .set('X-CSRF-Token', hrSession.csrf)
      .field('documentType', 'pan_card')
      .field('title', 'Duplicate PAN Card')
      .attach('file', pdfBuf, { filename: 'pan-dup.pdf', contentType: 'application/pdf' });
    expect(dupUploadRes.status).toBe(409);
    expect(dupUploadRes.body.error.code).toBe('DUPLICATE_UPLOAD');

    // Download streams private file & writes hr.document.downloaded audit event
    const dlRes = await hrSession.agent.get(
      `/api/v1/hr/employees/${techId}/documents/${docId}/download`,
    );
    expect(dlRes.status).toBe(200);
    const dlAudit = await pool.query<{ action: string }>(
      `select action from audit_events where company_id = $1 and action = 'hr.document.downloaded' and target_id = $2`,
      [companyId, techId],
    );
    expect(dlAudit.rowCount).toBeGreaterThanOrEqual(1);

    // ON DELETE RESTRICT prevents hard deleting hr_employees row while KYC document exists
    await expect(
      pool.query(`delete from hr_employees where id = $1`, [techId]),
    ).rejects.toThrow();

    // Archive succeeds
    const archiveRes = await hrSession.agent
      .post(`/api/v1/hr/employees/${techId}/documents/${docId}/archive`)
      .set('Origin', origin)
      .set('X-CSRF-Token', hrSession.csrf)
      .send({});
    expect(archiveRes.status).toBe(200);
    expect(archiveRes.body.data.document.isArchived).toBe(true);

    // 9. Module gate returns 404 MODULE_DISABLED when disabled
    const prevHr = activeCompanyProfile.enabledModules.hr;
    (activeCompanyProfile.enabledModules as CompanyProfile['enabledModules']).hr = false;
    try {
      const disabledRes = await hrSession.agent.get('/api/v1/hr/employees');
      expect(disabledRes.status).toBe(404);
      expect(disabledRes.body.error.code).toBe('MODULE_DISABLED');
    } finally {
      (activeCompanyProfile.enabledModules as CompanyProfile['enabledModules']).hr = prevHr;
    }

    // 10. Verify admin removal of an hr.* grant from hr_manager is preserved (not re-granted)
    await pool.query(
      `delete from role_permissions where role_id = $1 and permission_code = 'hr.employee.import'`,
      [hrRoleId],
    );
    await db.transaction(async (tx) => {
      await seedDefaultHrMastersInTx(tx, { companyId });
    });
    const remainingPerms = await pool.query<{ permission_code: string }>(
      `select permission_code from role_permissions where role_id = $1`,
      [hrRoleId],
    );
    expect(remainingPerms.rows.map((r) => r.permission_code)).not.toContain(
      'hr.employee.import',
    );
    expect(remainingPerms.rows.map((r) => r.permission_code)).not.toContain(
      'hr.employee.bank.verify',
    );
  });
});
