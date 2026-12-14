import { z } from 'zod';
import { ForbiddenError } from '../../../core/errors/appError.js';
import {
  hrEmploymentStatusValues,
  hrEmploymentTypeValues,
} from '../../../infrastructure/database/schema/hr.js';
import { createAuthRepository } from '../../../modules/auth/auth.repository.js';
import { hasPermission } from '../../../modules/auth/auth.middleware.js';
import {
  AADHAAR_LAST4_REGEX,
  IFSC_REGEX,
  PAN_REGEX,
  hrEmployeeListQuerySchema,
  isValidIsoDate,
} from '../../../modules/hr/hr.schemas.js';
import {
  hrService,
  isMaskedBankPlaceholder,
  maskLast4,
  maskPan,
} from '../../../modules/hr/hr.service.js';
import { getBusinessDayString } from '../../../modules/platform/platform.businessDays.js';
import {
  CODE_REGEX,
  optionalTrimmedText,
  optionalUppercaseText,
} from '../dataExchange.schema.js';
import { createDataExchangeRepository } from '../dataExchange.repository.js';
import type {
  ColumnDef,
  DataExchangeModuleDefinition,
  PreparedImportAction,
  ValidationErrorEntry,
} from '../dataExchange.types.js';

const SENSITIVE_FIELDS = [
  'pan',
  'aadhaarLast4',
  'pfUan',
  'esicNumber',
  'bankAccountHolderName',
  'bankName',
  'bankBranch',
  'bankAccountNumber',
  'bankIfscCode',
  'upiId',
] as const;

const BANK_FIELDS = [
  'bankAccountHolderName',
  'bankName',
  'bankBranch',
  'bankAccountNumber',
  'bankIfscCode',
  'upiId',
] as const;

const optionalDateText = z
  .string()
  .trim()
  .max(10)
  .nullish()
  .transform((v) => {
    const trimmed = v?.trim();
    return trimmed ? trimmed : undefined;
  })
  .refine((v) => !v || isValidIsoDate(v), 'Date must use YYYY-MM-DD format.');

export const hrEmployeeExchangeSchema = z
  .object({
    employeeCode: z
      .string()
      .trim()
      .min(1, 'Employee Code is required.')
      .max(50, 'Employee Code must be at most 50 characters.')
      .regex(CODE_REGEX, 'Use letters, numbers, hyphens, or underscores only.')
      .transform((v) => v.toUpperCase()),
    fullName: z
      .string()
      .trim()
      .min(2, 'Full Name must be 2–160 characters.')
      .max(160, 'Full Name must be at most 160 characters.'),
    employmentType: z
      .string()
      .trim()
      .min(1, 'Employment Type is required.')
      .transform((v) => v.toLowerCase())
      .pipe(z.enum(hrEmploymentTypeValues)),
    employmentStatus: z
      .string()
      .trim()
      .nullish()
      .transform((v) => (v ? v.toLowerCase() : undefined))
      .pipe(z.enum(hrEmploymentStatusValues).optional()),
    joiningDate: z
      .string()
      .trim()
      .min(1, 'Joining Date is required.')
      .refine(isValidIsoDate, 'Joining Date must use YYYY-MM-DD format.'),
    exitDate: optionalDateText,
    biometricUserId: optionalTrimmedText(64),
    linkedUserEmail: optionalTrimmedText(254).refine(
      (v) => !v || z.email().safeParse(v).success,
      'Enter a valid linked ERP user email.',
    ),
    branchCode: optionalUppercaseText(32),
    departmentCode: optionalUppercaseText(30),
    designationCode: optionalUppercaseText(30),
    shiftCode: optionalUppercaseText(30),
    reportingManagerCode: optionalUppercaseText(50),
    workEmail: optionalTrimmedText(180).refine(
      (v) => !v || z.email().safeParse(v).success,
      'Enter a valid work email address.',
    ),
    phone: optionalTrimmedText(20),
    pan: optionalUppercaseText(10).refine(
      (v) => !v || PAN_REGEX.test(v),
      'PAN must match format AAAAA9999A.',
    ),
    aadhaarLast4: optionalTrimmedText(20).superRefine((val, ctx) => {
      if (!val) return;
      if (/^[0-9]{12}$/.test(val)) {
        ctx.addIssue({
          code: 'custom',
          message: 'Provide only the last 4 digits of Aadhaar (never the full 12-digit number).',
        });
        return;
      }
      if (!AADHAAR_LAST4_REGEX.test(val)) {
        ctx.addIssue({
          code: 'custom',
          message: 'Aadhaar Last 4 must be exactly 4 numeric digits.',
        });
      }
    }),
    pfUan: optionalTrimmedText(20),
    esicNumber: optionalTrimmedText(30),
    bankAccountHolderName: optionalTrimmedText(160),
    bankName: optionalTrimmedText(120),
    bankBranch: optionalTrimmedText(120),
    bankAccountNumber: optionalTrimmedText(40).refine(
      (v) => !v || v.replace(/\s+/g, '').length >= 4,
      'Bank account number must be at least 4 characters.',
    ),
    bankIfscCode: optionalUppercaseText(11).refine(
      (v) => !v || IFSC_REGEX.test(v),
      'IFSC code must be 11 characters (e.g. SBIN0001234).',
    ),
    upiId: optionalTrimmedText(100),
  })
  .superRefine((data, ctx) => {
    if (data.employmentStatus === 'exited' && !data.exitDate) {
      ctx.addIssue({
        code: 'custom',
        path: ['exitDate'],
        message: 'Exit Date is required when Employment Status is exited.',
      });
    }
    if (data.exitDate && data.exitDate < data.joiningDate) {
      ctx.addIssue({
        code: 'custom',
        path: ['exitDate'],
        message: 'Exit Date must be on or after Joining Date.',
      });
    }
    if (data.reportingManagerCode && data.reportingManagerCode === data.employeeCode) {
      ctx.addIssue({
        code: 'custom',
        path: ['reportingManagerCode'],
        message: 'An employee cannot report to themselves.',
      });
    }
  });

