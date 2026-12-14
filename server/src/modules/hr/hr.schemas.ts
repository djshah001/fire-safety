import { z } from 'zod';
import {
  hrBankVerificationStatusValues,
  hrDocumentTypeValues,
  hrEmploymentStatusValues,
  hrEmploymentTypeValues,
  hrGenderValues,
} from '../../infrastructure/database/schema/hr.js';

export const CODE_REGEX = /^[A-Za-z0-9_-]+$/;
export const TIME_HH_MM_REGEX = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
export const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
export const PAN_REGEX = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
export const AADHAAR_LAST4_REGEX = /^[0-9]{4}$/;
export const IFSC_REGEX = /^[A-Z]{4}0[A-Z0-9]{6}$/;

export function isValidIsoDate(value: string): boolean {
  if (!ISO_DATE_REGEX.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  if (!y || !m || !d) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

const isoDateField = z
  .string()
  .trim()
  .refine(isValidIsoDate, 'Use a valid calendar date in YYYY-MM-DD format.');

const nullableIsoDateField = z
  .union([isoDateField, z.literal(''), z.null()])
  .optional()
  .transform((val) => {
    if (val === undefined) return undefined;
    if (val === null || val === '') return null;
    return val;
  });

const nullableTrimmedText = (max: number) =>
  z
    .union([z.string().trim().max(max), z.null()])
    .optional()
    .transform((val) => {
      if (val === undefined) return undefined;
      if (val === null) return null;
      const trimmed = val.trim();
      return trimmed.length > 0 ? trimmed : null;
    });

const nullableEmailField = z
  .union([z.string().trim().max(180), z.null()])
  .optional()
  .transform((val) => {
    if (val === undefined) return undefined;
    if (val === null) return null;
    const trimmed = val.trim().toLowerCase();
    return trimmed.length > 0 ? trimmed : null;
  })
  .refine((val) => val === undefined || val === null || z.email().safeParse(val).success, {
    message: 'Provide a valid email address.',
  });

const nullableUuidField = z
  .union([z.string().uuid(), z.literal(''), z.null()])
  .optional()
  .transform((val) => {
    if (val === undefined) return undefined;
    if (val === null || val === '') return null;
    return val;
  });

export const hrEntityIdParamsSchema = z.object({
  id: z.string().uuid('Invalid identifier.'),
});

export const hrDocumentParamsSchema = z.object({
  id: z.string().uuid('Invalid employee identifier.'),
  documentId: z.string().uuid('Invalid document identifier.'),
});

export const hrMasterListQuerySchema = z.object({
  includeInactive: z
    .union([z.boolean(), z.literal('true'), z.literal('false')])
    .optional()
    .transform((val) => val === true || val === 'true'),
  search: z.string().trim().max(100).optional(),
});

export const hrDepartmentCreateSchema = z.object({
  code: z
    .string()
    .trim()
    .min(1, 'Department code is required.')
    .max(30)
    .regex(CODE_REGEX, 'Code may only contain letters, numbers, hyphens, and underscores.')
    .transform((v) => v.toUpperCase()),
  name: z.string().trim().min(2, 'Department name is required (2–120 chars).').max(120),
  description: nullableTrimmedText(1000),
});

export const hrDepartmentUpdateSchema = hrDepartmentCreateSchema.partial().extend({
  expectedVersion: z.number().int().positive(),
});

export const hrDesignationCreateSchema = z.object({
  code: z
    .string()
    .trim()
    .min(1, 'Designation code is required.')
    .max(30)
    .regex(CODE_REGEX, 'Code may only contain letters, numbers, hyphens, and underscores.')
    .transform((v) => v.toUpperCase()),
  name: z.string().trim().min(2, 'Designation name is required (2–120 chars).').max(120),
  departmentId: nullableUuidField,
});

export const hrDesignationUpdateSchema = hrDesignationCreateSchema.partial().extend({
  expectedVersion: z.number().int().positive(),
});

const hrShiftBaseObject = z.object({
  code: z
    .string()
    .trim()
    .min(1, 'Shift code is required.')
    .max(30)
    .regex(CODE_REGEX, 'Code may only contain letters, numbers, hyphens, and underscores.')
    .transform((v) => v.toUpperCase()),
  name: z.string().trim().min(2, 'Shift name is required (2–120 chars).').max(120),
  startTime: z
    .string()
    .trim()
    .regex(TIME_HH_MM_REGEX, 'Start time must use 24-hour HH:MM format.'),
  endTime: z
    .string()
    .trim()
    .regex(TIME_HH_MM_REGEX, 'End time must use 24-hour HH:MM format.'),
  isOvernight: z.boolean().default(false),
  breakMinutes: z.number().int().min(0).max(480).default(60),
  graceMinutes: z.number().int().min(0).max(240).default(15),
  lateMarksPerHalfDay: z.number().int().min(0).max(31).default(3),
  minHalfDayMinutes: z.number().int().min(1).max(1440).default(240),
  minFullDayMinutes: z.number().int().min(1).max(1440).default(480),
  overtimeEligible: z.boolean().default(false),
  overtimeThresholdMinutes: z.number().int().min(1).max(1440).default(540),
  isDefault: z.boolean().default(false),
});

export const hrShiftCreateSchema = hrShiftBaseObject.superRefine((val, ctx) => {
  if (!val.isOvernight && val.endTime <= val.startTime) {
    ctx.addIssue({
      code: 'custom',
      path: ['endTime'],
      message: 'End time must be after start time for same-day shifts.',
    });
  }
  if (val.minFullDayMinutes < val.minHalfDayMinutes) {
    ctx.addIssue({
      code: 'custom',
      path: ['minFullDayMinutes'],
      message: 'Minimum full-day minutes must be >= minimum half-day minutes.',
    });
  }
  if (val.overtimeThresholdMinutes < val.minFullDayMinutes) {
    ctx.addIssue({
      code: 'custom',
      path: ['overtimeThresholdMinutes'],
      message: 'Overtime threshold minutes must be >= minimum full-day minutes.',
    });
  }
});

export const hrShiftUpdateSchema = hrShiftBaseObject.partial().extend({
  expectedVersion: z.number().int().positive(),
});

export const hrToggleActiveSchema = z.object({
  expectedVersion: z.number().int().positive(),
  reason: z.string().trim().max(500).optional(),
});

export const hrEmployeeListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(120).optional(),
  employmentStatus: z.enum(hrEmploymentStatusValues).optional(),
  employmentType: z.enum(hrEmploymentTypeValues).optional(),
  departmentId: z.string().uuid().optional(),
  designationId: z.string().uuid().optional(),
  branchId: z.string().uuid().optional(),
  defaultShiftId: z.string().uuid().optional(),
  hasLoginAccount: z
    .union([z.boolean(), z.literal('true'), z.literal('false')])
    .optional()
    .transform((val) => {
      if (val === undefined) return undefined;
      return val === true || val === 'true';
    }),
  bankVerificationStatus: z.enum(hrBankVerificationStatusValues).optional(),
  sort: z
    .enum(['employeeCode', 'fullName', 'joiningDate', 'employmentStatus', 'updatedAt'])
    .default('fullName'),
  direction: z.enum(['asc', 'desc']).default('asc'),
});

