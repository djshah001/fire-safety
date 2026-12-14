import { rm } from 'node:fs/promises';
import { Decimal } from 'decimal.js';
import { and, eq, inArray } from 'drizzle-orm';
import { AppError, ConflictError, ForbiddenError, NotFoundError } from '../../core/errors/appError.js';
import { isAdministrator } from '../../core/security/administrator.js';
import { db, type Database, type DatabaseExecutor } from '../../infrastructure/database/db.js';
import {
  hrAttendanceMonthLocks,
  hrAttendancePunches,
  hrDailyAttendance,
  type HrLeaveRequest,
} from '../../infrastructure/database/schema/hr.js';
import { computeFileSha256 } from '../../infrastructure/storage/fileSignature.js';
import { relocatePrivateUploadToSubfolder } from '../../infrastructure/storage/folderResolver.js';
import { removePrivateFile } from '../../infrastructure/storage/localFileStorage.js';
import { executeLeaveHandoverInTx, type LeaveHandoverTxInput } from '../admin/admin.service.js';
import { adminOpsService } from '../admin/adminOps.service.js';
import { hasPermission } from '../auth/auth.middleware.js';
import { createAuthRepository } from '../auth/auth.repository.js';
import type { AuthenticatedPrincipal } from '../auth/auth.types.js';
import { createNotificationRepository } from '../notifications/notification.repository.js';
import { getActiveWorkWeekDays, getBusinessDayString } from '../platform/platform.businessDays.js';
import { platformRepository } from '../platform/platform.repository.js';
import {
  acquireAttendanceMonthLocks,
  formatYearMonthKey,
  type AttendanceTransaction,
} from './attendance.repository.js';
import { attendanceService } from './attendance.service.js';
import { findEffectiveLeaveUserIdSetByIdsOnDate } from './effectiveLeave.js';
import {
  addCalendarDays,
  calculateBalanceSummary,
  calculateLeaveBreakdown,
  calculateProRataQuota,
  listCalendarDatesBetween,
} from './leave.calculator.js';
import { createLeaveRepository, type LeaveTransaction } from './leave.repository.js';
import {
  adjustBalanceSchema,
  cancelLeaveRequestSchema,
  carryForwardSchema,
  createLeaveRequestSchema,
  createLeaveTypeSchema,
  decideLeaveRequestSchema,
  initializeYearSchema,
  leaveCalendarQuerySchema,
  leavePreviewSchema,
  listBalancesQuerySchema,
  listLeaveRequestsQuerySchema,
  listLeaveTypesQuerySchema,
  revokeLeaveRequestSchema,
  toggleLeaveTypeActiveSchema,
  updateLeaveTypeSchema,
} from './leave.schemas.js';

function getCurrentIstDateAndYear(): { todayIst: string; currentYear: number } {
  const todayIst = getBusinessDayString(new Date());
  return {
    todayIst,
    currentYear: Number(todayIst.slice(0, 4)),
  };
}

function getUniqueYearMonths(dates: readonly string[]): string[] {
  return Array.from(new Set(dates.map((d) => d.slice(0, 7)))).sort();
}

function monthDateRange(year: number, month: number): { fromDate: string; toDate: string } {
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const ym = formatYearMonthKey(year, month);
  return {
    fromDate: `${ym}-01`,
    toDate: `${ym}-${String(daysInMonth).padStart(2, '0')}`,
  };
}

function getPgConstraint(error: unknown): { code?: string; constraint?: string } {
  const direct = error as { code?: string; constraint?: string; cause?: unknown };
  if (direct?.code || direct?.constraint) {
    return { code: direct.code, constraint: direct.constraint };
  }
  const cause = direct?.cause as { code?: string; constraint?: string } | undefined;
  return { code: cause?.code, constraint: cause?.constraint };
}

async function assertMonthsUnlockedInTx(
  tx: LeaveTransaction,
  companyId: string,
  yearMonths: readonly string[],
) {
  if (yearMonths.length === 0) return;
  const locks = await tx
    .select()
    .from(hrAttendanceMonthLocks)
    .where(
      and(
        eq(hrAttendanceMonthLocks.companyId, companyId),
        eq(hrAttendanceMonthLocks.status, 'locked'),
      ),
    );
  const lockedSet = new Set(locks.map((l) => formatYearMonthKey(l.year, l.month)));
  const lockedHit = yearMonths.find((ym) => lockedSet.has(ym));
  if (lockedHit) {
    throw new AppError(
      'ATTENDANCE_MONTH_LOCKED',
      `Attendance for ${lockedHit} is locked. Unlock the month before modifying leaves covering that period.`,
      409,
    );
  }
}

async function countFullDayPunchConflictsInTx(
  tx: DatabaseExecutor,
  companyId: string,
  employeeId: string,
  fullDates: readonly string[],
): Promise<string[]> {
  if (fullDates.length === 0) return [];
  const punches = await tx
    .select({
      attendanceDate: hrAttendancePunches.attendanceDate,
      isDebounced: hrAttendancePunches.isDebounced,
    })
    .from(hrAttendancePunches)
    .where(
      and(
        eq(hrAttendancePunches.companyId, companyId),
        eq(hrAttendancePunches.employeeId, employeeId),
        inArray(hrAttendancePunches.attendanceDate, [...fullDates]),
        eq(hrAttendancePunches.isDebounced, false),
      ),
    );
  const counts = new Map<string, number>();
  for (const p of punches) {
    counts.set(p.attendanceDate, (counts.get(p.attendanceDate) ?? 0) + 1);
  }
  return Array.from(counts.entries())
    .filter(([, count]) => count >= 2)
    .map(([date]) => date)
    .sort();
}

async function findOverrideConflictsInTx(
  tx: DatabaseExecutor,
  companyId: string,
  employeeId: string,
  fullDates: readonly string[],
): Promise<string[]> {
  if (fullDates.length === 0) return [];
  const rows = await tx
    .select({
      attendanceDate: hrDailyAttendance.attendanceDate,
      isManualOverride: hrDailyAttendance.isManualOverride,
      approvedRegularizationId: hrDailyAttendance.approvedRegularizationId,
    })
    .from(hrDailyAttendance)
    .where(
      and(
        eq(hrDailyAttendance.companyId, companyId),
        eq(hrDailyAttendance.employeeId, employeeId),
        inArray(hrDailyAttendance.attendanceDate, [...fullDates]),
      ),
    );
  return rows
    .filter((r) => r.isManualOverride || Boolean(r.approvedRegularizationId))
    .map((r) => r.attendanceDate)
    .sort();
}

export class LeaveService {
  constructor(private readonly database: Database = db) {}

  private async audit(
    executor: DatabaseExecutor,
    principal: AuthenticatedPrincipal,
    requestId: string,
    action: string,
    targetType: string,
    targetId: string | null,
    metadata: Record<string, unknown>,
  ) {
    await createAuthRepository(executor).appendAuditEvent({
      companyId: principal.companyId,
      actorUserId: principal.userId,
      action,
      targetType,
      targetId,
      requestId,
      metadata,
    });
  }

  // ---- Leave Policies (Types) ----
  async listLeaveTypes(principal: AuthenticatedPrincipal, rawQuery: unknown) {
    const query = listLeaveTypesQuerySchema.parse(rawQuery);
    const items = await createLeaveRepository(this.database).listLeaveTypes(
      principal.companyId,
      query.includeInactive,
    );
    return { items };
  }

  async createLeaveType(
    principal: AuthenticatedPrincipal,
    rawInput: unknown,
    requestId: string,
  ) {
    const input = createLeaveTypeSchema.parse(rawInput);
    return this.database.transaction(async (tx) => {
      const repo = createLeaveRepository(tx);
      const existing = await repo.findLeaveTypeByCode(principal.companyId, input.code);
      if (existing) {
        throw new ConflictError(`Leave type code "${input.code}" already exists.`);
      }

      try {
        const created = await repo.insertLeaveType({
          companyId: principal.companyId,
          code: input.code,
          name: input.name,
          description: input.description ?? null,
          isPaid: input.isPaid,
          annualQuotaDays: input.annualQuotaDays,
          allowHalfDay: input.allowHalfDay,
          allowNegativeBalance: input.allowNegativeBalance,
          includeSandwichedOffDays: input.includeSandwichedOffDays,
          maxCarryForwardDays: input.maxCarryForwardDays,
          maxConsecutiveDays: input.maxConsecutiveDays ?? null,
          requiresDocumentAfterDays: input.requiresDocumentAfterDays ?? null,
          isActive: true,
          createdByUserId: principal.userId,
          updatedByUserId: principal.userId,
        });

        await this.audit(tx, principal, requestId, 'hr.leave_type.created', 'hr_leave_type', created.id, {
          code: created.code,
          name: created.name,
          annualQuotaDays: created.annualQuotaDays,
        });

        return created;
      } catch (err) {
        const pg = getPgConstraint(err);
        if (pg.code === '23505') {
          throw new ConflictError('A leave type with that code or name already exists.');
        }
        throw err;
      }
    });
  }

  async updateLeaveType(
    principal: AuthenticatedPrincipal,
    id: string,
    rawInput: unknown,
    requestId: string,
  ) {
    const input = updateLeaveTypeSchema.parse(rawInput);
    return this.database.transaction(async (tx) => {
      const repo = createLeaveRepository(tx);
      const existing = await repo.findLeaveTypeById(principal.companyId, id);
      if (!existing) throw new NotFoundError('Leave type not found.');

      if (input.code && input.code !== existing.code) {
        const dup = await repo.findLeaveTypeByCode(principal.companyId, input.code, id);
        if (dup) throw new ConflictError(`Leave type code "${input.code}" already exists.`);
      }

      try {
        const updated = await repo.updateLeaveType(principal.companyId, id, input.expectedVersion, {
          ...(input.code !== undefined ? { code: input.code } : {}),
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(input.isPaid !== undefined ? { isPaid: input.isPaid } : {}),
          ...(input.annualQuotaDays !== undefined ? { annualQuotaDays: input.annualQuotaDays } : {}),
          ...(input.allowHalfDay !== undefined ? { allowHalfDay: input.allowHalfDay } : {}),
          ...(input.allowNegativeBalance !== undefined
            ? { allowNegativeBalance: input.allowNegativeBalance }
            : {}),
          ...(input.includeSandwichedOffDays !== undefined
            ? { includeSandwichedOffDays: input.includeSandwichedOffDays }
            : {}),
          ...(input.maxCarryForwardDays !== undefined
            ? { maxCarryForwardDays: input.maxCarryForwardDays }
            : {}),
          ...(input.maxConsecutiveDays !== undefined
            ? { maxConsecutiveDays: input.maxConsecutiveDays }
            : {}),
          ...(input.requiresDocumentAfterDays !== undefined
            ? { requiresDocumentAfterDays: input.requiresDocumentAfterDays }
            : {}),
          updatedByUserId: principal.userId,
        });

        if (!updated) {
          throw new ConflictError('Leave policy changed concurrently. Refresh and retry.');
        }

        await this.audit(tx, principal, requestId, 'hr.leave_type.updated', 'hr_leave_type', id, {
          code: updated.code,
        });
        return updated;
      } catch (err) {
        const pg = getPgConstraint(err);
        if (pg.code === '23505') {
          throw new ConflictError('A leave type with that code or name already exists.');
        }
        throw err;
      }
    });
  }

