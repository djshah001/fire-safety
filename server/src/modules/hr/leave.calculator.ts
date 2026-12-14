import { Decimal } from 'decimal.js';
import type { WeekdayCode } from '../../config/profiles/index.js';
import { AppError } from '../../core/errors/appError.js';
import type { HrLeaveSession } from '../../infrastructure/database/schema/hr.js';
import { isWorkingDay } from '../platform/platform.businessDays.js';

export type LeaveDayAllocation = {
  leaveDate: string;
  session: HrLeaveSession;
  dayFraction: string; // '1.0' | '0.5'
  isPaid: boolean;
  isSandwiched: boolean;
};

export type LeaveBreakdownInput = {
  startDate: string;
  endDate: string;
  startSession: HrLeaveSession;
  endSession: HrLeaveSession;
  leaveType: {
    code: string;
    name: string;
    isPaid: boolean;
    allowHalfDay: boolean;
    maxConsecutiveDays: number | null;
    requiresDocumentAfterDays: string | number | null;
    includeSandwichedOffDays: boolean;
  };
  workWeekDays?: readonly WeekdayCode[];
  holidayDates?: ReadonlySet<string>;
};

export type LeaveBreakdownResult = {
  leaveYear: number;
  totalDays: string;
  workingDays: string;
  sandwichedDays: string;
  documentRequired: boolean;
  days: LeaveDayAllocation[];
};

export function addCalendarDays(dateStr: string, deltaDays: number): string {
  const parts = dateStr.split('-').map(Number);
  const y = parts[0] ?? 2026;
  const m = parts[1] ?? 1;
  const d = parts[2] ?? 1;
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

export function listCalendarDatesBetween(startDate: string, endDate: string): string[] {
  const result: string[] = [];
  let cursor = startDate;
  while (cursor <= endDate) {
    result.push(cursor);
    cursor = addCalendarDays(cursor, 1);
  }
  return result;
}

export function roundHalfUpToHalfDay(value: Decimal): Decimal {
  return value.mul(2).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).div(2);
}

/**
 * Mid-year pro-rata quota rule:
 * - Joined on or before the 15th: joining month counts (months = 13 - joinMonth)
 * - Joined after the 15th: starts next month (months = 12 - joinMonth)
 * - Rounded half-up to the nearest 0.5 day using exact Decimal math.
 */
export function calculateProRataQuota(
  annualQuotaDays: string | number,
  joiningDate: string,
  leaveYear: number,
): string {
  const annualQuota = new Decimal(annualQuotaDays);
  if (annualQuota.lte(0)) {
    return '0.0';
  }
  const yearStart = `${leaveYear}-01-01`;
  const yearEnd = `${leaveYear}-12-31`;
  if (joiningDate <= yearStart) {
    return roundHalfUpToHalfDay(annualQuota).toFixed(1);
  }
  if (joiningDate > yearEnd) {
    return '0.0';
  }
  const parts = joiningDate.split('-').map(Number);
  const joinMonth = parts[1] ?? 1;
  const joinDay = parts[2] ?? 1;
  const monthsRemaining = joinDay <= 15 ? 13 - joinMonth : 12 - joinMonth;
  if (monthsRemaining <= 0) {
    return '0.0';
  }
  return roundHalfUpToHalfDay(annualQuota.mul(monthsRemaining).div(12)).toFixed(1);
}

export function calculateBalanceSummary(balance: {
  openingDays: string | number;
  accruedDays: string | number;
  carryForwardDays: string | number;
  adjustedDays: string | number;
  usedDays: string | number;
  pendingDays: string | number;
}): {
  postedBalance: string;
  availableDays: string;
} {
  const opening = new Decimal(balance.openingDays);
  const accrued = new Decimal(balance.accruedDays);
  const cf = new Decimal(balance.carryForwardDays);
  const adjusted = new Decimal(balance.adjustedDays);
  const used = new Decimal(balance.usedDays);
  const pending = new Decimal(balance.pendingDays);

  const posted = opening.plus(accrued).plus(cf).plus(adjusted).minus(used);
  const available = posted.minus(pending);

  return {
    postedBalance: posted.toFixed(1),
    availableDays: available.toFixed(1),
  };
}

