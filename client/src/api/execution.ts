import { queryOptions } from '@tanstack/react-query';
import { apiClient, type ApiEnvelope } from '@/api/client';

export type MilestoneStatus = 'pending' | 'in_progress' | 'completed' | 'delayed' | 'cancelled';
export type TaskStatus = 'not_started' | 'in_progress' | 'completed' | 'blocked' | 'cancelled';
export type DailyReportStatus = 'draft' | 'submitted' | 'approved' | 'returned';
export type DelayStatus = 'reported' | 'under_review' | 'approved' | 'rejected' | 'cancelled';
export type VariationStatus =
  | 'draft'
  | 'under_review'
  | 'approved_internal'
  | 'submitted_to_customer'
  | 'customer_approved'
  | 'rejected'
  | 'superseded'
  | 'withdrawn'
  | 'revoked'
  | 'cancelled';
export type ExpenseStatus = 'submitted' | 'approved' | 'rejected' | 'reimbursed' | 'cancelled';
export type ExpensePaymentMode = 'petty_cash_advance' | 'employee_reimbursement' | 'direct_vendor';

export type ProjectMilestone = {
  id: string;
  projectId: string;
  milestoneNumber: string;
  name: string;
  description: string | null;
  targetDate: string;
  actualDate: string | null;
  status: MilestoneStatus;
  billingPercentage: string;
  billingStatus: 'not_applicable' | 'pending' | 'ready_for_invoicing' | 'invoiced';
  billingReadyAt: string | null;
  sourcePackId?: string | null;
  progressWeight?: string;
  orderIndex: number;
  rowVersion: number;
  createdAt: string;
  updatedAt: string;
};

export type ProjectTask = {
  id: string;
  projectId: string;
  milestoneId: string | null;
  milestoneCode?: string | null;
  milestoneNumber?: string | null;
  milestoneName: string | null;
  dependsOnTaskId: string | null;
  dependsOnTaskNumber?: string | null;
  dependsOnTaskTitle?: string | null;
  taskNumber: string;
  title: string;
  description: string | null;
  assignedUserId: string | null;
  assignedUserName: string | null;
  plannedStartDate: string;
  plannedEndDate: string;
  actualStartDate: string | null;
  actualEndDate: string | null;
  status: TaskStatus;
  progressPercentage: number;
  weightage: string;
  plannedQuantity: string | null;
  actualQuantity: string;
  unitSymbol: string | null;
  blockedReason: string | null;
  sourcePackId?: string | null;
  sourcePackTaskId?: string | null;
  taskType?: 'execution' | 'procurement' | 'quality_gate' | 'statutory' | 'closeout';
  progressSource?: 'manual_dpr' | 'system_hook';
  requiredTestTypes?: string[];
  autoHookType?: string | null;
  isExternalWait?: boolean;
  externalWaitParty?: string | null;
  linkedDelayId?: string | null;
  rowVersion: number;
  createdAt: string;
  updatedAt: string;
};

export type DailyReportListItem = {
  id: string;
  projectId: string;
  reportNumber: string;
  reportDate: string;
  workAreaOrShift?: string;
  status: DailyReportStatus;
  currentRevisionNumber: number;
  siteEngineerUserId: string;
  siteEngineerName: string;
  submittedAt: string | null;
  reviewedAt: string | null;
  reviewNotes: string | null;
  createdAt: string;
};

