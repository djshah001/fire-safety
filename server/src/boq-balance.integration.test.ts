import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { env } from "./config/env.js";
import { hashPassword } from "./core/security/password.js";
import {
  permissionCatalog,
  purchaseManagerPermissionCodes,
  siteEngineerPermissionCodes,
} from "./core/security/permissions.js";
import { closeDatabase, db, pool } from "./infrastructure/database/db.js";
import {
  boqScopeKey,
  getProjectBoqBalances,
} from "./modules/inventory/boqBalance.service.js";
import { cleanupTestAuditEvents } from "./test-helpers/cleanupAuditEvents.js";

const ORIGIN = "http://localhost:5173";
const PASSWORD = "BoqBalanceInt123!";
const COMPANY_NAME = "BOQ Balance Integration Co";

function cookieValue(raw: string, prefix: string): string {
  return raw.split(";", 1)[0]!.slice(prefix.length);
}

function csrfFrom(res: request.Response): string {
  const raw = res.headers["set-cookie"];
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const prefix = `${env.CSRF_COOKIE_NAME}=`;
  const found = list.find((c) => c.startsWith(prefix));
  if (!found) throw new Error("CSRF cookie missing.");
  return decodeURIComponent(cookieValue(found, prefix));
}

async function loginAs(app: ReturnType<typeof createApp>, email: string) {
  const agent = request.agent(app);
  const res = await agent
    .post("/api/v1/auth/login")
    .set("Origin", ORIGIN)
    .send({ email, password: PASSWORD });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  const csrf = csrfFrom(res);
  return {
    agent,
    csrf,
    get: (url: string) => agent.get(url).set("Origin", ORIGIN),
    post: (url: string, body?: Record<string, unknown>) =>
      agent
        .post(url)
        .set("Origin", ORIGIN)
        .set("X-CSRF-Token", csrf)
        .send(body ?? {}),
  };
}