export const hrLinkableUsersQuerySchema = z.object({
  search: z.string().trim().max(120).optional(),
  includeEmployeeId: z.string().uuid().optional(),
});

const rawBankTextField = (max: number) =>
  z.union([z.string().max(max), z.null()]).optional();

export const hrEmployeeCoreFields = {
  employeeCode: z
    .string()
    .trim()
    .min(1, 'Employee code is required.')
    .max(50)
    .regex(CODE_REGEX, 'Employee code may only contain letters, numbers, hyphens, and underscores.')
    .transform((v) => v.toUpperCase()),
  userId: nullableUuidField,
  biometricUserId: nullableTrimmedText(64),
  fullName: z.string().trim().min(2, 'Full name must be 2–160 characters.').max(160),
  workEmail: nullableEmailField,
  personalEmail: nullableEmailField,
  phone: nullableTrimmedText(20),
  alternatePhone: nullableTrimmedText(20),
  emergencyContactName: nullableTrimmedText(120),
  emergencyContactPhone: nullableTrimmedText(20),
  emergencyContactRelation: nullableTrimmedText(60),
  dateOfBirth: nullableIsoDateField,
  gender: z
    .union([z.enum(hrGenderValues), z.literal(''), z.null()])
    .optional()
    .transform((v) => (v === '' ? null : v)),
  currentAddress: nullableTrimmedText(2000),
  permanentAddress: nullableTrimmedText(2000),
  branchId: nullableUuidField,
  departmentId: nullableUuidField,
  designationId: nullableUuidField,
  reportingManagerEmployeeId: nullableUuidField,
  defaultShiftId: nullableUuidField,
  employmentType: z.enum(hrEmploymentTypeValues).default('permanent'),
  employmentStatus: z.enum(hrEmploymentStatusValues).default('active'),
  joiningDate: isoDateField,
  probationEndDate: nullableIsoDateField,
  confirmationDate: nullableIsoDateField,
  resignationDate: nullableIsoDateField,
  exitDate: nullableIsoDateField,
  pan: z
    .union([z.string().trim().max(10), z.null()])
    .optional()
    .transform((val) => {
      if (val === undefined) return undefined;
      if (val === null) return null;
      const up = val.trim().toUpperCase();
      return up.length > 0 ? up : null;
    })
    .refine((val) => val === undefined || val === null || PAN_REGEX.test(val), {
      message: 'PAN must match format AAAAA9999A.',
    }),
  aadhaarLast4: z
    .union([z.string().trim().max(20), z.null()])
    .optional()
    .transform((val) => {
      if (val === undefined) return undefined;
      if (val === null) return null;
      const trimmed = val.trim();
      return trimmed.length > 0 ? trimmed : null;
    })
    .superRefine((val, ctx) => {
      if (val === undefined || val === null) return;
      if (/^[0-9]{12}$/.test(val)) {
        ctx.addIssue({
          code: 'custom',
          message: 'Provide only the last 4 digits of Aadhaar (do not enter a full 12-digit Aadhaar number).',
        });
        return;
      }
      if (!AADHAAR_LAST4_REGEX.test(val)) {
        ctx.addIssue({
          code: 'custom',
          message: 'Aadhaar last 4 must be exactly 4 numeric digits.',
        });
      }
    }),
  pfUan: nullableTrimmedText(20),
  esicNumber: nullableTrimmedText(30),
  bankAccountHolderName: rawBankTextField(160),
  bankName: rawBankTextField(120),
  bankBranch: rawBankTextField(120),
  bankAccountNumber: rawBankTextField(40),
  bankIfscCode: rawBankTextField(20),
  upiId: rawBankTextField(100),
  notes: nullableTrimmedText(4000),
};

