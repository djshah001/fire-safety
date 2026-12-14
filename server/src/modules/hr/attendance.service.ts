import { createHash } from 'node:crypto';
import { readFile, rm } from 'node:fs/promises';
import {
  AppError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from '../../core/errors/appError.js';
import { logger } from '../../core/logger/logger.js';
import { isAdministrator } from '../../core/security/administrator.js';
import type {
  HrDailyAttendanceStatus,
  HrLeaveSession,
} from '../../infrastructure/database/schema/hr.js';
import { db, type Database, type DatabaseExecutor } from '../../infrastructure/database/db.js';
import { relocatePrivateUploadToSubfolder } from '../../infrastructure/storage/folderResolver.js';
import type { UploadedFileLike } from '../../infrastructure/storage/localFileStorage.js';
import { AmcRepository } from '../amc/amc.repository.js';
import { assertAmcContractScope } from '../amc/amcScope.js';
import { hasPermission } from '../auth/auth.middleware.js';
import type { AuthenticatedPrincipal } from '../auth/auth.types.js';
import { recordAuditEvent } from '../platform/auditWriter.js';
import {
  getActiveWorkWeekDays,
  getBusinessDayString,
  isUserOnLeaveOnDate,
} from '../platform/platform.businessDays.js';
import { platformRepository } from '../platform/platform.repository.js';
import {
  addDaysToIsoDate,
  computeDailyAttendance,
  computeMonthlySummary,
  getIstCalendarParts,
  parseIstDateTimeToUtc,
  resolveAttendanceDate,
  type ApprovedLeaveDayRule,
  type AttendanceShiftRule,
} from './attendance.calculator.js';
import {
  createAttendanceRepository,
  formatYearMonthKey,
  type AttendanceTransaction,
} from './attendance.repository.js';
import { createLeaveRepository } from './leave.repository.js';
import { createPayrollRepository } from './payroll.repository.js';
import type {
  CreateRegularizationInput,
  DayOverrideInput,
  DecideRegularizationInput,
  FieldPunchInput,
  ManualPunchInput,
  MusterQueryInput,
  RecalculateMonthInput,
  RegularizationListQueryInput,
} from './attendance.schemas.js';

const RECALC_CHUNK_SIZE = 50;
const FIELD_PUNCH_IDEMPOTENCY_ACTION = 'hr.field_punch';

const FALLBACK_SHIFT_RULE: AttendanceShiftRule & { code: string; name: string; lateMarksPerHalfDay: number } = {
  id: null,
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
};

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function getMonthCalendarRange(year: number, month: number): {
  year: number;
  month: number;
  yearMonth: string;
  monthStart: string;
  monthEnd: string;
  daysInMonth: number;
  dates: string[];
} {
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const ym = formatYearMonthKey(year, month);
  const dates: string[] = [];
  for (let d = 1; d <= daysInMonth; d += 1) {
    dates.push(`${ym}-${pad2(d)}`);
  }
  return {
    year,
    month,
    yearMonth: ym,
    monthStart: dates[0]!,
    monthEnd: dates[dates.length - 1]!,
    daysInMonth,
    dates,
  };
}

function getWeekdayCodeIst(isoDate: string): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short',
  }).format(new Date(`${isoDate}T12:00:00+05:30`));
}

function parseYearMonthFromIsoDate(isoDate: string): { year: number; month: number; yearMonth: string } {
  const year = Number(isoDate.slice(0, 4));
  const month = Number(isoDate.slice(5, 7));
  return { year, month, yearMonth: formatYearMonthKey(year, month) };
}

function resolveEffectiveShift<
  TShift extends AttendanceShiftRule & { id: string; code: string; name: string; isDefault: boolean; isActive: boolean; lateMarksPerHalfDay: number },
>(shifts: readonly TShift[], preferredShiftId: string | null) {
  if (preferredShiftId) {
    const matched = shifts.find((s) => s.id === preferredShiftId);
    if (matched) return matched;
  }
  const activeDefault = shifts.find((s) => s.isDefault && s.isActive);
  if (activeDefault) return activeDefault;
  const firstActive = shifts.find((s) => s.isActive);
  if (firstActive) return firstActive;
  return FALLBACK_SHIFT_RULE;
}

function toPunchDto(row: {
  id: string;
  employeeId: string;
  punchedAt: Date;
  attendanceDate: string;
  isDebounced: boolean;
  direction: string;
  source: string;
  deviceLabel: string | null;
  projectId: string | null;
  amcVisitId: string | null;
  latitude: string | null;
  longitude: string | null;
  locationAccuracyMeters: number | null;
  hasPhoto: boolean;
  regularizationId: string | null;
  notes: string | null;
  createdAt: Date;
}) {
  return {
    id: row.id,
    employeeId: row.employeeId,
    punchedAt: row.punchedAt.toISOString(),
    attendanceDate: row.attendanceDate,
    isDebounced: row.isDebounced,
    direction: row.direction,
    source: row.source,
    deviceLabel: row.deviceLabel,
    projectId: row.projectId,
    amcVisitId: row.amcVisitId,
    latitude: row.latitude !== null ? Number(row.latitude) : null,
    longitude: row.longitude !== null ? Number(row.longitude) : null,
    locationAccuracyMeters: row.locationAccuracyMeters,
    hasPhoto: row.hasPhoto,
    regularizationId: row.regularizationId,
    notes: row.notes,
    createdAt: row.createdAt.toISOString(),
  };
}

function toDailyAttendanceDto(row: {
  id?: string;
  employeeId: string;
  attendanceDate: string;
  shiftId: string | null;
  status: string;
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
  overriddenByName?: string | null;
  overriddenAt: Date | null;
  rowVersion?: number;
}) {
  return {
    id: row.id ?? null,
    employeeId: row.employeeId,
    attendanceDate: row.attendanceDate,
    shiftId: row.shiftId,
    status: row.status as HrDailyAttendanceStatus,
    firstInAt: row.firstInAt ? row.firstInAt.toISOString() : null,
    lastOutAt: row.lastOutAt ? row.lastOutAt.toISOString() : null,
    grossMinutes: row.grossMinutes,
    workedMinutes: row.workedMinutes,
    lateMinutes: row.lateMinutes,
    earlyExitMinutes: row.earlyExitMinutes,
    overtimeMinutes: row.overtimeMinutes,
    punchCount: row.punchCount,
    isLate: row.isLate,
    workedOnHoliday: row.workedOnHoliday,
    workedOnWeekOff: row.workedOnWeekOff,
    approvedRegularizationId: row.approvedRegularizationId,
    leaveDayFraction: row.leaveDayFraction ?? '0.0',
    paidLeaveFraction: row.paidLeaveFraction ?? '0.0',
    unpaidLeaveFraction: row.unpaidLeaveFraction ?? '0.0',
    isManualOverride: row.isManualOverride,
    overrideReason: row.overrideReason,
    overriddenByUserId: row.overriddenByUserId,
    overriddenByName: row.overriddenByName ?? null,
    overriddenAt: row.overriddenAt ? row.overriddenAt.toISOString() : null,
    rowVersion: row.rowVersion ?? 1,
  };
}

function computeLeaveFractionsForOverlay(
  hrLeaveDays: ReadonlyArray<ApprovedLeaveDayRule>,
  isHoliday: boolean,
  isWeekOff: boolean,
  manualIsOnLeave: boolean,
): {
  isFullHrLeave: boolean;
  leaveDayFraction: string;
  paidLeaveFraction: string;
  unpaidLeaveFraction: string;
} {
  if (isHoliday || isWeekOff) {
    return {
      isFullHrLeave: false,
      leaveDayFraction: '0.0',
      paidLeaveFraction: '0.0',
      unpaidLeaveFraction: '0.0',
    };
  }
  if (hrLeaveDays.length === 0) {
    return manualIsOnLeave
      ? {
          isFullHrLeave: false,
          leaveDayFraction: '1.0',
          paidLeaveFraction: '1.0',
          unpaidLeaveFraction: '0.0',
        }
      : {
          isFullHrLeave: false,
          leaveDayFraction: '0.0',
          paidLeaveFraction: '0.0',
          unpaidLeaveFraction: '0.0',
        };
  }
  let paidTenths = 0;
  let unpaidTenths = 0;
  let hasFull = false;
  let hasFirstHalf = false;
  let hasSecondHalf = false;
  for (const l of hrLeaveDays) {
    const tenths = l.session === 'full' ? 10 : 5;
    if (l.session === 'full') hasFull = true;
    if (l.session === 'first_half') hasFirstHalf = true;
    if (l.session === 'second_half') hasSecondHalf = true;
    if (l.isPaid) paidTenths += tenths;
    else unpaidTenths += tenths;
  }
  paidTenths = Math.min(10, paidTenths);
  unpaidTenths = Math.min(10 - paidTenths, unpaidTenths);
  const totalTenths = paidTenths + unpaidTenths;
  return {
    isFullHrLeave: hasFull || (hasFirstHalf && hasSecondHalf) || totalTenths >= 10,
    leaveDayFraction: (totalTenths / 10).toFixed(1),
    paidLeaveFraction: (paidTenths / 10).toFixed(1),
    unpaidLeaveFraction: (unpaidTenths / 10).toFixed(1),
  };
}

function buildMonthLockDto(
  row: {
    id: string;
    year: number;
    month: number;
    status: string;
    lockedByUserId: string | null;
    lockedAt: Date | null;
    unlockedByUserId: string | null;
    unlockedAt: Date | null;
    unlockReason: string | null;
    rowVersion: number;
  } | null,
  year: number,
  month: number,
  lockedByName?: string | null,
) {
  if (!row) {
    return {
      year,
      month,
      status: 'open' as const,
      lockedByUserId: null,
      lockedByName: null,
      lockedAt: null,
      unlockedByUserId: null,
      unlockedAt: null,
      unlockReason: null,
      rowVersion: 1,
    };
  }
  return {
    year: row.year,
    month: row.month,
    status: row.status as 'open' | 'locked',
    lockedByUserId: row.lockedByUserId,
    lockedByName: lockedByName ?? null,
    lockedAt: row.lockedAt ? row.lockedAt.toISOString() : null,
    unlockedByUserId: row.unlockedByUserId,
    unlockedAt: row.unlockedAt ? row.unlockedAt.toISOString() : null,
    unlockReason: row.unlockReason,
    rowVersion: row.rowVersion,
  };
}

export class AttendanceService {
  constructor(private readonly database: Database = db) {}

  private async audit(
    tx: AttendanceTransaction,
    principal: AuthenticatedPrincipal,
    requestId: string,
    action: string,
    targetType: string,
    targetId: string | null,
    metadata: Record<string, unknown> = {},
  ) {
    await recordAuditEvent(tx, {
      companyId: principal.companyId,
      actorUserId: principal.userId,
      action,
      targetType,
      targetId,
      requestId,
      metadata,
    });
  }

  private async assertProjectOrAmcScope(
    principal: AuthenticatedPrincipal,
    projectId?: string,
    amcVisitId?: string,
  ) {
    if (projectId && amcVisitId) {
      throw new AppError(
        'VALIDATION_ERROR',
        'Select either a Project or an AMC Visit, not both.',
        422,
      );
    }

    const repo = createAttendanceRepository(this.database);
    if (projectId) {
      const { project, isMember } = await repo.findProjectAndMembership(
        principal.companyId,
        projectId,
        principal.userId,
      );
      if (!project) {
        throw new NotFoundError('Selected project was not found.');
      }
      if (!isAdministrator(principal) && !isMember) {
        throw new ForbiddenError('Forbidden: you are not assigned to this project.');
      }
    }

    if (amcVisitId) {
      const visit = await repo.findAmcVisitForPunch(principal.companyId, amcVisitId);
      if (!visit) {
        throw new NotFoundError('Selected AMC visit was not found.');
      }
      if (visit.assignedTechnicianUserId !== principal.userId) {
        await assertAmcContractScope(new AmcRepository(this.database), principal, visit.amcContractId);
      }
    }
  }

