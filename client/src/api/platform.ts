import { queryOptions } from '@tanstack/react-query';
import { apiClient, setRuntimeCsrfCookieName, type ApiEnvelope } from '@/api/client';

export type CompanyProfileKey = 'fire_relief' | 'kanha_fire_safety';
export type BrandThemeKey = 'default' | 'crimson';
export type WeekdayCode = 'Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri' | 'Sat' | 'Sun';

export type ModuleKey =
  | 'crm'
  | 'masters'
  | 'engineering'
  | 'projects'
  | 'procurement'
  | 'inventory'
  | 'execution'
  | 'quality'
  | 'finance'
  | 'amc'
  | 'hr';

export type PlatformBootstrapData = {
  companyName: string;
  tradeName: string;
  tagline: string | null;
  profileKey: CompanyProfileKey;
  themeKey?: BrandThemeKey;
  hasLogo: boolean;
  logoUrl?: string | null;
  csrfCookieName: string;
  enabledModules?: Record<ModuleKey, boolean>;
  workWeekDays?: WeekdayCode[];
  capabilities?: {
    hasLogo: boolean;
    isProductionCommercialEnabled: boolean;
  };
};

export async function fetchPlatformBootstrap(signal?: AbortSignal): Promise<PlatformBootstrapData> {
  const response = await apiClient.get<ApiEnvelope<PlatformBootstrapData>>(
    '/platform/bootstrap',
    { signal },
  );
  const data = response.data.data;
  setRuntimeCsrfCookieName(data.csrfCookieName);
  return data;
}

export const platformBootstrapQuery = (userId?: string | null) =>
  queryOptions({
    queryKey: ['platform', 'bootstrap', userId ?? 'anon'] as const,
    queryFn: ({ signal }) => fetchPlatformBootstrap(signal),
    staleTime: 60_000,
  });

export type PendingApprovalItem = {
  id: string;
  entityType:
    | 'design_package'
    | 'boq_purchase_review'
    | 'boq_admin_review'
    | 'quotation_revision'
    | 'purchase_order'
    | 'daily_progress_report'
    | 'project_delay'
    | 'project_variation'
    | 'project_expense'
    | 'customer_invoice'
    | 'vendor_bill'
    | 'amc_visit'
    | 'hr_attendance_regularization'
    | 'hr_leave_request'
    | 'hr_payroll_run'
    | 'hr_employee_advance';
  module: 'engineering' | 'procurement' | 'execution' | 'finance' | 'amc' | 'hr';
  documentNumber: string;
  title: string;
  subtitle: string;
  projectOrLeadRef: string | null;
  status: string;
  submittedByUserId: string | null;
  submittedByName: string | null;
  submittedAt: string;
  ageBusinessDays: number;
  escalationState: 'normal' | 'reminder_sent' | 'escalated';
  requiresAdminOverride: boolean;
  amount: string | null;
  currency: string | null;
  href: string;
};

export type PendingApprovalsResponse = {
  items: PendingApprovalItem[];
  countsByModule: Record<'engineering' | 'procurement' | 'execution' | 'finance' | 'amc' | 'hr', number>;
  total: number;
};

export type DashboardSummary = {
  core: {
    openLeadsCount: number;
    pendingRemindersCount: number;
    activeDesignJobsCount: number;
    activeProjectsCount: number;
    pendingApprovalsCount: number;
    escalatedApprovalsCount: number;
  };
  approvalsCountsByModule: Record<
    'engineering' | 'procurement' | 'execution' | 'finance' | 'amc' | 'hr',
    number
  >;
  store: {
    lowStockItemsCount: number;
    openMirCount: number;
    pendingPodChallansCount: number;
    discrepancyChallansCount: number;
  } | null;
  executionQuality: {
    pendingDprCount: number;
    pendingDelayVariationCount: number;
    openCriticalMajorSnagsCount: number;
    projectsReadyForHandoverCount: number;
    expiringNocCount: number;
  } | null;
  finance: {
    billableMilestonesCount: number;
    overdueInvoicesCount: number;
    overdueInvoicesAmount: string;
    overdueVendorBillsCount: number;
    overdueVendorBillsAmount: string;
  } | null;
  amc: {
    upcomingAmcVisitsCount: number;
    openBreakdownTicketsCount: number;
    expiringAmcContractsCount: number;
  } | null;
};

export const pendingApprovalsQuery = (
  moduleFilter:
    | 'all'
    | 'engineering'
    | 'procurement'
    | 'execution'
    | 'finance'
    | 'amc'
    | 'hr' = 'all',
  limit = 100,
) =>
  queryOptions({
    queryKey: ['platform', 'approvals', 'pending', { module: moduleFilter, limit }] as const,
    queryFn: async ({ signal }) => {
      const response = await apiClient.get<ApiEnvelope<PendingApprovalsResponse>>(
        '/approvals/pending',
        { params: { module: moduleFilter, limit }, signal },
      );
      return response.data.data;
    },
  });

export const dashboardSummaryQuery = () =>
  queryOptions({
    queryKey: ['platform', 'dashboard', 'summary'] as const,
    queryFn: async ({ signal }) => {
      const response = await apiClient.get<ApiEnvelope<DashboardSummary>>(
        '/dashboard/summary',
        { signal },
      );
      return response.data.data;
    },
  });

export type DocumentTreeEntry = {
  id: string;
  displayName: string;
  mimeType: string;
  sizeBytes: number | null;
  createdAt: string;
  uploadedBy: string | null;
  downloadUrl: string;
  subfolder?: string;
  folderLabel?: string;
  documentScope?: 'quality' | 'handover';
};

