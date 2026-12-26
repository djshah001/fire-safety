import { queryOptions } from '@tanstack/react-query';
import { apiClient, type ApiEnvelope } from '@/api/client';

export type ProjectStatus =
  | 'started'
  | 'on_hold'
  | 'completed'
  | 'dlp_reopened'
  | 'commercial_closed'
  | 'cancelled';
export type CommercialState = 'unawarded' | 'quoted' | 'awarded' | 'lost' | 'on_hold';
export type Project = {
  id: string;
  projectNumber: string;
  title: string;
  status: ProjectStatus;
  billingMode?: 'payment_schedule' | 'legacy_milestone';
  startDate: string;
  targetCompletionDate: string;
  rowVersion: number;
  commercialState: CommercialState;
  customerName: string;
  siteName: string;
  updatedAt: string;
};
export type ProjectDetail = {
  project: Project & {
    opportunityId: string;
    customerId: string;
    siteId: string;
    startReason: string;
    startedByUserId: string;
    manualFulfillmentPlan?: boolean;
    dlpRemediationSnapshotsJsonb?: Array<Record<string, unknown>>;
    createdAt: string;
  };
  members: Array<{ userId: string; role: string; name: string; email: string; createdAt: string }>;
  designBaseline: null | {
    id: string;
    designJobId: string;
    designRevisionId: string;
    designRevisionNumber: number;
    designTitle: string;
    boqRevisionId: string | null;
    customerEvidence: string;
    createdAt: string;
  };
  commercialBaseline: null | {
    id: string;
    quotationRevisionId: string;
    quotationRevisionNumber: number;
    customerEvidence: string;
    customerOrderReference: string | null;
    originalContractValue: string | null;
    variationCostDelta: string;
    revisedContractValue: string | null;
    contractualCompletionDate?: string | null;
    ldEnabled?: boolean;
    ldRatePercentPerWeek?: string;
    ldCapPercent?: string;
    retentionPercent?: string;
    quotationGrandTotal: string | null;
    acceptedAt: string;
  };
  accessScope?: {
    isMember: boolean;
    isAdmin: boolean;
    hasDelegateAccess: boolean;
    hasFinanceCrossAccess: boolean;
    hasStoreCrossAccess: boolean;
    visibleTabs: string[];
  };
};
type Page<T> = { items: T[]; total: number; page: number; pageSize: number };

export const projectsQuery = (filters: { search?: string; status?: ProjectStatus; commercialState?: CommercialState; page: number; pageSize: number; sort: 'projectNumber' | 'title' | 'status' | 'startDate' | 'targetCompletionDate' | 'createdAt'; direction: 'asc' | 'desc' }) => queryOptions({ queryKey: ['projects', 'list', filters] as const, queryFn: async ({ signal }) => (await apiClient.get<ApiEnvelope<Page<Project>>>('/projects', { params: filters, signal })).data.data });
export const projectQuery = (projectId?: string) => queryOptions({ queryKey: ['projects', 'detail', projectId] as const, enabled: Boolean(projectId), queryFn: async ({ signal }) => (await apiClient.get<ApiEnvelope<ProjectDetail>>(`/projects/${projectId}`, { signal })).data.data });

export type ProjectWorkspaceSummary = {
  projectId: string;
  pendingReviewsCount: number | null;
  pendingReviewsBreakdown: null | {
    dpr: number | null;
    delays: number | null;
    variations: number | null;
    expenses: number | null;
    quality: number | null;
  };
  overdueMilestonesCount: number | null;
  openCriticalMajorSnagsCount: number | null;
  readyToInvoiceMilestonesCount: number | null;
  handoverReadiness: null | {
    acceptedDocsCount: number;
    totalRequiredDocs: number;
    docsAcceptedCount: number;
    docsRequiredCount: number;
    testsVerifiedCount: number;
    testsRequiredCount: number;
    openSnagsCount: number;
    openBlockersCount: number;
    blockers: string[];
    isReadyForOperationalCompletion: boolean;
    status: string;
  };
};

export const projectWorkspaceSummaryQuery = (projectId?: string, enabled = true) =>
  queryOptions({
    queryKey: ['projects', projectId ?? '', 'workspace-summary'] as const,
    enabled: Boolean(projectId) && enabled,
    queryFn: async ({ signal }) =>
      (await apiClient.get<ApiEnvelope<ProjectWorkspaceSummary>>(`/projects/${projectId}/workspace-summary`, { signal })).data.data,
  });

