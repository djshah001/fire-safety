import { z } from 'zod';
import { hrLeaveRequestStatusValues, hrLeaveSessionValues } from '../../infrastructure/database/schema/hr.js';

const HALF_DAY_STEP_ERROR = 'Must be a multiple of 0.5 days.';

function isHalfDayStep(value: number): boolean {
  if (!Number.isFinite(value)) return false;
  const scaled = Math.round(value * 10);
  return Math.abs(value * 10 - scaled) < 1e-6 && scaled % 5 === 0;
}

const nonNegativeHalfDayNumber = z
  .union([z.number(), z.string()])
  .transform((v) => Number(v))
  .refine((v) => Number.isFinite(v) && v >= 0 && v <= 365, 'Must be between 0 and 365.')
  .refine(isHalfDayStep, HALF_DAY_STEP_ERROR)
  .transform((v) => v.toFixed(1));

const signedHalfDayDeltaNumber = z
  .union([z.number(), z.string()])
  .transform((v) => Number(v))
  .refine((v) => Number.isFinite(v) && v !== 0 && v >= -365 && v <= 365, 'Days delta must be non-zero within ±365.')
  .refine(isHalfDayStep, HALF_DAY_STEP_ERROR)
  .transform((v) => v.toFixed(1));

const positiveThresholdHalfDay = z
  .union([z.number(), z.string(), z.null()])
  .optional()
  .transform((v) => {
    if (v === undefined) return undefined;
    if (v === null || v === '') return null;
    return Number(v);
  })
  .refine(
    (v) => v === undefined || v === null || (Number.isFinite(v) && v >= 0.5 && v <= 365),
    'Document threshold must be at least 0.5 days.',
  )
  .refine((v) => v === undefined || v === null || isHalfDayStep(v), HALF_DAY_STEP_ERROR)
  .transform((v) => (v === undefined ? undefined : v === null ? null : v.toFixed(1)));

export const leaveTypeIdParamsSchema = z.object({
  id: z.string().uuid(),
});

export const leaveBalanceIdParamsSchema = z.object({
  balanceId: z.string().uuid(),
});

export const leaveRequestIdParamsSchema = z.object({
  id: z.string().uuid(),
});

export const listLeaveTypesQuerySchema = z.object({
  includeInactive: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
});

export const createLeaveTypeSchema = z.object({
  code: z
    .string()
    .trim()
    .min(2)
    .max(30)
    .regex(/^[A-Z0-9_-]+$/i, 'Code may contain letters, digits, underscores, and hyphens.')
    .transform((v) => v.toUpperCase()),
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(500).nullish(),
  isPaid: z.boolean().default(true),
  annualQuotaDays: nonNegativeHalfDayNumber.default('0.0'),
  allowHalfDay: z.boolean().default(true),
  allowNegativeBalance: z.boolean().default(false),
  includeSandwichedOffDays: z.boolean().default(false),
  maxCarryForwardDays: nonNegativeHalfDayNumber.default('0.0'),
  maxConsecutiveDays: z
    .union([z.number().int().min(1).max(365), z.null()])
    .optional(),
  requiresDocumentAfterDays: positiveThresholdHalfDay,
});

export const updateLeaveTypeSchema = z.object({
  code: z
    .string()
    .trim()
    .min(2)
    .max(30)
    .regex(/^[A-Z0-9_-]+$/i)
    .transform((v) => v.toUpperCase())
    .optional(),
  name: z.string().trim().min(2).max(120).optional(),
  description: z.string().trim().max(500).nullish(),
  isPaid: z.boolean().optional(),
  annualQuotaDays: nonNegativeHalfDayNumber.optional(),
  allowHalfDay: z.boolean().optional(),
  allowNegativeBalance: z.boolean().optional(),
  includeSandwichedOffDays: z.boolean().optional(),
  maxCarryForwardDays: nonNegativeHalfDayNumber.optional(),
  maxConsecutiveDays: z.union([z.number().int().min(1).max(365), z.null()]).optional(),
  requiresDocumentAfterDays: positiveThresholdHalfDay,
  expectedVersion: z.number().int().positive(),
});

export const toggleLeaveTypeActiveSchema = z.object({
  expectedVersion: z.number().int().positive(),
});

export const myBalancesQuerySchema = z.object({
  year: z.coerce.number().int().min(2020).max(2100).optional(),
});