  async toggleLeaveTypeActive(
    principal: AuthenticatedPrincipal,
    id: string,
    rawInput: unknown,
    requestId: string,
  ) {
    const input = toggleLeaveTypeActiveSchema.parse(rawInput);
    return this.database.transaction(async (tx) => {
      const repo = createLeaveRepository(tx);
      const existing = await repo.findLeaveTypeById(principal.companyId, id);
      if (!existing) throw new NotFoundError('Leave type not found.');

      const nextActive = !existing.isActive;
      if (!nextActive) {
        const pendingCount = await repo.countPendingRequestsForLeaveType(principal.companyId, id);
        if (pendingCount > 0) {
          throw new AppError(
            'RESOURCE_IN_USE',
            `Cannot deactivate "${existing.name}" while ${pendingCount} pending leave request(s) reference it.`,
            409,
          );
        }
      }

      const updated = await repo.updateLeaveType(principal.companyId, id, input.expectedVersion, {
        isActive: nextActive,
        updatedByUserId: principal.userId,
      });
      if (!updated) {
        throw new ConflictError('Leave policy changed concurrently. Refresh and retry.');
      }

      await this.audit(
        tx,
        principal,
        requestId,
        nextActive ? 'hr.leave_type.activated' : 'hr.leave_type.deactivated',
        'hr_leave_type',
        id,
        { code: updated.code },
      );

      return updated;
    });
  }

  // ---- Balances, Ledger, Year Initialization, Carry-Forward & Manual Adjustments ----
  async getMyBalances(principal: AuthenticatedPrincipal, rawYear?: number) {
    const { currentYear } = getCurrentIstDateAndYear();
    const year = rawYear ?? currentYear;
    const repo = createLeaveRepository(this.database);

    const [linkedEmp, activeTypes] = await Promise.all([
      repo.findEmployeeByUserId(principal.companyId, principal.userId),
      repo.listLeaveTypes(principal.companyId, false),
    ]);

    if (!linkedEmp) {
      return {
        linkedEmployee: null,
        year,
        leaveTypes: activeTypes,
        balances: [],
      };
    }

    const rows = await repo.listBalancesWithDetails({
      companyId: principal.companyId,
      year,
      employeeId: linkedEmp.id,
    });

    return {
      linkedEmployee: {
        id: linkedEmp.id,
        employeeCode: linkedEmp.employeeCode,
        fullName: linkedEmp.fullName,
        joiningDate: linkedEmp.joiningDate,
        employmentStatus: linkedEmp.employmentStatus,
      },
      year,
      leaveTypes: activeTypes,
      balances: rows.map((r) => ({
        ...r.balance,
        ...calculateBalanceSummary(r.balance),
        leaveTypeCode: r.leaveTypeCode,
        leaveTypeName: r.leaveTypeName,
        isPaid: r.isPaid,
        allowHalfDay: r.allowHalfDay,
        allowNegativeBalance: r.allowNegativeBalance,
        includeSandwichedOffDays: r.includeSandwichedOffDays,
      })),
    };
  }

  async listBalances(principal: AuthenticatedPrincipal, rawQuery: unknown) {
    const query = listBalancesQuerySchema.parse(rawQuery);
    const repo = createLeaveRepository(this.database);

    const canReadAll = hasPermission(principal, 'hr.leave.read') || hasPermission(principal, 'hr.leave.manage');
    const canReadTeam = hasPermission(principal, 'hr.leave.team.read');

    const effectiveScope = query.scope ?? (canReadAll ? 'all' : 'team');
    if (effectiveScope === 'all' && !canReadAll) {
      throw new ForbiddenError('You do not have permission to view company-wide leave balances.');
    }
    if (effectiveScope === 'team' && !canReadTeam && !canReadAll) {
      throw new ForbiddenError('You do not have permission to view team leave balances.');
    }

    let managerEmployeeId: string | undefined;
    if (effectiveScope === 'team') {
      const callerEmp = await repo.findEmployeeByUserId(principal.companyId, principal.userId);
      if (!callerEmp) {
        return { year: query.year, items: [] };
      }
      managerEmployeeId = callerEmp.id;
    }

    const rows = await repo.listBalancesWithDetails({
      companyId: principal.companyId,
      year: query.year,
      employeeId: query.employeeId,
      managerEmployeeId,
      departmentId: query.departmentId,
      branchId: query.branchId,
      search: query.search,
    });

    return {
      year: query.year,
      items: rows.map((r) => ({
        ...r.balance,
        ...calculateBalanceSummary(r.balance),
        employeeCode: r.employeeCode,
        employeeName: r.employeeName,
        departmentName: r.departmentName,
        branchName: r.branchName,
        leaveTypeCode: r.leaveTypeCode,
        leaveTypeName: r.leaveTypeName,
        isPaid: r.isPaid,
        allowNegativeBalance: r.allowNegativeBalance,
      })),
    };
  }

  async getBalanceLedger(principal: AuthenticatedPrincipal, balanceId: string) {
    const repo = createLeaveRepository(this.database);
    const balance = await repo.findBalanceById(principal.companyId, balanceId);
    if (!balance) throw new NotFoundError('Leave balance not found.');

    const emp = await repo.findEmployeeById(principal.companyId, balance.employeeId);
    if (!emp) throw new NotFoundError('Employee profile not found.');

    const isSelf = emp.userId === principal.userId && hasPermission(principal, 'hr.leave.self.read');
    const canReadCompany = hasPermission(principal, 'hr.leave.read') || hasPermission(principal, 'hr.leave.manage');
    let isTeamMgr = false;
    if (!isSelf && !canReadCompany && hasPermission(principal, 'hr.leave.team.read')) {
      const callerEmp = await repo.findEmployeeByUserId(principal.companyId, principal.userId);
      isTeamMgr = Boolean(callerEmp && emp.reportingManagerEmployeeId === callerEmp.id);
    }

    if (!isSelf && !canReadCompany && !isTeamMgr) {
      throw new ForbiddenError('You do not have access to this leave balance ledger.');
    }

    const entries = await repo.listLedgerForBalance(principal.companyId, balanceId);
    return {
      balance: {
        ...balance,
        ...calculateBalanceSummary(balance),
      },
      entries: entries.map((e) => ({
        ...e.entry,
        createdByName: e.createdByName ?? null,
      })),
    };
  }

  async initializeYearBalances(
    principal: AuthenticatedPrincipal,
    rawInput: unknown,
    requestId: string,
  ) {
    const input = initializeYearSchema.parse(rawInput);

    return this.database.transaction(async (tx) => {
      const repo = createLeaveRepository(tx);
      const [employees, leaveTypes, existingBalances] = await Promise.all([
        repo.listActiveEmployeesForQuota(principal.companyId),
        repo.listLeaveTypes(principal.companyId, false),
        repo.listAndLockBalancesByYearSorted(tx, principal.companyId, [input.leaveYear]),
      ]);

      const balanceByKey = new Map(
        existingBalances.map((b) => [`${b.employeeId}:${b.leaveTypeId}`, b]),
      );

      const potentialDedupKeys: string[] = [];
      for (const emp of employees) {
        for (const lt of leaveTypes) {
          potentialDedupKeys.push(
            `annual_grant:${principal.companyId}:${emp.id}:${lt.id}:${input.leaveYear}`,
          );
        }
      }
      const existingDedupKeys = await repo.findLedgerDedupKeys(
        principal.companyId,
        potentialDedupKeys,
      );

      let balancesEnsured = 0;
      let ledgerEntriesWritten = 0;

      for (const emp of employees) {
        for (const lt of leaveTypes) {
          const mapKey = `${emp.id}:${lt.id}`;
          let bal = balanceByKey.get(mapKey) ?? null;
          if (!bal) {
            bal = await repo.ensureBalanceRow(tx, {
              companyId: principal.companyId,
              employeeId: emp.id,
              leaveTypeId: lt.id,
              leaveYear: input.leaveYear,
            });
            balanceByKey.set(mapKey, bal!);
          }
          balancesEnsured += 1;

          const dedupKey = `annual_grant:${principal.companyId}:${emp.id}:${lt.id}:${input.leaveYear}`;
          if (existingDedupKeys.has(dedupKey)) {
            continue;
          }

          const quotaStr = input.proRataForMidYearJoiners
            ? calculateProRataQuota(lt.annualQuotaDays, emp.joiningDate, input.leaveYear)
            : new Decimal(lt.annualQuotaDays).toFixed(1);
          const quota = new Decimal(quotaStr);

          // Zero-delta rule: NEVER write a ledger row when granted quota == 0.0
          if (quota.lte(0)) {
            continue;
          }

          const nextAccrued = new Decimal(bal!.accruedDays).plus(quota).toFixed(1);
          const updated = await repo.updateBalanceNumbers(tx, principal.companyId, bal!.id, {
            accruedDays: nextAccrued,
          });
          const summary = calculateBalanceSummary(updated);

          const inserted = await repo.insertLedgerEntry(tx, {
            companyId: principal.companyId,
            balanceId: updated.id,
            employeeId: emp.id,
            leaveTypeId: lt.id,
            leaveYear: input.leaveYear,
            entryType: 'annual_grant',
            daysDelta: quota.toFixed(1),
            balanceAfter: summary.postedBalance,
            dedupKey,
            reason: `Annual leave grant (${input.leaveYear})`,
            createdByUserId: principal.userId,
          });
          if (inserted) {
            ledgerEntriesWritten += 1;
          }
        }
      }

      await this.audit(
        tx,
        principal,
        requestId,
        'hr.leave.year_initialized',
        'hr_employee_leave_balance',
        null,
        {
          leaveYear: input.leaveYear,
          proRataForMidYearJoiners: input.proRataForMidYearJoiners,
          employeesProcessed: employees.length,
          balancesEnsured,
          ledgerEntriesWritten,
        },
      );

      return {
        leaveYear: input.leaveYear,
        employeesProcessed: employees.length,
        balancesEnsured,
        ledgerEntriesWritten,
      };
    });
  }