export type HrEmployeeExchangeInput = z.infer<typeof hrEmployeeExchangeSchema>;

const hrEmployeeColumns: ReadonlyArray<
  ColumnDef<Extract<keyof HrEmployeeExchangeInput, string>>
> = [
  {
    field: 'employeeCode',
    header: 'Employee Code',
    width: 20,
    required: true,
    textFormat: true,
    exampleValue: 'EMP-001',
  },
  {
    field: 'fullName',
    header: 'Full Name',
    width: 28,
    required: true,
    exampleValue: 'Aarav Mehta',
  },
  {
    field: 'employmentType',
    header: 'Employment Type',
    width: 20,
    required: true,
    dropdownKey: 'employmentTypes',
    exampleValue: 'permanent',
  },
  {
    field: 'employmentStatus',
    header: 'Employment Status',
    width: 20,
    dropdownKey: 'employmentStatuses',
    exampleValue: 'active',
  },
  {
    field: 'joiningDate',
    header: 'Joining Date',
    width: 16,
    required: true,
    dateFormat: true,
    exportType: 'date',
    exampleValue: '2026-12-01',
    getExampleValue: () => getBusinessDayString(new Date()),
  },
  {
    field: 'exitDate',
    header: 'Exit Date',
    width: 16,
    dateFormat: true,
    exportType: 'date',
    exampleValue: '',
  },
  {
    field: 'biometricUserId',
    header: 'Biometric User ID',
    width: 20,
    textFormat: true,
    exampleValue: '0042',
    description: 'Hardware-agnostic biometric clock ID (Text @ to preserve leading zeros; never reused).',
  },
  {
    field: 'linkedUserEmail',
    header: 'Linked User Email',
    width: 30,
    exampleValue: 'aarav.mehta@company.com',
  },
  {
    field: 'branchCode',
    header: 'Branch Code',
    width: 16,
    textFormat: true,
    dropdownKey: 'branches',
    exampleValue: 'MAIN',
  },
  {
    field: 'departmentCode',
    header: 'Department Code',
    width: 18,
    textFormat: true,
    dropdownKey: 'departments',
    exampleValue: 'SALES',
  },
  {
    field: 'designationCode',
    header: 'Designation Code',
    width: 18,
    textFormat: true,
    dropdownKey: 'designations',
    exampleValue: '',
  },
  {
    field: 'shiftCode',
    header: 'Shift Code',
    width: 16,
    textFormat: true,
    dropdownKey: 'shifts',
    exampleValue: 'GEN-DAY',
  },
  {
    field: 'reportingManagerCode',
    header: 'Reporting Manager Code',
    width: 22,
    textFormat: true,
    exampleValue: '',
  },
  {
    field: 'workEmail',
    header: 'Work Email',
    width: 28,
    exampleValue: 'aarav.mehta@company.com',
  },
  {
    field: 'phone',
    header: 'Phone',
    width: 18,
    textFormat: true,
    exampleValue: '9825012345',
  },
  {
    field: 'pan',
    header: 'PAN',
    width: 16,
    textFormat: true,
    pricingSensitive: true,
    sensitivityLabel: 'HR sensitive/bank',
    exampleValue: 'ABCDE1234F',
  },
  {
    field: 'aadhaarLast4',
    header: 'Aadhaar Last 4',
    width: 16,
    textFormat: true,
    pricingSensitive: true,
    sensitivityLabel: 'HR sensitive/bank',
    exampleValue: '4321',
  },
  {
    field: 'pfUan',
    header: 'PF UAN',
    width: 20,
    textFormat: true,
    pricingSensitive: true,
    sensitivityLabel: 'HR sensitive/bank',
    exampleValue: '100123456789',
  },
  {
    field: 'esicNumber',
    header: 'ESIC Number',
    width: 22,
    textFormat: true,
    pricingSensitive: true,
    sensitivityLabel: 'HR sensitive/bank',
    exampleValue: '',
  },
  {
    field: 'bankAccountHolderName',
    header: 'Bank Account Holder',
    width: 26,
    pricingSensitive: true,
    sensitivityLabel: 'HR sensitive/bank',
    exampleValue: 'Aarav Mehta',
  },
  {
    field: 'bankName',
    header: 'Bank Name',
    width: 22,
    pricingSensitive: true,
    sensitivityLabel: 'HR sensitive/bank',
    exampleValue: 'State Bank of India',
  },
  {
    field: 'bankBranch',
    header: 'Bank Branch',
    width: 18,
    pricingSensitive: true,
    sensitivityLabel: 'HR sensitive/bank',
    exampleValue: 'Alkapuri',
  },
  {
    field: 'bankAccountNumber',
    header: 'Bank Account Number',
    width: 22,
    textFormat: true,
    pricingSensitive: true,
    sensitivityLabel: 'HR sensitive/bank',
    exampleValue: '123456789012',
  },
  {
    field: 'bankIfscCode',
    header: 'Bank IFSC Code',
    width: 18,
    textFormat: true,
    pricingSensitive: true,
    sensitivityLabel: 'HR sensitive/bank',
    exampleValue: 'SBIN0001234',
  },
  {
    field: 'upiId',
    header: 'UPI ID',
    width: 22,
    pricingSensitive: true,
    sensitivityLabel: 'HR sensitive/bank',
    exampleValue: '',
  },
];