function validateEmployeeTimeline(
  data: {
    joiningDate?: string;
    employmentStatus?: string;
    confirmationDate?: string | null;
    resignationDate?: string | null;
    exitDate?: string | null;
  },
  ctx: z.RefinementCtx,
) {
  if (data.employmentStatus === 'exited' && !data.exitDate) {
    ctx.addIssue({
      code: 'custom',
      path: ['exitDate'],
      message: 'Exit date is required when employment status is exited.',
    });
  }
  if (data.joiningDate) {
    if (data.confirmationDate && data.confirmationDate < data.joiningDate) {
      ctx.addIssue({
        code: 'custom',
        path: ['confirmationDate'],
        message: 'Confirmation date must be on or after joining date.',
      });
    }
    if (data.resignationDate && data.resignationDate < data.joiningDate) {
      ctx.addIssue({
        code: 'custom',
        path: ['resignationDate'],
        message: 'Resignation date must be on or after joining date.',
      });
    }
    if (data.exitDate && data.exitDate < data.joiningDate) {
      ctx.addIssue({
        code: 'custom',
        path: ['exitDate'],
        message: 'Exit date must be on or after joining date.',
      });
    }
  }
}

export const hrEmployeeCreateSchema = z
  .object(hrEmployeeCoreFields)
  .superRefine(validateEmployeeTimeline);

