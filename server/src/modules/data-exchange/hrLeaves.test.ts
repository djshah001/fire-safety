import { PassThrough } from 'node:stream';
import ExcelJS from 'exceljs';
import type { Response } from 'express';
import { describe, expect, it } from 'vitest';
import {
  accountantPermissionCodes,
  hrManagerPermissionCodes,
} from '../../core/security/permissions.js';
import type { AuthenticatedPrincipal } from '../auth/auth.types.js';
import { XLSX_MIME_TYPE } from './dataExchange.schema.js';
import { DataExchangeService } from './dataExchange.service.js';
import {
  HR_LEAVE_BALANCES_MAX_IMPORT_ROWS,
  hrLeaveBalancesDataExchangeModule,
} from './registry/hrLeaveBalances.module.js';
import { hrLeaveRegisterDataExchangeModule } from './registry/hrLeaveRegister.module.js';
import { getDataExchangeModule } from './registry/index.js';

const COMPANY_ID = '11111111-1111-4111-8111-111111111111';
const HR_USER_ID = '22222222-2222-4222-8222-222222222201';
const ACC_USER_ID = '22222222-2222-4222-8222-222222222202';
const HR_EMP_ID = '33333333-3333-4333-8333-333333333301';
const TECH_EMP_ID = '33333333-3333-4333-8333-333333333302';
const CL_TYPE_ID = '55555555-5555-4555-8555-555555555501';

function makePrincipal(userId: string, permissions: readonly string[]): AuthenticatedPrincipal {
  return {
    userId,
    companyId: COMPANY_ID,
    name: `User ${userId.slice(-4)}`,
    email: `${userId.slice(-4)}@example.test`,
    mustChangePassword: false,
    sessionId: 'sess-dx-leave',
    grants: permissions.map((permissionCode) => ({
      permissionCode,
      scopeKind: 'company',
      scopeId: null,
      source: 'direct',
    })),
  };
}

function getTblName(table: unknown): string {
  return String((table as Record<symbol, unknown>)[Symbol.for('drizzle:Name')] ?? '');
}

function flattenParams(node: unknown): unknown[] {
  if (Array.isArray(node)) return node.flatMap(flattenParams);
  if (typeof node === 'string' || typeof node === 'number' || typeof node === 'boolean') return [node];
  if (node instanceof Date) return [node];
  if (!node || typeof node !== 'object') return [];
  if ('value' in node && !('queryChunks' in node)) {
    const val = (node as { value: unknown }).value;
    return Array.isArray(val) ? val.flatMap(flattenParams) : [val];
  }
  const chunks = (node as { queryChunks?: unknown[] }).queryChunks;
  return Array.isArray(chunks) ? chunks.flatMap(flattenParams) : [];
}

