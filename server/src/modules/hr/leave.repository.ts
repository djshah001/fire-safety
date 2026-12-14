import { and, asc, desc, eq, gt, gte, ilike, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import { db, type Database, type DatabaseExecutor } from '../../infrastructure/database/db.js';
import {
  branches,
  documentCounters,
  hrDepartments,
  hrEmployeeLeaveBalances,
  hrEmployees,
  hrLeaveBalanceLedger,
  hrLeaveRequestDays,
  hrLeaveRequests,
  hrLeaveTypes,
  rolePermissions,
  roles,
  scopedGrants,
  userRoleAssignments,
  users,
} from '../../infrastructure/database/schema/index.js';
import type {
  HrLeaveLedgerEntryType,
  HrLeaveRequestStatus,
  HrLeaveSession,
} from '../../infrastructure/database/schema/hr.js';
import { getIstCalendarParts } from './attendance.calculator.js';
import { getEffectiveLeaveUserIdSetOnDate } from './effectiveLeave.js';

export type LeaveTransaction = Parameters<Parameters<Database['transaction']>[0]>[0];

export function createLeaveRepository(executor: DatabaseExecutor = db) {
  return {
    // ---- Leave Types (Policies) ----
    async listLeaveTypes(companyId: string, includeInactive = false) {
      return executor
        .select()
        .from(hrLeaveTypes)
        .where(
          includeInactive
            ? eq(hrLeaveTypes.companyId, companyId)
            : and(eq(hrLeaveTypes.companyId, companyId), eq(hrLeaveTypes.isActive, true)),
        )
        .orderBy(asc(hrLeaveTypes.code));
    },

    async findLeaveTypeById(companyId: string, leaveTypeId: string) {
      const [row] = await executor
        .select()
        .from(hrLeaveTypes)
        .where(and(eq(hrLeaveTypes.companyId, companyId), eq(hrLeaveTypes.id, leaveTypeId)))
        .limit(1);
      return row ?? null;
    },

    async findLeaveTypeByCode(companyId: string, code: string, excludeId?: string) {
      const rows = await executor
        .select()
        .from(hrLeaveTypes)
        .where(and(eq(hrLeaveTypes.companyId, companyId), eq(hrLeaveTypes.code, code.toUpperCase())))
        .limit(2);
      return rows.find((r) => r.id !== excludeId) ?? null;
    },

    async insertLeaveType(values: typeof hrLeaveTypes.$inferInsert) {
      const [row] = await executor.insert(hrLeaveTypes).values(values).returning();
      return row!;
    },

    async updateLeaveType(
      companyId: string,
      id: string,
      expectedVersion: number,
      patch: Partial<typeof hrLeaveTypes.$inferInsert>,
    ) {
      const [row] = await executor
        .update(hrLeaveTypes)
        .set({
          ...patch,
          rowVersion: sql`${hrLeaveTypes.rowVersion} + 1`,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(hrLeaveTypes.companyId, companyId),
            eq(hrLeaveTypes.id, id),
            eq(hrLeaveTypes.rowVersion, expectedVersion),
          ),
        )
        .returning();
      return row ?? null;
    },

    async countPendingRequestsForLeaveType(companyId: string, leaveTypeId: string): Promise<number> {
      const [row] = await executor
        .select({ total: sql<number>`count(*)::int` })
        .from(hrLeaveRequests)
        .where(
          and(
            eq(hrLeaveRequests.companyId, companyId),
            eq(hrLeaveRequests.leaveTypeId, leaveTypeId),
            eq(hrLeaveRequests.status, 'pending'),
          ),
        );
      return Number(row?.total ?? 0);
    },

    // ---- Employees Lookups ----
    async findEmployeeByUserId(companyId: string, userId: string) {
      const [row] = await executor
        .select()
        .from(hrEmployees)
        .where(and(eq(hrEmployees.companyId, companyId), eq(hrEmployees.userId, userId)))
        .limit(1);
      return row ?? null;
    },

    async findEmployeeById(companyId: string, employeeId: string) {
      const [row] = await executor
        .select()
        .from(hrEmployees)
        .where(and(eq(hrEmployees.companyId, companyId), eq(hrEmployees.id, employeeId)))
        .limit(1);
      return row ?? null;
    },

    async listActiveEmployeesForQuota(companyId: string) {
      return executor
        .select({
          id: hrEmployees.id,
          employeeCode: hrEmployees.employeeCode,
          fullName: hrEmployees.fullName,
          joiningDate: hrEmployees.joiningDate,
          employmentStatus: hrEmployees.employmentStatus,
        })
        .from(hrEmployees)
        .where(
          and(
            eq(hrEmployees.companyId, companyId),
            sql`${hrEmployees.employmentStatus} <> 'exited'`,
          ),
        )
        .orderBy(asc(hrEmployees.id));
    },

    async findCompanyUser(companyId: string, userId: string) {
      const [row] = await executor
        .select({
          id: users.id,
          name: users.name,
          email: users.email,
          status: users.status,
          disabledAt: users.disabledAt,
          isOnLeave: users.isOnLeave,
          leaveStartDate: users.leaveStartDate,
          leaveEndDate: users.leaveEndDate,
        })
        .from(users)
        .where(and(eq(users.companyId, companyId), eq(users.id, userId)))
        .limit(1);
      return row ?? null;
    },

    // ---- Balances & Sorted FOR UPDATE Locking ----
    async findBalance(
      companyId: string,
      employeeId: string,
      leaveTypeId: string,
      leaveYear: number,
    ) {
      const [row] = await executor
        .select()
        .from(hrEmployeeLeaveBalances)
        .where(
          and(
            eq(hrEmployeeLeaveBalances.companyId, companyId),
            eq(hrEmployeeLeaveBalances.employeeId, employeeId),
            eq(hrEmployeeLeaveBalances.leaveTypeId, leaveTypeId),
            eq(hrEmployeeLeaveBalances.leaveYear, leaveYear),
          ),
        )
        .limit(1);
      return row ?? null;
    },

    async findAndLockBalance(
      tx: LeaveTransaction,
      companyId: string,
      employeeId: string,
      leaveTypeId: string,
      leaveYear: number,
    ) {
      const [row] = await tx
        .select()
        .from(hrEmployeeLeaveBalances)
        .where(
          and(
            eq(hrEmployeeLeaveBalances.companyId, companyId),
            eq(hrEmployeeLeaveBalances.employeeId, employeeId),
            eq(hrEmployeeLeaveBalances.leaveTypeId, leaveTypeId),
            eq(hrEmployeeLeaveBalances.leaveYear, leaveYear),
          ),
        )
        .for('update')
        .limit(1);
      return row ?? null;
    },

    async listAndLockBalancesByYearSorted(
      tx: LeaveTransaction,
      companyId: string,
      leaveYears: readonly number[],
    ) {
      const uniqueYears = Array.from(new Set(leaveYears)).sort((a, b) => a - b);
      if (uniqueYears.length === 0) return [];
      return tx
        .select()
        .from(hrEmployeeLeaveBalances)
        .where(
          and(
            eq(hrEmployeeLeaveBalances.companyId, companyId),
            inArray(hrEmployeeLeaveBalances.leaveYear, uniqueYears),
          ),
        )
        .orderBy(
          asc(hrEmployeeLeaveBalances.employeeId),
          asc(hrEmployeeLeaveBalances.leaveTypeId),
          asc(hrEmployeeLeaveBalances.leaveYear),
        )
        .for('update');
    },

    async ensureBalanceRow(
      tx: LeaveTransaction,
      params: {
        companyId: string;
        employeeId: string;
        leaveTypeId: string;
        leaveYear: number;
      },
    ) {
      await tx
        .insert(hrEmployeeLeaveBalances)
        .values({
          companyId: params.companyId,
          employeeId: params.employeeId,
          leaveTypeId: params.leaveTypeId,
          leaveYear: params.leaveYear,
        })
        .onConflictDoNothing();

      return this.findAndLockBalance(
        tx,
        params.companyId,
        params.employeeId,
        params.leaveTypeId,
        params.leaveYear,
      );
    },

    async updateBalanceNumbers(
      tx: LeaveTransaction,
      companyId: string,
      balanceId: string,
      patch: Partial<{
        openingDays: string;
        accruedDays: string;
        carryForwardDays: string;
        adjustedDays: string;
        usedDays: string;
        pendingDays: string;
      }>,
    ) {
      const [row] = await tx
        .update(hrEmployeeLeaveBalances)
        .set({
          ...patch,
          rowVersion: sql`${hrEmployeeLeaveBalances.rowVersion} + 1`,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(hrEmployeeLeaveBalances.companyId, companyId),
            eq(hrEmployeeLeaveBalances.id, balanceId),
          ),
        )
        .returning();
      return row!;
    },

    async findBalanceById(companyId: string, balanceId: string) {
      const [row] = await executor
        .select()
        .from(hrEmployeeLeaveBalances)
        .where(
          and(
            eq(hrEmployeeLeaveBalances.companyId, companyId),
            eq(hrEmployeeLeaveBalances.id, balanceId),
          ),
        )
        .limit(1);
      return row ?? null;
    },

    async listBalancesWithDetails(params: {
      companyId: string;
      year: number;
      employeeId?: string;
      managerEmployeeId?: string;
      departmentId?: string;
      branchId?: string;
      search?: string;
    }) {
      const conditions = [
        eq(hrEmployeeLeaveBalances.companyId, params.companyId),
        eq(hrEmployeeLeaveBalances.leaveYear, params.year),
        eq(hrEmployees.companyId, params.companyId),
      ];
      if (params.employeeId) {
        conditions.push(eq(hrEmployeeLeaveBalances.employeeId, params.employeeId));
      }
      if (params.managerEmployeeId) {
        conditions.push(eq(hrEmployees.reportingManagerEmployeeId, params.managerEmployeeId));
      }
      if (params.departmentId) {
        conditions.push(eq(hrEmployees.departmentId, params.departmentId));
      }
      if (params.branchId) {
        conditions.push(eq(hrEmployees.branchId, params.branchId));
      }
      if (params.search && params.search.trim()) {
        const pattern = `%${params.search.trim()}%`;
        conditions.push(
          or(
            ilike(hrEmployees.employeeCode, pattern),
            ilike(hrEmployees.fullName, pattern),
          )!,
        );
      }

      return executor
        .select({
          balance: hrEmployeeLeaveBalances,
          employeeCode: hrEmployees.employeeCode,
          employeeName: hrEmployees.fullName,
          employeeUserId: hrEmployees.userId,
          departmentName: hrDepartments.name,
          branchName: branches.name,
          leaveTypeCode: hrLeaveTypes.code,
          leaveTypeName: hrLeaveTypes.name,
          isPaid: hrLeaveTypes.isPaid,
          allowHalfDay: hrLeaveTypes.allowHalfDay,
          allowNegativeBalance: hrLeaveTypes.allowNegativeBalance,
          includeSandwichedOffDays: hrLeaveTypes.includeSandwichedOffDays,
        })
        .from(hrEmployeeLeaveBalances)
        .innerJoin(hrEmployees, eq(hrEmployees.id, hrEmployeeLeaveBalances.employeeId))
        .innerJoin(hrLeaveTypes, eq(hrLeaveTypes.id, hrEmployeeLeaveBalances.leaveTypeId))
        .leftJoin(hrDepartments, eq(hrDepartments.id, hrEmployees.departmentId))
        .leftJoin(branches, eq(branches.id, hrEmployees.branchId))
        .where(and(...conditions))
        .orderBy(asc(hrEmployees.employeeCode), asc(hrLeaveTypes.code));
    },

    // ---- Ledger ----
    async insertLedgerEntry(
      tx: LeaveTransaction,
      entry: {
        companyId: string;
        balanceId: string;
        employeeId: string;
        leaveTypeId: string;
        leaveYear: number;
        entryType: HrLeaveLedgerEntryType;
        daysDelta: string;
        balanceAfter: string;
        leaveRequestId?: string | null;
        dedupKey?: string | null;
        reason: string;
        createdByUserId: string;
      },
    ): Promise<boolean> {
      const inserted = await tx
        .insert(hrLeaveBalanceLedger)
        .values({
          companyId: entry.companyId,
          balanceId: entry.balanceId,
          employeeId: entry.employeeId,
          leaveTypeId: entry.leaveTypeId,
          leaveYear: entry.leaveYear,
          entryType: entry.entryType,
          daysDelta: entry.daysDelta,
          balanceAfter: entry.balanceAfter,
          leaveRequestId: entry.leaveRequestId ?? null,
          dedupKey: entry.dedupKey ?? null,
          reason: entry.reason,
          createdByUserId: entry.createdByUserId,
        })
        .onConflictDoNothing()
        .returning({ id: hrLeaveBalanceLedger.id });
      return inserted.length > 0;
    },

    async findLedgerDedupKeys(companyId: string, dedupKeys: readonly string[]): Promise<Set<string>> {
      if (dedupKeys.length === 0) return new Set();
      const rows = await executor
        .select({ dedupKey: hrLeaveBalanceLedger.dedupKey })
        .from(hrLeaveBalanceLedger)
        .where(
          and(
            eq(hrLeaveBalanceLedger.companyId, companyId),
            inArray(hrLeaveBalanceLedger.dedupKey, [...dedupKeys]),
          ),
        );
      return new Set(rows.map((r) => r.dedupKey).filter((k): k is string => Boolean(k)));
    },

    async listLedgerForBalance(companyId: string, balanceId: string) {
      return executor
        .select({
          entry: hrLeaveBalanceLedger,
          createdByName: users.name,
        })
        .from(hrLeaveBalanceLedger)
        .leftJoin(users, eq(users.id, hrLeaveBalanceLedger.createdByUserId))
        .where(
          and(
            eq(hrLeaveBalanceLedger.companyId, companyId),
            eq(hrLeaveBalanceLedger.balanceId, balanceId),
          ),
        )
        .orderBy(desc(hrLeaveBalanceLedger.createdAt), desc(hrLeaveBalanceLedger.id));
    },

    // ---- Requests & Days ----
    async nextLeaveRequestNumber(companyId: string, year: number): Promise<string> {
      const now = new Date();
      const [counter] = await executor
        .insert(documentCounters)
        .values({
          companyId,
          documentType: 'hr_leave_request',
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
      return `LRQ-${year}-${String(seq).padStart(5, '0')}`;
    },

    async listPendingLeaveRequestNumbersForYear(
      companyId: string,
      leaveYear: number,
      limit = 20,
    ): Promise<{ totalPendingCount: number; pendingRequestNumbers: string[] }> {
      const cond = and(
        eq(hrLeaveRequests.companyId, companyId),
        eq(hrLeaveRequests.leaveYear, leaveYear),
        eq(hrLeaveRequests.status, 'pending'),
      );
      const [[countRow], topRows] = await Promise.all([
        executor.select({ total: sql<number>`count(*)::int` }).from(hrLeaveRequests).where(cond),
        executor
          .select({ requestNumber: hrLeaveRequests.requestNumber })
          .from(hrLeaveRequests)
          .where(cond)
          .orderBy(asc(hrLeaveRequests.requestNumber))
          .limit(limit),
      ]);
      return {
        totalPendingCount: Number(countRow?.total ?? 0),
        pendingRequestNumbers: topRows.map((r) => r.requestNumber),
      };
    },

    async listPendingLeaveRequestNumbersForPeriod(
      companyId: string,
      fromDate: string,
      toDate: string,
      limit = 20,
    ): Promise<{ totalPendingCount: number; pendingRequestNumbers: string[] }> {
      const cond = and(
        eq(hrLeaveRequests.companyId, companyId),
        eq(hrLeaveRequests.status, 'pending'),
        lte(hrLeaveRequests.startDate, toDate),
        gte(hrLeaveRequests.endDate, fromDate),
      );
      const [[countRow], topRows] = await Promise.all([
        executor.select({ total: sql<number>`count(*)::int` }).from(hrLeaveRequests).where(cond),
        executor
          .select({ requestNumber: hrLeaveRequests.requestNumber })
          .from(hrLeaveRequests)
          .where(cond)
          .orderBy(asc(hrLeaveRequests.requestNumber))
          .limit(limit),
      ]);
      return {
        totalPendingCount: Number(countRow?.total ?? 0),
        pendingRequestNumbers: topRows.map((r) => r.requestNumber),
      };
    },

    async findLeaveRequestById(companyId: string, requestId: string) {
      const [row] = await executor
        .select()
        .from(hrLeaveRequests)
        .where(and(eq(hrLeaveRequests.companyId, companyId), eq(hrLeaveRequests.id, requestId)))
        .limit(1);
      return row ?? null;
    },

    async findAndLockLeaveRequest(tx: LeaveTransaction, companyId: string, requestId: string) {
      const [row] = await tx
        .select()
        .from(hrLeaveRequests)
        .where(and(eq(hrLeaveRequests.companyId, companyId), eq(hrLeaveRequests.id, requestId)))
        .for('update')
        .limit(1);
      return row ?? null;
    },

    async listActiveLeaveDaysForEmployeeInDates(
      companyId: string,
      employeeId: string,
      dates: readonly string[],
    ) {
      if (dates.length === 0) return [];
      return executor
        .select({
          day: hrLeaveRequestDays,
          requestNumber: hrLeaveRequests.requestNumber,
          requestStatus: hrLeaveRequests.status,
        })
        .from(hrLeaveRequestDays)
        .innerJoin(hrLeaveRequests, eq(hrLeaveRequests.id, hrLeaveRequestDays.leaveRequestId))
        .where(
          and(
            eq(hrLeaveRequestDays.companyId, companyId),
            eq(hrLeaveRequestDays.employeeId, employeeId),
            eq(hrLeaveRequestDays.isActive, true),
            inArray(hrLeaveRequestDays.leaveDate, [...dates]),
          ),
        );
    },

    async listLeaveDaysByRequestId(companyId: string, requestId: string) {
      return executor
        .select()
        .from(hrLeaveRequestDays)
        .where(
          and(
            eq(hrLeaveRequestDays.companyId, companyId),
            eq(hrLeaveRequestDays.leaveRequestId, requestId),
          ),
        )
        .orderBy(asc(hrLeaveRequestDays.leaveDate));
    },

    async listEmployeeApprovedLeaveDatesInRange(
      companyId: string,
      employeeIds: readonly string[],
      fromDate: string,
      toDate: string,
    ) {
      if (employeeIds.length === 0) return [];
      return executor
        .select({
          employeeId: hrLeaveRequestDays.employeeId,
          leaveDate: hrLeaveRequestDays.leaveDate,
          session: hrLeaveRequestDays.session,
          dayFraction: hrLeaveRequestDays.dayFraction,
          isPaid: hrLeaveRequestDays.isPaid,
          isSandwiched: hrLeaveRequestDays.isSandwiched,
          leaveTypeCode: hrLeaveTypes.code,
          leaveTypeName: hrLeaveTypes.name,
          requestNumber: hrLeaveRequests.requestNumber,
        })
        .from(hrLeaveRequestDays)
        .innerJoin(hrLeaveRequests, eq(hrLeaveRequests.id, hrLeaveRequestDays.leaveRequestId))
        .innerJoin(hrLeaveTypes, eq(hrLeaveTypes.id, hrLeaveRequestDays.leaveTypeId))
        .where(
          and(
            eq(hrLeaveRequestDays.companyId, companyId),
            inArray(hrLeaveRequestDays.employeeId, [...employeeIds]),
            eq(hrLeaveRequestDays.isActive, true),
            eq(hrLeaveRequests.status, 'approved'),
            gte(hrLeaveRequestDays.leaveDate, fromDate),
            lte(hrLeaveRequestDays.leaveDate, toDate),
          ),
        )
        .orderBy(asc(hrLeaveRequestDays.leaveDate));
    },

    async insertLeaveRequest(tx: LeaveTransaction, values: typeof hrLeaveRequests.$inferInsert) {
      const [row] = await tx.insert(hrLeaveRequests).values(values).returning();
      return row!;
    },

    async insertLeaveRequestDays(
      tx: LeaveTransaction,
      rows: ReadonlyArray<typeof hrLeaveRequestDays.$inferInsert>,
    ) {
      if (rows.length === 0) return;
      await tx.insert(hrLeaveRequestDays).values([...rows]);
    },

    async deactivateLeaveRequestDays(tx: LeaveTransaction, companyId: string, requestId: string) {
      await tx
        .update(hrLeaveRequestDays)
        .set({ isActive: false })
        .where(
          and(
            eq(hrLeaveRequestDays.companyId, companyId),
            eq(hrLeaveRequestDays.leaveRequestId, requestId),
          ),
        );
    },

    async updateLeaveRequest(
      tx: LeaveTransaction,
      companyId: string,
      requestId: string,
      expectedVersion: number,
      patch: Partial<typeof hrLeaveRequests.$inferInsert>,
    ) {
      const [row] = await tx
        .update(hrLeaveRequests)
        .set({
          ...patch,
          rowVersion: sql`${hrLeaveRequests.rowVersion} + 1`,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(hrLeaveRequests.companyId, companyId),
            eq(hrLeaveRequests.id, requestId),
            eq(hrLeaveRequests.rowVersion, expectedVersion),
          ),
        )
        .returning();
      return row ?? null;
    },

    async listLeaveRequests(params: {
      companyId: string;
      status: HrLeaveRequestStatus | 'all';
      employeeId?: string;
      managerEmployeeId?: string;
      year?: number;
      limit: number;
      offset: number;
    }) {
      const requesterAlias = sql`${users} req_user`;
      const deciderAlias = sql`${users} dec_user`;
      const revokerAlias = sql`${users} rev_user`;
      const coveringAlias = sql`${users} cov_user`;

      const conditions = [eq(hrLeaveRequests.companyId, params.companyId)];
      if (params.status !== 'all') {
        conditions.push(eq(hrLeaveRequests.status, params.status));
      }
      if (params.employeeId) {
        conditions.push(eq(hrLeaveRequests.employeeId, params.employeeId));
      }
      if (params.managerEmployeeId) {
        conditions.push(eq(hrEmployees.reportingManagerEmployeeId, params.managerEmployeeId));
      }
      if (params.year) {
        conditions.push(eq(hrLeaveRequests.leaveYear, params.year));
      }

      const [items, [countRow]] = await Promise.all([
        executor
          .select({
            request: hrLeaveRequests,
            employeeCode: hrEmployees.employeeCode,
            employeeName: hrEmployees.fullName,
            employeeUserId: hrEmployees.userId,
            reportingManagerEmployeeId: hrEmployees.reportingManagerEmployeeId,
            departmentName: hrDepartments.name,
            leaveTypeCode: hrLeaveTypes.code,
            leaveTypeName: hrLeaveTypes.name,
            isPaid: hrLeaveTypes.isPaid,
            requiresDocumentAfterDays: hrLeaveTypes.requiresDocumentAfterDays,
            requestedByName: sql<string | null>`req_user.name`,
            decidedByName: sql<string | null>`dec_user.name`,
            revokedByName: sql<string | null>`rev_user.name`,
            coveringUserName: sql<string | null>`cov_user.name`,
          })
          .from(hrLeaveRequests)
          .innerJoin(hrEmployees, eq(hrEmployees.id, hrLeaveRequests.employeeId))
          .innerJoin(hrLeaveTypes, eq(hrLeaveTypes.id, hrLeaveRequests.leaveTypeId))
          .leftJoin(hrDepartments, eq(hrDepartments.id, hrEmployees.departmentId))
          .leftJoin(requesterAlias, sql`req_user.id = ${hrLeaveRequests.requestedByUserId}`)
          .leftJoin(deciderAlias, sql`dec_user.id = ${hrLeaveRequests.decidedByUserId}`)
          .leftJoin(revokerAlias, sql`rev_user.id = ${hrLeaveRequests.revokedByUserId}`)
          .leftJoin(coveringAlias, sql`cov_user.id = ${hrLeaveRequests.coveringUserId}`)
          .where(and(...conditions))
          .orderBy(desc(hrLeaveRequests.createdAt), desc(hrLeaveRequests.id))
          .limit(params.limit)
          .offset(params.offset),
        executor
          .select({ total: sql<number>`count(*)::int` })
          .from(hrLeaveRequests)
          .innerJoin(hrEmployees, eq(hrEmployees.id, hrLeaveRequests.employeeId))
          .where(and(...conditions)),
      ]);

      return { items, total: Number(countRow?.total ?? 0) };
    },

    async listCalendarEntries(params: {
      companyId: string;
      fromDate: string;
      toDate: string;
      branchId?: string;
      departmentId?: string;
      managerEmployeeId?: string;
    }) {
      const conditions = [
        eq(hrLeaveRequestDays.companyId, params.companyId),
        eq(hrLeaveRequestDays.isActive, true),
        inArray(hrLeaveRequests.status, ['approved', 'pending']),
        gte(hrLeaveRequestDays.leaveDate, params.fromDate),
        lte(hrLeaveRequestDays.leaveDate, params.toDate),
      ];
      if (params.branchId) {
        conditions.push(eq(hrEmployees.branchId, params.branchId));
      }
      if (params.departmentId) {
        conditions.push(eq(hrEmployees.departmentId, params.departmentId));
      }
      if (params.managerEmployeeId) {
        conditions.push(eq(hrEmployees.reportingManagerEmployeeId, params.managerEmployeeId));
      }

      return executor
        .select({
          employeeId: hrEmployees.id,
          employeeCode: hrEmployees.employeeCode,
          employeeName: hrEmployees.fullName,
          departmentName: hrDepartments.name,
          branchName: branches.name,
          leaveDate: hrLeaveRequestDays.leaveDate,
          session: hrLeaveRequestDays.session,
          dayFraction: hrLeaveRequestDays.dayFraction,
          status: hrLeaveRequests.status,
          leaveTypeCode: hrLeaveTypes.code,
          leaveTypeName: hrLeaveTypes.name,
        })
        .from(hrLeaveRequestDays)
        .innerJoin(hrLeaveRequests, eq(hrLeaveRequests.id, hrLeaveRequestDays.leaveRequestId))
        .innerJoin(hrEmployees, eq(hrEmployees.id, hrLeaveRequestDays.employeeId))
        .innerJoin(hrLeaveTypes, eq(hrLeaveTypes.id, hrLeaveRequestDays.leaveTypeId))
        .leftJoin(hrDepartments, eq(hrDepartments.id, hrEmployees.departmentId))
        .leftJoin(branches, eq(branches.id, hrEmployees.branchId))
        .where(and(...conditions))
        .orderBy(asc(hrLeaveRequestDays.leaveDate), asc(hrEmployees.employeeCode));
    },

    async listEmployeeRequestsForExitCheck(companyId: string, employeeId: string) {
      return executor
        .select()
        .from(hrLeaveRequests)
        .where(
          and(
            eq(hrLeaveRequests.companyId, companyId),
            eq(hrLeaveRequests.employeeId, employeeId),
            inArray(hrLeaveRequests.status, ['pending', 'approved']),
          ),
        )
        .orderBy(asc(hrLeaveRequests.id));
    },

    /**
     * Resolves eligible active approver user IDs strictly by effective permissions
     * (including `system.access.all`), reporting-manager link, and effective leave status
     * on today's IST date. Never queries hardcoded role codes.
     */
    async listEligibleLeaveApproverUserIds(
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
                'hr.leave.approve',
                'hr.leave.manage',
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
                'hr.leave.approve',
                'hr.leave.manage',
                'system.access.all',
              ]),
              or(isNull(scopedGrants.validFrom), lte(scopedGrants.validFrom, now)),
              or(isNull(scopedGrants.validUntil), gt(scopedGrants.validUntil, now)),
            ),
          ),
      ]);

      const onLeaveUserIds = await getEffectiveLeaveUserIdSetOnDate(
        executor,
        companyId,
        activeUsersRows,
        todayIst,
      );

      const activeUserMap = new Map(
        activeUsersRows.map((u) => [
          u.id,
          {
            ...u,
            onLeaveToday: onLeaveUserIds.has(u.id),
          },
        ]),
      );

      const hasCompanyApprove = new Set<string>();
      const hasCompanyManage = new Set<string>();
      const hasAdminAll = new Set<string>();

      for (const r of rolePermRows) {
        if (r.branchId !== null) continue;
        if (r.permissionCode === 'system.access.all') {
          hasAdminAll.add(r.userId);
          hasCompanyManage.add(r.userId);
          hasCompanyApprove.add(r.userId);
        } else if (r.permissionCode === 'hr.leave.manage') {
          hasCompanyManage.add(r.userId);
          hasCompanyApprove.add(r.userId);
        } else if (r.permissionCode === 'hr.leave.approve') {
          hasCompanyApprove.add(r.userId);
        }
      }
      for (const g of scopedRows) {
        if (g.scopeKind !== 'company') continue;
        if (g.permissionCode === 'system.access.all') {
          hasAdminAll.add(g.userId);
          hasCompanyManage.add(g.userId);
          hasCompanyApprove.add(g.userId);
        } else if (g.permissionCode === 'hr.leave.manage') {
          hasCompanyManage.add(g.userId);
          hasCompanyApprove.add(g.userId);
        } else if (g.permissionCode === 'hr.leave.approve') {
          hasCompanyApprove.add(g.userId);
        }
      }

      const eligible = new Set<string>();

      // 1) Direct reporting manager (or covering delegate if on leave)
      if (reportingManagerEmployeeId) {
        const mgrEmp = await this.findEmployeeById(companyId, reportingManagerEmployeeId);
        if (mgrEmp?.userId) {
          const mgrUser = activeUserMap.get(mgrEmp.userId);
          if (mgrUser) {
            const candidateUserId =
              mgrUser.onLeaveToday && mgrUser.coveringEmployeeId
                ? mgrUser.coveringEmployeeId
                : mgrUser.id;
            const candidate = activeUserMap.get(candidateUserId);
            if (
              candidate &&
              !candidate.onLeaveToday &&
              !excluded.has(candidate.id) &&
              hasCompanyApprove.has(candidate.id)
            ) {
              eligible.add(candidate.id);
            }
          }
        }
      }

      if (eligible.size > 0) {
        return Array.from(eligible).sort();
      }

      // 2) Fallback: company-scoped holders of hr.leave.manage or system.access.all
      for (const u of activeUsersRows) {
        if (
          !onLeaveUserIds.has(u.id) &&
          !excluded.has(u.id) &&
          (hasCompanyManage.has(u.id) || hasAdminAll.has(u.id))
        ) {
          eligible.add(u.id);
        }
      }

      return Array.from(eligible).sort();
    },

    async findApprovedLeaveForEmployeeDate(
      companyId: string,
      employeeId: string,
      attendanceDate: string,
    ) {
      const rows = await executor
        .select({
          day: hrLeaveRequestDays,
          requestNumber: hrLeaveRequests.requestNumber,
          leaveTypeCode: hrLeaveTypes.code,
          leaveTypeName: hrLeaveTypes.name,
        })
        .from(hrLeaveRequestDays)
        .innerJoin(hrLeaveRequests, eq(hrLeaveRequests.id, hrLeaveRequestDays.leaveRequestId))
        .innerJoin(hrLeaveTypes, eq(hrLeaveTypes.id, hrLeaveRequestDays.leaveTypeId))
        .where(
          and(
            eq(hrLeaveRequestDays.companyId, companyId),
            eq(hrLeaveRequestDays.employeeId, employeeId),
            eq(hrLeaveRequestDays.leaveDate, attendanceDate),
            eq(hrLeaveRequestDays.isActive, true),
            eq(hrLeaveRequests.status, 'approved'),
          ),
        );
      return rows;
    },
  };
}

export type LeaveDaySummaryForAttendance = {
  session: HrLeaveSession;
  isPaid: boolean;
  dayFraction: string;
};
