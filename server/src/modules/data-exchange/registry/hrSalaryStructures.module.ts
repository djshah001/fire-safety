import { Decimal } from 'decimal.js';
import { and, asc, desc, eq, ilike, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { ForbiddenError } from '../../../core/errors/appError.js';
import { isAdministrator } from '../../../core/security/administrator.js';
import type { DatabaseExecutor } from '../../../infrastructure/database/db.js';
import { hrEmployees, hrSalaryStructures } from '../../../infrastructure/database/schema/hr.js';
import { hasPermission } from '../../auth/auth.middleware.js';
import type { AuthenticatedPrincipal } from '../../auth/auth.types.js';
import { isBasicBelowFiftyPercent } from '../../hr/payroll.calculator.js';
import { createPayrollRepository } from '../../hr/payroll.repository.js';
import { recordAuditEvent } from '../../platform/auditWriter.js';
import { optionalTrimmedText } from '../dataExchange.schema.js';
import type {
  ColumnDef,
  DataExchangeModuleDefinition,
  PreparedImportAction,
  ValidationErrorEntry,
} from '../dataExchange.types.js';
import { neutralizeSpreadsheetCell } from '../utils/excel-builder.js';

const FIRST_OF_MONTH_REGEX = /^\d{4}-(0[1-9]|1[0-2])-01$/;

function parseBooleanCell(raw: string | undefined, defaultValue: boolean): boolean | null {
  if (raw === undefined || raw.trim() === '') return defaultValue;
  const v = raw.trim().toLowerCase();
  if (v === 'true' || v === 'yes' || v === '1' || v === 'y') return true;
  if (v === 'false' || v === 'no' || v === '0' || v === 'n') return false;
  return null;
}

function parseMoneyCell(raw: string | undefined, fallback = '0.00'): string | null {
  if (raw === undefined || raw.trim() === '') return fallback;
  const trimmed = raw.trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(trimmed)) return null;
  const d = new Decimal(trimmed);
  if (d.lt(0)) return null;
  return d.toFixed(2);
}

const hrSalaryStructureImportSchema = z.object({
  employeeCode: z.string().trim().min(1, 'Employee code is required.').max(50),
  effectiveFrom: z
    .string()
    .trim()
    .regex(FIRST_OF_MONTH_REGEX, 'Effective from date must be the 1st of a month (YYYY-MM-01).'),
  basicSalary: z.string().trim().min(1, 'Basic salary is required.'),
  dearnessAllowance: optionalTrimmedText(30).transform((v) => v ?? '0.00'),
  hra: optionalTrimmedText(30).transform((v) => v ?? '0.00'),
  conveyanceAllowance: optionalTrimmedText(30).transform((v) => v ?? '0.00'),
  specialAllowance: optionalTrimmedText(30).transform((v) => v ?? '0.00'),
  otherFixedAllowance: optionalTrimmedText(30).transform((v) => v ?? '0.00'),
  pfApplicable: optionalTrimmedText(10).transform((v) => v ?? 'false'),
  pfCappedAtCeiling: optionalTrimmedText(10).transform((v) => v ?? 'true'),
  epsEligible: optionalTrimmedText(10).transform((v) => v ?? 'true'),
  esicApplicable: optionalTrimmedText(10).transform((v) => v ?? 'false'),
  ptApplicable: optionalTrimmedText(10).transform((v) => v ?? 'false'),
  defaultPayoutMode: optionalTrimmedText(20).transform((v) => v ?? 'bank_transfer'),
});

type ParsedSalaryImportRow = z.infer<typeof hrSalaryStructureImportSchema>;

type ResolvedSalaryPayload = ParsedSalaryImportRow & {
  _employeeId: string;
  _employeeCode: string;
  _monthlyGross: string;
  _pfApplicableBool: boolean;
  _pfCappedBool: boolean;
  _epsEligibleBool: boolean;
  _esicApplicableBool: boolean;
  _ptApplicableBool: boolean;
  _payoutMode: 'bank_transfer' | 'cheque_cash';
};

const exportSalaryStructuresFilterSchema = z.object({
  activeOnly: z
    .preprocess((v) => (v === undefined ? true : v === true || v === 'true'), z.boolean())
    .default(true),
  search: optionalTrimmedText(100),
});