export type DocumentTreeFolder = {
  subfolder: string;
  label: string;
  count: number;
  files: DocumentTreeEntry[];
};

export type DocumentTreeResponse = {
  entityType: 'project' | 'customer';
  entityId: string;
  entityName: string;
  entitySlug: string;
  folders: DocumentTreeFolder[];
  activeFolder?: string | null;
  items?: DocumentTreeEntry[];
  totalCount?: number;
  page?: number;
  pageSize?: number;
};

export const projectDocumentsTreeQuery = (
  projectId?: string,
  enabled = true,
  options?: { folder?: string; page?: number; pageSize?: number },
) =>
  queryOptions({
    queryKey: [
      'projects',
      projectId ?? '',
      'documents-tree',
      options?.folder ?? 'all',
      options?.page ?? 1,
      options?.pageSize ?? 50,
    ] as const,
    enabled: Boolean(projectId) && enabled,
    queryFn: async ({ signal }) => {
      const response = await apiClient.get<ApiEnvelope<DocumentTreeResponse>>(
        `/projects/${projectId}/documents-tree`,
        {
          params: {
            ...(options?.folder ? { folder: options.folder } : {}),
            ...(options?.page ? { page: options.page } : {}),
            ...(options?.pageSize ? { pageSize: options.pageSize } : {}),
          },
          signal,
        },
      );
      return response.data.data;
    },
  });

export const customerDocumentsTreeQuery = (customerId?: string, enabled = true) =>
  queryOptions({
    queryKey: ['crm', 'customers', customerId ?? '', 'documents-tree'] as const,
    enabled: Boolean(customerId) && enabled,
    queryFn: async ({ signal }) => {
      const response = await apiClient.get<ApiEnvelope<DocumentTreeResponse>>(
        `/crm/customers/${customerId}/documents-tree`,
        { signal },
      );
      return response.data.data;
    },
  });

export type UploadPolicyKey =
  | 'companyFullLetterhead'
  | 'companyFullFooter'
  | 'companyBrochurePage'
  | 'companyLogo'
  | 'companySignature'
  | 'companyStamp'
  | 'crmAttachment'
  | 'crmImport'
  | 'masterImport'
  | 'dataExchangeImport'
  | 'boqExcelImport'
  | 'engineeringCad'
  | 'engineeringPdf'
  | 'engineeringSurvey'
  | 'projectEvidence'
  | 'vendorDocument'
  | 'publicOnboardingDocument'
  | 'financeProof'
  | 'inventoryPod'
  | 'amcVisitPhoto'
  | 'hr_kyc'
  | 'hr_attendance_photo'
  | 'hr_leave_attachment';

export type UploadPolicyEntry = {
  key: UploadPolicyKey;
  label: string;
  allowedMimeTypes: string[];
  allowedExtensions: string[];
  accept: string;
  maxFileBytes: number;
  maxFileBytesByExtension?: Record<string, number>;
  maxFiles: number;
};

export type UploadPolicyResponse = {
  policies: Record<UploadPolicyKey, UploadPolicyEntry>;
  quotas: {
    maxConcurrentPerUser: number;
    dailyMaxFilesPerUser: number;
    dailyMaxBytesPerUser: number;
  };
  avMode: 'disabled' | 'clamav' | 'hook';
};

export async function fetchUploadPolicy(signal?: AbortSignal): Promise<UploadPolicyResponse> {
  const response = await apiClient.get<ApiEnvelope<UploadPolicyResponse>>('/uploads/policy', {
    signal,
  });
  return response.data.data;
}

export const uploadPolicyQuery = () =>
  queryOptions({
    queryKey: ['platform', 'uploads', 'policy'] as const,
    queryFn: ({ signal }) => fetchUploadPolicy(signal),
    staleTime: 5 * 60_000,
    retry: 1,
  });

export type DualApprovalCountersignItem = {
  id: string;
  companyId: string;
  entityType: string;
  entityId: string;
  revisionId: string | null;
  action: string;
  amount: string | null;
  currency: string | null;
  initiatorUserId: string;
  initiatorName: string | null;
  initiatorEmail: string | null;
  status: 'pending' | 'approved' | 'rejected' | 'expired';
  countersignerUserId: string | null;
  countersignerName: string | null;
  countersignerEmail: string | null;
  initiatorReason: string;
  decisionReason: string | null;
  createdAt: string;
  decidedAt: string | null;
  expiresAt: string;
  canCountersign: boolean;
};

export const dualApprovalsQuery = (
  status: 'pending' | 'approved' | 'rejected' | 'expired' | 'all' = 'pending',
) =>
  queryOptions({
    queryKey: ['platform', 'dual-approvals', status] as const,
    queryFn: async ({ signal }) => {
      const response = await apiClient.get<
        ApiEnvelope<{ items: DualApprovalCountersignItem[] }>
      >('/approvals/dual-approvals', { params: { status }, signal });
      return response.data.data.items;
    },
  });

export async function approveDualApproval(id: string, reason: string) {
  const response = await apiClient.post<ApiEnvelope<{ countersign: DualApprovalCountersignItem }>>(
    `/approvals/dual-approvals/${id}/approve`,
    { reason },
  );
  return response.data.data.countersign;
}

export async function rejectDualApproval(id: string, reason: string) {
  const response = await apiClient.post<ApiEnvelope<{ countersign: DualApprovalCountersignItem }>>(
    `/approvals/dual-approvals/${id}/reject`,
    { reason },
  );
  return response.data.data.countersign;
}