const columnByField = new Map(hrEmployeeColumns.map((c) => [c.field, c]));

export const hrEmployeesExportFilterSchema = hrEmployeeListQuerySchema.pick({
  employmentStatus: true,
  employmentType: true,
  departmentId: true,
  designationId: true,
  branchId: true,
  search: true,
  sort: true,
  direction: true,
});

function maskRawValueForPiiField(field: string, value: string | null): string | null {
  if (!value) return value;
  if (field === 'pan') return maskPan(value);
  if (field === 'bankAccountNumber') return maskLast4(value);
  return value;
}

export function sanitizeHrPreviewValues(
  rawValues: Record<string, string | null>,
): Record<string, string | null> {
  const sanitized = { ...rawValues };
  if ('pan' in sanitized && sanitized.pan) {
    sanitized.pan = maskPan(sanitized.pan);
  }
  if ('bankAccountNumber' in sanitized && sanitized.bankAccountNumber) {
    sanitized.bankAccountNumber = maskLast4(sanitized.bankAccountNumber);
  }
  return sanitized;
}

export function sanitizeHrErrorEntry(entry: ValidationErrorEntry): ValidationErrorEntry {
  if (entry.field === 'pan' || entry.field === 'bankAccountNumber') {
    return {
      ...entry,
      value: maskRawValueForPiiField(entry.field, entry.value),
    };
  }
  return entry;
}