export type AcceptedQuotationSummary = {
  revisionId: string;
  revisionNumber: number;
  title: string;
  currency: string;
  grandTotal: string;
  cashPercentage?: string;
  nonCashPercentage?: string;
  paymentTerms?: string | null;
  decisionId: string;
  evidenceReference: string;
  customerOrderReference: string | null;
  recordedAt: string;
};

export type ProjectStartOptions = {
  context: { designJobId: string; opportunityId: string; customerId: string; siteId: string | null; siteName: string | null; siteStatus: 'active' | 'inactive' | null; customerName: string; title: string; commercialState: CommercialState };
  designRevisions: Array<{ id: string; revisionNumber: number; title: string; decisionId: string; evidenceReference: string }>;
  boqRevisions: Array<{ id: string; revisionNumber: number; title: string; designRevisionId: string }>;
  acceptedQuotation: AcceptedQuotationSummary | null;
  eligibleMembers: Array<{ id: string; name: string; email: string; isOnLeave?: boolean }>;
  existingProjectId: string | null;
};
export const projectStartOptionsQuery = (jobId?: string, enabled = true) => queryOptions({ queryKey: ['projects', 'start-options', jobId] as const, enabled: Boolean(jobId) && enabled, queryFn: async ({ signal }) => (await apiClient.get<ApiEnvelope<ProjectStartOptions>>(`/projects/start-options/${jobId}`, { signal })).data.data });
export async function startProject(
  jobId: string,
  input: {
    title: string;
    designRevisionId: string;
    boqRevisionId?: string;
    manualFulfillmentPlan?: boolean;
    projectManagerUserId: string;
    memberUserIds: string[];
    startDate: string;
    targetCompletionDate: string;
    contractualCompletionDate?: string;
    ldEnabled?: boolean;
    ldRatePercentPerWeek?: string;
    ldCapPercent?: string;
    retentionPercent?: string;
    startReason: string;
    allowBackdateOverride?: boolean;
    backdateOverrideReason?: string;
    billingMode?: 'payment_schedule' | 'legacy_milestone';
    selectedPackIds?: string[];
    paceFactor?: number;
    paymentScheduleRows?: Array<{
      title: string;
      billingPercentage: string;
      triggerType: 'on_project_start' | 'on_milestone_complete' | 'on_gate_verified' | 'variation';
      linkedMilestoneId?: string | null;
      requiredGateType?: 'pod_delivery' | 'noc_accepted' | 'handover_certified' | null;
      nonCashAmount?: string;
      cashAmount?: string;
    }>;
    scopedSiteStructureIds?: string[];
    scopedSiteFloorIds?: string[];
    markSingleArea?: boolean;
    idempotencyKey: string;
  },
) {
  return (await apiClient.post<ApiEnvelope<ProjectDetail>>(`/projects/from-design/${jobId}`, input)).data.data;
}

export type ProjectLocationFloor = {
  id: string;
  companyId: string;
  projectId: string;
  projectStructureId: string;
  siteFloorId: string;
  nameSnapshot: string;
  floorType: string;
  levelIndex: number;
  sortOrder: number;
  isInScope: boolean;
  metrics: {
    dprCount: number;
    mirCount: number;
    openPunchCount: number;
    inspectionCount: number;
    verifiedTestCount: number;
  };
};

export type ProjectLocationStructure = {
  id: string;
  companyId: string;
  projectId: string;
  siteStructureId: string;
  nameSnapshot: string;
  structureType: string;
  sortOrder: number;
  isInScope: boolean;
  floors: ProjectLocationFloor[];
};

export type ProjectLocationsResponse = {
  projectId: string;
  siteId: string;
  canManageScope: boolean;
  summary: {
    inScopeStructures: number;
    inScopeTowers: number;
    inScopeFloors: number;
    siteStructuresCount: number;
    siteFloorsCount: number;
  };
  structures: ProjectLocationStructure[];
};

export const projectLocationsQuery = (projectId?: string) =>
  queryOptions({
    queryKey: ['projects', projectId ?? '', 'locations'] as const,
    enabled: Boolean(projectId),
    queryFn: async ({ signal }) =>
      (
        await apiClient.get<ApiEnvelope<ProjectLocationsResponse>>(
          `/projects/${projectId}/locations`,
          { signal },
        )
      ).data.data,
  });

export async function syncProjectLocations(
  projectId: string,
  input: { inScopeStructureIds?: string[]; inScopeFloorIds?: string[] } = {},
) {
  return (
    await apiClient.post<ApiEnvelope<ProjectLocationsResponse>>(
      `/projects/${projectId}/locations/sync`,
      input,
    )
  ).data.data;
}

