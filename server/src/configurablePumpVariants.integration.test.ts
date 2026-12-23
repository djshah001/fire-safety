import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { hashPassword } from './core/security/password.js';
import { closeDatabase, pool } from './infrastructure/database/db.js';
import { backfillPumpVariants } from './modules/masters/pumpVariantBackfill.js';
import { cleanupTestAuditEvents } from './test-helpers/cleanupAuditEvents.js';

const origin = 'http://localhost:5173';
const password = 'PumpVariantsTestPassword123!';
const emails = {
  designer: 'pump-designer@example.test',
  admin: 'pump-admin@example.test',
};

function csrfFrom(response: request.Response) {
  const cookies = Array.isArray(response.headers['set-cookie'])
    ? response.headers['set-cookie']
    : [response.headers['set-cookie']].filter(Boolean);
  const cookie = cookies.find((value) => value?.startsWith('fs_csrf='));
  if (!cookie) throw new Error('CSRF cookie was not returned.');
  return decodeURIComponent(cookie.split(';', 1)[0]!.slice('fs_csrf='.length));
}

async function login(app: ReturnType<typeof createApp>, email: string) {
  const agent = request.agent(app);
  const res = await agent.post('/api/v1/auth/login').set('Origin', origin).send({ email, password });
  if (res.status !== 200) throw new Error(`Login failed for ${email}: ${res.status}`);
  return { agent, csrf: csrfFrom(res) };
}

async function cleanup() {
  for (const table of [
    'quotation_customer_decisions',
    'quotation_issue_documents',
    'quotation_review_actions',
    'quotation_revision_contributors',
    'quotation_lines',
    'quotation_revisions',
    'quotations',
    'boq_review_actions',
    'boq_revision_contributors',
    'estimate_cost_lines',
    'boq_lines',
    'boq_revisions',
    'boq_template_items',
    'boq_templates',
    'design_customer_decisions',
    'design_review_actions',
    'design_package_revisions',
    'design_jobs',
    'opportunity_members',
    'opportunities',
    'lead_members',
    'leads',
    'customer_members',
    'customer_addresses',
    'customer_contacts',
    'sites',
    'customers',
    'item_default_accessories',
    'item_rate_versions',
    'item_brand_offerings',
    'item_brands',
    'items',
    'item_family_specifications',
    'item_families',
    'brands',
    'item_categories',
    'units',
    'service_categories',
  ]) {
    await pool.query(`delete from ${table}`);
  }
  await pool.query(
    "delete from document_counters where document_type in ('QUOTATION', 'BOQ_TEMPLATE')",
  );
  await pool.query('delete from notifications');
  await cleanupTestAuditEvents(pool);
  await pool.query('delete from auth_sessions');
  await pool.query('delete from users where email_normalized = any($1)', [
    Object.values(emails),
  ]);
}