export type DailyReportDetail = {
  report: DailyReportListItem & { rowVersion: number; reviewedByUserId: string | null };
  revisions: Array<{
    id: string;
    revisionNumber: number;
    weatherCondition: string;
    workSummary: string;
    obstaclesEncountered: string | null;
    correctiveActions: string | null;
    generalNotes: string | null;
    manpowerCount: number;
    manpowerDetails: Array<{ trade: string; count: number; contractorName?: string }>;
    equipmentDetails: Array<{ equipmentName: string; count: number; status?: string }>;
    sitePhotos: Array<{ fileId?: string | null; url?: string; caption?: string; takenAt?: string }>;
    submittedAt: string;
    submittedByUserId: string;
    submittedByName: string;
  }>;
  latestRevision: {
    id: string;
    revisionNumber: number;
    weatherCondition: string;
    workSummary: string;
    obstaclesEncountered: string | null;
    correctiveActions: string | null;
    generalNotes: string | null;
    manpowerCount: number;
    manpowerDetails: Array<{ trade: string; count: number; contractorName?: string }>;
    equipmentDetails: Array<{ equipmentName: string; count: number; status?: string }>;
    sitePhotos: Array<{ fileId?: string | null; url?: string; caption?: string; takenAt?: string }>;
    submittedAt: string;
    submittedByUserId: string;
    submittedByName: string;
  } | null;
  taskProgress: Array<{
    taskId: string;
    taskNumber: string;
    taskTitle: string;
    workCompletedToday: string;
    progressPercentage: number;
    quantityCompletedToday: string;
    unitSymbol: string | null;
    notes: string | null;
  }>;
  materialConsumption: Array<{
    id?: string;
    itemId: string;
    itemCode: string;
    itemName: string;
    brandOfferingId: string | null;
    brandName: string | null;
    quantityConsumed: string;
    notes: string | null;
    stockLedgerEntryId: string | null;
    isReversed: boolean;
  }>;
};

export type ProjectDelay = {
  id: string;
  projectId: string;
  taskId: string | null;
  taskTitle: string | null;
  affectedMilestoneId: string | null;
  affectedMilestoneName: string | null;
  cascadeApplied: boolean;
  isEotRequest?: boolean;
  eotEvidenceFileId?: string | null;
  eotApprovedBy?: string | null;
  eotApprovedAt?: string | null;
  isReversed?: boolean;
  delayNumber: string;
  reasonCategory: string;
  responsibleParty: string;
  delayDays: number;
  originalTargetDate: string;
  revisedTargetDate: string;
  impactDescription: string;
  mitigationPlan: string;
  status: DelayStatus;
  reportedByUserId: string;
  reportedByName: string;
  reviewedByUserId: string | null;
  reviewedAt: string | null;
  reviewNotes: string | null;
  createdAt: string;
};

export type VariationExtraMaterialItem = {
  itemId: string;
  brandOfferingId?: string | null;
  unitId?: string | null;
  deltaQty: string;
  unitRate?: number | null;
  notes?: string;
};

export type VariationLineItem = {
  id: string;
  variationId: string;
  lineNumber: number;
  itemId: string;
  itemCode: string;
  itemName: string;
  brandOfferingId: string | null;
  brandName: string | null;
  unitId: string | null;
  unitSymbol: string;
  quantity: string;
  unitRate?: string | null;
  lineTotal?: string | null;
  notes: string | null;
};

export type ProjectVariation = {
  id: string;
  projectId: string;
  variationNumber: string;
  title: string;
  description: string;
  reasonCategory: string;
  scopeDeltaSummary: string;
  scheduleImpactDays: number;
  costImpactAmount?: string;
  status: VariationStatus;
  initiatorUserId: string;
  initiatorName: string;
  designReviewNotes: string | null;
  designReviewedAt: string | null;
  customerEvidenceSnapshot: string | null;
  customerEvidenceFileId?: string | null;
  customerApprovedAt: string | null;
  revisedBoqRevisionId: string | null;
  revisedDesignRevisionId: string | null;
  baselineUpdatedAt: string | null;
  extraMaterialItems: VariationExtraMaterialItem[];
  variationLines?: VariationLineItem[];
  materialPlanTriggeredAt: string | null;
  materialPlanStatusJsonb?: Array<{
    lineIndex: number;
    itemId: string;
    brandOfferingId?: string | null;
    deltaQty: string;
    status: string;
    targetType?: string | null;
    targetId?: string | null;
    error?: string | null;
  }>;
  linkedRequisitionId: string | null;
  createdAt: string;
};

export type ProjectExpense = {
  id: string;
  projectId: string;
  expenseNumber: string;
  category: string;
  amount: string;
  expenseDate: string;
  description: string;
  receiptFileId?: string | null;
  receiptFileUrl: string | null;
  paymentMode?: ExpensePaymentMode;
  linkedVendorBillId?: string | null;
  approvalThresholdTier?: 'pm_level' | 'senior_level' | null;
  rowVersion?: number;
  status: ExpenseStatus;
  submittedByUserId: string;
  submittedByName: string;
  approvedByUserId: string | null;
  approvedAt: string | null;
  reviewNotes: string | null;
  createdAt: string;
};

// --- Queries ---

