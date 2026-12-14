import { Decimal } from 'decimal.js';
import {
  DEFAULT_TALLY_LEDGER_MAPPING,
  type HrDailyAttendanceStatus,
  type HrPayrollLinePayoutMode,
  type PlannedAdvanceRecoveryItem,
  type TallyLedgerMapping,
} from '../../infrastructure/database/schema/hr.js';

export interface PayrollStatutoryConfigInput {
  epfEnabled: boolean;
  epfWageCeiling: string;
  epsWageCeiling: string;
  epfEmployeeRate: string;
  epfEmployerRate: string;
  epsEmployerRate: string;
  edliRate: string;
  epfAdminRate: string;
  esicEnabled: boolean;
  esicWageCeiling: string;
  esicDisabledWageCeiling: string;
  esicEmployeeRate: string;
  esicEmployerRate: string;
  ptEnabled: boolean;
  ptStateCode: string;
  applyLateMarkPenalty: boolean;
  overtimeWageBasis: 'basic' | 'gross';
  overtimeRateMultiplier: string;
  holidayWorkMultiplier: string;
  weekOffWorkMultiplier: string;
}

export interface PayrollPtSlabInput {
  minGross: string;
  maxGross: string | null;
  monthlyTax: string;
  isActive: boolean;
  sortOrder: number;
}

export interface PayrollSalaryStructureInput {
  id: string;
  basicSalary: string;
  dearnessAllowance: string;
  hra: string;
  conveyanceAllowance: string;
  specialAllowance: string;
  otherFixedAllowance: string;
  monthlyGross: string;
  pfApplicable: boolean;
  pfCappedAtCeiling: boolean;
  epsEligible: boolean;
  esicApplicable: boolean;
  isDisabledEmployee: boolean;
  ptApplicable: boolean;
  defaultPayoutMode: 'bank_transfer' | 'cheque_cash';
}

export interface PayrollAttendanceDayInput {
  attendanceDate: string;
  status: HrDailyAttendanceStatus;
  paidLeaveFraction: string;
  unpaidLeaveFraction: string;
  overtimeMinutes: number;
  workedOnHoliday: boolean;
  workedOnWeekOff: boolean;
}

export interface PayrollAdjustmentInput {
  direction: 'earning' | 'deduction';
  isEsicTaxable: boolean;
  amount: string;
}

export interface PayrollActiveAdvanceInput {
  id: string;
  advanceNumber: string;
  monthlyEmiAmount: string;
  remainingBalance: string;
  disbursedAt: string | null;
  recoveryStartMonth: string;
}

export interface ComputePayrollLineInput {
  year: number;
  month: number;
  joiningDate: string;
  exitDate: string | null;
  employeeEsicCoveredUntilPeriodEnd?: string | null;
  salaryStructure: PayrollSalaryStructureInput | null;
  statutoryConfig: PayrollStatutoryConfigInput;
  ptSlabs: readonly PayrollPtSlabInput[];
  attendanceDays: readonly PayrollAttendanceDayInput[];
  lateMarkPenaltyDays: number;
  shiftOvertimeEligible: boolean;
  adjustments: readonly PayrollAdjustmentInput[];
  activeAdvances: readonly PayrollActiveAdvanceInput[];
  tdsAmount: string;
  payoutModeOverride?: HrPayrollLinePayoutMode;
  holdReason?: string | null;
  advanceSkipReasons?: Record<string, string | undefined>;
}