  private async assertMonthNotLockedInTx(
    tx: AttendanceTransaction,
    companyId: string,
    year: number,
    month: number,
  ) {
    const repo = createAttendanceRepository(tx);
    const lock = await repo.findMonthLock(companyId, year, month);
    if (lock && lock.status === 'locked') {
      throw new AppError(
        'ATTENDANCE_MONTH_LOCKED',
        `Attendance for ${formatYearMonthKey(year, month)} is locked and cannot be modified until unlocked.`,
        409,
        { year, month },
      );
    }
  }

  /**
   * Pre-Multer validation hook for field check-in uploads (B-37):
   * Rejects unlinked/exited callers, locked months, and out-of-scope Project/AMC references
   * before streaming any photo bytes into `.staging/`.
   */
  async assertFieldPunchPreValidation(
    principal: AuthenticatedPrincipal,
    projectId?: string,
    amcVisitId?: string,
  ) {
    const repo = createAttendanceRepository(this.database);
    const emp = await repo.findEmployeeAttendanceProfileByUserId(
      principal.companyId,
      principal.userId,
    );
    if (!emp) {
      throw new AppError(
        'HR_PROFILE_NOT_LINKED',
        'Your user account is not linked to an HR employee profile. Contact HR to link your profile before punching.',
        403,
      );
    }
    if (emp.employmentStatus === 'exited') {
      throw new AppError(
        'EMPLOYEE_EXITED',
        'Exited employees cannot record attendance punches.',
        409,
      );
    }

    const shifts = await repo.listCompanyShifts(principal.companyId);
    const effectiveShift = resolveEffectiveShift(shifts, emp.defaultShiftId);
    const now = new Date();
    const attendanceDate = resolveAttendanceDate(now, effectiveShift);
    const { year, month } = parseYearMonthFromIsoDate(attendanceDate);
    const monthLock = await repo.findMonthLock(principal.companyId, year, month);
    if (monthLock && monthLock.status === 'locked') {
      throw new AppError(
        'ATTENDANCE_MONTH_LOCKED',
        `Attendance for ${formatYearMonthKey(year, month)} is locked.`,
        409,
        { year, month },
      );
    }

    await this.assertProjectOrAmcScope(principal, projectId, amcVisitId);
  }

  async recomputeSingleEmployeeDayInTx(
    tx: AttendanceTransaction,
    companyId: string,
    employeeId: string,
    attendanceDate: string,
    options: { forceOverwriteManual?: boolean; clearStaleOnLeave?: boolean } = {},
  ) {
    const repo = createAttendanceRepository(tx);
    const leaveRepo = createLeaveRepository(tx);
    const [emp, shifts, holidayDates, existingDaily, approvedLeaveDays] = await Promise.all([
      repo.findEmployeeAttendanceProfileById(companyId, employeeId),
      repo.listCompanyShifts(companyId),
      platformRepository.listActiveHolidayDates(
        companyId,
        { fromDate: attendanceDate, toDate: attendanceDate },
        tx,
      ),
      repo.findDailyAttendanceWithDetails(companyId, employeeId, attendanceDate),
      leaveRepo.listEmployeeApprovedLeaveDatesInRange(
        companyId,
        [employeeId],
        attendanceDate,
        attendanceDate,
      ),
    ]);
    if (!emp) {
      throw new NotFoundError('HR employee profile not found.');
    }

    const shift = resolveEffectiveShift(shifts, emp.defaultShiftId);
    const windowStart = new Date(`${addDaysToIsoDate(attendanceDate, -1)}T00:00:00+05:30`);
    const windowEnd = new Date(`${addDaysToIsoDate(attendanceDate, 2)}T00:00:00+05:30`);
    const rawPunches = await repo.listRawPunchesForWindow(
      companyId,
      [employeeId],
      windowStart,
      windowEnd,
    );

    const dayPunches = rawPunches.filter(
      (p) => resolveAttendanceDate(p.punchedAt, shift) === attendanceDate,
    );
    const todayIst = getBusinessDayString(new Date());
    const workWeekSet = new Set<string>(getActiveWorkWeekDays());
    const isHoliday = holidayDates.has(attendanceDate);
    const isWeekOff = !workWeekSet.has(getWeekdayCodeIst(attendanceDate));
    const isOnLeave =
      emp.userId !== null &&
      isUserOnLeaveOnDate(
        {
          isOnLeave: Boolean(emp.isOnLeave),
          leaveStartDate: emp.leaveStartDate ?? null,
          leaveEndDate: emp.leaveEndDate ?? null,
        },
        attendanceDate,
      );
    const hrLeaveDays: ApprovedLeaveDayRule[] = approvedLeaveDays.map((l) => ({
      session: l.session as HrLeaveSession,
      isPaid: l.isPaid,
    }));

    const computed = computeDailyAttendance({
      attendanceDate,
      todayIst,
      shift,
      punches: dayPunches.map((p) => ({ id: p.id, punchedAt: p.punchedAt })),
      isHoliday,
      isWeekOff,
      isOnLeave,
      hrLeaveDays,
      existingRow: existingDaily
        ? {
            status: existingDaily.row.status as HrDailyAttendanceStatus,
            isManualOverride: existingDaily.row.isManualOverride,
            overrideReason: existingDaily.row.overrideReason,
            overriddenByUserId: existingDaily.row.overriddenByUserId,
            overriddenAt: existingDaily.row.overriddenAt,
            approvedRegularizationId: existingDaily.row.approvedRegularizationId,
            approvedRegularizationStatus: existingDaily.approvedRegularizationStatus as
              | 'present'
              | 'half_day'
              | 'on_duty'
              | null,
          }
        : null,
      forceOverwriteManual: options.forceOverwriteManual,
      clearStaleOnLeave: options.clearStaleOnLeave,
    });

    for (const item of computed.debouncedPunches) {
      const original = dayPunches.find((p) => p.id === item.punch.id);
      if (
        original &&
        (original.attendanceDate !== attendanceDate || original.isDebounced !== item.isDebounced)
      ) {
        await repo.updatePunchDerivedFields(companyId, original.id, {
          attendanceDate,
          isDebounced: item.isDebounced,
        });
      }
    }

    const now = new Date();
    const saved = await repo.upsertDailyAttendance({
      companyId,
      employeeId,
      attendanceDate,
      shiftId: computed.shiftId,
      status: computed.status,
      firstInAt: computed.firstInAt,
      lastOutAt: computed.lastOutAt,
      grossMinutes: computed.grossMinutes,
      workedMinutes: computed.workedMinutes,
      lateMinutes: computed.lateMinutes,
      earlyExitMinutes: computed.earlyExitMinutes,
      overtimeMinutes: computed.overtimeMinutes,
      punchCount: computed.punchCount,
      isLate: computed.isLate,
      workedOnHoliday: computed.workedOnHoliday,
      workedOnWeekOff: computed.workedOnWeekOff,
      approvedRegularizationId: computed.approvedRegularizationId,
      leaveDayFraction: computed.leaveDayFraction,
      paidLeaveFraction: computed.paidLeaveFraction,
      unpaidLeaveFraction: computed.unpaidLeaveFraction,
      isManualOverride: computed.isManualOverride,
      overrideReason: computed.overrideReason,
      overriddenByUserId: computed.overriddenByUserId,
      overriddenAt: computed.overriddenAt,
      computedAt: now,
    });

    return toDailyAttendanceDto(saved);
  }

  async recomputeEmployeeDatesInTx(
    tx: AttendanceTransaction,
    companyId: string,
    employeeId: string,
    dates: readonly string[],
    options: { clearStaleOnLeave?: boolean; forceOverwriteManual?: boolean } = {},
  ): Promise<void> {
    const todayIst = getBusinessDayString(new Date());
    const targetDates = Array.from(new Set(dates))
      .filter((d) => d <= todayIst)
      .sort();
    for (const dateStr of targetDates) {
      await this.recomputeSingleEmployeeDayInTx(tx, companyId, employeeId, dateStr, options);
    }
  }

