import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { hashPassword } from './core/security/password.js';
import { closeDatabase, pool } from './infrastructure/database/db.js';
import { cleanupTestAuditEvents } from './test-helpers/cleanupAuditEvents.js';

const ORIGIN = 'http://localhost:5173';
const PASSWORD = 'Batch3Scale123!';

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
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  const csrf = csrfFrom(res);
  return {
    agent,
    csrf,
    get: (url: string) => agent.get(url).set('Origin', ORIGIN),
  };
}

describe('Project Batch 3-Lite Scale, Documents Tree & Workspace Summary (Real PG)', () => {
  const app = createApp();
  let companyId = '';
  let pmId = '';
  let execOnlyId = '';
  const pmEmail = 'b3-pm@example.test';
  const execOnlyEmail = 'b3-exec@example.test';

  let customer1Id = '';
  let customer2Id = '';
  let site1Id = '';
  let site2Id = '';
  const projectIds: string[] = [];

  async function cleanupCompany(targetCompanyId: string) {
    await cleanupTestAuditEvents(pool, targetCompanyId);
    const statements = [
      'delete from daily_report_revisions where daily_report_id in (select id from daily_progress_reports where company_id = $1)',
      'delete from daily_progress_reports where company_id = $1',
      'delete from project_milestones where company_id = $1',
      'delete from project_expenses where company_id = $1',
      'delete from project_punch_items where company_id = $1',
      'delete from quality_inspections where company_id = $1',
      'delete from project_handover_records where company_id = $1',
      'delete from project_private_files where company_id = $1',
      'delete from project_commercial_baselines where company_id = $1',
      'delete from project_design_baselines where company_id = $1',
      'delete from project_members where company_id = $1',
      'delete from projects where company_id = $1',
      'delete from quotation_customer_decisions where company_id = $1',
      'delete from quotation_revisions where company_id = $1',
      'delete from quotations where company_id = $1',
      'delete from boq_revisions where company_id = $1',
      'delete from design_customer_decisions where company_id = $1',
      'delete from design_package_revisions where company_id = $1',
      'delete from design_jobs where company_id = $1',
      'delete from opportunities where company_id = $1',
      'delete from leads where company_id = $1',
      'delete from lead_purposes where company_id = $1',
      'delete from market_sectors where company_id = $1',
      'delete from service_categories where company_id = $1',
      'delete from customer_contacts where company_id = $1',
      'delete from sites where company_id = $1',
      'delete from customers where company_id = $1',
      'delete from auth_sessions where user_id in (select id from users where company_id = $1)',
      'delete from user_role_assignments where company_id = $1',
      'delete from role_permissions where role_id in (select id from roles where company_id = $1)',
      'delete from roles where company_id = $1',
      'delete from users where company_id = $1',
      'delete from company_commercial_settings where company_id = $1',
      'delete from companies where id = $1',
    ];
    for (const stmt of statements) {
      await pool.query(stmt, [targetCompanyId]);
    }
  }

  beforeAll(async () => {
    const staleCompanies = await pool.query<{ id: string }>(
      `select id from companies where name like 'Batch 3 Scale Integration Co%'`,
    );
    for (const row of staleCompanies.rows) {
      await cleanupCompany(row.id);
    }

    companyId = randomUUID();
    await pool.query(
      `insert into companies (id, name) values ($1, $2)`,
      [companyId, `Batch 3 Scale Integration Co ${companyId.slice(0, 6)}`],
    );
    await pool.query(
      `insert into company_commercial_settings (company_id, legal_name, trade_name, document_number_prefix)
       values ($1, 'Batch 3 Legal', 'Batch 3 Trade', 'B3')`,
      [companyId],
    );

    const pmRoleId = randomUUID();
    const execRoleId = randomUUID();
    await pool.query(
      `insert into roles (id, company_id, code, name, is_system, is_active) values
       ($1, $3, 'project_manager', 'Project Manager', true, true),
       ($2, $3, 'site_executor', 'Site Executor', true, true)`,
      [pmRoleId, execRoleId, companyId],
    );

    for (const code of [
      'project.read',
      'project.execution.read',
      'project.daily_report.review',
      'project.expense.review',
      'project.quality.read',
      'project.quality.review',
      'project.handover.manage',
    ]) {
      await pool.query('insert into permissions (code, description) values ($1, $2) on conflict (code) do nothing', [code, code]);
      await pool.query('insert into role_permissions (role_id, permission_code) values ($1, $2)', [pmRoleId, code]);
    }

    for (const code of ['project.read', 'project.execution.read']) {
      await pool.query('insert into role_permissions (role_id, permission_code) values ($1, $2)', [execRoleId, code]);
    }

    const passwordHash = await hashPassword(PASSWORD);
    pmId = randomUUID();
    execOnlyId = randomUUID();
    await pool.query(
      `insert into users (id, company_id, name, email, email_normalized, password_hash, status, must_change_password) values
       ($1, $3, 'Batch3 PM', $4, $4, $6, 'active', false),
       ($2, $3, 'Batch3 Exec', $5, $5, $6, 'active', false)`,
      [pmId, execOnlyId, companyId, pmEmail, execOnlyEmail, passwordHash],
    );
    await pool.query(
      `insert into user_role_assignments (company_id, user_id, role_id) values ($1, $2, $3), ($1, $4, $5)`,
      [companyId, pmId, pmRoleId, execOnlyId, execRoleId],
    );

    customer1Id = randomUUID();
    customer2Id = randomUUID();
    site1Id = randomUUID();
    site2Id = randomUUID();
    const contact1Id = randomUUID();
    const contact2Id = randomUUID();
    await pool.query(
      `insert into customers (id, company_id, display_name, display_name_normalized, legal_name, created_by_user_id) values
       ($1, $3, 'Apex Industrial Corp', 'apex industrial corp', 'Apex Precision Systems Pvt Ltd', $4),
       ($2, $3, 'Beacon Pharma', 'beacon pharma', 'Beacon Lifesciences LLP', $4)`,
      [customer1Id, customer2Id, companyId, pmId],
    );
    await pool.query(
      `insert into customer_contacts (id, company_id, customer_id, name, phone, phone_normalized, is_primary, created_by_user_id) values
       ($1, $3, $4, 'Contact 1', '9898989801', '+919898989801', true, $6),
       ($2, $3, $5, 'Contact 2', '9898989802', '+919898989802', true, $6)`,
      [contact1Id, contact2Id, companyId, customer1Id, customer2Id, pmId],
    );
    await pool.query(
      `insert into sites (id, company_id, customer_id, name, address_line_1, city, country, status, created_by_user_id) values
       ($1, $3, $4, 'Bhiwandi Logistics Park', 'Plot A', 'Thane', 'India', 'active', $6),
       ($2, $3, $5, 'Sanand Auto Plant', 'Plot B', 'Ahmedabad', 'India', 'active', $6)`,
      [site1Id, site2Id, companyId, customer1Id, customer2Id, pmId],
    );

    const catId = randomUUID();
    const sectorId = randomUUID();
    const purposeId = randomUUID();
    await pool.query(
      `insert into service_categories (id, company_id, code, name, name_normalized, created_by_user_id) values ($1, $2, 'B3-SC1', 'Hydrant', 'hydrant', $3)`,
      [catId, companyId, pmId],
    );
    await pool.query(
      `insert into market_sectors (id, company_id, code, name, name_normalized, created_by_user_id) values ($1, $2, 'B3-MS1', 'Industrial', 'industrial', $3)`,
      [sectorId, companyId, pmId],
    );
    await pool.query(
      `insert into lead_purposes (id, company_id, code, name, name_normalized, created_by_user_id) values ($1, $2, 'B3-LP1', 'New Install', 'new install', $3)`,
      [purposeId, companyId, pmId],
    );

    const projMeta = [
      { code: 'PRJ-B3-001', title: 'Alpha Hydrant Grid', cust: customer1Id, contact: contact1Id, site: site1Id },
      { code: 'PRJ-B3-002', title: 'Beta Sprinkler Tower', cust: customer1Id, contact: contact1Id, site: site1Id },
      { code: 'PRJ-B3-003', title: 'Gamma Foam Depot', cust: customer2Id, contact: contact2Id, site: site2Id },
    ];

    for (let i = 0; i < projMeta.length; i += 1) {
      const m = projMeta[i]!;
      const leadId = randomUUID();
      const oppId = randomUUID();
      const jobId = randomUUID();
      const designRevId = randomUUID();
      const quotId = randomUUID();
      const quotRevId = randomUUID();
      const prjId = randomUUID();
      projectIds.push(prjId);

      await pool.query(
        `insert into leads (id, company_id, lead_number, inquiry_name, contact_name, phone, phone_normalized, source, service_category_id, purpose_id, sector_id, owner_user_id, customer_id, primary_contact_id, site_id, stage, qualification_notes, created_by_user_id)
         values ($1, $2, $3, $4, 'Contact', '9898989898', '+919898989898', 'Direct', $5, $6, $7, $8, $9, $10, $11, 'design_authorized', 'Notes', $8)`,
        [leadId, companyId, `LD-B3-${i + 1}`, m.title, catId, purposeId, sectorId, pmId, m.cust, m.contact, m.site],
      );
      await pool.query(
        `insert into opportunities (id, company_id, lead_id, customer_id, primary_contact_id, site_id, title, commercial_state, created_by_user_id)
         values ($1, $2, $3, $4, $5, $6, $7, 'awarded', $8)`,
        [oppId, companyId, leadId, m.cust, m.contact, m.site, m.title, pmId],
      );
      await pool.query(
        `insert into design_jobs (id, company_id, lead_id, opportunity_id, title, status, designer_user_id, design_head_user_id, designer_assigned_at, design_due_at, designer_completed_at, authorization_notes, authorized_by_user_id)
         values ($1, $2, $3, $4, $5, 'customer_approved', $6, $6, now() - interval '2 day', now() + interval '5 day', now() - interval '1 day', 'Design authorized for batch3', $6)`,
        [jobId, companyId, leadId, oppId, m.title, pmId],
      );
      const boqRevId = randomUUID();
      await pool.query(
        `insert into design_package_revisions (id, company_id, design_job_id, revision_number, title, change_summary, status, created_by_user_id, submitted_by_user_id, submitted_at)
         values ($1, $2, $3, 1, 'Design R1', 'Initial rev', 'customer_approved', $4, $4, now() - interval '1 day')`,
        [designRevId, companyId, jobId, pmId],
      );
      await pool.query(
        `insert into boq_revisions (id, company_id, design_job_id, design_revision_id, revision_number, title, change_summary, status, created_by_user_id, submitted_by_user_id, submitted_at)
         values ($1, $2, $3, $4, 1, 'BOQ R1', 'Initial BOQ', 'approved', $5, $5, now() - interval '1 day')`,
        [boqRevId, companyId, jobId, designRevId, pmId],
      );
      await pool.query(
        `insert into quotations (id, company_id, opportunity_id, design_job_id, quotation_number, created_by_user_id)
         values ($1, $2, $3, $4, $5, $6)`,
        [quotId, companyId, oppId, jobId, `QT-B3-${i + 1}`, pmId],
      );
      await pool.query(
        `insert into quotation_revisions (id, company_id, quotation_id, boq_revision_id, revision_number, title, customer_name_snapshot, exclusions, delivery_terms, payment_terms, tax_label, subtotal, tax_amount, grand_total, status, created_by_user_id, submitted_by_user_id, submitted_at, approved_by_user_id, approved_at, issued_by_user_id, issued_at)
         values ($1, $2, $3, $4, 1, 'Quote R1', 'Client', 'None', '15 days', 'Standard', 'GST 18%', '100000.00', '18000.00', '118000.00', 'accepted', $5, $5, now() - interval '2 day', $5, now() - interval '2 day', $5, now() - interval '1 day')`,
        [quotRevId, companyId, quotId, boqRevId, pmId],
      );
      // All 3 projects share start_date = '2026-12-01' so pagination tests deterministic ID tiebreaker
      await pool.query(
        `insert into projects (id, company_id, opportunity_id, customer_id, site_id, project_number, title, status, start_date, target_completion_date, start_reason, started_by_user_id)
         values ($1, $2, $3, $4, $5, $6, $7, 'started', '2026-12-01', '2027-06-01', 'Contract signed', $8)`,
        [prjId, companyId, oppId, m.cust, m.site, m.code, m.title, pmId],
      );
      await pool.query(
        `insert into project_members (company_id, project_id, user_id, role, assigned_by_user_id) values
         ($1, $2, $3, 'project_manager', $3),
         ($1, $2, $4, 'site_engineer', $3)`,
        [companyId, prjId, pmId, execOnlyId],
      );
    }

    const p0 = projectIds[0]!;
    // Seed private files across execution + quality + handover for documents-tree pagination & folder filters
    const files = [
      { id: randomUUID(), category: 'expense_receipt', name: 'diesel-bill.pdf', at: '2026-12-10T10:00:00Z' },
      { id: randomUUID(), category: 'general', name: 'site-permit.pdf', at: '2026-12-11T10:00:00Z' },
      { id: randomUUID(), category: 'inspection_photo', name: 'pump-align.jpg', at: '2026-12-12T10:00:00Z' },
      { id: randomUUID(), category: 'handover_clearance', name: 'clearance-cert.pdf', at: '2026-12-12T10:00:00Z' },
    ];
    for (const f of files) {
      await pool.query(
        `insert into project_private_files (id, company_id, project_id, category, original_name, storage_name, mime_type, size_bytes, checksum_sha256, uploaded_by_user_id, created_at)
         values ($1, $2, $3, $4, $5, $6, 'application/pdf', 1024, '0000000000000000000000000000000000000000000000000000000000000000', $7, $8)`,
        [f.id, companyId, p0, f.category, f.name, `${f.id}-${f.name}`, pmId, f.at],
      );
    }

    // Seed workspace summary counts on projectIds[0]
    await pool.query(
      `insert into daily_progress_reports (id, company_id, project_id, report_number, report_date, site_engineer_user_id, status, current_revision_number)
       values ($1, $2, $3, 'DPR-B3-1', '2026-12-10', $4, 'submitted', 1)`,
      [randomUUID(), companyId, p0, execOnlyId],
    );
    await pool.query(
      `insert into project_expenses (id, company_id, project_id, expense_number, category, amount, expense_date, description, status, submitted_by_user_id)
       values ($1, $2, $3, 'EXP-B3-1', 'travel', '1200.00', '2026-12-10', 'Site cab', 'submitted', $4)`,
      [randomUUID(), companyId, p0, execOnlyId],
    );
    await pool.query(
      `insert into quality_inspections (id, company_id, project_id, inspection_number, title, category, inspection_date, inspector_user_id, status, executor_outcome, reviewer_decision)
       values ($1, $2, $3, 'INS-B3-1', 'Hydro Check', 'hydrant_piping', '2026-12-10', $4, 'passed', 'passed', 'pending')`,
      [randomUUID(), companyId, p0, execOnlyId],
    );
    await pool.query(
      `insert into project_milestones (id, company_id, project_id, milestone_number, name, target_date, status, billing_percentage, billing_status, order_index) values
       ($1, $2, $3, 'MS-B3-1', 'Overdue Piping', '2026-01-01', 'in_progress', '20.00', 'pending', 1),
       ($4, $2, $3, 'MS-B3-2', 'Pump Delivery Ready', '2027-01-15', 'completed', '30.00', 'ready_for_invoicing', 2)`,
      [randomUUID(), companyId, p0, randomUUID()],
    );
    await pool.query(
      `insert into project_punch_items (id, company_id, project_id, item_number, title, description, location, severity, status, reported_by_user_id)
       values ($1, $2, $3, 'PCH-B3-1', 'Flange leak', 'Tighten bolts', 'Pump room', 'critical', 'open', $4)`,
      [randomUUID(), companyId, p0, pmId],
    );
    await pool.query(
      `insert into project_handover_records (
         id, company_id, project_id, status,
         clearance_certificate_number, clearance_certificate_file_id, clearance_certificate_status,
         noc_status, completion_document_status
       ) values ($1, $2, $3, 'in_progress', 'CLR-101', $4, 'accepted', 'pending', 'pending')`,
      [randomUUID(), companyId, p0, files[3]!.id],
    );
  });

  afterAll(async () => {
    if (companyId) {
      await cleanupCompany(companyId);
    }
    await closeDatabase();
  });

  it('rejects unknown sort field with 422 INVALID_SORT_FIELD, supports snake_case/camelCase sorts, deterministic page tiebreaker, and trigram customer/site/number search', async () => {
    const pm = await loginAs(app, pmEmail);

    const badSort = await pm.get('/api/v1/projects?sort=non_existent_col');
    expect(badSort.status).toBe(422);
    expect(badSort.body.error.code).toBe('INVALID_SORT_FIELD');

    const p1 = await pm.get('/api/v1/projects?sort=start_date&direction=desc&page=1&pageSize=2');
    const p2 = await pm.get('/api/v1/projects?sort=start_date&direction=desc&page=2&pageSize=2');
    expect(p1.status).toBe(200);
    expect(p2.status).toBe(200);
    const ids1 = (p1.body.data.items as Array<{ id: string }>).map((r) => r.id);
    const ids2 = (p2.body.data.items as Array<{ id: string }>).map((r) => r.id);
    expect(ids1).toHaveLength(2);
    expect(ids2).toHaveLength(1);
    expect(new Set([...ids1, ...ids2]).size).toBe(3);

    const legalSearch = await pm.get('/api/v1/projects?search=Lifesciences');
    expect(legalSearch.status).toBe(200);
    expect(legalSearch.body.data.items.map((x: { projectNumber: string }) => x.projectNumber)).toEqual(['PRJ-B3-003']);

    const siteSearch = await pm.get('/api/v1/projects?search=Bhiwandi');
    expect(siteSearch.status).toBe(200);
    expect(siteSearch.body.data.items).toHaveLength(2);

    const createdSort = await pm.get('/api/v1/projects?sort=created_at&direction=asc');
    expect(createdSort.status).toBe(200);
    expect(createdSort.body.data.items).toHaveLength(3);
  });

  it('rejects unknown document folder with 422 INVALID_DOCUMENT_FOLDER, paginates deterministically, splits quality vs handover, and omits forbidden folders', async () => {
    const pm = await loginAs(app, pmEmail);
    const p0 = projectIds[0]!;

    const badFolder = await pm.get(`/api/v1/projects/${p0}/documents-tree?folder=secret_vault`);
    expect(badFolder.status).toBe(422);
    expect(badFolder.body.error.code).toBe('INVALID_DOCUMENT_FOLDER');

    const execFiltered = await pm.get(`/api/v1/projects/${p0}/documents-tree?folder=execution&page=1&pageSize=1`);
    expect(execFiltered.status).toBe(200);
    expect(execFiltered.body.data.totalCount).toBe(2);
    expect(execFiltered.body.data.items).toHaveLength(1);
    expect(execFiltered.body.data.items[0].displayName).toBe('site-permit.pdf');

    const execPage2 = await pm.get(`/api/v1/projects/${p0}/documents-tree?folder=execution&page=2&pageSize=1`);
    expect(execPage2.body.data.items).toHaveLength(1);
    expect(execPage2.body.data.items[0].displayName).toBe('diesel-bill.pdf');

    const handoverFiltered = await pm.get(`/api/v1/projects/${p0}/documents-tree?folder=handover`);
    expect(handoverFiltered.status).toBe(200);
    expect(handoverFiltered.body.data.items.map((x: { displayName: string }) => x.displayName)).toEqual(['clearance-cert.pdf']);

    const qualityFiltered = await pm.get(`/api/v1/projects/${p0}/documents-tree?folder=quality`);
    expect(qualityFiltered.status).toBe(200);
    expect(qualityFiltered.body.data.items.map((x: { displayName: string }) => x.displayName)).toEqual(['pump-align.jpg']);

    // PM does not hold finance.invoice.read etc. -> zero leakage for finance folder
    const financeFiltered = await pm.get(`/api/v1/projects/${p0}/documents-tree?folder=finance`);
    expect(financeFiltered.status).toBe(200);
    expect(financeFiltered.body.data.items).toEqual([]);
    expect(financeFiltered.body.data.totalCount).toBe(0);
    expect((financeFiltered.body.data.folders as Array<{ subfolder: string }>).some((f) => f.subfolder === 'finance')).toBe(false);
  });

  it('scopes GET /workspace-summary counts strictly by caller permissions without leakage', async () => {
    const p0 = projectIds[0]!;
    const pm = await loginAs(app, pmEmail);
    const exec = await loginAs(app, execOnlyEmail);

    const pmSummary = await pm.get(`/api/v1/projects/${p0}/workspace-summary`);
    expect(pmSummary.status).toBe(200);
    expect(pmSummary.body.data).toMatchObject({
      pendingReviewsCount: 3, // 1 DPR + 1 Expense + 1 Quality Inspection
      overdueMilestonesCount: 1,
      openCriticalMajorSnagsCount: 1,
      readyToInvoiceMilestonesCount: 1,
      handoverReadiness: {
        acceptedDocsCount: 1,
        totalRequiredDocs: 3,
        docsAcceptedCount: 1,
        docsRequiredCount: 3,
        testsVerifiedCount: 0,
        testsRequiredCount: 1,
        openSnagsCount: 1,
        isReadyForOperationalCompletion: false,
      },
    });
    expect(pmSummary.body.data.handoverReadiness.openBlockersCount).toBeGreaterThanOrEqual(3);
    expect(Array.isArray(pmSummary.body.data.handoverReadiness.blockers)).toBe(true);
    expect(pmSummary.body.data.handoverReadiness.blockers.length).toBeGreaterThanOrEqual(3);

    const execSummary = await exec.get(`/api/v1/projects/${p0}/workspace-summary`);
    expect(execSummary.status).toBe(200);
    expect(execSummary.body.data).toEqual({
      projectId: p0,
      pendingReviewsCount: null,
      pendingReviewsBreakdown: null,
      overdueMilestonesCount: 1,
      openCriticalMajorSnagsCount: null,
      readyToInvoiceMilestonesCount: 1,
      handoverReadiness: null,
    });
  });
});
