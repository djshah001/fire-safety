import { existsSync } from 'node:fs';
import path from 'node:path';
import { and, eq, lt, sql } from 'drizzle-orm';
import { env } from '../../config/env.js';
import { logger } from '../../core/logger/logger.js';
import { db } from '../../infrastructure/database/db.js';
import { crmImportBatches } from '../../infrastructure/database/schema/crm.js';
import { masterImportBatches } from '../../infrastructure/database/schema/masters.js';
import { companies } from '../../infrastructure/database/schema/organizations.js';
import { recordAuditEvent } from './auditWriter.js';
import { DOCUMENT_SUBFOLDERS } from '../../infrastructure/storage/folderResolver.js';
import {
  buildReferencedFilesUnionSql,
  findUnregisteredFileColumns,
} from '../../infrastructure/storage/fileStorageRegistry.js';
import {
  pruneEmptyLeafDirs,
  purgeStagedFiles,
  purgeTrash,
  quarantineFile,
  scanOrphans,
  type OrphanCandidate,
} from '../../infrastructure/storage/fileSweep.js';

export type CleanupMode = 'off' | 'dry_run' | 'quarantine';

const BRAKE_RATIO = 0.05;
const BRAKE_FLOOR = 50;

export type CleanupResult = {
  cancelledBatches: number;
  purgedStagingFiles: number;
  /** Files moved out of live storage into `.trash` (kept recoverable for configured retention). */
  deletedFiles: number;
  dryRunCandidates: number;
  prunedDirectories: number;
  brakeTriggered: boolean;
  skippedReason: string | null;
};

export type CleanupOptions = {
  uploadRoot?: string;
  mode?: CleanupMode;
  nestedMode?: CleanupMode;
  maxPerRun?: number;
  stagingMaxAgeHours?: number;
  trashKeepDays?: number;
  now?: Date;
};

async function recordCleanupAuditEvent(params: {
  action: 'platform.file_cleanup.dry_run' | 'platform.file_cleanup.brake_triggered';
  metadata: Record<string, unknown>;
  now: Date;
}) {
  try {
    const companyRows = await db.select({ id: companies.id }).from(companies);
    if (companyRows.length === 0) return;
    const dayKey = params.now.toISOString().slice(0, 10);
    for (const c of companyRows) {
      await recordAuditEvent(db, {
        companyId: c.id,
        actorUserId: null,
        action: params.action,
        targetType: 'storage',
        targetId: null,
        requestId: `worker:file-cleanup:${dayKey}`,
        metadata: params.metadata,
        occurredAt: params.now,
      });
    }
  } catch (error) {
    logger.warn({ err: error }, 'Could not persist file cleanup audit event');
  }
}

async function apply(
  mode: CleanupMode,
  label: 'flat' | 'nested',
  candidates: OrphanCandidate[],
  scanned: number,
  uploadRoot: string,
  budget: { remaining: number },
  maxPerRun: number,
  now: Date,
): Promise<{ moved: number; reported: number; brakeTriggered: boolean }> {
  if (mode === 'off' || candidates.length === 0) {
    return { moved: 0, reported: 0, brakeTriggered: false };
  }

  // Safety brake: a large share or absolute spike of "orphans" means registry drift or restored backup.
  const ratioCap = Math.max(BRAKE_FLOOR, Math.ceil(scanned * BRAKE_RATIO));
  if (candidates.length > ratioCap || candidates.length > maxPerRun) {
    logger.error(
      { label, candidates: candidates.length, scanned, ratioCap, maxPerRun },
      'File cleanup brake triggered: reporting only, nothing moved',
    );
    await recordCleanupAuditEvent({
      action: 'platform.file_cleanup.brake_triggered',
      metadata: {
        label,
        candidatesCount: candidates.length,
        scannedCount: scanned,
        ratioCap,
        maxPerRun,
        sampleKeys: candidates.slice(0, 20).map((c) => c.key),
      },
      now,
    });
    return { moved: 0, reported: candidates.length, brakeTriggered: true };
  }

  if (mode === 'dry_run') {
    const sampleKeys = candidates.slice(0, 20).map((c) => c.key);
    logger.info(
      { label, candidates: candidates.length, sample: sampleKeys },
      'File cleanup dry-run: these unreferenced files WOULD be quarantined',
    );
    await recordCleanupAuditEvent({
      action: 'platform.file_cleanup.dry_run',
      metadata: {
        label,
        candidatesCount: candidates.length,
        scannedCount: scanned,
        sampleKeys,
      },
      now,
    });
    return { moved: 0, reported: candidates.length, brakeTriggered: false };
  }

  const dayStamp = now.toISOString().slice(0, 10);
  let moved = 0;
  for (const candidate of candidates) {
    if (budget.remaining <= 0) break;
    try {
      await quarantineFile(uploadRoot, candidate, dayStamp);
      moved++;
      budget.remaining--;
    } catch (error) {
      logger.warn({ err: error, key: candidate.key }, 'File cleanup could not quarantine a file');
    }
  }
  return { moved, reported: 0, brakeTriggered: false };
}