  async carryForwardBalances(
    principal: AuthenticatedPrincipal,
    rawInput: unknown,
    requestId: string,
  ) {
    const input = carryForwardSchema.parse(rawInput);

    return this.database.transaction(async (tx) => {
      const repo = createLeaveRepository(tx);

      // Block while any pending leave request exists in fromYear
      const pending = await repo.listPendingLeaveRequestNumbersForYear(
        principal.companyId,
        input.fromYear,
        20,
      );
      if (pending.totalPendingCount > 0) {
        throw new AppError(
          'PENDING_LEAVE_REQUESTS_EXIST',
          `Cannot run carry-forward from ${input.fromYear}: ${pending.totalPendingCount} pending leave request(s) remain.`,
          409,
          pending,
        );
      }

      const [leaveTypes, lockedBalances] = await Promise.all([
        repo.listLeaveTypes(principal.companyId, true),
        repo.listAndLockBalancesByYearSorted(tx, principal.companyId, [
          input.fromYear,
          input.toYear,
        ]),
      ]);
      const typeMap = new Map(leaveTypes.map((lt) => [lt.id, lt]));

      const sourceBalances = lockedBalances.filter((b) => b.leaveYear === input.fromYear);
      const targetMap = new Map(
        lockedBalances
          .filter((b) => b.leaveYear === input.toYear)
          .map((b) => [`${b.employeeId}:${b.leaveTypeId}`, b]),
      );

      const dedupKeys = sourceBalances.map(
        (b) => `carry_forward:${principal.companyId}:${b.employeeId}:${b.leaveTypeId}:${input.toYear}`,
      );
      const existingDedupKeys = await repo.findLedgerDedupKeys(principal.companyId, dedupKeys);

      let balancesProcessed = 0;
      let ledgerEntriesWritten = 0;

      for (const src of sourceBalances) {
        const lt = typeMap.get(src.leaveTypeId);
        if (!lt || !lt.isActive) continue;
        const maxCf = new Decimal(lt.maxCarryForwardDays);
        if (maxCf.lte(0)) continue;

        const { postedBalance } = calculateBalanceSummary(src);
        const positiveClosing = Decimal.max(0, new Decimal(postedBalance));
        const cfAmount = Decimal.min(maxCf, positiveClosing);

        const dedupKey = `carry_forward:${principal.companyId}:${src.employeeId}:${src.leaveTypeId}:${input.toYear}`;
        if (existingDedupKeys.has(dedupKey)) continue;

        let target = targetMap.get(`${src.employeeId}:${src.leaveTypeId}`) ?? null;
        if (!target) {
          target = await repo.ensureBalanceRow(tx, {
            companyId: principal.companyId,
            employeeId: src.employeeId,
            leaveTypeId: src.leaveTypeId,
            leaveYear: input.toYear,
          });
          targetMap.set(`${src.employeeId}:${src.leaveTypeId}`, target!);
        }
        balancesProcessed += 1;

        // Zero-delta rule
        if (cfAmount.lte(0)) continue;

        const nextCf = new Decimal(target!.carryForwardDays).plus(cfAmount).toFixed(1);
        const updatedTarget = await repo.updateBalanceNumbers(tx, principal.companyId, target!.id, {
          carryForwardDays: nextCf,
        });
        const targetSummary = calculateBalanceSummary(updatedTarget);

        const inserted = await repo.insertLedgerEntry(tx, {
          companyId: principal.companyId,
          balanceId: updatedTarget.id,
          employeeId: src.employeeId,
          leaveTypeId: src.leaveTypeId,
          leaveYear: input.toYear,
          entryType: 'carry_forward',
          daysDelta: cfAmount.toFixed(1),
          balanceAfter: targetSummary.postedBalance,
          dedupKey,
          reason: `Carry-forward from ${input.fromYear}`,
          createdByUserId: principal.userId,
        });
        if (inserted) {
          ledgerEntriesWritten += 1;
        }
      }

      await this.audit(
        tx,
        principal,
        requestId,
        'hr.leave.carry_forward_executed',
        'hr_employee_leave_balance',
        null,
        {
          fromYear: input.fromYear,
          toYear: input.toYear,
          balancesProcessed,
          ledgerEntriesWritten,
        },
      );

      return {
        fromYear: input.fromYear,
        toYear: input.toYear,
        balancesProcessed,
        ledgerEntriesWritten,
      };
    });
  }

  async adjustBalance(
    principal: AuthenticatedPrincipal,
    rawInput: unknown,
    requestId: string,
  ) {
    const input = adjustBalanceSchema.parse(rawInput);

    return this.database.transaction(async (tx) => {
      const repo = createLeaveRepository(tx);
      const [emp, leaveType] = await Promise.all([
        repo.findEmployeeById(principal.companyId, input.employeeId),
        repo.findLeaveTypeById(principal.companyId, input.leaveTypeId),
      ]);
      if (!emp) throw new NotFoundError('HR employee profile not found.');
      if (!leaveType) throw new NotFoundError('Leave type not found.');
      if (emp.employmentStatus === 'exited') {
        throw new ConflictError('Cannot adjust leave balance for an exited employee.');
      }

      const isSelfAdjustment = emp.userId === principal.userId;
      if (isSelfAdjustment && !isAdministrator(principal)) {
        throw new ForbiddenError('Non-administrators cannot adjust their own leave balance.');
      }
      const administratorOverride = isSelfAdjustment && isAdministrator(principal);

      const bal = await repo.ensureBalanceRow(tx, {
        companyId: principal.companyId,
        employeeId: emp.id,
        leaveTypeId: leaveType.id,
        leaveYear: input.leaveYear,
      });

      const delta = new Decimal(input.daysDelta);
      const currentSummary = calculateBalanceSummary(bal!);
      const nextPosted = new Decimal(currentSummary.postedBalance).plus(delta);
      const nextAvailable = nextPosted.minus(new Decimal(bal!.pendingDays));

      if (!leaveType.allowNegativeBalance && nextAvailable.lt(0)) {
        throw new AppError(
          'INSUFFICIENT_LEAVE_BALANCE',
          `Adjustment would reduce available ${leaveType.name} balance below 0 (projected ${nextAvailable.toFixed(1)} days).`,
          422,
        );
      }

      const nextAdjusted = new Decimal(bal!.adjustedDays).plus(delta).toFixed(1);
      const updated = await repo.updateBalanceNumbers(tx, principal.companyId, bal!.id, {
        adjustedDays: nextAdjusted,
      });
      const finalSummary = calculateBalanceSummary(updated);

      await repo.insertLedgerEntry(tx, {
        companyId: principal.companyId,
        balanceId: updated.id,
        employeeId: emp.id,
        leaveTypeId: leaveType.id,
        leaveYear: input.leaveYear,
        entryType: 'manual_adjustment',
        daysDelta: delta.toFixed(1),
        balanceAfter: finalSummary.postedBalance,
        reason: input.reason,
        createdByUserId: principal.userId,
      });

      await this.audit(
        tx,
        principal,
        requestId,
        'hr.leave.balance_adjusted',
        'hr_employee_leave_balance',
        updated.id,
        {
          employeeId: emp.id,
          employeeCode: emp.employeeCode,
          leaveTypeCode: leaveType.code,
          leaveYear: input.leaveYear,
          daysDelta: delta.toFixed(1),
          balanceAfter: finalSummary.postedBalance,
          ...(administratorOverride ? { administratorOverride: true } : {}),
        },
      );

      return {
        ...updated,
        ...finalSummary,
      };
    });
  }

  // ---- Leave Requests (Preview, Submit, Attachment, Decide, Cancel, Revoke) ----
  async previewRequest(principal: AuthenticatedPrincipal, rawInput: unknown) {
    const input = leavePreviewSchema.parse(rawInput);
    const repo = createLeaveRepository(this.database);

    const emp = input.employeeId
      ? (() => {
          if (!hasPermission(principal, 'hr.leave.manage')) {
            throw new ForbiddenError('Only HR Leave Managers can preview leave for another employee.');
          }
          return repo.findEmployeeById(principal.companyId, input.employeeId);
        })()
      : repo.findEmployeeByUserId(principal.companyId, principal.userId);

    const targetEmployee = await emp;
    if (!targetEmployee) {
      throw new ConflictError('Linked HR employee profile was not found.');
    }

    const leaveType = await repo.findLeaveTypeById(principal.companyId, input.leaveTypeId);
    if (!leaveType || !leaveType.isActive) {
      throw new NotFoundError('Active leave policy not found.');
    }

    const holidays = await platformRepository.listActiveHolidayDates(
      principal.companyId,
      { fromDate: input.startDate, toDate: input.endDate },
      this.database,
    );
    const breakdown = calculateLeaveBreakdown({
      startDate: input.startDate,
      endDate: input.endDate,
      startSession: input.startSession,
      endSession: input.endSession,
      leaveType,
      workWeekDays: getActiveWorkWeekDays(),
      holidayDates: holidays,
    });

    const bal = await repo.findBalance(
      principal.companyId,
      targetEmployee.id,
      leaveType.id,
      breakdown.leaveYear,
    );
    const balanceInitialized = Boolean(bal);
    const currentAvailable = bal ? calculateBalanceSummary(bal).availableDays : '0.0';
    const balanceAfter = new Decimal(currentAvailable).minus(breakdown.totalDays).toFixed(1);

    const allDates = breakdown.days.map((d) => d.leaveDate);
    const fullDates = breakdown.days.filter((d) => d.session === 'full' && !d.isSandwiched).map((d) => d.leaveDate);
    const [existingLeaveDays, punchConflicts, overrideConflicts] = await Promise.all([
      repo.listActiveLeaveDaysForEmployeeInDates(principal.companyId, targetEmployee.id, allDates),
      countFullDayPunchConflictsInTx(this.database, principal.companyId, targetEmployee.id, fullDates),
      findOverrideConflictsInTx(this.database, principal.companyId, targetEmployee.id, fullDates),
    ]);

    const overlapWarnings: string[] = [];
    for (const dayAlloc of breakdown.days) {
      const hits = existingLeaveDays.filter((e) => e.day.leaveDate === dayAlloc.leaveDate);
      for (const hit of hits) {
        const collides =
          dayAlloc.session === 'full' ||
          hit.day.session === 'full' ||
          hit.day.session === dayAlloc.session;
        if (collides) {
          overlapWarnings.push(`${dayAlloc.leaveDate} overlaps with ${hit.requestNumber} (${hit.requestStatus})`);
        }
      }
    }

    return {
      ...breakdown,
      balanceInitialized,
      currentAvailable,
      balanceAfter,
      sufficientBalance:
        leaveType.allowNegativeBalance ||
        (balanceInitialized && new Decimal(balanceAfter).gte(0)) ||
        (!leaveType.isPaid && balanceAfter !== undefined),
      overlapWarnings,
      punchWarnings: punchConflicts,
      overrideWarnings: overrideConflicts,
    };
  }

