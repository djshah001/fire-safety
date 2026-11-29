import { setTimeout as delay } from "node:timers/promises";
import { logger } from "./core/logger/logger.js";
import {
  checkDatabaseConnection,
  closeDatabase,
  db,
  pool,
} from "./infrastructure/database/db.js";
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

function getKolkataDateAndHour(now: Date): { dayKey: string; hour: number } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hour12: false,
  }).formatToParts(now);
  const byType = new Map(parts.map((p) => [p.type, p.value]));
  return {
    dayKey: `${byType.get("year")}-${byType.get("month")}-${byType.get("day")}`,
    hour: Number(byType.get("hour") ?? "0"),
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
  await checkDatabaseConnection();
  logger.info({ workerId }, "Fire Safety worker started");
  let consecutiveIdle = 0;

  while (!stopping) {
    try {
      const nowDate = new Date();
      const nowMs = nowDate.getTime();
      if (nowMs - lastNocScanAt >= NOC_SCAN_INTERVAL_MS) {
        lastNocScanAt = nowMs;
        const alertCount = await processNocExpiryAlerts(db as never, nowDate);
        if (alertCount > 0) {
          logger.info(
            { workerId, alertCount },
            "Processed Fire Dept NOC expiry alerts",
          );
        }
      }

      const kolkataNow = getKolkataDateAndHour(nowDate);
      if (kolkataNow.dayKey !== lastAmcDailyScanDay && kolkataNow.hour >= 8) {
        lastAmcDailyScanDay = kolkataNow.dayKey;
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
      }

      if (nowMs - lastEscalationScanAt >= ESCALATION_SCAN_INTERVAL_MS) {
        lastEscalationScanAt = nowMs;
        const escResult = await processApprovalEscalations(nowDate);
        if (escResult.remindersSent > 0 || escResult.escalationsSent > 0) {
          logger.info(
            { workerId, ...escResult },
            "Processed pending approval reminders and supervisor escalations",
          );
        }
      }

      if (kolkataNow.dayKey !== lastStagingCleanupDay && kolkataNow.hour >= 2) {
        lastStagingCleanupDay = kolkataNow.dayKey;
        const cleanupResult = await cleanupAbandonedStagingFiles(7);
        if (cleanupResult.cancelledBatches > 0 || cleanupResult.deletedFiles > 0) {
          logger.info(
            { workerId, ...cleanupResult },
            "Cleaned up abandoned staging batches and orphaned upload files",
          );
        }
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
  if (inFlightJob) {
    logger.info({ workerId }, "Waiting for in-flight job to finish...");
    try {
      await Promise.race([
        inFlightJob,
        delay(10_000), // Max 10-second grace window to drain in-flight job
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
