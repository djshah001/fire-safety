import { and, asc, eq, gte, inArray, lte } from 'drizzle-orm';
import { z } from 'zod';
import { AppError } from '../../../core/errors/appError.js';
import type { DatabaseExecutor } from '../../../infrastructure/database/db.js';
import {
  hrAttendanceDirectionValues,
  hrAttendanceMonthLocks,
  hrAttendancePunches,
  hrEmployees,
  hrShifts,
} from '../../../infrastructure/database/schema/hr.js';
import { getBusinessDayString } from '../../platform/platform.businessDays.js';
import {
  getIstCalendarParts,
  resolveAttendanceDate,
} from '../../hr/attendance.calculator.js';
import {
  createAttendanceRepository,
  formatYearMonthKey,
} from '../../hr/attendance.repository.js';
import { attendanceService, getMonthCalendarRange } from '../../hr/attendance.service.js';
import { MAX_IMPORT_ROWS, optionalTrimmedText } from '../dataExchange.schema.js';
import type {
  ColumnDef,
  DataExchangeModuleDefinition,
  DataExchangeTransaction,
  PreparedImportAction,
  ValidationErrorEntry,
} from '../dataExchange.types.js';
import type { AuthenticatedPrincipal } from '../../auth/auth.types.js';

export const HR_PUNCH_MAX_IMPORT_ROWS = 20_000;
const PUNCH_BATCH_INSERT_SIZE = 500;

export function parseAttendanceTimestampIst(rawValue: string): Date | null {
  const trimmed = rawValue.trim();
  if (!trimmed) return null;

  let year: number;
  let month: number;
  let day: number;
  let hour: number;
  let minute: number;
  let second: number;

  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(trimmed);
  if (isoMatch) {
    year = Number(isoMatch[1]);
    month = Number(isoMatch[2]);
    day = Number(isoMatch[3]);
    hour = Number(isoMatch[4]);
    minute = Number(isoMatch[5]);
    second = isoMatch[6] ? Number(isoMatch[6]) : 0;
  } else {
    const dmyMatch = /^(\d{2})\/(\d{2})\/(\d{4})[ ](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(trimmed);
    if (!dmyMatch) return null;
    day = Number(dmyMatch[1]);
    month = Number(dmyMatch[2]);
    year = Number(dmyMatch[3]);
    hour = Number(dmyMatch[4]);
    minute = Number(dmyMatch[5]);
    second = dmyMatch[6] ? Number(dmyMatch[6]) : 0;
  }

  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59 ||
    second < 0 ||
    second > 59
  ) {
    return null;
  }

  const pad2 = (n: number) => String(n).padStart(2, '0');
  const isoString = `${year}-${pad2(month)}-${pad2(day)}T${pad2(hour)}:${pad2(minute)}:${pad2(second)}+05:30`;
  const parsed = new Date(isoString);
  if (Number.isNaN(parsed.getTime())) return null;

  const check = getIstCalendarParts(parsed);
  if (
    check.year !== year ||
    check.month !== month ||
    check.day !== day ||
    check.hour !== hour ||
    check.minute !== minute
  ) {
    return null;
  }

  return parsed;
}

export function formatIstTimestampString(instant: Date): string {
  const istShifted = new Date(instant.getTime() + 330 * 60_000);
  const pad2 = (n: number) => String(n).padStart(2, '0');
  return `${istShifted.getUTCFullYear()}-${pad2(istShifted.getUTCMonth() + 1)}-${pad2(
    istShifted.getUTCDate(),
  )} ${pad2(istShifted.getUTCHours())}:${pad2(istShifted.getUTCMinutes())}:${pad2(
    istShifted.getUTCSeconds(),
  )}`;
}

const hrAttendancePunchRowSchema = z
  .object({
    employeeCode: optionalTrimmedText(50),
    biometricUserId: optionalTrimmedText(64),
    punchedAt: z.string().trim().min(1, 'Punched At (IST) timestamp is required.'),
    direction: z
      .string()
      .trim()
      .toLowerCase()
      .nullish()
      .transform((v) => (v && v.length > 0 ? v : 'auto'))
      .pipe(z.enum(hrAttendanceDirectionValues)),
    deviceLabel: optionalTrimmedText(80),
    notes: optionalTrimmedText(500),
  })
  .superRefine((val, ctx) => {
    if (!val.employeeCode && !val.biometricUserId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['employeeCode'],
        message: 'Provide either employeeCode or biometricUserId.',
      });
    }
  });

