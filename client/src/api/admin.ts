import { queryOptions } from '@tanstack/react-query';
import type {
  BrochurePlacement,
  CompanyQuotationSettings,
  PdfDocumentLabelsConfig,
  PdfDocumentTitlesConfig,
  PdfHeaderMode,
  PdfRepeatMode,
  PdfTemplateStyle,
  PdfTermsPlacement,
  QuotationPdfColumnsConfig,
  QuotationPricingMode,
} from '@fire-safety/shared/pdf-templates';
import { apiClient, type ApiEnvelope } from '@/api/client';
import type { WeekdayCode } from '@/api/platform';

export type Employee = {
  id: string;
  employeeCode: string | null;
  name: string;
  email: string;
  status: 'active' | 'disabled';
  mustChangePassword: boolean;
  rowVersion: number;
  lastLoginAt: string | null;
  isOnLeave?: boolean;
  leaveStartDate?: string | null;
  leaveEndDate?: string | null;
  coveringEmployeeId?: string | null;
  leaveReason?: string | null;
  roles: Array<{ id: string; code: string; name: string }>;
};

export type EmployeeWorkload = {
  employee: {
    id: string;
    name: string;
    email: string;
    status: 'active' | 'disabled';
    rowVersion: number;
    isOnLeave: boolean;
    leaveStartDate: string | null;
    leaveEndDate: string | null;
    coveringEmployeeId: string | null;
    leaveReason: string | null;
  };
  workload: {
    leads: Array<{ id: string; leadNumber: string; inquiryName: string; stage: string; rowVersion: number }>;
    reminders: Array<{ id: string; ruleId: string; leadId: string; leadNumber: string; title: string; dueAt: string }>;
    designHeadJobs: Array<{ id: string; title: string; status: string }>;
    designEngineerJobs: Array<{ id: string; title: string; status: string }>;
    boqReviews: Array<{ id: string; designJobId: string; jobTitle: string; revisionNumber: number; title: string; status: string }>;
  };
};

export type Role = {
  id: string;
  code: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  isActive: boolean;
  rowVersion: number;
  permissionCodes: string[];
};

export type Permission = { code: string; description: string };

export const employeesQuery = (filters: { search?: string; status?: 'active' | 'disabled'; page?: number; pageSize?: number; sort?: 'name' | 'email' | 'status' | 'lastLoginAt'; direction?: 'asc' | 'desc' } = {}) => queryOptions({
  queryKey: ['admin', 'employees', filters] as const,
  queryFn: async ({ signal }) => {
    const response = await apiClient.get<ApiEnvelope<{
      items: Employee[]; total: number; page: number; pageSize: number;
    }>>('/admin/users', { params: filters, signal });
    return response.data.data;
  },
});

export const rolesQuery = (includeInactive = false) => queryOptions({
  queryKey: ['admin', 'roles', { includeInactive }] as const,
  queryFn: async ({ signal }) => {
    const response = await apiClient.get<ApiEnvelope<{ items: Role[] }>>('/admin/roles', {
      params: includeInactive ? { includeInactive: true } : undefined,
      signal,
    });
    return response.data.data.items;
  },
});

export const permissionsQuery = queryOptions({
  queryKey: ['admin', 'permissions'] as const,
  queryFn: async ({ signal }) => {
    const response = await apiClient.get<ApiEnvelope<{ items: Permission[] }>>('/admin/permissions', { signal });
    return response.data.data.items;
  },
});

export async function createEmployee(input: {
  employeeCode?: string;
  name: string;
  email: string;
  temporaryPassword: string;
  roleIds: string[];
}) {
  const response = await apiClient.post<ApiEnvelope<{ user: Employee }>>('/admin/users', input);
  return response.data.data.user;
}

export async function changeEmployeeAccess(input: {
  employee: Employee;
  action: 'disable' | 'enable';
  reason: string;
}) {
  const response = await apiClient.post<ApiEnvelope<{ user: Employee }>>(
    `/admin/users/${input.employee.id}/${input.action}`,
    { rowVersion: input.employee.rowVersion, reason: input.reason },
  );
  return response.data.data.user;
}