export async function previewDesignJobPacks(
  jobId: string,
  input: { packIds: string[]; anchorStartDate: string; paceFactor?: number },
) {
  return (
    await apiClient.post<
      ApiEnvelope<{
        preview: import('./execution').PackSchedulePreview;
      }>
    >(`/projects/from-design/${jobId}/packs/preview`, input)
  ).data.data.preview;
}

export type ProjectPrivateFileCategory =
  | 'expense_receipt'
  | 'inspection_photo'
  | 'test_certificate'
  | 'punch_photo'
  | 'handover_clearance'
  | 'handover_noc'
  | 'handover_completion'
  | 'pod_photo'
  | 'eot_evidence'
  | 'variation_evidence'
  | 'general';

export type ProjectPrivateFile = {
  id: string;
  projectId: string;
  category: ProjectPrivateFileCategory;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  downloadUrl: string;
  uploadedByUserId: string;
  createdAt: string;
};

export function projectPrivateFileDownloadUrl(projectId: string, fileId: string): string {
  return `/api/v1/projects/${projectId}/files/${fileId}`;
}

export const projectPrivateFilesQuery = (
  projectId?: string,
  category?: ProjectPrivateFileCategory,
) =>
  queryOptions({
    queryKey: ['projects', projectId, 'files', category ?? 'all'] as const,
    enabled: Boolean(projectId),
    queryFn: async ({ signal }) =>
      (
        await apiClient.get<ApiEnvelope<{ items: ProjectPrivateFile[] }>>(
          `/projects/${projectId}/files`,
          { params: category ? { category } : undefined, signal },
        )
      ).data.data.items,
  });

export async function uploadProjectPrivateFile(
  projectId: string,
  category: ProjectPrivateFileCategory,
  file: File,
  options?: { idempotencyKey?: string },
): Promise<ProjectPrivateFile> {
  const formData = new FormData();
  formData.append('category', category);
  formData.append('file', file);
  return (
    await apiClient.post<ApiEnvelope<{ file: ProjectPrivateFile }>>(
      `/projects/${projectId}/files`,
      formData,
      {
        params: { category },
        headers: {
          'Content-Type': 'multipart/form-data',
          ...(options?.idempotencyKey ? { 'X-Idempotency-Key': options.idempotencyKey } : {}),
        },
      },
    )
  ).data.data.file;
}

export async function updateProjectStatus(
  projectId: string,
  input: { status: 'on_hold' | 'started' | 'cancelled'; reason: string; expectedVersion: number },
) {
  return (
    await apiClient.post<ApiEnvelope<ProjectDetail>>(
      `/projects/${projectId}/status`,
      input,
    )
  ).data.data;
}

export async function reopenProjectDlp(
  projectId: string,
  input: { reason: string; expectedVersion: number },
) {
  return (
    await apiClient.post<ApiEnvelope<ProjectDetail>>(
      `/projects/${projectId}/reopen-dlp`,
      input,
    )
  ).data.data;
}

export async function closeProjectDlp(
  projectId: string,
  input: { notes?: string; expectedVersion: number },
) {
  return (
    await apiClient.post<ApiEnvelope<ProjectDetail>>(
      `/projects/${projectId}/close-dlp`,
      input,
    )
  ).data.data;
}

export type EligibleMember = { id: string; name: string; email: string };
export const eligibleProjectMembersQuery = (projectId?: string, enabled = true) =>
  queryOptions({
    queryKey: ['projects', 'eligible-members', projectId] as const,
    enabled: Boolean(projectId) && enabled,
    queryFn: async ({ signal }) =>
      (await apiClient.get<ApiEnvelope<EligibleMember[]>>(`/projects/${projectId}/eligible-members`, { signal })).data.data,
  });

export async function addProjectMember(projectId: string, input: { userId: string; role?: string }) {
  return (await apiClient.post<ApiEnvelope<ProjectDetail>>(`/projects/${projectId}/members`, input)).data.data;
}

export async function removeProjectMember(
  projectId: string,
  userId: string,
  reassignToUserId?: string,
) {
  return (
    await apiClient.delete<ApiEnvelope<ProjectDetail>>(`/projects/${projectId}/members/${userId}`, {
      params: reassignToUserId ? { reassignToUserId } : undefined,
    })
  ).data.data;
}

export async function transferProjectPm(
  projectId: string,
  input: { newPmUserId: string; fromUserId?: string; reason: string },
) {
  return (
    await apiClient.post<ApiEnvelope<ProjectDetail>>(`/projects/${projectId}/transfer-pm`, input)
  ).data.data;
}

