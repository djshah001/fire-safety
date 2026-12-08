import { setTimeout as delay } from "node:timers/promises";
import { isModuleEnabled } from "./core/http/moduleGate.js";
import { logger } from "./core/logger/logger.js";
import { ensureUploadRoot } from "./infrastructure/storage/localFileStorage.js";
import {
  checkDatabaseConnection,
  closeDatabase,
  db,
  pool,
} from "./infrastructure/database/db.js";
import { assertSchemaUpToDate } from "./infrastructure/database/schemaVersion.js";
import { withJobLock } from "./infrastructure/jobs/jobLock.js";
import {
  createWorkerId,
  processOneOutboxJob,
} from "./infrastructure/jobs/outboxWorker.js";
import { processAmcScheduledAlerts } from "./modules/amc/amc.repository.js";
import { processNocExpiryAlerts } from "./modules/quality/quality.repository.js";
import {
  cleanupAbandonedStagingFiles,
  processApprovalEscalations,
} from "./modules/platform/platform.jobs.js";
import { processMonthlyAdminOverrideReports } from "./modules/platform/overrideReport.js";

const workerId = createWorkerId();
const stopController = new AbortController();
let stopping = false;
let inFlightJob: Promise<boolean> | null = null;
const NOC_SCAN_INTERVAL_MS = 6 * 60 * 60 * 1_000;
const ESCALATION_SCAN_INTERVAL_MS = 60 * 60 * 1_000;
let lastNocScanAt = 0;
let lastEscalationScanAt = 0;
let lastAmcDailyScanDay = "";
let lastStagingCleanupDay = "";
let lastOverrideReportMonth = "";
let inFlightScheduled: Promise<unknown> | null = null;

// A failed scheduled job is retried after this delay instead of being skipped until its next window
// (previously a failure in the 08:00 AMC job meant no AMC alerts for the whole day).
const RETRY_AFTER_FAILURE_MS = 5 * 60 * 1_000;
const lastFailureAt = new Map<string, number>();

const activeScheduledJobs = new Set<string>();

/**
 * Runs a timer-driven job under an in-process single-flight guard AND a cluster-wide Postgres
 * advisory lock. Returns false (retry later) on failure; true when it ran OR another runner holds the lock.
 */
async function runScheduled(name: string, work: () => Promise<void>): Promise<boolean> {
  if (activeScheduledJobs.has(name)) return false;
  if (Date.now() - (lastFailureAt.get(name) ?? 0) < RETRY_AFTER_FAILURE_MS) return false;
  activeScheduledJobs.add(name);
  const execution = (async () => {
    try {
      const outcome = await withJobLock(pool, name, work);
      if (!outcome.ran) {
        logger.info({ workerId, job: name }, "Scheduled job skipped: another worker holds its lock");
      }
      lastFailureAt.delete(name);
      return true;
    } catch (error) {
      lastFailureAt.set(name, Date.now());
      logger.error({ err: error, workerId, job: name }, "Scheduled job failed; will retry shortly");
      return false;
    }
  })();
  inFlightScheduled = execution;
  try {
    return await execution;
  } finally {
    activeScheduledJobs.delete(name);
    if (inFlightScheduled === execution) inFlightScheduled = null;
  }
}

function getKolkataDateAndHour(now: Date): { dayKey: string; hour: number } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const byType = new Map(parts.map((p) => [p.type, p.value]));
  return {
    dayKey: `${byType.get("year")}-${byType.get("month")}-${byType.get("day")}`,
    hour: Number(byType.get("hour") ?? "0") % 24,
  };
}

async function sleepOrAbort(ms: number) {
  try {
    await delay(ms, undefined, { signal: stopController.signal });
  } catch (error) {
    if ((error as { name?: string })?.name !== "AbortError") {
      throw error;
    }
  }
}

