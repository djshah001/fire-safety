import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { hashPassword } from './core/security/password.js';
import { closeDatabase, pool } from './infrastructure/database/db.js';
import { cleanupTestAuditEvents } from './test-helpers/cleanupAuditEvents.js';
import { processApprovalEscalations } from './modules/platform/platform.jobs.js';

const origin = 'http://localhost:5173';
const adminEmail = 'pf-admin@example.test';
const salesEmail = 'pf-sales@example.test';
const sales2Email = 'pf-sales2@example.test';
const testPassword = 'PlatformTestPassword123!';

function csrfFrom(response: request.Response) {
  const setCookie = response.headers['set-cookie'];
  const cookies = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  const csrfCookie = cookies.find((cookie) => cookie.startsWith('fs_csrf='));
  if (!csrfCookie) throw new Error('CSRF cookie was not returned.');
  return decodeURIComponent(csrfCookie.split(';', 1)[0]!.slice('fs_csrf='.length));
}

describe('Platform Finalization — PostgreSQL Integration Tests', () => {
  let companyId = '';
  let adminUserId = '';
  let serviceCategoryId = '';
  let purposeId = '';
  let sectorId = '';

  beforeAll(async () => {
    const passwordHash = await hashPassword(testPassword);

    // Ensure isolated test company + users exist cleanly
    const existingCo = await pool.query<{ id: string }>(
      `select id from companies where name = 'Platform Integration Co' limit 1`,
    );
    if (existingCo.rowCount && existingCo.rows[0]) {
      companyId = existingCo.rows[0].id;
    } else {
      const coInsert = await pool.query<{ id: string }>(
        `insert into companies (name) values ('Platform Integration Co') returning id`,
      );
      companyId = coInsert.rows[0]!.id;
    }

    // Cleanup prior fixtures ONLY for this isolated company
    await pool.query(`delete from notifications where company_id = $1`, [companyId]);
    await pool.query(`delete from approval_escalation_logs where company_id = $1`, [companyId]);
    await pool.query(`delete from notification_deliveries where company_id = $1`, [companyId]);
    await pool.query(`delete from outbox_jobs where company_id = $1`, [companyId]);
    await cleanupTestAuditEvents(pool, companyId);
    await pool.query(`delete from opportunity_members where company_id = $1`, [companyId]);
    await pool.query(`delete from opportunities where company_id = $1`, [companyId]);
    await pool.query(`delete from crm_activities where company_id = $1`, [companyId]);
    await pool.query(`delete from lead_members where company_id = $1`, [companyId]);
    await pool.query(`delete from leads where company_id = $1`, [companyId]);
    await pool.query(`delete from customer_contacts where company_id = $1`, [companyId]);
    await pool.query(`delete from sites where company_id = $1`, [companyId]);
    await pool.query(`delete from customers where company_id = $1`, [companyId]);
    await pool.query(`delete from branches where company_id = $1`, [companyId]);
    await pool.query(`delete from company_commercial_settings where company_id = $1`, [companyId]);
    await pool.query(`delete from task_reassignment_logs where company_id = $1`, [companyId]);
    await pool.query(
      `delete from auth_sessions where user_id in (select id from users where company_id = $1)`,
      [companyId],
    );
    await pool.query(`delete from user_role_assignments where company_id = $1`, [companyId]);
    await pool.query(`delete from role_permissions where role_id in (select id from roles where company_id = $1)`, [companyId]);
    await pool.query(`delete from roles where company_id = $1`, [companyId]);
    await pool.query(`delete from users where company_id = $1`, [companyId]);

    // Seed Branch, Roles, Users, and CRM Masters for isolated company
    await pool.query(
      `insert into branches (company_id, code, name, is_active) values ($1, 'HQ', 'Head Office', true)`,
      [companyId],
    );

    const adminRes = await pool.query<{ id: string }>(
      `insert into users (company_id, employee_code, name, email, email_normalized, password_hash, status, must_change_password)
       values ($1, 'EMP-A1', 'Platform Admin', $2, $2, $3, 'active', false) returning id`,
      [companyId, adminEmail, passwordHash],
    );
    adminUserId = adminRes.rows[0]!.id;

    const adminRoleRes = await pool.query<{ id: string }>(
      `insert into roles (company_id, code, name, description, is_system, is_active)
       values ($1, 'system_admin', 'System Administrator', 'Full access', true, true) returning id`,
      [companyId],
    );
    const salesRoleRes = await pool.query<{ id: string }>(
      `insert into roles (company_id, code, name, description, is_system, is_active)
       values ($1, 'sales_executive', 'Sales Executive', 'CRM access', true, true) returning id`,
      [companyId],
    );

    await pool.query(
      `insert into role_permissions (role_id, permission_code)
       select $1, code from permissions where code in (
         'system.access.all', 'identity.users.read', 'identity.users.manage', 'identity.roles.manage',
         'configuration.manage', 'jobs.read', 'crm.customer.read', 'crm.customer_master.manage',
         'crm.customer.merge', 'crm.lead.read', 'crm.lead.write', 'crm.lead.qualify', 'crm.opportunity.read'
       )`,
      [adminRoleRes.rows[0]!.id],
    );
    await pool.query(
      `insert into role_permissions (role_id, permission_code)
       select $1, code from permissions where code in (
         'crm.customer.read', 'crm.customer_master.manage', 'crm.lead.read', 'crm.lead.write',
         'crm.lead.qualify', 'crm.opportunity.read'
       )`,
      [salesRoleRes.rows[0]!.id],
    );

    await pool.query(
      `insert into user_role_assignments (company_id, user_id, role_id) values ($1, $2, $3)`,
      [companyId, adminUserId, adminRoleRes.rows[0]!.id],
    );

    const sales1Res = await pool.query<{ id: string }>(
      `insert into users (company_id, employee_code, name, email, email_normalized, password_hash, status, must_change_password)
       values ($1, 'EMP-S1', 'Sales Rep One', $2, $2, $3, 'active', false) returning id`,
      [companyId, salesEmail, passwordHash],
    );
    const sales2Res = await pool.query<{ id: string }>(
      `insert into users (company_id, employee_code, name, email, email_normalized, password_hash, status, must_change_password)
       values ($1, 'EMP-S2', 'Sales Rep Two', $2, $2, $3, 'active', false) returning id`,
      [companyId, sales2Email, passwordHash],
    );
    await pool.query(
      `insert into user_role_assignments (company_id, user_id, role_id) values ($1, $2, $4), ($1, $3, $4)`,
      [companyId, sales1Res.rows[0]!.id, sales2Res.rows[0]!.id, salesRoleRes.rows[0]!.id],
    );

    await pool.query(`delete from market_sectors where company_id = $1`, [companyId]);
    await pool.query(`delete from lead_purposes where company_id = $1`, [companyId]);
    await pool.query(`delete from service_categories where company_id = $1`, [companyId]);

    serviceCategoryId = (
      await pool.query<{ id: string }>(
        `insert into service_categories (company_id, code, name, name_normalized, status, created_by_user_id)
         values ($1, 'SPRINKLER', 'Sprinkler System', 'sprinkler system', 'active', $2) returning id`,
        [companyId, adminUserId],
      )
    ).rows[0]!.id;

    purposeId = (
      await pool.query<{ id: string }>(
        `insert into lead_purposes (company_id, code, name, name_normalized, status, created_by_user_id)
         values ($1, 'NEW_PROJ', 'New Installation', 'new installation', 'active', $2) returning id`,
        [companyId, adminUserId],
      )
    ).rows[0]!.id;

    sectorId = (
      await pool.query<{ id: string }>(
        `insert into market_sectors (company_id, code, name, name_normalized, status, created_by_user_id)
         values ($1, 'IND', 'Industrial', 'industrial', 'active', $2) returning id`,
        [companyId, adminUserId],
      )
    ).rows[0]!.id;
  });

  afterAll(async () => {
    if (companyId) {
      await pool.query(`delete from notifications where company_id = $1`, [companyId]);
      await pool.query(`delete from approval_escalation_logs where company_id = $1`, [companyId]);
      await pool.query(`delete from outbox_jobs where company_id = $1`, [companyId]);
      await cleanupTestAuditEvents(pool, companyId);
      await pool.query(`delete from opportunity_members where company_id = $1`, [companyId]);
      await pool.query(`delete from opportunities where company_id = $1`, [companyId]);
      await pool.query(`delete from crm_activities where company_id = $1`, [companyId]);
      await pool.query(`delete from lead_members where company_id = $1`, [companyId]);
      await pool.query(`delete from leads where company_id = $1`, [companyId]);
      await pool.query(`delete from customer_contacts where company_id = $1`, [companyId]);
      await pool.query(`delete from sites where company_id = $1`, [companyId]);
      await pool.query(`delete from customers where company_id = $1`, [companyId]);
      await pool.query(`delete from branches where company_id = $1`, [companyId]);
      await pool.query(`delete from company_commercial_settings where company_id = $1`, [companyId]);
      await pool.query(`delete from task_reassignment_logs where company_id = $1`, [companyId]);
      await pool.query(
        `delete from auth_sessions where user_id in (select id from users where company_id = $1)`,
        [companyId],
      );
      await pool.query(`delete from user_role_assignments where company_id = $1`, [companyId]);
      await pool.query(`delete from role_permissions where role_id in (select id from roles where company_id = $1)`, [companyId]);
      await pool.query(`delete from roles where company_id = $1`, [companyId]);
      await pool.query(`delete from market_sectors where company_id = $1`, [companyId]);
      await pool.query(`delete from lead_purposes where company_id = $1`, [companyId]);
      await pool.query(`delete from service_categories where company_id = $1`, [companyId]);
      await pool.query(`delete from users where company_id = $1`, [companyId]);
      await pool.query(`delete from companies where id = $1`, [companyId]);
    }
    await closeDatabase();
  });

  it('enforces scoped search redaction, customer merge, lead reopen, offboarding cascade, branches & company settings', async () => {
    const app = createApp();
    const admin = request.agent(app);
    const sales1 = request.agent(app);

    const adminLogin = await admin
      .post('/api/v1/auth/login')
      .set('Origin', origin)
      .send({ email: adminEmail, password: testPassword });
    expect(adminLogin.status).toBe(200);
    const adminCsrf = csrfFrom(adminLogin);

    const salesLogin = await sales1
      .post('/api/v1/auth/login')
      .set('Origin', origin)
      .send({ email: salesEmail, password: testPassword });
    expect(salesLogin.status).toBe(200);
    const salesCsrf = csrfFrom(salesLogin);
    const sales1Id = salesLogin.body.data.user.id as string;

    const sales2Row = await pool.query<{ id: string }>(
      `select id from users where company_id = $1 and email = $2`,
      [companyId, sales2Email],
    );
    const sales2Id = sales2Row.rows[0]!.id;

    // 1. Create two duplicate customers via Admin
    const custARes = await admin
      .post('/api/v1/crm/customers')
      .set('Origin', origin)
      .set('X-CSRF-Token', adminCsrf)
      .send({
        displayName: 'Alpha Fire Solutions Dup',
        customerType: 'business',
        contacts: [{ name: 'Ravi Shah', phone: '9898011223', isPrimary: true }],
        sites: [{ name: 'Plant A', addressLine1: 'Plot 10 GIDC', city: 'Vadodara' }],
      });
    expect(custARes.status).toBe(201);
    const custAId = custARes.body.data.customer.id as string;

    const custBRes = await admin
      .post('/api/v1/crm/customers')
      .set('Origin', origin)
      .set('X-CSRF-Token', adminCsrf)
      .send({
        displayName: 'Alpha Fire Solutions Official',
        customerType: 'business',
        gstin: '24AAAAA1234A1Z5',
        contacts: [{ name: 'Kiran Shah', phone: '9898044556', isPrimary: true }],
      });
    expect(custBRes.status).toBe(201);
    const custBId = custBRes.body.data.customer.id as string;
    const custBVersion = custBRes.body.data.customer.rowVersion as number;

    // 2. Sales1 creates an opportunity directly on Duplicate Customer A + a Lost lead to reopen
    const oppRes = await sales1
      .post(`/api/v1/crm/customers/${custAId}/opportunities`)
      .set('Origin', origin)
      .set('X-CSRF-Token', salesCsrf)
      .send({
        title: 'Alpha Plant Hydrant Upgrade',
        serviceCategoryId,
        purposeId,
        sectorId,
      });
    expect(oppRes.status).toBe(201);
    const createdLead = oppRes.body.data.lead;

    // Mark lead lost, then reopen it
    const lostRes = await sales1
      .post(`/api/v1/crm/leads/${createdLead.id}/stage`)
      .set('Origin', origin)
      .set('X-CSRF-Token', salesCsrf)
      .send({
        expectedVersion: createdLead.rowVersion,
        stage: 'lost',
        reason: 'Delayed budget approval',
      });
    expect(lostRes.status).toBe(200);
    expect(lostRes.body.data.lead.stage).toBe('lost');

    const reopenRes = await sales1
      .post(`/api/v1/crm/leads/${createdLead.id}/reopen`)
      .set('Origin', origin)
      .set('X-CSRF-Token', salesCsrf)
      .send({
        expectedVersion: lostRes.body.data.lead.rowVersion,
        reason: 'Customer resumed purchase approval',
      });
    expect(reopenRes.status).toBe(200);
    expect(reopenRes.body.data.lead.stage).not.toBe('lost');

    // 3. Preview & Merge Customer A -> Surviving Customer B
    const mergePreview = await admin
      .post('/api/v1/crm/customers/merge/preview')
      .set('Origin', origin)
      .set('X-CSRF-Token', adminCsrf)
      .send({ sourceCustomerId: custAId, targetCustomerId: custBId });
    expect(mergePreview.status).toBe(200);
    expect(mergePreview.body.data.preview.countsToTransfer.leads).toBe(1);
    expect(mergePreview.body.data.preview.countsToTransfer.opportunities).toBe(1);
    expect(mergePreview.body.data.preview.countsToTransfer.sites).toBe(1);

    const mergeExec = await admin
      .post('/api/v1/crm/customers/merge')
      .set('Origin', origin)
      .set('X-CSRF-Token', adminCsrf)
      .send({
        sourceCustomerId: custAId,
        targetCustomerId: custBId,
        expectedTargetVersion: custBVersion,
        reason: 'Consolidate duplicate entity',
      });
    expect(mergeExec.status).toBe(200);
    expect(mergeExec.body.data.transferCounts.leads).toBe(1);

    const mergedRow = await pool.query<{ status: string; merged_into_customer_id: string }>(
      `select status, merged_into_customer_id from customers where id = $1`,
      [custAId],
    );
    expect(mergedRow.rows[0]?.status).toBe('inactive');
    expect(mergedRow.rows[0]?.merged_into_customer_id).toBe(custBId);

    // 4. Scoped Search & Dashboard Summary redaction checks
    const salesSearch = await sales1.get('/api/v1/search?q=Alpha');
    expect(salesSearch.status).toBe(200);
    const salesEntityTypes = (salesSearch.body.data.groups as Array<{ entityType: string }>).map(
      (g) => g.entityType,
    );
    expect(salesEntityTypes).not.toContain('invoices');

    const salesDash = await sales1.get('/api/v1/dashboard/summary');
    expect(salesDash.status).toBe(200);
    expect(salesDash.body.data.finance).toBeNull();

    const adminDash = await admin.get('/api/v1/dashboard/summary');
    expect(adminDash.status).toBe(200);
    expect(adminDash.body.data.finance).not.toBeNull();

    // 5. Offboarding Cascade blocks deactivation without handover when Lead is owned by sales1
    const sales1Row = await pool.query<{ row_version: number }>(
      `select row_version from users where id = $1`,
      [sales1Id],
    );
    const blockedOffboard = await admin
      .post(`/api/v1/admin/employees/${sales1Id}/deactivate`)
      .set('Origin', origin)
      .set('X-CSRF-Token', adminCsrf)
      .send({
        rowVersion: sales1Row.rows[0]!.row_version,
        reason: 'Resigned from sales team',
      });
    expect(blockedOffboard.status).toBe(409);

    const handoverOffboard = await admin
      .post(`/api/v1/admin/employees/${sales1Id}/deactivate`)
      .set('Origin', origin)
      .set('X-CSRF-Token', adminCsrf)
      .send({
        rowVersion: sales1Row.rows[0]!.row_version,
        reason: 'Resigned from sales team',
        reassignToUserId: sales2Id,
      });
    expect(handoverOffboard.status).toBe(200);
    expect(handoverOffboard.body.data.reassignedCount).toBeGreaterThanOrEqual(1);

    // Verify immediate session revocation for disabled user
    const revokedCheck = await sales1.get('/api/v1/auth/me');
    expect(revokedCheck.status).toBe(401);

    // Verify lead transferred to sales2Id
    const leadOwner = await pool.query<{ owner_user_id: string }>(
      `select owner_user_id from leads where id = $1`,
      [createdLead.id],
    );
    expect(leadOwner.rows[0]?.owner_user_id).toBe(sales2Id);

    // 6. Branch CRUD + last active branch protection
    const branchesList = await admin.get('/api/v1/admin/branches');
    expect(branchesList.status).toBe(200);
    const hqBranch = branchesList.body.data.items[0];

    const lastBranchBlock = await admin
      .patch(`/api/v1/admin/branches/${hqBranch.id}`)
      .set('Origin', origin)
      .set('X-CSRF-Token', adminCsrf)
      .send({ expectedVersion: hqBranch.rowVersion, isActive: false });
    expect(lastBranchBlock.status).toBe(409);

    const createBranchRes = await admin
      .post('/api/v1/admin/branches')
      .set('Origin', origin)
      .set('X-CSRF-Token', adminCsrf)
      .send({ code: 'SURAT', name: 'Surat Regional Office' });
    expect(createBranchRes.status).toBe(201);

    // 7. Company Settings update + audit logs query
    const settingsGet = await admin.get('/api/v1/admin/company-settings');
    expect(settingsGet.status).toBe(200);
    expect(settingsGet.body.data.settings.isProductionCommercialEnabled).toBe(false);

    const settingsPut = await admin
      .put('/api/v1/admin/company-settings')
      .set('Origin', origin)
      .set('X-CSRF-Token', adminCsrf)
      .send({
        expectedVersion: settingsGet.body.data.settings.rowVersion,
        legalName: 'Fire Safety India Pvt Ltd',
        tradeName: 'Fire Safety',
        gstin: '24AAAAA0000A1Z5',
        isProductionCommercialEnabled: true,
        documentNumberPrefix: 'FSI',
        bankAccountDetailsJson: { bankName: 'HDFC Bank', accountNumber: '1234567890' },
      });
    expect(settingsPut.status).toBe(200);
    expect(settingsPut.body.data.settings.isProductionCommercialEnabled).toBe(true);

    const auditRes = await admin.get('/api/v1/admin/audit-logs?targetType=customer');
    expect(auditRes.status).toBe(200);
    expect(
      (auditRes.body.data.items as Array<{ action: string }>).some(
        (e) => e.action === 'crm.customer.merged',
      ),
    ).toBe(true);

    // 8. Run escalation worker safely without crash
    const esc = await processApprovalEscalations(new Date());
    expect(esc.remindersSent).toBeGreaterThanOrEqual(0);
  });
});