  async assertAttachmentTargetValid(principal: AuthenticatedPrincipal, requestId: string) {
    const repo = createLeaveRepository(this.database);
    const req = await repo.findLeaveRequestById(principal.companyId, requestId);
    if (!req) throw new NotFoundError('Leave request not found.');

    const emp = await repo.findEmployeeById(principal.companyId, req.employeeId);
    if (!emp) throw new NotFoundError('Employee profile not found.');

    const isOwner =
      req.requestedByUserId === principal.userId || emp.userId === principal.userId;
    const isManager = hasPermission(principal, 'hr.leave.manage');
    if (!isOwner && !isManager) {
      throw new ForbiddenError('You cannot upload an attachment to this leave request.');
    }

    if (req.status === 'pending') return { req, emp };
    if (req.status === 'approved' && !req.attachmentStorageName) return { req, emp };

    throw new AppError(
      'ATTACHMENT_IMMUTABLE',
      req.status === 'approved'
        ? 'An approved leave request already has a supporting attachment and cannot be overwritten.'
        : `Attachments can only be uploaded for pending requests (status is "${req.status}").`,
      409,
    );
  }

  async assertCanCreateLeaveRequestPreValidation(principal: AuthenticatedPrincipal, targetEmployeeId?: string) {
    const repo = createLeaveRepository(this.database);
    if (targetEmployeeId) {
      if (!hasPermission(principal, 'hr.leave.manage')) {
        throw new ForbiddenError('Only HR Leave Managers can submit leave for another employee.');
      }
      const emp = await repo.findEmployeeById(principal.companyId, targetEmployeeId);
      if (!emp) throw new NotFoundError('Target employee profile not found.');
      if (emp.employmentStatus === 'exited') {
        throw new ConflictError('Cannot submit leave requests for an exited employee.');
      }
    } else {
      const emp = await repo.findEmployeeByUserId(principal.companyId, principal.userId);
      if (!emp) throw new ConflictError('Your login is not linked to an HR employee profile.');
      if (emp.employmentStatus === 'exited') {
        throw new ConflictError('Exited employees cannot submit leave requests.');
      }
    }
  }

  async createRequest(
    principal: AuthenticatedPrincipal,
    rawInput: unknown,
    file: Express.Multer.File | undefined,
    requestId: string,
  ) {
    const input = createLeaveRequestSchema.parse(rawInput);
    const { todayIst, currentYear } = getCurrentIstDateAndYear();
    let committedStorageName: string | null = null;

    try {
      const preRepo = createLeaveRepository(this.database);
      let targetEmpId = input.employeeId;
      if (targetEmpId) {
        if (!hasPermission(principal, 'hr.leave.manage')) {
          throw new ForbiddenError('Only HR Leave Managers can apply leave for another employee.');
        }
      } else {
        const selfEmp = await preRepo.findEmployeeByUserId(principal.companyId, principal.userId);
        if (!selfEmp) {
          throw new ConflictError('Your login is not linked to an HR employee profile.');
        }
        targetEmpId = selfEmp.id;
      }

      const [targetEmployee, leaveType, holidays] = await Promise.all([
        preRepo.findEmployeeById(principal.companyId, targetEmpId),
        preRepo.findLeaveTypeById(principal.companyId, input.leaveTypeId),
        platformRepository.listActiveHolidayDates(
          principal.companyId,
          { fromDate: input.startDate, toDate: input.endDate },
          this.database,
        ),
      ]);
      if (!targetEmployee) throw new NotFoundError('Employee profile not found.');
      if (targetEmployee.employmentStatus === 'exited') {
        throw new ConflictError('Cannot apply leave for an exited employee.');
      }
      if (!leaveType || !leaveType.isActive) {
        throw new NotFoundError('Active leave policy not found.');
      }

      if (input.startDate < targetEmployee.joiningDate || (targetEmployee.exitDate && input.endDate > targetEmployee.exitDate)) {
        throw new AppError(
          'VALIDATION_ERROR',
          `Leave dates must fall within employment dates (${targetEmployee.joiningDate} onward).`,
          422,
        );
      }

      const breakdown = calculateLeaveBreakdown({
        startDate: input.startDate,
        endDate: input.endDate,
        startSession: input.startSession,
        endSession: input.endSession,
        leaveType,
        workWeekDays: getActiveWorkWeekDays(),
        holidayDates: holidays,
      });

      if (breakdown.leaveYear < currentYear) {
        throw new AppError(
          'LEAVE_YEAR_CLOSED',
          `Leave year ${breakdown.leaveYear} is closed and no longer accepts new leave requests.`,
          409,
        );
      }

      if (input.coveringUserId) {
        if (targetEmployee.userId && input.coveringUserId === targetEmployee.userId) {
          throw new AppError('VALIDATION_ERROR', 'Employee cannot act as their own covering delegate.', 422);
        }
        const cov = await preRepo.findCompanyUser(principal.companyId, input.coveringUserId);
        if (!cov || cov.status !== 'active' || cov.disabledAt) {
          throw new AppError('VALIDATION_ERROR', 'Covering employee must be an active company user.', 422);
        }
        const onLeaveSet = await findEffectiveLeaveUserIdSetByIdsOnDate(
          this.database,
          principal.companyId,
          [cov.id],
          todayIst,
        );
        if (onLeaveSet.has(cov.id)) {
          throw new AppError(
            'COVERING_USER_ON_LEAVE',
            `${cov.name} is currently on leave. Select another covering employee.`,
            422,
          );
        }
      }

      const excludeIds = [principal.userId, ...(targetEmployee.userId ? [targetEmployee.userId] : [])];
      const approverIds = await preRepo.listEligibleLeaveApproverUserIds(
        principal.companyId,
        targetEmployee.reportingManagerEmployeeId,
        excludeIds,
      );
      if (approverIds.length === 0 && !isAdministrator(principal)) {
        throw new AppError(
          'NO_ELIGIBLE_APPROVER',
          'No eligible leave approver is configured (assign a reporting manager with hr.leave.approve or an active hr.leave.manage user).',
          422,
        );
      }

      const fileSha256 = file ? await computeFileSha256(file.path) : null;
      const calendarDatesCovered = listCalendarDatesBetween(input.startDate, input.endDate);
      const yearMonths = getUniqueYearMonths(calendarDatesCovered);
      const workingFullDates = breakdown.days
        .filter((d) => !d.isSandwiched && d.session === 'full')
        .map((d) => d.leaveDate);

      return await this.database.transaction(async (tx) => {
        const repo = createLeaveRepository(tx);

        // Global Lock Order: (1) Shared attendance month locks -> (2) Balance FOR UPDATE
        await acquireAttendanceMonthLocks(
          tx as unknown as AttendanceTransaction,
          principal.companyId,
          yearMonths,
          'shared',
        );
        await assertMonthsUnlockedInTx(tx, principal.companyId, yearMonths);

        let balance = await repo.findAndLockBalance(
          tx,
          principal.companyId,
          targetEmployee.id,
          leaveType.id,
          breakdown.leaveYear,
        );
        if (!balance) {
          if (leaveType.isPaid && !leaveType.allowNegativeBalance) {
            throw new AppError(
              'LEAVE_BALANCE_NOT_INITIALIZED',
              `Leave balance for ${leaveType.name} (${breakdown.leaveYear}) is not initialized; contact HR.`,
              422,
            );
          }
          balance = await repo.ensureBalanceRow(tx, {
            companyId: principal.companyId,
            employeeId: targetEmployee.id,
            leaveTypeId: leaveType.id,
            leaveYear: breakdown.leaveYear,
          });
        }

        const totalDaysDec = new Decimal(breakdown.totalDays);
        const { availableDays } = calculateBalanceSummary(balance!);
        if (!leaveType.allowNegativeBalance && new Decimal(availableDays).lt(totalDaysDec)) {
          throw new AppError(
            'INSUFFICIENT_LEAVE_BALANCE',
            `Insufficient ${leaveType.name} balance: ${availableDays} day(s) available, ${breakdown.totalDays} requested.`,
            422,
          );
        }

        const punchConflicts = await countFullDayPunchConflictsInTx(
          tx,
          principal.companyId,
          targetEmployee.id,
          workingFullDates,
        );
        if (punchConflicts.length > 0) {
          throw new AppError(
            'ATTENDANCE_PUNCHES_EXIST_ON_DATE',
            `Cannot apply full-day leave on ${punchConflicts.join(', ')}: employee already has 2+ valid attendance punches.`,
            409,
          );
        }

        if (file) {
          const relocated = await relocatePrivateUploadToSubfolder(file.filename, {
            entityName: `${targetEmployee.employeeCode}_${targetEmployee.fullName}`,
            subfolder: 'hr_leave',
          });
          committedStorageName = relocated.storageName;
        }

        const nextPending = new Decimal(balance!.pendingDays).plus(totalDaysDec).toFixed(1);
        await repo.updateBalanceNumbers(tx, principal.companyId, balance!.id, {
          pendingDays: nextPending,
        });

        const requestNumber = await repo.nextLeaveRequestNumber(
          principal.companyId,
          breakdown.leaveYear,
        );

        let created: HrLeaveRequest;
        try {
          created = await repo.insertLeaveRequest(tx, {
            companyId: principal.companyId,
            requestNumber,
            employeeId: targetEmployee.id,
            leaveTypeId: leaveType.id,
            leaveYear: breakdown.leaveYear,
            startDate: input.startDate,
            endDate: input.endDate,
            startSession: input.startSession,
            endSession: input.endSession,
            totalDays: breakdown.totalDays,
            sandwichedDays: breakdown.sandwichedDays,
            reason: input.reason,
            status: 'pending',
            coveringUserId: input.coveringUserId ?? null,
            attachmentStorageName: committedStorageName,
            attachmentOriginalName: file ? file.originalname : null,
            attachmentMimeType: file ? file.mimetype : null,
            attachmentSizeBytes: file ? file.size : null,
            attachmentChecksumSha256: fileSha256,
            requestedByUserId: principal.userId,
          });

          await repo.insertLeaveRequestDays(
            tx,
            breakdown.days.map((d) => ({
              companyId: principal.companyId,
              leaveRequestId: created.id,
              employeeId: targetEmployee.id,
              leaveTypeId: leaveType.id,
              leaveDate: d.leaveDate,
              session: d.session,
              dayFraction: d.dayFraction,
              isPaid: d.isPaid,
              isSandwiched: d.isSandwiched,
              isActive: true,
            })),
          );
        } catch (err) {
          const pg = getPgConstraint(err);
          if (pg.code === '23505') {
            if (
              pg.constraint === 'hr_leave_request_days_first_half_uidx' ||
              pg.constraint === 'hr_leave_request_days_second_half_uidx'
            ) {
              throw new AppError(
                'LEAVE_DATE_OVERLAP',
                'This leave request overlaps an existing pending or approved leave session.',
                409,
              );
            }
            if (pg.constraint === 'hr_leave_requests_attachment_dedup_uidx') {
              throw new AppError(
                'DUPLICATE_UPLOAD',
                'This exact supporting document is already attached to an active leave request.',
                409,
              );
            }
          }
          throw err;
        }

        // Notify approvers WITHOUT medical/leave reason (privacy)
        const notifRepo = createNotificationRepository(tx);
        for (const approverUserId of approverIds) {
          await notifRepo.create({
            companyId: principal.companyId,
            recipientUserId: approverUserId,
            type: 'hr.leave.pending_approval',
            severity: 'info',
            title: `Leave request ${requestNumber} awaiting approval`,
            message: `${targetEmployee.fullName} (${targetEmployee.employeeCode}) requested ${breakdown.totalDays} day(s) of ${leaveType.code} from ${input.startDate} to ${input.endDate}.`,
            link: '/hr/leaves',
            targetType: 'hr_leave_request',
            targetId: created.id,
            dedupKey: `hr-leave-pending:${created.id}:${approverUserId}`,
          });
        }

        await this.audit(tx, principal, requestId, 'hr.leave.requested', 'hr_leave_request', created.id, {
          requestNumber,
          employeeId: targetEmployee.id,
          employeeCode: targetEmployee.employeeCode,
          leaveTypeCode: leaveType.code,
          startDate: input.startDate,
          endDate: input.endDate,
          totalDays: breakdown.totalDays,
          hasAttachment: Boolean(committedStorageName),
        });

        return this.toRequestDto(
          {
            request: created,
            employeeCode: targetEmployee.employeeCode,
            employeeName: targetEmployee.fullName,
            employeeUserId: targetEmployee.userId,
            reportingManagerEmployeeId: targetEmployee.reportingManagerEmployeeId,
            departmentName: null,
            leaveTypeCode: leaveType.code,
            leaveTypeName: leaveType.name,
            isPaid: leaveType.isPaid,
            requiresDocumentAfterDays: leaveType.requiresDocumentAfterDays,
            requestedByName: principal.name,
            decidedByName: null,
            revokedByName: null,
            coveringUserName: null,
          },
          true,
        );
      });
    } catch (err) {
      if (file?.path) {
        await rm(file.path, { force: true }).catch(() => undefined);
      }
      if (committedStorageName) {
        await removePrivateFile(committedStorageName).catch(() => undefined);
      }
      throw err;
    }
  }

