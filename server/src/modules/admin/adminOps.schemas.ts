import { z } from 'zod';
import { companyQuotationSettingsSchema } from '../../core/documents/quotationSettings.js';

const optionalTrimmed = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => (v && v.length > 0 ? v : null));

const optionalUpperTrimmed = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => (v && v.length > 0 ? v.toUpperCase() : null));

export const deactivateUserInputSchema = z.object({
  rowVersion: z.number().int().positive(),
  reason: z.string().trim().min(3).max(500),
  reassignToUserId: z.uuid().optional(),
  forceUnassign: z.boolean().default(false),
});

export const branchListQuerySchema = z.object({
  includeInactive: z
    .union([z.boolean(), z.enum(['true', 'false'])])
    .optional()
    .transform((v) => v === true || v === 'true'),
});

export const createBranchInputSchema = z.object({
  code: z
    .string()
    .trim()
    .min(2)
    .max(30)
    .transform((v) => v.toUpperCase()),
  name: z.string().trim().min(2).max(120),
});

export const updateBranchInputSchema = z.object({
  expectedVersion: z.number().int().positive(),
  code: z
    .string()
    .trim()
    .min(2)
    .max(30)
    .transform((v) => v.toUpperCase())
    .optional(),
  name: z.string().trim().min(2).max(120).optional(),
  isActive: z.boolean().optional(),
});

export const branchParamsSchema = z.object({
  id: z.uuid(),
});

export const auditLogsQuerySchema = z.object({
  actorUserId: z.uuid().optional(),
  targetType: optionalTrimmed(80),
  action: optionalTrimmed(120),
  administratorOverrideOnly: z
    .union([z.boolean(), z.enum(['true', 'false'])])
    .optional()
    .transform((v) => v === true || v === 'true'),
  fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  search: optionalTrimmed(120),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export const overrideReportQuerySchema = z.object({
  month: z.string().trim().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'month must be in YYYY-MM format.').optional(),
  format: z.enum(['json', 'csv', 'xlsx']).default('json'),
});

export const outboxJobsQuerySchema = z.object({
  status: z
    .enum(['all', 'pending', 'processing', 'completed', 'failed', 'cancelled', 'queued', 'running'])
    .default('all')
    .transform((s) => (s === 'queued' ? 'pending' : s === 'running' ? 'processing' : s)),
  type: optionalTrimmed(80),
  search: optionalTrimmed(120),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export const outboxJobParamsSchema = z.object({
  jobId: z.uuid(),
});

export const companyBankDetailsSchema = z
  .object({
    bankName: z.string().trim().max(160).optional(),
    accountName: z.string().trim().max(160).optional(),
    accountNumber: z.string().trim().max(60).optional(),
    ifscCode: z
      .string()
      .trim()
      .max(20)
      .transform((v) => v.toUpperCase())
      .optional(),
    branchName: z.string().trim().max(160).optional(),
    upiId: z.string().trim().max(120).optional(),
  })
  .default({});

export const updateCompanySettingsInputSchema = z.object({
  expectedVersion: z.number().int().positive(),
  legalName: optionalTrimmed(200),
  tradeName: optionalTrimmed(160),
  tagline: optionalTrimmed(240),
  addressLine: optionalTrimmed(500),
  gstin: optionalUpperTrimmed(15).refine(
    (v) => !v || /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(v),
    'Enter a valid 15-character GSTIN.',
  ),
  pan: optionalUpperTrimmed(10).refine(
    (v) => !v || /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(v),
    'Enter a valid 10-character PAN.',
  ),
  contactPhone: optionalTrimmed(40),
  contactEmail: z
    .union([z.email().max(254), z.literal('')])
    .optional()
    .nullable()
    .transform((v) => (v && v.length > 0 ? v : null)),
  bankAccountDetailsJson: companyBankDetailsSchema,
  isProductionCommercialEnabled: z.boolean(),
  documentNumberPrefix: z
    .string()
    .trim()
    .min(1)
    .max(12)
    .transform((v) => v.toUpperCase()),
  defaultSupervisorUserId: z.uuid().nullable().optional(),
  adminOverrideDualApprovalThreshold: z
    .union([
      z.literal('').transform(() => null),
      z
        .string()
        .trim()
        .regex(/^\d+(\.\d{1,2})?$/, 'Enter a valid non-negative INR threshold with up to 2 decimal places.'),
      z.number().nonnegative(),
    ])
    .nullable()
    .optional()
    .transform((v) => {
      if (v === undefined) return undefined;
      if (v === null) return null;
      return typeof v === 'number' ? v.toFixed(2) : v;
    }),
});

function isValidIsoCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  if (!y || !m || !d) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

const isoHolidayDateSchema = z
  .string()
  .trim()
  .refine(isValidIsoCalendarDate, 'Enter a valid calendar date in YYYY-MM-DD format.');

export const holidayTypeSchema = z.enum(['national', 'regional', 'company']);

export const holidayParamsSchema = z.object({
  id: z.uuid(),
});

export const holidayListQuerySchema = z.object({
  year: z.coerce.number().int().min(2000).max(2100).optional(),
  includeInactive: z
    .union([z.boolean(), z.enum(['true', 'false'])])
    .optional()
    .transform((v) => v === true || v === 'true'),
});

export const createHolidayInputSchema = z.object({
  holidayDate: isoHolidayDateSchema,
  name: z.string().trim().min(2, 'Enter a holiday name (at least 2 characters).').max(120),
  holidayType: holidayTypeSchema.default('company'),
  notes: optionalTrimmed(500),
});

export const updateHolidayInputSchema = z.object({
  expectedVersion: z.number().int().positive(),
  holidayDate: isoHolidayDateSchema.optional(),
  name: z.string().trim().min(2, 'Enter a holiday name (at least 2 characters).').max(120).optional(),
  holidayType: holidayTypeSchema.optional(),
  notes: z
    .string()
    .trim()
    .max(500)
    .nullable()
    .optional()
    .transform((v) => (v === undefined ? undefined : v && v.length > 0 ? v : null)),
  isActive: z.boolean().optional(),
});

export const seedDefaultHolidaysInputSchema = z.object({
  year: z.union([z.literal(2026), z.literal(2027)]),
});

export const brandingSlotParamsSchema = z.object({
  slot: z.enum([
    'full_letterhead',
    'full_footer',
    'brochure_page',
    'logo',
    'signature',
    'stamp',
  ]),
});

export const updateDocumentBrandingInputSchema = companyQuotationSettingsSchema.safeExtend({
  expectedVersion: z.number().int().positive().optional(),
});