const exportFilterSchema = z.object({
  year: z.preprocess(
    (v) => (v === undefined || v === '' ? undefined : Number(v)),
    z.number().int().min(2020).max(2100).optional(),
  ),
  month: z.preprocess(
    (v) => (v === undefined || v === '' ? undefined : Number(v)),
    z.number().int().min(1).max(12).optional(),
  ),
  fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  employeeCode: optionalTrimmedText(50),
});

type PunchPreparedMeta = {
  resolvedEmployeeId: string;
  resolvedEmployeeCode: string;
  punchedAtDate: Date;
  attendanceDate: string;
  yearMonth: string;
  isDuplicate: boolean;
};

const COLUMNS: ReadonlyArray<ColumnDef<Extract<keyof z.infer<typeof hrAttendancePunchRowSchema>, string>>> = [
  {
    field: 'employeeCode',
    header: 'Employee Code',
    width: 18,
    textFormat: true,
    exampleValue: 'EMP-001',
    description: 'HR employee code (or leave blank if biometricUserId is provided).',
  },
  {
    field: 'biometricUserId',
    header: 'Biometric User ID',
    width: 18,
    textFormat: true,
    exampleValue: '0042',
    description: 'Biometric device user ID formatted as Text (@) to preserve leading zeros.',
  },
  {
    field: 'punchedAt',
    header: 'Punched At (IST)',
    width: 24,
    required: true,
    textFormat: true,
    datetimeFormat: true,
    exampleValue: `${getBusinessDayString(new Date())} 09:30:00`,
    getExampleValue: () => `${getBusinessDayString(new Date())} 09:30:00`,
    description: 'IST timestamp in YYYY-MM-DD HH:mm[:ss] or DD/MM/YYYY HH:mm[:ss] format.',
  },
  {
    field: 'direction',
    header: 'Direction',
    width: 14,
    dropdownKey: 'directions',
    exampleValue: 'auto',
    description: 'Optional display hint (auto, in, out); calculator uses First-In / Last-Out.',
  },
  {
    field: 'deviceLabel',
    header: 'Device Label',
    width: 20,
    textFormat: true,
    exampleValue: 'GATE-ESSL-01',
    description: 'Optional biometric device / terminal label.',
  },
  {
    field: 'notes',
    header: 'Notes',
    width: 28,
    exampleValue: '',
    description: 'Optional punch import remarks.',
  },
];

function err(
  rowNumber: number,
  column: string,
  field: string,
  value: string | null,
  message: string,
): ValidationErrorEntry {
  return { rowNumber, column, field, value, message };
}

export const hrAttendancePunchesDataExchangeModule: DataExchangeModuleDefinition<
  typeof hrAttendancePunchRowSchema,
  typeof exportFilterSchema
