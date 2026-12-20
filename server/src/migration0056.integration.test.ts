import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { hashPassword } from "./core/security/password.js";
import { closeDatabase, db, pool } from "./infrastructure/database/db.js";
import { createQuotationRepository } from "./modules/engineering/quotation.repository.js";
import { buildQuotationHtml } from "./modules/engineering/quotation.template.js";
import { quotationService } from "./modules/engineering/quotation.service.js";
import { cleanupTestAuditEvents } from "./test-helpers/cleanupAuditEvents.js";

const origin = "http://localhost:5173";
const password = "Migration0056Password123!";
const emails = {
  engineer: "m56-engineer@example.test",
  admin: "m56-admin@example.test",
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
    [emails.engineer, "M56 Engineer", "M56-ENG", "design_engineer"],
    [emails.admin, "M56 System Admin", "M56-ADM", "system_admin"],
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
       values ($1, 'M56-SVC', 'M56 Service', 'm56 service', $2) returning id`,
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
       values ($1, 'M56 Customer', 'm56 customer', $2) returning id`,
      [company.id, adminId],
    )
  ).rows[0]!;
  const contact = (
    await pool.query<{ id: string }>(
      `insert into customer_contacts (company_id, customer_id, name, phone, phone_normalized, is_primary, created_by_user_id)
       values ($1, $2, 'M56 Contact', '9876505600', '+919876505600', true, $3) returning id`,
      [company.id, customer.id, adminId],
    )
  ).rows[0]!;
  const site = (
    await pool.query<{ id: string }>(
      `insert into sites (company_id, customer_id, name, address_line_1, city, country, created_by_user_id)
       values ($1, $2, 'M56 Site', 'Plot 56', 'Vadodara', 'India', $3) returning id`,
      [company.id, customer.id, adminId],
    )
  ).rows[0]!;
  const lead = (
    await pool.query<{ id: string }>(
      `insert into leads (company_id, lead_number, inquiry_name, contact_name, phone, phone_normalized, source, service_category_id, purpose_id, sector_id, owner_user_id, customer_id, primary_contact_id, site_id, stage, qualification_notes, created_by_user_id)
       values ($1, 'M56-LEAD-001', 'M56 Lead', 'M56 Contact', '9876505600', '+919876505600', 'Integration', $2, $3, $4, $5, $6, $7, $8, 'design_authorized', 'Scope', $5) returning id`,
      [company.id, service.id, purpose.id, sector.id, adminId, customer.id, contact.id, site.id],
    )
  ).rows[0]!;
  const opportunity = (
    await pool.query<{ id: string }>(
      `insert into opportunities (company_id, lead_id, customer_id, primary_contact_id, site_id, title, created_by_user_id)
       values ($1, $2, $3, $4, $5, 'M56 Opp', $6) returning id`,
      [company.id, lead.id, customer.id, contact.id, site.id, adminId],
    )
  ).rows[0]!;
  const job = (
    await pool.query<{ id: string }>(
      `insert into design_jobs (company_id, lead_id, opportunity_id, title, status, designer_user_id, design_head_user_id, authorization_notes, authorized_by_user_id, designer_assigned_at, design_due_at, designer_completed_at)
       values ($1, $2, $3, 'M56 Design', 'customer_approved', $4, $5, 'Section & variant grouping test', $5, now() - interval '1 day', now() + interval '1 day', now()) returning id`,
      [company.id, lead.id, opportunity.id, engineerId, adminId],
    )
  ).rows[0]!;
  const designRev = (
    await pool.query<{ id: string }>(
      `insert into design_package_revisions (company_id, design_job_id, revision_number, title, change_summary, status, created_by_user_id, submitted_by_user_id, submitted_at)
       values ($1, $2, 1, 'M56 Design Rev 1', 'Initial', 'customer_approved', $3, $3, now()) returning id`,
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
       values ($1, 'M56-MTR', 'Metres', 'metres', 'MTR', true, $2) returning id`,
      [company.id, adminId],
    )
  ).rows[0]!;
  const unitNos = (
    await pool.query<{ id: string }>(
      `insert into units (company_id, code, name, name_normalized, symbol, allow_fractional, created_by_user_id)
       values ($1, 'M56-NOS', 'Numbers', 'numbers', 'NOS', false, $2) returning id`,
      [company.id, adminId],
    )
  ).rows[0]!;
  const brandJindal = (
    await pool.query<{ id: string }>(
      `insert into brands (company_id, code, name, name_normalized, created_by_user_id)
       values ($1, 'JINDAL', 'Jindal', 'jindal', $2) returning id`,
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

describe("migration 0056 PDF section merging, ordering & variant grouping", () => {
  let fx: Awaited<ReturnType<typeof setup>>;

  beforeAll(async () => {
    fx = await setup();
  }, 30_000);

  afterAll(async () => {
    await cleanup();
    await closeDatabase();
  });

  it("supports category displayOrder bulk reorder, family variant flags, item variantLabel, BOQ/template sectionOrder, and grouped PDF HTML", async () => {
    const app = createApp();
    const admin = await login(app, emails.admin);
    const engineer = await login(app, emails.engineer);

    // 1. Create two categories via API & reorder them
    const catPipeRes = await admin.agent
      .post("/api/v1/masters/item-categories")
      .set("Origin", origin)
      .set("X-CSRF-Token", admin.csrf)
      .send({ code: "M56-PIPING", name: "Piping Work", displayOrder: 2 });
    expect(catPipeRes.status).toBe(201);
    const catPipeId = catPipeRes.body.data.category.id as string;

    const catPumpRes = await admin.agent
      .post("/api/v1/masters/item-categories")
      .set("Origin", origin)
      .set("X-CSRF-Token", admin.csrf)
      .send({ code: "M56-PUMP", name: "Pump Room", displayOrder: 1 });
    expect(catPumpRes.status).toBe(201);
    const catPumpId = catPumpRes.body.data.category.id as string;

    const reorderRes = await admin.agent
      .put("/api/v1/masters/item-categories/reorder")
      .set("Origin", origin)
      .set("X-CSRF-Token", admin.csrf)
      .send({ orderedIds: [catPipeId, catPumpId] });
    expect(reorderRes.status).toBe(200);
    expect(reorderRes.body.data.items).toHaveLength(2);

    const listCatsRes = await admin.agent.get("/api/v1/masters/item-categories?sort=displayOrder&direction=asc");
    expect(listCatsRes.status).toBe(200);
    const cats = listCatsRes.body.data.items as Array<{ id: string; displayOrder: number }>;
    expect(cats.find((c) => c.id === catPipeId)?.displayOrder).toBe(1);
    expect(cats.find((c) => c.id === catPumpId)?.displayOrder).toBe(2);

    // 2. Create variant-grouped pipe family and non-grouped pump family
    const famPipeRes = await admin.agent
      .post("/api/v1/masters/item-families")
      .set("Origin", origin)
      .set("X-CSRF-Token", admin.csrf)
      .send({
        code: "M56-GIP",
        name: "G.I. Pipe",
        categoryId: catPipeId,
        scopeDescription: "GI Heavy Pipe",
        defaultUnitId: fx.unitMtrId,
        groupVariantsInPdf: true,
        sharedBoqDescription: "Supply, installation, testing & commissioning of G.I. 'B' Class pipeline complete.",
        specifications: [],
      });
    expect(famPipeRes.status).toBe(201);
    expect(famPipeRes.body.data.family.groupVariantsInPdf).toBe(true);
    const famPipeId = famPipeRes.body.data.family.id as string;

    const famPumpRes = await admin.agent
      .post("/api/v1/masters/item-families")
      .set("Origin", origin)
      .set("X-CSRF-Token", admin.csrf)
      .send({
        code: "M56-PMPF",
        name: "Main Fire Pumps",
        categoryId: catPumpId,
        scopeDescription: "Main centrifugal fire pump",
        defaultUnitId: fx.unitNosId,
        groupVariantsInPdf: false,
        specifications: [],
      });
    expect(famPumpRes.status).toBe(201);
    expect(famPumpRes.body.data.family.groupVariantsInPdf).toBe(false);
    const famPumpId = famPumpRes.body.data.family.id as string;

    // 3. Create items with variantLabel and brand offerings
    const createItem = async (payload: Record<string, unknown>) => {
      const r = await admin.agent
        .post("/api/v1/masters/items")
        .set("Origin", origin)
        .set("X-CSRF-Token", admin.csrf)
        .send(payload);
      expect(r.status).toBe(201);
      return r.body.data.item as { id: string; variantLabel: string | null };
    };
    const pipe150 = await createItem({
      code: "M56-P150",
      name: "GI Pipe 150mm",
      variantLabel: "150mm dia.",
      familyId: famPipeId,
      unitId: fx.unitMtrId,
      specificationValues: {},
      brandIds: [],
    });
    expect(pipe150.variantLabel).toBe("150mm dia.");

    const pipe100 = await createItem({
      code: "M56-P100",
      name: "GI Pipe 100mm",
      variantLabel: "100mm dia.",
      familyId: famPipeId,
      unitId: fx.unitMtrId,
      specificationValues: {},
      brandIds: [],
    });

    const mainPump = await createItem({
      code: "M56-PUMP1",
      name: "Main Fire Pump 2850 LPM",
      familyId: famPumpId,
      unitId: fx.unitNosId,
      specificationValues: {},
      brandIds: [],
    });

    // Attach Jindal offerings to pipes and pump
    for (const [itemId, rate] of [
      [pipe150.id, "2000.00"],
      [pipe100.id, "1400.00"],
      [mainPump.id, "95000.00"],
    ] as const) {
      const offRes = await admin.agent
        .post(`/api/v1/masters/items/${itemId}/offerings`)
        .set("Origin", origin)
        .set("X-CSRF-Token", admin.csrf)
        .send({
          brandId: fx.brandJindalId,
          manufacturerModel: "STD",
          isPreferred: true,
          supplyRate: rate,
          labourRate: "0.00",
          miscellaneousRate: "0.00",
          effectiveFrom: "2026-01-01T00:00:00.000Z",
        });
      expect(offRes.status).toBe(201);
    }

    // 4. Create BOQ Template with custom sectionOrder and propagate -> BOQ -> Quotation
    const tplRes = await admin.agent
      .post("/api/v1/engineering/boq-templates")
      .set("Origin", origin)
      .set("X-CSRF-Token", admin.csrf)
      .send({
        sectorId: fx.sectorId,
        name: "M56 Section Template",
        sectionOrder: ["Pump Room", "Piping Work"],
        status: "active",
        items: [
          {
            clientId: "t-p150",
            itemId: pipe150.id,
            section: "Piping Work",
            defaultQuantity: "10",
          },
          {
            clientId: "t-pump",
            itemId: mainPump.id,
            section: "Pump Room",
            defaultQuantity: "1",
          },
          {
            clientId: "t-p100",
            itemId: pipe100.id,
            section: "Piping Work",
            defaultQuantity: "5",
          },
        ],
      });
    expect(tplRes.status).toBe(201);
    expect(tplRes.body.data.template.sectionOrder).toEqual(["Pump Room", "Piping Work"]);
    const templateId = tplRes.body.data.template.id as string;

    const boqRes = await engineer.agent
      .post(`/api/v1/engineering/design-jobs/${fx.designJobId}/boqs`)
      .set("Origin", origin)
      .set("X-CSRF-Token", engineer.csrf)
      .send({
        designRevisionId: fx.designRevId,
        templateId,
        title: "M56 BOQ Rev 1",
        changeSummary: "Initial",
      });
    expect(boqRes.status).toBe(201);
    const boqId = boqRes.body.data.revision.id as string;
    expect(boqRes.body.data.revision.sectionOrderJsonb).toEqual(["Pump Room", "Piping Work"]);

    const boqWorkspaceRes = await engineer.agent.get(
      `/api/v1/engineering/design-jobs/${fx.designJobId}/boqs`,
    );
    expect(boqWorkspaceRes.status).toBe(200);
    expect(boqWorkspaceRes.body.data.boqs[0].sectionOrder).toEqual(["Pump Room", "Piping Work"]);

    // Submit & approve BOQ (admin approves)
    const submitBoq = await engineer.agent
      .post(`/api/v1/engineering/design-jobs/${fx.designJobId}/boqs/${boqId}/submit`)
      .set("Origin", origin)
      .set("X-CSRF-Token", engineer.csrf)
      .send({ expectedVersion: boqRes.body.data.revision.rowVersion });
    expect(submitBoq.status).toBe(200);

    const approveBoq = await admin.agent
      .post(`/api/v1/engineering/design-jobs/${fx.designJobId}/boqs/${boqId}/design-head-review`)
      .set("Origin", origin)
      .set("X-CSRF-Token", admin.csrf)
      .send({
        decision: "approved",
        reason: "Approved M56",
        expectedVersion: submitBoq.body.data.revision.rowVersion,
      });
    expect(approveBoq.status).toBe(200);

    // 5. Create Quotation inheriting sectionOrder ["Pump Room", "Piping Work"], then reorder -> ["Piping Work", "Pump Room"]
    const qtnRes = await admin.agent
      .post(`/api/v1/engineering/design-jobs/${fx.designJobId}/quotations`)
      .set("Origin", origin)
      .set("X-CSRF-Token", admin.csrf)
      .send({
        boqRevisionId: boqId,
        title: "M56 Quotation",
        exclusions: "None",
        deliveryTerms: "Ex-works",
        paymentTerms: "100% against delivery",
      });
    expect(qtnRes.status).toBe(201);
    const qtnId = qtnRes.body.data.revision.id as string;
    expect(qtnRes.body.data.revision.sectionOrderJsonb).toEqual(["Pump Room", "Piping Work"]);

    const patchOrderRes = await admin.agent
      .patch(`/api/v1/engineering/design-jobs/${fx.designJobId}/quotations/${qtnId}/section-order`)
      .set("Origin", origin)
      .set("X-CSRF-Token", admin.csrf)
      .send({
        expectedVersion: qtnRes.body.data.revision.rowVersion,
        sectionOrder: ["Piping Work", "Pump Room"],
      });
    expect(patchOrderRes.status).toBe(200);
    expect(patchOrderRes.body.data.revision.sectionOrder).toEqual(["Piping Work", "Pump Room"]);

    // Verify Technical BOQ PDF export returns 200 PDF
    const boqPdfRes = await admin.agent.get(
      `/api/v1/engineering/design-jobs/${fx.designJobId}/boqs/${boqId}/export.pdf`,
    );
    expect(boqPdfRes.status).toBe(200);
    expect(boqPdfRes.headers["content-type"]).toContain("application/pdf");

    // Verify rendered Quotation PDF HTML merges split Piping Work sections into Section A, orders Piping Work before Pump Room, groups 150mm & 100mm as a/b with rowspan=2, and calculates totals
    const qtnRepo = createQuotationRepository(db);
    const foundQtn = await qtnRepo.findRevision(fx.companyId, fx.designJobId, qtnId);
    if (!foundQtn) throw new Error("Quotation revision not found in repository.");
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
    const pdfDoc = docBuilder.document(
      foundQtn.revision,
      foundQtn.quotation.quotationNumber,
      lineRows,
      true,
      { lineMeta },
    );

    const html = buildQuotationHtml(pdfDoc);
    const detailHtml = html.slice(html.indexOf('<table class="scope">'));
    expect(detailHtml.indexOf("Piping Work")).toBeLessThan(detailHtml.indexOf("Pump Room"));
    expect(html.match(/class="section-page-break"/g)).toHaveLength(1);
    expect(detailHtml.indexOf("Piping Work")).toBeLessThan(detailHtml.indexOf('class="section-page-break"'));
    expect(detailHtml.indexOf('class="section-page-break"')).toBeLessThan(detailHtml.indexOf("Pump Room"));
    expect(html).toMatch(/Supply, installation, testing &amp; commissioning of G\.I\. (?:&#39;|&#x27;)B(?:&#39;|&#x27;) Class pipeline complete\./);
    expect(html).toContain(">a</td>");
    expect(html).toContain(">b</td>");
    expect(html).toContain("150mm dia.");
    expect(html).toContain("100mm dia.");
    expect(html).toMatch(/rowspan="2"/i);
    expect(html).toContain("TOTAL AMOUNT (A) — Piping Work");
    expect(html).toContain("TOTAL AMOUNT (B) — Pump Room");
    expect(html).toContain("TOTAL AMOUNT (A+B)");

    // 6. Test Hide Miscellaneous toggles UI/Excel visibility and zeroes Miscellaneous charges on quotation totals
    const firstLine = lineRows[0]!;
    const setMiscRes = await admin.agent
      .patch(`/api/v1/engineering/design-jobs/${fx.designJobId}/quotations/${qtnId}/lines/pricing`)
      .set("Origin", origin)
      .set("X-CSRF-Token", admin.csrf)
      .send({
        expectedVersion: patchOrderRes.body.data.revision.rowVersion,
        updates: [
          {
            lineId: firstLine.id,
            supplyRate: "100",
            labourRate: "0",
            miscellaneousRate: "50",
            markupPercent: "0",
          },
        ],
      });
    expect(setMiscRes.status).toBe(200);
    const totalWithMisc = Number(setMiscRes.body.data.revision.grandTotal);
    expect(totalWithMisc).toBe(150 * Number(firstLine.quantity));

    const hideMiscRes = await admin.agent
      .patch(`/api/v1/engineering/design-jobs/${fx.designJobId}/quotations/${qtnId}/miscellaneous-visibility`)
      .set("Origin", origin)
      .set("X-CSRF-Token", admin.csrf)
      .send({
        expectedVersion: setMiscRes.body.data.revision.rowVersion,
        hideMiscellaneous: true,
      });
    expect(hideMiscRes.status).toBe(200);
    expect(hideMiscRes.body.data.revision.hideMiscellaneous).toBe(true);
    expect(Number(hideMiscRes.body.data.revision.grandTotal)).toBe(100 * Number(firstLine.quantity));

    // Even if client attempts to send a miscellaneousRate while hidden, server keeps it 0.0000
    const keepZeroRes = await admin.agent
      .patch(`/api/v1/engineering/design-jobs/${fx.designJobId}/quotations/${qtnId}/lines/pricing`)
      .set("Origin", origin)
      .set("X-CSRF-Token", admin.csrf)
      .send({
        expectedVersion: hideMiscRes.body.data.revision.rowVersion,
        updates: [
          {
            lineId: firstLine.id,
            miscellaneousRate: "75",
          },
        ],
      });
    expect(keepZeroRes.status).toBe(200);
    expect(keepZeroRes.body.data.lines[0].miscellaneousRate).toBe("0.0000");
    expect(Number(keepZeroRes.body.data.revision.grandTotal)).toBe(100 * Number(firstLine.quantity));

    const excelRes = await admin.agent.get(
      `/api/v1/engineering/design-jobs/${fx.designJobId}/quotations/${qtnId}/export.xlsx`,
    );
    expect(excelRes.status).toBe(200);
  });
});
