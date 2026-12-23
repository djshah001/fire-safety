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
  storekeeperPermissionCodes,
} from "./core/security/permissions.js";
import { closeDatabase, db, pool } from "./infrastructure/database/db.js";
import {
  boqScopeKey,
  getProjectBoqBalances,
} from "./modules/inventory/boqBalance.service.js";
import { cleanupTestAuditEvents } from "./test-helpers/cleanupAuditEvents.js";

const ORIGIN = "http://localhost:5173";
const PASSWORD = "ClosingPass123!";
const COMPANY_NAME = "Closing Pass Integration Co";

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

describe("Project Materials Closing Pass (Real PostgreSQL)", () => {
  const app = createApp();
  let companyId = "";
  let adminId = "";
  let pmId = "";
  let purMgrId = "";
  let storeId = "";
  let engId = "";

  const adminEmail = "cp-admin@example.test";
  const pmEmail = "cp-pm@example.test";
  const purMgrEmail = "cp-purmgr@example.test";
  const storeEmail = "cp-store@example.test";
  const engEmail = "cp-eng@example.test";

  let unitId = "";
  let brandId = "";
  let brandOfferingId = "";
  let itemAId = "";
  let itemBId = "";
  let itemCId = "";
  let warehouseId = "";
  let mainLocId = "";
  let siteLocId = "";
  let projectId = "";
  let projectCancelId = "";
  let quotationRevId = "";
  let quotationLineAId = "";
  let quotationLineBId = "";
  let varLineItemCId = "";

  async function cleanupCompany(targetCompanyId: string) {
    await cleanupTestAuditEvents(pool, targetCompanyId);
    const statements = [
      "delete from discrepancy_reports where company_id = $1",
      "delete from delivery_challan_lines where dc_id in (select id from delivery_challans where company_id = $1)",
      "delete from delivery_challans where company_id = $1",
      "delete from site_return_lines where company_id = $1",
      "delete from site_returns where company_id = $1",
      "delete from material_issue_request_lines where mir_id in (select id from material_issue_requests where company_id = $1)",
      "delete from material_issue_requests where company_id = $1",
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
      "delete from project_payment_milestones where company_id = $1",
      "delete from project_milestones where company_id = $1",
      "delete from project_variation_lines where company_id = $1",
      "delete from project_variations where company_id = $1",
      "delete from project_handover_documents where company_id = $1",
      "delete from project_handover_records where company_id = $1",
      "delete from quality_test_reports where company_id = $1",
      "delete from project_private_files where company_id = $1",
      "delete from project_commercial_baselines where company_id = $1",
      "delete from project_design_baselines where company_id = $1",
      "delete from project_members where company_id = $1",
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

  async function readBalancesMap(targetProjectId = projectId) {
    const list = await db.transaction(async (tx) =>
      getProjectBoqBalances(tx, companyId, targetProjectId),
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
    const purMgrRoleId = randomUUID();
    const storeRoleId = randomUUID();
    const engRoleId = randomUUID();

    await pool.query(
      `insert into roles (id, company_id, code, name, is_system, is_active) values
       ($1, $6, 'system_admin', 'System Administrator', true, true),
       ($2, $6, 'project_manager', 'Project Manager', true, true),
       ($3, $6, 'purchase_manager', 'Purchase Manager', true, true),
       ($4, $6, 'storekeeper', 'Storekeeper', true, true),
       ($5, $6, 'site_engineer', 'Site Engineer', true, true)`,
      [adminRoleId, pmRoleId, purMgrRoleId, storeRoleId, engRoleId, companyId],
    );

    for (const code of Object.keys(permissionCatalog)) {
      await pool.query(
        "insert into role_permissions (role_id, permission_code) values ($1, $2) on conflict do nothing",
        [adminRoleId, code],
      );
    }
    for (const code of [
      "project.read",
      "project.execution.read",
      "project.variation.create",
      "project.variation.review",
      "project.variation.approve",
      "project.handover.certify",
      "project.closure.exception",
      "inventory.stock.read",
      "inventory.request.create",
      "inventory.pod.verify",
      "inventory.discrepancy.resolve",
      "inventory.site_return.create",
    ]) {
      await pool.query(
        "insert into role_permissions (role_id, permission_code) values ($1, $2) on conflict do nothing",
        [pmRoleId, code],
      );
    }
    for (const code of [
      ...purchaseManagerPermissionCodes,
      "inventory.request.create",
      "procurement.sourcing.read",
      "procurement.requisition.create",
    ]) {
      await pool.query(
        "insert into role_permissions (role_id, permission_code) values ($1, $2) on conflict do nothing",
        [purMgrRoleId, code],
      );
    }
    for (const code of storekeeperPermissionCodes) {
      await pool.query(
        "insert into role_permissions (role_id, permission_code) values ($1, $2) on conflict do nothing",
        [storeRoleId, code],
      );
    }
    for (const code of [
      ...siteEngineerPermissionCodes,
      "project.execution.read",
      "project.variation.create",
      "inventory.site_return.create",
    ]) {
      await pool.query(
        "insert into role_permissions (role_id, permission_code) values ($1, $2) on conflict do nothing",
        [engRoleId, code],
      );
    }

    const passwordHash = await hashPassword(PASSWORD);
    adminId = randomUUID();
    pmId = randomUUID();
    purMgrId = randomUUID();
    storeId = randomUUID();
    engId = randomUUID();

    await pool.query(
      `insert into users (id, company_id, name, email, email_normalized, password_hash, status, must_change_password) values
       ($1, $6, 'CP Admin', $7, $7, $12, 'active', false),
       ($2, $6, 'CP PM', $8, $8, $12, 'active', false),
       ($3, $6, 'CP Purchase Mgr', $9, $9, $12, 'active', false),
       ($4, $6, 'CP Storekeeper', $10, $10, $12, 'active', false),
       ($5, $6, 'CP Site Eng', $11, $11, $12, 'active', false)`,
      [
        adminId,
        pmId,
        purMgrId,
        storeId,
        engId,
        companyId,
        adminEmail,
        pmEmail,
        purMgrEmail,
        storeEmail,
        engEmail,
        passwordHash,
      ],
    );

    await pool.query(
      `insert into user_role_assignments (company_id, user_id, role_id) values
       ($1, $2, $7),
       ($1, $3, $8),
       ($1, $4, $9),
       ($1, $5, $10),
       ($1, $6, $11)`,
      [
        companyId,
        adminId,
        pmId,
        purMgrId,
        storeId,
        engId,
        adminRoleId,
        pmRoleId,
        purMgrRoleId,
        storeRoleId,
        engRoleId,
      ],
    );

    await pool.query(
      `insert into company_commercial_settings (
         company_id, legal_name, trade_name, document_number_prefix, project_start_backdate_limit_days
       ) values ($1, $2, $2, 'CP', 30)`,
      [companyId, COMPANY_NAME],
    );

    const catId = randomUUID();
    const sectorId = randomUUID();
    const scId = randomUUID();
    const lpId = randomUUID();
    const custId = randomUUID();
    const contactId = randomUUID();
    const siteId = randomUUID();
    const leadId = randomUUID();
    const leadCancelId = randomUUID();
    const oppId = randomUUID();
    const oppCancelId = randomUUID();
    unitId = randomUUID();
    brandId = randomUUID();
    brandOfferingId = randomUUID();
    itemAId = randomUUID();
    itemBId = randomUUID();
    itemCId = randomUUID();
    warehouseId = randomUUID();
    mainLocId = randomUUID();
    siteLocId = randomUUID();
    projectId = randomUUID();
    projectCancelId = randomUUID();

    await pool.query(
      `insert into units (id, company_id, code, name, name_normalized, symbol, allow_fractional, created_by_user_id)
       values ($1, $2, 'NOS', 'Numbers', 'numbers', 'Nos', true, $3)`,
      [unitId, companyId, adminId],
    );
    await pool.query(
      `insert into item_categories (id, company_id, code, name, name_normalized, created_by_user_id)
       values ($1, $2, 'HYD', 'Hydrant Systems', 'hydrant systems', $3)`,
      [catId, companyId, adminId],
    );
    await pool.query(
      `insert into market_sectors (id, company_id, code, name, name_normalized, created_by_user_id)
       values ($1, $2, 'IND', 'Industrial', 'industrial', $3)`,
      [sectorId, companyId, adminId],
    );
    await pool.query(
      `insert into service_categories (id, company_id, code, name, name_normalized, created_by_user_id)
       values ($1, $2, 'HYD', 'Hydrant', 'hydrant', $3)`,
      [scId, companyId, adminId],
    );
    await pool.query(
      `insert into lead_purposes (id, company_id, code, name, name_normalized, created_by_user_id)
       values ($1, $2, 'NEW', 'New Project', 'new project', $3)`,
      [lpId, companyId, adminId],
    );
    await pool.query(
      `insert into customers (id, company_id, display_name, display_name_normalized, created_by_user_id)
       values ($1, $2, 'CP Client Ltd', 'cp client ltd', $3)`,
      [custId, companyId, adminId],
    );
    await pool.query(
      `insert into customer_contacts (id, company_id, customer_id, name, phone, phone_normalized, is_primary, created_by_user_id)
       values ($1, $2, $3, 'CP Contact', '9898989892', '+919898989892', true, $4)`,
      [contactId, companyId, custId, adminId],
    );
    await pool.query(
      `insert into sites (id, company_id, customer_id, name, address_line_1, city, state, country, status, created_by_user_id)
       values ($1, $2, $3, 'CP Site Tower', 'Plot 99 GIDC', 'Ahmedabad', 'Gujarat', 'India', 'active', $4)`,
      [siteId, companyId, custId, adminId],
    );
    await pool.query(
      `insert into leads (id, company_id, lead_number, inquiry_name, contact_name, phone, phone_normalized, source, service_category_id, purpose_id, sector_id, owner_user_id, customer_id, primary_contact_id, site_id, stage, qualification_notes, created_by_user_id) values
       ($1, $3, 'CP-L-001', 'CP Hydrant', 'CP Contact', '9898989892', '+919898989892', 'Direct', $4, $5, $6, $7, $8, $9, $10, 'design_authorized', 'Authorized', $7),
       ($2, $3, 'CP-L-002', 'CP Cancel', 'CP Contact', '9898989893', '+919898989893', 'Direct', $4, $5, $6, $7, $8, $9, $10, 'design_authorized', 'Authorized', $7)`,
      [leadId, leadCancelId, companyId, scId, lpId, sectorId, adminId, custId, contactId, siteId],
    );
    await pool.query(
      `insert into opportunities (id, company_id, lead_id, customer_id, primary_contact_id, site_id, title, commercial_state, created_by_user_id) values
       ($1, $3, $4, $6, $7, $8, 'CP Opp', 'awarded', $9),
       ($2, $3, $5, $6, $7, $8, 'CP Cancel Opp', 'awarded', $9)`,
      [oppId, oppCancelId, companyId, leadId, leadCancelId, custId, contactId, siteId, adminId],
    );
    await pool.query(
      `insert into items (id, company_id, category_id, code, name, name_normalized, item_type, unit_id, created_by_user_id) values
       ($1, $4, $5, 'CP-ITM-A', 'Landing Valve 63mm', 'landing valve 63mm', 'standard', $6, $7),
       ($2, $4, $5, 'CP-ITM-B', 'Hydrant Hose Reel', 'hydrant hose reel', 'standard', $6, $7),
       ($3, $4, $5, 'CP-ITM-C', 'Smoke Detector Optical', 'smoke detector optical', 'standard', $6, $7)`,
      [itemAId, itemBId, itemCId, companyId, catId, unitId, adminId],
    );
    await pool.query(
      `insert into brands (id, company_id, code, name, name_normalized, created_by_user_id)
       values ($1, $2, 'HD', 'HD Fire', 'hd fire', $3)`,
      [brandId, companyId, adminId],
    );
    await pool.query(
      `insert into item_brand_offerings (id, company_id, item_id, brand_id, manufacturer_model, is_preferred, created_by_user_id)
       values ($1, $2, $3, $4, 'HD-LV-63', true, $5)`,
      [brandOfferingId, companyId, itemAId, brandId, adminId],
    );

    const designJobId = randomUUID();
    const designRevId = randomUUID();
    const designDecId = randomUUID();
    const boqRevId = randomUUID();
    const boqLineAId = randomUUID();
    const boqLineBId = randomUUID();
    const quotationId = randomUUID();
    quotationRevId = randomUUID();
    const quoteDecId = randomUUID();
    quotationLineAId = randomUUID();
    quotationLineBId = randomUUID();

    await pool.query(
      `insert into design_jobs (id, company_id, lead_id, opportunity_id, title, status, designer_user_id, design_head_user_id, designer_assigned_at, design_due_at, designer_completed_at, authorization_notes, authorized_by_user_id)
       values ($1, $2, $3, $4, 'CP Design', 'customer_approved', $5, $6, now() - interval '2 day', now() + interval '5 day', now() - interval '1 day', 'Auth', $6)`,
      [designJobId, companyId, leadId, oppId, engId, adminId],
    );
    await pool.query(
      `insert into design_package_revisions (id, company_id, design_job_id, revision_number, title, change_summary, status, created_by_user_id, submitted_by_user_id, submitted_at)
       values ($1, $2, $3, 1, 'Design R1', 'Initial', 'customer_approved', $4, $4, now() - interval '1 day')`,
      [designRevId, companyId, designJobId, engId],
    );
    await pool.query(
      `insert into design_customer_decisions (id, company_id, revision_id, decision, evidence_reference, recorded_by_user_id)
       values ($1, $2, $3, 'approved', 'MAIL-CP1', $4)`,
      [designDecId, companyId, designRevId, adminId],
    );
    await pool.query(
      `insert into boq_revisions (id, company_id, design_job_id, design_revision_id, revision_number, title, change_summary, status, created_by_user_id, submitted_by_user_id, submitted_at)
       values ($1, $2, $3, $4, 1, 'BOQ R1', 'Initial BOQ', 'approved', $5, $5, now() - interval '1 day')`,
      [boqRevId, companyId, designJobId, designRevId, engId],
    );
    await pool.query(
      `insert into boq_lines (id, company_id, boq_revision_id, line_number, sort_order, section, item_id, item_code_snapshot, item_name_snapshot, specification_snapshot, brand, unit_id, unit_symbol_snapshot, quantity) values
       ($1, $3, $4, 1, 1, 'Hydrant', $5, 'CP-ITM-A', 'Landing Valve 63mm', 'IS 5290 Type B', 'HD Fire', $7, 'Nos', '10.0000'),
       ($2, $3, $4, 2, 2, 'Hydrant', $6, 'CP-ITM-B', 'Hydrant Hose Reel', 'UL Listed', null, $7, 'Nos', '10.0000')`,
      [boqLineAId, boqLineBId, companyId, boqRevId, itemAId, itemBId, unitId],
    );

    await pool.query(
      `insert into quotations (id, company_id, design_job_id, opportunity_id, quotation_number, created_by_user_id)
       values ($1, $2, $3, $4, 'CP-QT-001', $5)`,
      [quotationId, companyId, designJobId, oppId, adminId],
    );
    await pool.query(
      `insert into quotation_revisions (id, company_id, quotation_id, boq_revision_id, revision_number, status, title, customer_name_snapshot, exclusions, delivery_terms, payment_terms, tax_label, subtotal, tax_amount, grand_total, created_by_user_id, submitted_by_user_id, submitted_at, approved_by_user_id, approved_at, issued_by_user_id, issued_at)
       values ($1, $2, $3, $4, 1, 'accepted', 'Quote R1', 'CP Client Ltd', 'None', '15 days', 'Standard', 'GST 18%', '10000.00', '1800.00', '11800.00', $5, $5, now() - interval '2 day', $6, now() - interval '2 day', $5, now() - interval '1 day')`,
      [quotationRevId, companyId, quotationId, boqRevId, pmId, adminId],
    );
    await pool.query(
      `insert into quotation_lines (id, company_id, quotation_revision_id, boq_line_id, line_number, sort_order, section_snapshot, item_code_snapshot, item_name_snapshot, specification_snapshot, brand_id, brand_name_snapshot, offering_id, unit_symbol_snapshot, quantity, unit_rate, quoted_unit_rate, line_subtotal, line_total) values
       ($1, $3, $4, $5, 1, 1, 'Hydrant', 'CP-ITM-A', 'Landing Valve 63mm', 'IS 5290 Type B', $7, 'HD Fire', $8, 'Nos', '10.0000', '500.00', '500.0000', '5000.00', '5000.00'),
       ($2, $3, $4, $6, 2, 2, 'Hydrant', 'CP-ITM-B', 'Hydrant Hose Reel', 'UL Listed', null, null, null, 'Nos', '10.0000', '500.00', '500.0000', '5000.00', '5000.00')`,
      [
        quotationLineAId,
        quotationLineBId,
        companyId,
        quotationRevId,
        boqLineAId,
        boqLineBId,
        brandId,
        brandOfferingId,
      ],
    );
    await pool.query(
      `insert into quotation_customer_decisions (id, company_id, quotation_revision_id, decision, customer_order_reference, evidence_reference, recorded_by_user_id)
       values ($1, $2, $3, 'accepted', 'PO-CP-1', 'EMAIL-CP-1', $4)`,
      [quoteDecId, companyId, quotationRevId, adminId],
    );

    await pool.query(
      `insert into projects (id, company_id, project_number, opportunity_id, customer_id, site_id, title, status, start_date, target_completion_date, start_reason, started_by_user_id)
       values
       ($1, $3, 'CP-PRJ-001', $4, $6, $7, 'CP Hydrant Tower', 'started', current_date, current_date + interval '30 day', 'Accepted quote start', $8),
       ($2, $3, 'CP-PRJ-002', $5, $6, $7, 'CP Cancel Test Tower', 'started', current_date, current_date + interval '30 day', 'Cancel gate test', $8)`,
      [projectId, projectCancelId, companyId, oppId, oppCancelId, custId, siteId, pmId],
    );
    await pool.query(
      `insert into project_design_baselines (company_id, project_id, design_job_id, design_revision_id, boq_revision_id, design_customer_decision_id, customer_evidence_snapshot, created_by_user_id)
       values ($1, $2, $3, $4, $5, $6, 'MAIL-CP1', $7)`,
      [companyId, projectId, designJobId, designRevId, boqRevId, designDecId, pmId],
    );
    await pool.query(
      `insert into project_commercial_baselines (company_id, project_id, quotation_revision_id, quotation_customer_decision_id, customer_evidence_snapshot, original_contract_value, accepted_at, created_by_user_id)
       values ($1, $2, $3, $4, 'EMAIL-CP-1', '11800.00', now() - interval '1 day', $5)`,
      [companyId, projectId, quotationRevId, quoteDecId, pmId],
    );
    await pool.query(
      `insert into project_members (company_id, project_id, user_id, role, assigned_by_user_id) values
       ($1, $2, $4, 'project_manager', $7),
       ($1, $2, $5, 'site_engineer', $7),
       ($1, $2, $6, 'purchase', $7),
       ($1, $3, $4, 'project_manager', $7),
       ($1, $3, $5, 'site_engineer', $7)`,
      [companyId, projectId, projectCancelId, pmId, engId, purMgrId, adminId],
    );

    await pool.query(
      `insert into warehouses (id, company_id, code, name, warehouse_type, address_line1, city, state, is_active)
       values ($1, $2, 'CP-WH-MAIN', 'CP Central Store', 'central_warehouse', 'GIDC Shed 14', 'Ahmedabad', 'Gujarat', 1)`,
      [warehouseId, companyId],
    );
    await pool.query(
      `insert into stock_locations (id, company_id, warehouse_id, code, name, location_type, is_active) values
       ($1, $2, $3, 'MAIN', 'Main Usable Store', 'main', 1)`,
      [mainLocId, companyId, warehouseId],
    );
    await pool.query(
      `insert into stock_locations (id, company_id, warehouse_id, project_id, code, name, location_type, is_active) values
       ($1, $2, $3, $4, $5, 'Site CP-PRJ-001', 'site', 1)`,
      [siteLocId, companyId, warehouseId, projectId, `SITE-${projectId}`],
    );

    // Seed MAIN store stock: 12 Item A (brand), 10 Item B (generic), 2 Item C (generic)
    await pool.query(
      `insert into stock_balances (company_id, warehouse_id, location_id, item_id, brand_offering_id, quantity_on_hand, quantity_reserved) values
       ($1, $2, $3, $4, $7, '12.0000', '0.0000'),
       ($1, $2, $3, $5, null, '10.0000', '0.0000'),
       ($1, $2, $3, $6, null, '2.0000', '0.0000')`,
      [companyId, warehouseId, mainLocId, itemAId, itemBId, itemCId, brandOfferingId],
    );

    // Pre-satisfy statutory handover & quality gate on projectId so closure tests isolate material checks
    await pool.query(
      `insert into project_handover_records (
         company_id, project_id, status,
         clearance_certificate_number, clearance_certificate_file_url, clearance_certificate_status,
         noc_number, noc_file_url, noc_status,
         completion_document_number, completion_document_file_url, completion_document_status,
         required_test_types_jsonb
       ) values (
         $1, $2, 'documents_submitted',
         'CLR-001', '/uploads/clr.pdf', 'accepted',
         'NOC-001', '/uploads/noc.pdf', 'accepted',
         'COMP-001', '/uploads/comp.pdf', 'accepted',
         '["hydrostatic_pressure"]'::jsonb
       )`,
      [companyId, projectId],
    );
    await pool.query(
      `insert into quality_test_reports (
         company_id, project_id, report_number, test_type, test_date, test_location,
         computed_result, conducted_by_user_id, is_dlp_item, status
       ) values (
         $1, $2, 'QTR-CP-001', 'hydrostatic_pressure', current_date, 'Pump Room Riser',
         'pass', $3, false, 'verified'
       )`,
      [companyId, projectId, engId],
    );
  });

  afterAll(async () => {
    if (companyId) {
      await cleanupCompany(companyId);
      await pool.query("delete from companies where id = $1", [companyId]);
    }
    await closeDatabase();
  });

  it("folds customer_approved variations (existing + new item) into BOQ balances & Fulfillment Planner while keeping financials Admin-only", async () => {
    const admin = await loginAs(app, adminEmail);
    const eng = await loginAs(app, engEmail);
    const pm = await loginAs(app, pmEmail);
    const purMgr = await loginAs(app, purMgrEmail);

    // Engineer submits variation with attempted commercial values (must be sanitized)
    const createRes = await eng.post(
      `/api/v1/execution/projects/${projectId}/variations`,
      {
        title: "Basement Extension Sprinklers & Detectors",
        description: "Add extra landing valves and new smoke detectors in B2",
        reasonCategory: "customer_request",
        scopeDeltaSummary: "+4 Landing Valves, +3 Smoke Detectors",
        scheduleImpactDays: 2,
        costImpactAmount: 99999,
        extraMaterialItems: [
          {
            itemId: itemAId,
            brandOfferingId,
            unitId,
            deltaQty: "4.0000",
            unitRate: 888,
            notes: "Extra stair riser",
          },
          {
            itemId: itemCId,
            brandOfferingId: null,
            unitId,
            deltaQty: "3.0000",
            unitRate: 450,
            notes: "New B2 zone",
          },
        ],
        idempotencyKey: `var-ext-${randomUUID()}`,
      },
    );
    expect(createRes.status, JSON.stringify(createRes.body)).toBe(201);
    const varData = createRes.body.data.variation;
    expect(varData.costImpactAmount).toBeUndefined();
    expect(varData.variationLines).toHaveLength(2);
    expect(varData.variationLines[0].unitRate).toBeUndefined();
    expect(varData.variationLines[0].lineTotal).toBeUndefined();

    // Admin inspects raw record: non-admin submission was stripped to 0.00 / null
    const adminListPre = await admin.get(`/api/v1/execution/projects/${projectId}/variations`);
    expect(adminListPre.status).toBe(200);
    const rawVar = adminListPre.body.data.variations.find((v: any) => v.id === varData.id);
    expect(rawVar.costImpactAmount).toBe("0.00");
    expect(rawVar.variationLines[0].unitRate).toBeNull();
    varLineItemCId = rawVar.variationLines.find((l: any) => l.itemId === itemCId).id;

    // Admin creates a commercial variation with rates, verify Engineer list redacts rates
    const adminVarRes = await admin.post(
      `/api/v1/execution/projects/${projectId}/variations`,
      {
        title: "Admin Priced Lump-Sum Variation",
        description: "Panel upgrade supervision lump-sum",
        reasonCategory: "design_optimization",
        scopeDeltaSummary: "Lump sum panel reprogramming",
        scheduleImpactDays: 0,
        costImpactAmount: 15000,
        extraMaterialItems: [],
        idempotencyKey: `var-lump-${randomUUID()}`,
      },
    );
    expect(adminVarRes.status).toBe(201);
    expect(adminVarRes.body.data.variation.costImpactAmount).toBe("15000.00");

    const engList = await eng.get(`/api/v1/execution/projects/${projectId}/variations`);
    expect(engList.status).toBe(200);
    const engLump = engList.body.data.variations.find((v: any) => v.id === adminVarRes.body.data.variation.id);
    expect(engLump.costImpactAmount).toBeUndefined();

    // While still draft/approved_internal, BOQ balances must NOT include variation quantities
    let balances = await readBalancesMap();
    expect(balances.get(boqScopeKey(itemAId, brandOfferingId))?.approved).toBe("10.0000");
    expect(balances.get(boqScopeKey(itemCId, null))).toBeUndefined();

    // PM reviews internal -> Admin customer-approves both material variation & lump-sum variation
    const rev1 = await pm.post(
      `/api/v1/execution/projects/${projectId}/variations/${varData.id}/review-internal`,
      { action: "approve_internal", designReviewNotes: "Approved technically" },
    );
    expect(rev1.status).toBe(200);

    const custApp = await admin.post(
      `/api/v1/execution/projects/${projectId}/variations/${varData.id}/customer-approval`,
      { customerEvidenceSnapshot: "Client email PO amendment #VAR-1" },
    );
    expect(custApp.status, JSON.stringify(custApp.body)).toBe(200);

    // Lump-sum variation approves cleanly with 0 material lines
    await pm.post(
      `/api/v1/execution/projects/${projectId}/variations/${adminVarRes.body.data.variation.id}/review-internal`,
      { action: "approve_internal", designReviewNotes: "Lump sum ok" },
    );
    const lumpApp = await pm.post(
      `/api/v1/execution/projects/${projectId}/variations/${adminVarRes.body.data.variation.id}/customer-approval`,
      { customerEvidenceSnapshot: "Client email #VAR-2" },
    );
    expect(lumpApp.status).toBe(200);

    // BOQ balances now show Item A = 10 + 4 = 14, Item C = 0 + 3 = 3
    balances = await readBalancesMap();
    const balA = balances.get(boqScopeKey(itemAId, brandOfferingId));
    expect(balA?.baseApproved).toBe("10.0000");
    expect(balA?.variationApproved).toBe("4.0000");
    expect(balA?.approved).toBe("14.0000");

    const balC = balances.get(boqScopeKey(itemCId, null));
    expect(balC?.isVariationOnly).toBe(true);
    expect(balC?.baseApproved).toBe("0.0000");
    expect(balC?.variationApproved).toBe("3.0000");
    expect(balC?.approved).toBe("3.0000");
    expect(balC?.requestable).toBe("3.0000");

    // Fulfillment planner expands Item A to 14 & appends variationOnly Item C
    const fpRes = await purMgr.get(
      `/api/v1/procurement/quotations/${quotationRevId}/fulfillment-plan?warehouseId=${warehouseId}`,
    );
    expect(fpRes.status, JSON.stringify(fpRes.body)).toBe(200);
    const fpLines: any[] = fpRes.body.data.plan.lines;
    const fpA = fpLines.find((l) => l.itemId === itemAId);
    const fpC = fpLines.find((l) => l.itemId === itemCId);
    expect(fpA?.baseQuotedQty).toBe("10.0000");
    expect(fpA?.variationApprovedQty).toBe("4.0000");
    expect(fpA?.quotedQty).toBe("14.0000");
    expect(fpC?.isVariationOnly).toBe(true);
    expect(fpC?.quotationLineId).toBeNull();
    expect(fpC?.variationLineId).toBe(varLineItemCId);
    expect(fpC?.quotedQty).toBe("3.0000");

    // Site Engineer requests MIR for 2.0000 of variation-only Item C using variationLineId
    const mirCRes = await eng.post("/api/v1/inventory/material-issue-requests", {
      projectId,
      requestCategory: "boq_scope",
      quotationRevisionId: quotationRevId,
      warehouseId,
      lines: [
        {
          quotationLineId: null,
          variationLineId: varLineItemCId,
          itemId: itemCId,
          brandOfferingId: null,
          unitId,
          requestedQty: "2.0000",
        },
      ],
    });
    expect(mirCRes.status, JSON.stringify(mirCRes.body)).toBe(201);

    // Over-requesting Item C (> 1 remaining) rejects with BOQ_QUANTITY_EXCEEDED
    const mirCOverRes = await eng.post("/api/v1/inventory/material-issue-requests", {
      projectId,
      requestCategory: "boq_scope",
      quotationRevisionId: quotationRevId,
      warehouseId,
      lines: [
        {
          quotationLineId: null,
          variationLineId: varLineItemCId,
          itemId: itemCId,
          brandOfferingId: null,
          unitId,
          requestedQty: "2.0000",
        },
      ],
    });
    expect(mirCOverRes.status).toBe(409);

    // Purchase Manager raises a Fulfillment Requisition for the remaining 1.0000 shortage of variation-only Item C
    const reqCRes = await purMgr.post(
      "/api/v1/procurement/requisitions/from-fulfillment-plan",
      {
        quotationRevisionId: quotationRevId,
        projectId,
        purchaseManagerUserId: adminId,
        lines: [
          {
            quotationLineId: null,
            variationLineId: varLineItemCId,
            projectAllocationQty: "1.0000",
            storeReplenishmentQty: "0.0000",
            destinationType: "warehouse",
          },
        ],
      },
    );
    expect(reqCRes.status, JSON.stringify(reqCRes.body)).toBe(201);
  });

  it("rejects negative/deduction variation approval below delivered + pending, and differentiates usable vs damaged Site Returns", async () => {
    const admin = await loginAs(app, adminEmail);
    const eng = await loginAs(app, engEmail);
    const pm = await loginAs(app, pmEmail);
    const store = await loginAs(app, storeEmail);

    // Dispatch & verify POD for 6.0000 of Item B (Hydrant Hose Reel)
    const mirBRes = await eng.post("/api/v1/inventory/material-issue-requests", {
      projectId,
      requestCategory: "boq_scope",
      quotationRevisionId: quotationRevId,
      warehouseId,
      lines: [
        {
          quotationLineId: quotationLineBId,
          itemId: itemBId,
          brandOfferingId: null,
          unitId,
          requestedQty: "6.0000",
        },
      ],
    });
    expect(mirBRes.status).toBe(201);
    const mirB = mirBRes.body.data.request;
    const mirBLineId = mirB.lines[0].id;

    const dcBRes = await store.post(
      `/api/v1/inventory/material-issue-requests/${mirB.id}/dispatch`,
      {
        lines: [{ mirLineId: mirBLineId, dispatchedQty: "6.0000" }],
      },
    );
    expect(dcBRes.status, JSON.stringify(dcBRes.body)).toBe(201);
    const dcB = dcBRes.body.data.challan;
    const dcBLineId = dcB.lines[0].id;

    const podRes = await eng.agent
      .post(`/api/v1/inventory/delivery-challans/${dcB.id}/verify-pod`)
      .set("Origin", ORIGIN)
      .set("X-CSRF-Token", eng.csrf)
      .field("idempotencyKey", `pod-b-${dcB.id}`)
      .field("rowVersion", String(dcB.rowVersion))
      .field(
        "lines",
        JSON.stringify([
          {
            dcLineId: dcBLineId,
            verifiedReceivedQty: "6.0000",
            damagedOrShortQty: "0.0000",
          },
        ]),
      )
      .attach("photo", Buffer.from("%PDF-1.4\n%podb\n", "utf8"), {
        filename: "podb.pdf",
        contentType: "application/pdf",
      });
    expect(podRes.status, JSON.stringify(podRes.body)).toBe(200);

    // Negative variation deducting 5.0000 (10 -> 5 < 6 delivered) must FAIL on customer approval
    const badNegVar = await eng.post(
      `/api/v1/execution/projects/${projectId}/variations`,
      {
        title: "Excessive Deduction Item B",
        description: "Attempt to omit 5 reels after 6 delivered",
        reasonCategory: "customer_request",
        scopeDeltaSummary: "-5 Hose Reels",
        extraMaterialItems: [
          { itemId: itemBId, brandOfferingId: null, unitId, deltaQty: "-5.0000" },
        ],
        idempotencyKey: `var-bad-neg-${randomUUID()}`,
      },
    );
    expect(badNegVar.status).toBe(201);
    await pm.post(
      `/api/v1/execution/projects/${projectId}/variations/${badNegVar.body.data.variation.id}/review-internal`,
      { action: "approve_internal", designReviewNotes: "Check at approval" },
    );
    const rejectNegRes = await admin.post(
      `/api/v1/execution/projects/${projectId}/variations/${badNegVar.body.data.variation.id}/customer-approval`,
      { customerEvidenceSnapshot: "Attempted over-deduction" },
    );
    expect(rejectNegRes.status).toBe(409);

    // Valid deduction (-2.0000: 10 -> 8 >= 6 delivered) succeeds
    const goodNegVar = await eng.post(
      `/api/v1/execution/projects/${projectId}/variations`,
      {
        title: "Valid Deduction Item B",
        description: "Client removed 2 unrequested hose reels",
        reasonCategory: "customer_request",
        scopeDeltaSummary: "-2 Hose Reels",
        extraMaterialItems: [
          { itemId: itemBId, brandOfferingId: null, unitId, deltaQty: "-2.0000" },
        ],
        idempotencyKey: `var-good-neg-${randomUUID()}`,
      },
    );
    expect(goodNegVar.status).toBe(201);
    await pm.post(
      `/api/v1/execution/projects/${projectId}/variations/${goodNegVar.body.data.variation.id}/review-internal`,
      { action: "approve_internal", designReviewNotes: "Within delivered bounds" },
    );
    const acceptNegRes = await admin.post(
      `/api/v1/execution/projects/${projectId}/variations/${goodNegVar.body.data.variation.id}/customer-approval`,
      { customerEvidenceSnapshot: "Client approved omission -2" },
    );
    expect(acceptNegRes.status).toBe(200);

    let balB = (await readBalancesMap()).get(boqScopeKey(itemBId, null))!;
    expect(balB.approved).toBe("8.0000");
    expect(balB.netDelivered).toBe("6.0000");
    expect(balB.requestable).toBe("2.0000");

    // 1. USABLE Site Return (2.0000) -> MAIN stock increases (+2), BOQ requestable restores (2 -> 4)
    const usableRetRes = await eng.post("/api/v1/inventory/site-returns", {
      idempotencyKey: `rtn-usable-${randomUUID()}`,
      projectId,
      warehouseId,
      reason: "Unused surplus hose reels",
      lines: [
        {
          itemId: itemBId,
          brandOfferingId: null,
          quantity: "2.0000",
          returnCondition: "usable",
        },
      ],
    });
    expect(usableRetRes.status, JSON.stringify(usableRetRes.body)).toBe(201);
    const acceptUsable = await store.post(
      `/api/v1/inventory/site-returns/${usableRetRes.body.data.siteReturn.id}/accept`,
      {},
    );
    expect(acceptUsable.status).toBe(200);

    const mainAfterUsable = await pool.query<{ quantity_on_hand: string }>(
      `select quantity_on_hand from stock_balances where company_id = $1 and warehouse_id = $2 and location_id = $3 and item_id = $4`,
      [companyId, warehouseId, mainLocId, itemBId],
    );
    expect(mainAfterUsable.rows[0]?.quantity_on_hand).toBe("6.0000"); // 10 - 6 + 2

    balB = (await readBalancesMap()).get(boqScopeKey(itemBId, null))!;
    expect(balB.usableReturned).toBe("2.0000");
    expect(balB.netDelivered).toBe("4.0000");
    expect(balB.onSite).toBe("4.0000");
    expect(balB.requestable).toBe("4.0000");

    // 2. DAMAGED Site Return (4.0000) -> DAMAGED quarantine bin (MAIN stays 6), onSite drops to 0, requestable stays 4!
    const dmgRetRes = await eng.post("/api/v1/inventory/site-returns", {
      idempotencyKey: `rtn-dmg-${randomUUID()}`,
      projectId,
      warehouseId,
      reason: "Damaged at site during installation",
      lines: [
        {
          itemId: itemBId,
          brandOfferingId: null,
          quantity: "4.0000",
          returnCondition: "damaged",
          damageNotes: "Drum flange cracked on site",
        },
      ],
    });
    expect(dmgRetRes.status, JSON.stringify(dmgRetRes.body)).toBe(201);
    const acceptDmg = await store.post(
      `/api/v1/inventory/site-returns/${dmgRetRes.body.data.siteReturn.id}/accept`,
      {},
    );
    expect(acceptDmg.status).toBe(200);

    const mainAfterDmg = await pool.query<{ quantity_on_hand: string }>(
      `select quantity_on_hand from stock_balances where company_id = $1 and warehouse_id = $2 and location_id = $3 and item_id = $4`,
      [companyId, warehouseId, mainLocId, itemBId],
    );
    expect(mainAfterDmg.rows[0]?.quantity_on_hand).toBe("6.0000"); // MAIN unchanged!

    const dmgBin = await pool.query<{ quantity_on_hand: string }>(
      `select sb.quantity_on_hand
       from stock_balances sb
       join stock_locations sl on sl.id = sb.location_id
       where sb.company_id = $1 and sb.warehouse_id = $2 and sl.location_type = 'damaged' and sb.item_id = $3`,
      [companyId, warehouseId, itemBId],
    );
    expect(dmgBin.rows[0]?.quantity_on_hand).toBe("4.0000");

    balB = (await readBalancesMap()).get(boqScopeKey(itemBId, null))!;
    expect(balB.damagedReturned).toBe("4.0000");
    expect(balB.netDelivered).toBe("0.0000");
    expect(balB.onSite).toBe("0.0000");
    expect(balB.requestable).toBe("4.0000"); // Does NOT inflate to 8.0000!
  });

  it("blocks operational completion on unverified DCs / unresolved discrepancies, confirms leftover site stock, and cleans up open MIRs & reservations", async () => {
    const admin = await loginAs(app, adminEmail);
    const eng = await loginAs(app, engEmail);
    const pm = await loginAs(app, pmEmail);
    const store = await loginAs(app, storeEmail);

    // Create MIR for Item A (5.0000) -> dispatch only 2.0000 (3.0000 reserved/awaiting), leaving active reservation & open MIR
    const mirARes = await eng.post("/api/v1/inventory/material-issue-requests", {
      projectId,
      requestCategory: "boq_scope",
      quotationRevisionId: quotationRevId,
      warehouseId,
      lines: [
        {
          quotationLineId: quotationLineAId,
          itemId: itemAId,
          brandOfferingId,
          unitId,
          requestedQty: "5.0000",
        },
      ],
    });
    expect(mirARes.status).toBe(201);
    const mirA = mirARes.body.data.request;
    const mirALineId = mirA.lines[0].id;

    const dcARes = await store.post(
      `/api/v1/inventory/material-issue-requests/${mirA.id}/dispatch`,
      { lines: [{ mirLineId: mirALineId, dispatchedQty: "2.0000" }] },
    );
    expect(dcARes.status, JSON.stringify(dcARes.body)).toBe(201);
    const dcA = dcARes.body.data.challan;
    const dcALineId = dcA.lines[0].id;

    // 1. Dispatched DC exists -> certifyOperationalCompletion hard-blocks with 409 PROJECT_CLOSURE_BLOCKED
    const blockTransit = await pm.post(
      `/api/v1/quality/projects/${projectId}/handover/certify-completion`,
      { completionNotes: "Try close during transit" },
    );
    expect(blockTransit.status).toBe(409);
    expect(blockTransit.body.error.code).toBe("PROJECT_CLOSURE_BLOCKED");

    // 2. Verify POD with 1 damaged -> becomes discrepancy_pending -> still hard-blocked
    const podShortRes = await eng.agent
      .post(`/api/v1/inventory/delivery-challans/${dcA.id}/verify-pod`)
      .set("Origin", ORIGIN)
      .set("X-CSRF-Token", eng.csrf)
      .field("idempotencyKey", `pod-a-${dcA.id}`)
      .field("rowVersion", String(dcA.rowVersion))
      .field(
        "lines",
        JSON.stringify([
          {
            dcLineId: dcALineId,
            verifiedReceivedQty: "1.0000",
            damagedOrShortQty: "1.0000",
          },
        ]),
      )
      .attach("photo", Buffer.from("%PDF-1.4\n%poda\n", "utf8"), {
        filename: "poda.pdf",
        contentType: "application/pdf",
      });
    expect(podShortRes.status).toBe(200);
    const blockDisc = await pm.post(
      `/api/v1/quality/projects/${projectId}/handover/certify-completion`,
      { completionNotes: "Try close with open discrepancy" },
    );
    expect(blockDisc.status).toBe(409);
    expect(blockDisc.body.error.code).toBe("PROJECT_CLOSURE_BLOCKED");

    // Resolve discrepancy as write_off so no open discrepancies remain
    const resolveDisc = await pm.post(
      `/api/v1/inventory/delivery-challans/${dcA.id}/resolve-discrepancy`,
      {
        resolutionType: "write_off",
        resolutionNotes: "Shortage accepted and written off",
      },
    );
    expect(resolveDisc.status, JSON.stringify(resolveDisc.body)).toBe(200);

    // 3. Leftover SITE stock (1.0000 Item A) triggers confirmable 409 unless confirmLeftoverSiteStock = true
    const warnLeftover = await pm.post(
      `/api/v1/quality/projects/${projectId}/handover/certify-completion`,
      { completionNotes: "Demobilizing site" },
    );
    expect(warnLeftover.status).toBe(409);
    expect(warnLeftover.body.error.code).toBe(
      "LEFTOVER_SITE_STOCK_CONFIRMATION_REQUIRED",
    );

    // 4. Confirm leftover site stock -> operational completion succeeds & runs validateAndCleanupProjectMaterials!
    const completeRes = await pm.post(
      `/api/v1/quality/projects/${projectId}/handover/certify-completion`,
      {
        completionNotes: "Completed; remaining 1 valve demobilizing",
        confirmLeftoverSiteStock: true,
      },
    );
    expect(completeRes.status, JSON.stringify(completeRes.body)).toBe(200);

    // Active reservations released & MAIN reserved quantity = 0, partial MIR short-closed, Item C MIR remains closed cleanly
    const activeResRows = await pool.query<{ cnt: string }>(
      "select count(*)::text as cnt from stock_reservations where company_id = $1 and project_id = $2 and status = 'active'",
      [companyId, projectId],
    );
    expect(activeResRows.rows[0]?.cnt).toBe("0");

    const openMirsLeft = await pool.query<{ cnt: string }>(
      `select count(*)::text as cnt from material_issue_requests
       where company_id = $1 and project_id = $2
         and status::text in ('pending_approval','open','ready_for_dispatch','awaiting_stock','partially_dispatched','partially_dispatched_awaiting_stock')`,
      [companyId, projectId],
    );
    expect(openMirsLeft.rows[0]?.cnt).toBe("0");

    const mirRowAfter = await pool.query<{ status: string }>(
      "select status::text as status from material_issue_requests where id = $1",
      [mirA.id],
    );
    expect(mirRowAfter.rows[0]?.status).toBe("short_closed");

    // Verify projectCancelId hard-blocks cancellation when SITE stock exists
    const cancelSiteLocId = randomUUID();
    await pool.query(
      `insert into stock_locations (id, company_id, warehouse_id, project_id, code, name, location_type, is_active)
       values ($1, $2, $3, $4, $5, 'Site Cancel', 'site', 1)`,
      [cancelSiteLocId, companyId, warehouseId, projectCancelId, `SITE-${projectCancelId}`],
    );
    await pool.query(
      `insert into stock_balances (company_id, warehouse_id, location_id, item_id, brand_offering_id, quantity_on_hand, quantity_reserved)
       values ($1, $2, $3, $4, null, '1.0000', '0.0000')`,
      [companyId, warehouseId, cancelSiteLocId, itemBId],
    );
    const projMeta = await pool.query<{ row_version: number }>(
      "select row_version from projects where id = $1",
      [projectCancelId],
    );
    const cancelBlocked = await admin.post(
      `/api/v1/projects/${projectCancelId}/cancellation-settlement`,
      {
        reason: "Client cancelling project early",
        expectedVersion: projMeta.rows[0]!.row_version,
        workDoneLines: [],
        cancellationChargeLines: [],
      },
    );
    expect(cancelBlocked.status).toBe(409);
    expect(cancelBlocked.body.error.code).toBe("SITE_STOCK_RETURN_REQUIRED");
  });
});
