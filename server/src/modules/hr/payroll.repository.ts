import { and, asc, desc, eq, gt, gte, ilike, inArray, isNull, lte, ne, or, sql } from 'drizzle-orm';
import { db, type Database, type DatabaseExecutor } from '../../infrastructure/database/db.js';
import {
  accountingExportRuns,
  documentCounters,
  hrAdvanceLedger,
  hrAttendanceMonthLocks,
  hrDailyAttendance,
  hrDepartments,
  hrDesignations,
  hrEmployeeAdvances,
  hrEmployees,
  hrPayrollLineAdjustments,
  hrPayrollLines,
  hrPayrollRuns,
  hrPtSlabs,
  hrSalaryStructures,
  hrShifts,
  hrStatutoryConfigs,
  notifications,
  outboxJobs,
  rolePermissions,
  roles,
  scopedGrants,
  userRoleAssignments,
  users,
} from '../../infrastructure/database/schema/index.js';
import type {
  HrAdvanceStatus,
  HrPayrollRunStatus,
} from '../../infrastructure/database/schema/hr.js';
import { getMonthDaysAndRange } from './payroll.calculator.js';

export type PayrollTransaction = Parameters<Parameters<Database['transaction']>[0]>[0];

export function createPayrollRepository(executor: DatabaseExecutor = db) {
  return {
    // ---- Document Counters ----
    async allocateDocumentNumber(
      companyId: string,
      documentType: string,
      prefix: string,
      fiscalYear: number,
      padding = 5,
    ): Promise<string> {
      const now = new Date();
      const [row] = await executor
        .insert(documentCounters)
        .values({
          companyId,
          documentType,
          periodKey: String(fiscalYear),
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

      const sequence = Number(row?.allocated ?? 1);
      return `${prefix}-${fiscalYear}-${String(sequence).padStart(padding, '0')}`;
    },

    // ---- Notifications & Outbox & Tally Exports ----
    async insertNotifications(
      values: Array<typeof notifications.$inferInsert>,
    ): Promise<void> {
      if (values.length === 0) return;
      await executor.insert(notifications).values(values).onConflictDoNothing();
    },

    async insertOutboxJob(values: typeof outboxJobs.$inferInsert): Promise<void> {
      await executor.insert(outboxJobs).values(values).onConflictDoNothing();
    },

    async insertAccountingExportRun(values: typeof accountingExportRuns.$inferInsert) {
      const [row] = await executor.insert(accountingExportRuns).values(values).returning();
      return row!;
    },

    // ---- Employees ----
    async findEmployeeById(companyId: string, employeeId: string) {
      const [row] = await executor
        .select({
          emp: hrEmployees,
          departmentName: hrDepartments.name,
          designationName: hrDesignations.name,
        })
        .from(hrEmployees)
        .leftJoin(hrDepartments, eq(hrDepartments.id, hrEmployees.departmentId))
        .leftJoin(hrDesignations, eq(hrDesignations.id, hrEmployees.designationId))
        .where(and(eq(hrEmployees.companyId, companyId), eq(hrEmployees.id, employeeId)))
        .limit(1);
      return row ?? null;
    },

    async findEmployeeByUserId(companyId: string, userId: string) {
      const [row] = await executor
        .select()
        .from(hrEmployees)
        .where(and(eq(hrEmployees.companyId, companyId), eq(hrEmployees.userId, userId)))
        .limit(1);
      return row ?? null;
    },

    // ---- Statutory Config & PT Slabs ----
    async getOrCreateStatutoryConfig(companyId: string, updatedByUserId?: string | null) {
      const [existing] = await executor
        .select()
        .from(hrStatutoryConfigs)
        .where(eq(hrStatutoryConfigs.companyId, companyId))
        .limit(1);
      if (existing) return existing;

      await executor
        .insert(hrStatutoryConfigs)
        .values({
          companyId,
          updatedByUserId: updatedByUserId ?? null,
        })
        .onConflictDoNothing();

      const [created] = await executor
        .select()
        .from(hrStatutoryConfigs)
        .where(eq(hrStatutoryConfigs.companyId, companyId))
        .limit(1);
      return created!;
    },

    async updateStatutoryConfig(
      companyId: string,
      expectedVersion: number,
      patch: Partial<typeof hrStatutoryConfigs.$inferInsert>,
    ) {
      const [row] = await executor
        .update(hrStatutoryConfigs)
        .set({
          ...patch,
          rowVersion: sql`${hrStatutoryConfigs.rowVersion} + 1`,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(hrStatutoryConfigs.companyId, companyId),
            eq(hrStatutoryConfigs.rowVersion, expectedVersion),
          ),
        )
        .returning();
      return row ?? null;
    },

    async listPtSlabs(companyId: string) {
      return executor
        .select()
        .from(hrPtSlabs)
        .where(eq(hrPtSlabs.companyId, companyId))
        .orderBy(asc(hrPtSlabs.sortOrder), asc(hrPtSlabs.minGross));
    },

    async replacePtSlabs(
      companyId: string,
      slabs: Array<{
        minGross: string;
        maxGross: string | null;
        monthlyTax: string;
        isActive: boolean;
        sortOrder: number;
      }>,
    ) {
      await executor.delete(hrPtSlabs).where(eq(hrPtSlabs.companyId, companyId));
      if (slabs.length === 0) return [];
      return executor
        .insert(hrPtSlabs)
        .values(
          slabs.map((s) => ({
            companyId,
            minGross: s.minGross,
            maxGross: s.maxGross,
            monthlyTax: s.monthlyTax,
            isActive: s.isActive,
            sortOrder: s.sortOrder,
          })),
        )
        .returning();
    },

    // ---- Paid-Period Watermark & Salary Structures ----
    async findLastApprovedOrPaidMonthEnd(companyId: string): Promise<string | null> {
      const [row] = await executor
        .select({
          year: hrPayrollRuns.year,
          month: hrPayrollRuns.month,
        })
        .from(hrPayrollRuns)
        .where(
          and(
            eq(hrPayrollRuns.companyId, companyId),
            inArray(hrPayrollRuns.status, ['approved', 'paid']),
          ),
        )
        .orderBy(desc(hrPayrollRuns.year), desc(hrPayrollRuns.month))
        .limit(1);
      if (!row) return null;
      return getMonthDaysAndRange(row.year, row.month).monthEnd;
    },

    async findSalaryStructureById(companyId: string, id: string) {
      const [row] = await executor
        .select({
          structure: hrSalaryStructures,
          employeeCode: hrEmployees.employeeCode,
          employeeName: hrEmployees.fullName,
          employeeUserId: hrEmployees.userId,
          departmentName: hrDepartments.name,
        })
        .from(hrSalaryStructures)
        .innerJoin(hrEmployees, eq(hrEmployees.id, hrSalaryStructures.employeeId))
        .leftJoin(hrDepartments, eq(hrDepartments.id, hrEmployees.departmentId))
        .where(
          and(
            eq(hrSalaryStructures.companyId, companyId),
            eq(hrSalaryStructures.id, id),
          ),
        )
        .limit(1);
      return row ?? null;
    },

    async listSalaryStructures(params: {
      companyId: string;
      employeeId?: string;
      activeOnly?: boolean;
      search?: string;
    }) {
      const conditions = [eq(hrSalaryStructures.companyId, params.companyId)];
      if (params.employeeId) {
        conditions.push(eq(hrSalaryStructures.employeeId, params.employeeId));
      }
      if (params.activeOnly) {
        conditions.push(eq(hrSalaryStructures.isActive, true));
      }
      if (params.search?.trim()) {
        const pattern = `%${params.search.trim()}%`;
        conditions.push(
          or(ilike(hrEmployees.employeeCode, pattern), ilike(hrEmployees.fullName, pattern))!,
        );
      }

      return executor
        .select({
          structure: hrSalaryStructures,
          employeeCode: hrEmployees.employeeCode,
          employeeName: hrEmployees.fullName,
          employeeUserId: hrEmployees.userId,
          employmentStatus: hrEmployees.employmentStatus,
          departmentName: hrDepartments.name,
        })
        .from(hrSalaryStructures)
        .innerJoin(hrEmployees, eq(hrEmployees.id, hrSalaryStructures.employeeId))
        .leftJoin(hrDepartments, eq(hrDepartments.id, hrEmployees.departmentId))
        .where(and(...conditions))
        .orderBy(
          asc(hrEmployees.employeeCode),
          desc(hrSalaryStructures.effectiveFrom),
          desc(hrSalaryStructures.createdAt),
        );
    },

    async isSalaryStructureLockedInPayroll(companyId: string, structureId: string): Promise<boolean> {
      const [row] = await executor
        .select({ id: hrPayrollLines.id })
        .from(hrPayrollLines)
        .innerJoin(hrPayrollRuns, eq(hrPayrollRuns.id, hrPayrollLines.payrollRunId))
        .where(
          and(
            eq(hrPayrollLines.companyId, companyId),
            eq(hrPayrollLines.salaryStructureId, structureId),
            inArray(hrPayrollRuns.status, ['submitted', 'approved', 'paid']),
          ),
        )
        .limit(1);
      return Boolean(row);
    },

    async insertSalaryStructure(values: typeof hrSalaryStructures.$inferInsert) {
      const [row] = await executor.insert(hrSalaryStructures).values(values).returning();
      return row!;
    },

    async updateSalaryStructure(
      companyId: string,
      id: string,
      expectedVersion: number,
      patch: Partial<typeof hrSalaryStructures.$inferInsert>,
    ) {
      const [row] = await executor
        .update(hrSalaryStructures)
        .set({
          ...patch,
          rowVersion: sql`${hrSalaryStructures.rowVersion} + 1`,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(hrSalaryStructures.companyId, companyId),
            eq(hrSalaryStructures.id, id),
            eq(hrSalaryStructures.rowVersion, expectedVersion),
          ),
        )
        .returning();
      return row ?? null;
    },

    async extendEmployeeEsicCoverage(
      companyId: string,
      employeeIds: readonly string[],
      periodEndDate: string,
    ) {
      const uniqueIds = Array.from(new Set(employeeIds));
      if (uniqueIds.length === 0) return;
      await executor
        .update(hrEmployees)
        .set({
          esicCoveredUntilPeriodEnd: periodEndDate,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(hrEmployees.companyId, companyId),
            inArray(hrEmployees.id, uniqueIds),
            or(
              isNull(hrEmployees.esicCoveredUntilPeriodEnd),
              lte(hrEmployees.esicCoveredUntilPeriodEnd, periodEndDate),
            ),
          ),
        );
    },

    // ---- Employee Advances & Append-Only Ledger ----
    async findAdvanceById(companyId: string, id: string) {
      const [row] = await executor
        .select({
          advance: hrEmployeeAdvances,
          employeeCode: hrEmployees.employeeCode,
          employeeName: hrEmployees.fullName,
          employeeUserId: hrEmployees.userId,
          employeeJoiningDate: hrEmployees.joiningDate,
          employeeStatus: hrEmployees.employmentStatus,
          departmentName: hrDepartments.name,
          requestedByName: users.name,
        })
        .from(hrEmployeeAdvances)
        .innerJoin(hrEmployees, eq(hrEmployees.id, hrEmployeeAdvances.employeeId))
        .leftJoin(hrDepartments, eq(hrDepartments.id, hrEmployees.departmentId))
        .leftJoin(users, eq(users.id, hrEmployeeAdvances.requestedByUserId))
        .where(
          and(eq(hrEmployeeAdvances.companyId, companyId), eq(hrEmployeeAdvances.id, id)),
        )
        .limit(1);
      return row ?? null;
    },

    async lockAdvanceById(tx: PayrollTransaction, companyId: string, id: string) {
      const [row] = await tx
        .select()
        .from(hrEmployeeAdvances)
        .where(
          and(eq(hrEmployeeAdvances.companyId, companyId), eq(hrEmployeeAdvances.id, id)),
        )
        .for('update')
        .limit(1);
      return row ?? null;
    },

    async lockAdvancesByIdsSorted(
      tx: PayrollTransaction,
      companyId: string,
      advanceIds: readonly string[],
    ) {
      const uniqueSorted = Array.from(new Set(advanceIds)).sort();
      if (uniqueSorted.length === 0) return [];
      return tx
        .select()
        .from(hrEmployeeAdvances)
        .where(
          and(
            eq(hrEmployeeAdvances.companyId, companyId),
            inArray(hrEmployeeAdvances.id, uniqueSorted),
          ),
        )
        .orderBy(asc(hrEmployeeAdvances.id))
        .for('update');
    },

    async listActiveEmployeeAdvancesForExit(companyId: string, employeeId: string) {
      return executor
        .select({
          id: hrEmployeeAdvances.id,
          advanceNumber: hrEmployeeAdvances.advanceNumber,
          remainingBalance: hrEmployeeAdvances.remainingBalance,
        })
        .from(hrEmployeeAdvances)
        .where(
          and(
            eq(hrEmployeeAdvances.companyId, companyId),
            eq(hrEmployeeAdvances.employeeId, employeeId),
            eq(hrEmployeeAdvances.status, 'active'),
            gt(hrEmployeeAdvances.remainingBalance, '0.00'),
          ),
        )
        .orderBy(asc(hrEmployeeAdvances.advanceNumber));
    },

    async lockEligibleAdvancesForPeriodSorted(
      tx: PayrollTransaction,
      companyId: string,
      yearMonth: string,
    ) {
      return tx
        .select()
        .from(hrEmployeeAdvances)
        .where(
          and(
            eq(hrEmployeeAdvances.companyId, companyId),
            eq(hrEmployeeAdvances.status, 'active'),
            gt(hrEmployeeAdvances.remainingBalance, '0.00'),
            lte(hrEmployeeAdvances.recoveryStartMonth, yearMonth),
          ),
        )
        .orderBy(asc(hrEmployeeAdvances.id))
        .for('update');
    },

    async hasOpenAdvancesForEmployee(companyId: string, employeeId: string): Promise<boolean> {
      const [row] = await executor
        .select({ id: hrEmployeeAdvances.id })
        .from(hrEmployeeAdvances)
        .where(
          and(
            eq(hrEmployeeAdvances.companyId, companyId),
            eq(hrEmployeeAdvances.employeeId, employeeId),
            eq(hrEmployeeAdvances.status, 'active'),
            gt(hrEmployeeAdvances.remainingBalance, '0.00'),
          ),
        )
        .limit(1);
      return Boolean(row);
    },

    async listAdvances(params: {
      companyId: string;
      status?: HrAdvanceStatus;
      employeeId?: string;
      search?: string;
    }) {
      const conditions = [eq(hrEmployeeAdvances.companyId, params.companyId)];
      if (params.status) {
        conditions.push(eq(hrEmployeeAdvances.status, params.status));
      }
      if (params.employeeId) {
        conditions.push(eq(hrEmployeeAdvances.employeeId, params.employeeId));
      }
      if (params.search?.trim()) {
        const pattern = `%${params.search.trim()}%`;
        conditions.push(
          or(
            ilike(hrEmployeeAdvances.advanceNumber, pattern),
            ilike(hrEmployees.employeeCode, pattern),
            ilike(hrEmployees.fullName, pattern),
          )!,
        );
      }

      return executor
        .select({
          advance: hrEmployeeAdvances,
          employeeCode: hrEmployees.employeeCode,
          employeeName: hrEmployees.fullName,
          employeeUserId: hrEmployees.userId,
          departmentName: hrDepartments.name,
          requestedByName: users.name,
        })
        .from(hrEmployeeAdvances)
        .innerJoin(hrEmployees, eq(hrEmployees.id, hrEmployeeAdvances.employeeId))
        .leftJoin(hrDepartments, eq(hrDepartments.id, hrEmployees.departmentId))
        .leftJoin(users, eq(users.id, hrEmployeeAdvances.requestedByUserId))
        .where(and(...conditions))
        .orderBy(desc(hrEmployeeAdvances.createdAt));
    },

    async insertAdvance(values: typeof hrEmployeeAdvances.$inferInsert) {
      const [row] = await executor.insert(hrEmployeeAdvances).values(values).returning();
      return row!;
    },

    async updateAdvance(
      companyId: string,
      id: string,
      expectedVersion: number,
      patch: Partial<typeof hrEmployeeAdvances.$inferInsert>,
    ) {
      const [row] = await executor
        .update(hrEmployeeAdvances)
        .set({
          ...patch,
          rowVersion: sql`${hrEmployeeAdvances.rowVersion} + 1`,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(hrEmployeeAdvances.companyId, companyId),
            eq(hrEmployeeAdvances.id, id),
            eq(hrEmployeeAdvances.rowVersion, expectedVersion),
          ),
        )
        .returning();
      return row ?? null;
    },

    async insertAdvanceLedgerEntry(values: typeof hrAdvanceLedger.$inferInsert) {
      const [row] = await executor.insert(hrAdvanceLedger).values(values).returning();
      return row!;
    },

    async listAdvanceLedgerEntries(companyId: string, advanceId: string) {
      return executor
        .select({
          entry: hrAdvanceLedger,
          createdByName: users.name,
          payrollRunNumber: hrPayrollRuns.runNumber,
        })
        .from(hrAdvanceLedger)
        .leftJoin(users, eq(users.id, hrAdvanceLedger.createdByUserId))
        .leftJoin(hrPayrollRuns, eq(hrPayrollRuns.id, hrAdvanceLedger.payrollRunId))
        .where(
          and(
            eq(hrAdvanceLedger.companyId, companyId),
            eq(hrAdvanceLedger.advanceId, advanceId),
          ),
        )
        .orderBy(asc(hrAdvanceLedger.createdAt), asc(hrAdvanceLedger.id));
    },

    // ---- Permission-Based Approver Resolution (Zero Hardcoded Role Names) ----
    async listEligibleApproverUserIdsByPermission(
      companyId: string,
      permissionCode: 'hr.payroll.approve' | 'hr.advance.approve',
      excludeUserIds: readonly string[],
    ): Promise<string[]> {
      const now = new Date();
      const excluded = new Set(excludeUserIds.filter(Boolean));

      const [activeUsersRows, rolePermRows, scopedRows] = await Promise.all([
        executor
          .select({ id: users.id })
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
              inArray(rolePermissions.permissionCode, [permissionCode, 'system.access.all']),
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
              inArray(scopedGrants.permissionCode, [permissionCode, 'system.access.all']),
              or(isNull(scopedGrants.validFrom), lte(scopedGrants.validFrom, now)),
              or(isNull(scopedGrants.validUntil), gt(scopedGrants.validUntil, now)),
            ),
          ),
      ]);

      const companyHolders = new Set<string>();
      for (const r of rolePermRows) {
        if (r.branchId !== null) continue;
        companyHolders.add(r.userId);
      }
      for (const g of scopedRows) {
        if (g.scopeKind !== 'company') continue;
        companyHolders.add(g.userId);
      }

      return activeUsersRows
        .map((u) => u.id)
        .filter((uid) => !excluded.has(uid) && companyHolders.has(uid))
        .sort();
    },

    // ---- Payroll Runs & Lines (Stage 4b2 & 4c) ----
    async findAttendanceMonthLock(companyId: string, year: number, month: number) {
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

    async hasNonCancelledPayrollRunForMonth(
      companyId: string,
      year: number,
      month: number,
    ): Promise<boolean> {
      const [row] = await executor
        .select({ id: hrPayrollRuns.id })
        .from(hrPayrollRuns)
        .where(
          and(
            eq(hrPayrollRuns.companyId, companyId),
            eq(hrPayrollRuns.year, year),
            eq(hrPayrollRuns.month, month),
            ne(hrPayrollRuns.status, 'cancelled'),
          ),
        )
        .limit(1);
      return Boolean(row);
    },

    async hasNonCancelledRegularPayrollRunForMonth(
      companyId: string,
      year: number,
      month: number,
    ): Promise<boolean> {
      const [row] = await executor
        .select({ id: hrPayrollRuns.id })
        .from(hrPayrollRuns)
        .where(
          and(
            eq(hrPayrollRuns.companyId, companyId),
            eq(hrPayrollRuns.year, year),
            eq(hrPayrollRuns.month, month),
            eq(hrPayrollRuns.runType, 'regular'),
            ne(hrPayrollRuns.status, 'cancelled'),
          ),
        )
        .limit(1);
      return Boolean(row);
    },

    async listEmployeesAndInputsForMonth(companyId: string, year: number, month: number) {
      const { monthStart, monthEnd, yearMonth } = getMonthDaysAndRange(year, month);
      const [
        employees,
        shifts,
        departments,
        designations,
        structures,
        anyStructureEmpRows,
        attendanceRows,
        activeAdvances,
      ] = await Promise.all([
        executor
          .select()
          .from(hrEmployees)
          .where(
            and(
              eq(hrEmployees.companyId, companyId),
              lte(hrEmployees.joiningDate, monthEnd),
              or(isNull(hrEmployees.exitDate), gte(hrEmployees.exitDate, monthStart)),
            ),
          )
          .orderBy(asc(hrEmployees.employeeCode)),
        executor.select().from(hrShifts).where(eq(hrShifts.companyId, companyId)),
        executor
          .select({ id: hrDepartments.id, name: hrDepartments.name })
          .from(hrDepartments)
          .where(eq(hrDepartments.companyId, companyId)),
        executor
          .select({ id: hrDesignations.id, name: hrDesignations.name })
          .from(hrDesignations)
          .where(eq(hrDesignations.companyId, companyId)),
        executor
          .select()
          .from(hrSalaryStructures)
          .where(
            and(
              eq(hrSalaryStructures.companyId, companyId),
              eq(hrSalaryStructures.isActive, true),
              lte(hrSalaryStructures.effectiveFrom, monthStart),
            ),
          )
          .orderBy(asc(hrSalaryStructures.employeeId), desc(hrSalaryStructures.effectiveFrom)),
        executor
          .select({ employeeId: hrSalaryStructures.employeeId })
          .from(hrSalaryStructures)
          .where(eq(hrSalaryStructures.companyId, companyId))
          .groupBy(hrSalaryStructures.employeeId),
        executor
          .select()
          .from(hrDailyAttendance)
          .where(
            and(
              eq(hrDailyAttendance.companyId, companyId),
              gte(hrDailyAttendance.attendanceDate, monthStart),
              lte(hrDailyAttendance.attendanceDate, monthEnd),
            ),
          ),
        executor
          .select()
          .from(hrEmployeeAdvances)
          .where(
            and(
              eq(hrEmployeeAdvances.companyId, companyId),
              eq(hrEmployeeAdvances.status, 'active'),
              gt(hrEmployeeAdvances.remainingBalance, '0.00'),
              lte(hrEmployeeAdvances.recoveryStartMonth, yearMonth),
            ),
          )
          .orderBy(asc(hrEmployeeAdvances.disbursedAt), asc(hrEmployeeAdvances.id)),
      ]);

      return {
        employees,
        shifts,
        departmentNameById: new Map(departments.map((d) => [d.id, d.name])),
        designationNameById: new Map(designations.map((g) => [g.id, g.name])),
        structures,
        employeeIdsWithAnyStructure: new Set(anyStructureEmpRows.map((r) => r.employeeId)),
        attendanceRows,
        activeAdvances,
      };
    },

    async listPayrollRuns(params: {
      companyId: string;
      year?: number;
      status?: HrPayrollRunStatus;
    }) {
      const conditions = [eq(hrPayrollRuns.companyId, params.companyId)];
      if (params.year) conditions.push(eq(hrPayrollRuns.year, params.year));
      if (params.status) conditions.push(eq(hrPayrollRuns.status, params.status));

      return executor
        .select({
          run: hrPayrollRuns,
          preparedByName: users.name,
        })
        .from(hrPayrollRuns)
        .leftJoin(users, eq(users.id, hrPayrollRuns.preparedByUserId))
        .where(and(...conditions))
        .orderBy(desc(hrPayrollRuns.year), desc(hrPayrollRuns.month), desc(hrPayrollRuns.createdAt));
    },

    async findPayrollRunById(companyId: string, runId: string) {
      const [row] = await executor
        .select()
        .from(hrPayrollRuns)
        .where(and(eq(hrPayrollRuns.companyId, companyId), eq(hrPayrollRuns.id, runId)))
        .limit(1);
      return row ?? null;
    },

    async lockPayrollRunById(tx: PayrollTransaction, companyId: string, runId: string) {
      const [row] = await tx
        .select()
        .from(hrPayrollRuns)
        .where(and(eq(hrPayrollRuns.companyId, companyId), eq(hrPayrollRuns.id, runId)))
        .for('update')
        .limit(1);
      return row ?? null;
    },

    async insertPayrollRun(values: typeof hrPayrollRuns.$inferInsert) {
      const [row] = await executor.insert(hrPayrollRuns).values(values).returning();
      return row!;
    },

    async updatePayrollRun(
      companyId: string,
      runId: string,
      expectedVersion: number,
      patch: Partial<typeof hrPayrollRuns.$inferInsert>,
    ) {
      const [row] = await executor
        .update(hrPayrollRuns)
        .set({
          ...patch,
          rowVersion: sql`${hrPayrollRuns.rowVersion} + 1`,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(hrPayrollRuns.companyId, companyId),
            eq(hrPayrollRuns.id, runId),
            eq(hrPayrollRuns.rowVersion, expectedVersion),
          ),
        )
        .returning();
      return row ?? null;
    },

    async listPayrollLinesForRun(companyId: string, runId: string) {
      return executor
        .select({
          line: hrPayrollLines,
          employeeCode: hrEmployees.employeeCode,
          employeeName: hrEmployees.fullName,
          employeeUserId: hrEmployees.userId,
          employeeJoiningDate: hrEmployees.joiningDate,
          employeeExitDate: hrEmployees.exitDate,
          employeeDefaultShiftId: hrEmployees.defaultShiftId,
          employeePan: hrEmployees.pan,
          employeePfUan: hrEmployees.pfUan,
          employeeEsicNumber: hrEmployees.esicNumber,
          employeeEsicCoveredUntilPeriodEnd: hrEmployees.esicCoveredUntilPeriodEnd,
          employeeBankAccountHolderName: hrEmployees.bankAccountHolderName,
          employeeBankName: hrEmployees.bankName,
          employeeBankAccountNumber: hrEmployees.bankAccountNumber,
          employeeBankIfscCode: hrEmployees.bankIfscCode,
          employeeBankVerificationStatus: hrEmployees.bankVerificationStatus,
          departmentName: hrDepartments.name,
          designationName: hrDesignations.name,
        })
        .from(hrPayrollLines)
        .innerJoin(hrEmployees, eq(hrEmployees.id, hrPayrollLines.employeeId))
        .leftJoin(hrDepartments, eq(hrDepartments.id, hrEmployees.departmentId))
        .leftJoin(hrDesignations, eq(hrDesignations.id, hrEmployees.designationId))
        .where(
          and(eq(hrPayrollLines.companyId, companyId), eq(hrPayrollLines.payrollRunId, runId)),
        )
        .orderBy(asc(hrEmployees.employeeCode));
    },

    async findPayrollLineById(companyId: string, runId: string, lineId: string) {
      const [row] = await executor
        .select({
          line: hrPayrollLines,
          employeeCode: hrEmployees.employeeCode,
          employeeName: hrEmployees.fullName,
          employeeUserId: hrEmployees.userId,
          employeeJoiningDate: hrEmployees.joiningDate,
          employeeExitDate: hrEmployees.exitDate,
          employeeDefaultShiftId: hrEmployees.defaultShiftId,
          employeePan: hrEmployees.pan,
          employeePfUan: hrEmployees.pfUan,
          employeeEsicNumber: hrEmployees.esicNumber,
          employeeEsicCoveredUntilPeriodEnd: hrEmployees.esicCoveredUntilPeriodEnd,
          employeeBankAccountHolderName: hrEmployees.bankAccountHolderName,
          employeeBankName: hrEmployees.bankName,
          employeeBankAccountNumber: hrEmployees.bankAccountNumber,
          employeeBankIfscCode: hrEmployees.bankIfscCode,
          employeeBankVerificationStatus: hrEmployees.bankVerificationStatus,
          departmentName: hrDepartments.name,
          designationName: hrDesignations.name,
        })
        .from(hrPayrollLines)
        .innerJoin(hrEmployees, eq(hrEmployees.id, hrPayrollLines.employeeId))
        .leftJoin(hrDepartments, eq(hrDepartments.id, hrEmployees.departmentId))
        .leftJoin(hrDesignations, eq(hrDesignations.id, hrEmployees.designationId))
        .where(
          and(
            eq(hrPayrollLines.companyId, companyId),
            eq(hrPayrollLines.payrollRunId, runId),
            eq(hrPayrollLines.id, lineId),
          ),
        )
        .limit(1);
      return row ?? null;
    },

    async insertPayrollLines(values: Array<typeof hrPayrollLines.$inferInsert>) {
      if (values.length === 0) return [];
      return executor.insert(hrPayrollLines).values(values).returning();
    },

    async upsertPayrollLineInRun(value: typeof hrPayrollLines.$inferInsert) {
      const {
        companyId: _companyId,
        payrollRunId: _payrollRunId,
        employeeId: _employeeId,
        ...updatable
      } = value;
      const [row] = await executor
        .insert(hrPayrollLines)
        .values(value)
        .onConflictDoUpdate({
          target: [
            hrPayrollLines.companyId,
            hrPayrollLines.payrollRunId,
            hrPayrollLines.employeeId,
          ],
          set: {
            ...updatable,
            rowVersion: sql`${hrPayrollLines.rowVersion} + 1`,
            updatedAt: new Date(),
          },
        })
        .returning();
      return row!;
    },

    async updatePayrollLine(
      companyId: string,
      lineId: string,
      patch: Partial<typeof hrPayrollLines.$inferInsert>,
    ) {
      const [row] = await executor
        .update(hrPayrollLines)
        .set({
          ...patch,
          rowVersion: sql`${hrPayrollLines.rowVersion} + 1`,
          updatedAt: new Date(),
        })
        .where(and(eq(hrPayrollLines.companyId, companyId), eq(hrPayrollLines.id, lineId)))
        .returning();
      return row ?? null;
    },

    async updatePayslipCacheIfUnset(
      companyId: string,
      lineId: string,
      cache: {
        payslipStorageName: string;
        payslipChecksumSha256: string;
        payslipGeneratedAt: Date;
      },
    ) {
      const [row] = await executor
        .update(hrPayrollLines)
        .set({
          payslipStorageName: cache.payslipStorageName,
          payslipChecksumSha256: cache.payslipChecksumSha256,
          payslipGeneratedAt: cache.payslipGeneratedAt,
          updatedAt: cache.payslipGeneratedAt,
        })
        .where(
          and(
            eq(hrPayrollLines.companyId, companyId),
            eq(hrPayrollLines.id, lineId),
            isNull(hrPayrollLines.payslipStorageName),
          ),
        )
        .returning();
      return row ?? null;
    },

    async listAdjustmentsForRun(companyId: string, lineIds: readonly string[]) {
      if (lineIds.length === 0) return [];
      return executor
        .select()
        .from(hrPayrollLineAdjustments)
        .where(
          and(
            eq(hrPayrollLineAdjustments.companyId, companyId),
            inArray(hrPayrollLineAdjustments.payrollLineId, [...lineIds]),
          ),
        )
        .orderBy(asc(hrPayrollLineAdjustments.createdAt), asc(hrPayrollLineAdjustments.id));
    },

    async insertPayrollAdjustment(values: typeof hrPayrollLineAdjustments.$inferInsert) {
      const [row] = await executor.insert(hrPayrollLineAdjustments).values(values).returning();
      return row!;
    },

    async deletePayrollAdjustment(companyId: string, lineId: string, adjId: string) {
      const [row] = await executor
        .delete(hrPayrollLineAdjustments)
        .where(
          and(
            eq(hrPayrollLineAdjustments.companyId, companyId),
            eq(hrPayrollLineAdjustments.payrollLineId, lineId),
            eq(hrPayrollLineAdjustments.id, adjId),
          ),
        )
        .returning();
      return row ?? null;
    },

    async listMyPaidPayslips(companyId: string, employeeId: string, year?: number) {
      const conditions = [
        eq(hrPayrollLines.companyId, companyId),
        eq(hrPayrollLines.employeeId, employeeId),
        eq(hrPayrollRuns.status, 'paid'),
      ];
      if (year) {
        conditions.push(eq(hrPayrollRuns.year, year));
      }
      return executor
        .select({
          line: hrPayrollLines,
          runNumber: hrPayrollRuns.runNumber,
          year: hrPayrollRuns.year,
          month: hrPayrollRuns.month,
          runType: hrPayrollRuns.runType,
          paymentDate: hrPayrollRuns.paymentDate,
          paymentReference: hrPayrollRuns.paymentReference,
        })
        .from(hrPayrollLines)
        .innerJoin(hrPayrollRuns, eq(hrPayrollRuns.id, hrPayrollLines.payrollRunId))
        .where(and(...conditions))
        .orderBy(desc(hrPayrollRuns.year), desc(hrPayrollRuns.month), desc(hrPayrollRuns.paidAt));
    },

    async findMyPaidPayslipByLineId(companyId: string, employeeId: string, lineId: string) {
      const [row] = await executor
        .select({
          line: hrPayrollLines,
          run: hrPayrollRuns,
          employeeCode: hrEmployees.employeeCode,
          employeeName: hrEmployees.fullName,
          employeePan: hrEmployees.pan,
          employeePfUan: hrEmployees.pfUan,
          employeeEsicNumber: hrEmployees.esicNumber,
          departmentName: hrDepartments.name,
          designationName: hrDesignations.name,
        })
        .from(hrPayrollLines)
        .innerJoin(hrPayrollRuns, eq(hrPayrollRuns.id, hrPayrollLines.payrollRunId))
        .innerJoin(hrEmployees, eq(hrEmployees.id, hrPayrollLines.employeeId))
        .leftJoin(hrDepartments, eq(hrDepartments.id, hrEmployees.departmentId))
        .leftJoin(hrDesignations, eq(hrDesignations.id, hrEmployees.designationId))
        .where(
          and(
            eq(hrPayrollLines.companyId, companyId),
            eq(hrPayrollLines.id, lineId),
            eq(hrPayrollLines.employeeId, employeeId),
            eq(hrPayrollRuns.status, 'paid'),
          ),
        )
        .limit(1);
      return row ?? null;
    },
  };
}
