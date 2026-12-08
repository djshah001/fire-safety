import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { envSchema } from './config/env.js';
import {
  assertSchemaUpToDate,
  computeMigrationHashVariants,
  getSchemaVersionStatus,
  readDrizzleJournal,
} from './infrastructure/database/schemaVersion.js';
import { handleOutboxJob } from './infrastructure/jobs/outboxWorker.js';
import { computeDualApprovalPayloadHash } from './modules/platform/dualApproval.service.js';
import {
  buildOverrideReportCsv,
  getCompletedIstMonthWindow,
  parseIstMonthWindow,
} from './modules/platform/overrideReport.js';

describe('Admin compensating controls & schema-version guard (unit)', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) await rm(dir, { recursive: true, force: true });
    }
  });

  it('computes canonical dual-approval payload hashes regardless of key insertion order', () => {
    const a = computeDualApprovalPayloadHash({
      expectedVersion: 1,
      nested: { b: 2, a: 'hello' },
      items: [1, 2, 3],
    });
    const b = computeDualApprovalPayloadHash({
      items: [1, 2, 3],
      nested: { a: 'hello', b: 2 },
      expectedVersion: 1,
    });
    const c = computeDualApprovalPayloadHash({
      expectedVersion: 2,
      nested: { a: 'hello', b: 2 },
      items: [1, 2, 3],
    });

    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a).toMatch(/^[a-f0-9]{64}$/);
  });

  it('calculates prior IST calendar month boundaries accurately including Jan -> Dec wrap', () => {
    const janWindow = getCompletedIstMonthWindow(new Date('2026-01-15T10:00:00.000Z'));
    expect(janWindow.month).toBe('2025-12');
    expect(janWindow.start.toISOString()).toBe('2025-11-30T18:30:00.000Z');
    expect(janWindow.endExclusive.toISOString()).toBe('2025-12-31T18:30:00.000Z');

    const explicit = parseIstMonthWindow('2026-11');
    expect(explicit.month).toBe('2026-11');
    expect(explicit.start.toISOString()).toBe('2026-10-31T18:30:00.000Z');
    expect(explicit.endExclusive.toISOString()).toBe('2026-11-30T18:30:00.000Z');
  });

  it('neutralizes formula injection prefixes in exported CSV override reports', () => {
    const csv = buildOverrideReportCsv({
      companyId: '00000000-0000-4000-8000-000000000001',
      month: '2026-11',
      windowStartIso: '2026-10-31T18:30:00.000Z',
      windowEndExclusiveIso: '2026-11-30T18:30:00.000Z',
      totalOverrides: 1,
      byActor: [],
      byAction: [],
      rows: [
        {
          id: 'ev-1',
          occurredAt: '2026-11-15T12:00:00.000Z',
          istTimestamp: '15/11/2026, 17:30:00',
          actorUserId: 'u-1',
          actorName: '=CMD|calc',
          actorEmail: 'admin@example.test',
          action: '+DANGEROUS',
          targetType: 'purchase_order_revision',
          targetId: 'rev-1',
          reason: '@SUM(A1:A2)',
          requestId: '-req-1',
          metadata: {},
        },
      ],
    });

    expect(csv).toContain("'=CMD|calc");
    expect(csv).toContain("'+DANGEROUS");
    expect(csv).toContain("'@SUM(A1:A2)");
    expect(csv).toContain("'-req-1");
  });

  it('delivers platform.admin_override_alert and platform.monthly_override_report outbox emails in local-file mode', async () => {
    const mailboxRoot = await mkdtemp(path.join(os.tmpdir(), 'fs-sec-mail-'));
    tempDirs.push(mailboxRoot);

    await handleOutboxJob(
      {
        id: 'job-override-1',
        companyId: '00000000-0000-4000-8000-000000000001',
        type: 'platform.admin_override_alert',
        payloadVersion: 1,
        attempts: 1,
        maxAttempts: 5,
        payload: {
          companyId: '00000000-0000-4000-8000-000000000001',
          auditEventId: '00000000-0000-4000-8000-000000000002',
          actorUserId: '00000000-0000-4000-8000-000000000003',
          actorName: 'Admin One',
          action: 'procurement.purchase_order_revision_approved',
          targetType: 'purchase_order_revision',
          targetId: '00000000-0000-4000-8000-000000000004',
          requestId: 'req-alert-1',
          occurredAt: '2026-12-06T12:00:00.000Z',
          recipients: ['director@example.test'],
        },
      },
      { mailDeliveryMode: 'local-file', localMailboxRoot: mailboxRoot },
    );

    await handleOutboxJob(
      {
        id: 'job-report-1',
        companyId: '00000000-0000-4000-8000-000000000001',
        type: 'platform.monthly_override_report',
        payloadVersion: 1,
        attempts: 1,
        maxAttempts: 5,
        payload: {
          companyId: '00000000-0000-4000-8000-000000000001',
          companyName: 'Fire Relief Test',
          month: '2026-11',
          totalOverrides: 0,
          byActor: [],
          byAction: [],
          recipients: ['director@example.test'],
        },
      },
      { mailDeliveryMode: 'local-file', localMailboxRoot: mailboxRoot },
    );

    const files = await readdir(mailboxRoot);
    expect(files.length).toBe(2);
    const contents = await Promise.all(files.map((f) => readFile(path.join(mailboxRoot, f), 'utf8')));
    expect(contents.some((c) => c.includes('Administrator override'))).toBe(true);
    expect(contents.some((c) => c.includes('Monthly Administrator Override Report (2026-11)'))).toBe(true);
    expect(contents.some((c) => c.includes('Total Overrides: 0'))).toBe(true);
  });

  it('validates Drizzle migration hashes (LF & CRLF safe) and refuses outdated DBs', async () => {
    const journal = await readDrizzleJournal();
    const expectedTag = journal.entries.at(-1)!.tag;

    const drizzleDir = path.resolve(import.meta.dirname, '../drizzle');
    const allHashes: Array<{ hash: string }> = [];
    for (const entry of journal.entries) {
      const sqlText = await readFile(path.join(drizzleDir, `${entry.tag}.sql`), 'utf8');
      // Pick the CRLF variant to prove cross-OS normalization passes cleanly.
      const hashes = computeMigrationHashVariants(sqlText);
      allHashes.push({ hash: hashes.at(-1)! });
    }

    const okStatus = await getSchemaVersionStatus({
      queryAppliedMigrations: async () => allHashes,
    });
    expect(okStatus.upToDate).toBe(true);
    expect(okStatus.schemaVersion).toBe(expectedTag);
    expect(okStatus.pendingMigrationCount).toBe(0);
    await expect(
      assertSchemaUpToDate({ queryAppliedMigrations: async () => allHashes }),
    ).resolves.toMatchObject({ upToDate: true, schemaVersion: expectedTag });

    const outdatedHashes = allHashes.slice(0, -1);
    const staleStatus = await getSchemaVersionStatus({
      queryAppliedMigrations: async () => outdatedHashes,
    });
    expect(staleStatus.upToDate).toBe(false);
    expect(staleStatus.pendingMigrations).toEqual([expectedTag]);
    await expect(
      assertSchemaUpToDate({ queryAppliedMigrations: async () => outdatedHashes }),
    ).rejects.toThrow(/Database schema out of date/);

    const missingTableStatus = await getSchemaVersionStatus({
      queryAppliedMigrations: async () => {
        const err = new Error('relation "drizzle.__drizzle_migrations" does not exist') as Error & { code: string };
        err.code = '42P01';
        throw err;
      },
    });
    expect(missingTableStatus.upToDate).toBe(false);
    expect(missingTableStatus.schemaVersion).toBeNull();
    expect(missingTableStatus.pendingMigrationCount).toBe(journal.entries.length);

    // Trailing-newline-normalized variants (single vs double trailing LF/CRLF) must match cleanly
    const sql0023 = await readFile(path.join(drizzleDir, '0023_vendor_price_inquiry.sql'), 'utf8');
    const hashes0023 = computeMigrationHashVariants(sql0023);
    expect(hashes0023).toContain('90103b7e40e6d2f2397809c1e701ac405894394d40835fb9d27b1986e5045790');
    expect(hashes0023).toContain('16507ce9a5b2ede7000503e10a91fe50d607e1c3602a27ac66f00452a71b0af9');

    const normalizedHashes = await Promise.all(
      journal.entries.map(async (entry) => {
        const sqlText = await readFile(path.join(drizzleDir, `${entry.tag}.sql`), 'utf8');
        const variants = computeMigrationHashVariants(sqlText);
        return {
          hash:
            entry.tag === '0023_vendor_price_inquiry'
              ? '90103b7e40e6d2f2397809c1e701ac405894394d40835fb9d27b1986e5045790'
              : variants[2] ?? variants[0]!,
        };
      }),
    );
    await expect(
      assertSchemaUpToDate({ queryAppliedMigrations: async () => normalizedHashes }),
    ).resolves.toMatchObject({ upToDate: true, schemaVersion: expectedTag, pendingMigrationCount: 0 });
  });

  it('exposes GET /api/v1/health returning 200 ok when synced and 503 degraded when migrations are pending', async () => {
    const okApp = createApp({
      checkReadiness: async () => undefined,
      getSchemaStatus: async () => ({
        upToDate: true,
        schemaVersion: '0047_admin_override_compensating_controls',
        expectedVersion: '0047_admin_override_compensating_controls',
        appliedMigrations: 48,
        totalJournalMigrations: 48,
        pendingMigrations: [],
        pendingMigrationCount: 0,
      }),
    });

    const okRes = await request(okApp).get('/api/v1/health');
    expect(okRes.status).toBe(200);
    expect(okRes.body.data).toMatchObject({
      status: 'ok',
      schemaVersion: '0047_admin_override_compensating_controls',
      expectedVersion: '0047_admin_override_compensating_controls',
      appliedMigrations: 48,
      pendingMigrationCount: 0,
    });

    const staleApp = createApp({
      checkReadiness: async () => undefined,
      getSchemaStatus: async () => ({
        upToDate: false,
        schemaVersion: '0046_approval_escalation_cycle_key',
        expectedVersion: '0047_admin_override_compensating_controls',
        appliedMigrations: 47,
        totalJournalMigrations: 48,
        pendingMigrations: ['0047_admin_override_compensating_controls'],
        pendingMigrationCount: 1,
      }),
    });

    const staleRes = await request(staleApp).get('/api/v1/health');
    expect(staleRes.status).toBe(503);
    expect(staleRes.body.error.code).toBe('SCHEMA_OUT_OF_DATE');
    expect(staleRes.body.data).toMatchObject({
      status: 'degraded',
      schemaVersion: '0046_approval_escalation_cycle_key',
      pendingMigrationCount: 1,
    });
  });

  it('validates SECURITY_ALERT_EMAIL optionally in envSchema', () => {
    const base = {
      NODE_ENV: 'test',
      DATABASE_URL: 'postgresql://test:test@localhost:5432/fire_safety_test',
    };
    const withoutEmail = envSchema.safeParse(base);
    expect(withoutEmail.success).toBe(true);

    const withValid = envSchema.safeParse({
      ...base,
      SECURITY_ALERT_EMAIL: 'sec-team@example.test',
    });
    expect(withValid.success).toBe(true);
    if (withValid.success) {
      expect(withValid.data.SECURITY_ALERT_EMAIL).toBe('sec-team@example.test');
    }

    const withInvalid = envSchema.safeParse({
      ...base,
      SECURITY_ALERT_EMAIL: 'not-an-email',
    });
    expect(withInvalid.success).toBe(false);
  });
});