type ResolvedHrImportMeta = {
  userId?: string;
  branchId?: string;
  departmentId?: string;
  designationId?: string;
  defaultShiftId?: string;
  reportingManagerCode?: string;
};

const resolvedMetaSymbol = Symbol('hrEmployeeMeta');

type PreparedHrEmployee = PreparedImportAction<HrEmployeeExchangeInput> & {
  [resolvedMetaSymbol]?: ResolvedHrImportMeta;
};

function topologicalSortPreparedEmployees(
  items: PreparedHrEmployee[],
): PreparedHrEmployee[] {
  const byCode = new Map(items.map((item) => [item.parsed.employeeCode, item]));
  const visited = new Set<string>();
  const ordered: PreparedHrEmployee[] = [];

  const visit = (item: PreparedHrEmployee) => {
    const code = item.parsed.employeeCode;
    if (visited.has(code)) return;
    visited.add(code);
    const mgrCode = item.parsed.reportingManagerCode;
    if (mgrCode && byCode.has(mgrCode)) {
      visit(byCode.get(mgrCode)!);
    }
    ordered.push(item);
  };

  for (const item of items) {
    visit(item);
  }
  return ordered;
}

export const hrEmployeesDataExchangeModule: DataExchangeModuleDefinition<
  typeof hrEmployeeExchangeSchema,
  typeof hrEmployeesExportFilterSchema