export interface ComputedPayrollLineResult {
  daysInMonth: number;
  employedDays: number;
  nonEmployedDays: number;
  payableDays: string;
  lopDays: string;
  paidLeaveDays: string;
  unpaidLeaveDays: string;
  latePenaltyDays: string;
  unresolvedMissedPunchDays: number;
  overtimeMinutes: number;
  workedOnHolidayDays: number;
  workedOnWeekOffDays: number;
  earnedBasic: string;
  earnedDa: string;
  earnedHra: string;
  earnedConveyance: string;
  earnedSpecial: string;
  earnedOtherFixed: string;
  overtimePay: string;
  holidayWorkPay: string;
  weekOffWorkPay: string;
  positiveAdjustmentsTotal: string;
  grossEarnings: string;
  pfWages: string;
  epsWages: string;
  edliWages: string;
  empEpf: string;
  esicWages: string;
  empEsic: string;
  ptAmount: string;
  tdsAmount: string;
  negativeAdjustmentsTotal: string;
  netBeforeAdvance: string;
  isNegativeNetBeforeAdvance: boolean;
  advanceRecoveryAmount: string;
  totalDeductions: string;
  netPay: string;
  emprEpf: string;
  emprEps: string;
  emprEdli: string;
  epfAdminCharges: string;
  emprEsic: string;
  totalEmployerContributions: string;
  plannedAdvanceRecoveries: PlannedAdvanceRecoveryItem[];
  esicEligibleInPeriod: boolean;
  esicPeriodEndDate: string | null;
  basicBelowFiftyPercent: boolean;
  payoutMode: HrPayrollLinePayoutMode;
  holdReason: string | null;
}

export interface TallySalaryLedgerLine {
  ledgerName: string;
  side: 'debit' | 'credit';
  amount: string;
}

export interface BalancedTallySalaryVoucher {
  voucherType: 'Journal';
  voucherDate: string;
  voucherNumber: string;
  narration: string;
  entries: TallySalaryLedgerLine[];
  totalDebits: string;
  totalCredits: string;
  isBalanced: boolean;
}

const ZERO = new Decimal(0);

function roundMoney(value: Decimal, decimals = 2): Decimal {
  return value.toDecimalPlaces(decimals, Decimal.ROUND_HALF_UP);
}

function ceilRupee(value: Decimal): Decimal {
  if (value.lte(0)) return ZERO;
  return value.toDecimalPlaces(0, Decimal.ROUND_CEIL);
}

export function formatMoney(value: Decimal): string {
  return value.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
}

export function getMonthDaysAndRange(year: number, month: number): {
  daysInMonth: number;
  monthStart: string;
  monthEnd: string;
  yearMonth: string;
} {
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const ym = `${year}-${String(month).padStart(2, '0')}`;
  return {
    daysInMonth,
    monthStart: `${ym}-01`,
    monthEnd: `${ym}-${String(daysInMonth).padStart(2, '0')}`,
    yearMonth: ym,
  };
}

/**
 * Returns the 6-month ESIC contribution period end date for the given calendar year/month:
 * Apr–Sep -> YYYY-09-30; Oct–Dec -> (YYYY+1)-03-31; Jan–Mar -> YYYY-03-31.
 */
export function getEsicPeriodEndDate(year: number, month: number): string {
  if (month >= 4 && month <= 9) {
    return `${year}-09-30`;
  }
  if (month >= 10) {
    return `${year + 1}-03-31`;
  }
  return `${year}-03-31`;
}

/**
 * Code on Wages 50% benchmark: returns true when (basic + DA) < 50% of Monthly Gross.
 */
export function isBasicBelowFiftyPercent(
  basicSalary: string | Decimal,
  dearnessAllowance: string | Decimal,
  monthlyGross: string | Decimal,
): boolean {
  const gross = new Decimal(monthlyGross);
  if (gross.lte(0)) return false;
  const wages = new Decimal(basicSalary).plus(dearnessAllowance);
  return wages.lt(gross.mul('0.5'));
}

function resolveWorkedCredit(status: HrDailyAttendanceStatus): Decimal {
  switch (status) {
    case 'present':
    case 'on_duty':
    case 'holiday':
    case 'week_off':
      return new Decimal(1);
    case 'half_day':
      return new Decimal('0.5');
    case 'on_leave':
    case 'absent':
    case 'missed_punch':
    case 'in_progress':
      return ZERO;
  }
}