export async function resetEmployeePassword(input: {
  employee: Employee;
  temporaryPassword: string;
  reason: string;
}) {
  const response = await apiClient.post<ApiEnvelope<{ user: Employee }>>(
    `/admin/users/${input.employee.id}/reset-password`,
    {
      rowVersion: input.employee.rowVersion,
      temporaryPassword: input.temporaryPassword,
      reason: input.reason,
    },
  );
  return response.data.data.user;
}

export async function updateAdminEmployeeDetails(
  userId: string,
  input: Record<string, unknown>,
) {
  const response = await apiClient.patch<ApiEnvelope<{ user: Employee; employee: unknown }>>(
    `/admin/users/${userId}/admin-details`,
    input,
  );
  return response.data.data;
}

export async function replaceEmployeeRoles(input: {
  employee: Employee; roleIds: string[]; reason: string;
}) {
  const response = await apiClient.put<ApiEnvelope<{ user: Employee }>>(
    `/admin/users/${input.employee.id}/roles`,
    { rowVersion: input.employee.rowVersion, roleIds: input.roleIds, reason: input.reason },
  );
  return response.data.data.user;
}

export async function createRole(input: {
  code: string; name: string; description?: string; permissionCodes: string[];
}) {
  const response = await apiClient.post<ApiEnvelope<{ role: Role }>>('/admin/roles', input);
  return response.data.data.role;
}

export async function updateRole(input: {
  role: Role; name: string; description?: string; permissionCodes: string[]; reason: string;
}) {
  const response = await apiClient.put<ApiEnvelope<{ role: Role }>>(`/admin/roles/${input.role.id}`, {
    expectedVersion: input.role.rowVersion,
    name: input.name,
    description: input.description,
    permissionCodes: input.permissionCodes,
    reason: input.reason,
  });
  return response.data.data.role;
}

export async function updateRolePermissions(input: {
  role: Role; permissionCodes: string[]; reason: string;
}) {
  const response = await apiClient.put<ApiEnvelope<{ role: Role }>>(
    `/admin/roles/${input.role.id}/permissions`,
    { expectedVersion: input.role.rowVersion, permissionCodes: input.permissionCodes, reason: input.reason },
  );
  return response.data.data.role;
}

export async function deactivateRole(input: { role: Role; reason: string }) {
  const response = await apiClient.post<ApiEnvelope<{ role: Role }>>(
    `/admin/roles/${input.role.id}/deactivate`,
    { expectedVersion: input.role.rowVersion, reason: input.reason },
  );
  return response.data.data.role;
}

export const employeeWorkloadQuery = (employeeId?: string) => queryOptions({
  queryKey: ['admin', 'employee', employeeId, 'workload'] as const,
  enabled: Boolean(employeeId),
  queryFn: async ({ signal }) => {
    const response = await apiClient.get<ApiEnvelope<EmployeeWorkload>>(
      `/admin/employees/${employeeId}/active-workload`,
      { signal },
    );
    return response.data.data;
  },
});

export async function submitEmployeeLeaveHandover(
  employeeId: string,
  input: {
    rowVersion: number;
    leaveStartDate: string;
    leaveEndDate?: string;
    coveringEmployeeId: string;
    leaveReason: string;
    reassignLeads: boolean;
    reassignReminders: boolean;
    reassignDesignHeadJobs: boolean;
    reassignDesignEngineerJobs: boolean;
    reassignBoqReviews: boolean;
  },
) {
  const response = await apiClient.post<ApiEnvelope<{
    user: Employee;
    reassigned: {
      leads: number;
      reminders: number;
      designHeadJobs: number;
      designEngineerJobs: number;
      boqReviews: number;
    };
  }>>(`/admin/employees/${employeeId}/leave-handover`, input);
  return response.data.data;
}

export async function returnEmployeeFromLeave(
  employeeId: string,
  input: { rowVersion: number; notes?: string },
) {
  const response = await apiClient.post<ApiEnvelope<{ user: Employee }>>(
    `/admin/employees/${employeeId}/return-from-leave`,
    input,
  );
  return response.data.data.user;
}

export type FullEmployeeWorkload = EmployeeWorkload['workload'] & {
  amcContractsManaged: Array<{ id: string; amcNumber: string; status: string; customerName: string }>;
  amcContractsDefaultTech: Array<{ id: string; amcNumber: string; status: string; customerName: string }>;
  amcVisits: Array<{ id: string; visitNumber: string; amcContractId: string; scheduledDate: string; status: string }>;
  amcTickets: Array<{ id: string; ticketNumber: string; amcContractId: string; priority: string; status: string }>;
};

