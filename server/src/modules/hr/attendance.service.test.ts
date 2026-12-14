import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ForbiddenError } from '../../core/errors/appError.js';
import {
  hrManagerPermissionCodes,
  managementPermissionCodes,
  siteEngineerPermissionCodes,
} from '../../core/security/permissions.js';
import { ensureUploadRoot } from '../../infrastructure/storage/localFileStorage.js';
import type { AuthenticatedPrincipal } from '../auth/auth.types.js';
import { AttendanceService } from './attendance.service.js';

const COMPANY_ID = '11111111-1111-4111-8111-111111111111';
const HR_USER_ID = '22222222-2222-4222-8222-222222222221';
const TECH_USER_ID = '22222222-2222-4222-8222-222222222222';
const ADMIN_USER_ID = '22222222-2222-4222-8222-222222222223';
const MGMT_USER_ID = '22222222-2222-4222-8222-222222222224';
const TECH_EMP_ID = '33333333-3333-4333-8333-333333333331';
const HR_EMP_ID = '33333333-3333-4333-8333-333333333332';
const NON_LOGIN_EMP_ID = '33333333-3333-4333-8333-333333333333';
const SHIFT_ID = '44444444-4444-4444-8444-444444444441';

function makePrincipal(userId: string, permissions: readonly string[]): AuthenticatedPrincipal {
  return {
    userId,
    companyId: COMPANY_ID,
    name: `User ${userId.slice(-4)}`,
    email: `${userId.slice(-4)}@example.test`,
    mustChangePassword: false,
    sessionId: 'sess-att-1',
    grants: permissions.map((permissionCode) => ({
      permissionCode,
      scopeKind: 'company',
      scopeId: null,
      source: 'direct',
    })),
  };
}

function getTableName(table: unknown): string {
  return String((table as Record<symbol, unknown>)[Symbol.for('drizzle:Name')] ?? '');
}