export function computePayrollLine(input: ComputePayrollLineInput): ComputedPayrollLineResult {
  const { daysInMonth, monthStart, yearMonth } = getMonthDaysAndRange(
    input.year,
    input.month,
  );
  const salary = input.salaryStructure;
  const config = input.statutoryConfig;

  const attMap = new Map<string, PayrollAttendanceDayInput>();
  for (const row of input.attendanceDays) {
    attMap.set(row.attendanceDate, row);
  }

  let employedDays = 0;
  let sumDayPayable = ZERO;
  let paidLeaveDays = ZERO;
  let unpaidLeaveDays = ZERO;
  let unresolvedMissedPunchDays = 0;
  let overtimeMinutes = 0;
  let workedOnHolidayDays = 0;
  let workedOnWeekOffDays = 0;

  for (let day = 1; day <= daysInMonth; day += 1) {
    const dateStr = `${yearMonth}-${String(day).padStart(2, '0')}`;
    if (dateStr < input.joiningDate || (input.exitDate && dateStr > input.exitDate)) {
      continue;
    }
    employedDays += 1;

    const att = attMap.get(dateStr);
    if (!att) {
      continue;
    }
    const workedCredit = resolveWorkedCredit(att.status);
    const paidFrac = new Decimal(att.paidLeaveFraction || '0');
    const unpaidFrac = new Decimal(att.unpaidLeaveFraction || '0');
    const dayPayable = Decimal.min(1, workedCredit.plus(paidFrac));
    sumDayPayable = sumDayPayable.plus(dayPayable);
    paidLeaveDays = paidLeaveDays.plus(paidFrac);
    unpaidLeaveDays = unpaidLeaveDays.plus(unpaidFrac);
    if (att.status === 'missed_punch') {
      unresolvedMissedPunchDays += 1;
    }
    overtimeMinutes += Math.max(0, att.overtimeMinutes);
    if (att.workedOnHoliday) workedOnHolidayDays += 1;
    if (att.workedOnWeekOff) workedOnWeekOffDays += 1;
  }

  const nonEmployedDays = daysInMonth - employedDays;
  const latePenalty = config.applyLateMarkPenalty
    ? Decimal.min(sumDayPayable, new Decimal(Math.max(0, input.lateMarkPenaltyDays)))
    : ZERO;
  const payableDaysDec = Decimal.max(0, sumDayPayable.minus(latePenalty)).toDecimalPlaces(
    1,
    Decimal.ROUND_HALF_UP,
  );
  const lopDaysDec = Decimal.max(0, new Decimal(employedDays).minus(payableDaysDec)).toDecimalPlaces(
    1,
    Decimal.ROUND_HALF_UP,
  );

  let positiveAdjustmentsTotal = ZERO;
  let esicTaxablePositiveAdjustmentsTotal = ZERO;
  let negativeAdjustmentsTotal = ZERO;
  for (const adj of input.adjustments) {
    const amt = roundMoney(new Decimal(adj.amount), 2);
    if (adj.direction === 'earning') {
      positiveAdjustmentsTotal = positiveAdjustmentsTotal.plus(amt);
      if (adj.isEsicTaxable) {
        esicTaxablePositiveAdjustmentsTotal = esicTaxablePositiveAdjustmentsTotal.plus(amt);
      }
    } else {
      negativeAdjustmentsTotal = negativeAdjustmentsTotal.plus(amt);
    }
  }

  const tdsAmountDec = Decimal.max(0, roundMoney(new Decimal(input.tdsAmount || '0'), 2));
  const defaultMode = salary?.defaultPayoutMode ?? 'bank_transfer';
  const payoutMode: HrPayrollLinePayoutMode = input.payoutModeOverride ?? defaultMode;
  const holdReason = payoutMode === 'hold' ? (input.holdReason?.trim() || null) : null;

  let earnedBasic = ZERO;
  let earnedDa = ZERO;
  let earnedHra = ZERO;
  let earnedConveyance = ZERO;
  let earnedSpecial = ZERO;
  let earnedOtherFixed = ZERO;
  let overtimePay = ZERO;
  let holidayWorkPay = ZERO;
  let weekOffWorkPay = ZERO;

  if (salary) {
    const prorate = (monthlyAmt: string) =>
      roundMoney(new Decimal(monthlyAmt).mul(payableDaysDec).div(daysInMonth), 2);

    earnedBasic = prorate(salary.basicSalary);
    earnedDa = prorate(salary.dearnessAllowance);
    earnedHra = prorate(salary.hra);
    earnedConveyance = prorate(salary.conveyanceAllowance);
    earnedSpecial = prorate(salary.specialAllowance);
    earnedOtherFixed = prorate(salary.otherFixedAllowance);

    const hourlyBasisMonthly =
      config.overtimeWageBasis === 'basic'
        ? new Decimal(salary.basicSalary)
        : new Decimal(salary.monthlyGross);

    const otMult = new Decimal(config.overtimeRateMultiplier);
    if (input.shiftOvertimeEligible && otMult.gt(0) && overtimeMinutes > 0) {
      overtimePay = roundMoney(
        hourlyBasisMonthly.mul(overtimeMinutes).mul(otMult).div(daysInMonth * 480),
        2,
      );
    }

    const holidayMult = new Decimal(config.holidayWorkMultiplier);
    if (holidayMult.gt(0) && workedOnHolidayDays > 0) {
      holidayWorkPay = roundMoney(
        hourlyBasisMonthly.mul(workedOnHolidayDays).mul(holidayMult).div(daysInMonth),
        2,
      );
    }

    const weekOffMult = new Decimal(config.weekOffWorkMultiplier);
    if (weekOffMult.gt(0) && workedOnWeekOffDays > 0) {
      weekOffWorkPay = roundMoney(
        hourlyBasisMonthly.mul(workedOnWeekOffDays).mul(weekOffMult).div(daysInMonth),
        2,
      );
    }
  }

  const earnedFixedGross = earnedBasic
    .plus(earnedDa)
    .plus(earnedHra)
    .plus(earnedConveyance)
    .plus(earnedSpecial)
    .plus(earnedOtherFixed);

  const grossEarnings = earnedFixedGross
    .plus(overtimePay)
    .plus(holidayWorkPay)
    .plus(weekOffWorkPay)
    .plus(positiveAdjustmentsTotal);

  // EPF calculation (whole rupee rounding)
  let pfWages = ZERO;
  let epsWages = ZERO;
  let edliWages = ZERO;
  let empEpf = ZERO;
  let emprEps = ZERO;
  let emprEpf = ZERO;
  let emprEdli = ZERO;
  let epfAdminCharges = ZERO;

  if (salary && config.epfEnabled && salary.pfApplicable && grossEarnings.gt(0)) {
    const earnedPfWages = earnedBasic.plus(earnedDa).plus(earnedSpecial);
    const ceiling = new Decimal(config.epfWageCeiling);
    pfWages = roundMoney(
      salary.pfCappedAtCeiling ? Decimal.min(earnedPfWages, ceiling) : earnedPfWages,
      2,
    );
    empEpf = roundMoney(pfWages.mul(config.epfEmployeeRate), 0);
    const totalEmployerEpf = roundMoney(pfWages.mul(config.epfEmployerRate), 0);
    const epsCappedWages = roundMoney(Decimal.min(pfWages, new Decimal(config.epsWageCeiling)), 2);
    epsWages = salary.epsEligible ? epsCappedWages : ZERO;
    edliWages = roundMoney(Decimal.min(pfWages, ceiling), 2);
    emprEps = salary.epsEligible ? roundMoney(epsWages.mul(config.epsEmployerRate), 0) : ZERO;
    emprEpf = Decimal.max(0, totalEmployerEpf.minus(emprEps));
    emprEdli = roundMoney(edliWages.mul(config.edliRate), 0);
    epfAdminCharges = roundMoney(pfWages.mul(config.epfAdminRate), 0);
  }

  // ESIC calculation (ROUND_CEILING to next rupee)
  let esicWages = ZERO;
  let empEsic = ZERO;
  let emprEsic = ZERO;
  let esicEligibleInPeriod = false;

  if (salary && config.esicEnabled && salary.esicApplicable) {
    const ceiling = salary.isDisabledEmployee
      ? new Decimal(config.esicDisabledWageCeiling)
      : new Decimal(config.esicWageCeiling);
    const monthlyFixed = new Decimal(salary.monthlyGross);
    const coveredUntil = input.employeeEsicCoveredUntilPeriodEnd ?? null;
    const withinLockIn = coveredUntil !== null && coveredUntil >= monthStart;
    if (monthlyFixed.lte(ceiling) || withinLockIn) {
      esicEligibleInPeriod = true;
      esicWages = earnedFixedGross
        .plus(overtimePay)
        .plus(holidayWorkPay)
        .plus(weekOffWorkPay)
        .plus(esicTaxablePositiveAdjustmentsTotal);
      if (esicWages.gt(0)) {
        empEsic = ceilRupee(esicWages.mul(config.esicEmployeeRate));
        emprEsic = ceilRupee(esicWages.mul(config.esicEmployerRate));
      }
    }
  }

  // Professional Tax (evaluated against grossEarnings, 0 when grossEarnings === 0)
  let ptAmount = ZERO;
  if (salary && config.ptEnabled && salary.ptApplicable && grossEarnings.gt(0)) {
    const sortedSlabs = [...input.ptSlabs]
      .filter((s) => s.isActive)
      .sort((a, b) => a.sortOrder - b.sortOrder || new Decimal(a.minGross).cmp(b.minGross));
    const matched = sortedSlabs.find((slab) => {
      const minG = new Decimal(slab.minGross);
      if (grossEarnings.lt(minG)) return false;
      if (slab.maxGross === null) return true;
      return grossEarnings.lte(slab.maxGross);
    });
    if (matched) {
      ptAmount = roundMoney(new Decimal(matched.monthlyTax), 2);
    }
  }

  // Deduction waterfall: Statutory -> Negative Adjustments -> Employee Advances
  const statutoryDeductions = empEpf.plus(empEsic).plus(ptAmount).plus(tdsAmountDec);
  const netBeforeAdvance = grossEarnings.minus(statutoryDeductions).minus(negativeAdjustmentsTotal);
  const isNegativeNetBeforeAdvance = netBeforeAdvance.lt(0);

  let remainingCapacity = Decimal.max(0, netBeforeAdvance);
  let advanceRecoveryTotal = ZERO;
  const plannedAdvanceRecoveries: PlannedAdvanceRecoveryItem[] = [];

  const sortedAdvances = [...input.activeAdvances]
    .filter((a) => new Decimal(a.remainingBalance).gt(0) && a.recoveryStartMonth <= yearMonth)
    .sort((a, b) => {
      const da = a.disbursedAt ?? '9999-12-31';
      const db = b.disbursedAt ?? '9999-12-31';
      if (da !== db) return da < db ? -1 : 1;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });

  const { monthEnd } = getMonthDaysAndRange(input.year, input.month);
  const isFinalExitMonth =
    Boolean(input.exitDate) && input.exitDate! >= monthStart && input.exitDate! <= monthEnd;

  for (const adv of sortedAdvances) {
    const remaining = roundMoney(new Decimal(adv.remainingBalance), 2);
    const scheduled = isFinalExitMonth
      ? remaining
      : roundMoney(Decimal.min(new Decimal(adv.monthlyEmiAmount), remaining), 2);
    const skipReason = input.advanceSkipReasons?.[adv.id]?.trim();
    if (skipReason) {
      plannedAdvanceRecoveries.push({
        advanceId: adv.id,
        advanceNumber: adv.advanceNumber,
        scheduledAmount: formatMoney(scheduled),
        actualAmount: '0.00',
        expectedRemainingBalance: formatMoney(remaining),
        skippedReason: skipReason,
      });
      continue;
    }

    const actual = roundMoney(Decimal.min(scheduled, remainingCapacity), 2);
    remainingCapacity = remainingCapacity.minus(actual);
    advanceRecoveryTotal = advanceRecoveryTotal.plus(actual);
    plannedAdvanceRecoveries.push({
      advanceId: adv.id,
      advanceNumber: adv.advanceNumber,
      scheduledAmount: formatMoney(scheduled),
      actualAmount: formatMoney(actual),
      expectedRemainingBalance: formatMoney(remaining),
      ...(actual.lt(scheduled)
        ? { skippedReason: 'Clamped to prevent negative net pay' }
        : {}),
    });
  }

  const totalDeductions = statutoryDeductions
    .plus(negativeAdjustmentsTotal)
    .plus(advanceRecoveryTotal);
  const netPay = Decimal.max(0, grossEarnings.minus(totalDeductions));
  const totalEmployerContributions = emprEpf
    .plus(emprEps)
    .plus(emprEdli)
    .plus(epfAdminCharges)
    .plus(emprEsic);

  return {
    daysInMonth,
    employedDays,
    nonEmployedDays,
    payableDays: payableDaysDec.toFixed(1),
    lopDays: lopDaysDec.toFixed(1),
    paidLeaveDays: paidLeaveDays.toDecimalPlaces(1, Decimal.ROUND_HALF_UP).toFixed(1),
    unpaidLeaveDays: unpaidLeaveDays.toDecimalPlaces(1, Decimal.ROUND_HALF_UP).toFixed(1),
    latePenaltyDays: latePenalty.toDecimalPlaces(1, Decimal.ROUND_HALF_UP).toFixed(1),
    unresolvedMissedPunchDays,
    overtimeMinutes,
    workedOnHolidayDays,
    workedOnWeekOffDays,
    earnedBasic: formatMoney(earnedBasic),
    earnedDa: formatMoney(earnedDa),
    earnedHra: formatMoney(earnedHra),
    earnedConveyance: formatMoney(earnedConveyance),
    earnedSpecial: formatMoney(earnedSpecial),
    earnedOtherFixed: formatMoney(earnedOtherFixed),
    overtimePay: formatMoney(overtimePay),
    holidayWorkPay: formatMoney(holidayWorkPay),
    weekOffWorkPay: formatMoney(weekOffWorkPay),
    positiveAdjustmentsTotal: formatMoney(positiveAdjustmentsTotal),
    grossEarnings: formatMoney(grossEarnings),
    pfWages: formatMoney(pfWages),
    epsWages: formatMoney(epsWages),
    edliWages: formatMoney(edliWages),
    empEpf: formatMoney(empEpf),
    esicWages: formatMoney(esicWages),
    empEsic: formatMoney(empEsic),
    ptAmount: formatMoney(ptAmount),
    tdsAmount: formatMoney(tdsAmountDec),
    negativeAdjustmentsTotal: formatMoney(negativeAdjustmentsTotal),
    netBeforeAdvance: formatMoney(netBeforeAdvance),
    isNegativeNetBeforeAdvance,
    advanceRecoveryAmount: formatMoney(advanceRecoveryTotal),
    totalDeductions: formatMoney(totalDeductions),
    netPay: formatMoney(netPay),
    emprEpf: formatMoney(emprEpf),
    emprEps: formatMoney(emprEps),
    emprEdli: formatMoney(emprEdli),
    epfAdminCharges: formatMoney(epfAdminCharges),
    emprEsic: formatMoney(emprEsic),
    totalEmployerContributions: formatMoney(totalEmployerContributions),
    plannedAdvanceRecoveries,
    esicEligibleInPeriod,
    esicPeriodEndDate: esicEligibleInPeriod ? getEsicPeriodEndDate(input.year, input.month) : null,
    basicBelowFiftyPercent: salary
      ? isBasicBelowFiftyPercent(salary.basicSalary, salary.dearnessAllowance, salary.monthlyGross)
      : false,
    payoutMode,
    holdReason,
  };
}