function createFakeLeaveDxDb() {
  let seq = 1;
  const nextUuid = () => `eeeeeeee-eeee-4eee-8eee-${String(seq++).padStart(12, '0')}`;

  const state = {
    employees: [
      {
        id: HR_EMP_ID,
        companyId: COMPANY_ID,
        userId: HR_USER_ID,
        employeeCode: 'HR-01',
        fullName: 'HR Officer',
        employmentStatus: 'active',
        departmentId: null,
        branchId: null,
        reportingManagerEmployeeId: null,
      },
      {
        id: TECH_EMP_ID,
        companyId: COMPANY_ID,
        userId: null as string | null,
        employeeCode: '=TECH-01', // formula injection payload on export test!
        fullName: '+Fitter One',
        employmentStatus: 'active',
        departmentId: null,
        branchId: null,
        reportingManagerEmployeeId: null,
      },
    ],
    leaveTypes: [
      {
        id: CL_TYPE_ID,
        companyId: COMPANY_ID,
        code: 'CL',
        name: 'Casual Leave',
        isPaid: true,
        allowNegativeBalance: false,
        isActive: true,
      },
    ],
    balances: new Map<string, Record<string, unknown>>([
      [
        'bal-tech-2026',
        {
          id: 'bal-tech-2026',
          companyId: COMPANY_ID,
          employeeId: TECH_EMP_ID,
          leaveTypeId: CL_TYPE_ID,
          leaveYear: 2026,
          openingDays: '5.0',
          accruedDays: '0.0',
          carryForwardDays: '0.0',
          adjustedDays: '0.0',
          usedDays: '0.0',
          pendingDays: '0.0',
          rowVersion: 1,
        },
      ],
    ]),
    ledger: [] as Array<Record<string, unknown>>,
    requests: [
      {
        requestNumber: 'LRQ-2026-00001',
        employeeId: TECH_EMP_ID,
        employeeCode: '=TECH-01',
        employeeName: '+Fitter One',
        departmentName: 'Operations',
        branchName: 'HQ',
        leaveTypeCode: 'CL',
        leaveTypeName: 'Casual Leave',
        isPaid: true,
        startDate: '2026-05-05',
        endDate: '2026-05-05',
        startSession: 'full',
        endSession: 'full',
        totalDays: '1.0',
        sandwichedDays: '0.0',
        status: 'approved',
        hasAttachment: true,
        reason: 'Confidential medical procedure',
        decidedByName: 'HR Officer',
        decidedAt: new Date(),
        decisionReason: 'Approved',
        revokeReason: null as string | null,
      },
    ],
    imports: [] as Array<Record<string, unknown>>,
  };

  function makeExecutor() {
    type FakeExec = {
      execute: () => Promise<{ rows: never[] }>;
      insert: (table: unknown) => unknown;
      update: (table: unknown) => unknown;
      select: (fields?: Record<string, unknown>) => unknown;
      transaction: <T>(fn: (tx: FakeExec) => Promise<T>) => Promise<T>;
    };

    const exec: FakeExec = {
      execute: async () => ({ rows: [] }),
      insert: (table: unknown) => {
        const tbl = getTblName(table);
        return {
          values: (rawVal: Record<string, unknown>) => {
            let skipConflict = false;
            const run = () => {
              if (tbl === 'hr_employee_leave_balances') {
                const existing = [...state.balances.values()].find(
                  (b) =>
                    b.employeeId === rawVal.employeeId &&
                    b.leaveTypeId === rawVal.leaveTypeId &&
                    b.leaveYear === rawVal.leaveYear,
                );
                if (existing) return skipConflict ? [] : [existing];
                const row = {
                  id: nextUuid(),
                  openingDays: '0.0',
                  accruedDays: '0.0',
                  carryForwardDays: '0.0',
                  adjustedDays: '0.0',
                  usedDays: '0.0',
                  pendingDays: '0.0',
                  rowVersion: 1,
                  ...rawVal,
                };
                state.balances.set(String(row.id), row);
                return [row];
              }
              if (tbl === 'hr_leave_balance_ledger') {
                if (rawVal.daysDelta === '0.0') {
                  throw new Error('Zero-delta ledger entry must never be written');
                }
                const row = { id: nextUuid(), createdAt: new Date(), ...rawVal };
                state.ledger.push(row);
                return [row];
              }
              if (tbl === 'data_exchange_imports') {
                const row = { id: nextUuid(), ...rawVal };
                state.imports.push(row);
                return [row];
              }
              return [{ id: nextUuid(), ...rawVal }];
            };
            const builder = {
              onConflictDoNothing: () => {
                skipConflict = true;
                return builder;
              },
              returning: async () => run(),
            };
            // oxlint-disable-next-line unicorn/no-thenable
            Object.defineProperty(builder, 'then', {
              value: <R>(resolve: (v: unknown) => R, reject?: (e: unknown) => R) =>
                Promise.resolve(run()).then(resolve, reject),
            });
            return builder;
          },
        };
      },
      update: (table: unknown) => {
        const tbl = getTblName(table);
        return {
          set: (values: Record<string, unknown>) => ({
            where: (whereExpr: unknown) => {
              const params = flattenParams(whereExpr);
              const run = () => {
                if (tbl === 'hr_employee_leave_balances') {
                  for (const [id, row] of state.balances.entries()) {
                    if (params.includes(id)) {
                      const updated = { ...row, ...values };
                      state.balances.set(id, updated);
                      return [updated];
                    }
                  }
                }
                return [];
              };
              const ch = { returning: async () => run() };
              // oxlint-disable-next-line unicorn/no-thenable
              Object.defineProperty(ch, 'then', {
                value: <R>(resolve: (v: unknown) => R, reject?: (e: unknown) => R) =>
                  Promise.resolve(run()).then(resolve, reject),
              });
              return ch;
            },
          }),
        };
      },
      select: () => {
        const makeChain = (rowsFn: (params: unknown[]) => unknown[]) => {
          let whereExpr: unknown = null;
          let limitN: number | undefined;
          const chain = {
            innerJoin: () => chain,
            leftJoin: () => chain,
            where: (expr: unknown) => {
              whereExpr = expr;
              return chain;
            },
            orderBy: () => chain,
            for: () => chain,
            limit: (n: number) => {
              limitN = n;
              return chain;
            },
          };
          // oxlint-disable-next-line unicorn/no-thenable
          Object.defineProperty(chain, 'then', {
            value: <R>(resolve: (v: unknown) => R, reject?: (e: unknown) => R) => {
              let rows = rowsFn(flattenParams(whereExpr));
              if (limitN !== undefined) rows = rows.slice(0, limitN);
              return Promise.resolve(rows).then(resolve, reject);
            },
          });
          return chain;
        };

        return {
          from: (table: unknown) => {
            const tbl = getTblName(table);
            return makeChain((params) => {
              if (tbl === 'hr_employees') return state.employees;
              if (tbl === 'hr_leave_types') return state.leaveTypes;
              if (tbl === 'hr_employee_leave_balances') {
                const all = [...state.balances.values()];
                const empParam = params.find((p) => typeof p === 'string' && p.startsWith('3333'));
                if (empParam) {
                  return all.filter((b) => b.employeeId === empParam);
                }
                return all.map((b) => {
                  const emp = state.employees.find((e) => e.id === b.employeeId)!;
                  const lt = state.leaveTypes.find((t) => t.id === b.leaveTypeId)!;
                  return {
                    ...b,
                    employeeCode: emp.employeeCode,
                    leaveTypeCode: lt.code,
                    departmentName: 'Operations',
                  };
                });
              }
              if (tbl === 'hr_leave_requests') return state.requests;
              return [];
            });
          },
        };
      },
      transaction: async <T>(fn: (tx: FakeExec) => Promise<T>) => fn(exec),
    };

    return { exec, state };
  }

  return makeExecutor();
}

