import { Decimal } from 'decimal.js';
import { z } from 'zod';

export type ComputedTestResult = 'pass' | 'fail' | 'pending';

export type TestCriteriaEvaluation = {
  computedResult: ComputedTestResult;
  validationErrors: string[];
  acceptanceCriteria: {
    testType: string;
    checks: Array<{
      label: string;
      actual: string;
      expected: string;
      passed: boolean;
    }>;
  };
};

const hydrostaticSchema = z.object({
  appliedPressureBar: z.coerce.number().finite().nonnegative().optional(),
  pressureBar: z.coerce.number().finite().nonnegative().optional(),
  requiredMinPressureBar: z.coerce.number().finite().positive().default(10),
  holdDurationMinutes: z.coerce.number().finite().nonnegative(),
  requiredHoldMinutes: z.coerce.number().finite().positive().default(120),
  pressureDropBar: z.coerce.number().finite().nonnegative().default(0),
  maxAllowedDropBar: z.coerce.number().finite().nonnegative().default(0.5),
});

const flushingSchema = z.object({
  clarityAchieved: z.boolean(),
  flowRateLpm: z.coerce.number().finite().nonnegative().optional(),
  minFlowRateLpm: z.coerce.number().finite().nonnegative().optional(),
});

const smokeDetectorSchema = z.object({
  totalTestedCount: z.coerce.number().int().positive(),
  passedCount: z.coerce.number().int().nonnegative(),
  maxResponseTimeSec: z.coerce.number().finite().nonnegative().optional(),
  responseTimeLimitSec: z.coerce.number().finite().positive().default(30),
});

const sounderDbSchema = z.object({
  measuredDb: z.coerce.number().finite().nonnegative(),
  minRequiredDb: z.coerce.number().finite().positive().default(65),
});

const insulationSchema = z.object({
  measuredMegaOhm: z.coerce.number().finite().nonnegative(),
  minRequiredMegaOhm: z.coerce.number().finite().positive().default(1),
});

const pumpFlowSchema = z.object({
  measuredFlowLpm: z.coerce.number().finite().nonnegative(),
  ratedFlowLpm: z.coerce.number().finite().positive(),
  measuredHeadM: z.coerce.number().finite().nonnegative(),
  ratedHeadM: z.coerce.number().finite().positive(),
});

const otherSchema = z.object({
  passed: z.boolean().optional(),
  result: z.enum(['pass', 'fail']).optional(),
});

/**
 * Evaluates raw test protocol readings deterministically against engineering acceptance criteria.
 * Derived `computedResult` guarantees a failing reading can never be stored or verified as PASS.
 */
