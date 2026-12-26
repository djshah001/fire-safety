import { queryOptions } from '@tanstack/react-query';
import { apiClient, type ApiEnvelope } from '@/api/client';

export type HrGender = 'male' | 'female' | 'other' | 'prefer_not_to_say';
export type HrEmploymentType =
  | 'permanent'
  | 'contract'
  | 'field_technician'
  | 'intern'
  | 'consultant';
export type HrEmploymentStatus =
  | 'active'
  | 'probation'
  | 'on_notice'
  | 'exited'
  | 'suspended';
export type HrBankVerificationStatus =
  | 'unprovided'
  | 'pending_verification'
  | 'verified';
export type HrDocumentType =
  | 'offer_letter'
  | 'appointment_letter'
  | 'pan_card'
  | 'aadhaar_card'
  | 'cancelled_cheque'
  | 'safety_certificate'
  | 'police_verification'
  | 'experience_letter'
  | 'other';

export type HrDepartment = {
  id: string;
  companyId: string;
  code: string;
  name: string;
  description: string | null;
  isActive: boolean;
  rowVersion: number;
  createdAt: string;
  updatedAt: string;
};

export type HrDesignation = {
  id: string;
  companyId: string;
  code: string;
  name: string;
  departmentId: string | null;
  departmentCode: string | null;
  departmentName: string | null;
  isActive: boolean;
  rowVersion: number;
  createdAt: string;
  updatedAt: string;
};

export type HrShift = {
  id: string;
  companyId: string;
  code: string;
  name: string;
  startTime: string;
  endTime: string;
  isOvernight: boolean;
  breakMinutes: number;
  graceMinutes: number;
  lateMarksPerHalfDay: number;
  minHalfDayMinutes: number;
  minFullDayMinutes: number;
  overtimeEligible: boolean;
  overtimeThresholdMinutes: number;
  isDefault: boolean;
  isActive: boolean;
  rowVersion: number;
  createdAt: string;
  updatedAt: string;
};

export type HrBranchLookup = {
  id: string;
  code: string;
  name: string;
};

export type HrMastersLookups = {
  departments: HrDepartment[];
  designations: HrDesignation[];
  shifts: HrShift[];
  branches: HrBranchLookup[];
};

export type HrLinkableUser = {
  id: string;
  employeeCode: string | null;
  name: string;
  email: string;
  status: 'active' | 'disabled';
};

export type HrEmployeeListItem = {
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
  employmentType: HrEmploymentType;
  employmentStatus: HrEmploymentStatus;
  joiningDate: string;
  resignationDate: string | null;
  exitDate: string | null;
  bankVerificationStatus: HrBankVerificationStatus;
  rowVersion: number;
  createdAt: string;
  updatedAt: string;
  hasLinkedUser: boolean;
  linkedUserActive: boolean;
  linkedUserEmployeeCode: string | null;
  linkedUserRowVersion: number | null;
  linkedUserEmail: string | null;
  linkedUserName: string | null;
  linkedUserCodeMismatch: boolean;
  exitedWithActiveLogin: boolean;
};

export type HrEmployeeDetail = {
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
  employmentType: HrEmploymentType;
  employmentStatus: HrEmploymentStatus;
  joiningDate: string;
  probationEndDate: string | null;
  confirmationDate: string | null;
  resignationDate: string | null;
  exitDate: string | null;
  notes?: string | null;
  rowVersion: number;
  createdAt: string;
  updatedAt: string;
  hasLinkedUser: boolean;
  linkedUserActive: boolean;
  linkedUserEmployeeCode: string | null;
  linkedUserRowVersion: number | null;
  linkedUserName: string | null;
  linkedUserEmail: string | null;
  linkedUserCodeMismatch: boolean;
  exitedWithActiveLogin: boolean;
  // Sensitive fields (omitted unless hr.employee.sensitive.read or self)
  personalEmail?: string | null;
  alternatePhone?: string | null;
  emergencyContactName?: string | null;
  emergencyContactPhone?: string | null;
  emergencyContactRelation?: string | null;
  dateOfBirth?: string | null;
  gender?: HrGender | null;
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
  bankVerificationStatus?: HrBankVerificationStatus;
  bankUpdatedByUserId?: string | null;
  bankUpdatedByName?: string | null;
  bankVerifiedByUserId?: string | null;
  bankVerifiedByName?: string | null;
  bankVerifiedAt?: string | null;
};

