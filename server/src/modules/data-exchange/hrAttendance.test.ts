import { PassThrough } from 'node:stream';
import ExcelJS from 'exceljs';
import type { Response } from 'express';
import { beforeEach, describe, expect, it } from 'vitest';
import { AppError } from '../../core/errors/appError.js';
import { hrManagerPermissionCodes } from '../../core/security/permissions.js';
import type { AuthenticatedPrincipal } from '../auth/auth.types.js';
import { XLSX_MIME_TYPE } from './dataExchange.schema.js';
import { DataExchangeService } from './dataExchange.service.js';
import { parseAttendanceTimestampIst } from './registry/hrAttendancePunches.module.js';
import { getDataExchangeModule } from './registry/index.js';
import { buildTemplateWorkbook } from './utils/excel-builder.js';

const COMPANY_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '22222222-2222-4222-8222-222222222221';
const EMP_ID = '33333333-3333-4333-8333-333333333301';
const SHIFT_ID = '44444444-4444-4444-8444-444444444401';

function makePrincipal(permissions: readonly string[]): AuthenticatedPrincipal {
  return {
    userId: USER_ID,
    companyId: COMPANY_ID,
    name: 'HR Officer',
    email: 'hr@example.test',
    mustChangePassword: false,
    sessionId: 'sess-dx-att',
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
  if (!Array.isArray(chunks)) return [];
  return chunks.flatMap(flattenParams);
}

function createFakeHrDxDb() {
  let seq = 1;
  const nextUuid = () => `dddddddd-dddd-4ddd-8ddd-${String(seq++).padStart(12, '0')}`;

  const state = {
    employees: [
      {
        id: EMP_ID,
        userId: USER_ID,
        employeeCode: '=EMP001', // formula injection payload on export test!
        biometricUserId: '0042',
        fullName: '+BadName',
        employmentType: 'permanent',
        employmentStatus: 'active',
        joiningDate: '2026-01-01',
        exitDate: null as string | null,
        defaultShiftId: SHIFT_ID,
        reportingManagerEmployeeId: null,
        branchId: null,
        branchName: 'HQ',
        departmentId: null,
        departmentName: 'Operations',
        designationName: 'Technician',
        isOnLeave: false,
        leaveStartDate: null,
        leaveEndDate: null,
      },
      {
        id: '33333333-3333-4333-8333-333333333302',
        userId: null,
        employeeCode: 'EMP-002',
        biometricUserId: '0099',
        fullName: 'Plain Tech',
        employmentType: 'field_technician',
        employmentStatus: 'active',
        joiningDate: '2026-01-01',
        exitDate: null as string | null,
        defaultShiftId: SHIFT_ID,
        reportingManagerEmployeeId: null,
        branchId: null,
        branchName: 'HQ',
        departmentId: null,
        departmentName: 'Operations',
        designationName: 'Technician',
        isOnLeave: false,
        leaveStartDate: null,
        leaveEndDate: null,
      },
    ],
    shifts: [
      {
        id: SHIFT_ID,
        companyId: COMPANY_ID,
        code: 'GEN-DAY',
        name: 'General Day Shift',
        startTime: '09:30',
        endTime: '18:30',
        isOvernight: false,
        breakMinutes: 60,
        graceMinutes: 15,
        lateMarksPerHalfDay: 3,
        minHalfDayMinutes: 240,
        minFullDayMinutes: 480,
        overtimeEligible: false,
        overtimeThresholdMinutes: 540,
        isDefault: true,
        isActive: true,
      },
    ],
    locks: [
      {
        id: 'lock-oct',
        companyId: COMPANY_ID,
        year: 2026,
        month: 10,
        status: 'locked',
        lockedByUserId: USER_ID,
        lockedAt: new Date(),
        unlockedByUserId: null,
        unlockedAt: null,
        unlockReason: null,
        rowVersion: 1,
      },
    ],
    punches: [
      {
        id: 'p-oct-existing',
        companyId: COMPANY_ID,
        employeeId: '33333333-3333-4333-8333-333333333302',
        punchedAt: new Date('2026-10-31T09:30:00+05:30'),
        attendanceDate: '2026-10-31',
        isDebounced: false,
        direction: 'in',
        source: 'biometric_import',
        deviceLabel: 'BIO-1',
        notes: '=CMD',
        projectId: null,
        amcVisitId: null,
        latitude: null,
        longitude: null,
        locationAccuracyMeters: null,
        photoStorageName: null,
        regularizationId: null,
        createdAt: new Date(),
      },
    ] as Array<Record<string, unknown>>,
    daily: [] as Array<Record<string, unknown>>,
    advisoryLocks: [] as string[],
    audits: [] as Array<Record<string, unknown>>,
  };

  type FakeExecutor = {
    execute: (q: unknown) => Promise<{ rows: never[] }>;
    insert: (t: unknown) => unknown;
    update: (t: unknown) => unknown;
    select: (f?: Record<string, unknown>) => unknown;
    transaction: <T>(fn: (tx: FakeExecutor) => Promise<T>) => Promise<T>;
  };

  const exec: FakeExecutor = {
    execute: async (query: unknown) => {
      const params = flattenParams(query);
      const lockKey = params.find(
        (p) => typeof p === 'string' && p.startsWith('hr-attendance-month:'),
      );
      if (typeof lockKey === 'string') state.advisoryLocks.push(lockKey);
      return { rows: [] };
    },
    insert: (table: unknown) => {
      const tableName = getTblName(table);
      return {
        values: (rawVal: Record<string, unknown> | Array<Record<string, unknown>>) => {
          const run = () => {
            if (tableName === 'audit_events') {
              const val = rawVal as Record<string, unknown>;
              state.audits.push(val);
              return [{ id: nextUuid() }];
            }
            if (tableName === 'hr_attendance_punches') {
              const items = Array.isArray(rawVal) ? rawVal : [rawVal];
              const inserted: Array<Record<string, unknown>> = [];
              for (const item of items) {
                const ts = (item.punchedAt as Date).toISOString();
                const exists = state.punches.some(
                  (p) => p.employeeId === item.employeeId && (p.punchedAt as Date).toISOString() === ts,
                );
                if (!exists) {
                  const row = { id: nextUuid(), createdAt: new Date(), ...item };
                  state.punches.push(row);
                  inserted.push(row);
                }
              }
              return inserted;
            }
            if (tableName === 'hr_daily_attendance') {
              const val = rawVal as Record<string, unknown>;
              const row = { id: nextUuid(), rowVersion: 1, ...val };
              const idx = state.daily.findIndex(
                (d) => d.employeeId === val.employeeId && d.attendanceDate === val.attendanceDate,
              );
              if (idx >= 0) state.daily[idx] = row;
              else state.daily.push(row);
              return [row];
            }
            return [{ id: nextUuid() }];
          };
          const chain = {
            onConflictDoNothing: () => chain,
            onConflictDoUpdate: () => chain,
            returning: () => Promise.resolve(run()),
            // oxlint-disable-next-line unicorn/no-thenable
            then: (res: (v: unknown) => void, rej?: (e: unknown) => void) =>
              Promise.resolve(run()).then(res, rej),
          };
          return chain;
        },
      };
    },
    update: (table: unknown) => {
      const tableName = getTblName(table);
      return {
        set: (patch: Record<string, unknown>) => ({
          where: (w: unknown) => {
            const params = flattenParams(w);
            if (tableName === 'hr_attendance_punches') {
              const found = state.punches.find((p) => params.includes(p.id));
              if (found) Object.assign(found, patch);
            }
            return Promise.resolve([]);
          },
        }),
      };
    },
    select: (fields?: Record<string, unknown>) => ({
      from: (table: unknown) => {
        const tableName = getTblName(table);
        let whereNode: unknown = null;
        const chain = {
          leftJoin: () => chain,
          innerJoin: () => chain,
          where: (w: unknown) => {
            whereNode = w;
            return chain;
          },
          orderBy: () => chain,
          limit: () => chain,
          // oxlint-disable-next-line unicorn/no-thenable
          then: (res: (v: unknown) => void, rej?: (e: unknown) => void) => {
            const params = flattenParams(whereNode);
            const evaluate = () => {
              if (tableName === 'company_holidays') return [];
              if (tableName === 'hr_shifts') return state.shifts;
              if (tableName === 'hr_attendance_month_locks') {
                return state.locks.filter(
                  (l) =>
                    (!params.includes(l.year) && !params.includes(l.month)) ||
                    (params.includes(l.year) && params.includes(l.month)),
                );
              }
              if (tableName === 'hr_attendance_punches') {
                if (fields && 'biometricUserId' in fields) {
                  return state.punches.map((p) => {
                    const emp = state.employees.find((e) => e.id === p.employeeId)!;
                    return {
                      employeeCode: emp.employeeCode,
                      biometricUserId: emp.biometricUserId,
                      punchedAt: p.punchedAt,
                      direction: p.direction,
                      deviceLabel: p.deviceLabel,
                      notes: p.notes,
                    };
                  });
                }
                return state.punches.map((p) => ({
                  ...p,
                  hasPhoto: false,
                }));
              }
              if (tableName === 'hr_employees') return state.employees;
              if (tableName === 'hr_daily_attendance') return [];
              return [];
            };
            return Promise.resolve(evaluate()).then(res, rej);
          },
        };
        return chain;
      },
    }),
    transaction: async <T>(fn: (tx: FakeExecutor) => Promise<T>): Promise<T> => fn(exec),
  };

  return { state, db: exec };
}

function captureMockResponse(): {
  response: Response;
  headers: Record<string, string>;
  getBuffer: () => Buffer;
} {
  const chunks: Buffer[] = [];
  const stream = new PassThrough();
  stream.on('data', (chunk: Buffer) => chunks.push(chunk));
  const headers: Record<string, string> = {};

  const response = Object.assign(stream, {
    statusCode: 200,
    status(code: number) {
      response.statusCode = code;
      return response;
    },
    setHeader(name: string, value: string) {
      headers[name.toLowerCase()] = String(value);
      return response;
    },
  });

  return {
    response: response as unknown as Response,
    headers,
    getBuffer: () => Buffer.concat(chunks),
  };
}

describe('Data Exchange: hr-attendance-punches & hr-attendance-muster', () => {
  let fake: ReturnType<typeof createFakeHrDxDb>;
  let dxService: DataExchangeService;
  const principal = makePrincipal(hrManagerPermissionCodes);

  beforeEach(() => {
    fake = createFakeHrDxDb();
    dxService = new DataExchangeService(fake.db as never);
  });

  it('parses IST timestamps & Excel native datetimes without +05:30 drift and exceeds default 500-row limit up to 20,000', async () => {
    // String formats
    expect(parseAttendanceTimestampIst('2026-11-15 09:30:00')?.toISOString()).toBe(
      '2026-11-15T04:00:00.000Z',
    );
    expect(parseAttendanceTimestampIst('15/11/2026 18:45')?.toISOString()).toBe(
      '2026-11-15T13:15:00.000Z',
    );
    expect(parseAttendanceTimestampIst('2026-02-30 09:30:00')).toBeNull();

    // Native Excel Date cell storing wall-clock UTC components "09:30:00" + >500 rows (550 rows)
    const def = getDataExchangeModule('hr-attendance-punches');
    const tpl = await buildTemplateWorkbook(def as never, await def.loadLookups(fake.db as never, COMPANY_ID, principal), true);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(tpl as unknown as Parameters<typeof wb.xlsx.load>[0]);
    const sheet = wb.getWorksheet('Attendance Punches')!;

    for (let i = 0; i < 550; i += 1) {
      const minute = i % 60;
      const hour = 8 + Math.floor(i / 60);
      const day = 1 + Math.floor(hour / 24);
      const hr = hour % 24;
      const excelWallClockDate = new Date(Date.UTC(2026, 10, day, hr, minute, 0));
      sheet.getRow(3 + i).values = ['EMP-002', '0099', excelWallClockDate, 'auto', 'BIO-1', ''];
    }
    const buf = Buffer.from(await wb.xlsx.writeBuffer());

    const dry = await dxService.dryRunImport(principal, 'hr-attendance-punches', {
      buffer: buf,
      originalname: 'punches-550.xlsx',
      mimetype: XLSX_MIME_TYPE,
      size: buf.length,
    });
    expect(dry.summary.totalRows).toBe(550);
    expect(dry.summary.errorRows).toBe(0);
    expect(dry.summary.toCreate).toBe(550);
    // First punch wall-clock 08:00 IST -> UTC 02:30 -> export/preview shows IST '2026-11-01 08:00:00'
    expect(dry.preview[0]!.key).toBe('EMP-002 · 2026-11-01 08:00:00');
  });

  it('runs duplicate check BEFORE locked-month check across locked/open boundary and acquires sorted multi-month shared locks', async () => {
    const def = getDataExchangeModule('hr-attendance-punches');
    const tpl = await buildTemplateWorkbook(def as never, await def.loadLookups(fake.db as never, COMPANY_ID, principal), true);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(tpl as unknown as Parameters<typeof wb.xlsx.load>[0]);
    const sheet = wb.getWorksheet('Attendance Punches')!;

    // Row 3: exact duplicate inside LOCKED Oct 2026 -> skipped (NOT blocked!)
    sheet.getRow(3).values = ['EMP-002', '0099', '2026-10-31 09:30:00', 'in', 'BIO-1', 'overlap'];
    // Row 4 & 5: net-new in Dec 2026 then Nov 2026 (unsorted in file; locks must be acquired Nov then Dec)
    sheet.getRow(4).values = ['EMP-002', '0099', '2026-12-01 09:30:00', 'in', 'BIO-1', ''];
    sheet.getRow(5).values = ['EMP-002', '0099', '2026-11-15 09:35:00', 'in', 'BIO-1', ''];
    const okBuf = Buffer.from(await wb.xlsx.writeBuffer());

    const commitRes = await dxService.commitImport(
      principal,
      'hr-attendance-punches',
      { buffer: okBuf, originalname: 'overlap.xlsx', mimetype: XLSX_MIME_TYPE, size: okBuf.length },
      'req-dx-commit',
    );
    expect(commitRes.summary).toEqual({ totalRows: 3, created: 2, updated: 1 });
    expect(fake.state.advisoryLocks).toEqual([
      `hr-attendance-month:${COMPANY_ID}:2026-11`,
      `hr-attendance-month:${COMPANY_ID}:2026-12`,
    ]);

    // Net-new punch in LOCKED Oct 2026 fails validation
    sheet.getRow(6).values = ['EMP-002', '0099', '2026-10-31 18:30:00', 'out', 'BIO-1', 'new-in-locked'];
    const failBuf = Buffer.from(await wb.xlsx.writeBuffer());
    const failDry = await dxService.dryRunImport(principal, 'hr-attendance-punches', {
      buffer: failBuf,
      originalname: 'locked-new.xlsx',
      mimetype: XLSX_MIME_TYPE,
      size: failBuf.length,
    });
    expect(failDry.summary.errorRows).toBe(1);
    expect(failDry.errors[0]!.rowNumber).toBe(6);
    expect(failDry.errors[0]!.message).toContain('2026-10 is locked');
  });

  it('enforces hr-attendance-muster export-only (405 on template/import) and formula-neutralizes exports', async () => {
    await expect(dxService.getTemplate(principal, 'hr-attendance-muster')).rejects.toBeInstanceOf(
      AppError,
    );
    await expect(
      dxService.getTemplate(principal, 'hr-attendance-muster'),
    ).rejects.toMatchObject({ code: 'METHOD_NOT_ALLOWED', statusCode: 405 });

    // Muster export neutralizes leading '+' / '=' cells
    const mockRes = captureMockResponse();
    await dxService.exportData(
      principal,
      'hr-attendance-muster',
      { year: 2026, month: 11 },
      mockRes.response,
      'req-muster-export',
    );
    const exportWb = new ExcelJS.Workbook();
    await exportWb.xlsx.load(mockRes.getBuffer() as unknown as Parameters<typeof exportWb.xlsx.load>[0]);
    const sheet = exportWb.getWorksheet('Muster 2026-11')!;
    expect(sheet.getRow(2).getCell(1).value).toBe("'=EMP001");
    expect(sheet.getRow(2).getCell(2).value).toBe("'+BadName");
  });
});