export const employeeFullWorkloadQuery = (employeeId?: string) =>
  queryOptions({
    queryKey: ['admin', 'employee', employeeId, 'workload-full'] as const,
    enabled: Boolean(employeeId),
    queryFn: async ({ signal }) => {
      const response = await apiClient.get<ApiEnvelope<{ workload: FullEmployeeWorkload }>>(
        `/admin/employees/${employeeId}/workload-full`,
        { signal },
      );
      return response.data.data.workload;
    },
  });

export async function deactivateEmployeeWithHandover(
  employeeId: string,
  input: {
    rowVersion: number;
    reason: string;
    reassignToUserId?: string;
    forceUnassign?: boolean;
  },
) {
  const response = await apiClient.post<ApiEnvelope<{ user: Employee; reassignedCount: number }>>(
    `/admin/employees/${employeeId}/deactivate`,
    input,
  );
  return response.data.data;
}

export type BranchRecord = {
  id: string;
  companyId: string;
  code: string;
  name: string;
  isActive: boolean;
  rowVersion: number;
  createdAt: string;
  updatedAt: string;
};

export const branchesQuery = (includeInactive = true) =>
  queryOptions({
    queryKey: ['admin', 'branches', { includeInactive }] as const,
    queryFn: async ({ signal }) => {
      const response = await apiClient.get<ApiEnvelope<{ items: BranchRecord[] }>>(
        '/admin/branches',
        { params: { includeInactive }, signal },
      );
      return response.data.data.items;
    },
  });

export async function createBranch(input: { code: string; name: string }) {
  const response = await apiClient.post<ApiEnvelope<{ branch: BranchRecord }>>(
    '/admin/branches',
    input,
  );
  return response.data.data.branch;
}

export async function updateBranch(
  branchId: string,
  input: { expectedVersion: number; code?: string; name?: string; isActive?: boolean },
) {
  const response = await apiClient.patch<ApiEnvelope<{ branch: BranchRecord }>>(
    `/admin/branches/${branchId}`,
    input,
  );
  return response.data.data.branch;
}

export type AuditLogEntry = {
  id: string;
  actorUserId: string | null;
  actorName: string | null;
  actorEmail: string | null;
  action: string;
  targetType: string;
  targetId: string;
  requestId: string;
  metadata: Record<string, unknown> | null;
  occurredAt: string;
};

export const auditLogsQuery = (filters: {
  actorUserId?: string;
  targetType?: string;
  action?: string;
  administratorOverrideOnly?: boolean;
  fromDate?: string;
  toDate?: string;
  search?: string;
  page?: number;
  pageSize?: number;
} = {}) =>
  queryOptions({
    queryKey: ['admin', 'audit-logs', filters] as const,
    queryFn: async ({ signal }) => {
      const response = await apiClient.get<
        ApiEnvelope<{ items: AuditLogEntry[]; total: number; page: number; pageSize: number }>
      >('/admin/audit-logs', { params: filters, signal });
      return response.data.data;
    },
  });

export type MonthlyOverrideReport = {
  companyId: string;
  month: string;
  windowStartIso: string;
  windowEndExclusiveIso: string;
  totalOverrides: number;
  byActor: Array<{
    actorUserId: string | null;
    actorName: string;
    actorEmail: string | null;
    count: number;
  }>;
  byAction: Array<{
    action: string;
    count: number;
  }>;
  rows: Array<{
    id: string;
    occurredAt: string;
    istTimestamp: string;
    actorUserId: string | null;
    actorName: string | null;
    actorEmail: string | null;
    action: string;
    targetType: string;
    targetId: string | null;
    reason: string | null;
    requestId: string;
  }>;
};

export const monthlyOverrideReportQuery = (month?: string) =>
  queryOptions({
    queryKey: ['admin', 'audit-logs', 'override-report', month ?? 'latest-completed'] as const,
    queryFn: async ({ signal }) => {
      const response = await apiClient.get<ApiEnvelope<{ report: MonthlyOverrideReport }>>(
        '/admin/audit-logs/override-report',
        { params: { month: month || undefined, format: 'json' }, signal },
      );
      return response.data.data.report;
    },
  });

