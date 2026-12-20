import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { activeCompanyProfile } from './config/profiles/index.js';
import { permissionCatalog } from './core/security/permissions.js';
import { hashPassword } from './core/security/password.js';
import { closeDatabase, pool } from './infrastructure/database/db.js';
import { cleanupTestAuditEvents } from './test-helpers/cleanupAuditEvents.js';
import { ensureUploadRoot } from './infrastructure/storage/localFileStorage.js';

const ORIGIN = 'http://localhost:5173';
const TEST_PASSWORD = 'ScopeParityPassword123!';
const COMPANY_NAME = 'Security Scope Parity Test Co';

function csrfFrom(res: request.Response): string {
  const raw = res.headers['set-cookie'];
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const prefix = `${env.CSRF_COOKIE_NAME}=`;
  const found = list.find((c) => c.startsWith(prefix));
  if (!found) throw new Error('CSRF cookie not set on login response.');
  return decodeURIComponent(found.split(';', 1)[0]!.slice(prefix.length));
}

async function loginAgent(app: ReturnType<typeof createApp>, email: string) {
  const agent = request.agent(app);
  const res = await agent
    .post('/api/v1/auth/login')
    .set('Origin', ORIGIN)
    .send({ email, password: TEST_PASSWORD });
  if (res.status !== 200) {
    throw new Error(`Login failed for ${email}: ${res.status} ${JSON.stringify(res.body)}`);
  }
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

describe('Workstream A — Scope Parity & Security Integration Tests (PostgreSQL *_test)', () => {
  const app = createApp();
  let companyId = '';
  let adminUserId = '';
  let ownerUserId = '';
  let outsiderUserId = '';
  let customerId = '';
  let siteId = '';
  let designJobId = '';
  let activeDesignJobId = '';
  let quotationRevisionSubmittedId = '';
  let quotationRevisionDraftId = '';
  let projectId = '';
  let warehouseId = '';
  let poPendingId = '';
  let poIssuedId = '';
  let poIssuedLineId = '';
  let grnPendingId = '';
  let rtvDraftId = '';
  let dcId = '';
  let amcContractId = '';
  let amcVisitCompletedId = '';
  let amcVisitScheduledId = '';
  let vendorId = '';

  const adminEmail = 'sec-admin@example.test';
  const ownerEmail = 'sec-owner@example.test';
  const outsiderEmail = 'sec-outsider@example.test';

  async function cleanupCompanyFixtures(targetCompanyId: string) {
    await cleanupTestAuditEvents(pool, targetCompanyId);
    const cleanupStatements = [
      `delete from notification_deliveries where company_id = $1`,
      `delete from notifications where company_id = $1`,
      `delete from outbox_jobs where company_id = $1`,
      `delete from approval_escalation_logs where company_id = $1`,
      `delete from purchase_order_dispatches where company_id = $1`,
      `delete from supplier_return_lines where company_id = $1`,
      `delete from supplier_returns where company_id = $1`,
      `delete from goods_receipt_lines where company_id = $1`,
      `delete from goods_receipts where company_id = $1`,
      `delete from purchase_order_lines where company_id = $1`,
      `delete from purchase_order_revisions where company_id = $1`,
      `delete from purchase_orders where company_id = $1`,
      `delete from delivery_challan_lines where company_id = $1`,
      `delete from delivery_challans where company_id = $1`,
      `delete from material_issue_request_lines where company_id = $1`,
      `delete from material_issue_requests where company_id = $1`,
      `delete from stock_ledger_entries where company_id = $1`,
      `delete from stock_balances where company_id = $1`,
      `delete from stock_locations where company_id = $1`,
      `delete from warehouses where company_id = $1`,
      `delete from amc_spare_consumptions where company_id = $1`,
      `delete from amc_visits where company_id = $1`,
      `delete from amc_service_tickets where company_id = $1`,
      `delete from amc_contracts where company_id = $1`,
      `delete from project_design_baselines where company_id = $1`,
      `delete from project_commercial_baselines where company_id = $1`,
      `delete from project_members where company_id = $1`,
      `delete from projects where company_id = $1`,
      `delete from quotation_customer_decisions where company_id = $1`,
      `delete from quotation_issue_documents where company_id = $1`,
      `delete from quotation_review_actions where company_id = $1`,
      `delete from quotation_revision_contributors where company_id = $1`,
      `delete from quotation_lines where company_id = $1`,
      `delete from quotation_revisions where company_id = $1`,
      `delete from quotations where company_id = $1`,
      `delete from boq_revision_contributors where company_id = $1`,
      `delete from boq_review_actions where company_id = $1`,
      `delete from boq_lines where company_id = $1`,
      `delete from boq_revisions where company_id = $1`,
      `delete from survey_revisions where company_id = $1`,
      `delete from design_customer_decisions where company_id = $1`,
      `delete from design_review_actions where company_id = $1`,
      `delete from design_package_revisions where company_id = $1`,
      `delete from design_jobs where company_id = $1`,
      `delete from opportunity_members where company_id = $1`,
      `delete from opportunities where company_id = $1`,
      `delete from lead_members where company_id = $1`,
      `delete from leads where company_id = $1`,
      `delete from customer_members where company_id = $1`,
      `delete from customer_contacts where company_id = $1`,
      `delete from sites where company_id = $1`,
      `delete from customers where company_id = $1`,
      `delete from vendor_bank_accounts where company_id = $1`,
      `delete from vendor_onboarding_invitations where company_id = $1`,
      `delete from vendors where company_id = $1`,
      `delete from items where company_id = $1`,
      `delete from item_categories where company_id = $1`,
      `delete from units where company_id = $1`,
      `delete from market_sectors where company_id = $1`,
      `delete from lead_purposes where company_id = $1`,
      `delete from service_categories where company_id = $1`,
      `delete from branches where company_id = $1`,
      `delete from document_counters where company_id = $1`,
      `delete from auth_sessions where user_id in (select id from users where company_id = $1)`,
      `delete from user_role_assignments where company_id = $1`,
      `delete from role_permissions where role_id in (select id from roles where company_id = $1)`,
      `delete from roles where company_id = $1`,
      `delete from users where company_id = $1`,
    ];
    for (const stmt of cleanupStatements) {
      await pool.query(stmt, [targetCompanyId]);
    }
  }

  beforeAll(async () => {
    await ensureUploadRoot();
    const passwordHash = await hashPassword(TEST_PASSWORD);

    const existingCo = await pool.query<{ id: string }>(
      `select id from companies where name = $1 limit 1`,
      [COMPANY_NAME],
    );
    if (existingCo.rowCount && existingCo.rows[0]) {
      companyId = existingCo.rows[0].id;
    } else {
      companyId = (
        await pool.query<{ id: string }>(
          `insert into companies (name) values ($1) returning id`,
          [COMPANY_NAME],
        )
      ).rows[0]!.id;
    }

    // Remove only prior fixtures for this isolated test company in dependency order
    await cleanupCompanyFixtures(companyId);

    await pool.query(
      `insert into branches (company_id, code, name, is_active) values ($1, 'SEC-HQ', 'Security HQ', true)`,
      [companyId],
    );

    adminUserId = (
      await pool.query<{ id: string }>(
        `insert into users (company_id, employee_code, name, email, email_normalized, password_hash, status, must_change_password)
         values ($1, 'SEC-ADM', 'Sec Admin', $2, $2, $3, 'active', false) returning id`,
        [companyId, adminEmail, passwordHash],
      )
    ).rows[0]!.id;
    ownerUserId = (
      await pool.query<{ id: string }>(
        `insert into users (company_id, employee_code, name, email, email_normalized, password_hash, status, must_change_password)
         values ($1, 'SEC-OWN', 'Sec Owner', $2, $2, $3, 'active', false) returning id`,
        [companyId, ownerEmail, passwordHash],
      )
    ).rows[0]!.id;
    outsiderUserId = (
      await pool.query<{ id: string }>(
        `insert into users (company_id, employee_code, name, email, email_normalized, password_hash, status, must_change_password)
         values ($1, 'SEC-OUT', 'Sec Outsider', $2, $2, $3, 'active', false) returning id`,
        [companyId, outsiderEmail, passwordHash],
      )
    ).rows[0]!.id;

    const adminRoleId = (
      await pool.query<{ id: string }>(
        `insert into roles (company_id, code, name, description, is_system, is_active)
         values ($1, 'system_admin', 'System Admin', 'Full company admin', true, true) returning id`,
        [companyId],
      )
    ).rows[0]!.id;
    const scopedRoleId = (
      await pool.query<{ id: string }>(
        `insert into roles (company_id, code, name, description, is_system, is_active)
         values ($1, 'scoped_operator', 'Scoped Operator', 'Permissions without company-wide bypass grants', false, true) returning id`,
        [companyId],
      )
    ).rows[0]!.id;

    await pool.query(
      `insert into role_permissions (role_id, permission_code)
       select $1, code from permissions where code = 'system.access.all'`,
      [adminRoleId],
    );

    for (const [code, description] of Object.entries(permissionCatalog)) {
      await pool.query(
        `insert into permissions (code, description) values ($1, $2) on conflict (code) do nothing`,
        [code, description],
      );
    }

    // Crucial: give outsider & owner ALL functional permissions EXCEPT company-wide bypass grants
    // (`system.access.all`, `crm.customer.read_all`, `crm.lead.read_all`, `engineering.design.read_all`,
    //  `procurement.purchase_order.manage`, `inventory.dispatch.execute`, `inventory.warehouse.manage`, `amc.contract.manage`).
    const scopedPerms = [
      'crm.customer.read',
      'crm.customer_master.manage',
      'crm.lead.read',
      'crm.lead.write',
      'engineering.design.read',
      'engineering.design.write',
      'engineering.quotation.read',
      'engineering.quotation.write',
      'engineering.quotation.approve',
      'project.read',
      'project.member.manage',
      'procurement.purchase_order.read',
      'procurement.purchase_order.create',
      'procurement.purchase_order.approve',
      'procurement.purchase_order.issue',
      'procurement.purchase_order.amend',
      'procurement.goods_receipt.read',
      'procurement.goods_receipt.manage',
      'procurement.goods_receipt.inspect',
      'procurement.vendor.read',
      'procurement.item.read',
      'inventory.stock.read',
      'inventory.warehouse.read',
      'inventory.pod.verify',
      'inventory.discrepancy.resolve',
      'amc.contract.read',
      'amc.visit.read',
      'amc.visit.execute',
      'project.execution.read',
      'project.quality.read',
    ];
    await pool.query(
      `insert into role_permissions (role_id, permission_code)
       select $1, code from permissions where code = any($2::text[])`,
      [scopedRoleId, scopedPerms],
    );

    await pool.query(
      `insert into user_role_assignments (company_id, user_id, role_id)
       values ($1, $2, $4), ($1, $3, $5), ($1, $6, $5)`,
      [companyId, adminUserId, ownerUserId, adminRoleId, scopedRoleId, outsiderUserId],
    );

    // Master & CRM fixtures owned exclusively by ownerUserId
    const serviceCatId = (
      await pool.query<{ id: string }>(
        `insert into service_categories (company_id, code, name, name_normalized, status, created_by_user_id)
         values ($1, 'SEC-SPR', 'Sec Sprinkler', 'sec sprinkler', 'active', $2) returning id`,
        [companyId, ownerUserId],
      )
    ).rows[0]!.id;
    const purposeId = (
      await pool.query<{ id: string }>(
        `insert into lead_purposes (company_id, code, name, name_normalized, status, created_by_user_id)
         values ($1, 'SEC-NEW', 'New Project', 'new project', 'active', $2) returning id`,
        [companyId, ownerUserId],
      )
    ).rows[0]!.id;
    const sectorId = (
      await pool.query<{ id: string }>(
        `insert into market_sectors (company_id, code, name, name_normalized, status, created_by_user_id)
         values ($1, 'SEC-IND', 'Industrial', 'industrial', 'active', $2) returning id`,
        [companyId, ownerUserId],
      )
    ).rows[0]!.id;

    const unitId = (
      await pool.query<{ id: string }>(
        `insert into units (company_id, code, name, name_normalized, symbol, created_by_user_id)
         values ($1, 'NOS', 'Numbers', 'numbers', 'No.', $2) returning id`,
        [companyId, ownerUserId],
      )
    ).rows[0]!.id;
    const catId = (
      await pool.query<{ id: string }>(
        `insert into item_categories (company_id, code, name, name_normalized, created_by_user_id)
         values ($1, 'PIPES', 'Pipes', 'pipes', $2) returning id`,
        [companyId, ownerUserId],
      )
    ).rows[0]!.id;
    const itemId = (
      await pool.query<{ id: string }>(
        `insert into items (company_id, code, name, name_normalized, specification, category_id, unit_id, created_by_user_id)
         values ($1, 'SEC-PIPE-1', 'Security Test Pipe', 'security test pipe', 'Standard pipe specification', $2, $3, $4) returning id`,
        [companyId, catId, unitId, ownerUserId],
      )
    ).rows[0]!.id;
    vendorId = (
      await pool.query<{ id: string }>(
        `insert into vendors (company_id, code, display_name, display_name_normalized, status, approval_status, created_by_user_id)
         values ($1, 'SEC-VND-1', 'Scoped Vendor Co', 'scoped vendor co', 'active', 'approved', $2) returning id`,
        [companyId, ownerUserId],
      )
    ).rows[0]!.id;

    customerId = (
      await pool.query<{ id: string }>(
        `insert into customers (company_id, code, display_name, display_name_normalized, customer_type, status, created_by_user_id)
         values ($1, 'SEC-CUST-001', 'Parity Confidential Client', 'parity confidential client', 'business', 'active', $2) returning id`,
        [companyId, ownerUserId],
      )
    ).rows[0]!.id;
    await pool.query(
      `insert into customer_members (company_id, customer_id, user_id, role) values ($1, $2, $3, 'owner')`,
      [companyId, customerId, ownerUserId],
    );
    const contactId = (
      await pool.query<{ id: string }>(
        `insert into customer_contacts (company_id, customer_id, name, phone, phone_normalized, is_primary, created_by_user_id)
         values ($1, $2, 'Primary Contact', '9876543210', '9876543210', true, $3) returning id`,
        [companyId, customerId, ownerUserId],
      )
    ).rows[0]!.id;
    siteId = (
      await pool.query<{ id: string }>(
        `insert into sites (company_id, customer_id, name, address_line_1, city, country, created_by_user_id)
         values ($1, $2, 'Parity Test Site', 'Plot 1', 'Ahmedabad', 'India', $3) returning id`,
        [companyId, customerId, ownerUserId],
      )
    ).rows[0]!.id;

    const leadId = (
      await pool.query<{ id: string }>(
        `insert into leads (company_id, lead_number, inquiry_name, contact_name, phone, phone_normalized, source, customer_id, primary_contact_id, site_id, service_category_id, purpose_id, sector_id, stage, qualification_notes, owner_user_id, created_by_user_id)
         values ($1, 'SEC-LD-001', 'Parity Lead Alpha', 'Primary Contact', '9876543210', '+919876543210', 'Direct', $2, $3, $4, $5, $6, $7, 'design_authorized', 'Scoped', $8, $8) returning id`,
        [companyId, customerId, contactId, siteId, serviceCatId, purposeId, sectorId, ownerUserId],
      )
    ).rows[0]!.id;
    const oppId = (
      await pool.query<{ id: string }>(
        `insert into opportunities (company_id, lead_id, customer_id, primary_contact_id, site_id, title, created_by_user_id)
         values ($1, $2, $3, $4, $5, 'Parity Opportunity Alpha', $6) returning id`,
        [companyId, leadId, customerId, contactId, siteId, ownerUserId],
      )
    ).rows[0]!.id;

    // Design job 1 (approved -> quotation -> project) + Design job 2 (active in_progress -> dashboard/survey tests)
    designJobId = (
      await pool.query<{ id: string }>(
        `insert into design_jobs (company_id, lead_id, opportunity_id, title, status, designer_user_id, design_head_user_id, authorization_notes, authorized_by_user_id, designer_assigned_at, design_due_at, designer_completed_at)
         values ($1, $2, $3, 'Parity Design Approved', 'customer_approved', $4, $5, 'Auth', $4, now() - interval '1 day', now() + interval '1 day', now()) returning id`,
        [companyId, leadId, oppId, ownerUserId, adminUserId],
      )
    ).rows[0]!.id;

    const lead2Id = (
      await pool.query<{ id: string }>(
        `insert into leads (company_id, lead_number, inquiry_name, contact_name, phone, phone_normalized, source, customer_id, primary_contact_id, site_id, service_category_id, purpose_id, sector_id, stage, qualification_notes, owner_user_id, created_by_user_id)
         values ($1, 'SEC-LD-002', 'Parity Lead Beta', 'Primary Contact', '9876543210', '+919876543210', 'Direct', $2, $3, $4, $5, $6, $7, 'design_authorized', 'Scoped', $8, $8) returning id`,
        [companyId, customerId, contactId, siteId, serviceCatId, purposeId, sectorId, ownerUserId],
      )
    ).rows[0]!.id;
    const opp2Id = (
      await pool.query<{ id: string }>(
        `insert into opportunities (company_id, lead_id, customer_id, primary_contact_id, site_id, title, created_by_user_id)
         values ($1, $2, $3, $4, $5, 'Parity Active Design Opp', $6) returning id`,
        [companyId, lead2Id, customerId, contactId, siteId, ownerUserId],
      )
    ).rows[0]!.id;
    activeDesignJobId = (
      await pool.query<{ id: string }>(
        `insert into design_jobs (company_id, lead_id, opportunity_id, title, status, designer_user_id, design_head_user_id, authorization_notes, authorized_by_user_id, designer_assigned_at, design_due_at)
         values ($1, $2, $3, 'Parity Active Design Job', 'draft', $4, $5, 'Auth', $4, now(), now() + interval '2 days') returning id`,
        [companyId, lead2Id, opp2Id, ownerUserId, adminUserId],
      )
    ).rows[0]!.id;

    const designRevId = (
      await pool.query<{ id: string }>(
        `insert into design_package_revisions (company_id, design_job_id, revision_number, title, change_summary, status, created_by_user_id, submitted_by_user_id, submitted_at)
         values ($1, $2, 1, 'CAD R1', 'Initial', 'customer_approved', $3, $3, now()) returning id`,
        [companyId, designJobId, ownerUserId],
      )
    ).rows[0]!.id;
    const boqId = (
      await pool.query<{ id: string }>(
        `insert into boq_revisions (company_id, design_job_id, design_revision_id, revision_number, status, title, change_summary, created_by_user_id, submitted_by_user_id, submitted_at)
         values ($1, $2, $3, 1, 'approved', 'Parity BOQ R1', 'Initial BOQ', $4, $4, now()) returning id`,
        [companyId, designJobId, designRevId, ownerUserId],
      )
    ).rows[0]!.id;
    const boqLineId = (
      await pool.query<{ id: string }>(
        `insert into boq_lines (company_id, boq_revision_id, line_number, section, item_id, item_code_snapshot, item_name_snapshot, specification_snapshot, unit_id, unit_symbol_snapshot, quantity)
         values ($1, $2, 1, 'Piping', $3, 'SEC-PIPE-1', 'Security Test Pipe', 'Standard pipe specification', $4, 'No.', '10.0000') returning id`,
        [companyId, boqId, itemId, unitId],
      )
    ).rows[0]!.id;

    const quotationId = (
      await pool.query<{ id: string }>(
        `insert into quotations (company_id, design_job_id, opportunity_id, quotation_number, created_by_user_id)
         values ($1, $2, $3, 'SEC-QTN-001', $4) returning id`,
        [companyId, designJobId, oppId, ownerUserId],
      )
    ).rows[0]!.id;

    const acceptedQuotationRevId = (
      await pool.query<{ id: string }>(
        `insert into quotation_revisions (company_id, quotation_id, boq_revision_id, revision_number, status, title, customer_name_snapshot, currency, validity_days, exclusions, delivery_terms, payment_terms, subtotal, grand_total, created_by_user_id, submitted_by_user_id, submitted_at, approved_by_user_id, approved_at, issued_by_user_id, issued_at)
         values ($1, $2, $3, 1, 'accepted', 'Parity Accepted Quote', 'Parity Confidential Client', 'INR', 7, 'Std', 'Std', 'Std', '1000.00', '1000.00', $4, $4, now(), $5, now(), $4, now()) returning id`,
        [companyId, quotationId, boqId, ownerUserId, adminUserId],
      )
    ).rows[0]!.id;
    quotationRevisionSubmittedId = (
      await pool.query<{ id: string }>(
        `insert into quotation_revisions (company_id, quotation_id, boq_revision_id, revision_number, status, title, customer_name_snapshot, currency, validity_days, exclusions, delivery_terms, payment_terms, subtotal, grand_total, created_by_user_id, submitted_by_user_id, submitted_at)
         values ($1, $2, $3, 2, 'submitted', 'Parity Submitted Quote R2', 'Parity Confidential Client', 'INR', 7, 'Std', 'Std', 'Std', '1000.00', '1000.00', $4, $4, now()) returning id`,
        [companyId, quotationId, boqId, ownerUserId],
      )
    ).rows[0]!.id;
    quotationRevisionDraftId = (
      await pool.query<{ id: string }>(
        `insert into quotation_revisions (company_id, quotation_id, boq_revision_id, revision_number, status, title, customer_name_snapshot, currency, validity_days, exclusions, delivery_terms, payment_terms, subtotal, grand_total, cash_percentage, non_cash_percentage, created_by_user_id)
         values ($1, $2, $3, 3, 'draft', 'Parity Draft Quote R3', 'Parity Confidential Client', 'INR', 7, 'Std', 'Std', 'Std', '1000.00', '1000.00', '20.00', '80.00', $4) returning id`,
        [companyId, quotationId, boqId, ownerUserId],
      )
    ).rows[0]!.id;
    await pool.query(
      `insert into quotation_lines (company_id, quotation_revision_id, boq_line_id, line_number, sort_order, section_snapshot, item_code_snapshot, item_name_snapshot, specification_snapshot, unit_symbol_snapshot, quantity, supply_rate, labour_rate, miscellaneous_rate, unit_rate, markup_percent, markup_amount, quoted_unit_rate, line_subtotal, line_total)
       values
         ($1, $2, $3, 1, 1, 'Piping', 'SEC-PIPE-1', 'Security Test Pipe', 'Standard pipe specification', 'No.', '10.0000', '80.0000', '20.0000', '0.0000', '100.00', '10.0000', '10.0000', '110.0000', '1100.00', '1100.00'),
         ($1, $4, $3, 1, 1, 'Piping', 'SEC-PIPE-1', 'Security Test Pipe', 'Standard pipe specification', 'No.', '10.0000', '80.0000', '20.0000', '0.0000', '100.00', '10.0000', '10.0000', '110.0000', '1100.00', '1100.00')`,
      [companyId, quotationRevisionSubmittedId, boqLineId, quotationRevisionDraftId],
    );

    // Project (member: ownerUserId ONLY)
    projectId = (
      await pool.query<{ id: string }>(
        `insert into projects (company_id, project_number, title, opportunity_id, customer_id, site_id, status, start_date, target_completion_date, start_reason, started_by_user_id)
         values ($1, 'SEC-PRJ-001', 'Parity Confidential Project', $2, $3, $4, 'started', current_date, current_date + 30, 'Parity project', $5) returning id`,
        [companyId, oppId, customerId, siteId, ownerUserId],
      )
    ).rows[0]!.id;
    expect(acceptedQuotationRevId).toBeTruthy();
    await pool.query(
      `insert into project_members (company_id, project_id, user_id, role, assigned_by_user_id)
       values ($1, $2, $3, 'project_manager', $3)`,
      [companyId, projectId, ownerUserId],
    );

    // PO 1 (pending_approval -> for inbox + approve mutation) and PO 2 (issued -> for GRN/inspect/RTV/amend/cancel/short-close)
    poPendingId = (
      await pool.query<{ id: string }>(
        `insert into purchase_orders (company_id, project_id, vendor_id, po_number, title, status, currency, payment_terms, delivery_terms, delivery_location, current_revision_number, subtotal, tax_amount, grand_total, created_by_user_id)
         values ($1, $2, $3, 'SEC-PO-001', 'Parity Pending PO', 'pending_approval', 'INR', 'Net 30', 'FOR Site', 'Site A', 0, '1000.00', '0.00', '1000.00', $4) returning id`,
        [companyId, projectId, vendorId, ownerUserId],
      )
    ).rows[0]!.id;
    const poPendingRevId = (
      await pool.query<{ id: string }>(
        `insert into purchase_order_revisions (company_id, purchase_order_id, revision_number, status, subtotal, tax_amount, grand_total, prepared_by_user_id, submitted_at)
         values ($1, $2, 0, 'submitted', '1000.00', '0.00', '1000.00', $3, now()) returning id`,
        [companyId, poPendingId, ownerUserId],
      )
    ).rows[0]!.id;
    await pool.query(
      `insert into purchase_order_lines (company_id, purchase_order_id, revision_id, line_number, item_id, item_code_snapshot, item_name_snapshot, specification_snapshot, brand_offered, unit_id, unit_symbol_snapshot, quantity, project_allocation_qty, unit_rate, line_total)
       values ($1, $2, $3, 1, $4, 'SEC-PIPE-1', 'Security Test Pipe', 'Standard pipe specification', 'Generic', $5, 'No.', '10.0000', '10.0000', '100.00', '1000.00')`,
      [companyId, poPendingId, poPendingRevId, itemId, unitId],
    );

    poIssuedId = (
      await pool.query<{ id: string }>(
        `insert into purchase_orders (company_id, project_id, vendor_id, po_number, title, status, currency, payment_terms, delivery_terms, delivery_location, current_revision_number, subtotal, tax_amount, grand_total, created_by_user_id)
         values ($1, $2, $3, 'SEC-PO-002', 'Parity Issued PO', 'issued', 'INR', 'Net 30', 'FOR Site', 'Site A', 0, '1000.00', '0.00', '1000.00', $4) returning id`,
        [companyId, projectId, vendorId, ownerUserId],
      )
    ).rows[0]!.id;
    const poIssuedRevId = (
      await pool.query<{ id: string }>(
        `insert into purchase_order_revisions (company_id, purchase_order_id, revision_number, status, subtotal, tax_amount, grand_total, prepared_by_user_id, submitted_at, approved_by_user_id, approved_at, issued_at)
         values ($1, $2, 0, 'issued', '1000.00', '0.00', '1000.00', $3, now(), $4, now(), now()) returning id`,
        [companyId, poIssuedId, ownerUserId, adminUserId],
      )
    ).rows[0]!.id;
    poIssuedLineId = (
      await pool.query<{ id: string }>(
        `insert into purchase_order_lines (company_id, purchase_order_id, revision_id, line_number, item_id, item_code_snapshot, item_name_snapshot, specification_snapshot, brand_offered, unit_id, unit_symbol_snapshot, quantity, project_allocation_qty, unit_rate, line_total)
         values ($1, $2, $3, 1, $4, 'SEC-PIPE-1', 'Security Test Pipe', 'Standard pipe specification', 'Generic', $5, 'No.', '10.0000', '10.0000', '100.00', '1000.00') returning id`,
        [companyId, poIssuedId, poIssuedRevId, itemId, unitId],
      )
    ).rows[0]!.id;

    grnPendingId = (
      await pool.query<{ id: string }>(
        `insert into goods_receipts (company_id, purchase_order_id, grn_number, vendor_challan_number, vendor_challan_date, status, delivery_location, received_by_user_id)
         values ($1, $2, 'SEC-GRN-001', 'CH-001', current_date, 'draft', 'Site A', $3) returning id`,
        [companyId, poIssuedId, ownerUserId],
      )
    ).rows[0]!.id;
    await pool.query(
      `insert into goods_receipt_lines (company_id, goods_receipt_id, purchase_order_line_id, line_number, delivered_quantity)
       values ($1, $2, $3, 1, '5.0000')`,
      [companyId, grnPendingId, poIssuedLineId],
    );

    rtvDraftId = (
      await pool.query<{ id: string }>(
        `insert into supplier_returns (company_id, rtv_number, purchase_order_id, goods_receipt_id, vendor_id, project_id, status, resolution_type, reason, created_by_user_id)
         values ($1, 'SEC-RTV-001', $2, $3, $4, $5, 'draft', 'credit_note', 'Damaged threads', $6) returning id`,
        [companyId, poIssuedId, grnPendingId, vendorId, projectId, ownerUserId],
      )
    ).rows[0]!.id;

    // Warehouse + MIR + Delivery Challan (linked to projectId)
    warehouseId = (
      await pool.query<{ id: string }>(
        `insert into warehouses (company_id, code, name, warehouse_type, address_line1, city, state, is_active)
         values ($1, 'SEC-WH', 'Security Central Store', 'central_warehouse', 'Plot 2', 'Ahmedabad', 'Gujarat', 1) returning id`,
        [companyId],
      )
    ).rows[0]!.id;
    const siteLocId = (
      await pool.query<{ id: string }>(
        `insert into stock_locations (company_id, warehouse_id, code, name, location_type, project_id)
         values ($1, $2, 'SITE-SEC', 'Site Location', 'site', $3) returning id`,
        [companyId, warehouseId, projectId],
      )
    ).rows[0]!.id;
    const mirId = (
      await pool.query<{ id: string }>(
        `insert into material_issue_requests (company_id, mir_number, project_id, warehouse_id, request_category, reason, status, requested_by_user_id)
         values ($1, 'SEC-MIR-001', $2, $3, 'site_consumable', 'Scope parity test MIR', 'dispatched', $4) returning id`,
        [companyId, projectId, warehouseId, ownerUserId],
      )
    ).rows[0]!.id;
    const mirLineId = (
      await pool.query<{ id: string }>(
        `insert into material_issue_request_lines (company_id, mir_id, line_number, request_category, item_id, unit_id, requested_qty, dispatched_qty)
         values ($1, $2, 1, 'site_consumable', $3, $4, '5.0000', '5.0000') returning id`,
        [companyId, mirId, itemId, unitId],
      )
    ).rows[0]!.id;
    dcId = (
      await pool.query<{ id: string }>(
        `insert into delivery_challans (company_id, dc_number, mir_id, project_id, warehouse_id, site_location_id, status, dispatched_by_user_id)
         values ($1, 'SEC-DC-001', $2, $3, $4, $5, 'dispatched', $6) returning id`,
        [companyId, mirId, projectId, warehouseId, siteLocId, ownerUserId],
      )
    ).rows[0]!.id;
    await pool.query(
      `insert into delivery_challan_lines (company_id, dc_id, mir_line_id, line_number, item_id, dispatched_qty)
       values ($1, $2, $3, 1, $4, '5.0000')`,
      [companyId, dcId, mirLineId, itemId],
    );

    // AMC Contract + Visits (assigned to ownerUserId only initially)
    amcContractId = (
      await pool.query<{ id: string }>(
        `insert into amc_contracts (amc_number, company_id, customer_id, site_id, source_project_id, contract_type, status, start_date, end_date, visit_frequency, billing_frequency, contract_value, assigned_manager_user_id, created_by_user_id)
         values ('SEC-AMC-001', $1, $2, $3, $4, 'comprehensive', 'active', current_date, current_date + interval '365 days', 'quarterly', 'quarterly', '50000.00', $5, $5) returning id`,
        [companyId, customerId, siteId, projectId, ownerUserId],
      )
    ).rows[0]!.id;
    amcVisitCompletedId = (
      await pool.query<{ id: string }>(
        `insert into amc_visits (visit_number, company_id, amc_contract_id, scheduled_date, status, assigned_technician_user_id)
         values ('SEC-VST-001', $1, $2, current_date, 'completed', $3) returning id`,
        [companyId, amcContractId, ownerUserId],
      )
    ).rows[0]!.id;
    amcVisitScheduledId = (
      await pool.query<{ id: string }>(
        `insert into amc_visits (visit_number, company_id, amc_contract_id, scheduled_date, status)
         values ('SEC-VST-002', $1, $2, current_date + interval '7 days', 'scheduled') returning id`,
        [companyId, amcContractId],
      )
    ).rows[0]!.id;

    // Messaging webhook test rows
    await pool.query(
      `insert into notification_deliveries (company_id, channel, provider, recipient_contact, provider_message_id, status)
       values ($1, 'whatsapp', 'msg91', '+919876543210', 'msg91-int-001', 'sent')`,
      [companyId],
    );
    await pool.query(
      `insert into purchase_order_dispatches (company_id, purchase_order_id, revision_id, channel, provider, recipient_name, recipient_contact, status, provider_message_id, sent_by_user_id)
       values ($1, $2, $3, 'whatsapp_msg91', 'msg91', 'Scoped Vendor', '+919876543210', 'sent', 'msg91-int-001', $4)`,
      [companyId, poIssuedId, poIssuedRevId, ownerUserId],
    );
  });

  afterAll(async () => {
    if (companyId) {
      await cleanupCompanyFixtures(companyId);
      await pool.query(`delete from companies where id = $1`, [companyId]);
    }
    await closeDatabase();
  });

  it('denies non-admin with permissions across list/search/inbox/dashboard/GET/mutations until membership/assignment is granted', async () => {
    const outsider = await loginAgent(app, outsiderEmail);

    // =========================================================
    // PHASE A: NO MEMBERSHIP / NO ASSIGNMENT -> ALL 7 MUST DENY
    // =========================================================

    // Global platform read models for outsider BEFORE membership:
    const preSearch = await outsider.get('/api/v1/search?q=Parity');
    expect(preSearch.status).toBe(200);
    expect(preSearch.body.data.total).toBe(0);
    expect(preSearch.body.data.groups).toEqual([]);

    const prePoSearch = await outsider.get(
      '/api/v1/search?q=SEC-&types=leads,customers,sites,design_jobs,projects,purchase_orders,delivery_challans,invoices,amc_contracts',
    );
    expect(prePoSearch.status).toBe(200);
    expect(prePoSearch.body.data.total).toBe(0);
    expect(prePoSearch.body.data.groups).toEqual([]);

    const preInbox = await outsider.get('/api/v1/approvals/pending');
    expect(preInbox.status).toBe(200);
    expect(preInbox.body.data.total).toBe(0);
    expect(preInbox.body.data.items).toEqual([]);

    const preDash = await outsider.get('/api/v1/dashboard/summary');
    expect(preDash.status).toBe(200);
    expect(preDash.body.data.approvalsCountsByModule.procurement).toBe(0);
    expect(preDash.body.data.core.activeDesignJobsCount).toBe(0);
    expect(preDash.body.data.core.activeProjectsCount).toBe(0);
    expect(preDash.body.data.amc?.upcomingAmcVisitsCount ?? 0).toBe(0);

    // 1. Purchase Order (list, detail, PDF, approve, issue, amend, cancel, short-close, GRN, inspect, RTV)
    const poListPre = await outsider.get('/api/v1/procurement/purchase-orders');
    expect(poListPre.status).toBe(200);
    expect(poListPre.body.data.items ?? poListPre.body.data.purchaseOrders ?? []).toEqual([]);

    expect((await outsider.get(`/api/v1/procurement/purchase-orders/${poPendingId}`)).status).toBeGreaterThanOrEqual(403);
    expect((await outsider.get(`/api/v1/procurement/purchase-orders/${poPendingId}/pdf`)).status).toBeGreaterThanOrEqual(403);
    expect((await outsider.post(`/api/v1/procurement/purchase-orders/${poPendingId}/approve`, { expectedVersion: 1 })).status).toBeGreaterThanOrEqual(403);
    expect((await outsider.post(`/api/v1/procurement/purchase-orders/${poPendingId}/issue`, { expectedVersion: 1 })).status).toBeGreaterThanOrEqual(403);
    expect((await outsider.post(`/api/v1/procurement/purchase-orders/${poIssuedId}/amend`, { expectedVersion: 1, changeReason: 'x', lines: [{ itemCode: 'SEC-PIPE-1', description: 'Pipe', unit: 'NOS', quantity: '10', unitRate: '100' }] })).status).toBeGreaterThanOrEqual(403);
    expect((await outsider.post(`/api/v1/procurement/purchase-orders/${poIssuedId}/cancel`, { expectedVersion: 1, reason: 'x' })).status).toBeGreaterThanOrEqual(403);
    expect((await outsider.post(`/api/v1/procurement/purchase-orders/${poIssuedId}/short-close`, { expectedVersion: 1, reason: 'x' })).status).toBeGreaterThanOrEqual(403);
    expect((await outsider.post(`/api/v1/procurement/purchase-orders/${poIssuedId}/goods-receipts`, { warehouseId, receiptDate: '2026-12-05', lines: [{ purchaseOrderLineId: poIssuedLineId, deliveredQuantity: '1' }] })).status).toBeGreaterThanOrEqual(403);
    expect((await outsider.post(`/api/v1/procurement/goods-receipts/${grnPendingId}/inspect`, { expectedVersion: 1, lines: [] })).status).toBeGreaterThanOrEqual(403);
    expect((await outsider.post('/api/v1/procurement/supplier-returns', { purchaseOrderId: poIssuedId, goodsReceiptId: grnPendingId, resolutionType: 'credit_note', reason: 'x', lines: [] })).status).toBeGreaterThanOrEqual(403);
    expect((await outsider.post(`/api/v1/procurement/supplier-returns/${rtvDraftId}/dispatch`, { expectedVersion: 1, dispatchDate: '2026-12-05' })).status).toBeGreaterThanOrEqual(403);
    expect((await outsider.get(`/api/v1/procurement/supplier-returns/${rtvDraftId}/pdf`)).status).toBeGreaterThanOrEqual(403);

    // 2. Quotation Revision (list, root alias GET, workspace GET, bulk-markup, cost/payment redaction)
    const qListPre = await outsider.get('/api/v1/engineering/quotations');
    expect(qListPre.status).toBe(200);
    expect(qListPre.body.data.items).toEqual([]);
    expect((await outsider.get(`/api/v1/quotations/${quotationRevisionSubmittedId}`)).status).toBeGreaterThanOrEqual(403);
    expect((await outsider.get(`/api/v1/engineering/design-jobs/${designJobId}/quotations`)).status).toBeGreaterThanOrEqual(403);
    expect((await outsider.patch(`/api/v1/quotations/${quotationRevisionDraftId}/bulk-markup`, { expectedVersion: 1, markupPercent: '5' })).status).toBeGreaterThanOrEqual(403);

    // 3. AMC Visit (list, detail GET, execute/complete, verify, pdf)
    const amcListPre = await outsider.get('/api/v1/amc/visits');
    expect(amcListPre.status).toBe(200);
    expect(amcListPre.body.data.items ?? amcListPre.body.data.visits ?? []).toEqual([]);
    expect((await outsider.get(`/api/v1/amc/visits/${amcVisitCompletedId}`)).status).toBeGreaterThanOrEqual(403);
    expect((await outsider.get(`/api/v1/amc/visits/${amcVisitCompletedId}/pdf`)).status).toBeGreaterThanOrEqual(403);
    expect((await outsider.post(`/api/v1/amc/visits/${amcVisitScheduledId}/complete`, { expectedVersion: 1 })).status).toBeGreaterThanOrEqual(403);

    // 4. Customer (list, detail GET, add contact, add site, deactivate)
    const custListPre = await outsider.get('/api/v1/crm/customers');
    expect(custListPre.status).toBe(200);
    expect(custListPre.body.data.items).toEqual([]);
    expect((await outsider.get(`/api/v1/crm/customers/${customerId}`)).status).toBeGreaterThanOrEqual(403);
    expect((await outsider.post(`/api/v1/crm/customers/${customerId}/contacts`, { name: 'Blocked Contact', phone: '9876543211' })).status).toBeGreaterThanOrEqual(403);

    // 5. Design Job (list, detail GET, survey mutation)
    const djListPre = await outsider.get('/api/v1/engineering/design-jobs');
    expect(djListPre.status).toBe(200);
    expect(djListPre.body.data.items).toEqual([]);
    expect((await outsider.get(`/api/v1/engineering/design-jobs/${activeDesignJobId}`)).status).toBeGreaterThanOrEqual(403);
    expect((await outsider.post(`/api/v1/engineering/design-jobs/${activeDesignJobId}/surveys`, { notes: 'Blocked' })).status).toBeGreaterThanOrEqual(403);

    // 6. Project (list, detail GET, documents-tree, add member)
    const prjListPre = await outsider.get('/api/v1/projects');
    expect(prjListPre.status).toBe(200);
    expect(prjListPre.body.data.items).toEqual([]);
    expect((await outsider.get(`/api/v1/projects/${projectId}`)).status).toBeGreaterThanOrEqual(403);
    expect((await outsider.get(`/api/v1/projects/${projectId}/documents-tree`)).status).toBeGreaterThanOrEqual(403);
    expect((await outsider.post(`/api/v1/projects/${projectId}/members`, { userId: outsiderUserId, role: 'member' })).status).toBeGreaterThanOrEqual(403);

    // 7. Delivery Challan (list, pdf, pod-photo)
    const dcListPre = await outsider.get('/api/v1/inventory/delivery-challans');
    expect(dcListPre.status).toBe(200);
    expect(dcListPre.body.data.challans).toEqual([]);
    expect((await outsider.get(`/api/v1/inventory/delivery-challans/${dcId}/pdf`)).status).toBeGreaterThanOrEqual(403);
    expect((await outsider.get(`/api/v1/inventory/delivery-challans/${dcId}/pod-photo`)).status).toBeGreaterThanOrEqual(403);

    // =========================================================
    // PHASE B: GRANT MEMBERSHIPS / ASSIGNMENTS -> ALL 7 ALLOW
    // =========================================================
    await pool.query(
      `insert into customer_members (company_id, customer_id, user_id, role) values ($1, $2, $3, 'editor') on conflict do nothing`,
      [companyId, customerId, outsiderUserId],
    );
    await pool.query(
      `insert into project_members (company_id, project_id, user_id, role, assigned_by_user_id) values ($1, $2, $3, 'member', $4) on conflict do nothing`,
      [companyId, projectId, outsiderUserId, adminUserId],
    );
    await pool.query(
      `update design_jobs set designer_user_id = $1 where id = any($2::uuid[])`,
      [outsiderUserId, [designJobId, activeDesignJobId]],
    );
    await pool.query(
      `update amc_contracts set default_technician_user_id = $1 where id = $2`,
      [outsiderUserId, amcContractId],
    );

    // Search & Inbox & Dashboard now reflect assigned records!
    const postSearch = await outsider.get('/api/v1/search?q=Parity');
    expect(postSearch.status).toBe(200);
    const hitTypes = new Set(
      (postSearch.body.data.groups as Array<{ entityType: string }>).map((g) => g.entityType),
    );
    expect(Array.from(hitTypes)).toEqual(
      expect.arrayContaining(['customers', 'sites', 'design_jobs', 'projects', 'purchase_orders', 'amc_contracts']),
    );

    const postInbox = await outsider.get('/api/v1/approvals/pending');
    expect(postInbox.status).toBe(200);
    const inboxTypes = new Set(
      (postInbox.body.data.items as Array<{ entityType: string }>).map((i) => i.entityType),
    );
    expect(Array.from(inboxTypes)).toEqual(
      expect.arrayContaining(['purchase_order', 'quotation_revision']),
    );
    expect(postInbox.body.data.total).toBeGreaterThanOrEqual(2);

    const postDash = await outsider.get('/api/v1/dashboard/summary');
    expect(postDash.status).toBe(200);
    expect(postDash.body.data.approvalsCountsByModule.procurement).toBeGreaterThanOrEqual(1);
    expect(postDash.body.data.core.activeDesignJobsCount).toBeGreaterThanOrEqual(1);
    expect(postDash.body.data.core.activeProjectsCount).toBeGreaterThanOrEqual(1);
    expect(postDash.body.data.amc.upcomingAmcVisitsCount).toBeGreaterThanOrEqual(1);

    // Detail GETs & Redaction Check (outsider lacks estimate.read and payment_plan.read? Wait: outsider HAS quotation.write -> wait: quotation.write sees cost breakdown, lacks payment_plan.read!)
    const qDetailPost = await outsider.get(`/api/v1/quotations/${quotationRevisionDraftId}`);
    expect(qDetailPost.status).toBe(200);
    expect(qDetailPost.body.data.revision.cashPercentage).toBeUndefined();
    expect(qDetailPost.body.data.revision.nonCashPercentage).toBeUndefined();

    const bulkRes = await outsider.patch(`/api/v1/quotations/${quotationRevisionDraftId}/bulk-markup`, {
      expectedVersion: 1,
      markupPercent: '12',
    });
    expect(bulkRes.status).toBe(200);
    expect(bulkRes.body.data.revision.cashPercentage).toBeUndefined();

    expect((await outsider.get(`/api/v1/procurement/purchase-orders/${poPendingId}`)).status).toBe(200);
    expect((await outsider.post(`/api/v1/procurement/purchase-orders/${poPendingId}/approve`, { expectedVersion: 1 })).status).toBe(200);
    expect((await outsider.get(`/api/v1/crm/customers/${customerId}`)).status).toBe(200);
    expect((await outsider.post(`/api/v1/crm/customers/${customerId}/contacts`, { name: 'Allowed Contact', phone: '9876543211' })).status).toBe(201);
    expect((await outsider.get(`/api/v1/engineering/design-jobs/${activeDesignJobId}`)).status).toBe(200);
    expect((await outsider.post(`/api/v1/engineering/design-jobs/${activeDesignJobId}/surveys`, { title: 'Site Survey R1', changeSummary: 'Initial measurements verified', surveyedOn: '2026-12-05' })).status).toBe(201);
    expect((await outsider.get(`/api/v1/projects/${projectId}`)).status).toBe(200);
    expect((await outsider.get(`/api/v1/projects/${projectId}/documents-tree`)).status).toBe(200);
    const dcListPost = await outsider.get('/api/v1/inventory/delivery-challans');
    expect(dcListPost.status).toBe(200);
    expect((dcListPost.body.data.challans as Array<{ id: string }>).some((d) => d.id === dcId)).toBe(true);
    expect((await outsider.get(`/api/v1/amc/visits/${amcVisitCompletedId}`)).status).toBe(200);
    expect((await outsider.post(`/api/v1/amc/visits/${amcVisitScheduledId}/complete`, { expectedVersion: 1, checklistResults: [], findingsSummary: 'All systems inspected', clientSignatoryName: 'Site Manager' })).status).toBe(200);
  });

  it('hides disabled modules across routes, search, inbox, and dashboard counts', async () => {
    const admin = await loginAgent(app, adminEmail);
    const prevProcurement = activeCompanyProfile.enabledModules.procurement;
    const prevAmc = activeCompanyProfile.enabledModules.amc;
    try {
      activeCompanyProfile.enabledModules.procurement = false;
      activeCompanyProfile.enabledModules.amc = false;

      // Feature routes must fail with 404 MODULE_DISABLED
      const poBlocked = await admin.get('/api/v1/procurement/purchase-orders');
      expect(poBlocked.status).toBe(404);
      const amcBlocked = await admin.get('/api/v1/amc/contracts');
      expect(amcBlocked.status).toBe(404);

      // Search & Inbox & Dashboard skip disabled modules completely
      const searchRes = await admin.get('/api/v1/search?q=SEC-');
      expect(searchRes.status).toBe(200);
      const searchTypes = (searchRes.body.data.groups as Array<{ entityType: string }>).map((g) => g.entityType);
      expect(searchTypes).not.toContain('purchase_orders');
      expect(searchTypes).not.toContain('amc_contracts');

      const inboxRes = await admin.get('/api/v1/approvals/pending');
      expect(inboxRes.status).toBe(200);
      const inboxTypes = (inboxRes.body.data.items as Array<{ entityType: string }>).map((i) => i.entityType);
      expect(inboxTypes).not.toContain('purchase_order');
      expect(inboxTypes).not.toContain('amc_visit');
      expect(inboxRes.body.data.countsByModule.procurement).toBe(0);
      expect(inboxRes.body.data.countsByModule.amc).toBe(0);

      const dashRes = await admin.get('/api/v1/dashboard/summary');
      expect(dashRes.status).toBe(200);
      expect(dashRes.body.data.approvalsCountsByModule.procurement).toBe(0);
      expect(dashRes.body.data.approvalsCountsByModule.amc).toBe(0);
      expect(dashRes.body.data.amc).toBeNull();
    } finally {
      activeCompanyProfile.enabledModules.procurement = prevProcurement;
      activeCompanyProfile.enabledModules.amc = prevAmc;
    }
  });

  it('enforces creator, explicit procurement grant, or system_admin for projectId IS NULL POs', async () => {
    const passwordHash = await hashPassword(TEST_PASSWORD);
    const creatorEmail = 'sec-po-creator@example.test';
    const basicReaderEmail = 'sec-po-reader@example.test';
    const approverEmail = 'sec-po-approver@example.test';

    const creatorId = (
      await pool.query<{ id: string }>(
        `insert into users (company_id, employee_code, name, email, email_normalized, password_hash, status, must_change_password)
         values ($1, 'SEC-POC', 'Stock PO Creator', $2, $2, $3, 'active', false) returning id`,
        [companyId, creatorEmail, passwordHash],
      )
    ).rows[0]!.id;
    const basicReaderId = (
      await pool.query<{ id: string }>(
        `insert into users (company_id, employee_code, name, email, email_normalized, password_hash, status, must_change_password)
         values ($1, 'SEC-POR', 'Stock PO Basic Reader', $2, $2, $3, 'active', false) returning id`,
        [companyId, basicReaderEmail, passwordHash],
      )
    ).rows[0]!.id;
    const approverId = (
      await pool.query<{ id: string }>(
        `insert into users (company_id, employee_code, name, email, email_normalized, password_hash, status, must_change_password)
         values ($1, 'SEC-POA', 'Stock PO Approver', $2, $2, $3, 'active', false) returning id`,
        [companyId, approverEmail, passwordHash],
      )
    ).rows[0]!.id;

    const basicReadRoleId = (
      await pool.query<{ id: string }>(
        `insert into roles (company_id, code, name, description, is_system, is_active)
         values ($1, 'po_basic_reader', 'PO Basic Reader', 'Only procurement.purchase_order.read', false, true) returning id`,
        [companyId],
      )
    ).rows[0]!.id;
    const poApproveOnlyRoleId = (
      await pool.query<{ id: string }>(
        `insert into roles (company_id, code, name, description, is_system, is_active)
         values ($1, 'po_approve_reader', 'PO Approve Reader', 'Has purchase_order.read and approve', false, true) returning id`,
        [companyId],
      )
    ).rows[0]!.id;

    await pool.query(
      `insert into role_permissions (role_id, permission_code)
       values ($1, 'procurement.purchase_order.read'),
              ($2, 'procurement.purchase_order.read'),
              ($2, 'procurement.purchase_order.approve')`,
      [basicReadRoleId, poApproveOnlyRoleId],
    );
    await pool.query(
      `insert into user_role_assignments (company_id, user_id, role_id)
       values ($1, $2, $4), ($1, $3, $4), ($1, $5, $6)`,
      [companyId, creatorId, basicReaderId, basicReadRoleId, approverId, poApproveOnlyRoleId],
    );

    const stockPoId = (
      await pool.query<{ id: string }>(
        `insert into purchase_orders (company_id, project_id, vendor_id, po_number, title, status, currency, payment_terms, delivery_terms, delivery_location, current_revision_number, subtotal, tax_amount, grand_total, created_by_user_id)
         values ($1, null, $2, 'SEC-PO-STOCK', 'General Stock Hydrant Valves', 'draft', 'INR', 'Net 30', 'Warehouse', 'Central Store', 0, '500.00', '0.00', '500.00', $3) returning id`,
        [companyId, vendorId, creatorId],
      )
    ).rows[0]!.id;
    await pool.query(
      `insert into purchase_order_revisions (company_id, purchase_order_id, revision_number, status, subtotal, tax_amount, grand_total, prepared_by_user_id)
       values ($1, $2, 0, 'draft', '500.00', '0.00', '500.00', $3)`,
      [companyId, stockPoId, creatorId],
    );

    const creatorAgent = await loginAgent(app, creatorEmail);
    const basicReaderAgent = await loginAgent(app, basicReaderEmail);
    const approverAgent = await loginAgent(app, approverEmail);
    const adminAgent = await loginAgent(app, adminEmail);

    // 1. Creator with basic read -> 200 and visible in list
    expect((await creatorAgent.get(`/api/v1/procurement/purchase-orders/${stockPoId}`)).status).toBe(200);
    const creatorList = await creatorAgent.get('/api/v1/procurement/purchase-orders?search=SEC-PO-STOCK');
    expect(creatorList.status).toBe(200);
    expect((creatorList.body.data.items as Array<{ id: string }>).some((po) => po.id === stockPoId)).toBe(true);

    // 2. Non-creator with ONLY procurement.purchase_order.read -> 403 and excluded from list + search
    expect((await basicReaderAgent.get(`/api/v1/procurement/purchase-orders/${stockPoId}`)).status).toBe(403);
    expect((await basicReaderAgent.get(`/api/v1/procurement/purchase-orders/${stockPoId}/pdf`)).status).toBe(403);
    const readerList = await basicReaderAgent.get('/api/v1/procurement/purchase-orders?search=SEC-PO-STOCK');
    expect(readerList.status).toBe(200);
    expect(readerList.body.data.items).toEqual([]);
    const readerSearch = await basicReaderAgent.get('/api/v1/search?q=SEC-PO-STOCK&types=purchase_orders');
    expect(readerSearch.status).toBe(200);
    expect(readerSearch.body.data.total).toBe(0);

    // 3. Non-creator with explicit procurement.purchase_order.approve -> 200 and visible in list
    expect((await approverAgent.get(`/api/v1/procurement/purchase-orders/${stockPoId}`)).status).toBe(200);
    const approverList = await approverAgent.get('/api/v1/procurement/purchase-orders?search=SEC-PO-STOCK');
    expect(approverList.status).toBe(200);
    expect((approverList.body.data.items as Array<{ id: string }>).some((po) => po.id === stockPoId)).toBe(true);

    // 4. system_admin -> 200 and visible in list
    expect((await adminAgent.get(`/api/v1/procurement/purchase-orders/${stockPoId}`)).status).toBe(200);
    const adminList = await adminAgent.get('/api/v1/procurement/purchase-orders?search=SEC-PO-STOCK');
    expect(adminList.status).toBe(200);
    expect((adminList.body.data.items as Array<{ id: string }>).some((po) => po.id === stockPoId)).toBe(true);
  });

  it('authenticates webhooks fail-closed and prevents status regressions in PostgreSQL', async () => {
    const secret = 'w'.repeat(32);
    const prevMsg91 = env.MESSAGING_WEBHOOK_SECRET_MSG91;
    const prevGeneric = env.MESSAGING_WEBHOOK_SECRET;
    try {
      (env as Record<string, unknown>).MESSAGING_WEBHOOK_SECRET = undefined;
      (env as Record<string, unknown>).MESSAGING_WEBHOOK_SECRET_MSG91 = undefined;
      const res503 = await request(app)
        .post('/api/v1/webhooks/messaging/msg91')
        .set('X-Webhook-Secret', secret)
        .send({ messageId: 'msg91-int-001', status: 'delivered' });
      expect(res503.status).toBe(503);

      (env as Record<string, unknown>).MESSAGING_WEBHOOK_SECRET_MSG91 = secret;
      const res401 = await request(app)
        .post('/api/v1/webhooks/messaging/msg91')
        .set('X-Webhook-Secret', 'bad-secret-value-at-least-32-chars')
        .send({ messageId: 'msg91-int-001', status: 'delivered' });
      expect(res401.status).toBe(401);

      const res200 = await request(app)
        .post(`/api/v1/webhooks/messaging/msg91/${secret}`)
        .send({ messageId: 'msg91-int-001', status: 'delivered' });
      expect(res200.status).toBe(200);
      expect(res200.body.data).toMatchObject({ accepted: true, matched: true, updatedDeliveries: 1, updatedDispatches: 1 });

      // Attempt late/stale 'sent' and 'failed' events -> must NOT regress 'delivered'
      await request(app)
        .post('/api/v1/webhooks/messaging/msg91')
        .set('X-Webhook-Secret', secret)
        .send({ messageId: 'msg91-int-001', status: 'sent' })
        .expect(200);
      await request(app)
        .post('/api/v1/webhooks/messaging/msg91')
        .set('X-Webhook-Secret', secret)
        .send({ messageId: 'msg91-int-001', status: 'failed', reason: 'stale bounce' })
        .expect(200);

      const deliveryRow = await pool.query<{ status: string }>(
        `select status from notification_deliveries where company_id = $1 and provider_message_id = 'msg91-int-001'`,
        [companyId],
      );
      expect(deliveryRow.rows[0]?.status).toBe('delivered');

      const dispatchRow = await pool.query<{ status: string }>(
        `select status from purchase_order_dispatches where company_id = $1 and provider_message_id = 'msg91-int-001'`,
        [companyId],
      );
      expect(dispatchRow.rows[0]?.status).toBe('delivered');
    } finally {
      (env as Record<string, unknown>).MESSAGING_WEBHOOK_SECRET = prevGeneric;
      (env as Record<string, unknown>).MESSAGING_WEBHOOK_SECRET_MSG91 = prevMsg91;
    }
  });
});