export const projectMilestonesQuery = (projectId?: string) =>
  queryOptions({
    queryKey: ['projects', projectId, 'milestones'] as const,
    enabled: Boolean(projectId),
    queryFn: async ({ signal }) =>
      (
        await apiClient.get<ApiEnvelope<{ milestones: ProjectMilestone[] }>>(
          `/execution/projects/${projectId}/milestones`,
          { signal },
        )
      ).data.data.milestones,
  });

export const projectTasksQuery = (
  projectId?: string,
  filters?: { milestoneId?: string; assignedUserId?: string; status?: string },
) =>
  queryOptions({
    queryKey: ['projects', projectId, 'tasks', filters] as const,
    enabled: Boolean(projectId),
    queryFn: async ({ signal }) =>
      (
        await apiClient.get<
          ApiEnvelope<{ tasks: ProjectTask[]; overallProgress: number }>
        >(`/execution/projects/${projectId}/tasks`, { params: filters, signal })
      ).data.data,
  });

export const projectDailyReportsQuery = (projectId?: string) =>
  queryOptions({
    queryKey: ['projects', projectId, 'daily-reports'] as const,
    enabled: Boolean(projectId),
    queryFn: async ({ signal }) =>
      (
        await apiClient.get<ApiEnvelope<{ reports: DailyReportListItem[] }>>(
          `/execution/projects/${projectId}/daily-reports`,
          { signal },
        )
      ).data.data.reports,
  });

export const projectDailyReportQuery = (projectId?: string, reportId?: string) =>
  queryOptions({
    queryKey: ['projects', projectId, 'daily-reports', reportId] as const,
    enabled: Boolean(projectId && reportId),
    queryFn: async ({ signal }) =>
      (
        await apiClient.get<ApiEnvelope<DailyReportDetail>>(
          `/execution/projects/${projectId}/daily-reports/${reportId}`,
          { signal },
        )
      ).data.data,
  });

export const projectDelaysQuery = (projectId?: string) =>
  queryOptions({
    queryKey: ['projects', projectId, 'delays'] as const,
    enabled: Boolean(projectId),
    queryFn: async ({ signal }) =>
      (
        await apiClient.get<ApiEnvelope<{ delays: ProjectDelay[] }>>(
          `/execution/projects/${projectId}/delays`,
          { signal },
        )
      ).data.data.delays,
  });

export const projectVariationsQuery = (projectId?: string) =>
  queryOptions({
    queryKey: ['projects', projectId, 'variations'] as const,
    enabled: Boolean(projectId),
    queryFn: async ({ signal }) =>
      (
        await apiClient.get<ApiEnvelope<{ variations: ProjectVariation[] }>>(
          `/execution/projects/${projectId}/variations`,
          { signal },
        )
      ).data.data.variations,
  });

export const projectExpensesQuery = (projectId?: string) =>
  queryOptions({
    queryKey: ['projects', projectId, 'expenses'] as const,
    enabled: Boolean(projectId),
    queryFn: async ({ signal }) =>
      (
        await apiClient.get<ApiEnvelope<{ expenses: ProjectExpense[] }>>(
          `/execution/projects/${projectId}/expenses`,
          { signal },
        )
      ).data.data.expenses,
  });

// --- Mutations ---

export async function createProjectMilestone(
  projectId: string,
  input: {
    name: string;
    description?: string;
    targetDate: string;
    billingPercentage?: number;
    orderIndex?: number;
  },
) {
  return (
    await apiClient.post<ApiEnvelope<{ milestone: ProjectMilestone }>>(
      `/execution/projects/${projectId}/milestones`,
      input,
    )
  ).data.data.milestone;
}

export async function updateProjectMilestone(
  projectId: string,
  milestoneId: string,
  input: Partial<{
    name: string;
    description: string | null;
    targetDate: string;
    actualDate: string | null;
    status: MilestoneStatus;
    billingPercentage: number;
    orderIndex: number;
    expectedVersion?: number;
  }>,
) {
  return (
    await apiClient.put<ApiEnvelope<{ milestone: ProjectMilestone }>>(
      `/execution/projects/${projectId}/milestones/${milestoneId}`,
      input,
    )
  ).data.data.milestone;
}

