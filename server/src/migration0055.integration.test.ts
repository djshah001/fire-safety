import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { hashPassword } from "./core/security/password.js";
import { closeDatabase, pool } from "./infrastructure/database/db.js";
import { quotationService } from "./modules/engineering/quotation.service.js";
import { cleanupTestAuditEvents } from "./test-helpers/cleanupAuditEvents.js";

const origin = "http://localhost:5173";
const password = "Migration0055Password123!";
const emails = {
  engineer: "m55-engineer@example.test",
  manager: "m55-manager@example.test",
};

function csrfFrom(response: request.Response) {
  const cookies = Array.isArray(response.headers["set-cookie"])
    ? response.headers["set-cookie"]
    : [response.headers["set-cookie"]].filter(Boolean);
  const cookie = cookies.find((value) => value?.startsWith("fs_csrf="));
  if (!cookie) throw new Error("CSRF cookie was not returned.");
  return decodeURIComponent(cookie.split(";", 1)[0]!.slice("fs_csrf=".length));
}

async function cleanup() {
  for (const table of [
    "material_issue_request_lines",
    "material_issue_requests",
    "stock_ledger_entries",
    "stock_document_lines",
    "stock_documents",
    "stock_reservations",
    "stock_balances",
    "stock_locations",
    "warehouses",
    "procurement_requisition_lines",
    "procurement_requisitions",
    "project_commercial_baselines",
    "project_design_baselines",
    "project_members",
    "projects",
    "quotation_customer_decisions",
    "quotation_issue_documents",
    "quotation_review_actions",
    "quotation_revision_contributors",
    "quotation_lines",
    "quotation_revisions",
    "quotations",
    "boq_review_actions",
    "boq_revision_contributors",
    "estimate_cost_lines",
    "boq_lines",
    "boq_revisions",
    "design_customer_decisions",
    "design_review_actions",
    "design_revision_files",
    "survey_revision_files",
    "survey_revisions",
    "design_package_revisions",
    "design_jobs",
    "opportunity_members",
    "opportunities",
    "lead_members",
    "leads",
    "customer_members",
    "customer_addresses",
    "customer_contacts",
    "sites",
    "customers",
    "item_default_accessories",
    "item_rate_versions",
    "item_brand_offerings",
    "items",
    "item_families",
    "brands",
    "item_categories",
    "units",
    "service_categories",
  ]) {
    await pool.query(`delete from ${table}`);
  }
  await pool.query(
    "delete from document_counters where document_type in ('REQUISITION', 'RFQ', 'MIR', 'STOCK_DOCUMENT', 'QUOTATION')",
  );
  await pool.query("delete from notifications");
  await cleanupTestAuditEvents(pool);
  await pool.query("delete from auth_sessions");
  await pool.query("delete from users where email_normalized = any($1)", [
    Object.values(emails),
  ]);
}