export async function releaseProjectReservedStock(
  projectId: string,
  input: { expectedVersion: number; reason: string },
) {
  return (
    await apiClient.post<
      ApiEnvelope<{ projectId: string; releasedCount: number; releasedTotalQty: string; reason: string }>
    >(`/projects/${projectId}/release-reserved-stock`, input)
  ).data.data;
}

export type SettlementLineInput = {
  description: string;
  hsnSacCode?: string;
  taxableAmount: string;
  gstRatePercent: string;
};

export async function executeCancellationSettlement(
  projectId: string,
  input: {
    expectedVersion: number;
    reason: string;
    cancellationDate?: string;
    workDoneLines: SettlementLineInput[];
    cancellationChargeLines: SettlementLineInput[];
    notes?: string;
  },
) {
  return (
    await apiClient.post<
      ApiEnvelope<
        ProjectDetail & {
          settlement: {
            workDoneValue: string;
            cancellationCharges: string;
            collectedReceipts: string;
            netSettlement: string;
            settlementDocumentType: 'invoice' | 'credit_note' | 'settled_zero';
            invoiceId: string | null;
            creditNoteId: string | null;
            shortClosedPoCount: number;
            releasedReservationCount: number;
          };
        }
      >
    >(`/projects/${projectId}/cancellation-settlement`, input)
  ).data.data;
}

export type ProjectReviewDelegate = {
  id: string;
  projectId: string | null;
  delegatorUserId: string;
  delegatorName: string | null;
  delegateUserId: string;
  delegateName: string | null;
  permissionCode: string;
  validFrom: string;
  validTo: string;
  reason: string | null;
  isActive: boolean;
  createdAt: string;
};

export const projectReviewDelegatesQuery = (projectId?: string, enabled = true) =>
  queryOptions({
    queryKey: ['projects', 'review-delegates', projectId ?? 'all'] as const,
    enabled,
    queryFn: async ({ signal }) =>
      (
        await apiClient.get<ApiEnvelope<{ delegates: ProjectReviewDelegate[] }>>(
          '/projects/review-delegates',
          { params: projectId ? { projectId } : undefined, signal },
        )
      ).data.data.delegates,
  });

export async function createProjectReviewDelegate(input: {
  projectId?: string | null;
  delegatorUserId: string;
  delegateUserId: string;
  permissionCode: string;
  validFrom: string;
  validTo: string;
  reason?: string;
}) {
  return (
    await apiClient.post<ApiEnvelope<{ delegate: ProjectReviewDelegate }>>(
      '/projects/review-delegates',
      input,
    )
  ).data.data.delegate;
}

export async function revokeProjectReviewDelegate(delegationId: string) {
  return (
    await apiClient.delete<ApiEnvelope<{ delegate: ProjectReviewDelegate }>>(
      `/projects/review-delegates/${delegationId}`,
    )
  ).data.data.delegate;
}

export async function updateProjectCommercialTerms(
  projectId: string,
  input: {
    contractualCompletionDate?: string;
    ldEnabled?: boolean;
    ldRatePercentPerWeek?: string;
    ldCapPercent?: string;
    retentionPercent?: string;
  },
) {
  return (
    await apiClient.patch<ApiEnvelope<ProjectDetail>>(`/projects/${projectId}/commercial-terms`, input)
  ).data.data;
}

export type BoqStatusCode =
  | 'complete'
  | 'disputed'
  | 'pending_delivery'
  | 'available'
  | 'partial'
  | 'awaiting_purchase';

export type ProjectBoqStatusItem = {
  projectId: string;
  quotationRevisionId: string;
  quotationLineIds: string[];
  variationLineIds?: string[];
  isVariationOnly?: boolean;
  itemId: string;
  itemCode: string;
  itemName: string;
  unitId: string;
  unitSymbol: string;
  brandOfferingId: string | null;
  brandId: string | null;
  brandName: string | null;
  baseApproved?: string;
  section?: string;
  variationApproved?: string;
  approved: string;
  grossDelivered: string;
  usableReturned?: string;
  damagedReturned?: string;
  returned: string;
  netDelivered: string;
  pending: string;
  requestable: string;
  consumed: string;
  onSite: string;
  requested: string;
  inTransit: string;
  disputedQty: string;
  onOrder: string;
  storeAvailable: string;
  remainingQty?: string;
  shortageQty?: string;
  deliveryPct?: number;
  status: BoqStatusCode;
};