export async function reorderProjectMilestones(
  projectId: string,
  orderedIds: string[],
) {
  return (
    await apiClient.put<ApiEnvelope<{ milestones: ProjectMilestone[] }>>(
      `/execution/projects/${projectId}/milestones/reorder`,
      { orderedIds },
    )
  ).data.data.milestones;
}

export async function reviewCompleteMilestone(
  projectId: string,
  milestoneId: string,
  input: { reviewNotes?: string; expectedVersion?: number } = {},
) {
  return (
    await apiClient.post<ApiEnvelope<{ milestone: ProjectMilestone }>>(
      `/execution/projects/${projectId}/milestones/${milestoneId}/review-complete`,
      input,
    )
  ).data.data.milestone;
}

export async function createProjectTask(
  projectId: string,
  input: {
    milestoneId?: string | null;
    dependsOnTaskId?: string | null;
    title: string;
    description?: string;
    assignedUserId?: string | null;
    plannedStartDate: string;
    plannedEndDate: string;
    weightage?: number;
    plannedQuantity?: number | null;
    unitSymbol?: string | null;
    projectStructureId?: string | null;
    projectFloorId?: string | null;
  },
) {
  return (
    await apiClient.post<ApiEnvelope<{ task: ProjectTask }>>(
      `/execution/projects/${projectId}/tasks`,
      input,
    )
  ).data.data.task;
}

export async function updateProjectTask(
  projectId: string,
  taskId: string,
  input: Partial<{
    milestoneId: string | null;
    dependsOnTaskId: string | null;
    title: string;
    description: string | null;
    assignedUserId: string | null;
    plannedStartDate: string;
    plannedEndDate: string;
    actualStartDate: string | null;
    actualEndDate: string | null;
    status: TaskStatus;
    progressPercentage: number;
    weightage: number;
    plannedQuantity: number | null;
    actualQuantity: number | null;
    unitSymbol: string | null;
    blockedReason: string | null;
    expectedVersion: number;
  }>,
) {
  return (
    await apiClient.put<ApiEnvelope<{ task: ProjectTask }>>(
      `/execution/projects/${projectId}/tasks/${taskId}`,
      input,
    )
  ).data.data.task;
}

export async function createDailyReport(
  projectId: string,
  input: {
    reportDate: string;
    workAreaOrShift?: string;
    projectStructureId?: string | null;
    projectFloorId?: string | null;
    weatherCondition?: string;
    workSummary: string;
    obstaclesEncountered?: string;
    correctiveActions?: string;
    generalNotes?: string;
    manpowerCount?: number;
    manpowerDetails?: Array<{ trade: string; count: number; contractorName?: string }>;
    equipmentDetails?: Array<{ equipmentName: string; count: number; status?: string }>;
    sitePhotos?: Array<{ fileId?: string; url?: string; caption?: string }>;
    taskProgress?: Array<{
      taskId: string;
      workCompletedToday: string;
      progressPercentage: number;
      quantityCompletedToday?: number;
      unitSymbol?: string | null;
      notes?: string | null;
    }>;
    materialConsumption?: Array<{
      itemId: string;
      brandOfferingId?: string | null;
      quantityConsumed: number;
      notes?: string | null;
    }>;
    idempotencyKey?: string;
  },
) {
  return (
    await apiClient.post<ApiEnvelope<{ report: DailyReportListItem }>>(
      `/execution/projects/${projectId}/daily-reports`,
      input,
    )
  ).data.data.report;
}

export async function reviewDailyReport(
  projectId: string,
  reportId: string,
  input: {
    action: 'approve' | 'return';
    reviewNotes: string;
  },
) {
  return (
    await apiClient.post<ApiEnvelope<{ report: DailyReportListItem }>>(
      `/execution/projects/${projectId}/daily-reports/${reportId}/review`,
      input,
    )
  ).data.data.report;
}