describe('Data Exchange HR Leave modules (hr-leave-balances & hr-leave-register)', () => {
  it('enforces maxImportRows=5000, dual import+manage permission, anti-self-adjustment on dryRun, and zero-delta ledger skip', async () => {
    const { exec, state } = createFakeLeaveDxDb();
    const svc = new DataExchangeService(exec as never);
    const hrPrincipal = makePrincipal(HR_USER_ID, hrManagerPermissionCodes);
    const importOnlyPrincipal = makePrincipal(ACC_USER_ID, ['hr.leave.import']);

    expect(getDataExchangeModule('hr-leave-balances').maxImportRows).toBe(HR_LEAVE_BALANCES_MAX_IMPORT_ROWS);

    // Build workbook with Row 1 headers, Row 2 example, Row 3 self row (rejected)
    const wbSelf = new ExcelJS.Workbook();
    const wsSelf = wbSelf.addWorksheet('Leave Balances');
    wsSelf.addRow(['Employee Code*', 'Leave Type Code*', 'Leave Year*', 'Opening Days*', 'Adjusted Days', 'Reason*']);
    wsSelf.addRow(['EMP-EXAMPLE', 'CL', 2026, 12.0, 0.0, 'Example row']);
    wsSelf.addRow(['HR-01', 'CL', 2026, 12.0, 0.0, 'Self update attempt']);
    const bufSelf = Buffer.from(await wbSelf.xlsx.writeBuffer());

    // Missing hr.leave.manage -> 403 Forbidden
    await expect(
      svc.dryRunImport(importOnlyPrincipal, 'hr-leave-balances', {
        buffer: bufSelf,
        originalname: 'self.xlsx',
        mimetype: XLSX_MIME_TYPE,
        size: bufSelf.length,
      }),
    ).rejects.toMatchObject({ statusCode: 403 });

    // Non-admin self-balance adjustment rejected during dryRun
    const drySelf = await svc.dryRunImport(hrPrincipal, 'hr-leave-balances', {
      buffer: bufSelf,
      originalname: 'self.xlsx',
      mimetype: XLSX_MIME_TYPE,
      size: bufSelf.length,
    });
    expect(drySelf.errors.length).toBe(1);
    expect(drySelf.errors[0]!.message).toContain('own leave balance');

    // Valid update for TECH-01: keep openingDays = 5.0 (delta 0.0 -> NO opening ledger row), set adjustedDays = 1.5 (+1.5 ledger row)
    const wbValid = new ExcelJS.Workbook();
    const wsValid = wbValid.addWorksheet('Leave Balances');
    wsValid.addRow(['Employee Code*', 'Leave Type Code*', 'Leave Year*', 'Opening Days*', 'Adjusted Days', 'Reason*']);
    wsValid.addRow(['EMP-EXAMPLE', 'CL', 2026, 12.0, 0.0, 'Example row']);
    wsValid.addRow(['=TECH-01', 'CL', 2026, 5.0, 1.5, 'Compensatory credit']);
    const bufValid = Buffer.from(await wbValid.xlsx.writeBuffer());

    const commitRes = await svc.commitImport(
      hrPrincipal,
      'hr-leave-balances',
      { buffer: bufValid, originalname: 'balances.xlsx', mimetype: XLSX_MIME_TYPE, size: bufValid.length },
      'req-dx-bal-commit',
    );
    expect(commitRes.summary.updated).toBe(1);
    expect(state.ledger).toHaveLength(1);
    expect(state.ledger[0]!.entryType).toBe('manual_adjustment');
    expect(state.ledger[0]!.daysDelta).toBe('1.5');
    expect(state.ledger[0]!.balanceAfter).toBe('6.5');

    // Formula neutralization on exportRows
    const exported = await hrLeaveBalancesDataExchangeModule.exportRows(
      exec as never,
      hrPrincipal,
      { year: 2026, leaveTypeCode: undefined, search: undefined },
      false,
      100,
    );
    expect(exported[0]!.employeeCode).toBe("'=TECH-01");
  });

  it('keeps hr-leave-register export-only (405 on import/template), neutralizes formulas, and redacts medical reasons for accountants', async () => {
    const { exec } = createFakeLeaveDxDb();
    const svc = new DataExchangeService(exec as never);
    const hrPrincipal = makePrincipal(HR_USER_ID, hrManagerPermissionCodes);
    const accPrincipal = makePrincipal(ACC_USER_ID, accountantPermissionCodes);

    await expect(svc.getTemplate(hrPrincipal, 'hr-leave-register')).rejects.toMatchObject({
      code: 'METHOD_NOT_ALLOWED',
      statusCode: 405,
    });
    const dummyBuf = Buffer.from('PK');
    await expect(
      svc.commitImport(
        hrPrincipal,
        'hr-leave-register',
        { buffer: dummyBuf, originalname: 'reg.xlsx', mimetype: XLSX_MIME_TYPE, size: 2 },
        'req-reg-imp',
      ),
    ).rejects.toMatchObject({ code: 'METHOD_NOT_ALLOWED', statusCode: 405 });

    const captureExport = async (principal: AuthenticatedPrincipal) => {
      const stream = new PassThrough();
      const chunks: Buffer[] = [];
      stream.on('data', (c) => chunks.push(Buffer.from(c)));
      const res = Object.assign(stream, {
        status: () => res,
        setHeader: () => res,
      }) as unknown as Response;
      await hrLeaveRegisterDataExchangeModule.streamCustomExport!(
        exec as never,
        principal,
        { year: 2026, search: undefined, scope: 'all' },
        res,
      );
      const outWb = new ExcelJS.Workbook();
      await outWb.xlsx.load(Buffer.concat(chunks) as never);
      return outWb.worksheets[0]!;
    };

    const accSheet = await captureExport(accPrincipal);
    const accHeaders = (accSheet.getRow(1).values as Array<string | undefined>).filter(Boolean);
    expect(accHeaders).not.toContain('Reason');
    expect(String(accSheet.getRow(2).getCell(2).value)).toBe("'=TECH-01");

    const hrSheet = await captureExport(hrPrincipal);
    const hrHeaders = (hrSheet.getRow(1).values as Array<string | undefined>).filter(Boolean);
    expect(hrHeaders).toContain('Reason');
    expect(hrSheet.getRow(2).values).toContain('Confidential medical procedure');
  });
});
