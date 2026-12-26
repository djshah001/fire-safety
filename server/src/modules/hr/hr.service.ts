import {
  AppError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from '../../core/errors/appError.js';
import { logger } from '../../core/logger/logger.js';
import { isAdministrator } from '../../core/security/administrator.js';
import { db, type Database, type DatabaseExecutor } from '../../infrastructure/database/db.js';
import type { HrEmployee, HrEmployeeDocument } from '../../infrastructure/database/schema/hr.js';
import { computeFileSha256 } from '../../infrastructure/storage/fileSignature.js';
import { relocatePrivateUploadToSubfolder } from '../../infrastructure/storage/folderResolver.js';
import {
  removePrivateFile,
  removeStagedFile,
} from '../../infrastructure/storage/localFileStorage.js';
import { createAuthRepository } from '../auth/auth.repository.js';
import { hasPermission } from '../auth/auth.middleware.js';
import type { AuthenticatedPrincipal } from '../auth/auth.types.js';
import { createHrRepository } from './hr.repository.js';
import { type LeaveTransaction } from './leave.repository.js';
import { leaveService } from './leave.service.js';
import { payrollService } from './payroll.service.js';
import {
  IFSC_REGEX,
  type HrDepartmentCreateInput,
  type HrDepartmentUpdateInput,
  type HrDesignationCreateInput,
  type HrDesignationUpdateInput,
  type HrDocumentUploadBodyInput,
  type HrEmployeeCreateInput,
  type HrEmployeeListQuery,
  type HrEmployeeUpdateInput,
  type HrLinkableUsersQuery,
  type HrMasterListQueryInput,
  type HrShiftCreateInput,
  type HrShiftUpdateInput,
  type HrToggleActiveInput,
} from './hr.schemas.js';

export type HrTransaction = Parameters<Parameters<Database['transaction']>[0]>[0];

const SENSITIVE_WRITE_FIELDS = [
  'pan',
  'aadhaarLast4',
  'pfUan',
  'esicNumber',
  'bankAccountHolderName',
  'bankName',
  'bankBranch',
  'bankAccountNumber',
  'bankIfscCode',
  'upiId',
] as const;

const BANK_FIELDS = [
  'bankAccountHolderName',
  'bankName',
  'bankBranch',
  'bankAccountNumber',
  'bankIfscCode',
  'upiId',
] as const;

type BankFieldName = (typeof BANK_FIELDS)[number];

export function maskLast4(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.length > 4 ? `••••••••${trimmed.slice(-4)}` : '••••••••';
}

export function maskPan(pan: string | null | undefined): string | null {
  if (!pan) return null;
  const trimmed = pan.trim().toUpperCase();
  if (!trimmed) return null;
  return trimmed.length > 4 ? `••••••${trimmed.slice(-4)}` : '••••••••••';
}

export function isMaskedBankPlaceholder(value: string): boolean {
  return /[•*]|X{3,}/i.test(value);
}

function normalizeBankFieldValue(field: BankFieldName, raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (isMaskedBankPlaceholder(trimmed)) {
    throw new AppError(
      'INVALID_MASKED_BANK_VALUE',
      `Masked placeholder values cannot be submitted for ${field}. Enter the full value or leave blank to keep existing details.`,
      422,
    );
  }
  if (field === 'bankAccountNumber') {
    const stripped = trimmed.replace(/\s+/g, '');
    if (stripped.length < 4 || stripped.length > 40) {
      throw new AppError(
        'VALIDATION_ERROR',
        'Bank account number must be 4–40 characters.',
        422,
      );
    }
    return stripped;
  }
  if (field === 'bankIfscCode') {
    const upper = trimmed.toUpperCase();
    if (!IFSC_REGEX.test(upper)) {
      throw new AppError(
        'VALIDATION_ERROR',
        'IFSC code must be 11 characters (e.g. SBIN0001234).',
        422,
      );
    }
    return upper;
  }
  if (field === 'upiId') {
    return trimmed.toLowerCase();
  }
  return trimmed;
}

export type BankStateUpdate = {
  bankAccountHolderName: string | null;
  bankName: string | null;
  bankBranch: string | null;
  bankAccountNumber: string | null;
  bankIfscCode: string | null;
  upiId: string | null;
  bankVerificationStatus: 'unprovided' | 'pending_verification' | 'verified';
  bankUpdatedByUserId: string | null;
  bankVerifiedByUserId: string | null;
  bankVerifiedAt: Date | null;
  bankChanged: boolean;
};

export function resolveBankStateForCreate(
  input: Partial<Record<BankFieldName, string | null | undefined>>,
  actorUserId: string,
): BankStateUpdate {
  const nextValues = {
    bankAccountHolderName: normalizeBankFieldValue('bankAccountHolderName', input.bankAccountHolderName),
    bankName: normalizeBankFieldValue('bankName', input.bankName),
    bankBranch: normalizeBankFieldValue('bankBranch', input.bankBranch),
    bankAccountNumber: normalizeBankFieldValue('bankAccountNumber', input.bankAccountNumber),
    bankIfscCode: normalizeBankFieldValue('bankIfscCode', input.bankIfscCode),
    upiId: normalizeBankFieldValue('upiId', input.upiId),
  };
  const hasAny = BANK_FIELDS.some((field) => nextValues[field] !== null);
  return {
    ...nextValues,
    bankVerificationStatus: hasAny ? 'pending_verification' : 'unprovided',
    bankUpdatedByUserId: hasAny ? actorUserId : null,
    bankVerifiedByUserId: null,
    bankVerifiedAt: null,
    bankChanged: hasAny,
  };
}

export function resolveBankStateForPatch(
  existing: Pick<
    HrEmployee,
    | 'bankAccountHolderName'
    | 'bankName'
    | 'bankBranch'
    | 'bankAccountNumber'
    | 'bankIfscCode'
    | 'upiId'
    | 'bankVerificationStatus'
    | 'bankUpdatedByUserId'
    | 'bankVerifiedByUserId'
    | 'bankVerifiedAt'
  >,
  input: Partial<Record<BankFieldName, string | null | undefined>>,
  actorUserId: string,
): BankStateUpdate {
  const existingNorm = {
    bankAccountHolderName: existing.bankAccountHolderName?.trim() || null,
    bankName: existing.bankName?.trim() || null,
    bankBranch: existing.bankBranch?.trim() || null,
    bankAccountNumber: existing.bankAccountNumber?.replace(/\s+/g, '') || null,
    bankIfscCode: existing.bankIfscCode?.trim().toUpperCase() || null,
    upiId: existing.upiId?.trim().toLowerCase() || null,
  };

  const nextValues = { ...existingNorm };
  let bankChanged = false;

  for (const field of BANK_FIELDS) {
    const incoming = input[field];
    if (incoming === undefined) {
      continue;
    }
    const normalizedIncoming = normalizeBankFieldValue(field, incoming);
    if (normalizedIncoming !== existingNorm[field]) {
      bankChanged = true;
    }
    nextValues[field] = normalizedIncoming;
  }

  const hasAny = BANK_FIELDS.some((field) => nextValues[field] !== null);

  if (!hasAny) {
    return {
      ...nextValues,
      bankVerificationStatus: 'unprovided',
      bankUpdatedByUserId: bankChanged ? actorUserId : existing.bankUpdatedByUserId,
      bankVerifiedByUserId: null,
      bankVerifiedAt: null,
      bankChanged,
    };
  }

  if (bankChanged) {
    return {
      ...nextValues,
      bankVerificationStatus: 'pending_verification',
      bankUpdatedByUserId: actorUserId,
      bankVerifiedByUserId: null,
      bankVerifiedAt: null,
      bankChanged: true,
    };
  }

  return {
    ...nextValues,
    bankVerificationStatus: existing.bankVerificationStatus as BankStateUpdate['bankVerificationStatus'],
    bankUpdatedByUserId: existing.bankUpdatedByUserId,
    bankVerifiedByUserId: existing.bankVerifiedByUserId,
    bankVerifiedAt: existing.bankVerifiedAt,
    bankChanged: false,
  };
}

function hasAnySensitiveWriteField(input: Record<string, unknown>): boolean {
  return SENSITIVE_WRITE_FIELDS.some((field) => input[field] !== undefined);
}

function assertSensitiveWritePermission(
  principal: AuthenticatedPrincipal,
  input: Record<string, unknown>,
) {
  if (hasAnySensitiveWriteField(input) && !hasPermission(principal, 'hr.employee.sensitive.read')) {
    throw new ForbiddenError(
      'Missing permission (hr.employee.sensitive.read) to write statutory or salary bank details.',
    );
  }
}

function toSafeEmployeeListDto(row: Awaited<ReturnType<ReturnType<typeof createHrRepository>['listEmployees']>>['items'][number]) {
  const hasLinkedUser = Boolean(row.userId);
  const linkedUserActive = hasLinkedUser && row.linkedUserStatus === 'active' && row.linkedUserDisabledAt === null;
  const linkedUserCodeMismatch = Boolean(
    hasLinkedUser &&
      row.linkedUserEmployeeCode &&
      row.linkedUserEmployeeCode.trim().toUpperCase() !== row.employeeCode.trim().toUpperCase(),
  );
  const exitedWithActiveLogin = row.employmentStatus === 'exited' && linkedUserActive;

  return {
    id: row.id,
    companyId: row.companyId,
    userId: row.userId,
    employeeCode: row.employeeCode,
    biometricUserId: row.biometricUserId,
    fullName: row.fullName,
    workEmail: row.workEmail,
    phone: row.phone,
    branchId: row.branchId,
    branchCode: row.branchCode ?? null,
    branchName: row.branchName ?? null,
    departmentId: row.departmentId,
    departmentCode: row.departmentCode ?? null,
    departmentName: row.departmentName ?? null,
    designationId: row.designationId,
    designationCode: row.designationCode ?? null,
    designationName: row.designationName ?? null,
    reportingManagerEmployeeId: row.reportingManagerEmployeeId,
    reportingManagerCode: row.reportingManagerCode ?? null,
    reportingManagerName: row.reportingManagerName ?? null,
    defaultShiftId: row.defaultShiftId,
    defaultShiftCode: row.defaultShiftCode ?? null,
    defaultShiftName: row.defaultShiftName ?? null,
    employmentType: row.employmentType,
    employmentStatus: row.employmentStatus,
    joiningDate: row.joiningDate,
    resignationDate: row.resignationDate,
    exitDate: row.exitDate,
    bankVerificationStatus: row.bankVerificationStatus,
    rowVersion: row.rowVersion,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    hasLinkedUser,
    linkedUserActive,
    linkedUserEmployeeCode: row.linkedUserEmployeeCode ?? null,
    linkedUserEmail: row.linkedUserEmail ?? null,
    linkedUserName: row.linkedUserName ?? null,
    linkedUserCodeMismatch,
    exitedWithActiveLogin,
  };
}

type EmployeeDetailRow = NonNullable<
  Awaited<ReturnType<ReturnType<typeof createHrRepository>['findEmployeeDetail']>>
>;

export interface HrEmployeeDetailDto {
  id: string;
  companyId: string;
  userId: string | null;
  employeeCode: string;
  biometricUserId: string | null;
  fullName: string;
  workEmail: string | null;
  phone: string | null;
  branchId: string | null;
  branchCode: string | null;
  branchName: string | null;
  departmentId: string | null;
  departmentCode: string | null;
  departmentName: string | null;
  designationId: string | null;
  designationCode: string | null;
  designationName: string | null;
  reportingManagerEmployeeId: string | null;
  reportingManagerCode: string | null;
  reportingManagerName: string | null;
  defaultShiftId: string | null;
  defaultShiftCode: string | null;
  defaultShiftName: string | null;
  employmentType: EmployeeDetailRow['employee']['employmentType'];
  employmentStatus: EmployeeDetailRow['employee']['employmentStatus'];
  joiningDate: string;
  probationEndDate: string | null;
  confirmationDate: string | null;
  resignationDate: string | null;
  exitDate: string | null;
  rowVersion: number;
  createdAt: Date;
  updatedAt: Date;
  hasLinkedUser: boolean;
  linkedUserActive: boolean;
  linkedUserEmployeeCode: string | null;
  linkedUserRowVersion: number | null;
  linkedUserName: string | null;
  linkedUserEmail: string | null;
  linkedUserCodeMismatch: boolean;
  exitedWithActiveLogin: boolean;
  notes?: string | null;
  personalEmail?: string | null;
  alternatePhone?: string | null;
  emergencyContactName?: string | null;
  emergencyContactPhone?: string | null;
  emergencyContactRelation?: string | null;
  dateOfBirth?: string | null;
  gender?: EmployeeDetailRow['employee']['gender'];
  currentAddress?: string | null;
  permanentAddress?: string | null;
  pan?: string | null;
  panMasked?: string | null;
  aadhaarLast4?: string | null;
  pfUan?: string | null;
  esicNumber?: string | null;
  hasBankDetails?: boolean;
  bankAccountHolderName?: string | null;
  bankName?: string | null;
  bankBranch?: string | null;
  bankAccountNumberMasked?: string | null;
  bankIfscCode?: string | null;
  upiId?: string | null;
  bankVerificationStatus?: EmployeeDetailRow['employee']['bankVerificationStatus'];
  bankUpdatedByUserId?: string | null;
  bankUpdatedByName?: string | null;
  bankVerifiedByUserId?: string | null;
  bankVerifiedByName?: string | null;
  bankVerifiedAt?: Date | null;
}

function toEmployeeDetailDto(
  row: EmployeeDetailRow,
  options: { includeSensitive: boolean; includeNotes: boolean },
): HrEmployeeDetailDto {
  const emp = row.employee;
  const hasLinkedUser = Boolean(emp.userId);
  const linkedUserActive =
    hasLinkedUser && row.linkedUserStatus === 'active' && row.linkedUserDisabledAt === null;
  const linkedUserCodeMismatch = Boolean(
    hasLinkedUser &&
      row.linkedUserEmployeeCode &&
      row.linkedUserEmployeeCode.trim().toUpperCase() !== emp.employeeCode.trim().toUpperCase(),
  );
  const exitedWithActiveLogin = emp.employmentStatus === 'exited' && linkedUserActive;

  const base = {
    id: emp.id,
    companyId: emp.companyId,
    userId: emp.userId,
    employeeCode: emp.employeeCode,
    biometricUserId: emp.biometricUserId,
    fullName: emp.fullName,
    workEmail: emp.workEmail,
    phone: emp.phone,
    branchId: emp.branchId,
    branchCode: row.branchCode ?? null,
    branchName: row.branchName ?? null,
    departmentId: emp.departmentId,
    departmentCode: row.departmentCode ?? null,
    departmentName: row.departmentName ?? null,
    designationId: emp.designationId,
    designationCode: row.designationCode ?? null,
    designationName: row.designationName ?? null,
    reportingManagerEmployeeId: emp.reportingManagerEmployeeId,
    reportingManagerCode: row.reportingManagerCode ?? null,
    reportingManagerName: row.reportingManagerName ?? null,
    defaultShiftId: emp.defaultShiftId,
    defaultShiftCode: row.defaultShiftCode ?? null,
    defaultShiftName: row.defaultShiftName ?? null,
    employmentType: emp.employmentType,
    employmentStatus: emp.employmentStatus,
    joiningDate: emp.joiningDate,
    probationEndDate: emp.probationEndDate,
    confirmationDate: emp.confirmationDate,
    resignationDate: emp.resignationDate,
    exitDate: emp.exitDate,
    rowVersion: emp.rowVersion,
    createdAt: emp.createdAt,
    updatedAt: emp.updatedAt,
    hasLinkedUser,
    linkedUserActive,
    linkedUserEmployeeCode: row.linkedUserEmployeeCode ?? null,
    linkedUserRowVersion: row.linkedUserRowVersion ?? null,
    linkedUserName: row.linkedUserName ?? null,
    linkedUserEmail: row.linkedUserEmail ?? null,
    linkedUserCodeMismatch,
    exitedWithActiveLogin,
    ...(options.includeNotes ? { notes: emp.notes } : {}),
  };

  if (!options.includeSensitive) {
    return base;
  }

  const hasBankDetails = Boolean(
    emp.bankAccountHolderName ||
      emp.bankName ||
      emp.bankBranch ||
      emp.bankAccountNumber ||
      emp.bankIfscCode ||
      emp.upiId,
  );

  return {
    ...base,
    personalEmail: emp.personalEmail,
    alternatePhone: emp.alternatePhone,
    emergencyContactName: emp.emergencyContactName,
    emergencyContactPhone: emp.emergencyContactPhone,
    emergencyContactRelation: emp.emergencyContactRelation,
    dateOfBirth: emp.dateOfBirth,
    gender: emp.gender,
    currentAddress: emp.currentAddress,
    permanentAddress: emp.permanentAddress,
    pan: emp.pan,
    panMasked: maskPan(emp.pan),
    aadhaarLast4: emp.aadhaarLast4,
    pfUan: emp.pfUan,
    esicNumber: emp.esicNumber,
    hasBankDetails,
    bankAccountHolderName: emp.bankAccountHolderName,
    bankName: emp.bankName,
    bankBranch: emp.bankBranch,
    bankAccountNumberMasked: maskLast4(emp.bankAccountNumber),
    bankIfscCode: emp.bankIfscCode,
    upiId: emp.upiId,
    bankVerificationStatus: emp.bankVerificationStatus,
    bankUpdatedByUserId: emp.bankUpdatedByUserId,
    bankUpdatedByName: row.bankUpdatedByName ?? null,
    bankVerifiedByUserId: emp.bankVerifiedByUserId,
    bankVerifiedByName: row.bankVerifiedByName ?? null,
    bankVerifiedAt: emp.bankVerifiedAt,
  };
}

export function toEmployeeDocumentDto(
  doc: Omit<HrEmployeeDocument, 'storageName'> & { uploadedByName?: string | null },
) {
  return {
    id: doc.id,
    companyId: doc.companyId,
    employeeId: doc.employeeId,
    documentType: doc.documentType,
    title: doc.title,
    originalName: doc.originalName,
    mimeType: doc.mimeType,
    sizeBytes: doc.sizeBytes,
    checksumSha256: doc.checksumSha256,
    issuedDate: doc.issuedDate,
    expiryDate: doc.expiryDate,
    isArchived: doc.isArchived,
    uploadedByUserId: doc.uploadedByUserId,
    uploadedByName: doc.uploadedByName ?? null,
    createdAt: doc.createdAt,
  };
}

export function sanitizeEmployeeAuditChanges(
  changedFields: string[],
  values: { pan?: string | null; bankAccountNumber?: string | null },
): Record<string, unknown> {
  return {
    changedFields,
    ...(values.pan !== undefined ? { panMasked: maskPan(values.pan) } : {}),
    ...(values.bankAccountNumber !== undefined
      ? { bankAccountNumberMasked: maskLast4(values.bankAccountNumber) }
      : {}),
  };
}

export class HrService {
  constructor(private readonly database: Database = db) {}

  private audit(
    executor: DatabaseExecutor,
    principal: AuthenticatedPrincipal,
    requestId: string,
    action: string,
    targetType: string,
    targetId: string | null,
    metadata: Record<string, unknown> = {},
  ) {
    return createAuthRepository(executor).appendAuditEvent({
      companyId: principal.companyId,
      actorUserId: principal.userId,
      action,
      targetType,
      targetId,
      requestId,
      metadata,
    });
  }

  // ---- Self-Service ----
  async getMyProfile(principal: AuthenticatedPrincipal) {
    const repo = createHrRepository(this.database);
    const detail = await repo.findEmployeeDetailByUserId(principal.companyId, principal.userId);
    if (!detail) return null;
    return toEmployeeDetailDto(
      { ...detail, bankUpdatedByName: null, bankVerifiedByName: null },
      { includeSensitive: true, includeNotes: false },
    );
  }

  // ---- Lookups & Masters ----
  async getLookups(principal: AuthenticatedPrincipal) {
    const repo = createHrRepository(this.database);
    const [departments, designations, shifts, branches] = await Promise.all([
      repo.listDepartments(principal.companyId, { includeInactive: false }),
      repo.listDesignations(principal.companyId, { includeInactive: false }),
      repo.listShifts(principal.companyId, { includeInactive: false }),
      repo.listActiveBranches(principal.companyId),
    ]);
    return { departments, designations, shifts, branches };
  }

  async listDepartments(principal: AuthenticatedPrincipal, query: HrMasterListQueryInput) {
    return createHrRepository(this.database).listDepartments(principal.companyId, query);
  }

  async createDepartment(
    principal: AuthenticatedPrincipal,
    input: HrDepartmentCreateInput,
    requestId: string,
  ) {
    return this.database.transaction(async (tx) => {
      const repo = createHrRepository(tx);
      if (await repo.findDepartmentByCode(principal.companyId, input.code)) {
        throw new ConflictError(`Department code "${input.code}" already exists.`);
      }
      if (await repo.findDepartmentByNameInsensitive(principal.companyId, input.name)) {
        throw new ConflictError(`Department name "${input.name}" already exists.`);
      }
      const department = await repo.createDepartment({
        companyId: principal.companyId,
        code: input.code,
        name: input.name,
        description: input.description ?? null,
        isActive: true,
        createdByUserId: principal.userId,
        updatedByUserId: principal.userId,
      });
      await this.audit(tx, principal, requestId, 'hr.department_created', 'hr_department', department.id, {
        code: department.code,
      });
      return department;
    });
  }

  async updateDepartment(
    principal: AuthenticatedPrincipal,
    id: string,
    input: HrDepartmentUpdateInput,
    requestId: string,
  ) {
    return this.database.transaction(async (tx) => {
      const repo = createHrRepository(tx);
      const existing = await repo.findDepartment(principal.companyId, id);
      if (!existing) throw new NotFoundError('Department not found.');

      if (input.code && input.code !== existing.code) {
        const dup = await repo.findDepartmentByCode(principal.companyId, input.code);
        if (dup && dup.id !== id) {
          throw new ConflictError(`Department code "${input.code}" already exists.`);
        }
      }
      if (input.name && input.name.toLowerCase() !== existing.name.toLowerCase()) {
        const dup = await repo.findDepartmentByNameInsensitive(principal.companyId, input.name, id);
        if (dup) {
          throw new ConflictError(`Department name "${input.name}" already exists.`);
        }
      }

      const updated = await repo.updateDepartment(
        principal.companyId,
        id,
        input.expectedVersion,
        {
          ...(input.code !== undefined ? { code: input.code } : {}),
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
          updatedByUserId: principal.userId,
        },
        new Date(),
      );
      if (!updated) {
        throw new ConflictError('Department changed before update. Refresh and try again.');
      }
      await this.audit(tx, principal, requestId, 'hr.department_updated', 'hr_department', id, {
        code: updated.code,
      });
      return updated;
    });
  }

  async toggleDepartmentActive(
    principal: AuthenticatedPrincipal,
    id: string,
    input: HrToggleActiveInput,
    requestId: string,
  ) {
    return this.database.transaction(async (tx) => {
      const repo = createHrRepository(tx);
      const existing = await repo.findDepartment(principal.companyId, id);
      if (!existing) throw new NotFoundError('Department not found.');

      const nextActive = !existing.isActive;
      if (!nextActive) {
        const activeCount = await repo.countActiveEmployeesInDepartment(principal.companyId, id);
        if (activeCount > 0) {
          throw new AppError(
            'RESOURCE_IN_USE',
            `Cannot deactivate department "${existing.name}" because ${activeCount} non-exited employee(s) are assigned to it.`,
            409,
          );
        }
      }

      const updated = await repo.updateDepartment(
        principal.companyId,
        id,
        input.expectedVersion,
        {
          isActive: nextActive,
          updatedByUserId: principal.userId,
        },
        new Date(),
      );
      if (!updated) {
        throw new ConflictError('Department changed before update. Refresh and try again.');
      }
      await this.audit(
        tx,
        principal,
        requestId,
        nextActive ? 'hr.department_activated' : 'hr.department_deactivated',
        'hr_department',
        id,
        { code: updated.code, reason: input.reason ?? null },
      );
      return updated;
    });
  }

  async listDesignations(principal: AuthenticatedPrincipal, query: HrMasterListQueryInput) {
    return createHrRepository(this.database).listDesignations(principal.companyId, query);
  }

  async createDesignation(
    principal: AuthenticatedPrincipal,
    input: HrDesignationCreateInput,
    requestId: string,
  ) {
    return this.database.transaction(async (tx) => {
      const repo = createHrRepository(tx);
      if (await repo.findDesignationByCode(principal.companyId, input.code)) {
        throw new ConflictError(`Designation code "${input.code}" already exists.`);
      }
      if (input.departmentId) {
        const dept = await repo.findDepartment(principal.companyId, input.departmentId);
        if (!dept || !dept.isActive) {
          throw new NotFoundError('Active HR department not found.');
        }
      }
      const designation = await repo.createDesignation({
        companyId: principal.companyId,
        code: input.code,
        name: input.name,
        departmentId: input.departmentId ?? null,
        isActive: true,
        createdByUserId: principal.userId,
        updatedByUserId: principal.userId,
      });
      await this.audit(
        tx,
        principal,
        requestId,
        'hr.designation_created',
        'hr_designation',
        designation.id,
        { code: designation.code },
      );
      return designation;
    });
  }

  async updateDesignation(
    principal: AuthenticatedPrincipal,
    id: string,
    input: HrDesignationUpdateInput,
    requestId: string,
  ) {
    return this.database.transaction(async (tx) => {
      const repo = createHrRepository(tx);
      const existing = await repo.findDesignation(principal.companyId, id);
      if (!existing) throw new NotFoundError('Designation not found.');

      if (input.code && input.code !== existing.code) {
        const dup = await repo.findDesignationByCode(principal.companyId, input.code);
        if (dup && dup.id !== id) {
          throw new ConflictError(`Designation code "${input.code}" already exists.`);
        }
      }
      if (input.departmentId) {
        const dept = await repo.findDepartment(principal.companyId, input.departmentId);
        if (!dept || !dept.isActive) {
          throw new NotFoundError('Active HR department not found.');
        }
      }

      const updated = await repo.updateDesignation(
        principal.companyId,
        id,
        input.expectedVersion,
        {
          ...(input.code !== undefined ? { code: input.code } : {}),
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.departmentId !== undefined ? { departmentId: input.departmentId } : {}),
          updatedByUserId: principal.userId,
        },
        new Date(),
      );
      if (!updated) {
        throw new ConflictError('Designation changed before update. Refresh and try again.');
      }
      await this.audit(
        tx,
        principal,
        requestId,
        'hr.designation_updated',
        'hr_designation',
        id,
        { code: updated.code },
      );
      return updated;
    });
  }

  async toggleDesignationActive(
    principal: AuthenticatedPrincipal,
    id: string,
    input: HrToggleActiveInput,
    requestId: string,
  ) {
    return this.database.transaction(async (tx) => {
      const repo = createHrRepository(tx);
      const existing = await repo.findDesignation(principal.companyId, id);
      if (!existing) throw new NotFoundError('Designation not found.');

      const nextActive = !existing.isActive;
      if (!nextActive) {
        const activeCount = await repo.countActiveEmployeesInDesignation(principal.companyId, id);
        if (activeCount > 0) {
          throw new AppError(
            'RESOURCE_IN_USE',
            `Cannot deactivate designation "${existing.name}" because ${activeCount} non-exited employee(s) hold it.`,
            409,
          );
        }
      }

      const updated = await repo.updateDesignation(
        principal.companyId,
        id,
        input.expectedVersion,
        {
          isActive: nextActive,
          updatedByUserId: principal.userId,
        },
        new Date(),
      );
      if (!updated) {
        throw new ConflictError('Designation changed before update. Refresh and try again.');
      }
      await this.audit(
        tx,
        principal,
        requestId,
        nextActive ? 'hr.designation_activated' : 'hr.designation_deactivated',
        'hr_designation',
        id,
        { code: updated.code, reason: input.reason ?? null },
      );
      return updated;
    });
  }

  async listShifts(principal: AuthenticatedPrincipal, query: HrMasterListQueryInput) {
    return createHrRepository(this.database).listShifts(principal.companyId, query);
  }

  async createShift(
    principal: AuthenticatedPrincipal,
    input: HrShiftCreateInput,
    requestId: string,
  ) {
    return this.database.transaction(async (tx) => {
      const repo = createHrRepository(tx);
      if (await repo.findShiftByCode(principal.companyId, input.code)) {
        throw new ConflictError(`Shift code "${input.code}" already exists.`);
      }
      if (input.isDefault) {
        await repo.clearDefaultShift(principal.companyId);
      }
      const shift = await repo.createShift({
        companyId: principal.companyId,
        code: input.code,
        name: input.name,
        startTime: input.startTime,
        endTime: input.endTime,
        isOvernight: input.isOvernight,
        breakMinutes: input.breakMinutes,
        graceMinutes: input.graceMinutes,
        lateMarksPerHalfDay: input.lateMarksPerHalfDay,
        minHalfDayMinutes: input.minHalfDayMinutes,
        minFullDayMinutes: input.minFullDayMinutes,
        overtimeEligible: input.overtimeEligible,
        overtimeThresholdMinutes: input.overtimeThresholdMinutes,
        isDefault: input.isDefault,
        isActive: true,
        createdByUserId: principal.userId,
        updatedByUserId: principal.userId,
      });
      await this.audit(tx, principal, requestId, 'hr.shift_created', 'hr_shift', shift.id, {
        code: shift.code,
        isDefault: shift.isDefault,
      });
      return shift;
    });
  }

  async updateShift(
    principal: AuthenticatedPrincipal,
    id: string,
    input: HrShiftUpdateInput,
    requestId: string,
  ) {
    return this.database.transaction(async (tx) => {
      const repo = createHrRepository(tx);
      const existing = await repo.findShift(principal.companyId, id);
      if (!existing) throw new NotFoundError('Shift not found.');

      if (input.code && input.code !== existing.code) {
        const dup = await repo.findShiftByCode(principal.companyId, input.code);
        if (dup && dup.id !== id) {
          throw new ConflictError(`Shift code "${input.code}" already exists.`);
        }
      }

      const nextStartTime = input.startTime ?? existing.startTime;
      const nextEndTime = input.endTime ?? existing.endTime;
      const nextOvernight = input.isOvernight ?? existing.isOvernight;
      const nextHalf = input.minHalfDayMinutes ?? existing.minHalfDayMinutes;
      const nextFull = input.minFullDayMinutes ?? existing.minFullDayMinutes;
      const nextOt = input.overtimeThresholdMinutes ?? existing.overtimeThresholdMinutes;

      if (!nextOvernight && nextEndTime <= nextStartTime) {
        throw new AppError(
          'VALIDATION_ERROR',
          'End time must be after start time for same-day shifts.',
          422,
        );
      }
      if (nextFull < nextHalf) {
        throw new AppError(
          'VALIDATION_ERROR',
          'Minimum full-day minutes must be >= minimum half-day minutes.',
          422,
        );
      }
      if (nextOt < nextFull) {
        throw new AppError(
          'VALIDATION_ERROR',
          'Overtime threshold minutes must be >= minimum full-day minutes.',
          422,
        );
      }
      if (input.isDefault === true && !existing.isActive) {
        throw new AppError(
          'VALIDATION_ERROR',
          'Activate this shift before marking it as the default shift.',
          422,
        );
      }
      if (existing.isDefault && input.isDefault === false) {
        throw new AppError(
          'DEFAULT_SHIFT_REQUIRED',
          'Mark another active shift as default instead of leaving the company without a default shift.',
          409,
        );
      }
      if (input.isDefault === true) {
        await repo.clearDefaultShift(principal.companyId, id);
      }

      const updated = await repo.updateShift(
        principal.companyId,
        id,
        input.expectedVersion,
        {
          ...(input.code !== undefined ? { code: input.code } : {}),
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.startTime !== undefined ? { startTime: input.startTime } : {}),
          ...(input.endTime !== undefined ? { endTime: input.endTime } : {}),
          ...(input.isOvernight !== undefined ? { isOvernight: input.isOvernight } : {}),
          ...(input.breakMinutes !== undefined ? { breakMinutes: input.breakMinutes } : {}),
          ...(input.graceMinutes !== undefined ? { graceMinutes: input.graceMinutes } : {}),
          ...(input.lateMarksPerHalfDay !== undefined
            ? { lateMarksPerHalfDay: input.lateMarksPerHalfDay }
            : {}),
          ...(input.minHalfDayMinutes !== undefined
            ? { minHalfDayMinutes: input.minHalfDayMinutes }
            : {}),
          ...(input.minFullDayMinutes !== undefined
            ? { minFullDayMinutes: input.minFullDayMinutes }
            : {}),
          ...(input.overtimeEligible !== undefined
            ? { overtimeEligible: input.overtimeEligible }
            : {}),
          ...(input.overtimeThresholdMinutes !== undefined
            ? { overtimeThresholdMinutes: input.overtimeThresholdMinutes }
            : {}),
          ...(input.isDefault !== undefined ? { isDefault: input.isDefault } : {}),
          updatedByUserId: principal.userId,
        },
        new Date(),
      );
      if (!updated) {
        throw new ConflictError('Shift changed before update. Refresh and try again.');
      }
      await this.audit(tx, principal, requestId, 'hr.shift_updated', 'hr_shift', id, {
        code: updated.code,
        isDefault: updated.isDefault,
      });
      return updated;
    });
  }

  async toggleShiftActive(
    principal: AuthenticatedPrincipal,
    id: string,
    input: HrToggleActiveInput,
    requestId: string,
  ) {
    return this.database.transaction(async (tx) => {
      const repo = createHrRepository(tx);
      const existing = await repo.findShift(principal.companyId, id);
      if (!existing) throw new NotFoundError('Shift not found.');

      const nextActive = !existing.isActive;
      if (!nextActive) {
        if (existing.isDefault) {
          throw new AppError(
            'DEFAULT_SHIFT_CANNOT_BE_DEACTIVATED',
            'The default shift cannot be deactivated. Mark another active shift as default first.',
            409,
          );
        }
        const activeCount = await repo.countActiveEmployeesInShift(principal.companyId, id);
        if (activeCount > 0) {
          throw new AppError(
            'RESOURCE_IN_USE',
            `Cannot deactivate shift "${existing.name}" because ${activeCount} non-exited employee(s) are assigned to it.`,
            409,
          );
        }
      }

      const updated = await repo.updateShift(
        principal.companyId,
        id,
        input.expectedVersion,
        {
          isActive: nextActive,
          updatedByUserId: principal.userId,
        },
        new Date(),
      );
      if (!updated) {
        throw new ConflictError('Shift changed before update. Refresh and try again.');
      }
      await this.audit(
        tx,
        principal,
        requestId,
        nextActive ? 'hr.shift_activated' : 'hr.shift_deactivated',
        'hr_shift',
        id,
        { code: updated.code, reason: input.reason ?? null },
      );
      return updated;
    });
  }

  // ---- Employees ----
  async listEmployees(principal: AuthenticatedPrincipal, query: HrEmployeeListQuery) {
    const repo = createHrRepository(this.database);
    const result = await repo.listEmployees(principal.companyId, query);
    return {
      items: result.items.map(toSafeEmployeeListDto),
      total: result.total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async listLinkableUsers(principal: AuthenticatedPrincipal, query: HrLinkableUsersQuery) {
    return createHrRepository(this.database).listLinkableUsers(principal.companyId, query);
  }

  async getEmployee(principal: AuthenticatedPrincipal, id: string, requestId: string) {
    const repo = createHrRepository(this.database);
    const detail = await repo.findEmployeeDetail(principal.companyId, id);
    if (!detail) throw new NotFoundError('HR employee profile not found.');

    const includeSensitive = hasPermission(principal, 'hr.employee.sensitive.read');
    if (includeSensitive && detail.employee.userId !== principal.userId) {
      await this.audit(
        this.database,
        principal,
        requestId,
        'hr.employee.sensitive_viewed',
        'hr_employee',
        id,
        { employeeCode: detail.employee.employeeCode },
      );
    }

    return toEmployeeDetailDto(detail, { includeSensitive, includeNotes: true });
  }

  private async validateMasterReferences(
    repo: ReturnType<typeof createHrRepository>,
    companyId: string,
    refs: {
      branchId?: string | null;
      departmentId?: string | null;
      designationId?: string | null;
      defaultShiftId?: string | null;
    },
  ) {
    if (refs.branchId) {
      const branch = await repo.findActiveBranch(companyId, refs.branchId);
      if (!branch || !branch.isActive) {
        throw new NotFoundError('Active company branch not found.');
      }
    }
    if (refs.departmentId) {
      const dept = await repo.findDepartment(companyId, refs.departmentId);
      if (!dept || !dept.isActive) {
        throw new NotFoundError('Active HR department not found.');
      }
    }
    if (refs.designationId) {
      const desig = await repo.findDesignation(companyId, refs.designationId);
      if (!desig || !desig.isActive) {
        throw new NotFoundError('Active HR designation not found.');
      }
    }
    if (refs.defaultShiftId) {
      const shift = await repo.findShift(companyId, refs.defaultShiftId);
      if (!shift || !shift.isActive) {
        throw new NotFoundError('Active HR shift not found.');
      }
    }
  }

  private async assertReportingManagerValidInTx(
    tx: HrTransaction,
    repo: ReturnType<typeof createHrRepository>,
    companyId: string,
    employeeId: string | null,
    reportingManagerEmployeeId: string,
  ) {
    await repo.acquireManagerGraphLock(tx, companyId);

    if (employeeId && reportingManagerEmployeeId === employeeId) {
      throw new AppError('VALIDATION_ERROR', 'An employee cannot report to themselves.', 422);
    }

    const manager = await repo.findEmployeeById(companyId, reportingManagerEmployeeId);
    if (!manager) {
      throw new NotFoundError('Reporting manager HR employee not found.');
    }

    if (employeeId) {
      const visited = new Set<string>([employeeId]);
      let cursor: string | null = reportingManagerEmployeeId;
      while (cursor) {
        if (visited.has(cursor)) {
          throw new AppError(
            'VALIDATION_ERROR',
            'Reporting manager assignment would create a circular hierarchy.',
            422,
          );
        }
        visited.add(cursor);
        cursor = await repo.findManagerParentId(companyId, cursor);
      }
    }
  }

  private async validateUserLinkTargetInTx(
    repo: ReturnType<typeof createHrRepository>,
    companyId: string,
    targetUserId: string,
    effectiveEmploymentStatus: string,
    excludeEmployeeId?: string,
  ) {
    if (effectiveEmploymentStatus === 'exited') {
      throw new ConflictError('Cannot link an ERP login account to an exited HR employee.');
    }
    const targetUser = await repo.findCompanyUser(companyId, targetUserId);
    if (!targetUser) {
      throw new NotFoundError('Target ERP user account was not found in this company.');
    }
    const alreadyLinked = await repo.findEmployeeByUserId(
      companyId,
      targetUserId,
      excludeEmployeeId,
    );
    if (alreadyLinked) {
      throw new ConflictError(
        `ERP user account is already linked to HR employee ${alreadyLinked.employeeCode} (${alreadyLinked.fullName}).`,
      );
    }
    return targetUser;
  }

  async createEmployeeInTx(
    tx: HrTransaction,
    principal: AuthenticatedPrincipal,
    input: Partial<HrEmployeeCreateInput> & {
      employeeCode: string;
      fullName: string;
      joiningDate: string;
      employmentType?: HrEmployeeCreateInput['employmentType'];
      employmentStatus?: HrEmployeeCreateInput['employmentStatus'];
    },
    requestId: string,
    auditAction = 'hr.employee_created',
  ) {
    assertSensitiveWritePermission(principal, input);

    const repo = createHrRepository(tx);

    if (await repo.findEmployeeByCode(principal.companyId, input.employeeCode)) {
      throw new ConflictError(`Employee code "${input.employeeCode}" already exists.`);
    }

    if (input.biometricUserId) {
      const holder = await repo.findEmployeeByBiometricUserId(
        principal.companyId,
        input.biometricUserId,
      );
      if (holder) {
        throw new AppError(
          'BIOMETRIC_ID_IN_USE',
          `Biometric User ID "${input.biometricUserId}" is already assigned to ${holder.employeeCode} (${holder.fullName}). Biometric IDs cannot be reused.`,
          409,
        );
      }
    }

    if (input.userId) {
      await this.validateUserLinkTargetInTx(
        repo,
        principal.companyId,
        input.userId,
        input.employmentStatus ?? 'active',
      );
    }

    await this.validateMasterReferences(repo, principal.companyId, {
      branchId: input.branchId,
      departmentId: input.departmentId,
      designationId: input.designationId,
      defaultShiftId: input.defaultShiftId,
    });

    if (input.reportingManagerEmployeeId) {
      await this.assertReportingManagerValidInTx(
        tx,
        repo,
        principal.companyId,
        null,
        input.reportingManagerEmployeeId,
      );
    }

    const bankState = resolveBankStateForCreate(input, principal.userId);

    const created = await repo.createEmployee({
      companyId: principal.companyId,
      userId: input.userId ?? null,
      employeeCode: input.employeeCode,
      biometricUserId: input.biometricUserId ?? null,
      fullName: input.fullName,
      workEmail: input.workEmail ?? null,
      personalEmail: input.personalEmail ?? null,
      phone: input.phone ?? null,
      alternatePhone: input.alternatePhone ?? null,
      emergencyContactName: input.emergencyContactName ?? null,
      emergencyContactPhone: input.emergencyContactPhone ?? null,
      emergencyContactRelation: input.emergencyContactRelation ?? null,
      dateOfBirth: input.dateOfBirth ?? null,
      gender: input.gender ?? null,
      currentAddress: input.currentAddress ?? null,
      permanentAddress: input.permanentAddress ?? null,
      branchId: input.branchId ?? null,
      departmentId: input.departmentId ?? null,
      designationId: input.designationId ?? null,
      reportingManagerEmployeeId: input.reportingManagerEmployeeId ?? null,
      defaultShiftId: input.defaultShiftId ?? null,
      employmentType: input.employmentType ?? 'permanent',
      employmentStatus: input.employmentStatus ?? 'active',
      joiningDate: input.joiningDate,
      probationEndDate: input.probationEndDate ?? null,
      confirmationDate: input.confirmationDate ?? null,
      resignationDate: input.resignationDate ?? null,
      exitDate: input.exitDate ?? null,
      pan: input.pan ?? null,
      aadhaarLast4: input.aadhaarLast4 ?? null,
      pfUan: input.pfUan ?? null,
      esicNumber: input.esicNumber ?? null,
      bankAccountHolderName: bankState.bankAccountHolderName,
      bankName: bankState.bankName,
      bankBranch: bankState.bankBranch,
      bankAccountNumber: bankState.bankAccountNumber,
      bankIfscCode: bankState.bankIfscCode,
      upiId: bankState.upiId,
      bankVerificationStatus: bankState.bankVerificationStatus,
      bankUpdatedByUserId: bankState.bankUpdatedByUserId,
      bankVerifiedByUserId: bankState.bankVerifiedByUserId,
      bankVerifiedAt: bankState.bankVerifiedAt,
      notes: input.notes ?? null,
      createdByUserId: principal.userId,
      updatedByUserId: principal.userId,
    });

    const changedFields = Object.entries(input)
      .filter(([, val]) => val !== undefined)
      .map(([key]) => key);

    await this.audit(tx, principal, requestId, auditAction, 'hr_employee', created.id, {
      employeeCode: created.employeeCode,
      ...sanitizeEmployeeAuditChanges(changedFields, {
        pan: created.pan,
        bankAccountNumber: created.bankAccountNumber,
      }),
    });

    if (created.userId) {
      await this.audit(
        tx,
        principal,
        requestId,
        'hr.employee.user_linked',
        'hr_employee',
        created.id,
        { employeeCode: created.employeeCode, userId: created.userId },
      );
    }

    logger.info(
      { employeeId: created.id, employeeCode: created.employeeCode, companyId: principal.companyId },
      'HR employee profile created',
    );

    const detail = await repo.findEmployeeDetail(principal.companyId, created.id);
    return toEmployeeDetailDto(detail!, {
      includeSensitive: hasPermission(principal, 'hr.employee.sensitive.read'),
      includeNotes: true,
    });
  }

  async createEmployee(
    principal: AuthenticatedPrincipal,
    input: Partial<HrEmployeeCreateInput> & {
      employeeCode: string;
      fullName: string;
      joiningDate: string;
      employmentType?: HrEmployeeCreateInput['employmentType'];
      employmentStatus?: HrEmployeeCreateInput['employmentStatus'];
    },
    requestId: string,
  ) {
    return this.database.transaction((tx) =>
      this.createEmployeeInTx(tx, principal, input, requestId),
    );
  }

  async updateEmployeeInTx(
    tx: HrTransaction,
    principal: AuthenticatedPrincipal,
    id: string,
    input: Partial<HrEmployeeUpdateInput> & { expectedVersion: number },
    requestId: string,
    auditAction = 'hr.employee_updated',
  ) {
    assertSensitiveWritePermission(principal, input);

    const repo = createHrRepository(tx);
    const existing = await repo.findEmployeeById(principal.companyId, id);
    if (!existing) throw new NotFoundError('HR employee profile not found.');

    const effectiveJoiningDate = input.joiningDate ?? existing.joiningDate;
    const effectiveStatus = input.employmentStatus ?? existing.employmentStatus;
    const effectiveConfirmationDate =
      input.confirmationDate !== undefined ? input.confirmationDate : existing.confirmationDate;
    const effectiveResignationDate =
      input.resignationDate !== undefined ? input.resignationDate : existing.resignationDate;
    const effectiveExitDate = input.exitDate !== undefined ? input.exitDate : existing.exitDate;

    if (effectiveStatus === 'exited' && !effectiveExitDate) {
      throw new AppError(
        'VALIDATION_ERROR',
        'Exit date is required when employment status is exited.',
        422,
      );
    }
    if (effectiveConfirmationDate && effectiveConfirmationDate < effectiveJoiningDate) {
      throw new AppError(
        'VALIDATION_ERROR',
        'Confirmation date must be on or after joining date.',
        422,
      );
    }
    if (effectiveResignationDate && effectiveResignationDate < effectiveJoiningDate) {
      throw new AppError(
        'VALIDATION_ERROR',
        'Resignation date must be on or after joining date.',
        422,
      );
    }
    if (effectiveExitDate && effectiveExitDate < effectiveJoiningDate) {
      throw new AppError(
        'VALIDATION_ERROR',
        'Exit date must be on or after joining date.',
        422,
      );
    }

    if (input.employeeCode && input.employeeCode !== existing.employeeCode) {
      const dupCode = await repo.findEmployeeByCode(principal.companyId, input.employeeCode, id);
      if (dupCode) {
        throw new ConflictError(`Employee code "${input.employeeCode}" already exists.`);
      }
    }

    if (
      input.biometricUserId !== undefined &&
      input.biometricUserId !== null &&
      input.biometricUserId !== existing.biometricUserId
    ) {
      const holder = await repo.findEmployeeByBiometricUserId(
        principal.companyId,
        input.biometricUserId,
        id,
      );
      if (holder) {
        throw new AppError(
          'BIOMETRIC_ID_IN_USE',
          `Biometric User ID "${input.biometricUserId}" is already assigned to ${holder.employeeCode} (${holder.fullName}). Biometric IDs cannot be reused.`,
          409,
        );
      }
    }

    const userIdChanged = input.userId !== undefined && input.userId !== existing.userId;
    if (userIdChanged && input.userId !== null && input.userId !== undefined) {
      await this.validateUserLinkTargetInTx(
        repo,
        principal.companyId,
        input.userId,
        effectiveStatus,
        id,
      );
    }

    await this.validateMasterReferences(repo, principal.companyId, {
      branchId: input.branchId !== undefined ? input.branchId : undefined,
      departmentId: input.departmentId !== undefined ? input.departmentId : undefined,
      designationId: input.designationId !== undefined ? input.designationId : undefined,
      defaultShiftId: input.defaultShiftId !== undefined ? input.defaultShiftId : undefined,
    });

    if (
      input.reportingManagerEmployeeId !== undefined &&
      input.reportingManagerEmployeeId !== null &&
      input.reportingManagerEmployeeId !== existing.reportingManagerEmployeeId
    ) {
      await this.assertReportingManagerValidInTx(
        tx,
        repo,
        principal.companyId,
        id,
        input.reportingManagerEmployeeId,
      );
    }

    if (existing.employmentStatus !== 'exited' && effectiveStatus === 'exited' && effectiveExitDate) {
      await payrollService.acknowledgeOpenAdvancesForExitInTx(
        tx,
        principal,
        id,
        Boolean(input.acknowledgeOpenAdvances),
        requestId,
      );
      await leaveService.handleEmployeeExitInTx(
        tx as unknown as LeaveTransaction,
        principal,
        id,
        effectiveExitDate,
        requestId,
      );
    }

    const bankState = resolveBankStateForPatch(existing, input, principal.userId);

    const patch: Partial<typeof import('../../infrastructure/database/schema/hr.js').hrEmployees.$inferInsert> = {
      ...(input.employeeCode !== undefined ? { employeeCode: input.employeeCode } : {}),
      ...(input.userId !== undefined ? { userId: input.userId } : {}),
      ...(input.biometricUserId !== undefined ? { biometricUserId: input.biometricUserId } : {}),
      ...(input.fullName !== undefined ? { fullName: input.fullName } : {}),
      ...(input.workEmail !== undefined ? { workEmail: input.workEmail } : {}),
      ...(input.personalEmail !== undefined ? { personalEmail: input.personalEmail } : {}),
      ...(input.phone !== undefined ? { phone: input.phone } : {}),
      ...(input.alternatePhone !== undefined ? { alternatePhone: input.alternatePhone } : {}),
      ...(input.emergencyContactName !== undefined
        ? { emergencyContactName: input.emergencyContactName }
        : {}),
      ...(input.emergencyContactPhone !== undefined
        ? { emergencyContactPhone: input.emergencyContactPhone }
        : {}),
      ...(input.emergencyContactRelation !== undefined
        ? { emergencyContactRelation: input.emergencyContactRelation }
        : {}),
      ...(input.dateOfBirth !== undefined ? { dateOfBirth: input.dateOfBirth } : {}),
      ...(input.gender !== undefined ? { gender: input.gender } : {}),
      ...(input.currentAddress !== undefined ? { currentAddress: input.currentAddress } : {}),
      ...(input.permanentAddress !== undefined ? { permanentAddress: input.permanentAddress } : {}),
      ...(input.branchId !== undefined ? { branchId: input.branchId } : {}),
      ...(input.departmentId !== undefined ? { departmentId: input.departmentId } : {}),
      ...(input.designationId !== undefined ? { designationId: input.designationId } : {}),
      ...(input.reportingManagerEmployeeId !== undefined
        ? { reportingManagerEmployeeId: input.reportingManagerEmployeeId }
        : {}),
      ...(input.defaultShiftId !== undefined ? { defaultShiftId: input.defaultShiftId } : {}),
      ...(input.employmentType !== undefined ? { employmentType: input.employmentType } : {}),
      ...(input.employmentStatus !== undefined ? { employmentStatus: input.employmentStatus } : {}),
      ...(input.joiningDate !== undefined ? { joiningDate: input.joiningDate } : {}),
      ...(input.probationEndDate !== undefined ? { probationEndDate: input.probationEndDate } : {}),
      ...(input.confirmationDate !== undefined ? { confirmationDate: input.confirmationDate } : {}),
      ...(input.resignationDate !== undefined ? { resignationDate: input.resignationDate } : {}),
      ...(input.exitDate !== undefined ? { exitDate: input.exitDate } : {}),
      ...(input.pan !== undefined ? { pan: input.pan } : {}),
      ...(input.aadhaarLast4 !== undefined ? { aadhaarLast4: input.aadhaarLast4 } : {}),
      ...(input.pfUan !== undefined ? { pfUan: input.pfUan } : {}),
      ...(input.esicNumber !== undefined ? { esicNumber: input.esicNumber } : {}),
      ...(input.notes !== undefined ? { notes: input.notes } : {}),
      bankAccountHolderName: bankState.bankAccountHolderName,
      bankName: bankState.bankName,
      bankBranch: bankState.bankBranch,
      bankAccountNumber: bankState.bankAccountNumber,
      bankIfscCode: bankState.bankIfscCode,
      upiId: bankState.upiId,
      bankVerificationStatus: bankState.bankVerificationStatus,
      bankUpdatedByUserId: bankState.bankUpdatedByUserId,
      bankVerifiedByUserId: bankState.bankVerifiedByUserId,
      bankVerifiedAt: bankState.bankVerifiedAt,
      updatedByUserId: principal.userId,
    };

    const updated = await repo.updateEmployee(
      principal.companyId,
      id,
      input.expectedVersion,
      patch,
      new Date(),
    );
    if (!updated) {
      throw new ConflictError('Employee record changed before update. Refresh and try again.');
    }

    const changedFields = Object.entries(input)
      .filter(([key, val]) => key !== 'expectedVersion' && val !== undefined)
      .map(([key]) => key);

    await this.audit(tx, principal, requestId, auditAction, 'hr_employee', id, {
      employeeCode: updated.employeeCode,
      ...sanitizeEmployeeAuditChanges(changedFields, {
        ...(input.pan !== undefined ? { pan: updated.pan } : {}),
        ...(bankState.bankChanged ? { bankAccountNumber: updated.bankAccountNumber } : {}),
      }),
    });

    if (userIdChanged) {
      if (existing.userId) {
        await this.audit(
          tx,
          principal,
          requestId,
          'hr.employee.user_unlinked',
          'hr_employee',
          id,
          { employeeCode: updated.employeeCode, previousUserId: existing.userId },
        );
      }
      if (updated.userId) {
        await this.audit(
          tx,
          principal,
          requestId,
          'hr.employee.user_linked',
          'hr_employee',
          id,
          { employeeCode: updated.employeeCode, userId: updated.userId },
        );
      }
    }

    logger.info(
      {
        employeeId: id,
        employeeCode: updated.employeeCode,
        companyId: principal.companyId,
        changedFields,
      },
      'HR employee profile updated',
    );

    const detail = await repo.findEmployeeDetail(principal.companyId, id);
    return toEmployeeDetailDto(detail!, {
      includeSensitive: hasPermission(principal, 'hr.employee.sensitive.read'),
      includeNotes: true,
    });
  }

  async updateEmployee(
    principal: AuthenticatedPrincipal,
    id: string,
    input: Partial<HrEmployeeUpdateInput> & { expectedVersion: number },
    requestId: string,
  ) {
    return this.database.transaction((tx) =>
      this.updateEmployeeInTx(tx, principal, id, input, requestId),
    );
  }

  async verifyEmployeeBank(
    principal: AuthenticatedPrincipal,
    id: string,
    requestId: string,
  ) {
    return this.database.transaction(async (tx) => {
      const repo = createHrRepository(tx);
      const existing = await repo.findEmployeeById(principal.companyId, id);
      if (!existing) throw new NotFoundError('HR employee profile not found.');

      if (existing.bankVerificationStatus !== 'pending_verification') {
        throw new ConflictError(
          'Only bank accounts in pending_verification status can be verified.',
        );
      }

      const isSelfVerification = existing.bankUpdatedByUserId === principal.userId;
      if (isSelfVerification && !isAdministrator(principal)) {
        throw new ForbiddenError(
          'You cannot verify salary bank details that you last entered or modified.',
        );
      }
      const administratorOverride = isSelfVerification && isAdministrator(principal);

      const verified = await repo.verifyEmployeeBank(
        principal.companyId,
        id,
        principal.userId,
        new Date(),
      );
      if (!verified) {
        throw new ConflictError('Bank verification state changed before update. Refresh and try again.');
      }

      await this.audit(
        tx,
        principal,
        requestId,
        'hr.employee.bank_verified',
        'hr_employee',
        id,
        {
          employeeCode: verified.employeeCode,
          bankAccountNumberMasked: maskLast4(verified.bankAccountNumber),
          ...(administratorOverride ? { administratorOverride: true } : {}),
        },
      );

      const detail = await repo.findEmployeeDetail(principal.companyId, id);
      return toEmployeeDetailDto(detail!, {
        includeSensitive: hasPermission(principal, 'hr.employee.sensitive.read'),
        includeNotes: true,
      });
    });
  }

  // ---- KYC Documents ----
  async assertDocumentTargetExists(principal: AuthenticatedPrincipal, employeeId: string) {
    const employee = await createHrRepository(this.database).findEmployeeById(
      principal.companyId,
      employeeId,
    );
    if (!employee) throw new NotFoundError('HR employee profile not found.');
    return employee;
  }

  async listEmployeeDocuments(principal: AuthenticatedPrincipal, employeeId: string) {
    await this.assertDocumentTargetExists(principal, employeeId);
    const docs = await createHrRepository(this.database).listEmployeeDocuments(
      principal.companyId,
      employeeId,
    );
    return docs.map(toEmployeeDocumentDto);
  }

  async uploadEmployeeDocument(
    principal: AuthenticatedPrincipal,
    employeeId: string,
    input: HrDocumentUploadBodyInput,
    file: Express.Multer.File,
    requestId: string,
  ) {
    let committedStorageName: string | null = null;
    try {
      const checksumSha256 = await computeFileSha256(file.path);

      return await this.database.transaction(async (tx) => {
        const repo = createHrRepository(tx);
        const employee = await repo.findEmployeeById(principal.companyId, employeeId);
        if (!employee) throw new NotFoundError('HR employee profile not found.');

        const existingChecksum = await repo.findActiveDocumentByChecksum(
          principal.companyId,
          employeeId,
          checksumSha256,
        );
        if (existingChecksum) {
          throw new AppError(
            'DUPLICATE_UPLOAD',
            'This exact document has already been uploaded for this employee.',
            409,
          );
        }

        const relocated = await relocatePrivateUploadToSubfolder(file.filename, {
          entityName: `${employee.employeeCode}_${employee.fullName}`,
          subfolder: 'hr_kyc',
        });
        committedStorageName = relocated.storageName;

        const doc = await repo.createEmployeeDocument({
          companyId: principal.companyId,
          employeeId,
          documentType: input.documentType,
          title: input.title,
          originalName: file.originalname,
          storageName: relocated.storageName,
          mimeType: file.mimetype,
          sizeBytes: file.size,
          checksumSha256,
          issuedDate: input.issuedDate ?? null,
          expiryDate: input.expiryDate ?? null,
          isArchived: false,
          uploadedByUserId: principal.userId,
        });

        await this.audit(tx, principal, requestId, 'hr.document.uploaded', 'hr_employee', employeeId, {
          employeeCode: employee.employeeCode,
          documentId: doc.id,
          documentType: doc.documentType,
          checksumSha256,
        });

        return toEmployeeDocumentDto(doc);
      });
    } catch (error) {
      if (committedStorageName) {
        await removePrivateFile(committedStorageName).catch(() => undefined);
      } else {
        await removeStagedFile(file.filename).catch(() => undefined);
      }
      throw error;
    }
  }

  async getEmployeeDocumentForDownload(
    principal: AuthenticatedPrincipal,
    employeeId: string,
    documentId: string,
    inline: boolean,
    requestId: string,
  ) {
    const repo = createHrRepository(this.database);
    const doc = await repo.findEmployeeDocument(principal.companyId, employeeId, documentId);
    if (!doc) throw new NotFoundError('Employee KYC document not found.');

    await this.audit(
      this.database,
      principal,
      requestId,
      'hr.document.downloaded',
      'hr_employee',
      employeeId,
      {
        documentId: doc.id,
        documentType: doc.documentType,
        inline,
      },
    );

    return doc;
  }

  async archiveEmployeeDocument(
    principal: AuthenticatedPrincipal,
    employeeId: string,
    documentId: string,
    requestId: string,
  ) {
    return this.database.transaction(async (tx) => {
      const repo = createHrRepository(tx);
      const existing = await repo.findEmployeeDocument(principal.companyId, employeeId, documentId);
      if (!existing) throw new NotFoundError('Employee KYC document not found.');
      if (existing.isArchived) {
        throw new ConflictError('This document is already archived.');
      }

      const archived = await repo.archiveEmployeeDocument(principal.companyId, employeeId, documentId);
      if (!archived) {
        throw new ConflictError('Document was already archived.');
      }

      await this.audit(tx, principal, requestId, 'hr.document.archived', 'hr_employee', employeeId, {
        documentId: archived.id,
        documentType: archived.documentType,
      });

      return toEmployeeDocumentDto(archived);
    });
  }
}

export const hrService = new HrService();
