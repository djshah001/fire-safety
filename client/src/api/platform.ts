import { queryOptions } from '@tanstack/react-query';
import { apiClient, type ApiEnvelope } from '@/api/client';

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
    | 'amc_visit';
  module: 'engineering' | 'procurement' | 'execution' | 'finance' | 'amc';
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
  countsByModule: Record<'engineering' | 'procurement' | 'execution' | 'finance' | 'amc', number>;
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
    'engineering' | 'procurement' | 'execution' | 'finance' | 'amc',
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
  moduleFilter: 'all' | 'engineering' | 'procurement' | 'execution' | 'finance' | 'amc' = 'all',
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
};

export const projectDocumentsTreeQuery = (projectId?: string, enabled = true) =>
  queryOptions({
    queryKey: ['projects', projectId ?? '', 'documents-tree'] as const,
    enabled: Boolean(projectId) && enabled,
    queryFn: async ({ signal }) => {
      const response = await apiClient.get<ApiEnvelope<DocumentTreeResponse>>(
        `/projects/${projectId}/documents-tree`,
        { signal },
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
