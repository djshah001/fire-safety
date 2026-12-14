import { Decimal } from 'decimal.js';
import { z } from 'zod';
import {
  hrAdvanceStatusValues,
  hrOvertimeWageBasisValues,
  hrPayrollAdjustmentDirectionValues,
  hrPayrollAdjustmentTypeValues,
  hrPayrollLinePayoutModeValues,
  hrPayrollRunStatusValues,
  hrPayrollRunTypeValues,
  hrSalaryPayoutModeValues,
} from '../../infrastructure/database/schema/hr.js';

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const FIRST_OF_MONTH_REGEX = /^\d{4}-(0[1-9]|1[0-2])-01$/;
const YEAR_MONTH_REGEX = /^\d{4}-(0[1-9]|1[0-2])$/;

function moneySchema(options: { allowZero?: boolean; maxDecimals?: number; label?: string } = {}) {
  const decimals = options.maxDecimals ?? 2;
  const regex = new RegExp(`^\\d+(?:\\.\\d{1,${decimals}})?$`);
  return z
    .union([z.number(), z.string()])
    .transform((v) => String(v).trim())
    .refine((v) => regex.test(v), `${options.label ?? 'Amount'} must be a valid non-negative decimal.`)
    .refine(
      (v) => (options.allowZero ? new Decimal(v).gte(0) : new Decimal(v).gt(0)),
      options.allowZero
        ? `${options.label ?? 'Amount'} cannot be negative.`
        : `${options.label ?? 'Amount'} must be greater than zero.`,
    )
    .transform((v) => new Decimal(v).toFixed(decimals));
}

function rateSchema(label: string) {
  return z
    .union([z.number(), z.string()])
    .transform((v) => String(v).trim())
    .refine((v) => /^\d+(?:\.\d{1,4})?$/.test(v), `${label} must be a decimal between 0 and 1.`)
    .refine(
      (v) => {
        const d = new Decimal(v);
        return d.gte(0) && d.lte(1);
      },
      `${label} must be between 0.0000 and 1.0000.`,
    )
    .transform((v) => new Decimal(v).toFixed(4));
}

export const entityIdParamSchema = z.object({
  id: z.string().uuid(),
});

export const payrollLineParamsSchema = z.object({
  id: z.string().uuid(),
  lineId: z.string().uuid(),
});

export const payrollAdjustmentParamsSchema = z.object({
  id: z.string().uuid(),
  lineId: z.string().uuid(),
  adjId: z.string().uuid(),
});

export const payslipLineIdParamSchema = z.object({
  lineId: z.string().uuid(),
});

// ---- Statutory Config & PT Slabs ----

export const tallyLedgerMappingSchema = z.object({
  salaryExpenseLedger: z.string().trim().min(1).max(120),
  employerEpfExpenseLedger: z.string().trim().min(1).max(120),
  employerEsicExpenseLedger: z.string().trim().min(1).max(120),
  netSalaryPayableLedger: z.string().trim().min(1).max(120),
  epfPayableLedger: z.string().trim().min(1).max(120),
  esicPayableLedger: z.string().trim().min(1).max(120),
  ptPayableLedger: z.string().trim().min(1).max(120),
  tdsPayableLedger: z.string().trim().min(1).max(120),
  employeeAdvanceLedger: z.string().trim().min(1).max(120),
});

export const updateStatutoryConfigSchema = z.object({
  epfEnabled: z.boolean(),
  epfWageCeiling: moneySchema({ allowZero: true, label: 'EPF wage ceiling' }),
  epsWageCeiling: moneySchema({ allowZero: true, label: 'EPS wage ceiling' }),
  epfEmployeeRate: rateSchema('EPF employee rate'),
  epfEmployerRate: rateSchema('EPF employer rate'),
  epsEmployerRate: rateSchema('EPS employer rate'),
  edliRate: rateSchema('EDLI rate'),
  epfAdminRate: rateSchema('EPF admin rate'),
  esicEnabled: z.boolean(),
  esicWageCeiling: moneySchema({ allowZero: true, label: 'ESIC wage ceiling' }),
  esicDisabledWageCeiling: moneySchema({ allowZero: true, label: 'ESIC disabled ceiling' }),
  esicEmployeeRate: rateSchema('ESIC employee rate'),
  esicEmployerRate: rateSchema('ESIC employer rate'),
  ptEnabled: z.boolean(),
  ptStateCode: z
    .string()
    .trim()
    .min(2)
    .max(10)
    .transform((v) => v.toUpperCase()),
  applyLateMarkPenalty: z.boolean(),
  overtimeWageBasis: z.enum(hrOvertimeWageBasisValues),
  overtimeRateMultiplier: moneySchema({ allowZero: true, maxDecimals: 2, label: 'Overtime multiplier' }),
  holidayWorkMultiplier: moneySchema({ allowZero: true, maxDecimals: 2, label: 'Holiday work multiplier' }),
  weekOffWorkMultiplier: moneySchema({ allowZero: true, maxDecimals: 2, label: 'Week-off work multiplier' }),
  tallyLedgerMapping: tallyLedgerMappingSchema.optional(),
  expectedVersion: z.number().int().positive(),
});