export async function cleanupAbandonedStagingFiles(
  maxAgeDays = env.FILE_CLEANUP_ORPHAN_DAYS,
  options: CleanupOptions = {},
): Promise<CleanupResult> {
  const now = options.now ?? new Date();
  const cutoff = new Date(now.getTime() - maxAgeDays * 24 * 60 * 60 * 1000);

  const [crmExpired, masterExpired] = await Promise.all([
    db
      .update(crmImportBatches)
      .set({ status: 'cancelled' })
      .where(and(eq(crmImportBatches.status, 'staged'), lt(crmImportBatches.createdAt, cutoff)))
      .returning({ id: crmImportBatches.id }),
    db
      .update(masterImportBatches)
      .set({ status: 'cancelled' })
      .where(and(eq(masterImportBatches.status, 'staged'), lt(masterImportBatches.createdAt, cutoff)))
      .returning({ id: masterImportBatches.id }),
  ]);

  const result: CleanupResult = {
    cancelledBatches: crmExpired.length + masterExpired.length,
    purgedStagingFiles: 0,
    deletedFiles: 0,
    dryRunCandidates: 0,
    prunedDirectories: 0,
    brakeTriggered: false,
    skippedReason: null,
  };

  const uploadRoot = path.resolve(options.uploadRoot ?? env.UPLOAD_ROOT);
  if (existsSync(path.join(uploadRoot, '.cleanup-paused'))) {
    return { ...result, skippedReason: 'paused' };
  }

  const flat = options.mode ?? env.FILE_CLEANUP_MODE;
  const nested = options.nestedMode ?? options.mode ?? env.FILE_CLEANUP_NESTED_MODE;
  if (flat === 'off' && nested === 'off') return { ...result, skippedReason: 'disabled' };

  const unregistered = await findUnregisteredFileColumns();
  if (unregistered.length > 0) {
    logger.error(
      { unregistered },
      'File cleanup refused: file-bearing columns exist that are not in fileStorageRegistry. Register them first.',
    );
    return { ...result, skippedReason: 'unregistered_file_columns' };
  }

  // 1. Clean abandoned files in .staging/ strictly by age (default 24 hours; no DB lookup).
  const stagingMaxAgeHours = options.stagingMaxAgeHours ?? env.FILE_CLEANUP_STAGING_HOURS;
  const stagingDryRun = flat !== 'quarantine' && nested !== 'quarantine';
  const stagingResult = await purgeStagedFiles({
    uploadRoot,
    olderThanMs: stagingMaxAgeHours * 60 * 60 * 1000,
    nowMs: now.getTime(),
    dryRun: stagingDryRun,
  });
  result.purgedStagingFiles = stagingResult.deleted;
  if (stagingDryRun && stagingResult.candidates.length > 0) {
    result.dryRunCandidates += stagingResult.candidates.length;
  }

  // 2. Scan live storage for unreferenced UUID files older than 7 days (both mtime and ctime).
  const referenceRows = await db.execute<{ ref: string | null }>(
    sql.raw(buildReferencedFilesUnionSql()),
  );
  const referenced = new Set<string>();
  for (const row of referenceRows.rows) {
    if (!row.ref) continue;
    referenced.add(row.ref);
    referenced.add(path.basename(row.ref));
  }

  const scan = await scanOrphans({
    uploadRoot,
    subfolders: DOCUMENT_SUBFOLDERS,
    isReferenced: (key, fileName) => referenced.has(key) || referenced.has(fileName),
    olderThanMs: maxAgeDays * 24 * 60 * 60 * 1000,
    nowMs: now.getTime(),
  });

  const maxPerRun = options.maxPerRun ?? env.FILE_CLEANUP_MAX_PER_RUN;
  const budget = { remaining: maxPerRun };
  const flatOutcome = await apply(
    flat,
    'flat',
    scan.flat,
    scan.scanned.flat,
    uploadRoot,
    budget,
    maxPerRun,
    now,
  );
  const nestedOutcome = await apply(
    nested,
    'nested',
    scan.nested,
    scan.scanned.nested,
    uploadRoot,
    budget,
    maxPerRun,
    now,
  );
  result.deletedFiles = flatOutcome.moved + nestedOutcome.moved;
  result.dryRunCandidates += flatOutcome.reported + nestedOutcome.reported;
  result.brakeTriggered = flatOutcome.brakeTriggered || nestedOutcome.brakeTriggered;

  // 3. Purge expired quarantine trash (> 14 days default) and prune empty leaf dirs (not entity/subfolder roots).
  if (flat === 'quarantine' || nested === 'quarantine') {
    const trashKeepDays = options.trashKeepDays ?? env.FILE_CLEANUP_TRASH_DAYS;
    await purgeTrash(uploadRoot, trashKeepDays, now).catch((error: unknown) =>
      logger.warn({ err: error }, 'File cleanup could not purge old trash'),
    );
    result.prunedDirectories = await pruneEmptyLeafDirs(uploadRoot, DOCUMENT_SUBFOLDERS).catch(
      (error: unknown) => {
        logger.warn({ err: error }, 'File cleanup could not prune empty leaf directories');
        return 0;
      },
    );
  }
  return result;
}