function createFakeAttendanceDb() {
  let seq = 1;
  const nextUuid = () => `bbbbbbbb-bbbb-4bbb-8bbb-${String(seq++).padStart(12, '0')}`;

  const state = {
    shifts: new Map([
      [
        SHIFT_ID,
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
    ]),
    employees: new Map([
      [
        TECH_EMP_ID,
        {
          id: TECH_EMP_ID,
          companyId: COMPANY_ID,
          userId: TECH_USER_ID,
          employeeCode: 'TECH-01',
          biometricUserId: '1001',
          fullName: 'Field Tech',
          employmentType: 'field_technician',
          employmentStatus: 'active',
          joiningDate: '2026-01-01',
          exitDate: null as string | null,
          defaultShiftId: SHIFT_ID,
          reportingManagerEmployeeId: HR_EMP_ID,
          branchId: null,
          departmentId: null,
          isOnLeave: false,
          leaveStartDate: null as string | null,
          leaveEndDate: null as string | null,
        },
      ],
      [
        HR_EMP_ID,
        {
          id: HR_EMP_ID,
          companyId: COMPANY_ID,
          userId: HR_USER_ID,
          employeeCode: 'HR-01',
          biometricUserId: '1002',
          fullName: 'HR Officer',
          employmentType: 'permanent',
          employmentStatus: 'active',
          joiningDate: '2026-01-01',
          exitDate: null as string | null,
          defaultShiftId: SHIFT_ID,
          reportingManagerEmployeeId: null as string | null,
          branchId: null,
          departmentId: null,
          isOnLeave: false,
          leaveStartDate: null as string | null,
          leaveEndDate: null as string | null,
        },
      ],
      [
        NON_LOGIN_EMP_ID,
        {
          id: NON_LOGIN_EMP_ID,
          companyId: COMPANY_ID,
          userId: null as string | null,
          employeeCode: 'FIT-01',
          biometricUserId: '1003',
          fullName: 'Fitter NonLogin',
          employmentType: 'field_technician',
          employmentStatus: 'active',
          joiningDate: '2026-01-01',
          exitDate: null as string | null,
          defaultShiftId: SHIFT_ID,
          reportingManagerEmployeeId: HR_EMP_ID,
          branchId: null,
          departmentId: null,
          isOnLeave: false,
          leaveStartDate: null as string | null,
          leaveEndDate: null as string | null,
        },
      ],
    ]),
    punches: new Map<string, Record<string, unknown>>(),
    daily: new Map<string, Record<string, unknown>>(),
    locks: new Map<string, Record<string, unknown>>(),
    regularizations: new Map<string, Record<string, unknown>>(),
    idempotency: new Map<string, Record<string, unknown>>(),
    audits: [] as Array<{ action: string; targetId: string | null; metadata: Record<string, unknown> }>,
    advisoryLocks: [] as Array<{ kind: 'shared' | 'exclusive'; key: string }>,
  };

  function flattenParams(node: unknown): unknown[] {
    if (Array.isArray(node)) {
      return node.flatMap(flattenParams);
    }
    if (typeof node === 'string' || typeof node === 'number' || typeof node === 'boolean') {
      return [node];
    }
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

  function makeExecutor() {
    type FakeExecutor = {
      execute: (query: unknown) => Promise<{ rows: never[] }>;
      insert: (table: unknown) => unknown;
      update: (table: unknown) => unknown;
      select: (fields?: Record<string, unknown>) => unknown;
      transaction: <T>(fn: (tx: FakeExecutor) => Promise<T>) => Promise<T>;
    };
    const exec: FakeExecutor = {
      execute: async (query: unknown) => {
        const params = flattenParams(query);
        const rawText = JSON.stringify(query);
        const lockKey = params.find(
          (p) => typeof p === 'string' && p.startsWith('hr-attendance-month:'),
        );
        if (typeof lockKey === 'string') {
          state.advisoryLocks.push({
            kind: rawText.includes('pg_advisory_xact_lock_shared') ? 'shared' : 'exclusive',
            key: lockKey,
          });
        }
        return { rows: [] };
      },
      insert: (table: unknown) => {
        const tableName = getTableName(table);
        return {
          values: (rawVal: Record<string, unknown>) => {
            let skipConflict = false;
            let updateSet: Record<string, unknown> | null = null;

            const run = () => {
              if (tableName === 'audit_events') {
                state.audits.push({
                  action: String(rawVal.action),
                  targetId: (rawVal.targetId as string | null) ?? null,
                  metadata: (rawVal.metadata as Record<string, unknown>) ?? {},
                });
                return [{ id: nextUuid() }];
              }
              if (tableName === 'idempotency_records') {
                const k = `${rawVal.actorUserId}:${rawVal.action}:${rawVal.idempotencyKey}`;
                if (state.idempotency.has(k) && skipConflict) return [];
                const row = { id: nextUuid(), ...rawVal };
                state.idempotency.set(k, row);
                return [row];
              }
              if (tableName === 'hr_attendance_punches') {
                const ts = (rawVal.punchedAt as Date).toISOString();
                const dup = [...state.punches.values()].find(
                  (p) => p.employeeId === rawVal.employeeId && (p.punchedAt as Date).toISOString() === ts,
                );
                if (dup) {
                  if (skipConflict) return [];
                  throw new Error('23505 duplicate punch');
                }
                const row = {
                  id: nextUuid(),
                  createdAt: new Date(),
                  direction: rawVal.direction ?? 'auto',
                  isDebounced: rawVal.isDebounced ?? false,
                  deviceLabel: rawVal.deviceLabel ?? null,
                  projectId: rawVal.projectId ?? null,
                  amcVisitId: rawVal.amcVisitId ?? null,
                  latitude: rawVal.latitude ?? null,
                  longitude: rawVal.longitude ?? null,
                  locationAccuracyMeters: rawVal.locationAccuracyMeters ?? null,
                  photoStorageName: rawVal.photoStorageName ?? null,
                  photoOriginalName: rawVal.photoOriginalName ?? null,
                  photoMimeType: rawVal.photoMimeType ?? null,
                  photoSizeBytes: rawVal.photoSizeBytes ?? null,
                  photoChecksumSha256: rawVal.photoChecksumSha256 ?? null,
                  regularizationId: rawVal.regularizationId ?? null,
                  notes: rawVal.notes ?? null,
                  ...rawVal,
                };
                state.punches.set(String(row.id), row);
                return [row];
              }
              if (tableName === 'hr_daily_attendance') {
                const k = `${rawVal.employeeId}:${rawVal.attendanceDate}`;
                const existing = state.daily.get(k);
                if (existing && updateSet) {
                  const updated = {
                    ...existing,
                    ...rawVal,
                    rowVersion: Number(existing.rowVersion ?? 1) + 1,
                  };
                  state.daily.set(k, updated);
                  return [updated];
                }
                const row = { id: nextUuid(), rowVersion: 1, ...rawVal };
                state.daily.set(k, row);
                return [row];
              }
              if (tableName === 'hr_attendance_month_locks') {
                const k = `${rawVal.year}-${rawVal.month}`;
                const existing = state.locks.get(k);
                if (existing && updateSet) {
                  const updated = {
                    ...existing,
                    status: 'locked',
                    lockedByUserId: rawVal.lockedByUserId,
                    lockedAt: rawVal.lockedAt,
                    rowVersion: Number(existing.rowVersion ?? 1) + 1,
                  };
                  state.locks.set(k, updated);
                  return [updated];
                }
                const row = {
                  id: nextUuid(),
                  unlockedByUserId: null,
                  unlockedAt: null,
                  unlockReason: null,
                  rowVersion: 1,
                  ...rawVal,
                };
                state.locks.set(k, row);
                return [row];
              }
              return [{ id: nextUuid(), ...rawVal }];
            };

            const chain = {
              onConflictDoNothing: () => {
                skipConflict = true;
                return chain;
              },
              onConflictDoUpdate: (opts: { set: Record<string, unknown> }) => {
                updateSet = opts.set;
                return chain;
              },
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
        const tableName = getTableName(table);
        return {
          set: (patch: Record<string, unknown>) => {
            let whereNode: unknown = null;
            const chain = {
              where: (w: unknown) => {
                whereNode = w;
                return chain;
              },
              returning: () => {
                const params = flattenParams(whereNode);
                if (tableName === 'hr_attendance_month_locks') {
                  const found = [...state.locks.values()].find(
                    (l) => params.includes(l.year) && params.includes(l.month) && l.status === 'locked',
                  );
                  if (!found) return Promise.resolve([]);
                  const updated = {
                    ...found,
                    ...patch,
                    rowVersion: Number(found.rowVersion ?? 1) + 1,
                  };
                  state.locks.set(`${found.year}-${found.month}`, updated);
                  return Promise.resolve([updated]);
                }
                if (tableName === 'hr_daily_attendance') {
                  const found = [...state.daily.values()].find(
                    (d) => params.includes(d.id) && params.includes(d.rowVersion),
                  );
                  if (!found) return Promise.resolve([]);
                  const updated = {
                    ...found,
                    ...patch,
                    rowVersion: Number(found.rowVersion ?? 1) + 1,
                  };
                  state.daily.set(`${found.employeeId}:${found.attendanceDate}`, updated);
                  return Promise.resolve([updated]);
                }
                if (tableName === 'hr_attendance_punches') {
                  const found = [...state.punches.values()].find((p) => params.includes(p.id));
                  if (found) Object.assign(found, patch);
                  return Promise.resolve(found ? [found] : []);
                }
                return Promise.resolve([]);
              },
              // oxlint-disable-next-line unicorn/no-thenable
              then: (res: (v: unknown) => void, rej?: (e: unknown) => void) =>
                chain.returning().then(res, rej),
            };
            return chain;
          },
        };
      },
      select: (fields?: Record<string, unknown>) => ({
        from: (table: unknown) => {
          const tableName = getTableName(table);
          let whereNode: unknown = null;
          let limitN = 1000;
          const chain = {
            leftJoin: () => chain,
            innerJoin: () => chain,
            where: (w: unknown) => {
              whereNode = w;
              return chain;
            },
            orderBy: () => chain,
            limit: (n: number) => {
              limitN = n;
              return chain;
            },
            // oxlint-disable-next-line unicorn/no-thenable
            then: (res: (v: unknown) => void, rej?: (e: unknown) => void) => {
              const params = flattenParams(whereNode);
              const uuidParams = params.filter(
                (p): p is string =>
                  typeof p === 'string' &&
                  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(p) &&
                  p !== COMPANY_ID,
              );
              const dateParams = params
                .filter((p): p is string => typeof p === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p))
                .sort();
              const evaluate = () => {
                if (tableName === 'company_holidays') return [];
                if (tableName === 'hr_shifts') return [...state.shifts.values()];
                if (tableName === 'hr_employees') {
                  const emps = [...state.employees.values()];
                  const filtered =
                    uuidParams.length > 0
                      ? emps.filter(
                          (e) =>
                            uuidParams.includes(e.id) ||
                            (e.userId !== null && uuidParams.includes(e.userId)),
                        )
                      : emps;
                  return filtered.map((e) => ({
                    ...e,
                    departmentName: null,
                    designationName: null,
                    branchName: null,
                  }));
                }
                if (tableName === 'idempotency_records') {
                  const match = [...state.idempotency.values()].find(
                    (r) => params.includes(r.actorUserId) && params.includes(r.idempotencyKey),
                  );
                  return match ? [match] : [];
                }
                if (tableName === 'hr_attendance_month_locks') {
                  const match = [...state.locks.values()].find(
                    (l) => params.includes(l.year) && params.includes(l.month),
                  );
                  if (!match) return [];
                  return fields && 'lock' in fields ? [{ lock: match, lockedByName: 'Admin' }] : [match];
                }
                if (tableName === 'hr_attendance_regularizations') {
                  const allRegs = [...state.regularizations.values()].filter(
                    (r) =>
                      r.status === 'pending' &&
                      (dateParams.length === 0 ||
                        (String(r.attendanceDate) >= dateParams[0]! &&
                          String(r.attendanceDate) <= dateParams[dateParams.length - 1]!)),
                  );
                  if (fields && 'total' in fields) {
                    return [{ total: allRegs.length }];
                  }
                  if (fields && 'requestNumber' in fields && !('id' in fields)) {
                    return allRegs
                      .map((r) => ({ requestNumber: String(r.requestNumber) }))
                      .sort((a, b) => a.requestNumber.localeCompare(b.requestNumber))
                      .slice(0, limitN);
                  }
                  return [];
                }
                if (tableName === 'hr_attendance_punches') {
                  if (fields && 'punch' in fields) {
                    const matched = [...state.punches.values()].find((p) => params.includes(p.id));
                    if (!matched) return [];
                    const emp = state.employees.get(String(matched.employeeId))!;
                    return [
                      {
                        punch: matched,
                        employeeUserId: emp.userId,
                        employeeCode: emp.employeeCode,
                        employeeName: emp.fullName,
                        reportingManagerEmployeeId: emp.reportingManagerEmployeeId,
                      },
                    ];
                  }
                  return [...state.punches.values()]
                    .filter((p) => uuidParams.includes(String(p.employeeId)))
                    .map((p) => ({
                      ...p,
                      hasPhoto: Boolean(p.photoStorageName),
                    }));
                }
                if (tableName === 'hr_daily_attendance') {
                  return [...state.daily.values()]
                    .filter((d) => {
                      if (!uuidParams.includes(String(d.employeeId))) return false;
                      if (dateParams.length === 1) return d.attendanceDate === dateParams[0];
                      if (dateParams.length >= 2) {
                        const dateStr = String(d.attendanceDate);
                        return dateStr >= dateParams[0]! && dateStr <= dateParams[dateParams.length - 1]!;
                      }
                      return true;
                    })
                    .map((d) => ({
                      row: d,
                      approvedRegularizationStatus: null,
                      overriddenByName: null,
                    }));
                }
                return [];
              };
              return Promise.resolve(evaluate()).then(res, rej);
            },
          };
          return chain;
        },
      }),
      transaction: async <T>(fn: (tx: typeof exec) => Promise<T>): Promise<T> => fn(exec),
    };
    return exec;
  }

  return { state, db: makeExecutor() };
}

describe('HR Phase 2 Attendance Service & Security (Stage 2b)', () => {
  let fake: ReturnType<typeof createFakeAttendanceDb>;
  let service: AttendanceService;
  let tempRoot: string;

  const techPrincipal = makePrincipal(TECH_USER_ID, siteEngineerPermissionCodes);
  const hrPrincipal = makePrincipal(HR_USER_ID, hrManagerPermissionCodes);
  const mgmtPrincipal = makePrincipal(MGMT_USER_ID, managementPermissionCodes);
  const adminPrincipal = makePrincipal(ADMIN_USER_ID, ['system.access.all']);

  beforeAll(async () => {
    tempRoot = await mkdtemp(path.join(os.tmpdir(), 'hr-att-svc-'));
    await ensureUploadRoot(tempRoot);
  });

  afterAll(async () => {
    await rm(tempRoot, { recursive: true, force: true }).catch(() => undefined);
  });

  beforeEach(() => {
    fake = createFakeAttendanceDb();
    service = new AttendanceService(fake.db as never);
  });

  it('enforces field punch idempotency replay and rejects payload mismatch with 409', async () => {
    const first = await service.recordFieldPunch(
      techPrincipal,
      { direction: 'in', latitude: 23.0225, longitude: 72.5714, locationAccuracyMeters: 15 },
      undefined,
      'idem-punch-001',
      'req-1',
    );
    expect(first.status).toBe(201);
    expect(first.replayed).toBe(false);
    expect(fake.state.punches.size).toBe(1);
    expect(fake.state.advisoryLocks.some((l) => l.kind === 'shared')).toBe(true);

    // Exact replay returns same response with 0 new punches
    const replay = await service.recordFieldPunch(
      techPrincipal,
      { direction: 'in', latitude: 23.0225, longitude: 72.5714, locationAccuracyMeters: 15 },
      undefined,
      'idem-punch-001',
      'req-2',
    );
    expect(replay.replayed).toBe(true);
    expect(fake.state.punches.size).toBe(1);
    expect(replay.body).toEqual(first.body);

    // Same key with modified payload fails with 409 Conflict
    await expect(
      service.recordFieldPunch(
        techPrincipal,
        { direction: 'out', latitude: 23.0225, longitude: 72.5714 },
        undefined,
        'idem-punch-001',
        'req-3',
      ),
    ).rejects.toMatchObject({ statusCode: 409 });
  });

  it('audits cross-person punch photo views and enforces team/company read scoping', async () => {
    const punchId = '77777777-7777-4777-8777-777777777771';
    fake.state.punches.set(punchId, {
      id: punchId,
      companyId: COMPANY_ID,
      employeeId: TECH_EMP_ID,
      punchedAt: new Date('2026-12-01T04:00:00Z'),
      attendanceDate: '2026-12-01',
      isDebounced: false,
      direction: 'in',
      source: 'mobile_field',
      photoStorageName: 'TECH-01_Field_Tech/hr_attendance/00000000-0000-4000-8000-000000000099.jpg',
      photoOriginalName: 'selfie.jpg',
      photoMimeType: 'image/jpeg',
    });

    // Self download does not emit cross-person audit
    const selfPhoto = await service.getPunchPhotoForDownload(techPrincipal, punchId, true, 'req-self');
    expect(selfPhoto.originalName).toBe('selfie.jpg');
    expect(fake.state.audits.some((a) => a.action === 'hr.attendance.photo_viewed')).toBe(false);

    // Direct reporting manager (HR_EMP_ID) download writes audit event
    const mgrPhoto = await service.getPunchPhotoForDownload(hrPrincipal, punchId, false, 'req-mgr');
    expect(mgrPhoto.mimeType).toBe('image/jpeg');
    expect(
      fake.state.audits.some(
        (a) => a.action === 'hr.attendance.photo_viewed' && a.targetId === punchId,
      ),
    ).toBe(true);

    // Another unrelated employee without team/company read gets 403
    const outsider = makePrincipal('22222222-2222-4222-8222-999999999999', siteEngineerPermissionCodes);
    await expect(
      service.getPunchPhotoForDownload(outsider, punchId, true, 'req-outsider'),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('enforces anti-self manual punch and anti-self day override (non-admin 403, admin audited override)', async () => {
    // Non-admin HR cannot record manual punch for self
    await expect(
      service.recordManualPunch(
        hrPrincipal,
        { employeeId: HR_EMP_ID, punchedAt: '2026-12-01T09:30:00+05:30', direction: 'in' },
        'req-self-man',
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);

    // Non-admin HR CAN record manual punch for non-login field technician
    const nonLoginPunch = await service.recordManualPunch(
      hrPrincipal,
      { employeeId: NON_LOGIN_EMP_ID, punchedAt: '2026-12-01T09:30:00+05:30', direction: 'in' },
      'req-fit-man',
    );
    expect(nonLoginPunch.punch.source).toBe('manual_hr');

    // Non-admin HR cannot override own daily status
    await expect(
      service.overrideEmployeeDay(
        hrPrincipal,
        HR_EMP_ID,
        '2026-12-01',
        { status: 'present', overrideReason: 'Self fix attempt', expectedVersion: 1 },
        'req-self-ovr',
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);

    // Admin self-override sets administratorOverride: true
    fake.state.employees.set(ADMIN_USER_ID, {
      id: ADMIN_USER_ID,
      companyId: COMPANY_ID,
      userId: ADMIN_USER_ID,
      employeeCode: 'ADM-01',
      biometricUserId: null as unknown as string,
      fullName: 'Sys Admin',
      employmentType: 'permanent',
      employmentStatus: 'active',
      joiningDate: '2026-01-01',
      exitDate: null,
      defaultShiftId: SHIFT_ID,
      reportingManagerEmployeeId: null,
      branchId: null,
      departmentId: null,
      isOnLeave: false,
      leaveStartDate: null,
      leaveEndDate: null,
    });
    const adminOvr = await service.overrideEmployeeDay(
      adminPrincipal,
      ADMIN_USER_ID,
      '2026-12-01',
      { status: 'present', overrideReason: 'Emergency admin override', expectedVersion: 1 },
      'req-adm-ovr',
    );
    expect(adminOvr.status).toBe('present');
    expect(
      fake.state.audits.some(
        (a) =>
          a.action === 'hr.attendance.manual_overridden' &&
          a.metadata.administratorOverride === true,
      ),
    ).toBe(true);
  });

  it('preserves on_leave & manual overrides on recalculate and enforces month lock/unlock segregation & pending blocker limit', async () => {
    fake.state.daily.set(`${TECH_EMP_ID}:2026-11-02`, {
      id: 'd-leave',
      companyId: COMPANY_ID,
      employeeId: TECH_EMP_ID,
      attendanceDate: '2026-11-02',
      shiftId: SHIFT_ID,
      status: 'on_leave',
      firstInAt: null,
      lastOutAt: null,
      grossMinutes: 0,
      workedMinutes: 0,
      lateMinutes: 0,
      earlyExitMinutes: 0,
      overtimeMinutes: 0,
      punchCount: 0,
      isLate: false,
      workedOnHoliday: false,
      workedOnWeekOff: false,
      approvedRegularizationId: null,
      isManualOverride: false,
      overrideReason: null,
      overriddenByUserId: null,
      overriddenAt: null,
      rowVersion: 1,
    });

    await service.recalculateMonth(
      hrPrincipal,
      { year: 2026, month: 11, employeeId: TECH_EMP_ID, forceOverwriteManual: false },
      'req-recalc',
    );
    expect(fake.state.daily.get(`${TECH_EMP_ID}:2026-11-02`)?.status).toBe('on_leave');

    // Cannot lock current IST month
    const nowIst = new Date();
    const curYear = nowIst.getUTCFullYear();
    const curMonth = nowIst.getUTCMonth() + 1;
    await expect(
      service.lockMonth(hrPrincipal, curYear, curMonth, 'req-inc'),
    ).rejects.toMatchObject({ code: 'CANNOT_LOCK_INCOMPLETE_MONTH', statusCode: 422 });

    // Seed 25 pending regularizations in Nov 2026 -> lock rejects with total=25 & top 20 numbers
    for (let i = 1; i <= 25; i += 1) {
      fake.state.regularizations.set(`reg-${i}`, {
        id: `reg-${i}`,
        companyId: COMPANY_ID,
        requestNumber: `ATREG-2026-${String(i).padStart(5, '0')}`,
        attendanceDate: '2026-11-10',
        status: 'pending',
      });
    }
    await expect(service.lockMonth(hrPrincipal, 2026, 11, 'req-pend')).rejects.toMatchObject({
      code: 'PENDING_REGULARIZATIONS_EXIST',
      statusCode: 409,
      details: {
        totalPendingCount: 25,
        pendingRequestNumbers: expect.arrayContaining(['ATREG-2026-00001', 'ATREG-2026-00020']),
      },
    });
    try {
      await service.lockMonth(hrPrincipal, 2026, 11, 'req-pend-2');
    } catch (err) {
      const details = (err as { details: { pendingRequestNumbers: string[] } }).details;
      expect(details.pendingRequestNumbers).toHaveLength(20);
      expect(details.pendingRequestNumbers).not.toContain('ATREG-2026-00021');
    }

    // Clear pending regularizations -> HR locks Nov 2026 -> exclusive lock acquired
    fake.state.regularizations.clear();
    const locked = await service.lockMonth(hrPrincipal, 2026, 11, 'req-lock');
    expect(locked.status).toBe('locked');
    expect(fake.state.advisoryLocks.some((l) => l.kind === 'exclusive')).toBe(true);

    // Locked month rejects recalculate & manual overrides with 409 ATTENDANCE_MONTH_LOCKED
    await expect(
      service.recalculateMonth(
        hrPrincipal,
        { year: 2026, month: 11, forceOverwriteManual: false },
        'req-recalc-locked',
      ),
    ).rejects.toMatchObject({ code: 'ATTENDANCE_MONTH_LOCKED', statusCode: 409 });

    // Unlock segregated from hr_manager, granted to management
    expect(hrManagerPermissionCodes).not.toContain('hr.attendance.unlock');
    const unlocked = await service.unlockMonth(
      mgmtPrincipal,
      2026,
      11,
      'Late contractor sheet received',
      'req-unlock',
    );
    expect(unlocked.status).toBe('open');
    expect(fake.state.audits.some((a) => a.action === 'hr.attendance.month_unlocked')).toBe(true);
  });

  it('pre-validates active employee, exited guard, and locked month before Multer streams bytes (B-37)', async () => {
    const unlinkedPrincipal = makePrincipal(
      '22222222-2222-4222-8222-999999999998',
      siteEngineerPermissionCodes,
    );
    await expect(service.assertFieldPunchPreValidation(unlinkedPrincipal)).rejects.toMatchObject({
      code: 'HR_PROFILE_NOT_LINKED',
      statusCode: 403,
    });

    const emp = fake.state.employees.get(TECH_EMP_ID)!;
    emp.employmentStatus = 'exited';
    emp.exitDate = '2026-12-01';
    await expect(service.assertFieldPunchPreValidation(techPrincipal)).rejects.toMatchObject({
      code: 'EMPLOYEE_EXITED',
      statusCode: 409,
    });
    emp.employmentStatus = 'active';
    emp.exitDate = null;

    // Lock current IST month in fake state -> assertFieldPunchPreValidation rejects 409 ATTENDANCE_MONTH_LOCKED
    const nowIst = new Date(Date.now() + 330 * 60_000);
    const curY = nowIst.getUTCFullYear();
    const curM = nowIst.getUTCMonth() + 1;
    fake.state.locks.set(`${curY}-${curM}`, {
      id: 'lock-cur',
      year: curY,
      month: curM,
      status: 'locked',
      lockedByUserId: ADMIN_USER_ID,
      lockedAt: new Date(),
      rowVersion: 1,
    });
    await expect(service.assertFieldPunchPreValidation(techPrincipal)).rejects.toMatchObject({
      code: 'ATTENDANCE_MONTH_LOCKED',
      statusCode: 409,
    });
  });
});