export async function submitDailyReportRevision(
  projectId: string,
  reportId: string,
  input: {
    weatherCondition?: string;
    workSummary: string;
    obstaclesEncountered?: string;
    correctiveActions?: string;
    generalNotes?: string;
    manpowerCount?: number;
    manpowerDetails?: Array<{ trade: string; count: number; contractorName?: string }>;
    equipmentDetails?: Array<{ equipmentName: string; count: number; status?: string }>;
    sitePhotos?: Array<{ fileId?: string; url?: string; caption?: string }>;
    taskProgress?: Array<{
      taskId: string;
      workCompletedToday: string;
      progressPercentage: number;
      quantityCompletedToday?: number;
      unitSymbol?: string | null;
      notes?: string | null;
    }>;
    materialConsumption?: Array<{
      itemId: string;
      brandOfferingId?: string | null;
      quantityConsumed: number;
      notes?: string | null;
    }>;
    idempotencyKey?: string;
    expectedVersion?: number;
  },
) {
  return (
    await apiClient.post<ApiEnvelope<{ report: DailyReportListItem }>>(
      `/execution/projects/${projectId}/daily-reports/${reportId}/revisions`,
      input,
    )
  ).data.data.report;
}

export async function createProjectDelay(
  projectId: string,
  input: {
    taskId?: string | null;
    affectedMilestoneId?: string | null;
    reasonCategory: string;
    responsibleParty: string;
    delayDays: number;
    originalTargetDate: string;
    revisedTargetDate: string;
    impactDescription: string;
    mitigationPlan: string;
    isEotRequest?: boolean;
    eotEvidenceFileId?: string | null;
  },
) {
  return (
    await apiClient.post<ApiEnvelope<{ delay: ProjectDelay }>>(
      `/execution/projects/${projectId}/delays`,
      input,
    )
  ).data.data.delay;
}

export async function reviewProjectDelay(
  projectId: string,
  delayId: string,
  input: {
    action: 'approve' | 'reject';
    reviewNotes: string;
    cascadeSchedule?: boolean;
  },
) {
  return (
    await apiClient.post<ApiEnvelope<{ delay: ProjectDelay }>>(
      `/execution/projects/${projectId}/delays/${delayId}/review`,
      input,
    )
  ).data.data.delay;
}

export async function createProjectVariation(
  projectId: string,
  input: {
    title: string;
    description: string;
    reasonCategory: string;
    scopeDeltaSummary: string;
    scheduleImpactDays?: number;
    costImpactAmount?: number | null;
    extraMaterialItems?: VariationExtraMaterialItem[];
    idempotencyKey?: string;
  },
) {
  return (
    await apiClient.post<ApiEnvelope<{ variation: ProjectVariation }>>(
      `/execution/projects/${projectId}/variations`,
      input,
    )
  ).data.data.variation;
}

export async function triggerVariationMaterialPlan(
  projectId: string,
  variationId: string,
  input: { mode?: 'mir' | 'requisition' | 'auto'; notes?: string } = {},
) {
  return (
    await apiClient.post<
      ApiEnvelope<{
        variationId: string;
        mir: { id: string; mirNumber: string } | null;
        requisition: { id: string; requisitionNumber: string } | null;
      }>
    >(`/execution/projects/${projectId}/variations/${variationId}/trigger-material-plan`, input)
  ).data.data;
}

export async function reviewProjectVariationInternal(
  projectId: string,
  variationId: string,
  input: {
    action: 'approve_internal' | 'reject';
    designReviewNotes: string;
    revisedBoqRevisionId?: string | null;
    revisedDesignRevisionId?: string | null;
  },
) {
  return (
    await apiClient.post<ApiEnvelope<{ variation: ProjectVariation }>>(
      `/execution/projects/${projectId}/variations/${variationId}/review-internal`,
      input,
    )
  ).data.data.variation;
}

export async function recordProjectVariationCustomerApproval(
  projectId: string,
  variationId: string,
  input: {
    customerEvidenceSnapshot: string;
    customerEvidenceFileId?: string | null;
    customerApprovedAt?: string;
  },
) {
  return (
    await apiClient.post<ApiEnvelope<{ variation: ProjectVariation }>>(
      `/execution/projects/${projectId}/variations/${variationId}/customer-approval`,
      input,
    )
  ).data.data.variation;
}

export async function submitVariationToCustomer(
  projectId: string,
  variationId: string,
  input: { submissionNotes?: string; expectedVersion?: number } = {},
) {
  return (
    await apiClient.post<ApiEnvelope<{ variation: ProjectVariation }>>(
      `/execution/projects/${projectId}/variations/${variationId}/submit-to-customer`,
      input,
    )
  ).data.data.variation;
}