export type HrEmployeeDocument = {
  id: string;
  companyId: string;
  employeeId: string;
  documentType: HrDocumentType;
  title: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  checksumSha256: string;
  issuedDate: string | null;
  expiryDate: string | null;
  isArchived: boolean;
  uploadedByUserId: string | null;
  uploadedByName: string | null;
  createdAt: string;
};

export type HrEmployeeListFilters = {
  page?: number;
  pageSize?: number;
  search?: string;
  employmentStatus?: HrEmploymentStatus;
  employmentType?: HrEmploymentType;
  departmentId?: string;
  designationId?: string;
  branchId?: string;
  defaultShiftId?: string;
  hasLoginAccount?: boolean;
  bankVerificationStatus?: HrBankVerificationStatus;
  sort?: 'employeeCode' | 'fullName' | 'joiningDate' | 'employmentStatus' | 'updatedAt';
  direction?: 'asc' | 'desc';
};

export type HrEmployeeListResponse = {
  items: HrEmployeeListItem[];
  total: number;
  page: number;
  pageSize: number;
};

export type HrEmployeePayload = {
  employeeCode: string;
  userId?: string | null;
  biometricUserId?: string | null;
  fullName: string;
  workEmail?: string | null;
  personalEmail?: string | null;
  phone?: string | null;
  alternatePhone?: string | null;
  emergencyContactName?: string | null;
  emergencyContactPhone?: string | null;
  emergencyContactRelation?: string | null;
  dateOfBirth?: string | null;
  gender?: HrGender | null;
  currentAddress?: string | null;
  permanentAddress?: string | null;
  branchId?: string | null;
  departmentId?: string | null;
  designationId?: string | null;
  reportingManagerEmployeeId?: string | null;
  defaultShiftId?: string | null;
  employmentType: HrEmploymentType;
  employmentStatus: HrEmploymentStatus;
  joiningDate: string;
  probationEndDate?: string | null;
  confirmationDate?: string | null;
  resignationDate?: string | null;
  exitDate?: string | null;
  pan?: string | null;
  aadhaarLast4?: string | null;
  pfUan?: string | null;
  esicNumber?: string | null;
  bankAccountHolderName?: string | null;
  bankName?: string | null;
  bankBranch?: string | null;
  bankAccountNumber?: string | null;
  bankIfscCode?: string | null;
  upiId?: string | null;
  notes?: string | null;
  acknowledgeOpenAdvances?: boolean;
};

export function hasHrPerm(permissions: readonly string[] | undefined, code: string): boolean {
  if (!permissions) return false;
  return permissions.includes('system.access.all') || permissions.includes(code);
}

export const canManageHrEmployees = (permissions?: readonly string[]) =>
  hasHrPerm(permissions, 'hr.employee.manage');
export const canReadHrSensitive = (permissions?: readonly string[]) =>
  hasHrPerm(permissions, 'hr.employee.sensitive.read');
export const canVerifyHrBank = (permissions?: readonly string[]) =>
  hasHrPerm(permissions, 'hr.employee.bank.verify');
export const canReadHrDocuments = (permissions?: readonly string[]) =>
  hasHrPerm(permissions, 'hr.document.read');
export const canManageHrDocuments = (permissions?: readonly string[]) =>
  hasHrPerm(permissions, 'hr.document.manage');
export const canManageHrMasters = (permissions?: readonly string[]) =>
  hasHrPerm(permissions, 'hr.master.manage');

export const hrMyProfileQuery = () =>
  queryOptions({
    queryKey: ['hr', 'me'] as const,
    queryFn: async ({ signal }) => {
      const res = await apiClient.get<ApiEnvelope<{ employee: HrEmployeeDetail | null }>>(
        '/hr/me',
        { signal },
      );
      return res.data.data.employee;
    },
    staleTime: 30_000,
  });