export type ProjectBoqStatusSortField =
  | 'default'
  | 'itemCode'
  | 'itemName'
  | 'section'
  | 'approved'
  | 'requested'
  | 'inTransit'
  | 'delivered'
  | 'consumed'
  | 'onSite'
  | 'onOrder'
  | 'storeAvailable'
  | 'requestable'
  | 'shortage'
  | 'remaining'
  | 'deliveryPct'
  | 'status';

export type ProjectBoqStatusResponse = {
  projectId: string;
  quotationRevisionId: string | null;
  canViewCommercial: boolean;
  sections?: string[];
  summary?: {
    totalLines: number;
    actionableCount: number;
    overallDeliveryPct: number;
    statusCounts: Record<BoqStatusCode, number>;
  };
  items: ProjectBoqStatusItem[];
};

export function projectBoqStatusExcelUrl(
  projectId: string,
  filters?: {
    search?: string;
    status?: BoqStatusCode;
    section?: string;
    hideComplete?: boolean;
    actionableOnly?: boolean;
    sort?: ProjectBoqStatusSortField;
    direction?: 'asc' | 'desc';
  },
) {
  const baseUrl = import.meta.env.VITE_API_BASE_URL || '/api/v1';
  const params = new URLSearchParams();
  if (filters?.search?.trim()) params.set('search', filters.search.trim());
  if (filters?.status) params.set('status', filters.status);
  if (filters?.section) params.set('section', filters.section);
  if (filters?.hideComplete) params.set('hideComplete', 'true');
  if (filters?.actionableOnly) params.set('actionableOnly', 'true');
  if (filters?.sort && filters.sort !== 'default') {
    params.set('sort', filters.sort);
    if (filters.direction) params.set('direction', filters.direction);
  }
  const qs = params.toString();
  return `${baseUrl}/projects/${projectId}/boq-status/export.xlsx${qs ? `?${qs}` : ''}`;
}

export type BoqFulfillmentHistoryEvent = {
  eventType: 'mir' | 'delivery_challan' | 'pod_verified' | 'site_return';
  documentId: string;
  documentNumber: string;
  parentDocumentNumber?: string | null;
  date: string;
  actorName: string | null;
  quantity: string;
  verifiedQuantity?: string | null;
  damagedQuantity?: string | null;
  status: string;
  notes?: string | null;
};

export type BoqProcurementHistoryEvent = {
  eventType: 'requisition' | 'po' | 'grn';
  documentId: string;
  documentNumber: string;
  poId?: string | null;
  poNumber?: string | null;
  date: string;
  actorName: string | null;
  quantity: string;
  acceptedQuantity?: string | null;
  rejectedQuantity?: string | null;
  destinationType?: string | null;
  brandOffered?: string | null;
  postedToInventory?: boolean;
  status: string;
  vendorId?: string | null;
  vendorName?: string | null;
  unitRate?: string | null;
  taxAmount?: string | null;
  lineTotal?: string | null;
  poTotalValue?: string | null;
};

export type ProjectBoqItemHistoryResponse = {
  projectId: string;
  itemId: string;
  itemCode: string;
  itemName: string;
  unitSymbol: string;
  brandOfferingId: string | null;
  brandName: string | null;
  canViewCommercial: boolean;
  summary: ProjectBoqStatusItem | null;
  fulfillmentHistory: BoqFulfillmentHistoryEvent[];
  procurementHistory: BoqProcurementHistoryEvent[];
};

export const projectBoqStatusQuery = (projectId?: string, enabled = true) =>
  queryOptions({
    queryKey: ['projects', 'boq-status', projectId] as const,
    enabled: Boolean(projectId) && enabled,
    queryFn: async ({ signal }) =>
      (
        await apiClient.get<ApiEnvelope<ProjectBoqStatusResponse>>(
          `/projects/${projectId}/boq-status`,
          { signal },
        )
      ).data.data,
  });

export const projectBoqItemHistoryQuery = (
  projectId: string | undefined,
  itemId: string | undefined,
  brandOfferingId?: string | null,
  enabled = true,
) =>
  queryOptions({
    queryKey: [
      'projects',
      'boq-status-history',
      projectId,
      itemId,
      brandOfferingId ?? 'none',
    ] as const,
    enabled: Boolean(projectId) && Boolean(itemId) && enabled,
    queryFn: async ({ signal }) =>
      (
        await apiClient.get<ApiEnvelope<ProjectBoqItemHistoryResponse>>(
          `/projects/${projectId}/boq-status/${itemId}/history`,
          {
            params: { brandId: brandOfferingId ?? 'none' },
            signal,
          },
        )
      ).data.data,
  });