> = {
  moduleKey: 'hr-employees',
  moduleGate: 'hr',
  displayName: 'HR Employees',
  sheetName: 'HR Employees',
  fileNamePrefix: 'hr-employees',
  uniqueKeyLabel: 'Employee Code',
  exportPermission: 'hr.employee.export',
  importPermission: 'hr.employee.import',
  importPricingPermission: 'hr.employee.sensitive.read',
  hasPricingGrant: (principal) => hasPermission(principal, 'hr.employee.sensitive.read'),
  importSchema: hrEmployeeExchangeSchema,
  exportFilterSchema: hrEmployeesExportFilterSchema,
  columns: hrEmployeeColumns,
  sanitizePreviewValues: sanitizeHrPreviewValues,
  sanitizeErrorEntry: sanitizeHrErrorEntry,

  async loadLookups(executor, companyId) {
    const repo = createDataExchangeRepository(executor);
    const data = await repo.loadHrEmployeeLookups(companyId);
    return {
      branches: data.branches.map((b) => b.code),
      departments: data.departments.map((d) => d.code),
      designations: data.designations.map((d) => d.code),
      shifts: data.shifts.map((s) => s.code),
      employmentTypes: [...hrEmploymentTypeValues],
      employmentStatuses: [...hrEmploymentStatusValues],
    };
  },

  async validateBatch(executor, principal, rows) {
    const repo = createDataExchangeRepository(executor);
    const context = await repo.loadHrEmployeeValidationContext(principal.companyId);

    const canManageHr = hasPermission(principal, 'hr.employee.manage');
    const canWriteSensitive =
      canManageHr && hasPermission(principal, 'hr.employee.sensitive.read');

    const branchByCode = new Map(context.branches.map((b) => [b.code.toUpperCase(), b]));
    const deptByCode = new Map(context.departments.map((d) => [d.code.toUpperCase(), d]));
    const desigByCode = new Map(context.designations.map((d) => [d.code.toUpperCase(), d]));
    const shiftByCode = new Map(context.shifts.map((s) => [s.code.toUpperCase(), s]));

    const existingByCode = new Map(
      context.existingEmployees.map((e) => [e.employeeCode.toUpperCase(), e]),
    );
    const existingById = new Map(context.existingEmployees.map((e) => [e.id, e]));
    const existingByBiometric = new Map(
      context.existingEmployees
        .filter((e) => e.biometricUserId)
        .map((e) => [e.biometricUserId!, e]),
    );
    const existingByUserId = new Map(
      context.existingEmployees
        .filter((e) => e.userId)
        .map((e) => [e.userId!, e]),
    );
    const userByLowerEmail = new Map(
      context.companyUsers.map((u) => [u.emailNormalized.trim().toLowerCase(), u]),
    );

    const errors: ValidationErrorEntry[] = [];
    const pushErr = (
      rowNumber: number,
      field: string,
      value: string | null,
      message: string,
    ) => {
      errors.push({
        rowNumber,
        column: columnByField.get(field as keyof HrEmployeeExchangeInput)?.header ?? field,
        field,
        value: maskRawValueForPiiField(field, value),
        message,
      });
    };

    const parsedOk: Array<{
      rowNumber: number;
      parsed: HrEmployeeExchangeInput;
      rawValues: Record<string, string | null>;
    }> = [];

    for (const row of rows) {
      let gateErr = false;

      if (!canWriteSensitive) {
        for (const field of SENSITIVE_FIELDS) {
          const raw = row.rawValues[field];
          if (typeof raw === 'string' && raw.trim().length > 0) {
            pushErr(
              row.rowNumber,
              field,
              raw,
              'Writing sensitive/bank HR fields requires hr.employee.import, hr.employee.manage, and hr.employee.sensitive.read permissions.',
            );
            gateErr = true;
          }
        }
      }

      if (!canManageHr) {
        const linkedEmailRaw = row.rawValues.linkedUserEmail;
        if (typeof linkedEmailRaw === 'string' && linkedEmailRaw.trim().length > 0) {
          pushErr(
            row.rowNumber,
            'linkedUserEmail',
            linkedEmailRaw,
            'Linking an ERP user email requires both hr.employee.import and hr.employee.manage permissions.',
          );
          gateErr = true;
        }
      }

      for (const field of BANK_FIELDS) {
        const raw = row.rawValues[field];
        if (typeof raw === 'string' && raw.trim().length > 0 && isMaskedBankPlaceholder(raw)) {
          pushErr(
            row.rowNumber,
            field,
            raw,
            'Masked placeholder values (e.g. ••••, ****, XXXX) cannot be imported for bank fields.',
          );
          gateErr = true;
        }
      }

      if (gateErr) continue;

      const result = hrEmployeeExchangeSchema.safeParse(row.rawValues);
      if (!result.success) {
        for (const issue of result.error.issues) {
          const field = String(issue.path[0] ?? 'employeeCode');
          pushErr(row.rowNumber, field, row.rawValues[field] ?? null, issue.message);
        }
        continue;
      }

      parsedOk.push({ rowNumber: row.rowNumber, parsed: result.data, rawValues: row.rawValues });
    }

    // Intra-file duplicate checks for employeeCode, biometricUserId, linkedUserEmail
    const codeRows = new Map<string, number[]>();
    const bioRows = new Map<string, number[]>();
    const emailRows = new Map<string, number[]>();
    for (const item of parsedOk) {
      const cList = codeRows.get(item.parsed.employeeCode) ?? [];
      cList.push(item.rowNumber);
      codeRows.set(item.parsed.employeeCode, cList);

      if (item.parsed.biometricUserId) {
        const bList = bioRows.get(item.parsed.biometricUserId) ?? [];
        bList.push(item.rowNumber);
        bioRows.set(item.parsed.biometricUserId, bList);
      }
      if (item.parsed.linkedUserEmail) {
        const lower = item.parsed.linkedUserEmail.toLowerCase();
        const eList = emailRows.get(lower) ?? [];
        eList.push(item.rowNumber);
        emailRows.set(lower, eList);
      }
    }

    const duplicateRowNums = new Set<number>();
    for (const [code, nums] of codeRows.entries()) {
      if (nums.length > 1) {
        for (const num of nums) {
          duplicateRowNums.add(num);
          pushErr(
            num,
            'employeeCode',
            code,
            `Duplicate Employee Code "${code}" appears in rows (${nums.join(', ')}).`,
          );
        }
      }
    }
    for (const [bio, nums] of bioRows.entries()) {
      if (nums.length > 1) {
        for (const num of nums) {
          duplicateRowNums.add(num);
          pushErr(
            num,
            'biometricUserId',
            bio,
            `Duplicate Biometric User ID "${bio}" appears in rows (${nums.join(', ')}).`,
          );
        }
      }
    }
    for (const [email, nums] of emailRows.entries()) {
      if (nums.length > 1) {
        for (const num of nums) {
          duplicateRowNums.add(num);
          pushErr(
            num,
            'linkedUserEmail',
            email,
            `Duplicate Linked User Email "${email}" appears in rows (${nums.join(', ')}).`,
          );
        }
      }
    }

    const cleanBatch = parsedOk.filter((p) => !duplicateRowNums.has(p.rowNumber));
    const batchEmployeeCodes = new Set(cleanBatch.map((p) => p.parsed.employeeCode));

    // Pre-build combined manager graph (by employeeCode) for cycle detection
    const postBatchManagerByCode = new Map<string, string | null>();
    for (const emp of context.existingEmployees) {
      const mgr = emp.reportingManagerEmployeeId
        ? existingById.get(emp.reportingManagerEmployeeId)
        : undefined;
      postBatchManagerByCode.set(emp.employeeCode.toUpperCase(), mgr?.employeeCode.toUpperCase() ?? null);
    }
    for (const item of cleanBatch) {
      if (item.parsed.reportingManagerCode) {
        postBatchManagerByCode.set(item.parsed.employeeCode, item.parsed.reportingManagerCode);
      }
    }

    const prepared: PreparedHrEmployee[] = [];

    for (const entry of cleanBatch) {
      const d = entry.parsed;
      const existing = existingByCode.get(d.employeeCode);
      let hasErr = false;

      const effectiveStatus = d.employmentStatus ?? existing?.employmentStatus ?? 'active';
      const effectiveExitDate = d.exitDate ?? existing?.exitDate ?? null;
      if (effectiveStatus === 'exited' && !effectiveExitDate) {
        pushErr(
          entry.rowNumber,
          'exitDate',
          d.exitDate ?? null,
          'Exit Date is required when Employment Status is exited.',
        );
        hasErr = true;
      }

      if (d.biometricUserId) {
        const holder = existingByBiometric.get(d.biometricUserId);
        if (holder && holder.id !== existing?.id) {
          pushErr(
            entry.rowNumber,
            'biometricUserId',
            d.biometricUserId,
            `Biometric User ID "${d.biometricUserId}" is already assigned to ${holder.employeeCode} (${holder.fullName}). Biometric IDs cannot be reused.`,
          );
          hasErr = true;
        }
      }

      let resolvedUserId: string | undefined;
      if (d.linkedUserEmail) {
        const lowerEmail = d.linkedUserEmail.toLowerCase();
        const user = userByLowerEmail.get(lowerEmail);
        if (!user) {
          pushErr(
            entry.rowNumber,
            'linkedUserEmail',
            d.linkedUserEmail,
            `No ERP user account found with email "${d.linkedUserEmail}".`,
          );
          hasErr = true;
        } else if (effectiveStatus === 'exited') {
          pushErr(
            entry.rowNumber,
            'linkedUserEmail',
            d.linkedUserEmail,
            'Cannot link an ERP user account to an exited HR employee.',
          );
          hasErr = true;
        } else {
          const linkedElsewhere = existingByUserId.get(user.id);
          if (linkedElsewhere && linkedElsewhere.id !== existing?.id) {
            pushErr(
              entry.rowNumber,
              'linkedUserEmail',
              d.linkedUserEmail,
              `ERP user "${d.linkedUserEmail}" is already linked to ${linkedElsewhere.employeeCode} (${linkedElsewhere.fullName}).`,
            );
            hasErr = true;
          } else {
            resolvedUserId = user.id;
          }
        }
      }

      let resolvedBranchId: string | undefined;
      if (d.branchCode) {
        const branch = branchByCode.get(d.branchCode);
        if (!branch) {
          pushErr(
            entry.rowNumber,
            'branchCode',
            d.branchCode,
            `Active branch "${d.branchCode}" was not found.`,
          );
          hasErr = true;
        } else {
          resolvedBranchId = branch.id;
        }
      }

      let resolvedDepartmentId: string | undefined;
      if (d.departmentCode) {
        const dept = deptByCode.get(d.departmentCode);
        if (!dept) {
          pushErr(
            entry.rowNumber,
            'departmentCode',
            d.departmentCode,
            `Active department "${d.departmentCode}" was not found.`,
          );
          hasErr = true;
        } else {
          resolvedDepartmentId = dept.id;
        }
      }

      let resolvedDesignationId: string | undefined;
      if (d.designationCode) {
        const desig = desigByCode.get(d.designationCode);
        if (!desig) {
          pushErr(
            entry.rowNumber,
            'designationCode',
            d.designationCode,
            `Active designation "${d.designationCode}" was not found.`,
          );
          hasErr = true;
        } else {
          resolvedDesignationId = desig.id;
        }
      }

      let resolvedShiftId: string | undefined;
      if (d.shiftCode) {
        const shift = shiftByCode.get(d.shiftCode);
        if (!shift) {
          pushErr(
            entry.rowNumber,
            'shiftCode',
            d.shiftCode,
            `Active shift "${d.shiftCode}" was not found.`,
          );
          hasErr = true;
        } else {
          resolvedShiftId = shift.id;
        }
      }

      if (d.reportingManagerCode) {
        const mgrExists =
          existingByCode.has(d.reportingManagerCode) ||
          batchEmployeeCodes.has(d.reportingManagerCode);
        if (!mgrExists) {
          pushErr(
            entry.rowNumber,
            'reportingManagerCode',
            d.reportingManagerCode,
            `Reporting Manager "${d.reportingManagerCode}" does not exist in HR directory or this import batch.`,
          );
          hasErr = true;
        } else {
          const visited = new Set<string>([d.employeeCode]);
          let cursor: string | null = d.reportingManagerCode;
          while (cursor) {
            if (visited.has(cursor)) {
              pushErr(
                entry.rowNumber,
                'reportingManagerCode',
                d.reportingManagerCode,
                `Reporting manager hierarchy creates a cycle involving "${cursor}".`,
              );
              hasErr = true;
              break;
            }
            visited.add(cursor);
            cursor = postBatchManagerByCode.get(cursor) ?? null;
          }
        }
      }

      if (hasErr) continue;

      const action: 'create' | 'update' = existing ? 'update' : 'create';
      prepared.push({
        rowNumber: entry.rowNumber,
        action,
        key: d.employeeCode,
        summary: `${action === 'create' ? 'Create' : 'Update'} ${d.employeeCode} · ${d.fullName}`,
        parsed: d,
        existingId: existing?.id,
        existingVersion: existing?.rowVersion,
        rawValues: entry.rawValues,
        [resolvedMetaSymbol]: {
          userId: resolvedUserId,
          branchId: resolvedBranchId,
          departmentId: resolvedDepartmentId,
          designationId: resolvedDesignationId,
          defaultShiftId: resolvedShiftId,
          reportingManagerCode: d.reportingManagerCode,
        },
      });
    }

    // Topological sort only when zero validation errors so managers commit before reports
    const finalPrepared =
      errors.length === 0 ? topologicalSortPreparedEmployees(prepared) : prepared;

    return { errors, prepared: finalPrepared };
  },

  async commitRow(tx, principal, item, requestId) {
    const d = item.parsed;
    const meta = (item as PreparedHrEmployee)[resolvedMetaSymbol] ?? {};
    const repo = createDataExchangeRepository(tx);

    let reportingManagerEmployeeId: string | undefined;
    if (meta.reportingManagerCode) {
      const hrRepo = (await import('../../../modules/hr/hr.repository.js')).createHrRepository(tx);
      await hrRepo.acquireManagerGraphLock(tx, principal.companyId);
      const mgr = await hrRepo.findEmployeeByCode(principal.companyId, meta.reportingManagerCode);
      if (!mgr) {
        throw new ForbiddenError(
          `Reporting Manager "${meta.reportingManagerCode}" could not be resolved during commit.`,
        );
      }
      reportingManagerEmployeeId = mgr.id;
    }

    // Ensure repo import isn't unused if manager wasn't set
    void repo;

    if (item.action === 'update' && item.existingId && item.existingVersion !== undefined) {
      await hrService.updateEmployeeInTx(
        tx,
        principal,
        item.existingId,
        {
          expectedVersion: item.existingVersion,
          employeeCode: d.employeeCode,
          fullName: d.fullName,
          employmentType: d.employmentType,
          ...(d.employmentStatus ? { employmentStatus: d.employmentStatus } : {}),
          joiningDate: d.joiningDate,
          ...(d.exitDate ? { exitDate: d.exitDate } : {}),
          ...(d.biometricUserId ? { biometricUserId: d.biometricUserId } : {}),
          ...(meta.userId ? { userId: meta.userId } : {}),
          ...(meta.branchId ? { branchId: meta.branchId } : {}),
          ...(meta.departmentId ? { departmentId: meta.departmentId } : {}),
          ...(meta.designationId ? { designationId: meta.designationId } : {}),
          ...(meta.defaultShiftId ? { defaultShiftId: meta.defaultShiftId } : {}),
          ...(reportingManagerEmployeeId ? { reportingManagerEmployeeId } : {}),
          ...(d.workEmail ? { workEmail: d.workEmail } : {}),
          ...(d.phone ? { phone: d.phone } : {}),
          ...(d.pan ? { pan: d.pan } : {}),
          ...(d.aadhaarLast4 ? { aadhaarLast4: d.aadhaarLast4 } : {}),
          ...(d.pfUan ? { pfUan: d.pfUan } : {}),
          ...(d.esicNumber ? { esicNumber: d.esicNumber } : {}),
          ...(d.bankAccountHolderName ? { bankAccountHolderName: d.bankAccountHolderName } : {}),
          ...(d.bankName ? { bankName: d.bankName } : {}),
          ...(d.bankBranch ? { bankBranch: d.bankBranch } : {}),
          ...(d.bankAccountNumber ? { bankAccountNumber: d.bankAccountNumber } : {}),
          ...(d.bankIfscCode ? { bankIfscCode: d.bankIfscCode } : {}),
          ...(d.upiId ? { upiId: d.upiId } : {}),
        },
        requestId,
        'data_exchange.hr_employee_updated',
      );
      return 'updated';
    }

    await hrService.createEmployeeInTx(
      tx,
      principal,
      {
        employeeCode: d.employeeCode,
        fullName: d.fullName,
        employmentType: d.employmentType,
        employmentStatus: d.employmentStatus ?? 'active',
        joiningDate: d.joiningDate,
        exitDate: d.exitDate ?? null,
        biometricUserId: d.biometricUserId ?? null,
        userId: meta.userId ?? null,
        branchId: meta.branchId ?? null,
        departmentId: meta.departmentId ?? null,
        designationId: meta.designationId ?? null,
        defaultShiftId: meta.defaultShiftId ?? null,
        reportingManagerEmployeeId: reportingManagerEmployeeId ?? null,
        workEmail: d.workEmail ?? null,
        phone: d.phone ?? null,
        pan: d.pan ?? undefined,
        aadhaarLast4: d.aadhaarLast4 ?? undefined,
        pfUan: d.pfUan ?? undefined,
        esicNumber: d.esicNumber ?? undefined,
        bankAccountHolderName: d.bankAccountHolderName ?? undefined,
        bankName: d.bankName ?? undefined,
        bankBranch: d.bankBranch ?? undefined,
        bankAccountNumber: d.bankAccountNumber ?? undefined,
        bankIfscCode: d.bankIfscCode ?? undefined,
        upiId: d.upiId ?? undefined,
      },
      requestId,
      'data_exchange.hr_employee_created',
    );
    return 'created';
  },

  async exportRows(executor, principal, filters, includePricing, maxRows, requestId) {
    const repo = createDataExchangeRepository(executor);
    const includeSensitive =
      includePricing && hasPermission(principal, 'hr.employee.sensitive.read');

    const rows = await repo.listHrEmployeesForExport(
      principal.companyId,
      {
        employmentStatus: filters.employmentStatus,
        employmentType: filters.employmentType,
        departmentId: filters.departmentId,
        designationId: filters.designationId,
        branchId: filters.branchId,
        search: filters.search,
        sort: filters.sort ?? 'fullName',
        direction: filters.direction ?? 'asc',
      },
      includeSensitive,
      maxRows,
    );

    if (includeSensitive) {
      await createAuthRepository(executor).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'hr.employee.sensitive_exported',
        targetType: 'hr_employee',
        targetId: null,
        requestId: requestId ?? 'hr-employees-export',
        metadata: {
          rowCount: rows.length,
          filters: {
            employmentStatus: filters.employmentStatus ?? null,
            employmentType: filters.employmentType ?? null,
            departmentId: filters.departmentId ?? null,
            designationId: filters.designationId ?? null,
            branchId: filters.branchId ?? null,
            hasSearch: Boolean(filters.search),
          },
        },
      });
    }

    return rows;
  },
};