export async function withdrawProjectVariation(
  projectId: string,
  variationId: string,
  input: { reason: string; expectedVersion?: number },
) {
  return (
    await apiClient.post<ApiEnvelope<{ variation: ProjectVariation }>>(
      `/execution/projects/${projectId}/variations/${variationId}/withdraw`,
      input,
    )
  ).data.data.variation;
}

export async function reverseProjectDelayCascade(
  projectId: string,
  delayId: string,
  input: { reason: string; expectedVersion?: number },
) {
  return (
    await apiClient.post<ApiEnvelope<{ delay: ProjectDelay }>>(
      `/execution/projects/${projectId}/delays/${delayId}/reverse-cascade`,
      input,
    )
  ).data.data.delay;
}

export async function cancelExecutionEntity(
  projectId: string,
  entityType: 'milestones' | 'tasks' | 'delays' | 'variations' | 'expenses',
  entityId: string,
  input: { cancellationReason: string; expectedVersion?: number },
) {
  return (
    await apiClient.post<ApiEnvelope<Record<string, unknown>>>(
      `/execution/projects/${projectId}/${entityType}/${entityId}/cancel`,
      input,
    )
  ).data.data;
}

export async function revokeProjectVariation(
  projectId: string,
  variationId: string,
  input: { reason: string; expectedVersion?: number },
) {
  return (
    await apiClient.post<ApiEnvelope<{ variation: ProjectVariation }>>(
      `/execution/projects/${projectId}/variations/${variationId}/revoke`,
      input,
    )
  ).data.data.variation;
}

export async function createProjectExpense(
  projectId: string,
  input: {
    category: string;
    amount: number;
    expenseDate: string;
    description: string;
    paymentMode?: ExpensePaymentMode;
    linkedVendorBillId?: string | null;
    receiptFileId?: string | null;
    receiptFileUrl?: string | null;
    idempotencyKey?: string;
  },
) {
  return (
    await apiClient.post<ApiEnvelope<{ expense: ProjectExpense }>>(
      `/execution/projects/${projectId}/expenses`,
      input,
    )
  ).data.data.expense;
}

export async function reviewProjectExpense(
  projectId: string,
  expenseId: string,
  input: {
    action: 'approve' | 'reject';
    reviewNotes?: string;
  },
) {
  return (
    await apiClient.post<ApiEnvelope<{ expense: ProjectExpense }>>(
      `/execution/projects/${projectId}/expenses/${expenseId}/review`,
      input,
    )
  ).data.data.expense;
}

// ==========================================
// System Packs & Separate Payment Schedule
// ==========================================

export type SystemPackTask = {
  id?: string;
  packId?: string;
  packCode?: string;
  packName?: string;
  code: string;
  title: string;
  taskType: 'execution' | 'procurement' | 'quality_gate' | 'statutory' | 'closeout';
  defaultRole: string | null;
  durationDays: number;
  orderIndex: number;
  dependsOnTaskCodes: string[];
  requiresPackCodes: string[];
  defaultWeightage: string;
  requiredTestTypes: string[];
  autoHookType: string | null;
  isExternalWait: boolean;
  externalWaitParty: string | null;
  isActive?: boolean;
};

export type SystemPack = {
  id: string;
  companyId: string | null;
  clonedFromPackId: string | null;
  code: string;
  name: string;
  description: string | null;
  isCore: boolean;
  isActive: boolean;
  version: number;
  orderIndex: number;
  tasks: SystemPackTask[];
};

export type PackSchedulePreview = {
  snappedStartDate: string;
  projectedEndDate: string;
  hasPastTargetDates: boolean;
  milestones: Array<{
    packId: string;
    packCode: string;
    packName: string;
    isCore: boolean;
    durationDays: number;
    targetDate: string;
    progressWeight: string;
  }>;
  tasks: Array<{
    packCode: string;
    code: string;
    title: string;
    taskType: SystemPackTask['taskType'];
    progressSource: 'manual_dpr' | 'system_hook';
    plannedStartDate: string;
    plannedEndDate: string;
    primaryPredecessorCode: string | null;
    defaultWeightage: string;
    isExternalWait: boolean;
    externalWaitParty: string | null;
  }>;
  skippedTasks: Array<{ code: string; title: string; reason: string }>;
};

export type PaymentTriggerType =
  | 'on_project_start'
  | 'on_milestone_complete'
  | 'on_gate_verified'
  | 'variation';

