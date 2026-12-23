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
import { buildDeliveryChallanHtml } from "./infrastructure/documents/deliveryChallan.template.js";
import {
  boqScopeKey,
  getProjectBoqBalances,
} from "./modules/inventory/boqBalance.service.js";
import { cleanupTestAuditEvents } from "./test-helpers/cleanupAuditEvents.js";

const ORIGIN = "http://localhost:5173";
const PASSWORD = "PoDirectInt123!";
const COMPANY_NAME = "PO Direct DC Integration Co";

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

describe("Case 2: Company Delivery Challans for Direct-to-Site Vendor POs (Real PostgreSQL)", () => {
  const app = createApp();
  let companyId = "";
  let adminId = "";
  let pmId = "";
  let purMgrId = "";
  let storeId = "";
  let engId = "";

  const adminEmail = "podirect-admin@example.test";
  const pmEmail = "podirect-pm@example.test";
  const purMgrEmail = "podirect-purmgr@example.test";
  const storeEmail = "podirect-store@example.test";
  const engEmail = "podirect-eng@example.test";

  let unitId = "";
  let brandId = "";
  let brandOfferingId = "";
  let itemAId = "";
  let itemBId = "";
  let warehouseId = "";
  let mainLocId = "";
  let siteLocId = "";
  let projectId = "";
  let quotationRevId = "";
  let quotationLineAId = "";
  let quotationLineBId = "";
  let vendorId = "";

  async function cleanupCompany(targetCompanyId: string) {
    await cleanupTestAuditEvents(pool, targetCompanyId);
    const statements = [
      "delete from discrepancy_reports where company_id = $1",
      "delete from delivery_challan_lines where dc_id in (select id from delivery_challans where company_id = $1)",
      "delete from delivery_challans where company_id = $1",
      "delete from material_issue_request_lines where mir_id in (select id from material_issue_requests where company_id = $1)",
      "delete from material_issue_requests where company_id = $1",
      "delete from supplier_return_lines where company_id = $1",
      "delete from supplier_returns where company_id = $1",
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

  async function readBalancesMap() {
    const list = await db.transaction(async (tx) =>
      getProjectBoqBalances(tx, companyId, projectId),
    );
    return new Map(
      list.map((b) => [boqScopeKey(b.itemId, b.brandOfferingId), b]),
    );
  }

  async function insertIssuedDirectPo(opts: {
    poNumber: string;
    itemId: string;
    brandOfferingId: string | null;
    quotationLineId: string | null;
    itemCode: string;
    itemName: string;
    quantity: string;
    unitRate?: string;
    destinationType?: "direct_to_site" | "warehouse";
  }) {
    const poId = randomUUID();
    const revId = randomUUID();
    const poLineId = randomUUID();
    const rate = opts.unitRate ?? "1200.00";
    const lineTotal = (Number(opts.quantity) * Number(rate)).toFixed(2);
    await pool.query(
      `insert into purchase_orders (id, company_id, project_id, vendor_id, po_number, title, status, payment_terms, delivery_terms, delivery_location, current_revision_number, subtotal, tax_amount, grand_total, created_by_user_id)
       values ($1, $2, $3, $4, $5, $6, 'issued', 'Net 30', 'FOR Site Delivery', 'PD Site Tower', 0, $7, '0.00', $7, $8)`,
      [
        poId,
        companyId,
        projectId,
        vendorId,
        opts.poNumber,
        `PO ${opts.poNumber}`,
        lineTotal,
        purMgrId,
      ],
    );
    await pool.query(
      `insert into purchase_order_revisions (id, company_id, purchase_order_id, revision_number, status, subtotal, tax_amount, grand_total, prepared_by_user_id, issued_at)
       values ($1, $2, $3, 0, 'issued', $4, '0.00', $4, $5, now())`,
      [revId, companyId, poId, lineTotal, purMgrId],
    );
    await pool.query(
      `insert into purchase_order_lines (id, company_id, purchase_order_id, revision_id, quotation_line_id, line_number, item_id, brand_offering_id, item_code_snapshot, item_name_snapshot, specification_snapshot, brand_offered, unit_id, unit_symbol_snapshot, quantity, project_allocation_qty, store_replenishment_qty, destination_type, unit_rate, line_total)
       values ($1, $2, $3, $4, $5, 1, $6, $7, $8, $9, 'UL/FM Listed', 'HD Fire', $10, 'Nos', $11, $11, '0.0000', $12, $13, $14)`,
      [
        poLineId,
        companyId,
        poId,
        revId,
        opts.quotationLineId,
        opts.itemId,
        opts.brandOfferingId,
        opts.itemCode,
        opts.itemName,
        unitId,
        opts.quantity,
        opts.destinationType ?? "direct_to_site",
        rate,
        lineTotal,
      ],
    );
    return { poId, revId, poLineId };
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
      "inventory.stock.read",
      "inventory.request.create",
      "inventory.pod.verify",
      "inventory.discrepancy.resolve",
    ]) {
      await pool.query(
        "insert into role_permissions (role_id, permission_code) values ($1, $2) on conflict do nothing",
        [pmRoleId, code],
      );
    }
    for (const code of purchaseManagerPermissionCodes) {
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
    for (const code of siteEngineerPermissionCodes) {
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
       ($1, $6, 'PD Admin', $7, $7, $12, 'active', false),
       ($2, $6, 'PD PM', $8, $8, $12, 'active', false),
       ($3, $6, 'PD Purchase Mgr', $9, $9, $12, 'active', false),
       ($4, $6, 'PD Storekeeper', $10, $10, $12, 'active', false),
       ($5, $6, 'PD Site Eng', $11, $11, $12, 'active', false)`,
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
       ) values ($1, $2, $2, 'PD', 30)`,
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
    const oppId = randomUUID();
    unitId = randomUUID();
    brandId = randomUUID();
    brandOfferingId = randomUUID();
    itemAId = randomUUID();
    itemBId = randomUUID();
    vendorId = randomUUID();
    warehouseId = randomUUID();
    mainLocId = randomUUID();
    siteLocId = randomUUID();
    projectId = randomUUID();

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
      `insert into vendors (id, company_id, code, display_name, display_name_normalized, gstin, created_by_user_id)
       values ($1, $2, 'V-SECRET-99', 'Secret Confidential Vendor Pvt Ltd', 'secret confidential vendor pvt ltd', '24AABCS1234K1Z5', $3)`,
      [vendorId, companyId, adminId],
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
       values ($1, $2, 'PD Client Ltd', 'pd client ltd', $3)`,
      [custId, companyId, adminId],
    );
    await pool.query(
      `insert into customer_contacts (id, company_id, customer_id, name, phone, phone_normalized, is_primary, created_by_user_id)
       values ($1, $2, $3, 'PD Contact', '9898989891', '+919898989891', true, $4)`,
      [contactId, companyId, custId, adminId],
    );
    await pool.query(
      `insert into sites (id, company_id, customer_id, name, address_line_1, city, state, country, status, created_by_user_id)
       values ($1, $2, $3, 'PD Tower Site', 'Plot 88 GIDC', 'Ahmedabad', 'Gujarat', 'India', 'active', $4)`,
      [siteId, companyId, custId, adminId],
    );
    await pool.query(
      `insert into leads (id, company_id, lead_number, inquiry_name, contact_name, phone, phone_normalized, source, service_category_id, purpose_id, sector_id, owner_user_id, customer_id, primary_contact_id, site_id, stage, qualification_notes, created_by_user_id)
       values ($1, $2, 'PD-L-001', 'PD Hydrant', 'PD Contact', '9898989891', '+919898989891', 'Direct', $3, $4, $5, $6, $7, $8, $9, 'design_authorized', 'Authorized', $6)`,
      [leadId, companyId, scId, lpId, sectorId, adminId, custId, contactId, siteId],
    );
    await pool.query(
      `insert into opportunities (id, company_id, lead_id, customer_id, primary_contact_id, site_id, title, commercial_state, created_by_user_id)
       values ($1, $2, $3, $4, $5, $6, 'PD Opp', 'awarded', $7)`,
      [oppId, companyId, leadId, custId, contactId, siteId, adminId],
    );
    await pool.query(
      `insert into items (id, company_id, category_id, code, name, name_normalized, item_type, unit_id, created_by_user_id) values
       ($1, $3, $4, 'PD-ITM-A', 'Double Landing Valve 63mm', 'double landing valve 63mm', 'standard', $5, $6),
       ($2, $3, $4, 'PD-ITM-B', 'Single Hydrant Hose Reel', 'single hydrant hose reel', 'standard', $5, $6)`,
      [itemAId, itemBId, companyId, catId, unitId, adminId],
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
       values ($1, $2, $3, $4, 'PD Design', 'customer_approved', $5, $6, now() - interval '2 day', now() + interval '5 day', now() - interval '1 day', 'Auth', $6)`,
      [designJobId, companyId, leadId, oppId, engId, adminId],
    );
    await pool.query(
      `insert into design_package_revisions (id, company_id, design_job_id, revision_number, title, change_summary, status, created_by_user_id, submitted_by_user_id, submitted_at)
       values ($1, $2, $3, 1, 'Design R1', 'Initial', 'customer_approved', $4, $4, now() - interval '1 day')`,
      [designRevId, companyId, designJobId, engId],
    );
    await pool.query(
      `insert into design_customer_decisions (id, company_id, revision_id, decision, evidence_reference, recorded_by_user_id)
       values ($1, $2, $3, 'approved', 'MAIL-PD1', $4)`,
      [designDecId, companyId, designRevId, adminId],
    );
    await pool.query(
      `insert into boq_revisions (id, company_id, design_job_id, design_revision_id, revision_number, title, change_summary, status, created_by_user_id, submitted_by_user_id, submitted_at)
       values ($1, $2, $3, $4, 1, 'BOQ R1', 'Initial BOQ', 'approved', $5, $5, now() - interval '1 day')`,
      [boqRevId, companyId, designJobId, designRevId, engId],
    );
    await pool.query(
      `insert into boq_lines (id, company_id, boq_revision_id, line_number, sort_order, section, item_id, item_code_snapshot, item_name_snapshot, specification_snapshot, brand, unit_id, unit_symbol_snapshot, quantity) values
       ($1, $3, $4, 1, 1, 'Hydrant', $5, 'PD-ITM-A', 'Double Landing Valve 63mm', 'IS 5290 Type B', 'HD Fire', $7, 'Nos', '10.0000'),
       ($2, $3, $4, 2, 2, 'Hydrant', $6, 'PD-ITM-B', 'Single Hydrant Hose Reel', 'UL Listed', null, $7, 'Nos', '10.0000')`,
      [boqLineAId, boqLineBId, companyId, boqRevId, itemAId, itemBId, unitId],
    );
    await pool.query(
      `insert into quotations (id, company_id, design_job_id, opportunity_id, quotation_number, created_by_user_id)
       values ($1, $2, $3, $4, 'PD-QT-001', $5)`,
      [quotationId, companyId, designJobId, oppId, adminId],
    );
    await pool.query(
      `insert into quotation_revisions (id, company_id, quotation_id, boq_revision_id, revision_number, status, title, customer_name_snapshot, exclusions, delivery_terms, payment_terms, tax_label, subtotal, tax_amount, grand_total, created_by_user_id, submitted_by_user_id, submitted_at, approved_by_user_id, approved_at, issued_by_user_id, issued_at)
       values ($1, $2, $3, $4, 1, 'accepted', 'Quote R1', 'PD Client Ltd', 'None', '15 days', 'Standard', 'GST 18%', '10000.00', '1800.00', '11800.00', $5, $5, now() - interval '2 day', $6, now() - interval '2 day', $5, now() - interval '1 day')`,
      [quotationRevId, companyId, quotationId, boqRevId, pmId, adminId],
    );
    await pool.query(
      `insert into quotation_lines (id, company_id, quotation_revision_id, boq_line_id, line_number, sort_order, section_snapshot, item_code_snapshot, item_name_snapshot, specification_snapshot, brand_id, brand_name_snapshot, offering_id, unit_symbol_snapshot, quantity, unit_rate, quoted_unit_rate, line_subtotal, line_total) values
       ($1, $3, $4, $5, 1, 1, 'Hydrant', 'PD-ITM-A', 'Double Landing Valve 63mm', 'IS 5290 Type B', $7, 'HD Fire', $8, 'Nos', '10.0000', '500.00', '500.0000', '5000.00', '5000.00'),
       ($2, $3, $4, $6, 2, 2, 'Hydrant', 'PD-ITM-B', 'Single Hydrant Hose Reel', 'UL Listed', null, null, null, 'Nos', '10.0000', '500.00', '500.0000', '5000.00', '5000.00')`,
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
       values ($1, $2, $3, 'accepted', 'PO-PD-1', 'EMAIL-PD-1', $4)`,
      [quoteDecId, companyId, quotationRevId, adminId],
    );

    await pool.query(
      `insert into projects (id, company_id, project_number, opportunity_id, customer_id, site_id, title, status, start_date, target_completion_date, start_reason, started_by_user_id)
       values ($1, $2, 'PD-PRJ-001', $3, $4, $5, 'PD Hydrant Tower', 'started', current_date, current_date + interval '30 day', 'Accepted quote start', $6)`,
      [projectId, companyId, oppId, custId, siteId, pmId],
    );
    await pool.query(
      `insert into project_design_baselines (company_id, project_id, design_job_id, design_revision_id, boq_revision_id, design_customer_decision_id, customer_evidence_snapshot, created_by_user_id)
       values ($1, $2, $3, $4, $5, $6, 'MAIL-PD1', $7)`,
      [companyId, projectId, designJobId, designRevId, boqRevId, designDecId, pmId],
    );
    await pool.query(
      `insert into project_commercial_baselines (company_id, project_id, quotation_revision_id, quotation_customer_decision_id, customer_evidence_snapshot, original_contract_value, accepted_at, created_by_user_id)
       values ($1, $2, $3, $4, 'EMAIL-PD-1', '11800.00', now() - interval '1 day', $5)`,
      [companyId, projectId, quotationRevId, quoteDecId, pmId],
    );
    await pool.query(
      `insert into project_members (company_id, project_id, user_id, role, assigned_by_user_id) values
       ($1, $2, $3, 'project_manager', $4),
       ($1, $2, $5, 'site_engineer', $4),
       ($1, $2, $6, 'purchase', $4)`,
      [companyId, projectId, pmId, adminId, engId, purMgrId],
    );

    await pool.query(
      `insert into warehouses (id, company_id, code, name, warehouse_type, address_line1, city, state, is_active)
       values ($1, $2, 'PD-WH-MAIN', 'PD Central Store', 'central_warehouse', 'GIDC Shed 12', 'Ahmedabad', 'Gujarat', 1)`,
      [warehouseId, companyId],
    );
    await pool.query(
      `insert into stock_locations (id, company_id, warehouse_id, code, name, location_type, is_active) values
       ($1, $2, $3, 'MAIN', 'Main Usable Store', 'main', 1)`,
      [mainLocId, companyId, warehouseId],
    );
    await pool.query(
      `insert into stock_locations (id, company_id, warehouse_id, project_id, code, name, location_type, is_active) values
       ($1, $2, $3, $4, $5, 'Site PD-PRJ-001', 'site', 1)`,
      [siteLocId, companyId, warehouseId, projectId, `SITE-${projectId}`],
    );
    // Seed 5.0000 MAIN stock for Item A so MIR sees out-of-stock / partial tests cleanly
    await pool.query(
      `insert into stock_balances (company_id, warehouse_id, location_id, item_id, brand_offering_id, quantity_on_hand, quantity_reserved)
       values ($1, $2, $3, $4, $5, '5.0000', '0.0000')`,
      [companyId, warehouseId, mainLocId, itemAId, brandOfferingId],
    );
  });

  afterAll(async () => {
    if (companyId) {
      await cleanupCompany(companyId);
      await pool.query("delete from companies where id = $1", [companyId]);
    }
    await closeDatabase();
  });

  it("1-4: creates partial po_direct DCs without touching MAIN stock, avoids double-counting MIR+DC, and atomically posts GRN into SITE on Site Engineer Verify POD", async () => {
    const pm = await loginAs(app, pmEmail);
    const purMgr = await loginAs(app, purMgrEmail);
    const eng = await loginAs(app, engEmail);

    // Zero MAIN stock for Item B so PM's MIR becomes awaiting_stock (need = 10)
    const mirRes = await pm.post("/api/v1/inventory/material-issue-requests", {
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
          requestedQty: "10.0000",
        },
      ],
    });
    expect(mirRes.status, JSON.stringify(mirRes.body)).toBe(201);
    const mirId = mirRes.body.data.request.id as string;
    const mirLineId = mirRes.body.data.request.lines[0].id as string;
    expect(mirRes.body.data.request.status).toBe("awaiting_stock");

    // Issue a direct_to_site PO for qty 10 of Item B
    const { poId, poLineId } = await insertIssuedDirectPo({
      poNumber: "PO-PD-2026-0001",
      itemId: itemBId,
      brandOfferingId: null,
      quotationLineId: quotationLineBId,
      itemCode: "PD-ITM-B",
      itemName: "Single Hydrant Hose Reel",
      quantity: "10.0000",
      unitRate: "1450.00",
    });

    // Purchase Manager cannot verify own DC (or rather Site Engineer is different actor)
    // Snapshot MAIN stock before creating po_direct DC
    const mainBeforeRes = await pool.query<{ quantity_on_hand: string; quantity_reserved: string }>(
      `select quantity_on_hand, quantity_reserved from stock_balances where company_id = $1 and location_id = $2`,
      [companyId, mainLocId],
    );

    // Test 1 & 2: Partial po_direct DC #1 for 6.0000
    const dc1Res = await purMgr.post("/api/v1/inventory/delivery-challans/from-po", {
      purchaseOrderId: poId,
      vendorChallanNumber: "VCH-SECRET-101",
      transporterName: "SafeHaul Logistics",
      vehicleNumber: "GJ-01-XX-9001",
      receiverName: "Site Eng PD",
      notes: "Unload near Pump Room Gate 2",
      lines: [{ purchaseOrderLineId: poLineId, dispatchedQty: "6.0000" }],
    });
    expect(dc1Res.status, JSON.stringify(dc1Res.body)).toBe(201);
    const dc1 = dc1Res.body.data.challan;
    expect(dc1.sourceType).toBe("po_direct");
    expect(dc1.status).toBe("dispatched");
    expect(dc1.warehouseId).toBeNull();
    expect(dc1.mirId).toBeNull();
    expect(dc1.purchaseOrderId).toBe(poId);
    expect(dc1.hasPdf).toBe(true);

    // MAIN warehouse stock & ledger entries MUST remain completely untouched
    const mainAfterDc1 = await pool.query<{ quantity_on_hand: string; quantity_reserved: string }>(
      `select quantity_on_hand, quantity_reserved from stock_balances where company_id = $1 and location_id = $2`,
      [companyId, mainLocId],
    );
    expect(mainAfterDc1.rows).toEqual(mainBeforeRes.rows);

    const dcLedgerCount = await pool.query<{ cnt: string }>(
      `select count(*)::text as cnt from stock_ledger_entries where company_id = $1 and source_id = $2`,
      [companyId, dc1.id],
    );
    expect(dcLedgerCount.rows[0]?.cnt).toBe("0");

    // Partial enforcement: remaining undispatched qty = 4.0000 -> requesting 5.0000 must fail 422
    const overDispatch = await purMgr.post("/api/v1/inventory/delivery-challans/from-po", {
      purchaseOrderId: poId,
      lines: [{ purchaseOrderLineId: poLineId, dispatchedQty: "5.0000" }],
    });
    expect(overDispatch.status).toBe(422);
    expect(overDispatch.body.error.code).toBe("EXCEEDS_REMAINING_PO_QTY");

    // Site Engineer views DCs list — must NOT leak vendorChallanNumber
    const engDcList = await eng.get(`/api/v1/inventory/delivery-challans?projectId=${projectId}`);
    expect(engDcList.status).toBe(200);
    const engDc1 = engDcList.body.data.challans.find((c: { id: string }) => c.id === dc1.id);
    expect(engDc1).toBeTruthy();
    expect(engDc1.vendorChallanNumber).toBeUndefined();

    // DC PDF template must contain zero vendor name, vendor GSTIN, or PO rupee amounts
    const dcHtml = buildDeliveryChallanHtml({
      dcNumber: dc1.dcNumber,
      sourceType: "po_direct",
      poNumber: "PO-PD-2026-0001",
      dispatchedAt: new Date().toISOString(),
      companyName: COMPANY_NAME,
      project: {
        number: "PD-PRJ-001",
        title: "PD Hydrant Tower",
        siteName: "PD Tower Site",
        siteAddress: "Plot 88 GIDC, Ahmedabad",
      },
      warehouse: null,
      dispatchedByName: "PD Purchase Mgr",
      lines: [
        {
          lineNumber: 1,
          itemCode: "PD-ITM-B",
          itemName: "Single Hydrant Hose Reel",
          brandName: "HD Fire",
          unitSymbol: "Nos",
          dispatchedQty: "6.0000",
        },
      ],
    });
    expect(dcHtml).not.toContain("Secret Confidential Vendor");
    expect(dcHtml).not.toContain("24AABCS1234K1Z5");
    expect(dcHtml).not.toContain("1450");
    expect(dcHtml).toContain("Direct-to-Site Delivery");

    // Live PDF route responds 200 application/pdf for Site Engineer
    const pdfRes = await eng.get(`/api/v1/inventory/delivery-challans/${dc1.id}/pdf`);
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers["content-type"]).toContain("application/pdf");

    // Test 3 (during dispatch): direct_in_transit_qty = 6.0000 on MIR, BOQ pending = 10.0000 (NO 6+10 double count!)
    const mirRowAfterDc1 = await pool.query<{ direct_in_transit_qty: string; direct_fulfilled_qty: string }>(
      `select direct_in_transit_qty, direct_fulfilled_qty from material_issue_request_lines where id = $1`,
      [mirLineId],
    );
    expect(mirRowAfterDc1.rows[0]).toEqual({
      direct_in_transit_qty: "6.0000",
      direct_fulfilled_qty: "0.0000",
    });

    let balances = await readBalancesMap();
    expect(balances.get(boqScopeKey(itemBId, null))).toMatchObject({
      approved: "10.0000",
      grossDelivered: "0.0000",
      pending: "10.0000",
      requestable: "0.0000",
    });

    // Test 4: Site Engineer verifies POD for DC #1 (6.0000 full accepted)
    const pod1Res = await eng.agent
      .post(`/api/v1/inventory/delivery-challans/${dc1.id}/verify-pod`)
      .set("Origin", ORIGIN)
      .set("X-CSRF-Token", eng.csrf)
      .field("idempotencyKey", `pod-${dc1.id}`)
      .field("rowVersion", String(dc1.rowVersion))
      .field("verificationNotes", "Received 6 good reels at Pump Room")
      .field(
        "lines",
        JSON.stringify([
          {
            dcLineId: dc1.lines[0].id,
            verifiedReceivedQty: "6.0000",
            damagedOrShortQty: "0.0000",
          },
        ]),
      )
      .attach("photo", Buffer.from("%PDF-1.4\n%pod1\n", "utf8"), {
        filename: "pod1.pdf",
        contentType: "application/pdf",
      });
    expect(pod1Res.status, JSON.stringify(pod1Res.body)).toBe(200);
    const verifiedDc1 = pod1Res.body.data.challan;
    expect(verifiedDc1.status).toBe("verified");
    expect(verifiedDc1.goodsReceiptId).toBeTruthy();

    // Verify SITE stock credited with 6.0000 via GRN ledger entry and MAIN stock remains untouched
    const siteBalAfterPod1 = await pool.query<{ quantity_on_hand: string }>(
      `select quantity_on_hand from stock_balances where company_id = $1 and location_id = $2 and item_id = $3`,
      [companyId, siteLocId, itemBId],
    );
    expect(siteBalAfterPod1.rows[0]?.quantity_on_hand).toBe("6.0000");

    const mainAfterPod1 = await pool.query<{ quantity_on_hand: string; quantity_reserved: string }>(
      `select quantity_on_hand, quantity_reserved from stock_balances where company_id = $1 and location_id = $2`,
      [companyId, mainLocId],
    );
    expect(mainAfterPod1.rows).toEqual(mainBeforeRes.rows);

    // Check PO status & line accepted qty
    const poDetailAfterPod1 = await purMgr.get(`/api/v1/procurement/purchase-orders/${poId}`);
    expect(poDetailAfterPod1.status).toBe(200);
    expect(poDetailAfterPod1.body.data.purchaseOrder.status).toBe("partially_delivered");
    expect(poDetailAfterPod1.body.data.lines[0].acceptedQuantity).toBe("6.0000");
    expect(poDetailAfterPod1.body.data.lines[0].remainingDirectDispatchableQty).toBe("4.0000");
    expect(poDetailAfterPod1.body.data.capabilities.canCreateDirectDc).toBe(true);
    expect(poDetailAfterPod1.body.data.directDeliveryChallans).toHaveLength(1);
    expect(poDetailAfterPod1.body.data.goodsReceipts).toHaveLength(1);
    expect(poDetailAfterPod1.body.data.goodsReceipts[0].linkedDcId).toBe(dc1.id);

    // Zero double-count check after POD verify: grossDelivered MUST be 6.0000 (not 12.0000), pending = 4.0000!
    const mirAfterPod1 = await pool.query<{ direct_in_transit_qty: string; direct_fulfilled_qty: string }>(
      `select direct_in_transit_qty, direct_fulfilled_qty from material_issue_request_lines where id = $1`,
      [mirLineId],
    );
    expect(mirAfterPod1.rows[0]).toEqual({
      direct_in_transit_qty: "0.0000",
      direct_fulfilled_qty: "6.0000",
    });

    balances = await readBalancesMap();
    expect(balances.get(boqScopeKey(itemBId, null))).toMatchObject({
      approved: "10.0000",
      grossDelivered: "6.0000",
      netDelivered: "6.0000",
      pending: "4.0000",
      requestable: "0.0000",
      onSite: "6.0000",
    });

    // Dispatch remaining 4.0000 -> Verify POD -> MIR becomes fulfilled_direct & PO becomes delivered!
    const dc2Res = await purMgr.post("/api/v1/inventory/delivery-challans/from-po", {
      purchaseOrderId: poId,
      vendorChallanNumber: "VCH-SECRET-102",
      lines: [{ purchaseOrderLineId: poLineId, dispatchedQty: "4.0000" }],
    });
    expect(dc2Res.status, JSON.stringify(dc2Res.body)).toBe(201);
    const dc2 = dc2Res.body.data.challan;

    const pod2Res = await eng.agent
      .post(`/api/v1/inventory/delivery-challans/${dc2.id}/verify-pod`)
      .set("Origin", ORIGIN)
      .set("X-CSRF-Token", eng.csrf)
      .field("idempotencyKey", `pod-${dc2.id}`)
      .field("rowVersion", String(dc2.rowVersion))
      .field("verificationNotes", "Remaining 4 reels delivered cleanly")
      .field(
        "lines",
        JSON.stringify([
          {
            dcLineId: dc2.lines[0].id,
            verifiedReceivedQty: "4.0000",
            damagedOrShortQty: "0.0000",
          },
        ]),
      )
      .attach("photo", Buffer.from("%PDF-1.4\n%pod2\n", "utf8"), {
        filename: "pod2.pdf",
        contentType: "application/pdf",
      });
    expect(pod2Res.status, JSON.stringify(pod2Res.body)).toBe(200);

    const finalMir = await pool.query<{ status: string }>(
      `select status from material_issue_requests where id = $1`,
      [mirId],
    );
    expect(finalMir.rows[0]?.status).toBe("fulfilled_direct");

    const finalPo = await purMgr.get(`/api/v1/procurement/purchase-orders/${poId}`);
    expect(finalPo.body.data.purchaseOrder.status).toBe("delivered");
    expect(finalPo.body.data.capabilities.canCreateDirectDc).toBe(false);

    balances = await readBalancesMap();
    expect(balances.get(boqScopeKey(itemBId, null))).toMatchObject({
      approved: "10.0000",
      grossDelivered: "10.0000",
      netDelivered: "10.0000",
      pending: "0.0000",
      requestable: "0.0000",
      onSite: "10.0000",
    });

    // Item B BOQ status & timeline includes po_direct events
    const boqStatusRes = await eng.get(`/api/v1/projects/${projectId}/boq-status`);
    expect(boqStatusRes.status).toBe(200);
    const historyRes = await eng.get(`/api/v1/projects/${projectId}/boq-status/${itemBId}/history`);
    expect(historyRes.status).toBe(200);
    const events = historyRes.body.data.fulfillmentHistory as Array<{ eventType: string; parentDocumentNumber?: string }>;
    expect(events.some((e) => e.eventType === "delivery_challan" && e.parentDocumentNumber === "PO-PD-2026-0001")).toBe(true);
    expect(events.some((e) => e.eventType === "pod_verified")).toBe(true);
  });

  it("5-6: backfills verified DC from already-posted GRN without double-posting stock, cancels unverified po_direct DC cleanly, and handles damaged direct POD discrepancy", async () => {
    const store = await loginAs(app, storeEmail);
    const purMgr = await loginAs(app, purMgrEmail);
    const eng = await loginAs(app, engEmail);
    const pm = await loginAs(app, pmEmail);

    // Waiting MIR for Item A (BOQ approved 10; reserve 5 MAIN stock? Use store_consumable or remaining BOQ 10):
    // Wait: we seeded 5 MAIN for Item A. Create BOQ MIR for 8 of Item A -> reserves 5, status = awaiting_stock (need = 3 unreserved!).
    const mirARes = await pm.post("/api/v1/inventory/material-issue-requests", {
      projectId,
      quotationRevisionId: quotationRevId,
      warehouseId,
      requestCategory: "boq_scope",
      lines: [
        {
          quotationLineId: quotationLineAId,
          itemId: itemAId,
          brandOfferingId,
          unitId,
          requestedQty: "8.0000",
        },
      ],
    });
    expect(mirARes.status, JSON.stringify(mirARes.body)).toBe(201);
    const mirAId = mirARes.body.data.request.id as string;
    const mirALineId = mirARes.body.data.request.lines[0].id as string;

    // Storekeeper dispatches the 5 reserved from MAIN -> MIR A enters partially_dispatched_awaiting_stock (unfulfilled = 3)
    const dispARes = await store.post(
      `/api/v1/inventory/material-issue-requests/${mirAId}/dispatch`,
      { lines: [{ mirLineId: mirALineId, dispatchedQty: "5.0000" }] },
    );
    expect(dispARes.status, JSON.stringify(dispARes.body)).toBe(201);

    // Issue Direct PO #2 for Item A qty 3.0000
    const { poId: po2Id, poLineId: po2LineId } = await insertIssuedDirectPo({
      poNumber: "PO-PD-2026-0002",
      itemId: itemAId,
      brandOfferingId,
      quotationLineId: quotationLineAId,
      itemCode: "PD-ITM-A",
      itemName: "Double Landing Valve 63mm",
      quantity: "3.0000",
    });

    // Dispatch po_direct DC for 3.0000 -> holds direct_in_transit_qty = 3.0000 on MIR A
    const dcCancelTargetRes = await purMgr.post("/api/v1/inventory/delivery-challans/from-po", {
      purchaseOrderId: po2Id,
      lines: [{ purchaseOrderLineId: po2LineId, dispatchedQty: "3.0000" }],
    });
    expect(dcCancelTargetRes.status, JSON.stringify(dcCancelTargetRes.body)).toBe(201);
    const cancelDc = dcCancelTargetRes.body.data.challan;

    let mirARow = await pool.query<{ direct_in_transit_qty: string }>(
      `select direct_in_transit_qty from material_issue_request_lines where id = $1`,
      [mirALineId],
    );
    expect(mirARow.rows[0]?.direct_in_transit_qty).toBe("3.0000");

    // Test 6: Cancel unverified po_direct DC -> releases direct_in_transit_qty cleanly to 0.0000
    const cancelRes = await purMgr.post(
      `/api/v1/inventory/delivery-challans/${cancelDc.id}/cancel`,
      { rowVersion: cancelDc.rowVersion, reason: "Vendor rescheduled truck" },
    );
    expect(cancelRes.status, JSON.stringify(cancelRes.body)).toBe(200);
    expect(cancelRes.body.data.challan.status).toBe("cancelled");

    mirARow = await pool.query<{ direct_in_transit_qty: string }>(
      `select direct_in_transit_qty from material_issue_request_lines where id = $1`,
      [mirALineId],
    );
    expect(mirARow.rows[0]?.direct_in_transit_qty).toBe("0.0000");

    // Cancel non-dispatched DC is blocked
    const reCancelRes = await purMgr.post(
      `/api/v1/inventory/delivery-challans/${cancelDc.id}/cancel`,
      { reason: "Retry cancel" },
    );
    expect(reCancelRes.status).toBe(409);

    // Damaged / short Site POD on PO #2 -> records rejectedQuantity on GRN + opens discrepancy + resolves via vendor_claim_rtv
    const dcDamagedRes = await purMgr.post("/api/v1/inventory/delivery-challans/from-po", {
      purchaseOrderId: po2Id,
      lines: [{ purchaseOrderLineId: po2LineId, dispatchedQty: "3.0000" }],
    });
    expect(dcDamagedRes.status).toBe(201);
    const dmgDc = dcDamagedRes.body.data.challan;

    const dmgPodRes = await eng.agent
      .post(`/api/v1/inventory/delivery-challans/${dmgDc.id}/verify-pod`)
      .set("Origin", ORIGIN)
      .set("X-CSRF-Token", eng.csrf)
      .field("idempotencyKey", `pod-dmg-${dmgDc.id}`)
      .field("rowVersion", String(dmgDc.rowVersion))
      .field("verificationNotes", "2 good, 1 broken valve")
      .field(
        "lines",
        JSON.stringify([
          {
            dcLineId: dmgDc.lines[0].id,
            verifiedReceivedQty: "2.0000",
            damagedOrShortQty: "1.0000",
            lineRemarks: "Flange cracked in transit",
          },
        ]),
      )
      .attach("photo", Buffer.from("%PDF-1.4\n%dmgpod\n", "utf8"), {
        filename: "dmgpod.pdf",
        contentType: "application/pdf",
      });
    expect(dmgPodRes.status, JSON.stringify(dmgPodRes.body)).toBe(200);
    expect(dmgPodRes.body.data.challan.status).toBe("discrepancy_pending");
    const createdGrnId = dmgPodRes.body.data.challan.goodsReceiptId as string;

    // GRN line has accepted=2.0000 and rejected=1.0000 so Purchase can raise RTV
    const grnLineCheck = await pool.query<{ accepted_quantity: string; rejected_quantity: string }>(
      `select accepted_quantity, rejected_quantity from goods_receipt_lines where goods_receipt_id = $1`,
      [createdGrnId],
    );
    expect(grnLineCheck.rows[0]).toEqual({
      accepted_quantity: "2.0000",
      rejected_quantity: "1.0000",
    });

    // Store picking_error is rejected for po_direct; vendor_claim_rtv succeeds without requiring store quarantine stock
    const badResolve = await purMgr.post(
      `/api/v1/inventory/delivery-challans/${dmgDc.id}/resolve-discrepancy`,
      {
        rowVersion: dmgPodRes.body.data.challan.rowVersion,
        resolutionType: "picking_error",
        resolutionNotes: "Invalid mode",
      },
    );
    expect(badResolve.status).toBe(422);

    const goodResolve = await purMgr.post(
      `/api/v1/inventory/delivery-challans/${dmgDc.id}/resolve-discrepancy`,
      {
        rowVersion: dmgPodRes.body.data.challan.rowVersion,
        resolutionType: "vendor_claim_rtv",
        resolutionNotes: "Vendor replacement/RTV initiated on GRN rejected line",
      },
    );
    expect(goodResolve.status, JSON.stringify(goodResolve.body)).toBe(200);
    expect(goodResolve.body.data.challan.status).toBe("resolved");

    // Cancel MIR A? First re-check MIR A unfulfilled qty (requested=8, directFulfilled=2, reserved=5)
    // Test 5: Backfill DC from already-posted direct_to_site GRN (on Item A remaining BOQ qty 2.0000 -> no MIR change, no double-post)
    const { poId: po3Id, poLineId: po3LineId } = await insertIssuedDirectPo({
      poNumber: "PO-PD-2026-0003",
      itemId: itemAId,
      brandOfferingId,
      quotationLineId: quotationLineAId,
      itemCode: "PD-ITM-A",
      itemName: "Double Landing Valve 63mm",
      quantity: "2.0000",
    });

    const manualGrnRes = await purMgr.post(
      `/api/v1/procurement/purchase-orders/${po3Id}/goods-receipts`,
      {
        vendorChallanNumber: "VCH-MANUAL-301",
        vendorChallanDate: "2026-12-22",
        deliveryLocation: "PD Tower Site",
        lines: [
          {
            purchaseOrderLineId: po3LineId,
            deliveredQuantity: "2.0000",
            acceptedQuantity: "2.0000",
            rejectedQuantity: "0.0000",
          },
        ],
      },
    );
    expect(manualGrnRes.status, JSON.stringify(manualGrnRes.body)).toBe(201);
    const manualGrnId = manualGrnRes.body.data.goodsReceipt.id as string;

    // Backfill before posting GRN fails cleanly (409 GRN_NOT_POSTED)
    const backfillBeforePost = await purMgr.post(
      `/api/v1/inventory/delivery-challans/from-grn/${manualGrnId}`,
      {},
    );
    expect(backfillBeforePost.status).toBe(409);
    expect(backfillBeforePost.body.error.code).toBe("GRN_NOT_POSTED");

    const manualGrnLineRow = await pool.query<{ id: string }>(
      `select id from goods_receipt_lines where goods_receipt_id = $1`,
      [manualGrnId],
    );
    const postGrn3Res = await store.post("/api/v1/inventory/post-grn", {
      goodsReceiptLineId: manualGrnLineRow.rows[0]!.id,
      warehouseId,
      notes: "Legacy manual direct GRN posted",
    });
    expect(postGrn3Res.status, JSON.stringify(postGrn3Res.body)).toBe(201);

    const balBeforeBackfill = await readBalancesMap();
    const itemABalBefore = balBeforeBackfill.get(boqScopeKey(itemAId, brandOfferingId))!;
    const siteBalBeforeBackfill = await pool.query<{ quantity_on_hand: string }>(
      `select quantity_on_hand from stock_balances where company_id = $1 and location_id = $2 and item_id = $3`,
      [companyId, siteLocId, itemAId],
    );

    const backfillRes = await purMgr.post(
      `/api/v1/inventory/delivery-challans/from-grn/${manualGrnId}`,
      { receiverName: "Site Eng PD" },
    );
    expect(backfillRes.status, JSON.stringify(backfillRes.body)).toBe(201);
    const backfilledDc = backfillRes.body.data.challan;
    expect(backfilledDc.sourceType).toBe("po_direct");
    expect(backfilledDc.status).toBe("verified");
    expect(backfilledDc.goodsReceiptId).toBe(manualGrnId);
    expect(backfilledDc.hasPdf).toBe(true);

    // Duplicate backfill must fail 409 Conflict
    const dupBackfill = await purMgr.post(
      `/api/v1/inventory/delivery-challans/from-grn/${manualGrnId}`,
      {},
    );
    expect(dupBackfill.status).toBe(409);

    // Zero stock movement or double-counted BOQ delivery on backfill!
    const siteBalAfterBackfill = await pool.query<{ quantity_on_hand: string }>(
      `select quantity_on_hand from stock_balances where company_id = $1 and location_id = $2 and item_id = $3`,
      [companyId, siteLocId, itemAId],
    );
    expect(siteBalAfterBackfill.rows).toEqual(siteBalBeforeBackfill.rows);

    const balAfterBackfill = await readBalancesMap();
    expect(balAfterBackfill.get(boqScopeKey(itemAId, brandOfferingId))).toEqual(
      itemABalBefore,
    );
    expect(mirAId).toBeTruthy();
  });
});