const hrSalaryStructureColumns: ReadonlyArray<
  ColumnDef<
    | 'employeeCode'
    | 'effectiveFrom'
    | 'basicSalary'
    | 'dearnessAllowance'
    | 'hra'
    | 'conveyanceAllowance'
    | 'specialAllowance'
    | 'otherFixedAllowance'
    | 'pfApplicable'
    | 'pfCappedAtCeiling'
    | 'epsEligible'
    | 'esicApplicable'
    | 'ptApplicable'
    | 'defaultPayoutMode'
  >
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
    field: 'effectiveFrom',
    header: 'Effective From',
    required: true,
    width: 16,
    dateFormat: true,
    exampleValue: `${new Date().getFullYear()}-04-01`,
  },
  {
    field: 'basicSalary',
    header: 'Basic Salary',
    required: true,
    width: 16,
    numericBounds: { kind: 'decimal', min: 0 },
    exampleValue: '15000.00',
  },
  {
    field: 'dearnessAllowance',
    header: 'Dearness Allowance',
    width: 18,
    numericBounds: { kind: 'decimal', min: 0 },
    exampleValue: '0.00',
  },
  {
    field: 'hra',
    header: 'HRA',
    width: 14,
    numericBounds: { kind: 'decimal', min: 0 },
    exampleValue: '6000.00',
  },
  {
    field: 'conveyanceAllowance',
    header: 'Conveyance Allowance',
    width: 20,
    numericBounds: { kind: 'decimal', min: 0 },
    exampleValue: '0.00',
  },
  {
    field: 'specialAllowance',
    header: 'Special Allowance',
    width: 18,
    numericBounds: { kind: 'decimal', min: 0 },
    exampleValue: '4000.00',
  },
  {
    field: 'otherFixedAllowance',
    header: 'Other Fixed Allowance',
    width: 20,
    numericBounds: { kind: 'decimal', min: 0 },
    exampleValue: '0.00',
  },
  {
    field: 'pfApplicable',
    header: 'PF Applicable',
    width: 15,
    dropdownKey: 'booleanFlags',
    exampleValue: 'true',
  },
  {
    field: 'pfCappedAtCeiling',
    header: 'PF Capped At Ceiling',
    width: 20,
    dropdownKey: 'booleanFlags',
    exampleValue: 'true',
  },
  {
    field: 'epsEligible',
    header: 'EPS Eligible',
    width: 15,
    dropdownKey: 'booleanFlags',
    exampleValue: 'true',
  },
  {
    field: 'esicApplicable',
    header: 'ESIC Applicable',
    width: 16,
    dropdownKey: 'booleanFlags',
    exampleValue: 'false',
  },
  {
    field: 'ptApplicable',
    header: 'PT Applicable',
    width: 15,
    dropdownKey: 'booleanFlags',
    exampleValue: 'true',
  },
  {
    field: 'defaultPayoutMode',
    header: 'Default Payout Mode',
    width: 20,
    dropdownKey: 'payoutModes',
    exampleValue: 'bank_transfer',
  },
];

function assertSalaryImportPermissions(principal: AuthenticatedPrincipal) {
  if (isAdministrator(principal)) return;
  if (
    !hasPermission(principal, 'hr.payroll.prepare') ||
    !hasPermission(principal, 'hr.employee.sensitive.read')
  ) {
    throw new ForbiddenError(
      'Importing salary structures requires hr.payroll.import, hr.payroll.prepare, and hr.employee.sensitive.read permissions.',
    );
  }
}

export const hrSalaryStructuresDataExchangeModule: DataExchangeModuleDefinition<
  typeof hrSalaryStructureImportSchema,
  typeof exportSalaryStructuresFilterSchema
