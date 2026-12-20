import request from "supertest";
import ExcelJS from "exceljs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { hashPassword } from "./core/security/password.js";
import { closeDatabase, db, pool } from "./infrastructure/database/db.js";
import { createQuotationRepository } from "./modules/engineering/quotation.repository.js";
import { buildQuotationHtml } from "./modules/engineering/quotation.template.js";
import { quotationService } from "./modules/engineering/quotation.service.js";
import { cleanupTestAuditEvents } from "./test-helpers/cleanupAuditEvents.js";

const origin = "http://localhost:5173";
const password = "Migration0066Password123!";
const emails = {
  engineer: "m66-engineer@example.test",
  admin: "m66-admin@example.test",
};

function csrfFrom(response: request.Response) {
  const cookies = Array.isArray(response.headers["set-cookie"])
    ? response.headers["set-cookie"]
    : [response.headers["set-cookie"]].filter(Boolean);
  const cookie = cookies.find((value) => value?.startsWith("fs_csrf="));
  if (!cookie) throw new Error("CSRF cookie was not returned.");
  return decodeURIComponent(cookie.split(";", 1)[0]!.slice("fs_csrf=".length));
}

async function login(app: ReturnType<typeof createApp>, email: string) {
  const agent = request.agent(app);
  const res = await agent.post("/api/v1/auth/login").set("Origin", origin).send({ email, password });
  if (res.status !== 200) throw new Error(`Login failed for ${email}: ${res.status}`);
  return { agent, csrf: csrfFrom(res) };
}

