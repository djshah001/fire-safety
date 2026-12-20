import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { activeCompanyProfile } from './config/profiles/index.js';
import { permissionCatalog } from './core/security/permissions.js';
import { hashPassword } from './core/security/password.js';
import { closeDatabase, db, pool } from './infrastructure/database/db.js';
import { assertSchemaUpToDate } from './infrastructure/database/schemaVersion.js';
import { recordAuditEvent } from './modules/platform/auditWriter.js';
import { processMonthlyAdminOverrideReports } from './modules/platform/overrideReport.js';
import { cleanupTestAuditEvents } from './test-helpers/cleanupAuditEvents.js';

const ORIGIN = 'http://localhost:5173';
const PASSWORD = 'AdminControlsTest123!';
const COMPANY_NAME = 'Admin Controls Integration Test Co';

function csrfFrom(res: request.Response): string {
  const raw = res.headers['set-cookie'];
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const prefix = `${env.CSRF_COOKIE_NAME}=`;
  const found = list.find((c) => c.startsWith(prefix));
  if (!found) throw new Error('CSRF cookie missing.');
  return decodeURIComponent(found.split(';', 1)[0]!.slice(prefix.length));
}

async function loginAs(app: ReturnType<typeof createApp>, email: string) {
  const agent = request.agent(app);
  const res = await agent
    .post('/api/v1/auth/login')
    .set('Origin', ORIGIN)
    .send({ email, password: PASSWORD });
  expect(res.status).toBe(200);
  const csrf = csrfFrom(res);
  return {
    get: (url: string) => agent.get(url).set('Origin', ORIGIN),
    post: (url: string, body?: Record<string, unknown>) =>
      agent.post(url).set('Origin', ORIGIN).set('X-CSRF-Token', csrf).send(body ?? {}),
    put: (url: string, body?: Record<string, unknown>) =>
      agent.put(url).set('Origin', ORIGIN).set('X-CSRF-Token', csrf).send(body ?? {}),
    patch: (url: string, body?: Record<string, unknown>) =>
      agent.patch(url).set('Origin', ORIGIN).set('X-CSRF-Token', csrf).send(body ?? {}),
  };
}