export async function downloadOverrideReport(month: string | undefined, format: 'csv' | 'xlsx') {
  const response = await apiClient.get<Blob>('/admin/audit-logs/override-report', {
    params: { month: month || undefined, format },
    responseType: 'blob',
  });
  return response.data;
}

export type OutboxJobRecord = {
  id: string;
  type: string;
  status: 'pending' | 'processing' | 'completed' | 'failed' | 'cancelled';
  attempts: number;
  maxAttempts: number;
  dueAt: string;
  completedAt: string | null;
  lastError: string | null;
  dedupKey: string;
  createdAt: string;
  updatedAt: string;
};

export const outboxJobsQuery = (filters: {
  status?: 'all' | 'pending' | 'processing' | 'completed' | 'failed' | 'cancelled';
  type?: string;
  search?: string;
  page?: number;
  pageSize?: number;
} = {}) =>
  queryOptions({
    queryKey: ['admin', 'jobs', filters] as const,
    queryFn: async ({ signal }) => {
      const response = await apiClient.get<
        ApiEnvelope<{
          items: OutboxJobRecord[];
          total: number;
          summary: { pending: number; processing: number; failed: number; completed: number; cancelled: number };
          page: number;
          pageSize: number;
        }>
      >('/admin/jobs', { params: filters, signal });
      return response.data.data;
    },
  });

export async function retryOutboxJob(jobId: string) {
  const response = await apiClient.post<ApiEnvelope<{ job: OutboxJobRecord }>>(
    `/admin/jobs/${jobId}/retry`,
  );
  return response.data.data.job;
}

export type CompanyCommercialSettings = {
  id: string;
  companyId: string;
  legalName: string | null;
  tradeName: string | null;
  tagline: string | null;
  addressLine: string | null;
  gstin: string | null;
  pan: string | null;
  contactPhone: string | null;
  contactEmail: string | null;
  bankAccountDetailsJson: {
    bankName?: string;
    accountName?: string;
    accountNumber?: string;
    ifscCode?: string;
    branchName?: string;
    upiId?: string;
  };
  fullLetterheadStorageName?: string | null;
  fullFooterStorageName?: string | null;
  brochureStorageName?: string | null;
  logoStorageName: string | null;
  signatureStorageName: string | null;
  stampStorageName: string | null;
  quotationSettingsJsonb?: CompanyQuotationSettings;
  isProductionCommercialEnabled: boolean;
  documentNumberPrefix: string;
  defaultSupervisorUserId: string | null;
  adminOverrideDualApprovalThreshold: string | null;
  defaultMarkupBasis?: 'supply_and_labour' | 'supply_only';
  rowVersion: number;
  updatedAt: string;
};

export const companySettingsQuery = () =>
  queryOptions({
    queryKey: ['admin', 'company-settings'] as const,
    queryFn: async ({ signal }) => {
      const response = await apiClient.get<ApiEnvelope<{ settings: CompanyCommercialSettings }>>(
        '/admin/company-settings',
        { signal },
      );
      return response.data.data.settings;
    },
  });

export async function updateCompanySettings(input: {
  expectedVersion: number;
  legalName?: string | null;
  tradeName?: string | null;
  tagline?: string | null;
  addressLine?: string | null;
  gstin?: string | null;
  pan?: string | null;
  contactPhone?: string | null;
  contactEmail?: string | null;
  bankAccountDetailsJson: CompanyCommercialSettings['bankAccountDetailsJson'];
  isProductionCommercialEnabled: boolean;
  documentNumberPrefix: string;
  defaultSupervisorUserId?: string | null;
  adminOverrideDualApprovalThreshold?: string | null;
}) {
  const response = await apiClient.put<ApiEnvelope<{ settings: CompanyCommercialSettings }>>(
    '/admin/company-settings',
    input,
  );
  return response.data.data.settings;
}

export type BrandingSlot =
  | 'full_letterhead'
  | 'full_footer'
  | 'brochure_page'
  | 'logo'
  | 'signature'
  | 'stamp';

export type QuotationParentPricingMode = QuotationPricingMode;
export type {
  BrochurePlacement,
  CompanyQuotationSettings,
  PdfDocumentLabelsConfig,
  PdfDocumentTitlesConfig,
  PdfHeaderMode,
  PdfRepeatMode,
  PdfTemplateStyle,
  PdfTermsPlacement,
  QuotationPdfColumnsConfig,
};