describe("Phase 1-2 BOQ Balance Calculator & Concurrent MIR Enforcement (Real PostgreSQL)", () => {
  const app = createApp();
  let companyId = "";
  let adminId = "";
  let pmId = "";
  let engId = "";
  let storeId = "";
  let buyerId = "";
  let outsiderId = "";

  const adminEmail = "boqbal-admin@example.test";
  const pmEmail = "boqbal-pm@example.test";
  const engEmail = "boqbal-eng@example.test";
  const storeEmail = "boqbal-store@example.test";
  const buyerEmail = "boqbal-buyer@example.test";
  const outsiderEmail = "boqbal-outsider@example.test";

  let unitId = "";
  let brandAId = "";
  let brandOfferingAId = "";
  let itemAId = "";
  let itemBId = "";
  let warehouseId = "";
  let mainLocId = "";
  let siteLocId = "";
  let projectId = "";
  let quotationRevId = "";
  let quotationLineAId = "";
  let quotationLineBId = "";
  let boqLineBId = "";
  let vendorId = "";

  async function cleanupCompany(targetCompanyId: string) {
    await cleanupTestAuditEvents(pool, targetCompanyId);
    const statements = [
      "delete from dpr_stock_reservations where company_id = $1",
      "delete from daily_report_material_consumption where company_id = $1",
      "delete from daily_report_task_progress where daily_report_revision_id in (select id from daily_report_revisions where daily_report_id in (select id from daily_progress_reports where company_id = $1))",
      "delete from daily_report_revisions where daily_report_id in (select id from daily_progress_reports where company_id = $1)",
      "delete from daily_progress_reports where company_id = $1",
      "delete from site_return_lines where site_return_id in (select id from site_returns where company_id = $1)",
      "delete from site_returns where company_id = $1",
      "delete from discrepancy_reports where company_id = $1",
      "delete from delivery_challan_lines where dc_id in (select id from delivery_challans where company_id = $1)",
      "delete from delivery_challans where company_id = $1",
      "delete from material_issue_request_lines where mir_id in (select id from material_issue_requests where company_id = $1)",
      "delete from material_issue_requests where company_id = $1",
      "delete from goods_receipt_lines where company_id = $1",
      "delete from goods_receipts where company_id = $1",
      "delete from purchase_order_lines where company_id = $1",
      "delete from purchase_order_revisions where company_id = $1",
      "delete from purchase_orders where company_id = $1",
      "delete from procurement_requisition_lines where company_id = $1",
      "delete from procurement_requisitions where company_id = $1",
      "delete from stock_ledger_entries where company_id = $1",
      "delete from stock_reservations where company_id = $1",
      "delete from stock_document_lines where company_id = $1",
      "delete from stock_documents where company_id = $1",
      "delete from stock_balances where company_id = $1",
      "delete from stock_locations where company_id = $1",
      "delete from warehouses where company_id = $1",
      "delete from project_commercial_baselines where company_id = $1",
      "delete from project_design_baselines where company_id = $1",
      "delete from project_members where company_id = $1",
      "delete from project_variations where company_id = $1",
      "delete from projects where company_id = $1",
      "delete from quotation_customer_decisions where company_id = $1",
      "delete from quotation_lines where quotation_revision_id in (select id from quotation_revisions where company_id = $1)",
      "delete from quotation_revisions where company_id = $1",
      "delete from quotations where company_id = $1",
      "delete from boq_lines where company_id = $1",
      "delete from boq_revisions where company_id = $1",
      "delete from design_customer_decisions where company_id = $1",
      "delete from design_package_revisions where company_id = $1",
      "delete from design_jobs where company_id = $1",
      "delete from opportunity_members where company_id = $1",
      "delete from opportunities where company_id = $1",
      "delete from lead_members where company_id = $1",
      "delete from leads where company_id = $1",
      "delete from lead_purposes where company_id = $1",
      "delete from market_sectors where company_id = $1",
      "delete from service_categories where company_id = $1",
      "delete from customer_contacts where company_id = $1",
      "delete from sites where company_id = $1",
      "delete from customer_members where company_id = $1",
      "delete from customers where company_id = $1",
      "delete from vendors where company_id = $1",
      "delete from item_brand_offerings where company_id = $1",
      "delete from brands where company_id = $1",
      "delete from items where company_id = $1",
      "delete from item_categories where company_id = $1",
      "delete from units where company_id = $1",
      "delete from document_counters where company_id = $1",
      "delete from idempotency_records where company_id = $1",
      "delete from notifications where company_id = $1",
      "delete from outbox_jobs where company_id = $1",
      "delete from company_commercial_settings where company_id = $1",
      "delete from auth_sessions where user_id in (select id from users where company_id = $1)",
      "delete from user_role_assignments where company_id = $1",
      "delete from role_permissions where role_id in (select id from roles where company_id = $1)",
      "delete from roles where company_id = $1",
      "delete from users where company_id = $1",
    ];
    for (const stmt of statements) {
      await pool.query(stmt, [targetCompanyId]);
    }
  }

  async function readBalancesMap() {
    const list = await db.transaction(async (tx) =>
      getProjectBoqBalances(tx, companyId, projectId),
    );
    return new Map(
      list.map((b) => [boqScopeKey(b.itemId, b.brandOfferingId), b]),
    );
  }

  beforeAll(async () => {
    const existing = await pool.query<{ id: string }>(
      "select id from companies where name = $1 limit 1",
      [COMPANY_NAME],
    );
    if (existing.rows[0]) {
      companyId = existing.rows[0].id;
      await cleanupCompany(companyId);
    } else {
      companyId = randomUUID();
      await pool.query("insert into companies (id, name) values ($1, $2)", [
        companyId,
        COMPANY_NAME,
      ]);
    }

    for (const [code, description] of Object.entries(permissionCatalog)) {
      await pool.query(
        "insert into permissions (code, description) values ($1, $2) on conflict (code) do nothing",
        [code, description],
      );
    }

    const adminRoleId = randomUUID();
    const pmRoleId = randomUUID();
    const engRoleId = randomUUID();
    const storeRoleId = randomUUID();
    const buyerRoleId = randomUUID();
    await pool.query(
      `insert into roles (id, company_id, code, name, is_system, is_active) values
       ($1, $6, 'system_admin', 'System Administrator', true, true),
       ($2, $6, 'project_manager', 'Project Manager', true, true),
       ($3, $6, 'site_engineer', 'Site Engineer', true, true),
       ($4, $6, 'storekeeper', 'Storekeeper', true, true),
       ($5, $6, 'purchase_executive', 'Purchase Executive', true, true)`,
      [adminRoleId, pmRoleId, engRoleId, storeRoleId, buyerRoleId, companyId],
    );

    for (const code of Object.keys(permissionCatalog)) {
      await pool.query(
        "insert into role_permissions (role_id, permission_code) values ($1, $2) on conflict do nothing",
        [adminRoleId, code],
      );
    }
    for (const c of [
      "project.read",
      "project.start",
      "project.execution.read",
      "project.variation.approve",
      "inventory.stock.read",
      "inventory.request.create",
      "inventory.pod.verify",
      "inventory.discrepancy.resolve",
    ]) {
      await pool.query(
        "insert into role_permissions (role_id, permission_code) values ($1, $2)",
        [pmRoleId, c],
      );
    }
    for (const c of [
      "project.read",
      "project.execution.read",
      "inventory.stock.read",
      "inventory.pod.verify",
      "inventory.site_return.create",
    ]) {
      await pool.query(
        "insert into role_permissions (role_id, permission_code) values ($1, $2)",
        [engRoleId, c],
      );
    }
    for (const c of [
      "project.read",
      "inventory.stock.read",
      "inventory.dispatch.execute",
      "inventory.receipt.post",
      "inventory.discrepancy.resolve",
    ]) {
      await pool.query(
        "insert into role_permissions (role_id, permission_code) values ($1, $2)",
        [storeRoleId, c],
      );
    }
    for (const c of [
      "project.read",
      "inventory.stock.read",
      "inventory.request.create",
      "procurement.sourcing.read",
      "procurement.requisition.create",
      "procurement.purchase_order.read",
    ]) {
      await pool.query(
        "insert into role_permissions (role_id, permission_code) values ($1, $2)",
        [buyerRoleId, c],
      );
    }

    const passwordHash = await hashPassword(PASSWORD);
    adminId = randomUUID();
    pmId = randomUUID();
    engId = randomUUID();
    storeId = randomUUID();
    buyerId = randomUUID();
    outsiderId = randomUUID();
    await pool.query(
      `insert into users (id, company_id, name, email, email_normalized, password_hash, status, must_change_password) values
       ($1, $7, 'BB Admin', $8, $8, $14, 'active', false),
       ($2, $7, 'BB PM', $9, $9, $14, 'active', false),
       ($3, $7, 'BB Engineer', $10, $10, $14, 'active', false),
       ($4, $7, 'BB Store', $11, $11, $14, 'active', false),
       ($5, $7, 'BB Buyer', $12, $12, $14, 'active', false),
       ($6, $7, 'BB Outsider', $13, $13, $14, 'active', false)`,
      [
        adminId,
        pmId,
        engId,
        storeId,
        buyerId,
        outsiderId,
        companyId,
        adminEmail,
        pmEmail,
        engEmail,
        storeEmail,
        buyerEmail,
        outsiderEmail,
        passwordHash,
      ],
    );
    await pool.query(
      `insert into user_role_assignments (company_id, user_id, role_id) values
       ($1, $2, $3), ($1, $4, $5), ($1, $6, $7), ($1, $8, $9), ($1, $10, $11), ($1, $12, $7)`,
      [
        companyId,
        adminId,
        adminRoleId,
        pmId,
        pmRoleId,
        engId,
        engRoleId,
        storeId,
        storeRoleId,
        buyerId,
        buyerRoleId,
        outsiderId,
      ],
    );

    await pool.query(
      `insert into company_commercial_settings (
         company_id, legal_name, trade_name, document_number_prefix, project_start_backdate_limit_days
       ) values ($1, $2, $2, 'BB', 30)`,
      [companyId, COMPANY_NAME],
    );

    const customerId = randomUUID();
    const contactId = randomUUID();
    const siteId = randomUUID();
    const svcId = randomUUID();
    const purposeId = randomUUID();
    const sectorId = randomUUID();
    const leadId = randomUUID();
    const oppId = randomUUID();

    await pool.query(
      `insert into customers (id, company_id, display_name, display_name_normalized, created_by_user_id)
       values ($1, $2, 'BB Client Ltd', 'bb client ltd', $3)`,
      [customerId, companyId, adminId],
    );
    await pool.query(
      `insert into customer_contacts (id, company_id, customer_id, name, phone, phone_normalized, is_primary, created_by_user_id)
       values ($1, $2, $3, 'BB Contact', '9898989890', '+919898989890', true, $4)`,
      [contactId, companyId, customerId, adminId],
    );
    await pool.query(
      `insert into sites (id, company_id, customer_id, name, address_line_1, city, country, status, created_by_user_id)
       values ($1, $2, $3, 'BB Tower', 'Plot 1', 'Vadodara', 'India', 'active', $4)`,
      [siteId, companyId, customerId, adminId],
    );
    await pool.query(
      `insert into service_categories (id, company_id, code, name, name_normalized, created_by_user_id)
       values ($1, $2, 'BB-HYD', 'Hydrant', 'hydrant', $3)`,
      [svcId, companyId, adminId],
    );
    await pool.query(
      `insert into lead_purposes (id, company_id, code, name, name_normalized, created_by_user_id) values ($1, $2, 'NEW', 'New', 'new', $3)`,
      [purposeId, companyId, adminId],
    );
    await pool.query(
      `insert into market_sectors (id, company_id, code, name, name_normalized, created_by_user_id) values ($1, $2, 'IND', 'Industrial', 'industrial', $3)`,
      [sectorId, companyId, adminId],
    );
    await pool.query(
      `insert into leads (id, company_id, lead_number, inquiry_name, contact_name, phone, phone_normalized, source, service_category_id, purpose_id, sector_id, owner_user_id, customer_id, primary_contact_id, site_id, stage, qualification_notes, created_by_user_id)
       values ($1, $2, 'BB-LD-001', 'BB System', 'BB Contact', '9898989890', '+919898989890', 'Direct', $3, $4, $5, $6, $7, $8, $9, 'design_authorized', 'Authorized', $6)`,
      [leadId, companyId, svcId, purposeId, sectorId, adminId, customerId, contactId, siteId],
    );
    await pool.query(
      `insert into opportunities (id, company_id, lead_id, customer_id, primary_contact_id, site_id, title, commercial_state, created_by_user_id)
       values ($1, $2, $3, $4, $5, $6, 'BB Opp', 'awarded', $7)`,
      [oppId, companyId, leadId, customerId, contactId, siteId, adminId],
    );

    unitId = randomUUID();
    const catId = randomUUID();
    itemAId = randomUUID();
    itemBId = randomUUID();
    brandAId = randomUUID();
    brandOfferingAId = randomUUID();

    await pool.query(
      `insert into units (id, company_id, code, name, name_normalized, symbol, allow_fractional, created_by_user_id)
       values ($1, $2, 'NOS', 'Numbers', 'numbers', 'Nos', true, $3)`,
      [unitId, companyId, adminId],
    );
    await pool.query(
      `insert into item_categories (id, company_id, code, name, name_normalized, created_by_user_id)
       values ($1, $2, 'VALVE', 'Valves', 'valves', $3)`,
      [catId, companyId, adminId],
    );
    await pool.query(
      `insert into items (id, company_id, category_id, code, name, name_normalized, item_type, unit_id, created_by_user_id) values
       ($1, $3, $4, 'BB-ITM-A', 'Sprinkler Head Branded', 'sprinkler head branded', 'standard', $5, $6),
       ($2, $3, $4, 'BB-ITM-B', 'Hydrant Pipe Generic', 'hydrant pipe generic', 'standard', $5, $6)`,
      [itemAId, itemBId, companyId, catId, unitId, adminId],
    );
    await pool.query(
      `insert into brands (id, company_id, code, name, name_normalized, created_by_user_id)
       values ($1, $2, 'HD', 'HD Fire', 'hd fire', $3)`,
      [brandAId, companyId, adminId],
    );
    await pool.query(
      `insert into item_brand_offerings (id, company_id, item_id, brand_id, manufacturer_model, is_preferred, created_by_user_id)
       values ($1, $2, $3, $4, 'HD-SP-15', true, $5)`,
      [brandOfferingAId, companyId, itemAId, brandAId, adminId],
    );

    const designJobId = randomUUID();
    const designRevId = randomUUID();
    const designDecId = randomUUID();
    const boqRevId = randomUUID();
    const boqLineAId = randomUUID();
    boqLineBId = randomUUID();
    const quotationId = randomUUID();
    quotationRevId = randomUUID();
    const quoteDecId = randomUUID();
    quotationLineAId = randomUUID();
    quotationLineBId = randomUUID();

    await pool.query(
      `insert into design_jobs (id, company_id, lead_id, opportunity_id, title, status, designer_user_id, design_head_user_id, designer_assigned_at, design_due_at, designer_completed_at, authorization_notes, authorized_by_user_id)
       values ($1, $2, $3, $4, 'BB Design', 'customer_approved', $5, $6, now() - interval '2 day', now() + interval '5 day', now() - interval '1 day', 'Auth', $6)`,
      [designJobId, companyId, leadId, oppId, engId, adminId],
    );
    await pool.query(
      `insert into design_package_revisions (id, company_id, design_job_id, revision_number, title, change_summary, status, created_by_user_id, submitted_by_user_id, submitted_at)
       values ($1, $2, $3, 1, 'Design R1', 'Initial', 'customer_approved', $4, $4, now() - interval '1 day')`,
      [designRevId, companyId, designJobId, engId],
    );
    await pool.query(
      `insert into design_customer_decisions (id, company_id, revision_id, decision, evidence_reference, recorded_by_user_id)
       values ($1, $2, $3, 'approved', 'MAIL-D1', $4)`,
      [designDecId, companyId, designRevId, adminId],
    );
    await pool.query(
      `insert into boq_revisions (id, company_id, design_job_id, design_revision_id, revision_number, title, change_summary, status, created_by_user_id, submitted_by_user_id, submitted_at)
       values ($1, $2, $3, $4, 1, 'BOQ R1', 'Initial BOQ', 'approved', $5, $5, now() - interval '1 day')`,
      [boqRevId, companyId, designJobId, designRevId, engId],
    );
    await pool.query(
      `insert into boq_lines (id, company_id, boq_revision_id, line_number, sort_order, section, item_id, item_code_snapshot, item_name_snapshot, specification_snapshot, brand, unit_id, unit_symbol_snapshot, quantity) values
       ($1, $3, $4, 1, 1, 'Sprinkler', $5, 'BB-ITM-A', 'Sprinkler Head Branded', 'UL/FM', 'HD Fire', $7, 'Nos', '10.0000'),
       ($2, $3, $4, 2, 2, 'Hydrant', $6, 'BB-ITM-B', 'Hydrant Pipe Generic', 'MS C Class', null, $7, 'Nos', '10.0000')`,
      [boqLineAId, boqLineBId, companyId, boqRevId, itemAId, itemBId, unitId],
    );

    await pool.query(
      `insert into quotations (id, company_id, design_job_id, opportunity_id, quotation_number, created_by_user_id)
       values ($1, $2, $3, $4, 'BB-QT-001', $5)`,
      [quotationId, companyId, designJobId, oppId, adminId],
    );
    await pool.query(
      `insert into quotation_revisions (id, company_id, quotation_id, boq_revision_id, revision_number, status, title, customer_name_snapshot, exclusions, delivery_terms, payment_terms, tax_label, subtotal, tax_amount, grand_total, created_by_user_id, submitted_by_user_id, submitted_at, approved_by_user_id, approved_at, issued_by_user_id, issued_at)
       values ($1, $2, $3, $4, 1, 'accepted', 'Quote R1', 'BB Client Ltd', 'None', '15 days', 'Standard', 'GST 18%', '10000.00', '1800.00', '11800.00', $5, $5, now() - interval '2 day', $6, now() - interval '2 day', $5, now() - interval '1 day')`,
      [quotationRevId, companyId, quotationId, boqRevId, pmId, adminId],
    );
    await pool.query(
      `insert into quotation_lines (id, company_id, quotation_revision_id, boq_line_id, line_number, sort_order, section_snapshot, item_code_snapshot, item_name_snapshot, specification_snapshot, brand_id, brand_name_snapshot, offering_id, unit_symbol_snapshot, quantity, unit_rate, quoted_unit_rate, line_subtotal, line_total) values
       ($1, $3, $4, $5, 1, 1, 'Sprinkler', 'BB-ITM-A', 'Sprinkler Head Branded', 'UL/FM', $7, 'HD Fire', $8, 'Nos', '10.0000', '500.00', '500.0000', '5000.00', '5000.00'),
       ($2, $3, $4, $6, 2, 2, 'Hydrant', 'BB-ITM-B', 'Hydrant Pipe Generic', 'MS C Class', null, null, null, 'Nos', '10.0000', '500.00', '500.0000', '5000.00', '5000.00')`,
      [
        quotationLineAId,
        quotationLineBId,
        companyId,
        quotationRevId,
        boqLineAId,
        boqLineBId,
        brandAId,
        brandOfferingAId,
      ],
    );
    await pool.query(
      `insert into quotation_customer_decisions (id, company_id, quotation_revision_id, decision, customer_order_reference, evidence_reference, recorded_by_user_id)
       values ($1, $2, $3, 'accepted', 'PO-BB-1', 'EMAIL-BB-1', $4)`,
      [quoteDecId, companyId, quotationRevId, adminId],
    );

    projectId = randomUUID();
    await pool.query(
      `insert into projects (id, company_id, project_number, opportunity_id, customer_id, site_id, title, status, start_date, target_completion_date, start_reason, started_by_user_id)
       values ($1, $2, 'BB-PRJ-001', $3, $4, $5, 'BB Integration Project', 'started', current_date, current_date + interval '30 day', 'Accepted quote start', $6)`,
      [projectId, companyId, oppId, customerId, siteId, pmId],
    );
    await pool.query(
      `insert into project_design_baselines (company_id, project_id, design_job_id, design_revision_id, design_customer_decision_id, boq_revision_id, customer_evidence_snapshot, created_by_user_id)
       values ($1, $2, $3, $4, $5, $6, 'MAIL-D1', $7)`,
      [companyId, projectId, designJobId, designRevId, designDecId, boqRevId, pmId],
    );
    await pool.query(
      `insert into project_commercial_baselines (company_id, project_id, quotation_revision_id, quotation_customer_decision_id, customer_evidence_snapshot, original_contract_value, accepted_at, created_by_user_id)
       values ($1, $2, $3, $4, 'EMAIL-BB-1', '11800.00', now() - interval '1 day', $5)`,
      [companyId, projectId, quotationRevId, quoteDecId, pmId],
    );
    for (const [uid, role] of [
      [pmId, "project_manager"],
      [engId, "site_engineer"],
      [buyerId, "purchase"],
    ] as const) {
      await pool.query(
        `insert into project_members (project_id, user_id, company_id, role, assigned_by_user_id)
         values ($1, $2, $3, $4, $5)`,
        [projectId, uid, companyId, role, pmId],
      );
    }

    warehouseId = randomUUID();
    mainLocId = randomUUID();
    siteLocId = randomUUID();
    await pool.query(
      `insert into warehouses (id, company_id, code, name, warehouse_type, address_line1, city, state, is_active)
       values ($1, $2, 'BB-WH', 'Central Store', 'central_warehouse', 'Plot 1', 'Vadodara', 'Gujarat', 1)`,
      [warehouseId, companyId],
    );
    await pool.query(
      `insert into stock_locations (id, company_id, warehouse_id, code, name, location_type, is_active) values
       ($1, $2, $3, 'MAIN', 'Main Store', 'main', 1)`,
      [mainLocId, companyId, warehouseId],
    );
    await pool.query(
      `insert into stock_locations (id, company_id, warehouse_id, project_id, code, name, location_type, is_active) values
       ($1, $2, $3, $4, 'SITE-BB-1', 'BB Project Site', 'site', 1)`,
      [siteLocId, companyId, warehouseId, projectId],
    );
    await pool.query(
      `insert into stock_balances (company_id, warehouse_id, location_id, item_id, brand_offering_id, quantity_on_hand, quantity_reserved) values
       ($1, $2, $3, $4, $5, '50.0000', '0.0000'),
       ($1, $2, $3, $6, null, '50.0000', '0.0000')`,
      [companyId, warehouseId, mainLocId, itemAId, brandOfferingAId, itemBId],
    );

    vendorId = randomUUID();
    await pool.query(
      `insert into vendors (id, company_id, code, display_name, display_name_normalized, created_by_user_id)
       values ($1, $2, 'V-BB-1', 'BB Fire Vendor', 'bb fire vendor', $3)`,
      [vendorId, companyId, buyerId],
    );
  });

  afterAll(async () => {
    if (companyId) {
      await cleanupCompany(companyId);
      await pool.query("delete from companies where id = $1", [companyId]);
    }
    await closeDatabase();
  });

  it("blocks concurrent 60%+60% BOQ MIRs atomically (branded + null-brand) with 409 BOQ_QUANTITY_EXCEEDED", async () => {
    const pm = await loginAs(app, pmEmail);
    const buyer = await loginAs(app, buyerEmail);

    const payloadA = {
      projectId,
      quotationRevisionId: quotationRevId,
      warehouseId,
      requestCategory: "boq_scope",
      lines: [
        {
          quotationLineId: quotationLineAId,
          itemId: itemAId,
          brandOfferingId: brandOfferingAId,
          unitId,
          requestedQty: "6.0000",
        },
      ],
    };

    const [res1, res2] = await Promise.all([
      pm.post("/api/v1/inventory/material-issue-requests", payloadA),
      buyer.post("/api/v1/inventory/material-issue-requests", payloadA),
    ]);

    const responses = [res1, res2];
    const successes = responses.filter((r) => r.status === 201);
    const failures = responses.filter((r) => r.status === 409);

    expect(successes, JSON.stringify(responses.map((r) => r.body))).toHaveLength(1);
    expect(failures, JSON.stringify(responses.map((r) => r.body))).toHaveLength(1);
    expect(failures[0]!.body.error.code).toBe("BOQ_QUANTITY_EXCEEDED");
    expect(failures[0]!.body.error.details).toMatchObject({
      approved: "10.0000",
      pending: "6.0000",
      requestable: "4.0000",
      requested: "6.0000",
    });

    // Remaining 4.0000 succeeds
    const remRes = await pm.post("/api/v1/inventory/material-issue-requests", {
      ...payloadA,
      lines: [{ ...payloadA.lines[0], requestedQty: "4.0000" }],
    });
    expect(remRes.status, JSON.stringify(remRes.body)).toBe(201);

    // Null-brand BOQ item B also enforces concurrent 60% + 60% safely
    const payloadB = {
      projectId,
      quotationRevisionId: quotationRevId,
      warehouseId,
      requestCategory: "boq_scope",
      lines: [
        {
          quotationLineId: quotationLineBId,
          itemId: itemBId,
          brandOfferingId: null,
          unitId,
          requestedQty: "6.0000",
        },
      ],
    };
    const [resB1, resB2] = await Promise.all([
      pm.post("/api/v1/inventory/material-issue-requests", payloadB),
      buyer.post("/api/v1/inventory/material-issue-requests", payloadB),
    ]);
    expect([resB1.status, resB2.status].sort()).toEqual([201, 409]);

    const balances = await readBalancesMap();
    expect(balances.get(boqScopeKey(itemAId, brandOfferingAId))).toMatchObject({
      approved: "10.0000",
      pending: "10.0000",
      requestable: "0.0000",
    });
    expect(balances.get(boqScopeKey(itemBId, null))).toMatchObject({
      approved: "10.0000",
      pending: "6.0000",
      requestable: "4.0000",
    });
  });

  it("holds discrepancy_pending qty in pending until resolved, isolates site_consumables, counts direct_to_site only once posted, and restores requestable on accepted site return", async () => {
    const pm = await loginAs(app, pmEmail);
    const eng = await loginAs(app, engEmail);
    const store = await loginAs(app, storeEmail);

    // Locate the 4.0000 MIR for Item A created in the prior test
    const mirListRes = await store.get(
      `/api/v1/inventory/material-issue-requests?projectId=${projectId}`,
    );
    expect(mirListRes.status).toBe(200);
    const mirRows = mirListRes.body.data.requests as Array<{
      id: string;
      lines: Array<{ id: string; itemId: string; requestedQty: string }>;
    }>;
    const mir4A = mirRows.find(
      (m) =>
        m.lines[0]?.itemId === itemAId && m.lines[0]?.requestedQty === "4.0000",
    )!;
    const mir4LineId = mir4A.lines[0]!.id;

    // Dispatch all 4.0000 units of Item A
    const dispRes = await store.post(
      `/api/v1/inventory/material-issue-requests/${mir4A.id}/dispatch`,
      { lines: [{ mirLineId: mir4LineId, dispatchedQty: "4.0000" }] },
    );
    expect(dispRes.status, JSON.stringify(dispRes.body)).toBe(201);
    const dcId = dispRes.body.data.challan.id as string;
    const dcLineId = dispRes.body.data.challan.lines[0].id as string;

    // In-transit DC keeps pending = 10.0000, requestable = 0.0000
    let map = await readBalancesMap();
    expect(map.get(boqScopeKey(itemAId, brandOfferingAId))).toMatchObject({
      grossDelivered: "0.0000",
      pending: "10.0000",
      requestable: "0.0000",
    });

    // Partial POD with 2.0000 verified + 2.0000 damaged -> dc.status = 'discrepancy_pending'
    const podRes = await eng.agent
      .post(`/api/v1/inventory/delivery-challans/${dcId}/verify-pod`)
      .set("Origin", ORIGIN)
      .set("X-CSRF-Token", eng.csrf)
      .field("rowVersion", "1")
      .field("idempotencyKey", "bb-pod-1")
      .field(
        "lines",
        JSON.stringify([
          {
            dcLineId,
            verifiedReceivedQty: "2.0000",
            damagedOrShortQty: "2.0000",
          },
        ]),
      )
      .attach("photo", Buffer.from("%PDF-1.4\n%bb-pod\n", "utf8"), {
        filename: "bb-pod.pdf",
        contentType: "application/pdf",
      });
    expect(podRes.status, JSON.stringify(podRes.body)).toBe(200);
    expect(podRes.body.data.challan.status).toBe("discrepancy_pending");

    // Disputed 2.0000 remains in pending -> still requestable = 0.0000
    map = await readBalancesMap();
    expect(map.get(boqScopeKey(itemAId, brandOfferingAId))).toMatchObject({
      grossDelivered: "2.0000",
      netDelivered: "2.0000",
      pending: "8.0000",
      requestable: "0.0000",
    });

    // Attempting to request replacement 2.0000 prematurely must fail with 409 BOQ_QUANTITY_EXCEEDED
    const blockedReReq = await pm.post(
      "/api/v1/inventory/material-issue-requests",
      {
        projectId,
        quotationRevisionId: quotationRevId,
        warehouseId,
        requestCategory: "boq_scope",
        lines: [
          {
            quotationLineId: quotationLineAId,
            itemId: itemAId,
            brandOfferingId: brandOfferingAId,
            unitId,
            requestedQty: "2.0000",
          },
        ],
      },
    );
    expect(blockedReReq.status).toBe(409);
    expect(blockedReReq.body.error.code).toBe("BOQ_QUANTITY_EXCEEDED");

    // Resolve DC discrepancy -> 2.0000 becomes requestable again!
    const resolveRes = await store.post(
      `/api/v1/inventory/delivery-challans/${dcId}/resolve-discrepancy`,
      {
        rowVersion: 2,
        resolutionType: "write_off",
        resolutionNotes: "Written off short delivery",
      },
    );
    expect(resolveRes.status, JSON.stringify(resolveRes.body)).toBe(200);

    map = await readBalancesMap();
    expect(map.get(boqScopeKey(itemAId, brandOfferingAId))).toMatchObject({
      grossDelivered: "2.0000",
      netDelivered: "2.0000",
      pending: "6.0000",
      requestable: "2.0000",
      onSite: "2.0000",
    });

    // Site consumable MIR + DC for the same Item A does NOT pollute BOQ balances
    const consMir = await pm.post(
      "/api/v1/inventory/material-issue-requests",
      {
        projectId,
        warehouseId,
        requestCategory: "site_consumable",
        nonConsumableExceptionReason: "Extra testing consumable allocation",
        reason: "Site testing spares beyond BOQ scope",
        lines: [
          {
            itemId: itemAId,
            brandOfferingId: brandOfferingAId,
            unitId,
            requestedQty: "3.0000",
          },
        ],
      },
    );
    expect(consMir.status, JSON.stringify(consMir.body)).toBe(201);
    const consMirId = consMir.body.data.request.id as string;
    const consMirLineId = consMir.body.data.request.lines[0].id as string;
    expect(
      (
        await store.post(
          `/api/v1/inventory/material-issue-requests/${consMirId}/approve`,
          { decision: "approved" },
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await store.post(
          `/api/v1/inventory/material-issue-requests/${consMirId}/dispatch`,
          { lines: [{ mirLineId: consMirLineId, dispatchedQty: "3.0000" }] },
        )
      ).status,
    ).toBe(201);

    map = await readBalancesMap();
    expect(map.get(boqScopeKey(itemAId, brandOfferingAId))).toMatchObject({
      grossDelivered: "2.0000",
      pending: "6.0000",
      requestable: "2.0000",
    });

    // Direct-to-site BOQ PO + accepted GRN for 3.0000 of Item B:
    // NOT counted before post-grn, counted immediately once posted!
    const poBoqId = randomUUID();
    const poBoqRevId = randomUUID();
    const poBoqLineId = randomUUID();
    const grnBoqId = randomUUID();
    const grnBoqLineId = randomUUID();
    await pool.query(
      `insert into purchase_orders (id, company_id, project_id, vendor_id, po_number, title, status, payment_terms, delivery_terms, delivery_location, created_by_user_id)
       values ($1, $2, $3, $4, 'BB-PO-DIRECT-1', 'Direct Site BOQ PO', 'approved', 'Net 30', 'Site Delivery', 'BB Tower Site', $5)`,
      [poBoqId, companyId, projectId, vendorId, buyerId],
    );
    await pool.query(
      `insert into purchase_order_revisions (id, company_id, purchase_order_id, revision_number, status, prepared_by_user_id)
       values ($1, $2, $3, 0, 'approved', $4)`,
      [poBoqRevId, companyId, poBoqId, buyerId],
    );
    await pool.query(
      `insert into purchase_order_lines (id, company_id, purchase_order_id, revision_id, quotation_line_id, line_number, item_id, brand_offering_id, item_code_snapshot, item_name_snapshot, specification_snapshot, brand_offered, unit_id, unit_symbol_snapshot, quantity, project_allocation_qty, store_replenishment_qty, destination_type, unit_rate, line_total, received_quantity, accepted_quantity)
       values ($1, $2, $3, $4, $5, 1, $6, null, 'BB-ITM-B', 'Hydrant Pipe Generic', 'MS C Class', 'Generic', $7, 'Nos', '3.0000', '3.0000', '0.0000', 'direct_to_site', '400.00', '1200.00', '3.0000', '3.0000')`,
      [poBoqLineId, companyId, poBoqId, poBoqRevId, quotationLineBId, itemBId, unitId],
    );
    await pool.query(
      `insert into goods_receipts (id, company_id, purchase_order_id, grn_number, vendor_challan_number, vendor_challan_date, received_by_user_id, status, delivery_location)
       values ($1, $2, $3, 'BB-GRN-DIRECT-1', 'CH-BB-1', current_date, $4, 'accepted', 'BB Tower Site')`,
      [grnBoqId, companyId, poBoqId, storeId],
    );
    await pool.query(
      `insert into goods_receipt_lines (id, company_id, goods_receipt_id, purchase_order_line_id, line_number, delivered_quantity, accepted_quantity, rejected_quantity, inspected_by_user_id, inspected_at)
       values ($1, $2, $3, $4, 1, '3.0000', '3.0000', '0.0000', $5, now())`,
      [grnBoqLineId, companyId, grnBoqId, poBoqLineId, storeId],
    );

    // Before post-grn -> still 0 delivered, 4.0000 requestable for Item B
    map = await readBalancesMap();
    expect(map.get(boqScopeKey(itemBId, null))).toMatchObject({
      grossDelivered: "0.0000",
      pending: "6.0000",
      requestable: "4.0000",
    });

    // Post direct-to-site GRN -> now 3.0000 delivered, 1.0000 requestable!
    const postGrnRes = await store.post("/api/v1/inventory/post-grn", {
      goodsReceiptLineId: grnBoqLineId,
      warehouseId,
      notes: "Direct site receipt posted",
    });
    expect(postGrnRes.status, JSON.stringify(postGrnRes.body)).toBe(201);

    // Also post a site_consumable direct_to_site GRN for Item B -> must be excluded from BOQ counts!
    const consReqId = randomUUID();
    const consPoId = randomUUID();
    const consPoRevId = randomUUID();
    const consPoLineId = randomUUID();
    const consGrnId = randomUUID();
    const consGrnLineId = randomUUID();
    await pool.query(
      `insert into procurement_requisitions (id, company_id, project_id, requisition_number, title, request_category, reason, buyer_user_id, purchase_manager_user_id, required_by, delivery_location)
       values ($1, $2, $3, 'BB-REQ-CONS', 'Site Consumable Direct', 'site_consumable', 'Site siteworks consumables', $4, $5, current_date, 'Site')`,
      [consReqId, companyId, projectId, buyerId, pmId],
    );
    await pool.query(
      `insert into purchase_orders (id, company_id, project_id, requisition_id, vendor_id, po_number, title, status, payment_terms, delivery_terms, delivery_location, created_by_user_id)
       values ($1, $2, $3, $4, $5, 'BB-PO-CONS-1', 'Direct Site Consumable PO', 'approved', 'Net 30', 'Site', 'Site', $6)`,
      [consPoId, companyId, projectId, consReqId, vendorId, buyerId],
    );
    await pool.query(
      `insert into purchase_order_revisions (id, company_id, purchase_order_id, revision_number, status, prepared_by_user_id)
       values ($1, $2, $3, 0, 'approved', $4)`,
      [consPoRevId, companyId, consPoId, buyerId],
    );
    await pool.query(
      `insert into purchase_order_lines (id, company_id, purchase_order_id, revision_id, quotation_line_id, line_number, item_id, brand_offering_id, item_code_snapshot, item_name_snapshot, specification_snapshot, brand_offered, unit_id, unit_symbol_snapshot, quantity, project_allocation_qty, store_replenishment_qty, destination_type, unit_rate, line_total, received_quantity, accepted_quantity)
       values ($1, $2, $3, $4, null, 1, $5, null, 'BB-ITM-B', 'Hydrant Pipe Generic', 'MS C Class', 'Generic', $6, 'Nos', '2.0000', '2.0000', '0.0000', 'direct_to_site', '400.00', '800.00', '2.0000', '2.0000')`,
      [consPoLineId, companyId, consPoId, consPoRevId, itemBId, unitId],
    );
    await pool.query(
      `insert into goods_receipts (id, company_id, purchase_order_id, grn_number, vendor_challan_number, vendor_challan_date, received_by_user_id, status, delivery_location)
       values ($1, $2, $3, 'BB-GRN-CONS-1', 'CH-BB-2', current_date, $4, 'accepted', 'Site')`,
      [consGrnId, companyId, consPoId, storeId],
    );
    await pool.query(
      `insert into goods_receipt_lines (id, company_id, goods_receipt_id, purchase_order_line_id, line_number, delivered_quantity, accepted_quantity, rejected_quantity, inspected_by_user_id, inspected_at)
       values ($1, $2, $3, $4, 1, '2.0000', '2.0000', '0.0000', $5, now())`,
      [consGrnLineId, companyId, consGrnId, consPoLineId, storeId],
    );
    expect(
      (
        await store.post("/api/v1/inventory/post-grn", {
          goodsReceiptLineId: consGrnLineId,
          warehouseId,
        })
      ).status,
    ).toBe(201);

    map = await readBalancesMap();
    expect(map.get(boqScopeKey(itemBId, null))).toMatchObject({
      grossDelivered: "3.0000",
      netDelivered: "3.0000",
      pending: "6.0000",
      requestable: "1.0000",
      onSite: "3.0000",
    });

    // Seed 1 posted DPR consumption (0.5000) and 1 unposted DPR row (1.0000) for Item A
    const dprId = randomUUID();
    const dprRevId = randomUUID();
    const ledgerConsId = randomUUID();
    await pool.query(
      `insert into daily_progress_reports (id, company_id, project_id, report_number, report_date, site_engineer_user_id, status)
       values ($1, $2, $3, 'BB-DPR-1', current_date, $4, 'approved')`,
      [dprId, companyId, projectId, engId],
    );
    await pool.query(
      `insert into daily_report_revisions (id, company_id, daily_report_id, revision_number, work_summary, submitted_by_user_id)
       values ($1, $2, $3, 1, 'Installed sprinklers', $4)`,
      [dprRevId, companyId, dprId, engId],
    );
    await pool.query(
      `insert into stock_ledger_entries (id, company_id, entry_number, posting_date, source_type, source_id, source_reference, warehouse_id, location_id, item_id, brand_offering_id, direction, quantity, balance_before, balance_after, posted_by_user_id)
       values ($1, $2, 'SLE-BB-DPR-1', now(), 'site_consumption', $3, 'BB-DPR-1', $4, $5, $6, $7, 'out', '0.5000', '2.0000', '1.5000', $8)`,
      [
        ledgerConsId,
        companyId,
        dprRevId,
        warehouseId,
        siteLocId,
        itemAId,
        brandOfferingAId,
        pmId,
      ],
    );
    await pool.query(
      `insert into daily_report_material_consumption (company_id, daily_report_revision_id, project_id, item_id, brand_offering_id, quantity_consumed, stock_ledger_entry_id, is_reversed, unique_consumption_key) values
       ($1, $2, $3, $4, $5, '0.5000', $6, false, 'bb-cons-posted'),
       ($1, $2, $3, $4, $5, '1.0000', null, false, 'bb-cons-unposted')`,
      [companyId, dprRevId, projectId, itemAId, brandOfferingAId, ledgerConsId],
    );

    // Site return of 1.0000 Item A: unaccepted return does NOT change balance;
    // once storekeeper accepts it, returned=1.0000, netDelivered=1.0000, requestable=3.0000, onSite=0.5000
    const srCreate = await eng.post("/api/v1/inventory/site-returns", {
      idempotencyKey: "bb-sr-1",
      projectId,
      warehouseId,
      reason: "Excess sprinkler heads returned to central store",
      lines: [
        {
          itemId: itemAId,
          brandOfferingId: brandOfferingAId,
          quantity: "1.0000",
        },
      ],
    });
    expect(srCreate.status, JSON.stringify(srCreate.body)).toBe(201);
    const srId = srCreate.body.data.siteReturn.id as string;

    map = await readBalancesMap();
    expect(map.get(boqScopeKey(itemAId, brandOfferingAId))).toMatchObject({
      returned: "0.0000",
      requestable: "2.0000",
      consumed: "0.5000",
      onSite: "1.5000",
    });

    const srAccept = await store.post(
      `/api/v1/inventory/site-returns/${srId}/accept`,
      {},
    );
    expect(srAccept.status, JSON.stringify(srAccept.body)).toBe(200);

    map = await readBalancesMap();
    expect(map.get(boqScopeKey(itemAId, brandOfferingAId))).toMatchObject({
      approved: "10.0000",
      grossDelivered: "2.0000",
      returned: "1.0000",
      netDelivered: "1.0000",
      pending: "6.0000",
      requestable: "3.0000",
      consumed: "0.5000",
      onSite: "0.5000",
    });

    // Newly restored 3.0000 requestable balance can be requested via MIR
    const restoredMir = await pm.post(
      "/api/v1/inventory/material-issue-requests",
      {
        projectId,
        quotationRevisionId: quotationRevId,
        warehouseId,
        requestCategory: "boq_scope",
        lines: [
          {
            quotationLineId: quotationLineAId,
            itemId: itemAId,
            brandOfferingId: brandOfferingAId,
            unitId,
            requestedQty: "3.0000",
          },
        ],
      },
    );
    expect(restoredMir.status, JSON.stringify(restoredMir.body)).toBe(201);
  });

  it("exposes Phase 3 /boq-status and /boq-status/:itemId/history with project scope guard and strict backend commercial field stripping for site_engineer", async () => {
    const eng = await loginAs(app, engEmail);
    const buyer = await loginAs(app, buyerEmail);
    const outsider = await loginAs(app, outsiderEmail);

    // Seed an open BOQ requisition + issued PO for Item A so procurementHistory has Requisition & PO rows
    const reqId = randomUUID();
    const poOpenId = randomUUID();
    const poOpenRevId = randomUUID();
    await pool.query(
      `insert into procurement_requisitions (id, company_id, project_id, quotation_revision_id, requisition_number, title, request_category, buyer_user_id, purchase_manager_user_id, required_by, delivery_location)
       values ($1, $2, $3, $4, 'BB-REQ-OPEN-A', 'Sprinkler Procurement Req', 'boq_scope', $5, $6, current_date, 'Central Store')`,
      [reqId, companyId, projectId, quotationRevId, buyerId, pmId],
    );
    await pool.query(
      `insert into procurement_requisition_lines (id, company_id, requisition_id, quotation_line_id, line_number, request_category, item_id, brand_offering_id, item_code_snapshot, item_name_snapshot, specification_snapshot, unit_id, unit_symbol_snapshot, quantity, project_allocation_qty, store_replenishment_qty)
       values ($1, $2, $3, $4, 1, 'boq_scope', $5, $6, 'BB-ITM-A', 'Sprinkler Head Branded', 'UL/FM', $7, 'Nos', '2.0000', '2.0000', '0.0000')`,
      [randomUUID(), companyId, reqId, quotationLineAId, itemAId, brandOfferingAId, unitId],
    );
    await pool.query(
      `insert into purchase_orders (id, company_id, project_id, requisition_id, vendor_id, po_number, title, status, payment_terms, delivery_terms, delivery_location, subtotal, tax_amount, grand_total, created_by_user_id)
       values ($1, $2, $3, $4, $5, 'BB-PO-OPEN-A', 'Sprinkler Open PO', 'issued', 'Net 30', 'Store', 'Central Store', '1000.00', '180.00', '1180.00', $6)`,
      [poOpenId, companyId, projectId, reqId, vendorId, buyerId],
    );
    await pool.query(
      `insert into purchase_order_revisions (id, company_id, purchase_order_id, revision_number, status, prepared_by_user_id)
       values ($1, $2, $3, 0, 'issued', $4)`,
      [poOpenRevId, companyId, poOpenId, buyerId],
    );
    await pool.query(
      `insert into purchase_order_lines (id, company_id, purchase_order_id, revision_id, quotation_line_id, line_number, item_id, brand_offering_id, item_code_snapshot, item_name_snapshot, specification_snapshot, brand_offered, unit_id, unit_symbol_snapshot, quantity, project_allocation_qty, store_replenishment_qty, destination_type, unit_rate, tax_percent, tax_amount, line_total)
       values ($1, $2, $3, $4, $5, 1, $6, $7, 'BB-ITM-A', 'Sprinkler Head Branded', 'UL/FM', 'HD Fire', $8, 'Nos', '2.0000', '2.0000', '0.0000', 'warehouse', '500.00', '18.00', '180.00', '1180.00')`,
      [randomUUID(), companyId, poOpenId, poOpenRevId, quotationLineAId, itemAId, brandOfferingAId, unitId],
    );

    // 1. Project scope guard rejects non-member site engineer
    expect((await outsider.get(`/api/v1/projects/${projectId}/boq-status`)).status).toBe(403);
    expect(
      (await outsider.get(`/api/v1/projects/${projectId}/boq-status/${itemAId}/history`)).status,
    ).toBe(403);

    // 2. Site engineer receives BOQ Status summary with canViewCommercial=false
    const statusRes = await eng.get(`/api/v1/projects/${projectId}/boq-status`);
    expect(statusRes.status, JSON.stringify(statusRes.body)).toBe(200);
    expect(statusRes.body.data.canViewCommercial).toBe(false);
    const items = statusRes.body.data.items as Array<Record<string, unknown>>;
    const rowA = items.find((i) => i.itemId === itemAId)!;
    const rowB = items.find((i) => i.itemId === itemBId)!;
    expect(rowA).toMatchObject({
      approved: "10.0000",
      requested: "9.0000",
      inTransit: "0.0000",
      netDelivered: "1.0000",
      consumed: "0.5000",
      onSite: "0.5000",
      onOrder: "2.0000",
      requestable: "0.0000",
      status: "pending_delivery",
    });
    expect(rowB).toMatchObject({
      approved: "10.0000",
      requested: "6.0000",
      netDelivered: "3.0000",
      requestable: "1.0000",
    });

    // 3. Site engineer receives stripped commercial history (vendor/rates completely absent)
    const engHistA = await eng.get(
      `/api/v1/projects/${projectId}/boq-status/${itemAId}/history?brandId=${brandOfferingAId}`,
    );
    expect(engHistA.status, JSON.stringify(engHistA.body)).toBe(200);
    expect(engHistA.body.data.canViewCommercial).toBe(false);
    expect(engHistA.body.data.fulfillmentHistory.length).toBeGreaterThanOrEqual(4);
    const engProcA = engHistA.body.data.procurementHistory as Array<Record<string, unknown>>;
    expect(engProcA.some((e) => e.eventType === "requisition")).toBe(true);
    expect(engProcA.some((e) => e.eventType === "po")).toBe(true);

    const engHistB = await eng.get(
      `/api/v1/projects/${projectId}/boq-status/${itemBId}/history?brandId=none`,
    );
    expect(engHistB.status, JSON.stringify(engHistB.body)).toBe(200);
    const engProcB = engHistB.body.data.procurementHistory as Array<Record<string, unknown>>;
    expect(engProcB.some((e) => e.eventType === "grn")).toBe(true);

    for (const evt of [...engProcA, ...engProcB]) {
      expect(evt.vendorId).toBeUndefined();
      expect(evt.vendorName).toBeUndefined();
      expect(evt.unitRate).toBeUndefined();
      expect(evt.lineTotal).toBeUndefined();
      expect(evt.poTotalValue).toBeUndefined();
      expect(evt.taxAmount).toBeUndefined();
      expect("vendorId" in evt).toBe(false);
      expect("vendorName" in evt).toBe(false);
      expect("unitRate" in evt).toBe(false);
      expect("lineTotal" in evt).toBe(false);
      expect("poTotalValue" in evt).toBe(false);
      expect("taxAmount" in evt).toBe(false);
    }

    // 4. Purchase role with procurement.purchase_order.read receives full commercial fields
    const buyerHistA = await buyer.get(
      `/api/v1/projects/${projectId}/boq-status/${itemAId}/history?brandId=${brandOfferingAId}`,
    );
    expect(buyerHistA.status, JSON.stringify(buyerHistA.body)).toBe(200);
    expect(buyerHistA.body.data.canViewCommercial).toBe(true);
    const buyerPoEvt = (buyerHistA.body.data.procurementHistory as Array<Record<string, unknown>>).find(
      (e) => e.eventType === "po" && e.documentNumber === "BB-PO-OPEN-A",
    );
    expect(buyerPoEvt).toMatchObject({
      vendorId,
      vendorName: "BB Fire Vendor",
      unitRate: "500.00",
      taxAmount: "180.00",
      lineTotal: "1180.00",
      poTotalValue: "1180.00",
    });
  });

  it("handles Phase 4-6 shortage-aware MIRs, Fulfillment Plan highlights, FIFO GRN auto-unlock, fulfilled_direct, cancelMir PO protection, and site_engineer permissions", async () => {
    // Seed Purchase Manager + live site_engineer using exact permissions.ts role arrays
    const pmgrRoleId = randomUUID();
    const realEngRoleId = randomUUID();
    const pmgrId = randomUUID();
    const realEngId = randomUUID();
    const pmgrEmail = "boqbal-pmgr@example.test";
    const realEngEmail = "boqbal-realeng@example.test";
    const pwHash = await hashPassword(PASSWORD);

    await pool.query(
      `insert into roles (id, company_id, code, name, is_system, is_active) values
       ($1, $3, 'purchase_manager', 'Purchase Manager', false, true),
       ($2, $3, 'site_engineer_live', 'Live Site Engineer', false, true)`,
      [pmgrRoleId, realEngRoleId, companyId],
    );
    for (const code of purchaseManagerPermissionCodes) {
      await pool.query(
        "insert into role_permissions (role_id, permission_code) values ($1, $2) on conflict do nothing",
        [pmgrRoleId, code],
      );
    }
    for (const code of siteEngineerPermissionCodes) {
      await pool.query(
        "insert into role_permissions (role_id, permission_code) values ($1, $2) on conflict do nothing",
        [realEngRoleId, code],
      );
    }
    await pool.query(
      `insert into users (id, company_id, name, email, email_normalized, password_hash, status, must_change_password) values
       ($1, $3, 'BB Purchase Mgr', $4, $4, $6, 'active', false),
       ($2, $3, 'BB Live Site Eng', $5, $5, $6, 'active', false)`,
      [pmgrId, realEngId, companyId, pmgrEmail, realEngEmail, pwHash],
    );
    await pool.query(
      `insert into user_role_assignments (company_id, user_id, role_id) values
       ($1, $2, $3), ($1, $4, $5)`,
      [companyId, pmgrId, pmgrRoleId, realEngId, realEngRoleId],
    );

    // Seed dedicated Project 2 + Item C (approved 10, MAIN free 4) + Item D (approved 10, MAIN free 0)
    const cat2Id = randomUUID();
    const itemCId = randomUUID();
    const itemDId = randomUUID();
    await pool.query(
      `insert into item_categories (id, company_id, code, name, name_normalized, created_by_user_id)
       values ($1, $2, 'PIPE-P4', 'Pipes P4', 'pipes p4', $3)`,
      [cat2Id, companyId, adminId],
    );
    await pool.query(
      `insert into items (id, company_id, category_id, code, name, name_normalized, item_type, unit_id, created_by_user_id) values
       ($1, $3, $4, 'BB-ITM-C', 'Pipe P4 Item C', 'pipe p4 item c', 'standard', $5, $6),
       ($2, $3, $4, 'BB-ITM-D', 'Valve P4 Item D', 'valve p4 item d', 'standard', $5, $6)`,
      [itemCId, itemDId, companyId, cat2Id, unitId, adminId],
    );
    await pool.query(
      `insert into stock_balances (company_id, warehouse_id, location_id, item_id, brand_offering_id, quantity_on_hand, quantity_reserved) values
       ($1, $2, $3, $4, null, '4.0000', '0.0000'),
       ($1, $2, $3, $5, null, '0.0000', '0.0000')`,
      [companyId, warehouseId, mainLocId, itemCId, itemDId],
    );

    const cust2 = randomUUID();
    const cont2 = randomUUID();
    const site2 = randomUUID();
    const svc2 = randomUUID();
    const purp2 = randomUUID();
    const sec2 = randomUUID();
    const lead2 = randomUUID();
    const opp2 = randomUUID();
    const dj2 = randomUUID();
    const dr2 = randomUUID();
    const dd2 = randomUUID();
    const br2 = randomUUID();
    const blC = randomUUID();
    const blD = randomUUID();
    const qt2 = randomUUID();
    const qr2 = randomUUID();
    const qlC = randomUUID();
    const qlD = randomUUID();
    const qd2 = randomUUID();
    const proj2 = randomUUID();

    await pool.query(`insert into customers (id, company_id, display_name, display_name_normalized, created_by_user_id) values ($1, $2, 'P4 Client', 'p4 client', $3)`, [cust2, companyId, adminId]);
    await pool.query(`insert into customer_contacts (id, company_id, customer_id, name, phone, phone_normalized, is_primary, created_by_user_id) values ($1, $2, $3, 'P4 Contact', '9898989891', '+919898989891', true, $4)`, [cont2, companyId, cust2, adminId]);
    await pool.query(`insert into sites (id, company_id, customer_id, name, address_line_1, city, country, status, created_by_user_id) values ($1, $2, $3, 'P4 Site', 'Plot 2', 'Vadodara', 'India', 'active', $4)`, [site2, companyId, cust2, adminId]);
    await pool.query(`insert into service_categories (id, company_id, code, name, name_normalized, created_by_user_id) values ($1, $2, 'P4-HYD', 'Hydrant P4', 'hydrant p4', $3)`, [svc2, companyId, adminId]);
    await pool.query(`insert into lead_purposes (id, company_id, code, name, name_normalized, created_by_user_id) values ($1, $2, 'NEW-P4', 'New P4', 'new p4', $3)`, [purp2, companyId, adminId]);
    await pool.query(`insert into market_sectors (id, company_id, code, name, name_normalized, created_by_user_id) values ($1, $2, 'IND-P4', 'Ind P4', 'ind p4', $3)`, [sec2, companyId, adminId]);
    await pool.query(`insert into leads (id, company_id, lead_number, inquiry_name, contact_name, phone, phone_normalized, source, service_category_id, purpose_id, sector_id, owner_user_id, customer_id, primary_contact_id, site_id, stage, qualification_notes, created_by_user_id) values ($1, $2, 'BB-LD-002', 'P4 Lead', 'P4 Contact', '9898989891', '+919898989891', 'Direct', $3, $4, $5, $6, $7, $8, $9, 'design_authorized', 'Auth', $6)`, [lead2, companyId, svc2, purp2, sec2, adminId, cust2, cont2, site2]);
    await pool.query(`insert into opportunities (id, company_id, lead_id, customer_id, primary_contact_id, site_id, title, commercial_state, created_by_user_id) values ($1, $2, $3, $4, $5, $6, 'P4 Opp', 'awarded', $7)`, [opp2, companyId, lead2, cust2, cont2, site2, adminId]);
    await pool.query(`insert into design_jobs (id, company_id, lead_id, opportunity_id, title, status, designer_user_id, design_head_user_id, designer_assigned_at, design_due_at, designer_completed_at, authorization_notes, authorized_by_user_id) values ($1, $2, $3, $4, 'P4 Design', 'customer_approved', $5, $6, now() - interval '2 day', now() + interval '5 day', now() - interval '1 day', 'Auth', $6)`, [dj2, companyId, lead2, opp2, engId, adminId]);
    await pool.query(`insert into design_package_revisions (id, company_id, design_job_id, revision_number, title, change_summary, status, created_by_user_id, submitted_by_user_id, submitted_at) values ($1, $2, $3, 1, 'P4 Design R1', 'Init', 'customer_approved', $4, $4, now() - interval '1 day')`, [dr2, companyId, dj2, engId]);
    await pool.query(`insert into design_customer_decisions (id, company_id, revision_id, decision, evidence_reference, recorded_by_user_id) values ($1, $2, $3, 'approved', 'MAIL-P4', $4)`, [dd2, companyId, dr2, adminId]);
    await pool.query(`insert into boq_revisions (id, company_id, design_job_id, design_revision_id, revision_number, title, change_summary, status, created_by_user_id, submitted_by_user_id, submitted_at) values ($1, $2, $3, $4, 1, 'P4 BOQ R1', 'Init', 'approved', $5, $5, now() - interval '1 day')`, [br2, companyId, dj2, dr2, engId]);
    await pool.query(`insert into boq_lines (id, company_id, boq_revision_id, line_number, sort_order, section, item_id, item_code_snapshot, item_name_snapshot, specification_snapshot, brand, unit_id, unit_symbol_snapshot, quantity) values ($1, $3, $4, 1, 1, 'Piping', $5, 'BB-ITM-C', 'Pipe P4 Item C', 'MS', null, $7, 'Nos', '10.0000'), ($2, $3, $4, 2, 2, 'Valves', $6, 'BB-ITM-D', 'Valve P4 Item D', 'CI', null, $7, 'Nos', '10.0000')`, [blC, blD, companyId, br2, itemCId, itemDId, unitId]);
    await pool.query(`insert into quotations (id, company_id, design_job_id, opportunity_id, quotation_number, created_by_user_id) values ($1, $2, $3, $4, 'BB-QT-002', $5)`, [qt2, companyId, dj2, opp2, adminId]);
    await pool.query(`insert into quotation_revisions (id, company_id, quotation_id, boq_revision_id, revision_number, status, title, customer_name_snapshot, exclusions, delivery_terms, payment_terms, tax_label, subtotal, tax_amount, grand_total, created_by_user_id, submitted_by_user_id, submitted_at, approved_by_user_id, approved_at, issued_by_user_id, issued_at) values ($1, $2, $3, $4, 1, 'accepted', 'P4 Quote R1', 'P4 Client', 'None', '15d', 'Std', 'GST 18%', '10000.00', '1800.00', '11800.00', $5, $5, now() - interval '2 day', $6, now() - interval '2 day', $5, now() - interval '1 day')`, [qr2, companyId, qt2, br2, pmId, adminId]);
    await pool.query(`insert into quotation_lines (id, company_id, quotation_revision_id, boq_line_id, line_number, sort_order, section_snapshot, item_code_snapshot, item_name_snapshot, specification_snapshot, brand_id, brand_name_snapshot, offering_id, unit_symbol_snapshot, quantity, unit_rate, quoted_unit_rate, line_subtotal, line_total) values ($1, $3, $4, $5, 1, 1, 'Piping', 'BB-ITM-C', 'Pipe P4 Item C', 'MS', null, null, null, 'Nos', '10.0000', '500.00', '500.0000', '5000.00', '5000.00'), ($2, $3, $4, $6, 2, 2, 'Valves', 'BB-ITM-D', 'Valve P4 Item D', 'CI', null, null, null, 'Nos', '10.0000', '500.00', '500.0000', '5000.00', '5000.00')`, [qlC, qlD, companyId, qr2, blC, blD]);
    await pool.query(`insert into quotation_customer_decisions (id, company_id, quotation_revision_id, decision, customer_order_reference, evidence_reference, recorded_by_user_id) values ($1, $2, $3, 'accepted', 'PO-P4-1', 'MAIL-P4-1', $4)`, [qd2, companyId, qr2, adminId]);
    await pool.query(`insert into projects (id, company_id, project_number, opportunity_id, customer_id, site_id, title, status, start_date, target_completion_date, start_reason, started_by_user_id) values ($1, $2, 'BB-PRJ-002', $3, $4, $5, 'P4-6 Test Project', 'started', current_date, current_date + interval '30 day', 'Accepted quote', $6)`, [proj2, companyId, opp2, cust2, site2, pmId]);
    await pool.query(`insert into project_design_baselines (company_id, project_id, design_job_id, design_revision_id, design_customer_decision_id, boq_revision_id, customer_evidence_snapshot, created_by_user_id) values ($1, $2, $3, $4, $5, $6, 'MAIL-P4', $7)`, [companyId, proj2, dj2, dr2, dd2, br2, pmId]);
    await pool.query(`insert into project_commercial_baselines (company_id, project_id, quotation_revision_id, quotation_customer_decision_id, customer_evidence_snapshot, original_contract_value, accepted_at, created_by_user_id) values ($1, $2, $3, $4, 'MAIL-P4-1', '11800.00', now() - interval '1 day', $5)`, [companyId, proj2, qr2, qd2, pmId]);
    for (const [uid, role] of [[realEngId, "site_engineer"], [pmgrId, "purchase"], [pmId, "project_manager"]] as const) {
      await pool.query(`insert into project_members (project_id, user_id, company_id, role, assigned_by_user_id) values ($1, $2, $3, $4, $5)`, [proj2, uid, companyId, role, pmId]);
    }

    const realEng = await loginAs(app, realEngEmail);
    const pmgr = await loginAs(app, pmgrEmail);
    const store = await loginAs(app, storeEmail);

    // Phase 6: live site_engineer can create BOQ MIR up to requestable, cannot exceed BOQ, cannot create requisitions
    const mirExceed = await realEng.post("/api/v1/inventory/material-issue-requests", {
      projectId: proj2,
      quotationRevisionId: qr2,
      warehouseId,
      requestCategory: "boq_scope",
      lines: [{ quotationLineId: qlC, itemId: itemCId, brandOfferingId: null, unitId, requestedQty: "11.0000" }],
    });
    expect(mirExceed.status).toBe(409);
    expect(mirExceed.body.error.code).toBe("BOQ_QUANTITY_EXCEEDED");

    const reqBlocked = await realEng.post("/api/v1/procurement/requisitions/from-fulfillment-plan", {
      quotationRevisionId: qr2,
      projectId: proj2,
      lines: [{ quotationLineId: qlC, projectAllocationQty: "4.0000", storeReplenishmentQty: "0.0000", destinationType: "warehouse" }],
    });
    expect(reqBlocked.status).toBe(403);

    // Phase 4: MIR 1 requests 6.0000 (4.0000 available -> ready_for_dispatch, reserved 4.0000)
    const mir1Res = await realEng.post("/api/v1/inventory/material-issue-requests", {
      projectId: proj2,
      quotationRevisionId: qr2,
      warehouseId,
      requestCategory: "boq_scope",
      lines: [{ quotationLineId: qlC, itemId: itemCId, brandOfferingId: null, unitId, requestedQty: "6.0000" }],
    });
    expect(mir1Res.status, JSON.stringify(mir1Res.body)).toBe(201);
    expect(mir1Res.body.data.request.status).toBe("ready_for_dispatch");
    expect(mir1Res.body.data.request.lines[0].reservedQty).toBe("4.0000");
    const mir1Id = mir1Res.body.data.request.id as string;
    const mir1LineId = mir1Res.body.data.request.lines[0].id as string;

    // Phase 4: MIR 2 requests remaining 4.0000 when MAIN free is 0 -> awaiting_stock (reserved 0)
    const mir2Res = await realEng.post("/api/v1/inventory/material-issue-requests", {
      projectId: proj2,
      quotationRevisionId: qr2,
      warehouseId,
      requestCategory: "boq_scope",
      lines: [{ quotationLineId: qlC, itemId: itemCId, brandOfferingId: null, unitId, requestedQty: "4.0000" }],
    });
    expect(mir2Res.status, JSON.stringify(mir2Res.body)).toBe(201);
    expect(mir2Res.body.data.request.status).toBe("awaiting_stock");
    expect(mir2Res.body.data.request.lines[0].reservedQty).toBe("0.0000");
    const mir2Id = mir2Res.body.data.request.id as string;
    const mir2LineId = mir2Res.body.data.request.lines[0].id as string;

    // Fulfillment plan shows "Requested by Site" (awaitingStockMirQty = 6.0000) & keeps shortage visible
    const planRes = await pmgr.get(`/api/v1/procurement/quotations/${qr2}/fulfillment-plan?warehouseId=${warehouseId}`);
    expect(planRes.status, JSON.stringify(planRes.body)).toBe(200);
    const planLineC = (planRes.body.data.plan.lines as Array<Record<string, unknown>>).find(
      (l) => l.itemId === itemCId,
    )!;
    expect(planLineC).toMatchObject({
      awaitingStockMirQty: "6.0000",
      remainingProjectNeed: "6.0000",
      projectShortageQty: "6.0000",
    });

    // Store dispatches 4.0000 of MIR 1 -> transitions to partially_dispatched_awaiting_stock!
    const d1Res = await store.post(`/api/v1/inventory/material-issue-requests/${mir1Id}/dispatch`, {
      lines: [{ mirLineId: mir1LineId, dispatchedQty: "4.0000" }],
    });
    expect(d1Res.status, JSON.stringify(d1Res.body)).toBe(201);
    const listAfterD1 = await store.get(`/api/v1/inventory/material-issue-requests?projectId=${proj2}`);
    const mir1AfterD1 = (listAfterD1.body.data.requests as Array<{ id: string; status: string }>).find((m) => m.id === mir1Id)!;
    expect(mir1AfterD1.status).toBe("partially_dispatched_awaiting_stock");

    // Trying to dispatch unreserved 2.0000 of MIR 1 fails
    expect(
      (
        await store.post(`/api/v1/inventory/material-issue-requests/${mir1Id}/dispatch`, {
          lines: [{ mirLineId: mir1LineId, dispatchedQty: "2.0000" }],
        })
      ).status,
    ).toBe(409);

    // Phase 5: Warehouse PO GRN posts 4.0000 -> FIFO unlocks MIR 1's remaining 2.0000 + MIR 2's 2.0000 -> both ready_for_dispatch!
    const poWhId = randomUUID();
    const poWhRevId = randomUUID();
    const poWhLineId = randomUUID();
    const grnWhId = randomUUID();
    const grnWhLineId = randomUUID();
    await pool.query(`insert into purchase_orders (id, company_id, project_id, vendor_id, po_number, title, status, payment_terms, delivery_terms, delivery_location, created_by_user_id) values ($1, $2, $3, $4, 'BB-PO-WH-P5', 'WH PO P5', 'issued', 'Net 30', 'Store', 'Central Store', $5)`, [poWhId, companyId, proj2, vendorId, buyerId]);
    await pool.query(`insert into purchase_order_revisions (id, company_id, purchase_order_id, revision_number, status, prepared_by_user_id) values ($1, $2, $3, 0, 'issued', $4)`, [poWhRevId, companyId, poWhId, buyerId]);
    await pool.query(`insert into purchase_order_lines (id, company_id, purchase_order_id, revision_id, quotation_line_id, line_number, item_id, brand_offering_id, item_code_snapshot, item_name_snapshot, specification_snapshot, brand_offered, unit_id, unit_symbol_snapshot, quantity, project_allocation_qty, store_replenishment_qty, destination_type, unit_rate, line_total, received_quantity, accepted_quantity) values ($1, $2, $3, $4, $5, 1, $6, null, 'BB-ITM-C', 'Pipe P4 Item C', 'MS', 'Generic', $7, 'Nos', '4.0000', '4.0000', '0.0000', 'warehouse', '400.00', '1600.00', '4.0000', '4.0000')`, [poWhLineId, companyId, poWhId, poWhRevId, qlC, itemCId, unitId]);
    await pool.query(`insert into goods_receipts (id, company_id, purchase_order_id, grn_number, vendor_challan_number, vendor_challan_date, received_by_user_id, status, delivery_location) values ($1, $2, $3, 'BB-GRN-WH-P5', 'CH-P5-1', current_date, $4, 'accepted', 'Central Store')`, [grnWhId, companyId, poWhId, storeId]);
    await pool.query(`insert into goods_receipt_lines (id, company_id, goods_receipt_id, purchase_order_line_id, line_number, delivered_quantity, accepted_quantity, rejected_quantity, inspected_by_user_id, inspected_at) values ($1, $2, $3, $4, 1, '4.0000', '4.0000', '0.0000', $5, now())`, [grnWhLineId, companyId, grnWhId, poWhLineId, storeId]);

    const postWhRes = await store.post("/api/v1/inventory/post-grn", { goodsReceiptLineId: grnWhLineId, warehouseId });
    expect(postWhRes.status, JSON.stringify(postWhRes.body)).toBe(201);

    const listAfterWhGrn = await store.get(`/api/v1/inventory/material-issue-requests?projectId=${proj2}`);
    const mirMap = new Map(
      (listAfterWhGrn.body.data.requests as Array<{ id: string; status: string; lines: Array<{ reservedQty: string }> }>).map(
        (m) => [m.id, m],
      ),
    );
    expect(mirMap.get(mir1Id)?.status).toBe("ready_for_dispatch");
    expect(mirMap.get(mir1Id)?.lines[0]?.reservedQty).toBe("6.0000");
    expect(mirMap.get(mir2Id)?.status).toBe("ready_for_dispatch");
    expect(mirMap.get(mir2Id)?.lines[0]?.reservedQty).toBe("2.0000");

    // Dispatch remaining 2.0000 of MIR 1 -> dispatched; dispatch 2.0000 of MIR 2 -> partially_dispatched_awaiting_stock
    expect(
      (await store.post(`/api/v1/inventory/material-issue-requests/${mir1Id}/dispatch`, { lines: [{ mirLineId: mir1LineId, dispatchedQty: "2.0000" }] })).status,
    ).toBe(201);
    expect(
      (await store.post(`/api/v1/inventory/material-issue-requests/${mir2Id}/dispatch`, { lines: [{ mirLineId: mir2LineId, dispatchedQty: "2.0000" }] })).status,
    ).toBe(201);

    // Phase 5: Direct-to-site PO GRN posts remaining 2.0000 -> fulfills MIR 2 directly ('fulfilled_direct')!
    const poDirId = randomUUID();
    const poDirRevId = randomUUID();
    const poDirLineId = randomUUID();
    const grnDirId = randomUUID();
    const grnDirLineId = randomUUID();
    await pool.query(`insert into purchase_orders (id, company_id, project_id, vendor_id, po_number, title, status, payment_terms, delivery_terms, delivery_location, created_by_user_id) values ($1, $2, $3, $4, 'BB-PO-DIR-P5', 'Direct PO P5', 'issued', 'Net 30', 'Site', 'Site 2', $5)`, [poDirId, companyId, proj2, vendorId, buyerId]);
    await pool.query(`insert into purchase_order_revisions (id, company_id, purchase_order_id, revision_number, status, prepared_by_user_id) values ($1, $2, $3, 0, 'issued', $4)`, [poDirRevId, companyId, poDirId, buyerId]);
    await pool.query(`insert into purchase_order_lines (id, company_id, purchase_order_id, revision_id, quotation_line_id, line_number, item_id, brand_offering_id, item_code_snapshot, item_name_snapshot, specification_snapshot, brand_offered, unit_id, unit_symbol_snapshot, quantity, project_allocation_qty, store_replenishment_qty, destination_type, unit_rate, line_total, received_quantity, accepted_quantity) values ($1, $2, $3, $4, $5, 1, $6, null, 'BB-ITM-C', 'Pipe P4 Item C', 'MS', 'Generic', $7, 'Nos', '2.0000', '2.0000', '0.0000', 'direct_to_site', '400.00', '800.00', '2.0000', '2.0000')`, [poDirLineId, companyId, poDirId, poDirRevId, qlC, itemCId, unitId]);
    await pool.query(`insert into goods_receipts (id, company_id, purchase_order_id, grn_number, vendor_challan_number, vendor_challan_date, received_by_user_id, status, delivery_location) values ($1, $2, $3, 'BB-GRN-DIR-P5', 'CH-P5-2', current_date, $4, 'accepted', 'Site 2')`, [grnDirId, companyId, poDirId, storeId]);
    await pool.query(`insert into goods_receipt_lines (id, company_id, goods_receipt_id, purchase_order_line_id, line_number, delivered_quantity, accepted_quantity, rejected_quantity, inspected_by_user_id, inspected_at) values ($1, $2, $3, $4, 1, '2.0000', '2.0000', '0.0000', $5, now())`, [grnDirLineId, companyId, grnDirId, poDirLineId, storeId]);

    expect(
      (await store.post("/api/v1/inventory/post-grn", { goodsReceiptLineId: grnDirLineId, warehouseId })).status,
    ).toBe(201);

    const listAfterDirGrn = await store.get(`/api/v1/inventory/material-issue-requests?projectId=${proj2}`);
    const mir2AfterDir = (listAfterDirGrn.body.data.requests as Array<{ id: string; status: string; lines: Array<{ directFulfilledQty: string }> }>).find((m) => m.id === mir2Id)!;
    expect(mir2AfterDir.status).toBe("fulfilled_direct");
    expect(mir2AfterDir.lines[0]?.directFulfilledQty).toBe("2.0000");

    // Store cannot dispatch a fulfilled_direct MIR again
    expect(
      (await store.post(`/api/v1/inventory/material-issue-requests/${mir2Id}/dispatch`, { lines: [{ mirLineId: mir2LineId, dispatchedQty: "1.0000" }] })).status,
    ).toBe(409);

    // Zero double counting on BOQ balances for Item C: 8 in transit/dispatched (MIR1 6 + MIR2 2) + 2 delivered direct = 10 pending+delivered, 0 requestable!
    const statusProj2 = await realEng.get(`/api/v1/projects/${proj2}/boq-status`);
    const itemCRow = (statusProj2.body.data.items as Array<Record<string, unknown>>).find((i) => i.itemId === itemCId)!;
    expect(itemCRow).toMatchObject({
      approved: "10.0000",
      requested: "0.0000",
      inTransit: "8.0000",
      netDelivered: "2.0000",
      requestable: "0.0000",
    });

    // Phase 5: Safe cancelMir on Item D with active linked PO
    const mirDRes = await realEng.post("/api/v1/inventory/material-issue-requests", {
      projectId: proj2,
      quotationRevisionId: qr2,
      warehouseId,
      requestCategory: "boq_scope",
      lines: [{ quotationLineId: qlD, itemId: itemDId, brandOfferingId: null, unitId, requestedQty: "5.0000" }],
    });
    expect(mirDRes.status).toBe(201);
    const mirDId = mirDRes.body.data.request.id as string;

    const poDId = randomUUID();
    const poDRevId = randomUUID();
    const poDLineId = randomUUID();
    await pool.query(`insert into purchase_orders (id, company_id, project_id, vendor_id, po_number, title, status, payment_terms, delivery_terms, delivery_location, created_by_user_id) values ($1, $2, $3, $4, 'BB-PO-D-CANCEL', 'Open PO D', 'issued', 'Net 30', 'Store', 'Central Store', $5)`, [poDId, companyId, proj2, vendorId, buyerId]);
    await pool.query(`insert into purchase_order_revisions (id, company_id, purchase_order_id, revision_number, status, prepared_by_user_id) values ($1, $2, $3, 0, 'issued', $4)`, [poDRevId, companyId, poDId, buyerId]);
    await pool.query(`insert into purchase_order_lines (id, company_id, purchase_order_id, revision_id, quotation_line_id, line_number, item_id, brand_offering_id, item_code_snapshot, item_name_snapshot, specification_snapshot, brand_offered, unit_id, unit_symbol_snapshot, quantity, project_allocation_qty, store_replenishment_qty, destination_type, unit_rate, line_total) values ($1, $2, $3, $4, $5, 1, $6, null, 'BB-ITM-D', 'Valve P4 Item D', 'CI', 'Generic', $7, 'Nos', '5.0000', '5.0000', '0.0000', 'warehouse', '400.00', '2000.00')`, [poDLineId, companyId, poDId, poDRevId, qlD, itemDId, unitId]);

    // Site engineer blocked with 409 MIR_LINKED_TO_ACTIVE_PO
    const engCancelBlocked = await realEng.post(`/api/v1/inventory/material-issue-requests/${mirDId}/cancel`, {
      reason: "No longer needed on site",
    });
    expect(engCancelBlocked.status).toBe(409);
    expect(engCancelBlocked.body.error.code).toBe("MIR_LINKED_TO_ACTIVE_PO");

    // Purchase manager without resolutionAction gets 409 MIR_PO_RESOLUTION_REQUIRED
    const pmgrMissingAction = await pmgr.post(`/api/v1/inventory/material-issue-requests/${mirDId}/cancel`, {
      reason: "Cancelling linked MIR",
    });
    expect(pmgrMissingAction.status).toBe(409);
    expect(pmgrMissingAction.body.error.code).toBe("MIR_PO_RESOLUTION_REQUIRED");

    // Purchase manager reallocates PO to Store Replenishment and cancels MIR
    const pmgrCancelOk = await pmgr.post(`/api/v1/inventory/material-issue-requests/${mirDId}/cancel`, {
      reason: "Reallocating open PO to store stock",
      resolutionAction: "reallocate_to_store",
    });
    expect(pmgrCancelOk.status, JSON.stringify(pmgrCancelOk.body)).toBe(200);
    expect(pmgrCancelOk.body.data.request.status).toBe("cancelled");

    const poLineAfter = await pool.query<{ project_allocation_qty: string; store_replenishment_qty: string }>(
      "select project_allocation_qty, store_replenishment_qty from purchase_order_lines where id = $1",
      [poDLineId],
    );
    expect(poLineAfter.rows[0]).toMatchObject({
      project_allocation_qty: "0.0000",
      store_replenishment_qty: "5.0000",
    });
  });

  it("Session 1: removes consumablesBudget, enforces non-admin rupee redaction on MIRs & Variations, routes out-of-stock consumable MIRs via awaiting_stock -> Requisition -> GRN FIFO unlock", async () => {
    const admin = await loginAs(app, adminEmail);
    const pm = await loginAs(app, pmEmail);
    const store = await loginAs(app, storeEmail);
    const buyer = await loginAs(app, buyerEmail);
    const pmgr = await loginAs(app, "boqbal-pmgr@example.test");
    const realEng = await loginAs(app, "boqbal-realeng@example.test");
    const realEngRow = await pool.query<{ id: string }>(
      "select id from users where company_id = $1 and email_normalized = 'boqbal-realeng@example.test' limit 1",
      [companyId],
    );
    await pool.query(
      "insert into project_members (project_id, user_id, company_id, role, assigned_by_user_id) values ($1, $2, $3, 'site_engineer', $4) on conflict do nothing",
      [projectId, realEngRow.rows[0]!.id, companyId, pmId],
    );

    // 1. Deleted /consumables-budget endpoint returns 404; /consumable-catalog works without rupee fields
    const oldBudgetRes = await pm.get(`/api/v1/inventory/consumables-budget?projectId=${projectId}`);
    expect(oldBudgetRes.status).toBe(404);

    const catalogRes = await realEng.get("/api/v1/inventory/consumable-catalog");
    expect(catalogRes.status).toBe(200);
    expect(catalogRes.body.data.consumablesBudgetSummary).toBeUndefined();
    expect(Array.isArray(catalogRes.body.data.catalogItems)).toBe(true);

    // Seed a consumable item with ZERO stock in warehouse
    const consCatId = randomUUID();
    const consItemId = randomUUID();
    await pool.query(
      "insert into item_categories (id, company_id, code, name, name_normalized, created_by_user_id) values ($1, $2, 'CONS-S1', 'Consumables S1', 'consumables s1', $3)",
      [consCatId, companyId, adminId],
    );
    await pool.query(
      "insert into items (id, company_id, category_id, code, name, name_normalized, specification, unit_id, item_type, created_by_user_id) values ($1, $2, $3, 'BB-CONS-TAPE', 'PTFE Seal Tape', 'ptfe seal tape', '12mm PTFE roll', $4, 'consumable', $5)",
      [consItemId, companyId, consCatId, unitId, adminId],
    );

    // 2. Site engineer requests out-of-stock consumable (starts pending_approval, zero rupee fields returned)
    const consMirCreate = await realEng.post("/api/v1/inventory/material-issue-requests", {
      projectId,
      warehouseId,
      requestCategory: "site_consumable",
      reason: "Seal riser threaded joints in pump room",
      lines: [
        {
          itemId: consItemId,
          brandOfferingId: null,
          unitId,
          requestedQty: "6.0000",
        },
      ],
    });
    expect(consMirCreate.status, JSON.stringify(consMirCreate.body)).toBe(201);
    expect(consMirCreate.body.data.request.status).toBe("pending_approval");
    expect(consMirCreate.body.data.request.consumablesBudgetSummary).toBeUndefined();
    const consMirId = consMirCreate.body.data.request.id as string;

    // Peer approval by PM checks zero warehouse stock -> routes to awaiting_stock
    const pmApproveZero = await pm.post(`/api/v1/inventory/material-issue-requests/${consMirId}/approve`, {
      decision: "approved",
      notes: "Needed for pump room commissioning",
    });
    expect(pmApproveZero.status, JSON.stringify(pmApproveZero.body)).toBe(200);
    expect(pmApproveZero.body.data.request.status).toBe("awaiting_stock");
    expect(pmApproveZero.body.data.request.consumablesBudgetSummary).toBeUndefined();

    // 3. Purchase lists waiting consumable shortages (zero rupee fields) and converts once to site_consumable requisition
    const shortageListRes = await pmgr.get("/api/v1/inventory/site-consumable-shortages");
    expect(shortageListRes.status).toBe(200);
    const waitingEntry = (shortageListRes.body.data.shortages as Array<Record<string, unknown>>).find(
      (s) => s.mirId === consMirId,
    ) as { mirId: string; status: string; lines: Array<Record<string, unknown>> } | undefined;
    expect(waitingEntry).toBeDefined();
    expect(waitingEntry?.status).toBe("awaiting_stock");
    expect(waitingEntry?.lines[0]).toMatchObject({
      itemId: consItemId,
      shortfallQty: "6.0000",
      alreadyRequisitionedQty: "0.0000",
      netShortfallToOrder: "6.0000",
    });
    expect("unitRate" in (waitingEntry?.lines[0] ?? {})).toBe(false);

    const convertRes = await buyer.post("/api/v1/procurement/requisitions/from-consumable-mir", {
      mirId: consMirId,
    });
    expect(convertRes.status, JSON.stringify(convertRes.body)).toBe(201);
    const reqId = convertRes.body.data.requisitionId as string;

    // Duplicate conversion is blocked with 409
    const dupConvertRes = await buyer.post("/api/v1/procurement/requisitions/from-consumable-mir", {
      mirId: consMirId,
    });
    expect(dupConvertRes.status).toBe(409);

    // 4. Create site_consumable PO + GRN and post GRN -> FIFO unlocks awaiting_stock consumable MIR to ready_for_dispatch
    const reqLineRes = await pool.query<{ id: string }>(
      "select id from procurement_requisition_lines where requisition_id = $1 limit 1",
      [reqId],
    );
    const consPoId = randomUUID();
    const consPoRevId = randomUUID();
    const consPoLineId = randomUUID();
    const consGrnId = randomUUID();
    const consGrnLineId = randomUUID();
    await pool.query(
      "insert into purchase_orders (id, company_id, project_id, vendor_id, requisition_id, po_number, title, status, payment_terms, delivery_terms, delivery_location, created_by_user_id) values ($1, $2, $3, $4, $5, 'BB-PO-CONS-01', 'Consumable PO', 'issued', 'Net 30', 'Store', 'Central Store', $6)",
      [consPoId, companyId, projectId, vendorId, reqId, buyerId],
    );
    await pool.query(
      "insert into purchase_order_revisions (id, company_id, purchase_order_id, revision_number, status, prepared_by_user_id) values ($1, $2, $3, 0, 'issued', $4)",
      [consPoRevId, companyId, consPoId, buyerId],
    );
    await pool.query(
      "insert into purchase_order_lines (id, company_id, purchase_order_id, revision_id, line_number, item_id, brand_offering_id, item_code_snapshot, item_name_snapshot, specification_snapshot, brand_offered, unit_id, unit_symbol_snapshot, quantity, project_allocation_qty, store_replenishment_qty, destination_type, unit_rate, line_total, requisition_line_id) values ($1, $2, $3, $4, 1, $5, null, 'BB-CONS-TAPE', 'PTFE Seal Tape', '12mm PTFE roll', 'Generic', $6, 'Nos', '6.0000', '6.0000', '0.0000', 'warehouse', '45.00', '270.00', $7)",
      [consPoLineId, companyId, consPoId, consPoRevId, consItemId, unitId, reqLineRes.rows[0]!.id],
    );
    await pool.query(
      "insert into goods_receipts (id, company_id, purchase_order_id, grn_number, vendor_challan_number, vendor_challan_date, received_by_user_id, status, delivery_location) values ($1, $2, $3, 'BB-GRN-CONS-01', 'CH-CONS-1', current_date, $4, 'accepted', 'Central Store')",
      [consGrnId, companyId, consPoId, storeId],
    );
    await pool.query(
      "insert into goods_receipt_lines (id, company_id, goods_receipt_id, purchase_order_line_id, line_number, delivered_quantity, accepted_quantity, rejected_quantity, inspected_by_user_id, inspected_at) values ($1, $2, $3, $4, 1, '6.0000', '6.0000', '0.0000', $5, now())",
      [consGrnLineId, companyId, consGrnId, consPoLineId, storeId],
    );

    const postConsGrn = await store.post("/api/v1/inventory/post-grn", {
      goodsReceiptLineId: consGrnLineId,
      warehouseId,
    });
    expect(postConsGrn.status, JSON.stringify(postConsGrn.body)).toBe(201);

    const unlockedConsMir = await pm.get(`/api/v1/inventory/material-issue-requests?projectId=${projectId}`);
    const mirAfterConsGrn = (unlockedConsMir.body.data.requests as Array<{ id: string; status: string }>).find(
      (m) => m.id === consMirId,
    )!;
    expect(mirAfterConsGrn.status).toBe("ready_for_dispatch");

    // 5. Variations API strips costImpactAmount for PM and Site Engineer while returning it to system_admin
    const seCreateVar = await realEng.post(`/api/v1/execution/projects/${projectId}/variations`, {
      title: "Additional drain valve assembly",
      description: "Added drain cock assembly on 3rd floor riser.",
      reasonCategory: "site_condition",
      scopeDeltaSummary: "+2 drain assemblies",
      costImpactAmount: 15000,
      scheduleImpactDays: 1,
      idempotencyKey: "var-redact-se-1",
    });
    expect(seCreateVar.status, JSON.stringify(seCreateVar.body)).toBe(201);
    expect("costImpactAmount" in seCreateVar.body.data.variation).toBe(false);

    const adminCreateVar = await admin.post(`/api/v1/execution/projects/${projectId}/variations`, {
      title: "Admin commercial pump room upgrade",
      description: "Admin-entered commercial variation.",
      reasonCategory: "customer_request",
      scopeDeltaSummary: "+1 jockey starter panel",
      costImpactAmount: 42500,
      scheduleImpactDays: 2,
      idempotencyKey: "var-redact-admin-1",
    });
    expect(adminCreateVar.status, JSON.stringify(adminCreateVar.body)).toBe(201);
    expect(adminCreateVar.body.data.variation.costImpactAmount).toBe("42500.00");

    const pmVars = await pm.get(`/api/v1/execution/projects/${projectId}/variations`);
    expect(pmVars.status).toBe(200);
    for (const v of pmVars.body.data.variations as Array<Record<string, unknown>>) {
      expect("costImpactAmount" in v).toBe(false);
    }

    const seVars = await realEng.get(`/api/v1/execution/projects/${projectId}/variations`);
    expect(seVars.status).toBe(200);
    for (const v of seVars.body.data.variations as Array<Record<string, unknown>>) {
      expect("costImpactAmount" in v).toBe(false);
    }

    const adminVars = await admin.get(`/api/v1/execution/projects/${projectId}/variations`);
    expect(adminVars.status).toBe(200);
    const adminPriced = (adminVars.body.data.variations as Array<{ id: string; costImpactAmount?: string }>).find(
      (v) => v.id === adminCreateVar.body.data.variation.id,
    );
    expect(adminPriced?.costImpactAmount).toBe("42500.00");
  });

  it("Unified Discrepancy Resolution: enforces guards, separates picking_error vs DAMAGED bin, and issues shortage-aware replacement MIRs", async () => {
    const pm = await loginAs(app, pmEmail);
    const store = await loginAs(app, storeEmail);
    const realEng = await loginAs(app, "boqbal-realeng@example.test");
    const pmgr = await loginAs(app, "boqbal-pmgr@example.test");

    // Seed dedicated clean Item E (approved 10, MAIN stock 10) for deterministic balance checks
    const catEId = randomUUID();
    const itemEId = randomUUID();
    const blEId = randomUUID();
    const qlEId = randomUUID();
    const dprRevRes = await pool.query<{ id: string }>(
      "select boq_revision_id as id from project_design_baselines where project_id = $1 limit 1",
      [projectId],
    );
    const qRevId = quotationRevId;
    await pool.query(
      "insert into item_categories (id, company_id, code, name, name_normalized, created_by_user_id) values ($1, $2, 'DISC-U1', 'Discrepancy Unified', 'discrepancy unified', $3)",
      [catEId, companyId, adminId],
    );
    await pool.query(
      "insert into items (id, company_id, category_id, code, name, name_normalized, specification, unit_id, item_type, created_by_user_id) values ($1, $2, $3, 'BB-DISC-E', 'Unified Flow Nozzle', 'unified flow nozzle', 'SS Nozzle', $4, 'standard', $5)",
      [itemEId, companyId, catEId, unitId, adminId],
    );
    await pool.query(
      "insert into stock_balances (company_id, warehouse_id, location_id, item_id, brand_offering_id, quantity_on_hand, quantity_reserved) values ($1, $2, $3, $4, null, '10.0000', '0.0000')",
      [companyId, warehouseId, mainLocId, itemEId],
    );
    await pool.query(
      "insert into boq_lines (id, company_id, boq_revision_id, line_number, sort_order, section, item_id, item_code_snapshot, item_name_snapshot, specification_snapshot, brand, unit_id, unit_symbol_snapshot, quantity) values ($1, $2, $3, 99, 99, 'Nozzles', $4, 'BB-DISC-E', 'Unified Flow Nozzle', 'SS Nozzle', null, $5, 'Nos', '10.0000')",
      [blEId, companyId, dprRevRes.rows[0]!.id, itemEId, unitId],
    );
    await pool.query(
      "insert into quotation_lines (id, company_id, quotation_revision_id, boq_line_id, line_number, sort_order, section_snapshot, item_code_snapshot, item_name_snapshot, specification_snapshot, brand_id, brand_name_snapshot, offering_id, unit_symbol_snapshot, quantity, unit_rate, quoted_unit_rate, line_subtotal, line_total) values ($1, $2, $3, $4, 99, 99, 'Nozzles', 'BB-DISC-E', 'Unified Flow Nozzle', 'SS Nozzle', null, null, null, 'Nos', '10.0000', '200.00', '200.0000', '2000.00', '2000.00')",
      [qlEId, companyId, qRevId, blEId],
    );

    const readMainOnHand = async (targetItemId: string) => {
      const r = await pool.query<{ qoh: string }>(
        "select quantity_on_hand as qoh from stock_balances where company_id = $1 and warehouse_id = $2 and location_id = $3 and item_id = $4 and brand_offering_id is null",
        [companyId, warehouseId, mainLocId, targetItemId],
      );
      return r.rows[0]?.qoh ?? "0.0000";
    };
    const readDamagedOnHand = async (targetItemId: string) => {
      const r = await pool.query<{ qoh: string }>(
        "select sb.quantity_on_hand as qoh from stock_balances sb inner join stock_locations sl on sl.id = sb.location_id where sb.company_id = $1 and sb.warehouse_id = $2 and sl.location_type = 'damaged' and sb.item_id = $3 and sb.brand_offering_id is null",
        [companyId, warehouseId, targetItemId],
      );
      return r.rows[0]?.qoh ?? "0.0000";
    };

    const createDispatchAndPodDiscrepancy = async (qty: string, goodQty: string, dmgQty: string) => {
      const mirRes = await pm.post("/api/v1/inventory/material-issue-requests", {
        projectId,
        quotationRevisionId: qRevId,
        warehouseId,
        requestCategory: "boq_scope",
        lines: [{ quotationLineId: qlEId, itemId: itemEId, brandOfferingId: null, unitId, requestedQty: qty }],
      });
      expect(mirRes.status, JSON.stringify(mirRes.body)).toBe(201);
      const disp = await store.post(
        `/api/v1/inventory/material-issue-requests/${mirRes.body.data.request.id}/dispatch`,
        { lines: [{ mirLineId: mirRes.body.data.request.lines[0].id, dispatchedQty: qty }] },
      );
      expect(disp.status, JSON.stringify(disp.body)).toBe(201);
      const dcIdCreated = disp.body.data.challan.id as string;
      const dcLineIdCreated = disp.body.data.challan.lines[0].id as string;
      const pod = await realEng.agent
        .post(`/api/v1/inventory/delivery-challans/${dcIdCreated}/verify-pod`)
        .set("Origin", ORIGIN)
        .set("X-CSRF-Token", realEng.csrf)
        .attach("photo", Buffer.from("%PDF-1.4 pod"), { filename: "pod.pdf", contentType: "application/pdf" })
        .field("idempotencyKey", `disc-${randomUUID()}`)
        .field("rowVersion", String(disp.body.data.challan.rowVersion))
        .field("lines", JSON.stringify([{ dcLineId: dcLineIdCreated, verifiedReceivedQty: goodQty, damagedOrShortQty: dmgQty }]));
      expect(pod.status, JSON.stringify(pod.body)).toBe(200);
      return { dcId: dcIdCreated, rowVersion: pod.body.data.challan.rowVersion as number, status: pod.body.data.challan.status as string };
    };

    // 1. Clean POD -> status verified -> resolving verified DC fails with 409
    const cleanDc = await createDispatchAndPodDiscrepancy("2.0000", "2.0000", "0.0000");
    expect(cleanDc.status).toBe("verified");
    const resolveVerified = await pmgr.post(`/api/v1/inventory/delivery-challans/${cleanDc.dcId}/resolve-discrepancy`, {
      resolutionType: "write_off",
      resolutionNotes: "Should fail on verified DC",
    });
    expect(resolveVerified.status).toBe(409);

    // 2. Partial POD -> site_engineer gets 403 -> pm resolves picking_error -> MAIN restocked & resolutionType='picking_error'
    const dcPick = await createDispatchAndPodDiscrepancy("3.0000", "1.0000", "2.0000");
    expect(dcPick.status).toBe("discrepancy_pending");
    expect(await readMainOnHand(itemEId)).toBe("5.0000"); // 10 - 2 - 3 = 5

    const engForbidden = await realEng.post(`/api/v1/inventory/delivery-challans/${dcPick.dcId}/resolve-discrepancy`, {
      resolutionType: "picking_error",
      resolutionNotes: "SE blocked",
    });
    expect(engForbidden.status).toBe(403);

    const pickRes = await pm.post(`/api/v1/inventory/delivery-challans/${dcPick.dcId}/resolve-discrepancy`, {
      rowVersion: dcPick.rowVersion,
      resolutionType: "picking_error",
      resolutionNotes: "Store forgot to load 2 nozzles",
    });
    expect(pickRes.status, JSON.stringify(pickRes.body)).toBe(200);
    expect(pickRes.body.data.challan.status).toBe("resolved");
    expect(pickRes.body.data.challan.resolutionType).toBe("picking_error");
    expect(await readMainOnHand(itemEId)).toBe("7.0000");

    // Already resolved DC cannot be resolved again (409)
    const doubleResolve = await pm.post(`/api/v1/inventory/delivery-challans/${dcPick.dcId}/resolve-discrepancy`, {
      resolutionType: "write_off",
      resolutionNotes: "Double resolve guard",
    });
    expect(doubleResolve.status).toBe(409);

    // 3. return_damaged_to_store -> moves broken goods to DAMAGED bin, MAIN stays untouched
    const dcDmg = await createDispatchAndPodDiscrepancy("3.0000", "1.0000", "2.0000");
    expect(await readMainOnHand(itemEId)).toBe("4.0000");
    const dmgRes = await pm.post(`/api/v1/inventory/delivery-challans/${dcDmg.dcId}/resolve-discrepancy`, {
      resolutionType: "return_damaged_to_store",
      resolutionNotes: "Broken nozzles returned to Store DAMAGED bin",
    });
    expect(dmgRes.status, JSON.stringify(dmgRes.body)).toBe(200);
    expect(dmgRes.body.data.challan.resolutionType).toBe("return_damaged_to_store");
    expect(await readMainOnHand(itemEId)).toBe("4.0000"); // MAIN unchanged!
    expect(await readDamagedOnHand(itemEId)).toBe("2.0000");

    // 4. replacement_dc with stock in MAIN (4.0000 free >= 2.0000) -> ready_for_dispatch MIR, NO BOQ_QUANTITY_EXCEEDED
    const dcRepStock = await createDispatchAndPodDiscrepancy("4.0000", "2.0000", "2.0000");
    expect(await readMainOnHand(itemEId)).toBe("0.0000");
    // Replenish 2.0000 to MAIN before replacement_dc
    await pool.query(
      "update stock_balances set quantity_on_hand = '2.0000', updated_at = now() where company_id = $1 and warehouse_id = $2 and location_id = $3 and item_id = $4",
      [companyId, warehouseId, mainLocId, itemEId],
    );
    const repStockRes = await pm.post(`/api/v1/inventory/delivery-challans/${dcRepStock.dcId}/resolve-discrepancy`, {
      resolutionType: "replacement_dc",
      resolutionNotes: "Resend 2 replacement nozzles from MAIN",
    });
    expect(repStockRes.status, JSON.stringify(repStockRes.body)).toBe(200);
    expect(repStockRes.body.data.replacementMir).toMatchObject({
      status: "ready_for_dispatch",
      requestCategory: "boq_scope",
    });
    expect(repStockRes.body.data.replacementDc).toBeNull();

    // 5. replacement_dc on site_consumable via /discrepancies/:id/resolve when MAIN stock is 0 -> awaiting_stock MIR in Purchase shortage queue!
    const consItem2 = randomUUID();
    await pool.query(
      "insert into items (id, company_id, category_id, code, name, name_normalized, specification, unit_id, item_type, created_by_user_id) values ($1, $2, $3, 'BB-DISC-CONS', 'Discrepancy Seal Tape', 'discrepancy seal tape', 'Roll', $4, 'consumable', $5)",
      [consItem2, companyId, catEId, unitId, adminId],
    );
    await pool.query(
      "insert into stock_balances (company_id, warehouse_id, location_id, item_id, brand_offering_id, quantity_on_hand, quantity_reserved) values ($1, $2, $3, $4, null, '2.0000', '0.0000')",
      [companyId, warehouseId, mainLocId, consItem2],
    );
    const cMir = await realEng.post("/api/v1/inventory/material-issue-requests", {
      projectId,
      warehouseId,
      requestCategory: "site_consumable",
      reason: "Consumable discrepancy test",
      lines: [{ itemId: consItem2, unitId, requestedQty: "2.0000" }],
    });
    expect(cMir.status).toBe(201);
    const cApp = await pm.post(`/api/v1/inventory/material-issue-requests/${cMir.body.data.request.id}/approve`, {
      decision: "approved",
    });
    expect(cApp.status).toBe(200);
    const cDisp = await store.post(
      `/api/v1/inventory/material-issue-requests/${cMir.body.data.request.id}/dispatch`,
      { lines: [{ mirLineId: cMir.body.data.request.lines[0].id, dispatchedQty: "2.0000" }] },
    );
    expect(cDisp.status).toBe(201);
    const cPod = await realEng.agent
      .post(`/api/v1/inventory/delivery-challans/${cDisp.body.data.challan.id}/verify-pod`)
      .set("Origin", ORIGIN)
      .set("X-CSRF-Token", realEng.csrf)
      .attach("photo", Buffer.from("%PDF-1.4 pod"), { filename: "pod.pdf", contentType: "application/pdf" })
      .field("idempotencyKey", `disc-cons-${randomUUID()}`)
      .field("rowVersion", String(cDisp.body.data.challan.rowVersion))
      .field("lines", JSON.stringify([{ dcLineId: cDisp.body.data.challan.lines[0].id, verifiedReceivedQty: "1.0000", damagedOrShortQty: "1.0000" }]));
    expect(cPod.status).toBe(200);

    const discList = await pm.get(`/api/v1/inventory/discrepancies?projectId=${projectId}&status=open`);
    expect(discList.status, JSON.stringify(discList.body)).toBe(200);
    const openDisc = (discList.body.data.discrepancies as Array<{ id: string; dcId: string }>).find(
      (d) => d.dcId === cDisp.body.data.challan.id,
    )!;
    expect(openDisc).toBeDefined();

    // Alias route /discrepancies/:id/resolve with zero MAIN stock -> awaiting_stock consumable replacement MIR!
    const repZeroRes = await pm.post(`/api/v1/inventory/discrepancies/${openDisc.id}/resolve`, {
      resolutionType: "replacement_dc",
      resolutionNotes: "Replacement consumable out of stock -> route to Purchase",
    });
    expect(repZeroRes.status, JSON.stringify(repZeroRes.body)).toBe(200);
    expect(repZeroRes.body.data.discrepancy.status).toBe("resolved");
    expect(repZeroRes.body.data.replacementMir).toMatchObject({
      status: "awaiting_stock",
      requestCategory: "site_consumable",
    });

    const shortages = await pmgr.get("/api/v1/inventory/site-consumable-shortages");
    expect(shortages.status).toBe(200);
    const queuedRep = (shortages.body.data.shortages as Array<{ mirId: string }>).find(
      (s) => s.mirId === repZeroRes.body.data.replacementMir.id,
    );
    expect(queuedRep).toBeDefined();
  });
});
