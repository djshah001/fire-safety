import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { hashPassword } from "./core/security/password.js";
import { closeDatabase, pool } from "./infrastructure/database/db.js";
import { cleanupTestAuditEvents } from "./test-helpers/cleanupAuditEvents.js";

const origin = "http://localhost:5173";
const password = "InvHardeningPassword123!";
const emails = {
  admin: "invhard-admin@example.test",
  storekeeper: "invhard-storekeeper@example.test",
  receiver: "invhard-receiver@example.test",
  projectManager: "invhard-pm@example.test",
};

function currentIstYear(): number {
  return Number(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
    }).format(new Date()),
  );
}

function csrfFrom(response: request.Response) {
  const cookies = Array.isArray(response.headers["set-cookie"])
    ? response.headers["set-cookie"]
    : [response.headers["set-cookie"]].filter(Boolean);
  const cookie = cookies.find((value) => value?.startsWith("fs_csrf="));
  if (!cookie) throw new Error("CSRF cookie was not returned.");
  return decodeURIComponent(cookie.split(";", 1)[0]!.slice("fs_csrf=".length));
}

async function loginAs(
  app: ReturnType<typeof createApp>,
  email: string,
) {
  const agent = request.agent(app);
  const login = await agent
    .post("/api/v1/auth/login")
    .set("Origin", origin)
    .send({ email, password });
  expect(login.status).toBe(200);
  return { agent, csrf: csrfFrom(login) };
}