export type PaymentTriggerGateCode = 'pod_delivery' | 'noc_accepted' | 'handover_certified';

export type PaymentScheduleRow = {
  id: string;
  companyId: string;
  projectId: string;
  rowType: 'base_contract' | 'variation_addition' | 'variation_credit';
  title: string;
  orderIndex: number;
  billingPercentage: string;
  amount: string;
  nonCashAmount: string;
  cashAmount: string;
  triggerType: PaymentTriggerType;
  linkedMilestoneId: string | null;
  linkedMilestoneNumber: string | null;
  linkedMilestoneName: string | null;
  needsTriggerRelink: boolean;
  requiredGateType: string | null;
  variationId: string | null;
  billingStatus: 'pending' | 'ready_for_invoicing' | 'invoiced' | 'credited';
  invoiceId: string | null;
  invoiceNumber: string | null;
  invoiceStatus: string | null;
  invoiceGrandTotal: string | null;
  invoiceCreditNoteTotal: string | null;
  supersededInvoiceIds: string[];
  creditNoteId: string | null;
  rowVersion: number;
  createdAt: string;
  updatedAt: string;
};

export type PaymentScheduleSummary = {
  originalContractValue: string;
  variationCostDelta: string;
  revisedContractValue: string;
  nonCashPercentage: string;
  cashPercentage: string;
  confirmedNonCashTotal: string;
  confirmedCashTotal: string;
  nonCashCeiling: string;
  totalInvoicedNonCash: string;
  remainingNonCashCap: string;
  baseContractPercentSum: string;
  totalScheduledAmount: string;
  totalCashScheduled: string;
  totalCashCollected: string;
};

export type ProjectPaymentScheduleResponse = {
  billingMode: 'payment_schedule' | 'legacy_milestone';
  summary: PaymentScheduleSummary;
  rows: PaymentScheduleRow[];
};

export type SystemPackDirectorySort =
  | 'orderIndex'
  | 'code'
  | 'name'
  | 'scope'
  | 'taskCount';

export type SystemPackDirectoryParams = {
  search?: string;
  scope?: 'all' | 'global' | 'custom';
  coreOnly?: boolean;
  status?: 'all' | 'active' | 'inactive';
  sort?: SystemPackDirectorySort;
  direction?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
};

export type SystemPackDirectoryResponse = {
  items: SystemPack[];
  total: number;
  page: number;
  pageSize: number;
  packs: SystemPack[];
};

export const systemPacksQuery = (enabled = true) =>
  queryOptions({
    queryKey: ['execution', 'system-packs'] as const,
    enabled,
    queryFn: async ({ signal }) =>
      (await apiClient.get<ApiEnvelope<{ packs: SystemPack[] }>>('/execution/system-packs', { signal })).data.data.packs,
  });

export const systemPacksDirectoryQuery = (
  params: SystemPackDirectoryParams = {},
  enabled = true,
) =>
  queryOptions({
    queryKey: ['execution', 'system-packs', 'directory', params] as const,
    enabled,
    queryFn: async ({ signal }) => {
      const searchParams = new URLSearchParams();
      if (params.search) searchParams.set('search', params.search);
      if (params.scope) searchParams.set('scope', params.scope);
      if (params.coreOnly !== undefined) searchParams.set('coreOnly', String(params.coreOnly));
      if (params.status) searchParams.set('status', params.status);
      if (params.sort) searchParams.set('sort', params.sort);
      if (params.direction) searchParams.set('direction', params.direction);
      searchParams.set('page', String(params.page ?? 1));
      searchParams.set('pageSize', String(params.pageSize ?? 20));
      return (
        await apiClient.get<ApiEnvelope<SystemPackDirectoryResponse>>(
          `/execution/system-packs?${searchParams.toString()}`,
          { signal },
        )
      ).data.data;
    },
  });

export type SystemPackTaskPayload = Omit<
  SystemPackTask,
  'id' | 'packId' | 'packCode' | 'packName'
> & {
  isActive: boolean;
};

export async function createSystemPack(input: {
  code: string;
  name: string;
  description?: string | null;
  isCore?: boolean;
  orderIndex?: number;
  isActive?: boolean;
  tasks: SystemPackTaskPayload[];
}) {
  return (
    await apiClient.post<ApiEnvelope<{ pack: SystemPack }>>('/execution/system-packs', input)
  ).data.data.pack;
}