  async uploadRequestAttachment(
    principal: AuthenticatedPrincipal,
    id: string,
    file: Express.Multer.File,
    requestId: string,
  ) {
    let committedStorageName: string | null = null;
    try {
      const checksumSha256 = await computeFileSha256(file.path);

      return await this.database.transaction(async (tx) => {
        const repo = createLeaveRepository(tx);
        const req = await repo.findAndLockLeaveRequest(tx, principal.companyId, id);
        if (!req) throw new NotFoundError('Leave request not found.');

        const emp = await repo.findEmployeeById(principal.companyId, req.employeeId);
        if (!emp) throw new NotFoundError('Employee profile not found.');

        const isOwner =
          req.requestedByUserId === principal.userId || emp.userId === principal.userId;
        const isManager = hasPermission(principal, 'hr.leave.manage');
        if (!isOwner && !isManager) {
          throw new ForbiddenError('You cannot upload an attachment to this leave request.');
        }
        if (req.status !== 'pending' && !(req.status === 'approved' && !req.attachmentStorageName)) {
          throw new AppError(
            'ATTACHMENT_IMMUTABLE',
            'Supporting attachments cannot be modified once an approved leave already has one.',
            409,
          );
        }

        const relocated = await relocatePrivateUploadToSubfolder(file.filename, {
          entityName: `${emp.employeeCode}_${emp.fullName}`,
          subfolder: 'hr_leave',
        });
        committedStorageName = relocated.storageName;
        const oldStorageName = req.attachmentStorageName;

        let updated: HrLeaveRequest | null;
        try {
          updated = await repo.updateLeaveRequest(tx, principal.companyId, req.id, req.rowVersion, {
            attachmentStorageName: committedStorageName,
            attachmentOriginalName: file.originalname,
            attachmentMimeType: file.mimetype,
            attachmentSizeBytes: file.size,
            attachmentChecksumSha256: checksumSha256,
          });
        } catch (err) {
          const pg = getPgConstraint(err);
          if (pg.code === '23505' && pg.constraint === 'hr_leave_requests_attachment_dedup_uidx') {
            throw new AppError(
              'DUPLICATE_UPLOAD',
              'This exact supporting document is already attached to an active leave request.',
              409,
            );
          }
          throw err;
        }
        if (!updated) {
          throw new ConflictError('Leave request changed concurrently. Refresh and retry.');
        }

        if (oldStorageName && oldStorageName !== committedStorageName) {
          await removePrivateFile(oldStorageName).catch(() => undefined);
        }

        await this.audit(
          tx,
          principal,
          requestId,
          'hr.leave.attachment_uploaded',
          'hr_leave_request',
          req.id,
          {
            requestNumber: req.requestNumber,
            employeeId: emp.id,
            checksumSha256,
          },
        );

        return {
          id: updated.id,
          requestNumber: updated.requestNumber,
          hasAttachment: Boolean(updated.attachmentStorageName),
          attachmentOriginalName: updated.attachmentOriginalName,
          attachmentMimeType: updated.attachmentMimeType,
          attachmentSizeBytes: updated.attachmentSizeBytes,
          rowVersion: updated.rowVersion,
        };
      });
    } catch (err) {
      if (file?.path) {
        await rm(file.path, { force: true }).catch(() => undefined);
      }
      if (committedStorageName) {
        await removePrivateFile(committedStorageName).catch(() => undefined);
      }
      throw err;
    }
  }

  async resolveAttachmentDownload(
    principal: AuthenticatedPrincipal,
    requestIdParam: string,
    inline: boolean,
    auditRequestId: string,
  ) {
    const repo = createLeaveRepository(this.database);
    const req = await repo.findLeaveRequestById(principal.companyId, requestIdParam);
    if (!req) throw new NotFoundError('Leave request not found.');
    if (!req.attachmentStorageName) {
      throw new NotFoundError('No supporting attachment exists on this leave request.');
    }

    const emp = await repo.findEmployeeById(principal.companyId, req.employeeId);
    if (!emp) throw new NotFoundError('Employee profile not found.');

    const isSelf = emp.userId === principal.userId || req.requestedByUserId === principal.userId;
    const isHrManage = hasPermission(principal, 'hr.leave.manage') || isAdministrator(principal);
    if (!isSelf && !isHrManage) {
      throw new ForbiddenError(
        'Medical and supporting leave attachments may only be downloaded by the employee or HR Leave Managers.',
      );
    }

    if (emp.userId !== principal.userId) {
      await this.audit(
        this.database,
        principal,
        auditRequestId,
        'hr.leave.document_viewed',
        'hr_leave_request',
        req.id,
        {
          requestNumber: req.requestNumber,
          employeeId: emp.id,
          inline,
        },
      );
    }

    return {
      storageName: req.attachmentStorageName,
      originalName: req.attachmentOriginalName ?? `leave-${req.requestNumber}`,
      mimeType: req.attachmentMimeType ?? 'application/octet-stream',
    };
  }

  async listRequests(principal: AuthenticatedPrincipal, rawQuery: unknown) {
    const query = listLeaveRequestsQuerySchema.parse(rawQuery);
    const repo = createLeaveRepository(this.database);
    const callerEmp = await repo.findEmployeeByUserId(principal.companyId, principal.userId);

    const canManage = hasPermission(principal, 'hr.leave.manage') || isAdministrator(principal);
    const canReadAll = canManage || hasPermission(principal, 'hr.leave.read');
    const canTeam = hasPermission(principal, 'hr.leave.team.read') || hasPermission(principal, 'hr.leave.approve');

    if (query.scope === 'all' && !canReadAll) {
      throw new ForbiddenError('You do not have permission to view company-wide leave requests.');
    }
    if (query.scope === 'team' && !canTeam && !canReadAll) {
      throw new ForbiddenError('You do not have permission to view team leave requests.');
    }

    let employeeIdFilter = query.employeeId;
    let managerEmployeeId: string | undefined;

    if (query.scope === 'me') {
      if (!callerEmp) return { items: [], total: 0 };
      employeeIdFilter = callerEmp.id;
    } else if (query.scope === 'team') {
      if (!callerEmp) return { items: [], total: 0 };
      managerEmployeeId = callerEmp.id;
    }

    const res = await repo.listLeaveRequests({
      companyId: principal.companyId,
      status: query.status,
      employeeId: employeeIdFilter,
      managerEmployeeId,
      year: query.year,
      limit: query.limit,
      offset: query.offset,
    });

    return {
      total: res.total,
      items: res.items.map((row) => {
        const isSelf = row.employeeUserId === principal.userId || row.request.requestedByUserId === principal.userId;
        const isDirectMgr = Boolean(callerEmp && row.reportingManagerEmployeeId === callerEmp.id);
        const canSeeReason = isSelf || isDirectMgr || canManage;
        return this.toRequestDto(row, canSeeReason);
      }),
    };
  }