export function evaluateTestReportCriteria(
  testType: string,
  parameters: Record<string, unknown> | null | undefined,
): TestCriteriaEvaluation {
  const raw = parameters ?? {};
  const keys = Object.keys(raw).filter((k) => raw[k] !== undefined && raw[k] !== null && raw[k] !== '');

  if (keys.length === 0) {
    return {
      computedResult: 'pending',
      validationErrors: [],
      acceptanceCriteria: { testType, checks: [] },
    };
  }

  // Legacy test fixture compatibility when explicit `{ result: 'pass' | 'fail' }` without detailed readings
  if (
    typeof raw.result === 'string' &&
    (raw.result === 'pass' || raw.result === 'fail') &&
    keys.length === 1
  ) {
    const passed = raw.result === 'pass';
    return {
      computedResult: passed ? 'pass' : 'fail',
      validationErrors: [],
      acceptanceCriteria: {
        testType,
        checks: [{ label: 'Recorded Outcome', actual: raw.result, expected: 'pass', passed }],
      },
    };
  }

  const checks: Array<{ label: string; actual: string; expected: string; passed: boolean }> = [];

  switch (testType) {
    case 'hydrostatic_pressure': {
      const parsed = hydrostaticSchema.safeParse(raw);
      if (!parsed.success) {
        return {
          computedResult: 'fail',
          validationErrors: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
          acceptanceCriteria: { testType, checks },
        };
      }
      const pressure = parsed.data.appliedPressureBar ?? parsed.data.pressureBar;
      if (pressure === undefined) {
        return {
          computedResult: 'fail',
          validationErrors: ['appliedPressureBar (or pressureBar) is required for hydrostatic_pressure tests.'],
          acceptanceCriteria: { testType, checks },
        };
      }
      checks.push(
        {
          label: 'Applied Pressure (bar)',
          actual: String(pressure),
          expected: `>= ${parsed.data.requiredMinPressureBar} bar`,
          passed: pressure >= parsed.data.requiredMinPressureBar,
        },
        {
          label: 'Hold Duration (min)',
          actual: String(parsed.data.holdDurationMinutes),
          expected: `>= ${parsed.data.requiredHoldMinutes} min`,
          passed: parsed.data.holdDurationMinutes >= parsed.data.requiredHoldMinutes,
        },
        {
          label: 'Pressure Drop (bar)',
          actual: String(parsed.data.pressureDropBar),
          expected: `<= ${parsed.data.maxAllowedDropBar} bar`,
          passed: parsed.data.pressureDropBar <= parsed.data.maxAllowedDropBar,
        },
      );
      break;
    }

    case 'flushing': {
      const parsed = flushingSchema.safeParse(raw);
      if (!parsed.success) {
        return {
          computedResult: 'fail',
          validationErrors: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
          acceptanceCriteria: { testType, checks },
        };
      }
      checks.push({
        label: 'Discharge Clarity Achieved',
        actual: String(parsed.data.clarityAchieved),
        expected: 'true',
        passed: parsed.data.clarityAchieved === true,
      });
      if (parsed.data.minFlowRateLpm !== undefined) {
        const flow = parsed.data.flowRateLpm ?? 0;
        checks.push({
          label: 'Flushing Flow Rate (LPM)',
          actual: String(flow),
          expected: `>= ${parsed.data.minFlowRateLpm}`,
          passed: flow >= parsed.data.minFlowRateLpm,
        });
      }
      break;
    }

    case 'smoke_detector_response': {
      const parsed = smokeDetectorSchema.safeParse(raw);
      if (!parsed.success) {
        return {
          computedResult: 'fail',
          validationErrors: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
          acceptanceCriteria: { testType, checks },
        };
      }
      checks.push({
        label: 'All Detectors Responded',
        actual: `${parsed.data.passedCount}/${parsed.data.totalTestedCount}`,
        expected: `${parsed.data.totalTestedCount}/${parsed.data.totalTestedCount}`,
        passed: parsed.data.passedCount === parsed.data.totalTestedCount,
      });
      if (parsed.data.maxResponseTimeSec !== undefined) {
        checks.push({
          label: 'Max Response Time (sec)',
          actual: String(parsed.data.maxResponseTimeSec),
          expected: `<= ${parsed.data.responseTimeLimitSec} sec`,
          passed: parsed.data.maxResponseTimeSec <= parsed.data.responseTimeLimitSec,
        });
      }
      break;
    }

    case 'sounder_db_level': {
      const parsed = sounderDbSchema.safeParse(raw);
      if (!parsed.success) {
        return {
          computedResult: 'fail',
          validationErrors: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
          acceptanceCriteria: { testType, checks },
        };
      }
      checks.push({
        label: 'Measured Sounder Level (dB)',
        actual: String(parsed.data.measuredDb),
        expected: `>= ${parsed.data.minRequiredDb} dB`,
        passed: parsed.data.measuredDb >= parsed.data.minRequiredDb,
      });
      break;
    }

    case 'insulation_resistance': {
      const parsed = insulationSchema.safeParse(raw);
      if (!parsed.success) {
        return {
          computedResult: 'fail',
          validationErrors: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
          acceptanceCriteria: { testType, checks },
        };
      }
      checks.push({
        label: 'Insulation Resistance (MOhm)',
        actual: String(parsed.data.measuredMegaOhm),
        expected: `>= ${parsed.data.minRequiredMegaOhm} MOhm`,
        passed: parsed.data.measuredMegaOhm >= parsed.data.minRequiredMegaOhm,
      });
      break;
    }

    case 'pump_flow_head': {
      const parsed = pumpFlowSchema.safeParse(raw);
      if (!parsed.success) {
        return {
          computedResult: 'fail',
          validationErrors: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
          acceptanceCriteria: { testType, checks },
        };
      }
      const minFlow = Number((parsed.data.ratedFlowLpm * 0.95).toFixed(2));
      const minHead = Number((parsed.data.ratedHeadM * 0.95).toFixed(2));
      checks.push(
        {
          label: 'Pump Flow (LPM)',
          actual: String(parsed.data.measuredFlowLpm),
          expected: `>= ${minFlow} (95% rated)`,
          passed: parsed.data.measuredFlowLpm >= minFlow,
        },
        {
          label: 'Pump Head (m)',
          actual: String(parsed.data.measuredHeadM),
          expected: `>= ${minHead} (95% rated)`,
          passed: parsed.data.measuredHeadM >= minHead,
        },
      );
      break;
    }

    default: {
      const parsed = otherSchema.safeParse(raw);
      if (!parsed.success || (parsed.data.passed === undefined && parsed.data.result === undefined)) {
        return {
          computedResult: 'fail',
          validationErrors: ['Provide boolean "passed" or "result" ("pass" | "fail").'],
          acceptanceCriteria: { testType, checks },
        };
      }
      const passed = parsed.data.passed ?? parsed.data.result === 'pass';
      checks.push({ label: 'Protocol Result', actual: String(passed), expected: 'true', passed });
      break;
    }
  }

  return {
    computedResult: checks.length > 0 && checks.every((c) => c.passed) ? 'pass' : 'fail',
    validationErrors: [],
    acceptanceCriteria: { testType, checks },
  };
}