async function cleanup() {
  for (const table of [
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
    "boq_template_items",
    "boq_templates",
    "design_customer_decisions",
    "design_review_actions",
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
    "item_family_specifications",
    "item_families",
    "brands",
    "item_categories",
    "units",
    "service_categories",
  ]) {
    await pool.query(`delete from ${table}`);
  }
  await pool.query(
    "delete from document_counters where document_type in ('QUOTATION', 'BOQ_TEMPLATE')",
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
    [emails.engineer, "M66 Engineer", "M66-ENG", "design_engineer"],
    [emails.admin, "M66 System Admin", "M66-ADM", "system_admin"],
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
  const adminId = userIds.get(emails.admin)!;

  const service = (
    await pool.query<{ id: string }>(
      `insert into service_categories (company_id, code, name, name_normalized, created_by_user_id)
       values ($1, 'M66-SVC', 'M66 Service', 'm66 service', $2) returning id`,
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
       values ($1, 'M66 Customer', 'm66 customer', $2) returning id`,
      [company.id, adminId],
    )
  ).rows[0]!;
  const contact = (
    await pool.query<{ id: string }>(
      `insert into customer_contacts (company_id, customer_id, name, phone, phone_normalized, is_primary, created_by_user_id)
       values ($1, $2, 'M66 Contact', '9876506600', '+919876506600', true, $3) returning id`,
      [company.id, customer.id, adminId],
    )
  ).rows[0]!;
  const site = (
    await pool.query<{ id: string }>(
      `insert into sites (company_id, customer_id, name, address_line_1, city, country, created_by_user_id)
       values ($1, $2, 'M66 Site', 'Plot 66', 'Vadodara', 'India', $3) returning id`,
      [company.id, customer.id, adminId],
    )
  ).rows[0]!;
  const lead = (
    await pool.query<{ id: string }>(
      `insert into leads (company_id, lead_number, inquiry_name, contact_name, phone, phone_normalized, source, service_category_id, purpose_id, sector_id, owner_user_id, customer_id, primary_contact_id, site_id, stage, qualification_notes, created_by_user_id)
       values ($1, 'M66-LEAD-001', 'M66 Lead', 'M66 Contact', '9876506600', '+919876506600', 'Integration', $2, $3, $4, $5, $6, $7, $8, 'design_authorized', 'Scope', $5) returning id`,
      [company.id, service.id, purpose.id, sector.id, adminId, customer.id, contact.id, site.id],
    )
  ).rows[0]!;
  const opportunity = (
    await pool.query<{ id: string }>(
      `insert into opportunities (company_id, lead_id, customer_id, primary_contact_id, site_id, title, created_by_user_id)
       values ($1, $2, $3, $4, $5, 'M66 Opp', $6) returning id`,
      [company.id, lead.id, customer.id, contact.id, site.id, adminId],
    )
  ).rows[0]!;
  const job = (
    await pool.query<{ id: string }>(
      `insert into design_jobs (company_id, lead_id, opportunity_id, title, status, designer_user_id, design_head_user_id, authorization_notes, authorized_by_user_id, designer_assigned_at, design_due_at, designer_completed_at)
       values ($1, $2, $3, 'M66 Design', 'customer_approved', $4, $5, 'Structured family grouping test', $5, now() - interval '1 day', now() + interval '1 day', now()) returning id`,
      [company.id, lead.id, opportunity.id, engineerId, adminId],
    )
  ).rows[0]!;
  const designRev = (
    await pool.query<{ id: string }>(
      `insert into design_package_revisions (company_id, design_job_id, revision_number, title, change_summary, status, created_by_user_id, submitted_by_user_id, submitted_at)
       values ($1, $2, 1, 'M66 Design Rev 1', 'Initial', 'customer_approved', $3, $3, now()) returning id`,
      [company.id, job.id, engineerId],
    )
  ).rows[0]!;
  await pool.query(
    `insert into design_customer_decisions (company_id, revision_id, decision, evidence_reference, recorded_by_user_id)
     values ($1, $2, 'approved', 'Customer signed', $3)`,
    [company.id, designRev.id, adminId],
  );

  const unitMtr = (
    await pool.query<{ id: string }>(
      `insert into units (company_id, code, name, name_normalized, symbol, allow_fractional, created_by_user_id)
       values ($1, 'M66-MTR', 'Metres', 'metres', 'MTR', true, $2) returning id`,
      [company.id, adminId],
    )
  ).rows[0]!;
  const unitNos = (
    await pool.query<{ id: string }>(
      `insert into units (company_id, code, name, name_normalized, symbol, allow_fractional, created_by_user_id)
       values ($1, 'M66-NOS', 'Numbers', 'numbers', 'NOS', false, $2) returning id`,
      [company.id, adminId],
    )
  ).rows[0]!;
  const brandJindal = (
    await pool.query<{ id: string }>(
      `insert into brands (company_id, code, name, name_normalized, created_by_user_id)
       values ($1, 'JINDAL-M66', 'Jindal Star', 'jindal star', $2) returning id`,
      [company.id, adminId],
    )
  ).rows[0]!;

  return {
    companyId: company.id,
    adminId,
    engineerId,
    sectorId: sector.id,
    designJobId: job.id,
    designRevId: designRev.id,
    unitMtrId: unitMtr.id,
    unitNosId: unitNos.id,
    brandJindalId: brandJindal.id,
  };
}

describe("migration 0066 structured family variant merging & snapshot immutability", () => {
  let fx: Awaited<ReturnType<typeof setup>>;

  beforeAll(async () => {
    fx = await setup();
  }, 45_000);

  afterAll(async () => {
    await cleanup();
    await closeDatabase();
  });

  it("merges MS_C_PIPE, separates MS_C_PIPE_UG, keeps PASSIVE_FIRE_BARRIER standalone, and freezes issued quotation snapshots", async () => {
    const app = createApp();
    const admin = await login(app, emails.admin);
    const engineer = await login(app, emails.engineer);

    const catRes = await admin.agent
      .post("/api/v1/masters/item-categories")
      .set("Origin", origin)
      .set("X-CSRF-Token", admin.csrf)
      .send({ code: "M66-HYDRANT", name: "Hydrant Pipeline", displayOrder: 1 });
    expect(catRes.status).toBe(201);
    const catId = catRes.body.data.category.id as string;

    const famMsPipeRes = await admin.agent
      .post("/api/v1/masters/item-families")
      .set("Origin", origin)
      .set("X-CSRF-Token", admin.csrf)
      .send({
        code: "MS_C_PIPE",
        name: "MS 'C' Class Black Steel Pipe",
        categoryId: catId,
        scopeDescription: "Supply, fabrication and testing of MS 'C' Class heavy duty ERW pipeline.",
        defaultUnitId: fx.unitMtrId,
        groupVariantsInDocuments: true,
        specifications: [{ key: "diameter", label: "Nominal Diameter", valueType: "text", unitLabel: "mm", isRequired: true }],
      });
    expect(famMsPipeRes.status).toBe(201);
    expect(famMsPipeRes.body.data.family.groupVariantsInDocuments).toBe(true);
    const famMsPipe = famMsPipeRes.body.data.family as { id: string; rowVersion: number };

    const famMsUgRes = await admin.agent
      .post("/api/v1/masters/item-families")
      .set("Origin", origin)
      .set("X-CSRF-Token", admin.csrf)
      .send({
        code: "MS_C_PIPE_UG",
        name: "MS 'C' Class Underground Pipe",
        categoryId: catId,
        scopeDescription: "Supply and laying of underground MS 'C' Class pipeline with PYPKOTE wrapping.",
        defaultUnitId: fx.unitMtrId,
        groupVariantsInDocuments: true,
        specifications: [{ key: "diameter", label: "Nominal Diameter", valueType: "text", unitLabel: "mm", isRequired: true }],
      });
    expect(famMsUgRes.status).toBe(201);
    const famMsUgId = famMsUgRes.body.data.family.id as string;

    const famPfbRes = await admin.agent
      .post("/api/v1/masters/item-families")
      .set("Origin", origin)
      .set("X-CSRF-Token", admin.csrf)
      .send({
        code: "PASSIVE_FIRE_BARRIER",
        name: "Passive Fire Barriers",
        categoryId: catId,
        scopeDescription: "Firestop mortar & sealant systems.",
        defaultUnitId: fx.unitNosId,
        groupVariantsInDocuments: false,
        specifications: [{ key: "type", label: "System Type", valueType: "text", isRequired: true }],
      });
    expect(famPfbRes.status).toBe(201);
    expect(famPfbRes.body.data.family.groupVariantsInDocuments).toBe(false);
    const famPfbId = famPfbRes.body.data.family.id as string;

    const createItem = async (payload: Record<string, unknown>) => {
      const r = await admin.agent
        .post("/api/v1/masters/items")
        .set("Origin", origin)
        .set("X-CSRF-Token", admin.csrf)
        .send(payload);
      expect(r.status).toBe(201);
      return r.body.data.item as { id: string };
    };

    const p150 = await createItem({
      code: "M66-MSC-150",
      name: "MS Pipe C Class 150 mm",
      familyId: famMsPipe.id,
      unitId: fx.unitMtrId,
      specificationValues: { diameter: "150" },
      brandIds: [],
    });
    const p100 = await createItem({
      code: "M66-MSC-100",
      name: "MS Pipe C Class 100 mm",
      familyId: famMsPipe.id,
      unitId: fx.unitMtrId,
      specificationValues: { diameter: "100" },
      brandIds: [],
    });
    const ug150 = await createItem({
      code: "M66-UG-150",
      name: "Underground MS Pipe 150 mm",
      familyId: famMsUgId,
      unitId: fx.unitMtrId,
      specificationValues: { diameter: "150" },
      brandIds: [],
    });
    const ug100 = await createItem({
      code: "M66-UG-100",
      name: "Underground MS Pipe 100 mm",
      familyId: famMsUgId,
      unitId: fx.unitMtrId,
      specificationValues: { diameter: "100" },
      brandIds: [],
    });
    const pfb1 = await createItem({
      code: "M66-PFB-1",
      name: "Intumescent Cable Tray Sealant",
      familyId: famPfbId,
      unitId: fx.unitNosId,
      specificationValues: { type: "Sealant" },
      brandIds: [],
    });
    const pfb2 = await createItem({
      code: "M66-PFB-2",
      name: "Firestop Mortar Collar",
      familyId: famPfbId,
      unitId: fx.unitNosId,
      specificationValues: { type: "Collar" },
      brandIds: [],
    });

    for (const [itemId, rate] of [
      [p150.id, "1200.00"],
      [p100.id, "850.00"],
      [ug150.id, "1400.00"],
      [ug100.id, "950.00"],
      [pfb1.id, "600.00"],
      [pfb2.id, "750.00"],
    ] as const) {
      const offRes = await admin.agent
        .post(`/api/v1/masters/items/${itemId}/offerings`)
        .set("Origin", origin)
        .set("X-CSRF-Token", admin.csrf)
        .send({
          brandId: fx.brandJindalId,
          manufacturerModel: "STD",
          isPreferred: true,
        });
      expect(offRes.status).toBe(201);
      const offeringId = offRes.body.data.offering.id as string;
      const rateRes = await admin.agent
        .post(`/api/v1/masters/items/${itemId}/offerings/${offeringId}/rates`)
        .set("Origin", origin)
        .set("X-CSRF-Token", admin.csrf)
        .send({
          currency: "INR",
          effectiveFrom: "2026-01-01",
          supplyRate: rate,
          labourRate: "0.00",
          miscellaneousRate: "0.00",
        });
      expect(rateRes.status).toBe(201);
    }

    const tplRes = await admin.agent
      .post("/api/v1/engineering/boq-templates")
      .set("Origin", origin)
      .set("X-CSRF-Token", admin.csrf)
      .send({
        sectorId: fx.sectorId,
        name: "M66 Variant Template",
        status: "active",
        items: [
          { clientId: "l1", itemId: p150.id, section: "Hydrant Pipeline", defaultQuantity: "10" },
          { clientId: "l2", itemId: p100.id, section: "Hydrant Pipeline", defaultQuantity: "10" },
          { clientId: "l3", itemId: ug150.id, section: "Hydrant Pipeline", defaultQuantity: "10" },
          { clientId: "l4", itemId: ug100.id, section: "Hydrant Pipeline", defaultQuantity: "10" },
          { clientId: "l5", itemId: pfb1.id, section: "Hydrant Pipeline", defaultQuantity: "5" },
          { clientId: "l6", itemId: pfb2.id, section: "Hydrant Pipeline", defaultQuantity: "5" },
        ],
      });
    expect(tplRes.status).toBe(201);

    const createBoqRes = await engineer.agent
      .post(`/api/v1/engineering/design-jobs/${fx.designJobId}/boqs`)
      .set("Origin", origin)
      .set("X-CSRF-Token", engineer.csrf)
      .send({
        designRevisionId: fx.designRevId,
        templateId: tplRes.body.data.template.id,
        title: "M66 BOQ",
        changeSummary: "Structured grouping test",
      });
    expect(createBoqRes.status).toBe(201);
    const boqId = createBoqRes.body.data.revision.id as string;

    const submitBoq = await engineer.agent
      .post(`/api/v1/engineering/design-jobs/${fx.designJobId}/boqs/${boqId}/submit`)
      .set("Origin", origin)
      .set("X-CSRF-Token", engineer.csrf)
      .send({ expectedVersion: createBoqRes.body.data.revision.rowVersion });
    expect(submitBoq.status).toBe(200);

    const approveBoq = await admin.agent
      .post(`/api/v1/engineering/design-jobs/${fx.designJobId}/boqs/${boqId}/design-head-review`)
      .set("Origin", origin)
      .set("X-CSRF-Token", admin.csrf)
      .send({
        decision: "approved",
        reason: "Approved M66",
        expectedVersion: submitBoq.body.data.revision.rowVersion,
      });
    expect(approveBoq.status).toBe(200);

    const qtnRes = await admin.agent
      .post(`/api/v1/engineering/design-jobs/${fx.designJobId}/quotations`)
      .set("Origin", origin)
      .set("X-CSRF-Token", admin.csrf)
      .send({
        boqRevisionId: boqId,
        title: "M66 Quotation",
        exclusions: "None",
        deliveryTerms: "Ex-works",
        paymentTerms: "Standard",
      });
    expect(qtnRes.status).toBe(201);
    const qtnId = qtnRes.body.data.revision.id as string;

    const submitQtn = await admin.agent
      .post(`/api/v1/engineering/design-jobs/${fx.designJobId}/quotations/${qtnId}/submit`)
      .set("Origin", origin)
      .set("X-CSRF-Token", admin.csrf)
      .send({ expectedVersion: qtnRes.body.data.revision.rowVersion });
    expect(submitQtn.status).toBe(200);

    const approveQtn = await admin.agent
      .post(`/api/v1/engineering/design-jobs/${fx.designJobId}/quotations/${qtnId}/review`)
      .set("Origin", origin)
      .set("X-CSRF-Token", admin.csrf)
      .send({ decision: "approved", expectedVersion: submitQtn.body.data.revision.rowVersion });
    expect(approveQtn.status).toBe(200);

    const issueRes = await admin.agent
      .post(`/api/v1/engineering/design-jobs/${fx.designJobId}/quotations/${qtnId}/issue`)
      .set("Origin", origin)
      .set("X-CSRF-Token", admin.csrf)
      .send({ expectedVersion: approveQtn.body.data.revision.rowVersion, template: "professional" });
    expect(issueRes.status).toBe(200);
    const issuedSnapshot = issueRes.body.data.revision.pdfRenderSnapshotJsonb as {
      lineGroupingSnapshots?: Record<string, { variantLabel?: string | null; groupVariantsInDocuments?: boolean }>;
    };
    expect(issuedSnapshot.lineGroupingSnapshots).toBeDefined();
    expect(Object.keys(issuedSnapshot.lineGroupingSnapshots!)).toHaveLength(6);

    // Mutate MS_C_PIPE family later: disable grouping & rewrite scope description
    const editFamRes = await admin.agent
      .put(`/api/v1/masters/item-families/${famMsPipe.id}`)
      .set("Origin", origin)
      .set("X-CSRF-Token", admin.csrf)
      .send({
        code: "MS_C_PIPE",
        name: "MS 'C' Class Black Steel Pipe",
        categoryId: catId,
        scopeDescription: "MUTATED SCOPE AFTER ISSUE THAT MUST NOT LEAK INTO ISSUED QUOTATION",
        defaultUnitId: fx.unitMtrId,
        groupVariantsInDocuments: false,
        specifications: [{ key: "diameter", label: "Nominal Diameter", valueType: "text", unitLabel: "mm", isRequired: true }],
        expectedVersion: famMsPipe.rowVersion,
      });
    expect(editFamRes.status).toBe(200);
    expect(editFamRes.body.data.family.groupVariantsInDocuments).toBe(false);

    // Already-issued quotation MUST render from frozen lineGroupingSnapshots
    const qtnRepo = createQuotationRepository(db);
    const foundQtn = await qtnRepo.findRevision(fx.companyId, fx.designJobId, qtnId);
    if (!foundQtn) throw new Error("Issued quotation not found.");
    const [lineRows, lineMeta] = await Promise.all([
      qtnRepo.listLines(fx.companyId, qtnId),
      qtnRepo.listLinePresentationMeta(fx.companyId, qtnId),
    ]);
    const docBuilder = quotationService as unknown as {
      document: (
        revision: NonNullable<typeof foundQtn>["revision"],
        quotationNumber: string,
        lines: typeof lineRows,
        preview: boolean,
        opts: { lineMeta: typeof lineMeta },
      ) => Parameters<typeof buildQuotationHtml>[0];
    };
    const frozenHtml = buildQuotationHtml(
      docBuilder.document(foundQtn.revision, foundQtn.quotation.quotationNumber, lineRows, false, { lineMeta }),
    );
    expect(frozenHtml).not.toContain("MUTATED SCOPE AFTER ISSUE");
    expect(frozenHtml).toContain("Supply, fabrication and testing of MS &#x27;C&#x27; Class heavy duty ERW pipeline.");
    expect(frozenHtml).toContain("150 mm nominal dia.");
    expect(frozenHtml).toContain("100 mm nominal dia.");
    expect(frozenHtml).toContain("Supply and laying of underground MS &#x27;C&#x27; Class pipeline");
    expect(frozenHtml.match(/class="family-scope"/g)).toHaveLength(2);
    expect(frozenHtml).toContain("Intumescent Cable Tray Sealant");
    expect(frozenHtml).toContain("Firestop Mortar Collar");

    // Customer Excel parity on issued quotation
    const excelRes = await admin.agent
      .get(`/api/v1/engineering/design-jobs/${fx.designJobId}/quotations/${qtnId}/export/customer-excel`)
      .buffer(true)
      .parse((response, callback) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.on("end", () => callback(null, Buffer.concat(chunks)));
      });
    expect(excelRes.status).toBe(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(excelRes.body as ArrayBuffer);
    const boqSheet = wb.getWorksheet("BOQ")!;
    const sheetTexts: string[] = [];
    boqSheet.eachRow((r) => sheetTexts.push(String(r.getCell(2).value ?? "")));
    expect(sheetTexts.join("\n")).not.toContain("MUTATED SCOPE AFTER ISSUE");
    expect(sheetTexts.join("\n")).toContain("150 mm nominal dia.");
  }, 45_000);
});