export interface TallyVoucherLineInput {
  grossEarnings: string;
  empEpf: string;
  empEsic: string;
  ptAmount: string;
  tdsAmount: string;
  negativeAdjustmentsTotal: string;
  advanceRecoveryAmount: string;
  netPay: string;
  emprEpf: string;
  emprEps: string;
  emprEdli: string;
  epfAdminCharges: string;
  emprEsic: string;
  payoutMode: HrPayrollLinePayoutMode;
}

export function buildBalancedTallySalaryVoucher(
  run: {
    runNumber: string;
    year: number;
    month: number;
    paymentDate?: string | null;
  },
  lines: readonly TallyVoucherLineInput[],
  ledgerMapping: TallyLedgerMapping = DEFAULT_TALLY_LEDGER_MAPPING,
): BalancedTallySalaryVoucher {
  const { monthEnd, yearMonth } = getMonthDaysAndRange(run.year, run.month);
  let grossTotal = ZERO;
  let emprPfTotal = ZERO;
  let emprEsicTotal = ZERO;
  let epfPayableTotal = ZERO;
  let esicPayableTotal = ZERO;
  let ptPayableTotal = ZERO;
  let tdsPayableTotal = ZERO;
  let advanceRecoveryTotal = ZERO;
  let otherDeductionRecoveryTotal = ZERO;
  let netSalaryPayableTotal = ZERO;

  for (const line of lines) {
    const gross = new Decimal(line.grossEarnings);
    const empPf = new Decimal(line.empEpf);
    const empEsic = new Decimal(line.empEsic);
    const pt = new Decimal(line.ptAmount);
    const tds = new Decimal(line.tdsAmount);
    const negAdj = new Decimal(line.negativeAdjustmentsTotal);
    const advRec = new Decimal(line.advanceRecoveryAmount);
    const net = new Decimal(line.netPay);
    const erEpf = new Decimal(line.emprEpf)
      .plus(line.emprEps)
      .plus(line.emprEdli)
      .plus(line.epfAdminCharges);
    const erEsic = new Decimal(line.emprEsic);

    grossTotal = grossTotal.plus(gross);
    emprPfTotal = emprPfTotal.plus(erEpf);
    emprEsicTotal = emprEsicTotal.plus(erEsic);

    epfPayableTotal = epfPayableTotal.plus(empPf).plus(erEpf);
    esicPayableTotal = esicPayableTotal.plus(empEsic).plus(erEsic);
    ptPayableTotal = ptPayableTotal.plus(pt);
    tdsPayableTotal = tdsPayableTotal.plus(tds);
    advanceRecoveryTotal = advanceRecoveryTotal.plus(advRec);
    otherDeductionRecoveryTotal = otherDeductionRecoveryTotal.plus(negAdj);
    netSalaryPayableTotal = netSalaryPayableTotal.plus(net);
  }

  const candidateEntries: Array<{ ledgerName: string; side: 'debit' | 'credit'; amount: Decimal }> = [
    { ledgerName: ledgerMapping.salaryExpenseLedger, side: 'debit', amount: grossTotal },
    { ledgerName: ledgerMapping.employerEpfExpenseLedger, side: 'debit', amount: emprPfTotal },
    { ledgerName: ledgerMapping.employerEsicExpenseLedger, side: 'debit', amount: emprEsicTotal },
    { ledgerName: ledgerMapping.netSalaryPayableLedger, side: 'credit', amount: netSalaryPayableTotal },
    { ledgerName: ledgerMapping.epfPayableLedger, side: 'credit', amount: epfPayableTotal },
    { ledgerName: ledgerMapping.esicPayableLedger, side: 'credit', amount: esicPayableTotal },
    { ledgerName: ledgerMapping.ptPayableLedger, side: 'credit', amount: ptPayableTotal },
    { ledgerName: ledgerMapping.tdsPayableLedger, side: 'credit', amount: tdsPayableTotal },
    { ledgerName: ledgerMapping.employeeAdvanceLedger, side: 'credit', amount: advanceRecoveryTotal },
    {
      ledgerName: 'Payroll Deduction Recoveries',
      side: 'credit',
      amount: otherDeductionRecoveryTotal,
    },
  ];

  const entries: TallySalaryLedgerLine[] = candidateEntries
    .filter((entry) => entry.amount.gt(0))
    .map((entry) => ({
      ledgerName: entry.ledgerName,
      side: entry.side,
      amount: formatMoney(entry.amount),
    }));

  const totalDebits = entries
    .filter((e) => e.side === 'debit')
    .reduce((acc, e) => acc.plus(e.amount), ZERO);
  const totalCredits = entries
    .filter((e) => e.side === 'credit')
    .reduce((acc, e) => acc.plus(e.amount), ZERO);

  return {
    voucherType: 'Journal',
    voucherDate: run.paymentDate || monthEnd,
    voucherNumber: run.runNumber,
    narration: `Monthly payroll accrual & statutory liabilities for ${yearMonth} (${run.runNumber})`,
    entries,
    totalDebits: formatMoney(totalDebits),
    totalCredits: formatMoney(totalCredits),
    isBalanced: totalDebits.eq(totalCredits),
  };
}