export async function previewProjectPacks(
  projectId: string,
  input: { packIds: string[]; anchorStartDate: string; paceFactor?: number },
) {
  return (
    await apiClient.post<ApiEnvelope<{ preview: PackSchedulePreview }>>(
      `/execution/projects/${projectId}/packs/preview`,
      input,
    )
  ).data.data.preview;
}

export async function applyPacksToProject(
  projectId: string,
  input: { packIds: string[]; anchorStartDate: string; paceFactor?: number; idempotencyKey: string },
) {
  return (
    await apiClient.post<ApiEnvelope<Record<string, unknown>>>(
      `/execution/projects/${projectId}/packs/apply`,
      input,
    )
  ).data.data;
}

export async function removePackFromProject(projectId: string, packId: string) {
  return (
    await apiClient.delete<ApiEnvelope<{ removedPackId: string; removedPackCode: string; removedTaskCount: number }>>(
      `/execution/projects/${projectId}/packs/${packId}`,
    )
  ).data.data;
}

export async function cloneSystemPack(
  packId: string,
  input?: { name?: string; code?: string; description?: string | null },
) {
  return (
    await apiClient.post<ApiEnvelope<{ pack: SystemPack }>>(`/execution/system-packs/${packId}/clone`, input ?? {})
  ).data.data.pack;
}

export async function updateSystemPack(
  packId: string,
  input: {
    name: string;
    description?: string | null;
    isCore?: boolean;
    orderIndex?: number;
    isActive?: boolean;
    tasks: SystemPackTaskPayload[];
  },
) {
  return (
    await apiClient.put<ApiEnvelope<{ pack: SystemPack }>>(`/execution/system-packs/${packId}`, input)
  ).data.data.pack;
}

export async function deleteSystemPack(packId: string) {
  return (
    await apiClient.delete<ApiEnvelope<{ id: string; mode: 'deleted' | 'deactivated' }>>(
      `/execution/system-packs/${packId}`,
    )
  ).data.data;
}

export const projectPaymentScheduleQuery = (projectId?: string, enabled = true) =>
  queryOptions({
    queryKey: ['projects', projectId ?? '', 'payment-milestones'] as const,
    enabled: Boolean(projectId) && enabled,
    queryFn: async ({ signal }) =>
      (
        await apiClient.get<ApiEnvelope<ProjectPaymentScheduleResponse>>(
          `/execution/projects/${projectId}/payment-milestones`,
          { signal },
        )
      ).data.data,
  });

export async function createPaymentMilestone(
  projectId: string,
  input: {
    title: string;
    billingPercentage?: string;
    amount?: string;
    nonCashAmount?: string;
    cashAmount?: string;
    triggerType: PaymentTriggerType;
    linkedMilestoneId?: string | null;
    requiredGateType?: PaymentTriggerGateCode | null;
  },
) {
  return (
    await apiClient.post<ApiEnvelope<{ row: PaymentScheduleRow }>>(
      `/execution/projects/${projectId}/payment-milestones`,
      input,
    )
  ).data.data.row;
}

export async function updatePaymentMilestone(
  projectId: string,
  rowId: string,
  input: {
    expectedVersion: number;
    title?: string;
    billingPercentage?: string;
    amount?: string;
    nonCashAmount?: string;
    cashAmount?: string;
    triggerType?: PaymentTriggerType;
    linkedMilestoneId?: string | null;
    requiredGateType?: PaymentTriggerGateCode | null;
    orderIndex?: number;
  },
) {
  return (
    await apiClient.put<ApiEnvelope<{ row: PaymentScheduleRow }>>(
      `/execution/projects/${projectId}/payment-milestones/${rowId}`,
      input,
    )
  ).data.data.row;
}

export async function deletePaymentMilestone(projectId: string, rowId: string) {
  return (
    await apiClient.delete<ApiEnvelope<{ deletedId: string }>>(
      `/execution/projects/${projectId}/payment-milestones/${rowId}`,
    )
  ).data.data;
}

export async function normalizePaymentMilestones(projectId: string) {
  return (
    await apiClient.post<ApiEnvelope<ProjectPaymentScheduleResponse>>(
      `/execution/projects/${projectId}/payment-milestones/normalize`,
      {},
    )
  ).data.data;
}