  async recordFieldPunch(
    principal: AuthenticatedPrincipal,
    input: FieldPunchInput,
    file: UploadedFileLike | undefined,
    idempotencyKeyHeader: string | undefined,
    requestId: string,
  ): Promise<{ status: number; body: Record<string, unknown>; replayed: boolean }> {
    const idempotencyKey = idempotencyKeyHeader?.trim() || null;
    if (idempotencyKey && idempotencyKey.length > 100) {
      if (file) await rm(file.path, { force: true }).catch(() => undefined);
      throw new AppError('VALIDATION_ERROR', 'Idempotency-Key exceeds 100 characters.', 422);
    }

    let movedAbsolutePath: string | null = null;
    try {
      let fileBuffer: Buffer | null = null;
      let fileSha256: string | null = null;
      if (file) {
        fileBuffer = await readFile(file.path);
        fileSha256 = createHash('sha256').update(fileBuffer).digest('hex');
      }

      const payloadHash = createHash('sha256')
        .update(
          JSON.stringify({
            direction: input.direction,
            projectId: input.projectId ?? null,
            amcVisitId: input.amcVisitId ?? null,
            latitude: input.latitude ?? null,
            longitude: input.longitude ?? null,
            locationAccuracyMeters: input.locationAccuracyMeters ?? null,
            notes: input.notes ?? null,
            fileSha256,
          }),
        )
        .digest('hex');

      const repoRead = createAttendanceRepository(this.database);
      if (idempotencyKey) {
        const existingIdem = await repoRead.findIdempotency(
          principal.companyId,
          principal.userId,
          FIELD_PUNCH_IDEMPOTENCY_ACTION,
          idempotencyKey,
        );
        if (existingIdem) {
          if (existingIdem.payloadHash !== payloadHash) {
            throw new ConflictError(
              'Idempotency-Key was already used with a different punch payload.',
            );
          }
          if (file) await rm(file.path, { force: true }).catch(() => undefined);
          if (existingIdem.responseBody) {
            return {
              status: existingIdem.responseStatus ?? 201,
              body: existingIdem.responseBody,
              replayed: true,
            };
          }
        }
      }

      await this.assertProjectOrAmcScope(principal, input.projectId, input.amcVisitId);

      const emp = await repoRead.findEmployeeAttendanceProfileByUserId(
        principal.companyId,
        principal.userId,
      );
      if (!emp) {
        throw new AppError(
          'HR_PROFILE_NOT_LINKED',
          'Your user account is not linked to an HR employee profile.',
          403,
        );
      }
      if (emp.employmentStatus === 'exited') {
        throw new AppError(
          'EMPLOYEE_EXITED',
          'Exited employees cannot record attendance punches.',
          409,
        );
      }

      const punchedAt = new Date();
      const shifts = await repoRead.listCompanyShifts(principal.companyId);
      const effectiveShift = resolveEffectiveShift(shifts, emp.defaultShiftId);
      const attendanceDate = resolveAttendanceDate(punchedAt, effectiveShift);
      if (attendanceDate < emp.joiningDate || (emp.exitDate && attendanceDate > emp.exitDate)) {
        throw new AppError(
          'VALIDATION_ERROR',
          `Attendance date ${attendanceDate} is outside your employment dates.`,
          422,
        );
      }

      const { year, month, yearMonth } = parseYearMonthFromIsoDate(attendanceDate);

      let photoStorageName: string | null = null;
      if (file) {
        const relocated = await relocatePrivateUploadToSubfolder(file.filename, {
          entityName: `${emp.employeeCode}_${emp.fullName}`,
          subfolder: 'hr_attendance',
        });
        photoStorageName = relocated.storageName;
        movedAbsolutePath = relocated.absolutePath;
      }

      const result = await this.database.transaction(async (tx) => {
        const repo = createAttendanceRepository(tx);
        await repo.acquireSharedMonthLock(tx, principal.companyId, yearMonth);
        await this.assertMonthNotLockedInTx(tx, principal.companyId, year, month);

        if (idempotencyKey) {
          const txIdem = await repo.findIdempotency(
            principal.companyId,
            principal.userId,
            FIELD_PUNCH_IDEMPOTENCY_ACTION,
            idempotencyKey,
          );
          if (txIdem) {
            if (txIdem.payloadHash !== payloadHash) {
              throw new ConflictError(
                'Idempotency-Key was already used with a different punch payload.',
              );
            }
            if (txIdem.responseBody) {
              return {
                status: txIdem.responseStatus ?? 201,
                body: txIdem.responseBody,
                replayed: true,
              };
            }
          }
        }

        const approvedLeaves = await createLeaveRepository(tx).listEmployeeApprovedLeaveDatesInRange(
          principal.companyId,
          [emp.id],
          attendanceDate,
          attendanceDate,
        );
        if (approvedLeaves.some((l) => l.session === 'full')) {
          throw new AppError(
            'APPROVED_LEAVE_EXISTS_ON_DATE',
            `Cannot record field punch on ${attendanceDate}: an approved full-day leave exists on this date.`,
            409,
          );
        }

        const inserted = await repo.insertPunch({
          companyId: principal.companyId,
          employeeId: emp.id,
          punchedAt,
          attendanceDate,
          isDebounced: false,
          direction: input.direction,
          source: 'mobile_field',
          deviceLabel: null,
          projectId: input.projectId ?? null,
          amcVisitId: input.amcVisitId ?? null,
          latitude: input.latitude !== undefined ? input.latitude.toFixed(6) : null,
          longitude: input.longitude !== undefined ? input.longitude.toFixed(6) : null,
          locationAccuracyMeters: input.locationAccuracyMeters ?? null,
          photoStorageName,
          photoOriginalName: file ? file.originalname : null,
          photoMimeType: file ? file.mimetype : null,
          photoSizeBytes: file ? (file.size ?? fileBuffer?.length ?? null) : null,
          photoChecksumSha256: fileSha256,
          regularizationId: null,
          notes: input.notes ?? null,
          createdByUserId: principal.userId,
        });
        if (!inserted) {
          throw new ConflictError('Duplicate attendance punch timestamp.');
        }

        const dailyAttendance = await this.recomputeSingleEmployeeDayInTx(
          tx,
          principal.companyId,
          emp.id,
          attendanceDate,
        );

        await this.audit(tx, principal, requestId, 'hr.attendance.field_punched', 'hr_attendance_punch', inserted.id, {
          employeeId: emp.id,
          employeeCode: emp.employeeCode,
          attendanceDate,
          direction: inserted.direction,
          hasGps: inserted.latitude !== null,
          hasPhoto: Boolean(inserted.photoStorageName),
          projectId: inserted.projectId,
          amcVisitId: inserted.amcVisitId,
        });

        const responsePayload = {
          punch: toPunchDto({
            ...inserted,
            hasPhoto: Boolean(inserted.photoStorageName),
          }),
          dailyAttendance,
        };

        if (idempotencyKey) {
          await repo.saveIdempotency({
            companyId: principal.companyId,
            actorUserId: principal.userId,
            action: FIELD_PUNCH_IDEMPOTENCY_ACTION,
            idempotencyKey,
            payloadHash,
            responseStatus: 201,
            responseBody: responsePayload,
            expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1_000),
          });
        }

        return { status: 201, body: responsePayload, replayed: false };
      });

      if (result.replayed && movedAbsolutePath) {
        await rm(movedAbsolutePath, { force: true }).catch(() => undefined);
      }

      logger.info(
        {
          companyId: principal.companyId,
          employeeId: emp.id,
          attendanceDate,
          replayed: result.replayed,
        },
        'HR field punch processed',
      );

      return result;
    } catch (error) {
      if (file) await rm(file.path, { force: true }).catch(() => undefined);
      if (movedAbsolutePath) await rm(movedAbsolutePath, { force: true }).catch(() => undefined);
      throw error;
    }
  }

  async recordManualPunch(
    principal: AuthenticatedPrincipal,
    input: ManualPunchInput,
    requestId: string,
  ) {
    const punchedAt = new Date(input.punchedAt);
    if (Number.isNaN(punchedAt.getTime())) {
      throw new AppError('VALIDATION_ERROR', 'Invalid punchedAt timestamp.', 422);
    }
    if (punchedAt.getTime() > Date.now() + 5 * 60_000) {
      throw new AppError(
        'VALIDATION_ERROR',
        'Manual attendance punch timestamp cannot be in the future.',
        422,
      );
    }

    return this.database.transaction(async (tx) => {
      const repo = createAttendanceRepository(tx);
      const emp = await repo.findEmployeeAttendanceProfileById(
        principal.companyId,
        input.employeeId,
      );
      if (!emp) {
        throw new NotFoundError('HR employee profile not found.');
      }

      const isSelfEntry = emp.userId !== null && emp.userId === principal.userId;
      if (isSelfEntry && !isAdministrator(principal)) {
        throw new ForbiddenError(
          'Non-administrators cannot record manual HR punches for themselves.',
        );
      }
      const administratorOverride = isSelfEntry && isAdministrator(principal);

      const shifts = await repo.listCompanyShifts(principal.companyId);
      const shift = resolveEffectiveShift(shifts, emp.defaultShiftId);
      const attendanceDate = resolveAttendanceDate(punchedAt, shift);

      if (attendanceDate < emp.joiningDate || (emp.exitDate && attendanceDate > emp.exitDate)) {
        throw new AppError(
          'VALIDATION_ERROR',
          `Attendance date ${attendanceDate} falls outside employee employment dates (${emp.joiningDate} to ${emp.exitDate ?? 'active'}).`,
          422,
        );
      }

      const { year, month, yearMonth } = parseYearMonthFromIsoDate(attendanceDate);
      await repo.acquireSharedMonthLock(tx, principal.companyId, yearMonth);
      await this.assertMonthNotLockedInTx(tx, principal.companyId, year, month);

      const approvedLeaves = await createLeaveRepository(tx).listEmployeeApprovedLeaveDatesInRange(
        principal.companyId,
        [emp.id],
        attendanceDate,
        attendanceDate,
      );
      if (approvedLeaves.some((l) => l.session === 'full')) {
        throw new AppError(
          'APPROVED_LEAVE_EXISTS_ON_DATE',
          `Cannot record manual punch on ${attendanceDate}: an approved full-day leave exists on this date.`,
          409,
        );
      }

      const inserted = await repo.insertPunch(
        {
          companyId: principal.companyId,
          employeeId: emp.id,
          punchedAt,
          attendanceDate,
          isDebounced: false,
          direction: input.direction,
          source: 'manual_hr',
          deviceLabel: input.deviceLabel ?? null,
          notes: input.notes ?? null,
          createdByUserId: principal.userId,
        },
        { ignoreConflict: true },
      );

      if (!inserted) {
        throw new ConflictError(
          `A punch already exists for ${emp.employeeCode} at that exact timestamp.`,
        );
      }

      const dailyAttendance = await this.recomputeSingleEmployeeDayInTx(
        tx,
        principal.companyId,
        emp.id,
        attendanceDate,
      );

      await this.audit(
        tx,
        principal,
        requestId,
        'hr.attendance.manual_punch_recorded',
        'hr_attendance_punch',
        inserted.id,
        {
          employeeId: emp.id,
          employeeCode: emp.employeeCode,
          attendanceDate,
          punchedAt: punchedAt.toISOString(),
          direction: inserted.direction,
          ...(administratorOverride ? { administratorOverride: true } : {}),
        },
      );

      return {
        punch: toPunchDto({ ...inserted, hasPhoto: false }),
        dailyAttendance,
      };
    });
  }

  async getPunchPhotoForDownload(
    principal: AuthenticatedPrincipal,
    punchId: string,
    inline: boolean,
    requestId: string,
  ) {
    const repo = createAttendanceRepository(this.database);
    const found = await repo.findPunchByIdWithEmployee(principal.companyId, punchId);
    if (!found || !found.punch.photoStorageName) {
      throw new NotFoundError('Attendance punch photo not found.');
    }

    const isOwner = found.employeeUserId !== null && found.employeeUserId === principal.userId;
    const hasCompanyRead =
      isAdministrator(principal) || hasPermission(principal, 'hr.attendance.read');

    let isDirectManager = false;
    if (!isOwner && !hasCompanyRead && hasPermission(principal, 'hr.attendance.team.read')) {
      const callerEmp = await repo.findEmployeeAttendanceProfileByUserId(
        principal.companyId,
        principal.userId,
      );
      if (callerEmp && found.reportingManagerEmployeeId === callerEmp.id) {
        isDirectManager = true;
      }
    }

    if (!isOwner && !hasCompanyRead && !isDirectManager) {
      throw new ForbiddenError('Forbidden: you do not have access to view this punch photo.');
    }

    if (!isOwner) {
      await this.database.transaction(async (tx) => {
        await this.audit(
          tx,
          principal,
          requestId,
          'hr.attendance.photo_viewed',
          'hr_attendance_punch',
          punchId,
          {
            employeeId: found.punch.employeeId,
            employeeCode: found.employeeCode,
            attendanceDate: found.punch.attendanceDate,
            inline,
          },
        );
      });
    }

    return {
      storageName: found.punch.photoStorageName,
      originalName: found.punch.photoOriginalName ?? 'field-punch.jpg',
      mimeType: found.punch.photoMimeType ?? 'image/jpeg',
    };
  }

  async getMeToday(principal: AuthenticatedPrincipal) {
    const repo = createAttendanceRepository(this.database);
    const emp = await repo.findEmployeeAttendanceProfileByUserId(
      principal.companyId,
      principal.userId,
    );
    const todayIst = getBusinessDayString(new Date());
    if (!emp) {
      return {
        linkedEmployee: null,
        todayIst,
        shift: null,
        monthLock: null,
        dailyAttendance: null,
        punches: [],
      };
    }

    const shifts = await repo.listCompanyShifts(principal.companyId);
    const shift = resolveEffectiveShift(shifts, emp.defaultShiftId);
    const { year, month } = parseYearMonthFromIsoDate(todayIst);
    const leaveRepo = createLeaveRepository(this.database);
    const [holidayDates, existingDaily, dayPunches, monthLock, approvedTodayLeaves] = await Promise.all([
      platformRepository.listActiveHolidayDates(
        principal.companyId,
        { fromDate: todayIst, toDate: todayIst },
        this.database,
      ),
      repo.findDailyAttendanceWithDetails(principal.companyId, emp.id, todayIst),
      repo.listPunchesForEmployeesInDateRange(principal.companyId, [emp.id], todayIst, todayIst),
      repo.findMonthLock(principal.companyId, year, month),
      leaveRepo.listEmployeeApprovedLeaveDatesInRange(principal.companyId, [emp.id], todayIst, todayIst),
    ]);

    const workWeekSet = new Set<string>(getActiveWorkWeekDays());
    const computed = computeDailyAttendance({
      attendanceDate: todayIst,
      todayIst,
      shift,
      punches: dayPunches.map((p) => ({ id: p.id, punchedAt: p.punchedAt })),
      isHoliday: holidayDates.has(todayIst),
      isWeekOff: !workWeekSet.has(getWeekdayCodeIst(todayIst)),
      isOnLeave: isUserOnLeaveOnDate(
        {
          isOnLeave: Boolean(emp.isOnLeave),
          leaveStartDate: emp.leaveStartDate ?? null,
          leaveEndDate: emp.leaveEndDate ?? null,
        },
        todayIst,
      ),
      hrLeaveDays: approvedTodayLeaves.map((l) => ({
        session: l.session as HrLeaveSession,
        isPaid: l.isPaid,
      })),
      existingRow: existingDaily
        ? {
            status: existingDaily.row.status as HrDailyAttendanceStatus,
            isManualOverride: existingDaily.row.isManualOverride,
            overrideReason: existingDaily.row.overrideReason,
            overriddenByUserId: existingDaily.row.overriddenByUserId,
            overriddenAt: existingDaily.row.overriddenAt,
            approvedRegularizationId: existingDaily.row.approvedRegularizationId,
            approvedRegularizationStatus: existingDaily.approvedRegularizationStatus as
              | 'present'
              | 'half_day'
              | 'on_duty'
              | null,
          }
        : null,
    });

    return {
      linkedEmployee: {
        id: emp.id,
        employeeCode: emp.employeeCode,
        fullName: emp.fullName,
        employmentType: emp.employmentType,
        employmentStatus: emp.employmentStatus,
        joiningDate: emp.joiningDate,
        exitDate: emp.exitDate,
      },
      todayIst,
      shift: {
        id: shift.id ?? null,
        code: shift.code,
        name: shift.name,
        startTime: shift.startTime,
        endTime: shift.endTime,
        isOvernight: shift.isOvernight,
        graceMinutes: shift.graceMinutes,
        breakMinutes: shift.breakMinutes,
      },
      monthLock: buildMonthLockDto(monthLock, year, month),
      dailyAttendance: toDailyAttendanceDto({
        ...computed,
        id: existingDaily?.row.id,
        employeeId: emp.id,
        overriddenByName: existingDaily?.overriddenByName ?? null,
        rowVersion: existingDaily?.row.rowVersion ?? 1,
      }),
      punches: dayPunches.map(toPunchDto),
    };
  }

  async getMeMonthly(principal: AuthenticatedPrincipal, year: number, month: number) {
    const repo = createAttendanceRepository(this.database);
    const emp = await repo.findEmployeeAttendanceProfileByUserId(
      principal.companyId,
      principal.userId,
    );
    const range = getMonthCalendarRange(year, month);
    const todayIst = getBusinessDayString(new Date());

    if (!emp) {
      return {
        linkedEmployee: null,
        period: { year, month, yearMonth: range.yearMonth, daysInMonth: range.daysInMonth },
        todayIst,
        monthLock: buildMonthLockDto(null, year, month),
        days: [],
        summary: computeMonthlySummary([], 0),
      };
    }

    const leaveRepo = createLeaveRepository(this.database);
    const [shifts, holidayDates, dailyRows, monthPunches, monthLock, approvedLeaveRows] =
      await Promise.all([
        repo.listCompanyShifts(principal.companyId),
        platformRepository.listActiveHolidayDates(
          principal.companyId,
          { fromDate: range.monthStart, toDate: range.monthEnd },
          this.database,
        ),
        repo.listDailyAttendanceInRange(
          principal.companyId,
          [emp.id],
          range.monthStart,
          range.monthEnd,
        ),
        repo.listPunchesForEmployeesInDateRange(
          principal.companyId,
          [emp.id],
          range.monthStart,
          range.monthEnd,
        ),
        repo.findMonthLock(principal.companyId, year, month),
        leaveRepo.listEmployeeApprovedLeaveDatesInRange(
          principal.companyId,
          [emp.id],
          range.monthStart,
          range.monthEnd,
        ),
      ]);

    const shift = resolveEffectiveShift(shifts, emp.defaultShiftId);
    const workWeekSet = new Set<string>(getActiveWorkWeekDays());
    const dailyMap = new Map(dailyRows.map((d) => [d.row.attendanceDate, d]));
    const punchesByDate = new Map<string, typeof monthPunches>();
    for (const p of monthPunches) {
      const list = punchesByDate.get(p.attendanceDate) ?? [];
      list.push(p);
      punchesByDate.set(p.attendanceDate, list);
    }
    const approvedLeavesByDate = new Map<string, ApprovedLeaveDayRule[]>();
    for (const l of approvedLeaveRows) {
      const list = approvedLeavesByDate.get(l.leaveDate) ?? [];
      list.push({ session: l.session as HrLeaveSession, isPaid: l.isPaid });
      approvedLeavesByDate.set(l.leaveDate, list);
    }

    const days = range.dates.map((dateStr) => {
      const isWithinEmployment =
        dateStr >= emp.joiningDate && (!emp.exitDate || dateStr <= emp.exitDate);
      if (!isWithinEmployment) {
        return {
          attendanceDate: dateStr,
          status: null as HrDailyAttendanceStatus | null,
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
          leaveDayFraction: '0.0',
          paidLeaveFraction: '0.0',
          unpaidLeaveFraction: '0.0',
          isManualOverride: false,
          approvedRegularizationId: null,
        };
      }

      const persisted = dailyMap.get(dateStr);
      if (persisted) {
        return {
          ...toDailyAttendanceDto(persisted.row),
        };
      }

      const isHoliday = holidayDates.has(dateStr);
      const isWeekOff = !workWeekSet.has(getWeekdayCodeIst(dateStr));
      const isOnLeave = isUserOnLeaveOnDate(
        {
          isOnLeave: Boolean(emp.isOnLeave),
          leaveStartDate: emp.leaveStartDate ?? null,
          leaveEndDate: emp.leaveEndDate ?? null,
        },
        dateStr,
      );
      const hrLeaveDays = approvedLeavesByDate.get(dateStr) ?? [];

      if (dateStr > todayIst) {
        const fractions = computeLeaveFractionsForOverlay(hrLeaveDays, isHoliday, isWeekOff, isOnLeave);
        const futureStatus: HrDailyAttendanceStatus | null = isHoliday
          ? 'holiday'
          : isWeekOff
            ? 'week_off'
            : isOnLeave || fractions.isFullHrLeave
              ? 'on_leave'
              : null;
        return {
          attendanceDate: dateStr,
          status: futureStatus,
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
          leaveDayFraction: fractions.leaveDayFraction,
          paidLeaveFraction: fractions.paidLeaveFraction,
          unpaidLeaveFraction: fractions.unpaidLeaveFraction,
          isManualOverride: false,
          approvedRegularizationId: null,
        };
      }

      const dayPunches = punchesByDate.get(dateStr) ?? [];
      const computed = computeDailyAttendance({
        attendanceDate: dateStr,
        todayIst,
        shift,
        punches: dayPunches.map((p) => ({ id: p.id, punchedAt: p.punchedAt })),
        isHoliday,
        isWeekOff,
        isOnLeave,
        hrLeaveDays,
      });

      return {
        ...toDailyAttendanceDto({ ...computed, employeeId: emp.id }),
      };
    });

    const summaryRows = days
      .filter((d): d is typeof d & { status: HrDailyAttendanceStatus } => d.status !== null)
      .map((d) => ({
        status: d.status,
        isLate: d.isLate,
        workedOnHoliday: d.workedOnHoliday,
        workedOnWeekOff: d.workedOnWeekOff,
        workedMinutes: d.workedMinutes,
        overtimeMinutes: d.overtimeMinutes,
      }));

    return {
      linkedEmployee: {
        id: emp.id,
        employeeCode: emp.employeeCode,
        fullName: emp.fullName,
        employmentType: emp.employmentType,
        employmentStatus: emp.employmentStatus,
      },
      period: { year, month, yearMonth: range.yearMonth, daysInMonth: range.daysInMonth },
      todayIst,
      monthLock: buildMonthLockDto(monthLock, year, month),
      days,
      summary: computeMonthlySummary(summaryRows, shift.lateMarksPerHalfDay),
    };
  }

  async getMuster(principal: AuthenticatedPrincipal, query: MusterQueryInput) {
    const repo = createAttendanceRepository(this.database);
    const range = getMonthCalendarRange(query.year, query.month);
    const todayIst = getBusinessDayString(new Date());

    const canCompanyRead =
      isAdministrator(principal) || hasPermission(principal, 'hr.attendance.read');
    const canTeamRead = hasPermission(principal, 'hr.attendance.team.read');

    if (!canCompanyRead && !canTeamRead) {
      throw new ForbiddenError();
    }

    let reportingManagerEmployeeId: string | undefined;
    if (!canCompanyRead || query.scope === 'team') {
      const callerEmp = await repo.findEmployeeAttendanceProfileByUserId(
        principal.companyId,
        principal.userId,
      );
      if (!callerEmp) {
        return {
          period: {
            year: query.year,
            month: query.month,
            yearMonth: range.yearMonth,
            daysInMonth: range.daysInMonth,
            dates: range.dates,
          },
          todayIst,
          monthLock: buildMonthLockDto(
            await repo.findMonthLock(principal.companyId, query.year, query.month),
            query.year,
            query.month,
          ),
          pendingRegularizationsCount: 0,
          employees: [],
        };
      }
      reportingManagerEmployeeId = callerEmp.id;
    }

    const [employees, shifts, holidayDates, monthLock, pendingInfo] = await Promise.all([
      repo.listEmployeesForAttendancePeriod(principal.companyId, {
        periodStart: range.monthStart,
        periodEnd: range.monthEnd,
        branchId: query.branchId,
        departmentId: query.departmentId,
        search: query.search,
        reportingManagerEmployeeId,
      }),
      repo.listCompanyShifts(principal.companyId),
      platformRepository.listActiveHolidayDates(
        principal.companyId,
        { fromDate: range.monthStart, toDate: range.monthEnd },
        this.database,
      ),
      repo.findMonthLock(principal.companyId, query.year, query.month),
      repo.listPendingRegularizationNumbersForPeriod(
        principal.companyId,
        range.monthStart,
        range.monthEnd,
        1,
      ),
    ]);

    const employeeIds = employees.map((e) => e.id);
    const leaveRepo = createLeaveRepository(this.database);
    const [dailyRows, rawPunches, approvedLeaveRows] = await Promise.all([
      repo.listDailyAttendanceInRange(
        principal.companyId,
        employeeIds,
        range.monthStart,
        range.monthEnd,
      ),
      repo.listPunchesForEmployeesInDateRange(
        principal.companyId,
        employeeIds,
        range.monthStart,
        range.monthEnd,
      ),
      leaveRepo.listEmployeeApprovedLeaveDatesInRange(
        principal.companyId,
        employeeIds,
        range.monthStart,
        range.monthEnd,
      ),
    ]);

    const dailyByEmpDate = new Map<string, (typeof dailyRows)[number]>();
    for (const d of dailyRows) {
      dailyByEmpDate.set(`${d.row.employeeId}:${d.row.attendanceDate}`, d);
    }

    const punchesByEmpDate = new Map<string, typeof rawPunches>();
    for (const p of rawPunches) {
      const k = `${p.employeeId}:${p.attendanceDate}`;
      const arr = punchesByEmpDate.get(k) ?? [];
      arr.push(p);
      punchesByEmpDate.set(k, arr);
    }

    const approvedLeavesByEmpDate = new Map<string, ApprovedLeaveDayRule[]>();
    for (const l of approvedLeaveRows) {
      const k = `${l.employeeId}:${l.leaveDate}`;
      const arr = approvedLeavesByEmpDate.get(k) ?? [];
      arr.push({ session: l.session as HrLeaveSession, isPaid: l.isPaid });
      approvedLeavesByEmpDate.set(k, arr);
    }

    const workWeekSet = new Set<string>(getActiveWorkWeekDays());

    const rows = employees.map((emp) => {
      const shift = resolveEffectiveShift(shifts, emp.defaultShiftId);
      const dayCells: Record<
        string,
        {
          status: HrDailyAttendanceStatus | null;
          workedMinutes: number;
          lateMinutes: number;
          isLate: boolean;
          workedOnHoliday: boolean;
          workedOnWeekOff: boolean;
          leaveDayFraction: string;
          paidLeaveFraction: string;
          unpaidLeaveFraction: string;
          isManualOverride: boolean;
          punchCount: number;
        }
      > = {};

      const summaryInputs: Array<{
        status: HrDailyAttendanceStatus;
        isLate: boolean;
        workedOnHoliday: boolean;
        workedOnWeekOff: boolean;
        workedMinutes: number;
        overtimeMinutes: number;
      }> = [];

      for (const dateStr of range.dates) {
        const inEmployment =
          dateStr >= emp.joiningDate && (!emp.exitDate || dateStr <= emp.exitDate);
        if (!inEmployment) {
          dayCells[dateStr] = {
            status: null,
            workedMinutes: 0,
            lateMinutes: 0,
            isLate: false,
            workedOnHoliday: false,
            workedOnWeekOff: false,
            leaveDayFraction: '0.0',
            paidLeaveFraction: '0.0',
            unpaidLeaveFraction: '0.0',
            isManualOverride: false,
            punchCount: 0,
          };
          continue;
        }

        const persisted = dailyByEmpDate.get(`${emp.id}:${dateStr}`);
        if (persisted) {
          const st = persisted.row.status as HrDailyAttendanceStatus;
          dayCells[dateStr] = {
            status: st,
            workedMinutes: persisted.row.workedMinutes,
            lateMinutes: persisted.row.lateMinutes,
            isLate: persisted.row.isLate,
            workedOnHoliday: persisted.row.workedOnHoliday,
            workedOnWeekOff: persisted.row.workedOnWeekOff,
            leaveDayFraction: persisted.row.leaveDayFraction ?? '0.0',
            paidLeaveFraction: persisted.row.paidLeaveFraction ?? '0.0',
            unpaidLeaveFraction: persisted.row.unpaidLeaveFraction ?? '0.0',
            isManualOverride: persisted.row.isManualOverride,
            punchCount: persisted.row.punchCount,
          };
          summaryInputs.push({
            status: st,
            isLate: persisted.row.isLate,
            workedOnHoliday: persisted.row.workedOnHoliday,
            workedOnWeekOff: persisted.row.workedOnWeekOff,
            workedMinutes: persisted.row.workedMinutes,
            overtimeMinutes: persisted.row.overtimeMinutes,
          });
          continue;
        }

        const isHoliday = holidayDates.has(dateStr);
        const isWeekOff = !workWeekSet.has(getWeekdayCodeIst(dateStr));
        const isOnLeave =
          emp.userId !== null &&
          isUserOnLeaveOnDate(
            {
              isOnLeave: Boolean(emp.isOnLeave),
              leaveStartDate: emp.leaveStartDate ?? null,
              leaveEndDate: emp.leaveEndDate ?? null,
            },
            dateStr,
          );
        const hrLeaveDays = approvedLeavesByEmpDate.get(`${emp.id}:${dateStr}`) ?? [];

        if (dateStr > todayIst) {
          const fractions = computeLeaveFractionsForOverlay(
            hrLeaveDays,
            isHoliday,
            isWeekOff,
            isOnLeave,
          );
          const futureStatus: HrDailyAttendanceStatus | null = isHoliday
            ? 'holiday'
            : isWeekOff
              ? 'week_off'
              : isOnLeave || fractions.isFullHrLeave
                ? 'on_leave'
                : null;
          dayCells[dateStr] = {
            status: futureStatus,
            workedMinutes: 0,
            lateMinutes: 0,
            isLate: false,
            workedOnHoliday: false,
            workedOnWeekOff: false,
            leaveDayFraction: fractions.leaveDayFraction,
            paidLeaveFraction: fractions.paidLeaveFraction,
            unpaidLeaveFraction: fractions.unpaidLeaveFraction,
            isManualOverride: false,
            punchCount: 0,
          };
          if (futureStatus) {
            summaryInputs.push({
              status: futureStatus,
              isLate: false,
              workedOnHoliday: false,
              workedOnWeekOff: false,
              workedMinutes: 0,
              overtimeMinutes: 0,
            });
          }
          continue;
        }

        const dayPunches = punchesByEmpDate.get(`${emp.id}:${dateStr}`) ?? [];
        const computed = computeDailyAttendance({
          attendanceDate: dateStr,
          todayIst,
          shift,
          punches: dayPunches.map((p) => ({ id: p.id, punchedAt: p.punchedAt })),
          isHoliday,
          isWeekOff,
          isOnLeave,
          hrLeaveDays,
        });
        dayCells[dateStr] = {
          status: computed.status,
          workedMinutes: computed.workedMinutes,
          lateMinutes: computed.lateMinutes,
          isLate: computed.isLate,
          workedOnHoliday: computed.workedOnHoliday,
          workedOnWeekOff: computed.workedOnWeekOff,
          leaveDayFraction: computed.leaveDayFraction,
          paidLeaveFraction: computed.paidLeaveFraction,
          unpaidLeaveFraction: computed.unpaidLeaveFraction,
          isManualOverride: false,
          punchCount: computed.punchCount,
        };
        summaryInputs.push({
          status: computed.status,
          isLate: computed.isLate,
          workedOnHoliday: computed.workedOnHoliday,
          workedOnWeekOff: computed.workedOnWeekOff,
          workedMinutes: computed.workedMinutes,
          overtimeMinutes: computed.overtimeMinutes,
        });
      }

      return {
        employee: {
          id: emp.id,
          userId: emp.userId,
          employeeCode: emp.employeeCode,
          biometricUserId: emp.biometricUserId,
          fullName: emp.fullName,
          employmentType: emp.employmentType,
          employmentStatus: emp.employmentStatus,
          branchName: emp.branchName ?? null,
          departmentName: emp.departmentName ?? null,
          designationName: emp.designationName ?? null,
          shiftCode: shift.code,
          shiftName: shift.name,
        },
        days: dayCells,
        summary: computeMonthlySummary(summaryInputs, shift.lateMarksPerHalfDay),
      };
    });

    return {
      period: {
        year: query.year,
        month: query.month,
        yearMonth: range.yearMonth,
        daysInMonth: range.daysInMonth,
        dates: range.dates,
      },
      todayIst,
      monthLock: buildMonthLockDto(monthLock, query.year, query.month),
      pendingRegularizationsCount: pendingInfo.totalPendingCount,
      employees: rows,
    };
  }

  async getEmployeeDayDetail(
    principal: AuthenticatedPrincipal,
    employeeId: string,
    date: string,
  ) {
    const repo = createAttendanceRepository(this.database);
    const emp = await repo.findEmployeeAttendanceProfileById(principal.companyId, employeeId);
    if (!emp) {
      throw new NotFoundError('HR employee profile not found.');
    }

    const isOwner = emp.userId !== null && emp.userId === principal.userId;
    const hasCompanyRead =
      isAdministrator(principal) || hasPermission(principal, 'hr.attendance.read');

    let isDirectManager = false;
    if (!isOwner && !hasCompanyRead && hasPermission(principal, 'hr.attendance.team.read')) {
      const callerEmp = await repo.findEmployeeAttendanceProfileByUserId(
        principal.companyId,
        principal.userId,
      );
      if (callerEmp && emp.reportingManagerEmployeeId === callerEmp.id) {
        isDirectManager = true;
      }
    }

    if (
      !(isOwner && hasPermission(principal, 'hr.attendance.self.read')) &&
      !hasCompanyRead &&
      !isDirectManager
    ) {
      throw new ForbiddenError('Forbidden: you do not have access to this attendance record.');
    }

    const { year, month } = parseYearMonthFromIsoDate(date);
    const leaveRepo = createLeaveRepository(this.database);
    const [shifts, holidayDates, existingDaily, dayPunches, dayRegs, monthLock, approvedLeaveRows] =
      await Promise.all([
        repo.listCompanyShifts(principal.companyId),
        platformRepository.listActiveHolidayDates(
          principal.companyId,
          { fromDate: date, toDate: date },
          this.database,
        ),
        repo.findDailyAttendanceWithDetails(principal.companyId, employeeId, date),
        repo.listPunchesForEmployeesInDateRange(principal.companyId, [employeeId], date, date),
        repo.listRegularizationsForDay(principal.companyId, employeeId, date),
        repo.findMonthLock(principal.companyId, year, month),
        leaveRepo.listEmployeeApprovedLeaveDatesInRange(principal.companyId, [employeeId], date, date),
      ]);

    const shift = resolveEffectiveShift(shifts, emp.defaultShiftId);
    const todayIst = getBusinessDayString(new Date());
    const workWeekSet = new Set<string>(getActiveWorkWeekDays());

    let dailyDto = existingDaily
      ? toDailyAttendanceDto({
          ...existingDaily.row,
          overriddenByName: existingDaily.overriddenByName ?? null,
        })
      : null;

    if (!dailyDto) {
      const computed = computeDailyAttendance({
        attendanceDate: date,
        todayIst,
        shift,
        punches: dayPunches.map((p) => ({ id: p.id, punchedAt: p.punchedAt })),
        isHoliday: holidayDates.has(date),
        isWeekOff: !workWeekSet.has(getWeekdayCodeIst(date)),
        isOnLeave:
          emp.userId !== null &&
          isUserOnLeaveOnDate(
            {
              isOnLeave: Boolean(emp.isOnLeave),
              leaveStartDate: emp.leaveStartDate ?? null,
              leaveEndDate: emp.leaveEndDate ?? null,
            },
            date,
          ),
        hrLeaveDays: approvedLeaveRows.map((l) => ({
          session: l.session as HrLeaveSession,
          isPaid: l.isPaid,
        })),
      });
      dailyDto = toDailyAttendanceDto({ ...computed, employeeId: emp.id });
    }

    return {
      employee: {
        id: emp.id,
        userId: emp.userId,
        employeeCode: emp.employeeCode,
        fullName: emp.fullName,
        departmentName: emp.departmentName ?? null,
        designationName: emp.designationName ?? null,
        branchName: emp.branchName ?? null,
        joiningDate: emp.joiningDate,
        exitDate: emp.exitDate,
      },
      attendanceDate: date,
      shift: {
        id: shift.id ?? null,
        code: shift.code,
        name: shift.name,
        startTime: shift.startTime,
        endTime: shift.endTime,
        isOvernight: shift.isOvernight,
        graceMinutes: shift.graceMinutes,
        breakMinutes: shift.breakMinutes,
      },
      monthLock: buildMonthLockDto(monthLock, year, month),
      dailyAttendance: dailyDto,
      punches: dayPunches.map(toPunchDto),
      regularizations: dayRegs.map((r) => ({
        ...r,
        requestedInAt: r.requestedInAt ? r.requestedInAt.toISOString() : null,
        requestedOutAt: r.requestedOutAt ? r.requestedOutAt.toISOString() : null,
        createdAt: r.createdAt.toISOString(),
        decidedAt: r.decidedAt ? r.decidedAt.toISOString() : null,
      })),
    };
  }

  async overrideEmployeeDay(
    principal: AuthenticatedPrincipal,
    employeeId: string,
    date: string,
    input: DayOverrideInput,
    requestId: string,
  ) {
    return this.database.transaction(async (tx) => {
      const repo = createAttendanceRepository(tx);
      const emp = await repo.findEmployeeAttendanceProfileById(principal.companyId, employeeId);
      if (!emp) {
        throw new NotFoundError('HR employee profile not found.');
      }

      const isSelfOverride = emp.userId !== null && emp.userId === principal.userId;
      if (isSelfOverride && !isAdministrator(principal)) {
        throw new ForbiddenError(
          'Non-administrators cannot manually override their own attendance.',
        );
      }
      const administratorOverride = isSelfOverride && isAdministrator(principal);

      if (date < emp.joiningDate || (emp.exitDate && date > emp.exitDate)) {
        throw new AppError(
          'VALIDATION_ERROR',
          `Date ${date} falls outside employment dates (${emp.joiningDate} to ${emp.exitDate ?? 'active'}).`,
          422,
        );
      }

      const { year, month, yearMonth } = parseYearMonthFromIsoDate(date);
      await repo.acquireSharedMonthLock(tx, principal.companyId, yearMonth);
      await this.assertMonthNotLockedInTx(tx, principal.companyId, year, month);

      const existing = await repo.findDailyAttendanceWithDetails(
        principal.companyId,
        employeeId,
        date,
      );
      const now = new Date();

      let saved;
      if (existing) {
        if (existing.row.rowVersion !== input.expectedVersion) {
          throw new ConflictError(
            'Daily attendance record was updated by another user. Refresh and try again.',
          );
        }
        const updated = await repo.updateDailyAttendanceManualOverride({
          companyId: principal.companyId,
          id: existing.row.id,
          expectedVersion: input.expectedVersion,
          status: input.status,
          overrideReason: input.overrideReason,
          overriddenByUserId: principal.userId,
          overriddenAt: now,
        });
        if (!updated) {
          throw new ConflictError(
            'Daily attendance record was updated concurrently. Refresh and try again.',
          );
        }
        saved = updated;
      } else {
        if (input.expectedVersion !== 1) {
          throw new ConflictError('Expected version mismatch for uncomputed attendance day.');
        }
        const baseline = await this.recomputeSingleEmployeeDayInTx(
          tx,
          principal.companyId,
          employeeId,
          date,
        );
        const insertedRow = await repo.findDailyAttendanceWithDetails(
          principal.companyId,
          employeeId,
          date,
        );
        if (!insertedRow) {
          throw new NotFoundError('Failed to initialize attendance row for override.');
        }
        const updated = await repo.updateDailyAttendanceManualOverride({
          companyId: principal.companyId,
          id: insertedRow.row.id,
          expectedVersion: baseline.rowVersion,
          status: input.status,
          overrideReason: input.overrideReason,
          overriddenByUserId: principal.userId,
          overriddenAt: now,
        });
        saved = updated!;
      }

      await this.audit(
        tx,
        principal,
        requestId,
        'hr.attendance.manual_overridden',
        'hr_daily_attendance',
        saved.id,
        {
          employeeId,
          employeeCode: emp.employeeCode,
          attendanceDate: date,
          previousStatus: existing?.row.status ?? null,
          newStatus: saved.status,
          overrideReason: input.overrideReason,
          ...(administratorOverride ? { administratorOverride: true } : {}),
        },
      );

      return toDailyAttendanceDto(saved);
    });
  }

  async recalculateMonth(
    principal: AuthenticatedPrincipal,
    input: RecalculateMonthInput,
    requestId: string,
    options: { skipAudit?: boolean } = {},
  ) {
    const repo = createAttendanceRepository(this.database);
    const range = getMonthCalendarRange(input.year, input.month);
    const lock = await repo.findMonthLock(principal.companyId, input.year, input.month);
    if (lock && lock.status === 'locked') {
      throw new AppError(
        'ATTENDANCE_MONTH_LOCKED',
        `Attendance for ${range.yearMonth} is locked and cannot be recalculated until unlocked.`,
        409,
        { year: input.year, month: input.month },
      );
    }

    const todayIst = getBusinessDayString(new Date());
    if (range.monthStart > todayIst) {
      return {
        year: input.year,
        month: input.month,
        employeesProcessed: 0,
        daysUpserted: 0,
        punchesUpdated: 0,
      };
    }

    const [employees, shifts, holidayDates] = await Promise.all([
      repo.listEmployeesForAttendancePeriod(principal.companyId, {
        periodStart: range.monthStart,
        periodEnd: range.monthEnd,
        employeeId: input.employeeId,
      }),
      repo.listCompanyShifts(principal.companyId),
      platformRepository.listActiveHolidayDates(
        principal.companyId,
        { fromDate: addDaysToIsoDate(range.monthStart, -1), toDate: addDaysToIsoDate(range.monthEnd, 1) },
        this.database,
      ),
    ]);

    if (input.employeeId && employees.length === 0) {
      throw new NotFoundError('HR employee profile not found or inactive for this month.');
    }

    const employeeIds = employees.map((e) => e.id);
    const windowStart = parseIstDateTimeToUtc(range.monthStart, '00:00', -1);
    const windowEnd = parseIstDateTimeToUtc(range.monthEnd, '23:59', 1);

    const leaveRepo = createLeaveRepository(this.database);
    const [existingRows, rawPunches, approvedLeaveRows] = await Promise.all([
      repo.listDailyAttendanceInRange(
        principal.companyId,
        employeeIds,
        range.monthStart,
        range.monthEnd,
      ),
      repo.listRawPunchesForWindow(principal.companyId, employeeIds, windowStart, windowEnd),
      leaveRepo.listEmployeeApprovedLeaveDatesInRange(
        principal.companyId,
        employeeIds,
        range.monthStart,
        range.monthEnd,
      ),
    ]);

    const existingMap = new Map<string, (typeof existingRows)[number]>();
    for (const item of existingRows) {
      existingMap.set(`${item.row.employeeId}:${item.row.attendanceDate}`, item);
    }

    const punchesByEmployee = new Map<string, typeof rawPunches>();
    for (const p of rawPunches) {
      const list = punchesByEmployee.get(p.employeeId) ?? [];
      list.push(p);
      punchesByEmployee.set(p.employeeId, list);
    }

    const approvedLeavesByEmpDate = new Map<string, ApprovedLeaveDayRule[]>();
    for (const l of approvedLeaveRows) {
      const k = `${l.employeeId}:${l.leaveDate}`;
      const list = approvedLeavesByEmpDate.get(k) ?? [];
      list.push({ session: l.session as HrLeaveSession, isPaid: l.isPaid });
      approvedLeavesByEmpDate.set(k, list);
    }

    const workWeekSet = new Set<string>(getActiveWorkWeekDays());
    const now = new Date();
    const forceOverwriteManual = Boolean(input.forceOverwriteManual);

    const punchUpdates: Array<{ id: string; attendanceDate: string; isDebounced: boolean }> = [];
    const dailyUpserts: Array<{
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
      leaveDayFraction: string;
      paidLeaveFraction: string;
      unpaidLeaveFraction: string;
      isManualOverride: boolean;
      overrideReason: string | null;
      overriddenByUserId: string | null;
      overriddenAt: Date | null;
      computedAt: Date;
    }> = [];

    for (const emp of employees) {
      const shift = resolveEffectiveShift(shifts, emp.defaultShiftId);
      const empPunches = punchesByEmployee.get(emp.id) ?? [];
      const punchesByTargetDate = new Map<string, typeof empPunches>();
      for (const p of empPunches) {
        const resolvedDate = resolveAttendanceDate(p.punchedAt, shift);
        if (resolvedDate < range.monthStart || resolvedDate > range.monthEnd) continue;
        const arr = punchesByTargetDate.get(resolvedDate) ?? [];
        arr.push(p);
        punchesByTargetDate.set(resolvedDate, arr);
      }

      for (const dateStr of range.dates) {
        if (dateStr > todayIst) continue;
        if (dateStr < emp.joiningDate || (emp.exitDate && dateStr > emp.exitDate)) continue;

        const dayPunches = punchesByTargetDate.get(dateStr) ?? [];
        const existing = existingMap.get(`${emp.id}:${dateStr}`);
        const isHoliday = holidayDates.has(dateStr);
        const isWeekOff = !workWeekSet.has(getWeekdayCodeIst(dateStr));
        const isOnLeave =
          emp.userId !== null &&
          isUserOnLeaveOnDate(
            {
              isOnLeave: Boolean(emp.isOnLeave),
              leaveStartDate: emp.leaveStartDate ?? null,
              leaveEndDate: emp.leaveEndDate ?? null,
            },
            dateStr,
          );
        const hrLeaveDays = approvedLeavesByEmpDate.get(`${emp.id}:${dateStr}`) ?? [];

        const computed = computeDailyAttendance({
          attendanceDate: dateStr,
          todayIst,
          shift,
          punches: dayPunches.map((p) => ({ id: p.id, punchedAt: p.punchedAt })),
          isHoliday,
          isWeekOff,
          isOnLeave,
          hrLeaveDays,
          existingRow: existing
            ? {
                status: existing.row.status as HrDailyAttendanceStatus,
                isManualOverride: existing.row.isManualOverride,
                overrideReason: existing.row.overrideReason,
                overriddenByUserId: existing.row.overriddenByUserId,
                overriddenAt: existing.row.overriddenAt,
                approvedRegularizationId: existing.row.approvedRegularizationId,
                approvedRegularizationStatus: existing.approvedRegularizationStatus as
                  | 'present'
                  | 'half_day'
                  | 'on_duty'
                  | null,
              }
            : null,
          forceOverwriteManual,
        });

        for (const dp of computed.debouncedPunches) {
          const orig = dayPunches.find((p) => p.id === dp.punch.id);
          if (orig && (orig.attendanceDate !== dateStr || orig.isDebounced !== dp.isDebounced)) {
            punchUpdates.push({
              id: orig.id,
              attendanceDate: dateStr,
              isDebounced: dp.isDebounced,
            });
          }
        }

        dailyUpserts.push({
          employeeId: emp.id,
          attendanceDate: dateStr,
          shiftId: computed.shiftId,
          status: computed.status,
          firstInAt: computed.firstInAt,
          lastOutAt: computed.lastOutAt,
          grossMinutes: computed.grossMinutes,
          workedMinutes: computed.workedMinutes,
          lateMinutes: computed.lateMinutes,
          earlyExitMinutes: computed.earlyExitMinutes,
          overtimeMinutes: computed.overtimeMinutes,
          punchCount: computed.punchCount,
          isLate: computed.isLate,
          workedOnHoliday: computed.workedOnHoliday,
          workedOnWeekOff: computed.workedOnWeekOff,
          approvedRegularizationId: computed.approvedRegularizationId,
          leaveDayFraction: computed.leaveDayFraction,
          paidLeaveFraction: computed.paidLeaveFraction,
          unpaidLeaveFraction: computed.unpaidLeaveFraction,
          isManualOverride: computed.isManualOverride,
          overrideReason: computed.overrideReason,
          overriddenByUserId: computed.overriddenByUserId,
          overriddenAt: computed.overriddenAt,
          computedAt: now,
        });
      }
    }

    const upsertsByEmp = new Map<string, typeof dailyUpserts>();
    for (const u of dailyUpserts) {
      const list = upsertsByEmp.get(u.employeeId) ?? [];
      list.push(u);
      upsertsByEmp.set(u.employeeId, list);
    }

    const chunkEmpIds = [...upsertsByEmp.keys()];
    for (let i = 0; i < chunkEmpIds.length || (i === 0 && punchUpdates.length > 0); i += RECALC_CHUNK_SIZE) {
      const batchEmpIds = chunkEmpIds.slice(i, i + RECALC_CHUNK_SIZE);
      const isFirstChunk = i === 0;
      await this.database.transaction(async (tx) => {
        const txRepo = createAttendanceRepository(tx);
        await txRepo.acquireSharedMonthLock(tx, principal.companyId, range.yearMonth);
        await this.assertMonthNotLockedInTx(tx, principal.companyId, input.year, input.month);

        if (isFirstChunk) {
          for (const pu of punchUpdates) {
            await txRepo.updatePunchDerivedFields(principal.companyId, pu.id, {
              attendanceDate: pu.attendanceDate,
              isDebounced: pu.isDebounced,
            });
          }
        }

        for (const empId of batchEmpIds) {
          const empRows = upsertsByEmp.get(empId) ?? [];
          for (const row of empRows) {
            await txRepo.upsertDailyAttendance({
              companyId: principal.companyId,
              ...row,
            });
          }
        }
      });
    }

    if (!options.skipAudit) {
      await this.database.transaction(async (tx) => {
        await this.audit(
          tx,
          principal,
          requestId,
          'hr.attendance.recalculated',
          'company',
          principal.companyId,
          {
            year: input.year,
            month: input.month,
            employeeId: input.employeeId ?? null,
            forceOverwriteManual,
            employeesProcessed: employees.length,
            daysUpserted: dailyUpserts.length,
            punchesUpdated: punchUpdates.length,
          },
        );
      });
    }

    return {
      year: input.year,
      month: input.month,
      employeesProcessed: employees.length,
      daysUpserted: dailyUpserts.length,
      punchesUpdated: punchUpdates.length,
    };
  }

  async listMonthLocks(principal: AuthenticatedPrincipal, year: number) {
    const repo = createAttendanceRepository(this.database);
    const rows = await repo.listMonthLocksByYear(principal.companyId, year);
    return rows.map((r) => buildMonthLockDto(r.lock, year, r.lock.month, r.lockedByName));
  }

  async lockMonth(
    principal: AuthenticatedPrincipal,
    year: number,
    month: number,
    requestId: string,
  ) {
    const currentIst = getIstCalendarParts(new Date());
    const currentYmIndex = currentIst.year * 12 + currentIst.month;
    const targetYmIndex = year * 12 + month;
    if (targetYmIndex >= currentYmIndex) {
      throw new AppError(
        'CANNOT_LOCK_INCOMPLETE_MONTH',
        `Attendance for ${formatYearMonthKey(year, month)} cannot be locked until the month has completed in IST.`,
        422,
        { year, month },
      );
    }

    const range = getMonthCalendarRange(year, month);

    // Pre-materialize missing days before taking exclusive lock so bulk compute stays non-blocking
    const repoRead = createAttendanceRepository(this.database);
    const leaveRepoRead = createLeaveRepository(this.database);
    const existingPreLock = await repoRead.findMonthLock(principal.companyId, year, month);
    if (existingPreLock?.status !== 'locked') {
      const [pendingPre, pendingLeavePre] = await Promise.all([
        repoRead.listPendingRegularizationNumbersForPeriod(
          principal.companyId,
          range.monthStart,
          range.monthEnd,
          20,
        ),
        leaveRepoRead.listPendingLeaveRequestNumbersForPeriod(
          principal.companyId,
          range.monthStart,
          range.monthEnd,
          20,
        ),
      ]);
      if (pendingPre.totalPendingCount > 0) {
        throw new AppError(
          'PENDING_REGULARIZATIONS_EXIST',
          `Cannot lock ${range.yearMonth}: ${pendingPre.totalPendingCount} pending regularization request(s) remain.`,
          409,
          pendingPre,
        );
      }
      if (pendingLeavePre.totalPendingCount > 0) {
        throw new AppError(
          'PENDING_LEAVE_REQUESTS_EXIST',
          `Cannot lock ${range.yearMonth}: ${pendingLeavePre.totalPendingCount} pending leave request(s) remain.`,
          409,
          pendingLeavePre,
        );
      }

      await this.recalculateMonth(
        principal,
        { year, month, forceOverwriteManual: false },
        requestId,
        { skipAudit: true },
      );
    }

    return this.database.transaction(async (tx) => {
      const repo = createAttendanceRepository(tx);
      const leaveRepo = createLeaveRepository(tx);
      await repo.acquireExclusiveMonthLock(tx, principal.companyId, range.yearMonth);

      const currentLock = await repo.findMonthLock(principal.companyId, year, month);
      if (currentLock && currentLock.status === 'locked') {
        throw new ConflictError(`Attendance for ${range.yearMonth} is already locked.`);
      }

      const [pendingCheck, pendingLeaveCheck] = await Promise.all([
        repo.listPendingRegularizationNumbersForPeriod(
          principal.companyId,
          range.monthStart,
          range.monthEnd,
          20,
        ),
        leaveRepo.listPendingLeaveRequestNumbersForPeriod(
          principal.companyId,
          range.monthStart,
          range.monthEnd,
          20,
        ),
      ]);
      if (pendingCheck.totalPendingCount > 0) {
        throw new AppError(
          'PENDING_REGULARIZATIONS_EXIST',
          `Cannot lock ${range.yearMonth}: ${pendingCheck.totalPendingCount} pending regularization request(s) remain.`,
          409,
          pendingCheck,
        );
      }
      if (pendingLeaveCheck.totalPendingCount > 0) {
        throw new AppError(
          'PENDING_LEAVE_REQUESTS_EXIST',
          `Cannot lock ${range.yearMonth}: ${pendingLeaveCheck.totalPendingCount} pending leave request(s) remain.`,
          409,
          pendingLeaveCheck,
        );
      }

      const now = new Date();
      const locked = await repo.upsertMonthLockLocked({
        companyId: principal.companyId,
        year,
        month,
        lockedByUserId: principal.userId,
        lockedAt: now,
      });

      await this.audit(
        tx,
        principal,
        requestId,
        'hr.attendance.month_locked',
        'hr_attendance_month_lock',
        locked.id,
        { year, month, yearMonth: range.yearMonth },
      );

      return buildMonthLockDto(locked, year, month, principal.name);
    });
  }

  async unlockMonth(
    principal: AuthenticatedPrincipal,
    year: number,
    month: number,
    reason: string,
    requestId: string,
  ) {
    const yearMonth = formatYearMonthKey(year, month);
    return this.database.transaction(async (tx) => {
      const repo = createAttendanceRepository(tx);
      await repo.acquireExclusiveMonthLock(tx, principal.companyId, yearMonth);

      const existing = await repo.findMonthLock(principal.companyId, year, month);
      if (!existing || existing.status !== 'locked') {
        throw new ConflictError(`Attendance for ${yearMonth} is not currently locked.`);
      }

      const payrollRepo = createPayrollRepository(tx);
      const hasPayroll = await payrollRepo.hasNonCancelledPayrollRunForMonth(
        principal.companyId,
        year,
        month,
      );
      if (hasPayroll) {
        throw new AppError(
          'PAYROLL_RUN_EXISTS_FOR_MONTH',
          `Cannot unlock attendance for ${yearMonth} because a non-cancelled payroll run exists for this month. Cancel any draft or submitted payroll run first.`,
          409,
          { year, month, yearMonth },
        );
      }

      const now = new Date();
      const unlocked = await repo.updateMonthLockUnlocked({
        companyId: principal.companyId,
        year,
        month,
        unlockedByUserId: principal.userId,
        unlockedAt: now,
        unlockReason: reason.trim(),
      });
      if (!unlocked) {
        throw new ConflictError(`Attendance for ${yearMonth} lock state changed concurrently.`);
      }

      await this.audit(
        tx,
        principal,
        requestId,
        'hr.attendance.month_unlocked',
        'hr_attendance_month_lock',
        unlocked.id,
        { year, month, yearMonth, reason: reason.trim() },
      );

      return buildMonthLockDto(unlocked, year, month);
    });
  }

  // ---- Stage 2c: Regularizations & Permission-Based Approver Resolution ----

  async listRegularizations(
    principal: AuthenticatedPrincipal,
    query: RegularizationListQueryInput,
  ) {
    const repo = createAttendanceRepository(this.database);

    let employeeId: string | undefined = query.employeeId;
    let reportingManagerEmployeeId: string | undefined;

    if (query.scope === 'me') {
      if (!isAdministrator(principal) && !hasPermission(principal, 'hr.attendance.self.read')) {
        throw new ForbiddenError();
      }
      const callerEmp = await repo.findEmployeeAttendanceProfileByUserId(
        principal.companyId,
        principal.userId,
      );
      if (!callerEmp) {
        return { items: [], total: 0 };
      }
      employeeId = callerEmp.id;
    } else if (query.scope === 'team') {
      if (
        !isAdministrator(principal) &&
        !hasPermission(principal, 'hr.attendance.team.read') &&
        !hasPermission(principal, 'hr.attendance.approve')
      ) {
        throw new ForbiddenError();
      }
      const callerEmp = await repo.findEmployeeAttendanceProfileByUserId(
        principal.companyId,
        principal.userId,
      );
      if (!callerEmp) {
        return { items: [], total: 0 };
      }
      reportingManagerEmployeeId = callerEmp.id;
    } else {
      if (
        !isAdministrator(principal) &&
        !hasPermission(principal, 'hr.attendance.read') &&
        !hasPermission(principal, 'hr.attendance.manage')
      ) {
        throw new ForbiddenError();
      }
    }

    let fromDate: string | undefined;
    let toDate: string | undefined;
    if (query.year && query.month) {
      const range = getMonthCalendarRange(query.year, query.month);
      fromDate = range.monthStart;
      toDate = range.monthEnd;
    } else if (query.year) {
      fromDate = `${query.year}-01-01`;
      toDate = `${query.year}-12-31`;
    }

    const result = await repo.listRegularizations(principal.companyId, {
      status: query.status,
      employeeId,
      reportingManagerEmployeeId,
      fromDate,
      toDate,
      limit: query.limit,
      offset: query.offset,
    });

    return {
      total: result.total,
      items: result.items.map((r) => ({
        id: r.reg.id,
        companyId: r.reg.companyId,
        requestNumber: r.reg.requestNumber,
        employeeId: r.reg.employeeId,
        employeeCode: r.employeeCode,
        employeeName: r.employeeName,
        employeeUserId: r.employeeUserId,
        attendanceDate: r.reg.attendanceDate,
        requestType: r.reg.requestType,
        requestedInAt: r.reg.requestedInAt ? r.reg.requestedInAt.toISOString() : null,
        requestedOutAt: r.reg.requestedOutAt ? r.reg.requestedOutAt.toISOString() : null,
        requestedStatus: r.reg.requestedStatus,
        reason: r.reg.reason,
        status: r.reg.status,
        requestedByUserId: r.reg.requestedByUserId,
        requestedByName: r.requestedByName ?? null,
        decidedByUserId: r.reg.decidedByUserId,
        decidedByName: r.decidedByName ?? null,
        decisionReason: r.reg.decisionReason,
        decidedAt: r.reg.decidedAt ? r.reg.decidedAt.toISOString() : null,
        rowVersion: r.reg.rowVersion,
        createdAt: r.reg.createdAt.toISOString(),
        updatedAt: r.reg.updatedAt.toISOString(),
      })),
    };
  }

  async createRegularization(
    principal: AuthenticatedPrincipal,
    input: CreateRegularizationInput,
    requestId: string,
  ) {
    const repoRead = createAttendanceRepository(this.database);
    const callerEmp = await repoRead.findEmployeeAttendanceProfileByUserId(
      principal.companyId,
      principal.userId,
    );

    const targetEmployeeId = input.employeeId ?? callerEmp?.id;
    if (!targetEmployeeId) {
      throw new AppError(
        'HR_PROFILE_NOT_LINKED',
        'Your account is not linked to an HR employee profile. Contact HR to link your profile first.',
        403,
      );
    }

    const isForOtherEmployee = !callerEmp || targetEmployeeId !== callerEmp.id;
    if (
      isForOtherEmployee &&
      !isAdministrator(principal) &&
      !hasPermission(principal, 'hr.attendance.manage')
    ) {
      throw new ForbiddenError(
        'You can only submit attendance regularizations for yourself.',
      );
    }
    if (
      !isForOtherEmployee &&
      !isAdministrator(principal) &&
      !hasPermission(principal, 'hr.attendance.self.regularize') &&
      !hasPermission(principal, 'hr.attendance.manage')
    ) {
      throw new ForbiddenError();
    }

    const emp = await repoRead.findEmployeeAttendanceProfileById(
      principal.companyId,
      targetEmployeeId,
    );
    if (!emp) {
      throw new NotFoundError('HR employee profile not found.');
    }
    if (emp.employmentStatus === 'exited') {
      throw new AppError(
        'EMPLOYEE_EXITED',
        'Attendance regularizations cannot be submitted for exited employees.',
        409,
      );
    }

    const todayIst = getBusinessDayString(new Date());
    if (input.attendanceDate > todayIst) {
      throw new AppError(
        'VALIDATION_ERROR',
        'Attendance regularizations cannot be submitted for future dates.',
        422,
      );
    }
    if (
      input.attendanceDate < emp.joiningDate ||
      (emp.exitDate && input.attendanceDate > emp.exitDate)
    ) {
      throw new AppError(
        'VALIDATION_ERROR',
        `Attendance date ${input.attendanceDate} falls outside employment dates.`,
        422,
      );
    }

    const shifts = await repoRead.listCompanyShifts(principal.companyId);
    const shift = resolveEffectiveShift(shifts, emp.defaultShiftId);

    const requestedInAt = input.requestedInAt ? new Date(input.requestedInAt) : null;
    const requestedOutAt = input.requestedOutAt ? new Date(input.requestedOutAt) : null;
    const maxAllowedMs = Date.now() + 5 * 60_000;

    if (requestedInAt) {
      if (requestedInAt.getTime() > maxAllowedMs) {
        throw new AppError('VALIDATION_ERROR', 'Requested punch-in time cannot be in the future.', 422);
      }
      if (resolveAttendanceDate(requestedInAt, shift) !== input.attendanceDate) {
        throw new AppError(
          'VALIDATION_ERROR',
          `Requested punch-in time does not resolve to attendance date ${input.attendanceDate} under shift ${shift.code}.`,
          422,
        );
      }
    }
    if (requestedOutAt) {
      if (requestedOutAt.getTime() > maxAllowedMs) {
        throw new AppError('VALIDATION_ERROR', 'Requested punch-out time cannot be in the future.', 422);
      }
      if (resolveAttendanceDate(requestedOutAt, shift) !== input.attendanceDate) {
        throw new AppError(
          'VALIDATION_ERROR',
          `Requested punch-out time does not resolve to attendance date ${input.attendanceDate} under shift ${shift.code}.`,
          422,
        );
      }
    }

    const { year, month, yearMonth } = parseYearMonthFromIsoDate(input.attendanceDate);
    const excludeUserIds = Array.from(
      new Set([principal.userId, ...(emp.userId ? [emp.userId] : [])]),
    );

    return this.database.transaction(async (tx) => {
      const repo = createAttendanceRepository(tx);
      await repo.acquireSharedMonthLock(tx, principal.companyId, yearMonth);
      await this.assertMonthNotLockedInTx(tx, principal.companyId, year, month);

      const eligibleApprovers = await listEligibleAttendanceApproverUserIds(
        principal.companyId,
        emp,
        excludeUserIds,
        tx,
      );
      if (eligibleApprovers.length === 0) {
        throw new AppError(
          'NO_ELIGIBLE_APPROVER',
          'No eligible active approver is available to review this regularization request. Assign an active reporting manager with approval permission or ensure another active HR manager exists.',
          422,
        );
      }

      const requestNumber = await repo.nextRegularizationNumber(principal.companyId, year);
      let inserted;
      try {
        inserted = await repo.insertRegularization({
          companyId: principal.companyId,
          requestNumber,
          employeeId: emp.id,
          attendanceDate: input.attendanceDate,
          requestType: input.requestType,
          requestedInAt,
          requestedOutAt,
          requestedStatus: input.requestedStatus ?? null,
          reason: input.reason,
          status: 'pending',
          requestedByUserId: principal.userId,
        });
      } catch (err) {
        if (
          err &&
          typeof err === 'object' &&
          'code' in err &&
          err.code === '23505' &&
          'constraint' in err &&
          err.constraint === 'hr_attendance_regularizations_pending_day_uidx'
        ) {
          throw new ConflictError(
            `A pending regularization request already exists for ${emp.employeeCode} on ${input.attendanceDate}.`,
          );
        }
        throw err;
      }

      await repo.insertNotificationsIgnoreConflict(
        eligibleApprovers.map((recipientUserId) => ({
          companyId: principal.companyId,
          recipientUserId,
          type: 'hr.attendance.regularization_submitted',
          severity: 'info' as const,
          title: `Attendance regularization ${requestNumber}`,
          message: `${emp.fullName} (${emp.employeeCode}) submitted a ${input.requestType.replace(/_/g, ' ')} request for ${input.attendanceDate}.`,
          link: '/hr/attendance/regularizations?status=pending',
          targetType: 'hr_attendance_regularization',
          targetId: inserted.id,
          dedupKey: `hr-reg-submit:${inserted.id}:${recipientUserId}`,
        })),
      );

      await this.audit(
        tx,
        principal,
        requestId,
        'hr.attendance.regularization_submitted',
        'hr_attendance_regularization',
        inserted.id,
        {
          requestNumber,
          employeeId: emp.id,
          employeeCode: emp.employeeCode,
          attendanceDate: input.attendanceDate,
          requestType: input.requestType,
        },
      );

      return {
        ...inserted,
        employeeCode: emp.employeeCode,
        employeeName: emp.fullName,
        requestedInAt: inserted.requestedInAt ? inserted.requestedInAt.toISOString() : null,
        requestedOutAt: inserted.requestedOutAt ? inserted.requestedOutAt.toISOString() : null,
        decidedAt: null,
        createdAt: inserted.createdAt.toISOString(),
        updatedAt: inserted.updatedAt.toISOString(),
      };
    });
  }

  async decideRegularization(
    principal: AuthenticatedPrincipal,
    id: string,
    input: DecideRegularizationInput,
    requestId: string,
  ) {
    return this.database.transaction(async (tx) => {
      const repo = createAttendanceRepository(tx);
      const found = await repo.findRegularizationById(principal.companyId, id);
      if (!found) {
        throw new NotFoundError('Attendance regularization request not found.');
      }
      if (found.reg.status !== 'pending') {
        throw new ConflictError(
          `Regularization ${found.reg.requestNumber} has already been ${found.reg.status}.`,
        );
      }
      if (found.reg.rowVersion !== input.expectedVersion) {
        throw new ConflictError(
          'Regularization was updated concurrently. Refresh and try again.',
        );
      }

      const canManageCompany =
        isAdministrator(principal) || hasPermission(principal, 'hr.attendance.manage');
      let canApproveTeam = false;
      if (!canManageCompany && hasPermission(principal, 'hr.attendance.approve')) {
        const callerEmp = await repo.findEmployeeAttendanceProfileByUserId(
          principal.companyId,
          principal.userId,
        );
        if (callerEmp && found.reportingManagerEmployeeId === callerEmp.id) {
          canApproveTeam = true;
        }
      }
      if (!canManageCompany && !canApproveTeam) {
        throw new ForbiddenError(
          'You do not have permission to decide attendance regularizations for this employee.',
        );
      }

      const isSelf =
        principal.userId === found.reg.requestedByUserId ||
        (found.employeeUserId !== null && principal.userId === found.employeeUserId);
      if (isSelf && !isAdministrator(principal)) {
        throw new AppError(
          'SELF_APPROVAL_FORBIDDEN',
          'Non-administrators cannot approve or reject their own attendance regularization requests.',
          403,
        );
      }
      const administratorOverride = isSelf && isAdministrator(principal);

      const { year, month, yearMonth } = parseYearMonthFromIsoDate(found.reg.attendanceDate);
      await repo.acquireSharedMonthLock(tx, principal.companyId, yearMonth);
      await this.assertMonthNotLockedInTx(tx, principal.companyId, year, month);

      const now = new Date();
      const targetStatus = input.decision === 'approve' ? 'approved' : 'rejected';
      const updated = await repo.updateRegularizationStatus({
        companyId: principal.companyId,
        id,
        expectedVersion: input.expectedVersion,
        status: targetStatus,
        decidedByUserId: principal.userId,
        decisionReason: input.decisionReason ?? null,
        decidedAt: now,
      });
      if (!updated) {
        throw new ConflictError('Regularization status changed before update. Refresh and try again.');
      }

      if (targetStatus === 'approved') {
        if (found.reg.requestType === 'missed_punch') {
          if (found.reg.requestedInAt) {
            await repo.insertPunch(
              {
                companyId: principal.companyId,
                employeeId: found.reg.employeeId,
                punchedAt: found.reg.requestedInAt,
                attendanceDate: found.reg.attendanceDate,
                isDebounced: false,
                direction: 'in',
                source: 'regularization',
                regularizationId: found.reg.id,
                notes: found.reg.reason,
                createdByUserId: principal.userId,
              },
              { ignoreConflict: true },
            );
          }
          if (found.reg.requestedOutAt) {
            await repo.insertPunch(
              {
                companyId: principal.companyId,
                employeeId: found.reg.employeeId,
                punchedAt: found.reg.requestedOutAt,
                attendanceDate: found.reg.attendanceDate,
                isDebounced: false,
                direction: 'out',
                source: 'regularization',
                regularizationId: found.reg.id,
                notes: found.reg.reason,
                createdByUserId: principal.userId,
              },
              { ignoreConflict: true },
            );
          }
          await this.recomputeSingleEmployeeDayInTx(
            tx,
            principal.companyId,
            found.reg.employeeId,
            found.reg.attendanceDate,
          );
        } else if (found.reg.requestedStatus) {
          await this.recomputeSingleEmployeeDayInTx(
            tx,
            principal.companyId,
            found.reg.employeeId,
            found.reg.attendanceDate,
          );
          await repo.clearDailyOverrideAndSetApprovedReg({
            companyId: principal.companyId,
            employeeId: found.reg.employeeId,
            attendanceDate: found.reg.attendanceDate,
            status: found.reg.requestedStatus as HrDailyAttendanceStatus,
            regularizationId: found.reg.id,
          });
        }
      }

      if (found.reg.requestedByUserId !== principal.userId) {
        await repo.insertNotificationsIgnoreConflict([
          {
            companyId: principal.companyId,
            recipientUserId: found.reg.requestedByUserId,
            type:
              targetStatus === 'approved'
                ? 'hr.attendance.regularization_approved'
                : 'hr.attendance.regularization_rejected',
            severity: targetStatus === 'approved' ? ('success' as const) : ('warning' as const),
            title: `Regularization ${found.reg.requestNumber} ${targetStatus}`,
            message: `${found.reg.requestNumber} for ${found.reg.attendanceDate} was ${targetStatus}${input.decisionReason ? `: ${input.decisionReason}` : '.'}`,
            link: '/hr/my-attendance',
            targetType: 'hr_attendance_regularization',
            targetId: found.reg.id,
            dedupKey: `hr-reg-decide:${found.reg.id}:${targetStatus}`,
          },
        ]);
      }

      await this.audit(
        tx,
        principal,
        requestId,
        targetStatus === 'approved'
          ? 'hr.attendance.regularization_approved'
          : 'hr.attendance.regularization_rejected',
        'hr_attendance_regularization',
        found.reg.id,
        {
          requestNumber: found.reg.requestNumber,
          employeeId: found.reg.employeeId,
          employeeCode: found.employeeCode,
          attendanceDate: found.reg.attendanceDate,
          requestType: found.reg.requestType,
          decisionReason: input.decisionReason ?? null,
          ...(administratorOverride ? { administratorOverride: true } : {}),
        },
      );

      return {
        ...updated,
        requestedInAt: updated.requestedInAt ? updated.requestedInAt.toISOString() : null,
        requestedOutAt: updated.requestedOutAt ? updated.requestedOutAt.toISOString() : null,
        decidedAt: updated.decidedAt ? updated.decidedAt.toISOString() : null,
        createdAt: updated.createdAt.toISOString(),
        updatedAt: updated.updatedAt.toISOString(),
      };
    });
  }

  async cancelRegularization(
    principal: AuthenticatedPrincipal,
    id: string,
    expectedVersion: number,
    requestId: string,
  ) {
    return this.database.transaction(async (tx) => {
      const repo = createAttendanceRepository(tx);
      const found = await repo.findRegularizationById(principal.companyId, id);
      if (!found) {
        throw new NotFoundError('Attendance regularization request not found.');
      }
      if (found.reg.status !== 'pending') {
        throw new ConflictError(
          `Only pending regularizations can be cancelled (current status: ${found.reg.status}).`,
        );
      }
      const isRequester = found.reg.requestedByUserId === principal.userId;
      const canManage =
        isAdministrator(principal) || hasPermission(principal, 'hr.attendance.manage');
      if (!isRequester && !canManage) {
        throw new ForbiddenError('Only the requester or an HR manager can cancel this request.');
      }
      if (found.reg.rowVersion !== expectedVersion) {
        throw new ConflictError('Regularization was updated concurrently. Refresh and try again.');
      }

      const { year, month, yearMonth } = parseYearMonthFromIsoDate(found.reg.attendanceDate);
      await repo.acquireSharedMonthLock(tx, principal.companyId, yearMonth);
      await this.assertMonthNotLockedInTx(tx, principal.companyId, year, month);

      const updated = await repo.updateRegularizationStatus({
        companyId: principal.companyId,
        id,
        expectedVersion,
        status: 'cancelled',
        decidedByUserId: principal.userId,
        decisionReason: 'Cancelled by requester',
        decidedAt: new Date(),
      });
      if (!updated) {
        throw new ConflictError('Regularization status changed concurrently.');
      }

      await this.audit(
        tx,
        principal,
        requestId,
        'hr.attendance.regularization_cancelled',
        'hr_attendance_regularization',
        id,
        {
          requestNumber: found.reg.requestNumber,
          employeeId: found.reg.employeeId,
          attendanceDate: found.reg.attendanceDate,
        },
      );

      return {
        ...updated,
        requestedInAt: updated.requestedInAt ? updated.requestedInAt.toISOString() : null,
        requestedOutAt: updated.requestedOutAt ? updated.requestedOutAt.toISOString() : null,
        decidedAt: updated.decidedAt ? updated.decidedAt.toISOString() : null,
        createdAt: updated.createdAt.toISOString(),
        updatedAt: updated.updatedAt.toISOString(),
      };
    });
  }
}

export async function listEligibleAttendanceApproverUserIds(
  companyId: string,
  employee: { reportingManagerEmployeeId: string | null },
  excludeUserIds: readonly string[],
  executor: DatabaseExecutor = db,
): Promise<string[]> {
  return createAttendanceRepository(executor).listEligibleAttendanceApproverUserIds(
    companyId,
    employee.reportingManagerEmployeeId,
    excludeUserIds,
  );
}

export const attendanceService = new AttendanceService();
