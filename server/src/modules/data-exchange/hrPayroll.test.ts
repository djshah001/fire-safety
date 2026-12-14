import { PassThrough } from 'node:stream';
import ExcelJS from 'exceljs';
import type { Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import {
  accountantPermissionCodes,
  hrManagerPermissionCodes,
} from '../../core/security/permissions.js';
import type { AuthenticatedPrincipal } from '../auth/auth.types.js';
import * as payrollRepoModule from '../hr/payroll.repository.js';
import { hrPayrollRegisterDataExchangeModule } from './registry/hrPayrollRegister.module.js';
import { hrSalaryStructuresDataExchangeModule } from './registry/hrSalaryStructures.module.js';
import { getDataExchangeModule } from './registry/index.js';

const COMPANY_ID = '11111111-1111-4111-8111-111111111111';
const HR_USER_ID = '22222222-2222-4222-8222-222222222201';
const ENG_USER_ID = '22222222-2222-4222-8222-222222222202';
const HR_EMP_ID = '33333333-3333-4333-8333-333333333301';
const ENG_EMP_ID = '33333333-3333-4333-8333-333333333302';

function makePrincipal(userId: string, permissions: readonly string[]): AuthenticatedPrincipal {
  return {
    userId,
    companyId: COMPANY_ID,
    name: `User ${userId.slice(-4)}`,
    email: `${userId.slice(-4)}@example.test`,
    mustChangePassword: false,
    sessionId: 'sess-dx-payroll',
    grants: permissions.map((permissionCode) => ({
      permissionCode,
      scopeKind: 'company',
      scopeId: null,
      source: 'direct',
    })),
  };
}

describe('Data Exchange HR Phase 4 modules (hr-salary-structures & hr-payroll-register)', () => {
  it('registers hr-salary-structures and export-only hr-payroll-register with exact permissions', () => {
    const salMod = getDataExchangeModule('hr-salary-structures');
    const regMod = getDataExchangeModule('hr-payroll-register');

    expect(salMod.moduleGate).toBe('hr');
    expect(salMod.importPermission).toBe('hr.payroll.import');
    expect(salMod.exportPermission).toBe('hr.payroll.export');

    expect(regMod.moduleGate).toBe('hr');
    expect(regMod.supportsImport).toBe(false);
    expect(regMod.exportPermission).toBe('hr.payroll.export');
  });

  it('requires triple permissions, enforces 1st-of-month, paid-period lock, and anti-self-edit on hr-salary-structures import', async () => {
    const missingPreparePrincipal = makePrincipal(HR_USER_ID, ['hr.payroll.import', 'hr.employee.sensitive.read']);
    await expect(
      hrSalaryStructuresDataExchangeModule.validateBatch(
        {} as never,
        missingPreparePrincipal,
        [],
        { includePricing: false, isDryRun: true },
      ),
    ).rejects.toMatchObject({ statusCode: 403 });

    const missingSensitivePrincipal = makePrincipal(HR_USER_ID, ['hr.payroll.import', 'hr.payroll.prepare']);
    await expect(
      hrSalaryStructuresDataExchangeModule.validateBatch(
        {} as never,
        missingSensitivePrincipal,
        [],
        { includePricing: false, isDryRun: true },
      ),
    ).rejects.toMatchObject({ statusCode: 403 });

    const hrPrincipal = makePrincipal(HR_USER_ID, hrManagerPermissionCodes);
    let selectCall = 0;
    const fakeExec = {
      select: vi.fn(() => ({
        from: vi.fn(() => ({
          where: vi.fn(async () => {
            selectCall += 1;
            if (selectCall === 1) {
              return [
                { id: HR_EMP_ID, userId: HR_USER_ID, employeeCode: 'HR-001', fullName: 'HR Mgr' },
                { id: ENG_EMP_ID, userId: ENG_USER_ID, employeeCode: 'ENG-001', fullName: 'Site Eng' },
              ];
            }
            return [];
          }),
        })),
      })),
    };

    vi.spyOn(payrollRepoModule, 'createPayrollRepository').mockReturnValue({
      findLastApprovedOrPaidMonthEnd: vi.fn(async () => '2026-03-31'),
      isSalaryStructureLockedInPayroll: vi.fn(async () => false),
    } as unknown as ReturnType<typeof payrollRepoModule.createPayrollRepository>);

    const result = await hrSalaryStructuresDataExchangeModule.validateBatch(
      fakeExec as never,
      hrPrincipal,
      [
        {
          rowNumber: 3,
          rawValues: {
            employeeCode: 'HR-001',
            effectiveFrom: '2026-04-01',
            basicSalary: '20000',
          },
        },
        {
          rowNumber: 4,
          rawValues: {
            employeeCode: 'ENG-001',
            effectiveFrom: '2026-03-01',
            basicSalary: '15000',
          },
        },
        {
          rowNumber: 5,
          rawValues: {
            employeeCode: 'ENG-001',
            effectiveFrom: '2026-04-15',
            basicSalary: '15000',
          },
        },
        {
          rowNumber: 6,
          rawValues: {
            employeeCode: 'ENG-001',
            effectiveFrom: '2026-04-01',
            basicSalary: '12000',
            hra: '8000',
            specialAllowance: '5000',
            pfApplicable: 'true',
          },
        },
      ],
      { includePricing: false, isDryRun: true },
    );

    expect(result.errors).toHaveLength(3);
    expect(result.errors[0]?.message).toContain('own salary structure');
    expect(result.errors[1]?.message).toContain('approved/paid payroll');
    expect(result.errors[2]?.message).toContain('1st of a month');
    expect(result.prepared).toHaveLength(1);
    expect(result.prepared[0]?.action).toBe('create');
    expect(result.prepared[0]?.summary).toContain('Basic+DA < 50%');

    vi.restoreAllMocks();
  });

  it('exports hr-payroll-register with masked bank snapshots and formula neutralization', async () => {
    const accPrincipal = makePrincipal(HR_USER_ID, accountantPermissionCodes);
    const fakeExec = {
        select: vi.fn(() => ({
          from: vi.fn(() => ({
            innerJoin: vi.fn(() => ({
              innerJoin: vi.fn(() => ({
                leftJoin: vi.fn(() => ({
                  where: vi.fn(() => ({
                    orderBy: vi.fn(async () => [
                      {
                        run: { runNumber: 'PAY-2026-00001', year: 2026, month: 4, status: 'paid' },
                        line: {
                          daysInMonth: 30,
                          employedDays: 30,
                          nonEmployedDays: 0,
                          payableDays: '30.0',
                          lopDays: '0.0',
                          paidLeaveDays: '0.0',
                          employeeCodeSnapshot: 'ENG-001',
                          employeeNameSnapshot: '=CMD()',
                          departmentNameSnapshot: 'Execution',
                          pfUanSnapshot: '100998877665',
                          earnedBasic: '15000.00',
                          earnedDa: '0.00',
                          earnedHra: '6000.00',
                          earnedConveyance: '0.00',
                          earnedSpecial: '4000.00',
                          earnedOtherFixed: '0.00',
                          overtimePay: '0.00',
                          holidayWorkPay: '0.00',
                          weekOffWorkPay: '0.00',
                          positiveAdjustmentsTotal: '0.00',
                          grossEarnings: '25000.00',
                          pfWages: '19000.00',
                          epsWages: '19000.00',
                          edliWages: '19000.00',
                          empEpf: '2280.00',
                          esicWages: '0.00',
                          empEsic: '0.00',
                          ptAmount: '200.00',
                          tdsAmount: '0.00',
                          negativeAdjustmentsTotal: '0.00',
                          advanceRecoveryAmount: '0.00',
                          totalDeductions: '2480.00',
                          netPay: '22520.00',
                          emprEpf: '697.00',
                          emprEps: '1583.00',
                          emprEdli: '95.00',
                          epfAdminCharges: '95.00',
                          emprEsic: '0.00',
                          totalEmployerContributions: '2470.00',
                          payoutMode: 'bank_transfer',
                          bankVerificationStatusSnapshot: 'verified',
                          bankMaskedSnapshot: 'SBI ••••••••4321 (SBIN0001234)',
                        },
                        employeeCode: 'ENG-001',
                        employeeName: '=CMD()',
                        departmentName: 'Execution',
                      },
                    ]),
                  })),
                })),
              })),
            })),
          })),
        })),
        insert: vi.fn(() => ({
          values: vi.fn(async () => undefined),
        })),
    };

    const chunks: Buffer[] = [];
    const headers: Record<string, string> = {};
    const mockRes = new PassThrough() as unknown as Response;
    Object.assign(mockRes, {
      setHeader: (k: string, v: string | number | readonly string[]) => {
        headers[k] = String(v);
        return mockRes;
      },
      send: (buf: Buffer) => {
        chunks.push(buf);
        return mockRes;
      },
    });

    await hrPayrollRegisterDataExchangeModule.streamCustomExport!(
      fakeExec as never,
      accPrincipal,
      { year: 2026, month: 4 },
      mockRes,
    );

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.concat(chunks) as unknown as Parameters<typeof wb.xlsx.load>[0]);
    const sheet = wb.getWorksheet('Payroll Register')!;
    const headerValues = sheet.getRow(1).values as Array<string | undefined>;
    expect(headerValues).toContain('UAN');
    expect(headerValues).toContain('NCP Days (LOP)');
    expect(headerValues).toContain('Non-Employed Days');
    expect(headerValues).toContain('EPF Wages');
    expect(headerValues).toContain('EPS Wages');
    expect(headerValues).toContain('EDLI Wages');
    expect(sheet.getRow(2).getCell(5).value).toBe("'=CMD()");
    expect(sheet.getRow(2).getCell(13).value).toBe('100998877665');
    expect(sheet.getRow(2).getCell(45).value).toBe('SBI ••••••••4321 (SBIN0001234)');
    expect(fakeExec.insert).toHaveBeenCalled();
  });
});
