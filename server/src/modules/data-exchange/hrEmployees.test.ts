import ExcelJS from 'exceljs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { hrManagerPermissionCodes } from '../../core/security/permissions.js';
import type { AuthenticatedPrincipal } from '../auth/auth.types.js';
import { getBusinessDayString } from '../platform/platform.businessDays.js';
import { hrService } from '../hr/hr.service.js';
import { XLSX_MIME_TYPE } from './dataExchange.schema.js';
import { DataExchangeService } from './dataExchange.service.js';
import { getDataExchangeModule } from './registry/index.js';
import { hrEmployeesDataExchangeModule } from './registry/hrEmployees.module.js';
import { buildTemplateWorkbook } from './utils/excel-builder.js';

const COMPANY_ID = '11111111-1111-4111-8111-111111111111';
const HR_USER_ID = '22222222-2222-4222-8222-222222222222';
const LINKABLE_USER_ID = '33333333-3333-4333-8333-333333333333';
const BRANCH_ID = '44444444-4444-4444-8444-444444444444';
const DEPT_ID = '55555555-5555-4555-8555-555555555555';
const SHIFT_ID = '66666666-6666-4666-8666-666666666666';

function makePrincipal(userId: string, permissions: readonly string[]): AuthenticatedPrincipal {
  return {
    userId,
    companyId: COMPANY_ID,
    name: 'HR Importer',
    email: 'hr.importer@example.test',
    mustChangePassword: false,
    sessionId: 'sess-dx',
    grants: permissions.map((permissionCode) => ({
      permissionCode,
      scopeKind: 'company',
      scopeId: null,
      source: 'direct',
    })),
  };
}

function makeUploadedFile(buffer: Buffer) {
  return {
    buffer,
    originalname: 'hr-employees.xlsx',
    mimetype: XLSX_MIME_TYPE,
    size: buffer.length,
  };
}

