import ExcelJS from 'exceljs';
import { and, asc, eq, gte, lt, sql } from 'drizzle-orm';
import { env } from '../../config/env.js';
import { activeCompanyProfile } from '../../config/profiles/index.js';
import { AppError } from '../../core/errors/appError.js';
import { logger } from '../../core/logger/logger.js';
import { db, type DatabaseExecutor } from '../../infrastructure/database/db.js';
import { users } from '../../infrastructure/database/schema/identity.js';
import { companies } from '../../infrastructure/database/schema/organizations.js';
import { auditEvents, outboxJobs } from '../../infrastructure/database/schema/shared.js';
import { neutralizeSpreadsheetCell } from '../data-exchange/utils/excel-builder.js';
import { resolveManagementAlertRecipients } from './auditWriter.js';

export type IstMonthWindow = {
  month: string; // YYYY-MM
  start: Date;
  endExclusive: Date;
};

export type MonthlyOverrideRow = {
  id: string;
  occurredAt: string;
  istTimestamp: string;
  actorUserId: string | null;
  actorName: string | null;
  actorEmail: string | null;
  action: string;
  targetType: string;
  targetId: string | null;
  reason: string | null;
  requestId: string;
  metadata: Record<string, unknown>;
};

export type MonthlyOverrideReport = {
  companyId: string;
  month: string;
  windowStartIso: string;
  windowEndExclusiveIso: string;
  totalOverrides: number;
  byActor: Array<{
    actorUserId: string | null;
    actorName: string;
    actorEmail: string | null;
    count: number;
  }>;
  byAction: Array<{
    action: string;
    count: number;
  }>;
  rows: MonthlyOverrideRow[];
};

const IST_DATE_TIME_FORMATTER = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

function getIstYearMonth(now: Date): { year: number; month: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(now);
  const byType = new Map(parts.map((p) => [p.type, p.value]));
  return {
    year: Number(byType.get('year')),
    month: Number(byType.get('month')),
  };
}

