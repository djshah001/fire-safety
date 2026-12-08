import { describe, expect, it } from 'vitest';
import { activeCompanyProfile } from '../../config/profiles/index.js';
import {
  ESCALATE_AFTER_BUSINESS_DAYS,
  REMINDER_AFTER_BUSINESS_DAYS,
  computeEscalationCycleKey,
  countBusinessDaysBetween,
  getActiveWorkWeekDays,
  getBusinessDayString,
  isUserOnLeaveOnDate,
  isWorkingDay,
} from './platform.businessDays.js';

describe('platform.businessDays', () => {
  it('exports unified SLA threshold constants', () => {
    expect(REMINDER_AFTER_BUSINESS_DAYS).toBe(1);
    expect(ESCALATE_AFTER_BUSINESS_DAYS).toBe(2);
  });

  it('requires a full 24h period: Mon 23:00 IST -> Tue 01:00 IST returns 0', () => {
    const mon2300Ist = new Date('2026-12-07T17:30:00.000Z'); // Mon 23:00 IST
    const tue0100Ist = new Date('2026-12-07T19:30:00.000Z'); // Tue 01:00 IST (2h later)
    const tue2259Ist = new Date('2026-12-08T17:29:59.000Z'); // 23h59m59s later
    const tue2300Ist = new Date('2026-12-08T17:30:00.000Z'); // Exactly 24h later

    expect(countBusinessDaysBetween(mon2300Ist, tue0100Ist)).toBe(0);
    expect(countBusinessDaysBetween(mon2300Ist, tue2259Ist)).toBe(0);
    expect(countBusinessDaysBetween(mon2300Ist, tue2300Ist)).toBe(1);
  });

  it('skips Saturday and Sunday period-ends while counting weekdays in Asia/Kolkata', () => {
    const fri1000 = new Date('2026-11-27T04:30:00.000Z'); // Fri 10:00 IST
    const sat1000 = new Date('2026-11-28T04:30:00.000Z'); // Sat 10:00 IST
    const sun1000 = new Date('2026-11-29T04:30:00.000Z'); // Sun 10:00 IST
    const mon1000 = new Date('2026-11-30T04:30:00.000Z'); // Mon 10:00 IST
    const wed1000 = new Date('2026-12-02T04:30:00.000Z'); // Wed 10:00 IST

    expect(countBusinessDaysBetween(fri1000, sat1000)).toBe(0);
    expect(countBusinessDaysBetween(fri1000, sun1000)).toBe(0);
    expect(countBusinessDaysBetween(fri1000, mon1000)).toBe(1);
    expect(countBusinessDaysBetween(mon1000, wed1000)).toBe(2);
    expect(countBusinessDaysBetween(wed1000, mon1000)).toBe(0);
  });

  it('handles multi-week spans accurately without an arbitrary day cap', () => {
    const start = new Date('2026-01-05T04:30:00.000Z'); // Mon
    const after14Days = new Date(start.getTime() + 14 * 24 * 60 * 60 * 1000);
    const after450Days = new Date(start.getTime() + 450 * 24 * 60 * 60 * 1000);

    expect(countBusinessDaysBetween(start, after14Days)).toBe(10);
    expect(countBusinessDaysBetween(start, after450Days)).toBe(322);
  });

  it('computes IST business date strings, cycle keys, and leave date checks cleanly', () => {
    const utcLate = new Date('2026-12-07T19:00:00.000Z'); // 2026-12-08 00:30 IST
    expect(getBusinessDayString(utcLate, 'Asia/Kolkata')).toBe('2026-12-08');
    expect(computeEscalationCycleKey(utcLate)).toBe('2026-12-07T19:00:00.000Z');

    expect(
      isUserOnLeaveOnDate(
        { isOnLeave: true, leaveStartDate: '2026-12-05', leaveEndDate: '2026-12-08' },
        '2026-12-08',
      ),
    ).toBe(true);
    expect(
      isUserOnLeaveOnDate(
        { isOnLeave: true, leaveStartDate: '2026-12-05', leaveEndDate: '2026-12-07' },
        '2026-12-08',
      ),
    ).toBe(false);
    expect(
      isUserOnLeaveOnDate(
        { isOnLeave: false, leaveStartDate: '2026-12-05', leaveEndDate: '2026-12-08' },
        '2026-12-06',
      ),
    ).toBe(false);
  });

  it('respects configurable per-profile workWeekDays (e.g. Mon-Sat 6-day work week)', () => {
    const fri1000 = new Date('2026-11-27T04:30:00.000Z'); // Fri 10:00 IST
    const sat1000 = new Date('2026-11-28T04:30:00.000Z'); // Sat 10:00 IST
    const sun1000 = new Date('2026-11-29T04:30:00.000Z'); // Sun 10:00 IST
    const mon1000 = new Date('2026-11-30T04:30:00.000Z'); // Mon 10:00 IST
    const after14Days = new Date(fri1000.getTime() + 14 * 24 * 60 * 60 * 1000);

    const monSat = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
    expect(isWorkingDay(sat1000, { workingDays: monSat })).toBe(true);
    expect(isWorkingDay(sun1000, { workingDays: monSat })).toBe(false);
    expect(countBusinessDaysBetween(fri1000, sat1000, { workingDays: monSat })).toBe(1);
    expect(countBusinessDaysBetween(fri1000, sun1000, { workingDays: monSat })).toBe(1);
    expect(countBusinessDaysBetween(fri1000, mon1000, { workingDays: monSat })).toBe(2);
    expect(countBusinessDaysBetween(fri1000, after14Days, { workingDays: monSat })).toBe(12);

    const prevWorkWeek = [...activeCompanyProfile.workWeekDays];
    try {
      activeCompanyProfile.workWeekDays = [...monSat];
      expect(getActiveWorkWeekDays()).toEqual([...monSat]);
      expect(countBusinessDaysBetween(fri1000, sat1000)).toBe(1);
      expect(countBusinessDaysBetween(fri1000, mon1000)).toBe(2);
      expect(countBusinessDaysBetween(fri1000, after14Days)).toBe(12);
    } finally {
      activeCompanyProfile.workWeekDays = prevWorkWeek;
    }
  });

  it('excludes active company holidays in isWorkingDay and countBusinessDaysBetween while preserving 24h boundary rules', () => {
    const monFri = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'] as const;
    const holidays = new Set<string>(['2027-01-26']); // Tuesday Republic Day

    const tueHolidayIst = new Date('2027-01-26T04:30:00.000Z'); // Tue 10:00 IST
    const wedWorkingIst = new Date('2027-01-27T04:30:00.000Z'); // Wed 10:00 IST
    const monStartIst = new Date('2027-01-25T04:30:00.000Z'); // Mon 10:00 IST

    expect(isWorkingDay('2027-01-26', monFri, holidays)).toBe(false);
    expect(isWorkingDay(tueHolidayIst, monFri, holidays)).toBe(false);
    expect(isWorkingDay('2027-01-26', monFri)).toBe(true);
    expect(isWorkingDay(tueHolidayIst, { workingDays: monFri })).toBe(true);
    expect(isWorkingDay('2027-01-27', monFri, holidays)).toBe(true);
    expect(isWorkingDay(wedWorkingIst, { workingDays: monFri, holidayDates: holidays })).toBe(true);

    // Mon 2027-01-25 10:00 IST -> Wed 2027-01-27 10:00 IST completes 2 periods (Tue holiday + Wed working)
    expect(countBusinessDaysBetween(monStartIst, wedWorkingIst, monFri, holidays)).toBe(1);
    expect(countBusinessDaysBetween(monStartIst, wedWorkingIst, { workingDays: monFri, holidayDates: holidays })).toBe(1);
    expect(countBusinessDaysBetween(monStartIst, wedWorkingIst, monFri)).toBe(2);

    // Preserves 24-hour boundary rule even across holidays
    const mon2300Ist = new Date('2027-01-25T17:30:00.000Z'); // Mon 23:00 IST
    const tue0100Ist = new Date('2027-01-25T19:30:00.000Z'); // Tue 01:00 IST (2h later)
    const wed0100Ist = new Date('2027-01-26T19:30:00.000Z'); // Wed 01:00 IST (26h later, 1 completed period ending Tue 23:00 IST holiday)
    expect(countBusinessDaysBetween(mon2300Ist, tue0100Ist, monFri, holidays)).toBe(0);
    expect(countBusinessDaysBetween(mon2300Ist, wed0100Ist, monFri, holidays)).toBe(0);

    // Multi-week span disables the fast path when holidays are provided
    const spanStart = new Date('2027-01-04T04:30:00.000Z'); // Mon
    const spanEnd = new Date(spanStart.getTime() + 28 * 24 * 60 * 60 * 1000); // 4 full weeks = 20 weekdays
    expect(countBusinessDaysBetween(spanStart, spanEnd, monFri)).toBe(20);
    expect(
      countBusinessDaysBetween(spanStart, spanEnd, monFri, new Set(['2027-01-14', '2027-01-26'])),
    ).toBe(18);
  });
});