function createFakeHrExchangeDb() {
  type EmpRow = {
    id: string;
    companyId: string;
    employeeCode: string;
    fullName: string;
    userId: string | null;
    biometricUserId: string | null;
    reportingManagerEmployeeId: string | null;
    employmentType: string;
    employmentStatus: string;
    joiningDate: string;
    exitDate: string | null;
    branchId: string | null;
    departmentId: string | null;
    designationId: string | null;
    defaultShiftId: string | null;
    workEmail: string | null;
    phone: string | null;
    pan: string | null;
    aadhaarLast4: string | null;
    pfUan: string | null;
    esicNumber: string | null;
    bankAccountHolderName: string | null;
    bankName: string | null;
    bankBranch: string | null;
    bankAccountNumber: string | null;
    bankIfscCode: string | null;
    upiId: string | null;
    bankVerificationStatus: string;
    bankUpdatedByUserId: string | null;
    rowVersion: number;
  };

  const state = {
    branches: [{ id: BRANCH_ID, code: 'MAIN', name: 'Main Branch' }],
    departments: [{ id: DEPT_ID, code: 'SALES', name: 'Sales' }],
    designations: [] as Array<{ id: string; code: string; name: string }>,
    shifts: [{ id: SHIFT_ID, code: 'GEN-DAY', name: 'General Day Shift' }],
    users: [
      {
        id: LINKABLE_USER_ID,
        email: 'Aarav.Mehta@Example.Test',
        emailNormalized: 'aarav.mehta@example.test',
        name: 'Aarav Mehta',
        status: 'active' as const,
      },
    ],
    employees: new Map<string, EmpRow>([
      [
        'emp-existing-1',
        {
          id: 'emp-existing-1',
          companyId: COMPANY_ID,
          employeeCode: 'EMP-EXIST',
          fullName: 'Existing Staff',
          userId: null,
          biometricUserId: '0099',
          reportingManagerEmployeeId: null,
          employmentType: 'permanent',
          employmentStatus: 'active',
          joiningDate: '2026-10-01',
          exitDate: null,
          branchId: BRANCH_ID,
          departmentId: DEPT_ID,
          designationId: null,
          defaultShiftId: SHIFT_ID,
          workEmail: 'existing@example.test',
          phone: '9825000001',
          pan: 'ZZZZZ9999Z',
          aadhaarLast4: '1111',
          pfUan: null,
          esicNumber: null,
          bankAccountHolderName: 'Existing Staff',
          bankName: 'SBI',
          bankBranch: 'Main',
          bankAccountNumber: '987654321098',
          bankIfscCode: 'SBIN0001234',
          upiId: null,
          bankVerificationStatus: 'verified',
          bankUpdatedByUserId: '99999999-9999-4999-8999-999999999999',
          rowVersion: 1,
        },
      ],
    ]),
    audits: [] as Array<{ action: string; targetType: string; metadata: Record<string, unknown> }>,
  };

  function getTableName(table: unknown): string {
    return String((table as Record<symbol, unknown>)[Symbol.for('drizzle:Name')] ?? '');
  }

  const exec = {
    execute: async () => ({ rows: [] }),
    insert: (table: unknown) => {
      const tableName = getTableName(table);
      return {
        values: (val: Record<string, unknown>) => {
          if (tableName === 'audit_events') {
            state.audits.push({
              action: String(val.action),
              targetType: String(val.targetType),
              metadata: (val.metadata as Record<string, unknown>) ?? {},
            });
          }
          const p = Promise.resolve([{ id: 'audit-1' }]);
          return Object.assign(p, { returning: () => p });
        },
      };
    },
    select: () => ({
      from: (table: unknown) => {
        const tableName = getTableName(table);
        const chain = {
          leftJoin: () => chain,
          innerJoin: () => chain,
          where: () => chain,
          orderBy: () => chain,
          limit: () => chain,
          // oxlint-disable-next-line unicorn/no-thenable
          then: (resolve: (v: unknown) => void, reject?: (e: unknown) => void) => {
            let rows: unknown[] = [];
            if (tableName === 'branches') rows = state.branches;
            else if (tableName === 'hr_departments') rows = state.departments;
            else if (tableName === 'hr_designations') rows = state.designations;
            else if (tableName === 'hr_shifts') rows = state.shifts;
            else if (tableName === 'users') rows = state.users;
            else if (tableName === 'hr_employees') {
              rows = [...state.employees.values()].map((e) => ({
                ...e,
                linkedUserEmail:
                  state.users.find((u) => u.id === e.userId)?.email ?? null,
                branchCode: 'MAIN',
                departmentCode: 'SALES',
                designationCode: null,
                shiftCode: 'GEN-DAY',
                reportingManagerCode: null,
              }));
            }
            return Promise.resolve(rows).then(resolve, reject);
          },
        };
        return chain;
      },
    }),
    transaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => fn(exec),
  };

  return { state, db: exec };
}

