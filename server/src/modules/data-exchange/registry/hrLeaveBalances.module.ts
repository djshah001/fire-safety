import { Decimal } from 'decimal.js';
import { and, asc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { AppError, ForbiddenError } from '../../../core/errors/appError.js';
import { isAdministrator } from '../../../core/security/administrator.js';
import type { DatabaseExecutor } from '../../../infrastructure/database/db.js';
import {
  hrDepartments,
  hrEmployeeLeaveBalances,
  hrEmployees,
  hrLeaveBalanceLedger,
  hrLeaveTypes,
} from '../../../infrastructure/database/schema/hr.js';
import { hasPermission } from '../../auth/auth.middleware.js';
import type { AuthenticatedPrincipal } from '../../auth/auth.types.js';
import { calculateBalanceSummary } from '../../hr/leave.calculator.js';
import { createLeaveRepository } from '../../hr/leave.repository.js';
import { getIstCalendarParts } from '../../hr/attendance.calculator.js';
import { optionalTrimmedText } from '../dataExchange.schema.js';
import type {
  ColumnDef,
  DataExchangeModuleDefinition,
  DataExchangeTransaction,
  PreparedImportAction,
  ValidationErrorEntry,
} from '../dataExchange.types.js';
import { neutralizeSpreadsheetCell } from '../utils/excel-builder.js';

export const HR_LEAVE_BALANCES_MAX_IMPORT_ROWS = 5_000;

function parseHalfDayDecimal(raw: string, allowNegative: boolean): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (!/^-?\d+(?:\.\d)?$/.test(trimmed)) return null;
  let dec: Decimal;
  try {
    dec = new Decimal(trimmed);
  } catch {
    return null;
  }
  if (!allowNegative && dec.lt(0)) return null;
  if (!dec.times(2).isInteger()) return null;
  return dec.toFixed(1);
}

const hrLeaveBalanceImportRowSchema = z.object({
  employeeCode: z.string().trim().min(1, 'Employee code is required.').max(50),
  leaveTypeCode: z.string().trim().min(1, 'Leave type code is required.').max(30),
  leaveYear: z.coerce.number().int().min(2020).max(2100),
  openingDays: z.string().trim().min(1, 'Opening days is required.'),
  adjustedDays: optionalTrimmedText(20).transform((v) => v ?? '0.0'),
  reason: z.string().trim().min(3, 'Reason must be at least 3 characters.').max(500),
});

type ParsedBalanceRow = z.infer<typeof hrLeaveBalanceImportRowSchema>;

const exportBalanceFilterSchema = z.object({
  year: z.preprocess(
    (v) => (v === undefined || v === '' ? getIstCalendarParts(new Date()).year : Number(v)),
    z.number().int().min(2020).max(2100),
  ),
  leaveTypeCode: optionalTrimmedText(30),
  departmentId: z.string().uuid().optional(),
  branchId: z.string().uuid().optional(),
  search: optionalTrimmedText(100),
});

const hrLeaveBalanceColumns: ReadonlyArray<
  ColumnDef<'employeeCode' | 'leaveTypeCode' | 'leaveYear' | 'openingDays' | 'adjustedDays' | 'reason'>
> = [
  {
    field: 'employeeCode',
    header: 'Employee Code',
    required: true,
    width: 18,
    textFormat: true,
    exampleValue: 'EMP-001',
  },
  {
    field: 'leaveTypeCode',
    header: 'Leave Type Code',
    required: true,
    width: 18,
    textFormat: true,
    dropdownKey: 'leaveTypeCodes',
    exampleValue: 'CL',
  },
  {
    field: 'leaveYear',
    header: 'Leave Year',
    required: true,
    width: 12,
    numericBounds: { kind: 'whole', min: 2020, max: 2100 },
    exampleValue: String(getIstCalendarParts(new Date()).year),
  },
  {
    field: 'openingDays',
    header: 'Opening Days',
    required: true,
    width: 15,
    numericBounds: { kind: 'decimal', min: 0, max: 365 },
    exampleValue: '12.0',
  },
  {
    field: 'adjustedDays',
    header: 'Adjusted Days',
    required: false,
    width: 15,
    exampleValue: '0.0',
  },
  {
    field: 'reason',
    header: 'Reason',
    required: true,
    width: 32,
    exampleValue: 'Opening leave balance upload',
  },
];