export function parseIstMonthWindow(monthStr: string): IstMonthWindow {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(monthStr.trim());
  if (!match) {
    throw new AppError('INVALID_MONTH', 'month must be in YYYY-MM format.', 400);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const mm = String(month).padStart(2, '0');
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  const nextMm = String(nextMonth).padStart(2, '0');

  return {
    month: `${year}-${mm}`,
    start: new Date(`${year}-${mm}-01T00:00:00.000+05:30`),
    endExclusive: new Date(`${nextYear}-${nextMm}-01T00:00:00.000+05:30`),
  };
}

export function getCompletedIstMonthWindow(now: Date = new Date()): IstMonthWindow {
  const { year, month } = getIstYearMonth(now);
  const prevYear = month === 1 ? year - 1 : year;
  const prevMonth = month === 1 ? 12 : month - 1;
  return parseIstMonthWindow(`${prevYear}-${String(prevMonth).padStart(2, '0')}`);
}

export async function buildMonthlyOverrideReport(
  executor: DatabaseExecutor,
  companyId: string,
  monthStr?: string,
  now: Date = new Date(),
): Promise<MonthlyOverrideReport> {
  const window = monthStr ? parseIstMonthWindow(monthStr) : getCompletedIstMonthWindow(now);

  const rawRows = await executor
    .select({
      id: auditEvents.id,
      actorUserId: auditEvents.actorUserId,
      actorName: users.name,
      actorEmail: users.email,
      action: auditEvents.action,
      targetType: auditEvents.targetType,
      targetId: auditEvents.targetId,
      requestId: auditEvents.requestId,
      metadata: auditEvents.metadata,
      occurredAt: auditEvents.occurredAt,
    })
    .from(auditEvents)
    .leftJoin(users, eq(users.id, auditEvents.actorUserId))
    .where(
      and(
        eq(auditEvents.companyId, companyId),
        sql`(${auditEvents.metadata}->>'administratorOverride') = 'true'`,
        gte(auditEvents.occurredAt, window.start),
        lt(auditEvents.occurredAt, window.endExclusive),
      ),
    )
    .orderBy(asc(auditEvents.occurredAt), asc(auditEvents.id));

  const actorMap = new Map<
    string,
    { actorUserId: string | null; actorName: string; actorEmail: string | null; count: number }
  >();
  const actionMap = new Map<string, number>();

  const rows: MonthlyOverrideRow[] = rawRows.map((row) => {
    const meta = (row.metadata ?? {}) as Record<string, unknown>;
    const rawReason = meta.overrideReason ?? meta.reason ?? meta.decisionReason ?? null;
    const reason = typeof rawReason === 'string' && rawReason.trim().length > 0 ? rawReason.trim() : null;

    const actorKey = row.actorUserId ?? 'system';
    const existingActor = actorMap.get(actorKey);
    if (existingActor) {
      existingActor.count += 1;
    } else {
      actorMap.set(actorKey, {
        actorUserId: row.actorUserId ?? null,
        actorName: row.actorName ?? 'System / Automated',
        actorEmail: row.actorEmail ?? null,
        count: 1,
      });
    }

    actionMap.set(row.action, (actionMap.get(row.action) ?? 0) + 1);

    return {
      id: row.id,
      occurredAt: row.occurredAt.toISOString(),
      istTimestamp: IST_DATE_TIME_FORMATTER.format(row.occurredAt),
      actorUserId: row.actorUserId ?? null,
      actorName: row.actorName ?? null,
      actorEmail: row.actorEmail ?? null,
      action: row.action,
      targetType: row.targetType,
      targetId: row.targetId ?? null,
      reason,
      requestId: row.requestId,
      metadata: meta,
    };
  });

  const byActor = [...actorMap.values()].sort((a, b) => b.count - a.count);
  const byAction = [...actionMap.entries()]
    .map(([action, count]) => ({ action, count }))
    .sort((a, b) => b.count - a.count || a.action.localeCompare(b.action));

  return {
    companyId,
    month: window.month,
    windowStartIso: window.start.toISOString(),
    windowEndExclusiveIso: window.endExclusive.toISOString(),
    totalOverrides: rows.length,
    byActor,
    byAction,
    rows,
  };
}

function escapeCsvCell(value: string | number | null | undefined): string {
  const safe = neutralizeSpreadsheetCell(value);
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function buildOverrideReportCsv(report: MonthlyOverrideReport): string {
  const headers = [
    'Month',
    'Occurred At (IST)',
    'Occurred At (ISO)',
    'Actor Name',
    'Actor Email',
    'Action',
    'Target Type',
    'Target ID',
    'Reason',
    'Request ID',
  ];
  const lines = [headers.map(escapeCsvCell).join(',')];

  for (const row of report.rows) {
    lines.push(
      [
        report.month,
        row.istTimestamp,
        row.occurredAt,
        row.actorName ?? 'System',
        row.actorEmail ?? '',
        row.action,
        row.targetType,
        row.targetId ?? '',
        row.reason ?? '',
        row.requestId,
      ]
        .map(escapeCsvCell)
        .join(','),
    );
  }

  return `${lines.join('\r\n')}\r\n`;
}

export async function buildOverrideReportXlsx(report: MonthlyOverrideReport): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = activeCompanyProfile.defaults.defaultErpName;
  workbook.created = new Date();

  const summarySheet = workbook.addWorksheet('Summary');
  summarySheet.columns = [
    { header: 'Metric', key: 'metric', width: 32 },
    { header: 'Value', key: 'value', width: 42 },
  ];
  summarySheet.addRow({ metric: 'Report Month (IST)', value: neutralizeSpreadsheetCell(report.month) });
  summarySheet.addRow({ metric: 'Total Administrator Overrides', value: report.totalOverrides });
  summarySheet.addRow({ metric: 'Window Start', value: report.windowStartIso });
  summarySheet.addRow({ metric: 'Window End (Exclusive)', value: report.windowEndExclusiveIso });
  summarySheet.addRow({ metric: '', value: '' });
  summarySheet.addRow({ metric: 'Actor Breakdown', value: 'Count' });
  for (const actor of report.byActor) {
    summarySheet.addRow({
      metric: neutralizeSpreadsheetCell(
        actor.actorEmail ? `${actor.actorName} (${actor.actorEmail})` : actor.actorName,
      ),
      value: actor.count,
    });
  }
  summarySheet.addRow({ metric: '', value: '' });
  summarySheet.addRow({ metric: 'Action Breakdown', value: 'Count' });
  for (const entry of report.byAction) {
    summarySheet.addRow({
      metric: neutralizeSpreadsheetCell(entry.action),
      value: entry.count,
    });
  }

  const eventsSheet = workbook.addWorksheet('Override Events');
  eventsSheet.columns = [
    { header: 'Occurred At (IST)', key: 'istTimestamp', width: 24 },
    { header: 'Actor Name', key: 'actorName', width: 26 },
    { header: 'Actor Email', key: 'actorEmail', width: 30 },
    { header: 'Action', key: 'action', width: 32 },
    { header: 'Target Type', key: 'targetType', width: 22 },
    { header: 'Target ID', key: 'targetId', width: 38 },
    { header: 'Reason', key: 'reason', width: 40 },
    { header: 'Request ID', key: 'requestId', width: 28 },
  ];

  for (const row of report.rows) {
    eventsSheet.addRow({
      istTimestamp: neutralizeSpreadsheetCell(row.istTimestamp),
      actorName: neutralizeSpreadsheetCell(row.actorName ?? 'System'),
      actorEmail: neutralizeSpreadsheetCell(row.actorEmail ?? ''),
      action: neutralizeSpreadsheetCell(row.action),
      targetType: neutralizeSpreadsheetCell(row.targetType),
      targetId: neutralizeSpreadsheetCell(row.targetId ?? ''),
      reason: neutralizeSpreadsheetCell(row.reason ?? ''),
      requestId: neutralizeSpreadsheetCell(row.requestId),
    });
  }

  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer);
}

