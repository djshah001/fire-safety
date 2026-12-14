import { beforeEach, describe, expect, it } from 'vitest';
import {
  hrManagerPermissionCodes,
  salesManagerPermissionCodes,
  siteEngineerPermissionCodes,
} from '../../core/security/permissions.js';
import type { AuthenticatedPrincipal } from '../auth/auth.types.js';
import { formatPiiFreeApprovalSummary } from '../platform/platform.jobs.js';
import {
  AttendanceService,
  listEligibleAttendanceApproverUserIds,
} from './attendance.service.js';

const COMPANY_ID = '11111111-1111-4111-8111-111111111111';
const TECH_USER_ID = '22222222-2222-4222-8222-222222222201';
const MGR_USER_ID = '22222222-2222-4222-8222-222222222202';
const HR_USER_ID = '22222222-2222-4222-8222-222222222203';
const COVER_USER_ID = '22222222-2222-4222-8222-222222222204';
const ADMIN_USER_ID = '22222222-2222-4222-8222-222222222205';

const TECH_EMP_ID = '33333333-3333-4333-8333-333333333301';
const MGR_EMP_ID = '33333333-3333-4333-8333-333333333302';
const HR_EMP_ID = '33333333-3333-4333-8333-333333333303';
const SHIFT_NIGHT_ID = '44444444-4444-4444-8444-444444444402';