export const ptSlabItemSchema = z
  .object({
    minGross: moneySchema({ allowZero: true, label: 'Min gross' }),
    maxGross: z
      .union([z.number(), z.string(), z.null()])
      .optional()
      .transform((v) => {
        if (v === undefined || v === null || String(v).trim() === '') return null;
        return new Decimal(String(v).trim()).toFixed(2);
      }),
    monthlyTax: moneySchema({ allowZero: true, label: 'Monthly PT tax' }),
    isActive: z.boolean().default(true),
  })
  .refine(
    (s) => s.maxGross === null || new Decimal(s.maxGross).gte(s.minGross),
    { message: 'Max gross must be greater than or equal to min gross.', path: ['maxGross'] },
  );

export const updatePtSlabsSchema = z
  .object({
    slabs: z.array(ptSlabItemSchema).min(1, 'At least one PT slab is required.').max(20),
  })
  .superRefine((data, ctx) => {
    const active = data.slabs
      .filter((s) => s.isActive)
      .sort((a, b) => new Decimal(a.minGross).cmp(b.minGross));
    for (let i = 0; i < active.length; i += 1) {
      const curr = active[i]!;
      if (i < active.length - 1) {
        if (curr.maxGross === null) {
          ctx.addIssue({
            code: 'custom',
            path: ['slabs'],
            message: 'Only the highest PT slab may have an open-ended upper bound.',
          });
          return;
        }
        const next = active[i + 1]!;
        if (new Decimal(next.minGross).lte(curr.maxGross)) {
          ctx.addIssue({
            code: 'custom',
            path: ['slabs'],
            message: `PT slabs overlap between ${curr.minGross}–${curr.maxGross} and starting at ${next.minGross}.`,
          });
          return;
        }
      }
    }
  });

// ---- Salary Structures ----

export const listSalaryStructuresQuerySchema = z.object({
  employeeId: z.string().uuid().optional(),
  activeOnly: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
  search: z.string().trim().max(80).optional(),
});

const salaryStructureFieldsShape = {
  effectiveFrom: z
    .string()
    .regex(FIRST_OF_MONTH_REGEX, 'Effective from date must be the 1st of a month (YYYY-MM-01).'),
  basicSalary: moneySchema({ allowZero: true, label: 'Basic salary' }),
  dearnessAllowance: moneySchema({ allowZero: true, label: 'Dearness allowance' }).default('0.00'),
  hra: moneySchema({ allowZero: true, label: 'HRA' }).default('0.00'),
  conveyanceAllowance: moneySchema({ allowZero: true, label: 'Conveyance allowance' }).default('0.00'),
  specialAllowance: moneySchema({ allowZero: true, label: 'Special allowance' }).default('0.00'),
  otherFixedAllowance: moneySchema({ allowZero: true, label: 'Other fixed allowance' }).default('0.00'),
  pfApplicable: z.boolean().default(false),
  pfCappedAtCeiling: z.boolean().default(true),
  epsEligible: z.boolean().default(true),
  esicApplicable: z.boolean().default(false),
  isDisabledEmployee: z.boolean().default(false),
  ptApplicable: z.boolean().default(false),
  defaultPayoutMode: z.enum(hrSalaryPayoutModeValues).default('bank_transfer'),
  notes: z.string().trim().max(1000).nullish(),
};

export const createSalaryStructureSchema = z
  .object({
    employeeId: z.string().uuid(),
    ...salaryStructureFieldsShape,
  })
  .refine(
    (v) =>
      new Decimal(v.basicSalary)
        .plus(v.dearnessAllowance)
        .plus(v.hra)
        .plus(v.conveyanceAllowance)
        .plus(v.specialAllowance)
        .plus(v.otherFixedAllowance)
        .gt(0),
    { message: 'Monthly gross salary must be greater than zero.', path: ['basicSalary'] },
  );

