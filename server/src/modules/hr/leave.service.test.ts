import { randomUUID } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from '../../config/env.js';
import {
  accountantPermissionCodes,
  hrManagerPermissionCodes,
  managementPermissionCodes,
  siteEngineerPermissionCodes,
} from '../../core/security/permissions.js';
import { adminOpsService } from '../admin/adminOps.service.js';
import type { AuthenticatedPrincipal } from '../auth/auth.types.js';
import { getActiveWorkWeekDays, getBusinessDayString, isWorkingDay } from '../platform/platform.businessDays.js';
import { formatPiiFreeApprovalSummary } from '../platform/platform.jobs.js';
import { AttendanceService, attendanceService } from './attendance.service.js';
import { HrService } from './hr.service.js';
import { addCalendarDays } from './leave.calculator.js';
import { createLeaveRepository } from './leave.repository.js';
import { LeaveService } from './leave.service.js';

const COMPANY_ID = '11111111-1111-4111-8111-111111111111';
const HR_USER_ID = '22222222-2222-4222-8222-222222222201';
const MGR_USER_ID = '22222222-2222-4222-8222-222222222202';
const ENG_USER_ID = '22222222-2222-4222-8222-222222222203';
const ACC_USER_ID = '22222222-2222-4222-8222-222222222204';
const ADMIN_USER_ID = '22222222-2222-4222-8222-222222222205';
const COV_USER_ID = '22222222-2222-4222-8222-222222222206';

const HR_EMP_ID = '33333333-3333-4333-8333-333333333301';
const MGR_EMP_ID = '33333333-3333-4333-8333-333333333302';
const ENG_EMP_ID = '33333333-3333-4333-8333-333333333303';
const DEC_JOINER_EMP_ID = '33333333-3333-4333-8333-333333333304';
const ADMIN_EMP_ID = '33333333-3333-4333-8333-333333333305';

const SHIFT_ID = '44444444-4444-4444-8444-444444444401';
const CL_TYPE_ID = '55555555-5555-4555-8555-555555555501';
const SL_TYPE_ID = '55555555-5555-4555-8555-555555555502';
const COMP_OFF_TYPE_ID = '55555555-5555-4555-8555-555555555503';
const LOP_TYPE_ID = '55555555-5555-4555-8555-555555555504';

const MANAGER_APPROVE_PERMS = [
  'hr.leave.self.read',
  'hr.leave.self.apply',
  'hr.leave.team.read',
  'hr.leave.approve',
];