  async getCalendar(principal: AuthenticatedPrincipal, rawQuery: unknown) {
    const query = leaveCalendarQuerySchema.parse(rawQuery);
    const repo = createLeaveRepository(this.database);

    const canManageOrRead =
      hasPermission(principal, 'hr.leave.manage') ||
      hasPermission(principal, 'hr.leave.read') ||
      isAdministrator(principal);
    const canTeam = hasPermission(principal, 'hr.leave.team.read');

    const effectiveScope = query.scope ?? (canManageOrRead ? 'all' : 'team');
    if (effectiveScope === 'all' && !canManageOrRead) {
      throw new ForbiddenError('Company-wide leave calendar requires hr.leave.read.');
    }
    if (effectiveScope === 'team' && !canTeam && !canManageOrRead) {
      throw new ForbiddenError('Team leave calendar requires hr.leave.team.read.');
    }

    let managerEmployeeId: string | undefined;
    if (effectiveScope === 'team') {
      const callerEmp = await repo.findEmployeeByUserId(principal.companyId, principal.userId);
      if (!callerEmp) return { items: [] };
      managerEmployeeId = callerEmp.id;
    }

    const { fromDate, toDate } = monthDateRange(query.year, query.month);
    const rows = await repo.listCalendarEntries({
      companyId: principal.companyId,
      fromDate,
      toDate,
      branchId: query.branchId,
      departmentId: query.departmentId,
      managerEmployeeId,
    });

    // Health-data privacy: non-HR/non-company readers only see generic "On leave"
    const canRevealLeaveType = canManageOrRead;

    return {
      year: query.year,
      month: query.month,
      items: rows.map((r) => ({
        employeeId: r.employeeId,
        employeeCode: r.employeeCode,
        employeeName: r.employeeName,
        departmentName: r.departmentName,
        branchName: r.branchName,
        leaveDate: r.leaveDate,
        session: r.session,
        dayFraction: r.dayFraction,
        status: r.status,
        label: canRevealLeaveType ? r.leaveTypeName : 'On leave',
        leaveTypeCode: canRevealLeaveType ? r.leaveTypeCode : null,
      })),
    };
  }

  async decideRequest(
    principal: AuthenticatedPrincipal,
    id: string,
    rawInput: unknown,
    requestId: string,
  ) {
    const input = decideLeaveRequestSchema.parse(rawInput);
    const { todayIst, currentYear } = getCurrentIstDateAndYear();

    return this.database.transaction(async (tx) => {
      const repo = createLeaveRepository(tx);

      // Peek non-locked request first to resolve calendar dates & lock order cleanly
      const preReq = await repo.findLeaveRequestById(principal.companyId, id);
      if (!preReq) throw new NotFoundError('Leave request not found.');

      const emp = await repo.findEmployeeById(principal.companyId, preReq.employeeId);
      if (!emp) throw new NotFoundError('Employee profile not found.');

      const leaveType = await repo.findLeaveTypeById(principal.companyId, preReq.leaveTypeId);
      if (!leaveType) throw new NotFoundError('Leave type not found.');

      const canManage = hasPermission(principal, 'hr.leave.manage') || isAdministrator(principal);
      if (!canManage) {
        const callerEmp = await repo.findEmployeeByUserId(principal.companyId, principal.userId);
        const isDirectMgr = Boolean(callerEmp && emp.reportingManagerEmployeeId === callerEmp.id);
        if (!isDirectMgr || !hasPermission(principal, 'hr.leave.approve')) {
          throw new ForbiddenError('Only the employee reporting manager or HR Leave Manager may decide this request.');
        }
      }

      const isSelfApproval =
        emp.userId === principal.userId || preReq.requestedByUserId === principal.userId;
      if (isSelfApproval && !isAdministrator(principal)) {
        throw new ForbiddenError('Non-administrators cannot approve or reject their own leave requests.');
      }
      const administratorOverride = isSelfApproval && isAdministrator(principal);

      const yearMonths = getUniqueYearMonths(
        listCalendarDatesBetween(preReq.startDate, preReq.endDate),
      );
      const lockMode: 'shared' | 'exclusive' = input.decision === 'approved' ? 'exclusive' : 'shared';

      if (input.decision === 'approved') {
        if (preReq.leaveYear < currentYear) {
          throw new AppError(
            'LEAVE_YEAR_CLOSED',
            `Leave year ${preReq.leaveYear} is closed and cannot approve leave requests.`,
            409,
          );
        }
        if (
          leaveType.requiresDocumentAfterDays !== null &&
          new Decimal(preReq.totalDays).gt(new Decimal(leaveType.requiresDocumentAfterDays)) &&
          !preReq.attachmentStorageName
        ) {
          throw new AppError(
            'SUPPORTING_DOCUMENT_REQUIRED',
            `${leaveType.name} exceeding ${leaveType.requiresDocumentAfterDays} days requires an uploaded supporting document before approval.`,
            422,
          );
        }
      }

      // Strict Global Lock Order: (1) Month advisory locks -> (2) Balance FOR UPDATE -> (3) Request FOR UPDATE
      await acquireAttendanceMonthLocks(
        tx as unknown as AttendanceTransaction,
        principal.companyId,
        yearMonths,
        lockMode,
      );
      if (input.decision === 'approved') {
        await assertMonthsUnlockedInTx(tx, principal.companyId, yearMonths);
      }

      const bal = await repo.findAndLockBalance(
        tx,
        principal.companyId,
        preReq.employeeId,
        preReq.leaveTypeId,
        preReq.leaveYear,
      );
      if (!bal) throw new ConflictError('Employee leave balance record is missing.');

      const lockedReq = await repo.findAndLockLeaveRequest(tx, principal.companyId, id);
      if (!lockedReq) throw new NotFoundError('Leave request not found.');
      if (lockedReq.status !== 'pending') {
        throw new ConflictError(`Leave request has already been ${lockedReq.status}.`);
      }
      if (lockedReq.rowVersion !== input.expectedVersion) {
        throw new ConflictError('Leave request was modified concurrently. Refresh and retry.');
      }

      const daysRows = await repo.listLeaveDaysByRequestId(principal.companyId, lockedReq.id);
      const fullDates = daysRows
        .filter((d) => !d.isSandwiched && d.session === 'full')
        .map((d) => d.leaveDate);
      const totalDaysDec = new Decimal(lockedReq.totalDays);

      if (input.decision === 'rejected') {
        const nextPending = Decimal.max(
          0,
          new Decimal(bal.pendingDays).minus(totalDaysDec),
        ).toFixed(1);
        await repo.updateBalanceNumbers(tx, principal.companyId, bal.id, {
          pendingDays: nextPending,
        });
        await repo.deactivateLeaveRequestDays(tx, principal.companyId, lockedReq.id);

        const updated = await repo.updateLeaveRequest(
          tx,
          principal.companyId,
          lockedReq.id,
          lockedReq.rowVersion,
          {
            status: 'rejected',
            decidedByUserId: principal.userId,
            decisionReason: input.reason!.trim(),
            decidedAt: new Date(),
          },
        );
        if (!updated) throw new ConflictError('Leave request changed concurrently.');

        if (emp.userId) {
          await createNotificationRepository(tx).create({
            companyId: principal.companyId,
            recipientUserId: emp.userId,
            type: 'hr.leave.rejected',
            severity: 'warning',
            title: `Leave request ${lockedReq.requestNumber} rejected`,
            message: `Your leave request (${lockedReq.startDate} to ${lockedReq.endDate}) was rejected.`,
            link: '/hr/my-leaves',
            targetType: 'hr_leave_request',
            targetId: lockedReq.id,
            dedupKey: `hr-leave-decided:${lockedReq.id}:rejected`,
          });
        }

        await this.audit(tx, principal, requestId, 'hr.leave.rejected', 'hr_leave_request', lockedReq.id, {
          requestNumber: lockedReq.requestNumber,
          employeeId: emp.id,
          leaveTypeCode: leaveType.code,
          ...(administratorOverride ? { administratorOverride: true } : {}),
        });

        return updated;
      }

      // Approval path
      const fullDatesUpToToday = fullDates.filter((d) => d <= todayIst);
      const [overrideConflicts, punchConflicts] = await Promise.all([
        findOverrideConflictsInTx(tx, principal.companyId, emp.id, fullDatesUpToToday),
        countFullDayPunchConflictsInTx(tx, principal.companyId, emp.id, fullDates),
      ]);

      if (overrideConflicts.length > 0) {
        throw new AppError(
          'ATTENDANCE_OVERRIDE_CONFLICT',
          `Cannot approve full-day leave covering ${overrideConflicts.join(', ')}: manual attendance override or approved regularization exists.`,
          409,
        );
      }
      if (punchConflicts.length > 0) {
        throw new AppError(
          'ATTENDANCE_PUNCHES_EXIST_ON_DATE',
          `Cannot approve full-day leave covering ${punchConflicts.join(', ')}: employee has 2+ valid attendance punches.`,
          409,
        );
      }

      // Atomic Workload Handover Check if full-day approved leave covers today or starts <= todayIst + 3 days
      const soonCutoff = addCalendarDays(todayIst, 3);
      const hasFullDayInWindow = daysRows.some(
        (d) =>
          d.session === 'full' &&
          d.leaveDate >= todayIst &&
          d.leaveDate <= soonCutoff,
      );
      if (emp.userId && hasFullDayInWindow) {
        const workload = await adminOpsService.inspectExtendedWorkload(
          principal.companyId,
          emp.userId,
          tx,
        );
        const counts = {
          leads: workload.leads.length,
          reminders: workload.reminders.length,
          designHeadJobs: workload.designHeadJobs.length,
          designEngineerJobs: workload.designEngineerJobs.length,
          boqReviews: workload.boqReviews.length,
          amcContractsManaged: workload.amcContractsManaged.length,
          amcContractsDefaultTech: workload.amcContractsDefaultTech.length,
          amcVisits: workload.amcVisits.length,
          amcTickets: workload.amcTickets.length,
        };
        const totalActiveItems = Object.values(counts).reduce((sum, n) => sum + n, 0);
        if (totalActiveItems > 0 && !input.handover) {
          throw new AppError(
            'ACTIVE_WORKLOAD_REQUIRES_HANDOVER',
            `${emp.fullName} has ${totalActiveItems} active ERP workload item(s) during this leave period. Provide a handover delegate to approve.`,
            409,
            { counts, workload },
          );
        }
        if (totalActiveItems > 0 && input.handover) {
          const handoverInput: LeaveHandoverTxInput = {
            ...input.handover,
            leaveStartDate: lockedReq.startDate,
            leaveEndDate: lockedReq.endDate,
          };
          await executeLeaveHandoverInTx(tx, principal, emp.userId, handoverInput, requestId, {
            markUserOnLeaveRow: false,
            leaveRequestId: lockedReq.id,
          });
        }
      }

      const nextPending = Decimal.max(
        0,
        new Decimal(bal.pendingDays).minus(totalDaysDec),
      ).toFixed(1);
      const nextUsed = new Decimal(bal.usedDays).plus(totalDaysDec).toFixed(1);
      const updatedBal = await repo.updateBalanceNumbers(tx, principal.companyId, bal.id, {
        pendingDays: nextPending,
        usedDays: nextUsed,
      });
      const { postedBalance } = calculateBalanceSummary(updatedBal);

      await repo.insertLedgerEntry(tx, {
        companyId: principal.companyId,
        balanceId: updatedBal.id,
        employeeId: emp.id,
        leaveTypeId: leaveType.id,
        leaveYear: lockedReq.leaveYear,
        entryType: 'request_deduct',
        daysDelta: totalDaysDec.negated().toFixed(1),
        balanceAfter: postedBalance,
        leaveRequestId: lockedReq.id,
        reason: `Approved leave ${lockedReq.requestNumber}`,
        createdByUserId: principal.userId,
      });

      const updatedReq = await repo.updateLeaveRequest(
        tx,
        principal.companyId,
        lockedReq.id,
        lockedReq.rowVersion,
        {
          status: 'approved',
          decidedByUserId: principal.userId,
          decisionReason: input.reason?.trim() || null,
          decidedAt: new Date(),
          coveringUserId:
            input.handover?.coveringEmployeeId ??
            (input.coveringUserId !== undefined ? input.coveringUserId : lockedReq.coveringUserId),
        },
      );
      if (!updatedReq) throw new ConflictError('Leave request changed concurrently.');

      // Recalculate attendance ONLY for dates <= todayIst (never persist future rows)
      const pastOrTodayDates = daysRows
        .map((d) => d.leaveDate)
        .filter((d) => d <= todayIst);
      if (pastOrTodayDates.length > 0) {
        await attendanceService.recomputeEmployeeDatesInTx(
          tx as unknown as AttendanceTransaction,
          principal.companyId,
          emp.id,
          pastOrTodayDates,
          { clearStaleOnLeave: true },
        );
      }

      if (emp.userId) {
        await createNotificationRepository(tx).create({
          companyId: principal.companyId,
          recipientUserId: emp.userId,
          type: 'hr.leave.approved',
          severity: 'info',
          title: `Leave request ${lockedReq.requestNumber} approved`,
          message: `Your ${leaveType.code} leave (${lockedReq.startDate} to ${lockedReq.endDate}, ${lockedReq.totalDays} days) was approved.`,
          link: '/hr/my-leaves',
          targetType: 'hr_leave_request',
          targetId: lockedReq.id,
          dedupKey: `hr-leave-decided:${lockedReq.id}:approved`,
        });
      }

      await this.audit(tx, principal, requestId, 'hr.leave.approved', 'hr_leave_request', lockedReq.id, {
        requestNumber: lockedReq.requestNumber,
        employeeId: emp.id,
        leaveTypeCode: leaveType.code,
        totalDays: lockedReq.totalDays,
        ...(administratorOverride ? { administratorOverride: true } : {}),
      });

      return updatedReq;
    });
  }

