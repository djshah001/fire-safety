import { z } from 'zod';
import {
  hrAttendanceDirectionValues,
  hrDailyAttendanceStatusValues,
} from '../../infrastructure/database/schema/hr.js';
import { getIstCalendarParts } from './attendance.calculator.js';

const isoDateRegex = /^\d{4}-\d{2}-\d{2}$/;

const optionalUuidSchema = z.preprocess((val) => {
  if (val === undefined || val === null) return undefined;
  if (typeof val === 'string') {
    const trimmed = val.trim();
    return trimmed === '' ? undefined : trimmed;
  }
  return val;
}, z.string().uuid().optional());

function optionalNumericRange(min: number, max: number, integerOnly = false) {
  return z.preprocess(
    (val) => {
      if (val === undefined || val === null) return undefined;
      if (typeof val === 'string') {
        const trimmed = val.trim();
        if (trimmed === '') return undefined;
        const n = Number(trimmed);
        return Number.isFinite(n) ? n : val;
      }
      return val;
    },
    (integerOnly
      ? z.number().int().min(min).max(max)
      : z.number().min(min).max(max)
    ).optional(),
  );
}

const optionalTrimmedString = (maxLength: number) =>
  z.preprocess((val) => {
    if (val === undefined || val === null) return undefined;
    if (typeof val === 'string') {
      const trimmed = val.trim();
      return trimmed === '' ? undefined : trimmed;
    }
    return val;
  }, z.string().max(maxLength).optional());

export const yearMonthQuerySchema = z.object({
  year: z.preprocess(
    (v) => (v === undefined || v === '' ? getIstCalendarParts(new Date()).year : Number(v)),
    z.number().int().min(2020).max(2100),
  ),
  month: z.preprocess(
    (v) => (v === undefined || v === '' ? getIstCalendarParts(new Date()).month : Number(v)),
    z.number().int().min(1).max(12),
  ),
});

export const yearQuerySchema = z.object({
  year: z.preprocess(
    (v) => (v === undefined || v === '' ? getIstCalendarParts(new Date()).year : Number(v)),
    z.number().int().min(2020).max(2100),
  ),
});

export const musterQuerySchema = yearMonthQuerySchema.extend({
  branchId: optionalUuidSchema,
  departmentId: optionalUuidSchema,
  search: optionalTrimmedString(100),
  scope: z.enum(['all', 'team']).optional().default('all'),
});

export const attendanceDayParamsSchema = z.object({
  employeeId: z.string().uuid(),
  date: z.string().regex(isoDateRegex, 'Date must be YYYY-MM-DD.'),
});

export const attendancePunchParamsSchema = z.object({
  punchId: z.string().uuid(),
});

export const fieldPunchBodySchema = z
  .object({
    direction: z.preprocess(
      (v) => (v === undefined || v === null || v === '' ? 'auto' : String(v).trim()),
      z.enum(hrAttendanceDirectionValues),
    ),
    projectId: optionalUuidSchema,
    amcVisitId: optionalUuidSchema,
    latitude: optionalNumericRange(-90, 90, false),
    longitude: optionalNumericRange(-180, 180, false),
    locationAccuracyMeters: optionalNumericRange(0, 1_000_000, true),
    notes: optionalTrimmedString(1000),
  })
  .superRefine((val, ctx) => {
    if (val.projectId && val.amcVisitId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['projectId'],
        message: 'Select either a Project or an AMC Visit, not both.',
      });
    }
    if ((val.latitude !== undefined) !== (val.longitude !== undefined)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['latitude'],
        message: 'Latitude and longitude must both be provided together.',
      });
    }
  });

export const manualPunchBodySchema = z.object({
  employeeId: z.string().uuid(),
  punchedAt: z
    .string()
    .trim()
    .refine((v) => !Number.isNaN(new Date(v).getTime()), 'Invalid punchedAt timestamp.'),
  direction: z.enum(hrAttendanceDirectionValues).default('auto'),
  deviceLabel: optionalTrimmedString(80),
  notes: optionalTrimmedString(1000),
});

export const dayOverrideBodySchema = z.object({
  status: z.enum(hrDailyAttendanceStatusValues),
  overrideReason: z
    .string()
    .trim()
    .min(3, 'Override reason must be at least 3 characters.')
    .max(1000),
  expectedVersion: z.number().int().min(1),
});

export const recalculateMonthBodySchema = z.object({
  year: z.number().int().min(2020).max(2100),
  month: z.number().int().min(1).max(12),
  employeeId: optionalUuidSchema,
  forceOverwriteManual: z.boolean().optional().default(false),
});