/**
 * Enqueues one monthly administrator-override liveness & summary email per active company
 * for the completed prior IST calendar month, using atomic `outboxJobs` deduplication.
 * Sends even when `totalOverrides === 0` so governance liveness is verifiable.
 */
export async function processMonthlyAdminOverrideReports(
  now: Date = new Date(),
): Promise<{ companiesProcessed: number; reportsEnqueued: number }> {
  const window = getCompletedIstMonthWindow(now);
  const companyRows = await db
    .select({ id: companies.id, name: companies.name })
    .from(companies)
    .where(eq(companies.isActive, true));

  let reportsEnqueued = 0;

  for (const company of companyRows) {
    const managementRecipients = await resolveManagementAlertRecipients(db, company.id, null, now);
    const fallbackEmail = env.SECURITY_ALERT_EMAIL?.trim() || null;
    const recipientEmails = Array.from(
      new Set([
        ...managementRecipients.map((r) => r.email.trim()).filter((e) => e.length > 0),
        ...(fallbackEmail ? [fallbackEmail] : []),
      ]),
    );

    if (recipientEmails.length === 0) {
      logger.warn(
        { companyId: company.id, month: window.month },
        'No active management or SECURITY_ALERT_EMAIL recipients for monthly admin override report',
      );
      continue;
    }

    const report = await buildMonthlyOverrideReport(db, company.id, window.month, now);
    const dedupKey = `monthly_override_report:${company.id}:${window.month}`;

    const inserted = await db
      .insert(outboxJobs)
      .values({
        companyId: company.id,
        type: 'platform.monthly_override_report',
        payloadVersion: 1,
        dedupKey,
        payload: {
          companyId: company.id,
          companyName: company.name,
          month: window.month,
          totalOverrides: report.totalOverrides,
          byActor: report.byActor,
          byAction: report.byAction,
          recipients: recipientEmails,
        },
        dueAt: now,
      })
      .onConflictDoNothing()
      .returning({ id: outboxJobs.id });

    if (inserted.length > 0) {
      reportsEnqueued += 1;
    }
  }

  return {
    companiesProcessed: companyRows.length,
    reportsEnqueued,
  };
}