  async cancelRequest(
    principal: AuthenticatedPrincipal,
    id: string,
    rawInput: unknown,
    requestId: string,
  ) {
    const input = cancelLeaveRequestSchema.parse(rawInput);

    return this.database.transaction(async (tx) => {
      const repo = createLeaveRepository(tx);
      const preReq = await repo.findLeaveRequestById(principal.companyId, id);
      if (!preReq) throw new NotFoundError('Leave request not found.');

      const emp = await repo.findEmployeeById(principal.companyId, preReq.employeeId);
      const isOwner =
        preReq.requestedByUserId === principal.userId || emp?.userId === principal.userId;
      const canManage = hasPermission(principal, 'hr.leave.manage') || isAdministrator(principal);
      if (!isOwner && !canManage) {
        throw new ForbiddenError('Only the requester or HR Leave Manager may cancel this request.');
      }

      const yearMonths = getUniqueYearMonths(
        listCalendarDatesBetween(preReq.startDate, preReq.endDate),
      );
      await acquireAttendanceMonthLocks(
        tx as unknown as AttendanceTransaction,
        principal.companyId,
        yearMonths,
        'shared',
      );

      const bal = await repo.findAndLockBalance(
        tx,
        principal.companyId,
        preReq.employeeId,
        preReq.leaveTypeId,
        preReq.leaveYear,
      );
      if (!bal) throw new ConflictError('Leave balance row is missing.');

      const lockedReq = await repo.findAndLockLeaveRequest(tx, principal.companyId, id);
      if (!lockedReq) throw new NotFoundError('Leave request not found.');
      if (lockedReq.status !== 'pending') {
        throw new ConflictError(`Only pending leave requests can be cancelled (status is "${lockedReq.status}").`);
      }
      if (lockedReq.rowVersion !== input.expectedVersion) {
        throw new ConflictError('Leave request changed concurrently. Refresh and retry.');
      }

      const nextPending = Decimal.max(
        0,
        new Decimal(bal.pendingDays).minus(new Decimal(lockedReq.totalDays)),
      ).toFixed(1);
      await repo.updateBalanceNumbers(tx, principal.companyId, bal.id, {
        pendingDays: nextPending,
      });
      await repo.deactivateLeaveRequestDays(tx, principal.companyId, lockedReq.id);

      const updated = await repo.updateLeaveRequest(
        tx,
        principal.companyId,
        lockedReq.id,
        lockedReq.rowVersion,
        { status: 'cancelled' },
      );
      if (!updated) throw new ConflictError('Leave request changed concurrently.');

      await this.audit(tx, principal, requestId, 'hr.leave.cancelled', 'hr_leave_request', lockedReq.id, {
        requestNumber: lockedReq.requestNumber,
        employeeId: lockedReq.employeeId,
      });

      return updated;
    });
  }

  async revokeRequest(
    principal: AuthenticatedPrincipal,
    id: string,
    rawInput: unknown,
    requestId: string,
  ) {
    const input = revokeLeaveRequestSchema.parse(rawInput);
    const { todayIst, currentYear } = getCurrentIstDateAndYear();

    return this.database.transaction(async (tx) => {
      const repo = createLeaveRepository(tx);
      const preReq = await repo.findLeaveRequestById(principal.companyId, id);
      if (!preReq) throw new NotFoundError('Leave request not found.');

      const emp = await repo.findEmployeeById(principal.companyId, preReq.employeeId);
      if (!emp) throw new NotFoundError('Employee profile not found.');

      const leaveType = await repo.findLeaveTypeById(principal.companyId, preReq.leaveTypeId);
      if (!leaveType) throw new NotFoundError('Leave type not found.');

      const canManage = hasPermission(principal, 'hr.leave.manage') || isAdministrator(principal);
      if (!canManage) {
        const callerEmp = await repo.findEmployeeByUserId(principal.companyId, principal.userId);
        const isDirectMgr = Boolean(callerEmp && emp.reportingManagerEmployeeId === callerEmp.id);
        if (!isDirectMgr || !hasPermission(principal, 'hr.leave.approve')) {
          throw new ForbiddenError('Only the reporting manager or HR Leave Manager may revoke approved leave.');
        }
      }

      if (emp.userId === principal.userId && !isAdministrator(principal)) {
        throw new ForbiddenError('Non-administrators cannot revoke their own approved leave.');
      }

      if (preReq.leaveYear < currentYear) {
        throw new AppError(
          'LEAVE_YEAR_CLOSED',
          `Leave year ${preReq.leaveYear} is closed and approved leaves cannot be revoked.`,
          409,
        );
      }

      const yearMonths = getUniqueYearMonths(
        listCalendarDatesBetween(preReq.startDate, preReq.endDate),
      );
      await acquireAttendanceMonthLocks(
        tx as unknown as AttendanceTransaction,
        principal.companyId,
        yearMonths,
        'exclusive',
      );
      await assertMonthsUnlockedInTx(tx, principal.companyId, yearMonths);

      const bal = await repo.findAndLockBalance(
        tx,
        principal.companyId,
        preReq.employeeId,
        preReq.leaveTypeId,
        preReq.leaveYear,
      );
      if (!bal) throw new ConflictError('Leave balance row is missing.');

      const lockedReq = await repo.findAndLockLeaveRequest(tx, principal.companyId, id);
      if (!lockedReq) throw new NotFoundError('Leave request not found.');
      if (lockedReq.status !== 'approved') {
        throw new ConflictError(`Only approved leave requests can be revoked (status is "${lockedReq.status}").`);
      }
      if (lockedReq.rowVersion !== input.expectedVersion) {
        throw new ConflictError('Leave request changed concurrently. Refresh and retry.');
      }

      const daysRows = await repo.listLeaveDaysByRequestId(principal.companyId, lockedReq.id);
      const totalDaysDec = new Decimal(lockedReq.totalDays);

      const nextUsed = Decimal.max(0, new Decimal(bal.usedDays).minus(totalDaysDec)).toFixed(1);
      const updatedBal = await repo.updateBalanceNumbers(tx, principal.companyId, bal.id, {
        usedDays: nextUsed,
      });
      const { postedBalance } = calculateBalanceSummary(updatedBal);

      await repo.insertLedgerEntry(tx, {
        companyId: principal.companyId,
        balanceId: updatedBal.id,
        employeeId: emp.id,
        leaveTypeId: leaveType.id,
        leaveYear: lockedReq.leaveYear,
        entryType: 'request_refund',
        daysDelta: totalDaysDec.toFixed(1),
        balanceAfter: postedBalance,
        leaveRequestId: lockedReq.id,
        reason: `Revoked leave ${lockedReq.requestNumber}: ${input.revokeReason}`,
        createdByUserId: principal.userId,
      });

      await repo.deactivateLeaveRequestDays(tx, principal.companyId, lockedReq.id);

      const updatedReq = await repo.updateLeaveRequest(
        tx,
        principal.companyId,
        lockedReq.id,
        lockedReq.rowVersion,
        {
          status: 'revoked',
          revokedByUserId: principal.userId,
          revokeReason: input.revokeReason.trim(),
          revokedAt: new Date(),
        },
      );
      if (!updatedReq) throw new ConflictError('Leave request changed concurrently.');

      // Recalculate attendance ONLY for dates <= todayIst (reverting on_leave cleanly)
      const pastOrTodayDates = daysRows
        .map((d) => d.leaveDate)
        .filter((d) => d <= todayIst);
      if (pastOrTodayDates.length > 0) {
        await attendanceService.recomputeEmployeeDatesInTx(
          tx as unknown as AttendanceTransaction,
          principal.companyId,
          emp.id,
          pastOrTodayDates,
          { clearStaleOnLeave: true },
        );
      }

      if (emp.userId) {
        await createNotificationRepository(tx).create({
          companyId: principal.companyId,
          recipientUserId: emp.userId,
          type: 'hr.leave.revoked',
          severity: 'warning',
          title: `Approved leave ${lockedReq.requestNumber} revoked`,
          message: `Your approved leave (${lockedReq.startDate} to ${lockedReq.endDate}) was revoked.`,
          link: '/hr/my-leaves',
          targetType: 'hr_leave_request',
          targetId: lockedReq.id,
          dedupKey: `hr-leave-revoked:${lockedReq.id}`,
        });
      }

      await this.audit(tx, principal, requestId, 'hr.leave.revoked', 'hr_leave_request', lockedReq.id, {
        requestNumber: lockedReq.requestNumber,
        employeeId: emp.id,
        leaveTypeCode: leaveType.code,
        totalDays: lockedReq.totalDays,
        ...(emp.userId === principal.userId && isAdministrator(principal)
          ? { administratorOverride: true }
          : {}),
      });

      return updatedReq;
    });
  }