export const listBalancesQuerySchema = z.object({
  year: z.coerce.number().int().min(2020).max(2100),
  employeeId: z.string().uuid().optional(),
  departmentId: z.string().uuid().optional(),
  branchId: z.string().uuid().optional(),
  search: z.string().trim().max(80).optional(),
  scope: z.enum(['all', 'team']).optional(),
});

export const initializeYearSchema = z.object({
  leaveYear: z.number().int().min(2020).max(2100),
  proRataForMidYearJoiners: z.boolean().default(true),
});

export const carryForwardSchema = z
  .object({
    fromYear: z.number().int().min(2020).max(2099),
    toYear: z.number().int().min(2021).max(2100),
  })
  .refine((v) => v.toYear === v.fromYear + 1, {
    message: 'toYear must equal fromYear + 1.',
    path: ['toYear'],
  });

export const adjustBalanceSchema = z.object({
  employeeId: z.string().uuid(),
  leaveTypeId: z.string().uuid(),
  leaveYear: z.number().int().min(2020).max(2100),
  daysDelta: signedHalfDayDeltaNumber,
  reason: z.string().trim().min(3, 'Adjustment reason must be at least 3 characters.').max(500),
});

export const leavePreviewSchema = z.object({
  employeeId: z.string().uuid().optional(),
  leaveTypeId: z.string().uuid(),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  startSession: z.enum(hrLeaveSessionValues).default('full'),
  endSession: z.enum(hrLeaveSessionValues).default('full'),
});

export const createLeaveRequestSchema = z.object({
  employeeId: z.string().uuid().optional(),
  leaveTypeId: z.string().uuid(),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  startSession: z.enum(hrLeaveSessionValues).default('full'),
  endSession: z.enum(hrLeaveSessionValues).default('full'),
  reason: z.string().trim().min(5, 'Reason must be at least 5 characters.').max(1000),
  coveringUserId: z.string().uuid().nullish(),
});

export const listLeaveRequestsQuerySchema = z.object({
  status: z.enum([...hrLeaveRequestStatusValues, 'all']).default('pending'),
  scope: z.enum(['me', 'team', 'all']).default('me'),
  year: z.coerce.number().int().min(2020).max(2100).optional(),
  employeeId: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().min(0).default(0),
});

export const leaveCalendarQuerySchema = z.object({
  year: z.coerce.number().int().min(2020).max(2100),
  month: z.coerce.number().int().min(1).max(12),
  branchId: z.string().uuid().optional(),
  departmentId: z.string().uuid().optional(),
  scope: z.enum(['team', 'all']).optional(),
});

export const leaveHandoverPayloadSchema = z.object({
  coveringEmployeeId: z.string().uuid(),
  leaveReason: z.string().trim().min(3).max(500),
  reassignLeads: z.boolean().default(true),
  reassignReminders: z.boolean().default(true),
  reassignDesignHeadJobs: z.boolean().default(true),
  reassignDesignEngineerJobs: z.boolean().default(true),
  reassignBoqReviews: z.boolean().default(true),
  reassignAmc: z.boolean().default(true),
  leadIds: z.array(z.string().uuid()).optional(),
  reminderIds: z.array(z.string().uuid()).optional(),
  designHeadJobIds: z.array(z.string().uuid()).optional(),
  designEngineerJobIds: z.array(z.string().uuid()).optional(),
  boqReviewIds: z.array(z.string().uuid()).optional(),
});

export const decideLeaveRequestSchema = z
  .object({
    decision: z.enum(['approved', 'rejected']),
    reason: z.string().trim().max(500).optional(),
    coveringUserId: z.string().uuid().nullish(),
    handover: leaveHandoverPayloadSchema.optional(),
    expectedVersion: z.number().int().positive(),
  })
  .superRefine((vals, ctx) => {
    if (vals.decision === 'rejected' && (!vals.reason || vals.reason.trim().length < 3)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['reason'],
        message: 'Rejection reason must be at least 3 characters.',
      });
    }
  });

export const cancelLeaveRequestSchema = z.object({
  expectedVersion: z.number().int().positive(),
});

export const revokeLeaveRequestSchema = z.object({
  revokeReason: z.string().trim().min(5, 'Revoke reason must be at least 5 characters.').max(500),
  expectedVersion: z.number().int().positive(),
});