async function setup() {
  await cleanup();
  const company = (
    await pool.query<{ id: string }>("select id from companies order by created_at limit 1")
  ).rows[0];
  if (!company) throw new Error("Integration company is missing.");

  const passwordHash = await hashPassword(password);
  const userIds = new Map<string, string>();
  for (const [email, name, code, role] of [
    [emails.engineer, "M55 Engineer", "M55-ENG", "design_engineer"],
    [emails.manager, "M55 Admin Manager", "M55-ADM", "system_admin"],
  ] as const) {
    const user = await pool.query<{ id: string }>(
      `insert into users (company_id, employee_code, name, email, email_normalized, password_hash, status, must_change_password)
       values ($1, $2, $3, $4, $4, $5, 'active', false) returning id`,
      [company.id, code, name, email, passwordHash],
    );
    userIds.set(email, user.rows[0]!.id);
    await pool.query(
      `insert into user_role_assignments (company_id, user_id, role_id)
       select $1, $2, id from roles where company_id = $1 and code = $3`,
      [company.id, user.rows[0]!.id, role],
    );
  }
  const engineerId = userIds.get(emails.engineer)!;
  const managerId = userIds.get(emails.manager)!;

  // Assign purchase_executive in addition to design_engineer so engineer can create requisitions/MIRs (non-admin B-09 test)
  await pool.query(
    `insert into user_role_assignments (company_id, user_id, role_id)
     select $1, $2, id from roles where company_id = $1 and code = 'purchase_executive'
     on conflict do nothing`,
    [company.id, engineerId],
  );

  const service = (
    await pool.query<{ id: string }>(
      `insert into service_categories (company_id, code, name, name_normalized, created_by_user_id)
       values ($1, 'M55-SVC', 'M55 Service', 'm55 service', $2) returning id`,
      [company.id, managerId],
    )
  ).rows[0]!;
  const purpose = (
    await pool.query<{ id: string }>(
      `select id from lead_purposes where company_id = $1 and code = 'NEW_PROJECT'`,
      [company.id],
    )
  ).rows[0]!;
  const sector = (
    await pool.query<{ id: string }>(
      `select id from market_sectors where company_id = $1 and code = 'INDUSTRIAL'`,
      [company.id],
    )
  ).rows[0]!;
  const customer = (
    await pool.query<{ id: string }>(
      `insert into customers (company_id, display_name, display_name_normalized, created_by_user_id)
       values ($1, 'M55 Customer', 'm55 customer', $2) returning id`,
      [company.id, managerId],
    )
  ).rows[0]!;
  const contact = (
    await pool.query<{ id: string }>(
      `insert into customer_contacts (company_id, customer_id, name, phone, phone_normalized, is_primary, created_by_user_id)
       values ($1, $2, 'M55 Contact', '9876505500', '+919876505500', true, $3) returning id`,
      [company.id, customer.id, managerId],
    )
  ).rows[0]!;
  const site = (
    await pool.query<{ id: string }>(
      `insert into sites (company_id, customer_id, name, address_line_1, city, country, created_by_user_id)
       values ($1, $2, 'M55 Site', 'Plot 55', 'Vadodara', 'India', $3) returning id`,
      [company.id, customer.id, managerId],
    )
  ).rows[0]!;
  const lead = (
    await pool.query<{ id: string }>(
      `insert into leads (company_id, lead_number, inquiry_name, contact_name, phone, phone_normalized, source, service_category_id, purpose_id, sector_id, owner_user_id, customer_id, primary_contact_id, site_id, stage, qualification_notes, created_by_user_id)
       values ($1, 'M55-LEAD-001', 'M55 Lead', 'M55 Contact', '9876505500', '+919876505500', 'Integration', $2, $3, $4, $5, $6, $7, $8, 'design_authorized', 'Scope', $5) returning id`,
      [company.id, service.id, purpose.id, sector.id, managerId, customer.id, contact.id, site.id],
    )
  ).rows[0]!;
  const opportunity = (
    await pool.query<{ id: string }>(
      `insert into opportunities (company_id, lead_id, customer_id, primary_contact_id, site_id, title, created_by_user_id)
       values ($1, $2, $3, $4, $5, 'M55 Opp', $6) returning id`,
      [company.id, lead.id, customer.id, contact.id, site.id, managerId],
    )
  ).rows[0]!;
  const job = (
    await pool.query<{ id: string }>(
      `insert into design_jobs (company_id, lead_id, opportunity_id, title, status, designer_user_id, design_head_user_id, authorization_notes, authorized_by_user_id, designer_assigned_at, design_due_at, designer_completed_at)
       values ($1, $2, $3, 'M55 Design', 'customer_approved', $4, $5, 'Sync BOQ test', $5, now() - interval '1 day', now() + interval '1 day', now()) returning id`,
      [company.id, lead.id, opportunity.id, engineerId, managerId],
    )
  ).rows[0]!;
  const designRev = (
    await pool.query<{ id: string }>(
      `insert into design_package_revisions (company_id, design_job_id, revision_number, title, change_summary, status, created_by_user_id, submitted_by_user_id, submitted_at)
       values ($1, $2, 1, 'M55 Design Rev 1', 'Initial', 'customer_approved', $3, $3, now()) returning id`,
      [company.id, job.id, engineerId],
    )
  ).rows[0]!;
  const designDecision = (
    await pool.query<{ id: string }>(
      `insert into design_customer_decisions (company_id, revision_id, decision, evidence_reference, recorded_by_user_id)
       values ($1, $2, 'approved', 'Customer signed', $3) returning id`,
      [company.id, designRev.id, managerId],
    )
  ).rows[0]!;

  const unit = (
    await pool.query<{ id: string }>(
      `insert into units (company_id, code, name, name_normalized, symbol, allow_fractional, created_by_user_id)
       values ($1, 'M55-NOS', 'Numbers', 'numbers', 'NOS', false, $2) returning id`,
      [company.id, managerId],
    )
  ).rows[0]!;
  const category = (
    await pool.query<{ id: string }>(
      `insert into item_categories (company_id, code, name, name_normalized, created_by_user_id)
       values ($1, 'M55-CAT', 'Fire Equipment', 'fire equipment', $2) returning id`,
      [company.id, managerId],
    )
  ).rows[0]!;

  const parentItem = (
    await pool.query<{ id: string }>(
      `insert into items (company_id, code, name, name_normalized, specification, category_id, unit_id, item_type, default_boq_visibility, created_by_user_id)
       values ($1, 'M55-DET', 'Smoke Detector', 'smoke detector', 'Photoelectric detector', $2, $3, 'standard', 'customer', $4) returning id`,
      [company.id, category.id, unit.id, managerId],
    )
  ).rows[0]!;
  const accessoryItem = (
    await pool.query<{ id: string }>(
      `insert into items (company_id, code, name, name_normalized, specification, category_id, unit_id, item_type, default_boq_visibility, created_by_user_id)
       values ($1, 'M55-BASE', 'Mounting Base', 'mounting base', 'ABS twist-lock base', $2, $3, 'standard', 'internal_bundled', $4) returning id`,
      [company.id, category.id, unit.id, managerId],
    )
  ).rows[0]!;
  const consumableItem = (
    await pool.query<{ id: string }>(
      `insert into items (company_id, code, name, name_normalized, specification, category_id, unit_id, item_type, default_boq_visibility, created_by_user_id)
       values ($1, 'M55-GLUE', 'PVC Solvent Cement', 'pvc solvent cement', '100ml tin', $2, $3, 'consumable', 'internal_bundled', $4) returning id`,
      [company.id, category.id, unit.id, managerId],
    )
  ).rows[0]!;

  // Draft BOQ revision for inline sync test
  const draftBoq = (
    await pool.query<{ id: string; row_version: number }>(
      `insert into boq_revisions (company_id, design_job_id, design_revision_id, revision_number, title, change_summary, status, created_by_user_id)
       values ($1, $2, $3, 1, 'M55 Inline BOQ', 'Sync test', 'draft', $4) returning id, row_version`,
      [company.id, job.id, designRev.id, engineerId],
    )
  ).rows[0]!;

  // Separate approved BOQ + accepted quotation + active project for Quotation PDF & Lane 2 Consumables + P&L
  const approvedBoq = (
    await pool.query<{ id: string }>(
      `insert into boq_revisions (company_id, design_job_id, design_revision_id, revision_number, title, change_summary, status, created_by_user_id, submitted_by_user_id, submitted_at)
       values ($1, $2, $3, 2, 'M55 Approved BOQ', 'Approved', 'approved', $4, $4, now()) returning id`,
      [company.id, job.id, designRev.id, engineerId],
    )
  ).rows[0]!;
  const approvedParentBoqLine = (
    await pool.query<{ id: string }>(
      `insert into boq_lines (company_id, boq_revision_id, line_number, section, item_id, item_code_snapshot, item_name_snapshot, specification_snapshot, unit_id, unit_symbol_snapshot, quantity, line_visibility)
       values ($1, $2, 1, 'Detection', $3, 'M55-DET', 'Smoke Detector', 'Photoelectric detector', $4, 'NOS', '10.0000', 'customer') returning id`,
      [company.id, approvedBoq.id, parentItem.id, unit.id],
    )
  ).rows[0]!;
  const approvedChildBoqLine = (
    await pool.query<{ id: string }>(
      `insert into boq_lines (company_id, boq_revision_id, line_number, section, item_id, item_code_snapshot, item_name_snapshot, specification_snapshot, unit_id, unit_symbol_snapshot, quantity, parent_line_id, line_visibility)
       values ($1, $2, 2, 'Detection', $3, 'M55-BASE', 'Mounting Base', 'ABS twist-lock base', $4, 'NOS', '10.0000', $5, 'internal_bundled') returning id`,
      [company.id, approvedBoq.id, accessoryItem.id, unit.id, approvedParentBoqLine.id],
    )
  ).rows[0]!;

  const brand = (
    await pool.query<{ id: string }>(
      `insert into brands (company_id, code, name, name_normalized, status, created_by_user_id)
       values ($1, 'M55-BR', 'Apollo', 'apollo', 'active', $2) returning id`,
      [company.id, managerId],
    )
  ).rows[0]!;
  const parentOffering = (
    await pool.query<{ id: string }>(
      `insert into item_brand_offerings (company_id, item_id, brand_id, manufacturer_model, manufacturer_sku, is_preferred, status, created_by_user_id)
       values ($1, $2, $3, 'AP-DET', 'SKU-DET', true, 'active', $4) returning id`,
      [company.id, parentItem.id, brand.id, managerId],
    )
  ).rows[0]!;
  const accOffering = (
    await pool.query<{ id: string }>(
      `insert into item_brand_offerings (company_id, item_id, brand_id, manufacturer_model, manufacturer_sku, is_preferred, status, created_by_user_id)
       values ($1, $2, $3, 'AP-BASE', 'SKU-BASE', true, 'active', $4) returning id`,
      [company.id, accessoryItem.id, brand.id, managerId],
    )
  ).rows[0]!;
  const consOffering = (
    await pool.query<{ id: string }>(
      `insert into item_brand_offerings (company_id, item_id, brand_id, manufacturer_model, manufacturer_sku, is_preferred, status, created_by_user_id)
       values ($1, $2, $3, 'AP-GLUE', 'SKU-GLUE', true, 'active', $4) returning id`,
      [company.id, consumableItem.id, brand.id, managerId],
    )
  ).rows[0]!;

  const quotation = (
    await pool.query<{ id: string }>(
      `insert into quotations (company_id, design_job_id, opportunity_id, quotation_number, created_by_user_id)
       values ($1, $2, $3, 'M55-QTN-001', $4) returning id`,
      [company.id, job.id, opportunity.id, managerId],
    )
  ).rows[0]!;
  const acceptedQuoteRev = (
    await pool.query<{ id: string }>(
      `insert into quotation_revisions (company_id, quotation_id, boq_revision_id, revision_number, status, title, customer_name_snapshot, currency, validity_days, grand_total, subtotal, exclusions, delivery_terms, payment_terms, created_by_user_id, submitted_by_user_id, submitted_at, approved_by_user_id, approved_at, issued_by_user_id, issued_at)
       values ($1, $2, $3, 1, 'accepted', 'M55 Accepted Quote', 'M55 Customer', 'INR', 7, '10000.00', '10000.00', 'Standard', '14 days', '100%', $4, $4, now(), $5, now(), $5, now()) returning id`,
      [company.id, quotation.id, approvedBoq.id, engineerId, managerId],
    )
  ).rows[0]!;

  const qParentLine = (
    await pool.query<{ id: string }>(
      `insert into quotation_lines (company_id, quotation_revision_id, boq_line_id, line_number, section_snapshot, item_code_snapshot, item_name_snapshot, specification_snapshot, brand_id, brand_name_snapshot, offering_id, manufacturer_model_snapshot, manufacturer_sku_snapshot, unit_symbol_snapshot, quantity, unit_rate, supply_rate, miscellaneous_rate, quoted_unit_rate, line_subtotal, line_total, line_visibility, bundle_pricing_mode)
       values ($1, $2, $3, 1, 'Detection', 'M55-DET', 'Smoke Detector', 'Photoelectric detector', $4, 'Apollo', $5, 'AP-DET', 'SKU-DET', 'NOS', '10.0000', '800.00', '800.0000', '50.0000', '800.0000', '8000.00', '8000.00', 'customer', 'rollup_children') returning id`,
      [company.id, acceptedQuoteRev.id, approvedParentBoqLine.id, brand.id, parentOffering.id],
    )
  ).rows[0]!;
  await pool.query(
    `insert into quotation_lines (company_id, quotation_revision_id, boq_line_id, line_number, section_snapshot, item_code_snapshot, item_name_snapshot, specification_snapshot, brand_id, brand_name_snapshot, offering_id, manufacturer_model_snapshot, manufacturer_sku_snapshot, unit_symbol_snapshot, quantity, unit_rate, supply_rate, quoted_unit_rate, line_subtotal, line_total, parent_line_id, line_visibility, bundle_pricing_mode)
     values ($1, $2, $3, 2, 'Detection', 'M55-BASE', 'Mounting Base', 'ABS twist-lock base', $4, 'Apollo', $5, 'AP-BASE', 'SKU-BASE', 'NOS', '10.0000', '200.00', '200.0000', '200.0000', '2000.00', '2000.00', $6, 'internal_bundled', 'rollup_children')`,
    [company.id, acceptedQuoteRev.id, approvedChildBoqLine.id, brand.id, accOffering.id, qParentLine.id],
  );
  const qDecision = (
    await pool.query<{ id: string }>(
      `insert into quotation_customer_decisions (company_id, quotation_revision_id, decision, evidence_reference, recorded_by_user_id)
       values ($1, $2, 'accepted', 'PO Signed', $3) returning id`,
      [company.id, acceptedQuoteRev.id, managerId],
    )
  ).rows[0]!;

  const project = (
    await pool.query<{ id: string }>(
      `insert into projects (company_id, project_number, opportunity_id, customer_id, site_id, title, start_date, target_completion_date, start_reason, started_by_user_id)
       values ($1, 'M55-PRJ-001', $2, $3, $4, 'M55 Project', current_date, current_date + 30, 'Test', $5) returning id`,
      [company.id, opportunity.id, customer.id, site.id, managerId],
    )
  ).rows[0]!;
  for (const [uid, role] of [
    [engineerId, "purchase"],
    [managerId, "purchase"],
  ] as const) {
    await pool.query(
      `insert into project_members (company_id, project_id, user_id, role, assigned_by_user_id) values ($1, $2, $3, $4, $5)`,
      [company.id, project.id, uid, role, managerId],
    );
  }
  await pool.query(
    `insert into project_design_baselines (company_id, project_id, design_job_id, design_revision_id, design_customer_decision_id, customer_evidence_snapshot, created_by_user_id)
     values ($1, $2, $3, $4, $5, 'Customer signed', $6)`,
    [company.id, project.id, job.id, designRev.id, designDecision.id, managerId],
  );
  await pool.query(
    `insert into project_commercial_baselines (company_id, project_id, quotation_revision_id, quotation_customer_decision_id, customer_evidence_snapshot, original_contract_value, revised_contract_value, accepted_at, created_by_user_id)
     values ($1, $2, $3, $4, 'PO Signed', '10000.00', '10000.00', now(), $5)`,
    [company.id, project.id, acceptedQuoteRev.id, qDecision.id, managerId],
  );

  // Warehouse + MAIN location + Stock balance for consumable MIR test
  const warehouse = (
    await pool.query<{ id: string }>(
      `insert into warehouses (company_id, code, name, warehouse_type, address_line1, city, state, is_active)
       values ($1, 'M55-WH', 'Main Warehouse', 'central_warehouse', 'GIDC Plot 55', 'Vadodara', 'Gujarat', 1) returning id`,
      [company.id],
    )
  ).rows[0]!;
  const mainLoc = (
    await pool.query<{ id: string }>(
      `insert into stock_locations (company_id, warehouse_id, code, name, location_type, is_active)
       values ($1, $2, 'MAIN', 'Main Bin', 'main', 1) returning id`,
      [company.id, warehouse.id],
    )
  ).rows[0]!;
  await pool.query(
    `insert into stock_balances (company_id, warehouse_id, location_id, item_id, brand_offering_id, quantity_on_hand, quantity_reserved)
     values ($1, $2, $3, $4, $5, '50.0000', '0.0000')`,
    [company.id, warehouse.id, mainLoc.id, consumableItem.id, consOffering.id],
  );
  await pool.query(
    `insert into stock_balances (company_id, warehouse_id, location_id, item_id, brand_offering_id, quantity_on_hand, quantity_reserved)
     values ($1, $2, $3, $4, $5, '20.0000', '0.0000')`,
    [company.id, warehouse.id, mainLoc.id, parentItem.id, parentOffering.id],
  );

  return {
    companyId: company.id,
    engineerId,
    managerId,
    unitId: unit.id,
    parentItemId: parentItem.id,
    accessoryItemId: accessoryItem.id,
    consumableItemId: consumableItem.id,
    consOfferingId: consOffering.id,
    draftBoqId: draftBoq.id,
    draftBoqVersion: draftBoq.row_version,
    jobId: job.id,
    acceptedQuoteRevId: acceptedQuoteRev.id,
    projectId: project.id,
    warehouseId: warehouse.id,
  };
}

