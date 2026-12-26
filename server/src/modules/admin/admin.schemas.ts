import { z } from 'zod';
import { passwordSchema } from '../auth/auth.schemas.js';

const uuid = z.uuid();

export const listUsersQuerySchema = z.object({
  status: z.enum(['active', 'disabled']).optional(),
  search: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
  sort: z.enum(['name', 'email', 'status', 'lastLoginAt']).default('name'),
  direction: z.enum(['asc', 'desc']).default('asc'),
});

export const createUserSchema = z.object({
  employeeCode: z.string().trim().min(1).max(40).optional(),
  name: z.string().trim().min(2).max(120),
  email: z.email().max(254).transform((value) => value.trim().toLowerCase()),
  temporaryPassword: passwordSchema,
  roleIds: z.array(uuid).min(1).max(20),
});

export const userIdParamsSchema = z.object({ userId: uuid });
export const employeeLeaveParamsSchema = z.object({ id: uuid });
export const roleIdParamsSchema = z.object({ roleId: uuid });

const permissionCodesSchema = z.array(z.string().trim().min(1).max(100)).max(100)
  .transform((codes) => [...new Set(codes)]);
const optionalDescription = z.string().trim().max(500).optional()
  .transform((value) => value || undefined);

export const listRolesQuerySchema = z.object({
  includeInactive: z.enum(['true', 'false']).optional().transform((value) => value === 'true'),
});

export const createRoleSchema = z.object({
  code: z.string().trim().min(2).max(64).regex(/^[a-z][a-z0-9_]*$/),
  name: z.string().trim().min(2).max(100),
  description: optionalDescription,
  permissionCodes: permissionCodesSchema,
});

export const updateRoleSchema = z.object({
  expectedVersion: z.number().int().positive(),
  name: z.string().trim().min(2).max(100),
  description: optionalDescription,
  permissionCodes: permissionCodesSchema,
  reason: z.string().trim().min(3).max(500),
});

export const updateRolePermissionsSchema = z.object({
  expectedVersion: z.number().int().positive(),
  permissionCodes: permissionCodesSchema,
  reason: z.string().trim().min(3).max(500),
});

export const replaceUserRolesSchema = z.object({
  rowVersion: z.number().int().positive(),
  roleIds: z.array(uuid).min(1).max(20).transform((ids) => [...new Set(ids)]),
  reason: z.string().trim().min(3).max(500),
});

export const deactivateRoleSchema = z.object({
  expectedVersion: z.number().int().positive(),
  reason: z.string().trim().min(3).max(500),
});

export const accessChangeSchema = z.object({
  rowVersion: z.number().int().positive(),
  reason: z.string().trim().min(3).max(500),
});

export const adminPasswordResetSchema = z.object({
  rowVersion: z.number().int().positive(),
  temporaryPassword: passwordSchema,
  reason: z.string().trim().min(3).max(500),
});

const nullableText = (max: number) =>
  z.union([z.string().trim().max(max), z.null(), z.literal('')])
    .optional()
    .transform((value) => {
      if (value === undefined || value === null || value === '') return undefined;
      return value;
    });

export const adminEmployeeDetailsSchema = z.object({
  expectedUserVersion: z.number().int().positive(),
  expectedProfileVersion: z.number().int().positive().optional(),
  name: z.string().trim().min(2).max(120).optional(),
  employeeCode: z.string().trim().min(1).max(50).optional(),
  email: z.string().trim().email().max(254).optional(),
  status: z.enum(['active', 'disabled']).optional(),
  disabledReason: nullableText(500),
  roleIds: z.array(uuid).min(1).max(20).optional(),
  newPassword: z.string().min(8).max(72).optional(),
  mustChangePassword: z.boolean().optional(),
  fullName: z.string().trim().min(2).max(160).optional(),
  workEmail: z.string().trim().email().max(180).optional().or(z.literal('').transform(() => undefined)),
  personalEmail: z.string().trim().email().max(180).optional().or(z.literal('').transform(() => undefined)),
  phone: nullableText(20),
  alternatePhone: nullableText(20),
  dateOfBirth: nullableText(10),
  gender: z.enum(['male', 'female', 'other', 'prefer_not_to_say']).optional().nullable(),
  currentAddress: nullableText(2000),
  permanentAddress: nullableText(2000),
  emergencyContactName: nullableText(120),
  emergencyContactPhone: nullableText(20),
  emergencyContactRelation: nullableText(60),
  departmentId: z.string().uuid().optional().nullable(),
  designationId: z.string().uuid().optional().nullable(),
  reportingManagerEmployeeId: z.string().uuid().optional().nullable(),
  branchId: z.string().uuid().optional().nullable(),
  defaultShiftId: z.string().uuid().optional().nullable(),
  employmentType: z.enum(['permanent', 'contract', 'field_technician', 'intern', 'consultant']).optional(),
  employmentStatus: z.enum(['active', 'probation', 'on_notice', 'exited', 'suspended']).optional(),
  joiningDate: nullableText(10),
  probationEndDate: nullableText(10),
  confirmationDate: nullableText(10),
  resignationDate: nullableText(10),
  exitDate: nullableText(10),
  pan: nullableText(10),
  aadhaarLast4: nullableText(4),
  pfUan: nullableText(20),
  esicNumber: nullableText(30),
  bankName: nullableText(120),
  bankAccountHolderName: nullableText(160),
  bankAccountNumber: nullableText(40),
  bankIfscCode: nullableText(11),
  bankBranch: nullableText(120),
  upiId: nullableText(100),
}).strict();

export const leaveHandoverSchema = z.object({
  rowVersion: z.number().int().positive(),
  leaveStartDate: z.iso.date(),
  leaveEndDate: z.iso.date().optional().transform((value) => value || undefined),
  coveringEmployeeId: uuid,
  leaveReason: z.string().trim().min(3).max(500),
  reassignLeads: z.boolean().default(true),
  reassignReminders: z.boolean().default(true),
  reassignDesignHeadJobs: z.boolean().default(true),
  reassignDesignEngineerJobs: z.boolean().default(true),
  reassignBoqReviews: z.boolean().default(true),
  leadIds: z.array(uuid).optional(),
  reminderIds: z.array(uuid).optional(),
  designHeadJobIds: z.array(uuid).optional(),
  designEngineerJobIds: z.array(uuid).optional(),
  boqReviewIds: z.array(uuid).optional(),
}).superRefine((value, context) => {
  if (value.leaveEndDate && value.leaveEndDate < value.leaveStartDate) {
    context.addIssue({
      code: 'custom',
      path: ['leaveEndDate'],
      message: 'Leave end date cannot be before leave start date.',
    });
  }
});

export const returnFromLeaveSchema = z.object({
  rowVersion: z.number().int().positive(),
  notes: z.string().trim().max(500).optional(),
});
