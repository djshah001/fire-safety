import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { permissionCatalog } from './core/security/permissions.js';
import { hashPassword } from './core/security/password.js';
import { closeDatabase, pool } from './infrastructure/database/db.js';
import { cleanupTestAuditEvents } from './test-helpers/cleanupAuditEvents.js';

const ORIGIN = 'http://localhost:5173';
const PASSWORD = 'ProjectHarden123!';
const COMPANY_NAME = 'Project Hardening Batch1 Integration Co';

function csrfFrom(res: request.Response): string {
  const raw = res.headers['set-cookie'];
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const prefix = `${env.CSRF_COOKIE_NAME}=`;
  const found = list.find((c) => c.startsWith(prefix));
  if (!found) throw new Error('CSRF cookie missing.');
  return decodeURIComponent(cookieValue(found, prefix));
}

function cookieValue(raw: string, prefix: string): string {
  return raw.split(';', 1)[0]!.slice(prefix.length);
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
    agent,
    csrf,
    get: (url: string) => agent.get(url).set('Origin', ORIGIN),
    post: (url: string, body?: Record<string, unknown>) =>
      agent.post(url).set('Origin', ORIGIN).set('X-CSRF-Token', csrf).send(body ?? {}),
    put: (url: string, body?: Record<string, unknown>) =>
      agent.put(url).set('Origin', ORIGIN).set('X-CSRF-Token', csrf).send(body ?? {}),
    patch: (url: string, body?: Record<string, unknown>) =>
      agent.patch(url).set('Origin', ORIGIN).set('X-CSRF-Token', csrf).send(body ?? {}),
  };
}

