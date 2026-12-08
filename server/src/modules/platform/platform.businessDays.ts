import { env } from '../../config/env.js';
import { activeCompanyProfile, type CompanyProfile, type WeekdayCode } from '../../config/profiles/index.js';

export const REMINDER_AFTER_BUSINESS_DAYS = 1;
export const ESCALATE_AFTER_BUSINESS_DAYS = 2;

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export type BusinessDayOptions = {
  timeZone?: string;
  workingDays?: readonly WeekdayCode[];
  holidayDates?: ReadonlySet<string>;
};

export function getActiveWorkWeekDays(
  profile: Pick<CompanyProfile, 'workWeekDays'> = activeCompanyProfile,
): readonly WeekdayCode[] {
  return profile.workWeekDays;
}

function isHolidaySet(value: unknown): value is ReadonlySet<string> {
  return Boolean(value && typeof value === 'object' && typeof (value as ReadonlySet<string>).has === 'function');
}

function resolveBusinessDayOptions(
  workWeekDaysOrTimeZoneOrOptions?: readonly WeekdayCode[] | string | ReadonlySet<string> | BusinessDayOptions,
  holidayDatesOrOptions?: ReadonlySet<string> | BusinessDayOptions,
): { timeZone: string; workingDaySet: Set<string>; holidayDates?: ReadonlySet<string> } {
  const opts: BusinessDayOptions = {};

  if (Array.isArray(workWeekDaysOrTimeZoneOrOptions)) {
    opts.workingDays = workWeekDaysOrTimeZoneOrOptions;
  } else if (typeof workWeekDaysOrTimeZoneOrOptions === 'string') {
    opts.timeZone = workWeekDaysOrTimeZoneOrOptions;
  } else if (isHolidaySet(workWeekDaysOrTimeZoneOrOptions)) {
    opts.holidayDates = workWeekDaysOrTimeZoneOrOptions;
  } else if (workWeekDaysOrTimeZoneOrOptions && typeof workWeekDaysOrTimeZoneOrOptions === 'object') {
    Object.assign(opts, workWeekDaysOrTimeZoneOrOptions);
  }

  if (isHolidaySet(holidayDatesOrOptions)) {
    opts.holidayDates = holidayDatesOrOptions;
  } else if (holidayDatesOrOptions && typeof holidayDatesOrOptions === 'object') {
    Object.assign(opts, holidayDatesOrOptions);
  }

  const timeZone = opts.timeZone || env.BUSINESS_TIMEZONE || 'Asia/Kolkata';
  const workingDays = opts.workingDays ?? getActiveWorkWeekDays();
  return {
    timeZone,
    workingDaySet: new Set<string>(workingDays),
    holidayDates: opts.holidayDates,
  };
}

function parseBusinessDateInput(dateOrIstString: Date | string): Date {
  if (dateOrIstString instanceof Date) return dateOrIstString;
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateOrIstString)) {
    return new Date(`${dateOrIstString}T12:00:00+05:30`);
  }
  return new Date(dateOrIstString);
}

function getBusinessDayFormatter(timeZone: string) {
  return new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'short',
  });
}

function getIsoDayFormatter(timeZone: string) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
}

/**
 * Formats a Date into `YYYY-MM-DD` inside the configured business timezone (`Asia/Kolkata` by default).
 */
export function getBusinessDayString(date: Date, timeZone = env.BUSINESS_TIMEZONE || 'Asia/Kolkata'): string {
  return getIsoDayFormatter(timeZone).format(date);
}

/**
 * Computes the unique cycle key for an approval submission cycle so re-submitted/re-edited items
 * get fresh 1-day reminder and 2-day escalation clocks without colliding with historical rows.
 */
export function computeEscalationCycleKey(submittedAt: Date | string): string {
  const date = submittedAt instanceof Date ? submittedAt : new Date(submittedAt);
  if (Number.isNaN(date.getTime())) return 'legacy';
  return date.toISOString();
}

/**
 * Checks whether the given Date or IST `YYYY-MM-DD` string falls on a configured working weekday
 * for the active company profile (or supplied `workWeekDays`) and is NOT an active company holiday
 * in `Asia/Kolkata` (or the configured business timezone).
 */