export const updateSalaryStructureSchema = z.object({
  effectiveFrom: salaryStructureFieldsShape.effectiveFrom.optional(),
  basicSalary: salaryStructureFieldsShape.basicSalary.optional(),
  dearnessAllowance: salaryStructureFieldsShape.dearnessAllowance.optional(),
  hra: salaryStructureFieldsShape.hra.optional(),
  conveyanceAllowance: salaryStructureFieldsShape.conveyanceAllowance.optional(),
  specialAllowance: salaryStructureFieldsShape.specialAllowance.optional(),
  otherFixedAllowance: salaryStructureFieldsShape.otherFixedAllowance.optional(),
  pfApplicable: z.boolean().optional(),
  pfCappedAtCeiling: z.boolean().optional(),
  epsEligible: z.boolean().optional(),
  esicApplicable: z.boolean().optional(),
  isDisabledEmployee: z.boolean().optional(),
  ptApplicable: z.boolean().optional(),
  defaultPayoutMode: z.enum(hrSalaryPayoutModeValues).optional(),
  notes: z.string().trim().max(1000).nullish(),
  expectedVersion: z.number().int().positive(),
});

export const deactivateSalaryStructureSchema = z.object({
  expectedVersion: z.number().int().positive(),
  reason: z.string().trim().max(300).optional(),
});

// ---- Employee Advances ----

export const listAdvancesQuerySchema = z.object({
  status: z.enum(hrAdvanceStatusValues).optional(),
  employeeId: z.string().uuid().optional(),
  search: z.string().trim().max(80).optional(),
});

export const createAdvanceSchema = z
  .object({
    employeeId: z.string().uuid(),
    principalAmount: moneySchema({ allowZero: false, label: 'Principal amount' }),
    monthlyEmiAmount: moneySchema({ allowZero: false, label: 'Monthly EMI amount' }),
    recoveryStartMonth: z.string().regex(YEAR_MONTH_REGEX, 'Recovery start month must be YYYY-MM.'),
    reason: z.string().trim().min(5, 'Advance reason must be at least 5 characters.').max(1000),
  })
  .refine(
    (v) => new Decimal(v.monthlyEmiAmount).lte(v.principalAmount),
    {
      message: 'Monthly EMI cannot exceed principal advance amount.',
      path: ['monthlyEmiAmount'],
    },
  );

export const decideAdvanceSchema = z
  .object({
    decision: z.enum(['approved', 'rejected']),
    disbursedAt: z.string().regex(ISO_DATE_REGEX).optional(),
    decisionReason: z.string().trim().max(500).optional(),
    expectedVersion: z.number().int().positive(),
  })
  .refine(
    (v) => v.decision !== 'rejected' || (v.decisionReason && v.decisionReason.trim().length >= 3),
    { message: 'Rejection reason must be at least 3 characters.', path: ['decisionReason'] },
  );

export const cancelAdvanceSchema = z.object({
  reason: z.string().trim().max(500).optional(),
  expectedVersion: z.number().int().positive(),
});

export const repayAdvanceSchema = z.object({
  amount: moneySchema({ allowZero: false, label: 'Repayment amount' }),
  reason: z.string().trim().min(3, 'Repayment reason must be at least 3 characters.').max(500),
  expectedVersion: z.number().int().positive(),
});

export const waiveAdvanceSchema = z.object({
  amount: moneySchema({ allowZero: false, label: 'Waiver amount' }).optional(),
  reason: z.string().trim().min(5, 'Waiver reason must be at least 5 characters.').max(500),
  expectedVersion: z.number().int().positive(),
});

// ---- Payroll Runs ----

export const listPayrollRunsQuerySchema = z.object({
  year: z.coerce.number().int().min(2020).max(2100).optional(),
  status: z.enum(hrPayrollRunStatusValues).optional(),
});

export const generatePayrollRunSchema = z.object({
  year: z.number().int().min(2020).max(2100),
  month: z.number().int().min(1).max(12),
  runType: z.enum(hrPayrollRunTypeValues).default('regular'),
});

export const recalculatePayrollRunSchema = z.object({
  expectedVersion: z.number().int().positive().optional(),
});