function makePrincipal(userId: string, permissions: readonly string[]): AuthenticatedPrincipal {
  return {
    userId,
    companyId: COMPANY_ID,
    name: `User ${userId.slice(-4)}`,
    email: `${userId.slice(-4)}@example.test`,
    mustChangePassword: false,
    sessionId: 'sess-leave-1',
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

function findNextWorkingDay(fromDate: string, maxOffset = 14): string {
  const workingDays = getActiveWorkWeekDays();
  const emptyHolidays = new Set<string>();
  for (let i = 0; i <= maxOffset; i += 1) {
    const candidate = addCalendarDays(fromDate, i);
    if (isWorkingDay(candidate, { workingDays, holidayDates: emptyHolidays })) {
      return candidate;
    }
  }
  return fromDate;
}

function findConsecutiveWorkingDays(startFrom: string, countNeeded: number): string[] {
  const workingDays = getActiveWorkWeekDays();
  const emptyHolidays = new Set<string>();
  const out: string[] = [];
  let cursor = startFrom;
  while (out.length < countNeeded) {
    if (isWorkingDay(cursor, { workingDays, holidayDates: emptyHolidays })) {
      out.push(cursor);
    }
    cursor = addCalendarDays(cursor, 1);
  }
  return out;
}

function createFakeLeaveDb() {
  let seq = 1;
  const nextUuid = () => `aaaaaaaa-aaaa-4aaa-8aaa-${String(seq++).padStart(12, '0')}`;
  const todayIst = getBusinessDayString(new Date());
  const currentYear = Number(todayIst.slice(0, 4));
  const pastYear = currentYear - 1;

  const state = {
    counters: new Map<string, number>(),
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
    leaveTypes: new Map([
      [
        CL_TYPE_ID,
        {
          id: CL_TYPE_ID,
          companyId: COMPANY_ID,
          code: 'CL',
          name: 'Casual Leave',
          description: 'Casual Leave',
          isPaid: true,
          annualQuotaDays: '12.0',
          allowHalfDay: true,
          allowNegativeBalance: false,
          includeSandwichedOffDays: false,
          maxCarryForwardDays: '0.0',
          maxConsecutiveDays: null as number | null,
          requiresDocumentAfterDays: null as string | null,
          isActive: true,
          rowVersion: 1,
          createdByUserId: HR_USER_ID,
          updatedByUserId: HR_USER_ID,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ],
      [
        SL_TYPE_ID,
        {
          id: SL_TYPE_ID,
          companyId: COMPANY_ID,
          code: 'SL',
          name: 'Sick Leave',
          description: 'Sick Leave',
          isPaid: true,
          annualQuotaDays: '6.0',
          allowHalfDay: true,
          allowNegativeBalance: false,
          includeSandwichedOffDays: false,
          maxCarryForwardDays: '0.0',
          maxConsecutiveDays: null as number | null,
          requiresDocumentAfterDays: '2.0',
          isActive: true,
          rowVersion: 1,
          createdByUserId: HR_USER_ID,
          updatedByUserId: HR_USER_ID,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ],
      [
        COMP_OFF_TYPE_ID,
        {
          id: COMP_OFF_TYPE_ID,
          companyId: COMPANY_ID,
          code: 'COMP_OFF',
          name: 'Compensatory Off',
          description: 'Compensatory Off',
          isPaid: true,
          annualQuotaDays: '0.0',
          allowHalfDay: true,
          allowNegativeBalance: false,
          includeSandwichedOffDays: false,
          maxCarryForwardDays: '0.0',
          maxConsecutiveDays: null as number | null,
          requiresDocumentAfterDays: null as string | null,
          isActive: true,
          rowVersion: 1,
          createdByUserId: HR_USER_ID,
          updatedByUserId: HR_USER_ID,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ],
      [
        LOP_TYPE_ID,
        {
          id: LOP_TYPE_ID,
          companyId: COMPANY_ID,
          code: 'LOP',
          name: 'Loss of Pay',
          description: 'Unpaid',
          isPaid: false,
          annualQuotaDays: '0.0',
          allowHalfDay: true,
          allowNegativeBalance: true,
          includeSandwichedOffDays: false,
          maxCarryForwardDays: '0.0',
          maxConsecutiveDays: null as number | null,
          requiresDocumentAfterDays: null as string | null,
          isActive: true,
          rowVersion: 1,
          createdByUserId: HR_USER_ID,
          updatedByUserId: HR_USER_ID,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ],
    ]),
    employees: new Map([
      [
        HR_EMP_ID,
        {
          id: HR_EMP_ID,
          companyId: COMPANY_ID,
          userId: HR_USER_ID,
          employeeCode: 'HR-01',
          biometricUserId: '1001',
          fullName: 'HR Manager',
          employmentType: 'permanent',
          employmentStatus: 'active',
          joiningDate: `${pastYear}-01-01`,
          confirmationDate: null as string | null,
          resignationDate: null as string | null,
          exitDate: null as string | null,
          defaultShiftId: SHIFT_ID,
          reportingManagerEmployeeId: null as string | null,
          branchId: null,
          departmentId: null,
          designationId: null,
          workEmail: 'hr@example.test',
          personalEmail: null,
          phone: null,
          alternatePhone: null,
          emergencyContactName: null,
          emergencyContactPhone: null,
          emergencyContactRelation: null,
          dateOfBirth: null,
          gender: null,
          currentAddress: null,
          permanentAddress: null,
          pan: null,
          aadhaarLast4: null,
          pfUan: null,
          esicNumber: null,
          bankAccountHolderName: null,
          bankName: null,
          bankBranch: null,
          bankAccountNumber: null,
          bankIfscCode: null,
          upiId: null,
          bankVerificationStatus: 'unprovided',
          bankUpdatedByUserId: null,
          bankVerifiedByUserId: null,
          bankVerifiedAt: null,
          notes: null,
          rowVersion: 1,
        },
      ],
      [
        MGR_EMP_ID,
        {
          id: MGR_EMP_ID,
          companyId: COMPANY_ID,
          userId: MGR_USER_ID,
          employeeCode: 'MGR-01',
          biometricUserId: '1002',
          fullName: 'Site Lead',
          employmentType: 'permanent',
          employmentStatus: 'active',
          joiningDate: `${pastYear}-01-01`,
          confirmationDate: null as string | null,
          resignationDate: null as string | null,
          exitDate: null as string | null,
          defaultShiftId: SHIFT_ID,
          reportingManagerEmployeeId: HR_EMP_ID,
          branchId: null,
          departmentId: null,
          designationId: null,
          workEmail: 'mgr@example.test',
          personalEmail: null,
          phone: null,
          alternatePhone: null,
          emergencyContactName: null,
          emergencyContactPhone: null,
          emergencyContactRelation: null,
          dateOfBirth: null,
          gender: null,
          currentAddress: null,
          permanentAddress: null,
          pan: null,
          aadhaarLast4: null,
          pfUan: null,
          esicNumber: null,
          bankAccountHolderName: null,
          bankName: null,
          bankBranch: null,
          bankAccountNumber: null,
          bankIfscCode: null,
          upiId: null,
          bankVerificationStatus: 'unprovided',
          bankUpdatedByUserId: null,
          bankVerifiedByUserId: null,
          bankVerifiedAt: null,
          notes: null,
          rowVersion: 1,
        },
      ],
      [
        ENG_EMP_ID,
        {
          id: ENG_EMP_ID,
          companyId: COMPANY_ID,
          userId: ENG_USER_ID,
          employeeCode: 'ENG-01',
          biometricUserId: '1003',
          fullName: 'Engineer One',
          employmentType: 'permanent',
          employmentStatus: 'active',
          joiningDate: `${pastYear}-01-01`,
          confirmationDate: null as string | null,
          resignationDate: null as string | null,
          exitDate: null as string | null,
          defaultShiftId: SHIFT_ID,
          reportingManagerEmployeeId: MGR_EMP_ID,
          branchId: null,
          departmentId: null,
          designationId: null,
          workEmail: 'eng@example.test',
          personalEmail: null,
          phone: null,
          alternatePhone: null,
          emergencyContactName: null,
          emergencyContactPhone: null,
          emergencyContactRelation: null,
          dateOfBirth: null,
          gender: null,
          currentAddress: null,
          permanentAddress: null,
          pan: null,
          aadhaarLast4: null,
          pfUan: null,
          esicNumber: null,
          bankAccountHolderName: null,
          bankName: null,
          bankBranch: null,
          bankAccountNumber: null,
          bankIfscCode: null,
          upiId: null,
          bankVerificationStatus: 'unprovided',
          bankUpdatedByUserId: null,
          bankVerifiedByUserId: null,
          bankVerifiedAt: null,
          notes: null,
          rowVersion: 1,
        },
      ],
      [
        DEC_JOINER_EMP_ID,
        {
          id: DEC_JOINER_EMP_ID,
          companyId: COMPANY_ID,
          userId: null as string | null,
          employeeCode: 'DEC-01',
          biometricUserId: '1004',
          fullName: 'Late Dec Joiner',
          employmentType: 'field_technician',
          employmentStatus: 'active',
          joiningDate: `${currentYear}-12-16`,
          confirmationDate: null as string | null,
          resignationDate: null as string | null,
          exitDate: null as string | null,
          defaultShiftId: SHIFT_ID,
          reportingManagerEmployeeId: MGR_EMP_ID,
          branchId: null,
          departmentId: null,
          designationId: null,
          workEmail: null,
          personalEmail: null,
          phone: null,
          alternatePhone: null,
          emergencyContactName: null,
          emergencyContactPhone: null,
          emergencyContactRelation: null,
          dateOfBirth: null,
          gender: null,
          currentAddress: null,
          permanentAddress: null,
          pan: null,
          aadhaarLast4: null,
          pfUan: null,
          esicNumber: null,
          bankAccountHolderName: null,
          bankName: null,
          bankBranch: null,
          bankAccountNumber: null,
          bankIfscCode: null,
          upiId: null,
          bankVerificationStatus: 'unprovided',
          bankUpdatedByUserId: null,
          bankVerifiedByUserId: null,
          bankVerifiedAt: null,
          notes: null,
          rowVersion: 1,
        },
      ],
      [
        ADMIN_EMP_ID,
        {
          id: ADMIN_EMP_ID,
          companyId: COMPANY_ID,
          userId: ADMIN_USER_ID,
          employeeCode: 'ADM-01',
          biometricUserId: '1005',
          fullName: 'Company Admin',
          employmentType: 'permanent',
          employmentStatus: 'active',
          joiningDate: `${pastYear}-01-01`,
          confirmationDate: null as string | null,
          resignationDate: null as string | null,
          exitDate: null as string | null,
          defaultShiftId: SHIFT_ID,
          reportingManagerEmployeeId: null as string | null,
          branchId: null,
          departmentId: null,
          designationId: null,
          workEmail: 'admin@example.test',
          personalEmail: null,
          phone: null,
          alternatePhone: null,
          emergencyContactName: null,
          emergencyContactPhone: null,
          emergencyContactRelation: null,
          dateOfBirth: null,
          gender: null,
          currentAddress: null,
          permanentAddress: null,
          pan: null,
          aadhaarLast4: null,
          pfUan: null,
          esicNumber: null,
          bankAccountHolderName: null,
          bankName: null,
          bankBranch: null,
          bankAccountNumber: null,
          bankIfscCode: null,
          upiId: null,
          bankVerificationStatus: 'unprovided',
          bankUpdatedByUserId: null,
          bankVerifiedByUserId: null,
          bankVerifiedAt: null,
          notes: null,
          rowVersion: 1,
        },
      ],
    ]),
    users: new Map([
      [HR_USER_ID, { id: HR_USER_ID, companyId: COMPANY_ID, name: 'HR Manager', email: 'hr@example.test', status: 'active', disabledAt: null as Date | null, isOnLeave: false, leaveStartDate: null as string | null, leaveEndDate: null as string | null, coveringEmployeeId: null as string | null }],
      [MGR_USER_ID, { id: MGR_USER_ID, companyId: COMPANY_ID, name: 'Site Lead', email: 'mgr@example.test', status: 'active', disabledAt: null as Date | null, isOnLeave: false, leaveStartDate: null as string | null, leaveEndDate: null as string | null, coveringEmployeeId: null as string | null }],
      [ENG_USER_ID, { id: ENG_USER_ID, companyId: COMPANY_ID, name: 'Engineer One', email: 'eng@example.test', status: 'active', disabledAt: null as Date | null, isOnLeave: false, leaveStartDate: null as string | null, leaveEndDate: null as string | null, coveringEmployeeId: null as string | null }],
      [ACC_USER_ID, { id: ACC_USER_ID, companyId: COMPANY_ID, name: 'Accountant', email: 'acc@example.test', status: 'active', disabledAt: null as Date | null, isOnLeave: false, leaveStartDate: null as string | null, leaveEndDate: null as string | null, coveringEmployeeId: null as string | null }],
      [ADMIN_USER_ID, { id: ADMIN_USER_ID, companyId: COMPANY_ID, name: 'Company Admin', email: 'admin@example.test', status: 'active', disabledAt: null as Date | null, isOnLeave: false, leaveStartDate: null as string | null, leaveEndDate: null as string | null, coveringEmployeeId: null as string | null }],
      [COV_USER_ID, { id: COV_USER_ID, companyId: COMPANY_ID, name: 'Cover User', email: 'cov@example.test', status: 'active', disabledAt: null as Date | null, isOnLeave: false, leaveStartDate: null as string | null, leaveEndDate: null as string | null, coveringEmployeeId: null as string | null }],
    ]),
    rolePerms: [
      { userId: HR_USER_ID, branchId: null, permissionCode: 'hr.leave.manage' },
      { userId: MGR_USER_ID, branchId: null, permissionCode: 'hr.leave.approve' },
      { userId: ADMIN_USER_ID, branchId: null, permissionCode: 'system.access.all' },
    ],
    balances: new Map<string, Record<string, unknown>>(),
    ledger: [] as Array<Record<string, unknown>>,
    requests: new Map<string, Record<string, unknown>>(),
    requestDays: [] as Array<Record<string, unknown>>,
    punches: new Map<string, Record<string, unknown>>(),
    daily: new Map<string, Record<string, unknown>>(),
    monthLocks: new Map<string, Record<string, unknown>>(),
    regularizations: [] as Array<Record<string, unknown>>,
    notifications: [] as Array<Record<string, unknown>>,
    audits: [] as Array<{ action: string; targetId: string | null; metadata: Record<string, unknown> }>,
    taskReassignmentLogs: [] as Array<Record<string, unknown>>,
    leads: new Map<string, Record<string, unknown>>(),
    idempotency: new Map<string, Record<string, unknown>>(),
    companyHolidays: [] as Array<{ companyId: string; holidayDate: string; isActive: boolean }>,
  };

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

  function makeExecutor() {
    type FakeExec = {
      execute: (q: unknown) => Promise<{ rows: never[] }>;
      insert: (table: unknown) => unknown;
      update: (table: unknown) => unknown;
      delete: (table: unknown) => unknown;
      select: (fields?: Record<string, unknown>) => unknown;
      transaction: <T>(fn: (tx: FakeExec) => Promise<T>) => Promise<T>;
    };

    const exec: FakeExec = {
      execute: async () => ({ rows: [] }),
      delete: () => ({
        where: async () => [],
      }),
      insert: (table: unknown) => {
        const tableName = getTableName(table);
        return {
          values: (rawVal: Record<string, unknown> | Array<Record<string, unknown>>) => {
            let skipConflict = false;
            let updateSet: Record<string, unknown> | null = null;
            const list = Array.isArray(rawVal) ? rawVal : [rawVal];

            const run = () => {
              const first = list[0] ?? {};
              if (tableName === 'audit_events') {
                state.audits.push({
                  action: String(first.action),
                  targetId: (first.targetId as string | null) ?? null,
                  metadata: (first.metadata as Record<string, unknown>) ?? {},
                });
                return [{ id: nextUuid() }];
              }
              if (tableName === 'notifications') {
                const k = String(first.dedupKey ?? '');
                if (skipConflict && state.notifications.some((n) => n.dedupKey === k)) return [];
                const row = { id: nextUuid(), ...first };
                state.notifications.push(row);
                return [row];
              }
              if (tableName === 'task_reassignment_logs') {
                const rows = list.map((item) => ({ id: nextUuid(), ...item }));
                state.taskReassignmentLogs.push(...rows);
                return rows;
              }
              if (tableName === 'document_counters') {
                const k = `${first.documentType}:${first.periodKey}`;
                const nextSeq = (state.counters.get(k) ?? 0) + 1;
                state.counters.set(k, nextSeq);
                return [{ allocated: nextSeq }];
              }
              if (tableName === 'hr_employee_leave_balances') {
                const k = `${first.employeeId}:${first.leaveTypeId}:${first.leaveYear}`;
                const existing = [...state.balances.values()].find(
                  (b) => `${b.employeeId}:${b.leaveTypeId}:${b.leaveYear}` === k,
                );
                if (existing) {
                  if (skipConflict) return [];
                  return [existing];
                }
                const row = {
                  id: nextUuid(),
                  openingDays: '0.0',
                  accruedDays: '0.0',
                  carryForwardDays: '0.0',
                  adjustedDays: '0.0',
                  usedDays: '0.0',
                  pendingDays: '0.0',
                  rowVersion: 1,
                  createdAt: new Date(),
                  updatedAt: new Date(),
                  ...first,
                };
                state.balances.set(String(row.id), row);
                return [row];
              }
              if (tableName === 'hr_leave_balance_ledger') {
                if (first.daysDelta === '0.0') {
                  throw new Error('DB CHECK violation: hr_leave_balance_ledger days_delta <> 0');
                }
                if (
                  first.dedupKey &&
                  state.ledger.some((l) => l.dedupKey === first.dedupKey)
                ) {
                  if (skipConflict) return [];
                  throw new Error('23505 duplicate dedupKey');
                }
                const row = { id: nextUuid(), createdAt: new Date(), ...first };
                state.ledger.push(row);
                return [row];
              }
              if (tableName === 'hr_leave_requests') {
                const row = {
                  id: nextUuid(),
                  rowVersion: 1,
                  createdAt: new Date(),
                  updatedAt: new Date(),
                  coveringUserId: null,
                  attachmentStorageName: null,
                  attachmentOriginalName: null,
                  attachmentMimeType: null,
                  attachmentSizeBytes: null,
                  attachmentChecksumSha256: null,
                  decidedByUserId: null,
                  decisionReason: null,
                  decidedAt: null,
                  revokedByUserId: null,
                  revokeReason: null,
                  revokedAt: null,
                  ...first,
                };
                state.requests.set(String(row.id), row);
                return [row];
              }
              if (tableName === 'hr_leave_request_days') {
                const inserted: Array<Record<string, unknown>> = [];
                for (const item of list) {
                  const conflict = state.requestDays.some(
                    (d) =>
                      d.isActive &&
                      d.employeeId === item.employeeId &&
                      d.leaveDate === item.leaveDate &&
                      (d.session === 'full' || item.session === 'full' || d.session === item.session),
                  );
                  if (conflict) {
                    const err = new Error('23505 overlap') as Error & { code?: string; constraint?: string };
                    err.code = '23505';
                    err.constraint = 'hr_leave_request_days_first_half_uidx';
                    throw err;
                  }
                  const row = { id: nextUuid(), isActive: true, ...item };
                  state.requestDays.push(row);
                  inserted.push(row);
                }
                return inserted;
              }
              if (tableName === 'hr_attendance_punches') {
                const row = { id: nextUuid(), createdAt: new Date(), isDebounced: false, ...first };
                state.punches.set(String(row.id), row);
                return [row];
              }
              if (tableName === 'hr_daily_attendance') {
                const k = `${first.employeeId}:${first.attendanceDate}`;
                const existing = state.daily.get(k);
                const row = existing && updateSet
                  ? { ...existing, ...first, rowVersion: Number(existing.rowVersion ?? 1) + 1 }
                  : { id: nextUuid(), rowVersion: 1, leaveDayFraction: '0.0', paidLeaveFraction: '0.0', unpaidLeaveFraction: '0.0', ...first };
                state.daily.set(k, row);
                return [row];
              }
              return list.map((item) => ({ id: nextUuid(), ...item }));
            };

            const builder = {
              onConflictDoNothing: () => {
                skipConflict = true;
                return builder;
              },
              onConflictDoUpdate: (cfg: { set: Record<string, unknown> }) => {
                updateSet = cfg.set;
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
        const tableName = getTableName(table);
        return {
          set: (values: Record<string, unknown>) => ({
            where: (whereExpr: unknown) => {
              const params = flattenParams(whereExpr);
              const run = () => {
                if (tableName === 'hr_employee_leave_balances') {
                  for (const [id, row] of state.balances.entries()) {
                    if (params.includes(id)) {
                      const updated = {
                        ...row,
                        ...values,
                        rowVersion: Number(row.rowVersion ?? 1) + 1,
                        updatedAt: new Date(),
                      };
                      state.balances.set(id, updated);
                      return [updated];
                    }
                  }
                  return [];
                }
                if (tableName === 'hr_leave_requests') {
                  for (const [id, row] of state.requests.entries()) {
                    if (params.includes(id)) {
                      const updated = {
                        ...row,
                        ...values,
                        rowVersion: Number(row.rowVersion ?? 1) + 1,
                        updatedAt: new Date(),
                      };
                      state.requests.set(id, updated);
                      return [updated];
                    }
                  }
                  return [];
                }
                if (tableName === 'hr_leave_request_days') {
                  for (const d of state.requestDays) {
                    if (params.includes(d.leaveRequestId)) {
                      Object.assign(d, values);
                    }
                  }
                  return [];
                }
                if (tableName === 'hr_employees') {
                  for (const [id, row] of state.employees.entries()) {
                    if (params.includes(id)) {
                      const updated = {
                        ...row,
                        ...values,
                        rowVersion: Number(row.rowVersion ?? 1) + 1,
                      };
                      state.employees.set(id, updated as typeof row);
                      return [updated];
                    }
                  }
                  return [];
                }
                if (tableName === 'leads') {
                  const updatedRows: Array<Record<string, unknown>> = [];
                  for (const [id, row] of state.leads.entries()) {
                    if (params.includes(row.ownerUserId) || params.includes(id)) {
                      const updated = { ...row, ownerUserId: COV_USER_ID };
                      state.leads.set(id, updated);
                      updatedRows.push({ id });
                    }
                  }
                  return updatedRows;
                }
                return [];
              };
              const updateChain = {
                returning: async () => run(),
              };
              // oxlint-disable-next-line unicorn/no-thenable
              Object.defineProperty(updateChain, 'then', {
                value: <R>(resolve: (v: unknown) => R, reject?: (e: unknown) => R) =>
                  Promise.resolve(run()).then(resolve, reject),
              });
              return updateChain;
            },
          }),
        };
      },
      select: (fields?: Record<string, unknown>) => {
        const makeChain = (rowsFn: (whereParams: unknown[], allWhere: unknown) => unknown[]) => {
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
            offset: () => chain,
          };
          // oxlint-disable-next-line unicorn/no-thenable
          Object.defineProperty(chain, 'then', {
            value: <R>(resolve: (v: unknown) => R, reject?: (e: unknown) => R) => {
              const params = flattenParams(whereExpr);
              let rows = rowsFn(params, whereExpr);
              if (limitN !== undefined) rows = rows.slice(0, limitN);
              return Promise.resolve(rows).then(resolve, reject);
            },
          });
          return chain;
        };

        return {
          from: (table: unknown) => {
            const tableName = getTableName(table);
            return makeChain((params) => {
              if (tableName === 'company_holidays') return [];
              if (tableName === 'hr_shifts') return [...state.shifts.values()];
              if (tableName === 'hr_leave_types') {
                const matchId = params.find((p) => typeof p === 'string' && state.leaveTypes.has(p));
                if (matchId) return [state.leaveTypes.get(String(matchId))!];
                return [...state.leaveTypes.values()];
              }
              if (tableName === 'hr_employees') {
                // Match single ID or userId or list
                const byId = params.find((p) => typeof p === 'string' && state.employees.has(p));
                const list = byId
                  ? [state.employees.get(String(byId))!]
                  : [...state.employees.values()].filter((e) => {
                      const byUser = params.find((p) => p === e.userId);
                      if (params.some((p) => typeof p === 'string' && p.startsWith('2222'))) {
                        return Boolean(byUser);
                      }
                      return e.employmentStatus !== 'exited';
                    });
                return list.map((e) => {
                  const u = e.userId ? state.users.get(e.userId) : null;
                  return {
                    ...e,
                    employee: e,
                    userEmployeeCode: e.employeeCode,
                    userStatus: u?.status ?? null,
                    userDisabledAt: u?.disabledAt ?? null,
                    isOnLeave: u?.isOnLeave ?? false,
                    leaveStartDate: u?.leaveStartDate ?? null,
                    leaveEndDate: u?.leaveEndDate ?? null,
                    departmentName: null,
                    designationName: null,
                    branchName: null,
                  };
                });
              }
              if (tableName === 'users') {
                const matching = [...state.users.values()].filter((u) =>
                  params.some((p) => p === u.id) || params.every((p) => p === COMPANY_ID || p === 'active'),
                );
                const list = matching.length > 0 ? matching : [...state.users.values()];
                return list.map((u) => ({ ...u }));
              }
              if (tableName === 'user_role_assignments') {
                return state.rolePerms;
              }
              if (tableName === 'scoped_grants') return [];
              if (tableName === 'hr_employee_leave_balances') {
                const all = [...state.balances.values()];
                const filtered = all.filter((b) => {
                  if (params.includes(b.id)) return true;
                  const empMatch = !params.some((p) => typeof p === 'string' && p.startsWith('3333')) || params.includes(b.employeeId);
                  const typeMatch = !params.some((p) => typeof p === 'string' && p.startsWith('5555')) || params.includes(b.leaveTypeId);
                  const yearParam = params.find((p) => typeof p === 'number');
                  const yearMatch = yearParam === undefined || b.leaveYear === yearParam;
                  return empMatch && typeMatch && yearMatch;
                });
                return filtered.map((b) => {
                  const emp = state.employees.get(String(b.employeeId))!;
                  const lt = state.leaveTypes.get(String(b.leaveTypeId))!;
                  if (fields && 'balance' in fields) {
                    return {
                      balance: b,
                      employeeCode: emp.employeeCode,
                      employeeName: emp.fullName,
                      departmentName: null,
                      leaveTypeCode: lt.code,
                      leaveTypeName: lt.name,
                      isPaid: lt.isPaid,
                      allowNegativeBalance: lt.allowNegativeBalance,
                    };
                  }
                  return b;
                });
              }
              if (tableName === 'hr_leave_balance_ledger') {
                const dedupKeys = state.ledger
                  .filter((l) => typeof l.dedupKey === 'string' && params.includes(l.dedupKey));
                if (fields && 'dedupKey' in fields) return dedupKeys;
                return state.ledger.filter((l) => params.includes(l.balanceId));
              }
              if (tableName === 'hr_leave_requests') {
                if (fields && 'total' in fields) {
                  const statusParam = params.find((p) => ['pending', 'approved'].includes(String(p)));
                  const matched = [...state.requests.values()].filter((r) =>
                    !statusParam || r.status === statusParam,
                  );
                  return [{ total: matched.length }];
                }
                const wantedStatuses = params.filter((p) =>
                  ['pending', 'approved', 'rejected', 'cancelled', 'revoked'].includes(String(p)),
                );
                const byId = params.find((p) => typeof p === 'string' && state.requests.has(p));
                const list = byId
                  ? [state.requests.get(String(byId))!]
                  : [...state.requests.values()].filter((r) => {
                      if (wantedStatuses.length > 0 && !wantedStatuses.includes(String(r.status))) {
                        return false;
                      }
                      const empFilter = params.find(
                        (p) => typeof p === 'string' && state.employees.has(p),
                      );
                      if (empFilter) {
                        const emp = state.employees.get(String(r.employeeId));
                        if (r.employeeId !== empFilter && emp?.reportingManagerEmployeeId !== empFilter) {
                          return false;
                        }
                      }
                      return true;
                    });
                if (fields && 'request' in fields) {
                  return list.map((r) => {
                    const emp = state.employees.get(String(r.employeeId))!;
                    const lt = state.leaveTypes.get(String(r.leaveTypeId))!;
                    return {
                      request: r,
                      employeeCode: emp.employeeCode,
                      employeeName: emp.fullName,
                      employeeUserId: emp.userId,
                      reportingManagerEmployeeId: emp.reportingManagerEmployeeId,
                      departmentName: null,
                      leaveTypeCode: lt.code,
                      leaveTypeName: lt.name,
                      isPaid: lt.isPaid,
                      requiresDocumentAfterDays: lt.requiresDocumentAfterDays,
                      requestedByName: 'User',
                      decidedByName: null,
                      revokedByName: null,
                      coveringUserName: null,
                    };
                  });
                }
                return list;
              }
              if (tableName === 'hr_leave_request_days') {
                return state.requestDays
                  .filter((d) => {
                    if (!d.isActive) return false;
                    const req = state.requests.get(String(d.leaveRequestId));
                    const wantedStatuses = params.filter((p) =>
                      ['approved', 'pending', 'rejected', 'cancelled', 'revoked'].includes(String(p)),
                    );
                    if (req && wantedStatuses.length > 0 && !wantedStatuses.includes(String(req.status))) {
                      return false;
                    }
                    if (req && params.includes(d.leaveRequestId)) return true;
                    const empFilters = params.filter((p) => typeof p === 'string' && state.employees.has(p));
                    if (empFilters.length > 0) {
                      const emp = state.employees.get(String(d.employeeId));
                      const matchedEmp =
                        empFilters.includes(d.employeeId) ||
                        Boolean(
                          emp?.reportingManagerEmployeeId &&
                            empFilters.includes(emp.reportingManagerEmployeeId),
                        );
                      if (!matchedEmp) return false;
                    }
                    const reqFilter = params.some((p) => typeof p === 'string' && state.requests.has(p));
                    if (reqFilter && !params.includes(d.leaveRequestId)) return false;
                    const exactDate = params.find((p) => typeof p === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p));
                    if (params.length <= 7 && exactDate && params.filter((p) => typeof p === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p)).length === 1) {
                      return d.leaveDate === exactDate;
                    }
                    return true;
                  })
                  .map((d) => {
                    const req = state.requests.get(String(d.leaveRequestId));
                    const emp = state.employees.get(String(d.employeeId));
                    const lt = state.leaveTypes.get(String(d.leaveTypeId));
                    if (fields && 'day' in fields) {
                      return {
                        day: d,
                        requestNumber: req?.requestNumber ?? 'LRQ',
                        requestStatus: req?.status ?? 'pending',
                      };
                    }
                    if (fields && 'userId' in fields) {
                      return { userId: emp?.userId ?? null };
                    }
                    return {
                      ...d,
                      employeeCode: emp?.employeeCode ?? '',
                      employeeName: emp?.fullName ?? '',
                      departmentName: null,
                      branchName: null,
                      status: req?.status ?? 'approved',
                      leaveTypeCode: lt?.code ?? 'CL',
                      leaveTypeName: lt?.name ?? 'Casual Leave',
                      requestNumber: req?.requestNumber ?? 'LRQ',
                    };
                  });
              }
              if (tableName === 'hr_daily_attendance') {
                const matching = [...state.daily.values()].filter((d) =>
                  !params.some((p) => typeof p === 'string' && state.employees.has(p)) || params.includes(d.employeeId),
                );
                if (fields && 'row' in fields) {
                  return matching.map((d) => ({ row: d, overriddenByName: null, approvedRegularizationStatus: null }));
                }
                return matching;
              }
              if (tableName === 'hr_attendance_regularizations') {
                if (fields && 'total' in fields) return [{ total: state.regularizations.length }];
                return state.regularizations.map((r) => ({ requestNumber: r.requestNumber }));
              }
              if (tableName === 'hr_attendance_month_locks') {
                return [...state.monthLocks.values()];
              }
              if (tableName === 'hr_attendance_punches') {
                return [...state.punches.values()];
              }
              if (tableName === 'leads') {
                return [...state.leads.values()].filter((l) => params.includes(l.ownerUserId));
              }
              return [];
            });
          },
        };
      },
      transaction: async <T>(fn: (tx: FakeExec) => Promise<T>) => fn(exec),
    };

    return { exec, state };
  }

  return { todayIst, currentYear, pastYear, createFakeDb: makeExecutor };
}

const createdUploadDirs: string[] = [];

describe('HR Phase 3 Leave service, privacy, conflicts, exit hook & ERP sync', () => {
  beforeAll(async () => {
    await mkdir(path.join(env.UPLOAD_ROOT, '.staging'), { recursive: true });
    await mkdir(path.join(env.UPLOAD_ROOT, 'companies'), { recursive: true });
  });

  afterAll(async () => {
    for (const rel of createdUploadDirs) {
      await rm(path.join(env.UPLOAD_ROOT, rel), { recursive: true, force: true }).catch(() => undefined);
    }
  });

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('initializeYear omits zero-delta ledger entries (COMP_OFF, LOP, Dec 16+ joiner) and guards uninitialized paid balances', async () => {
    const { currentYear, createFakeDb } = createFakeLeaveDb();
    const { exec, state } = createFakeDb();
    const svc = new LeaveService(exec as never);
    const hrPrincipal = makePrincipal(HR_USER_ID, hrManagerPermissionCodes);
    const engPrincipal = makePrincipal(ENG_USER_ID, siteEngineerPermissionCodes);

    const startDay = findNextWorkingDay(`${currentYear}-02-02`);

    // Paid leave type without initialized balance -> 422 LEAVE_BALANCE_NOT_INITIALIZED
    await expect(
      svc.createRequest(
        engPrincipal,
        {
          leaveTypeId: CL_TYPE_ID,
          startDate: startDay,
          endDate: startDay,
          startSession: 'full',
          endSession: 'full',
          reason: 'Family personal work',
        },
        undefined,
        'req-1',
      ),
    ).rejects.toMatchObject({ code: 'LEAVE_BALANCE_NOT_INITIALIZED', statusCode: 422 });

    // Unpaid LOP auto-creates 0.0 row and succeeds without ledger 0.0 violations
    const lopReq = await svc.createRequest(
      engPrincipal,
      {
        leaveTypeId: LOP_TYPE_ID,
        startDate: startDay,
        endDate: startDay,
        startSession: 'full',
        endSession: 'full',
        reason: 'Urgent unpaid leave',
      },
      undefined,
      'req-2',
    );
    expect(lopReq.totalDays).toBe('1.0');

    // Run initializeYearBalances -> creates balances for all active employees x types,
    // writes ledger ONLY when quota > 0 (0.0 pro-rata Dec 16, COMP_OFF, LOP skip ledger insert)
    const initResult = await svc.initializeYearBalances(
      hrPrincipal,
      { leaveYear: currentYear, proRataForMidYearJoiners: true },
      'req-3',
    );
    expect(initResult.balancesEnsured).toBe(5 * 4);
    expect(initResult.ledgerEntriesWritten).toBe(4 * 2); // 4 full-year staff x (CL + SL)
    expect(state.ledger.every((l) => l.daysDelta !== '0.0' && l.leaveTypeId !== COMP_OFF_TYPE_ID && l.leaveTypeId !== LOP_TYPE_ID)).toBe(true);
    expect(state.ledger.some((l) => l.employeeId === DEC_JOINER_EMP_ID)).toBe(false);
  });

  it('enforces closed prior-year rules (blocks submit/approve/revoke, allows reject/cancel) and post-submit document enforcement', async () => {
    const { currentYear, pastYear, createFakeDb } = createFakeLeaveDb();
    const { exec, state } = createFakeDb();
    const svc = new LeaveService(exec as never);
    const hrPrincipal = makePrincipal(HR_USER_ID, hrManagerPermissionCodes);
    const mgrPrincipal = makePrincipal(MGR_USER_ID, MANAGER_APPROVE_PERMS);
    const engPrincipal = makePrincipal(ENG_USER_ID, siteEngineerPermissionCodes);

    await svc.initializeYearBalances(hrPrincipal, { leaveYear: currentYear, proRataForMidYearJoiners: true }, 'req-init');

    const pastWorking = findNextWorkingDay(`${pastYear}-11-10`);
    await expect(
      svc.createRequest(
        engPrincipal,
        {
          leaveTypeId: CL_TYPE_ID,
          startDate: pastWorking,
          endDate: pastWorking,
          startSession: 'full',
          endSession: 'full',
          reason: 'Backdated prior year attempt',
        },
        undefined,
        'req-closed-1',
      ),
    ).rejects.toMatchObject({ code: 'LEAVE_YEAR_CLOSED', statusCode: 409 });

    // Stale prior-year pending request -> approve blocked, reject allowed
    const staleId = '66666666-6666-4666-8666-666666666601';
    state.balances.set('bal-past-1', {
      id: 'bal-past-1',
      companyId: COMPANY_ID,
      employeeId: ENG_EMP_ID,
      leaveTypeId: CL_TYPE_ID,
      leaveYear: pastYear,
      openingDays: '0.0',
      accruedDays: '12.0',
      carryForwardDays: '0.0',
      adjustedDays: '0.0',
      usedDays: '0.0',
      pendingDays: '1.0',
      rowVersion: 1,
    });
    state.requests.set(staleId, {
      id: staleId,
      companyId: COMPANY_ID,
      requestNumber: `LRQ-${pastYear}-00001`,
      employeeId: ENG_EMP_ID,
      leaveTypeId: CL_TYPE_ID,
      leaveYear: pastYear,
      startDate: pastWorking,
      endDate: pastWorking,
      startSession: 'full',
      endSession: 'full',
      totalDays: '1.0',
      sandwichedDays: '0.0',
      reason: 'Stale pending prior year',
      status: 'pending',
      coveringUserId: null,
      attachmentStorageName: null,
      attachmentOriginalName: null,
      attachmentMimeType: null,
      attachmentSizeBytes: null,
      attachmentChecksumSha256: null,
      requestedByUserId: ENG_USER_ID,
      decidedByUserId: null,
      decisionReason: null,
      decidedAt: null,
      revokedByUserId: null,
      revokeReason: null,
      revokedAt: null,
      rowVersion: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    await expect(
      svc.decideRequest(mgrPrincipal, staleId, { decision: 'approved', expectedVersion: 1 }, 'req-stale-app'),
    ).rejects.toMatchObject({ code: 'LEAVE_YEAR_CLOSED', statusCode: 409 });

    const rejected = await svc.decideRequest(
      mgrPrincipal,
      staleId,
      { decision: 'rejected', reason: 'Closing stale prior year request', expectedVersion: 1 },
      'req-stale-rej',
    );
    expect(rejected.status).toBe('rejected');

    // Sick Leave > 2.0 days: allow submit without document, block approval until uploaded
    const days = findConsecutiveWorkingDays(`${currentYear}-03-02`, 3);
    const slReq = await svc.createRequest(
      engPrincipal,
      {
        leaveTypeId: SL_TYPE_ID,
        startDate: days[0]!,
        endDate: days[2]!,
        startSession: 'full',
        endSession: 'full',
        reason: 'Viral fever recovery with doctor rest',
      },
      undefined,
      'req-sl-1',
    );
    expect(slReq.requiresDocument).toBe(true);
    expect(slReq.hasAttachment).toBe(false);

    await expect(
      svc.decideRequest(mgrPrincipal, slReq.id, { decision: 'approved', expectedVersion: 1 }, 'req-sl-app-1'),
    ).rejects.toMatchObject({ code: 'SUPPORTING_DOCUMENT_REQUIRED', statusCode: 422 });

    // Upload attachment post-submit, then approve cleanly
    const medFilename = `${randomUUID()}.pdf`;
    const stagingPath = path.join(env.UPLOAD_ROOT, '.staging', medFilename);
    await writeFile(stagingPath, Buffer.from('%PDF-1.4\n%test', 'utf8'));
    const attached = await svc.uploadRequestAttachment(
      engPrincipal,
      slReq.id,
      { path: stagingPath, filename: medFilename, originalname: 'doctor-note.pdf', mimetype: 'application/pdf', size: 14 } as Express.Multer.File,
      'req-sl-attach',
    );
    expect(attached.hasAttachment).toBe(true);
    const dlMed = await svc.resolveAttachmentDownload(engPrincipal, slReq.id, false, 'req-sl-dl');
    createdUploadDirs.push(dlMed.storageName);
  });

  it('blocks attendance override conflict on approval & blocks field/manual punch on approved full-day leave', async () => {
    const { todayIst, currentYear, createFakeDb } = createFakeLeaveDb();
    const { exec, state } = createFakeDb();
    const leaveSvc = new LeaveService(exec as never);
    const attSvc = new AttendanceService(exec as never);
    const hrPrincipal = makePrincipal(HR_USER_ID, hrManagerPermissionCodes);
    const mgrPrincipal = makePrincipal(MGR_USER_ID, MANAGER_APPROVE_PERMS);
    const engPrincipal = makePrincipal(ENG_USER_ID, siteEngineerPermissionCodes);

    await leaveSvc.initializeYearBalances(hrPrincipal, { leaveYear: currentYear, proRataForMidYearJoiners: true }, 'req-init');
    vi.spyOn(attendanceService, 'recomputeEmployeeDatesInTx').mockImplementation(
      async (tx, companyId, empId, dates, opts) =>
        attSvc.recomputeEmployeeDatesInTx(tx, companyId, empId, dates, opts),
    );

    const pastWorking = findNextWorkingDay(`${currentYear}-04-06`);
    const req1 = await leaveSvc.createRequest(
      engPrincipal,
      {
        leaveTypeId: CL_TYPE_ID,
        startDate: pastWorking,
        endDate: pastWorking,
        startSession: 'full',
        endSession: 'full',
        reason: 'Personal errand',
      },
      undefined,
      'req-ov-1',
    );

    // Seed manual override on that date -> approval must throw 409 ATTENDANCE_OVERRIDE_CONFLICT
    state.daily.set(`${ENG_EMP_ID}:${pastWorking}`, {
      id: 'daily-ov-1',
      companyId: COMPANY_ID,
      employeeId: ENG_EMP_ID,
      attendanceDate: pastWorking,
      status: 'present',
      isManualOverride: true,
      approvedRegularizationId: null,
    });
    await expect(
      leaveSvc.decideRequest(mgrPrincipal, req1.id, { decision: 'approved', expectedVersion: 1 }, 'req-ov-app'),
    ).rejects.toMatchObject({ code: 'ATTENDANCE_OVERRIDE_CONFLICT', statusCode: 409 });

    // Remove override, submit & approve today/working date -> punch blocked with 409 APPROVED_LEAVE_EXISTS_ON_DATE
    state.daily.clear();
    if (isWorkingDay(todayIst, { workingDays: getActiveWorkWeekDays(), holidayDates: new Set() })) {
      const todayReq = await leaveSvc.createRequest(
        engPrincipal,
        {
          leaveTypeId: CL_TYPE_ID,
          startDate: todayIst,
          endDate: todayIst,
          startSession: 'full',
          endSession: 'full',
          reason: 'Today full-day personal leave',
        },
        undefined,
        'req-today-1',
      );
      await leaveSvc.decideRequest(mgrPrincipal, todayReq.id, { decision: 'approved', expectedVersion: 1 }, 'req-today-app');

      await expect(
        attSvc.recordFieldPunch(
          engPrincipal,
          { direction: 'in', notes: 'Should be blocked' },
          undefined,
          undefined,
          'req-punch-blocked-1',
        ),
      ).rejects.toMatchObject({ code: 'APPROVED_LEAVE_EXISTS_ON_DATE', statusCode: 409 });

      await expect(
        attSvc.recordManualPunch(
          hrPrincipal,
          { employeeId: ENG_EMP_ID, punchedAt: new Date(`${todayIst}T10:00:00+05:30`).toISOString(), direction: 'in' },
          'req-punch-blocked-2',
        ),
      ).rejects.toMatchObject({ code: 'APPROVED_LEAVE_EXISTS_ON_DATE', statusCode: 409 });
    }
  });

  it('requires atomic workload handover on near-term full-day approval without mutating users.isOnLeave, and protects health-data privacy', async () => {
    const { todayIst, currentYear, createFakeDb } = createFakeLeaveDb();
    const { exec, state } = createFakeDb();
    const svc = new LeaveService(exec as never);
    const hrPrincipal = makePrincipal(HR_USER_ID, hrManagerPermissionCodes);
    const mgrPrincipal = makePrincipal(MGR_USER_ID, MANAGER_APPROVE_PERMS);
    const engPrincipal = makePrincipal(ENG_USER_ID, siteEngineerPermissionCodes);
    const accPrincipal = makePrincipal(ACC_USER_ID, accountantPermissionCodes);

    await svc.initializeYearBalances(hrPrincipal, { leaveYear: currentYear, proRataForMidYearJoiners: true }, 'req-init');
    vi.spyOn(attendanceService, 'recomputeEmployeeDatesInTx').mockResolvedValue();

    const soonWorking = findNextWorkingDay(todayIst);
    const medicalReason = 'Post-surgery recovery checkup';
    const dischargeFilename = `${randomUUID()}.pdf`;
    const stagingPath = path.join(env.UPLOAD_ROOT, '.staging', dischargeFilename);
    await writeFile(stagingPath, Buffer.from('%PDF-1.4\n%medical', 'utf8'));

    const req = await svc.createRequest(
      engPrincipal,
      {
        leaveTypeId: SL_TYPE_ID,
        startDate: soonWorking,
        endDate: soonWorking,
        startSession: 'full',
        endSession: 'full',
        reason: medicalReason,
      },
      { path: stagingPath, filename: dischargeFilename, originalname: 'discharge.pdf', mimetype: 'application/pdf', size: 17 } as Express.Multer.File,
      'req-priv-1',
    );

    // Accountant (hr.leave.read without hr.leave.manage) sees NO reason
    const accList = await svc.listRequests(accPrincipal, { scope: 'all', limit: 20, offset: 0 });
    expect(accList.items).toHaveLength(1);
    expect('reason' in accList.items[0]!).toBe(false);
    expect(accList.items[0]!.hasAttachment).toBe(true);

    // Reporting manager sees reason, and calendar masks leave type ONLY when team-scoped without hr.leave.read
    const mgrList = await svc.listRequests(mgrPrincipal, { scope: 'team', limit: 20, offset: 0 });
    expect(mgrList.items[0]!.reason).toBe(medicalReason);
    const calMonth = Number(soonWorking.slice(5, 7));
    const mgrCal = await svc.getCalendar(mgrPrincipal, { year: currentYear, month: calMonth, scope: 'team' });
    expect(mgrCal.items[0]!.label).toBe('On leave');
    expect(mgrCal.items[0]!.leaveTypeCode).toBeNull();

    const accCal = await svc.getCalendar(accPrincipal, { year: currentYear, month: calMonth, scope: 'all' });
    expect(accCal.items[0]!.leaveTypeCode).toBe('SL');

    // Medical attachment bytes: 403 for direct manager and accountant; allowed + audited for HR manager
    await expect(svc.resolveAttachmentDownload(mgrPrincipal, req.id, true, 'req-dl-1')).rejects.toMatchObject({ statusCode: 403 });
    await expect(svc.resolveAttachmentDownload(accPrincipal, req.id, true, 'req-dl-2')).rejects.toMatchObject({ statusCode: 403 });
    const hrDl = await svc.resolveAttachmentDownload(hrPrincipal, req.id, true, 'req-dl-3');
    createdUploadDirs.push(hrDl.storageName);
    expect(hrDl.originalName).toBe('discharge.pdf');
    expect(state.audits.some((a) => a.action === 'hr.leave.document_viewed')).toBe(true);

    // Workload handover check: seed active lead & spy reports 1 active lead
    const LEAD_ID = '77777777-7777-4777-8777-777777777701';
    state.leads.set(LEAD_ID, {
      id: LEAD_ID,
      companyId: COMPANY_ID,
      leadNumber: 'LD-1',
      inquiryName: 'Valve AMC',
      stage: 'new',
      ownerUserId: ENG_USER_ID,
    });
    vi.spyOn(adminOpsService, 'inspectExtendedWorkload').mockResolvedValue({
      leads: [{ id: LEAD_ID, leadNumber: 'LD-1', inquiryName: 'Valve AMC', stage: 'new', createdAt: new Date() }],
      reminders: [],
      designHeadJobs: [],
      designEngineerJobs: [],
      boqReviews: [],
      amcContractsManaged: [],
      amcContractsDefaultTech: [],
      amcVisits: [],
      amcTickets: [],
    } as never);

    await expect(
      svc.decideRequest(mgrPrincipal, req.id, { decision: 'approved', expectedVersion: 1 }, 'req-ho-fail'),
    ).rejects.toMatchObject({ code: 'ACTIVE_WORKLOAD_REQUIRES_HANDOVER', statusCode: 409 });

    const approved = await svc.decideRequest(
      mgrPrincipal,
      req.id,
      {
        decision: 'approved',
        expectedVersion: 1,
        handover: { coveringEmployeeId: COV_USER_ID, leaveReason: 'Covering during leave', leadIds: [LEAD_ID] },
      },
      'req-ho-ok',
    );
    expect(approved.status).toBe('approved');
    // Crucial: users.isOnLeave stays false and task_reassignment_logs recorded the handover!
    expect(state.users.get(ENG_USER_ID)!.isOnLeave).toBe(false);
    expect(state.taskReassignmentLogs.some((l) => l.entityId === LEAD_ID)).toBe(true);
    // Neither audit metadata nor notifications contain the medical reason
    expect(JSON.stringify(state.audits)).not.toContain(medicalReason);
    expect(JSON.stringify(state.notifications)).not.toContain(medicalReason);
  });

  it('enforces lockMonth pending-leave 409, employee exit hook rules, admin self-submit, and anti-self-adjustment', async () => {
    const { currentYear, createFakeDb } = createFakeLeaveDb();
    const { exec, state } = createFakeDb();
    const leaveSvc = new LeaveService(exec as never);
    const attSvc = new AttendanceService(exec as never);
    const hrSvc = new HrService(exec as never);
    const hrPrincipal = makePrincipal(HR_USER_ID, hrManagerPermissionCodes);
    const mgmtPrincipal = makePrincipal(ADMIN_USER_ID, managementPermissionCodes);
    const adminPrincipal = makePrincipal(ADMIN_USER_ID, ['system.access.all']);
    const engPrincipal = makePrincipal(ENG_USER_ID, siteEngineerPermissionCodes);

    await leaveSvc.initializeYearBalances(hrPrincipal, { leaveYear: currentYear, proRataForMidYearJoiners: true }, 'req-init');
    vi.spyOn(attendanceService, 'recomputeEmployeeDatesInTx').mockResolvedValue();

    // Anti-self-adjustment: HR cannot adjust own balance; admin override succeeds
    await expect(
      leaveSvc.adjustBalance(
        hrPrincipal,
        { employeeId: HR_EMP_ID, leaveTypeId: CL_TYPE_ID, leaveYear: currentYear, daysDelta: '1.0', reason: 'Self adjustment test' },
        'req-adj-self',
      ),
    ).rejects.toMatchObject({ statusCode: 403 });

    const adminAdj = await leaveSvc.adjustBalance(
      adminPrincipal,
      { employeeId: ADMIN_EMP_ID, leaveTypeId: COMP_OFF_TYPE_ID, leaveYear: currentYear, daysDelta: '1.0', reason: 'Admin comp-off credit' },
      'req-adj-admin',
    );
    expect(adminAdj.adjustedDays).toBe('1.0');

    // Fresh-silo admin self-submit works even without reporting manager
    const adminDay = findNextWorkingDay(`${currentYear}-01-12`);
    const adminReq = await leaveSvc.createRequest(
      adminPrincipal,
      {
        leaveTypeId: CL_TYPE_ID,
        startDate: adminDay,
        endDate: adminDay,
        startSession: 'full',
        endSession: 'full',
        reason: 'Admin personal leave',
      },
      undefined,
      'req-adm-sub',
    );
    expect(adminReq.status).toBe('pending');

    // lockMonth on past month with pending leave request -> 409 PENDING_LEAVE_REQUESTS_EXIST
    const pastMonth = 1;
    const reqMonthDay = findNextWorkingDay(`${currentYear}-01-05`);
    const pendingInJan = await leaveSvc.createRequest(
      engPrincipal,
      {
        leaveTypeId: CL_TYPE_ID,
        startDate: reqMonthDay,
        endDate: reqMonthDay,
        startSession: 'full',
        endSession: 'full',
        reason: 'January pending leave',
      },
      undefined,
      'req-jan-pend',
    );
    if (currentYear * 100 + pastMonth < Number(getBusinessDayString(new Date()).slice(0, 7).replace('-', ''))) {
      await expect(
        attSvc.lockMonth(mgmtPrincipal, currentYear, pastMonth, 'req-lock-fail'),
      ).rejects.toMatchObject({ code: 'PENDING_LEAVE_REQUESTS_EXIST', statusCode: 409 });
    }

    // Employee exit hook: pending leave blocks exit (409 PENDING_LEAVE_REQUESTS_EXIST)
    const exitDate = findNextWorkingDay(`${currentYear}-06-15`);
    await expect(
      hrSvc.updateEmployee(
        hrPrincipal,
        ENG_EMP_ID,
        { employmentStatus: 'exited', exitDate, expectedVersion: 1 },
        'req-exit-pend',
      ),
    ).rejects.toMatchObject({ code: 'PENDING_LEAVE_REQUESTS_EXIST', statusCode: 409 });

    // Cancel pending, submit & approve straddling leave -> 409 APPROVED_LEAVE_STRADDLES_EXIT_DATE
    await leaveSvc.cancelRequest(engPrincipal, pendingInJan.id, { expectedVersion: 1 }, 'req-jan-cancel');
    const straddleDays = findConsecutiveWorkingDays(exitDate, 2);
    const straddleReq = await leaveSvc.createRequest(
      engPrincipal,
      {
        leaveTypeId: CL_TYPE_ID,
        startDate: straddleDays[0]!,
        endDate: straddleDays[1]!,
        startSession: 'full',
        endSession: 'full',
        reason: 'Straddling exit date',
      },
      undefined,
      'req-strad-sub',
    );
    const mgrPrincipal = makePrincipal(MGR_USER_ID, MANAGER_APPROVE_PERMS);
    await leaveSvc.decideRequest(mgrPrincipal, straddleReq.id, { decision: 'approved', expectedVersion: 1 }, 'req-strad-app');
    await expect(
      leaveSvc.handleEmployeeExitInTx(exec as never, hrPrincipal, ENG_EMP_ID, exitDate, 'req-exit-strad'),
    ).rejects.toMatchObject({ code: 'APPROVED_LEAVE_STRADDLES_EXIT_DATE', statusCode: 409 });

    // Revoke straddle leave, approve strictly post-exit leave -> auto-revoked + refunded on exit!
    await leaveSvc.revokeRequest(mgrPrincipal, straddleReq.id, { revokeReason: 'Revoke before exit', expectedVersion: 2 }, 'req-strad-rev');
    const postExitDay = findNextWorkingDay(addCalendarDays(exitDate, 5));
    const postReq = await leaveSvc.createRequest(
      engPrincipal,
      {
        leaveTypeId: CL_TYPE_ID,
        startDate: postExitDay,
        endDate: postExitDay,
        startSession: 'full',
        endSession: 'full',
        reason: 'Future post exit leave',
      },
      undefined,
      'req-post-sub',
    );
    await leaveSvc.decideRequest(mgrPrincipal, postReq.id, { decision: 'approved', expectedVersion: 1 }, 'req-post-app');
    const exitResult = await leaveSvc.handleEmployeeExitInTx(
      exec as never,
      hrPrincipal,
      ENG_EMP_ID,
      exitDate,
      'req-exit-ok',
    );
    expect(exitResult.autoRevokedCount).toBe(1);
    expect(state.requests.get(postReq.id)!.status).toBe('revoked');
    expect(state.ledger.some((l) => l.entryType === 'request_refund' && l.leaveRequestId === postReq.id)).toBe(true);
    expect(state.audits.some((a) => a.action === 'hr.leave.auto_revoked_on_exit')).toBe(true);
  });

  it('formats medical-reason-free escalation digests and resolves approvers purely by effective permissions', async () => {
    const { createFakeDb } = createFakeLeaveDb();
    const { exec, state } = createFakeDb();
    const repo = createLeaveRepository(exec as never);

    // Format summary excludes reason / dates / amounts
    const summary1 = formatPiiFreeApprovalSummary('hr_leave_request', 'LRQ-2026-00042', 1);
    const summary2 = formatPiiFreeApprovalSummary('hr_leave_request', 'LRQ-2026-00042', 2);
    expect(summary1).toBe('Leave request LRQ-2026-00042 awaiting approval — 1 business day');
    expect(summary2).toBe('Leave request LRQ-2026-00042 awaiting approval — 2 business days');

    // Manager on HR-1 reporting link holding hr.leave.approve gets selected first
    const directApprovers = await repo.listEligibleLeaveApproverUserIds(
      COMPANY_ID,
      MGR_EMP_ID,
      [ENG_USER_ID],
    );
    expect(directApprovers).toEqual([MGR_USER_ID]);

    // When manager is on manual leave and has coveringUser with hr.leave.approve/manage, route cleanly
    state.users.get(MGR_USER_ID)!.isOnLeave = true;
    state.users.get(MGR_USER_ID)!.coveringEmployeeId = HR_USER_ID;
    const delegatedApprovers = await repo.listEligibleLeaveApproverUserIds(
      COMPANY_ID,
      MGR_EMP_ID,
      [ENG_USER_ID],
    );
    expect(delegatedApprovers).toEqual([HR_USER_ID]);

    // Excluding HR leaves system_admin fallback via system.access.all
    const adminFallback = await repo.listEligibleLeaveApproverUserIds(
      COMPANY_ID,
      MGR_EMP_ID,
      [ENG_USER_ID, HR_USER_ID],
    );
    expect(adminFallback).toEqual([ADMIN_USER_ID]);
  });
});
