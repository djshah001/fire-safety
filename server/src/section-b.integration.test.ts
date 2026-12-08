import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { closeDatabase, pool } from './infrastructure/database/db.js';
import { cleanupTestAuditEvents } from './test-helpers/cleanupAuditEvents.js';
import { hashPassword } from './core/security/password.js';
import { withJobLock } from './infrastructure/jobs/jobLock.js';
import { createWorkerId, processOneOutboxJob } from './infrastructure/jobs/outboxWorker.js';
import { ensureUploadRoot } from './infrastructure/storage/localFileStorage.js';
import { cleanupAbandonedStagingFiles } from './modules/platform/fileCleanup.js';
import {
  collectSupervisorUserIds,
  processApprovalEscalations,
} from './modules/platform/platform.jobs.js';
import { platformRepository } from './modules/platform/platform.repository.js';

describe('Section B — Workers, Escalations, Cleanup & Upload Hardening (PostgreSQL *_test)', () => {
  const app = createApp();
  const createdCompanyIds: string[] = [];
  let tempRoot = '';
  let mailboxRoot = '';

  const testPassword = 'SectionBPassword123!';
  let passwordHash = '';

  async function seedUser(params: {
    companyId: string;
    name: string;
    email: string;
    status?: 'active' | 'disabled';
    isOnLeave?: boolean;
    leaveStartDate?: string | null;
    leaveEndDate?: string | null;
    coveringEmployeeId?: string | null;
  }) {
    const id = randomUUID();
    const disabledAt = params.status === 'disabled' ? new Date() : null;
    await pool.query(
      `insert into users (
         id, company_id, name, email, email_normalized, password_hash,
         status, must_change_password, disabled_at, is_on_leave, leave_start_date, leave_end_date, covering_employee_id
       ) values ($1, $2, $3, $4, $5, $6, $7, false, $8, $9, $10, $11, $12)`,
      [
        id,
        params.companyId,
        params.name,
        params.email,
        params.email.toLowerCase(),
        passwordHash,
        params.status ?? 'active',
        disabledAt,
        params.isOnLeave ?? false,
        params.leaveStartDate ?? null,
        params.leaveEndDate ?? null,
        params.coveringEmployeeId ?? null,
      ],
    );
    return id;
  }

  async function seedRoleWithPermissions(
    companyId: string,
    code: string,
    name: string,
    perms: string[],
    isActive = true,
  ) {
    const roleId = randomUUID();
    await pool.query(
      `insert into roles (id, company_id, code, name, is_system, is_active)
       values ($1, $2, $3, $4, true, $5)`,
      [roleId, companyId, code, name, isActive],
    );
    for (const perm of perms) {
      await pool.query(
        `insert into permissions (code, description) values ($1, $2) on conflict (code) do nothing`,
        [perm, perm],
      );
      await pool.query(
        `insert into role_permissions (role_id, permission_code) values ($1, $2) on conflict do nothing`,
        [roleId, perm],
      );
    }
    return roleId;
  }

  async function assignRole(params: {
    companyId: string;
    userId: string;
    roleId: string;
    branchId?: string | null;
    validFrom?: Date;
    validUntil?: Date | null;
  }) {
    await pool.query(
      `insert into user_role_assignments (id, company_id, user_id, role_id, branch_id, valid_from, valid_until)
       values ($1, $2, $3, $4, $5, $6, $7)`,
      [
        randomUUID(),
        params.companyId,
        params.userId,
        params.roleId,
        params.branchId ?? null,
        params.validFrom ?? new Date('2025-01-01T00:00:00Z'),
        params.validUntil ?? null,
      ],
    );
  }

  async function cleanupCompany(companyId: string) {
    await cleanupTestAuditEvents(pool, companyId);
    const statements = [
      `delete from notification_deliveries where company_id = $1`,
      `delete from notifications where company_id = $1`,
      `delete from outbox_jobs where company_id = $1`,
      `delete from approval_escalation_logs where company_id = $1`,
      `delete from quotation_revision_contributors where company_id = $1`,
      `delete from quotation_revisions where company_id = $1`,
      `delete from quotations where company_id = $1`,
      `delete from boq_revisions where company_id = $1`,
      `delete from design_package_revisions where company_id = $1`,
      `delete from design_jobs where company_id = $1`,
      `delete from opportunities where company_id = $1`,
      `delete from leads where company_id = $1`,
      `delete from customer_contacts where company_id = $1`,
      `delete from customers where company_id = $1`,
      `delete from market_sectors where company_id = $1`,
      `delete from lead_purposes where company_id = $1`,
      `delete from service_categories where company_id = $1`,
      `delete from company_commercial_settings where company_id = $1`,
      `delete from user_role_assignments where company_id = $1`,
      `delete from role_permissions where role_id in (select id from roles where company_id = $1)`,
      `delete from roles where company_id = $1`,
      `delete from branches where company_id = $1`,
      `delete from users where company_id = $1`,
      `delete from companies where id = $1`,
    ];
    for (const sql of statements) {
      await pool.query(sql, [companyId]);
    }
  }

  beforeAll(async () => {
    await ensureUploadRoot();
    passwordHash = await hashPassword(testPassword);
    tempRoot = await mkdtemp(path.join(os.tmpdir(), 'secb-sweep-'));
    mailboxRoot = await mkdtemp(path.join(os.tmpdir(), 'secb-mail-'));
  });

  afterAll(async () => {
    for (const companyId of createdCompanyIds) {
      await cleanupCompany(companyId);
    }
    if (tempRoot) await rm(tempRoot, { recursive: true, force: true });
    if (mailboxRoot) await rm(mailboxRoot, { recursive: true, force: true });
    await closeDatabase();
  });

  it('enforces supervisor eligibility (leave, branch scope, expiry, daily no-supervisor alert) and routes 1d/2d cycles atomically without PII', async () => {
    const companyA = randomUUID();
    createdCompanyIds.push(companyA);

    await pool.query(
      `insert into companies (id, name) values ($1, $2)`,
      [companyA, 'Section B Escalation Test Co'],
    );
    const branchId = randomUUID();
    await pool.query(
      `insert into branches (id, company_id, code, name) values ($1, $2, 'HQ', 'Main Branch')`,
      [branchId, companyA],
    );

    const mgmtRoleId = await seedRoleWithPermissions(companyA, 'management', 'Management', [
      'system.access.all',
    ]);
    const adminRoleId = await seedRoleWithPermissions(companyA, 'system_admin', 'System Admin', [
      'system.access.all',
    ]);
    const quoteApprRoleId = await seedRoleWithPermissions(companyA, 'quote_approver', 'Quote Approver', [
      'engineering.quotation.approve',
    ]);
    const designRoleId = await seedRoleWithPermissions(companyA, 'designer', 'Designer', [
      'engineering.design.write',
      'engineering.design.review',
    ]);

    const now = new Date('2026-12-01T06:00:00.000Z'); // Tue 11:30 IST (strictly <= DB now())
    const todayIst = '2026-12-01';

    // Branch-only manager MUST NOT qualify as a company-wide supervisor
    const branchMgmtUserId = await seedUser({
      companyId: companyA,
      name: 'Branch Manager',
      email: `secb-branch-${companyA.slice(0, 6)}@example.test`,
    });
    await assignRole({ companyId: companyA, userId: branchMgmtUserId, roleId: mgmtRoleId, branchId });

    // On-leave default supervisor MUST NOT qualify while leave covers today
    const onLeaveSupervisorId = await seedUser({
      companyId: companyA,
      name: 'On Leave Supervisor',
      email: `secb-leave-sup-${companyA.slice(0, 6)}@example.test`,
      isOnLeave: true,
      leaveStartDate: '2026-11-30',
      leaveEndDate: '2026-12-03',
    });
    await assignRole({ companyId: companyA, userId: onLeaveSupervisorId, roleId: mgmtRoleId });

    // Expired admin role assignment MUST NOT qualify
    const expiredAdminId = await seedUser({
      companyId: companyA,
      name: 'Expired Admin',
      email: `secb-exp-adm-${companyA.slice(0, 6)}@example.test`,
    });
    await assignRole({
      companyId: companyA,
      userId: expiredAdminId,
      roleId: adminRoleId,
      validFrom: new Date('2025-01-01T00:00:00Z'),
      validUntil: new Date('2026-01-01T00:00:00Z'),
    });

    await pool.query(
      `insert into company_commercial_settings (id, company_id, legal_name, trade_name, default_supervisor_user_id)
       values ($1, $2, 'Sec B Co', 'Sec B', $3)`,
      [randomUUID(), companyA, onLeaveSupervisorId],
    );

    // 1. Check collectSupervisorUserIds returns 0 valid supervisors while all are ineligible
    const emptySups = await collectSupervisorUserIds(companyA, now);
    expect(emptySups).toEqual([]);

    // Now seed design head (on leave with covering employee), submitter, 2 quotation approvers (1 contributor), and an aged design job + quotation
    const coverDhId = await seedUser({
      companyId: companyA,
      name: 'Covering Design Head',
      email: `secb-coverdh-${companyA.slice(0, 6)}@example.test`,
    });
    await assignRole({ companyId: companyA, userId: coverDhId, roleId: designRoleId });

    const dhOnLeaveId = await seedUser({
      companyId: companyA,
      name: 'DH On Leave',
      email: `secb-dhlv-${companyA.slice(0, 6)}@example.test`,
      isOnLeave: true,
      leaveStartDate: todayIst,
      leaveEndDate: '2026-12-03',
      coveringEmployeeId: coverDhId,
    });
    await assignRole({ companyId: companyA, userId: dhOnLeaveId, roleId: designRoleId });

    const submitterId = await seedUser({
      companyId: companyA,
      name: 'Submitter Engineer',
      email: `secb-sub-${companyA.slice(0, 6)}@example.test`,
    });
    await assignRole({ companyId: companyA, userId: submitterId, roleId: designRoleId });

    const qContributorApproverId = await seedUser({
      companyId: companyA,
      name: 'Contributor Approver',
      email: `secb-qcontrib-${companyA.slice(0, 6)}@example.test`,
    });
    await assignRole({ companyId: companyA, userId: qContributorApproverId, roleId: quoteApprRoleId });

    const qEligibleApproverId = await seedUser({
      companyId: companyA,
      name: 'Eligible Quote Approver',
      email: `secb-qappr-${companyA.slice(0, 6)}@example.test`,
    });
    await assignRole({ companyId: companyA, userId: qEligibleApproverId, roleId: quoteApprRoleId });

    // Seed Customer -> Contact -> Lead -> Opportunity -> Design Job -> Design Revision (1d) + BOQ + Quotation Revision (2d)
    const custId = randomUUID();
    await pool.query(
      `insert into customers (id, company_id, code, display_name, display_name_normalized, created_by_user_id)
       values ($1, $2, 'CUST-SECRET-99', 'Confidential VIP Customer Pvt Ltd', 'confidential vip customer pvt ltd', $3)`,
      [custId, companyA, submitterId],
    );
    const contactId = randomUUID();
    await pool.query(
      `insert into customer_contacts (id, company_id, customer_id, name, phone, phone_normalized, is_primary, created_by_user_id)
       values ($1, $2, $3, 'Primary Contact', '9876543210', '9876543210', true, $4)`,
      [contactId, companyA, custId, submitterId],
    );
    const catId = randomUUID();
    await pool.query(
      `insert into service_categories (id, company_id, code, name, name_normalized, status, created_by_user_id)
       values ($1, $2, 'HYD', 'Hydrant', 'hydrant', 'active', $3)`,
      [catId, companyA, submitterId],
    );
    const purpId = randomUUID();
    await pool.query(
      `insert into lead_purposes (id, company_id, code, name, name_normalized, status, created_by_user_id)
       values ($1, $2, 'NEW', 'New', 'new', 'active', $3)`,
      [purpId, companyA, submitterId],
    );
    const secId = randomUUID();
    await pool.query(
      `insert into market_sectors (id, company_id, code, name, name_normalized, status, created_by_user_id)
       values ($1, $2, 'COM', 'Commercial', 'commercial', 'active', $3)`,
      [secId, companyA, submitterId],
    );
    const leadId = randomUUID();
    await pool.query(
      `insert into leads (id, company_id, lead_number, customer_id, inquiry_name, contact_name, source, service_category_id, purpose_id, sector_id, stage, owner_user_id, phone_normalized, created_by_user_id)
       values ($1, $2, 'FS-LD-SECB', $3, 'Confidential VIP Project Inquiry', 'Primary Contact', 'direct', $4, $5, $6, 'design_authorized', $7, '9876543210', $7)`,
      [leadId, companyA, custId, catId, purpId, secId, submitterId],
    );
    const oppId = randomUUID();
    await pool.query(
      `insert into opportunities (id, company_id, lead_id, customer_id, primary_contact_id, title, created_by_user_id)
       values ($1, $2, $3, $4, $5, 'Confidential VIP Opportunity', $6)`,
      [oppId, companyA, leadId, custId, contactId, submitterId],
    );
    const jobId = randomUUID();
    const assignedAt = new Date(now.getTime() - 72 * 3600 * 1000);
    const dueAt = new Date(assignedAt.getTime() + 48 * 3600 * 1000);
    await pool.query(
      `insert into design_jobs (id, company_id, lead_id, opportunity_id, title, designer_user_id, designer_assigned_at, design_due_at, design_head_user_id, authorization_notes, authorized_by_user_id, status)
       values ($1, $2, $3, $4, 'Sensitive Design Title INR 50L', $5, $6, $7, $8, 'Standard CAD scope', $8, 'under_review')`,
      [jobId, companyA, leadId, oppId, submitterId, assignedAt, dueAt, dhOnLeaveId],
    );

    const designRevId = randomUUID();
    const designSubAt = new Date(now.getTime() - 26 * 3600 * 1000); // 1 business day old
    await pool.query(
      `insert into design_package_revisions (id, company_id, design_job_id, revision_number, title, change_summary, status, created_by_user_id, submitted_by_user_id, submitted_at)
       values ($1, $2, $3, 1, 'Confidential Margin 42%', 'Initial CAD', 'submitted', $4, $4, $5)`,
      [designRevId, companyA, jobId, submitterId, designSubAt],
    );

    const boqRevId = randomUUID();
    await pool.query(
      `insert into boq_revisions (id, company_id, design_job_id, design_revision_id, revision_number, title, change_summary, status, created_by_user_id, submitted_by_user_id, submitted_at)
       values ($1, $2, $3, $4, 1, 'BOQ Rev 1', 'Approved BOQ', 'approved', $5, $5, $6)`,
      [boqRevId, companyA, jobId, designRevId, submitterId, designSubAt],
    );

    const quoteId = randomUUID();
    await pool.query(
      `insert into quotations (id, company_id, design_job_id, opportunity_id, quotation_number, created_by_user_id)
       values ($1, $2, $3, $4, 'QTN-2026-0099', $5)`,
      [quoteId, companyA, jobId, oppId, submitterId],
    );
    const quoteRev1Id = randomUUID();
    const quoteSubAtCycle1 = new Date(now.getTime() - 52 * 3600 * 1000); // 2 business days old
    await pool.query(
      `insert into quotation_revisions (
         id, company_id, quotation_id, boq_revision_id, revision_number, title, customer_name_snapshot,
         exclusions, delivery_terms, payment_terms, status, subtotal, grand_total, created_by_user_id, submitted_by_user_id, submitted_at
       ) values ($1, $2, $3, $4, 1, 'VIP Secret 50L Offer', 'Confidential VIP Customer Pvt Ltd', 'None', '14 days', '100% advance', 'submitted', 999999.00, 1179998.82, $5, $5, $6)`,
      [quoteRev1Id, companyA, quoteId, boqRevId, submitterId, quoteSubAtCycle1],
    );
    await pool.query(
      `insert into quotation_revision_contributors (quotation_revision_id, user_id, company_id)
       values ($1, $2, $3)`,
      [quoteRev1Id, qContributorApproverId, companyA],
    );

    // Run 1 without valid supervisor -> must emit no-supervisor audit event & still send 1d reminders
    await processApprovalEscalations(now);
    const noSupAudit = await pool.query(
      `select action from audit_events where company_id = $1 and action = 'platform.escalation.no_valid_supervisor'`,
      [companyA],
    );
    expect(noSupAudit.rows).toHaveLength(1);

    // Check Day-1 reminder went to coverDhId (for design_package) and qEligibleApproverId (for quotation) — NEVER qContributorApproverId or dhOnLeaveId or submitterId
    const day1Notifs = await pool.query<{
      recipient_user_id: string;
      type: string;
      title: string;
      message: string;
    }>(
      `select recipient_user_id, type, title, message from notifications where company_id = $1 and type = 'platform.approval_reminder'`,
      [companyA],
    );
    const reminderRecipients = day1Notifs.rows.map((r) => r.recipient_user_id).sort();
    expect(reminderRecipients).toEqual([coverDhId, qEligibleApproverId].sort());
    for (const row of day1Notifs.rows) {
      expect(row.title).not.toContain('Confidential');
      expect(row.message).not.toContain('999999');
      expect(row.message).not.toContain('50L');
    }

    // Now promote a valid company-scoped management supervisor (not on leave)
    const validSupervisorId = await seedUser({
      companyId: companyA,
      name: 'Valid Supervisor',
      email: `secb-validsup-${companyA.slice(0, 6)}@example.test`,
    });
    await assignRole({ companyId: companyA, userId: validSupervisorId, roleId: mgmtRoleId });

    const sups = await collectSupervisorUserIds(companyA, now);
    expect(sups).toEqual([validSupervisorId]);

    // Run again -> should escalate the 2-day quotation to validSupervisorId in ONE PII-free digest & NOT resend 1-day reminders
    const run2 = await processApprovalEscalations(now);
    expect(run2.remindersSent).toBe(0);
    expect(run2.escalationsSent).toBe(1);

    const escNotifs = await pool.query<{
      recipient_user_id: string;
      title: string;
      message: string;
    }>(
      `select recipient_user_id, title, message from notifications where company_id = $1 and type = 'platform.approval_escalation'`,
      [companyA],
    );
    expect(escNotifs.rows).toHaveLength(1);
    expect(escNotifs.rows[0]!.recipient_user_id).toBe(validSupervisorId);
    expect(escNotifs.rows[0]!.title).toContain('QTN-2026-0099');
    expect(escNotifs.rows[0]!.message).not.toContain('1179998');
    expect(escNotifs.rows[0]!.message).not.toContain('Confidential');

    // Outbox job for digest email processes cleanly under local-file delivery
    const processed = await processOneOutboxJob(pool, createWorkerId(), {
      mailDeliveryMode: 'local-file',
      localMailboxRoot: mailboxRoot,
    });
    expect(processed).toBe(true);

    // Run a 3rd time at same cycle -> 0 duplicate sends
    const run3 = await processApprovalEscalations(now);
    expect(run3).toEqual({ remindersSent: 0, escalationsSent: 0 });

    // Resubmission (new submitted_at cycle_key) triggers a fresh reminder cycle without collision
    const cycle2SubmittedAt = new Date('2026-12-02T06:00:00.000Z'); // Wed
    const cycle2EvalTime = new Date('2026-12-03T07:00:00.000Z'); // Thu (>25h)
    await pool.query(`update quotation_revisions set submitted_at = $1 where id = $2`, [
      cycle2SubmittedAt,
      quoteRev1Id,
    ]);
    const run4 = await processApprovalEscalations(cycle2EvalTime);
    expect(run4.remindersSent).toBeGreaterThanOrEqual(1);
    const cycleLogs = await pool.query(
      `select cycle_key from approval_escalation_logs where company_id = $1 and entity_id = $2`,
      [companyA, quoteRev1Id],
    );
    expect(cycleLogs.rows.length).toBe(2);
  });

  it('enforces single-runner Postgres advisory lock across concurrent callers', async () => {
    let releaseFirst!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const firstPromise = withJobLock(pool, 'section-b-lock-test', async () => {
      await gate;
      return 'winner';
    });

    // Give the first caller a moment to acquire pg_try_advisory_lock
    await new Promise((r) => setTimeout(r, 80));
    const secondOutcome = await withJobLock(pool, 'section-b-lock-test', async () => 'loser');
    expect(secondOutcome).toEqual({ ran: false });

    releaseFirst();
    expect(await firstPromise).toEqual({ ran: true, value: 'winner' });
  });

  it('runs registry-guarded cleanup in dry_run, brake, and quarantine modes without touching exports or referenced files', async () => {
    const oldTime = new Date(Date.now() - 10 * 24 * 3600 * 1000);
    const stagingOldTime = new Date(Date.now() - 30 * 3600 * 1000);

    // Ensure referenced + fresh files exist and recent ctime protects against premature quarantine at "currentNow"
    const stagedOldFile = path.join(tempRoot, '.staging', 'aaaaaaaa-1111-4111-8111-111111111111.pdf');
    const exportKeep = path.join(tempRoot, 'exports', 'cccccccc-3333-4333-8333-333333333333.xlsx');
    const orphanFile = path.join(tempRoot, 'dddddddd-4444-4444-8444-444444444444.pdf');

    await mkdir(path.dirname(stagedOldFile), { recursive: true });
    await mkdir(path.dirname(exportKeep), { recursive: true });
    await writeFile(stagedOldFile, '%PDF-1.4 old staged');
    await writeFile(exportKeep, 'export artifact');
    await writeFile(orphanFile, '%PDF-1.4 unreferenced orphan');

    await utimes(stagedOldFile, stagingOldTime, stagingOldTime);
    await utimes(exportKeep, oldTime, oldTime);
    await utimes(orphanFile, oldTime, oldTime);

    // 0. Fresh ctime (even with 10-day-old mtime) must NOT be quarantined at current time
    const freshCtimeRes = await cleanupAbandonedStagingFiles(7, {
      uploadRoot: tempRoot,
      mode: 'quarantine',
      nestedMode: 'quarantine',
      now: new Date(),
    });
    expect(freshCtimeRes.deletedFiles).toBe(0);
    expect(freshCtimeRes.purgedStagingFiles).toBe(0);
    expect((await stat(orphanFile)).isFile()).toBe(true);

    // Simulate 10 days elapsing so both mtime and ctime exceed 24h (staging) and 7d (orphan) thresholds
    const tenDaysLater = new Date(Date.now() + 10 * 24 * 3600 * 1000);
    // Create a brand new .tmp file AFTER advancing baseline? No, simulate a fresh .tmp created 1h ago relative to tenDaysLater by testing fresh at t0 above,
    // and now verify dry_run + quarantine + brake at tenDaysLater:
    const dryRes = await cleanupAbandonedStagingFiles(7, {
      uploadRoot: tempRoot,
      mode: 'dry_run',
      nestedMode: 'dry_run',
      now: tenDaysLater,
    });
    expect(dryRes.deletedFiles).toBe(0);
    expect(dryRes.dryRunCandidates).toBeGreaterThanOrEqual(2);
    expect((await stat(orphanFile)).isFile()).toBe(true);
    expect((await stat(stagedOldFile)).isFile()).toBe(true);

    // 2. Quarantine moves 7d unreferenced orphan to .trash and deletes >24h staged file while keeping exports
    const qRes = await cleanupAbandonedStagingFiles(7, {
      uploadRoot: tempRoot,
      mode: 'quarantine',
      nestedMode: 'quarantine',
      now: tenDaysLater,
    });
    expect(qRes.purgedStagingFiles).toBe(1);
    expect(qRes.deletedFiles).toBe(1);
    await expect(stat(orphanFile)).rejects.toThrow();
    await expect(stat(stagedOldFile)).rejects.toThrow();
    expect((await stat(exportKeep)).isFile()).toBe(true);

    const todayTrashDir = path.join(tempRoot, '.trash', tenDaysLater.toISOString().slice(0, 10));
    expect(await readdir(todayTrashDir)).toContain('dddddddd-4444-4444-8444-444444444444.pdf');

    // 3. Brake triggers when >50 candidates appear (safety net against wrong registry / backup restore)
    for (let i = 0; i < 55; i++) {
      const f = path.join(tempRoot, `${String(i).padStart(8, '0')}-0000-4000-8000-000000000000.pdf`);
      await writeFile(f, '%PDF-1.4 bulk');
      await utimes(f, oldTime, oldTime);
    }
    const brakeRes = await cleanupAbandonedStagingFiles(7, {
      uploadRoot: tempRoot,
      mode: 'quarantine',
      nestedMode: 'quarantine',
      now: tenDaysLater,
    });
    expect(brakeRes.brakeTriggered).toBe(true);
    expect(brakeRes.deletedFiles).toBe(0);
  });

  it('rejects invalid/nonexistent public onboarding tokens before reading upload bodies', async () => {
    const badSyntax = await request(app)
      .post('/api/v1/vendor-onboarding/not-a-valid-token/documents')
      .attach('file', Buffer.from('%PDF-1.4\ntest'), {
        filename: 'gst.pdf',
        contentType: 'application/pdf',
      });
    expect(badSyntax.status).toBe(400);
    expect(badSyntax.body.error.code).toBe('INVALID_PUBLIC_TOKEN');

    const missingToken = await request(app)
      .post(`/api/v1/vendor-onboarding/${'a'.repeat(40)}/documents`)
      .attach('file', Buffer.from('%PDF-1.4\ntest'), {
        filename: 'gst.pdf',
        contentType: 'application/pdf',
      });
    expect(missingToken.status).toBe(404);
  });

  it('pauses escalation dispatches on active company holidays and excludes holidays from escalation aging', async () => {
    const companyHol = randomUUID();
    createdCompanyIds.push(companyHol);
    await pool.query(
      `insert into companies (id, name) values ($1, $2)`,
      [companyHol, 'SecB Holiday Escalation Co'],
    );
    await pool.query(
      `insert into branches (id, company_id, code, name) values ($1, $2, 'HOL-HQ', 'Holiday HQ')`,
      [randomUUID(), companyHol],
    );

    const designRoleId = await seedRoleWithPermissions(companyHol, 'designer', 'Designer', [
      'engineering.design.write',
      'engineering.design.review',
    ]);
    const mgmtRoleId = await seedRoleWithPermissions(companyHol, 'management', 'Management', [
      'system.access.all',
    ]);

    const submitterId = await seedUser({
      companyId: companyHol,
      name: 'Holiday Submitter',
      email: `secb-hsub-${companyHol.slice(0, 6)}@example.test`,
    });
    await assignRole({ companyId: companyHol, userId: submitterId, roleId: designRoleId });

    const reviewerId = await seedUser({
      companyId: companyHol,
      name: 'Holiday Reviewer',
      email: `secb-hrev-${companyHol.slice(0, 6)}@example.test`,
    });
    await assignRole({ companyId: companyHol, userId: reviewerId, roleId: designRoleId });

    const supervisorId = await seedUser({
      companyId: companyHol,
      name: 'Holiday Supervisor',
      email: `secb-hsup-${companyHol.slice(0, 6)}@example.test`,
    });
    await assignRole({ companyId: companyHol, userId: supervisorId, roleId: mgmtRoleId });

    const custId = randomUUID();
    await pool.query(
      `insert into customers (id, company_id, code, display_name, display_name_normalized, created_by_user_id)
       values ($1, $2, 'CUST-HOL-1', 'Holiday Test Customer', 'holiday test customer', $3)`,
      [custId, companyHol, submitterId],
    );
    const contactId = randomUUID();
    await pool.query(
      `insert into customer_contacts (id, company_id, customer_id, name, phone, phone_normalized, is_primary, created_by_user_id)
       values ($1, $2, $3, 'Contact', '9876543211', '9876543211', true, $4)`,
      [contactId, companyHol, custId, submitterId],
    );
    const catId = randomUUID();
    await pool.query(
      `insert into service_categories (id, company_id, code, name, name_normalized, status, created_by_user_id)
       values ($1, $2, 'SPR', 'Sprinkler', 'sprinkler', 'active', $3)`,
      [catId, companyHol, submitterId],
    );
    const purpId = randomUUID();
    await pool.query(
      `insert into lead_purposes (id, company_id, code, name, name_normalized, status, created_by_user_id)
       values ($1, $2, 'NEW', 'New', 'new', 'active', $3)`,
      [purpId, companyHol, submitterId],
    );
    const secId = randomUUID();
    await pool.query(
      `insert into market_sectors (id, company_id, code, name, name_normalized, status, created_by_user_id)
       values ($1, $2, 'IND', 'Industrial', 'industrial', 'active', $3)`,
      [secId, companyHol, submitterId],
    );
    const leadId = randomUUID();
    await pool.query(
      `insert into leads (id, company_id, lead_number, customer_id, inquiry_name, contact_name, source, service_category_id, purpose_id, sector_id, stage, owner_user_id, phone_normalized, created_by_user_id)
       values ($1, $2, 'FS-LD-HOL', $3, 'Holiday Inquiry', 'Contact', 'direct', $4, $5, $6, 'design_authorized', $7, '9876543211', $7)`,
      [leadId, companyHol, custId, catId, purpId, secId, submitterId],
    );
    const oppId = randomUUID();
    await pool.query(
      `insert into opportunities (id, company_id, lead_id, customer_id, primary_contact_id, title, created_by_user_id)
       values ($1, $2, $3, $4, $5, 'Holiday Opportunity', $6)`,
      [oppId, companyHol, leadId, custId, contactId, submitterId],
    );
    const jobId = randomUUID();
    const submittedMon = new Date('2027-01-25T04:30:00.000Z'); // Mon 10:00 IST
    const dueAt = new Date(submittedMon.getTime() + 48 * 3600 * 1000);
    await pool.query(
      `insert into design_jobs (id, company_id, lead_id, opportunity_id, title, designer_user_id, designer_assigned_at, design_due_at, design_head_user_id, authorization_notes, authorized_by_user_id, status)
       values ($1, $2, $3, $4, 'Holiday CAD Job', $5, $6, $7, $8, 'Scope', $8, 'under_review')`,
      [jobId, companyHol, leadId, oppId, submitterId, submittedMon, dueAt, reviewerId],
    );
    const revId = randomUUID();
    await pool.query(
      `insert into design_package_revisions (id, company_id, design_job_id, revision_number, title, change_summary, status, created_by_user_id, submitted_by_user_id, submitted_at)
       values ($1, $2, $3, 1, 'Holiday CAD Rev 1', 'Initial', 'submitted', $4, $4, $5)`,
      [revId, companyHol, jobId, submitterId, submittedMon],
    );

    // Seed active company holiday on Tue 2027-01-26 (Republic Day)
    await pool.query(
      `insert into company_holidays (id, company_id, holiday_date, name, holiday_type, is_active)
       values ($1, $2, '2027-01-26', 'Republic Day', 'national', true)`,
      [randomUUID(), companyHol],
    );

    // 1. Running worker ON the holiday dispatches 0 reminders and 0 escalations for this company
    const onHolidayNow = new Date('2027-01-26T05:30:00.000Z'); // Tue 11:00 IST
    await processApprovalEscalations(onHolidayNow);
    const [holidayNotifs, holidayLogs] = await Promise.all([
      pool.query(`select id from notifications where company_id = $1`, [companyHol]),
      pool.query(`select id from approval_escalation_logs where company_id = $1`, [companyHol]),
    ]);
    expect(holidayNotifs.rows).toHaveLength(0);
    expect(holidayLogs.rows).toHaveLength(0);

    // 2. Running on Wed 2027-01-27 11:00 IST: calendar delta is 2d, but business-day age excludes 2027-01-26 => age = 1 business day!
    // Must send Day-1 reminder to reviewerId and NOT escalate to supervisorId yet.
    const nextWorkingDayNow = new Date('2027-01-27T05:30:00.000Z'); // Wed 11:00 IST
    await processApprovalEscalations(nextWorkingDayNow);

    const [companyNotifs, companyLogs] = await Promise.all([
      pool.query<{ type: string; recipient_user_id: string }>(
        `select type, recipient_user_id from notifications where company_id = $1`,
        [companyHol],
      ),
      pool.query<{ reminder_sent_at: Date | null; escalated_at: Date | null }>(
        `select reminder_sent_at, escalated_at from approval_escalation_logs where company_id = $1`,
        [companyHol],
      ),
    ]);
    expect(companyNotifs.rows).toEqual([
      { type: 'platform.approval_reminder', recipient_user_id: reviewerId },
    ]);
    expect(companyLogs.rows).toHaveLength(1);
    expect(companyLogs.rows[0]?.reminder_sent_at).not.toBeNull();
    expect(companyLogs.rows[0]?.escalated_at).toBeNull();

    // 3. Unified Approvals Inbox also excludes the active holiday from ageBusinessDays (1 vs 2 once deactivated)
    const inboxCtx = {
      companyId: companyHol,
      userId: reviewerId,
      isAdmin: false,
      permissions: new Set(['engineering.design.review']),
    };
    const inboxWithHoliday = await platformRepository.listPendingApprovals(
      inboxCtx,
      'engineering',
      20,
      nextWorkingDayNow,
    );
    expect(inboxWithHoliday.items.find((i) => i.id === revId)?.ageBusinessDays).toBe(1);

    await pool.query(
      `update company_holidays set is_active = false where company_id = $1 and holiday_date = '2027-01-26'`,
      [companyHol],
    );
    const inboxWithoutHoliday = await platformRepository.listPendingApprovals(
      inboxCtx,
      'engineering',
      20,
      nextWorkingDayNow,
    );
    expect(inboxWithoutHoliday.items.find((i) => i.id === revId)?.ageBusinessDays).toBe(2);
  });
});