async function cleanup() {
  for (const table of [
    "stock_ledger_entries",
    "stock_document_lines",
    "stock_documents",
    "stock_transfer_lines",
    "stock_transfers",
    "stock_reservations",
    "stock_balances",
    "stock_locations",
    "warehouses",
    "project_members",
    "projects",
    "opportunities",
    "leads",
    "customer_contacts",
    "sites",
    "customers",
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
    "delete from document_counters where document_type in ('STOCK_DOCUMENT', 'STOCK_LEDGER_ENTRY', 'STOCK_TRANSFER', 'STOCK_RESERVATION')",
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
    await pool.query<{ id: string }>(
      "select id from companies order by created_at limit 1",
    )
  ).rows[0];
  if (!company) throw new Error("Integration company is missing.");

  const passwordHash = await hashPassword(password);
  const userIds = new Map<string, string>();
  for (const [email, name, code, role] of [
    [emails.admin, "InvHard Admin", "IH-ADM", "system_admin"],
    [emails.storekeeper, "InvHard Storekeeper", "IH-STK", "storekeeper"],
    [emails.receiver, "InvHard Receiver", "IH-RCV", "receiver"],
    [emails.projectManager, "InvHard PM", "IH-PM", "project_manager"],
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

  const adminId = userIds.get(emails.admin)!;

  // Ensure storekeeper has inventory permissions in DB to prove non-admin site_issue check enforces 403 SITE_ISSUE_ADMIN_ONLY
  await pool.query(
    `insert into role_permissions (role_id, permission_code)
     select r.id, p.code
     from roles r
     join permissions p on p.code in ('inventory.adjustment.manage', 'inventory.stock.read', 'inventory.dispatch.execute')
     where r.company_id = $1 and r.code = 'storekeeper'
     on conflict do nothing`,
    [company.id],
  );

  const service = (
    await pool.query<{ id: string }>(
      `insert into service_categories (company_id, code, name, name_normalized, created_by_user_id)
       values ($1, 'IH-SVC', 'IH Service', 'ih service', $2) returning id`,
      [company.id, adminId],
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
       values ($1, 'IH Customer', 'ih customer', $2) returning id`,
      [company.id, adminId],
    )
  ).rows[0]!;
  const contact = (
    await pool.query<{ id: string }>(
      `insert into customer_contacts (company_id, customer_id, name, phone, phone_normalized, is_primary, created_by_user_id)
       values ($1, $2, 'IH Contact', '9876500101', '+919876500101', true, $3) returning id`,
      [company.id, customer.id, adminId],
    )
  ).rows[0]!;
  const site = (
    await pool.query<{ id: string }>(
      `insert into sites (company_id, customer_id, name, address_line_1, city, country, created_by_user_id)
       values ($1, $2, 'IH Site', 'Plot 1', 'Vadodara', 'India', $3) returning id`,
      [company.id, customer.id, adminId],
    )
  ).rows[0]!;
  const lead = (
    await pool.query<{ id: string }>(
      `insert into leads (company_id, lead_number, inquiry_name, contact_name, phone, phone_normalized, source, service_category_id, purpose_id, sector_id, owner_user_id, customer_id, primary_contact_id, site_id, stage, qualification_notes, created_by_user_id)
       values ($1, 'IH-LEAD-001', 'IH Lead', 'IH Contact', '9876500101', '+919876500101', 'Integration', $2, $3, $4, $5, $6, $7, $8, 'qualified', 'Scope', $5) returning id`,
      [company.id, service.id, purpose.id, sector.id, adminId, customer.id, contact.id, site.id],
    )
  ).rows[0]!;
  const opportunity = (
    await pool.query<{ id: string }>(
      `insert into opportunities (company_id, lead_id, customer_id, primary_contact_id, site_id, title, created_by_user_id)
       values ($1, $2, $3, $4, $5, 'IH Opportunity', $6) returning id`,
      [company.id, lead.id, customer.id, contact.id, site.id, adminId],
    )
  ).rows[0]!;
  const project = (
    await pool.query<{ id: string }>(
      `insert into projects (company_id, project_number, opportunity_id, customer_id, site_id, title, status, start_date, target_completion_date, start_reason, started_by_user_id)
       values ($1, 'IH-PRJ-001', $2, $3, $4, 'IH Active Fire Project', 'started', current_date, current_date + interval '30 day', 'Integration test project', $5) returning id`,
      [company.id, opportunity.id, customer.id, site.id, adminId],
    )
  ).rows[0]!;

  const unit = (
    await pool.query<{ id: string }>(
      `insert into units (company_id, code, name, name_normalized, symbol, allow_fractional, created_by_user_id)
       values ($1, 'IH-NOS', 'Numbers', 'numbers', 'NOS', false, $2) returning id`,
      [company.id, adminId],
    )
  ).rows[0]!;
  const category = (
    await pool.query<{ id: string }>(
      `insert into item_categories (company_id, code, name, name_normalized, created_by_user_id)
       values ($1, 'IH-CAT', 'Hydrant Systems', 'hydrant systems', $2) returning id`,
      [company.id, adminId],
    )
  ).rows[0]!;
  const family = (
    await pool.query<{ id: string }>(
      `insert into item_families (company_id, code, name, name_normalized, category_id, scope_description, created_by_user_id)
       values ($1, 'IH-FAM', 'Landing Valves', 'landing valves', $2, 'Gunmetal landing valves', $3) returning id`,
      [company.id, category.id, adminId],
    )
  ).rows[0]!;
  const brand = (
    await pool.query<{ id: string }>(
      `insert into brands (company_id, code, name, name_normalized, created_by_user_id)
       values ($1, 'IH-NW', 'Newage', 'newage', $2) returning id`,
      [company.id, adminId],
    )
  ).rows[0]!;
  const item = (
    await pool.query<{ id: string }>(
      `insert into items (company_id, code, name, name_normalized, specification, category_id, family_id, unit_id, item_type, default_boq_visibility, created_by_user_id)
       values ($1, 'IH-VALVE-63', '63mm Gunmetal Landing Valve', '63mm gunmetal landing valve', 'IS 5290 Type A', $2, $3, $4, 'standard', 'customer', $5) returning id`,
      [company.id, category.id, family.id, unit.id, adminId],
    )
  ).rows[0]!;
  const otherItem = (
    await pool.query<{ id: string }>(
      `insert into items (company_id, code, name, name_normalized, specification, category_id, family_id, unit_id, item_type, default_boq_visibility, created_by_user_id)
       values ($1, 'IH-HOSE-15', 'RRL Hose 15m', 'rrl hose 15m', 'IS 636 Type A', $2, $3, $4, 'standard', 'customer', $5) returning id`,
      [company.id, category.id, family.id, unit.id, adminId],
    )
  ).rows[0]!;
  const offering = (
    await pool.query<{ id: string }>(
      `insert into item_brand_offerings (company_id, item_id, brand_id, manufacturer_model, is_preferred, created_by_user_id)
       values ($1, $2, $3, 'NW-LV-63', true, $4) returning id`,
      [company.id, item.id, brand.id, adminId],
    )
  ).rows[0]!;

  const warehouse = (
    await pool.query<{ id: string }>(
      `insert into warehouses (company_id, code, name, warehouse_type, address_line1, city, state, in_charge_user_id, is_active)
       values ($1, 'IH-MAIN', 'IH Main Central Store', 'central_warehouse', 'GIDC Plot 12', 'Vadodara', 'Gujarat', $2, 1) returning id`,
      [company.id, adminId],
    )
  ).rows[0]!;
  const mainLocation = (
    await pool.query<{ id: string }>(
      `insert into stock_locations (company_id, warehouse_id, code, name, location_type)
       values ($1, $2, 'MAIN', 'Main Warehouse Floor', 'main') returning id`,
      [company.id, warehouse.id],
    )
  ).rows[0]!;

  const year = currentIstYear();
  // Simulate seedDemo.ts un-synced counter state: pre-existing STK-DOC-YYYY-00001 and SLE-YYYY-00001..00008 with NO document_counters row
  const preDoc = (
    await pool.query<{ id: string }>(
      `insert into stock_documents (company_id, document_number, document_type, status, destination_warehouse_id, document_date, notes, posted_at, posted_by_user_id)
       values ($1, $2, 'opening_balance', 'posted', $3, current_date, 'Seeded prior opening stock', now(), $4) returning id`,
      [company.id, `STK-DOC-${year}-00001`, warehouse.id, adminId],
    )
  ).rows[0]!;
  for (let i = 1; i <= 8; i += 1) {
    await pool.query(
      `insert into stock_ledger_entries (
         company_id, entry_number, source_type, source_id, source_reference, warehouse_id, location_id, item_id, brand_offering_id, direction, quantity, balance_before, balance_after, posted_by_user_id
       )
       values (
         $1, $2, 'adjustment', gen_random_uuid(), 'SEED-ADJ', $3, $4, $5, null, 'in', '1.0000', $6::numeric, ($6::numeric + 1.0000), $7
       )`,
      [
        company.id,
        `SLE-${year}-${String(i).padStart(5, "0")}`,
        warehouse.id,
        mainLocation.id,
        otherItem.id,
        (i - 1).toFixed(4),
        adminId,
      ],
    );
  }
  await pool.query(
    `insert into stock_balances (company_id, warehouse_id, location_id, item_id, brand_offering_id, quantity_on_hand, quantity_reserved, last_movement_at)
     values ($1, $2, $3, $4, null, '8.0000', '0.0000', now())`,
    [company.id, warehouse.id, mainLocation.id, otherItem.id],
  );
  // Seeded opening ledger entry for otherItem using null brand so preDoc has ledger presence too
  await pool.query(
    `insert into stock_document_lines (company_id, stock_document_id, line_number, item_id, brand_offering_id, quantity, notes)
     values ($1, $2, 1, $3, null, '1.0000', 'Seeded line')`,
    [company.id, preDoc.id, otherItem.id],
  );

  return {
    companyId: company.id,
    year,
    adminId,
    warehouseId: warehouse.id,
    mainLocationId: mainLocation.id,
    projectId: project.id,
    itemId: item.id,
    offeringId: offering.id,
  };
}

describe("Inventory hardening: counter catch-up, opening_balance dedupe, and admin-only site_issue", () => {
  const app = createApp();
  let seeded: Awaited<ReturnType<typeof setup>>;

  beforeAll(async () => {
    seeded = await setup();
  }, 60_000);

  afterAll(async () => {
    await cleanup();
    await closeDatabase();
  }, 30_000);

  it("recovers safely past un-synced document numbers without unique constraint errors on opening_balance", async () => {
    const { agent, csrf } = await loginAs(app, emails.admin);

    const res = await agent
      .post("/api/v1/inventory/documents")
      .set("Origin", origin)
      .set("X-CSRF-Token", csrf)
      .send({
        documentType: "opening_balance",
        destinationWarehouseId: seeded.warehouseId,
        documentDate: "2026-12-18",
        notes: "Physical count post-seed without counter row",
        lines: [
          {
            itemId: seeded.itemId,
            brandOfferingId: seeded.offeringId,
            quantity: "10",
            unitRate: "4200.00",
          },
        ],
      });

    expect(res.status).toBe(201);
    expect(res.body.data.document.documentNumber).toBe(`STK-DOC-${seeded.year}-00002`);

    const ledgerRes = await pool.query<{ entry_number: string; brand_offering_id: string | null }>(
      `select entry_number, brand_offering_id
       from stock_ledger_entries
       where source_id = $1`,
      [res.body.data.document.id],
    );
    expect(ledgerRes.rows).toHaveLength(1);
    expect(ledgerRes.rows[0]!.entry_number).toBe(`SLE-${seeded.year}-00009`);
    expect(ledgerRes.rows[0]!.brand_offering_id).toBe(seeded.offeringId);

    const balRes = await pool.query<{ quantity_on_hand: string }>(
      `select quantity_on_hand::text
       from stock_balances
       where warehouse_id = $1 and location_id = $2 and item_id = $3 and brand_offering_id = $4`,
      [seeded.warehouseId, seeded.mainLocationId, seeded.itemId, seeded.offeringId],
    );
    expect(balRes.rows[0]?.quantity_on_hand).toBe("10.0000");
  });

  it("blocks duplicate opening_balance (409 OPENING_BALANCE_ALREADY_EXISTS) and duplicate document lines, while allowing adjustment", async () => {
    const { agent, csrf } = await loginAs(app, emails.admin);

    const dupOpening = await agent
      .post("/api/v1/inventory/documents")
      .set("Origin", origin)
      .set("X-CSRF-Token", csrf)
      .send({
        documentType: "opening_balance",
        destinationWarehouseId: seeded.warehouseId,
        documentDate: "2026-12-18",
        notes: "Duplicate opening attempt for same SKU and offering",
        lines: [
          {
            itemId: seeded.itemId,
            brandOfferingId: seeded.offeringId,
            quantity: "5",
          },
        ],
      });
    expect(dupOpening.status).toBe(409);
    expect(dupOpening.body.error.code).toBe("OPENING_BALANCE_ALREADY_EXISTS");

    const dupLines = await agent
      .post("/api/v1/inventory/documents")
      .set("Origin", origin)
      .set("X-CSRF-Token", csrf)
      .send({
        documentType: "adjustment",
        destinationWarehouseId: seeded.warehouseId,
        documentDate: "2026-12-18",
        notes: "Duplicate line attempt",
        lines: [
          { itemId: seeded.itemId, brandOfferingId: seeded.offeringId, quantity: "1" },
          { itemId: seeded.itemId, brandOfferingId: seeded.offeringId, quantity: "2" },
        ],
      });
    expect(dupLines.status).toBe(422);

    const adj = await agent
      .post("/api/v1/inventory/documents")
      .set("Origin", origin)
      .set("X-CSRF-Token", csrf)
      .send({
        documentType: "adjustment",
        destinationWarehouseId: seeded.warehouseId,
        documentDate: "2026-12-18",
        notes: "Verified stock adjustment (+5)",
        lines: [
          {
            itemId: seeded.itemId,
            brandOfferingId: seeded.offeringId,
            quantity: "5",
            unitRate: "4200.00",
          },
        ],
      });
    expect(adj.status).toBe(201);

    const balRes = await pool.query<{ quantity_on_hand: string }>(
      `select quantity_on_hand::text
       from stock_balances
       where warehouse_id = $1 and location_id = $2 and item_id = $3 and brand_offering_id = $4`,
      [seeded.warehouseId, seeded.mainLocationId, seeded.itemId, seeded.offeringId],
    );
    expect(balRes.rows[0]?.quantity_on_hand).toBe("15.0000");
  });

  it("blocks non-administrators (storekeeper, receiver, project_manager) from posting site_issue (403 SITE_ISSUE_ADMIN_ONLY)", async () => {
    for (const roleEmail of [
      emails.storekeeper,
      emails.receiver,
      emails.projectManager,
    ] as const) {
      const { agent, csrf } = await loginAs(app, roleEmail);
      const res = await agent
        .post("/api/v1/inventory/documents")
        .set("Origin", origin)
        .set("X-CSRF-Token", csrf)
        .send({
          documentType: "site_issue",
          sourceWarehouseId: seeded.warehouseId,
          projectId: seeded.projectId,
          documentDate: "2026-12-18",
          reason: "Non-admin attempt to bypass MIR -> DC -> POD",
          lines: [
            {
              itemId: seeded.itemId,
              brandOfferingId: seeded.offeringId,
              quantity: "1",
            },
          ],
        });
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe("SITE_ISSUE_ADMIN_ONLY");
    }
  });

  it("enforces projectId and reason >= 10 chars on admin site_issue, transfers MAIN -> SITE stock, and writes administratorOverride audit", async () => {
    const { agent, csrf } = await loginAs(app, emails.admin);

    const missingProject = await agent
      .post("/api/v1/inventory/documents")
      .set("Origin", origin)
      .set("X-CSRF-Token", csrf)
      .send({
        documentType: "site_issue",
        sourceWarehouseId: seeded.warehouseId,
        documentDate: "2026-12-18",
        reason: "Valid length emergency reason without selecting project",
        lines: [
          {
            itemId: seeded.itemId,
            brandOfferingId: seeded.offeringId,
            quantity: "2",
          },
        ],
      });
    expect(missingProject.status).toBe(422);

    const missingReason = await agent
      .post("/api/v1/inventory/documents")
      .set("Origin", origin)
      .set("X-CSRF-Token", csrf)
      .send({
        documentType: "site_issue",
        sourceWarehouseId: seeded.warehouseId,
        projectId: seeded.projectId,
        documentDate: "2026-12-18",
        reason: "short",
        lines: [
          {
            itemId: seeded.itemId,
            brandOfferingId: seeded.offeringId,
            quantity: "2",
          },
        ],
      });
    expect(missingReason.status).toBe(422);

    const validOverride = await agent
      .post("/api/v1/inventory/documents")
      .set("Origin", origin)
      .set("X-CSRF-Token", csrf)
      .send({
        documentType: "site_issue",
        sourceWarehouseId: seeded.warehouseId,
        projectId: seeded.projectId,
        documentDate: "2026-12-18",
        reason: "Urgent after-hours emergency valve replacement signed by director",
        notes: "Emergency night shift handover",
        lines: [
          {
            itemId: seeded.itemId,
            brandOfferingId: seeded.offeringId,
            quantity: "4",
            unitRate: "4200.00",
          },
        ],
      });

    expect(validOverride.status).toBe(201);
    const docId = validOverride.body.data.document.id as string;

    const mainBal = await pool.query<{ quantity_on_hand: string }>(
      `select quantity_on_hand::text
       from stock_balances
       where warehouse_id = $1 and location_id = $2 and item_id = $3 and brand_offering_id = $4`,
      [seeded.warehouseId, seeded.mainLocationId, seeded.itemId, seeded.offeringId],
    );
    expect(mainBal.rows[0]?.quantity_on_hand).toBe("11.0000");

    const siteBal = await pool.query<{ quantity_on_hand: string; location_type: string }>(
      `select sb.quantity_on_hand::text, sl.location_type::text
       from stock_balances sb
       join stock_locations sl on sl.id = sb.location_id
       where sb.warehouse_id = $1 and sl.location_type = 'site' and sl.project_id = $2 and sb.item_id = $3 and sb.brand_offering_id = $4`,
      [seeded.warehouseId, seeded.projectId, seeded.itemId, seeded.offeringId],
    );
    expect(siteBal.rows).toHaveLength(1);
    expect(siteBal.rows[0]!.quantity_on_hand).toBe("4.0000");

    const ledgerRes = await pool.query<{ direction: string; location_type: string; quantity: string }>(
      `select sle.direction::text, sl.location_type::text, sle.quantity::text
       from stock_ledger_entries sle
       join stock_locations sl on sl.id = sle.location_id
       where sle.source_id = $1
       order by sle.direction`,
      [docId],
    );
    expect(ledgerRes.rows).toEqual([
      { direction: "in", location_type: "site", quantity: "4.0000" },
      { direction: "out", location_type: "main", quantity: "4.0000" },
    ]);

    const auditRes = await pool.query<{
      action: string;
      metadata: { administratorOverride?: boolean; reason?: string; projectId?: string };
    }>(
      `select action, metadata
       from audit_events
       where target_id = $1 and action = 'inventory.stock_document_site_issue_override'`,
      [docId],
    );
    expect(auditRes.rows).toHaveLength(1);
    expect(auditRes.rows[0]!.metadata.administratorOverride).toBe(true);
    expect(auditRes.rows[0]!.metadata.reason).toContain("Urgent after-hours");
    expect(auditRes.rows[0]!.metadata.projectId).toBe(seeded.projectId);
  });
});
