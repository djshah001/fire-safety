import type {
  HrDailyAttendanceStatus,
  HrLeaveSession,
  HrRegularizationRequestedStatus,
} from '../../infrastructure/database/schema/hr.js';

const IST_OFFSET_MINUTES = 330;
const IST_OFFSET_MS = IST_OFFSET_MINUTES * 60_000;
const MS_PER_MINUTE = 60_000;
export const PUNCH_DEBOUNCE_WINDOW_MS = 120_000;

export interface AttendanceShiftRule {
  id?: string | null;
  startTime: string;
  endTime: string;
  isOvernight: boolean;
  breakMinutes: number;
  graceMinutes: number;
  minHalfDayMinutes: number;
  minFullDayMinutes: number;
  overtimeEligible: boolean;
  overtimeThresholdMinutes: number;
}

export interface RawAttendancePunchInput {
  id?: string;
  punchedAt: Date;
}

export interface DebouncedPunchResult<T extends RawAttendancePunchInput> {
  punch: T;
  isDebounced: boolean;
}

export interface ExistingDailyAttendanceSnapshot {
  status: HrDailyAttendanceStatus;
  isManualOverride: boolean;
  overrideReason: string | null;
  overriddenByUserId: string | null;
  overriddenAt: Date | null;
  approvedRegularizationId: string | null;
  approvedRegularizationStatus?: HrRegularizationRequestedStatus | null;
}

export interface ApprovedLeaveDayRule {
  session: HrLeaveSession;
  isPaid: boolean;
}

export interface ComputeDailyAttendanceInput<
  T extends RawAttendancePunchInput = RawAttendancePunchInput,
> {
  attendanceDate: string;
  todayIst: string;
  shift: AttendanceShiftRule;
  punches: readonly T[];
  isHoliday: boolean;
  isWeekOff: boolean;
  isOnLeave: boolean;
  hrLeaveDays?: readonly ApprovedLeaveDayRule[];
  clearStaleOnLeave?: boolean;
  existingRow?: ExistingDailyAttendanceSnapshot | null;
  forceOverwriteManual?: boolean;
}

export interface ComputedDailyAttendance<
  T extends RawAttendancePunchInput = RawAttendancePunchInput,
> {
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
  leaveDayFraction: string;
  paidLeaveFraction: string;
  unpaidLeaveFraction: string;
  approvedRegularizationId: string | null;
  isManualOverride: boolean;
  overrideReason: string | null;
  overriddenByUserId: string | null;
  overriddenAt: Date | null;
  debouncedPunches: Array<DebouncedPunchResult<T>>;
}

export interface MonthlySummaryRow {
  status: HrDailyAttendanceStatus;
  isLate: boolean;
  workedOnHoliday: boolean;
  workedOnWeekOff: boolean;
  workedMinutes: number;
  overtimeMinutes: number;
}

export interface MonthlyAttendanceSummary {
  presentDays: number;
  halfDays: number;
  absentDays: number;
  inProgressDays: number;
  missedPunchDays: number;
  onLeaveDays: number;
  onDutyDays: number;
  holidayDays: number;
  weekOffDays: number;
  lateCount: number;
  workedOnHolidayDays: number;
  workedOnWeekOffDays: number;
  totalWorkedMinutes: number;
  totalOvertimeMinutes: number;
  lateMarkPenaltyDays: number;
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

export function parseTimeToMinutes(hhmm: string): number {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm.trim());
  if (!match) {
    throw new Error(`Invalid HH:MM time string: "${hhmm}"`);
  }
  return Number(match[1]) * 60 + Number(match[2]);
}

export function addDaysToIsoDate(isoDate: string, deltaDays: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) {
    throw new Error(`Invalid YYYY-MM-DD date string: "${isoDate}"`);
  }
  const utc = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + deltaDays);
  const shifted = new Date(utc);
  return `${shifted.getUTCFullYear()}-${pad2(shifted.getUTCMonth() + 1)}-${pad2(shifted.getUTCDate())}`;
}