async function login(app: ReturnType<typeof createApp>, email: string) {
  const agent = request.agent(app);
  const res = await agent.post("/api/v1/auth/login").set("Origin", origin).send({ email, password });
  expect(res.status).toBe(200);
  return { agent, csrf: csrfFrom(res) };
}

describe("Migration 0055 — Bundled Accessories, Site Consumables & Inline BOQ Editor", () => {
  let fx: Awaited<ReturnType<typeof setup>>;

  beforeAll(async () => {
    fx = await setup();
  });

  afterAll(async () => {
    await cleanup();
    await closeDatabase();
  });

  it("manages item default accessories, enforces self-link constraint, and builds customer-rollup quotation document", async () => {
    const app = createApp();
    const manager = await login(app, emails.manager);

    // Self-item CHECK constraint enforced at PostgreSQL level
    await expect(
      pool.query(
        `insert into item_default_accessories (company_id, parent_item_id, child_item_id, default_qty_per_unit)
         values ($1, $2, $2, '1.0000')`,
        [fx.companyId, fx.parentItemId],
      ),
    ).rejects.toThrow();

    // CRUD PUT + GET default accessories
    const putAccRes = await manager.agent
      .put(`/api/v1/masters/items/${fx.parentItemId}/default-accessories`)
      .set("Origin", origin)
      .set("X-CSRF-Token", manager.csrf)
      .send({
        accessories: [
          {
            childItemId: fx.accessoryItemId,
            defaultQtyPerUnit: "1.0000",
            notes: "Twist base per detector",
            sortOrder: 1,
          },
        ],
      });
    expect(putAccRes.status).toBe(200);
    expect(putAccRes.body.data.accessories).toHaveLength(1);
    expect(putAccRes.body.data.accessories[0]).toMatchObject({
      childItemId: fx.accessoryItemId,
      childItemCode: "M55-BASE",
      defaultQtyPerUnit: "1.0000",
    });

    // Customer PDF strips internal_bundled lines while preserving exact paisa grandTotal
    const previewRes = await manager.agent
      .get(`/api/v1/engineering/design-jobs/${fx.jobId}/quotations/${fx.acceptedQuoteRevId}/preview.pdf`);
    expect(previewRes.status).toBe(200);
    expect(previewRes.headers["content-type"]).toContain("application/pdf");

    const revDb = (await pool.query("select * from quotation_revisions where id = $1", [fx.acceptedQuoteRevId])).rows[0]!;
    const lineDbRows = (await pool.query(
      `select id, company_id as "companyId", quotation_revision_id as "quotationRevisionId", boq_line_id as "boqLineId",
              parent_line_id as "parentLineId", line_visibility as "lineVisibility", bundle_pricing_mode as "bundlePricingMode",
              line_number as "lineNumber", section_snapshot as "sectionSnapshot", item_code_snapshot as "itemCodeSnapshot",
              item_name_snapshot as "itemNameSnapshot", specification_snapshot as "specificationSnapshot",
              brand_id as "brandId", brand_name_snapshot as "brandNameSnapshot", offering_id as "offeringId",
              manufacturer_model_snapshot as "manufacturerModelSnapshot", manufacturer_sku_snapshot as "manufacturerSkuSnapshot",
              unit_symbol_snapshot as "unitSymbolSnapshot", quantity, unit_rate as "unitRate",
              supply_rate as "supplyRate", labour_rate as "labourRate", miscellaneous_rate as "miscellaneousRate",
              markup_percent as "markupPercent", markup_amount as "markupAmount", quoted_unit_rate as "quotedUnitRate",
              discount_amount as "discountAmount", line_subtotal as "lineSubtotal", line_total as "lineTotal"
       from quotation_lines where quotation_revision_id = $1 order by line_number`,
      [fx.acceptedQuoteRevId],
    )).rows;
    const pdfDoc = (quotationService as unknown as {
      document: (
        revision: unknown,
        quotationNumber: string,
        lines: unknown,
        hideBundledChildren: boolean,
      ) => {
        lines: Array<{ itemCode: string; quotedUnitRate: string; lineTotal: string }>;
        grandTotal: string;
      };
    }).document(
      {
        documentDetails: revDb.document_details,
        revisionNumber: revDb.revision_number,
        customerNameSnapshot: revDb.customer_name_snapshot,
        title: revDb.title,
        currency: revDb.currency,
        validityDays: revDb.validity_days,
        exclusions: revDb.exclusions,
        deliveryTerms: revDb.delivery_terms,
        paymentTerms: revDb.payment_terms,
        calculationVersion: revDb.calculation_version,
        roundingVersion: revDb.rounding_version,
        taxLabel: revDb.tax_label,
        subtotal: revDb.subtotal,
        lineDiscountTotal: revDb.line_discount_total,
        additionalDiscount: revDb.additional_discount,
        taxAmount: revDb.tax_amount,
        roundingAdjustment: revDb.rounding_adjustment,
        grandTotal: revDb.grand_total,
      } as never,
      "M55-QTN-001",
      lineDbRows as never,
      true,
    );
    expect(pdfDoc.lines).toHaveLength(1);
    expect(pdfDoc.lines[0]!.itemCode).toBe("M55-DET");
    expect(pdfDoc.lines[0]!.quotedUnitRate).toBe("1000.0000");
    expect(pdfDoc.lines[0]!.lineTotal).toBe("10000.00");
    expect(pdfDoc.grandTotal).toBe("10000.00");
  });

  it("synchronizes nested depth-1 BOQ lines atomically with optimistic concurrency", async () => {
    const app = createApp();
    const engineer = await login(app, emails.engineer);

    // Reject depth > 1 (internal_bundled nested under another internal_bundled)
    const depth2Res = await engineer.agent
      .put(`/api/v1/engineering/boqs/${fx.draftBoqId}/lines`)
      .set("Origin", origin)
      .set("X-CSRF-Token", engineer.csrf)
      .send({
        rowVersion: fx.draftBoqVersion,
        lines: [
          {
            clientId: "p-1",
            parentClientId: null,
            sectionName: "Detection",
            itemId: fx.parentItemId,
            unitId: fx.unitId,
            quantity: "5",
            lineVisibility: "customer",
            sortOrder: 1,
          },
          {
            clientId: "c-1",
            parentClientId: "p-1",
            sectionName: "Detection",
            itemId: fx.accessoryItemId,
            unitId: fx.unitId,
            quantity: "5",
            lineVisibility: "internal_bundled",
            sortOrder: 2,
          },
          {
            clientId: "gc-1",
            parentClientId: "c-1",
            sectionName: "Detection",
            itemId: fx.consumableItemId,
            unitId: fx.unitId,
            quantity: "5",
            lineVisibility: "internal_bundled",
            sortOrder: 3,
          },
        ],
      });
    expect(depth2Res.status).toBe(422);

    // Valid atomic 2-pass sync creating parent + depth-1 child
    const syncRes = await engineer.agent
      .put(`/api/v1/engineering/boqs/${fx.draftBoqId}/lines`)
      .set("Origin", origin)
      .set("X-CSRF-Token", engineer.csrf)
      .send({
        rowVersion: fx.draftBoqVersion,
        lines: [
          {
            clientId: "p-1",
            parentClientId: null,
            sectionName: "Detection",
            itemId: fx.parentItemId,
            unitId: fx.unitId,
            quantity: "5",
            lineVisibility: "customer",
            notes: "Ground floor",
            sortOrder: 1,
          },
          {
            clientId: "c-1",
            parentClientId: "p-1",
            sectionName: "Detection",
            itemId: fx.accessoryItemId,
            unitId: fx.unitId,
            quantity: "5",
            lineVisibility: "internal_bundled",
            notes: "Included base",
            sortOrder: 2,
          },
        ],
      });
    expect(syncRes.status).toBe(200);
    expect(syncRes.body.data.technicalLines).toHaveLength(2);
    const [savedParent, savedChild] = syncRes.body.data.technicalLines;
    expect(savedParent.parentLineId).toBeNull();
    expect(savedParent.lineVisibility).toBe("customer");
    expect(savedChild.parentLineId).toBe(savedParent.id);
    expect(savedChild.lineVisibility).toBe("internal_bundled");

    // Stale rowVersion triggers 409 Conflict
    const staleRes = await engineer.agent
      .put(`/api/v1/engineering/boqs/${fx.draftBoqId}/lines`)
      .set("Origin", origin)
      .set("X-CSRF-Token", engineer.csrf)
      .send({
        rowVersion: fx.draftBoqVersion,
        lines: [],
      });
    expect(staleRes.status).toBe(409);
  });

  it("enforces site_consumable rules, non-consumable exception audit, B-09 approval, and Project P&L reporting", async () => {
    const app = createApp();
    const engineer = await login(app, emails.engineer);
    const manager = await login(app, emails.manager);

    // 1. Standard item in site_consumable requisition without exception -> 422 NON_CONSUMABLE_REQUIRES_EXCEPTION
    const blockedReq = await engineer.agent
      .post("/api/v1/procurement/requisitions")
      .set("Origin", origin)
      .set("X-CSRF-Token", engineer.csrf)
      .send({
        projectId: fx.projectId,
        requestCategory: "site_consumable",
        reason: "Emergency mounting clamp",
        title: "Blocked non-consumable req",
        purchaseManagerUserId: fx.managerId,
        requiredBy: "2030-12-31",
        deliveryLocation: "Vadodara Site",
        lines: [{ itemId: fx.parentItemId, quantity: "1.0000" }],
      });
    expect(blockedReq.status).toBe(422);
    expect(blockedReq.body.error.code).toBe("NON_CONSUMABLE_REQUIRES_EXCEPTION");

    // 2. Consumable item in site_consumable requisition starts in pending_approval
    const createReq = await engineer.agent
      .post("/api/v1/procurement/requisitions")
      .set("Origin", origin)
      .set("X-CSRF-Token", engineer.csrf)
      .send({
        projectId: fx.projectId,
        requestCategory: "site_consumable",
        reason: "Conduit joint sealing",
        title: "Glue requisition",
        purchaseManagerUserId: fx.managerId,
        requiredBy: "2030-12-31",
        deliveryLocation: "Vadodara Site",
        lines: [{ itemId: fx.consumableItemId, quantity: "4.0000" }],
      });
    expect(createReq.status).toBe(201);
    expect(createReq.body.data.requisition.status).toBe("pending_approval");
    expect(createReq.body.data.consumablesBudgetSummary).toBeUndefined();
    const reqId = createReq.body.data.requisition.id as string;

    // 3. B-09 anti-self-approval blocks engineer from approving own requisition
    const selfApproveReq = await engineer.agent
      .post(`/api/v1/procurement/requisitions/${reqId}/approve`)
      .set("Origin", origin)
      .set("X-CSRF-Token", engineer.csrf)
      .send({ decision: "approved", notes: "Self check" });
    expect(selfApproveReq.status).toBe(403);

    // 4. Manager approves -> transitions to open
    const peerApproveReq = await manager.agent
      .post(`/api/v1/procurement/requisitions/${reqId}/approve`)
      .set("Origin", origin)
      .set("X-CSRF-Token", manager.csrf)
      .send({ decision: "approved", notes: "Approved for site" });
    expect(peerApproveReq.status).toBe(200);
    expect(peerApproveReq.body.data.requisition.status).toBe("open");

    // 5. Manager exception override on standard item in site_consumable requisition writes audit event
    const exceptionReq = await manager.agent
      .post("/api/v1/procurement/requisitions")
      .set("Origin", origin)
      .set("X-CSRF-Token", manager.csrf)
      .send({
        projectId: fx.projectId,
        requestCategory: "site_consumable",
        reason: "Replace broken base during testing",
        nonConsumableExceptionReason: "Approved site breakage replacement",
        title: "Exception req",
        purchaseManagerUserId: fx.managerId,
        requiredBy: "2030-12-31",
        deliveryLocation: "Vadodara Site",
        lines: [{ itemId: fx.parentItemId, quantity: "1.0000" }],
      });
    expect(exceptionReq.status).toBe(201);
    const auditRow = await pool.query<{ action: string }>(
      `select action from audit_events where target_id = $1 and action = 'procurement.non_consumable_exception'`,
      [exceptionReq.body.data.requisition.id],
    );
    expect(auditRow.rows).toHaveLength(1);

    // 6. Site Consumable MIR: creates pending_approval, blocks self-approval, approves by peer
    const createMir = await engineer.agent
      .post("/api/v1/inventory/material-issue-requests")
      .set("Origin", origin)
      .set("X-CSRF-Token", engineer.csrf)
      .send({
        warehouseId: fx.warehouseId,
        projectId: fx.projectId,
        requestCategory: "site_consumable",
        reason: "Site conduit sealing tins",
        notes: "Urgent need",
        lines: [
          {
            itemId: fx.consumableItemId,
            brandOfferingId: fx.consOfferingId,
            unitId: fx.unitId,
            requestedQty: "2.0000",
          },
        ],
      });
    expect(createMir.status).toBe(201);
    expect(createMir.body.data.request.status).toBe("pending_approval");
    expect(createMir.body.data.request.requestCategory).toBe("site_consumable");
    const mirId = createMir.body.data.request.id as string;

    const selfApproveMir = await engineer.agent
      .post(`/api/v1/inventory/material-issue-requests/${mirId}/approve`)
      .set("Origin", origin)
      .set("X-CSRF-Token", engineer.csrf)
      .send({ decision: "approved" });
    expect(selfApproveMir.status).toBe(403);

    const peerApproveMir = await manager.agent
      .post(`/api/v1/inventory/material-issue-requests/${mirId}/approve`)
      .set("Origin", origin)
      .set("X-CSRF-Token", manager.csrf)
      .send({ decision: "approved", notes: "Verified" });
    expect(peerApproveMir.status).toBe(200);
    expect(peerApproveMir.body.data.request.status).toBe("ready_for_dispatch");

    // 7. Project P&L exposes misc allowance & bundle/consumable fields
    const pnlRes = await manager.agent.get(`/api/v1/finance/projects/${fx.projectId}/pnl`);
    expect(pnlRes.status).toBe(200);
    expect(pnlRes.body.data.pnl.costs).toMatchObject({
      projectMiscAllowance: "500.00",
      siteConsumablePoCost: "0.00",
      siteConsumableMirCost: "0.00",
      projectMaterialCost: "0.00",
      consumablesSpent: "0.00",
    });
    expect(pnlRes.body.data.pnl.bundleCostVariances).toHaveLength(1);
    expect(pnlRes.body.data.pnl.bundleCostVariances[0]).toMatchObject({
      itemCode: "M55-DET",
      quotedRevenue: "10000.00",
      childCount: 1,
      bundlePricingMode: "rollup_children",
    });
  });
});
