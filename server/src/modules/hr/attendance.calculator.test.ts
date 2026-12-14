import { describe, expect, it } from 'vitest';
import {
  computeDailyAttendance,
  computeMonthlySummary,
  debouncePunches,
  getShiftWindowInstants,
  resolveAttendanceDate,
  type AttendanceShiftRule,
} from './attendance.calculator.js';

const STANDARD_SHIFT: AttendanceShiftRule = {
  id: 'shift-gen-day',
  startTime: '09:30',
  endTime: '18:30',
  isOvernight: false,
  breakMinutes: 60,
  graceMinutes: 15,
  minHalfDayMinutes: 240,
  minFullDayMinutes: 480,
  overtimeEligible: true,
  overtimeThresholdMinutes: 540,
};

function ist(isoDate: string, timeHHMMSS: string): Date {
  return new Date(`${isoDate}T${timeHHMMSS}+05:30`);
}

function plusMinutes(base: Date, mins: number): Date {
  return new Date(base.getTime() + mins * 60_000);
}

describe('attendance.calculator (HR-2 pure attendance engine)', () => {
  it('implements monotonic break deduction with the intentional 240-300m plateau and break=0 behavior', () => {
    const start = ist('2026-12-01', '09:30:00');
    const pastToday = '2026-12-05';

    const cases: Array<[number, number, 'absent' | 'half_day' | 'present']> = [
      [239, 239, 'absent'],
      [240, 240, 'half_day'],
      [299, 240, 'half_day'],
      [300, 240, 'half_day'],
      [360, 300, 'half_day'],
      [539, 479, 'half_day'],
      [540, 480, 'present'],
    ];

    for (const [gross, expectedWorked, expectedStatus] of cases) {
      const res = computeDailyAttendance({
        attendanceDate: '2026-12-01',
        todayIst: pastToday,
        shift: STANDARD_SHIFT,
        punches: [{ punchedAt: start }, { punchedAt: plusMinutes(start, gross) }],
        isHoliday: false,
        isWeekOff: false,
        isOnLeave: false,
      });
      expect(res.grossMinutes, `gross=${gross}`).toBe(gross);
      expect(res.workedMinutes, `gross=${gross}`).toBe(expectedWorked);
      expect(res.status, `gross=${gross}`).toBe(expectedStatus);
    }

    const zeroBreakShift: AttendanceShiftRule = { ...STANDARD_SHIFT, breakMinutes: 0 };
    const halfZeroBreak = computeDailyAttendance({
      attendanceDate: '2026-12-01',
      todayIst: pastToday,
      shift: zeroBreakShift,
      punches: [{ punchedAt: start }, { punchedAt: plusMinutes(start, 300) }],
      isHoliday: false,
      isWeekOff: false,
      isOnLeave: false,
    });
    expect(halfZeroBreak.workedMinutes).toBe(300);
    expect(halfZeroBreak.status).toBe('half_day');

    const fullZeroBreak = computeDailyAttendance({
      attendanceDate: '2026-12-01',
      todayIst: pastToday,
      shift: zeroBreakShift,
      punches: [{ punchedAt: start }, { punchedAt: plusMinutes(start, 480) }],
      isHoliday: false,
      isWeekOff: false,
      isOnLeave: false,
    });
    expect(fullZeroBreak.workedMinutes).toBe(480);
    expect(fullZeroBreak.status).toBe('present');
  });

  it('enforces grace-only threshold and counts lateMinutes from shift start when exceeded', () => {
    const baseOpts = {
      attendanceDate: '2026-12-01',
      todayIst: '2026-12-05',
      shift: STANDARD_SHIFT,
      isHoliday: false,
      isWeekOff: false,
      isOnLeave: false,
    };

    const early = computeDailyAttendance({
      ...baseOpts,
      punches: [
        { punchedAt: ist('2026-12-01', '09:20:00') },
        { punchedAt: ist('2026-12-01', '18:30:00') },
      ],
    });
    expect(early.isLate).toBe(false);
    expect(early.lateMinutes).toBe(0);

    const exactGrace = computeDailyAttendance({
      ...baseOpts,
      punches: [
        { punchedAt: ist('2026-12-01', '09:45:00') },
        { punchedAt: ist('2026-12-01', '18:45:00') },
      ],
    });
    expect(exactGrace.isLate).toBe(false);
    expect(exactGrace.lateMinutes).toBe(0);

    const pastGrace = computeDailyAttendance({
      ...baseOpts,
      punches: [
        { punchedAt: ist('2026-12-01', '09:46:00') },
        { punchedAt: ist('2026-12-01', '18:46:00') },
      ],
    });
    expect(pastGrace.isLate).toBe(true);
    expect(pastGrace.lateMinutes).toBe(16);
  });

  it('applies holiday and week-off short-stay and single-punch rules cleanly', () => {
    for (const kind of ['holiday', 'week_off'] as const) {
      const isHoliday = kind === 'holiday';
      const isWeekOff = kind === 'week_off';
      const flagKey = isHoliday ? 'workedOnHoliday' : 'workedOnWeekOff';

      const zero = computeDailyAttendance({
        attendanceDate: '2026-12-01',
        todayIst: '2026-12-05',
        shift: STANDARD_SHIFT,
        punches: [],
        isHoliday,
        isWeekOff,
        isOnLeave: false,
      });
      expect(zero.status).toBe(kind);
      expect(zero[flagKey]).toBe(false);

      const single = computeDailyAttendance({
        attendanceDate: '2026-12-01',
        todayIst: '2026-12-05',
        shift: STANDARD_SHIFT,
        punches: [{ punchedAt: ist('2026-12-01', '10:00:00') }],
        isHoliday,
        isWeekOff,
        isOnLeave: false,
      });
      expect(single.status).toBe(kind);
      expect(single.punchCount).toBe(1);
      expect(single[flagKey]).toBe(true);

      const shortStay = computeDailyAttendance({
        attendanceDate: '2026-12-01',
        todayIst: '2026-12-05',
        shift: STANDARD_SHIFT,
        punches: [
          { punchedAt: ist('2026-12-01', '10:00:00') },
          { punchedAt: ist('2026-12-01', '11:40:00') }, // 100m
        ],
        isHoliday,
        isWeekOff,
        isOnLeave: false,
      });
      expect(shortStay.status).toBe(kind);
      expect(shortStay[flagKey]).toBe(true);

      const half = computeDailyAttendance({
        attendanceDate: '2026-12-01',
        todayIst: '2026-12-05',
        shift: STANDARD_SHIFT,
        punches: [
          { punchedAt: ist('2026-12-01', '10:00:00') },
          { punchedAt: ist('2026-12-01', '15:00:00') }, // 300m -> 240 worked
        ],
        isHoliday,
        isWeekOff,
        isOnLeave: false,
      });
      expect(half.status).toBe('half_day');
      expect(half[flagKey]).toBe(true);

      const full = computeDailyAttendance({
        attendanceDate: '2026-12-01',
        todayIst: '2026-12-05',
        shift: STANDARD_SHIFT,
        punches: [
          { punchedAt: ist('2026-12-01', '09:30:00') },
          { punchedAt: ist('2026-12-01', '18:30:00') }, // 540m -> 480 worked
        ],
        isHoliday,
        isWeekOff,
        isOnLeave: false,
      });
      expect(full.status).toBe('present');
      expect(full[flagKey]).toBe(true);
    }
  });

  it('distinguishes todayIst (in_progress) from past dates (absent / missed_punch)', () => {
    const todayZero = computeDailyAttendance({
      attendanceDate: '2026-12-05',
      todayIst: '2026-12-05',
      shift: STANDARD_SHIFT,
      punches: [],
      isHoliday: false,
      isWeekOff: false,
      isOnLeave: false,
    });
    expect(todayZero.status).toBe('in_progress');

    const todaySingle = computeDailyAttendance({
      attendanceDate: '2026-12-05',
      todayIst: '2026-12-05',
      shift: STANDARD_SHIFT,
      punches: [{ punchedAt: ist('2026-12-05', '09:50:00') }],
      isHoliday: false,
      isWeekOff: false,
      isOnLeave: false,
    });
    expect(todaySingle.status).toBe('in_progress');
    expect(todaySingle.isLate).toBe(true);
    expect(todaySingle.lateMinutes).toBe(20);
    expect(todaySingle.firstInAt?.toISOString()).toBe(ist('2026-12-05', '09:50:00').toISOString());

    const yesterdayZero = computeDailyAttendance({
      attendanceDate: '2026-12-04',
      todayIst: '2026-12-05',
      shift: STANDARD_SHIFT,
      punches: [],
      isHoliday: false,
      isWeekOff: false,
      isOnLeave: false,
    });
    expect(yesterdayZero.status).toBe('absent');

    const yesterdaySingle = computeDailyAttendance({
      attendanceDate: '2026-12-04',
      todayIst: '2026-12-05',
      shift: STANDARD_SHIFT,
      punches: [{ punchedAt: ist('2026-12-04', '09:40:00') }],
      isHoliday: false,
      isWeekOff: false,
      isOnLeave: false,
    });
    expect(yesterdaySingle.status).toBe('missed_punch');
  });

  it('resolves overnight shift dates cleanly and computes cross-midnight concrete instants', () => {
    const nightShift: AttendanceShiftRule = {
      id: 'shift-night',
      startTime: '22:00',
      endTime: '06:00',
      isOvernight: true,
      breakMinutes: 0,
      graceMinutes: 15,
      minHalfDayMinutes: 240,
      minFullDayMinutes: 460,
      overtimeEligible: false,
      overtimeThresholdMinutes: 480,
    };

    const inPunch = ist('2026-12-01', '22:16:00');
    const outPunch = ist('2026-12-02', '06:00:00');

    expect(resolveAttendanceDate(inPunch, nightShift)).toBe('2026-12-01');
    expect(resolveAttendanceDate(outPunch, nightShift)).toBe('2026-12-01');

    const window = getShiftWindowInstants('2026-12-01', nightShift);
    expect(window.shiftStartAt.toISOString()).toBe(ist('2026-12-01', '22:00:00').toISOString());
    expect(window.shiftEndAt.toISOString()).toBe(ist('2026-12-02', '06:00:00').toISOString());

    const computed = computeDailyAttendance({
      attendanceDate: '2026-12-01',
      todayIst: '2026-12-05',
      shift: nightShift,
      punches: [{ punchedAt: inPunch }, { punchedAt: outPunch }],
      isHoliday: false,
      isWeekOff: false,
      isOnLeave: false,
    });
    expect(computed.status).toBe('present');
    expect(computed.lateMinutes).toBe(16);
    expect(computed.isLate).toBe(true);
    expect(computed.earlyExitMinutes).toBe(0);
    expect(computed.workedMinutes).toBe(464);
  });

  it('debounces duplicate taps within 2 minutes and preserves on_leave, approved regularizations, and manual overrides', () => {
    const t0 = ist('2026-12-01', '09:30:00');
    const t60s = ist('2026-12-01', '09:31:00'); // within 120s -> debounced
    const t120s = ist('2026-12-01', '09:32:00'); // exact 120s -> debounced
    const tOut = ist('2026-12-01', '18:30:00');

    const debounced = debouncePunches([
      { id: '3', punchedAt: tOut },
      { id: '2', punchedAt: t120s },
      { id: '1', punchedAt: t0 },
      { id: '1b', punchedAt: t60s },
    ]);
    expect(debounced.valid.map((p) => p.id)).toEqual(['1', '3']);
    expect(debounced.all.filter((x) => x.isDebounced).map((x) => x.punch.id)).toEqual(['1b', '2']);

    // Existing on_leave row preserved without forceOverwriteManual even if users.isOnLeave cleared
    const leavePreserved = computeDailyAttendance({
      attendanceDate: '2026-12-01',
      todayIst: '2026-12-05',
      shift: STANDARD_SHIFT,
      punches: [],
      isHoliday: false,
      isWeekOff: false,
      isOnLeave: false,
      existingRow: {
        status: 'on_leave',
        isManualOverride: false,
        overrideReason: null,
        overriddenByUserId: null,
        overriddenAt: null,
        approvedRegularizationId: null,
      },
    });
    expect(leavePreserved.status).toBe('on_leave');

    const leaveForced = computeDailyAttendance({
      attendanceDate: '2026-12-01',
      todayIst: '2026-12-05',
      shift: STANDARD_SHIFT,
      punches: [],
      isHoliday: false,
      isWeekOff: false,
      isOnLeave: false,
      existingRow: {
        status: 'on_leave',
        isManualOverride: false,
        overrideReason: null,
        overriddenByUserId: null,
        overriddenAt: null,
        approvedRegularizationId: null,
      },
      forceOverwriteManual: true,
    });
    expect(leaveForced.status).toBe('absent');

    // Approved regularization status survives recalculation
    const approvedRegPreserved = computeDailyAttendance({
      attendanceDate: '2026-12-01',
      todayIst: '2026-12-05',
      shift: STANDARD_SHIFT,
      punches: [],
      isHoliday: false,
      isWeekOff: false,
      isOnLeave: false,
      existingRow: {
        status: 'on_duty',
        isManualOverride: false,
        overrideReason: null,
        overriddenByUserId: null,
        overriddenAt: null,
        approvedRegularizationId: 'reg-1',
        approvedRegularizationStatus: 'on_duty',
      },
    });
    expect(approvedRegPreserved.status).toBe('on_duty');
    expect(approvedRegPreserved.approvedRegularizationId).toBe('reg-1');

    // Summary calculation + late mark half-day penalties
    const summary = computeMonthlySummary(
      [
        { status: 'present', isLate: true, workedOnHoliday: false, workedOnWeekOff: false, workedMinutes: 480, overtimeMinutes: 0 },
        { status: 'present', isLate: true, workedOnHoliday: false, workedOnWeekOff: false, workedMinutes: 540, overtimeMinutes: 60 },
        { status: 'present', isLate: true, workedOnHoliday: false, workedOnWeekOff: false, workedMinutes: 480, overtimeMinutes: 0 },
        { status: 'half_day', isLate: false, workedOnHoliday: true, workedOnWeekOff: false, workedMinutes: 250, overtimeMinutes: 0 },
      ],
      3,
    );
    expect(summary.presentDays).toBe(3);
    expect(summary.halfDays).toBe(1);
    expect(summary.lateCount).toBe(3);
    expect(summary.lateMarkPenaltyDays).toBe(0.5);
    expect(summary.workedOnHolidayDays).toBe(1);
    expect(summary.totalWorkedMinutes).toBe(1750);
    expect(summary.totalOvertimeMinutes).toBe(60);
  });

  it('computes HR-3 leave fractions, half-day late/early suppression, split Paid+LOP, and clearStaleOnLeave', () => {
    // Full-day paid leave
    const fullPaid = computeDailyAttendance({
      attendanceDate: '2026-12-01',
      todayIst: '2026-12-05',
      shift: STANDARD_SHIFT,
      punches: [],
      isHoliday: false,
      isWeekOff: false,
      isOnLeave: false,
      hrLeaveDays: [{ session: 'full', isPaid: true }],
    });
    expect(fullPaid.status).toBe('on_leave');
    expect(fullPaid.leaveDayFraction).toBe('1.0');
    expect(fullPaid.paidLeaveFraction).toBe('1.0');
    expect(fullPaid.unpaidLeaveFraction).toBe('0.0');

    // Split 0.5 Paid + 0.5 LOP
    const splitDay = computeDailyAttendance({
      attendanceDate: '2026-12-02',
      todayIst: '2026-12-05',
      shift: STANDARD_SHIFT,
      punches: [],
      isHoliday: false,
      isWeekOff: false,
      isOnLeave: false,
      hrLeaveDays: [
        { session: 'first_half', isPaid: true },
        { session: 'second_half', isPaid: false },
      ],
    });
    expect(splitDay.status).toBe('on_leave');
    expect(splitDay.leaveDayFraction).toBe('1.0');
    expect(splitDay.paidLeaveFraction).toBe('0.5');
    expect(splitDay.unpaidLeaveFraction).toBe('0.5');

    // First-half leave + afternoon work suppresses late arrival mark
    const firstHalfLeave = computeDailyAttendance({
      attendanceDate: '2026-12-03',
      todayIst: '2026-12-05',
      shift: STANDARD_SHIFT,
      punches: [
        { id: 'p1', punchedAt: ist('2026-12-03', '14:00:00') },
        { id: 'p2', punchedAt: ist('2026-12-03', '18:30:00') },
      ],
      isHoliday: false,
      isWeekOff: false,
      isOnLeave: false,
      hrLeaveDays: [{ session: 'first_half', isPaid: true }],
    });
    expect(firstHalfLeave.status).toBe('half_day');
    expect(firstHalfLeave.isLate).toBe(false);
    expect(firstHalfLeave.lateMinutes).toBe(0);
    expect(firstHalfLeave.leaveDayFraction).toBe('0.5');
    expect(firstHalfLeave.paidLeaveFraction).toBe('0.5');

    // Second-half leave + morning work suppresses early exit penalty
    const secondHalfLeave = computeDailyAttendance({
      attendanceDate: '2026-12-04',
      todayIst: '2026-12-05',
      shift: STANDARD_SHIFT,
      punches: [
        { id: 'p1', punchedAt: ist('2026-12-04', '09:30:00') },
        { id: 'p2', punchedAt: ist('2026-12-04', '13:30:00') },
      ],
      isHoliday: false,
      isWeekOff: false,
      isOnLeave: false,
      hrLeaveDays: [{ session: 'second_half', isPaid: false }],
    });
    expect(secondHalfLeave.status).toBe('half_day');
    expect(secondHalfLeave.earlyExitMinutes).toBe(0);
    expect(secondHalfLeave.leaveDayFraction).toBe('0.5');
    expect(secondHalfLeave.unpaidLeaveFraction).toBe('0.5');

    // Revoked leave with clearStaleOnLeave downgrades existing on_leave row cleanly
    const revoked = computeDailyAttendance({
      attendanceDate: '2026-12-01',
      todayIst: '2026-12-05',
      shift: STANDARD_SHIFT,
      punches: [],
      isHoliday: false,
      isWeekOff: false,
      isOnLeave: false,
      hrLeaveDays: [],
      clearStaleOnLeave: true,
      existingRow: {
        status: 'on_leave',
        isManualOverride: false,
        overrideReason: null,
        overriddenByUserId: null,
        overriddenAt: null,
        approvedRegularizationId: null,
      },
    });
    expect(revoked.status).toBe('absent');
    expect(revoked.leaveDayFraction).toBe('0.0');
  });
});