export function isWorkingDay(
  dateOrIstString: Date | string,
  workWeekDaysOrOptions?: readonly WeekdayCode[] | string | ReadonlySet<string> | BusinessDayOptions,
  holidayDatesOrOptions?: ReadonlySet<string> | BusinessDayOptions,
): boolean {
  const { timeZone, workingDaySet, holidayDates } = resolveBusinessDayOptions(
    workWeekDaysOrOptions,
    holidayDatesOrOptions,
  );
  const date = parseBusinessDateInput(dateOrIstString);
  if (workingDaySet.size === 0 || Number.isNaN(date.getTime())) return false;
  const weekday = getBusinessDayFormatter(timeZone).format(date);
  if (!workingDaySet.has(weekday)) return false;

  if (holidayDates && holidayDates.size > 0) {
    const istDate =
      typeof dateOrIstString === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateOrIstString)
        ? dateOrIstString
        : getIsoDayFormatter(timeZone).format(date);
    if (holidayDates.has(istDate)) return false;
  }
  return true;
}

/**
 * Counts completed 24-hour periods between `start` and `end` whose period-end falls on a working day
 * (configured `workWeekDays` excluding active `holidayDates`) inside `Asia/Kolkata` (or the configured
 * business timezone).
 *
 * Example (Mon-Fri work week): Monday 23:00 IST -> Tuesday 01:00 IST is only 2 hours elapsed
 * (0 completed 24h periods), so this returns 0. Friday 10:00 IST -> Monday 10:00 IST completes
 * 3 x 24h periods (Sat, Sun, Mon), of which only Monday is a working day, so this returns 1.
 */
export function countBusinessDaysBetween(
  start: Date,
  end: Date,
  workWeekDaysOrOptions?: readonly WeekdayCode[] | string | ReadonlySet<string> | BusinessDayOptions,
  holidayDatesOrOptions?: ReadonlySet<string> | BusinessDayOptions,
): number {
  const startMs = start.getTime();
  const endMs = end.getTime();
  if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) return 0;

  const completedPeriods = Math.floor((endMs - startMs) / MS_PER_DAY);
  if (completedPeriods <= 0) return 0;

  const { timeZone, workingDaySet, holidayDates } = resolveBusinessDayOptions(
    workWeekDaysOrOptions,
    holidayDatesOrOptions,
  );
  if (workingDaySet.size === 0) return 0;

  const hasHolidays = Boolean(holidayDates && holidayDates.size > 0);

  // Fast path only when no holiday dates need per-date lookup.
  const fullWeeks = hasHolidays ? 0 : Math.floor(completedPeriods / 7);
  let count = !hasHolidays && timeZone === 'Asia/Kolkata' ? fullWeeks * workingDaySet.size : 0;
  const startPeriod = !hasHolidays && timeZone === 'Asia/Kolkata' ? fullWeeks * 7 + 1 : 1;

  const weekdayFormatter = getBusinessDayFormatter(timeZone);
  const isoDayFormatter = hasHolidays ? getIsoDayFormatter(timeZone) : null;
  for (let period = startPeriod; period <= completedPeriods; period++) {
    const periodEnd = new Date(startMs + period * MS_PER_DAY);
    const weekday = weekdayFormatter.format(periodEnd);
    if (!workingDaySet.has(weekday)) continue;
    if (isoDayFormatter && holidayDates?.has(isoDayFormatter.format(periodEnd))) {
      continue;
    }
    count++;
  }
  return count;
}

/**
 * Evaluates whether a user is on approved leave on `dayStr` (`YYYY-MM-DD` in business timezone).
 */
export function isUserOnLeaveOnDate(
  user: {
    isOnLeave: boolean;
    leaveStartDate: string | null;
    leaveEndDate: string | null;
  },
  dayStr: string,
): boolean {
  if (!user.isOnLeave) return false;
  if (user.leaveStartDate && dayStr < user.leaveStartDate) return false;
  if (user.leaveEndDate && dayStr > user.leaveEndDate) return false;
  return true;
}