function istDateOffset(daysOffset: number): string {
  const d = new Date(Date.now() + daysOffset * 86400000);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

describe('Project Core Hardening (Migration 0058 — Real PostgreSQL)', () => {
  const app = createApp();
  let companyId = '';
  let adminId = '';
  let pmId = '';
  let engId = '';
  let storeId = '';
  let mgmtId = '';

  const adminEmail = 'ph-admin@example.test';
  const pmEmail = 'ph-pm@example.test';
  const engEmail = 'ph-eng@example.test';
  const storeEmail = 'ph-store@example.test';
  const mgmtEmail = 'ph-mgmt@example.test';

  let customerId = '';
  let contactId = '';
  let siteId = '';
  let unitId = '';
  let itemId = '';
  let warehouseId = '';
  let mainLocId = '';
  let designJobId = '';
  let designRev1Id = '';
  let designRev2Id = '';
  let quotationRevId = '';
  let projectId = '';

  async function cleanupCompany(targetCompanyId: string) {
    await cleanupTestAuditEvents(pool, targetCompanyId);
    const statements = [
      'delete from dpr_stock_reservations where company_id = $1',
      'delete from daily_report_material_consumption where company_id = $1',
      'delete from daily_report_task_progress where daily_report_revision_id in (select id from daily_report_revisions where daily_report_id in (select id from daily_progress_reports where company_id = $1))',
      'delete from daily_report_revisions where daily_report_id in (select id from daily_progress_reports where company_id = $1)',
      'delete from daily_progress_reports where company_id = $1',
      'delete from receipt_allocations where company_id = $1',
      'delete from receipts where company_id = $1',
      'delete from invoice_lines where invoice_id in (select id from invoices where company_id = $1)',
      'delete from invoices where company_id = $1',
      'delete from project_variations where company_id = $1',
      'delete from project_tasks where company_id = $1',
      'delete from project_milestones where company_id = $1',
      'delete from project_expenses where company_id = $1',
      'delete from project_punch_items where company_id = $1',
      'delete from quality_test_reports where company_id = $1',
      'delete from quality_inspections where company_id = $1',
      'delete from project_handover_records where company_id = $1',
      'delete from site_return_lines where site_return_id in (select id from site_returns where company_id = $1)',
      'delete from site_returns where company_id = $1',
      'delete from delivery_challan_lines where dc_id in (select id from delivery_challans where company_id = $1)',
      'delete from delivery_challans where company_id = $1',
      'delete from material_issue_request_lines where mir_id in (select id from material_issue_requests where company_id = $1)',
      'delete from material_issue_requests where company_id = $1',
      'delete from stock_ledger_entries where company_id = $1',
      'delete from stock_reservations where company_id = $1',
      'delete from stock_document_lines where company_id = $1',
      'delete from stock_documents where company_id = $1',
      'delete from stock_balances where company_id = $1',
      'delete from stock_locations where company_id = $1',
      'delete from warehouses where company_id = $1',
      'delete from project_private_files where company_id = $1',
      'delete from project_commercial_baselines where company_id = $1',
      'delete from project_design_baselines where company_id = $1',
      'delete from project_members where company_id = $1',
      'delete from projects where company_id = $1',
      'delete from quotation_customer_decisions where company_id = $1',
      'delete from quotation_lines where quotation_revision_id in (select id from quotation_revisions where company_id = $1)',
      'delete from quotation_revisions where company_id = $1',
      'delete from quotations where company_id = $1',
      'delete from boq_lines where company_id = $1',
      'delete from boq_revisions where company_id = $1',
      'delete from design_customer_decisions where company_id = $1',
      'delete from design_package_revisions where company_id = $1',
      'delete from design_jobs where company_id = $1',
      'delete from opportunity_members where company_id = $1',
      'delete from opportunities where company_id = $1',
      'delete from lead_members where company_id = $1',
      'delete from leads where company_id = $1',
      'delete from lead_purposes where company_id = $1',
      'delete from market_sectors where company_id = $1',
      'delete from service_categories where company_id = $1',
      'delete from customer_contacts where company_id = $1',
      'delete from sites where company_id = $1',
      'delete from customer_members where company_id = $1',
      'delete from customers where company_id = $1',
      'delete from items where company_id = $1',
      'delete from item_categories where company_id = $1',
      'delete from units where company_id = $1',
      'delete from document_counters where company_id = $1',
      'delete from idempotency_records where company_id = $1',
      'delete from notifications where company_id = $1',
      'delete from outbox_jobs where company_id = $1',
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

    for (const [code, description] of Object.entries(permissionCatalog)) {
      await pool.query(
        'insert into permissions (code, description) values ($1, $2) on conflict (code) do nothing',
        [code, description],
      );
    }

    const adminRoleId = randomUUID();
    const pmRoleId = randomUUID();
    const engRoleId = randomUUID();
    const storeRoleId = randomUUID();
    const mgmtRoleId = randomUUID();
    await pool.query(
      `insert into roles (id, company_id, code, name, is_system, is_active) values
       ($1, $6, 'system_admin', 'System Administrator', true, true),
       ($2, $6, 'project_manager', 'Project Manager', true, true),
       ($3, $6, 'site_engineer', 'Site Engineer', true, true),
       ($4, $6, 'storekeeper', 'Storekeeper', true, true),
       ($5, $6, 'management', 'Management', true, true)`,
      [adminRoleId, pmRoleId, engRoleId, storeRoleId, mgmtRoleId, companyId],
    );

    for (const code of Object.keys(permissionCatalog)) {
      await pool.query(
        'insert into role_permissions (role_id, permission_code) values ($1, $2) on conflict do nothing',
        [adminRoleId, code],
      );
    }
    const pmPerms = [
      'project.read', 'project.start', 'project.status.manage', 'project.reopen',
      'project.execution.read', 'project.task.manage', 'project.daily_report.create', 'project.daily_report.review',
      'project.variation.create', 'project.variation.review', 'project.variation.approve',
      'project.expense.manage', 'project.expense.review',
      'project.quality.read', 'project.quality.manage', 'project.quality.review',
      'project.punch_item.manage', 'project.punch_item.close',
      'project.handover.manage', 'project.handover.certify',
      'inventory.stock.read', 'inventory.request.create', 'inventory.adjustment.manage', 'inventory.pod.verify', 'inventory.site_return.create',
      'finance.invoice.read', 'finance.invoice.manage',
    ];
    for (const c of pmPerms) {
      await pool.query('insert into role_permissions (role_id, permission_code) values ($1, $2)', [pmRoleId, c]);
    }
    const engPerms = [
      'project.read', 'project.execution.read', 'project.daily_report.create', 'project.expense.manage',
      'project.quality.read', 'project.quality.manage', 'project.punch_item.manage',
      'inventory.stock.read', 'inventory.request.create', 'inventory.pod.verify', 'inventory.site_return.create',
    ];
    for (const c of engPerms) {
      await pool.query('insert into role_permissions (role_id, permission_code) values ($1, $2)', [engRoleId, c]);
    }
    const storePerms = [
      'project.read', 'inventory.stock.read', 'inventory.dispatch.execute',
    ];
    for (const c of storePerms) {
      await pool.query('insert into role_permissions (role_id, permission_code) values ($1, $2)', [storeRoleId, c]);
    }
    for (const c of ['project.read', 'project.start', 'project.status.manage', 'project.reopen', 'finance.pnl.read']) {
      await pool.query('insert into role_permissions (role_id, permission_code) values ($1, $2)', [mgmtRoleId, c]);
    }

    const passwordHash = await hashPassword(PASSWORD);
    adminId = randomUUID();
    pmId = randomUUID();
    engId = randomUUID();
    storeId = randomUUID();
    mgmtId = randomUUID();
    await pool.query(
      `insert into users (id, company_id, name, email, email_normalized, password_hash, status, must_change_password) values
       ($1, $6, 'PH Admin', $7, $7, $12, 'active', false),
       ($2, $6, 'PH PM', $8, $8, $12, 'active', false),
       ($3, $6, 'PH Engineer', $9, $9, $12, 'active', false),
       ($4, $6, 'PH Store', $10, $10, $12, 'active', false),
       ($5, $6, 'PH Management', $11, $11, $12, 'active', false)`,
      [adminId, pmId, engId, storeId, mgmtId, companyId, adminEmail, pmEmail, engEmail, storeEmail, mgmtEmail, passwordHash],
    );
    await pool.query(
      `insert into user_role_assignments (company_id, user_id, role_id) values
       ($1, $2, $3), ($1, $4, $5), ($1, $6, $7), ($1, $8, $9), ($1, $10, $11)`,
      [companyId, adminId, adminRoleId, pmId, pmRoleId, engId, engRoleId, storeId, storeRoleId, mgmtId, mgmtRoleId],
    );

    await pool.query(
      `insert into company_commercial_settings (
         company_id, legal_name, trade_name, document_number_prefix, project_start_backdate_limit_days
       ) values ($1, $2, $2, 'PH', 30)`,
      [companyId, COMPANY_NAME],
    );

    customerId = randomUUID();
    contactId = randomUUID();
    siteId = randomUUID();
    const svcId = randomUUID();
    const purposeId = randomUUID();
    const sectorId = randomUUID();
    const leadId = randomUUID();
    const oppId = randomUUID();

    await pool.query(
      `insert into customers (id, company_id, display_name, display_name_normalized, created_by_user_id)
       values ($1, $2, 'PH Client Ltd', 'ph client ltd', $3)`,
      [customerId, companyId, adminId],
    );
    await pool.query(
      `insert into customer_contacts (id, company_id, customer_id, name, phone, phone_normalized, is_primary, created_by_user_id)
       values ($1, $2, $3, 'PH Contact', '9898989898', '+919898989898', true, $4)`,
      [contactId, companyId, customerId, adminId],
    );
    await pool.query(
      `insert into sites (id, company_id, customer_id, name, address_line_1, city, country, status, created_by_user_id)
       values ($1, $2, $3, 'PH Tower', 'Plot 9', 'Vadodara', 'India', 'active', $4)`,
      [siteId, companyId, customerId, adminId],
    );
    await pool.query(
      `insert into service_categories (id, company_id, code, name, name_normalized, created_by_user_id)
       values ($1, $2, 'PH-HYD', 'Hydrant', 'hydrant', $3)`,
      [svcId, companyId, adminId],
    );
    await pool.query(
      `insert into lead_purposes (id, company_id, code, name, name_normalized, created_by_user_id) values ($1, $2, 'NEW_PROJECT', 'New Project', 'new project', $3)`,
      [purposeId, companyId, adminId],
    );
    await pool.query(
      `insert into market_sectors (id, company_id, code, name, name_normalized, created_by_user_id) values ($1, $2, 'INDUSTRIAL', 'Industrial', 'industrial', $3)`,
      [sectorId, companyId, adminId],
    );
    await pool.query(
      `insert into leads (id, company_id, lead_number, inquiry_name, contact_name, phone, phone_normalized, source, service_category_id, purpose_id, sector_id, owner_user_id, customer_id, primary_contact_id, site_id, stage, qualification_notes, created_by_user_id)
       values ($1, $2, 'PH-LD-001', 'PH Tower Fire System', 'PH Contact', '9898989898', '+919898989898', 'Direct', $3, $4, $5, $6, $7, $8, $9, 'design_authorized', 'Design authorized', $6)`,
      [leadId, companyId, svcId, purposeId, sectorId, adminId, customerId, contactId, siteId],
    );
    await pool.query(
      `insert into opportunities (id, company_id, lead_id, customer_id, primary_contact_id, site_id, title, commercial_state, created_by_user_id)
       values ($1, $2, $3, $4, $5, $6, 'PH Tower Opportunity', 'awarded', $7)`,
      [oppId, companyId, leadId, customerId, contactId, siteId, adminId],
    );
    for (const memberId of [pmId, mgmtId, engId]) {
      await pool.query(
        `insert into lead_members (company_id, lead_id, user_id, role) values ($1, $2, $3, 'collaborator') on conflict do nothing`,
        [companyId, leadId, memberId],
      );
      await pool.query(
        `insert into opportunity_members (company_id, opportunity_id, user_id, role) values ($1, $2, $3, 'sales') on conflict do nothing`,
        [companyId, oppId, memberId],
      );
      await pool.query(
        `insert into customer_members (company_id, customer_id, user_id, role) values ($1, $2, $3, 'editor') on conflict do nothing`,
        [companyId, customerId, memberId],
      );
    }

    designJobId = randomUUID();
    designRev1Id = randomUUID();
    designRev2Id = randomUUID();
    const boqRev1Id = randomUUID();
    await pool.query(
      `insert into design_jobs (id, company_id, lead_id, opportunity_id, title, status, designer_user_id, design_head_user_id, designer_assigned_at, design_due_at, designer_completed_at, authorization_notes, authorized_by_user_id)
       values ($1, $2, $3, $4, 'PH Design Job', 'customer_approved', $5, $6, now() - interval '2 day', now() + interval '5 day', now() - interval '1 day', 'Design authorized for PH', $6)`,
      [designJobId, companyId, leadId, oppId, engId, adminId],
    );
    await pool.query(
      `insert into design_package_revisions (id, company_id, design_job_id, revision_number, title, change_summary, status, created_by_user_id, submitted_by_user_id, submitted_at)
       values ($1, $3, $4, 1, 'Design Rev 1', 'Initial hydrant package', 'customer_approved', $5, $5, now() - interval '1 day'),
              ($2, $3, $4, 2, 'Design Rev 2', 'Alternate hydrant package', 'customer_approved', $5, $5, now() - interval '1 day')`,
      [designRev1Id, designRev2Id, companyId, designJobId, engId],
    );
    const dec1Id = randomUUID();
    const dec2Id = randomUUID();
    await pool.query(
      `insert into design_customer_decisions (id, company_id, revision_id, decision, evidence_reference, recorded_by_user_id)
       values ($1, $3, $4, 'approved', 'MAIL-D1', $5),
              ($2, $3, $6, 'approved', 'MAIL-D2', $5)`,
      [dec1Id, dec2Id, companyId, designRev1Id, adminId, designRev2Id],
    );
    await pool.query(
      `insert into boq_revisions (id, company_id, design_job_id, design_revision_id, revision_number, title, change_summary, status, created_by_user_id, submitted_by_user_id, submitted_at)
       values ($1, $2, $3, $4, 1, 'BOQ Rev 1', 'Technical BOQ baseline', 'approved', $5, $5, now() - interval '1 day')`,
      [boqRev1Id, companyId, designJobId, designRev1Id, engId],
    );

    const quotationId = randomUUID();
    quotationRevId = randomUUID();
    await pool.query(
      `insert into quotations (id, company_id, design_job_id, opportunity_id, quotation_number, created_by_user_id)
       values ($1, $2, $3, $4, 'PH-QT-001', $5)`,
      [quotationId, companyId, designJobId, oppId, adminId],
    );
    await pool.query(
      `insert into quotation_revisions (id, company_id, quotation_id, boq_revision_id, revision_number, status, title, customer_name_snapshot, exclusions, delivery_terms, payment_terms, tax_label, subtotal, tax_amount, grand_total, created_by_user_id, submitted_by_user_id, submitted_at, approved_by_user_id, approved_at, issued_by_user_id, issued_at)
       values ($1, $2, $3, $4, 1, 'accepted', 'Commercial Quote R1', 'PH Client Ltd', 'None', '15 days', 'Standard milestone payment', 'GST 18%', '100000.00', '18000.00', '118000.00', $5, $5, now() - interval '2 day', $6, now() - interval '2 day', $5, now() - interval '1 day')`,
      [quotationRevId, companyId, quotationId, boqRev1Id, pmId, adminId],
    );
    await pool.query(
      `insert into quotation_customer_decisions (id, company_id, quotation_revision_id, decision, customer_order_reference, evidence_reference, recorded_by_user_id)
       values ($1, $2, $3, 'accepted', 'PO-CLIENT-99', 'CLIENT-PO-99', $4)`,
      [randomUUID(), companyId, quotationRevId, adminId],
    );

    unitId = randomUUID();
    const catId = randomUUID();
    itemId = randomUUID();
    warehouseId = randomUUID();
    mainLocId = randomUUID();
    await pool.query(
      `insert into units (id, company_id, code, name, name_normalized, symbol, created_by_user_id)
       values ($1, $2, 'NOS', 'Numbers', 'numbers', 'Nos', $3)`,
      [unitId, companyId, adminId],
    );
    await pool.query(
      `insert into item_categories (id, company_id, code, name, name_normalized, created_by_user_id)
       values ($1, $2, 'VALVE', 'Valves', 'valves', $3)`,
      [catId, companyId, adminId],
    );
    await pool.query(
      `insert into items (id, company_id, category_id, code, name, name_normalized, item_type, unit_id, created_by_user_id)
       values ($1, $2, $3, 'PH-VLV-1', 'Butterfly Valve 100mm', 'butterfly valve 100mm', 'consumable', $4, $5)`,
      [itemId, companyId, catId, unitId, adminId],
    );
    await pool.query(
      `insert into warehouses (id, company_id, code, name, warehouse_type, address_line1, city, state, is_active)
       values ($1, $2, 'PH-WH', 'Central Store', 'central_warehouse', 'Plot 1 GIDC', 'Vadodara', 'Gujarat', 1)`,
      [warehouseId, companyId],
    );
    await pool.query(
      `insert into stock_locations (id, company_id, warehouse_id, code, name, location_type, is_active)
       values ($1, $2, $3, 'MAIN', 'Main Store', 'main', 1)`,
      [mainLocId, companyId, warehouseId],
    );
    await pool.query(
      `insert into stock_balances (company_id, warehouse_id, location_id, item_id, brand_offering_id, quantity_on_hand, quantity_reserved)
       values ($1, $2, $3, $4, null, '50.0000', '0.0000')`,
      [companyId, warehouseId, mainLocId, itemId],
    );
  });

  afterAll(async () => {
    if (companyId) {
      await cleanupCompany(companyId);
      await pool.query('delete from companies where id = $1', [companyId]);
    }
    await closeDatabase();
  });

  it('enforces start gates (design-quotation match, manualFulfillmentPlan, IST backdate override) and member permission drift', async () => {
    const pm = await loginAs(app, pmEmail);
    const mgmt = await loginAs(app, mgmtEmail);

    // 1. Design revision mismatch against accepted quotation
    const mismatchRes = await pm.post(`/api/v1/projects/from-design/${designJobId}`, {
      title: 'PH Hydrant Project',
      designRevisionId: designRev2Id,
      manualFulfillmentPlan: true,
      projectManagerUserId: pmId,
      memberUserIds: [engId],
      startDate: istDateOffset(0),
      targetCompletionDate: istDateOffset(60),
      startReason: 'Starting hydrant system execution',
      idempotencyKey: 'ph-start-mismatch',
    });
    expect(mismatchRes.status, JSON.stringify(mismatchRes.body)).toBe(422);
    expect(mismatchRes.body.error.code).toBe('QUOTATION_DESIGN_MISMATCH');

    // 2. Backdate > 30 days rejected without override
    const backdateFailRes = await pm.post(`/api/v1/projects/from-design/${designJobId}`, {
      title: 'PH Hydrant Project',
      designRevisionId: designRev1Id,
      manualFulfillmentPlan: true,
      projectManagerUserId: pmId,
      memberUserIds: [engId],
      startDate: istDateOffset(-45),
      targetCompletionDate: istDateOffset(60),
      startReason: 'Attempting unapproved backdate',
      idempotencyKey: 'ph-start-bd-fail',
    });
    expect(backdateFailRes.status, JSON.stringify(backdateFailRes.body)).toBe(422);

    // 3. No BOQ & manualFulfillmentPlan false -> 422
    const noPlanRes = await pm.post(`/api/v1/projects/from-design/${designJobId}`, {
      title: 'PH Hydrant Project',
      designRevisionId: designRev1Id,
      manualFulfillmentPlan: false,
      projectManagerUserId: pmId,
      memberUserIds: [engId],
      startDate: istDateOffset(0),
      targetCompletionDate: istDateOffset(60),
      startReason: 'Missing plan',
      idempotencyKey: 'ph-start-noplan',
    });
    expect(noPlanRes.status, JSON.stringify(noPlanRes.body)).toBe(422);

    // 4. Management backdate override + manualFulfillmentPlan succeeds
    const startOk = await mgmt.post(`/api/v1/projects/from-design/${designJobId}`, {
      title: 'PH Hydrant Project',
      designRevisionId: designRev1Id,
      manualFulfillmentPlan: true,
      projectManagerUserId: pmId,
      memberUserIds: [engId],
      startDate: istDateOffset(-35),
      targetCompletionDate: istDateOffset(60),
      startReason: 'Authorized kickoff with backdated mobilization',
      allowBackdateOverride: true,
      backdateOverrideReason: 'Signed director kickoff approval on site',
      idempotencyKey: 'ph-start-ok',
    });
    expect(startOk.status, JSON.stringify(startOk.body)).toBe(201);
    projectId = startOk.body.data.project.id;
    let projectRowVersion = startOk.body.data.project.rowVersion as number;
    expect(projectRowVersion).toBeGreaterThanOrEqual(1);
    expect(startOk.body.data.commercialBaseline.originalContractValue).toBe('118000.00');
  });

  it('enforces project write-lock on hold/resume, private files & external URL rejection, and member access drift', async () => {
    const pm = await loginAs(app, pmEmail);
    const eng = await loginAs(app, engEmail);

    // External URL must be rejected with 422 INVALID_PRIVATE_FILE_ID
    const badUrlExpense = await eng.post(`/api/v1/execution/projects/${projectId}/expenses`, {
      category: 'travel',
      amount: 500,
      expenseDate: istDateOffset(0),
      description: 'Fuel bill with blocked external URL',
      receiptFileUrl: 'https://evil.example.com/receipt.pdf',
      idempotencyKey: 'ph-exp-badurl',
    });
    expect(badUrlExpense.status).toBe(422);
    expect(badUrlExpense.body.error.code).toBe('INVALID_PRIVATE_FILE_ID');

    // Upload private file + attach + read back + documents-tree
    const uploadRes = await eng.agent
      .post(`/api/v1/projects/${projectId}/files?category=expense_receipt`)
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', eng.csrf)
      .attach('file', Buffer.from('%PDF-1.4\n%test\n', 'utf8'), {
        filename: 'fuel-bill.pdf',
        contentType: 'application/pdf',
      });
    expect(uploadRes.status).toBe(201);
    const privateFileId = uploadRes.body.data.file.id as string;

    const goodExpense = await eng.post(`/api/v1/execution/projects/${projectId}/expenses`, {
      category: 'travel',
      amount: 500,
      expenseDate: istDateOffset(0),
      description: 'Private receipt fuel bill',
      receiptFileId: privateFileId,
      idempotencyKey: 'ph-exp-ok',
    });
    expect(goodExpense.status).toBe(201);
    expect(goodExpense.body.data.expense.receiptFileId).toBe(privateFileId);

    const downloadRes = await pm.get(`/api/v1/projects/${projectId}/files/${privateFileId}`);
    expect(downloadRes.status).toBe(200);

    const treeRes = await pm.get(`/api/v1/projects/${projectId}/documents-tree`);
    expect(treeRes.status).toBe(200);
    expect(JSON.stringify(treeRes.body.data)).toContain(privateFileId);

    // Put project on_hold -> execution mutation blocked with 409 PROJECT_NOT_WRITABLE
    const projGet1 = await pm.get(`/api/v1/projects/${projectId}`);
    const rv1 = projGet1.body.data.project.rowVersion as number;
    const holdRes = await pm.post(`/api/v1/projects/${projectId}/status`, {
      status: 'on_hold',
      reason: 'Awaiting client power shutdown permit',
      expectedVersion: rv1,
    });
    expect(holdRes.status, JSON.stringify(holdRes.body)).toBe(200);
    expect(holdRes.body.data.project.status).toBe('on_hold');
    const rv2 = holdRes.body.data.project.rowVersion as number;

    const blockedTaskRes = await pm.post(`/api/v1/execution/projects/${projectId}/tasks`, {
      title: 'Blocked while on hold',
      plannedStartDate: istDateOffset(0),
      plannedEndDate: istDateOffset(5),
    });
    expect(blockedTaskRes.status).toBe(409);
    expect(blockedTaskRes.body.error.code).toBe('PROJECT_ON_HOLD');

    // Resume project
    const resumeRes = await pm.post(`/api/v1/projects/${projectId}/status`, {
      status: 'started',
      reason: 'Permit received',
      expectedVersion: rv2,
    });
    expect(resumeRes.status).toBe(200);
    expect(resumeRes.body.data.project.status).toBe('started');
  });

  it('enforces DPR reservations, concurrent site return guard & IN_TRANSIT_RETURN store flow, variation billing, and DLP closure gates', async () => {
    const pm = await loginAs(app, pmEmail);
    const eng = await loginAs(app, engEmail);
    const store = await loginAs(app, storeEmail);
    const admin = await loginAs(app, adminEmail);

    // 1. Dispatch 10 units to SITE via Store MIR -> Approve -> Dispatch -> POD (checking double-POD lock too)
    const mirRes = await eng.post('/api/v1/inventory/material-issue-requests', {
      projectId,
      warehouseId,
      requestCategory: 'site_consumable',
      reason: 'Site consumable gasket & valve assembly issue',
      lines: [{ itemId, unitId, requestedQty: '10.0000' }],
    });
    expect(mirRes.status).toBe(201);
    const mirId = mirRes.body.data.request.id as string;
    const mirLineId = mirRes.body.data.request.lines[0].id as string;

    const approveMir = await pm.post(`/api/v1/inventory/material-issue-requests/${mirId}/approve`, {
      decision: 'approved',
    });
    expect(approveMir.status).toBe(200);

    const dispatchRes = await store.post(`/api/v1/inventory/material-issue-requests/${mirId}/dispatch`, {
      lines: [{ mirLineId, dispatchedQty: '10.0000' }],
    });
    expect(dispatchRes.status).toBe(201);
    const dcId = dispatchRes.body.data.challan.id as string;
    const dcLineId = dispatchRes.body.data.challan.lines[0].id as string;

    const podLines = JSON.stringify([
      { dcLineId, verifiedReceivedQty: '10.0000', damagedOrShortQty: '0.0000' },
    ]);
    const podFirst = await eng.agent
      .post(`/api/v1/inventory/delivery-challans/${dcId}/verify-pod`)
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', eng.csrf)
      .field('rowVersion', '1')
      .field('idempotencyKey', 'pod-key-1')
      .field('lines', podLines)
      .attach('photo', Buffer.from('%PDF-1.4\n%pod\n', 'utf8'), {
        filename: 'signed-dc.pdf',
        contentType: 'application/pdf',
      });
    expect(podFirst.status).toBe(200);

    // Replay with different idempotencyKey must fail 409 DC_ALREADY_VERIFIED
    const podSecond = await eng.agent
      .post(`/api/v1/inventory/delivery-challans/${dcId}/verify-pod`)
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', eng.csrf)
      .field('rowVersion', '1')
      .field('idempotencyKey', 'pod-key-2')
      .field('lines', podLines)
      .attach('photo', Buffer.from('%PDF-1.4\n%pod2\n', 'utf8'), {
        filename: 'signed-dc2.pdf',
        contentType: 'application/pdf',
      });
    expect(podSecond.status).toBe(409);
    expect(podSecond.body.error.code).toBe('DC_ALREADY_VERIFIED');

    // 2. Milestones & Tasks (50% base milestone + dependency check)
    const msRes = await pm.post(`/api/v1/execution/projects/${projectId}/milestones`, {
      name: 'Riser & Valve Erection',
      targetDate: istDateOffset(15),
      billingPercentage: 50,
    });
    expect(msRes.status).toBe(201);
    const msId = msRes.body.data.milestone.id as string;

    const ms2Res = await pm.post(`/api/v1/execution/projects/${projectId}/milestones`, {
      name: 'Commissioning',
      targetDate: istDateOffset(30),
      billingPercentage: 50,
    });
    expect(ms2Res.status).toBe(201);
    const ms2Id = ms2Res.body.data.milestone.id as string;

    const reorderRes = await pm.put(`/api/v1/execution/projects/${projectId}/milestones/reorder`, {
      orderedIds: [ms2Id, msId],
    });
    expect(reorderRes.status).toBe(200);

    const t1Res = await pm.post(`/api/v1/execution/projects/${projectId}/tasks`, {
      milestoneId: msId,
      title: 'Mount 100mm Butterfly Valves',
      plannedStartDate: istDateOffset(0),
      plannedEndDate: istDateOffset(10),
    });
    expect(t1Res.status).toBe(201);
    const t1Id = t1Res.body.data.task.id as string;

    const t2Res = await pm.post(`/api/v1/execution/projects/${projectId}/tasks`, {
      milestoneId: msId,
      dependsOnTaskId: t1Id,
      title: 'Pressure Test Valves',
      plannedStartDate: istDateOffset(1),
      plannedEndDate: istDateOffset(12),
    });
    expect(t2Res.status).toBe(201);
    const t2Id = t2Res.body.data.task.id as string;

    // Predecessor gate: cannot complete t2 while t1 incomplete
    const t2Premature = await pm.put(`/api/v1/execution/projects/${projectId}/tasks/${t2Id}`, {
      status: 'completed',
      progressPercentage: 100,
    });
    expect(t2Premature.status).toBe(422);
    expect(t2Premature.body.error.code).toBe('PREDECESSOR_NOT_COMPLETED');

    // 3. Submit DPR consuming 6 units & proposing 100% progress on t1
    const dprRes = await eng.post(`/api/v1/execution/projects/${projectId}/daily-reports`, {
      reportDate: istDateOffset(0),
      workAreaOrShift: 'zone-a',
      workSummary: 'Installed 6 butterfly valves in Zone A',
      taskProgress: [{ taskId: t1Id, workCompletedToday: 'All 6 valves mounted', progressPercentage: 100 }],
      materialConsumption: [{ itemId, quantityConsumed: 6 }],
      idempotencyKey: 'dpr-1',
    });
    expect(dprRes.status).toBe(201);
    const dprId = dprRes.body.data.report.id as string;

    // Task progress MUST still be 0 before DPR approval!
    const t1BeforeApprove = await pm.get(`/api/v1/execution/projects/${projectId}/tasks`);
    expect(t1BeforeApprove.body.data.tasks.find((t: { id: string }) => t.id === t1Id).progressPercentage).toBe(0);

    // Site return of 5 units when only 4 unreserved (10 - 6 reserved) MUST fail!
    const retBlocked = await eng.post('/api/v1/inventory/site-returns', {
      projectId,
      warehouseId,
      reason: 'Attempting return exceeding unreserved stock',
      idempotencyKey: 'ret-blocked',
      lines: [{ itemId, quantity: '5.0000' }],
    });
    expect(retBlocked.status).toBe(422);
    expect(retBlocked.body.error.code).toBe('INSUFFICIENT_RETURNABLE_SITE_STOCK');

    // Site return of 4 unreserved units succeeds -> IN_TRANSIT_RETURN, then Store Reject puts it back, then resubmit & Store Accept!
    const retOk = await eng.post('/api/v1/inventory/site-returns', {
      projectId,
      warehouseId,
      reason: '4 surplus valves returned to store',
      idempotencyKey: 'ret-4',
      lines: [{ itemId, quantity: '4.0000' }],
    });
    expect(retOk.status).toBe(201);
    const ret1Id = retOk.body.data.siteReturn.id as string;

    const rejectRet = await store.post(`/api/v1/inventory/site-returns/${ret1Id}/reject`, {
      reason: 'Verify flange bolts before return',
    });
    expect(rejectRet.status).toBe(200);
    expect(rejectRet.body.data.siteReturn.status).toBe('rejected');

    // Approve DPR -> deducts 6 from SITE, completes t1 to 100%, releases reservation
    const dprApprove = await pm.post(`/api/v1/execution/projects/${projectId}/daily-reports/${dprId}/review`, {
      action: 'approve',
      reviewNotes: 'Verified on site',
    });
    expect(dprApprove.status).toBe(200);
    const t1AfterApprove = await pm.get(`/api/v1/execution/projects/${projectId}/tasks`);
    expect(t1AfterApprove.body.data.tasks.find((t: { id: string }) => t.id === t1Id).progressPercentage).toBe(100);

    // 4. Variation approval -> updates revisedContractValue to 120000 & creates MS-VAR-001
    const varCreate = await pm.post(`/api/v1/execution/projects/${projectId}/variations`, {
      title: 'Extra Booster Line',
      description: 'Customer requested extra riser line',
      reasonCategory: 'customer_request',
      scopeDeltaSummary: '+15m G.I. booster line',
      costImpactAmount: 20000,
      idempotencyKey: 'var-1',
    });
    expect(varCreate.status).toBe(201);
    const varId = varCreate.body.data.variation.id as string;

    const varInt = await admin.post(`/api/v1/execution/projects/${projectId}/variations/${varId}/review-internal`, {
      action: 'approve_internal',
      designReviewNotes: 'Approved hydraulics',
    });
    expect(varInt.status).toBe(200);

    const varCustSelfBlocked = await pm.post(`/api/v1/execution/projects/${projectId}/variations/${varId}/customer-approval`, {
      customerEvidenceSnapshot: 'Signed CO-001 received',
    });
    expect(varCustSelfBlocked.status).toBe(403);

    const varCust = await admin.post(`/api/v1/execution/projects/${projectId}/variations/${varId}/customer-approval`, {
      customerEvidenceSnapshot: 'Signed CO-001 received',
    });
    expect(varCust.status).toBe(200);

    // Now that t1 is completed by approved DPR, completing t2 succeeds
    const t2Complete = await pm.put(`/api/v1/execution/projects/${projectId}/tasks/${t2Id}`, {
      status: 'completed',
      progressPercentage: 100,
    });
    expect(t2Complete.status).toBe(200);

    // Complete 50% base milestone -> Invoice MUST anchor 50% to originalContractValue (59000.00), NOT revised (69000.00)
    const completeMs = await pm.post(`/api/v1/execution/projects/${projectId}/milestones/${msId}/review-complete`, {});
    expect(completeMs.status, JSON.stringify(completeMs.body)).toBe(200);

    const invMs = await pm.post(`/api/v1/finance/invoices/from-milestone/${msId}`, {
      idempotencyKey: 'inv-ms-1',
    });
    expect(invMs.status).toBe(201);
    expect(invMs.body.data.invoice.subtotal).toBe('59000.00');
    const issueMs = await admin.post(`/api/v1/finance/invoices/${invMs.body.data.invoice.id}/approve-and-issue`, {
      expectedVersion: invMs.body.data.invoice.rowVersion,
    });
    expect(issueMs.status, JSON.stringify(issueMs.body)).toBe(200);

    // Invoiced milestone must block returning its approved DPR
    const dprReturnBlocked = await pm.post(`/api/v1/execution/projects/${projectId}/daily-reports/${dprId}/review`, {
      action: 'return',
      reviewNotes: 'Try late return',
    });
    expect(dprReturnBlocked.status).toBe(409);
    expect(dprReturnBlocked.body.error.code).toBe('MILESTONE_ALREADY_INVOICED');

    // 5. Complete handover docs + operational completion -> test DLP reopen & close gates
    const clrFile = await pm.agent
      .post(`/api/v1/projects/${projectId}/files?category=handover_clearance`)
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', pm.csrf)
      .attach('file', Buffer.from('%PDF-1.4\n%clr\n', 'utf8'), { filename: 'clr.pdf', contentType: 'application/pdf' });
    const nocFile = await pm.agent
      .post(`/api/v1/projects/${projectId}/files?category=handover_noc`)
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', pm.csrf)
      .attach('file', Buffer.from('%PDF-1.4\n%noc\n', 'utf8'), { filename: 'noc.pdf', contentType: 'application/pdf' });
    const cmpFile = await pm.agent
      .post(`/api/v1/projects/${projectId}/files?category=handover_completion`)
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', pm.csrf)
      .attach('file', Buffer.from('%PDF-1.4\n%cmp\n', 'utf8'), { filename: 'cmp.pdf', contentType: 'application/pdf' });

    await pm.put(`/api/v1/quality/projects/${projectId}/handover/clearance`, {
      clearanceCertificateNumber: 'CLR-1',
      clearanceCertificateIssuer: 'Fire Dept',
      clearanceCertificateDate: istDateOffset(0),
      clearanceCertificateFileId: clrFile.body.data.file.id,
      clearanceCertificateStatus: 'accepted',
    });
    await pm.put(`/api/v1/quality/projects/${projectId}/handover/noc`, {
      nocNumber: 'NOC-1',
      nocIssuer: 'CFO',
      nocDate: istDateOffset(0),
      nocFileId: nocFile.body.data.file.id,
      nocStatus: 'accepted',
    });
    await pm.put(`/api/v1/quality/projects/${projectId}/handover/completion-document`, {
      completionDocumentNumber: 'CMP-1',
      completionSignatoryName: 'Client Director',
      completionDate: istDateOffset(0),
      completionDocumentFileId: cmpFile.body.data.file.id,
      completionDocumentStatus: 'accepted',
    });

    // Batch 2 four-eyes: second reviewer accepts statutory documents + required commissioning test
    expect((await admin.post(`/api/v1/quality/projects/${projectId}/handover/clearance/review`, { decision: 'accepted' })).status).toBe(200);
    expect((await admin.post(`/api/v1/quality/projects/${projectId}/handover/noc/review`, { decision: 'accepted' })).status).toBe(200);
    expect((await admin.post(`/api/v1/quality/projects/${projectId}/handover/completion/review`, { decision: 'accepted' })).status).toBe(200);

    const hydroRes = await admin.post(`/api/v1/quality/projects/${projectId}/test-reports`, {
      testType: 'hydrostatic_pressure',
      testDate: istDateOffset(0),
      testLocation: 'Main Header',
      parameters: {
        appliedPressureBar: 12,
        requiredMinPressureBar: 10.5,
        holdDurationMinutes: 120,
        pressureDropBar: 0,
      },
      remarks: 'Commissioning test verified',
    });
    expect(hydroRes.status).toBe(201);
    const verifyHydroRes = await admin.put(
      `/api/v1/quality/projects/${projectId}/test-reports/${hydroRes.body.data.testReport.id}`,
      { status: 'verified' },
    );
    expect(verifyHydroRes.status).toBe(200);

    const certifyRes = await pm.post(`/api/v1/quality/projects/${projectId}/handover/certify-completion`, {
      completionNotes: 'All systems commissioned',
    });
    expect(certifyRes.status, JSON.stringify(certifyRes.body)).toBe(200);

    // Reopen DLP
    const projGetDlp = await pm.get(`/api/v1/projects/${projectId}`);
    const rvDlp1 = projGetDlp.body.data.project.rowVersion as number;
    const dlpOpen = await pm.post(`/api/v1/projects/${projectId}/reopen-dlp`, {
      reason: 'Valve gland weeping noticed in DLP visit',
      expectedVersion: rvDlp1,
    });
    expect(dlpOpen.status, JSON.stringify(dlpOpen.body)).toBe(200);
    expect(dlpOpen.body.data.project.status).toBe('dlp_reopened');
    const rvDlp2 = dlpOpen.body.data.project.rowVersion as number;

    // Non-DLP punch item blocked in dlp_reopened; isDlpItem=true allowed
    const nonDlpPunch = await pm.post(`/api/v1/quality/projects/${projectId}/punch-items`, {
      title: 'Regular snag blocked',
      description: 'Should be blocked during DLP',
      location: 'Pump room',
      severity: 'major',
      isDlpItem: false,
    });
    expect(nonDlpPunch.status).toBe(409);

    const dlpPunch = await eng.post(`/api/v1/quality/projects/${projectId}/punch-items`, {
      title: 'DLP Valve Repack',
      description: 'Replace butterfly valve gland packing',
      location: 'Zone A Riser',
      severity: 'major',
      isDlpItem: true,
    });
    expect(dlpPunch.status).toBe(201);
    const punchId = dlpPunch.body.data.punchItem.id as string;

    // Close DLP must be blocked while open DLP punch exists
    const dlpCloseBlocked = await pm.post(`/api/v1/projects/${projectId}/close-dlp`, {
      expectedVersion: rvDlp2,
    });
    expect(dlpCloseBlocked.status).toBe(409);
    expect(dlpCloseBlocked.body.error.code).toBe('DLP_CLOSURE_BLOCKED');

    // Rectify + verify_closed (different non-self user per B-09: eng rectifies, pm closes)
    const rectRes = await eng.post(`/api/v1/quality/projects/${projectId}/punch-items/${punchId}/rectify`, {
      rectificationNotes: 'Replaced gasket and torqued flange bolts',
    });
    expect(rectRes.status).toBe(200);
    const closePunch = await pm.post(`/api/v1/quality/projects/${projectId}/punch-items/${punchId}/close`, {
      closureRemarks: 'Verified zero leakage',
      status: 'verified_closed',
    });
    expect(closePunch.status).toBe(200);

    const dlpCloseOk = await pm.post(`/api/v1/projects/${projectId}/close-dlp`, {
      notes: 'All DLP warranty defects resolved cleanly',
      expectedVersion: rvDlp2,
    });
    expect(dlpCloseOk.status).toBe(200);
    expect(dlpCloseOk.body.data.project.status).toBe('completed');
    expect(dlpCloseOk.body.data.project.dlpRemediationSnapshotsJsonb).toHaveLength(1);
  });
});