export const updatePayrollLineSchema = z
  .object({
    tdsAmount: moneySchema({ allowZero: true, label: 'TDS amount' }).optional(),
    payoutMode: z.enum(hrPayrollLinePayoutModeValues).optional(),
    holdReason: z.string().trim().max(500).nullish(),
    advanceSkipReasons: z.record(z.string().uuid(), z.string().trim().max(300)).optional(),
    expectedVersion: z.number().int().positive(),
  })
  .refine(
    (v) => v.payoutMode !== 'hold' || (v.holdReason && v.holdReason.trim().length >= 3),
    { message: 'Hold reason must be at least 3 characters when payout mode is hold.', path: ['holdReason'] },
  );

export const createPayrollAdjustmentSchema = z.object({
  adjustmentType: z.enum(hrPayrollAdjustmentTypeValues),
  direction: z.enum(hrPayrollAdjustmentDirectionValues),
  isEsicTaxable: z.boolean().default(true),
  amount: moneySchema({ allowZero: false, label: 'Adjustment amount' }),
  description: z.string().trim().min(1, 'Description is required.').max(200),
});

export const submitPayrollRunSchema = z.object({
  expectedVersion: z.number().int().positive(),
});

export const decidePayrollRunSchema = z
  .object({
    decision: z.enum(['approved', 'rejected']),
    reason: z.string().trim().max(1000).optional(),
    expectedVersion: z.number().int().positive(),
  })
  .refine(
    (v) => v.decision !== 'rejected' || (v.reason && v.reason.trim().length >= 3),
    { message: 'Rejection reason must be at least 3 characters.', path: ['reason'] },
  );

export const cancelPayrollRunSchema = z.object({
  reason: z.string().trim().min(5, 'Cancel reason must be at least 5 characters.').max(1000),
  expectedVersion: z.number().int().positive(),
});

export const markPayrollPaidSchema = z.object({
  paymentDate: z.string().regex(ISO_DATE_REGEX, 'Payment date must be YYYY-MM-DD.'),
  paymentReference: z.string().trim().min(2).max(120).optional(),
  expectedVersion: z.number().int().positive(),
});

export const neftExportQuerySchema = z.object({
  format: z.enum(['xlsx', 'csv']).default('xlsx'),
});

export const tallyPayrollExportBodySchema = z.object({
  format: z.enum(['tally_xml', 'xlsx', 'csv']).default('tally_xml'),
});

export const myPayslipsQuerySchema = z.object({
  year: z.coerce.number().int().min(2020).max(2100).optional(),
});

export type UpdateStatutoryConfigInput = z.infer<typeof updateStatutoryConfigSchema>;
export type UpdatePtSlabsInput = z.infer<typeof updatePtSlabsSchema>;
export type ListSalaryStructuresQueryInput = z.infer<typeof listSalaryStructuresQuerySchema>;
export type CreateSalaryStructureInput = z.infer<typeof createSalaryStructureSchema>;
export type UpdateSalaryStructureInput = z.infer<typeof updateSalaryStructureSchema>;
export type DeactivateSalaryStructureInput = z.infer<typeof deactivateSalaryStructureSchema>;
export type ListAdvancesQueryInput = z.infer<typeof listAdvancesQuerySchema>;
export type CreateAdvanceInput = z.infer<typeof createAdvanceSchema>;
export type DecideAdvanceInput = z.infer<typeof decideAdvanceSchema>;
export type CancelAdvanceInput = z.infer<typeof cancelAdvanceSchema>;
export type RepayAdvanceInput = z.infer<typeof repayAdvanceSchema>;
export type WaiveAdvanceInput = z.infer<typeof waiveAdvanceSchema>;
export type ListPayrollRunsQueryInput = z.infer<typeof listPayrollRunsQuerySchema>;
export type GeneratePayrollRunInput = z.infer<typeof generatePayrollRunSchema>;
export type UpdatePayrollLineInput = z.infer<typeof updatePayrollLineSchema>;
export type CreatePayrollAdjustmentInput = z.infer<typeof createPayrollAdjustmentSchema>;
export type DecidePayrollRunInput = z.infer<typeof decidePayrollRunSchema>;
export type CancelPayrollRunInput = z.infer<typeof cancelPayrollRunSchema>;
export type MarkPayrollPaidInput = z.infer<typeof markPayrollPaidSchema>;
