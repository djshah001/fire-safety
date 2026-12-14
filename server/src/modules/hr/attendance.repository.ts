import { and, asc, desc, eq, gt, gte, ilike, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { db, type Database, type DatabaseExecutor } from '../../infrastructure/database/db.js';
import {
  amcVisits,
  branches,
  documentCounters,
  hrAttendanceMonthLocks,
  hrAttendancePunches,
  hrAttendanceRegularizations,
  hrDailyAttendance,
  hrDepartments,
  hrDesignations,
  hrEmployees,
  hrShifts,
  idempotencyRecords,
  notifications,
  projectMembers,
  projects,
  rolePermissions,
  roles,
  scopedGrants,
  userRoleAssignments,
  users,
} from '../../infrastructure/database/schema/index.js';
import { getEffectiveLeaveUserIdSetOnDate } from './effectiveLeave.js';
import { getIstCalendarParts } from './attendance.calculator.js';
import type {
  HrDailyAttendanceStatus,
  HrRegularizationRequestedStatus,
} from '../../infrastructure/database/schema/hr.js';

export type AttendanceTransaction = Parameters<Parameters<Database['transaction']>[0]>[0];

export function formatYearMonthKey(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, '0')}`;
}

export async function acquireAttendanceMonthLocks(
  tx: AttendanceTransaction | Pick<Database, 'execute'>,
  companyId: string,
  yearMonths: readonly string[],
  mode: 'shared' | 'exclusive',
): Promise<void> {
  const sortedUnique = Array.from(new Set(yearMonths)).sort();
  for (const ym of sortedUnique) {
    const lockKey = `hr-attendance-month:${companyId}:${ym}`;
    if (mode === 'exclusive') {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`);
    } else {
      await tx.execute(sql`SELECT pg_advisory_xact_lock_shared(hashtext(${lockKey}))`);
    }
  }
}

