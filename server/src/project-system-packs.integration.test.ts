import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { hashPassword } from './core/security/password.js';
import { seedProjectSystemPacks } from './db/seeds/seedProjectSystemPacks.js';
import { closeDatabase, pool } from './infrastructure/database/db.js';
import { cleanupTestAuditEvents } from './test-helpers/cleanupAuditEvents.js';

const ORIGIN = 'http://localhost:5173';
const PASSWORD = 'PackTest123!';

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
  const post = (url: string, body?: Record<string, unknown>) =>
    agent.post(url).set('Origin', ORIGIN).set('X-CSRF-Token', csrf).send(body);
  const put = (url: string, body?: Record<string, unknown>) =>
    agent.put(url).set('Origin', ORIGIN).set('X-CSRF-Token', csrf).send(body);
  const patch = (url: string, body?: Record<string, unknown>) =>
    agent.patch(url).set('Origin', ORIGIN).set('X-CSRF-Token', csrf).send(body);
  const del = (url: string, body?: Record<string, unknown>) =>
    agent.delete(url).set('Origin', ORIGIN).set('X-CSRF-Token', csrf).send(body);
  const get = (url: string) => agent.get(url).set('Origin', ORIGIN);
  return { agent, csrf, get, post, put, patch, del };
}

describe('Project System Packs & Payment Schedule Integration (Real PG)', () => {
  const app = createApp();
  let companyId = '';
  let pmId = '';
  let eng1Id = '';
  let eng2Id = '';
  const pmEmail = 'psp-pm@example.test';
  const eng1Email = 'psp-eng1@example.test';
  const eng2Email = 'psp-eng2@example.test';

  let customerId = '';
  let siteId = '';
  let designJobId = '';
  let project1Id = '';
  let project2Id = '';

  async function cleanupCompany(targetCompanyId: string) {
    await cleanupTestAuditEvents(pool, targetCompanyId);
    const statements = [
      'delete from idempotency_records where company_id = $1',
      'delete from notifications where company_id = $1',
      'delete from project_punch_items where company_id = $1',
      'delete from quality_test_reports where company_id = $1',
      'delete from project_handover_documents where company_id = $1',
      'delete from project_handover_records where company_id = $1',
      'delete from project_private_files where company_id = $1',
      'delete from credit_notes where company_id = $1',
      'delete from receipt_allocations where company_id = $1',
      'delete from receipts where company_id = $1',
      'delete from invoice_lines where company_id = $1',
      'delete from project_payment_milestones where company_id = $1',
      'delete from invoices where company_id = $1',
      'delete from project_variations where company_id = $1',
      'delete from daily_report_task_progress where company_id = $1',
      'delete from daily_report_revisions where company_id = $1',
      'delete from daily_progress_reports where company_id = $1',
      'delete from project_delays where company_id = $1',
      'delete from project_applied_packs where company_id = $1',
      'delete from project_tasks where company_id = $1',
      'delete from project_milestones where company_id = $1',
      'delete from project_handover_records where company_id = $1',
      'delete from project_commercial_baselines where company_id = $1',
      'delete from project_design_baselines where company_id = $1',
      'delete from project_members where company_id = $1',
      'delete from projects where company_id = $1',
      'delete from project_system_packs where company_id = $1',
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
      'delete from company_holidays where company_id = $1',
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
    await seedProjectSystemPacks();

    const stale = await pool.query<{ id: string }>(
      `select id from companies where name = 'PSP Test Fire Co'`,
    );
    for (const c of stale.rows) {
      await cleanupCompany(c.id);
    }

    companyId = randomUUID();
    pmId = randomUUID();
    eng1Id = randomUUID();
    eng2Id = randomUUID();
    const passHash = await hashPassword(PASSWORD);

    await pool.query(
      `insert into companies (id, name) values ($1, $2)`,
      [companyId, 'PSP Test Fire Co'],
    );
    await pool.query(
      `insert into company_commercial_settings (company_id, legal_name, trade_name, document_number_prefix)
       values ($1, 'PSP Test Fire Co Pvt Ltd', 'PSP Test Fire Co', 'PSP')`,
      [companyId],
    );
    await pool.query(
      `insert into users (id, company_id, name, email, email_normalized, password_hash, status, must_change_password)
       values
       ($1, $4, 'PSP PM', $5, $6, $11, 'active', false),
       ($2, $4, 'PSP Eng 1', $7, $8, $11, 'active', false),
       ($3, $4, 'PSP Eng 2', $9, $10, $11, 'active', false)`,
      [pmId, eng1Id, eng2Id, companyId, pmEmail, pmEmail, eng1Email, eng1Email, eng2Email, eng2Email, passHash],
    );

    const roleId = randomUUID();
    const engRoleId = randomUUID();
    const finApproverRoleId = randomUUID();
    await pool.query(
      `insert into roles (id, company_id, code, name, is_system, is_active) values
       ($1, $4, 'project_manager', 'PM Role', true, true),
       ($2, $4, 'site_engineer', 'Site Engineer Role', true, true),
       ($3, $4, 'finance_approver', 'Finance & Variation Approver', true, true)`,
      [roleId, engRoleId, finApproverRoleId, companyId],
    );
    const pmPerms = [
      'project.read',
      'project.start',
      'project.member.manage',
      'project.execution.read',
      'project.task.manage',
      'project.template.manage',
      'project.daily_report.create',
      'project.daily_report.review',
      'project.delay.manage',
      'project.delay.review',
      'project.variation.create',
      'project.variation.review',
      'project.variation.approve',
      'project.quality.read',
      'project.quality.manage',
      'project.handover.manage',
      'project.handover.certify',
      'finance.invoice.read',
      'finance.invoice.manage',
      'finance.invoice.approve',
      'design.job.read',
    ];
    for (const perm of pmPerms) {
      await pool.query(
        `insert into permissions (code, description) values ($1, $2) on conflict (code) do nothing`,
        [perm, perm],
      );
      await pool.query(
        `insert into role_permissions (role_id, permission_code) values ($1, $2) on conflict do nothing`,
        [roleId, perm],
      );
    }
    for (const perm of [
      'project.read',
      'project.execution.read',
      'project.daily_report.create',
      'project.delay.manage',
    ]) {
      await pool.query(
        `insert into permissions (code, description) values ($1, $2) on conflict (code) do nothing`,
        [perm, perm],
      );
      await pool.query(
        `insert into role_permissions (role_id, permission_code) values ($1, $2) on conflict do nothing`,
        [engRoleId, perm],
      );
    }
    for (const perm of [
      'project.read',
      'project.execution.read',
      'project.variation.review',
      'project.variation.approve',
      'project.status.manage',
      'project.closure.exception',
      'project.quality.read',
      'project.quality.manage',
      'project.handover.certify',
      'finance.invoice.read',
      'finance.invoice.approve',
    ]) {
      await pool.query(
        `insert into permissions (code, description) values ($1, $2) on conflict (code) do nothing`,
        [perm, perm],
      );
      await pool.query(
        `insert into role_permissions (role_id, permission_code) values ($1, $2) on conflict do nothing`,
        [finApproverRoleId, perm],
      );
    }
    await pool.query(
      `insert into user_role_assignments (company_id, user_id, role_id) values ($1, $2, $3), ($1, $4, $5), ($1, $6, $7)`,
      [companyId, pmId, roleId, eng1Id, engRoleId, eng2Id, finApproverRoleId],
    );

    // Seed an active company holiday to verify addWorkingDays calendar skip on both packs and delays
    await pool.query(
      `insert into company_holidays (company_id, holiday_date, name, holiday_type, is_active, created_by_user_id)
       values ($1, '2026-12-25', 'Christmas Holiday', 'national', true, $2)`,
      [companyId, pmId],
    );

    customerId = randomUUID();
    const contactId = randomUUID();
    siteId = randomUUID();
    await pool.query(
      `insert into customers (id, company_id, display_name, display_name_normalized, legal_name, created_by_user_id)
       values ($1, $2, 'Alpha Towers', 'alpha towers', 'Alpha Towers LLP', $3)`,
      [customerId, companyId, pmId],
    );
    await pool.query(
      `insert into customer_contacts (id, company_id, customer_id, name, phone, phone_normalized, is_primary, created_by_user_id)
       values ($1, $2, $3, 'Alpha Contact', '9898989811', '+919898989811', true, $4)`,
      [contactId, companyId, customerId, pmId],
    );
    await pool.query(
      `insert into sites (id, company_id, customer_id, name, address_line_1, city, country, status, created_by_user_id)
       values ($1, $2, $3, 'Tower A', 'Plot 1', 'Ahmedabad', 'India', 'active', $4)`,
      [siteId, companyId, customerId, pmId],
    );

    const catId = randomUUID();
    const purposeId = randomUUID();
    const sectorId = randomUUID();
    await pool.query(
      `insert into service_categories (id, company_id, code, name, name_normalized, created_by_user_id)
       values ($1, $2, 'PSP-HYD', 'Hydrant', 'hydrant', $3)`,
      [catId, companyId, pmId],
    );
    await pool.query(
      `insert into lead_purposes (id, company_id, code, name, name_normalized, created_by_user_id)
       values ($1, $2, 'PSP-NEW', 'New Project', 'new project', $3)`,
      [purposeId, companyId, pmId],
    );
    await pool.query(
      `insert into market_sectors (id, company_id, code, name, name_normalized, created_by_user_id)
       values ($1, $2, 'PSP-COM', 'Commercial', 'commercial', $3)`,
      [sectorId, companyId, pmId],
    );

    const leadId = randomUUID();
    const oppId = randomUUID();
    designJobId = randomUUID();
    const drId = randomUUID();
    const boqId = randomUUID();
    const qId = randomUUID();
    const qrId = randomUUID();

    await pool.query(
      `insert into leads (id, company_id, lead_number, inquiry_name, contact_name, phone, phone_normalized, source, service_category_id, purpose_id, sector_id, owner_user_id, customer_id, primary_contact_id, site_id, stage, qualification_notes, created_by_user_id)
       values ($1, $2, 'LD-PSP-1', 'Alpha Fire Safety', 'Alpha Contact', '9898989811', '+919898989811', 'Direct', $3, $4, $5, $6, $7, $8, $9, 'design_authorized', 'Notes', $6)`,
      [leadId, companyId, catId, purposeId, sectorId, pmId, customerId, contactId, siteId],
    );
    await pool.query(
      `insert into opportunities (id, company_id, lead_id, customer_id, primary_contact_id, site_id, title, commercial_state, created_by_user_id)
       values ($1, $2, $3, $4, $5, $6, 'Alpha Opportunity', 'awarded', $7)`,
      [oppId, companyId, leadId, customerId, contactId, siteId, pmId],
    );
    await pool.query(
      `insert into design_jobs (id, company_id, lead_id, opportunity_id, title, status, designer_user_id, design_head_user_id, designer_assigned_at, design_due_at, designer_completed_at, authorization_notes, authorized_by_user_id)
       values ($1, $2, $3, $4, 'Alpha Design', 'customer_approved', $5, $5, now() - interval '2 day', now() + interval '5 day', now() - interval '1 day', 'Design authorized', $5)`,
      [designJobId, companyId, leadId, oppId, pmId],
    );
    await pool.query(
      `insert into design_package_revisions (id, company_id, design_job_id, revision_number, title, change_summary, status, created_by_user_id, submitted_by_user_id, submitted_at)
       values ($1, $2, $3, 1, 'Rev 1', 'Approved CAD', 'customer_approved', $4, $4, now() - interval '1 day')`,
      [drId, companyId, designJobId, pmId],
    );
    await pool.query(
      `insert into boq_revisions (id, company_id, design_job_id, design_revision_id, revision_number, title, change_summary, status, created_by_user_id, submitted_by_user_id, submitted_at)
       values ($1, $2, $3, $4, 1, 'BOQ Rev 1', 'Approved BOQ', 'approved', $5, $5, now() - interval '1 day')`,
      [boqId, companyId, designJobId, drId, pmId],
    );
    await pool.query(
      `insert into quotations (id, company_id, opportunity_id, design_job_id, quotation_number, created_by_user_id)
       values ($1, $2, $3, $4, 'QUO-PSP-1', $5)`,
      [qId, companyId, oppId, designJobId, pmId],
    );
    await pool.query(
      `insert into quotation_revisions (id, company_id, quotation_id, boq_revision_id, revision_number, title, customer_name_snapshot, payment_terms, delivery_terms, exclusions, tax_label, subtotal, tax_amount, grand_total, status, created_by_user_id, submitted_by_user_id, submitted_at, approved_by_user_id, approved_at, issued_by_user_id, issued_at)
       values ($1, $2, $3, $4, 1, 'Quote Rev 1', 'Alpha Towers', '50% Advance', 'Standard', 'Civil by client', 'GST 18%', '1000000.00', '180000.00', '1180000.00', 'accepted', $5, $5, now() - interval '2 day', $5, now() - interval '2 day', $5, now() - interval '1 day')`,
      [qrId, companyId, qId, boqId, pmId],
    );

    project1Id = randomUUID();
    project2Id = randomUUID();
    await pool.query(
      `insert into projects (id, company_id, project_number, opportunity_id, customer_id, site_id, title, status, start_date, target_completion_date, start_reason, started_by_user_id)
       values ($1, $2, 'PRJ-PSP-001', $3, $4, $5, 'PSP Project 1', 'started', '2026-12-21', '2027-03-31', 'Test project', $6)`,
      [project1Id, companyId, oppId, customerId, siteId, pmId],
    );
    await pool.query(
      `insert into project_members (project_id, user_id, company_id, role, assigned_by_user_id)
       values ($1, $2, $3, 'project_manager', $2), ($1, $4, $3, 'site_engineer', $2), ($1, $5, $3, 'site_engineer', $2)`,
      [project1Id, pmId, companyId, eng1Id, eng2Id],
    );

    // Create 2nd project using another opportunity for DPR-blocking remove test cleanly
    const lead2Id = randomUUID();
    const opp2Id = randomUUID();
    await pool.query(
      `insert into leads (id, company_id, lead_number, inquiry_name, contact_name, phone, phone_normalized, source, service_category_id, purpose_id, sector_id, owner_user_id, customer_id, primary_contact_id, site_id, stage, qualification_notes, created_by_user_id)
       values ($1, $2, 'LD-PSP-2', 'Alpha 2', 'Alpha Contact', '9898989811', '+919898989811', 'Direct', $3, $4, $5, $6, $7, $8, $9, 'design_authorized', 'Notes', $6)`,
      [lead2Id, companyId, catId, purposeId, sectorId, pmId, customerId, contactId, siteId],
    );
    await pool.query(
      `insert into opportunities (id, company_id, lead_id, customer_id, primary_contact_id, site_id, title, commercial_state, created_by_user_id)
       values ($1, $2, $3, $4, $5, $6, 'Alpha Opp 2', 'awarded', $7)`,
      [opp2Id, companyId, lead2Id, customerId, contactId, siteId, pmId],
    );
    await pool.query(
      `insert into projects (id, company_id, project_number, opportunity_id, customer_id, site_id, title, status, start_date, target_completion_date, start_reason, started_by_user_id)
       values ($1, $2, 'PRJ-PSP-002', $3, $4, $5, 'PSP Project 2', 'started', '2026-12-18', '2027-03-31', 'Test project 2', $6)`,
      [project2Id, companyId, opp2Id, customerId, siteId, pmId],
    );
    await pool.query(
      `insert into project_members (project_id, user_id, company_id, role, assigned_by_user_id)
       values ($1, $2, $3, 'project_manager', $2), ($1, $4, $3, 'site_engineer', $2)`,
      [project2Id, pmId, companyId, eng1Id],
    );
  });

  afterAll(async () => {
    if (companyId) await cleanupCompany(companyId);
    await closeDatabase();
  });

  it('previews packs before project creation and enforces idempotent double-apply vs 409 PACK_ALREADY_APPLIED', async () => {
    const pm = await loginAs(app, pmEmail);
    const listRes = await pm.get('/api/v1/execution/system-packs');
    expect(listRes.status).toBe(200);
    const packs = listRes.body.data.packs as Array<{ id: string; code: string; isCore: boolean }>;
    expect(packs.length).toBe(7);

    const commonPack = packs.find((p) => p.code === 'PACK-COMMON')!;
    const extPack = packs.find((p) => p.code === 'PACK-EXTINGUISHER')!;
    const closeoutPack = packs.find((p) => p.code === 'PACK-CLOSEOUT')!;
    const hydrantPack = packs.find((p) => p.code === 'PACK-HYDRANT')!;

    // Pre-start preview
    const previewRes = await pm.post(`/api/v1/projects/from-design/${designJobId}/packs/preview`, {
      packIds: [extPack.id],
      anchorStartDate: '2026-12-21',
      paceFactor: 1.0,
    });
    expect(previewRes.status, JSON.stringify(previewRes.body)).toBe(200);
    const preview = previewRes.body.data.preview;
    expect(preview.milestones.map((m: { packCode: string }) => m.packCode)).toEqual([
      'PACK-COMMON',
      'PACK-EXTINGUISHER',
      'PACK-CLOSEOUT',
    ]);
    expect(preview.skippedTasks.map((s: { code: string }) => s.code)).toEqual(['C-02', 'Z-01']);

    // Parallel double-apply with SAME idempotencyKey -> both succeed without duplicate rows
    const idemKey = `apply-${randomUUID()}`;
    const body = {
      packIds: [commonPack.id, extPack.id, closeoutPack.id],
      anchorStartDate: '2026-12-21',
      paceFactor: 1.0,
      idempotencyKey: idemKey,
    };
    const [r1, r2] = await Promise.all([
      pm.post(`/api/v1/execution/projects/${project1Id}/packs/apply`, body),
      pm.post(`/api/v1/execution/projects/${project1Id}/packs/apply`, body),
    ]);
    expect([r1.status, r2.status]).toEqual([200, 200]);

    const appliedCount = await pool.query<{ cnt: string }>(
      `select count(*)::text as cnt from project_applied_packs where project_id = $1`,
      [project1Id],
    );
    expect(Number(appliedCount.rows[0]!.cnt)).toBe(3);

    // Different idempotencyKey re-applying an already-applied pack -> 409 PACK_ALREADY_APPLIED
    const dupRes = await pm.post(`/api/v1/execution/projects/${project1Id}/packs/apply`, {
      packIds: [extPack.id],
      anchorStartDate: '2026-12-21',
      paceFactor: 1.0,
      idempotencyKey: `dup-${randomUUID()}`,
    });
    expect(dupRes.status).toBe(409);
    expect(dupRes.body.error.code).toBe('PACK_ALREADY_APPLIED');

    // Late pack addition links non-completed Closeout tasks & keeps total progress_weight = 100.00%
    const lateApplyRes = await pm.post(`/api/v1/execution/projects/${project1Id}/packs/apply`, {
      packIds: [hydrantPack.id],
      anchorStartDate: '2026-12-24',
      paceFactor: 1.0,
      idempotencyKey: `late-${randomUUID()}`,
    });
    expect(lateApplyRes.status, JSON.stringify(lateApplyRes.body)).toBe(200);

    const msRes = await pm.get(`/api/v1/execution/projects/${project1Id}/milestones`);
    expect(msRes.status).toBe(200);
    const totalWeight = (msRes.body.data.milestones as Array<{ progressWeight: string }>).reduce(
      (s, m) => s + Number(m.progressWeight),
      0,
    );
    expect(totalWeight).toBeCloseTo(100.0, 2);

    // Cannot remove core pack -> 422 CORE_PACK_CANNOT_BE_REMOVED
    const rmCore = await pm.del(`/api/v1/execution/projects/${project1Id}/packs/${commonPack.id}`);
    expect(rmCore.status).toBe(422);
    expect(rmCore.body.error.code).toBe('CORE_PACK_CANNOT_BE_REMOVED');

    // Can safely remove unused non-core pack & recompute weights to 100.00%
    const rmHydrant = await pm.del(`/api/v1/execution/projects/${project1Id}/packs/${hydrantPack.id}`);
    expect(rmHydrant.status, JSON.stringify(rmHydrant.body)).toBe(200);
    const msAfterRm = await pm.get(`/api/v1/execution/projects/${project1Id}/milestones`);
    const weightAfterRm = (msAfterRm.body.data.milestones as Array<{ progressWeight: string }>).reduce(
      (s, m) => s + Number(m.progressWeight),
      0,
    );
    expect(weightAfterRm).toBeCloseTo(100.0, 2);
  });

  it('blocks Remove Pack with 409 PACK_HAS_ACTIVE_WORK when an approved DPR exists, and skips Sundays/holidays on Delay cascade', async () => {
    const pm = await loginAs(app, pmEmail);
    const listRes = await pm.get('/api/v1/execution/system-packs');
    const packs = listRes.body.data.packs as Array<{ id: string; code: string }>;
    const commonPack = packs.find((p) => p.code === 'PACK-COMMON')!;
    const extPack = packs.find((p) => p.code === 'PACK-EXTINGUISHER')!;

    await pm.post(`/api/v1/execution/projects/${project2Id}/packs/apply`, {
      packIds: [commonPack.id, extPack.id],
      anchorStartDate: '2026-12-21',
      paceFactor: 1.0,
      idempotencyKey: `p2-${randomUUID()}`,
    });

    const tasksRes = await pm.get(`/api/v1/execution/projects/${project2Id}/tasks`);
    const extTask = (tasksRes.body.data.tasks as Array<{ id: string; description: string | null }>).find((t) =>
      t.description?.startsWith('E-02'),
    )!;
    const msRes = await pm.get(`/api/v1/execution/projects/${project2Id}/milestones`);
    const extMs = (msRes.body.data.milestones as Array<{ id: string; targetDate: string; name: string }>).find((m) =>
      m.name.includes('Extinguisher'),
    )!;

    // Simulate E-01 (POD) completed so E-02 predecessor check passes cleanly even under 0060c
    await pool.query(
      `update project_tasks set status = 'completed', progress_percentage = 100 where project_id = $1 and description like 'E-01%'`,
      [project2Id],
    );

    // Submit DPR as eng1 & approve as pm (B-09 anti-self-approval)
    const eng1 = await loginAs(app, eng1Email);
    const dprRes = await eng1.post(`/api/v1/execution/projects/${project2Id}/daily-reports`, {
      idempotencyKey: `dpr-${randomUUID()}`,
      reportDate: '2026-12-19',
      workAreaOrShift: 'general',
      weatherCondition: 'clear',
      workSummary: 'Installed 10 ABC brackets',
      manpowerCount: 2,
      taskProgress: [{ taskId: extTask.id, workCompletedToday: '10 brackets', progressPercentage: 50 }],
    });
    expect(dprRes.status, JSON.stringify(dprRes.body)).toBe(201);
    const dprId = dprRes.body.data.report?.id ?? dprRes.body.data.id;
    const approveRes = await pm.post(`/api/v1/execution/projects/${project2Id}/daily-reports/${dprId}/review`, {
      action: 'approve',
      reviewNotes: 'Approved DPR for active work block',
    });
    expect(approveRes.status, JSON.stringify(approveRes.body)).toBe(200);

    // Now Remove Pack fails with 409 PACK_HAS_ACTIVE_WORK
    const rmBlocked = await pm.del(`/api/v1/execution/projects/${project2Id}/packs/${extPack.id}`);
    expect(rmBlocked.status).toBe(409);
    expect(rmBlocked.body.error.code).toBe('PACK_HAS_ACTIVE_WORK');

    // Cascade a 1-day delay from 2026-12-24 (eng1 reports, pm reviews per B-09) -> skips company holiday 2026-12-25 & lands on 2026-12-26 (Sat)
    await pool.query(
      `update project_milestones set target_date = '2026-12-24' where id = $1`,
      [extMs.id],
    );
    const delayRes = await eng1.post(`/api/v1/execution/projects/${project2Id}/delays`, {
      affectedMilestoneId: extMs.id,
      reasonCategory: 'site_access',
      responsibleParty: 'customer',
      delayDays: 1,
      originalTargetDate: '2026-12-24',
      revisedTargetDate: '2026-12-25',
      impactDescription: 'Bay locked before holiday',
      mitigationPlan: 'Resume on next working day',
    });
    expect(delayRes.status, JSON.stringify(delayRes.body)).toBe(201);
    const delayId = delayRes.body.data.delay?.id ?? delayRes.body.data.id;
    const revDelay = await pm.post(
      `/api/v1/execution/projects/${project2Id}/delays/${delayId}/review`,
      { action: 'approve', reviewNotes: 'Approved cascade', cascadeSchedule: true },
    );
    expect(revDelay.status, JSON.stringify(revDelay.body)).toBe(200);

    const msAfterDelay = await pool.query<{ target_date: string }>(
      `select target_date::text from project_milestones where id = $1`,
      [extMs.id],
    );
    expect(msAfterDelay.rows[0]!.target_date).toBe('2026-12-26');
  });

  it('0060b: initializes Cash/Non-Cash payment schedule on start, blocks legacy invoicing, reopens on 100% Credit Note, and handles normalize & variations', async () => {
    const pm = await loginAs(app, pmEmail);
    const finApprover = await loginAs(app, eng2Email);

    const packsRes = await pm.get('/api/v1/execution/system-packs');
    const packs = packsRes.body.data.packs as Array<{ id: string; code: string }>;
    const extPack = packs.find((p) => p.code === 'PACK-EXTINGUISHER')!;

    // Seed an awarded opportunity + approved CAD/BOQ + accepted 60/40 Cash/Non-Cash Quotation for start()
    const lead3Id = randomUUID();
    const opp3Id = randomUUID();
    const job3Id = randomUUID();
    const dr3Id = randomUUID();
    const dr3DecId = randomUUID();
    const boq3Id = randomUUID();
    const q3Id = randomUUID();
    const qr3Id = randomUUID();
    const qr3DecId = randomUUID();

    const [catRow] = (await pool.query<{ id: string }>(`select id from service_categories where company_id = $1 limit 1`, [companyId])).rows;
    const [purRow] = (await pool.query<{ id: string }>(`select id from lead_purposes where company_id = $1 limit 1`, [companyId])).rows;
    const [secRow] = (await pool.query<{ id: string }>(`select id from market_sectors where company_id = $1 limit 1`, [companyId])).rows;
    const [cntRow] = (await pool.query<{ id: string }>(`select id from customer_contacts where company_id = $1 limit 1`, [companyId])).rows;

    await pool.query(
      `insert into leads (id, company_id, lead_number, inquiry_name, contact_name, phone, phone_normalized, source, service_category_id, purpose_id, sector_id, owner_user_id, customer_id, primary_contact_id, site_id, stage, qualification_notes, created_by_user_id)
       values ($1, $2, 'LD-PSP-3', 'Alpha 3', 'Alpha Contact', '9898989811', '+919898989811', 'Direct', $3, $4, $5, $6, $7, $8, $9, 'design_authorized', 'Notes', $6)`,
      [lead3Id, companyId, catRow!.id, purRow!.id, secRow!.id, pmId, customerId, cntRow!.id, siteId],
    );
    await pool.query(
      `insert into opportunities (id, company_id, lead_id, customer_id, primary_contact_id, site_id, title, commercial_state, created_by_user_id)
       values ($1, $2, $3, $4, $5, $6, 'Alpha Opp 3', 'awarded', $7)`,
      [opp3Id, companyId, lead3Id, customerId, cntRow!.id, siteId, pmId],
    );
    await pool.query(
      `insert into design_jobs (id, company_id, lead_id, opportunity_id, title, status, designer_user_id, design_head_user_id, designer_assigned_at, design_due_at, designer_completed_at, authorization_notes, authorized_by_user_id)
       values ($1, $2, $3, $4, 'Design 3', 'customer_approved', $5, $5, now() - interval '2 day', now() + interval '5 day', now() - interval '1 day', 'Authorized', $5)`,
      [job3Id, companyId, lead3Id, opp3Id, pmId],
    );
    await pool.query(
      `insert into design_package_revisions (id, company_id, design_job_id, revision_number, title, change_summary, status, created_by_user_id, submitted_by_user_id, submitted_at)
       values ($1, $2, $3, 1, 'Design R1', 'CAD Approved', 'customer_approved', $4, $4, now() - interval '1 day')`,
      [dr3Id, companyId, job3Id, pmId],
    );
    await pool.query(
      `insert into design_customer_decisions (id, company_id, revision_id, decision, evidence_reference, recorded_by_user_id)
       values ($1, $2, $3, 'approved', 'Mail approval', $4)`,
      [dr3DecId, companyId, dr3Id, pmId],
    );
    await pool.query(
      `insert into boq_revisions (id, company_id, design_job_id, design_revision_id, revision_number, title, change_summary, status, created_by_user_id, submitted_by_user_id, submitted_at)
       values ($1, $2, $3, $4, 1, 'BOQ R1', 'BOQ Approved', 'approved', $5, $5, now() - interval '1 day')`,
      [boq3Id, companyId, job3Id, dr3Id, pmId],
    );
    await pool.query(
      `insert into quotations (id, company_id, opportunity_id, design_job_id, quotation_number, created_by_user_id)
       values ($1, $2, $3, $4, 'QUO-PSP-3', $5)`,
      [q3Id, companyId, opp3Id, job3Id, pmId],
    );
    await pool.query(
      `insert into quotation_revisions (id, company_id, quotation_id, boq_revision_id, revision_number, title, customer_name_snapshot, payment_terms, delivery_terms, exclusions, tax_label, subtotal, tax_amount, grand_total, non_cash_percentage, cash_percentage, status, created_by_user_id, submitted_by_user_id, submitted_at, approved_by_user_id, approved_at, issued_by_user_id, issued_at)
       values ($1, $2, $3, $4, 1, 'Quote R1', 'Alpha Towers', '50% Advance', 'Standard', 'None', 'GST 18%', '1000000.00', '180000.00', '1180000.00', '60.00', '40.00', 'accepted', $5, $5, now() - interval '2 day', $5, now() - interval '2 day', $5, now() - interval '1 day')`,
      [qr3Id, companyId, q3Id, boq3Id, pmId],
    );
    await pool.query(
      `insert into quotation_customer_decisions (id, company_id, quotation_revision_id, decision, evidence_reference, recorded_by_user_id)
       values ($1, $2, $3, 'accepted', 'PO-3', $4)`,
      [qr3DecId, companyId, qr3Id, pmId],
    );

    const startRes = await pm.post(`/api/v1/projects/from-design/${job3Id}`, {
      title: 'PSP Payment Schedule Project',
      designRevisionId: dr3Id,
      boqRevisionId: boq3Id,
      projectManagerUserId: pmId,
      memberUserIds: [pmId, eng2Id],
      startDate: '2026-12-18',
      targetCompletionDate: '2027-03-31',
      startReason: 'Kickoff with system packs & payment schedule',
      billingMode: 'payment_schedule',
      selectedPackIds: [extPack.id],
      paceFactor: 1.0,
      idempotencyKey: `start-psp-${randomUUID()}`,
    });
    expect(startRes.status, JSON.stringify(startRes.body)).toBe(201);
    const p3Id = startRes.body.data.project.id as string;
    expect(startRes.body.data.project.billingMode).toBe('payment_schedule');

    // Verify 4 default payment rows with 60/40 Non-Cash/Cash split (708,000 / 472,000)
    const schedRes = await pm.get(`/api/v1/execution/projects/${p3Id}/payment-milestones`);
    expect(schedRes.status).toBe(200);
    expect(schedRes.body.data.summary.confirmedNonCashTotal).toBe('708000.00');
    expect(schedRes.body.data.summary.confirmedCashTotal).toBe('472000.00');
    const rows = schedRes.body.data.rows as Array<{
      id: string;
      billingPercentage: string;
      nonCashAmount: string;
      cashAmount: string;
      billingStatus: string;
      rowVersion: number;
    }>;
    expect(rows).toHaveLength(4);
    expect(rows[0]!.billingPercentage).toBe('50.00');
    expect(rows[0]!.nonCashAmount).toBe('354000.00');
    expect(rows[0]!.cashAmount).toBe('236000.00');
    expect(rows[0]!.billingStatus).toBe('ready_for_invoicing');

    // Block legacy milestone invoicing on payment_schedule project with 409 USE_PAYMENT_SCHEDULE
    const msListRes = await pm.get(`/api/v1/execution/projects/${p3Id}/milestones`);
    const firstMs = msListRes.body.data.milestones[0] as { id: string };
    await pool.query(`update project_milestones set status = 'completed' where id = $1`, [firstMs.id]);
    const legacyInvRes = await pm.post(`/api/v1/finance/invoices/from-milestone/${firstMs.id}`, {
      idempotencyKey: `leg-${randomUUID()}`,
    });
    expect(legacyInvRes.status).toBe(409);
    expect(legacyInvRes.body.error.code).toBe('USE_PAYMENT_SCHEDULE');

    // Invoice Advance row -> bills Non-Cash 354,000.00 only
    const advInvRes = await pm.post(`/api/v1/finance/projects/${p3Id}/payment-milestones/${rows[0]!.id}/invoice`, {
      idempotencyKey: `pm-inv-${randomUUID()}`,
      invoiceDate: '2026-12-19',
      dueDate: '2026-12-26',
    });
    expect(advInvRes.status, JSON.stringify(advInvRes.body)).toBe(201);
    const inv1 = advInvRes.body.data.invoice as { id: string; grandTotal: string; rowVersion: number };
    expect(inv1.grandTotal).toBe('354000.00');

    // Editing invoiced row is blocked with 409 PAYMENT_MILESTONE_INVOICED
    const editBlocked = await pm.put(`/api/v1/execution/projects/${p3Id}/payment-milestones/${rows[0]!.id}`, {
      expectedVersion: rows[0]!.rowVersion + 1,
      title: 'Attempt Edit Invoiced',
    });
    expect(editBlocked.status).toBe(409);
    expect(editBlocked.body.error.code).toBe('PAYMENT_MILESTONE_INVOICED');

    // Approve invoice & issue 100% Credit Note (eng2 approves per B-09) -> reopens Advance row cleanly!
    const issueInv = await finApprover.post(`/api/v1/finance/invoices/${inv1.id}/approve-and-issue`, {
      expectedVersion: inv1.rowVersion,
    });
    expect(issueInv.status, JSON.stringify(issueInv.body)).toBe(200);

    const cnDraft = await pm.post('/api/v1/finance/credit-notes', {
      invoiceId: inv1.id,
      creditDate: '2026-12-19',
      reason: 'Customer requested GSTIN revision on advance bill',
      subtotal: '354000.00',
      taxAmount: '0.00',
    });
    expect(cnDraft.status, JSON.stringify(cnDraft.body)).toBe(201);
    const cnId = cnDraft.body.data.creditNote.id as string;
    const cnIssue = await finApprover.post(`/api/v1/finance/credit-notes/${cnId}/issue`, {
      expectedVersion: cnDraft.body.data.creditNote.rowVersion,
    });
    expect(cnIssue.status, JSON.stringify(cnIssue.body)).toBe(200);

    // Confirm row reopened with supersededInvoiceIds containing inv1.id & ready_for_invoicing
    const schedAfterCn = await pm.get(`/api/v1/execution/projects/${p3Id}/payment-milestones`);
    const advAfterCn = schedAfterCn.body.data.rows[0] as {
      id: string;
      billingStatus: string;
      invoiceId: string | null;
      supersededInvoiceIds: string[];
    };
    expect(advAfterCn.billingStatus).toBe('ready_for_invoicing');
    expect(advAfterCn.invoiceId).toBeNull();
    expect(advAfterCn.supersededInvoiceIds).toContain(inv1.id);

    // Re-invoicing reopened row succeeds cleanly without false Non-Cash cap hit
    const reinvRes = await pm.post(`/api/v1/finance/projects/${p3Id}/payment-milestones/${advAfterCn.id}/invoice`, {
      idempotencyKey: `pm-reinv-${randomUUID()}`,
      invoiceDate: '2026-12-19',
      dueDate: '2026-12-26',
    });
    expect(reinvRes.status, JSON.stringify(reinvRes.body)).toBe(201);

    // Positive & Negative Variation -> variation_addition & variation_credit rows without mutating invoiced rows
    const varCreate = await pm.post(`/api/v1/execution/projects/${p3Id}/variations`, {
      idempotencyKey: `var-neg-${randomUUID()}`,
      title: 'Omit backup hose',
      description: 'Client dropped secondary hose reel scope',
      reasonCategory: 'customer_request',
      scopeDeltaSummary: 'Remove 1 cabinet',
      scheduleImpactDays: 0,
      costImpactAmount: -18000,
    });
    expect(varCreate.status, JSON.stringify(varCreate.body)).toBe(201);
    const varId = (varCreate.body.data.variation?.id ?? varCreate.body.data.id) as string;
    const varRev = await finApprover.post(`/api/v1/execution/projects/${p3Id}/variations/${varId}/review-internal`, {
      action: 'approve_internal',
      designReviewNotes: 'Internal scope checked',
    });
    expect(varRev.status, JSON.stringify(varRev.body)).toBe(200);
    const varCust = await finApprover.post(`/api/v1/execution/projects/${p3Id}/variations/${varId}/customer-approval`, {
      customerEvidenceSnapshot: 'Signed addendum email',
    });
    expect(varCust.status, JSON.stringify(varCust.body)).toBe(200);

    // Test normalize rows after adding a custom row linked to firstMs
    const customRow = await pm.post(`/api/v1/execution/projects/${p3Id}/payment-milestones`, {
      title: 'Custom Retention Step',
      billingPercentage: '10.00',
      triggerType: 'on_milestone_complete',
      linkedMilestoneId: firstMs.id,
    });
    expect(customRow.status, JSON.stringify(customRow.body)).toBe(201);

    const normRes = await pm.post(`/api/v1/execution/projects/${p3Id}/payment-milestones/normalize`, {});
    expect(normRes.status, JSON.stringify(normRes.body)).toBe(200);
    expect(normRes.body.data.summary.baseContractPercentSum).toBe('100.00');
    expect(
      normRes.body.data.rows.some((r: { rowType: string; amount: string }) => r.rowType === 'variation_credit' && r.amount === '-18000.00'),
    ).toBe(true);
  });

  it('0060c: enforces TASK_PROGRESS_SYSTEM_DRIVEN, scoped QUALITY_GATE_TEST_REQUIRED, test-reject task revert, and NOC hook unlock', async () => {
    const pm = await loginAs(app, pmEmail);
    const eng2 = await loginAs(app, eng2Email);

    const packsRes = await pm.get('/api/v1/execution/system-packs');
    const packs = packsRes.body.data.packs as Array<{ id: string; code: string }>;
    const hydrantPack = packs.find((p) => p.code === 'PACK-HYDRANT')!;
    const sprinklerPack = packs.find((p) => p.code === 'PACK-SPRINKLER')!;
    const commonPack = packs.find((p) => p.code === 'PACK-COMMON')!;
    const closeoutPack = packs.find((p) => p.code === 'PACK-CLOSEOUT')!;

    // Apply Hydrant + Sprinkler + Closeout on project1Id? Let's start a clean 4th project with Hydrant + Sprinkler + Closeout!
    const [catRow] = (await pool.query<{ id: string }>(`select id from service_categories where company_id = $1 limit 1`, [companyId])).rows;
    const [purRow] = (await pool.query<{ id: string }>(`select id from lead_purposes where company_id = $1 limit 1`, [companyId])).rows;
    const [secRow] = (await pool.query<{ id: string }>(`select id from market_sectors where company_id = $1 limit 1`, [companyId])).rows;
    const [cntRow] = (await pool.query<{ id: string }>(`select id from customer_contacts where company_id = $1 limit 1`, [companyId])).rows;

    const lead4Id = randomUUID();
    const opp4Id = randomUUID();
    const job4Id = randomUUID();
    const dr4Id = randomUUID();
    const boq4Id = randomUUID();
    const q4Id = randomUUID();
    const qr4Id = randomUUID();

    await pool.query(
      `insert into leads (id, company_id, lead_number, inquiry_name, contact_name, phone, phone_normalized, source, service_category_id, purpose_id, sector_id, owner_user_id, customer_id, primary_contact_id, site_id, stage, qualification_notes, created_by_user_id)
       values ($1, $2, 'LD-PSP-4', 'Alpha 4', 'Alpha Contact', '9898989811', '+919898989811', 'Direct', $3, $4, $5, $6, $7, $8, $9, 'design_authorized', 'Notes', $6)`,
      [lead4Id, companyId, catRow!.id, purRow!.id, secRow!.id, pmId, customerId, cntRow!.id, siteId],
    );
    await pool.query(
      `insert into opportunities (id, company_id, lead_id, customer_id, primary_contact_id, site_id, title, commercial_state, created_by_user_id)
       values ($1, $2, $3, $4, $5, $6, 'Alpha Opp 4', 'awarded', $7)`,
      [opp4Id, companyId, lead4Id, customerId, cntRow!.id, siteId, pmId],
    );
    await pool.query(
      `insert into design_jobs (id, company_id, lead_id, opportunity_id, title, status, designer_user_id, design_head_user_id, designer_assigned_at, design_due_at, designer_completed_at, authorization_notes, authorized_by_user_id)
       values ($1, $2, $3, $4, 'Design 4', 'customer_approved', $5, $5, now() - interval '2 day', now() + interval '5 day', now() - interval '1 day', 'Authorized', $5)`,
      [job4Id, companyId, lead4Id, opp4Id, pmId],
    );
    await pool.query(
      `insert into design_package_revisions (id, company_id, design_job_id, revision_number, title, change_summary, status, created_by_user_id, submitted_by_user_id, submitted_at)
       values ($1, $2, $3, 1, 'Design R1', 'CAD Approved', 'customer_approved', $4, $4, now() - interval '1 day')`,
      [dr4Id, companyId, job4Id, pmId],
    );
    await pool.query(
      `insert into design_customer_decisions (id, company_id, revision_id, decision, evidence_reference, recorded_by_user_id)
       values ($1, $2, $3, 'approved', 'Mail approval', $4)`,
      [randomUUID(), companyId, dr4Id, pmId],
    );
    await pool.query(
      `insert into boq_revisions (id, company_id, design_job_id, design_revision_id, revision_number, title, change_summary, status, created_by_user_id, submitted_by_user_id, submitted_at)
       values ($1, $2, $3, $4, 1, 'BOQ R1', 'BOQ Approved', 'approved', $5, $5, now() - interval '1 day')`,
      [boq4Id, companyId, job4Id, dr4Id, pmId],
    );
    await pool.query(
      `insert into quotations (id, company_id, opportunity_id, design_job_id, quotation_number, created_by_user_id)
       values ($1, $2, $3, $4, 'QUO-PSP-4', $5)`,
      [q4Id, companyId, opp4Id, job4Id, pmId],
    );
    await pool.query(
      `insert into quotation_revisions (id, company_id, quotation_id, boq_revision_id, revision_number, title, customer_name_snapshot, payment_terms, delivery_terms, exclusions, tax_label, subtotal, tax_amount, grand_total, non_cash_percentage, cash_percentage, status, created_by_user_id, submitted_by_user_id, submitted_at, approved_by_user_id, approved_at, issued_by_user_id, issued_at)
       values ($1, $2, $3, $4, 1, 'Quote R1', 'Alpha Towers', '50% Advance', 'Standard', 'None', 'GST 18%', '500000.00', '90000.00', '590000.00', '100.00', '0.00', 'accepted', $5, $5, now() - interval '2 day', $5, now() - interval '2 day', $5, now() - interval '1 day')`,
      [qr4Id, companyId, q4Id, boq4Id, pmId],
    );
    await pool.query(
      `insert into quotation_customer_decisions (id, company_id, quotation_revision_id, decision, evidence_reference, recorded_by_user_id)
       values ($1, $2, $3, 'accepted', 'PO-4', $4)`,
      [randomUUID(), companyId, qr4Id, pmId],
    );

    const startRes = await pm.post(`/api/v1/projects/from-design/${job4Id}`, {
      title: 'PSP Quality Gate & Hooks Project',
      designRevisionId: dr4Id,
      boqRevisionId: boq4Id,
      projectManagerUserId: pmId,
      memberUserIds: [pmId, eng2Id],
      startDate: '2026-12-18',
      targetCompletionDate: '2027-04-30',
      startReason: 'Multi-pack quality & hook verification',
      billingMode: 'payment_schedule',
      selectedPackIds: [commonPack.id, hydrantPack.id, sprinklerPack.id, closeoutPack.id],
      paceFactor: 1.0,
      idempotencyKey: `start-0060c-${randomUUID()}`,
    });
    expect(startRes.status, JSON.stringify(startRes.body)).toBe(201);
    const p4Id = startRes.body.data.project.id as string;

    const tasksRes = await pm.get(`/api/v1/execution/projects/${p4Id}/tasks`);
    const tasks = tasksRes.body.data.tasks as Array<{
      id: string;
      description: string | null;
      progressSource: string;
      rowVersion: number;
    }>;
    const h01 = tasks.find((t) => t.description?.startsWith('H-01'))!;
    const h06 = tasks.find((t) => t.description?.startsWith('H-06'))!;
    const s04 = tasks.find((t) => t.description?.startsWith('S-04'))!;
    const z05 = tasks.find((t) => t.description?.startsWith('Z-05'))!;

    // 1. Direct manual update AND DPR on system_hook task (H-01) -> 422 TASK_PROGRESS_SYSTEM_DRIVEN
    const patchSys = await pm.put(`/api/v1/execution/projects/${p4Id}/tasks/${h01.id}`, {
      expectedVersion: h01.rowVersion,
      progressPercentage: 100,
    });
    expect(patchSys.status).toBe(422);
    expect(patchSys.body.error.code).toBe('TASK_PROGRESS_SYSTEM_DRIVEN');

    const dprSys = await pm.post(`/api/v1/execution/projects/${p4Id}/daily-reports`, {
      idempotencyKey: `dpr-sys-${randomUUID()}`,
      reportDate: '2026-12-19',
      workAreaOrShift: 'general',
      weatherCondition: 'clear',
      workSummary: 'Attempt system hook task update',
      manpowerCount: 1,
      taskProgress: [{ taskId: h01.id, workCompletedToday: 'POD', progressPercentage: 100 }],
    });
    expect(dprSys.status).toBe(422);
    expect(dprSys.body.error.code).toBe('TASK_PROGRESS_SYSTEM_DRIVEN');

    // Mark predecessor tasks H-01..H-05 & S-01..S-03 completed to isolate H-06 vs S-04 hydrostatic gates
    await pool.query(
      `update project_tasks set status = 'completed', progress_percentage = 100 where project_id = $1 and (
        description like 'H-01%' or description like 'H-02%' or description like 'H-03%' or description like 'H-04%' or description like 'H-05%' or
        description like 'S-01%' or description like 'S-02%' or description like 'S-03%'
      )`,
      [p4Id],
    );

    // 2. Upload verified hydrostatic_pressure report scoped ONLY to PACK-HYDRANT
    const trHydrant = await pm.post(`/api/v1/quality/projects/${p4Id}/test-reports`, {
      testType: 'hydrostatic_pressure',
      testDate: '2026-12-19',
      testLocation: 'Hydrant Yard Ring',
      systemPackCode: 'PACK-HYDRANT',
      parameters: {
        appliedPressureBar: 14,
        holdDurationMinutes: 120,
        pressureDropBar: 0,
      },
      status: 'verified',
    });
    expect(trHydrant.status, JSON.stringify(trHydrant.body)).toBe(201);
    const trId = trHydrant.body.data.testReport.id as string;
    const trVersion = trHydrant.body.data.testReport.rowVersion as number;

    // 3. Sprinkler S-04 still blocked with 422 QUALITY_GATE_TEST_REQUIRED (Hydrant report does not satisfy Sprinkler!)
    const completeS04 = await pm.put(`/api/v1/execution/projects/${p4Id}/tasks/${s04.id}`, {
      expectedVersion: s04.rowVersion,
      progressPercentage: 100,
    });
    expect(completeS04.status).toBe(422);
    expect(completeS04.body.error.code).toBe('QUALITY_GATE_TEST_REQUIRED');

    // 4. Hydrant H-06 completes cleanly (200)
    const completeH06 = await pm.put(`/api/v1/execution/projects/${p4Id}/tasks/${h06.id}`, {
      expectedVersion: h06.rowVersion,
      progressPercentage: 100,
    });
    expect(completeH06.status, JSON.stringify(completeH06.body)).toBe(200);
    expect(completeH06.body.data.task.status).toBe('completed');

    // 5. Rejecting the verified test report automatically reverts H-06 back to in_progress
    const rejectTr = await eng2.put(`/api/v1/quality/projects/${p4Id}/test-reports/${trId}`, {
      expectedVersion: trVersion,
      status: 'rejected',
      remarks: 'Gauge recalibration required',
    });
    expect(rejectTr.status, JSON.stringify(rejectTr.body)).toBe(200);

    const tasksAfterReject = await pm.get(`/api/v1/execution/projects/${p4Id}/tasks`);
    const h06After = (tasksAfterReject.body.data.tasks as Array<{ id: string; status: string }>).find(
      (t) => t.id === h06.id,
    )!;
    expect(h06After.status).toBe('in_progress');

    // 6. Accepting Fire NOC automatically completes Z-05 and unlocks noc_accepted payment row!
    const nocFileId = randomUUID();
    await pool.query(
      `insert into project_private_files (id, company_id, project_id, category, original_name, storage_name, mime_type, size_bytes, checksum_sha256, uploaded_by_user_id)
       values ($1, $2, $3, 'handover_noc', 'fire-noc.pdf', $4, 'application/pdf', 1024, '0000000000000000000000000000000000000000000000000000000000000000', $5)`,
      [nocFileId, companyId, p4Id, `${nocFileId}-fire-noc.pdf`, pmId],
    );
    const nocUpd = await pm.put(`/api/v1/quality/projects/${p4Id}/handover/noc`, {
      nocNumber: 'NOC-PSP-2026-004',
      nocIssuer: 'Chief Fire Officer Ahmedabad',
      nocDate: '2026-12-19',
      nocFileId,
      nocStatus: 'pending_review',
    });
    expect(nocUpd.status, JSON.stringify(nocUpd.body)).toBe(200);

    const nocAccept = await eng2.post(`/api/v1/quality/projects/${p4Id}/handover/noc/review`, {
      decision: 'accepted',
      reviewNotes: 'Original NOC verified',
    });
    expect(nocAccept.status, JSON.stringify(nocAccept.body)).toBe(200);

    const tasksAfterNoc = await pm.get(`/api/v1/execution/projects/${p4Id}/tasks`);
    const z05After = (tasksAfterNoc.body.data.tasks as Array<{ id: string; status: string; progressPercentage: number }>).find(
      (t) => t.id === z05.id,
    )!;
    expect(z05After.status).toBe('completed');
    expect(z05After.progressPercentage).toBe(100);

    const schedAfterNoc = await pm.get(`/api/v1/execution/projects/${p4Id}/payment-milestones`);
    const nocPayRow = (schedAfterNoc.body.data.rows as Array<{ requiredGateType: string | null; billingStatus: string }>).find(
      (r) => r.requiredGateType === 'noc_accepted',
    )!;
    expect(nocPayRow.billingStatus).toBe('ready_for_invoicing');
  });

  it('0060d: blocks editing global pack with 403 GLOBAL_PACK_IMMUTABLE and supports clone, validated update, and delete', async () => {
    const pm = await loginAs(app, pmEmail);
    const listRes = await pm.get('/api/v1/execution/system-packs');
    const packs = listRes.body.data.packs as Array<{
      id: string;
      code: string;
      name: string;
      companyId: string | null;
      tasks: Array<{
        code: string;
        title: string;
        taskType: string;
        defaultRole: string | null;
        durationDays: number;
        orderIndex: number;
        dependsOnTaskCodes: string[];
        requiresPackCodes: string[];
        defaultWeightage: string;
        requiredTestTypes: string[];
        autoHookType: string | null;
        isExternalWait: boolean;
        externalWaitParty: string | null;
      }>;
    }>;
    const globalPump = packs.find((p) => p.code === 'PACK-PUMP' && p.companyId === null)!;
    expect(globalPump).toBeDefined();

    // Editing or deleting global template -> 403 GLOBAL_PACK_IMMUTABLE
    const editGlobal = await pm.put(`/api/v1/execution/system-packs/${globalPump.id}`, {
      name: 'Modified Global',
      tasks: globalPump.tasks.map((t) => ({ ...t, isActive: true })),
    });
    expect(editGlobal.status).toBe(403);
    expect(editGlobal.body.error.code).toBe('GLOBAL_PACK_IMMUTABLE');

    const delGlobal = await pm.del(`/api/v1/execution/system-packs/${globalPump.id}`);
    expect(delGlobal.status).toBe(403);
    expect(delGlobal.body.error.code).toBe('GLOBAL_PACK_IMMUTABLE');

    // Clone global pack into company scope
    const cloneRes = await pm.post(`/api/v1/execution/system-packs/${globalPump.id}/clone`, {
      name: 'Pump Room Company Standard',
    });
    expect(cloneRes.status, JSON.stringify(cloneRes.body)).toBe(201);
    const cloned = cloneRes.body.data.pack as typeof globalPump & { id: string; clonedFromPackId: string };
    expect(cloned.companyId).toBe(companyId);
    expect(cloned.clonedFromPackId).toBe(globalPump.id);

    // Updating clone with invalid weights (!= 100) -> 422 PACK_TASK_WEIGHTS_NOT_100
    const badWeights = await pm.put(`/api/v1/execution/system-packs/${cloned.id}`, {
      name: 'Pump Room Bad Weights',
      tasks: cloned.tasks.map((t) => ({ ...t, defaultWeightage: '10.00', isActive: true })),
    });
    expect(badWeights.status).toBe(422);
    expect(badWeights.body.error.code).toBe('PACK_TASK_WEIGHTS_NOT_100');

    // Updating clone with circular dependency -> 422 PACK_DEPENDENCY_CYCLE
    const cycleTasks = cloned.tasks.map((t) => ({ ...t, isActive: true }));
    cycleTasks[0]!.dependsOnTaskCodes = [cycleTasks[1]!.code];
    cycleTasks[1]!.dependsOnTaskCodes = [cycleTasks[0]!.code];
    const cycleRes = await pm.put(`/api/v1/execution/system-packs/${cloned.id}`, {
      name: 'Pump Room Cycle',
      tasks: cycleTasks,
    });
    expect(cycleRes.status).toBe(422);
    expect(cycleRes.body.error.code).toBe('PACK_DEPENDENCY_CYCLE');

    // Valid update -> 200 & Delete unused company clone -> 200
    const okUpdate = await pm.put(`/api/v1/execution/system-packs/${cloned.id}`, {
      name: 'Pump Room Custom v2',
      tasks: cloned.tasks.map((t) => ({ ...t, isActive: true })),
    });
    expect(okUpdate.status, JSON.stringify(okUpdate.body)).toBe(200);
    expect(okUpdate.body.data.pack.version).toBe(2);

    const delClone = await pm.del(`/api/v1/execution/system-packs/${cloned.id}`);
    expect(delClone.status, JSON.stringify(delClone.body)).toBe(200);
  });

  it('0061e: creates from-scratch system pack via POST /system-packs, enforces validations, and supports Master Directory search/scope/pagination', async () => {
    const pm = await loginAs(app, pmEmail);
    const eng1 = await loginAs(app, eng1Email);

    // 403 when lacking project.template.manage
    const forbiddenCreate = await eng1.post('/api/v1/execution/system-packs', {
      code: 'PACK-FORBIDDEN',
      name: 'Forbidden Pack',
      tasks: [
        {
          code: 'F-01',
          title: 'Task',
          taskType: 'execution',
          durationDays: 2,
          defaultWeightage: '100.00',
        },
      ],
    });
    expect(forbiddenCreate.status).toBe(403);

    // 422 INVALID_PACK_WEIGHT_SUM when weights != 100.00
    const badWeight = await pm.post('/api/v1/execution/system-packs', {
      code: 'PACK-GAS-BAD',
      name: 'Gas Bad Weight',
      tasks: [
        {
          code: 'G-01',
          title: 'Cylinders',
          taskType: 'execution',
          durationDays: 3,
          defaultWeightage: '60.00',
        },
      ],
    });
    expect(badWeight.status).toBe(422);
    expect(badWeight.body.error.code).toBe('INVALID_PACK_WEIGHT_SUM');

    // 422 TASK_DEPENDENCY_CYCLE
    const badCycle = await pm.post('/api/v1/execution/system-packs', {
      code: 'PACK-GAS-CYCLE',
      name: 'Gas Cycle',
      tasks: [
        {
          code: 'GC-01',
          title: 'Step 1',
          taskType: 'execution',
          durationDays: 2,
          defaultWeightage: '50.00',
          dependsOnTaskCodes: ['GC-02'],
        },
        {
          code: 'GC-02',
          title: 'Step 2',
          taskType: 'execution',
          durationDays: 2,
          defaultWeightage: '50.00',
          dependsOnTaskCodes: ['GC-01'],
        },
      ],
    });
    expect(badCycle.status).toBe(422);
    expect(badCycle.body.error.code).toBe('TASK_DEPENDENCY_CYCLE');

    // 422 VALIDATION_ERROR when requiredTestTypes has invalid enum
    const badTestType = await pm.post('/api/v1/execution/system-packs', {
      code: 'PACK-GAS-TEST',
      name: 'Gas Bad Test',
      tasks: [
        {
          code: 'GT-01',
          title: 'Test Gate',
          taskType: 'quality_gate',
          durationDays: 1,
          defaultWeightage: '100.00',
          requiredTestTypes: ['invalid_test_protocol'],
        },
      ],
    });
    expect(badTestType.status).toBe(422);

    // 201 Valid from-scratch creation with dependencies, quality gate test types, and hook
    const createOk = await pm.post('/api/v1/execution/system-packs', {
      code: 'PACK-GAS-SUPPRESSION',
      name: 'Clean Agent FM-200 Suppression',
      description: 'Gas cylinder bank, manifold piping, nozzles & integrity test.',
      isCore: false,
      isActive: true,
      tasks: [
        {
          code: 'GS-01',
          title: 'Cylinder bank & manifold delivery POD',
          taskType: 'procurement',
          defaultRole: 'purchase',
          durationDays: 3,
          orderIndex: 1,
          defaultWeightage: '40.00',
          autoHookType: 'pod_delivery',
        },
        {
          code: 'GS-02',
          title: 'Nozzle & manifold hydro pressure test',
          taskType: 'quality_gate',
          defaultRole: 'site_engineer',
          durationDays: 2,
          orderIndex: 2,
          dependsOnTaskCodes: ['GS-01'],
          defaultWeightage: '60.00',
          requiredTestTypes: ['hydrostatic_pressure'],
        },
      ],
    });
    expect(createOk.status, JSON.stringify(createOk.body)).toBe(201);
    const createdPack = createOk.body.data.pack as {
      id: string;
      code: string;
      clonedFromPackId: string | null;
      version: number;
      tasks: Array<{ code: string; requiredTestTypes: string[]; autoHookType: string | null }>;
    };
    expect(createdPack.code).toBe('PACK-GAS-SUPPRESSION');
    expect(createdPack.clonedFromPackId).toBeNull();
    expect(createdPack.version).toBe(1);
    expect(createdPack.tasks[0]?.autoHookType).toBe('pod_delivery');
    expect(createdPack.tasks[1]?.requiredTestTypes).toEqual(['hydrostatic_pressure']);

    // Verify execution.system_pack_created audit event
    const auditRes = await pool.query<{ action: string }>(
      `select action from audit_events where company_id = $1 and target_id = $2 and action = 'execution.system_pack_created'`,
      [companyId, createdPack.id],
    );
    expect(auditRes.rows.length).toBe(1);

    // 409 PACK_CODE_ALREADY_EXISTS on duplicate code
    const dupCode = await pm.post('/api/v1/execution/system-packs', {
      code: 'PACK-GAS-SUPPRESSION',
      name: 'Duplicate Gas Pack',
      tasks: [
        {
          code: 'GS-99',
          title: 'Step',
          taskType: 'execution',
          durationDays: 1,
          defaultWeightage: '100.00',
        },
      ],
    });
    expect(dupCode.status).toBe(409);
    expect(dupCode.body.error.code).toBe('PACK_CODE_ALREADY_EXISTS');

    // 422 DUPLICATE_TASK_CODE when colliding with active task code in another visible pack
    const dupTaskCode = await pm.post('/api/v1/execution/system-packs', {
      code: 'PACK-GAS-COLLIDE',
      name: 'Colliding Task Pack',
      tasks: [
        {
          code: 'GS-01',
          title: 'Collides with PACK-GAS-SUPPRESSION',
          taskType: 'execution',
          durationDays: 1,
          defaultWeightage: '100.00',
        },
      ],
    });
    expect(dupTaskCode.status).toBe(422);
    expect(dupTaskCode.body.error.code).toBe('DUPLICATE_TASK_CODE');

    // GET directory search + scope=custom + pagination
    const customDir = await pm.get(
      '/api/v1/execution/system-packs?search=FM-200&scope=custom&page=1&pageSize=10',
    );
    expect(customDir.status).toBe(200);
    expect(customDir.body.data.total).toBe(1);
    expect(customDir.body.data.items[0]?.code).toBe('PACK-GAS-SUPPRESSION');

    const globalCoreDir = await pm.get(
      '/api/v1/execution/system-packs?scope=global&coreOnly=true&page=1&pageSize=1',
    );
    expect(globalCoreDir.status).toBe(200);
    expect(globalCoreDir.body.data.items.length).toBe(1);
    expect(globalCoreDir.body.data.total).toBeGreaterThanOrEqual(2);

    // Backward-compatible unpaginated GET still returns { packs } with created pack included
    const plainList = await pm.get('/api/v1/execution/system-packs');
    expect(plainList.status).toBe(200);
    expect(Array.isArray(plainList.body.data.packs)).toBe(true);
    expect(
      (plainList.body.data.packs as Array<{ code: string }>).some(
        (p) => p.code === 'PACK-GAS-SUPPRESSION',
      ),
    ).toBe(true);

    // Cleanup created test pack
    const delCreated = await pm.del(`/api/v1/execution/system-packs/${createdPack.id}`);
    expect(delCreated.status).toBe(200);
  });
});