/**
 * Extracts IST (`UTC+05:30`, no DST) calendar components using fixed minute math.
 */
export function getIstCalendarParts(instant: Date): {
  dateString: string;
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  minuteOfDay: number;
} {
  const istShifted = new Date(instant.getTime() + IST_OFFSET_MS);
  const year = istShifted.getUTCFullYear();
  const month = istShifted.getUTCMonth() + 1;
  const day = istShifted.getUTCDate();
  const hour = istShifted.getUTCHours();
  const minute = istShifted.getUTCMinutes();
  return {
    dateString: `${year}-${pad2(month)}-${pad2(day)}`,
    year,
    month,
    day,
    hour,
    minute,
    minuteOfDay: hour * 60 + minute,
  };
}

/**
 * Parses a calendar date (`YYYY-MM-DD`) and IST time (`HH:MM`) into a concrete UTC `Date`.
 */
export function parseIstDateTimeToUtc(
  isoDate: string,
  timeHHMM: string,
  dayOffset = 0,
): Date {
  const targetDate = dayOffset === 0 ? isoDate : addDaysToIsoDate(isoDate, dayOffset);
  parseTimeToMinutes(timeHHMM);
  return new Date(`${targetDate}T${timeHHMM}:00+05:30`);
}

/**
 * Resolves the business attendance date (`YYYY-MM-DD` in IST) for a punch under a shift.
 * Standard shifts always attribute to the punch's IST date; overnight shifts attribute punches
 * occurring early morning before `min(720, shiftEndMinutes + 240)` to the previous IST date.
 */
export function resolveAttendanceDate(
  punchedAt: Date,
  shift: Pick<AttendanceShiftRule, 'isOvernight' | 'endTime'>,
): string {
  const ist = getIstCalendarParts(punchedAt);
  if (!shift.isOvernight) {
    return ist.dateString;
  }
  const shiftEndMinutes = parseTimeToMinutes(shift.endTime);
  const overnightCutoffMinutes = Math.min(720, shiftEndMinutes + 240);
  if (ist.minuteOfDay < overnightCutoffMinutes) {
    return addDaysToIsoDate(ist.dateString, -1);
  }
  return ist.dateString;
}

/**
 * Computes concrete UTC start/end `Date` instants for a shift on `attendanceDate` (IST).
 */
export function getShiftWindowInstants(
  attendanceDate: string,
  shift: Pick<AttendanceShiftRule, 'startTime' | 'endTime' | 'isOvernight'>,
): { shiftStartAt: Date; shiftEndAt: Date } {
  const shiftStartAt = parseIstDateTimeToUtc(attendanceDate, shift.startTime, 0);
  const shiftEndAt = parseIstDateTimeToUtc(
    attendanceDate,
    shift.endTime,
    shift.isOvernight ? 1 : 0,
  );
  return { shiftStartAt, shiftEndAt };
}

/**
 * Debounces raw punches sorted ascending by timestamp: any punch within 2 minutes (`<= 120_000 ms`)
 * of the previous valid punch is marked `isDebounced = true` and excluded from attendance pairing.
 */
export function debouncePunches<T extends RawAttendancePunchInput>(
  punches: readonly T[],
): { all: Array<DebouncedPunchResult<T>>; valid: T[] } {
  const sorted = [...punches].sort((a, b) => a.punchedAt.getTime() - b.punchedAt.getTime());
  const all: Array<DebouncedPunchResult<T>> = [];
  const valid: T[] = [];
  let lastValidMs: number | null = null;

  for (const punch of sorted) {
    const ms = punch.punchedAt.getTime();
    if (lastValidMs === null || ms - lastValidMs > PUNCH_DEBOUNCE_WINDOW_MS) {
      all.push({ punch, isDebounced: false });
      valid.push(punch);
      lastValidMs = ms;
    } else {
      all.push({ punch, isDebounced: true });
    }
  }

  return { all, valid };
}