  /**
   * Called transactionally when transitioning an HR employee to `employment_status = 'exited'`.
   * Blocks on pending or exit-date-straddling approved leaves, and auto-revokes purely post-exit leaves.
   */
  async handleEmployeeExitInTx(
    tx: LeaveTransaction,
    principal: AuthenticatedPrincipal,
    employeeId: string,
    exitDate: string,
    requestId: string,
  ): Promise<{ autoRevokedCount: number }> {
    const repo = createLeaveRepository(tx);
    const activeRequests = await repo.listEmployeeRequestsForExitCheck(principal.companyId, employeeId);
    if (activeRequests.length === 0) {
      return { autoRevokedCount: 0 };
    }

    const pending = activeRequests.filter((r) => r.status === 'pending');
    if (pending.length > 0) {
      throw new AppError(
        'PENDING_LEAVE_REQUESTS_EXIST',
        `Cannot mark employee exited: ${pending.length} pending leave request(s) remain (${pending.map((p) => p.requestNumber).slice(0, 10).join(', ')}). Reject or cancel them first.`,
        409,
        { pendingRequestNumbers: pending.map((p) => p.requestNumber) },
      );
    }

    const straddling = activeRequests.filter(
      (r) => r.status === 'approved' && r.startDate <= exitDate && r.endDate > exitDate,
    );
    if (straddling.length > 0) {
      throw new AppError(
        'APPROVED_LEAVE_STRADDLES_EXIT_DATE',
        `Cannot mark employee exited on ${exitDate}: approved leave ${straddling[0]!.requestNumber} spans past exit date (${straddling[0]!.startDate} to ${straddling[0]!.endDate}). Revoke it or adjust exit date first.`,
        409,
        { straddlingRequestNumbers: straddling.map((s) => s.requestNumber) },
      );
    }

    const postExitApproved = activeRequests.filter(
      (r) => r.status === 'approved' && r.startDate > exitDate,
    );
    if (postExitApproved.length === 0) {
      return { autoRevokedCount: 0 };
    }

    const allYearMonths = getUniqueYearMonths(
      postExitApproved.flatMap((r) => listCalendarDatesBetween(r.startDate, r.endDate)),
    );
    await acquireAttendanceMonthLocks(
      tx as unknown as AttendanceTransaction,
      principal.companyId,
      allYearMonths,
      'exclusive',
    );
    await assertMonthsUnlockedInTx(tx, principal.companyId, allYearMonths);

    const yearsTouched = Array.from(new Set(postExitApproved.map((r) => r.leaveYear)));
    const allLockedBalances = await repo.listAndLockBalancesByYearSorted(
      tx,
      principal.companyId,
      yearsTouched,
    );
    const balanceMap = new Map(
      allLockedBalances
        .filter((b) => b.employeeId === employeeId)
        .map((b) => [`${b.leaveTypeId}:${b.leaveYear}`, b]),
    );

    const { todayIst } = getCurrentIstDateAndYear();
    const revokeReason = `Auto-revoked: employee exited on ${exitDate}`;

    // Lock requests in ascending id order
    for (const item of postExitApproved) {
      const lockedReq = await repo.findAndLockLeaveRequest(tx, principal.companyId, item.id);
      if (!lockedReq || lockedReq.status !== 'approved') continue;

      const bal = balanceMap.get(`${lockedReq.leaveTypeId}:${lockedReq.leaveYear}`);
      if (!bal) throw new ConflictError('Leave balance row is missing during exit cleanup.');

      const refundDec = new Decimal(lockedReq.totalDays);
      const nextUsed = Decimal.max(0, new Decimal(bal.usedDays).minus(refundDec)).toFixed(1);
      const updatedBal = await repo.updateBalanceNumbers(tx, principal.companyId, bal.id, {
        usedDays: nextUsed,
      });
      balanceMap.set(`${lockedReq.leaveTypeId}:${lockedReq.leaveYear}`, updatedBal);
      const { postedBalance } = calculateBalanceSummary(updatedBal);

      await repo.insertLedgerEntry(tx, {
        companyId: principal.companyId,
        balanceId: updatedBal.id,
        employeeId,
        leaveTypeId: lockedReq.leaveTypeId,
        leaveYear: lockedReq.leaveYear,
        entryType: 'request_refund',
        daysDelta: refundDec.toFixed(1),
        balanceAfter: postedBalance,
        leaveRequestId: lockedReq.id,
        reason: revokeReason,
        createdByUserId: principal.userId,
      });

      await repo.deactivateLeaveRequestDays(tx, principal.companyId, lockedReq.id);
      const daysRows = await repo.listLeaveDaysByRequestId(principal.companyId, lockedReq.id);

      await repo.updateLeaveRequest(tx, principal.companyId, lockedReq.id, lockedReq.rowVersion, {
        status: 'revoked',
        revokedByUserId: principal.userId,
        revokeReason,
        revokedAt: new Date(),
      });

      const pastOrTodayDates = daysRows.map((d) => d.leaveDate).filter((d) => d <= todayIst);
      if (pastOrTodayDates.length > 0) {
        await attendanceService.recomputeEmployeeDatesInTx(
          tx as unknown as AttendanceTransaction,
          principal.companyId,
          employeeId,
          pastOrTodayDates,
          { clearStaleOnLeave: true },
        );
      }

      await this.audit(
        tx,
        principal,
        requestId,
        'hr.leave.auto_revoked_on_exit',
        'hr_leave_request',
        lockedReq.id,
        {
          requestNumber: lockedReq.requestNumber,
          employeeId,
          exitDate,
          totalDays: lockedReq.totalDays,
        },
      );
    }

    return { autoRevokedCount: postExitApproved.length };
  }

  private toRequestDto(
    row: {
      request: HrLeaveRequest;
      employeeCode: string;
      employeeName: string;
      employeeUserId: string | null;
      reportingManagerEmployeeId: string | null;
      departmentName: string | null;
      leaveTypeCode: string;
      leaveTypeName: string;
      isPaid: boolean;
      requiresDocumentAfterDays: string | null;
      requestedByName: string | null;
      decidedByName: string | null;
      revokedByName: string | null;
      coveringUserName: string | null;
    },
    includeReason: boolean,
  ) {
    const r = row.request;
    const requiresDocument =
      row.requiresDocumentAfterDays !== null &&
      new Decimal(r.totalDays).gt(new Decimal(row.requiresDocumentAfterDays));

    return {
      id: r.id,
      companyId: r.companyId,
      requestNumber: r.requestNumber,
      employeeId: r.employeeId,
      employeeCode: row.employeeCode,
      employeeName: row.employeeName,
      employeeUserId: row.employeeUserId,
      departmentName: row.departmentName,
      leaveTypeId: r.leaveTypeId,
      leaveTypeCode: row.leaveTypeCode,
      leaveTypeName: row.leaveTypeName,
      isPaid: row.isPaid,
      leaveYear: r.leaveYear,
      startDate: r.startDate,
      endDate: r.endDate,
      startSession: r.startSession,
      endSession: r.endSession,
      totalDays: r.totalDays,
      sandwichedDays: r.sandwichedDays,
      status: r.status,
      coveringUserId: r.coveringUserId,
      coveringUserName: row.coveringUserName,
      hasAttachment: Boolean(r.attachmentStorageName),
      attachmentOriginalName: r.attachmentOriginalName,
      attachmentMimeType: r.attachmentMimeType,
      attachmentSizeBytes: r.attachmentSizeBytes,
      requiresDocument,
      ...(includeReason ? { reason: r.reason } : {}),
      requestedByUserId: r.requestedByUserId,
      requestedByName: row.requestedByName,
      decidedByUserId: r.decidedByUserId,
      decidedByName: row.decidedByName,
      decisionReason: r.decisionReason,
      decidedAt: r.decidedAt,
      revokedByUserId: r.revokedByUserId,
      revokedByName: row.revokedByName,
      revokeReason: r.revokeReason,
      revokedAt: r.revokedAt,
      rowVersion: r.rowVersion,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    };
  }
}

export const leaveService = new LeaveService();
