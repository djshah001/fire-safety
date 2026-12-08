import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Pool } from 'pg';
import { logger } from '../../core/logger/logger.js';
import { pool as defaultPool } from './db.js';

export type DrizzleJournalEntry = {
  idx: number;
  version: string;
  when: number;
  tag: string;
  breakpoints?: boolean;
};

export type DrizzleJournal = {
  version: string;
  dialect: string;
  entries: DrizzleJournalEntry[];
};

export type AppliedMigrationRow = {
  hash: string;
  created_at?: string | number;
};

export type SchemaVersionStatus = {
  upToDate: boolean;
  schemaVersion: string | null;
  expectedVersion: string | null;
  appliedMigrations: number;
  totalJournalMigrations: number;
  pendingMigrations: string[];
  pendingMigrationCount: number;
  reason?: string;
};

export type SchemaVersionCheckOptions = {
  pool?: Pick<Pool, 'query'>;
  drizzleDir?: string;
  queryAppliedMigrations?: () => Promise<AppliedMigrationRow[]>;
};

const DEFAULT_DRIZZLE_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../drizzle',
);

export function computeMigrationHashVariants(sqlText: string): string[] {
  const lf = sqlText.replace(/\r\n/g, '\n');
  const crlf = lf.replace(/\n/g, '\r\n');
  const trimmedLf = lf.trimEnd();
  const trimmedLfNl = `${trimmedLf}\n`;
  const trimmedCrlf = trimmedLf.replace(/\n/g, '\r\n');
  const trimmedCrlfNl = `${trimmedCrlf}\r\n`;
  const variants = new Set<string>([
    sqlText,
    lf,
    crlf,
    trimmedLf,
    trimmedLfNl,
    trimmedCrlf,
    trimmedCrlfNl,
  ]);
  return [...variants].map((variant) =>
    createHash('sha256').update(variant).digest('hex'),
  );
}

export async function readDrizzleJournal(
  drizzleDir: string = DEFAULT_DRIZZLE_DIR,
): Promise<DrizzleJournal> {
  const journalPath = path.join(drizzleDir, 'meta', '_journal.json');
  const raw = await readFile(journalPath, 'utf8');
  return JSON.parse(raw) as DrizzleJournal;
}

export async function getSchemaVersionStatus(
  options: SchemaVersionCheckOptions = {},
): Promise<SchemaVersionStatus> {
  const drizzleDir = options.drizzleDir ?? DEFAULT_DRIZZLE_DIR;
  const journal = await readDrizzleJournal(drizzleDir);
  const entries = [...journal.entries].sort((a, b) => a.idx - b.idx);
  const expectedVersion = entries.at(-1)?.tag ?? null;

  let appliedRows: AppliedMigrationRow[];
  try {
    if (options.queryAppliedMigrations) {
      appliedRows = await options.queryAppliedMigrations();
    } else {
      const targetPool = options.pool ?? defaultPool;
      const result = await targetPool.query<AppliedMigrationRow>(
        'select hash, created_at from "drizzle"."__drizzle_migrations" order by id asc',
      );
      appliedRows = result.rows;
    }
  } catch (error) {
    const pgCode = (error as { code?: string })?.code;
    const message = error instanceof Error ? error.message : String(error);
    const missingTable =
      pgCode === '42P01' || message.includes('__drizzle_migrations');
    return {
      upToDate: false,
      schemaVersion: null,
      expectedVersion,
      appliedMigrations: 0,
      totalJournalMigrations: entries.length,
      pendingMigrations: entries.map((e) => e.tag),
      pendingMigrationCount: entries.length,
      reason: missingTable
        ? 'Migration table drizzle.__drizzle_migrations does not exist yet.'
        : 'Unable to read drizzle.__drizzle_migrations.',
    };
  }

  const appliedHashes = new Set(
    appliedRows.map((row) => String(row.hash ?? '').trim()).filter(Boolean),
  );

  let latestAppliedTag: string | null = null;
  let matchedCount = 0;
  const pendingMigrations: string[] = [];

  for (const entry of entries) {
    const sqlPath = path.join(drizzleDir, `${entry.tag}.sql`);
    const sqlText = await readFile(sqlPath, 'utf8');
    const hashVariants = computeMigrationHashVariants(sqlText);
    const isApplied = hashVariants.some((h) => appliedHashes.has(h));
    if (isApplied) {
      matchedCount += 1;
      latestAppliedTag = entry.tag;
    } else {
      pendingMigrations.push(entry.tag);
    }
  }

  return {
    upToDate: pendingMigrations.length === 0,
    schemaVersion: latestAppliedTag,
    expectedVersion,
    appliedMigrations: matchedCount,
    totalJournalMigrations: entries.length,
    pendingMigrations,
    pendingMigrationCount: pendingMigrations.length,
  };
}

/**
 * Verifies at API/worker startup that this silo database has applied all Drizzle migrations
 * present in `server/drizzle/meta/_journal.json`. Refuses startup if any migration is pending.
 */
export async function assertSchemaUpToDate(
  options: SchemaVersionCheckOptions = {},
): Promise<SchemaVersionStatus> {
  const status = await getSchemaVersionStatus(options);
  if (!status.upToDate) {
    const detail =
      status.reason ??
      `Pending migrations (${status.pendingMigrationCount}): ${status.pendingMigrations.join(', ')}`;
    logger.fatal(
      {
        schemaVersion: status.schemaVersion,
        expectedVersion: status.expectedVersion,
        appliedMigrations: status.appliedMigrations,
        totalJournalMigrations: status.totalJournalMigrations,
        pendingMigrations: status.pendingMigrations,
      },
      `Database schema version mismatch for this silo. ${detail} Run "npm run db:migrate --workspace @fire-safety/server" before starting.`,
    );
    throw new Error(
      `Database schema out of date (applied=${status.schemaVersion ?? 'none'}, expected=${status.expectedVersion ?? 'none'}). ${detail}`,
    );
  }
  return status;
}