/**
 * Pure HR-2 daily attendance calculator implementing:
 * 1. Monotonic break deduction (`gross - min(breakMinutes, max(0, gross - minHalfDayMinutes))`)
 * 2. Grace-threshold late minutes counted from shift start when `offset > graceMinutes`
 * 3. Holiday & week-off short-stay / single-punch preservation
 * 4. Current-day `in_progress` vs past-day `absent` / `missed_punch`
 * 5. Preservation of manual overrides, approved regularizations, and `on_leave` rows
 */
export function computeDailyAttendance<T extends RawAttendancePunchInput>(
  input: ComputeDailyAttendanceInput<T>,
): ComputedDailyAttendance<T> {
  const { shift, attendanceDate, todayIst, isHoliday, isWeekOff, isOnLeave, existingRow } = input;
  const forceOverwriteManual = Boolean(input.forceOverwriteManual);
  const clearStaleOnLeave = Boolean(input.clearStaleOnLeave);
  const hrLeaveDays = input.hrLeaveDays ?? [];
  const { all: debouncedPunches, valid: validPunches } = debouncePunches(input.punches);

  let paidTenths = 0;
  let unpaidTenths = 0;
  let hasFirstHalfLeave = false;
  let hasSecondHalfLeave = false;
  let hasFullLeave = false;

  for (const l of hrLeaveDays) {
    const tenths = l.session === 'full' ? 10 : 5;
    if (l.session === 'full') hasFullLeave = true;
    if (l.session === 'first_half') hasFirstHalfLeave = true;
    if (l.session === 'second_half') hasSecondHalfLeave = true;
    if (l.isPaid) {
      paidTenths += tenths;
    } else {
      unpaidTenths += tenths;
    }
  }
  if (paidTenths + unpaidTenths > 10) {
    // Clamp defensively to 1.0 day max
    paidTenths = Math.min(10, paidTenths);
    unpaidTenths = Math.min(10 - paidTenths, unpaidTenths);
  }
  const hasAnyHrLeave = hrLeaveDays.length > 0;
  const isFullHrLeave = hasFullLeave || (hasFirstHalfLeave && hasSecondHalfLeave) || paidTenths + unpaidTenths >= 10;
  const isHalfHrLeave = hasAnyHrLeave && !isFullHrLeave;

  const manualFullLeaveFallback = !hasAnyHrLeave && isOnLeave && !isHoliday && !isWeekOff;
  const finalPaidFraction = isHoliday || isWeekOff
    ? '0.0'
    : manualFullLeaveFallback
      ? '1.0'
      : (paidTenths / 10).toFixed(1);
  const finalUnpaidFraction = isHoliday || isWeekOff
    ? '0.0'
    : manualFullLeaveFallback
      ? '0.0'
      : (unpaidTenths / 10).toFixed(1);
  const finalTotalLeaveFraction = isHoliday || isWeekOff
    ? '0.0'
    : manualFullLeaveFallback
      ? '1.0'
      : ((paidTenths + unpaidTenths) / 10).toFixed(1);

  const punchCount = validPunches.length;
  const firstInAt = punchCount >= 1 ? validPunches[0]!.punchedAt : null;
  const lastOutAt = punchCount >= 2 ? validPunches[punchCount - 1]!.punchedAt : null;

  const grossMinutes =
    firstInAt && lastOutAt
      ? Math.max(0, Math.floor((lastOutAt.getTime() - firstInAt.getTime()) / MS_PER_MINUTE))
      : 0;

  // Monotonic break deduction: never subtract break time into the half-day floor
  const breakDeduction =
    punchCount >= 2
      ? Math.min(shift.breakMinutes, Math.max(0, grossMinutes - shift.minHalfDayMinutes))
      : 0;
  const workedMinutes = punchCount >= 2 ? Math.max(0, grossMinutes - breakDeduction) : 0;
  const overtimeMinutes =
    punchCount >= 2 && shift.overtimeEligible
      ? Math.max(0, workedMinutes - shift.overtimeThresholdMinutes)
      : 0;

  const { shiftStartAt, shiftEndAt } = getShiftWindowInstants(attendanceDate, shift);

  let isLate = false;
  let lateMinutes = 0;
  let earlyExitMinutes = 0;

  if (!isHoliday && !isWeekOff) {
    if (firstInAt) {
      const arrivalOffsetMinutes = Math.floor(
        (firstInAt.getTime() - shiftStartAt.getTime()) / MS_PER_MINUTE,
      );
      if (arrivalOffsetMinutes > shift.graceMinutes) {
        isLate = true;
        lateMinutes = arrivalOffsetMinutes;
      }
    }
    if (lastOutAt) {
      earlyExitMinutes = Math.max(
        0,
        Math.floor((shiftEndAt.getTime() - lastOutAt.getTime()) / MS_PER_MINUTE),
      );
    }
    if (hasFirstHalfLeave) {
      isLate = false;
      lateMinutes = 0;
    }
    if (hasSecondHalfLeave) {
      earlyExitMinutes = 0;
    }
  }

  const baseResult = {
    attendanceDate,
    shiftId: shift.id ?? null,
    firstInAt,
    lastOutAt,
    grossMinutes,
    workedMinutes,
    lateMinutes,
    earlyExitMinutes,
    overtimeMinutes,
    punchCount,
    isLate,
    leaveDayFraction: finalTotalLeaveFraction,
    paidLeaveFraction: finalPaidFraction,
    unpaidLeaveFraction: finalUnpaidFraction,
    debouncedPunches,
  };

  // Preserve manual override unless forceOverwriteManual is explicitly requested
  if (existingRow?.isManualOverride && !forceOverwriteManual) {
    return {
      ...baseResult,
      status: existingRow.status,
      workedOnHoliday: isHoliday && punchCount > 0,
      workedOnWeekOff: !isHoliday && isWeekOff && punchCount > 0,
      approvedRegularizationId: existingRow.approvedRegularizationId,
      isManualOverride: true,
      overrideReason: existingRow.overrideReason,
      overriddenByUserId: existingRow.overriddenByUserId,
      overriddenAt: existingRow.overriddenAt,
    };
  }

  // Always preserve approved on_duty / status_correction regularization status across recalculations
  if (existingRow?.approvedRegularizationId && existingRow.approvedRegularizationStatus) {
    return {
      ...baseResult,
      status: existingRow.approvedRegularizationStatus,
      workedOnHoliday: isHoliday && punchCount > 0,
      workedOnWeekOff: !isHoliday && isWeekOff && punchCount > 0,
      approvedRegularizationId: existingRow.approvedRegularizationId,
      isManualOverride: false,
      overrideReason: null,
      overriddenByUserId: null,
      overriddenAt: null,
    };
  }

  // Holiday & Week-Off policy (active holiday takes precedence over week-off)
  if (isHoliday || isWeekOff) {
    const offStatus: HrDailyAttendanceStatus = isHoliday ? 'holiday' : 'week_off';
    const workedOnHoliday = isHoliday && punchCount > 0;
    const workedOnWeekOff = !isHoliday && isWeekOff && punchCount > 0;

    let status: HrDailyAttendanceStatus = offStatus;
    if (punchCount >= 2) {
      if (workedMinutes >= shift.minFullDayMinutes) {
        status = 'present';
      } else if (workedMinutes >= shift.minHalfDayMinutes) {
        status = 'half_day';
      } else {
        status = offStatus;
      }
    }

    return {
      ...baseResult,
      status,
      workedOnHoliday,
      workedOnWeekOff,
      approvedRegularizationId: existingRow?.approvedRegularizationId ?? null,
      isManualOverride: false,
      overrideReason: null,
      overriddenByUserId: null,
      overriddenAt: null,
    };
  }

  // Approved HR-3 full-day leave or preserved leave bridge
  if (
    isFullHrLeave ||
    (punchCount === 0 &&
      !isHalfHrLeave &&
      (isOnLeave ||
        (existingRow?.status === 'on_leave' && !forceOverwriteManual && !clearStaleOnLeave)))
  ) {
    const leaveFractions =
      !hasAnyHrLeave && !isOnLeave && existingRow?.status === 'on_leave'
        ? { leaveDayFraction: '1.0', paidLeaveFraction: '1.0', unpaidLeaveFraction: '0.0' }
        : {
            leaveDayFraction: finalTotalLeaveFraction,
            paidLeaveFraction: finalPaidFraction,
            unpaidLeaveFraction: finalUnpaidFraction,
          };
    return {
      ...baseResult,
      ...leaveFractions,
      status: 'on_leave',
      isLate: false,
      lateMinutes: 0,
      earlyExitMinutes: 0,
      overtimeMinutes: 0,
      workedOnHoliday: false,
      workedOnWeekOff: false,
      approvedRegularizationId: existingRow?.approvedRegularizationId ?? null,
      isManualOverride: false,
      overrideReason: null,
      overriddenByUserId: null,
      overriddenAt: null,
    };
  }

  // Standard working day
  const isTodayOrFuture = attendanceDate >= todayIst;
  let status: HrDailyAttendanceStatus;
  if (punchCount === 0) {
    status = isTodayOrFuture ? 'in_progress' : 'absent';
  } else if (punchCount === 1) {
    status = isTodayOrFuture ? 'in_progress' : 'missed_punch';
  } else if (workedMinutes >= shift.minFullDayMinutes) {
    status = 'present';
  } else if (workedMinutes >= shift.minHalfDayMinutes) {
    status = 'half_day';
  } else {
    status = isTodayOrFuture ? 'in_progress' : 'absent';
  }

  return {
    ...baseResult,
    status,
    workedOnHoliday: false,
    workedOnWeekOff: false,
    approvedRegularizationId: existingRow?.approvedRegularizationId ?? null,
    isManualOverride: false,
    overrideReason: null,
    overriddenByUserId: null,
    overriddenAt: null,
  };
}