describe('Workstreams 1 & 2 — Admin Compensating Controls & Schema Guard Integration (PostgreSQL *_test)', () => {
  const app = createApp();
  let companyId = '';
  let admin1Id = '';
  let admin2Id = '';
  let mgmtId = '';
  let salesId = '';
  let adminRoleId = '';
  let mgmtRoleId = '';
  let salesRoleId = '';

  const admin1Email = 'ac-admin1@example.test';
  const admin2Email = 'ac-admin2@example.test';
  const mgmtEmail = 'ac-mgmt@example.test';
  const salesEmail = 'ac-sales@example.test';

  async function cleanupCompany(targetCompanyId: string) {
    await cleanupTestAuditEvents(pool, targetCompanyId);
    const statements = [
      'delete from admin_override_countersigns where company_id = $1',
      'delete from notification_deliveries where company_id = $1',
      'delete from notifications where company_id = $1',
      'delete from outbox_jobs where company_id = $1',
      'delete from purchase_order_dispatches where company_id = $1',
      'delete from purchase_order_lines where company_id = $1',
      'delete from purchase_order_revisions where company_id = $1',
      'delete from purchase_orders where company_id = $1',
      'delete from vendors where company_id = $1',
      'delete from item_rate_versions where company_id = $1',
      'delete from item_brand_offerings where company_id = $1',
      'delete from items where company_id = $1',
      'delete from item_categories where company_id = $1',
      'delete from units where company_id = $1',
      'delete from document_counters where company_id = $1',
      'delete from idempotency_records where company_id = $1',
      'delete from task_reassignment_logs where company_id = $1',
      'delete from company_holidays where company_id = $1',
      'delete from company_commercial_settings where company_id = $1',
      'delete from auth_sessions where user_id in (select id from users where company_id = $1)',
      'delete from user_role_assignments where company_id = $1',
      'delete from role_permissions where role_id in (select id from roles where company_id = $1)',
      'delete from roles where company_id = $1',
      'delete from users where company_id = $1',
    ];
    for (const stmt of statements) {
      await pool.query(stmt, [targetCompanyId]);
    }
  }

  beforeAll(async () => {
    const existing = await pool.query<{ id: string }>(
      'select id from companies where name = $1 limit 1',
      [COMPANY_NAME],
    );
    if (existing.rows[0]) {
      companyId = existing.rows[0].id;
      await cleanupCompany(companyId);
    } else {
      companyId = randomUUID();
      await pool.query('insert into companies (id, name) values ($1, $2)', [
        companyId,
        COMPANY_NAME,
      ]);
    }

    // Ensure permissions catalog entries exist
    for (const [code, description] of Object.entries(permissionCatalog)) {
      await pool.query(
        'insert into permissions (code, description) values ($1, $2) on conflict (code) do nothing',
        [code, description],
      );
    }

    adminRoleId = randomUUID();
    mgmtRoleId = randomUUID();
    salesRoleId = randomUUID();
    await pool.query(
      `insert into roles (id, company_id, code, name, is_system, is_active) values
       ($1, $4, 'system_admin', 'System Administrator', true, true),
       ($2, $4, 'management', 'Management Director', true, true),
       ($3, $4, 'sales_executive', 'Sales Executive', true, true)`,
      [adminRoleId, mgmtRoleId, salesRoleId, companyId],
    );

    for (const code of Object.keys(permissionCatalog)) {
      await pool.query(
        'insert into role_permissions (role_id, permission_code) values ($1, $2) on conflict do nothing',
        [adminRoleId, code],
      );
    }
    for (const code of ['project.read', 'finance.invoice.approve']) {
      await pool.query(
        'insert into role_permissions (role_id, permission_code) values ($1, $2) on conflict do nothing',
        [mgmtRoleId, code],
      );
    }
    await pool.query(
      'insert into role_permissions (role_id, permission_code) values ($1, $2) on conflict do nothing',
      [salesRoleId, 'crm.lead.read'],
    );

    const passwordHash = await hashPassword(PASSWORD);
    admin1Id = randomUUID();
    admin2Id = randomUUID();
    mgmtId = randomUUID();
    salesId = randomUUID();
    await pool.query(
      `insert into users (id, company_id, name, email, email_normalized, password_hash, status, must_change_password) values
       ($1, $5, 'Admin Alpha', $6, $6, $10, 'active', false),
       ($2, $5, 'Admin Beta', $7, $7, $10, 'active', false),
       ($3, $5, 'Director Gamma', $8, $8, $10, 'active', false),
       ($4, $5, 'Sales Delta', $9, $9, $10, 'active', false)`,
      [
        admin1Id,
        admin2Id,
        mgmtId,
        salesId,
        companyId,
        admin1Email,
        admin2Email,
        mgmtEmail,
        salesEmail,
        passwordHash,
      ],
    );

    await pool.query(
      `insert into user_role_assignments (company_id, user_id, role_id) values
       ($1, $2, $3),
       ($1, $4, $3),
       ($1, $5, $6),
       ($1, $7, $8)`,
      [companyId, admin1Id, adminRoleId, admin2Id, mgmtId, mgmtRoleId, salesId, salesRoleId],
    );

    await pool.query(
      `insert into company_commercial_settings (
         company_id, legal_name, trade_name, document_number_prefix, admin_override_dual_approval_threshold
       ) values ($1, $2, $3, $4, '500000.00')`,
      [
        companyId,
        activeCompanyProfile.defaults.defaultLegalName,
        activeCompanyProfile.defaults.defaultTradeName,
        activeCompanyProfile.defaults.defaultDocumentPrefix,
      ],
    );
  });

  afterAll(async () => {
    if (companyId) {
      await cleanupCompany(companyId);
      await pool.query('delete from companies where id = $1', [companyId]);
    }
    await closeDatabase();
  });

  it('passes startup schema guard and exposes synced schemaVersion on GET /api/v1/health', async () => {
    const status = await assertSchemaUpToDate({ pool });
    expect(status.upToDate).toBe(true);
    expect(status.schemaVersion).toBe('0065_brochure_and_boq_pdf_layout_settings');

    const healthRes = await request(app).get('/api/v1/health');
    expect(healthRes.status).toBe(200);
    expect(healthRes.body.data).toMatchObject({
      status: 'ok',
      schemaVersion: '0065_brochure_and_boq_pdf_layout_settings',
      pendingMigrationCount: 0,
    });
  });

  it('blocks UPDATE, DELETE, and TRUNCATE on audit_events with SQLSTATE 55000', async () => {
    const eventId = randomUUID();
    await pool.query(
      `insert into audit_events (id, company_id, actor_user_id, action, target_type, target_id, request_id, metadata)
       values ($1, $2, $3, 'test.immutable', 'company', $2, 'req-imm', '{}'::jsonb)`,
      [eventId, companyId, admin1Id],
    );

    await expect(
      pool.query('update audit_events set action = $1 where id = $2', ['tampered', eventId]),
    ).rejects.toMatchObject({ code: '55000' });

    await expect(
      pool.query('delete from audit_events where id = $1', [eventId]),
    ).rejects.toMatchObject({ code: '55000' });

    await expect(pool.query('truncate table audit_events')).rejects.toMatchObject({
      code: '55000',
    });
  });

  it('triggers real-time alerts to non-actor management/admins and logs unmonitored fallback when none exist', async () => {
    await recordAuditEvent(db, {
      companyId,
      actorUserId: admin1Id,
      action: 'test.override.alert',
      targetType: 'company',
      targetId: companyId,
      requestId: 'req-override-alert-1',
      metadata: { administratorOverride: true },
    });

    const notifRows = await pool.query<{ recipient_user_id: string; type: string }>(
      `select recipient_user_id, type from notifications
       where company_id = $1 and type = 'security.admin_override_alert'`,
      [companyId],
    );
    const recipients = new Set(notifRows.rows.map((r) => r.recipient_user_id));
    expect(recipients.has(admin1Id)).toBe(false);
    expect(recipients.has(admin2Id)).toBe(true);
    expect(recipients.has(mgmtId)).toBe(true);
    expect(recipients.has(salesId)).toBe(false);

    const outboxRows = await pool.query<{ payload: { recipients: string[] } }>(
      `select payload from outbox_jobs
       where company_id = $1 and type = 'platform.admin_override_alert'`,
      [companyId],
    );
    expect(outboxRows.rowCount).toBe(1);
    expect(outboxRows.rows[0]?.payload.recipients).toEqual(
      expect.arrayContaining([admin2Email, mgmtEmail]),
    );

    // Temporarily put other admin/mgmt users on leave to verify zero-recipient unmonitored fallback
    const todayIst = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    await pool.query(
      `update users set is_on_leave = true, leave_start_date = $2, leave_end_date = $2
       where id = any($1)`,
      [[admin2Id, mgmtId], todayIst],
    );
    try {
      await recordAuditEvent(db, {
        companyId,
        actorUserId: admin1Id,
        action: 'test.override.unmonitored_check',
        targetType: 'company',
        targetId: companyId,
        requestId: 'req-unmonitored-1',
        metadata: { administratorOverride: true },
      });
      const fallbackAudit = await pool.query<{ action: string }>(
        `select action from audit_events
         where company_id = $1 and action = 'security.admin_override_unmonitored'`,
        [companyId],
      );
      expect(fallbackAudit.rowCount).toBeGreaterThanOrEqual(1);
    } finally {
      await pool.query(
        `update users set is_on_leave = false, leave_start_date = null, leave_end_date = null
         where id = any($1)`,
        [[admin2Id, mgmtId]],
      );
    }
  });

  it('enqueues zero-override monthly liveness email once per month and gates override-report endpoint', async () => {
    // Use a future anchor month whose prior month (2027-01) has zero overrides in this company
    const run1 = await processMonthlyAdminOverrideReports(new Date('2027-02-02T10:00:00.000Z'));
    expect(run1.reportsEnqueued).toBeGreaterThanOrEqual(1);

    const reportJobs = await pool.query<{ dedup_key: string; payload: { month: string; totalOverrides: number } }>(
      `select dedup_key, payload from outbox_jobs
       where company_id = $1 and type = 'platform.monthly_override_report' and dedup_key = $2`,
      [companyId, `monthly_override_report:${companyId}:2027-01`],
    );
    expect(reportJobs.rowCount).toBe(1);
    expect(reportJobs.rows[0]?.payload.totalOverrides).toBe(0);

    // Repeat run is deduplicated cleanly
    const run2 = await processMonthlyAdminOverrideReports(new Date('2027-02-02T11:00:00.000Z'));
    expect(run2.reportsEnqueued).toBe(0);

    const mgmtSession = await loginAs(app, mgmtEmail);
    const salesSession = await loginAs(app, salesEmail);

    const currentIstMonth = new Date()
      .toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
      .slice(0, 7);

    const mgmtRes = await mgmtSession.get(
      `/api/v1/admin/audit-logs/override-report?month=${currentIstMonth}&format=json`,
    );
    expect(mgmtRes.status).toBe(200);
    expect(mgmtRes.body.data.report.totalOverrides).toBeGreaterThanOrEqual(1);

    const csvRes = await mgmtSession.get(
      `/api/v1/admin/audit-logs/override-report?month=${currentIstMonth}&format=csv`,
    );
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers['content-type']).toContain('text/csv');

    const salesRes = await salesSession.get(
      `/api/v1/admin/audit-logs/override-report?month=${currentIstMonth}`,
    );
    expect(salesRes.status).toBe(403);
  });

  it('enforces dual-approval countersignature on high-value PO self-approvals and sensitive admin identity actions', async () => {
    const admin1Session = await loginAs(app, admin1Email);
    const mgmtSession = await loginAs(app, mgmtEmail);

    // Seed minimal vendor and 2 submitted POs (below & above 500,000) prepared by admin1
    const vendorId = randomUUID();
    await pool.query(
      `insert into vendors (id, company_id, code, display_name, display_name_normalized, approval_status, status, created_by_user_id)
       values ($1, $2, 'VEN-AC-01', 'Dual Test Vendor', 'dual test vendor', 'active', 'active', $3)`,
      [vendorId, companyId, admin1Id],
    );

    const createSubmittedPo = async (poNumber: string, total: string) => {
      const poId = randomUUID();
      const revId = randomUUID();
      await pool.query(
        `insert into purchase_orders (
           id, company_id, po_number, vendor_id, title, payment_terms, delivery_terms, delivery_location,
           status, subtotal, tax_amount, grand_total, created_by_user_id
         ) values ($1, $2, $3, $4, 'Test PO', 'Net 30', 'Standard Freight', 'Warehouse', 'pending_approval', $5, '0.00', $5, $6)`,
        [poId, companyId, poNumber, vendorId, total, admin1Id],
      );
      await pool.query(
        `insert into purchase_order_revisions (id, company_id, purchase_order_id, revision_number, status, subtotal, tax_amount, grand_total, prepared_by_user_id, submitted_at)
         values ($1, $2, $3, 0, 'submitted', $4, '0.00', $4, $5, now())`,
        [revId, companyId, poId, total, admin1Id],
      );
      return { poId, revId };
    };

    const lowPo = await createSubmittedPo('PO-AC-LOW', '10000.00');
    const highPo = await createSubmittedPo('PO-AC-HIGH', '600000.00');

    // 1. Below threshold -> succeeds immediately with admin override
    const lowRes = await admin1Session.post(`/api/v1/procurement/purchase-orders/${lowPo.poId}/approve`, {
      expectedVersion: 1,
      notes: 'Urgent low-value override',
    });
    expect(lowRes.status).toBe(200);
    expect(lowRes.body.data.revision.status).toBe('approved');

    // 2. Above threshold -> returns 409 DUAL_APPROVAL_REQUIRED with countersignId
    const highBlocked = await admin1Session.post(`/api/v1/procurement/purchase-orders/${highPo.poId}/approve`, {
      expectedVersion: 1,
      notes: 'High-value admin override',
    });
    expect(highBlocked.status).toBe(409);
    expect(highBlocked.body.error.code).toBe('DUAL_APPROVAL_REQUIRED');
    const poCountersignId = highBlocked.body.error.details.countersignId as string;
    expect(poCountersignId).toBeTruthy();

    // Self-countersign by initiator must fail 403
    const selfSign = await admin1Session.post(`/api/v1/approvals/dual-approvals/${poCountersignId}/approve`, {
      reason: 'Trying self countersign',
    });
    expect(selfSign.status).toBe(403);

    // Director (management) countersigns -> 200
    const mgmtSign = await mgmtSession.post(`/api/v1/approvals/dual-approvals/${poCountersignId}/approve`, {
      reason: 'Verified quotation and budget alignment',
    });
    expect(mgmtSign.status).toBe(200);

    // Re-attempt high-value PO approval -> 200 with countersignId recorded in audit metadata
    const highOk = await admin1Session.post(`/api/v1/procurement/purchase-orders/${highPo.poId}/approve`, {
      expectedVersion: 1,
      notes: 'High-value admin override',
    });
    expect(highOk.status).toBe(200);

    const poAudit = await pool.query<{ metadata: { countersignId?: string; administratorOverride?: boolean } }>(
      `select metadata from audit_events where company_id = $1 and target_id = $2 and action = 'procurement.purchase_order_revision_approved'`,
      [companyId, highPo.revId],
    );
    expect(poAudit.rows[0]?.metadata.administratorOverride).toBe(true);
    expect(poAudit.rows[0]?.metadata.countersignId).toBe(poCountersignId);

    // 3. Admin self role update requires dual approval -> 409 before countersign, 200 after
    const admin1VerRes = await pool.query<{ row_version: number }>(
      'select row_version from users where id = $1',
      [admin1Id],
    );
    const admin1Ver = admin1VerRes.rows[0]!.row_version;
    const roleBlocked = await admin1Session.put(`/api/v1/admin/users/${admin1Id}/roles`, {
      rowVersion: admin1Ver,
      roleIds: [adminRoleId, mgmtRoleId],
      reason: 'Need management visibility',
    });
    expect(roleBlocked.status).toBe(409);
    expect(roleBlocked.body.error.code).toBe('DUAL_APPROVAL_REQUIRED');
    const roleCountersignId = roleBlocked.body.error.details.countersignId as string;

    const signRole = await mgmtSession.post(`/api/v1/approvals/dual-approvals/${roleCountersignId}/approve`, {
      reason: 'Approved role adjustment for audit duty',
    });
    expect(signRole.status).toBe(200);

    const roleOk = await admin1Session.put(`/api/v1/admin/users/${admin1Id}/roles`, {
      rowVersion: admin1Ver,
      roleIds: [adminRoleId, mgmtRoleId],
      reason: 'Need management visibility',
    });
    expect(roleOk.status).toBe(200);

    // Re-login after role change revoked sessions, then test disabling another active system_admin (admin2)
    const admin1Refreshed = await loginAs(app, admin1Email);
    const admin2Ver = (
      await pool.query<{ row_version: number }>('select row_version from users where id = $1', [admin2Id])
    ).rows[0]!.row_version;

    const disableBlocked = await admin1Refreshed.post(`/api/v1/admin/users/${admin2Id}/disable`, {
      rowVersion: admin2Ver,
      reason: 'Second admin leaving company',
    });
    expect(disableBlocked.status).toBe(409);
    expect(disableBlocked.body.error.code).toBe('DUAL_APPROVAL_REQUIRED');
    const disableCountersignId = disableBlocked.body.error.details.countersignId as string;

    const signDisable = await mgmtSession.post(`/api/v1/approvals/dual-approvals/${disableCountersignId}/approve`, {
      reason: 'HR exit confirmed',
    });
    expect(signDisable.status).toBe(200);

    const disableOk = await admin1Refreshed.post(`/api/v1/admin/users/${admin2Id}/disable`, {
      rowVersion: admin2Ver,
      reason: 'Second admin leaving company',
    });
    expect(disableOk.status).toBe(200);
    expect(disableOk.body.data.user.status).toBe('disabled');
  });

  it('enforces RBAC, duplicate-date 409, optimistic rowVersion, deactivate/reactivate, and idempotent seed-defaults on /api/v1/admin/holidays', async () => {
    const adminSession = await loginAs(app, admin1Email);
    const salesSession = await loginAs(app, salesEmail);

    // 1. Non-admin without configuration.manage is blocked (403)
    const forbiddenList = await salesSession.get('/api/v1/admin/holidays?year=2027');
    expect(forbiddenList.status).toBe(403);
    const forbiddenCreate = await salesSession.post('/api/v1/admin/holidays', {
      holidayDate: '2027-06-15',
      name: 'Unauthorized Holiday',
      holidayType: 'company',
    });
    expect(forbiddenCreate.status).toBe(403);

    // 2. Seed defaults idempotently (2026: 1, 2027: 17)
    const seed2026 = await adminSession.post('/api/v1/admin/holidays/seed-defaults', { year: 2026 });
    expect(seed2026.status).toBe(200);
    expect(seed2026.body.data).toEqual({ insertedCount: 1, skippedCount: 0 });

    const seed2027First = await adminSession.post('/api/v1/admin/holidays/seed-defaults', { year: 2027 });
    expect(seed2027First.status).toBe(200);
    expect(seed2027First.body.data).toEqual({ insertedCount: 17, skippedCount: 0 });

    const seed2027Second = await adminSession.post('/api/v1/admin/holidays/seed-defaults', { year: 2027 });
    expect(seed2027Second.status).toBe(200);
    expect(seed2027Second.body.data).toEqual({ insertedCount: 0, skippedCount: 17 });

    // 3. Create custom holiday + duplicate date 409 HOLIDAY_DATE_EXISTS
    const createdRes = await adminSession.post('/api/v1/admin/holidays', {
      holidayDate: '2027-06-15',
      name: 'Annual Foundation Day',
      holidayType: 'company',
      notes: 'Company anniversary closure',
    });
    expect(createdRes.status).toBe(201);
    const createdHoliday = createdRes.body.data.holiday as {
      id: string;
      rowVersion: number;
      isActive: boolean;
      name: string;
    };
    expect(createdHoliday.rowVersion).toBe(1);
    expect(createdHoliday.isActive).toBe(true);

    const dupRes = await adminSession.post('/api/v1/admin/holidays', {
      holidayDate: '2027-06-15',
      name: 'Duplicate Date',
      holidayType: 'company',
    });
    expect(dupRes.status).toBe(409);
    expect(dupRes.body.error.code).toBe('HOLIDAY_DATE_EXISTS');

    // 4. PATCH enforces optimistic rowVersion & duplicate date check, then updates & toggles
    const staleRes = await adminSession.patch(`/api/v1/admin/holidays/${createdHoliday.id}`, {
      expectedVersion: 99,
      name: 'Stale Write',
    });
    expect(staleRes.status).toBe(409);

    const dupMoveRes = await adminSession.patch(`/api/v1/admin/holidays/${createdHoliday.id}`, {
      expectedVersion: 1,
      holidayDate: '2027-01-26',
    });
    expect(dupMoveRes.status).toBe(409);
    expect(dupMoveRes.body.error.code).toBe('HOLIDAY_DATE_EXISTS');

    const updatedRes = await adminSession.patch(`/api/v1/admin/holidays/${createdHoliday.id}`, {
      expectedVersion: 1,
      name: 'Foundation Day Revised',
      holidayType: 'regional',
    });
    expect(updatedRes.status).toBe(200);
    expect(updatedRes.body.data.holiday.rowVersion).toBe(2);
    expect(updatedRes.body.data.holiday.name).toBe('Foundation Day Revised');

    const deactivatedRes = await adminSession.patch(`/api/v1/admin/holidays/${createdHoliday.id}`, {
      expectedVersion: 2,
      isActive: false,
    });
    expect(deactivatedRes.status).toBe(200);
    expect(deactivatedRes.body.data.holiday.rowVersion).toBe(3);
    expect(deactivatedRes.body.data.holiday.isActive).toBe(false);

    // 5. includeInactive=false hides inactive row; includeInactive=true reveals it; re-seeding never overwrites customized row
    const activeOnlyList = await adminSession.get('/api/v1/admin/holidays?year=2027&includeInactive=false');
    expect(activeOnlyList.status).toBe(200);
    expect(
      (activeOnlyList.body.data.items as Array<{ id: string }>).some((h) => h.id === createdHoliday.id),
    ).toBe(false);

    const fullList = await adminSession.get('/api/v1/admin/holidays?year=2027&includeInactive=true');
    expect(fullList.status).toBe(200);
    expect(fullList.body.data.availableYears).toEqual([2026, 2027]);
    expect(fullList.body.data.workWeekDays.length).toBeGreaterThan(0);
    expect(
      (fullList.body.data.items as Array<{ id: string }>).some((h) => h.id === createdHoliday.id),
    ).toBe(true);
  });
});