function assertLeaveImportPermission(principal: AuthenticatedPrincipal) {
  if (!hasPermission(principal, 'hr.leave.manage') && !isAdministrator(principal)) {
    throw new ForbiddenError(
      'Importing leave balances requires both hr.leave.import and hr.leave.manage permissions.',
    );
  }
}

export const hrLeaveBalancesDataExchangeModule: DataExchangeModuleDefinition<
  typeof hrLeaveBalanceImportRowSchema,
  typeof exportBalanceFilterSchema
> = {
  moduleKey: 'hr-leave-balances',
  moduleGate: 'hr',
  displayName: 'HR Leave Balances',
  sheetName: 'Leave Balances',
  fileNamePrefix: 'hr-leave-balances',
  uniqueKeyLabel: 'Employee + Leave Type + Year',
  maxImportRows: HR_LEAVE_BALANCES_MAX_IMPORT_ROWS,
  exportPermission: 'hr.leave.export',
  importPermission: 'hr.leave.import',
  hasPricingGrant: () => false,
  importSchema: hrLeaveBalanceImportRowSchema,
  exportFilterSchema: exportBalanceFilterSchema,
  columns: hrLeaveBalanceColumns,

  async loadLookups(executor: DatabaseExecutor, companyId: string) {
    const types = await executor
      .select({ code: hrLeaveTypes.code })
      .from(hrLeaveTypes)
      .where(and(eq(hrLeaveTypes.companyId, companyId), eq(hrLeaveTypes.isActive, true)))
      .orderBy(asc(hrLeaveTypes.code));
    return {
      leaveTypeCodes: types.map((t) => t.code),
    };
  },

  async validateBatch(executor, principal, rows) {
    assertLeaveImportPermission(principal);

    const [empRows, leaveTypeRows, existingBalances] = await Promise.all([
      executor
        .select({
          id: hrEmployees.id,
          userId: hrEmployees.userId,
          employeeCode: hrEmployees.employeeCode,
          fullName: hrEmployees.fullName,
          employmentStatus: hrEmployees.employmentStatus,
        })
        .from(hrEmployees)
        .where(eq(hrEmployees.companyId, principal.companyId)),
      executor
        .select()
        .from(hrLeaveTypes)
        .where(eq(hrLeaveTypes.companyId, principal.companyId)),
      executor
        .select()
        .from(hrEmployeeLeaveBalances)
        .where(eq(hrEmployeeLeaveBalances.companyId, principal.companyId)),
    ]);

    const empByCode = new Map(empRows.map((e) => [e.employeeCode.toUpperCase(), e]));
    const leaveTypeByCode = new Map(leaveTypeRows.map((t) => [t.code.toUpperCase(), t]));
    const balByComposite = new Map(
      existingBalances.map((b) => [`${b.employeeId}:${b.leaveTypeId}:${b.leaveYear}`, b]),
    );

    const errors: ValidationErrorEntry[] = [];
    const prepared: Array<PreparedImportAction<ParsedBalanceRow>> = [];
    const seenKeys = new Set<string>();
    const isAdmin = isAdministrator(principal);

    for (const row of rows) {
      const schemaRes = hrLeaveBalanceImportRowSchema.safeParse(row.rawValues);
      if (!schemaRes.success) {
        const issue = schemaRes.error.issues[0];
        const field = String(issue?.path[0] ?? 'employeeCode');
        errors.push({
          rowNumber: row.rowNumber,
          column: field,
          field,
          value: row.rawValues[field] ?? null,
          message: issue?.message ?? 'Invalid row values.',
        });
        continue;
      }
      const data = schemaRes.data;
      const empCodeUpper = data.employeeCode.trim().toUpperCase();
      const ltCodeUpper = data.leaveTypeCode.trim().toUpperCase();
      const leaveYear = Number(data.leaveYear);

      const openingParsed = parseHalfDayDecimal(data.openingDays, false);
      if (!openingParsed) {
        errors.push({
          rowNumber: row.rowNumber,
          column: 'Opening Days',
          field: 'openingDays',
          value: data.openingDays,
          message: 'Opening days must be a non-negative 0.5-step number.',
        });
        continue;
      }

      const adjustedRaw = data.adjustedDays?.trim() ?? '';
      const adjustedParsed = adjustedRaw ? parseHalfDayDecimal(adjustedRaw, true) : '0.0';
      if (!adjustedParsed) {
        errors.push({
          rowNumber: row.rowNumber,
          column: 'Adjusted Days',
          field: 'adjustedDays',
          value: adjustedRaw || null,
          message: 'Adjusted days must be a valid 0.5-step number.',
        });
        continue;
      }

      const emp = empByCode.get(empCodeUpper);
      if (!emp) {
        errors.push({
          rowNumber: row.rowNumber,
          column: 'Employee Code',
          field: 'employeeCode',
          value: data.employeeCode,
          message: `Employee "${data.employeeCode}" not found.`,
        });
        continue;
      }
      if (emp.employmentStatus === 'exited') {
        errors.push({
          rowNumber: row.rowNumber,
          column: 'Employee Code',
          field: 'employeeCode',
          value: data.employeeCode,
          message: `Employee "${emp.employeeCode}" is exited and cannot be modified via import.`,
        });
        continue;
      }
      if (emp.userId === principal.userId && !isAdmin) {
        errors.push({
          rowNumber: row.rowNumber,
          column: 'Employee Code',
          field: 'employeeCode',
          value: data.employeeCode,
          message: 'Non-administrators cannot import or adjust their own leave balance.',
        });
        continue;
      }

      const leaveType = leaveTypeByCode.get(ltCodeUpper);
      if (!leaveType || !leaveType.isActive) {
        errors.push({
          rowNumber: row.rowNumber,
          column: 'Leave Type Code',
          field: 'leaveTypeCode',
          value: data.leaveTypeCode,
          message: `Active leave type "${data.leaveTypeCode}" not found.`,
        });
        continue;
      }

      const compositeKey = `${emp.id}:${leaveType.id}:${leaveYear}`;
      if (seenKeys.has(compositeKey)) {
        errors.push({
          rowNumber: row.rowNumber,
          column: 'Employee Code',
          field: 'employeeCode',
          value: `${emp.employeeCode} / ${leaveType.code} / ${leaveYear}`,
          message: 'Duplicate (employeeCode, leaveTypeCode, leaveYear) row in workbook.',
        });
        continue;
      }
      seenKeys.add(compositeKey);

      const existing = balByComposite.get(compositeKey) ?? null;
      const nextOpening = new Decimal(openingParsed);
      const nextAdjusted = new Decimal(adjustedParsed);

      if (existing) {
        const projectedPosted = nextOpening
          .plus(existing.accruedDays)
          .plus(existing.carryForwardDays)
          .plus(nextAdjusted)
          .minus(existing.usedDays);
        const projectedAvail = projectedPosted.minus(existing.pendingDays);
        if (!leaveType.allowNegativeBalance && projectedAvail.lt(0)) {
          errors.push({
            rowNumber: row.rowNumber,
            column: 'Opening Days',
            field: 'openingDays',
            value: nextOpening.toFixed(1),
            message: `Resulting available balance (${projectedAvail.toFixed(1)}) cannot be negative for ${leaveType.code}.`,
          });
          continue;
        }
      }

      prepared.push({
        rowNumber: row.rowNumber,
        action: existing ? 'update' : 'create',
        key: `${emp.employeeCode} / ${leaveType.code} / ${leaveYear}`,
        summary: `${emp.employeeCode} · ${leaveType.code} ${leaveYear} (Opening ${nextOpening.toFixed(1)}, Adj ${nextAdjusted.toFixed(1)})`,
        rawValues: row.rawValues,
        existingId: existing?.id,
        parsed: {
          employeeCode: emp.employeeCode,
          leaveTypeCode: leaveType.code,
          leaveYear,
          openingDays: nextOpening.toFixed(1),
          adjustedDays: nextAdjusted.toFixed(1),
          reason: data.reason.trim(),
        },
      });
    }

    return { errors, prepared };
  },

  async commitRow() {
    return 'updated';
  },

  async commitBatch(
    tx: DataExchangeTransaction,
    principal: AuthenticatedPrincipal,
    items: ReadonlyArray<PreparedImportAction<ParsedBalanceRow>>,
  ) {
    assertLeaveImportPermission(principal);
    if (items.length === 0) return { created: 0, updated: 0 };

    const repo = createLeaveRepository(tx);
    const [empRows, leaveTypeRows] = await Promise.all([
      tx
        .select({
          id: hrEmployees.id,
          userId: hrEmployees.userId,
          employeeCode: hrEmployees.employeeCode,
        })
        .from(hrEmployees)
        .where(eq(hrEmployees.companyId, principal.companyId)),
      tx.select().from(hrLeaveTypes).where(eq(hrLeaveTypes.companyId, principal.companyId)),
    ]);
    const empByCode = new Map(empRows.map((e) => [e.employeeCode.toUpperCase(), e]));
    const ltByCode = new Map(leaveTypeRows.map((t) => [t.code.toUpperCase(), t]));

    let created = 0;
    let updated = 0;

    // Strict Global Lock Order step 2: deterministic ascending order by (employeeId, leaveTypeId, leaveYear)
    const resolvedItems = items
      .map((item) => {
        const emp = empByCode.get(item.parsed.employeeCode.trim().toUpperCase())!;
        const lt = ltByCode.get(item.parsed.leaveTypeCode.trim().toUpperCase())!;
        return {
          existingId: item.existingId ?? null,
          employeeId: emp.id,
          employeeCode: emp.employeeCode,
          leaveTypeId: lt.id,
          leaveTypeCode: lt.code,
          allowNegativeBalance: lt.allowNegativeBalance,
          leaveYear: item.parsed.leaveYear,
          targetOpeningDays: item.parsed.openingDays,
          targetAdjustedDays: item.parsed.adjustedDays,
          reason: item.parsed.reason,
        };
      })
      .sort((a, b) =>
        `${a.employeeId}:${a.leaveTypeId}:${a.leaveYear}`.localeCompare(
          `${b.employeeId}:${b.leaveTypeId}:${b.leaveYear}`,
        ),
      );

    const targetIdsToLock = resolvedItems
      .map((i) => i.existingId)
      .filter((id): id is string => Boolean(id));
    if (targetIdsToLock.length > 0) {
      await tx
        .select()
        .from(hrEmployeeLeaveBalances)
        .where(
          and(
            eq(hrEmployeeLeaveBalances.companyId, principal.companyId),
            inArray(hrEmployeeLeaveBalances.id, targetIdsToLock),
          ),
        )
        .orderBy(asc(hrEmployeeLeaveBalances.id))
        .for('update');
    }

    for (const p of resolvedItems) {
      let bal = await repo.findAndLockBalance(
        tx,
        principal.companyId,
        p.employeeId,
        p.leaveTypeId,
        p.leaveYear,
      );
      if (!bal) {
        bal = await repo.ensureBalanceRow(tx, {
          companyId: principal.companyId,
          employeeId: p.employeeId,
          leaveTypeId: p.leaveTypeId,
          leaveYear: p.leaveYear,
        });
        created += 1;
      } else {
        updated += 1;
      }
      if (!bal) continue;

      const prevOpening = new Decimal(bal.openingDays);
      const prevAdjusted = new Decimal(bal.adjustedDays);
      const nextOpening = new Decimal(p.targetOpeningDays);
      const nextAdjusted = new Decimal(p.targetAdjustedDays);
      const openingDelta = nextOpening.minus(prevOpening);
      const adjustedDelta = nextAdjusted.minus(prevAdjusted);

      const projectedPosted = nextOpening
        .plus(bal.accruedDays)
        .plus(bal.carryForwardDays)
        .plus(nextAdjusted)
        .minus(bal.usedDays);
      const projectedAvail = projectedPosted.minus(bal.pendingDays);
      if (!p.allowNegativeBalance && projectedAvail.lt(0)) {
        throw new AppError(
          'INSUFFICIENT_LEAVE_BALANCE',
          `Balance update for ${p.employeeCode} (${p.leaveTypeCode} ${p.leaveYear}) would fall below pending/used leaves.`,
          422,
        );
      }

      // Compute running posted balance accurately across sequential opening/adjustment deltas
      const basePosted = calculateBalanceSummary(bal);
      let runningPosted = new Decimal(basePosted.postedBalance);

      if (!openingDelta.eq(0)) {
        await repo.updateBalanceNumbers(tx, principal.companyId, bal.id, {
          openingDays: nextOpening.toFixed(1),
        });
        runningPosted = runningPosted.plus(openingDelta);
        await repo.insertLedgerEntry(tx, {
          companyId: principal.companyId,
          balanceId: bal.id,
          employeeId: p.employeeId,
          leaveTypeId: p.leaveTypeId,
          leaveYear: p.leaveYear,
          entryType: 'opening',
          daysDelta: openingDelta.toFixed(1),
          balanceAfter: runningPosted.toFixed(1),
          reason: p.reason,
          createdByUserId: principal.userId,
        });
      }

      if (!adjustedDelta.eq(0)) {
        await repo.updateBalanceNumbers(tx, principal.companyId, bal.id, {
          adjustedDays: nextAdjusted.toFixed(1),
        });
        runningPosted = runningPosted.plus(adjustedDelta);
        await repo.insertLedgerEntry(tx, {
          companyId: principal.companyId,
          balanceId: bal.id,
          employeeId: p.employeeId,
          leaveTypeId: p.leaveTypeId,
          leaveYear: p.leaveYear,
          entryType: 'manual_adjustment',
          daysDelta: adjustedDelta.toFixed(1),
          balanceAfter: runningPosted.toFixed(1),
          reason: p.reason,
          createdByUserId: principal.userId,
        });
      }
    }

    // Ledger invariant safety net ensures hrLeaveBalanceLedger import isn't unused if zero rows wrote
    void hrLeaveBalanceLedger;
    return { created, updated };
  },

  async exportRows(executor, principal, rawFilters, _includePricing, maxRows) {
    const filters = exportBalanceFilterSchema.parse(rawFilters ?? {});
    const canReadAll =
      hasPermission(principal, 'hr.leave.manage') ||
      hasPermission(principal, 'hr.leave.read') ||
      isAdministrator(principal);

    let managerEmpId: string | null = null;
    if (!canReadAll) {
      const callerEmp = await createLeaveRepository(executor).findEmployeeByUserId(
        principal.companyId,
        principal.userId,
      );
      if (!callerEmp) return [];
      managerEmpId = callerEmp.id;
    }

    const conditions = [
      eq(hrEmployeeLeaveBalances.companyId, principal.companyId),
      eq(hrEmployeeLeaveBalances.leaveYear, filters.year),
    ];
    if (filters.leaveTypeCode) {
      conditions.push(eq(hrLeaveTypes.code, filters.leaveTypeCode.toUpperCase()));
    }
    if (filters.departmentId) {
      conditions.push(eq(hrEmployees.departmentId, filters.departmentId));
    }
    if (filters.branchId) {
      conditions.push(eq(hrEmployees.branchId, filters.branchId));
    }
    if (managerEmpId) {
      conditions.push(eq(hrEmployees.reportingManagerEmployeeId, managerEmpId));
    }
    if (filters.search) {
      const q = `%${filters.search}%`;
      conditions.push(
        or(ilike(hrEmployees.employeeCode, q), ilike(hrEmployees.fullName, q)) ?? sql`true`,
      );
    }

    const rows = await executor
      .select({
        employeeCode: hrEmployees.employeeCode,
        leaveTypeCode: hrLeaveTypes.code,
        leaveYear: hrEmployeeLeaveBalances.leaveYear,
        openingDays: hrEmployeeLeaveBalances.openingDays,
        adjustedDays: hrEmployeeLeaveBalances.adjustedDays,
        departmentName: hrDepartments.name,
      })
      .from(hrEmployeeLeaveBalances)
      .innerJoin(hrEmployees, eq(hrEmployees.id, hrEmployeeLeaveBalances.employeeId))
      .innerJoin(hrLeaveTypes, eq(hrLeaveTypes.id, hrEmployeeLeaveBalances.leaveTypeId))
      .leftJoin(hrDepartments, eq(hrDepartments.id, hrEmployees.departmentId))
      .where(and(...conditions))
      .orderBy(asc(hrEmployees.employeeCode), asc(hrLeaveTypes.code))
      .limit(maxRows);

    return rows.map((r) => ({
      employeeCode: neutralizeSpreadsheetCell(r.employeeCode),
      leaveTypeCode: neutralizeSpreadsheetCell(r.leaveTypeCode),
      leaveYear: r.leaveYear,
      openingDays: r.openingDays,
      adjustedDays: r.adjustedDays,
      reason: 'Balance export snapshot',
    }));
  },
};