export function computeMonthlySummary(
  rows: readonly MonthlySummaryRow[],
  lateMarksPerHalfDay: number,
): MonthlyAttendanceSummary {
  const summary: MonthlyAttendanceSummary = {
    presentDays: 0,
    halfDays: 0,
    absentDays: 0,
    inProgressDays: 0,
    missedPunchDays: 0,
    onLeaveDays: 0,
    onDutyDays: 0,
    holidayDays: 0,
    weekOffDays: 0,
    lateCount: 0,
    workedOnHolidayDays: 0,
    workedOnWeekOffDays: 0,
    totalWorkedMinutes: 0,
    totalOvertimeMinutes: 0,
    lateMarkPenaltyDays: 0,
  };

  for (const row of rows) {
    switch (row.status) {
      case 'present':
        summary.presentDays += 1;
        break;
      case 'half_day':
        summary.halfDays += 1;
        break;
      case 'absent':
        summary.absentDays += 1;
        break;
      case 'in_progress':
        summary.inProgressDays += 1;
        break;
      case 'missed_punch':
        summary.missedPunchDays += 1;
        break;
      case 'on_leave':
        summary.onLeaveDays += 1;
        break;
      case 'on_duty':
        summary.onDutyDays += 1;
        break;
      case 'holiday':
        summary.holidayDays += 1;
        break;
      case 'week_off':
        summary.weekOffDays += 1;
        break;
    }
    if (row.isLate) summary.lateCount += 1;
    if (row.workedOnHoliday) summary.workedOnHolidayDays += 1;
    if (row.workedOnWeekOff) summary.workedOnWeekOffDays += 1;
    summary.totalWorkedMinutes += row.workedMinutes;
    summary.totalOvertimeMinutes += row.overtimeMinutes;
  }

  if (lateMarksPerHalfDay > 0) {
    summary.lateMarkPenaltyDays = Math.floor(summary.lateCount / lateMarksPerHalfDay) * 0.5;
  }

  return summary;
}