> = {
  moduleKey: 'hr-attendance-punches',
  moduleGate: 'hr',
  displayName: 'Biometric Attendance Punches',
  sheetName: 'Attendance Punches',
  fileNamePrefix: 'hr-attendance-punches',
  uniqueKeyLabel: 'Employee + Punched At (IST)',
  maxImportRows: HR_PUNCH_MAX_IMPORT_ROWS,
  supportsImport: true,
  exportPermission: 'hr.attendance.export',
  importPermission: 'hr.attendance.import',
  hasPricingGrant: () => true,
  importSchema: hrAttendancePunchRowSchema,
  exportFilterSchema,
  columns: COLUMNS,

  async loadLookups() {
    return {
      directions: [...hrAttendanceDirectionValues],
    };
  },

  async validateBatch(executor: DatabaseExecutor, principal: AuthenticatedPrincipal, rows) {
    const errors: ValidationErrorEntry[] = [];
    const prepared: Array<
      PreparedImportAction<z.infer<typeof hrAttendancePunchRowSchema> & { __meta?: PunchPreparedMeta }>
    > = [];

    const [empRows, shiftRows, lockRows] = await Promise.all([
      executor
        .select({
          id: hrEmployees.id,
          employeeCode: hrEmployees.employeeCode,
          biometricUserId: hrEmployees.biometricUserId,
          joiningDate: hrEmployees.joiningDate,
          exitDate: hrEmployees.exitDate,
          defaultShiftId: hrEmployees.defaultShiftId,
        })
        .from(hrEmployees)
        .where(eq(hrEmployees.companyId, principal.companyId)),
      executor
        .select()
        .from(hrShifts)
        .where(eq(hrShifts.companyId, principal.companyId)),
      executor
        .select({
          year: hrAttendanceMonthLocks.year,
          month: hrAttendanceMonthLocks.month,
          status: hrAttendanceMonthLocks.status,
        })
        .from(hrAttendanceMonthLocks)
        .where(
          and(
            eq(hrAttendanceMonthLocks.companyId, principal.companyId),
            eq(hrAttendanceMonthLocks.status, 'locked'),
          ),
        ),
    ]);

    const byCode = new Map(empRows.map((e) => [e.employeeCode.trim().toUpperCase(), e]));
    const byBio = new Map<string, (typeof empRows)[number]>();
    for (const e of empRows) {
      if (e.biometricUserId) {
        byBio.set(e.biometricUserId.trim(), e);
      }
    }

    const defaultShift =
      shiftRows.find((s) => s.isDefault && s.isActive) ??
      shiftRows.find((s) => s.isActive) ?? {
        startTime: '09:30',
        endTime: '18:30',
        isOvernight: false,
      };
    const shiftMap = new Map(shiftRows.map((s) => [s.id, s]));
    const lockedMonths = new Set(lockRows.map((l) => formatYearMonthKey(l.year, l.month)));

    const maxAllowedMs = Date.now() + 5 * 60_000;

    type PreParsedRow = {
      rowNumber: number;
      rawValues: Record<string, string | null>;
      parsed: z.infer<typeof hrAttendancePunchRowSchema>;
      emp: (typeof empRows)[number];
      punchedAtDate: Date;
      attendanceDate: string;
      yearMonth: string;
    };

    const preParsed: PreParsedRow[] = [];
    let minTsMs = Infinity;
    let maxTsMs = -Infinity;
    const touchedEmpIds = new Set<string>();

    for (const row of rows) {
      const schemaRes = hrAttendancePunchRowSchema.safeParse({
        employeeCode: row.rawValues.employeeCode ?? undefined,
        biometricUserId: row.rawValues.biometricUserId ?? undefined,
        punchedAt: row.rawValues.punchedAt ?? '',
        direction: row.rawValues.direction ?? undefined,
        deviceLabel: row.rawValues.deviceLabel ?? undefined,
        notes: row.rawValues.notes ?? undefined,
      });

      if (!schemaRes.success) {
        for (const issue of schemaRes.error.issues) {
          const field = String(issue.path[0] ?? 'punchedAt');
          const col = COLUMNS.find((c) => c.field === field)?.header ?? field;
          errors.push(err(row.rowNumber, col, field, row.rawValues[field] ?? null, issue.message));
        }
        continue;
      }

      const parsed = schemaRes.data;
      const empByCode = parsed.employeeCode
        ? byCode.get(parsed.employeeCode.trim().toUpperCase())
        : undefined;
      const empByBio = parsed.biometricUserId
        ? byBio.get(parsed.biometricUserId.trim())
        : undefined;

      if (parsed.employeeCode && !empByCode) {
        errors.push(
          err(
            row.rowNumber,
            'Employee Code',
            'employeeCode',
            parsed.employeeCode,
            `Employee code "${parsed.employeeCode}" was not found.`,
          ),
        );
        continue;
      }
      if (parsed.biometricUserId && !empByBio) {
        errors.push(
          err(
            row.rowNumber,
            'Biometric User ID',
            'biometricUserId',
            parsed.biometricUserId,
            `Biometric User ID "${parsed.biometricUserId}" was not found.`,
          ),
        );
        continue;
      }
      if (empByCode && empByBio && empByCode.id !== empByBio.id) {
        errors.push(
          err(
            row.rowNumber,
            'Employee Code',
            'employeeCode',
            parsed.employeeCode ?? null,
            'Employee Code and Biometric User ID refer to two different employees.',
          ),
        );
        continue;
      }

      const emp = (empByCode ?? empByBio)!;
      const punchedAtDate = parseAttendanceTimestampIst(parsed.punchedAt);
      if (!punchedAtDate) {
        errors.push(
          err(
            row.rowNumber,
            'Punched At (IST)',
            'punchedAt',
            parsed.punchedAt,
            'Invalid IST timestamp. Expected YYYY-MM-DD HH:mm[:ss] or DD/MM/YYYY HH:mm[:ss].',
          ),
        );
        continue;
      }
      if (punchedAtDate.getTime() > maxAllowedMs) {
        errors.push(
          err(
            row.rowNumber,
            'Punched At (IST)',
            'punchedAt',
            parsed.punchedAt,
            'Attendance punch timestamp cannot be in the future.',
          ),
        );
        continue;
      }

      const empShift = (emp.defaultShiftId && shiftMap.get(emp.defaultShiftId)) || defaultShift;
      const attendanceDate = resolveAttendanceDate(punchedAtDate, empShift);

      if (attendanceDate < emp.joiningDate || (emp.exitDate && attendanceDate > emp.exitDate)) {
        errors.push(
          err(
            row.rowNumber,
            'Punched At (IST)',
            'punchedAt',
            parsed.punchedAt,
            `Attendance date ${attendanceDate} falls outside ${emp.employeeCode} employment dates.`,
          ),
        );
        continue;
      }

      const yearMonth = attendanceDate.slice(0, 7);
      minTsMs = Math.min(minTsMs, punchedAtDate.getTime());
      maxTsMs = Math.max(maxTsMs, punchedAtDate.getTime());
      touchedEmpIds.add(emp.id);

      preParsed.push({
        rowNumber: row.rowNumber,
        rawValues: row.rawValues,
        parsed,
        emp,
        punchedAtDate,
        attendanceDate,
        yearMonth,
      });
    }

    // Fetch existing punches bounded by file time window BEFORE locked-month validation
    const existingPunchKeys = new Set<string>();
    if (preParsed.length > 0 && touchedEmpIds.size > 0 && Number.isFinite(minTsMs)) {
      const empIdArr = [...touchedEmpIds];
      const existingPunches = await executor
        .select({
          employeeId: hrAttendancePunches.employeeId,
          punchedAt: hrAttendancePunches.punchedAt,
        })
        .from(hrAttendancePunches)
        .where(
          and(
            eq(hrAttendancePunches.companyId, principal.companyId),
            inArray(hrAttendancePunches.employeeId, empIdArr),
            gte(hrAttendancePunches.punchedAt, new Date(minTsMs)),
            lte(hrAttendancePunches.punchedAt, new Date(maxTsMs)),
          ),
        );
      for (const p of existingPunches) {
        existingPunchKeys.add(`${p.employeeId}:${p.punchedAt.toISOString()}`);
      }
    }

    const seenKeys = new Set<string>();
    for (const item of preParsed) {
      const dedupKey = `${item.emp.id}:${item.punchedAtDate.toISOString()}`;
      const isDuplicate = seenKeys.has(dedupKey) || existingPunchKeys.has(dedupKey);
      seenKeys.add(dedupKey);

      if (!isDuplicate && lockedMonths.has(item.yearMonth)) {
        errors.push(
          err(
            item.rowNumber,
            'Punched At (IST)',
            'punchedAt',
            item.parsed.punchedAt,
            `Month ${item.yearMonth} is locked. Unlock the month before importing net-new punches.`,
          ),
        );
        continue;
      }

      const istFormatted = formatIstTimestampString(item.punchedAtDate);
      prepared.push({
        rowNumber: item.rowNumber,
        action: isDuplicate ? 'update' : 'create',
        key: `${item.emp.employeeCode} · ${istFormatted}`,
        summary: isDuplicate
          ? `Duplicate skipped (${item.emp.employeeCode} at ${istFormatted})`
          : `New punch (${item.emp.employeeCode} at ${istFormatted})`,
        parsed: {
          ...item.parsed,
          __meta: {
            resolvedEmployeeId: item.emp.id,
            resolvedEmployeeCode: item.emp.employeeCode,
            punchedAtDate: item.punchedAtDate,
            attendanceDate: item.attendanceDate,
            yearMonth: item.yearMonth,
            isDuplicate,
          },
        },
        rawValues: item.rawValues,
      });
    }

    return { errors, prepared };
  },

  async commitRow() {
    // commitBatch handles chunked insert + multi-month lock + recalculation
    return 'created';
  },

  async commitBatch(
    tx: DataExchangeTransaction,
    principal: AuthenticatedPrincipal,
    items,
  ) {
    type PreparedWithMeta = z.infer<typeof hrAttendancePunchRowSchema> & {
      __meta?: PunchPreparedMeta;
    };
    const typedItems = items as ReadonlyArray<PreparedImportAction<PreparedWithMeta>>;
    const netNew = typedItems.filter((i) => i.parsed.__meta && !i.parsed.__meta.isDuplicate);
    const skippedCount = typedItems.length - netNew.length;
    if (netNew.length === 0) {
      return { created: 0, updated: skippedCount };
    }

    const repo = createAttendanceRepository(tx);
    const sortedYearMonths = Array.from(
      new Set(netNew.map((i) => i.parsed.__meta!.yearMonth)),
    ).sort();

    // Acquire shared month advisory locks in sorted ascending order to avoid deadlocks
    for (const ym of sortedYearMonths) {
      await repo.acquireSharedMonthLock(tx, principal.companyId, ym);
      const y = Number(ym.slice(0, 4));
      const m = Number(ym.slice(5, 7));
      const lock = await repo.findMonthLock(principal.companyId, y, m);
      if (lock && lock.status === 'locked') {
        throw new AppError(
          'ATTENDANCE_MONTH_LOCKED',
          `Attendance for ${ym} was locked before import commit.`,
          409,
        );
      }
    }

    let created = 0;
    const touchedPairs = new Map<string, { employeeId: string; attendanceDate: string }>();

    for (let i = 0; i < netNew.length; i += PUNCH_BATCH_INSERT_SIZE) {
      const batch = netNew.slice(i, i + PUNCH_BATCH_INSERT_SIZE);
      const insertValues = batch.map((item) => {
        const meta = item.parsed.__meta!;
        touchedPairs.set(`${meta.resolvedEmployeeId}:${meta.attendanceDate}`, {
          employeeId: meta.resolvedEmployeeId,
          attendanceDate: meta.attendanceDate,
        });
        return {
          companyId: principal.companyId,
          employeeId: meta.resolvedEmployeeId,
          punchedAt: meta.punchedAtDate,
          attendanceDate: meta.attendanceDate,
          isDebounced: false,
          direction: item.parsed.direction,
          source: 'biometric_import' as const,
          deviceLabel: item.parsed.deviceLabel ?? null,
          notes: item.parsed.notes ?? null,
          createdByUserId: principal.userId,
        };
      });

      const inserted = await tx
        .insert(hrAttendancePunches)
        .values(insertValues)
        .onConflictDoNothing({
          target: [
            hrAttendancePunches.companyId,
            hrAttendancePunches.employeeId,
            hrAttendancePunches.punchedAt,
          ],
        })
        .returning({ id: hrAttendancePunches.id });
      created += inserted.length;
    }

    for (const pair of touchedPairs.values()) {
      await attendanceService.recomputeSingleEmployeeDayInTx(
        tx,
        principal.companyId,
        pair.employeeId,
        pair.attendanceDate,
      );
    }

    return {
      created,
      updated: skippedCount + (netNew.length - created),
    };
  },

  async exportRows(
    executor: DatabaseExecutor,
    principal: AuthenticatedPrincipal,
    filters,
    _includePricing,
    maxRows,
  ) {
    const conditions = [eq(hrAttendancePunches.companyId, principal.companyId)];

    let fromDate = filters.fromDate;
    let toDate = filters.toDate;
    if (filters.year && filters.month && !fromDate && !toDate) {
      const range = getMonthCalendarRange(filters.year, filters.month);
      fromDate = range.monthStart;
      toDate = range.monthEnd;
    }
    if (fromDate) conditions.push(gte(hrAttendancePunches.attendanceDate, fromDate));
    if (toDate) conditions.push(lte(hrAttendancePunches.attendanceDate, toDate));
    if (filters.employeeCode) {
      conditions.push(eq(hrEmployees.employeeCode, filters.employeeCode.trim()));
    }

    const rows = await executor
      .select({
        employeeCode: hrEmployees.employeeCode,
        biometricUserId: hrEmployees.biometricUserId,
        punchedAt: hrAttendancePunches.punchedAt,
        direction: hrAttendancePunches.direction,
        deviceLabel: hrAttendancePunches.deviceLabel,
        notes: hrAttendancePunches.notes,
      })
      .from(hrAttendancePunches)
      .innerJoin(hrEmployees, eq(hrEmployees.id, hrAttendancePunches.employeeId))
      .where(and(...conditions))
      .orderBy(asc(hrAttendancePunches.punchedAt))
      .limit(Math.max(maxRows, HR_PUNCH_MAX_IMPORT_ROWS));

    return rows.map((r) => ({
      employeeCode: r.employeeCode,
      biometricUserId: r.biometricUserId ?? '',
      punchedAt: formatIstTimestampString(r.punchedAt),
      direction: r.direction,
      deviceLabel: r.deviceLabel ?? '',
      notes: r.notes ?? '',
    }));
  },
};

export { MAX_IMPORT_ROWS };