export function calculateLeaveBreakdown(input: LeaveBreakdownInput): LeaveBreakdownResult {
  const { startDate, endDate, startSession, endSession, leaveType, workWeekDays, holidayDates } =
    input;

  if (endDate < startDate) {
    throw new AppError('VALIDATION_ERROR', 'End date must be on or after start date.', 422);
  }

  if (startDate.slice(0, 4) !== endDate.slice(0, 4)) {
    throw new AppError(
      'CROSS_YEAR_LEAVE_NOT_SUPPORTED',
      'Leave requests cannot span across calendar years. Split the request at Dec 31 and Jan 1.',
      422,
    );
  }

  const leaveYear = Number(startDate.slice(0, 4));
  if (!Number.isInteger(leaveYear) || leaveYear < 2020 || leaveYear > 2100) {
    throw new AppError('VALIDATION_ERROR', 'Leave year must be between 2020 and 2100.', 422);
  }

  if (startDate === endDate && startSession !== endSession) {
    throw new AppError(
      'VALIDATION_ERROR',
      'Single-day leave must use the same start and end session.',
      422,
    );
  }

  if (
    startDate !== endDate &&
    ((startSession !== 'full' && startSession !== 'second_half') ||
      (endSession !== 'full' && endSession !== 'first_half'))
  ) {
    throw new AppError(
      'VALIDATION_ERROR',
      'Multi-day leave may start on Full Day or Second Half, and end on Full Day or First Half.',
      422,
    );
  }

  if ((startSession !== 'full' || endSession !== 'full') && !leaveType.allowHalfDay) {
    throw new AppError(
      'HALF_DAY_NOT_ALLOWED',
      `${leaveType.name} (${leaveType.code}) does not allow half-day leave.`,
      422,
    );
  }

  if (!isWorkingDay(startDate, { workingDays: workWeekDays, holidayDates })) {
    throw new AppError(
      'LEAVE_BOUNDARY_NON_WORKING_DAY',
      `Leave start date (${startDate}) must be a scheduled working day.`,
      422,
    );
  }
  if (!isWorkingDay(endDate, { workingDays: workWeekDays, holidayDates })) {
    throw new AppError(
      'LEAVE_BOUNDARY_NON_WORKING_DAY',
      `Leave end date (${endDate}) must be a scheduled working day.`,
      422,
    );
  }

  const dates = listCalendarDatesBetween(startDate, endDate);
  const days: LeaveDayAllocation[] = [];
  let workingDays = new Decimal(0);
  let sandwichedDays = new Decimal(0);

  for (const dateStr of dates) {
    const working = isWorkingDay(dateStr, { workingDays: workWeekDays, holidayDates });
    if (working) {
      const session: HrLeaveSession =
        startDate === endDate
          ? startSession
          : dateStr === startDate
            ? startSession
            : dateStr === endDate
              ? endSession
              : 'full';
      const fraction = session === 'full' ? new Decimal('1.0') : new Decimal('0.5');
      workingDays = workingDays.plus(fraction);
      days.push({
        leaveDate: dateStr,
        session,
        dayFraction: fraction.toFixed(1),
        isPaid: leaveType.isPaid,
        isSandwiched: false,
      });
    } else if (leaveType.includeSandwichedOffDays) {
      sandwichedDays = sandwichedDays.plus(1);
      days.push({
        leaveDate: dateStr,
        session: 'full',
        dayFraction: '1.0',
        isPaid: leaveType.isPaid,
        isSandwiched: true,
      });
    }
  }

  const totalDays = workingDays.plus(sandwichedDays);

  if (leaveType.maxConsecutiveDays !== null && totalDays.gt(leaveType.maxConsecutiveDays)) {
    throw new AppError(
      'MAX_CONSECUTIVE_DAYS_EXCEEDED',
      `${leaveType.name} permits at most ${leaveType.maxConsecutiveDays} consecutive days per request (requested ${totalDays.toFixed(1)}).`,
      422,
    );
  }

  // Strict > check (e.g., for requiresDocumentAfterDays = 2.0: 2.0 -> false, 2.5+ -> true)
  const documentRequired =
    leaveType.requiresDocumentAfterDays !== null &&
    totalDays.gt(new Decimal(leaveType.requiresDocumentAfterDays));

  return {
    leaveYear,
    totalDays: totalDays.toFixed(1),
    workingDays: workingDays.toFixed(1),
    sandwichedDays: sandwichedDays.toFixed(1),
    documentRequired,
    days,
  };
}