export type CompanyDocumentBranding = {
  expectedVersion: number;
  hasFullLetterhead: boolean;
  hasFullFooter?: boolean;
  hasBrochurePage?: boolean;
  hasLogo: boolean;
  hasSignature: boolean;
  hasStamp: boolean;
  fullLetterheadStorageName: string | null;
  fullFooterStorageName?: string | null;
  brochureStorageName?: string | null;
  logoStorageName: string | null;
  signatureStorageName: string | null;
  stampStorageName: string | null;
  quotationSettings: CompanyQuotationSettings;
};

export async function uploadCompanyLogo(file: File) {
  const form = new FormData();
  form.append('logo', file);
  const response = await apiClient.post<ApiEnvelope<{ settings: CompanyCommercialSettings }>>(
    '/admin/company-settings/logo',
    form,
  );
  return response.data.data.settings;
}

export const companyDocumentBrandingQuery = () =>
  queryOptions({
    queryKey: ['admin', 'company-settings', 'document-branding'] as const,
    queryFn: async ({ signal }) => {
      const response = await apiClient.get<ApiEnvelope<{ branding: CompanyDocumentBranding }>>(
        '/admin/company-settings/document-branding',
        { signal },
      );
      return response.data.data.branding;
    },
  });

export async function updateDocumentBranding(
  input: CompanyQuotationSettings & { expectedVersion?: number },
) {
  const response = await apiClient.put<ApiEnvelope<{ branding: CompanyDocumentBranding }>>(
    '/admin/company-settings/document-branding',
    input,
  );
  return response.data.data.branding;
}

export async function uploadCompanyBrandingImage(slot: BrandingSlot, file: File) {
  const form = new FormData();
  form.append('file', file);
  const response = await apiClient.post<
    ApiEnvelope<{ settings: CompanyCommercialSettings; branding: CompanyDocumentBranding }>
  >(`/admin/company-settings/branding/${slot}`, form);
  return response.data.data;
}

export async function removeCompanyBrandingImage(slot: BrandingSlot) {
  const response = await apiClient.delete<ApiEnvelope<{ branding: CompanyDocumentBranding }>>(
    `/admin/company-settings/branding/${slot}`,
  );
  return response.data.data.branding;
}

export type HolidayType = 'national' | 'regional' | 'company';

export type HolidayRecord = {
  id: string;
  companyId: string;
  holidayDate: string;
  name: string;
  holidayType: HolidayType;
  isActive: boolean;
  notes: string | null;
  rowVersion: number;
  createdByUserId: string | null;
  updatedByUserId: string | null;
  createdAt: string;
  updatedAt: string;
};

export type HolidaysListResponse = {
  items: HolidayRecord[];
  availableYears: number[];
  workWeekDays: WeekdayCode[];
};

export const adminHolidaysQuery = (year?: number | null, includeInactive = true) =>
  queryOptions({
    queryKey: ['admin', 'holidays', { year: year ?? null, includeInactive }] as const,
    queryFn: async ({ signal }) => {
      const params: Record<string, string | number | boolean> = { includeInactive };
      if (year !== undefined && year !== null) {
        params.year = year;
      }
      const response = await apiClient.get<ApiEnvelope<HolidaysListResponse>>(
        '/admin/holidays',
        { params, signal },
      );
      return response.data.data;
    },
  });

export async function createHoliday(input: {
  holidayDate: string;
  name: string;
  holidayType: HolidayType;
  notes?: string | null;
}) {
  const response = await apiClient.post<ApiEnvelope<{ holiday: HolidayRecord }>>(
    '/admin/holidays',
    input,
  );
  return response.data.data.holiday;
}

export async function updateHoliday(
  holidayId: string,
  input: {
    expectedVersion: number;
    holidayDate?: string;
    name?: string;
    holidayType?: HolidayType;
    notes?: string | null;
    isActive?: boolean;
  },
) {
  const response = await apiClient.patch<ApiEnvelope<{ holiday: HolidayRecord }>>(
    `/admin/holidays/${holidayId}`,
    input,
  );
  return response.data.data.holiday;
}

export async function seedDefaultHolidays(year: 2026 | 2027) {
  const response = await apiClient.post<ApiEnvelope<{ insertedCount: number; skippedCount: number }>>(
    '/admin/holidays/seed-defaults',
    { year },
  );
  return response.data.data;
}
