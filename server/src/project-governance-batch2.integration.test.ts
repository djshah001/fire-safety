import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { hashPassword } from './core/security/password.js';
import {
  accountantPermissionCodes,
  designHeadPermissionCodes,
  managementPermissionCodes,
  permissionCatalog,
  projectManagerPermissionCodes,
  siteEngineerPermissionCodes,
  storekeeperPermissionCodes,
} from './core/security/permissions.js';
import { closeDatabase, pool } from './infrastructure/database/db.js';
import { cleanupTestAuditEvents } from './test-helpers/cleanupAuditEvents.js';

const ORIGIN = 'http://localhost:5173';
const PASSWORD = 'Batch2Gov123!';
const COMPANY_NAME = 'Project Governance Batch2 Integration Co';

function cookieValue(raw: string, prefix: string): string {
  return raw.split(';', 1)[0]!.slice(prefix.length);
}

function csrfFrom(res: request.Response): string {
  const raw = res.headers['set-cookie'];
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const prefix = `${env.CSRF_COOKIE_NAME}=`;
  const found = list.find((c) => c.startsWith(prefix));
  if (!found) throw new Error('CSRF cookie missing.');
  return decodeURIComponent(cookieValue(found, prefix));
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
    del: (url: string) =>
      agent.delete(url).set('Origin', ORIGIN).set('X-CSRF-Token', csrf),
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

describe('Project Governance & Quality Lifecycle (Batch 2 Migration 0059 — Real PostgreSQL)', () => {
  const app = createApp();
  let companyId = '';
  let adminId = '';
  let pmId = '';
  let pm2Id = '';
  let engId = '';
  let qaId = '';
  let storeId = '';
  let financeId = '';
  let mgmtId = '';

  const adminEmail = 'b2-admin@example.test';
  const pmEmail = 'b2-pm@example.test';
  const pm2Email = 'b2-pm2@example.test';
  const engEmail = 'b2-eng@example.test';
  const qaEmail = 'b2-qa@example.test';
  const storeEmail = 'b2-store@example.test';
  const financeEmail = 'b2-finance@example.test';
  const mgmtEmail = 'b2-mgmt@example.test';

  let customerId = '';
  let contactId = '';
  let siteId = '';
  let svcId = '';
  let purposeId = '';
  let sectorId = '';
  let designJobId = '';
  let designRevId = '';
  let boqRevId = '';
  let unitId = '';
  let itemId = '';
  let warehouseId = '';
  let mainLocId = '';
  let projectId = '';

  async function cleanupCompany(targetCompanyId: string) {
    await cleanupTestAuditEvents(pool, targetCompanyId);
    const statements = [
      'delete from discrepancy_reports where company_id = $1',
      'delete from project_handover_documents where company_id = $1',
      'delete from project_review_delegates where company_id = $1',
      'delete from project_delays where company_id = $1',
      'delete from dpr_stock_reservations where company_id = $1',
      'delete from daily_report_material_consumption where company_id = $1',
      'delete from daily_report_task_progress where daily_report_revision_id in (select id from daily_report_revisions where daily_report_id in (select id from daily_progress_reports where company_id = $1))',
      'delete from daily_report_revisions where daily_report_id in (select id from daily_progress_reports where company_id = $1)',
      'delete from daily_progress_reports where company_id = $1',
      'delete from credit_notes where company_id = $1',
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
      'delete from admin_override_countersigns where company_id = $1',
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

    const roleDefs = [
      { id: randomUUID(), code: 'system_admin', name: 'System Admin', perms: Object.keys(permissionCatalog) },
      { id: randomUUID(), code: 'project_manager', name: 'Project Manager', perms: [...projectManagerPermissionCodes, 'inventory.request.create', 'project.closure.execute'] },
      { id: randomUUID(), code: 'site_engineer', name: 'Site Engineer', perms: siteEngineerPermissionCodes },
      { id: randomUUID(), code: 'design_engineer', name: 'Quality / Design Eng', perms: [...designHeadPermissionCodes, ...siteEngineerPermissionCodes, 'project.punch_item.close', 'project.handover.certify'] },
      { id: randomUUID(), code: 'storekeeper', name: 'Storekeeper', perms: storekeeperPermissionCodes },
      { id: randomUUID(), code: 'accountant', name: 'Accountant', perms: accountantPermissionCodes },
      { id: randomUUID(), code: 'management', name: 'Management', perms: managementPermissionCodes },
    ];
    for (const r of roleDefs) {
      await pool.query(
        `insert into roles (id, company_id, code, name, is_system, is_active) values ($1, $2, $3, $4, true, true)`,
        [r.id, companyId, r.code, r.name],
      );
      for (const perm of new Set(r.perms)) {
        await pool.query(
          'insert into role_permissions (role_id, permission_code) values ($1, $2) on conflict do nothing',
          [r.id, perm],
        );
      }
    }

    const passwordHash = await hashPassword(PASSWORD);
    adminId = randomUUID();
    pmId = randomUUID();
    pm2Id = randomUUID();
    engId = randomUUID();
    qaId = randomUUID();
    storeId = randomUUID();
    financeId = randomUUID();
    mgmtId = randomUUID();

    const userSeed = [
      [adminId, 'B2 Admin', adminEmail, roleDefs[0]!.id],
      [pmId, 'B2 PM 1', pmEmail, roleDefs[1]!.id],
      [pm2Id, 'B2 PM 2', pm2Email, roleDefs[1]!.id],
      [engId, 'B2 Site Eng', engEmail, roleDefs[2]!.id],
      [qaId, 'B2 QA Reviewer', qaEmail, roleDefs[3]!.id],
      [storeId, 'B2 Storekeeper', storeEmail, roleDefs[4]!.id],
      [financeId, 'B2 Accountant', financeEmail, roleDefs[5]!.id],
      [mgmtId, 'B2 Management', mgmtEmail, roleDefs[6]!.id],
    ] as const;

    for (const [uid, name, email, rid] of userSeed) {
      await pool.query(
        `insert into users (id, company_id, name, email, email_normalized, password_hash, status, must_change_password)
         values ($1, $2, $3, $4, $4, $5, 'active', false)`,
        [uid, companyId, name, email, passwordHash],
      );
      await pool.query(
        `insert into user_role_assignments (company_id, user_id, role_id) values ($1, $2, $3)`,
        [companyId, uid, rid],
      );
    }

    await pool.query(
      `insert into company_commercial_settings (
         company_id, legal_name, trade_name, document_number_prefix, project_start_backdate_limit_days, expense_receipt_threshold
       ) values ($1, $2, $2, 'B2', 30, '500.00')`,
      [companyId, COMPANY_NAME],
    );

    customerId = randomUUID();
    contactId = randomUUID();
    siteId = randomUUID();
    svcId = randomUUID();
    purposeId = randomUUID();
    sectorId = randomUUID();
    const leadId = randomUUID();
    const oppId = randomUUID();

    await pool.query(
      `insert into customers (id, company_id, display_name, display_name_normalized, created_by_user_id)
       values ($1, $2, 'B2 Client Industries', 'b2 client industries', $3)`,
      [customerId, companyId, adminId],
    );
    await pool.query(
      `insert into customer_contacts (id, company_id, customer_id, name, phone, phone_normalized, is_primary, created_by_user_id)
       values ($1, $2, $3, 'Client Lead', '9876543210', '+919876543210', true, $4)`,
      [contactId, companyId, customerId, adminId],
    );
    await pool.query(
      `insert into sites (id, company_id, customer_id, name, address_line_1, city, country, status, created_by_user_id)
       values ($1, $2, $3, 'B2 Industrial Plant', 'Plot 12 GIDC', 'Vadodara', 'India', 'active', $4)`,
      [siteId, companyId, customerId, adminId],
    );
    await pool.query(
      `insert into service_categories (id, company_id, code, name, name_normalized, created_by_user_id)
       values ($1, $2, 'B2-HYD', 'Hydrant System', 'hydrant system', $3)`,
      [svcId, companyId, adminId],
    );
    await pool.query(
      `insert into lead_purposes (id, company_id, code, name, name_normalized, created_by_user_id) values ($1, $2, 'NEW', 'New Project', 'new project', $3)`,
      [purposeId, companyId, adminId],
    );
    await pool.query(
      `insert into market_sectors (id, company_id, code, name, name_normalized, created_by_user_id) values ($1, $2, 'MFG', 'Manufacturing', 'manufacturing', $3)`,
      [sectorId, companyId, adminId],
    );
    await pool.query(
      `insert into leads (id, company_id, lead_number, inquiry_name, contact_name, phone, phone_normalized, source, service_category_id, purpose_id, sector_id, owner_user_id, customer_id, primary_contact_id, site_id, stage, qualification_notes, created_by_user_id)
       values ($1, $2, 'B2-LD-001', 'B2 Plant Fire System', 'Client Lead', '9876543210', '+919876543210', 'Direct', $3, $4, $5, $6, $7, $8, $9, 'design_authorized', 'Authorized', $6)`,
      [leadId, companyId, svcId, purposeId, sectorId, adminId, customerId, contactId, siteId],
    );
    await pool.query(
      `insert into opportunities (id, company_id, lead_id, customer_id, primary_contact_id, site_id, title, commercial_state, created_by_user_id)
       values ($1, $2, $3, $4, $5, $6, 'B2 Opp', 'awarded', $7)`,
      [oppId, companyId, leadId, customerId, contactId, siteId, adminId],
    );
    for (const memberId of [pmId, pm2Id, engId, qaId, mgmtId]) {
      await pool.query(`insert into lead_members (company_id, lead_id, user_id, role) values ($1, $2, $3, 'collaborator') on conflict do nothing`, [companyId, leadId, memberId]);
      await pool.query(`insert into opportunity_members (company_id, opportunity_id, user_id, role) values ($1, $2, $3, 'sales') on conflict do nothing`, [companyId, oppId, memberId]);
      await pool.query(`insert into customer_members (company_id, customer_id, user_id, role) values ($1, $2, $3, 'editor') on conflict do nothing`, [companyId, customerId, memberId]);
    }

    designJobId = randomUUID();
    designRevId = randomUUID();
    boqRevId = randomUUID();
    await pool.query(
      `insert into design_jobs (id, company_id, lead_id, opportunity_id, title, status, designer_user_id, design_head_user_id, designer_assigned_at, design_due_at, designer_completed_at, authorization_notes, authorized_by_user_id)
       values ($1, $2, $3, $4, 'B2 Design Job', 'customer_approved', $5, $6, now() - interval '2 day', now() + interval '5 day', now() - interval '1 day', 'Authorized', $6)`,
      [designJobId, companyId, leadId, oppId, engId, adminId],
    );
    await pool.query(
      `insert into design_package_revisions (id, company_id, design_job_id, revision_number, title, change_summary, status, created_by_user_id, submitted_by_user_id, submitted_at)
       values ($1, $2, $3, 1, 'Design R1', 'Hydrant design', 'customer_approved', $4, $4, now() - interval '1 day')`,
      [designRevId, companyId, designJobId, engId],
    );
    await pool.query(
      `insert into design_customer_decisions (id, company_id, revision_id, decision, evidence_reference, recorded_by_user_id)
       values ($1, $2, $3, 'approved', 'MAIL-APPROVED', $4)`,
      [randomUUID(), companyId, designRevId, adminId],
    );
    await pool.query(
      `insert into boq_revisions (id, company_id, design_job_id, design_revision_id, revision_number, title, change_summary, status, created_by_user_id, submitted_by_user_id, submitted_at)
       values ($1, $2, $3, $4, 1, 'BOQ R1', 'BOQ baseline', 'approved', $5, $5, now() - interval '1 day')`,
      [boqRevId, companyId, designJobId, designRevId, engId],
    );

    const quotationId = randomUUID();
    const quotationRevId = randomUUID();
    await pool.query(
      `insert into quotations (id, company_id, design_job_id, opportunity_id, quotation_number, created_by_user_id)
       values ($1, $2, $3, $4, 'B2-QT-001', $5)`,
      [quotationId, companyId, designJobId, oppId, adminId],
    );
    await pool.query(
      `insert into quotation_revisions (id, company_id, quotation_id, boq_revision_id, revision_number, status, title, customer_name_snapshot, exclusions, delivery_terms, payment_terms, tax_label, subtotal, tax_amount, grand_total, created_by_user_id, submitted_by_user_id, submitted_at, approved_by_user_id, approved_at, issued_by_user_id, issued_at)
       values ($1, $2, $3, $4, 1, 'accepted', 'B2 Quote R1', 'B2 Client Industries', 'None', '15 days', 'Standard', 'GST 18%', '200000.00', '36000.00', '236000.00', $5, $5, now() - interval '2 day', $6, now() - interval '2 day', $5, now() - interval '1 day')`,
      [quotationRevId, companyId, quotationId, boqRevId, pmId, adminId],
    );
    await pool.query(
      `insert into quotation_customer_decisions (id, company_id, quotation_revision_id, decision, customer_order_reference, evidence_reference, recorded_by_user_id)
       values ($1, $2, $3, 'accepted', 'PO-B2-99', 'CLIENT-PO-B2', $4)`,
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
       values ($1, $2, 'PIPE', 'Pipes & Valves', 'pipes & valves', $3)`,
      [catId, companyId, adminId],
    );
    await pool.query(
      `insert into items (id, company_id, category_id, code, name, name_normalized, item_type, unit_id, created_by_user_id)
       values ($1, $2, $3, 'B2-PIPE-1', 'GI Pipe 100mm', 'gi pipe 100mm', 'consumable', $4, $5)`,
      [itemId, companyId, catId, unitId, adminId],
    );
    await pool.query(
      `insert into warehouses (id, company_id, code, name, warehouse_type, address_line1, city, state, is_active)
       values ($1, $2, 'B2-WH', 'Central Store', 'central_warehouse', 'Plot 2 GIDC', 'Vadodara', 'Gujarat', 1)`,
      [warehouseId, companyId],
    );
    await pool.query(
      `insert into stock_locations (id, company_id, warehouse_id, code, name, location_type, is_active)
       values ($1, $2, $3, 'MAIN', 'Main Store', 'main', 1)`,
      [mainLocId, companyId, warehouseId],
    );
    await pool.query(
      `insert into stock_balances (company_id, warehouse_id, location_id, item_id, brand_offering_id, quantity_on_hand, quantity_reserved)
       values ($1, $2, $3, $4, null, '100.0000', '0.0000')`,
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

  it('starts project with commercial LD/retention terms and validates cross-functional access redaction & delegates', async () => {
    const pm = await loginAs(app, pmEmail);
    const finance = await loginAs(app, financeEmail);
    const store = await loginAs(app, storeEmail);
    const eng = await loginAs(app, engEmail);
    const mgmt = await loginAs(app, mgmtEmail);

    const startRes = await mgmt.post(`/api/v1/projects/from-design/${designJobId}`, {
      title: 'B2 Governance Hydrant Project',
      designRevisionId: designRevId,
      manualFulfillmentPlan: true,
      projectManagerUserId: pmId,
      memberUserIds: [engId, qaId],
      startDate: istDateOffset(-2),
      targetCompletionDate: istDateOffset(25),
      contractualCompletionDate: istDateOffset(25),
      ldEnabled: true,
      ldRatePercentPerWeek: '0.50',
      ldCapPercent: '5.00',
      retentionPercent: '5.00',
      startReason: 'Approved design & PO-B2-99 baseline active',
      idempotencyKey: `b2-start-${randomUUID()}`,
    });
    expect(startRes.status).toBe(201);
    projectId = startRes.body.data.project.id;
    expect(startRes.body.data.commercialBaseline).toMatchObject({
      ldEnabled: true,
      retentionPercent: '5.00',
    });

    // Cross-functional Finance read without project membership -> limited visibleTabs
    const finRes = await finance.get(`/api/v1/projects/${projectId}`);
    expect(finRes.status).toBe(200);
    expect(finRes.body.data.accessScope.hasFinanceCrossAccess).toBe(true);
    expect(finRes.body.data.accessScope.visibleTabs).toContain('finance');
    expect(finRes.body.data.accessScope.visibleTabs).not.toContain('dpr');

    // Cross-functional Store read without project membership AND without Store activity -> 404; once MIR/DC exists (Test 4) -> visibleTabs ['overview', 'materials']
    const storeBeforeActivity = await store.get(`/api/v1/projects/${projectId}`);
    expect(storeBeforeActivity.status).toBe(404);

    // Delegate reviewer: blocks self-delegation and >30 day windows
    const selfDel = await mgmt.post('/api/v1/projects/review-delegates', {
      projectId,
      delegatorUserId: pmId,
      delegateUserId: pmId,
      permissionCode: 'project.delay.review',
      validFrom: istDateOffset(0),
      validTo: istDateOffset(5),
    });
    expect(selfDel.status).toBe(422);

    const longDel = await mgmt.post('/api/v1/projects/review-delegates', {
      projectId,
      delegatorUserId: pmId,
      delegateUserId: pm2Id,
      permissionCode: 'project.delay.review',
      validFrom: istDateOffset(0),
      validTo: istDateOffset(45),
    });
    expect(longDel.status).toBe(422);

    const validDel = await mgmt.post('/api/v1/projects/review-delegates', {
      projectId,
      delegatorUserId: pmId,
      delegateUserId: pm2Id,
      permissionCode: 'project.delay.review',
      validFrom: istDateOffset(0),
      validTo: istDateOffset(10),
      reason: 'Short PM leave delegation',
    });
    expect(validDel.status).toBe(201);
    const delId = validDel.body.data.delegate.id;

    const delRevokeRes = await mgmt.del(`/api/v1/projects/review-delegates/${delId}`);
    expect(delRevokeRes.status).toBe(200);
    expect(delRevokeRes.body.data.delegate.isActive).toBe(false);

    // Ensure site engineer without delegate still sees regular member tabs
    const engProjRes = await eng.get(`/api/v1/projects/${projectId}`);
    expect(engProjRes.status).toBe(200);
    expect(engProjRes.body.data.accessScope.isMember).toBe(true);
  });

  it('enforces delay date match, anchor milestone cascade, EOT management shift, and cascade reversal', async () => {
    const pm = await loginAs(app, pmEmail);
    const mgmt = await loginAs(app, mgmtEmail);
    const eng = await loginAs(app, engEmail);

    const msRes = await pm.post(`/api/v1/execution/projects/${projectId}/milestones`, {
      name: 'Piping Installation MS-1',
      targetDate: istDateOffset(10),
      billingPercentage: 40,
    });
    expect(msRes.status).toBe(201);
    const milestoneId = msRes.body.data.milestone.id;

    // Delay date mismatch -> 400/422
    const mismatchDelay = await eng.post(`/api/v1/execution/projects/${projectId}/delays`, {
      affectedMilestoneId: milestoneId,
      reasonCategory: 'client_delay',
      responsibleParty: 'customer',
      delayDays: 5,
      originalTargetDate: istDateOffset(10),
      revisedTargetDate: istDateOffset(20),
      impactDescription: 'Client delayed site clearance',
      mitigationPlan: 'Re-sequence crew upon handover',
    });
    expect(mismatchDelay.status).toBeGreaterThanOrEqual(400);

    // Upload EOT evidence private file required for EOT delay requests
    const eotFileRes = await eng.agent
      .post(`/api/v1/projects/${projectId}/files?category=eot_evidence`)
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', eng.csrf)
      .attach('file', Buffer.from('%PDF-1.4 eot'), { filename: 'eot.pdf', contentType: 'application/pdf' });
    expect(eotFileRes.status).toBe(201);
    const eotEvidenceFileId = eotFileRes.body.data.file.id as string;

    // Unanchored project-wide non-EOT delay cascade -> 422 CASCADE_ANCHOR_MILESTONE_REQUIRED
    const unanchoredDelay = await eng.post(`/api/v1/execution/projects/${projectId}/delays`, {
      reasonCategory: 'client_delay',
      responsibleParty: 'customer',
      delayDays: 7,
      originalTargetDate: istDateOffset(25),
      revisedTargetDate: istDateOffset(32),
      impactDescription: 'Plant shutdown delayed civil handover',
      mitigationPlan: 'Reschedule fabrication batch',
    });
    expect(unanchoredDelay.status).toBe(201);
    const unanchoredDelayId = unanchoredDelay.body.data.delay.id;

    const badCascade = await pm.post(`/api/v1/execution/projects/${projectId}/delays/${unanchoredDelayId}/review`, {
      action: 'approve',
      reviewNotes: 'Trying unanchored cascade',
      cascadeSchedule: true,
    });
    expect(badCascade.status).toBe(422);
    expect(badCascade.body.error.code).toBe('CASCADE_ANCHOR_MILESTONE_REQUIRED');

    // Anchored EOT delay approved by Management shifts contractual completion date & milestone
    const anchoredDelay = await eng.post(`/api/v1/execution/projects/${projectId}/delays`, {
      affectedMilestoneId: milestoneId,
      reasonCategory: 'client_delay',
      responsibleParty: 'customer',
      delayDays: 7,
      originalTargetDate: istDateOffset(10),
      revisedTargetDate: istDateOffset(17),
      impactDescription: 'Delayed riser shaft clearance',
      mitigationPlan: 'Deploy double crew post handover',
      isEotRequest: true,
      eotEvidenceFileId,
    });
    expect(anchoredDelay.status).toBe(201);
    const delayId = anchoredDelay.body.data.delay.id;

    const eotApprove = await mgmt.post(`/api/v1/execution/projects/${projectId}/delays/${delayId}/review`, {
      action: 'approve',
      reviewNotes: 'EOT verified against client notice',
      cascadeSchedule: true,
    });
    expect(eotApprove.status).toBe(200);
    expect(eotApprove.body.data.delay.cascadeApplied).toBe(true);

    // Reverse cascade restores milestone target date
    const revRes = await pm.post(`/api/v1/execution/projects/${projectId}/delays/${delayId}/reverse-cascade`, {
      reason: 'Client recovered bay access early via shift change',
    });
    expect(revRes.status).toBe(200);
    expect(revRes.body.data.delay.isReversed).toBe(true);
  });

  it('enforces expense thresholds (>500 receipt, >5000 senior tier), duplicates, and variation lifecycle', async () => {
    const pm = await loginAs(app, pmEmail);
    const mgmt = await loginAs(app, mgmtEmail);
    const eng = await loginAs(app, engEmail);

    // Expense > 500 without receipt -> blocked
    const noReceipt = await eng.post(`/api/v1/execution/projects/${projectId}/expenses`, {
      category: 'local_purchase',
      amount: 750,
      expenseDate: istDateOffset(0),
      description: 'Urgent gasket set purchase',
      paymentMode: 'petty_cash_advance',
      idempotencyKey: `exp-noreceipt-${randomUUID()}`,
    });
    expect(noReceipt.status).toBe(422);

    // Upload private expense receipt via multipart or check threshold on <= 500 then > 5000 with receipt
    const smallExp = await eng.post(`/api/v1/execution/projects/${projectId}/expenses`, {
      category: 'local_purchase',
      amount: 450,
      expenseDate: istDateOffset(0),
      description: 'Consumable PTFE tape batch',
      paymentMode: 'petty_cash_advance',
      idempotencyKey: `exp-small-${randomUUID()}`,
    });
    expect(smallExp.status).toBe(201);

    // 7-day duplicate check
    const dupExp = await eng.post(`/api/v1/execution/projects/${projectId}/expenses`, {
      category: 'local_purchase',
      amount: 450,
      expenseDate: istDateOffset(0),
      description: 'Consumable PTFE tape batch',
      paymentMode: 'petty_cash_advance',
      idempotencyKey: `exp-dup-${randomUUID()}`,
    });
    expect(dupExp.status).toBe(409);

    // Upload private receipt & test > 5000 approval tier block for PM vs Management/Accountant
    const receiptUpload = await eng.agent
      .post(`/api/v1/projects/${projectId}/files?category=expense_receipt`)
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', eng.csrf)
      .attach('file', Buffer.from('%PDF-1.4 receipt'), { filename: 'bill.pdf', contentType: 'application/pdf' });
    expect(receiptUpload.status).toBe(201);
    const receiptId = receiptUpload.body.data.file.id as string;
    const largeExp = await eng.post(`/api/v1/execution/projects/${projectId}/expenses`, {
      category: 'transport',
      amount: 8500,
      expenseDate: istDateOffset(0),
      description: 'Crane hire for riser lifting',
      paymentMode: 'employee_reimbursement',
      receiptFileId: receiptId,
      idempotencyKey: `exp-large-${randomUUID()}`,
    });
    expect(largeExp.status).toBe(201);
    const largeExpId = largeExp.body.data.expense.id;

    const pmBigApprove = await pm.post(`/api/v1/execution/projects/${projectId}/expenses/${largeExpId}/review`, {
      action: 'approve',
      reviewNotes: 'Trying PM approve above 5000',
    });
    expect(pmBigApprove.status).toBe(403);
    expect(pmBigApprove.body.error.code).toBe('EXPENSE_APPROVAL_TIER_EXCEEDED');

    const mgmtApprove = await mgmt.post(`/api/v1/execution/projects/${projectId}/expenses/${largeExpId}/review`, {
      action: 'approve',
      reviewNotes: 'Management approved >5000 crane hire',
    });
    expect(mgmtApprove.status).toBe(200);

    // Variation: submit-to-customer & withdraw + negative deltaQty
    const varRes = await pm.post(`/api/v1/execution/projects/${projectId}/variations`, {
      title: 'Riser Valve Reduction Scope',
      description: 'Remove redundant 100mm loop section',
      reasonCategory: 'design_optimization',
      scopeDeltaSummary: 'Deduction of 4 Nos pipe length',
      scheduleImpactDays: 0,
      costImpactAmount: -12000,
      extraMaterialItems: [
        { itemId, unitId, deltaQty: '-4.0000', notes: 'Deduct unused pipe allocation' },
      ],
      idempotencyKey: `var-${randomUUID()}`,
    });
    expect(varRes.status).toBe(201);
    const varId = varRes.body.data.variation.id;

    const revVar = await (await loginAs(app, qaEmail)).post(
      `/api/v1/execution/projects/${projectId}/variations/${varId}/review-internal`,
      { action: 'approve_internal', designReviewNotes: 'Reviewed hydraulic calcs' },
    );
    expect(revVar.status).toBe(200);

    const subClient = await pm.post(`/api/v1/execution/projects/${projectId}/variations/${varId}/submit-to-customer`, {
      submissionNotes: 'Sent CO for client signoff',
    });
    expect(subClient.status).toBe(200);
    expect(subClient.body.data.variation.status).toBe('submitted_to_customer');

    const withdrawVar = await pm.post(`/api/v1/execution/projects/${projectId}/variations/${varId}/withdraw`, {
      reason: 'Client deferred loop omission decision',
    });
    expect(withdrawVar.status).toBe(200);
    expect(withdrawVar.body.data.variation.status).toBe('withdrawn');

    const cancelVar = await pm.post(`/api/v1/execution/projects/${projectId}/variations/${varId}/cancel`, {
      cancellationReason: 'Replaced by revised scope annex',
    });
    expect(cancelVar.status).toBe(200);
    expect(cancelVar.body.data.variation.status).toBe('cancelled');
  });

  it('tracks POD discrepancy quarantine, resolution, member removal check, and PM transfer while started', async () => {
    const pm = await loginAs(app, pmEmail);
    const store = await loginAs(app, storeEmail);
    const mgmt = await loginAs(app, mgmtEmail);

    const mirRes = await pm.post('/api/v1/inventory/material-issue-requests', {
      projectId,
      warehouseId,
      requestCategory: 'site_consumable',
      reason: 'Site pipe issuance for discrepancy test',
      lines: [{ itemId, unitId, requestedQty: '10.0000' }],
    });
    expect(mirRes.status).toBe(201);
    const mirId = mirRes.body.data.request.id;

    // Now that Store activity exists, Storekeeper has cross-functional read scoped strictly to overview + materials
    const storeCrossRes = await store.get(`/api/v1/projects/${projectId}`);
    expect(storeCrossRes.status).toBe(200);
    expect(storeCrossRes.body.data.accessScope.hasStoreCrossAccess).toBe(true);
    expect(storeCrossRes.body.data.accessScope.visibleTabs).toEqual(['overview', 'materials']);

    expect((await store.post(`/api/v1/inventory/material-issue-requests/${mirId}/approve`, {})).status).toBe(200);
    const dispMir = await store.post(`/api/v1/inventory/material-issue-requests/${mirId}/dispatch`, {
      lines: [{ mirLineId: mirRes.body.data.request.lines[0].id, dispatchedQty: '10.0000' }],
    });
    expect(dispMir.status).toBe(201);
    const dcId = dispMir.body.data.challan.id;
    const dcLineId = dispMir.body.data.challan.lines[0].id;

    // Verify POD (by site/PM holding inventory.pod.verify) with 8 received + 2 damaged/short -> moves 2 to DISCREPANCY_QUARANTINE and creates discrepancy report
    const podRes = await pm.agent
      .post(`/api/v1/inventory/delivery-challans/${dcId}/verify-pod`)
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', pm.csrf)
      .attach('photo', Buffer.from('%PDF-1.4 pod'), { filename: 'pod.pdf', contentType: 'application/pdf' })
      .field('idempotencyKey', `pod1-${randomUUID()}`)
      .field('rowVersion', String(dispMir.body.data.challan.rowVersion))
      .field('verificationNotes', '2 lengths damaged in transit')
      .field(
        'lines',
        JSON.stringify([
          { dcLineId, verifiedReceivedQty: '8.0000', damagedOrShortQty: '2.0000', lineRemarks: 'Bent pipe' },
        ]),
      );
    expect(podRes.status).toBe(200);
    expect(podRes.body.data.challan.status).toBe('discrepancy_pending');

    const discList = await store.get(`/api/v1/inventory/discrepancies?projectId=${projectId}`);
    expect(discList.status).toBe(200);
    expect(discList.body.data.discrepancies).toHaveLength(1);
    const discrepancyId = discList.body.data.discrepancies[0].id;

    const discResolve = await mgmt.post(`/api/v1/inventory/discrepancies/${discrepancyId}/resolve`, {
      resolutionType: 'write_off',
      resolutionNotes: 'Carrier transit damage written off after inspection',
    });
    expect(discResolve.status).toBe(200);
    expect(discResolve.body.data.discrepancy.status).toBe('resolved');

    // Member removal blocked if owning open task, succeeds with reassignToUserId
    const taskRes = await pm.post(`/api/v1/execution/projects/${projectId}/tasks`, {
      title: 'Fix Hydrostatic Flange',
      assignedUserId: engId,
      plannedStartDate: istDateOffset(0),
      plannedEndDate: istDateOffset(3),
    });
    expect(taskRes.status).toBe(201);

    const removeBlocked = await pm.del(`/api/v1/projects/${projectId}/members/${engId}`);
    expect(removeBlocked.status).toBe(422);
    expect(removeBlocked.body.error.code).toBe('MEMBER_HAS_OPEN_WORK');

    const removeReassign = await pm.del(`/api/v1/projects/${projectId}/members/${engId}?reassignToUserId=${pmId}`);
    expect(removeReassign.status).toBe(200);

    // PM transfer to pm2Id
    const transferRes = await pm.post(`/api/v1/projects/${projectId}/transfer-pm`, {
      newPmUserId: pm2Id,
      reason: 'Reassigning portfolio manager for handover',
    });
    expect(transferRes.status).toBe(200);

    // Complete open task so it won't affect completion checks if needed later
    await pm.put(`/api/v1/execution/projects/${projectId}/tasks/${taskRes.body.data.task.id}`, {
      status: 'completed',
      progressPercentage: 100,
    });
  });

  it('enforces quality criteria gate, independent retest, handover four-eyes, and closure exception role boundary', async () => {
    const pm2 = await loginAs(app, pm2Email);
    const qa = await loginAs(app, qaEmail);
    const mgmt = await loginAs(app, mgmtEmail);

    // Failed hydrostatic pressure test (< requiredMinPressureBar) auto-evaluates failed criteria + creates punch item
    const failTestRes = await pm2.post(`/api/v1/quality/projects/${projectId}/test-reports`, {
      testType: 'hydrostatic_pressure',
      testDate: istDateOffset(-1),
      testLocation: 'Riser A Zone 1',
      parameters: {
        appliedPressureBar: 8,
        requiredMinPressureBar: 10.5,
        holdDurationMinutes: 60,
        pressureDropBar: 1.2,
      },
      remarks: 'Joint leaked at flange B2',
    });
    expect(failTestRes.status).toBe(201);
    expect(failTestRes.body.data.testReport.computedResult).toBe('fail');

    const punchesRes = await pm2.get(`/api/v1/quality/projects/${projectId}/punch-items`);
    expect(punchesRes.status).toBe(200);
    const punchList = punchesRes.body.data.punchItems as Array<{ id: string }>;
    expect(punchList.length).toBeGreaterThanOrEqual(1);
    const punchId = punchList[0]!.id;

    expect(
      (
        await pm2.post(`/api/v1/quality/projects/${projectId}/punch-items/${punchId}/rectify`, {
          rectificationNotes: 'Flange gasket replaced and torqued',
        })
      ).status,
    ).toBe(200);

    // Upload private handover docs -> pending_review
    const clrFileRes = await pm2.agent
      .post(`/api/v1/projects/${projectId}/files?category=handover_clearance`)
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', pm2.csrf)
      .attach('file', Buffer.from('%PDF-1.4 clr'), { filename: 'clr.pdf', contentType: 'application/pdf' });
    const nocFileRes = await pm2.agent
      .post(`/api/v1/projects/${projectId}/files?category=handover_noc`)
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', pm2.csrf)
      .attach('file', Buffer.from('%PDF-1.4 noc'), { filename: 'noc.pdf', contentType: 'application/pdf' });
    const cmpFileRes = await pm2.agent
      .post(`/api/v1/projects/${projectId}/files?category=handover_completion`)
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', pm2.csrf)
      .attach('file', Buffer.from('%PDF-1.4 cmp'), { filename: 'cmp.pdf', contentType: 'application/pdf' });

    expect(
      (
        await pm2.put(`/api/v1/quality/projects/${projectId}/handover/clearance`, {
          clearanceCertificateNumber: 'CLR-B2-01',
          clearanceCertificateIssuer: 'CFO Office',
          clearanceCertificateDate: istDateOffset(0),
          clearanceCertificateFileId: clrFileRes.body.data.file.id,
          clearanceCertificateStatus: 'uploaded',
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await pm2.put(`/api/v1/quality/projects/${projectId}/handover/noc`, {
          nocNumber: 'NOC-B2-01',
          nocIssuer: 'Fire Dept',
          nocDate: istDateOffset(0),
          nocFileId: nocFileRes.body.data.file.id,
          nocStatus: 'uploaded',
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await pm2.put(`/api/v1/quality/projects/${projectId}/handover/completion-document`, {
          completionDocumentNumber: 'CMP-B2-01',
          completionSignatoryName: 'Client GM',
          completionDate: istDateOffset(0),
          completionDocumentFileId: cmpFileRes.body.data.file.id,
          completionDocumentStatus: 'uploaded',
        })
      ).status,
    ).toBe(200);

    // Four-eyes review by different reviewer (QA)
    expect((await qa.post(`/api/v1/quality/projects/${projectId}/handover/clearance/review`, { decision: 'accepted' })).status).toBe(200);
    expect((await qa.post(`/api/v1/quality/projects/${projectId}/handover/noc/review`, { decision: 'accepted' })).status).toBe(200);
    expect((await qa.post(`/api/v1/quality/projects/${projectId}/handover/completion/review`, { decision: 'accepted' })).status).toBe(200);

    // Handover certify blocked while snag unresolved -> 400 HANDOVER_UNRESOLVED_SNAGS
    const snagBlocked = await pm2.post(`/api/v1/quality/projects/${projectId}/handover/certify-completion`, {
      completionNotes: 'Attempting premature certify',
    });
    expect(snagBlocked.status).toBe(400);

    // Passing retest conducted & verified by QA after rectification clears punch
    const passTestRes = await qa.post(`/api/v1/quality/projects/${projectId}/test-reports`, {
      testType: 'hydrostatic_pressure',
      testDate: istDateOffset(0),
      testLocation: 'Riser A Zone 1',
      parameters: {
        appliedPressureBar: 12,
        requiredMinPressureBar: 10.5,
        holdDurationMinutes: 120,
        pressureDropBar: 0,
      },
      remarks: 'Held 12 bar zero drop',
    });
    expect(passTestRes.status).toBe(201);
    expect(passTestRes.body.data.testReport.computedResult).toBe('pass');
    // Independent verification: qa conducted passTestRes so pm2 verifies it (different user!)
    const verifiedPassTest = await pm2.put(
      `/api/v1/quality/projects/${projectId}/test-reports/${passTestRes.body.data.testReport.id}`,
      { status: 'verified' },
    );
    expect(verifiedPassTest.status).toBe(200);

    expect(
      (
        await qa.post(`/api/v1/quality/projects/${projectId}/punch-items/${punchId}/close`, {
          status: 'verified_closed',
          closureRemarks: 'Verified passing hydrostatic re-test',
          retestTestReportId: passTestRes.body.data.testReport.id,
        })
      ).status,
    ).toBe(200);

    // Requiring sounder_db_level before logging it triggers 409 HANDOVER_QUALITY_GATE_FAILED
    expect(
      (
        await pm2.put(`/api/v1/quality/projects/${projectId}/handover/required-tests`, {
          requiredTestTypes: ['hydrostatic_pressure', 'sounder_db_level'],
        })
      ).status,
    ).toBe(200);
    const gateBlocked = await pm2.post(`/api/v1/quality/projects/${projectId}/handover/certify-completion`, {
      completionNotes: 'Attempting certify with missing sounder test',
    });
    expect(gateBlocked.status).toBe(409);
    expect(
      (
        await pm2.put(`/api/v1/quality/projects/${projectId}/handover/required-tests`, {
          requiredTestTypes: ['hydrostatic_pressure'],
        })
      ).status,
    ).toBe(200);

    const certifyOk = await pm2.post(`/api/v1/quality/projects/${projectId}/handover/certify-completion`, {
      completionNotes: 'All quality gates clear',
    });
    expect(certifyOk.status).toBe(200);
    expect(certifyOk.body.data.handover.isLocked).toBe(true);

    const lockedEdit = await pm2.put(`/api/v1/quality/projects/${projectId}/handover/noc`, {
      nocNumber: 'NOC-MUTATE',
      nocIssuer: 'Fire Dept',
      nocDate: istDateOffset(0),
      nocFileId: nocFileRes.body.data.file.id,
      nocStatus: 'accepted',
    });
    expect(lockedEdit.status).toBe(409);

    const pmClosureFail = await pm2.post(`/api/v1/quality/projects/${projectId}/handover/commercial-closure`, {
      commercialClosureNotes: 'PM trying closure override',
      closureExceptionReason: 'PM override attempt with >=10 chars',
    });
    expect(pmClosureFail.status).toBe(403);
    expect(pmClosureFail.body.error.code).toBe('CLOSURE_EXCEPTION_FORBIDDEN');

    const mgmtNeedsReason = await mgmt.post(`/api/v1/quality/projects/${projectId}/handover/commercial-closure`, {
      commercialClosureNotes: 'Management closure attempt without reason',
    });
    expect(mgmtNeedsReason.status).toBe(409);
  });

  it('enforces on-hold stock reservation release and management-only cancellation settlement with site RTN check', async () => {
    const pm = await loginAs(app, pmEmail);
    const store = await loginAs(app, storeEmail);
    const mgmt = await loginAs(app, mgmtEmail);

    // Seed a dedicated second project in started state for cancellation settlement test
    const lead2Id = randomUUID();
    const opp2Id = randomUUID();
    const job2Id = randomUUID();
    const dRev2Id = randomUUID();
    const bRev2Id = randomUUID();
    const qt2Id = randomUUID();
    const qtRev2Id = randomUUID();

    await pool.query(
      `insert into leads (id, company_id, lead_number, inquiry_name, contact_name, phone, phone_normalized, source, service_category_id, purpose_id, sector_id, owner_user_id, customer_id, primary_contact_id, site_id, stage, qualification_notes, created_by_user_id)
       values ($1, $2, 'B2-LD-002', 'B2 Cancel Scope', 'Client Lead', '9876543210', '+919876543210', 'Direct', $3, $4, $5, $6, $7, $8, $9, 'design_authorized', 'Authorized', $6)`,
      [lead2Id, companyId, svcId, purposeId, sectorId, adminId, customerId, contactId, siteId],
    );
    await pool.query(
      `insert into opportunities (id, company_id, lead_id, customer_id, primary_contact_id, site_id, title, commercial_state, created_by_user_id)
       values ($1, $2, $3, $4, $5, $6, 'B2 Opp 2', 'awarded', $7)`,
      [opp2Id, companyId, lead2Id, customerId, contactId, siteId, adminId],
    );
    for (const memberId of [pmId, mgmtId]) {
      await pool.query(`insert into lead_members (company_id, lead_id, user_id, role) values ($1, $2, $3, 'collaborator') on conflict do nothing`, [companyId, lead2Id, memberId]);
      await pool.query(`insert into opportunity_members (company_id, opportunity_id, user_id, role) values ($1, $2, $3, 'sales') on conflict do nothing`, [companyId, opp2Id, memberId]);
    }
    await pool.query(
      `insert into design_jobs (id, company_id, lead_id, opportunity_id, title, status, designer_user_id, design_head_user_id, designer_assigned_at, design_due_at, designer_completed_at, authorization_notes, authorized_by_user_id)
       values ($1, $2, $3, $4, 'B2 Cancel Design', 'customer_approved', $5, $6, now() - interval '2 day', now() + interval '5 day', now() - interval '1 day', 'Authorized', $6)`,
      [job2Id, companyId, lead2Id, opp2Id, engId, adminId],
    );
    await pool.query(
      `insert into design_package_revisions (id, company_id, design_job_id, revision_number, title, change_summary, status, created_by_user_id, submitted_by_user_id, submitted_at)
       values ($1, $2, $3, 1, 'Design R1', 'Hydrant design 2', 'customer_approved', $4, $4, now() - interval '1 day')`,
      [dRev2Id, companyId, job2Id, engId],
    );
    await pool.query(
      `insert into design_customer_decisions (id, company_id, revision_id, decision, evidence_reference, recorded_by_user_id)
       values ($1, $2, $3, 'approved', 'MAIL-APP-2', $4)`,
      [randomUUID(), companyId, dRev2Id, adminId],
    );
    await pool.query(
      `insert into boq_revisions (id, company_id, design_job_id, design_revision_id, revision_number, title, change_summary, status, created_by_user_id, submitted_by_user_id, submitted_at)
       values ($1, $2, $3, $4, 1, 'BOQ 2 R1', 'BOQ baseline 2', 'approved', $5, $5, now() - interval '1 day')`,
      [bRev2Id, companyId, job2Id, dRev2Id, engId],
    );
    await pool.query(
      `insert into quotations (id, company_id, design_job_id, opportunity_id, quotation_number, created_by_user_id)
       values ($1, $2, $3, $4, 'B2-QT-002', $5)`,
      [qt2Id, companyId, job2Id, opp2Id, adminId],
    );
    await pool.query(
      `insert into quotation_revisions (id, company_id, quotation_id, boq_revision_id, revision_number, status, title, customer_name_snapshot, exclusions, delivery_terms, payment_terms, tax_label, subtotal, tax_amount, grand_total, created_by_user_id, submitted_by_user_id, submitted_at, approved_by_user_id, approved_at, issued_by_user_id, issued_at)
       values ($1, $2, $3, $4, 1, 'accepted', 'B2 Quote 2 R1', 'B2 Client Industries', 'None', '15 days', 'Standard', 'GST 18%', '100000.00', '18000.00', '118000.00', $5, $5, now() - interval '2 day', $6, now() - interval '2 day', $5, now() - interval '1 day')`,
      [qtRev2Id, companyId, qt2Id, bRev2Id, pmId, adminId],
    );
    await pool.query(
      `insert into quotation_customer_decisions (id, company_id, quotation_revision_id, decision, customer_order_reference, evidence_reference, recorded_by_user_id)
       values ($1, $2, $3, 'accepted', 'PO-B2-CANCEL', 'CLIENT-PO-2', $4)`,
      [randomUUID(), companyId, qtRev2Id, adminId],
    );

    const start2 = await mgmt.post(`/api/v1/projects/from-design/${job2Id}`, {
      title: 'B2 Cancel Settlement Project',
      designRevisionId: dRev2Id,
      manualFulfillmentPlan: true,
      projectManagerUserId: pmId,
      memberUserIds: [],
      startDate: istDateOffset(0),
      targetCompletionDate: istDateOffset(20),
      startReason: 'Started for cancellation lifecycle test',
      idempotencyKey: `b2-start2-${randomUUID()}`,
    });
    expect(start2.status).toBe(201);
    const project2Id = start2.body.data.project.id;
    let proj2Version = start2.body.data.project.rowVersion;

    // Issue 5 pipes to project2 site
    const mir2 = await pm.post('/api/v1/inventory/material-issue-requests', {
      projectId: project2Id,
      warehouseId,
      requestCategory: 'site_consumable',
      reason: 'Pipes for cancellation return test',
      lines: [{ itemId, unitId, requestedQty: '5.0000' }],
    });
    expect(mir2.status).toBe(201);
    expect((await store.post(`/api/v1/inventory/material-issue-requests/${mir2.body.data.request.id}/approve`, {})).status).toBe(200);
    const disp2 = await store.post(`/api/v1/inventory/material-issue-requests/${mir2.body.data.request.id}/dispatch`, {
      lines: [{ mirLineId: mir2.body.data.request.lines[0].id, dispatchedQty: '5.0000' }],
    });
    expect(disp2.status).toBe(201);
    expect(
      (
        await pm.agent
          .post(`/api/v1/inventory/delivery-challans/${disp2.body.data.challan.id}/verify-pod`)
          .set('Origin', ORIGIN)
          .set('X-CSRF-Token', pm.csrf)
          .attach('photo', Buffer.from('%PDF-1.4 pod'), { filename: 'pod2.pdf', contentType: 'application/pdf' })
          .field('idempotencyKey', `pod2-${randomUUID()}`)
          .field('rowVersion', String(disp2.body.data.challan.rowVersion))
          .field('lines', JSON.stringify([{ dcLineId: disp2.body.data.challan.lines[0].id, verifiedReceivedQty: '5.0000', damagedOrShortQty: '0' }]))
      ).status,
    ).toBe(200);

    // Put project2 on hold & verify cancellation settlement is blocked by site stock until RTN accepted
    const holdRes = await mgmt.post(`/api/v1/projects/${project2Id}/status`, {
      status: 'on_hold',
      reason: 'Customer paused project prior to cancellation',
      expectedVersion: proj2Version,
    });
    expect(holdRes.status).toBe(200);
    proj2Version = holdRes.body.data.project.rowVersion;

    const releaseRes = await mgmt.post(`/api/v1/projects/${project2Id}/release-reserved-stock`, {
      expectedVersion: proj2Version,
      reason: 'Release any open stock reservations during hold',
    });
    expect(releaseRes.status).toBe(200);

    const blockedSettle = await mgmt.post(`/api/v1/projects/${project2Id}/cancellation-settlement`, {
      expectedVersion: proj2Version,
      reason: 'Attempting cancellation before site stock RTN',
      workDoneLines: [],
      cancellationChargeLines: [],
    });
    expect(blockedSettle.status).toBe(409);

    // Return site pipes & accept RTN, then execute cancellation settlement by Management
    const rtnRes = await pm.post('/api/v1/inventory/site-returns', {
      idempotencyKey: `rtn-${randomUUID()}`,
      projectId: project2Id,
      warehouseId,
      reason: 'Returning unused pipes prior to cancellation',
      lines: [{ itemId, quantity: '5.0000' }],
    });
    expect(rtnRes.status).toBe(201);
    expect((await store.post(`/api/v1/inventory/site-returns/${rtnRes.body.data.siteReturn.id}/accept`, {})).status).toBe(200);

    const settleRes = await mgmt.post(`/api/v1/projects/${project2Id}/cancellation-settlement`, {
      expectedVersion: proj2Version,
      reason: 'Customer cancelled remaining plant scope',
      workDoneLines: [
        { description: 'Design & mobilisation work', hsnSacCode: '995461', taxableAmount: '25000.00', gstRatePercent: '18' },
      ],
      cancellationChargeLines: [],
      notes: 'Settled final cancellation invoice',
    });
    expect(settleRes.status).toBe(201);
    expect(settleRes.body.data.project.status).toBe('cancelled');
    expect(settleRes.body.data.settlement.settlementDocumentType).toBe('invoice');
  });
});