export const hrMastersLookupsQuery = () =>
  queryOptions({
    queryKey: ['hr', 'masters', 'lookups'] as const,
    queryFn: async ({ signal }) => {
      const res = await apiClient.get<ApiEnvelope<HrMastersLookups>>('/hr/masters/lookups', {
        signal,
      });
      return res.data.data;
    },
    staleTime: 30_000,
  });

export const hrDepartmentsQuery = (includeInactive = true, search = '') =>
  queryOptions({
    queryKey: ['hr', 'masters', 'departments', { includeInactive, search }] as const,
    queryFn: async ({ signal }) => {
      const res = await apiClient.get<ApiEnvelope<{ items: HrDepartment[] }>>(
        '/hr/masters/departments',
        { params: { includeInactive, ...(search ? { search } : {}) }, signal },
      );
      return res.data.data.items;
    },
  });

export const hrDesignationsQuery = (includeInactive = true, search = '') =>
  queryOptions({
    queryKey: ['hr', 'masters', 'designations', { includeInactive, search }] as const,
    queryFn: async ({ signal }) => {
      const res = await apiClient.get<ApiEnvelope<{ items: HrDesignation[] }>>(
        '/hr/masters/designations',
        { params: { includeInactive, ...(search ? { search } : {}) }, signal },
      );
      return res.data.data.items;
    },
  });

export const hrShiftsQuery = (includeInactive = true, search = '') =>
  queryOptions({
    queryKey: ['hr', 'masters', 'shifts', { includeInactive, search }] as const,
    queryFn: async ({ signal }) => {
      const res = await apiClient.get<ApiEnvelope<{ items: HrShift[] }>>('/hr/masters/shifts', {
        params: { includeInactive, ...(search ? { search } : {}) },
        signal,
      });
      return res.data.data.items;
    },
  });

export const hrEmployeesQuery = (filters: HrEmployeeListFilters) =>
  queryOptions({
    queryKey: ['hr', 'employees', filters] as const,
    queryFn: async ({ signal }) => {
      const res = await apiClient.get<ApiEnvelope<HrEmployeeListResponse>>('/hr/employees', {
        params: filters,
        signal,
      });
      return res.data.data;
    },
  });

export const hrEmployeeDetailQuery = (employeeId?: string) =>
  queryOptions({
    queryKey: ['hr', 'employees', 'detail', employeeId ?? ''] as const,
    enabled: Boolean(employeeId),
    staleTime: 30_000,
    queryFn: async ({ signal }) => {
      const res = await apiClient.get<ApiEnvelope<{ employee: HrEmployeeDetail }>>(
        `/hr/employees/${employeeId}`,
        { signal },
      );
      return res.data.data.employee;
    },
  });

export const hrLinkableUsersQuery = (includeEmployeeId?: string, enabled = true) =>
  queryOptions({
    queryKey: ['hr', 'linkable-users', includeEmployeeId ?? ''] as const,
    enabled,
    queryFn: async ({ signal }) => {
      const res = await apiClient.get<ApiEnvelope<{ items: HrLinkableUser[] }>>(
        '/hr/employees/linkable-users',
        {
          params: includeEmployeeId ? { includeEmployeeId } : undefined,
          signal,
        },
      );
      return res.data.data.items;
    },
  });

export const hrEmployeeDocumentsQuery = (employeeId?: string, enabled = true) =>
  queryOptions({
    queryKey: ['hr', 'employees', employeeId ?? '', 'documents'] as const,
    enabled: Boolean(employeeId) && enabled,
    queryFn: async ({ signal }) => {
      const res = await apiClient.get<ApiEnvelope<{ items: HrEmployeeDocument[] }>>(
        `/hr/employees/${employeeId}/documents`,
        { signal },
      );
      return res.data.data.items;
    },
  });

export function hrEmployeeDocumentUrl(
  employeeId: string,
  documentId: string,
  inline = true,
): string {
  return apiClient.getUri({
    url: `/hr/employees/${employeeId}/documents/${documentId}/download`,
    params: inline ? { inline: 1 } : undefined,
  });
}

// ---- Mutations ----
export async function createHrEmployee(payload: HrEmployeePayload) {
  const res = await apiClient.post<ApiEnvelope<{ employee: HrEmployeeDetail }>>(
    '/hr/employees',
    payload,
  );
  return res.data.data.employee;
}