describe('Data Exchange: hr-employees module', () => {
  let fake: ReturnType<typeof createFakeHrExchangeDb>;
  let dxService: DataExchangeService;
  const hrPrincipal = makePrincipal(HR_USER_ID, hrManagerPermissionCodes);
  const basicDxPrincipal = makePrincipal(HR_USER_ID, [
    'hr.employee.read',
    'hr.employee.export',
    'hr.employee.import',
  ]);
  const importWithoutManage = makePrincipal(HR_USER_ID, [
    'hr.employee.import',
    'hr.employee.sensitive.read',
  ]);

  beforeEach(() => {
    vi.restoreAllMocks();
    fake = createFakeHrExchangeDb();
    dxService = new DataExchangeService(fake.db as never);
  });

  it('builds template with zero overlapping dataValidation ranges, dynamic IST date, and omits sensitive columns without sensitive.read', async () => {
    const def = getDataExchangeModule('hr-employees');
    const lookups = await def.loadLookups(fake.db as never, COMPANY_ID, hrPrincipal);

    // Without sensitive.read
    const basicBuf = await buildTemplateWorkbook(def as never, lookups, false);
    const basicWb = new ExcelJS.Workbook();
    await basicWb.xlsx.load(basicBuf as unknown as Parameters<typeof basicWb.xlsx.load>[0]);
    const basicSheet = basicWb.getWorksheet('HR Employees')!;
    const basicHeaders = (basicSheet.getRow(1).values as Array<unknown>).filter(Boolean);
    expect(basicHeaders).not.toContain('PAN');
    expect(basicHeaders).not.toContain('Bank Account Number');
    expect(basicSheet.getCell('E2').value).toBe(getBusinessDayString(new Date()));

    // With sensitive.read
    const fullBuf = await buildTemplateWorkbook(def as never, lookups, true);
    const fullWb = new ExcelJS.Workbook();
    await fullWb.xlsx.load(fullBuf as unknown as Parameters<typeof fullWb.xlsx.load>[0]);
    const fullSheet = fullWb.getWorksheet('HR Employees')!;
    const fullHeaders = (fullSheet.getRow(1).values as Array<unknown>).filter(Boolean);
    expect(fullHeaders).toContain('PAN');
    expect(fullHeaders).toContain('Bank Account Number');

    // Verify zero overlapping dataValidation ranges (ExcelJS expands range C3:C502 into 500 cell keys per column)
    for (const sheet of [basicSheet, fullSheet]) {
      const validations = (
        sheet as unknown as { dataValidations: { model: Record<string, unknown> } }
      ).dataValidations.model;
      const addresses = Object.keys(validations);
      expect(addresses.length).toBeGreaterThan(0);
      const columnLetters = addresses.map((addr) => addr.split(':')[0]!.replace(/\d+/g, ''));
      const uniqueColumns = new Set(columnLetters);
      expect(uniqueColumns.size).toBe(7);
      expect(addresses.length).toBe(uniqueColumns.size * 500);
    }
  });

  it('masks PAN and bankAccountNumber in dry-run preview JSON, validation errors, and error-report xlsx', async () => {
    const def = getDataExchangeModule('hr-employees');
    const lookups = await def.loadLookups(fake.db as never, COMPANY_ID, hrPrincipal);
    const buf = await buildTemplateWorkbook(def as never, lookups, true);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as Parameters<typeof wb.xlsx.load>[0]);
    const sheet = wb.getWorksheet('HR Employees')!;

    // Row 3: valid row with PAN + bank account number
    sheet.getRow(3).values = [
      'EMP-NEW-1',
      'Aarav Mehta',
      'permanent',
      'active',
      '2026-12-01',
      null,
      '0042',
      'aarav.mehta@example.test',
      'MAIN',
      'SALES',
      null,
      'GEN-DAY',
      null,
      'aarav@example.test',
      '9825012345',
      'ABCDE1234F',
      '4321',
      '100123456789',
      null,
      'Aarav Mehta',
      'State Bank of India',
      'Alkapuri',
      '123456789012',
      'SBIN0001234',
      null,
    ];
    // Row 4: invalid PAN + invalid Aadhaar + valid bank account number (triggers error report)
    sheet.getRow(4).values = [
      'EMP-BAD-1',
      'Bad Entry',
      'permanent',
      'active',
      '2026-12-01',
      null,
      '0043',
      null,
      'MAIN',
      'SALES',
      null,
      'GEN-DAY',
      null,
      null,
      null,
      'BADPAN9999',
      '123456789012',
      null,
      null,
      'Bad Entry',
      'SBI',
      null,
      '555566667777',
      'SBIN0001234',
      null,
    ];

    const outBuf = Buffer.from(await wb.xlsx.writeBuffer());
    const dryRun = await dxService.dryRunImport(
      hrPrincipal,
      'hr-employees',
      makeUploadedFile(outBuf),
    );

    // Preview JSON masks PAN & bankAccountNumber
    const previewJson = JSON.stringify(dryRun.preview);
    expect(previewJson).not.toContain('ABCDE1234F');
    expect(previewJson).not.toContain('123456789012');
    expect(dryRun.preview[0]?.data.pan).toBe('••••••234F');
    expect(dryRun.preview[0]?.data.bankAccountNumber).toBe('••••••••9012');

    // Validation error values mask PAN
    const errorsJson = JSON.stringify(dryRun.errors);
    expect(errorsJson).not.toContain('BADPAN9999');
    expect(errorsJson).toContain('••••••9999');

    // Error report xlsx masks PAN & bankAccountNumber
    const report = await dxService.generateErrorReport(
      hrPrincipal,
      'hr-employees',
      makeUploadedFile(outBuf),
    );
    const reportWb = new ExcelJS.Workbook();
    await reportWb.xlsx.load(
      report.buffer as unknown as Parameters<typeof reportWb.xlsx.load>[0],
    );
    const reportSheet = reportWb.getWorksheet('HR Employees Errors')!;
    const row2Values = JSON.stringify(reportSheet.getRow(2).values);
    const row3Values = JSON.stringify(reportSheet.getRow(3).values);
    expect(row2Values).not.toContain('ABCDE1234F');
    expect(row2Values).not.toContain('123456789012');
    expect(row3Values).not.toContain('BADPAN9999');
    expect(row3Values).not.toContain('555566667777');
    expect(row2Values).toContain('••••••234F');
    expect(row2Values).toContain('••••••••9012');
    expect(row3Values).toContain('••••••••7777');
  });

  it('enforces hr.employee.manage on linkedUserEmail and sensitive writes, matches email case-insensitively, preserves blank bank on update, and audits sensitive exports', async () => {
    const def = getDataExchangeModule('hr-employees');
    const lookups = await def.loadLookups(fake.db as never, COMPANY_ID, hrPrincipal);
    const buf = await buildTemplateWorkbook(def as never, lookups, true);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as Parameters<typeof wb.xlsx.load>[0]);
    const sheet = wb.getWorksheet('HR Employees')!;

    sheet.getRow(3).values = [
      'EMP-EXIST',
      'Existing Staff Updated',
      'permanent',
      'active',
      '2026-10-01',
      null,
      '0099',
      'AARAV.MEHTA@EXAMPLE.TEST',
      'MAIN',
      'SALES',
      null,
      'GEN-DAY',
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
    ];
    const updateBlankBankBuf = Buffer.from(await wb.xlsx.writeBuffer());

    // Without hr.employee.manage, linkedUserEmail is rejected in dry-run
    const deniedDryRun = await dxService.dryRunImport(
      importWithoutManage,
      'hr-employees',
      makeUploadedFile(updateBlankBankBuf),
    );
    expect(deniedDryRun.errors.length).toBeGreaterThan(0);
    expect(deniedDryRun.errors[0]?.field).toBe('linkedUserEmail');

    // With hr_manager, linkedUserEmail matches case-insensitively and update omits blank bank fields
    const updateSpy = vi
      .spyOn(hrService, 'updateEmployeeInTx')
      .mockResolvedValue({} as never);
    const commitRes = await dxService.commitImport(
      hrPrincipal,
      'hr-employees',
      makeUploadedFile(updateBlankBankBuf),
      'req-dx-commit',
    );
    expect(commitRes.summary.updated).toBe(1);
    expect(updateSpy).toHaveBeenCalledTimes(1);
    const updateArg = updateSpy.mock.calls[0]![3];
    expect(updateArg.userId).toBe(LINKABLE_USER_ID);
    expect('bankAccountNumber' in updateArg).toBe(false);

    // Sensitive export writes hr.employee.sensitive_exported audit event without raw PII
    const exportedSensitive = await hrEmployeesDataExchangeModule.exportRows(
      fake.db as never,
      hrPrincipal,
      { sort: 'fullName', direction: 'asc' },
      true,
      5000,
      'req-exp-sens',
    );
    expect(exportedSensitive[0]?.pan).toBe('ZZZZZ9999Z');
    const expAudit = fake.state.audits.find(
      (a) => a.action === 'hr.employee.sensitive_exported',
    );
    expect(expAudit).toBeDefined();
    expect(expAudit?.metadata.rowCount).toBe(1);
    expect(JSON.stringify(expAudit?.metadata)).not.toContain('ZZZZZ9999Z');

    // Non-sensitive export omits PAN and bank columns
    const exportedBasic = await hrEmployeesDataExchangeModule.exportRows(
      fake.db as never,
      basicDxPrincipal,
      { sort: 'fullName', direction: 'asc' },
      false,
      5000,
      'req-exp-basic',
    );
    expect('pan' in (exportedBasic[0] ?? {})).toBe(false);
    expect('bankAccountNumber' in (exportedBasic[0] ?? {})).toBe(false);
  });
});
