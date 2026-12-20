import { randomUUID } from 'node:crypto';
import ExcelJS from 'exceljs';
import sharp from 'sharp';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { activeCompanyProfile } from './config/profiles/index.js';
import { hashPassword } from './core/security/password.js';
import { permissionCatalog } from './core/security/permissions.js';
import { closeDatabase, pool } from './infrastructure/database/db.js';
import { resolveCompanyCommercialBranding } from './infrastructure/documents/commercialBranding.js';
import { removePrivateFile } from './infrastructure/storage/localFileStorage.js';
import { buildQuotationHtml } from './modules/engineering/quotation.template.js';
import { cleanupTestAuditEvents } from './test-helpers/cleanupAuditEvents.js';

const ORIGIN = 'http://localhost:5173';
const PASSWORD = 'DocBrandingTest123!';
const COMPANY_NAME = 'Document Branding Integration Test Co';

function csrfFrom(res: request.Response): string {
  const raw = res.headers['set-cookie'];
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const prefix = `${env.CSRF_COOKIE_NAME}=`;
  const found = list.find((c) => c.startsWith(prefix));
  if (!found) throw new Error('CSRF cookie missing.');
  return decodeURIComponent(found.split(';', 1)[0]!.slice(prefix.length));
}

async function loginAs(app: ReturnType<typeof createApp>, email: string) {
  const agent = request.agent(app);
  const res = await agent
    .post('/api/v1/auth/login')
    .set('Origin', ORIGIN)
    .send({ email, password: PASSWORD });
  expect(res.status).toBe(200);
  const csrf = csrfFrom(res);
  return { agent, csrf };
}