export const lockMonthBodySchema = z.object({
  year: z.number().int().min(2020).max(2100),
  month: z.number().int().min(1).max(12),
});

export const unlockMonthBodySchema = z.object({
  year: z.number().int().min(2020).max(2100),
  month: z.number().int().min(1).max(12),
  reason: z
    .string()
    .trim()
    .min(5, 'Unlock reason must be at least 5 characters.')
    .max(1000),
});

export const regularizationIdParamsSchema = z.object({
  id: z.string().uuid(),
});

export const regularizationListQuerySchema = z.object({
  status: z.enum(['pending', 'approved', 'rejected', 'cancelled', 'all']).optional().default('pending'),
  scope: z.enum(['me', 'team', 'all']).optional().default('me'),
  year: z.preprocess(
    (v) => (v === undefined || v === '' ? undefined : Number(v)),
    z.number().int().min(2020).max(2100).optional(),
  ),
  month: z.preprocess(
    (v) => (v === undefined || v === '' ? undefined : Number(v)),
    z.number().int().min(1).max(12).optional(),
  ),
  employeeId: optionalUuidSchema,
  limit: z.preprocess(
    (v) => (v === undefined || v === '' ? 50 : Number(v)),
    z.number().int().min(1).max(200),
  ),
  offset: z.preprocess(
    (v) => (v === undefined || v === '' ? 0 : Number(v)),
    z.number().int().min(0),
  ),
});

export const createRegularizationBodySchema = z
  .object({
    employeeId: optionalUuidSchema,
    attendanceDate: z.string().regex(isoDateRegex, 'attendanceDate must be YYYY-MM-DD.'),
    requestType: z.enum(['missed_punch', 'on_duty', 'status_correction']),
    requestedInAt: z.preprocess(
      (v) => (v === undefined || v === null || v === '' ? undefined : String(v).trim()),
      z
        .string()
        .refine((v) => !Number.isNaN(new Date(v).getTime()), 'Invalid requestedInAt timestamp.')
        .optional(),
    ),
    requestedOutAt: z.preprocess(
      (v) => (v === undefined || v === null || v === '' ? undefined : String(v).trim()),
      z
        .string()
        .refine((v) => !Number.isNaN(new Date(v).getTime()), 'Invalid requestedOutAt timestamp.')
        .optional(),
    ),
    requestedStatus: z.enum(['present', 'half_day', 'on_duty']).optional(),
    reason: z
      .string()
      .trim()
      .min(5, 'Reason must be at least 5 characters.')
      .max(1000),
  })
  .superRefine((val, ctx) => {
    if (val.requestType === 'missed_punch') {
      if (!val.requestedInAt || !val.requestedOutAt) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['requestedInAt'],
          message: 'Both requestedInAt and requestedOutAt are required for missed_punch regularizations.',
        });
      } else if (new Date(val.requestedOutAt).getTime() <= new Date(val.requestedInAt).getTime()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['requestedOutAt'],
          message: 'requestedOutAt must be after requestedInAt.',
        });
      }
    } else if (!val.requestedStatus) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['requestedStatus'],
        message: 'requestedStatus is required for on_duty and status_correction requests.',
      });
    }
  });

export const decideRegularizationBodySchema = z
  .object({
    decision: z.enum(['approve', 'reject']),
    decisionReason: optionalTrimmedString(1000),
    expectedVersion: z.number().int().min(1),
  })
  .superRefine((val, ctx) => {
    if (val.decision === 'reject' && (!val.decisionReason || val.decisionReason.length < 3)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['decisionReason'],
        message: 'Provide a rejection reason (at least 3 characters).',
      });
    }
  });

export const cancelRegularizationBodySchema = z.object({
  expectedVersion: z.number().int().min(1),
});

export type FieldPunchInput = z.infer<typeof fieldPunchBodySchema>;
export type ManualPunchInput = z.infer<typeof manualPunchBodySchema>;
export type DayOverrideInput = z.infer<typeof dayOverrideBodySchema>;
export type RecalculateMonthInput = z.infer<typeof recalculateMonthBodySchema>;
export type MusterQueryInput = z.infer<typeof musterQuerySchema>;
export type RegularizationListQueryInput = z.infer<typeof regularizationListQuerySchema>;
export type CreateRegularizationInput = z.infer<typeof createRegularizationBodySchema>;
export type DecideRegularizationInput = z.infer<typeof decideRegularizationBodySchema>;
