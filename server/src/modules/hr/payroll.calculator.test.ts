import { describe, expect, it } from 'vitest';
import {
  buildBalancedTallySalaryVoucher,
  computePayrollLine,
  getEsicPeriodEndDate,
  isBasicBelowFiftyPercent,
  type PayrollAttendanceDayInput,
  type PayrollPtSlabInput,
  type PayrollSalaryStructureInput,
  type PayrollStatutoryConfigInput,
} from './payroll.calculator.js';

const baseConfig: PayrollStatutoryConfigInput = {
  epfEnabled: true,
  epfWageCeiling: '25000.00',
  epsWageCeiling: '25000.00',
  epfEmployeeRate: '0.1200',
  epfEmployerRate: '0.1200',
  epsEmployerRate: '0.0833',
  edliRate: '0.0050',
  epfAdminRate: '0.0050',
  esicEnabled: true,
  esicWageCeiling: '21000.00',
  esicDisabledWageCeiling: '25000.00',
  esicEmployeeRate: '0.0075',
  esicEmployerRate: '0.0325',
  ptEnabled: true,
  ptStateCode: 'GJ',
  applyLateMarkPenalty: false,
  overtimeWageBasis: 'gross',
  overtimeRateMultiplier: '1.00',
  holidayWorkMultiplier: '0.00',
  weekOffWorkMultiplier: '0.00',
};

const gujaratPtSlabs: PayrollPtSlabInput[] = [
  { minGross: '0.00', maxGross: '12000.00', monthlyTax: '0.00', isActive: true, sortOrder: 1 },
  { minGross: '12000.01', maxGross: null, monthlyTax: '200.00', isActive: true, sortOrder: 2 },
];

function makeMonthDays(
  year: number,
  month: number,
  overrides: Record<string, Partial<PayrollAttendanceDayInput>> = {},
): PayrollAttendanceDayInput[] {
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const ym = `${year}-${String(month).padStart(2, '0')}`;
  const list: PayrollAttendanceDayInput[] = [];
  for (let d = 1; d <= daysInMonth; d += 1) {
    const dateStr = `${ym}-${String(d).padStart(2, '0')}`;
    const ov = overrides[dateStr] ?? {};
    list.push({
      attendanceDate: dateStr,
      status: ov.status ?? 'present',
      paidLeaveFraction: ov.paidLeaveFraction ?? '0.0',
      unpaidLeaveFraction: ov.unpaidLeaveFraction ?? '0.0',
      overtimeMinutes: ov.overtimeMinutes ?? 0,
      workedOnHoliday: ov.workedOnHoliday ?? false,
      workedOnWeekOff: ov.workedOnWeekOff ?? false,
    });
  }
  return list;
}

function makeSalary(overrides: Partial<PayrollSalaryStructureInput> = {}): PayrollSalaryStructureInput {
  return {
    id: '00000000-0000-0000-0000-000000000001',
    basicSalary: '15000.00',
    dearnessAllowance: '0.00',
    hra: '6000.00',
    conveyanceAllowance: '0.00',
    specialAllowance: '10000.00',
    otherFixedAllowance: '0.00',
    monthlyGross: '31000.00',
    pfApplicable: true,
    pfCappedAtCeiling: true,
    epsEligible: true,
    esicApplicable: false,
    isDisabledEmployee: false,
    ptApplicable: true,
    defaultPayoutMode: 'bank_transfer',
    ...overrides,
  };
}

