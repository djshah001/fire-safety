import { describe, expect, it } from 'vitest';
import type { WeekdayCode } from '../../config/profiles/index.js';
import { AppError } from '../../core/errors/appError.js';
import {
  calculateBalanceSummary,
  calculateLeaveBreakdown,
  calculateProRataQuota,
} from './leave.calculator.js';

const MON_TO_FRI: readonly WeekdayCode[] = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];

describe('HR Phase 3 pure leave calculator', () => {
  it('computes working days, excludes off-days when sandwich disabled, and includes sandwiched off-days/holidays when enabled', () => {
    // 2026-12-04 is Friday, 2026-12-05 Sat, 2026-12-06 Sun, 2026-12-07 Mon
    const clNoSandwich = calculateLeaveBreakdown({
      startDate: '2026-12-04',
      endDate: '2026-12-07',
      startSession: 'full',
      endSession: 'full',
      leaveType: {
        code: 'CL',
        name: 'Casual Leave',
        isPaid: true,
        allowHalfDay: true,
        maxConsecutiveDays: 5,
        requiresDocumentAfterDays: null,
        includeSandwichedOffDays: false,
      },
      workWeekDays: MON_TO_FRI,
    });
    expect(clNoSandwich.totalDays).toBe('2.0');
    expect(clNoSandwich.workingDays).toBe('2.0');
    expect(clNoSandwich.sandwichedDays).toBe('0.0');
    expect(clNoSandwich.days).toHaveLength(2);

    // EL with sandwich + intervening holiday (Fri -> Tue with Wed? No: Fri Dec 4 to Tue Dec 8, Mon Dec 7 is holiday)
    const holidays = new Set(['2026-12-07']);
    const elSandwich = calculateLeaveBreakdown({
      startDate: '2026-12-04',
      endDate: '2026-12-08',
      startSession: 'full',
      endSession: 'full',
      leaveType: {
        code: 'EL',
        name: 'Earned Leave',
        isPaid: true,
        allowHalfDay: false,
        maxConsecutiveDays: null,
        requiresDocumentAfterDays: null,
        includeSandwichedOffDays: true,
      },
      workWeekDays: MON_TO_FRI,
      holidayDates: holidays,
    });
    // Dec 4 (Fri work) + Dec 5 (Sat sand) + Dec 6 (Sun sand) + Dec 7 (Mon holiday sand) + Dec 8 (Tue work) = 5.0
    expect(elSandwich.totalDays).toBe('5.0');
    expect(elSandwich.workingDays).toBe('2.0');
    expect(elSandwich.sandwichedDays).toBe('3.0');
    expect(elSandwich.days.filter((d) => d.isSandwiched)).toHaveLength(3);
  });

  it('enforces working-day boundaries, half-day combinations, allowHalfDay flag, and cross-year rejection', () => {
    // Non-working boundary rejected
    expect(() =>
      calculateLeaveBreakdown({
        startDate: '2026-12-05', // Saturday
        endDate: '2026-12-07',
        startSession: 'full',
        endSession: 'full',
        leaveType: {
          code: 'EL',
          name: 'Earned Leave',
          isPaid: true,
          allowHalfDay: false,
          maxConsecutiveDays: null,
          requiresDocumentAfterDays: null,
          includeSandwichedOffDays: true,
        },
        workWeekDays: MON_TO_FRI,
      }),
    ).toThrowError(AppError);

    // Cross-year rejected
    try {
      calculateLeaveBreakdown({
        startDate: '2026-12-31',
        endDate: '2027-01-01',
        startSession: 'full',
        endSession: 'full',
        leaveType: {
          code: 'EL',
          name: 'Earned Leave',
          isPaid: true,
          allowHalfDay: false,
          maxConsecutiveDays: null,
          requiresDocumentAfterDays: null,
          includeSandwichedOffDays: true,
        },
        workWeekDays: MON_TO_FRI,
      });
      expect.unreachable('Expected cross-year error');
    } catch (err) {
      expect((err as AppError).code).toBe('CROSS_YEAR_LEAVE_NOT_SUPPORTED');
    }

    // Multi-day half-day boundary combinations: 2nd half Mon + full Tue + 1st half Wed = 2.0 days
    const multiHalf = calculateLeaveBreakdown({
      startDate: '2026-12-07',
      endDate: '2026-12-09',
      startSession: 'second_half',
      endSession: 'first_half',
      leaveType: {
        code: 'CL',
        name: 'Casual Leave',
        isPaid: true,
        allowHalfDay: true,
        maxConsecutiveDays: 5,
        requiresDocumentAfterDays: null,
        includeSandwichedOffDays: false,
      },
      workWeekDays: MON_TO_FRI,
    });
    expect(multiHalf.totalDays).toBe('2.0');
    expect(multiHalf.days.map((d) => [d.leaveDate, d.session, d.dayFraction])).toEqual([
      ['2026-12-07', 'second_half', '0.5'],
      ['2026-12-08', 'full', '1.0'],
      ['2026-12-09', 'first_half', '0.5'],
    ]);

    // Invalid multi-day first_half start rejected
    expect(() =>
      calculateLeaveBreakdown({
        startDate: '2026-12-07',
        endDate: '2026-12-08',
        startSession: 'first_half',
        endSession: 'full',
        leaveType: {
          code: 'CL',
          name: 'Casual Leave',
          isPaid: true,
          allowHalfDay: true,
          maxConsecutiveDays: null,
          requiresDocumentAfterDays: null,
          includeSandwichedOffDays: false,
        },
        workWeekDays: MON_TO_FRI,
      }),
    ).toThrowError(AppError);

    // Half-day on non-half-day leave type rejected
    try {
      calculateLeaveBreakdown({
        startDate: '2026-12-07',
        endDate: '2026-12-07',
        startSession: 'first_half',
        endSession: 'first_half',
        leaveType: {
          code: 'EL',
          name: 'Earned Leave',
          isPaid: true,
          allowHalfDay: false,
          maxConsecutiveDays: null,
          requiresDocumentAfterDays: null,
          includeSandwichedOffDays: true,
        },
        workWeekDays: MON_TO_FRI,
      });
      expect.unreachable('Expected half-day disallowed error');
    } catch (err) {
      expect((err as AppError).code).toBe('HALF_DAY_NOT_ALLOWED');
    }
  });

  it('enforces strict > document threshold and maxConsecutiveDays against totalDays', () => {
    const slPolicy = {
      code: 'SL',
      name: 'Sick Leave',
      isPaid: true,
      allowHalfDay: true,
      maxConsecutiveDays: null,
      requiresDocumentAfterDays: '2.0',
      includeSandwichedOffDays: false,
    };

    // Exactly 2.0 days -> documentRequired = false
    const twoDays = calculateLeaveBreakdown({
      startDate: '2026-12-07',
      endDate: '2026-12-08',
      startSession: 'full',
      endSession: 'full',
      leaveType: slPolicy,
      workWeekDays: MON_TO_FRI,
    });
    expect(twoDays.totalDays).toBe('2.0');
    expect(twoDays.documentRequired).toBe(false);

    // 2.5 days -> documentRequired = true
    const twoHalfDays = calculateLeaveBreakdown({
      startDate: '2026-12-07',
      endDate: '2026-12-09',
      startSession: 'full',
      endSession: 'first_half',
      leaveType: slPolicy,
      workWeekDays: MON_TO_FRI,
    });
    expect(twoHalfDays.totalDays).toBe('2.5');
    expect(twoHalfDays.documentRequired).toBe(true);

    // maxConsecutiveDays checked against totalDays (including sandwich!)
    // Mon Dec 7 .. Mon Dec 14 with sandwich enabled -> 8.0 days > maxConsecutiveDays(6)
    try {
      calculateLeaveBreakdown({
        startDate: '2026-12-07',
        endDate: '2026-12-14',
        startSession: 'full',
        endSession: 'full',
        leaveType: {
          code: 'EL',
          name: 'Earned Leave',
          isPaid: true,
          allowHalfDay: false,
          maxConsecutiveDays: 6,
          requiresDocumentAfterDays: null,
          includeSandwichedOffDays: true,
        },
        workWeekDays: MON_TO_FRI,
      });
      expect.unreachable('Expected max consecutive error');
    } catch (err) {
      expect((err as AppError).code).toBe('MAX_CONSECUTIVE_DAYS_EXCEEDED');
    }
  });

  it('computes mid-year pro-rata quotas rounded half-up to nearest 0.5 and allows negative posted LOP balances', () => {
    expect(calculateProRataQuota('12.0', '2026-01-15', 2026)).toBe('12.0'); // 12 months
    expect(calculateProRataQuota('12.0', '2026-01-16', 2026)).toBe('11.0'); // 11 months
    expect(calculateProRataQuota('15.0', '2026-04-15', 2026)).toBe('11.5'); // 15 * 9/12 = 11.25 -> 11.5
    expect(calculateProRataQuota('15.0', '2026-04-16', 2026)).toBe('10.0'); // 15 * 8/12 = 10.0
    expect(calculateProRataQuota('12.0', '2026-12-15', 2026)).toBe('1.0'); // 1 month
    expect(calculateProRataQuota('12.0', '2026-12-16', 2026)).toBe('0.0'); // 0 months

    // LOP negative posted balance & pending deduction
    const lop = calculateBalanceSummary({
      openingDays: '0.0',
      accruedDays: '0.0',
      carryForwardDays: '0.0',
      adjustedDays: '0.0',
      usedDays: '3.5',
      pendingDays: '1.0',
    });
    expect(lop.postedBalance).toBe('-3.5');
    expect(lop.availableDays).toBe('-4.5');
  });
});