describe('Migrations 0062–0063 — WebP Document Branding, Full Letterhead, Themes & Quotation Snapshot Integration', () => {
  const app = createApp();
  let companyId = '';
  let adminId = '';
  let salesId = '';
  let jobId = '';
  let boqId = '';
  let revId = '';
  let lineId = '';
  const uploadedStorageNames = new Set<string>();

  const adminEmail = 'doc-brand-admin@example.test';
  const salesEmail = 'doc-brand-sales@example.test';

  async function cleanupCompany(targetCompanyId: string) {
    await cleanupTestAuditEvents(pool, targetCompanyId);
    const statements = [
      'delete from quotation_customer_decisions where company_id = $1',
      'delete from quotation_issue_documents where company_id = $1',
      'delete from quotation_review_actions where company_id = $1',
      'delete from quotation_revision_contributors where company_id = $1',
      'delete from quotation_lines where company_id = $1',
      'delete from quotation_revisions where company_id = $1',
      'delete from quotations where company_id = $1',
      'delete from boq_lines where company_id = $1',
      'delete from boq_revisions where company_id = $1',
      'delete from design_package_revisions where company_id = $1',
      'delete from design_jobs where company_id = $1',
      'delete from opportunity_members where company_id = $1',
      'delete from opportunities where company_id = $1',
      'delete from leads where company_id = $1',
      'delete from sites where company_id = $1',
      'delete from customer_contacts where company_id = $1',
      'delete from customers where company_id = $1',
      'delete from service_categories where company_id = $1',
      'delete from lead_purposes where company_id = $1',
      'delete from market_sectors where company_id = $1',
      'delete from item_brand_offerings where company_id = $1',
      'delete from items where company_id = $1',
      'delete from item_categories where company_id = $1',
      'delete from units where company_id = $1',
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

    const adminRoleId = randomUUID();
    const salesRoleId = randomUUID();
    await pool.query(
      `insert into roles (id, company_id, code, name, is_system, is_active) values
       ($1, $3, 'system_admin', 'System Administrator', true, true),
       ($2, $3, 'sales_exec', 'Sales Executive', true, true)`,
      [adminRoleId, salesRoleId, companyId],
    );

    for (const code of Object.keys(permissionCatalog)) {
      await pool.query(
        'insert into role_permissions (role_id, permission_code) values ($1, $2) on conflict do nothing',
        [adminRoleId, code],
      );
    }
    for (const code of [
      'engineering.quotation.read',
      'engineering.quotation.write',
      'engineering.payment_plan.read',
      'crm.lead.read',
      'crm.opportunity.read',
    ]) {
      await pool.query(
        'insert into role_permissions (role_id, permission_code) values ($1, $2) on conflict do nothing',
        [salesRoleId, code],
      );
    }

    const passwordHash = await hashPassword(PASSWORD);
    adminId = randomUUID();
    salesId = randomUUID();
    await pool.query(
      `insert into users (id, company_id, name, email, email_normalized, password_hash, status, must_change_password) values
       ($1, $3, 'Branding Admin', $4, $4, $6, 'active', false),
       ($2, $3, 'Quotation Writer', $5, $5, $6, 'active', false)`,
      [adminId, salesId, companyId, adminEmail, salesEmail, passwordHash],
    );

    await pool.query(
      `insert into user_role_assignments (company_id, user_id, role_id) values
       ($1, $2, $3),
       ($1, $4, $5)`,
      [companyId, adminId, adminRoleId, salesId, salesRoleId],
    );

    await pool.query(
      `insert into company_commercial_settings (
         company_id, legal_name, trade_name, document_number_prefix, is_production_commercial_enabled
       ) values ($1, $2, $3, $4, true)`,
      [
        companyId,
        COMPANY_NAME,
        COMPANY_NAME,
        activeCompanyProfile.defaults.defaultDocumentPrefix,
      ],
    );

    // Minimal CRM + Engineering Quotation hierarchy
    const service = (
      await pool.query<{ id: string }>(
        `insert into service_categories (company_id, code, name, name_normalized, created_by_user_id)
         values ($1, 'DB-SRV', 'Fire Hydrant', 'fire hydrant', $2) returning id`,
        [companyId, adminId],
      )
    ).rows[0]!;
    const purpose = (
      await pool.query<{ id: string }>(
        `insert into lead_purposes (company_id, code, name, name_normalized, created_by_user_id)
         values ($1, 'DB-PRP', 'New Project', 'new project', $2) returning id`,
        [companyId, adminId],
      )
    ).rows[0]!;
    const sector = (
      await pool.query<{ id: string }>(
        `insert into market_sectors (company_id, code, name, name_normalized, created_by_user_id)
         values ($1, 'DB-SEC', 'Industrial', 'industrial', $2) returning id`,
        [companyId, adminId],
      )
    ).rows[0]!;
    const customer = (
      await pool.query<{ id: string }>(
        `insert into customers (company_id, display_name, display_name_normalized, legal_name, created_by_user_id)
         values ($1, 'Apex Chem', 'apex chem', 'Apex Chem Ltd', $2) returning id`,
        [companyId, adminId],
      )
    ).rows[0]!;
    const contact = (
      await pool.query<{ id: string }>(
        `insert into customer_contacts (company_id, customer_id, name, phone, phone_normalized, is_primary, created_by_user_id)
         values ($1, $2, 'Ravi Shah', '9898901234', '+919898901234', true, $3) returning id`,
        [companyId, customer.id, adminId],
      )
    ).rows[0]!;
    const site = (
      await pool.query<{ id: string }>(
        `insert into sites (company_id, customer_id, name, address_line_1, city, country, created_by_user_id)
         values ($1, $2, 'Plot A', 'GIDC Ankleshwar', 'Ankleshwar', 'India', $3) returning id`,
        [companyId, customer.id, adminId],
      )
    ).rows[0]!;
    const lead = (
      await pool.query<{ id: string }>(
        `insert into leads (company_id, lead_number, inquiry_name, contact_name, phone, phone_normalized, source, service_category_id, purpose_id, sector_id, owner_user_id, customer_id, primary_contact_id, site_id, stage, qualification_notes, created_by_user_id)
         values ($1, 'DB-LEAD-1', 'Hydrant Line', 'Ravi', '9898901234', '+919898901234', 'Direct', $2, $3, $4, $5, $6, $7, $8, 'design_authorized', 'Notes', $5) returning id`,
        [companyId, service.id, purpose.id, sector.id, salesId, customer.id, contact.id, site.id],
      )
    ).rows[0]!;
    const opp = (
      await pool.query<{ id: string }>(
        `insert into opportunities (company_id, lead_id, customer_id, primary_contact_id, site_id, title, created_by_user_id)
         values ($1, $2, $3, $4, $5, 'Hydrant Plant Opp', $6) returning id`,
        [companyId, lead.id, customer.id, contact.id, site.id, salesId],
      )
    ).rows[0]!;
    await pool.query(
      `insert into opportunity_members (company_id, opportunity_id, user_id, role) values ($1, $2, $3, 'owner')`,
      [companyId, opp.id, salesId],
    );
    const job = (
      await pool.query<{ id: string }>(
        `insert into design_jobs (company_id, lead_id, opportunity_id, title, status, designer_user_id, design_head_user_id, authorization_notes, authorized_by_user_id, designer_assigned_at, design_due_at, designer_completed_at)
         values ($1, $2, $3, 'Hydrant Job', 'customer_approved', $4, $4, 'Approved', $4, now() - interval '1 day', now() + interval '1 day', now()) returning id`,
        [companyId, lead.id, opp.id, adminId],
      )
    ).rows[0]!;
    jobId = job.id;
    const dRev = (
      await pool.query<{ id: string }>(
        `insert into design_package_revisions (company_id, design_job_id, revision_number, title, change_summary, status, created_by_user_id, submitted_by_user_id, submitted_at)
         values ($1, $2, 1, 'D1', 'Init', 'customer_approved', $3, $3, now()) returning id`,
        [companyId, jobId, adminId],
      )
    ).rows[0]!;
    const boq = (
      await pool.query<{ id: string }>(
        `insert into boq_revisions (company_id, design_job_id, design_revision_id, revision_number, title, change_summary, status, created_by_user_id, submitted_by_user_id, submitted_at)
         values ($1, $2, $3, 1, 'BOQ 1', 'Approved', 'approved', $4, $4, now()) returning id`,
        [companyId, jobId, dRev.id, adminId],
      )
    ).rows[0]!;
    boqId = boq.id;
    const unit = (
      await pool.query<{ id: string }>(
        `insert into units (company_id, code, name, name_normalized, symbol, allow_fractional, created_by_user_id)
         values ($1, 'DB-NOS', 'Numbers', 'numbers', 'NOS', false, $2) returning id`,
        [companyId, adminId],
      )
    ).rows[0]!;
    const cat = (
      await pool.query<{ id: string }>(
        `insert into item_categories (company_id, code, name, name_normalized, created_by_user_id)
         values ($1, 'DB-CAT', 'Hydrant Pumps', 'hydrant pumps', $2) returning id`,
        [companyId, adminId],
      )
    ).rows[0]!;
    const item = (
      await pool.query<{ id: string }>(
        `insert into items (company_id, code, name, name_normalized, specification, category_id, unit_id, item_type, default_boq_visibility, created_by_user_id)
         values ($1, 'DB-PUMP', 'Main Fire Pump', 'main fire pump', '1800 LPM centrifugal pump', $2, $3, 'standard', 'customer', $4) returning id`,
        [companyId, cat.id, unit.id, adminId],
      )
    ).rows[0]!;
    const offering = (
      await pool.query<{ id: string }>(
        `insert into item_brand_offerings (company_id, item_id, manufacturer_model, is_preferred, created_by_user_id)
         values ($1, $2, 'KL-1800', true, $3) returning id`,
        [companyId, item.id, adminId],
      )
    ).rows[0]!;
    const boqLine = (
      await pool.query<{ id: string }>(
        `insert into boq_lines (company_id, boq_revision_id, item_id, line_number, section, item_code_snapshot, item_name_snapshot, specification_snapshot, unit_id, unit_symbol_snapshot, quantity, line_visibility)
         values ($1, $2, $3, 1, 'Pump House', 'DB-PUMP', 'Main Fire Pump', '1800 LPM centrifugal pump', $4, 'NOS', '1.0000', 'customer') returning id`,
        [companyId, boq.id, item.id, unit.id],
      )
    ).rows[0]!;
    const quotation = (
      await pool.query<{ id: string }>(
        `insert into quotations (company_id, design_job_id, opportunity_id, quotation_number, created_by_user_id)
         values ($1, $2, $3, 'DB-QUO-2026-0001', $4) returning id`,
        [companyId, jobId, opp.id, adminId],
      )
    ).rows[0]!;
    const qRev = (
      await pool.query<{ id: string }>(
        `insert into quotation_revisions (company_id, quotation_id, boq_revision_id, revision_number, status, title, customer_name_snapshot, exclusions, delivery_terms, payment_terms, subtotal, grand_total, created_by_user_id)
         values ($1, $2, $3, 1, 'draft', 'Hydrant Quote', 'Apex Chem', 'Excl', 'Del', 'Pay', '10000.00', '10000.00', $4) returning id`,
        [companyId, quotation.id, boq.id, salesId],
      )
    ).rows[0]!;
    revId = qRev.id;
    const qLine = (
      await pool.query<{ id: string }>(
        `insert into quotation_lines (company_id, quotation_revision_id, boq_line_id, offering_id, manufacturer_model_snapshot, line_visibility, bundle_pricing_mode, line_number, sort_order, section_snapshot, item_code_snapshot, item_name_snapshot, specification_snapshot, unit_symbol_snapshot, quantity, unit_rate, supply_rate, labour_rate, quoted_unit_rate, line_subtotal, line_total)
         values ($1, $2, $3, $4, 'KL-1800', 'customer', 'rollup_children', 1, 1, 'Pump House', 'DB-PUMP', 'Main Fire Pump', '1800 LPM centrifugal pump', 'NOS', '1.0000', '10000.00', '8000.0000', '2000.0000', '10000.0000', '10000.00', '10000.00') returning id`,
        [companyId, revId, boqLine.id, offering.id],
      )
    ).rows[0]!;
    lineId = qLine.id;
  });

  afterAll(async () => {
    for (const storageName of uploadedStorageNames) {
      await removePrivateFile(storageName).catch(() => undefined);
    }
    if (companyId) {
      await cleanupCompany(companyId);
      await pool.query('delete from companies where id = $1', [companyId]);
    }
    await closeDatabase();
  });

  it('migrates legacy showInstallationRate JSONB to showLabourRate via 0063 UPDATE semantics and preserves data', async () => {
    await pool.query(
      `update company_commercial_settings
          set quotation_settings_jsonb = '{"allowedParentPricingModes":["lump_sum_parent","rollup_children"],"defaultParentPricingMode":"rollup_children","pdfColumns":{"showMakeModel":true,"showUnitRate":true,"showAmount":true,"showSupplyRate":true,"showInstallationRate":true,"showSectionTotals":true,"showSignatureAndStamp":true}}'::jsonb
        where company_id = $1`,
      [companyId],
    );

    const beforeFallback = await resolveCompanyCommercialBranding(companyId);
    expect(beforeFallback.quotationSettings.pdfColumns.showLabourRate).toBe(true);

    // Execute the exact 0063 data migration SQL against live PostgreSQL JSONB
    await pool.query(
      `UPDATE company_commercial_settings
          SET quotation_settings_jsonb = jsonb_set(
                quotation_settings_jsonb #- '{pdfColumns,showInstallationRate}',
                '{pdfColumns,showLabourRate}',
                COALESCE(
                  quotation_settings_jsonb->'pdfColumns'->'showLabourRate',
                  quotation_settings_jsonb->'pdfColumns'->'showInstallationRate',
                  'false'::jsonb
                ),
                true
              )
        WHERE company_id = $1
          AND jsonb_exists(COALESCE(quotation_settings_jsonb->'pdfColumns', '{}'::jsonb), 'showInstallationRate')`,
      [companyId],
    );

    const migratedRow = (
      await pool.query<{ quotation_settings_jsonb: Record<string, unknown> }>(
        `select quotation_settings_jsonb from company_commercial_settings where company_id = $1`,
        [companyId],
      )
    ).rows[0]!;
    const pdfCols = migratedRow.quotation_settings_jsonb.pdfColumns as Record<string, unknown>;
    expect(pdfCols.showLabourRate).toBe(true);
    expect('showInstallationRate' in pdfCols).toBe(false);
  });

  it('uploads full_letterhead, logo, signature, and stamp WebP slots cleanly, rejects spoof (422), and serves WebP', async () => {
    const admin = await loginAs(app, adminEmail);
    const sales = await loginAs(app, salesEmail);

    // Non-admin blocked from document-branding settings
    const forbiddenRes = await sales.agent
      .get('/api/v1/admin/company-settings/document-branding')
      .set('Origin', ORIGIN);
    expect(forbiddenRes.status).toBe(403);

    // Create real PNG, JPEG, and WebP images via sharp
    const bannerBuf = await sharp({
      create: { width: 3200, height: 800, channels: 4, background: { r: 30, g: 58, b: 138, alpha: 1 } },
    })
      .png()
      .toBuffer();
    const pngBuf = await sharp({
      create: { width: 1500, height: 500, channels: 4, background: { r: 200, g: 30, b: 30, alpha: 0.7 } },
    })
      .png()
      .toBuffer();
    const jpgBuf = await sharp({
      create: { width: 800, height: 400, channels: 3, background: { r: 10, g: 20, b: 30 } },
    })
      .jpeg()
      .toBuffer();
    const webpBuf = await sharp({
      create: { width: 700, height: 700, channels: 4, background: { r: 20, g: 80, b: 180, alpha: 0.9 } },
    })
      .webp()
      .toBuffer();

    const footerBuf = await sharp({
      create: { width: 3200, height: 600, channels: 4, background: { r: 30, g: 41, b: 59, alpha: 1 } },
    })
      .png()
      .toBuffer();
    const brochureBuf = await sharp({
      create: { width: 2000, height: 2800, channels: 4, background: { r: 139, g: 30, b: 30, alpha: 1 } },
    })
      .png()
      .toBuffer();

    const fullLhRes = await admin.agent
      .post('/api/v1/admin/company-settings/branding/full_letterhead')
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', admin.csrf)
      .attach('file', bannerBuf, { filename: 'banner.png', contentType: 'image/png' });
    expect(fullLhRes.status).toBe(200);
    expect(fullLhRes.body.data.branding.hasFullLetterhead).toBe(true);
    expect(fullLhRes.body.data.branding.fullLetterheadStorageName).toMatch(/\.webp$/);
    uploadedStorageNames.add(fullLhRes.body.data.branding.fullLetterheadStorageName);

    const brochureRes = await admin.agent
      .post('/api/v1/admin/company-settings/branding/brochure_page')
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', admin.csrf)
      .attach('file', brochureBuf, { filename: 'brochure.png', contentType: 'image/png' });
    expect(brochureRes.status).toBe(200);
    expect(brochureRes.body.data.branding.hasBrochurePage).toBe(true);
    expect(brochureRes.body.data.branding.brochureStorageName).toMatch(/\.webp$/);
    uploadedStorageNames.add(brochureRes.body.data.branding.brochureStorageName);

    const getBrochureRes = await admin.agent
      .get('/api/v1/admin/company-settings/branding/brochure_page')
      .set('Origin', ORIGIN)
      .buffer(true)
      .parse((response, callback) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => callback(null, Buffer.concat(chunks)));
      });
    expect(getBrochureRes.status).toBe(200);
    expect(getBrochureRes.headers['content-type']).toContain('image/webp');
    const brochureMeta = await sharp(getBrochureRes.body as Buffer).metadata();
    expect(brochureMeta.format).toBe('webp');
    expect(brochureMeta.width).toBeLessThanOrEqual(1654);
    expect(brochureMeta.height).toBeLessThanOrEqual(2339);

    const fullFooterRes = await admin.agent
      .post('/api/v1/admin/company-settings/branding/full_footer')
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', admin.csrf)
      .attach('file', footerBuf, { filename: 'footer.png', contentType: 'image/png' });
    expect(fullFooterRes.status).toBe(200);
    expect(fullFooterRes.body.data.branding.hasFullFooter).toBe(true);
    expect(fullFooterRes.body.data.branding.fullFooterStorageName).toMatch(/\.webp$/);
    uploadedStorageNames.add(fullFooterRes.body.data.branding.fullFooterStorageName);

    const getFullFooterRes = await admin.agent
      .get('/api/v1/admin/company-settings/branding/full_footer')
      .set('Origin', ORIGIN)
      .buffer(true)
      .parse((response, callback) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => callback(null, Buffer.concat(chunks)));
      });
    expect(getFullFooterRes.status).toBe(200);
    expect(getFullFooterRes.headers['content-type']).toContain('image/webp');
    const footerMeta = await sharp(getFullFooterRes.body as Buffer).metadata();
    expect(footerMeta.format).toBe('webp');
    expect(footerMeta.width).toBeLessThanOrEqual(2480);
    expect(footerMeta.height).toBeLessThanOrEqual(350);

    const getFullLhRes = await admin.agent
      .get('/api/v1/admin/company-settings/branding/full_letterhead')
      .set('Origin', ORIGIN)
      .buffer(true)
      .parse((response, callback) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => callback(null, Buffer.concat(chunks)));
      });
    expect(getFullLhRes.status).toBe(200);
    expect(getFullLhRes.headers['content-type']).toContain('image/webp');
    const bannerMeta = await sharp(getFullLhRes.body as Buffer).metadata();
    expect(bannerMeta.format).toBe('webp');
    expect(bannerMeta.width).toBeLessThanOrEqual(2480);
    expect(bannerMeta.height).toBeLessThanOrEqual(600);

    const logoRes = await admin.agent
      .post('/api/v1/admin/company-settings/branding/logo')
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', admin.csrf)
      .attach('file', pngBuf, { filename: 'logo.png', contentType: 'image/png' });
    expect(logoRes.status).toBe(200);
    expect(logoRes.body.data.branding.hasLogo).toBe(true);
    expect(logoRes.body.data.branding.logoStorageName).toMatch(/\.webp$/);
    uploadedStorageNames.add(logoRes.body.data.branding.logoStorageName);

    const sigRes = await admin.agent
      .post('/api/v1/admin/company-settings/branding/signature')
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', admin.csrf)
      .attach('file', jpgBuf, { filename: 'signature.jpg', contentType: 'image/jpeg' });
    expect(sigRes.status).toBe(200);
    expect(sigRes.body.data.branding.hasSignature).toBe(true);
    expect(sigRes.body.data.branding.signatureStorageName).toMatch(/\.webp$/);
    uploadedStorageNames.add(sigRes.body.data.branding.signatureStorageName);

    const stampRes = await admin.agent
      .post('/api/v1/admin/company-settings/branding/stamp')
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', admin.csrf)
      .attach('file', webpBuf, { filename: 'stamp.webp', contentType: 'image/webp' });
    expect(stampRes.status).toBe(200);
    expect(stampRes.body.data.branding.hasStamp).toBe(true);
    expect(stampRes.body.data.branding.stampStorageName).toMatch(/\.webp$/);
    uploadedStorageNames.add(stampRes.body.data.branding.stampStorageName);

    // Reject spoofed non-image bytes cleanly with 422
    const spoofRes = await admin.agent
      .post('/api/v1/admin/company-settings/branding/stamp')
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', admin.csrf)
      .attach('file', Buffer.from('not a real png file'), {
        filename: 'fake.png',
        contentType: 'image/png',
      });
    expect(spoofRes.status).toBe(422);

    // Serves WebP inline & verifies /platform/bootstrap logoUrl + /platform/logo cached endpoint
    const getSigRes = await admin.agent
      .get('/api/v1/admin/company-settings/branding/signature')
      .set('Origin', ORIGIN);
    expect(getSigRes.status).toBe(200);
    expect(getSigRes.headers['content-type']).toContain('image/webp');

    const bootRes = await sales.agent.get('/api/v1/platform/bootstrap').set('Origin', ORIGIN);
    expect(bootRes.status).toBe(200);
    expect(bootRes.body.data.hasLogo).toBe(true);
    expect(bootRes.body.data.logoUrl).toMatch(/^\/api\/v1\/platform\/logo\?v=\d+$/);

    const publicLogoRes = await sales.agent
      .get(bootRes.body.data.logoUrl.replace(/^\/api\/v1/, '/api/v1'))
      .set('Origin', ORIGIN);
    expect(publicLogoRes.status).toBe(200);
    expect(publicLogoRes.headers['content-type']).toBe('image/webp');
    expect(publicLogoRes.headers['x-content-type-options']).toBe('nosniff');
    expect(publicLogoRes.headers['cache-control']).toBe('public, max-age=31536000, immutable');

    const unversionedLogoRes = await sales.agent.get('/api/v1/platform/logo').set('Origin', ORIGIN);
    expect(unversionedLogoRes.status).toBe(200);
    expect(unversionedLogoRes.headers['cache-control']).toBe('public, max-age=300');
  });

  it('enforces 400 INVALID_PDF_TEMPLATE, saves Labour Rate + theme settings, and freezes issued-revision snapshots', async () => {
    const admin = await loginAs(app, adminEmail);
    const sales = await loginAs(app, salesEmail);

    // Invalid default mode not in allowed list -> 422
    const badPolicyRes = await admin.agent
      .put('/api/v1/admin/company-settings/document-branding')
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', admin.csrf)
      .send({
        allowedParentPricingModes: ['lump_sum_parent'],
        defaultParentPricingMode: 'rollup_children',
        headerMode: 'full_letterhead',
        defaultPdfTemplate: 'professional',
        sectionBandColor: '#1E3A8A',
        pdfColumns: {
          showMakeModel: true,
          showUnitRate: true,
          showAmount: true,
          showSupplyRate: false,
          showLabourRate: false,
          showSectionTotals: true,
          showSignatureAndStamp: true,
        },
      });
    expect(badPolicyRes.status).toBe(422);

    // Save custom columns (showSupplyRate: true, showLabourRate: true, showUnitRate: false), theme & layout settings
    const savePolicyRes = await admin.agent
      .put('/api/v1/admin/company-settings/document-branding')
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', admin.csrf)
      .send({
        allowedParentPricingModes: ['lump_sum_parent'],
        defaultParentPricingMode: 'lump_sum_parent',
        headerMode: 'full_letterhead',
        defaultPdfTemplate: 'local',
        sectionBandColor: '#1E3A8A',
        showFooterBanner: true,
        showSummaryCover: true,
        showBrochurePage: true,
        brochurePlacement: 'front_cover',
        repeatLetterheadMode: 'every_page',
        repeatMetaBoxMode: 'first_page_only',
        termsPlacement: 'after_summary',
        titles: {
          summaryPageTitle: 'Commercial Offer Summary',
          summarySectionHeading: 'SUMMARY OF SYSTEMS',
          detailPageTitle: 'QUOTATION',
          detailSectionHeading: 'ITEMIZED BILL OF QUANTITIES',
        },
        labels: {
          rateColumnLabel: 'SITC Rate',
          amountColumnLabel: 'SITC Amount',
          subtotalRowLabel: 'SUB TOTAL',
        },
        pdfColumns: {
          showMakeModel: true,
          showUnitRate: false,
          showAmount: true,
          showSupplyRate: true,
          showLabourRate: true,
          showSectionTotals: true,
          showSignatureAndStamp: true,
        },
      });
    expect(savePolicyRes.status).toBe(200);
    expect(savePolicyRes.body.data.branding.quotationSettings.allowedParentPricingModes).toEqual([
      'lump_sum_parent',
    ]);
    expect(savePolicyRes.body.data.branding.quotationSettings.defaultPdfTemplate).toBe('local');
    expect(savePolicyRes.body.data.branding.quotationSettings.sectionBandColor).toBe('#1E3A8A');

    // Audit event recorded
    const auditRows = await pool.query<{ action: string }>(
      `select action from audit_events where company_id = $1 and action = 'admin.company_document_settings_updated'`,
      [companyId],
    );
    expect(auditRows.rows.length).toBeGreaterThanOrEqual(1);

    // Workspace exposes quotationPolicy to quotation writers
    const wsRes = await sales.agent
      .get(`/api/v1/engineering/design-jobs/${jobId}/quotations`)
      .set('Origin', ORIGIN);
    expect(wsRes.status).toBe(200);
    expect(wsRes.body.data.quotationPolicy).toEqual({
      allowedParentPricingModes: ['lump_sum_parent'],
      defaultParentPricingMode: 'lump_sum_parent',
    });

    // Strict template validation: HTTP 400 on invalid ?template= for BOQ & Quotation PDF routes
    const badBoqTemplate = await admin.agent
      .get(`/api/v1/engineering/design-jobs/${jobId}/boqs/${boqId}/export.pdf?template=invalid_style`)
      .set('Origin', ORIGIN);
    expect(badBoqTemplate.status).toBe(400);
    expect(badBoqTemplate.body.error.code).toBe('INVALID_PDF_TEMPLATE');

    const badQuoPreviewTemplate = await sales.agent
      .get(`/api/v1/engineering/design-jobs/${jobId}/quotations/${revId}/preview.pdf?template=bogus`)
      .set('Origin', ORIGIN);
    expect(badQuoPreviewTemplate.status).toBe(400);
    expect(badQuoPreviewTemplate.body.error.code).toBe('INVALID_PDF_TEMPLATE');

    // Attempting to save rollup_children when restricted to lump_sum_parent -> 422 PRICING_MODE_NOT_ALLOWED
    const rejectedLineRes = await sales.agent
      .patch(`/api/v1/engineering/design-jobs/${jobId}/quotations/${revId}/lines/${lineId}`)
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', sales.csrf)
      .send({
        offeringId: randomUUID(),
        bundlePricingMode: 'rollup_children',
        expectedRevisionVersion: 1,
        expectedLineVersion: 1,
      });
    expect(rejectedLineRes.status).toBe(422);
    expect(rejectedLineRes.body.error.code).toBe('PRICING_MODE_NOT_ALLOWED');

    // Resolved commercial branding includes WebP data URIs + fullLetterhead + brochure + custom pdfColumns
    const branding = await resolveCompanyCommercialBranding(companyId);
    expect(branding.fullLetterheadDataUrl).toMatch(/^data:image\/webp;base64,/);
    expect(branding.fullFooterDataUrl).toMatch(/^data:image\/webp;base64,/);
    expect(branding.brochureDataUrl).toMatch(/^data:image\/webp;base64,/);
    expect(branding.logoDataUrl).toMatch(/^data:image\/webp;base64,/);
    expect(branding.signatureDataUrl).toMatch(/^data:image\/webp;base64,/);
    expect(branding.stampDataUrl).toMatch(/^data:image\/webp;base64,/);

    const html = buildQuotationHtml(
      {
        quotationNumber: 'DB-QUO-2026-0001',
        revisionNumber: 1,
        customerName: 'Apex Chem',
        title: 'Hydrant Quote',
        currency: 'INR',
        validityDays: 7,
        exclusions: 'Excl',
        deliveryTerms: 'Del',
        paymentTerms: 'Pay',
        subtotal: '10000.00',
        lineDiscountTotal: '0.00',
        additionalDiscount: '0.00',
        taxLabel: null,
        taxAmount: '0.00',
        roundingAdjustment: '0.00',
        grandTotal: '10000.00',
        headerMode: branding.quotationSettings.headerMode,
        sectionBandColor: branding.quotationSettings.sectionBandColor,
        pdfColumns: branding.quotationSettings.pdfColumns,
        fullLetterheadDataUrl: branding.fullLetterheadDataUrl,
        signatureDataUrl: branding.signatureDataUrl,
        stampDataUrl: branding.stampDataUrl,
        details: { senderName: branding.companyName },
        lines: [
          {
            section: 'Pump House',
            lineNumber: 1,
            itemCode: 'DB-PUMP',
            itemName: 'Main Fire Pump',
            specification: '1800 LPM',
            brandName: 'Kirloskar',
            quantity: '1',
            unitSymbol: 'NOS',
            unitRate: '10000.00',
            supplyRate: '8000.0000',
            labourRate: '2000.0000',
            miscellaneousRate: '0.0000',
            markupPercent: '0',
            markupAmount: '0.0000',
            quotedUnitRate: '10000.0000',
            discountAmount: '0.00',
            lineTotal: '10000.00',
          },
        ],
      },
      branding.logoDataUrl,
      'local',
    );
    expect(html).toContain('template-local');
    expect(html).toContain('>Supply Rate</th>');
    expect(html).toContain('>Labour Rate</th>');
    expect(html).not.toContain('>Unit Rate</th>');
    expect(html).not.toContain('>RATE</th>');
    expect(html).toContain(branding.fullLetterheadDataUrl!);
    expect(html).toContain(branding.signatureDataUrl!);
    expect(html).toContain(branding.stampDataUrl!);

    // 2-sheet Customer Excel endpoints for both Quotation and BOQ
    const parseXlsxRes = (resPromise: request.Test) =>
      resPromise.buffer(true).parse((response, callback) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => callback(null, Buffer.concat(chunks)));
      });

    const qtnExcelRes = await parseXlsxRes(
      sales.agent.get(`/api/v1/quotations/${revId}/export/customer-excel`).set('Origin', ORIGIN),
    );
    expect(qtnExcelRes.status).toBe(200);
    const qtnWb = new ExcelJS.Workbook();
    await qtnWb.xlsx.load(qtnExcelRes.body as ArrayBuffer);
    expect(qtnWb.worksheets.map((s) => s.name)).toEqual(['SUMMARY', 'BOQ']);
    expect(qtnWb.getWorksheet('Markup inputs')).toBeUndefined();

    const boqExcelRes = await parseXlsxRes(
      sales.agent.get(`/api/v1/boq/${boqId}/export/customer-excel`).set('Origin', ORIGIN),
    );
    expect(boqExcelRes.status).toBe(200);
    const boqWb = new ExcelJS.Workbook();
    await boqWb.xlsx.load(boqExcelRes.body as ArrayBuffer);
    expect(boqWb.worksheets.map((s) => s.name)).toEqual(['SUMMARY', 'BOQ']);
    const boqTechHeaders = boqWb.getWorksheet('BOQ')!.getRow(6).values as Array<string | undefined>;
    expect(boqTechHeaders).not.toContain('SITC Rate');
    expect(boqTechHeaders).not.toContain('SITC Amount');

    // Submit -> Approve -> Issue revision cleanly, testing invalid body.template (400) and immutable snapshot
    const submitRes = await sales.agent
      .post(`/api/v1/engineering/design-jobs/${jobId}/quotations/${revId}/submit`)
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', sales.csrf)
      .send({ expectedVersion: 1 });
    expect(submitRes.status).toBe(200);

    const approveRes = await admin.agent
      .post(`/api/v1/engineering/design-jobs/${jobId}/quotations/${revId}/review`)
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', admin.csrf)
      .send({ decision: 'approved', expectedVersion: submitRes.body.data.revision.rowVersion });
    expect(approveRes.status).toBe(200);

    const approvedVersion = approveRes.body.data.revision.rowVersion as number;
    const badIssueRes = await admin.agent
      .post(`/api/v1/engineering/design-jobs/${jobId}/quotations/${revId}/issue`)
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', admin.csrf)
      .send({ expectedVersion: approvedVersion, template: 'not_valid' });
    expect(badIssueRes.status).toBe(400);
    expect(badIssueRes.body.error.code).toBe('INVALID_PDF_TEMPLATE');

    const issueRes = await admin.agent
      .post(`/api/v1/engineering/design-jobs/${jobId}/quotations/${revId}/issue`)
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', admin.csrf)
      .send({ expectedVersion: approvedVersion, template: 'local' });
    expect(issueRes.status).toBe(200);

    const issuedDocId = issueRes.body.data.document.id as string;
    const issuedSnapshotBefore = issueRes.body.data.revision.pdfRenderSnapshotJsonb as Record<string, unknown>;
    expect(issuedSnapshotBefore).toMatchObject({
      template: 'local',
      sectionBandColor: '#1E3A8A',
      headerMode: 'full_letterhead',
      fullLetterheadStorageName: branding.fullLetterheadStorageName,
      fullFooterStorageName: branding.fullFooterStorageName,
      brochureStorageName: branding.brochureStorageName,
      showFooterBanner: true,
      showSummaryCover: true,
      showBrochurePage: true,
      brochurePlacement: 'front_cover',
      repeatLetterheadMode: 'every_page',
      repeatMetaBoxMode: 'first_page_only',
      termsPlacement: 'after_summary',
      titles: {
        summaryPageTitle: 'Commercial Offer Summary',
        summarySectionHeading: 'SUMMARY OF SYSTEMS',
        detailPageTitle: 'QUOTATION',
        detailSectionHeading: 'ITEMIZED BILL OF QUANTITIES',
      },
      labels: {
        rateColumnLabel: 'SITC Rate',
        amountColumnLabel: 'SITC Amount',
        subtotalRowLabel: 'SUB TOTAL',
      },
      logoStorageName: branding.logoStorageName,
      signatureStorageName: branding.signatureStorageName,
      stampStorageName: branding.stampStorageName,
      pdfColumns: {
        showMakeModel: true,
        showSupplyRate: true,
        showLabourRate: true,
        showUnitRate: false,
      },
    });

    // Track generated issue PDF file for test cleanup
    const docRow = (
      await pool.query<{ storage_name: string }>(
        `select storage_name from quotation_issue_documents where id = $1`,
        [issuedDocId],
      )
    ).rows[0]!;
    uploadedStorageNames.add(docRow.storage_name);

    const badDocQueryRes = await admin.agent
      .get(`/api/v1/engineering/design-jobs/${jobId}/quotations/${revId}/documents/${issuedDocId}?template=bad`)
      .set('Origin', ORIGIN);
    expect(badDocQueryRes.status).toBe(400);

    const pdfBeforeRes = await admin.agent
      .get(`/api/v1/engineering/design-jobs/${jobId}/quotations/${revId}/documents/${issuedDocId}`)
      .buffer(true)
      .parse((response, callback) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => callback(null, Buffer.concat(chunks)));
      });
    expect(pdfBeforeRes.status).toBe(200);
    const pdfBytesBefore = pdfBeforeRes.body as Buffer;
    expect(pdfBytesBefore.subarray(0, 5).toString()).toBe('%PDF-');

    // Mutate company branding settings + remove full_letterhead & full_footer later
    const delBannerRes = await admin.agent
      .delete('/api/v1/admin/company-settings/branding/full_letterhead')
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', admin.csrf);
    expect(delBannerRes.status).toBe(200);

    const delFooterRes = await admin.agent
      .delete('/api/v1/admin/company-settings/branding/full_footer')
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', admin.csrf);
    expect(delFooterRes.status).toBe(200);

    const changeSettingsRes = await admin.agent
      .put('/api/v1/admin/company-settings/document-branding')
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', admin.csrf)
      .send({
        allowedParentPricingModes: ['rollup_children'],
        defaultParentPricingMode: 'rollup_children',
        headerMode: 'logo_and_text',
        defaultPdfTemplate: 'professional',
        sectionBandColor: '#16A34A',
        showFooterBanner: false,
        pdfColumns: {
          showMakeModel: false,
          showUnitRate: true,
          showAmount: true,
          showSupplyRate: false,
          showLabourRate: false,
          showSectionTotals: false,
          showSignatureAndStamp: false,
        },
      });
    expect(changeSettingsRes.status).toBe(200);

    // Already-issued revision snapshot & stored PDF bytes remain completely unchanged!
    const wsAfterRes = await admin.agent
      .get(`/api/v1/engineering/design-jobs/${jobId}/quotations`)
      .set('Origin', ORIGIN);
    expect(wsAfterRes.status).toBe(200);
    expect(wsAfterRes.body.data.revisions[0].pdfRenderSnapshot).toEqual(issuedSnapshotBefore);

    const pdfAfterRes = await admin.agent
      .get(`/api/v1/engineering/design-jobs/${jobId}/quotations/${revId}/documents/${issuedDocId}`)
      .buffer(true)
      .parse((response, callback) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => callback(null, Buffer.concat(chunks)));
      });
    expect(pdfAfterRes.status).toBe(200);
    expect(Buffer.compare(pdfBytesBefore, pdfAfterRes.body as Buffer)).toBe(0);
  });
});