export async function updateHrEmployee(
  id: string,
  payload: Partial<HrEmployeePayload> & { expectedVersion: number },
) {
  const res = await apiClient.patch<ApiEnvelope<{ employee: HrEmployeeDetail }>>(
    `/hr/employees/${id}`,
    payload,
  );
  return res.data.data.employee;
}

export async function verifyHrEmployeeBank(id: string) {
  const res = await apiClient.post<ApiEnvelope<{ employee: HrEmployeeDetail }>>(
    `/hr/employees/${id}/bank/verify`,
    {},
  );
  return res.data.data.employee;
}

export async function archiveHrEmployeeDocument(employeeId: string, documentId: string) {
  const res = await apiClient.post<ApiEnvelope<{ document: HrEmployeeDocument }>>(
    `/hr/employees/${employeeId}/documents/${documentId}/archive`,
    {},
  );
  return res.data.data.document;
}

export async function createHrDepartment(payload: {
  code: string;
  name: string;
  description?: string | null;
}) {
  const res = await apiClient.post<ApiEnvelope<{ department: HrDepartment }>>(
    '/hr/masters/departments',
    payload,
  );
  return res.data.data.department;
}

export async function updateHrDepartment(
  id: string,
  payload: { expectedVersion: number; code?: string; name?: string; description?: string | null },
) {
  const res = await apiClient.patch<ApiEnvelope<{ department: HrDepartment }>>(
    `/hr/masters/departments/${id}`,
    payload,
  );
  return res.data.data.department;
}

export async function toggleHrDepartmentActive(
  id: string,
  expectedVersion: number,
  reason?: string,
) {
  const res = await apiClient.post<ApiEnvelope<{ department: HrDepartment }>>(
    `/hr/masters/departments/${id}/toggle-active`,
    { expectedVersion, ...(reason ? { reason } : {}) },
  );
  return res.data.data.department;
}

export async function createHrDesignation(payload: {
  code: string;
  name: string;
  departmentId?: string | null;
}) {
  const res = await apiClient.post<ApiEnvelope<{ designation: HrDesignation }>>(
    '/hr/masters/designations',
    payload,
  );
  return res.data.data.designation;
}

export async function updateHrDesignation(
  id: string,
  payload: { expectedVersion: number; code?: string; name?: string; departmentId?: string | null },
) {
  const res = await apiClient.patch<ApiEnvelope<{ designation: HrDesignation }>>(
    `/hr/masters/designations/${id}`,
    payload,
  );
  return res.data.data.designation;
}

export async function toggleHrDesignationActive(
  id: string,
  expectedVersion: number,
  reason?: string,
) {
  const res = await apiClient.post<ApiEnvelope<{ designation: HrDesignation }>>(
    `/hr/masters/designations/${id}/toggle-active`,
    { expectedVersion, ...(reason ? { reason } : {}) },
  );
  return res.data.data.designation;
}

export type HrShiftPayload = {
  code: string;
  name: string;
  startTime: string;
  endTime: string;
  isOvernight: boolean;
  breakMinutes: number;
  graceMinutes: number;
  lateMarksPerHalfDay: number;
  minHalfDayMinutes: number;
  minFullDayMinutes: number;
  overtimeEligible: boolean;
  overtimeThresholdMinutes: number;
  isDefault: boolean;
};

export async function createHrShift(payload: HrShiftPayload) {
  const res = await apiClient.post<ApiEnvelope<{ shift: HrShift }>>('/hr/masters/shifts', payload);
  return res.data.data.shift;
}

export async function updateHrShift(
  id: string,
  payload: Partial<HrShiftPayload> & { expectedVersion: number },
) {
  const res = await apiClient.patch<ApiEnvelope<{ shift: HrShift }>>(
    `/hr/masters/shifts/${id}`,
    payload,
  );
  return res.data.data.shift;
}

export async function toggleHrShiftActive(
  id: string,
  expectedVersion: number,
  reason?: string,
) {
  const res = await apiClient.post<ApiEnvelope<{ shift: HrShift }>>(
    `/hr/masters/shifts/${id}/toggle-active`,
    { expectedVersion, ...(reason ? { reason } : {}) },
  );
  return res.data.data.shift;
}