function makePrincipal(userId: string, permissions: readonly string[]): AuthenticatedPrincipal {
  return {
    userId,
    companyId: COMPANY_ID,
    name: `Actor ${userId.slice(-4)}`,
    email: `${userId.slice(-4)}@example.test`,
    mustChangePassword: false,
    sessionId: 'sess-reg-1',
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

function createFakeRegDb() {
  let seq = 1;
  let counterVal = 1;
  const nextUuid = () => `cccccccc-cccc-4ccc-8ccc-${String(seq++).padStart(12, '0')}`;

  const state = {
    shifts: new Map([
      [
        SHIFT_NIGHT_ID,
        {
          id: SHIFT_NIGHT_ID,
          companyId: COMPANY_ID,
          code: 'NIGHT',
          name: 'Night Shift',
          startTime: '22:00',
          endTime: '06:00',
          isOvernight: true,
          breakMinutes: 0,
          graceMinutes: 15,
          lateMarksPerHalfDay: 3,
          minHalfDayMinutes: 240,
          minFullDayMinutes: 460,
          overtimeEligible: false,
          overtimeThresholdMinutes: 480,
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
          fullName: 'Field Tech',
          employmentType: 'field_technician',
          employmentStatus: 'active',
          joiningDate: '2026-01-01',
          exitDate: null as string | null,
          defaultShiftId: SHIFT_NIGHT_ID,
          reportingManagerEmployeeId: MGR_EMP_ID as string | null,
          branchId: null,
          departmentId: null,
          isOnLeave: false,
          leaveStartDate: null,
          leaveEndDate: null,
        },
      ],
      [
        MGR_EMP_ID,
        {
          id: MGR_EMP_ID,
          companyId: COMPANY_ID,
          userId: MGR_USER_ID,
          employeeCode: 'MGR-01',
          fullName: 'Reporting Manager',
          employmentType: 'permanent',
          employmentStatus: 'active',
          joiningDate: '2026-01-01',
          exitDate: null as string | null,
          defaultShiftId: SHIFT_NIGHT_ID,
          reportingManagerEmployeeId: null as string | null,
          branchId: null,
          departmentId: null,
          isOnLeave: false,
          leaveStartDate: null,
          leaveEndDate: null,
        },
      ],
      [
        HR_EMP_ID,
        {
          id: HR_EMP_ID,
          companyId: COMPANY_ID,
          userId: HR_USER_ID,
          employeeCode: 'HR-01',
          fullName: 'HR Officer',
          employmentType: 'permanent',
          employmentStatus: 'active',
          joiningDate: '2026-01-01',
          exitDate: null as string | null,
          defaultShiftId: SHIFT_NIGHT_ID,
          reportingManagerEmployeeId: null as string | null,
          branchId: null,
          departmentId: null,
          isOnLeave: false,
          leaveStartDate: null,
          leaveEndDate: null,
        },
      ],
    ]),
    users: new Map([
      [
        TECH_USER_ID,
        {
          id: TECH_USER_ID,
          companyId: COMPANY_ID,
          name: 'Tech',
          status: 'active',
          disabledAt: null,
          isOnLeave: false,
          leaveStartDate: null,
          leaveEndDate: null,
          coveringEmployeeId: null as string | null,
        },
      ],
      [
        MGR_USER_ID,
        {
          id: MGR_USER_ID,
          companyId: COMPANY_ID,
          name: 'Mgr',
          status: 'active',
          disabledAt: null,
          isOnLeave: false,
          leaveStartDate: null,
          leaveEndDate: null,
          coveringEmployeeId: COVER_USER_ID as string | null,
        },
      ],
      [
        COVER_USER_ID,
        {
          id: COVER_USER_ID,
          companyId: COMPANY_ID,
          name: 'Cover Mgr',
          status: 'active',
          disabledAt: null,
          isOnLeave: false,
          leaveStartDate: null,
          leaveEndDate: null,
          coveringEmployeeId: null as string | null,
        },
      ],
      [
        HR_USER_ID,
        {
          id: HR_USER_ID,
          companyId: COMPANY_ID,
          name: 'HR',
          status: 'active',
          disabledAt: null,
          isOnLeave: false,
          leaveStartDate: null,
          leaveEndDate: null,
          coveringEmployeeId: null as string | null,
        },
      ],
    ]),
    userPerms: new Map<string, string[]>([
      [TECH_USER_ID, [...siteEngineerPermissionCodes]],
      [MGR_USER_ID, [...salesManagerPermissionCodes]],
      [COVER_USER_ID, ['hr.attendance.approve']],
      [HR_USER_ID, [...hrManagerPermissionCodes]],
    ]),
    regularizations: new Map<string, Record<string, unknown>>(),
    punches: new Map<string, Record<string, unknown>>(),
    daily: new Map<string, Record<string, unknown>>(),
    notifications: [] as Array<Record<string, unknown>>,
    audits: [] as Array<{ action: string; targetId: string | null; metadata: Record<string, unknown> }>,
  };

  type FakeExecutor = {
    execute: (q: unknown) => Promise<{ rows: never[] }>;
    insert: (t: unknown) => unknown;
    update: (t: unknown) => unknown;
    select: (f?: Record<string, unknown>) => unknown;
    transaction: <T>(fn: (tx: FakeExecutor) => Promise<T>) => Promise<T>;
  };

  const exec: FakeExecutor = {
    execute: async () => ({ rows: [] }),
    insert: (table: unknown) => {
      const tableName = getTableName(table);
      return {
        values: (rawVal: Record<string, unknown> | Array<Record<string, unknown>>) => {
          let skipConflict = false;
          let updateSet: Record<string, unknown> | null = null;
          const run = () => {
            if (tableName === 'notifications') {
              const items = Array.isArray(rawVal) ? rawVal : [rawVal];
              state.notifications.push(...items);
              return items;
            }
            const val = rawVal as Record<string, unknown>;
            if (tableName === 'audit_events') {
              state.audits.push({
                action: String(val.action),
                targetId: (val.targetId as string | null) ?? null,
                metadata: (val.metadata as Record<string, unknown>) ?? {},
              });
              return [{ id: nextUuid() }];
            }
            if (tableName === 'document_counters') {
              const allocated = counterVal++;
              return [{ allocated }];
            }
            if (tableName === 'hr_attendance_regularizations') {
              const row = {
                id: nextUuid(),
                rowVersion: 1,
                decidedByUserId: null,
                decisionReason: null,
                decidedAt: null,
                createdAt: new Date(),
                updatedAt: new Date(),
                ...val,
              };
              state.regularizations.set(String(row.id), row);
              return [row];
            }
            if (tableName === 'hr_attendance_punches') {
              const ts = (val.punchedAt as Date).toISOString();
              const dup = [...state.punches.values()].find(
                (p) => p.employeeId === val.employeeId && (p.punchedAt as Date).toISOString() === ts,
              );
              if (dup) {
                if (skipConflict) return [];
                throw new Error('23505');
              }
              const row = {
                id: nextUuid(),
                createdAt: new Date(),
                isDebounced: false,
                direction: val.direction ?? 'auto',
                deviceLabel: null,
                projectId: null,
                amcVisitId: null,
                latitude: null,
                longitude: null,
                locationAccuracyMeters: null,
                photoStorageName: null,
                regularizationId: val.regularizationId ?? null,
                notes: val.notes ?? null,
                ...val,
              };
              state.punches.set(String(row.id), row);
              return [row];
            }
            if (tableName === 'hr_daily_attendance') {
              const k = `${val.employeeId}:${val.attendanceDate}`;
              const existing = state.daily.get(k);
              if (existing && updateSet) {
                const updated = {
                  ...existing,
                  ...val,
                  rowVersion: Number(existing.rowVersion ?? 1) + 1,
                };
                state.daily.set(k, updated);
                return [updated];
              }
              const row = { id: nextUuid(), rowVersion: 1, ...val };
              state.daily.set(k, row);
              return [row];
            }
            return [{ id: nextUuid(), ...val }];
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
              if (tableName === 'hr_attendance_regularizations') {
                const reg = [...state.regularizations.values()].find(
                  (r) => params.includes(r.id) && r.status === 'pending' && params.includes(r.rowVersion),
                );
                if (!reg) return Promise.resolve([]);
                const updated = {
                  ...reg,
                  ...patch,
                  rowVersion: Number(reg.rowVersion ?? 1) + 1,
                };
                state.regularizations.set(String(reg.id), updated);
                return Promise.resolve([updated]);
              }
              if (tableName === 'hr_daily_attendance') {
                for (const [k, d] of state.daily.entries()) {
                  if (params.includes(d.employeeId) && params.includes(d.attendanceDate)) {
                    const updated = { ...d, ...patch, rowVersion: Number(d.rowVersion ?? 1) + 1 };
                    state.daily.set(k, updated);
                    return Promise.resolve([updated]);
                  }
                }
              }
              if (tableName === 'hr_attendance_punches') {
                const p = [...state.punches.values()].find((x) => params.includes(x.id));
                if (p) Object.assign(p, patch);
                return Promise.resolve(p ? [p] : []);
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
        const chain = {
          leftJoin: () => chain,
          innerJoin: () => chain,
          where: (w: unknown) => {
            whereNode = w;
            return chain;
          },
          orderBy: () => chain,
          limit: () => chain,
          offset: () => chain,
          // oxlint-disable-next-line unicorn/no-thenable
          then: (res: (v: unknown) => void, rej?: (e: unknown) => void) => {
            const params = flattenParams(whereNode);
            const uuids = params.filter(
              (p): p is string =>
                typeof p === 'string' &&
                /^[0-9a-f]{8}-/i.test(p) &&
                p !== COMPANY_ID,
            );
            const dateParams = params
              .filter((p): p is string => typeof p === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p))
              .sort();

            const evaluate = () => {
              if (tableName === 'company_holidays') return [];
              if (tableName === 'hr_shifts') return [...state.shifts.values()];
              if (tableName === 'hr_attendance_month_locks') return [];
              if (tableName === 'users') {
                return [...state.users.values()].filter(
                  (u) => u.status === 'active' && u.disabledAt === null,
                );
              }
              if (tableName === 'user_role_assignments') {
                const rows: Array<{ userId: string; branchId: null; permissionCode: string }> = [];
                for (const [uid, perms] of state.userPerms.entries()) {
                  for (const code of perms) {
                    if (
                      code === 'hr.attendance.approve' ||
                      code === 'hr.attendance.manage' ||
                      code === 'system.access.all'
                    ) {
                      rows.push({ userId: uid, branchId: null, permissionCode: code });
                    }
                  }
                }
                return rows;
              }
              if (tableName === 'scoped_grants') return [];
              if (tableName === 'hr_employees') {
                const emps = [...state.employees.values()];
                const filtered =
                  uuids.length > 0
                    ? emps.filter(
                        (e) => uuids.includes(e.id) || (e.userId !== null && uuids.includes(e.userId)),
                      )
                    : emps;
                return filtered.map((e) => ({
                  ...e,
                  departmentName: null,
                  designationName: null,
                  branchName: null,
                }));
              }
              if (tableName === 'hr_attendance_regularizations') {
                if (fields && 'reg' in fields) {
                  const matched = [...state.regularizations.values()].filter(
                    (r) => uuids.length === 0 || uuids.includes(String(r.id)),
                  );
                  return matched.map((reg) => {
                    const emp = state.employees.get(String(reg.employeeId))!;
                    return {
                      reg,
                      employeeCode: emp.employeeCode,
                      employeeName: emp.fullName,
                      employeeUserId: emp.userId,
                      reportingManagerEmployeeId: emp.reportingManagerEmployeeId,
                      requestedByName: 'Actor',
                      decidedByName: null,
                    };
                  });
                }
                return [];
              }
              if (tableName === 'hr_attendance_punches') {
                return [...state.punches.values()].filter((p) => uuids.includes(String(p.employeeId)));
              }
              if (tableName === 'hr_daily_attendance') {
                return [...state.daily.values()]
                  .filter((d) => {
                    if (!uuids.includes(String(d.employeeId))) return false;
                    if (dateParams.length === 1) return d.attendanceDate === dateParams[0];
                    if (dateParams.length >= 2) {
                      return (
                        String(d.attendanceDate) >= dateParams[0]! &&
                        String(d.attendanceDate) <= dateParams[dateParams.length - 1]!
                      );
                    }
                    return true;
                  })
                  .map((d) => {
                    const reg = d.approvedRegularizationId
                      ? state.regularizations.get(String(d.approvedRegularizationId))
                      : null;
                    return {
                      row: d,
                      approvedRegularizationStatus: reg?.requestedStatus ?? null,
                      overriddenByName: null,
                    };
                  });
              }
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

describe('HR Phase 2 Attendance Regularizations, Approvers & Escalations (Stage 2c)', () => {
  let fake: ReturnType<typeof createFakeRegDb>;
  let service: AttendanceService;

  const techPrincipal = makePrincipal(TECH_USER_ID, siteEngineerPermissionCodes);
  const mgrPrincipal = makePrincipal(MGR_USER_ID, salesManagerPermissionCodes);
  const hrPrincipal = makePrincipal(HR_USER_ID, hrManagerPermissionCodes);
  const adminPrincipal = makePrincipal(ADMIN_USER_ID, ['system.access.all']);

  beforeEach(() => {
    fake = createFakeRegDb();
    service = new AttendanceService(fake.db as never);
  });

  it('resolves eligible approvers strictly by permissions + manager link (with leave cover redirect & NO_ELIGIBLE_APPROVER guard)', async () => {
    const techEmp = fake.state.employees.get(TECH_EMP_ID)!;

    // 1) Direct reporting manager with hr.attendance.approve is selected first
    const approvers = await listEligibleAttendanceApproverUserIds(
      COMPANY_ID,
      techEmp,
      [TECH_USER_ID],
      fake.db as never,
    );
    expect(approvers).toEqual([MGR_USER_ID]);

    // 2) Manager on leave -> redirects to covering employee holding hr.attendance.approve
    fake.state.users.get(MGR_USER_ID)!.isOnLeave = true;
    const coverApprovers = await listEligibleAttendanceApproverUserIds(
      COMPANY_ID,
      techEmp,
      [TECH_USER_ID],
      fake.db as never,
    );
    expect(coverApprovers).toEqual([COVER_USER_ID]);

    // 3) Neither manager nor cover available -> falls back to company-scoped hr.attendance.manage
    fake.state.users.get(COVER_USER_ID)!.isOnLeave = true;
    const fallbackApprovers = await listEligibleAttendanceApproverUserIds(
      COMPANY_ID,
      techEmp,
      [TECH_USER_ID],
      fake.db as never,
    );
    expect(fallbackApprovers).toEqual([HR_USER_ID]);

    // 4) Deadlock guard: sole HR submitting for an unmanaged employee when no other manage/admin exists -> 422 NO_ELIGIBLE_APPROVER
    fake.state.employees.get(TECH_EMP_ID)!.reportingManagerEmployeeId = null;
    await expect(
      service.createRegularization(
        hrPrincipal,
        {
          employeeId: TECH_EMP_ID,
          attendanceDate: '2026-12-01',
          requestType: 'on_duty',
          requestedStatus: 'on_duty',
          reason: 'Attended client fire drill inspection on site.',
        },
        'req-deadlock',
      ),
    ).rejects.toMatchObject({ code: 'NO_ELIGIBLE_APPROVER', statusCode: 422 });
  });

  it('validates overnight timestamps, inserts missed_punch with ON CONFLICT DO NOTHING, preserves approved_regularization_id on recalculate, and enforces anti-self-approval', async () => {
    // Seed existing 22:10 punch so ON CONFLICT DO NOTHING prevents duplicate timestamp error
    fake.state.punches.set('p-existing', {
      id: 'p-existing',
      companyId: COMPANY_ID,
      employeeId: TECH_EMP_ID,
      punchedAt: new Date('2026-12-01T22:10:00+05:30'),
      attendanceDate: '2026-12-01',
      isDebounced: false,
      direction: 'in',
      source: 'mobile_field',
    });

    const missedReg = await service.createRegularization(
      techPrincipal,
      {
        attendanceDate: '2026-12-01',
        requestType: 'missed_punch',
        requestedInAt: '2026-12-01T22:10:00+05:30',
        requestedOutAt: '2026-12-02T06:00:00+05:30',
        reason: 'Forgot to punch out at shift end due to low phone battery.',
      },
      'req-missed-1',
    );
    expect(missedReg.requestNumber).toBe('ATREG-2026-00001');
    expect(fake.state.notifications.some((n) => n.recipientUserId === MGR_USER_ID)).toBe(true);

    // Caller without approve/manage permission gets 403 FORBIDDEN
    await expect(
      service.decideRegularization(
        techPrincipal,
        missedReg.id,
        { decision: 'approve', expectedVersion: 1 },
        'req-unperm-app',
      ),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', statusCode: 403 });

    // User WITH hr.attendance.manage still blocked from self-approving own request (403 SELF_APPROVAL_FORBIDDEN)
    fake.state.employees.get(HR_EMP_ID)!.reportingManagerEmployeeId = MGR_EMP_ID;
    const hrSelfReg = await service.createRegularization(
      hrPrincipal,
      {
        employeeId: HR_EMP_ID,
        attendanceDate: '2026-12-04',
        requestType: 'on_duty',
        requestedStatus: 'on_duty',
        reason: 'Payroll bank liaison visit during day.',
      },
      'req-hr-self-reg',
    );
    await expect(
      service.decideRegularization(
        hrPrincipal,
        hrSelfReg.id,
        { decision: 'approve', expectedVersion: 1 },
        'req-hr-self-app',
      ),
    ).rejects.toMatchObject({ code: 'SELF_APPROVAL_FORBIDDEN', statusCode: 403 });

    // Reporting manager approves -> inserts missing 06:00 punch cleanly (ignoring duplicate 22:10) & recomputes present
    const approvedMissed = await service.decideRegularization(
      mgrPrincipal,
      missedReg.id,
      { decision: 'approve', decisionReason: 'Confirmed night shift handover.', expectedVersion: 1 },
      'req-mgr-app',
    );
    expect(approvedMissed.status).toBe('approved');
    expect(fake.state.punches.size).toBe(2);
    expect(fake.state.daily.get(`${TECH_EMP_ID}:2026-12-01`)?.status).toBe('present');

    // Approve on_duty for 2026-12-02 -> approved_regularization_id survives recalculateMonth
    const odReg = await service.createRegularization(
      techPrincipal,
      {
        attendanceDate: '2026-12-02',
        requestType: 'on_duty',
        requestedStatus: 'on_duty',
        reason: 'Off-site municipal Fire NOC inspection duty all day.',
      },
      'req-od-1',
    );
    await service.decideRegularization(
      mgrPrincipal,
      odReg.id,
      { decision: 'approve', expectedVersion: 1 },
      'req-od-app',
    );
    expect(fake.state.daily.get(`${TECH_EMP_ID}:2026-12-02`)?.status).toBe('on_duty');

    await service.recalculateMonth(
      hrPrincipal,
      { year: 2026, month: 12, employeeId: TECH_EMP_ID, forceOverwriteManual: false },
      'req-recalc-od',
    );
    expect(fake.state.daily.get(`${TECH_EMP_ID}:2026-12-02`)?.status).toBe('on_duty');
    expect(fake.state.daily.get(`${TECH_EMP_ID}:2026-12-02`)?.approvedRegularizationId).toBe(
      odReg.id,
    );

    // system_admin self-approval allowed with administratorOverride audit
    const adminSelfReg = await service.createRegularization(
      adminPrincipal,
      {
        employeeId: MGR_EMP_ID,
        attendanceDate: '2026-12-03',
        requestType: 'on_duty',
        requestedStatus: 'on_duty',
        reason: 'Emergency executive override for site walk-through.',
      },
      'req-adm-self',
    );
    const adminApproved = await service.decideRegularization(
      adminPrincipal,
      adminSelfReg.id,
      { decision: 'approve', expectedVersion: 1 },
      'req-adm-app',
    );
    expect(adminApproved.status).toBe('approved');
    expect(
      fake.state.audits.some(
        (a) =>
          a.action === 'hr.attendance.regularization_approved' &&
          a.metadata.administratorOverride === true,
      ),
    ).toBe(true);

    // Summary format is strictly PII-free
    const digestLine = formatPiiFreeApprovalSummary(
      'hr_attendance_regularization',
      'ATREG-2026-00001',
      2,
    );
    expect(digestLine).toBe('Attendance regularization ATREG-2026-00001 awaiting approval — 2 business days');
  });
});