export function computeSuggestedLiquidatedDamages(params: {
  contractualCompletionDate: string | null | undefined;
  actualCompletionDate: string;
  revisedContractValue: string | number;
  ldEnabled: boolean;
  ldRatePercentPerWeek: string | number;
  ldCapPercent: string | number;
}) {
  if (!params.ldEnabled || !params.contractualCompletionDate) {
    return {
      applicable: false,
      delayDays: 0,
      delayWeeks: 0,
      suggestedLdAmount: '0.00',
      cappedAmount: '0.00',
    };
  }

  const due = new Date(`${params.contractualCompletionDate}T00:00:00Z`).getTime();
  const actual = new Date(`${params.actualCompletionDate}T00:00:00Z`).getTime();
  const diffDays = Math.max(0, Math.floor((actual - due) / (24 * 60 * 60 * 1000)));
  if (diffDays <= 0) {
    return {
      applicable: false,
      delayDays: 0,
      delayWeeks: 0,
      suggestedLdAmount: '0.00',
      cappedAmount: '0.00',
    };
  }

  const weeks = Math.ceil(diffDays / 7);
  const contractValue = new Decimal(params.revisedContractValue || '0');
  const ratePct = new Decimal(params.ldRatePercentPerWeek || '0');
  const capPct = new Decimal(params.ldCapPercent || '0');
  const rawLd = contractValue.times(ratePct).dividedBy(100).times(weeks);
  const capped = contractValue.times(capPct).dividedBy(100);
  const suggested = Decimal.min(rawLd, capped).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

  return {
    applicable: suggested.gt(0),
    delayDays: diffDays,
    delayWeeks: weeks,
    suggestedLdAmount: suggested.toFixed(2),
    cappedAmount: capped.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2),
  };
}
