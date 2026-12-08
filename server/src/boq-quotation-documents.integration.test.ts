import request from 'supertest';
import { existsSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { hashPassword } from './core/security/password.js';
import { closeDatabase, pool } from './infrastructure/database/db.js';
import { cleanupTestAuditEvents } from './test-helpers/cleanupAuditEvents.js';
import { closePdfBrowser } from './infrastructure/documents/pdfBrowser.js';
import { removePrivateFile, resolvePrivateFile } from './infrastructure/storage/localFileStorage.js';

const origin = 'http://localhost:5173';
const password = 'BoqQuoteDocsPassword123!';
const emails = {
  admin: 'bqd-admin@example.test',
  designer: 'bqd-designer@example.test',
  head: 'bqd-head@example.test',
  sales: 'bqd-sales@example.test',
  purchase: 'bqd-purchase@example.test',
  outsider: 'bqd-outsider@example.test',
};

function csrfFrom(response: request.Response) {
  const setCookie = response.headers['set-cookie'];
  const cookies = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  const csrfCookie = cookies.find((cookie) => cookie.startsWith('fs_csrf='));
  if (!csrfCookie) throw new Error('CSRF cookie was not returned.');
  return decodeURIComponent(csrfCookie.split(';', 1)[0]!.slice('fs_csrf='.length));
}

async function cleanup() {
  const docs = await pool.query<{ storage_name: string }>('select storage_name from quotation_issue_documents');
  for (const doc of docs.rows) await removePrivateFile(doc.storage_name);
  for (const table of [
    'quotation_customer_decisions', 'quotation_issue_documents', 'quotation_review_actions',
    'quotation_revision_contributors', 'quotation_lines', 'quotation_revisions', 'quotations',
    'design_customer_decisions', 'design_review_actions', 'design_revision_files', 'survey_revision_files', 'survey_revisions',
    'boq_review_actions', 'boq_revision_contributors', 'estimate_cost_lines', 'boq_lines', 'boq_revisions',
    'boq_template_items', 'boq_templates', 'design_package_revisions', 'design_jobs',
    'opportunity_members', 'opportunities', 'lead_members', 'leads', 'customer_members',
    'customer_addresses', 'sites', 'customer_contacts', 'customers', 'service_categories',
    'item_rate_versions', 'item_brand_offerings', 'item_brands', 'items', 'item_family_specifications', 'item_families', 'brands', 'item_categories', 'units',
  ]) {
    await pool.query(`delete from ${table}`);
  }
  await pool.query("delete from document_counters where document_type in ('LEAD', 'QUOTATION')");
  await pool.query('delete from auth_sessions');
  await pool.query('delete from notifications');
  await pool.query('delete from outbox_jobs');
  await cleanupTestAuditEvents(pool);
  await pool.query('delete from users where email_normalized = any($1)', [Object.values(emails)]);
}

async function setup() {
  await cleanup();
  const company = (await pool.query<{ id: string }>('select id from companies order by created_at limit 1')).rows[0];
  if (!company) throw new Error('Company missing');
  const passwordHash = await hashPassword(password);
  const defs = [
    [emails.admin, 'BQD Admin', 'BQD-ADM', 'system_admin'],
    [emails.designer, 'BQD Designer', 'BQD-DES', 'design_engineer'],
    [emails.head, 'BQD Head', 'BQD-DH', 'design_head'],
    [emails.sales, 'BQD Sales', 'BQD-SAL', 'sales_manager'],
    [emails.purchase, 'BQD Purchase', 'BQD-PUR', 'purchase_manager'],
    [emails.outsider, 'BQD Outsider', 'BQD-OUT', 'purchase_executive'],
  ] as const;

  const users = new Map<string, string>();
  for (const [email, name, code, roleCode] of defs) {
    const res = await pool.query<{ id: string }>(`
      insert into users (company_id, employee_code, name, email, email_normalized, password_hash, status, must_change_password)
      values ($1, $2, $3, $4, $4, $5, 'active', false) returning id
    `, [company.id, code, name, email, passwordHash]);
    users.set(email, res.rows[0]!.id);
    await pool.query(
      'insert into user_role_assignments (company_id, user_id, role_id) select $1, $2, id from roles where company_id = $1 and code = $3',
      [company.id, res.rows[0]!.id, roleCode],
    );
  }

  const adminId = users.get(emails.admin)!;
  const designerId = users.get(emails.designer)!;
  const headId = users.get(emails.head)!;
  const salesId = users.get(emails.sales)!;
  const purchaseId = users.get(emails.purchase)!;

  const service = (await pool.query<{ id: string }>(
    `insert into service_categories (company_id, code, name, name_normalized, created_by_user_id) values ($1, 'BQD-SRV', 'Hydrant Systems', 'hydrant systems', $2) returning id`,
    [company.id, adminId],
  )).rows[0]!;
  const purpose = (await pool.query<{ id: string }>(`select id from lead_purposes where company_id = $1 and code = 'NEW_PROJECT'`, [company.id])).rows[0]!;
  const sector = (await pool.query<{ id: string }>(`select id from market_sectors where company_id = $1 and code = 'INDUSTRIAL'`, [company.id])).rows[0]!;
  const customer = (await pool.query<{ id: string }>(
    `insert into customers (company_id, display_name, display_name_normalized, created_by_user_id) values ($1, 'Acme Fire Industrial Ltd.', 'acme fire industrial ltd.', $2) returning id`,
    [company.id, salesId],
  )).rows[0]!;
  const contact = (await pool.query<{ id: string }>(
    `insert into customer_contacts (company_id, customer_id, name, phone, phone_normalized, is_primary, created_by_user_id) values ($1, $2, 'Acme Contact', '9876543210', '+919876543210', true, $3) returning id`,
    [company.id, customer.id, salesId],
  )).rows[0]!;
  const site = (await pool.query<{ id: string }>(
    `insert into sites (company_id, customer_id, name, address_line_1, city, country, created_by_user_id) values ($1, $2, 'Acme Unit 1', 'Plot 1', 'Surat', 'India', $3) returning id`,
    [company.id, customer.id, salesId],
  )).rows[0]!;
  const lead = (await pool.query<{ id: string }>(`
    insert into leads (company_id, lead_number, inquiry_name, contact_name, phone, phone_normalized, source, service_category_id, purpose_id, sector_id, owner_user_id, customer_id, primary_contact_id, site_id, stage, qualification_notes, created_by_user_id)
    values ($1, 'BQD-LEAD-001', 'Acme Plant Fire Protection', 'Acme Contact', '9876543210', '+919876543210', 'Direct', $2, $3, $4, $5, $6, $7, $8, 'design_authorized', 'Confirmed scope', $5) returning id
  `, [company.id, service.id, purpose.id, sector.id, salesId, customer.id, contact.id, site.id])).rows[0]!;
  const opportunity = (await pool.query<{ id: string }>(`
    insert into opportunities (company_id, lead_id, customer_id, primary_contact_id, site_id, title, created_by_user_id)
    values ($1, $2, $3, $4, $5, 'Acme Plant Opp', $6) returning id
  `, [company.id, lead.id, customer.id, contact.id, site.id, salesId])).rows[0]!;

  for (const uid of [salesId, purchaseId, designerId, headId]) {
    await pool.query(`insert into lead_members (company_id, lead_id, user_id, role) values ($1, $2, $3, 'collaborator') on conflict do nothing`, [company.id, lead.id, uid]);
    await pool.query(`insert into opportunity_members (company_id, opportunity_id, user_id, role) values ($1, $2, $3, 'sales') on conflict do nothing`, [company.id, opportunity.id, uid]);
  }
  await pool.query(`insert into customer_members (company_id, customer_id, user_id, role) values ($1, $2, $3, 'owner')`, [company.id, customer.id, salesId]);

  const job = (await pool.query<{ id: string }>(`
    insert into design_jobs (company_id, lead_id, opportunity_id, title, status, designer_user_id, design_head_user_id, authorization_notes, authorized_by_user_id, designer_assigned_at, design_due_at, designer_completed_at)
    values ($1, $2, $3, 'Acme Design Job', 'customer_approved', $4, $5, 'Authorized', $6, now() - interval '1 day', now() + interval '1 day', now()) returning id
  `, [company.id, lead.id, opportunity.id, designerId, headId, salesId])).rows[0]!;
  const design = (await pool.query<{ id: string }>(`
    insert into design_package_revisions (company_id, design_job_id, revision_number, title, change_summary, status, created_by_user_id, submitted_by_user_id, submitted_at)
    values ($1, $2, 1, 'CAD Rev 1', 'Approved drawings', 'customer_approved', $3, $3, now()) returning id
  `, [company.id, job.id, designerId])).rows[0]!;
  await pool.query(`insert into design_customer_decisions (company_id, revision_id, decision, evidence_reference, recorded_by_user_id) values ($1, $2, 'approved', 'Customer email ok', $3)`, [company.id, design.id, salesId]);

  const unit = (await pool.query<{ id: string }>(
    `insert into units (company_id, code, name, name_normalized, symbol, created_by_user_id) values ($1, 'BQDNOS', 'BQD Numbers', 'bqd numbers', 'Nos', $2) returning id`,
    [company.id, adminId],
  )).rows[0]!;
  const category = (await pool.query<{ id: string }>(
    `insert into item_categories (company_id, code, name, name_normalized, created_by_user_id) values ($1, 'BQDCAT', 'Hydrant Valves', 'hydrant valves', $2) returning id`,
    [company.id, adminId],
  )).rows[0]!;
  const item = (await pool.query<{ id: string }>(
    `insert into items (company_id, code, name, name_normalized, specification, category_id, unit_id, created_by_user_id) values ($1, 'LV-63', 'Single Headed Landing Valve', 'single headed landing valve', 'IS 5290 GM 63mm', $2, $3, $4) returning id`,
    [company.id, category.id, unit.id, adminId],
  )).rows[0]!;
  const brand = (await pool.query<{ id: string }>(
    `insert into brands (company_id, code, name, name_normalized, created_by_user_id) values ($1, 'NEWAGE', 'NewAge', 'newage', $2) returning id`,
    [company.id, adminId],
  )).rows[0]!;
  await pool.query(`insert into item_brands (company_id, item_id, brand_id, created_by_user_id) values ($1, $2, $3, $4)`, [company.id, item.id, brand.id, adminId]);
  const offering = (await pool.query<{ id: string }>(
    `insert into item_brand_offerings (company_id, item_id, brand_id, manufacturer_model, is_preferred, created_by_user_id) values ($1, $2, $3, 'NA-LV63', true, $4) returning id`,
    [company.id, item.id, brand.id, adminId],
  )).rows[0]!;
  const rate = (await pool.query<{ id: string }>(`
    insert into item_rate_versions (company_id, item_id, offering_id, currency, effective_from, supply_rate, labour_rate, miscellaneous_rate, created_by_user_id)
    values ($1, $2, $4, 'INR', current_date, '2000.0000', '300.0000', '50.0000', $3) returning id
  `, [company.id, item.id, adminId, offering.id])).rows[0]!;

  // Technical-only BOQ template (no costing/purchase/admin chain)
  const template = (await pool.query<{ id: string }>(`
    insert into boq_templates (company_id, sector_id, name, created_by_user_id)
    values ($1, $2, 'Industrial Technical Template', $3) returning id
  `, [company.id, sector.id, adminId])).rows[0]!;
  await pool.query(`
    insert into boq_template_items (company_id, template_id, item_id, section, sort_order)
    values ($1, $2, $3, 'Hydrant Risers', 1)
  `, [company.id, template.id, item.id]);

  return { customerId: customer.id, jobId: job.id, designId: design.id, rateId: rate.id };
}

async function login(app: ReturnType<typeof createApp>, email: string) {
  const agent = request.agent(app);
  const res = await agent.post('/api/v1/auth/login').set('Origin', origin).send({ email, password });
  expect(res.status).toBe(200);
  return { agent, csrf: csrfFrom(res) };
}

describe('2026-11-29 Technical BOQ -> Editable-Default Quotation -> Subfolder Tree integration', () => {
  let fx: Awaited<ReturnType<typeof setup>>;
  beforeAll(async () => {
    fx = await setup();
  });
  afterAll(async () => {
    await cleanup();
    await closePdfBrowser();
    await closeDatabase();
  });

  it('runs technical BOQ (Design Head approval), master-default quotation with overrides/bulk-markup/readiness, subfolder PDF & scoped documents-tree', async () => {
    const app = createApp();
    const [designer, head, purchase, sales, outsider] = await Promise.all([
      login(app, emails.designer),
      login(app, emails.head),
      login(app, emails.purchase),
      login(app, emails.sales),
      login(app, emails.outsider),
    ]);

    // 1. Designer creates BOQ from technical template, edits qty, submits -> design_head_review
    const createdBoq = await designer.agent.post(`/api/v1/engineering/design-jobs/${fx.jobId}/boqs`)
      .set('Origin', origin).set('X-CSRF-Token', designer.csrf)
      .send({ designRevisionId: fx.designId, title: 'Technical Scope R1', changeSummary: 'Initial technical quantities' });
    expect(createdBoq.status).toBe(201);
    const boqId = createdBoq.body.data.revision.id as string;

    const ws1 = await designer.agent.get(`/api/v1/engineering/design-jobs/${fx.jobId}/boqs`);
    expect(ws1.status).toBe(200);
    const techLineId = ws1.body.data.boqs[0].technicalLines[0].id as string;
    expect(ws1.body.data.boqs[0].canViewEstimate).toBe(false);

    const qtyRes = await designer.agent.patch(`/api/v1/engineering/design-jobs/${fx.jobId}/boqs/${boqId}/lines/quantities`)
      .set('Origin', origin).set('X-CSRF-Token', designer.csrf)
      .send({ expectedVersion: 1, updates: [{ lineId: techLineId, quantity: '5' }] });
    expect(qtyRes.status).toBe(200);

    const subBoq = await designer.agent.post(`/api/v1/engineering/design-jobs/${fx.jobId}/boqs/${boqId}/submit`)
      .set('Origin', origin).set('X-CSRF-Token', designer.csrf)
      .send({ expectedVersion: qtyRes.body.data.rowVersion });
    expect(subBoq.status).toBe(200);
    expect(subBoq.body.data.revision.status).toBe('design_head_review');

    // Design Head reviews & approves BOQ directly
    const approvedBoq = await head.agent.post(`/api/v1/engineering/design-jobs/${fx.jobId}/boqs/${boqId}/design-head-review`)
      .set('Origin', origin).set('X-CSRF-Token', head.csrf)
      .send({ decision: 'approved', expectedVersion: subBoq.body.data.revision.rowVersion });
    expect(approvedBoq.status).toBe(200);
    expect(approvedBoq.body.data.revision.status).toBe('approved');

    // 2. Quotation created from approved BOQ auto-fetches master rates without mutating master rate table
    const qCreated = await purchase.agent.post(`/api/v1/engineering/design-jobs/${fx.jobId}/quotations`)
      .set('Origin', origin).set('X-CSRF-Token', purchase.csrf)
      .send({
        boqRevisionId: boqId,
        title: 'Acme Hydrant Commercial Quote R1',
        exclusions: 'Civil excavation',
        deliveryTerms: '3 weeks',
        paymentTerms: '30% advance, 70% delivery',
      });
    expect(qCreated.status).toBe(201);
    const quoteRevId = qCreated.body.data.revision.id as string;

    const qDetail1 = await purchase.agent.get(`/api/v1/quotations/${quoteRevId}`);
    expect(qDetail1.status).toBe(200);
    const qRev1 = qDetail1.body.data.revision;
    expect(qRev1.lines[0].defaultSupplyRate).toBe('2000.0000');
    expect(qRev1.lines[0].supplyRate).toBe('2000.0000');
    expect(qRev1.lines[0].isRateOverridden).toBe(false);
    expect(qRev1.nextStepReadiness.isReady).toBe(false);

    // Override supplyRate on Quotation draft -> isRateOverridden=true, master item_rate_versions unchanged
    const qLineId = qRev1.lines[0].id as string;
    const patchedLine = await purchase.agent.patch(`/api/v1/engineering/design-jobs/${fx.jobId}/quotations/${quoteRevId}/lines/pricing`)
      .set('Origin', origin).set('X-CSRF-Token', purchase.csrf)
      .send({ expectedVersion: qRev1.rowVersion, updates: [{ lineId: qLineId, supplyRate: '2200' }] });
    expect(patchedLine.status).toBe(200);
    expect(patchedLine.body.data.lines[0].isRateOverridden).toBe(true);

    const masterRateRow = await pool.query<{ supply_rate: string }>('select supply_rate from item_rate_versions where id = $1', [fx.rateId]);
    expect(masterRateRow.rows[0]!.supply_rate).toBe('2000.0000');

    // Apply Bulk Markup via /api/v1/quotations/:revisionId/bulk-markup
    const bulkRes = await purchase.agent.patch(`/api/v1/quotations/${quoteRevId}/bulk-markup`)
      .set('Origin', origin).set('X-CSRF-Token', purchase.csrf)
      .send({ expectedVersion: patchedLine.body.data.revision.rowVersion, sectionName: 'Hydrant Risers', markupPercent: '20' });
    expect(bulkRes.status).toBe(200);
    // (2200 + 300) * 1.2 + 50 = 3050 unitRate * 5 = 15250.00
    expect(bulkRes.body.data.revision.grandTotal).toBe('15250.00');

    // Configure sender & recipient letterhead details -> nextStepReadiness.isReady becomes true -> submit, approve by sales, issue PDF
    const docRes = await purchase.agent.patch(`/api/v1/engineering/design-jobs/${fx.jobId}/quotations/${quoteRevId}/document-details`)
      .set('Origin', origin).set('X-CSRF-Token', purchase.csrf)
      .send({
        expectedVersion: bulkRes.body.data.revision.rowVersion,
        details: {
          senderName: 'Fire Safety Co',
          senderAddress: 'Plot 12, Industrial Estate, Ahmedabad',
          senderContact: '+91 99999 88888',
          recipientAddress: 'Surat GIDC Plot 1',
          recipientContact: 'Acme Contact',
          documentDate: '2026-11-29',
        },
      });
    expect(docRes.status).toBe(200);

    const qReady = await purchase.agent.get(`/api/v1/quotations/${quoteRevId}`);
    expect(qReady.body.data.revision.nextStepReadiness.isReady).toBe(true);

    const qSub = await purchase.agent.post(`/api/v1/engineering/design-jobs/${fx.jobId}/quotations/${quoteRevId}/submit`)
      .set('Origin', origin).set('X-CSRF-Token', purchase.csrf)
      .send({ expectedVersion: docRes.body.data.revision.rowVersion });
    expect(qSub.status).toBe(200);

    const qApp = await sales.agent.post(`/api/v1/engineering/design-jobs/${fx.jobId}/quotations/${quoteRevId}/review`)
      .set('Origin', origin).set('X-CSRF-Token', sales.csrf)
      .send({ decision: 'approved', expectedVersion: qSub.body.data.revision.rowVersion });
    expect(qApp.status).toBe(200);

    const qIss = await sales.agent.post(`/api/v1/engineering/design-jobs/${fx.jobId}/quotations/${quoteRevId}/issue`)
      .set('Origin', origin).set('X-CSRF-Token', sales.csrf)
      .send({ expectedVersion: qApp.body.data.revision.rowVersion });
    expect(qIss.status).toBe(200);

    // 3. Verify quotation PDF saved under <customer_slug>/quotations/<uuid>.pdf
    const storedDoc = await pool.query<{ storage_name: string }>('select storage_name from quotation_issue_documents where quotation_revision_id = $1', [quoteRevId]);
    const storageName = storedDoc.rows[0]!.storage_name;
    expect(storageName).toMatch(/^Acme_Fire_Industrial_Ltd\/quotations\/[a-f0-9-]{36}\.pdf$/i);
    expect(existsSync(resolvePrivateFile(storageName))).toBe(true);

    // 4. Documents tree endpoint returns organized quotations folder to authorized sales user, blocks outsider
    const treeSales = await sales.agent.get(`/api/v1/crm/customers/${fx.customerId}/documents-tree`);
    expect(treeSales.status).toBe(200);
    expect(treeSales.body.data.entitySlug).toBe('Acme_Fire_Industrial_Ltd');
    const qFolder = treeSales.body.data.folders.find((f: { subfolder: string }) => f.subfolder === 'quotations');
    expect(qFolder.count).toBe(1);

    const treeOutsider = await outsider.agent.get(`/api/v1/crm/customers/${fx.customerId}/documents-tree`);
    expect(treeOutsider.status).toBe(403);
  });
});