describe('payroll.calculator', () => {
  it('handles split half-day worked + paid leave vs unpaid LOP without double-subtracting', () => {
    const salary = makeSalary({
      basicSalary: '18000.00',
      hra: '6000.00',
      specialAllowance: '6000.00',
      monthlyGross: '30000.00',
      pfApplicable: false,
      esicApplicable: false,
      ptApplicable: false,
    });
    const days = makeMonthDays(2026, 4, {
      '2026-04-06': {
        status: 'half_day',
        paidLeaveFraction: '0.5',
        unpaidLeaveFraction: '0.0',
      },
      '2026-04-07': {
        status: 'half_day',
        paidLeaveFraction: '0.0',
        unpaidLeaveFraction: '0.5',
      },
    });
    const result = computePayrollLine({
      year: 2026,
      month: 4,
      joiningDate: '2026-01-01',
      exitDate: null,
      salaryStructure: salary,
      statutoryConfig: { ...baseConfig, epfEnabled: false, esicEnabled: false, ptEnabled: false },
      ptSlabs: gujaratPtSlabs,
      attendanceDays: days,
      lateMarkPenaltyDays: 0,
      shiftOvertimeEligible: false,
      adjustments: [],
      activeAdvances: [],
      tdsAmount: '0.00',
    });

    expect(result.daysInMonth).toBe(30);
    expect(result.employedDays).toBe(30);
    expect(result.nonEmployedDays).toBe(0);
    expect(result.payableDays).toBe('29.5');
    expect(result.lopDays).toBe('0.5');
    expect(result.paidLeaveDays).toBe('0.5');
    expect(result.unpaidLeaveDays).toBe('0.5');
    expect(result.grossEarnings).toBe('29500.00');
  });

  it('separates nonEmployedDays from lopDays for mid-month joiners and toggles late mark penalties', () => {
    const salary = makeSalary({
      basicSalary: '15000.00',
      hra: '5000.00',
      specialAllowance: '10000.00',
      monthlyGross: '30000.00',
      pfApplicable: false,
      ptApplicable: false,
    });
    const days = makeMonthDays(2026, 4);

    const withoutPenalty = computePayrollLine({
      year: 2026,
      month: 4,
      joiningDate: '2026-04-16',
      exitDate: null,
      salaryStructure: salary,
      statutoryConfig: { ...baseConfig, applyLateMarkPenalty: false },
      ptSlabs: gujaratPtSlabs,
      attendanceDays: days,
      lateMarkPenaltyDays: 1,
      shiftOvertimeEligible: false,
      adjustments: [],
      activeAdvances: [],
      tdsAmount: '0.00',
    });

    expect(withoutPenalty.employedDays).toBe(15);
    expect(withoutPenalty.nonEmployedDays).toBe(15);
    expect(withoutPenalty.payableDays).toBe('15.0');
    expect(withoutPenalty.lopDays).toBe('0.0');
    expect(withoutPenalty.latePenaltyDays).toBe('0.0');
    expect(withoutPenalty.grossEarnings).toBe('15000.00');

    const withPenalty = computePayrollLine({
      year: 2026,
      month: 4,
      joiningDate: '2026-04-16',
      exitDate: null,
      salaryStructure: salary,
      statutoryConfig: { ...baseConfig, applyLateMarkPenalty: true },
      ptSlabs: gujaratPtSlabs,
      attendanceDays: days,
      lateMarkPenaltyDays: 1,
      shiftOvertimeEligible: false,
      adjustments: [],
      activeAdvances: [],
      tdsAmount: '0.00',
    });

    expect(withPenalty.payableDays).toBe('14.0');
    expect(withPenalty.lopDays).toBe('1.0');
    expect(withPenalty.latePenaltyDays).toBe('1.0');
    expect(withPenalty.grossEarnings).toBe('14000.00');
  });

  it('computes EPF on 25,000 ceiling (3000/2083/917/125), non-EPS split, uncapped option, and LOP proration', () => {
    const days = makeMonthDays(2026, 4);
    const cappedEps = computePayrollLine({
      year: 2026,
      month: 4,
      joiningDate: '2025-01-01',
      exitDate: null,
      salaryStructure: makeSalary({
        basicSalary: '20000.00',
        specialAllowance: '10000.00',
        hra: '10000.00',
        monthlyGross: '40000.00',
        pfApplicable: true,
        pfCappedAtCeiling: true,
        epsEligible: true,
        ptApplicable: false,
      }),
      statutoryConfig: baseConfig,
      ptSlabs: gujaratPtSlabs,
      attendanceDays: days,
      lateMarkPenaltyDays: 0,
      shiftOvertimeEligible: false,
      adjustments: [],
      activeAdvances: [],
      tdsAmount: '0.00',
    });

    expect(cappedEps.pfWages).toBe('25000.00');
    expect(cappedEps.epsWages).toBe('25000.00');
    expect(cappedEps.edliWages).toBe('25000.00');
    expect(cappedEps.empEpf).toBe('3000.00');
    expect(cappedEps.emprEps).toBe('2083.00');
    expect(cappedEps.emprEpf).toBe('917.00');
    expect(cappedEps.emprEdli).toBe('125.00');
    expect(cappedEps.epfAdminCharges).toBe('125.00');

    const nonEpsUncapped = computePayrollLine({
      year: 2026,
      month: 4,
      joiningDate: '2025-01-01',
      exitDate: null,
      salaryStructure: makeSalary({
        basicSalary: '20000.00',
        specialAllowance: '10000.00',
        hra: '10000.00',
        monthlyGross: '40000.00',
        pfApplicable: true,
        pfCappedAtCeiling: false,
        epsEligible: false,
        ptApplicable: false,
      }),
      statutoryConfig: baseConfig,
      ptSlabs: gujaratPtSlabs,
      attendanceDays: days,
      lateMarkPenaltyDays: 0,
      shiftOvertimeEligible: false,
      adjustments: [],
      activeAdvances: [],
      tdsAmount: '0.00',
    });

    expect(nonEpsUncapped.pfWages).toBe('30000.00');
    expect(nonEpsUncapped.epsWages).toBe('0.00');
    expect(nonEpsUncapped.edliWages).toBe('25000.00');
    expect(nonEpsUncapped.empEpf).toBe('3600.00');
    expect(nonEpsUncapped.emprEps).toBe('0.00');
    expect(nonEpsUncapped.emprEpf).toBe('3600.00');
    expect(nonEpsUncapped.emprEdli).toBe('125.00');

    const withHalfLop = computePayrollLine({
      year: 2026,
      month: 4,
      joiningDate: '2026-04-16',
      exitDate: null,
      salaryStructure: makeSalary({
        basicSalary: '20000.00',
        specialAllowance: '10000.00',
        hra: '10000.00',
        monthlyGross: '40000.00',
        pfApplicable: true,
        pfCappedAtCeiling: true,
        epsEligible: true,
        ptApplicable: false,
      }),
      statutoryConfig: baseConfig,
      ptSlabs: gujaratPtSlabs,
      attendanceDays: days,
      lateMarkPenaltyDays: 0,
      shiftOvertimeEligible: false,
      adjustments: [],
      activeAdvances: [],
      tdsAmount: '0.00',
    });
    expect(withHalfLop.pfWages).toBe('15000.00');
    expect(withHalfLop.empEpf).toBe('1800.00');
  });

  it('computes ESIC with strict ROUND_CEILING, 6-month contribution lock-in, and OT inclusion in ESIC wages', () => {
    expect(getEsicPeriodEndDate(2026, 4)).toBe('2026-09-30');
    expect(getEsicPeriodEndDate(2026, 10)).toBe('2027-03-31');
    expect(getEsicPeriodEndDate(2027, 2)).toBe('2027-03-31');

    const days = makeMonthDays(2026, 4);
    const esic15k = computePayrollLine({
      year: 2026,
      month: 4,
      joiningDate: '2025-01-01',
      exitDate: null,
      salaryStructure: makeSalary({
        basicSalary: '10000.00',
        hra: '5000.00',
        specialAllowance: '0.00',
        monthlyGross: '15000.00',
        pfApplicable: false,
        esicApplicable: true,
        ptApplicable: false,
      }),
      statutoryConfig: baseConfig,
      ptSlabs: gujaratPtSlabs,
      attendanceDays: days,
      lateMarkPenaltyDays: 0,
      shiftOvertimeEligible: false,
      adjustments: [],
      activeAdvances: [],
      tdsAmount: '0.00',
    });
    expect(esic15k.empEsic).toBe('113.00');
    expect(esic15k.emprEsic).toBe('488.00');
    expect(esic15k.esicPeriodEndDate).toBe('2026-09-30');

    const esic21k = computePayrollLine({
      year: 2026,
      month: 4,
      joiningDate: '2025-01-01',
      exitDate: null,
      salaryStructure: makeSalary({
        basicSalary: '15000.00',
        hra: '6000.00',
        specialAllowance: '0.00',
        monthlyGross: '21000.00',
        pfApplicable: false,
        esicApplicable: true,
        ptApplicable: false,
      }),
      statutoryConfig: baseConfig,
      ptSlabs: gujaratPtSlabs,
      attendanceDays: days,
      lateMarkPenaltyDays: 0,
      shiftOvertimeEligible: false,
      adjustments: [],
      activeAdvances: [],
      tdsAmount: '0.00',
    });
    expect(esic21k.empEsic).toBe('158.00');
    expect(esic21k.emprEsic).toBe('683.00');

    // Fractional paise above .00 (10001 * 0.0075 = 75.0075 -> 76.00) must strictly ROUND_CEIL
    const esicFractionCeil = computePayrollLine({
      year: 2026,
      month: 4,
      joiningDate: '2025-01-01',
      exitDate: null,
      salaryStructure: makeSalary({
        basicSalary: '6000.00',
        hra: '4001.00',
        specialAllowance: '0.00',
        monthlyGross: '10001.00',
        pfApplicable: false,
        esicApplicable: true,
        ptApplicable: false,
      }),
      statutoryConfig: baseConfig,
      ptSlabs: gujaratPtSlabs,
      attendanceDays: days,
      lateMarkPenaltyDays: 0,
      shiftOvertimeEligible: false,
      adjustments: [],
      activeAdvances: [],
      tdsAmount: '0.00',
    });
    expect(esicFractionCeil.empEsic).toBe('76.00');
    expect(esicFractionCeil.emprEsic).toBe('326.00');

    // Monthly fixed 23,000 exceeds 21,000 ceiling, but active 6-month lock-in keeps ESIC active + includes OT
    const daysWithOt = makeMonthDays(2026, 5, {
      '2026-05-05': { overtimeMinutes: 480 },
    });
    const esicLockedIn = computePayrollLine({
      year: 2026,
      month: 5,
      joiningDate: '2025-01-01',
      exitDate: null,
      employeeEsicCoveredUntilPeriodEnd: '2026-09-30',
      salaryStructure: makeSalary({
        basicSalary: '15000.00',
        hra: '8000.00',
        specialAllowance: '0.00',
        monthlyGross: '23000.00',
        pfApplicable: false,
        esicApplicable: true,
        ptApplicable: false,
      }),
      statutoryConfig: { ...baseConfig, overtimeWageBasis: 'gross', overtimeRateMultiplier: '1.00' },
      ptSlabs: gujaratPtSlabs,
      attendanceDays: daysWithOt,
      lateMarkPenaltyDays: 0,
      shiftOvertimeEligible: true,
      adjustments: [{ direction: 'earning', isEsicTaxable: true, amount: '1000.00' }],
      activeAdvances: [],
      tdsAmount: '0.00',
    });
    expect(esicLockedIn.esicEligibleInPeriod).toBe(true);
    // 23000 + roundHalfUp(23000 / 31, 2) = 23000 + 741.94 + 1000 = 24741.94
    expect(esicLockedIn.overtimePay).toBe('741.94');
    expect(esicLockedIn.esicWages).toBe('24741.94');
    expect(Number(esicLockedIn.empEsic)).toBeGreaterThan(0);

    // Without lock-in and gross = 21000 + OT 741.94 -> still eligible because fixed gross <= 21000, and OT is in ESIC wages
    const otPushesOverCeiling = computePayrollLine({
      year: 2026,
      month: 4,
      joiningDate: '2025-01-01',
      exitDate: null,
      salaryStructure: makeSalary({
        basicSalary: '15000.00',
        hra: '6000.00',
        specialAllowance: '0.00',
        monthlyGross: '21000.00',
        pfApplicable: false,
        esicApplicable: true,
        ptApplicable: false,
      }),
      statutoryConfig: { ...baseConfig, overtimeRateMultiplier: '1.00' },
      ptSlabs: gujaratPtSlabs,
      attendanceDays: makeMonthDays(2026, 4, { '2026-04-05': { overtimeMinutes: 480 } }),
      lateMarkPenaltyDays: 0,
      shiftOvertimeEligible: true,
      adjustments: [],
      activeAdvances: [],
      tdsAmount: '0.00',
    });
    expect(otPushesOverCeiling.esicEligibleInPeriod).toBe(true);
    expect(otPushesOverCeiling.overtimePay).toBe('700.00');
    expect(otPushesOverCeiling.esicWages).toBe('21700.00');
    expect(otPushesOverCeiling.empEsic).toBe('163.00');
  });

  it('evaluates Gujarat PT slabs (12000 -> 0, 12001 -> 200, 0 earned -> 0) and Code on Wages 50% warning', () => {
    const days = makeMonthDays(2026, 4);
    const ptZero = computePayrollLine({
      year: 2026,
      month: 4,
      joiningDate: '2025-01-01',
      exitDate: null,
      salaryStructure: makeSalary({
        basicSalary: '7000.00',
        hra: '5000.00',
        specialAllowance: '0.00',
        monthlyGross: '12000.00',
        pfApplicable: false,
        esicApplicable: false,
        ptApplicable: true,
      }),
      statutoryConfig: baseConfig,
      ptSlabs: gujaratPtSlabs,
      attendanceDays: days,
      lateMarkPenaltyDays: 0,
      shiftOvertimeEligible: false,
      adjustments: [],
      activeAdvances: [],
      tdsAmount: '0.00',
    });
    expect(ptZero.ptAmount).toBe('0.00');
    expect(ptZero.basicBelowFiftyPercent).toBe(false);

    const pt200 = computePayrollLine({
      year: 2026,
      month: 4,
      joiningDate: '2025-01-01',
      exitDate: null,
      salaryStructure: makeSalary({
        basicSalary: '6000.00',
        hra: '6001.00',
        specialAllowance: '0.00',
        monthlyGross: '12001.00',
        pfApplicable: false,
        esicApplicable: false,
        ptApplicable: true,
      }),
      statutoryConfig: baseConfig,
      ptSlabs: gujaratPtSlabs,
      attendanceDays: days,
      lateMarkPenaltyDays: 0,
      shiftOvertimeEligible: false,
      adjustments: [],
      activeAdvances: [],
      tdsAmount: '0.00',
    });
    expect(pt200.ptAmount).toBe('200.00');
    expect(pt200.basicBelowFiftyPercent).toBe(true);
    expect(isBasicBelowFiftyPercent('15000.00', '0.00', '30000.00')).toBe(false);
    expect(isBasicBelowFiftyPercent('14999.00', '0.00', '30000.00')).toBe(true);

    const zeroEarned = computePayrollLine({
      year: 2026,
      month: 4,
      joiningDate: '2025-01-01',
      exitDate: null,
      salaryStructure: makeSalary({ ptApplicable: true, pfApplicable: false }),
      statutoryConfig: baseConfig,
      ptSlabs: gujaratPtSlabs,
      attendanceDays: makeMonthDays(2026, 4).map((d) => ({ ...d, status: 'absent' })),
      lateMarkPenaltyDays: 0,
      shiftOvertimeEligible: false,
      adjustments: [],
      activeAdvances: [],
      tdsAmount: '0.00',
    });
    expect(zeroEarned.grossEarnings).toBe('0.00');
    expect(zeroEarned.ptAmount).toBe('0.00');
  });

  it('clamps advance EMI recovery to prevent negative net pay and recovers multiple advances FIFO', () => {
    const salary = makeSalary({
      basicSalary: '10000.00',
      hra: '4000.00',
      specialAllowance: '4000.00',
      monthlyGross: '18000.00',
      pfApplicable: true,
      pfCappedAtCeiling: true,
      esicApplicable: true,
      ptApplicable: false,
    });

    // Only 5/30 days present -> earned = 3000.00 (basic 1666.67, hra 666.67, special 666.67 = 3000.01? Use 18000 gross 12k basic + 6k hra)
    const salaryExact = makeSalary({
      basicSalary: '10000.00',
      hra: '8000.00',
      specialAllowance: '0.00',
      monthlyGross: '18000.00',
      pfApplicable: true,
      pfCappedAtCeiling: true,
      esicApplicable: true,
      ptApplicable: false,
    });
    const days = makeMonthDays(2026, 4).map((d, i) =>
      i < 5 ? d : { ...d, status: 'absent' as const },
    );

    const clamped = computePayrollLine({
      year: 2026,
      month: 4,
      joiningDate: '2025-01-01',
      exitDate: null,
      salaryStructure: salaryExact,
      statutoryConfig: baseConfig,
      ptSlabs: gujaratPtSlabs,
      attendanceDays: days,
      lateMarkPenaltyDays: 0,
      shiftOvertimeEligible: false,
      adjustments: [],
      activeAdvances: [
        {
          id: 'adv-1',
          advanceNumber: 'ADV-2026-00001',
          monthlyEmiAmount: '4000.00',
          remainingBalance: '10000.00',
          disbursedAt: '2026-01-10',
          recoveryStartMonth: '2026-02',
        },
      ],
      tdsAmount: '0.00',
    });

    // earnedBasic = 1666.67, earnedHra = 1333.33 -> gross = 3000.00
    // pfWages = 1666.67 -> empEpf = 200.00; empEsic = ceil(3000 * 0.0075) = ceil(22.5) = 23.00
    // netBeforeAdvance = 3000 - 200 - 23 = 2777.00 -> scheduled EMI 4000 clamped to 2777.00
    expect(clamped.grossEarnings).toBe('3000.00');
    expect(clamped.empEpf).toBe('200.00');
    expect(clamped.empEsic).toBe('23.00');
    expect(clamped.netBeforeAdvance).toBe('2777.00');
    expect(clamped.advanceRecoveryAmount).toBe('2777.00');
    expect(clamped.netPay).toBe('0.00');
    expect(clamped.plannedAdvanceRecoveries[0]?.actualAmount).toBe('2777.00');
    expect(clamped.plannedAdvanceRecoveries[0]?.scheduledAmount).toBe('4000.00');

    // FIFO across two advances on full month salary
    const multiAdv = computePayrollLine({
      year: 2026,
      month: 4,
      joiningDate: '2025-01-01',
      exitDate: null,
      salaryStructure: salary,
      statutoryConfig: { ...baseConfig, epfEnabled: false, esicEnabled: false },
      ptSlabs: gujaratPtSlabs,
      attendanceDays: makeMonthDays(2026, 4),
      lateMarkPenaltyDays: 0,
      shiftOvertimeEligible: false,
      adjustments: [],
      activeAdvances: [
        {
          id: 'adv-2',
          advanceNumber: 'ADV-2026-00002',
          monthlyEmiAmount: '5000.00',
          remainingBalance: '10000.00',
          disbursedAt: '2026-03-01',
          recoveryStartMonth: '2026-04',
        },
        {
          id: 'adv-1',
          advanceNumber: 'ADV-2026-00001',
          monthlyEmiAmount: '15000.00',
          remainingBalance: '15000.00',
          disbursedAt: '2026-02-01',
          recoveryStartMonth: '2026-03',
        },
      ],
      tdsAmount: '0.00',
    });

    expect(multiAdv.plannedAdvanceRecoveries).toEqual([
      {
        advanceId: 'adv-1',
        advanceNumber: 'ADV-2026-00001',
        scheduledAmount: '15000.00',
        actualAmount: '15000.00',
        expectedRemainingBalance: '15000.00',
      },
      {
        advanceId: 'adv-2',
        advanceNumber: 'ADV-2026-00002',
        scheduledAmount: '5000.00',
        actualAmount: '3000.00',
        expectedRemainingBalance: '10000.00',
        skippedReason: 'Clamped to prevent negative net pay',
      },
    ]);
    expect(multiAdv.advanceRecoveryAmount).toBe('18000.00');
    expect(multiAdv.netPay).toBe('0.00');
  });

  it('prevents rounding drift on 17/31 days, supports negative netBeforeAdvance with netPay = 0.00, and recovers full balance in final exit month', () => {
    // 1. Odd ratio 17/31 on Rs 18,500 split across components
    const days31 = makeMonthDays(2026, 5).map((d, idx) =>
      idx < 17 ? d : { ...d, status: 'absent' as const },
    );
    const oddRatio = computePayrollLine({
      year: 2026,
      month: 5,
      joiningDate: '2025-01-01',
      exitDate: null,
      salaryStructure: makeSalary({
        basicSalary: '9250.00',
        dearnessAllowance: '0.00',
        hra: '3700.00',
        conveyanceAllowance: '1850.00',
        specialAllowance: '2450.00',
        otherFixedAllowance: '1250.00',
        monthlyGross: '18500.00',
        pfApplicable: true,
        esicApplicable: true,
        ptApplicable: true,
      }),
      statutoryConfig: baseConfig,
      ptSlabs: gujaratPtSlabs,
      attendanceDays: days31,
      lateMarkPenaltyDays: 0,
      shiftOvertimeEligible: false,
      adjustments: [{ direction: 'earning', isEsicTaxable: true, amount: '333.33' }],
      activeAdvances: [],
      tdsAmount: '0.00',
    });
    const sumOfRoundedComponents =
      Number(oddRatio.earnedBasic) +
      Number(oddRatio.earnedDa) +
      Number(oddRatio.earnedHra) +
      Number(oddRatio.earnedConveyance) +
      Number(oddRatio.earnedSpecial) +
      Number(oddRatio.earnedOtherFixed) +
      Number(oddRatio.overtimePay) +
      Number(oddRatio.holidayWorkPay) +
      Number(oddRatio.weekOffWorkPay) +
      Number(oddRatio.positiveAdjustmentsTotal);
    expect(sumOfRoundedComponents.toFixed(2)).toBe(oddRatio.grossEarnings);

    // 2. Negative netBeforeAdvance clamped to netPay = 0.00
    const negDraft = computePayrollLine({
      year: 2026,
      month: 5,
      joiningDate: '2025-01-01',
      exitDate: null,
      salaryStructure: makeSalary({
        basicSalary: '10000.00',
        hra: '5000.00',
        specialAllowance: '0.00',
        monthlyGross: '15000.00',
        pfApplicable: false,
        esicApplicable: false,
        ptApplicable: false,
      }),
      statutoryConfig: baseConfig,
      ptSlabs: gujaratPtSlabs,
      attendanceDays: makeMonthDays(2026, 5).map((d, idx) =>
        idx < 2 ? d : { ...d, status: 'absent' as const },
      ),
      lateMarkPenaltyDays: 0,
      shiftOvertimeEligible: false,
      adjustments: [{ direction: 'deduction', isEsicTaxable: false, amount: '2000.00' }],
      activeAdvances: [
        {
          id: 'adv-neg',
          advanceNumber: 'ADV-2026-00010',
          monthlyEmiAmount: '500.00',
          remainingBalance: '3000.00',
          disbursedAt: '2026-04-01',
          recoveryStartMonth: '2026-05',
        },
      ],
      tdsAmount: '0.00',
    });
    expect(negDraft.isNegativeNetBeforeAdvance).toBe(true);
    expect(Number(negDraft.netBeforeAdvance)).toBeLessThan(0);
    expect(negDraft.advanceRecoveryAmount).toBe('0.00');
    expect(negDraft.netPay).toBe('0.00');

    // 3. Final exit month ignores EMI cap and recovers full remaining balance up to netBeforeAdvance
    const exitSettlement = computePayrollLine({
      year: 2026,
      month: 5,
      joiningDate: '2025-01-01',
      exitDate: '2026-05-31',
      salaryStructure: makeSalary({
        basicSalary: '20000.00',
        hra: '10000.00',
        specialAllowance: '0.00',
        monthlyGross: '30000.00',
        pfApplicable: false,
        esicApplicable: false,
        ptApplicable: false,
      }),
      statutoryConfig: { ...baseConfig, epfEnabled: false, esicEnabled: false, ptEnabled: false },
      ptSlabs: gujaratPtSlabs,
      attendanceDays: makeMonthDays(2026, 5),
      lateMarkPenaltyDays: 0,
      shiftOvertimeEligible: false,
      adjustments: [],
      activeAdvances: [
        {
          id: 'adv-exit',
          advanceNumber: 'ADV-2026-00011',
          monthlyEmiAmount: '2500.00',
          remainingBalance: '18500.00',
          disbursedAt: '2026-02-01',
          recoveryStartMonth: '2026-03',
        },
      ],
      tdsAmount: '0.00',
    });
    expect(exitSettlement.plannedAdvanceRecoveries[0]?.scheduledAmount).toBe('18500.00');
    expect(exitSettlement.plannedAdvanceRecoveries[0]?.actualAmount).toBe('18500.00');
    expect(exitSettlement.advanceRecoveryAmount).toBe('18500.00');
    expect(exitSettlement.netPay).toBe('11500.00');
  });

  it('builds balanced Dr === Cr Tally salary vouchers with custom ledger mapping to 0.00 variance', () => {
    const days = makeMonthDays(2026, 4);
    const line1 = computePayrollLine({
      year: 2026,
      month: 4,
      joiningDate: '2025-01-01',
      exitDate: null,
      salaryStructure: makeSalary(),
      statutoryConfig: baseConfig,
      ptSlabs: gujaratPtSlabs,
      attendanceDays: days,
      lateMarkPenaltyDays: 0,
      shiftOvertimeEligible: false,
      adjustments: [
        { direction: 'earning', isEsicTaxable: false, amount: '1500.00' },
        { direction: 'deduction', isEsicTaxable: false, amount: '500.00' },
      ],
      activeAdvances: [
        {
          id: 'adv-1',
          advanceNumber: 'ADV-2026-00001',
          monthlyEmiAmount: '2000.00',
          remainingBalance: '6000.00',
          disbursedAt: '2026-02-01',
          recoveryStartMonth: '2026-03',
        },
      ],
      tdsAmount: '1000.00',
    });
    const line2 = computePayrollLine({
      year: 2026,
      month: 4,
      joiningDate: '2025-01-01',
      exitDate: null,
      salaryStructure: makeSalary({
        basicSalary: '10000.00',
        hra: '5000.00',
        specialAllowance: '0.00',
        monthlyGross: '15000.00',
        pfApplicable: true,
        esicApplicable: true,
        ptApplicable: true,
        defaultPayoutMode: 'cheque_cash',
      }),
      statutoryConfig: baseConfig,
      ptSlabs: gujaratPtSlabs,
      attendanceDays: days,
      lateMarkPenaltyDays: 0,
      shiftOvertimeEligible: false,
      adjustments: [],
      activeAdvances: [],
      tdsAmount: '0.00',
    });

    const voucher = buildBalancedTallySalaryVoucher(
      { runNumber: 'PAY-2026-00001', year: 2026, month: 4, paymentDate: '2026-05-01' },
      [line1, line2],
      {
        salaryExpenseLedger: 'Salaries A/c',
        employerEpfExpenseLedger: 'Company EPF A/c',
        employerEsicExpenseLedger: 'Company ESIC A/c',
        netSalaryPayableLedger: 'Staff Salary Payable',
        epfPayableLedger: 'PF Payable A/c',
        esicPayableLedger: 'ESI Payable A/c',
        ptPayableLedger: 'PT Payable A/c',
        tdsPayableLedger: 'TDS Payable A/c',
        employeeAdvanceLedger: 'Staff Advance A/c',
      },
    );

    expect(voucher.isBalanced).toBe(true);
    expect(voucher.totalDebits).toBe(voucher.totalCredits);
    expect(voucher.entries.some((e) => e.ledgerName === 'Salaries A/c')).toBe(true);
    expect(voucher.entries.some((e) => e.ledgerName === 'Staff Advance A/c')).toBe(true);
    expect(Number(voucher.totalDebits)).toBeGreaterThan(0);
  });
});