async function run() {
  await ensureUploadRoot();
  await checkDatabaseConnection();
  await assertSchemaUpToDate();
  logger.info({ workerId }, "Fire Safety worker started");
  let consecutiveIdle = 0;

  while (!stopping) {
    try {
      const nowDate = new Date();
      const nowMs = nowDate.getTime();
      const kolkataNow = getKolkataDateAndHour(nowDate);

      if (isModuleEnabled("quality") && nowMs - lastNocScanAt >= NOC_SCAN_INTERVAL_MS) {
        const done = await runScheduled("noc-expiry-alerts", async () => {
          const alertCount = await processNocExpiryAlerts(db as never, nowDate);
          if (alertCount > 0) {
            logger.info({ workerId, alertCount }, "Processed Fire Dept NOC expiry alerts");
          }
        });
        if (done) lastNocScanAt = nowMs;
      }

      if (isModuleEnabled("amc") && kolkataNow.dayKey !== lastAmcDailyScanDay && kolkataNow.hour >= 8) {
        const done = await runScheduled("amc-daily-alerts", async () => {
          const amcResult = await processAmcScheduledAlerts(db as never, nowDate);
          if (
            amcResult.billingReadyCount > 0 ||
            amcResult.expiryAlerts > 0 ||
            amcResult.refillAlerts > 0
          ) {
            logger.info(
              { workerId, ...amcResult },
              "Processed daily AMC billing, expiry, and refill alerts",
            );
          }
        });
        if (done) lastAmcDailyScanDay = kolkataNow.dayKey;
      }

      if (nowMs - lastEscalationScanAt >= ESCALATION_SCAN_INTERVAL_MS) {
        const done = await runScheduled("approval-escalations", async () => {
          const escResult = await processApprovalEscalations(nowDate);
          if (escResult.remindersSent > 0 || escResult.escalationsSent > 0) {
            logger.info(
              { workerId, ...escResult },
              "Processed pending approval reminders and supervisor escalations",
            );
          }
        });
        if (done) lastEscalationScanAt = nowMs;
      }

      if (kolkataNow.dayKey !== lastStagingCleanupDay && kolkataNow.hour >= 2) {
        const done = await runScheduled("staging-file-cleanup", async () => {
          const cleanupResult = await cleanupAbandonedStagingFiles(7);
          if (
            cleanupResult.cancelledBatches > 0 ||
            cleanupResult.deletedFiles > 0 ||
            cleanupResult.dryRunCandidates > 0 ||
            cleanupResult.skippedReason
          ) {
            logger.info(
              { workerId, ...cleanupResult },
              "Staging file cleanup finished",
            );
          }
        });
        if (done) lastStagingCleanupDay = kolkataNow.dayKey;
      }

      const currentMonthKey = kolkataNow.dayKey.slice(0, 7);
      if (currentMonthKey !== lastOverrideReportMonth && kolkataNow.hour >= 7) {
        const done = await runScheduled("monthly-admin-override-report", async () => {
          const reportResult = await processMonthlyAdminOverrideReports(nowDate);
          if (reportResult.reportsEnqueued > 0) {
            logger.info(
              { workerId, ...reportResult },
              "Processed monthly administrator override governance reports",
            );
          }
        });
        if (done) lastOverrideReportMonth = currentMonthKey;
      }

      inFlightJob = processOneOutboxJob(pool, workerId);
      const processed = await inFlightJob;
      inFlightJob = null;

      if (!processed) {
        consecutiveIdle++;
        // Adaptive idle backoff: 1s -> 2s -> 3s -> 4s -> max 5s to reduce idle DB load
        const idleDelay = Math.min(5_000, 1_000 + consecutiveIdle * 1_000);
        await sleepOrAbort(idleDelay);
      } else {
        consecutiveIdle = 0;
      }
    } catch (error) {
      inFlightJob = null;
      consecutiveIdle = 0;
      logger.error({ err: error, workerId }, "Worker polling failed");
      await sleepOrAbort(5_000);
    }
  }
}

async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  stopController.abort();
  logger.info({ signal, workerId }, "Worker shutdown requested");

  // If a job is currently executing, wait for it to finish cleanly before closing database
  if (inFlightJob || inFlightScheduled) {
    logger.info({ workerId }, "Waiting for in-flight job to finish...");
    try {
      await Promise.race([
        Promise.allSettled([inFlightJob, inFlightScheduled]),
        delay(10_000), // Max 10-second grace window; PM2 kill_timeout must be at least this long
      ]);
    } catch {
      // In-flight error is handled and logged inside processOneOutboxJob
    }
  }

  await closeDatabase().catch((databaseError: unknown) => {
    logger.error(
      { err: databaseError, workerId },
      "Worker database pool shutdown failed",
    );
  });
  logger.info({ workerId }, "Worker shutdown complete");
  process.exit(0);
}

process.once("SIGINT", () => void shutdown("SIGINT"));
process.once("SIGTERM", () => void shutdown("SIGTERM"));

process.on("uncaughtException", (error) => {
  logger.fatal(
    { err: error, workerId },
    "Uncaught exception in Fire Safety worker",
  );
  process.exit(1);
});

process.on("unhandledRejection", (reason) => {
  logger.error(
    { reason, workerId },
    "Unhandled promise rejection in Fire Safety worker",
  );
});

run().catch(async (error: unknown) => {
  logger.fatal({ err: error, workerId }, "Worker failed to start");
  process.exitCode = 1;
  await closeDatabase();
});