export const hrEmployeeUpdateSchema = z
  .object({
    expectedVersion: z.number().int().positive(),
    employeeCode: hrEmployeeCoreFields.employeeCode.optional(),
    userId: hrEmployeeCoreFields.userId,
    biometricUserId: hrEmployeeCoreFields.biometricUserId,
    fullName: hrEmployeeCoreFields.fullName.optional(),
    workEmail: hrEmployeeCoreFields.workEmail,
    personalEmail: hrEmployeeCoreFields.personalEmail,
    phone: hrEmployeeCoreFields.phone,
    alternatePhone: hrEmployeeCoreFields.alternatePhone,
    emergencyContactName: hrEmployeeCoreFields.emergencyContactName,
    emergencyContactPhone: hrEmployeeCoreFields.emergencyContactPhone,
    emergencyContactRelation: hrEmployeeCoreFields.emergencyContactRelation,
    dateOfBirth: hrEmployeeCoreFields.dateOfBirth,
    gender: hrEmployeeCoreFields.gender,
    currentAddress: hrEmployeeCoreFields.currentAddress,
    permanentAddress: hrEmployeeCoreFields.permanentAddress,
    branchId: hrEmployeeCoreFields.branchId,
    departmentId: hrEmployeeCoreFields.departmentId,
    designationId: hrEmployeeCoreFields.designationId,
    reportingManagerEmployeeId: hrEmployeeCoreFields.reportingManagerEmployeeId,
    defaultShiftId: hrEmployeeCoreFields.defaultShiftId,
    employmentType: z.enum(hrEmploymentTypeValues).optional(),
    employmentStatus: z.enum(hrEmploymentStatusValues).optional(),
    joiningDate: isoDateField.optional(),
    probationEndDate: hrEmployeeCoreFields.probationEndDate,
    confirmationDate: hrEmployeeCoreFields.confirmationDate,
    resignationDate: hrEmployeeCoreFields.resignationDate,
    exitDate: hrEmployeeCoreFields.exitDate,
    pan: hrEmployeeCoreFields.pan,
    aadhaarLast4: hrEmployeeCoreFields.aadhaarLast4,
    pfUan: hrEmployeeCoreFields.pfUan,
    esicNumber: hrEmployeeCoreFields.esicNumber,
    bankAccountHolderName: hrEmployeeCoreFields.bankAccountHolderName,
    bankName: hrEmployeeCoreFields.bankName,
    bankBranch: hrEmployeeCoreFields.bankBranch,
    bankAccountNumber: hrEmployeeCoreFields.bankAccountNumber,
    bankIfscCode: hrEmployeeCoreFields.bankIfscCode,
    upiId: hrEmployeeCoreFields.upiId,
    notes: hrEmployeeCoreFields.notes,
    acknowledgeOpenAdvances: z.boolean().optional(),
  })
  .superRefine(validateEmployeeTimeline);

export const hrDocumentUploadBodySchema = z.object({
  documentType: z.enum(hrDocumentTypeValues),
  title: z.string().trim().min(2, 'Document title is required (2–160 chars).').max(160),
  issuedDate: nullableIsoDateField,
  expiryDate: nullableIsoDateField,
});

export type HrDepartmentCreateInput = z.infer<typeof hrDepartmentCreateSchema>;
export type HrMasterListQueryInput = z.infer<typeof hrMasterListQuerySchema>;
export type HrDepartmentUpdateInput = z.infer<typeof hrDepartmentUpdateSchema>;
export type HrDesignationCreateInput = z.infer<typeof hrDesignationCreateSchema>;
export type HrDesignationUpdateInput = z.infer<typeof hrDesignationUpdateSchema>;
export type HrShiftCreateInput = z.infer<typeof hrShiftCreateSchema>;
export type HrShiftUpdateInput = z.infer<typeof hrShiftUpdateSchema>;
export type HrToggleActiveInput = z.infer<typeof hrToggleActiveSchema>;
export type HrEmployeeListQuery = z.infer<typeof hrEmployeeListQuerySchema>;
export type HrLinkableUsersQuery = z.infer<typeof hrLinkableUsersQuerySchema>;
export type HrEmployeeCreateInput = z.infer<typeof hrEmployeeCreateSchema>;
export type HrEmployeeUpdateInput = z.infer<typeof hrEmployeeUpdateSchema>;
export type HrDocumentUploadBodyInput = z.infer<typeof hrDocumentUploadBodySchema>;
