import { and, eq } from 'drizzle-orm';
import type { WeekdayCode } from '../../config/profiles/index.js';
import { companyHolidays } from '../../infrastructure/database/schema/platform.js';
import type { DatabaseExecutor } from '../../infrastructure/database/db.js';
import { isWorkingDay } from '../../modules/platform/platform.businessDays.js';

const DEFAULT_PROJECT_WORK_WEEK: readonly WeekdayCode[] = [
  'Mon',
  'Tue',
  'Wed',
  'Thu',
  'Fri',
  'Sat',
];

function toHolidaySet(
  holidays: ReadonlySet<string> | readonly string[] | undefined,
): ReadonlySet<string> {
  if (!holidays) return new Set<string>();
  return holidays instanceof Set ? holidays : new Set(holidays);
}

/**
 * Adds signed calendar days to an ISO `YYYY-MM-DD` date string cleanly using UTC calendar arithmetic
 * (safe across DST boundaries and timezone shifts; represents IST business dates).
 */
export function addCalendarDays(isoDate: string, deltaDays: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d! + deltaDays));
  return dt.toISOString().slice(0, 10);
}

/**
 * Checks whether an ISO `YYYY-MM-DD` date is a working day in `Asia/Kolkata`,
 * skipping Sundays, active company holidays, and optional non-working weekdays.
 */
export function isProjectWorkingDay(
  isoDate: string,
  holidays?: ReadonlySet<string> | readonly string[],
  workWeekDays: readonly WeekdayCode[] = DEFAULT_PROJECT_WORK_WEEK,
): boolean {
  const holidaySet = toHolidaySet(holidays);
  return isWorkingDay(isoDate, {
    timeZone: 'Asia/Kolkata',
    workingDays: workWeekDays,
    holidayDates: holidaySet,
  });
}

/**
 * Snaps an ISO `YYYY-MM-DD` date forward to the next working day if it currently falls
 * on a Sunday (or configured week-off) or an active company holiday.
 */
export function snapForwardToWorkingDay(
  isoDate: string,
  holidays?: ReadonlySet<string> | readonly string[],
  workWeekDays: readonly WeekdayCode[] = DEFAULT_PROJECT_WORK_WEEK,
): string {
  const holidaySet = toHolidaySet(holidays);
  let cursor = isoDate;
  for (let i = 0; i < 366; i++) {
    if (isProjectWorkingDay(cursor, holidaySet, workWeekDays)) {
      return cursor;
    }
    cursor = addCalendarDays(cursor, 1);
  }
  return cursor;
}

/**
 * Advances `startDate` (`YYYY-MM-DD`) by `days` working days in `Asia/Kolkata`,
 * skipping Sundays (or non-working `workWeekDays`) and active `company_holidays`.
 */
export function addWorkingDays(
  startDate: string,
  days: number,
  holidays?: ReadonlySet<string> | readonly string[],
  workWeekDays: readonly WeekdayCode[] = DEFAULT_PROJECT_WORK_WEEK,
): string {
  const holidaySet = toHolidaySet(holidays);
  if (days === 0) return startDate;

  const step = days > 0 ? 1 : -1;
  let remaining = Math.abs(Math.trunc(days));
  let cursor = startDate;

  // Guard bound prevents infinite loops if a company profile has zero working days.
  let safetyCounter = 0;
  while (remaining > 0 && safetyCounter < 3650) {
    cursor = addCalendarDays(cursor, step);
    safetyCounter++;
    if (isProjectWorkingDay(cursor, holidaySet, workWeekDays)) {
      remaining--;
    }
  }
  return cursor;
}

/**
 * Loads active company holiday `YYYY-MM-DD` strings from `company_holidays`
 * inside an active DB connection or transaction.
 */
export async function loadActiveHolidayDatesSet(
  executor: DatabaseExecutor,
  companyId: string,
): Promise<ReadonlySet<string>> {
  if (!executor || typeof executor.select !== 'function') {
    return new Set<string>();
  }
  const rows = await executor
    .select({ holidayDate: companyHolidays.holidayDate })
    .from(companyHolidays)
    .where(
      and(
        eq(companyHolidays.companyId, companyId),
        eq(companyHolidays.isActive, true),
      ),
    );
  return new Set(rows.map((r) => r.holidayDate));
}