export function createAttendanceRepository(executor: DatabaseExecutor = db) {
  return {
    async acquireSharedMonthLock(
      tx: AttendanceTransaction | Pick<Database, 'execute'>,
      companyId: string,
      yearMonth: string,
    ) {
      await acquireAttendanceMonthLocks(tx, companyId, [yearMonth], 'shared');
    },

    async acquireExclusiveMonthLock(
      tx: AttendanceTransaction | Pick<Database, 'execute'>,
      companyId: string,
      yearMonth: string,
    ) {
      await acquireAttendanceMonthLocks(tx, companyId, [yearMonth], 'exclusive');
    },

    async findIdempotency(
      companyId: string,
      actorUserId: string,
      action: string,
      idempotencyKey: string,
    ) {
      const [row] = await executor
        .select()
        .from(idempotencyRecords)
        .where(
          and(
            eq(idempotencyRecords.companyId, companyId),
            eq(idempotencyRecords.actorUserId, actorUserId),
            eq(idempotencyRecords.action, action),
            eq(idempotencyRecords.idempotencyKey, idempotencyKey),
          ),
        )
        .limit(1);
      return row ?? null;
    },

    async saveIdempotency(values: typeof idempotencyRecords.$inferInsert) {
      await executor.insert(idempotencyRecords).values(values).onConflictDoNothing();
    },

    async findMonthLock(companyId: string, year: number, month: number) {
      const [row] = await executor
        .select()
        .from(hrAttendanceMonthLocks)
        .where(
          and(
            eq(hrAttendanceMonthLocks.companyId, companyId),
            eq(hrAttendanceMonthLocks.year, year),
            eq(hrAttendanceMonthLocks.month, month),
          ),
        )
        .limit(1);
      return row ?? null;
    },

    async listMonthLocksByYear(companyId: string, year: number) {
      return executor
        .select({
          lock: hrAttendanceMonthLocks,
          lockedByName: users.name,
        })
        .from(hrAttendanceMonthLocks)
        .leftJoin(users, eq(users.id, hrAttendanceMonthLocks.lockedByUserId))
        .where(
          and(
            eq(hrAttendanceMonthLocks.companyId, companyId),
            eq(hrAttendanceMonthLocks.year, year),
          ),
        )
        .orderBy(asc(hrAttendanceMonthLocks.month));
    },

    async upsertMonthLockLocked(params: {
      companyId: string;
      year: number;
      month: number;
      lockedByUserId: string;
      lockedAt: Date;
    }) {
      const [row] = await executor
        .insert(hrAttendanceMonthLocks)
        .values({
          companyId: params.companyId,
          year: params.year,
          month: params.month,
          status: 'locked',
          lockedByUserId: params.lockedByUserId,
          lockedAt: params.lockedAt,
        })
        .onConflictDoUpdate({
          target: [
            hrAttendanceMonthLocks.companyId,
            hrAttendanceMonthLocks.year,
            hrAttendanceMonthLocks.month,
          ],
          set: {
            status: 'locked',
            lockedByUserId: params.lockedByUserId,
            lockedAt: params.lockedAt,
            rowVersion: sql`${hrAttendanceMonthLocks.rowVersion} + 1`,
            updatedAt: params.lockedAt,
          },
        })
        .returning();
      return row!;
    },

    async updateMonthLockUnlocked(params: {
      companyId: string;
      year: number;
      month: number;
      unlockedByUserId: string;
      unlockedAt: Date;
      unlockReason: string;
    }) {
      const [row] = await executor
        .update(hrAttendanceMonthLocks)
        .set({
          status: 'open',
          unlockedByUserId: params.unlockedByUserId,
          unlockedAt: params.unlockedAt,
          unlockReason: params.unlockReason,
          rowVersion: sql`${hrAttendanceMonthLocks.rowVersion} + 1`,
          updatedAt: params.unlockedAt,
        })
        .where(
          and(
            eq(hrAttendanceMonthLocks.companyId, params.companyId),
            eq(hrAttendanceMonthLocks.year, params.year),
            eq(hrAttendanceMonthLocks.month, params.month),
            eq(hrAttendanceMonthLocks.status, 'locked'),
          ),
        )
        .returning();
      return row ?? null;
    },

    async listPendingRegularizationNumbersForPeriod(
      companyId: string,
      fromDate: string,
      toDate: string,
      limit = 20,
    ): Promise<{ totalPendingCount: number; pendingRequestNumbers: string[] }> {
      const baseCondition = and(
        eq(hrAttendanceRegularizations.companyId, companyId),
        eq(hrAttendanceRegularizations.status, 'pending'),
        gte(hrAttendanceRegularizations.attendanceDate, fromDate),
        lte(hrAttendanceRegularizations.attendanceDate, toDate),
      );
      const [[countRow], topRows] = await Promise.all([
        executor
          .select({ total: sql<number>`count(*)::int` })
          .from(hrAttendanceRegularizations)
          .where(baseCondition),
        executor
          .select({ requestNumber: hrAttendanceRegularizations.requestNumber })
          .from(hrAttendanceRegularizations)
          .where(baseCondition)
          .orderBy(asc(hrAttendanceRegularizations.requestNumber))
          .limit(limit),
      ]);
      return {
        totalPendingCount: Number(countRow?.total ?? 0),
        pendingRequestNumbers: topRows.map((r) => r.requestNumber),
      };
    },

    async listCompanyShifts(companyId: string) {
      return executor
        .select()
        .from(hrShifts)
        .where(eq(hrShifts.companyId, companyId))
        .orderBy(asc(hrShifts.code));
    },

    async findEmployeeAttendanceProfileByUserId(companyId: string, userId: string) {
      const [row] = await executor
        .select({
          id: hrEmployees.id,
          companyId: hrEmployees.companyId,
          userId: hrEmployees.userId,
          employeeCode: hrEmployees.employeeCode,
          fullName: hrEmployees.fullName,
          employmentType: hrEmployees.employmentType,
          employmentStatus: hrEmployees.employmentStatus,
          joiningDate: hrEmployees.joiningDate,
          exitDate: hrEmployees.exitDate,
          defaultShiftId: hrEmployees.defaultShiftId,
          reportingManagerEmployeeId: hrEmployees.reportingManagerEmployeeId,
          branchId: hrEmployees.branchId,
          departmentId: hrEmployees.departmentId,
          isOnLeave: users.isOnLeave,
          leaveStartDate: users.leaveStartDate,
          leaveEndDate: users.leaveEndDate,
        })
        .from(hrEmployees)
        .leftJoin(users, eq(users.id, hrEmployees.userId))
        .where(and(eq(hrEmployees.companyId, companyId), eq(hrEmployees.userId, userId)))
        .limit(1);
      return row ?? null;
    },

    async findEmployeeAttendanceProfileById(companyId: string, employeeId: string) {
      const [row] = await executor
        .select({
          id: hrEmployees.id,
          companyId: hrEmployees.companyId,
          userId: hrEmployees.userId,
          employeeCode: hrEmployees.employeeCode,
          fullName: hrEmployees.fullName,
          employmentType: hrEmployees.employmentType,
          employmentStatus: hrEmployees.employmentStatus,
          joiningDate: hrEmployees.joiningDate,
          exitDate: hrEmployees.exitDate,
          defaultShiftId: hrEmployees.defaultShiftId,
          reportingManagerEmployeeId: hrEmployees.reportingManagerEmployeeId,
          branchId: hrEmployees.branchId,
          departmentId: hrEmployees.departmentId,
          departmentName: hrDepartments.name,
          designationName: hrDesignations.name,
          branchName: branches.name,
          isOnLeave: users.isOnLeave,
          leaveStartDate: users.leaveStartDate,
          leaveEndDate: users.leaveEndDate,
        })
        .from(hrEmployees)
        .leftJoin(hrDepartments, eq(hrDepartments.id, hrEmployees.departmentId))
        .leftJoin(hrDesignations, eq(hrDesignations.id, hrEmployees.designationId))
        .leftJoin(branches, eq(branches.id, hrEmployees.branchId))
        .leftJoin(users, eq(users.id, hrEmployees.userId))
        .where(and(eq(hrEmployees.companyId, companyId), eq(hrEmployees.id, employeeId)))
        .limit(1);
      return row ?? null;
    },

    async listEmployeesForAttendancePeriod(
      companyId: string,
      filters: {
        periodStart: string;
        periodEnd: string;
        branchId?: string;
        departmentId?: string;
        search?: string;
        reportingManagerEmployeeId?: string;
        employeeId?: string;
      },
    ) {
      const conditions = [
        eq(hrEmployees.companyId, companyId),
        lte(hrEmployees.joiningDate, filters.periodEnd),
        or(isNull(hrEmployees.exitDate), gte(hrEmployees.exitDate, filters.periodStart))!,
      ];
      if (filters.branchId) {
        conditions.push(eq(hrEmployees.branchId, filters.branchId));
      }
      if (filters.departmentId) {
        conditions.push(eq(hrEmployees.departmentId, filters.departmentId));
      }
      if (filters.reportingManagerEmployeeId) {
        conditions.push(
          eq(hrEmployees.reportingManagerEmployeeId, filters.reportingManagerEmployeeId),
        );
      }
      if (filters.employeeId) {
        conditions.push(eq(hrEmployees.id, filters.employeeId));
      }
      if (filters.search) {
        conditions.push(
          or(
            ilike(hrEmployees.employeeCode, `%${filters.search}%`),
            ilike(hrEmployees.fullName, `%${filters.search}%`),
            ilike(hrEmployees.biometricUserId, `%${filters.search}%`),
          )!,
        );
      }

      return executor
        .select({
          id: hrEmployees.id,
          userId: hrEmployees.userId,
          employeeCode: hrEmployees.employeeCode,
          biometricUserId: hrEmployees.biometricUserId,
          fullName: hrEmployees.fullName,
          employmentType: hrEmployees.employmentType,
          employmentStatus: hrEmployees.employmentStatus,
          joiningDate: hrEmployees.joiningDate,
          exitDate: hrEmployees.exitDate,
          defaultShiftId: hrEmployees.defaultShiftId,
          reportingManagerEmployeeId: hrEmployees.reportingManagerEmployeeId,
          branchId: hrEmployees.branchId,
          branchName: branches.name,
          departmentId: hrEmployees.departmentId,
          departmentName: hrDepartments.name,
          designationName: hrDesignations.name,
          isOnLeave: users.isOnLeave,
          leaveStartDate: users.leaveStartDate,
          leaveEndDate: users.leaveEndDate,
        })
        .from(hrEmployees)
        .leftJoin(branches, eq(branches.id, hrEmployees.branchId))
        .leftJoin(hrDepartments, eq(hrDepartments.id, hrEmployees.departmentId))
        .leftJoin(hrDesignations, eq(hrDesignations.id, hrEmployees.designationId))
        .leftJoin(users, eq(users.id, hrEmployees.userId))
        .where(and(...conditions))
        .orderBy(asc(hrEmployees.employeeCode), asc(hrEmployees.fullName));
    },

    async findProjectAndMembership(companyId: string, projectId: string, userId: string) {
      const [[project], [member]] = await Promise.all([
        executor
          .select({ id: projects.id, projectNumber: projects.projectNumber, title: projects.title })
          .from(projects)
          .where(and(eq(projects.companyId, companyId), eq(projects.id, projectId)))
          .limit(1),
        executor
          .select({ userId: projectMembers.userId })
          .from(projectMembers)
          .where(
            and(
              eq(projectMembers.companyId, companyId),
              eq(projectMembers.projectId, projectId),
              eq(projectMembers.userId, userId),
            ),
          )
          .limit(1),
      ]);
      return { project: project ?? null, isMember: Boolean(member) };
    },

    async findAmcVisitForPunch(companyId: string, amcVisitId: string) {
      const [row] = await executor
        .select({
          id: amcVisits.id,
          amcContractId: amcVisits.amcContractId,
          visitNumber: amcVisits.visitNumber,
          assignedTechnicianUserId: amcVisits.assignedTechnicianUserId,
        })
        .from(amcVisits)
        .where(and(eq(amcVisits.companyId, companyId), eq(amcVisits.id, amcVisitId)))
        .limit(1);
      return row ?? null;
    },

    async insertPunch(
      values: typeof hrAttendancePunches.$inferInsert,
      options: { ignoreConflict?: boolean } = {},
    ) {
      if (options.ignoreConflict) {
        const rows = await executor
          .insert(hrAttendancePunches)
          .values(values)
          .onConflictDoNothing({
            target: [
              hrAttendancePunches.companyId,
              hrAttendancePunches.employeeId,
              hrAttendancePunches.punchedAt,
            ],
          })
          .returning();
        return rows[0] ?? null;
      }
      const [row] = await executor.insert(hrAttendancePunches).values(values).returning();
      return row!;
    },

    async findPunchByIdWithEmployee(companyId: string, punchId: string) {
      const [row] = await executor
        .select({
          punch: hrAttendancePunches,
          employeeUserId: hrEmployees.userId,
          employeeCode: hrEmployees.employeeCode,
          employeeName: hrEmployees.fullName,
          reportingManagerEmployeeId: hrEmployees.reportingManagerEmployeeId,
        })
        .from(hrAttendancePunches)
        .innerJoin(hrEmployees, eq(hrEmployees.id, hrAttendancePunches.employeeId))
        .where(
          and(
            eq(hrAttendancePunches.companyId, companyId),
            eq(hrAttendancePunches.id, punchId),
          ),
        )
        .limit(1);
      return row ?? null;
    },

    async listPunchesForEmployeesInDateRange(
      companyId: string,
      employeeIds: string[],
      fromDate: string,
      toDate: string,
    ) {
      if (employeeIds.length === 0) return [];
      return executor
        .select({
          id: hrAttendancePunches.id,
          employeeId: hrAttendancePunches.employeeId,
          punchedAt: hrAttendancePunches.punchedAt,
          attendanceDate: hrAttendancePunches.attendanceDate,
          isDebounced: hrAttendancePunches.isDebounced,
          direction: hrAttendancePunches.direction,
          source: hrAttendancePunches.source,
          deviceLabel: hrAttendancePunches.deviceLabel,
          projectId: hrAttendancePunches.projectId,
          amcVisitId: hrAttendancePunches.amcVisitId,
          latitude: hrAttendancePunches.latitude,
          longitude: hrAttendancePunches.longitude,
          locationAccuracyMeters: hrAttendancePunches.locationAccuracyMeters,
          hasPhoto: sql<boolean>`${hrAttendancePunches.photoStorageName} is not null`,
          regularizationId: hrAttendancePunches.regularizationId,
          notes: hrAttendancePunches.notes,
          createdAt: hrAttendancePunches.createdAt,
        })
        .from(hrAttendancePunches)
        .where(
          and(
            eq(hrAttendancePunches.companyId, companyId),
            inArray(hrAttendancePunches.employeeId, employeeIds),
            gte(hrAttendancePunches.attendanceDate, fromDate),
            lte(hrAttendancePunches.attendanceDate, toDate),
          ),
        )
        .orderBy(asc(hrAttendancePunches.punchedAt));
    },

    async listRawPunchesForWindow(
      companyId: string,
      employeeIds: string[],
      windowStartUtc: Date,
      windowEndUtc: Date,
    ) {
      if (employeeIds.length === 0) return [];
      return executor
        .select({
          id: hrAttendancePunches.id,
          employeeId: hrAttendancePunches.employeeId,
          punchedAt: hrAttendancePunches.punchedAt,
          attendanceDate: hrAttendancePunches.attendanceDate,
          isDebounced: hrAttendancePunches.isDebounced,
        })
        .from(hrAttendancePunches)
        .where(
          and(
            eq(hrAttendancePunches.companyId, companyId),
            inArray(hrAttendancePunches.employeeId, employeeIds),
            gte(hrAttendancePunches.punchedAt, windowStartUtc),
            lte(hrAttendancePunches.punchedAt, windowEndUtc),
          ),
        )
        .orderBy(asc(hrAttendancePunches.punchedAt));
    },

    async updatePunchDerivedFields(
      companyId: string,
      punchId: string,
      derived: { attendanceDate: string; isDebounced: boolean },
    ) {
      await executor
        .update(hrAttendancePunches)
        .set({
          attendanceDate: derived.attendanceDate,
          isDebounced: derived.isDebounced,
        })
        .where(
          and(
            eq(hrAttendancePunches.companyId, companyId),
            eq(hrAttendancePunches.id, punchId),
          ),
        );
    },

    async listDailyAttendanceInRange(
      companyId: string,
      employeeIds: string[],
      fromDate: string,
      toDate: string,
    ) {
      if (employeeIds.length === 0) return [];
      return executor
        .select({
          row: hrDailyAttendance,
          approvedRegularizationStatus: hrAttendanceRegularizations.requestedStatus,
        })
        .from(hrDailyAttendance)
        .leftJoin(
          hrAttendanceRegularizations,
          eq(hrAttendanceRegularizations.id, hrDailyAttendance.approvedRegularizationId),
        )
        .where(
          and(
            eq(hrDailyAttendance.companyId, companyId),
            inArray(hrDailyAttendance.employeeId, employeeIds),
            gte(hrDailyAttendance.attendanceDate, fromDate),
            lte(hrDailyAttendance.attendanceDate, toDate),
          ),
        )
        .orderBy(asc(hrDailyAttendance.attendanceDate));
    },

    async findDailyAttendanceWithDetails(
      companyId: string,
      employeeId: string,
      attendanceDate: string,
    ) {
      const [row] = await executor
        .select({
          row: hrDailyAttendance,
          approvedRegularizationStatus: hrAttendanceRegularizations.requestedStatus,
          overriddenByName: users.name,
        })
        .from(hrDailyAttendance)
        .leftJoin(
          hrAttendanceRegularizations,
          eq(hrAttendanceRegularizations.id, hrDailyAttendance.approvedRegularizationId),
        )
        .leftJoin(users, eq(users.id, hrDailyAttendance.overriddenByUserId))
        .where(
          and(
            eq(hrDailyAttendance.companyId, companyId),
            eq(hrDailyAttendance.employeeId, employeeId),
            eq(hrDailyAttendance.attendanceDate, attendanceDate),
          ),
        )
        .limit(1);
      return row ?? null;
    },

    async upsertDailyAttendance(values: {
      companyId: string;
      employeeId: string;
      attendanceDate: string;
      shiftId: string | null;
      status: HrDailyAttendanceStatus;
      firstInAt: Date | null;
      lastOutAt: Date | null;
      grossMinutes: number;
      workedMinutes: number;
      lateMinutes: number;
      earlyExitMinutes: number;
      overtimeMinutes: number;
      punchCount: number;
      isLate: boolean;
      workedOnHoliday: boolean;
      workedOnWeekOff: boolean;
      approvedRegularizationId: string | null;
      leaveDayFraction?: string;
      paidLeaveFraction?: string;
      unpaidLeaveFraction?: string;
      isManualOverride: boolean;
      overrideReason: string | null;
      overriddenByUserId: string | null;
      overriddenAt: Date | null;
      computedAt: Date;
    }) {
      const [saved] = await executor
        .insert(hrDailyAttendance)
        .values({
          ...values,
          leaveDayFraction: values.leaveDayFraction ?? '0.0',
          paidLeaveFraction: values.paidLeaveFraction ?? '0.0',
          unpaidLeaveFraction: values.unpaidLeaveFraction ?? '0.0',
          updatedAt: values.computedAt,
        })
        .onConflictDoUpdate({
          target: [
            hrDailyAttendance.companyId,
            hrDailyAttendance.employeeId,
            hrDailyAttendance.attendanceDate,
          ],
          set: {
            shiftId: values.shiftId,
            status: values.status,
            firstInAt: values.firstInAt,
            lastOutAt: values.lastOutAt,
            grossMinutes: values.grossMinutes,
            workedMinutes: values.workedMinutes,
            lateMinutes: values.lateMinutes,
            earlyExitMinutes: values.earlyExitMinutes,
            overtimeMinutes: values.overtimeMinutes,
            punchCount: values.punchCount,
            isLate: values.isLate,
            workedOnHoliday: values.workedOnHoliday,
            workedOnWeekOff: values.workedOnWeekOff,
            approvedRegularizationId: values.approvedRegularizationId,
            leaveDayFraction: values.leaveDayFraction ?? '0.0',
            paidLeaveFraction: values.paidLeaveFraction ?? '0.0',
            unpaidLeaveFraction: values.unpaidLeaveFraction ?? '0.0',
            isManualOverride: values.isManualOverride,
            overrideReason: values.overrideReason,
            overriddenByUserId: values.overriddenByUserId,
            overriddenAt: values.overriddenAt,
            computedAt: values.computedAt,
            updatedAt: values.computedAt,
            rowVersion: sql`${hrDailyAttendance.rowVersion} + 1`,
          },
        })
        .returning();
      return saved!;
    },

    async updateDailyAttendanceManualOverride(params: {
      companyId: string;
      id: string;
      expectedVersion: number;
      status: HrDailyAttendanceStatus;
      overrideReason: string;
      overriddenByUserId: string;
      overriddenAt: Date;
    }) {
      const [updated] = await executor
        .update(hrDailyAttendance)
        .set({
          status: params.status,
          isManualOverride: true,
          overrideReason: params.overrideReason,
          overriddenByUserId: params.overriddenByUserId,
          overriddenAt: params.overriddenAt,
          updatedAt: params.overriddenAt,
          rowVersion: sql`${hrDailyAttendance.rowVersion} + 1`,
        })
        .where(
          and(
            eq(hrDailyAttendance.companyId, params.companyId),
            eq(hrDailyAttendance.id, params.id),
            eq(hrDailyAttendance.rowVersion, params.expectedVersion),
          ),
        )
        .returning();
      return updated ?? null;
    },

    async listRegularizationsForDay(
      companyId: string,
      employeeId: string,
      attendanceDate: string,
    ): Promise<
      Array<{
        id: string;
        requestNumber: string;
        requestType: string;
        requestedStatus: HrRegularizationRequestedStatus | null;
        requestedInAt: Date | null;
        requestedOutAt: Date | null;
        reason: string;
        status: string;
        decisionReason: string | null;
        createdAt: Date;
        decidedAt: Date | null;
      }>
    > {
      const rows = await executor
        .select({
          id: hrAttendanceRegularizations.id,
          requestNumber: hrAttendanceRegularizations.requestNumber,
          requestType: hrAttendanceRegularizations.requestType,
          requestedStatus: hrAttendanceRegularizations.requestedStatus,
          requestedInAt: hrAttendanceRegularizations.requestedInAt,
          requestedOutAt: hrAttendanceRegularizations.requestedOutAt,
          reason: hrAttendanceRegularizations.reason,
          status: hrAttendanceRegularizations.status,
          decisionReason: hrAttendanceRegularizations.decisionReason,
          createdAt: hrAttendanceRegularizations.createdAt,
          decidedAt: hrAttendanceRegularizations.decidedAt,
        })
        .from(hrAttendanceRegularizations)
        .where(
          and(
            eq(hrAttendanceRegularizations.companyId, companyId),
            eq(hrAttendanceRegularizations.employeeId, employeeId),
            eq(hrAttendanceRegularizations.attendanceDate, attendanceDate),
          ),
        )
        .orderBy(asc(hrAttendanceRegularizations.createdAt));

      return rows.map((r) => ({
        ...r,
        requestedStatus: r.requestedStatus as HrRegularizationRequestedStatus | null,
      }));
    },

    async nextRegularizationNumber(companyId: string, year: number): Promise<string> {
      const now = new Date();
      const [counter] = await executor
        .insert(documentCounters)
        .values({
          companyId,
          documentType: 'hr_attendance_regularization',
          periodKey: String(year),
          nextValue: 2,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [
            documentCounters.companyId,
            documentCounters.documentType,
            documentCounters.periodKey,
          ],
          set: {
            nextValue: sql`${documentCounters.nextValue} + 1`,
            updatedAt: now,
          },
        })
        .returning({
          allocated: sql<number>`${documentCounters.nextValue} - 1`,
        });

      const seq = Number(counter?.allocated ?? 1);
      return `ATREG-${year}-${String(seq).padStart(5, '0')}`;
    },

    /**
     * Resolves eligible active approver user IDs strictly by permission grants + reporting-manager link
     * (never by role code strings):
     * 1) Active non-on-leave direct reporting manager (or covering employee) holding approve/manage/admin permission
     * 2) Fallback: active non-on-leave company-scoped holders of hr.attendance.manage or system.access.all.
     */
    async listEligibleAttendanceApproverUserIds(
      companyId: string,
      reportingManagerEmployeeId: string | null,
      excludeUserIds: readonly string[],
    ): Promise<string[]> {
      const now = new Date();
      const todayIst = getIstCalendarParts(now).dateString;
      const excluded = new Set(excludeUserIds);

      const [activeUsersRows, rolePermRows, scopedRows] = await Promise.all([
        executor
          .select({
            id: users.id,
            isOnLeave: users.isOnLeave,
            leaveStartDate: users.leaveStartDate,
            leaveEndDate: users.leaveEndDate,
            coveringEmployeeId: users.coveringEmployeeId,
          })
          .from(users)
          .where(
            and(
              eq(users.companyId, companyId),
              eq(users.status, 'active'),
              isNull(users.disabledAt),
            ),
          ),
        executor
          .select({
            userId: userRoleAssignments.userId,
            branchId: userRoleAssignments.branchId,
            permissionCode: rolePermissions.permissionCode,
          })
          .from(userRoleAssignments)
          .innerJoin(roles, eq(roles.id, userRoleAssignments.roleId))
          .innerJoin(rolePermissions, eq(rolePermissions.roleId, roles.id))
          .where(
            and(
              eq(userRoleAssignments.companyId, companyId),
              eq(roles.companyId, companyId),
              eq(roles.isActive, true),
              inArray(rolePermissions.permissionCode, [
                'hr.attendance.approve',
                'hr.attendance.manage',
                'system.access.all',
              ]),
              or(isNull(userRoleAssignments.validFrom), lte(userRoleAssignments.validFrom, now)),
              or(isNull(userRoleAssignments.validUntil), gt(userRoleAssignments.validUntil, now)),
            ),
          ),
        executor
          .select({
            userId: scopedGrants.userId,
            scopeKind: scopedGrants.scopeKind,
            permissionCode: scopedGrants.permissionCode,
          })
          .from(scopedGrants)
          .where(
            and(
              eq(scopedGrants.companyId, companyId),
              inArray(scopedGrants.permissionCode, [
                'hr.attendance.approve',
                'hr.attendance.manage',
                'system.access.all',
              ]),
              or(isNull(scopedGrants.validFrom), lte(scopedGrants.validFrom, now)),
              or(isNull(scopedGrants.validUntil), gt(scopedGrants.validUntil, now)),
            ),
          ),
      ]);

      const onLeaveTodayIds = await getEffectiveLeaveUserIdSetOnDate(
        executor,
        companyId,
        activeUsersRows.map((u) => ({
          id: u.id,
          isOnLeave: u.isOnLeave,
          leaveStartDate: u.leaveStartDate,
          leaveEndDate: u.leaveEndDate,
        })),
        todayIst,
      );

      const activeUserMap = new Map(
        activeUsersRows.map((u) => [
          u.id,
          {
            ...u,
            onLeaveToday: onLeaveTodayIds.has(u.id),
          },
        ]),
      );

      const userAnyApprove = new Set<string>();
      const userCompanyManage = new Set<string>();

      for (const rp of rolePermRows) {
        if (rp.permissionCode === 'system.access.all' || rp.permissionCode === 'hr.attendance.manage') {
          userAnyApprove.add(rp.userId);
          if (rp.branchId === null) userCompanyManage.add(rp.userId);
        } else if (rp.permissionCode === 'hr.attendance.approve') {
          userAnyApprove.add(rp.userId);
        }
      }
      for (const sg of scopedRows) {
        if (sg.permissionCode === 'system.access.all' || sg.permissionCode === 'hr.attendance.manage') {
          userAnyApprove.add(sg.userId);
          if (sg.scopeKind === 'company') userCompanyManage.add(sg.userId);
        } else if (sg.permissionCode === 'hr.attendance.approve') {
          userAnyApprove.add(sg.userId);
        }
      }

      const isEligible = (uid: string, requireCompanyManage: boolean) => {
        if (excluded.has(uid)) return false;
        const info = activeUserMap.get(uid);
        if (!info || info.onLeaveToday) return false;
        return requireCompanyManage ? userCompanyManage.has(uid) : userAnyApprove.has(uid);
      };

      if (reportingManagerEmployeeId) {
        const [mgrRow] = await executor
          .select({ userId: hrEmployees.userId })
          .from(hrEmployees)
          .where(
            and(
              eq(hrEmployees.companyId, companyId),
              eq(hrEmployees.id, reportingManagerEmployeeId),
            ),
          )
          .limit(1);

        if (mgrRow?.userId) {
          if (isEligible(mgrRow.userId, false)) {
            return [mgrRow.userId];
          }
          const mgrUser = activeUserMap.get(mgrRow.userId);
          if (mgrUser?.onLeaveToday && mgrUser.coveringEmployeeId && isEligible(mgrUser.coveringEmployeeId, false)) {
            return [mgrUser.coveringEmployeeId];
          }
        }
      }

      const fallbackIds: string[] = [];
      for (const u of activeUsersRows) {
        if (isEligible(u.id, true)) {
          fallbackIds.push(u.id);
        }
      }
      return fallbackIds.sort();
    },

    async insertRegularization(values: typeof hrAttendanceRegularizations.$inferInsert) {
      const [row] = await executor
        .insert(hrAttendanceRegularizations)
        .values(values)
        .returning();
      return row!;
    },

    async findRegularizationById(companyId: string, id: string) {
      const requesterUsers = alias(users, 'reg_requester');
      const deciderUsers = alias(users, 'reg_decider');
      const [row] = await executor
        .select({
          reg: hrAttendanceRegularizations,
          employeeCode: hrEmployees.employeeCode,
          employeeName: hrEmployees.fullName,
          employeeUserId: hrEmployees.userId,
          reportingManagerEmployeeId: hrEmployees.reportingManagerEmployeeId,
          requestedByName: requesterUsers.name,
          decidedByName: deciderUsers.name,
        })
        .from(hrAttendanceRegularizations)
        .innerJoin(hrEmployees, eq(hrEmployees.id, hrAttendanceRegularizations.employeeId))
        .leftJoin(requesterUsers, eq(requesterUsers.id, hrAttendanceRegularizations.requestedByUserId))
        .leftJoin(deciderUsers, eq(deciderUsers.id, hrAttendanceRegularizations.decidedByUserId))
        .where(
          and(
            eq(hrAttendanceRegularizations.companyId, companyId),
            eq(hrAttendanceRegularizations.id, id),
          ),
        )
        .limit(1);
      return row ?? null;
    },

    async listRegularizations(
      companyId: string,
      filters: {
        status?: string;
        employeeId?: string;
        reportingManagerEmployeeId?: string;
        fromDate?: string;
        toDate?: string;
        limit: number;
        offset: number;
      },
    ) {
      const requesterUsers = alias(users, 'reg_requester');
      const deciderUsers = alias(users, 'reg_decider');
      const conditions = [eq(hrAttendanceRegularizations.companyId, companyId)];

      if (filters.status && filters.status !== 'all') {
        conditions.push(eq(hrAttendanceRegularizations.status, filters.status));
      }
      if (filters.employeeId) {
        conditions.push(eq(hrAttendanceRegularizations.employeeId, filters.employeeId));
      }
      if (filters.reportingManagerEmployeeId) {
        conditions.push(
          eq(hrEmployees.reportingManagerEmployeeId, filters.reportingManagerEmployeeId),
        );
      }
      if (filters.fromDate) {
        conditions.push(gte(hrAttendanceRegularizations.attendanceDate, filters.fromDate));
      }
      if (filters.toDate) {
        conditions.push(lte(hrAttendanceRegularizations.attendanceDate, filters.toDate));
      }

      const whereExpr = and(...conditions);
      const [items, [countRow]] = await Promise.all([
        executor
          .select({
            reg: hrAttendanceRegularizations,
            employeeCode: hrEmployees.employeeCode,
            employeeName: hrEmployees.fullName,
            employeeUserId: hrEmployees.userId,
            reportingManagerEmployeeId: hrEmployees.reportingManagerEmployeeId,
            requestedByName: requesterUsers.name,
            decidedByName: deciderUsers.name,
          })
          .from(hrAttendanceRegularizations)
          .innerJoin(hrEmployees, eq(hrEmployees.id, hrAttendanceRegularizations.employeeId))
          .leftJoin(
            requesterUsers,
            eq(requesterUsers.id, hrAttendanceRegularizations.requestedByUserId),
          )
          .leftJoin(deciderUsers, eq(deciderUsers.id, hrAttendanceRegularizations.decidedByUserId))
          .where(whereExpr)
          .orderBy(desc(hrAttendanceRegularizations.createdAt))
          .limit(filters.limit)
          .offset(filters.offset),
        executor
          .select({ total: sql<number>`count(*)::int` })
          .from(hrAttendanceRegularizations)
          .innerJoin(hrEmployees, eq(hrEmployees.id, hrAttendanceRegularizations.employeeId))
          .where(whereExpr),
      ]);

      return { items, total: Number(countRow?.total ?? 0) };
    },

    async updateRegularizationStatus(params: {
      companyId: string;
      id: string;
      expectedVersion: number;
      status: 'approved' | 'rejected' | 'cancelled';
      decidedByUserId: string | null;
      decisionReason: string | null;
      decidedAt: Date | null;
    }) {
      const [updated] = await executor
        .update(hrAttendanceRegularizations)
        .set({
          status: params.status,
          decidedByUserId: params.decidedByUserId,
          decisionReason: params.decisionReason,
          decidedAt: params.decidedAt,
          updatedAt: new Date(),
          rowVersion: sql`${hrAttendanceRegularizations.rowVersion} + 1`,
        })
        .where(
          and(
            eq(hrAttendanceRegularizations.companyId, params.companyId),
            eq(hrAttendanceRegularizations.id, params.id),
            eq(hrAttendanceRegularizations.status, 'pending'),
            eq(hrAttendanceRegularizations.rowVersion, params.expectedVersion),
          ),
        )
        .returning();
      return updated ?? null;
    },

    async clearDailyOverrideAndSetApprovedReg(params: {
      companyId: string;
      employeeId: string;
      attendanceDate: string;
      status: HrDailyAttendanceStatus;
      regularizationId: string;
    }) {
      const now = new Date();
      await executor
        .update(hrDailyAttendance)
        .set({
          status: params.status,
          approvedRegularizationId: params.regularizationId,
          isManualOverride: false,
          overrideReason: null,
          overriddenByUserId: null,
          overriddenAt: null,
          updatedAt: now,
          rowVersion: sql`${hrDailyAttendance.rowVersion} + 1`,
        })
        .where(
          and(
            eq(hrDailyAttendance.companyId, params.companyId),
            eq(hrDailyAttendance.employeeId, params.employeeId),
            eq(hrDailyAttendance.attendanceDate, params.attendanceDate),
          ),
        );
    },

    async insertNotificationsIgnoreConflict(
      rows: Array<typeof notifications.$inferInsert>,
    ) {
      if (rows.length === 0) return;
      await executor.insert(notifications).values(rows).onConflictDoNothing();
    },
  };
}