async function setup() {
  await cleanup();
  const company = (
    await pool.query<{ id: string }>('select id from companies order by created_at limit 1')
  ).rows[0];
  if (!company) throw new Error('Integration company is missing.');

  const passwordHash = await hashPassword(password);
  const userIds = new Map<string, string>();
  for (const [email, name, code, role] of [
    [emails.designer, 'Pump Designer', 'PMP-ENG', 'design_engineer'],
    [emails.admin, 'Pump Admin', 'PMP-ADM', 'system_admin'],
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
  const designerId = userIds.get(emails.designer)!;
  const adminId = userIds.get(emails.admin)!;

  const service = (
    await pool.query<{ id: string }>(
      `insert into service_categories (company_id, code, name, name_normalized, created_by_user_id)
       values ($1, 'PMP-SVC', 'Pump Service', 'pump service', $2) returning id`,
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
       values ($1, 'Pump Customer', 'pump customer', $2) returning id`,
      [company.id, adminId],
    )
  ).rows[0]!;
  const contact = (
    await pool.query<{ id: string }>(
      `insert into customer_contacts (company_id, customer_id, name, phone, phone_normalized, is_primary, created_by_user_id)
       values ($1, $2, 'Pump Contact', '9876507700', '+919876507700', true, $3) returning id`,
      [company.id, customer.id, adminId],
    )
  ).rows[0]!;
  const site = (
    await pool.query<{ id: string }>(
      `insert into sites (company_id, customer_id, name, address_line_1, city, country, created_by_user_id)
       values ($1, $2, 'Pump Site', 'Plot 74', 'Vadodara', 'India', $3) returning id`,
      [company.id, customer.id, adminId],
    )
  ).rows[0]!;
  const lead = (
    await pool.query<{ id: string }>(
      `insert into leads (company_id, lead_number, inquiry_name, contact_name, phone, phone_normalized, source, service_category_id, purpose_id, sector_id, owner_user_id, customer_id, primary_contact_id, site_id, stage, qualification_notes, created_by_user_id)
       values ($1, 'PMP-LEAD-001', 'Pump Lead', 'Pump Contact', '9876507700', '+919876507700', 'Integration', $2, $3, $4, $5, $6, $7, $8, 'design_authorized', 'Scope', $5) returning id`,
      [company.id, service.id, purpose.id, sector.id, adminId, customer.id, contact.id, site.id],
    )
  ).rows[0]!;
  const opportunity = (
    await pool.query<{ id: string }>(
      `insert into opportunities (company_id, lead_id, customer_id, primary_contact_id, site_id, title, created_by_user_id)
       values ($1, $2, $3, $4, $5, 'Pump Opp', $6) returning id`,
      [company.id, lead.id, customer.id, contact.id, site.id, adminId],
    )
  ).rows[0]!;
  const job = (
    await pool.query<{ id: string }>(
      `insert into design_jobs (company_id, lead_id, opportunity_id, title, status, designer_user_id, design_head_user_id, authorization_notes, authorized_by_user_id, designer_assigned_at, design_due_at, designer_completed_at)
       values ($1, $2, $3, 'Pump Design', 'customer_approved', $4, $5, 'Pump variants test', $5, now() - interval '1 day', now() + interval '1 day', now()) returning id`,
      [company.id, lead.id, opportunity.id, designerId, adminId],
    )
  ).rows[0]!;
  const designRev = (
    await pool.query<{ id: string }>(
      `insert into design_package_revisions (company_id, design_job_id, revision_number, title, change_summary, status, created_by_user_id, submitted_by_user_id, submitted_at)
       values ($1, $2, 1, 'Pump Design R1', 'Initial', 'customer_approved', $3, $3, now()) returning id`,
      [company.id, job.id, designerId],
    )
  ).rows[0]!;
  await pool.query(
    `insert into design_customer_decisions (company_id, revision_id, decision, evidence_reference, recorded_by_user_id)
     values ($1, $2, 'approved', 'Customer signed', $3)`,
    [company.id, designRev.id, adminId],
  );

  const unitNos = (
    await pool.query<{ id: string }>(
      `insert into units (company_id, code, name, name_normalized, symbol, allow_fractional, created_by_user_id)
       values ($1, 'NOS', 'Numbers', 'numbers', 'Nos', false, $2) returning id`,
      [company.id, adminId],
    )
  ).rows[0]!;
  const catPump = (
    await pool.query<{ id: string }>(
      `insert into item_categories (company_id, code, name, name_normalized, created_by_user_id)
       values ($1, 'FIRE_PUMP', 'Fire Pumps & Diesel Engines', 'fire pumps & diesel engines', $2) returning id`,
      [company.id, adminId],
    )
  ).rows[0]!;
  const brandKirloskar = (
    await pool.query<{ id: string }>(
      `insert into brands (company_id, code, name, name_normalized, created_by_user_id)
       values ($1, 'KIRLOSKAR', 'Kirloskar', 'kirloskar', $2) returning id`,
      [company.id, adminId],
    )
  ).rows[0]!;

  // Insert Main Electric Fire Pump family and legacy rows (without pre-populated specification_values) to verify backfill too
  const electricFamily = (
    await pool.query<{ id: string }>(
      `insert into item_families (
         company_id, category_id, code, name, name_normalized, scope_description,
         default_unit_id, group_variants_in_documents, group_variants_in_pdf, created_by_user_id
       ) values (
         $1, $2, 'ELECTRIC_PUMP', 'Main Electric Fire Pump', 'main electric fire pump',
         'Horizontal centrifugal single-stage fire pump.', $3, false, false, $4
       ) returning id`,
      [company.id, catPump.id, unitNos.id, adminId],
    )
  ).rows[0]!;

  const pmp029 = (
    await pool.query<{ id: string }>(
      `insert into items (
         company_id, code, name, name_normalized, specification,
         category_id, unit_id, family_id, specification_values, created_by_user_id
       ) values (
         $1, 'PMP-ELCX-029', 'ELECTRIC DRIVEN MAIN PUMP 273 m3/hr 105M HEAD 170 HP',
         'electric driven main pump 273 m3/hr 105m head 170 hp',
         'Horizontal pump 273 m3/hr, 105 mtr head, 170 HP.',
         $2, $3, $4, '{}'::jsonb, $5
       ) returning id`,
      [company.id, catPump.id, unitNos.id, electricFamily.id, adminId],
    )
  ).rows[0]!;

  const pmp031 = (
    await pool.query<{ id: string }>(
      `insert into items (
         company_id, code, name, name_normalized, specification,
         category_id, unit_id, family_id, specification_values, created_by_user_id
       ) values (
         $1, 'PMP-ELCX-031', 'ELECTRIC DRIVEN MAIN PUMP 2280 LPM 80M HEAD 60 HP',
         'electric driven main pump 2280 lpm 80m head 60 hp',
         'Horizontal pump 2280 LPM, 80 mtr head, 60 HP.',
         $2, $3, $4, '{}'::jsonb, $5
       ) returning id`,
      [company.id, catPump.id, unitNos.id, electricFamily.id, adminId],
    )
  ).rows[0]!;

  const inactivePump = (
    await pool.query<{ id: string }>(
      `insert into items (
         company_id, code, name, name_normalized, specification,
         category_id, unit_id, family_id, specification_values, status, created_by_user_id
       ) values (
         $1, 'PMP-ELCX-030', 'ELECTRIC DRIVEN MAIN PUMP 1620 LPM 70M HEAD 40 HP',
         'electric driven main pump 1620 lpm 70m head 40 hp',
         'Horizontal pump 1620 LPM, 70 mtr head, 40 HP.',
         $2, $3, $4, '{}'::jsonb, 'inactive', $5
       ) returning id`,
      [company.id, catPump.id, unitNos.id, electricFamily.id, adminId],
    )
  ).rows[0]!;

  // Give PMP-ELCX-031 an active offering + rate version so we verify rate availability & stale-rate clearing
  const offering031 = (
    await pool.query<{ id: string }>(
      `insert into item_brand_offerings (company_id, item_id, brand_id, manufacturer_model, manufacturer_sku, is_preferred, created_by_user_id)
       values ($1, $2, $3, 'EP-80M-2280', 'PMP-ELCX-031-1', true, $4) returning id`,
      [company.id, pmp031.id, brandKirloskar.id, adminId],
    )
  ).rows[0]!;
  const rate031 = (
    await pool.query<{ id: string }>(
      `insert into item_rate_versions (company_id, item_id, offering_id, currency, effective_from, supply_rate, labour_rate, miscellaneous_rate, created_by_user_id)
       values ($1, $2, $3, 'INR', '2026-12-01', '150000.0000', '10000.0000', '0.0000', $4) returning id`,
      [company.id, pmp031.id, offering031.id, adminId],
    )
  ).rows[0]!;

  // Legacy pump missing HP so backfill warning reporting is verified too
  await pool.query(
    `insert into items (
       company_id, code, name, name_normalized, specification,
       category_id, unit_id, family_id, specification_values, created_by_user_id
     ) values (
       $1, 'PMP-ELC-LEGACY', 'Main Fire Pump 80m Head / 1620 LPM',
       'main fire pump 80m head / 1620 lpm',
       'Head: 80 Mtr, Discharge: 1620 LPM.',
       $2, $3, $4, '{"head": 80, "discharge": 1620}'::jsonb, $5
     )`,
    [company.id, catPump.id, unitNos.id, electricFamily.id, adminId],
  );

  // Active sector BOQ template and draft BOQ revision with PMP-ELCX-031 + linked estimate_cost_lines snapshot
  const template = (
    await pool.query<{ id: string }>(
      `insert into boq_templates (company_id, sector_id, code, name, status, created_by_user_id)
       values ($1, $2, 'TPL-PUMP-TEST', 'Industrial Pump Template', 'active', $3) returning id`,
      [company.id, sector.id, adminId],
    )
  ).rows[0]!;
  await pool.query(
    `insert into boq_template_items (company_id, template_id, item_id, section, sort_order, default_quantity)
     values ($1, $2, $3, 'Pump House', 1, '1.0000')`,
    [company.id, template.id, pmp031.id],
  );
  const boqRev = (
    await pool.query<{ id: string }>(
      `insert into boq_revisions (company_id, design_job_id, design_revision_id, template_id, template_name_snapshot, revision_number, title, change_summary, status, created_by_user_id)
       values ($1, $2, $3, $4, 'Industrial Pump Template', 1, 'Pump BOQ R1', 'Initial BOQ', 'draft', $5) returning id`,
      [company.id, job.id, designRev.id, template.id, designerId],
    )
  ).rows[0]!;
  const boqLine = (
    await pool.query<{ id: string }>(
      `insert into boq_lines (company_id, boq_revision_id, line_number, sort_order, section, item_id, item_code_snapshot, item_name_snapshot, specification_snapshot, unit_id, unit_symbol_snapshot, quantity)
       values ($1, $2, 1, 1, 'Pump House', $3, 'PMP-ELCX-031', 'ELECTRIC DRIVEN MAIN PUMP 2280 LPM 80M HEAD 60 HP', 'Spec', $4, 'Nos', '1.0000') returning id`,
      [company.id, boqRev.id, pmp031.id, unitNos.id],
    )
  ).rows[0]!;
  const estLine = (
    await pool.query<{ id: string }>(
      `insert into estimate_cost_lines (
         company_id, boq_revision_id, boq_line_id, line_number, category, description,
         quantity, unit_rate, line_total, rate_version_id, offering_id,
         brand_id_snapshot, brand_name_snapshot, manufacturer_model_snapshot, manufacturer_sku_snapshot,
         is_preferred_offering_snapshot, supply_rate, labour_rate, miscellaneous_rate, markup_percent, markup_amount, quoted_unit_rate
       ) values (
         $1, $2, $3, 1, 'material', 'Pump costing', '1.0000', '160000.00', '160000.00',
         $4, $5, $6, 'Kirloskar', 'EP-80M-2280', 'PMP-ELCX-031-1', true,
         '150000.0000', '10000.0000', '0.0000', '0.0000', '0.0000', '160000.0000'
       ) returning id`,
      [company.id, boqRev.id, boqLine.id, rate031.id, offering031.id, brandKirloskar.id],
    )
  ).rows[0]!;

  return {
    companyId: company.id,
    electricFamilyId: electricFamily.id,
    pmp029Id: pmp029.id,
    pmp031Id: pmp031.id,
    inactivePumpId: inactivePump.id,
    jobId: job.id,
    boqRevId: boqRev.id,
    boqLineId: boqLine.id,
    estLineId: estLine.id,
    unitNosId: unitNos.id,
  };
}

describe('Configurable pump variants & backfill (Session 1 DB integration)', () => {
  let app: ReturnType<typeof createApp>;
  let ctx: Awaited<ReturnType<typeof setup>>;

  beforeAll(async () => {
    app = createApp();
    ctx = await setup();
    const client = await pool.connect();
    try {
      const logs: string[] = [];
      const report = await backfillPumpVariants(client, {
        companyId: ctx.companyId,
        log: (m) => logs.push(m),
      });
      expect(report.familiesConfigured).toBe(1);
      expect(report.updatedItems).toBe(3); // pmp029, pmp031, inactivePump
      expect(report.failedParsing.some((f) => f.code === 'PMP-ELC-LEGACY')).toBe(true);
      expect(logs.some((l) => l.includes('PMP-ELC-LEGACY'))).toBe(true);

      // Idempotent second run updates 0 extra rows
      const report2 = await backfillPumpVariants(client, {
        companyId: ctx.companyId,
        log: () => {},
      });
      expect(report2.updatedItems).toBe(0);
      expect(report2.skippedAlreadyComplete).toBe(3);
    } finally {
      client.release();
    }
  });

  afterAll(async () => {
    await cleanup();
    await closeDatabase();
  });

  it('1) match-variant matches 2280 LPM/80m/60 HP to PMP-ELCX-031 and cross-unit 4550 LPM/105m/170 HP to 273 m3/hr (PMP-ELCX-029)', async () => {
    const designer = await login(app, emails.designer);

    const exact = await designer.agent
      .get(`/api/v1/masters/item-families/${ctx.electricFamilyId}/match-variant`)
      .query({ flow: '2280', flowUnit: 'LPM', head: '80', power: '60' });
    expect(exact.status).toBe(200);
    expect(exact.body.data.status).toBe('exact_match');
    expect(exact.body.data.canonicalSpecKey).toBe('flow=2280LPM|head=80M|power=60HP');
    expect(exact.body.data.item.id).toBe(ctx.pmp031Id);
    expect(exact.body.data.item.code).toBe('PMP-ELCX-031');
    expect(exact.body.data.item.hasRates).toBe(true);

    const crossUnit = await designer.agent
      .get(`/api/v1/masters/item-families/${ctx.electricFamilyId}/match-variant`)
      .query({ flow: '4550', flowUnit: 'LPM', head: '105', power: '170' });
    expect(crossUnit.status).toBe(200);
    expect(crossUnit.body.data.status).toBe('exact_match');
    expect(crossUnit.body.data.canonicalSpecKey).toBe('flow=4550LPM|head=105M|power=170HP');
    expect(crossUnit.body.data.item.id).toBe(ctx.pmp029Id);
    expect(crossUnit.body.data.item.code).toBe('PMP-ELCX-029');
    expect(crossUnit.body.data.item.specificationValues.flow).toBe('273 m3/hr');
  });

  it('2) resolve-variant creates sequential inline_variant SKU with 0 rates & handles concurrent calls without duplicates', async () => {
    const designer = await login(app, emails.designer);

    const payload = {
      specs: {
        flow: { value: 2280, unit: 'LPM' },
        head: { value: 80, unit: 'm' },
        power: { value: 75, unit: 'HP' },
      },
    };

    const [r1, r2] = await Promise.all([
      designer.agent
        .post(`/api/v1/masters/item-families/${ctx.electricFamilyId}/resolve-variant`)
        .set('Origin', origin)
        .set('x-csrf-token', designer.csrf)
        .send(payload),
      designer.agent
        .post(`/api/v1/masters/item-families/${ctx.electricFamilyId}/resolve-variant`)
        .set('Origin', origin)
        .set('x-csrf-token', designer.csrf)
        .send(payload),
    ]);

    expect([200, 201]).toContain(r1.status);
    expect([200, 201]).toContain(r2.status);
    expect(r1.body.data.item.id).toBe(r2.body.data.item.id);
    expect([r1.body.data.created, r2.body.data.created].filter(Boolean)).toHaveLength(1);
    expect(r1.body.data.item.code).toBe('PMP-ELCX-032');
    expect(r1.body.data.item.createdVia).toBe('inline_variant');
    expect(r1.body.data.item.rateCount).toBe(0);
    expect(r1.body.data.item.activeOfferingCount).toBe(0);

    const offeringsCount = await pool.query<{ cnt: string }>(
      'select count(*)::text as cnt from item_brand_offerings where item_id = $1',
      [r1.body.data.item.id],
    );
    const ratesCount = await pool.query<{ cnt: string }>(
      'select count(*)::text as cnt from item_rate_versions where item_id = $1',
      [r1.body.data.item.id],
    );
    expect(Number(offeringsCount.rows[0]!.cnt)).toBe(0);
    expect(Number(ratesCount.rows[0]!.cnt)).toBe(0);
  });

  it('3) resolve-variant returns 409 VARIANT_INACTIVE when a matching inactive SKU exists', async () => {
    const designer = await login(app, emails.designer);

    const res = await designer.agent
      .post(`/api/v1/masters/item-families/${ctx.electricFamilyId}/resolve-variant`)
      .set('Origin', origin)
      .set('x-csrf-token', designer.csrf)
      .send({
        specs: {
          flow: { value: 1620, unit: 'LPM' },
          head: { value: 70, unit: 'm' },
          power: { value: 40, unit: 'HP' },
        },
      });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('VARIANT_INACTIVE');
    expect(res.body.error.details.item.id).toBe(ctx.inactivePumpId);
    expect(res.body.error.details.item.code).toBe('PMP-ELCX-030');
  });

  it('4) swapping draft BOQ line item_id clears stale estimate_cost_lines snapshots & blocks swaps when not draft/returned', async () => {
    const designer = await login(app, emails.designer);

    const newVariantRes = await designer.agent
      .post(`/api/v1/masters/item-families/${ctx.electricFamilyId}/resolve-variant`)
      .set('Origin', origin)
      .set('x-csrf-token', designer.csrf)
      .send({
        specs: {
          flow: { value: 2850, unit: 'LPM' },
          head: { value: 95, unit: 'm' },
          power: { value: 110, unit: 'HP' },
        },
      });
    expect(newVariantRes.status).toBe(201);
    const newItem = newVariantRes.body.data.item;

    const syncRes = await designer.agent
      .put(`/api/v1/engineering/boqs/${ctx.boqRevId}/lines`)
      .set('Origin', origin)
      .set('x-csrf-token', designer.csrf)
      .send({
        rowVersion: 1,
        sectionOrder: ['Pump House'],
        lines: [
          {
            id: ctx.boqLineId,
            clientId: ctx.boqLineId,
            parentClientId: null,
            sectionName: 'Pump House',
            itemId: newItem.id,
            quantity: '1',
            unitId: ctx.unitNosId,
            lineVisibility: 'customer',
            sortOrder: 1,
          },
        ],
      });
    expect(syncRes.status).toBe(200);

    const estRow = (
      await pool.query<{
        rate_version_id: string | null;
        offering_id: string | null;
        supply_rate: string | null;
        labour_rate: string | null;
        miscellaneous_rate: string | null;
      }>(
        `select rate_version_id, offering_id, supply_rate, labour_rate, miscellaneous_rate
         from estimate_cost_lines where id = $1`,
        [ctx.estLineId],
      )
    ).rows[0]!;
    expect(estRow.rate_version_id).toBeNull();
    expect(estRow.offering_id).toBeNull();
    expect(estRow.supply_rate).toBeNull();
    expect(estRow.labour_rate).toBeNull();
    expect(estRow.miscellaneous_rate).toBeNull();

    // Freeze BOQ to design_head_review and confirm inline swap is rejected with 409
    await pool.query(
      `update boq_revisions
       set status = 'design_head_review', submitted_by_user_id = created_by_user_id, submitted_at = now()
       where id = $1`,
      [ctx.boqRevId],
    );
    const frozenRes = await designer.agent
      .put(`/api/v1/engineering/boqs/${ctx.boqRevId}/lines`)
      .set('Origin', origin)
      .set('x-csrf-token', designer.csrf)
      .send({
        rowVersion: syncRes.body.data.rowVersion,
        lines: [
          {
            id: ctx.boqLineId,
            clientId: ctx.boqLineId,
            parentClientId: null,
            sectionName: 'Pump House',
            itemId: ctx.pmp031Id,
            quantity: '1',
            unitId: ctx.unitNosId,
            lineVisibility: 'customer',
            sortOrder: 1,
          },
        ],
      });
    expect(frozenRes.status).toBe(409);
  });
});