> = {
  moduleKey: 'hr-salary-structures',
  moduleGate: 'hr',
  displayName: 'HR Salary Structures',
  sheetName: 'Salary Structures',
  fileNamePrefix: 'hr-salary-structures',
  uniqueKeyLabel: 'Employee Code + Effective From',
  maxImportRows: 2_000,
  exportPermission: 'hr.payroll.export',
  importPermission: 'hr.payroll.import',
  hasPricingGrant: () => false,
  importSchema: hrSalaryStructureImportSchema,
  exportFilterSchema: exportSalaryStructuresFilterSchema,
  columns: hrSalaryStructureColumns,

  async loadLookups() {
    return {
      booleanFlags: ['true', 'false'],
      payoutModes: ['bank_transfer', 'cheque_cash'],
    };
  },

  async validateBatch(executor, principal, rows) {
    assertSalaryImportPermissions(principal);

    const repo = createPayrollRepository(executor);
    const [empRows, existingStructures, lastPaidEnd] = await Promise.all([
      executor
        .select({
          id: hrEmployees.id,
          userId: hrEmployees.userId,
          employeeCode: hrEmployees.employeeCode,
          fullName: hrEmployees.fullName,
        })
        .from(hrEmployees)
        .where(eq(hrEmployees.companyId, principal.companyId)),
      executor
        .select()
        .from(hrSalaryStructures)
        .where(
          and(
            eq(hrSalaryStructures.companyId, principal.companyId),
            eq(hrSalaryStructures.isActive, true),
          ),
        ),
      repo.findLastApprovedOrPaidMonthEnd(principal.companyId),
    ]);

    const empByCode = new Map(empRows.map((e) => [e.employeeCode.toUpperCase(), e]));
    const structByEmpEff = new Map(
      existingStructures.map((s) => [`${s.employeeId}:${s.effectiveFrom}`, s]),
    );

    const errors: ValidationErrorEntry[] = [];
    const prepared: Array<PreparedImportAction<ParsedSalaryImportRow>> = [];
    const seenKeys = new Set<string>();
    const isAdmin = isAdministrator(principal);

    for (const row of rows) {
      const parsed = hrSalaryStructureImportSchema.safeParse(row.rawValues);
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        const field = String(issue?.path[0] ?? 'employeeCode');
        errors.push({
          rowNumber: row.rowNumber,
          column: field,
          field,
          value: row.rawValues[field] ?? null,
          message: issue?.message ?? 'Invalid row.',
        });
        continue;
      }

      const d = parsed.data;
      const empCodeUpper = d.employeeCode.toUpperCase();
      const emp = empByCode.get(empCodeUpper);
      if (!emp) {
        errors.push({
          rowNumber: row.rowNumber,
          column: 'Employee Code',
          field: 'employeeCode',
          value: d.employeeCode,
          message: `Employee "${d.employeeCode}" was not found.`,
        });
        continue;
      }

      if (!isAdmin && emp.userId !== null && emp.userId === principal.userId) {
        errors.push({
          rowNumber: row.rowNumber,
          column: 'Employee Code',
          field: 'employeeCode',
          value: d.employeeCode,
          message: 'Non-administrators cannot import or modify their own salary structure.',
        });
        continue;
      }

      if (lastPaidEnd && d.effectiveFrom <= lastPaidEnd) {
        errors.push({
          rowNumber: row.rowNumber,
          column: 'Effective From',
          field: 'effectiveFrom',
          value: d.effectiveFrom,
          message: `Effective from ${d.effectiveFrom} falls within approved/paid payroll ending ${lastPaidEnd}.`,
        });
        continue;
      }

      const compositeKey = `${emp.id}:${d.effectiveFrom}`;
      if (seenKeys.has(compositeKey)) {
        errors.push({
          rowNumber: row.rowNumber,
          column: 'Effective From',
          field: 'effectiveFrom',
          value: `${d.employeeCode} / ${d.effectiveFrom}`,
          message: 'Duplicate employeeCode + effectiveFrom row in workbook.',
        });
        continue;
      }
      seenKeys.add(compositeKey);

      const basic = parseMoneyCell(d.basicSalary, 'invalid');
      const da = parseMoneyCell(d.dearnessAllowance, '0.00');
      const hra = parseMoneyCell(d.hra, '0.00');
      const conv = parseMoneyCell(d.conveyanceAllowance, '0.00');
      const spec = parseMoneyCell(d.specialAllowance, '0.00');
      const other = parseMoneyCell(d.otherFixedAllowance, '0.00');
      if (!basic || !da || !hra || !conv || !spec || !other) {
        errors.push({
          rowNumber: row.rowNumber,
          column: 'Basic Salary',
          field: 'basicSalary',
          value: d.basicSalary,
          message: 'Salary components must be non-negative decimals with up to 2 decimal places.',
        });
        continue;
      }

      const monthlyGrossDec = new Decimal(basic)
        .plus(da)
        .plus(hra)
        .plus(conv)
        .plus(spec)
        .plus(other);
      if (monthlyGrossDec.lte(0)) {
        errors.push({
          rowNumber: row.rowNumber,
          column: 'Basic Salary',
          field: 'basicSalary',
          value: d.basicSalary,
          message: 'Monthly gross salary must be greater than zero.',
        });
        continue;
      }

      const pfBool = parseBooleanCell(d.pfApplicable, false);
      const pfCapBool = parseBooleanCell(d.pfCappedAtCeiling, true);
      const epsBool = parseBooleanCell(d.epsEligible, true);
      const esicBool = parseBooleanCell(d.esicApplicable, false);
      const ptBool = parseBooleanCell(d.ptApplicable, false);
      if (
        pfBool === null ||
        pfCapBool === null ||
        epsBool === null ||
        esicBool === null ||
        ptBool === null
      ) {
        errors.push({
          rowNumber: row.rowNumber,
          column: 'PF Applicable',
          field: 'pfApplicable',
          value: d.pfApplicable,
          message: 'Boolean flags must be true or false.',
        });
        continue;
      }

      const payoutRaw = d.defaultPayoutMode.trim().toLowerCase();
      if (payoutRaw !== 'bank_transfer' && payoutRaw !== 'cheque_cash') {
        errors.push({
          rowNumber: row.rowNumber,
          column: 'Default Payout Mode',
          field: 'defaultPayoutMode',
          value: d.defaultPayoutMode,
          message: 'Default Payout Mode must be bank_transfer or cheque_cash.',
        });
        continue;
      }

      const existing = structByEmpEff.get(compositeKey);
      if (existing) {
        const locked = await repo.isSalaryStructureLockedInPayroll(principal.companyId, existing.id);
        if (locked) {
          errors.push({
            rowNumber: row.rowNumber,
            column: 'Effective From',
            field: 'effectiveFrom',
            value: d.effectiveFrom,
            message: 'Existing salary structure is referenced by a submitted/approved/paid payroll run.',
          });
          continue;
        }
      }

      const resolved: ResolvedSalaryPayload = {
        ...d,
        basicSalary: basic,
        dearnessAllowance: da,
        hra,
        conveyanceAllowance: conv,
        specialAllowance: spec,
        otherFixedAllowance: other,
        _employeeId: emp.id,
        _employeeCode: emp.employeeCode,
        _monthlyGross: monthlyGrossDec.toFixed(2),
        _pfApplicableBool: pfBool,
        _pfCappedBool: pfCapBool,
        _epsEligibleBool: epsBool,
        _esicApplicableBool: esicBool,
        _ptApplicableBool: ptBool,
        _payoutMode: payoutRaw,
      };

      const warnLowBasic = isBasicBelowFiftyPercent(basic, da, resolved._monthlyGross)
        ? ' [Basic+DA < 50%]'
        : '';

      prepared.push({
        rowNumber: row.rowNumber,
        action: existing ? 'update' : 'create',
        key: `${emp.employeeCode}:${d.effectiveFrom}`,
        summary: `${emp.employeeCode} (${d.effectiveFrom}) · Gross INR ${resolved._monthlyGross}${warnLowBasic}`,
        parsed: resolved,
        existingId: existing?.id,
        existingVersion: existing?.rowVersion,
        rawValues: row.rawValues,
      });
    }

    return { errors, prepared };
  },

  async commitRow(tx, principal, item, requestId) {
    const p = item.parsed as ResolvedSalaryPayload;
    const repo = createPayrollRepository(tx);

    if (item.action === 'update' && item.existingId && item.existingVersion) {
      await repo.updateSalaryStructure(principal.companyId, item.existingId, item.existingVersion, {
        basicSalary: p.basicSalary,
        dearnessAllowance: p.dearnessAllowance,
        hra: p.hra,
        conveyanceAllowance: p.conveyanceAllowance,
        specialAllowance: p.specialAllowance,
        otherFixedAllowance: p.otherFixedAllowance,
        monthlyGross: p._monthlyGross,
        pfApplicable: p._pfApplicableBool,
        pfCappedAtCeiling: p._pfCappedBool,
        epsEligible: p._epsEligibleBool,
        esicApplicable: p._esicApplicableBool,
        ptApplicable: p._ptApplicableBool,
        defaultPayoutMode: p._payoutMode,
        updatedByUserId: principal.userId,
      });
      await recordAuditEvent(tx, {
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'hr.salary_structure_imported_update',
        targetType: 'hr_salary_structure',
        targetId: item.existingId,
        requestId,
        metadata: {
          employeeCode: p._employeeCode,
          effectiveFrom: p.effectiveFrom,
          monthlyGross: p._monthlyGross,
        },
      });
      return 'updated';
    }

    const created = await repo.insertSalaryStructure({
      companyId: principal.companyId,
      employeeId: p._employeeId,
      effectiveFrom: p.effectiveFrom,
      basicSalary: p.basicSalary,
      dearnessAllowance: p.dearnessAllowance,
      hra: p.hra,
      conveyanceAllowance: p.conveyanceAllowance,
      specialAllowance: p.specialAllowance,
      otherFixedAllowance: p.otherFixedAllowance,
      monthlyGross: p._monthlyGross,
      pfApplicable: p._pfApplicableBool,
      pfCappedAtCeiling: p._pfCappedBool,
      epsEligible: p._epsEligibleBool,
      esicApplicable: p._esicApplicableBool,
      isDisabledEmployee: false,
      ptApplicable: p._ptApplicableBool,
      defaultPayoutMode: p._payoutMode,
      isActive: true,
      createdByUserId: principal.userId,
      updatedByUserId: principal.userId,
    });
    await recordAuditEvent(tx, {
      companyId: principal.companyId,
      actorUserId: principal.userId,
      action: 'hr.salary_structure_imported_create',
      targetType: 'hr_salary_structure',
      targetId: created.id,
      requestId,
      metadata: {
        employeeCode: p._employeeCode,
        effectiveFrom: p.effectiveFrom,
        monthlyGross: p._monthlyGross,
      },
    });
    return 'created';
  },

  async commitBatch(tx, principal, items, requestId) {
    assertSalaryImportPermissions(principal);
    const sorted = [...items].sort((a, b) => {
      const pa = a.parsed as ResolvedSalaryPayload;
      const pb = b.parsed as ResolvedSalaryPayload;
      if (pa._employeeId !== pb._employeeId) {
        return pa._employeeId.localeCompare(pb._employeeId);
      }
      return pa.effectiveFrom.localeCompare(pb.effectiveFrom);
    });
    const uniqueEmpIds = Array.from(
      new Set(sorted.map((item) => (item.parsed as ResolvedSalaryPayload)._employeeId)),
    ).sort();
    for (const empId of uniqueEmpIds) {
      const lockKey = `hr-salary-struct:${principal.companyId}:${empId}`;
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`);
    }

    let created = 0;
    let updated = 0;
    for (const item of sorted) {
      const res = await this.commitRow(tx, principal, item, requestId);
      if (res === 'created') created += 1;
      else updated += 1;
    }
    return { created, updated };
  },

  async exportRows(
    executor: DatabaseExecutor,
    principal: AuthenticatedPrincipal,
    rawFilters,
    _includePricing,
    maxRows,
    requestId,
  ) {
    const filters = exportSalaryStructuresFilterSchema.parse(rawFilters ?? {});
    const conditions = [eq(hrSalaryStructures.companyId, principal.companyId)];
    if (filters.activeOnly) {
      conditions.push(eq(hrSalaryStructures.isActive, true));
    }
    if (filters.search) {
      const q = `%${filters.search}%`;
      conditions.push(
        or(ilike(hrEmployees.employeeCode, q), ilike(hrEmployees.fullName, q))!,
      );
    }

    const rows = await executor
      .select({
        structure: hrSalaryStructures,
        employeeCode: hrEmployees.employeeCode,
      })
      .from(hrSalaryStructures)
      .innerJoin(hrEmployees, eq(hrEmployees.id, hrSalaryStructures.employeeId))
      .where(and(...conditions))
      .orderBy(asc(hrEmployees.employeeCode), desc(hrSalaryStructures.effectiveFrom))
      .limit(maxRows);

    if (typeof executor.insert === 'function') {
      await recordAuditEvent(executor, {
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'hr.salary_structure.exported',
        targetType: 'hr_salary_structure',
        targetId: null,
        requestId: requestId ?? 'data-exchange-export',
        metadata: {
          module: 'hr-salary-structures',
          exportedRowCount: rows.length,
          activeOnly: filters.activeOnly,
          hasSearchFilter: Boolean(filters.search),
        },
      });
    }

    return rows.map((r) => ({
      employeeCode: neutralizeSpreadsheetCell(r.employeeCode),
      effectiveFrom: r.structure.effectiveFrom,
      basicSalary: r.structure.basicSalary,
      dearnessAllowance: r.structure.dearnessAllowance,
      hra: r.structure.hra,
      conveyanceAllowance: r.structure.conveyanceAllowance,
      specialAllowance: r.structure.specialAllowance,
      otherFixedAllowance: r.structure.otherFixedAllowance,
      pfApplicable: r.structure.pfApplicable ? 'true' : 'false',
      pfCappedAtCeiling: r.structure.pfCappedAtCeiling ? 'true' : 'false',
      epsEligible: r.structure.epsEligible ? 'true' : 'false',
      esicApplicable: r.structure.esicApplicable ? 'true' : 'false',
      ptApplicable: r.structure.ptApplicable ? 'true' : 'false',
      defaultPayoutMode: r.structure.defaultPayoutMode,
    }));
  },
};
