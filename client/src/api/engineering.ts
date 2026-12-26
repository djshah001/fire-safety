import { queryOptions } from '@tanstack/react-query';
import type {
  CompanyQuotationSettings,
  PdfTemplateStyle,
  QuotationPdfColumnsConfig,
} from '@fire-safety/shared/pdf-templates';
import { z } from 'zod';
import { apiClient, type ApiEnvelope } from '@/api/client';

export type DesignStatus = 'awaiting_designer' | 'authorized' | 'draft' | 'under_review' | 'returned' | 'internally_approved' | 'sent_to_customer' | 'customer_approved' | 'changes_requested' | 'paused' | 'cancelled' | 'abandoned';
export type RevisionStatus = 'draft' | 'submitted' | 'returned' | 'internally_approved' | 'sent_to_customer' | 'customer_approved' | 'changes_requested';

export type BoqQueueStatusBucket = 'no_boq' | 'draft' | 'submitted' | 'returned' | 'approved';
export type BoqQueueSummary = {
  noBoq: number;
  readyNoBoq: number;
  draft: number;
  submitted: number;
  returned: number;
  approved: number;
};

export type DesignJob = {
  id: string; leadId: string; opportunityId: string; leadNumber: string; title: string; status: DesignStatus;
  previousStatus?: string | null; closedReason?: string | null; closedAt?: string | null;
  designerUserId: string | null; designHeadUserId: string; designerName?: string | null; designHeadName?: string;
  designerIsOnLeave?: boolean | null; designHeadIsOnLeave?: boolean;
  authorizedByUserId?: string; authorizedByName?: string;
  lastModifiedByUserId?: string; lastModifiedByName?: string;
  customerName?: string; siteId?: string | null; sectorId?: string; sectorName?: string;
  serviceCategoryId?: string; serviceCategoryName?: string;
  surveyRequested: boolean; authorizationNotes: string; authorizedAt: string; rowVersion: number; updatedAt: string;
  designerAssignedAt: string | null; designDueAt: string | null; bufferExtensionsUsed: number; designerCompletedAt: string | null;
  latestBoqRevisionId?: string | null;
  latestBoqRevisionNumber?: number | null;
  latestBoqTitle?: string | null;
  latestBoqStatus?: string | null;
  boqStatusBucket?: BoqQueueStatusBucket;
  boqCustomerLineCount?: number;
  boqLineCount?: number;
  boqRevisionCount?: number;
  boqUpdatedAt?: string | null;
};
export type DesignJobFilterOptions = {
  users: Array<{ id: string; name: string; email: string; isOnLeave: boolean }>;
  sectors: Array<{ id: string; name: string }>;
  serviceCategories: Array<{ id: string; name: string }>;
};
export type DesignJobSortField = 'title' | 'status' | 'updatedAt' | 'authorizedAt' | 'designDueAt' | 'customerName' | 'boqStatus' | 'boqUpdatedAt';
export type DesignDeadlineExtension = { id: string; sequenceNumber: number; previousDueAt: string; newDueAt: string; reason: string; requestedByUserId: string; createdAt: string };
export type DesignFile = {
  id: string; kind: 'cad' | 'pdf'; originalName: string; mimeType: string; sizeBytes: number; checksumSha256: string; createdAt: string;
};
export type DesignRevision = {
  id: string; revisionNumber: number; title: string; changeSummary: string; status: RevisionStatus;
  createdByUserId: string; submittedByUserId: string | null; submittedAt: string | null; rowVersion: number; createdAt: string; updatedAt: string;
  files: DesignFile[];
  review: null | { decision: 'approved' | 'returned'; reason: string | null; actorUserId: string; actedAt: string };
  customerDecision: null | { decision: 'approved' | 'changes_requested' | 'abandoned'; evidenceReference: string; notes: string | null; recordedByUserId: string; recordedAt: string };
};
export type SurveyFile = {
  id: string; originalName: string; mimeType: string; sizeBytes: number; checksumSha256: string;
  createdByUserId: string; createdAt: string;
};
export type SurveyRevision = {
  id: string; revisionNumber: number; title: string; changeSummary: string; surveyedOn: string;
  status: 'draft' | 'finalized'; createdByUserId: string; finalizedByUserId: string | null;
  finalizedAt: string | null; rowVersion: number; createdAt: string; updatedAt: string; files: SurveyFile[];
};
type Page<T> = { items: T[]; total: number; page: number; pageSize: number; boqSummary?: BoqQueueSummary };

export const designJobsQuery = (filters: {
  search?: string;
  status?: DesignStatus;
  boqStatus?: BoqQueueStatusBucket;
  designerUserId?: string;
  designHeadUserId?: string;
  surveyRequested?: 'yes' | 'no';
  deadlineState?: 'overdue' | 'due_soon' | 'on_track' | 'completed' | 'unassigned';
  sectorId?: string;
  serviceCategoryId?: string;
  updatedByUserId?: string;
  authorizedFrom?: string;
  authorizedTo?: string;
  updatedFrom?: string;
  updatedTo?: string;
  page: number;
  pageSize: number;
  sort: DesignJobSortField;
  direction: 'asc' | 'desc';
}) => queryOptions({
  queryKey: ['engineering', 'design-jobs', filters] as const,
  queryFn: async ({ signal }) => {
    const params = Object.fromEntries(Object.entries(filters).filter(([, v]) => v !== undefined && v !== ''));
    const response = await apiClient.get<ApiEnvelope<Page<DesignJob>>>('/engineering/design-jobs', { params, signal });
    return response.data.data;
  },
});

export const designJobFilterOptionsQuery = queryOptions({
  queryKey: ['engineering', 'design-jobs', 'filter-options'] as const,
  queryFn: async ({ signal }) => {
    const response = await apiClient.get<ApiEnvelope<DesignJobFilterOptions>>('/engineering/design-jobs/filter-options', { signal });
    return response.data.data;
  },
});

export const designJobQuery = (jobId?: string) => queryOptions({
  queryKey: ['engineering', 'design-job', jobId] as const,
  enabled: Boolean(jobId),
  queryFn: async ({ signal }) => {
    const response = await apiClient.get<ApiEnvelope<{ job: DesignJob; deadlineExtensions: DesignDeadlineExtension[]; surveyRevisions: SurveyRevision[]; revisions: DesignRevision[] }>>(`/engineering/design-jobs/${jobId}`, { signal });
    return response.data.data;
  },
});

export const eligibleDesignersQuery = (jobId?: string) => queryOptions({
  queryKey: ['engineering', 'design-job', jobId, 'eligible-designers'] as const,
  enabled: Boolean(jobId),
  queryFn: async ({ signal }) => {
    const response = await apiClient.get<ApiEnvelope<{ items: Array<{ id: string; name: string; email: string; isOnLeave?: boolean; isAssignedDesignHead?: boolean }> }>>(`/engineering/design-jobs/${jobId}/eligible-designers`, { signal });
    return response.data.data.items;
  },
});
export async function assignDesignEngineer(jobId: string, input: { designerUserId: string; expectedVersion: number }) {
  await apiClient.post(`/engineering/design-jobs/${jobId}/assign-designer`, input);
}
export const eligibleDesignAssigneesQuery = (jobId?: string) => queryOptions({
  queryKey: ['engineering', 'design-job', jobId, 'eligible-assignees'] as const,
  enabled: Boolean(jobId),
  queryFn: async ({ signal }) => {
    const response = await apiClient.get<ApiEnvelope<{
      designHeads: Array<{ id: string; name: string; email: string; isOnLeave?: boolean }>;
      designers: Array<{ id: string; name: string; email: string; isOnLeave?: boolean }>;
    }>>(`/engineering/design-jobs/${jobId}/eligible-assignees`, { signal });
    return response.data.data;
  },
});
export async function reassignDesignJob(jobId: string, input: { designHeadUserId?: string; designerUserId?: string; expectedVersion: number }) {
  await apiClient.post(`/engineering/design-jobs/${jobId}/reassign`, input);
}
export async function useDesignDeadlineBuffer(jobId: string, input: { reason: string; expectedVersion: number }) {
  await apiClient.post(`/engineering/design-jobs/${jobId}/use-buffer`, input);
}

export async function createDesignRevision(jobId: string, input: { title: string; changeSummary: string; expectedJobVersion: number }) {
  await apiClient.post(`/engineering/design-jobs/${jobId}/revisions`, input);
}
export async function createSurveyRevision(jobId: string, input: { title: string; changeSummary: string; surveyedOn: string }) {
  const response = await apiClient.post<ApiEnvelope<{ revision: SurveyRevision }>>(`/engineering/design-jobs/${jobId}/surveys`, input);
  return response.data.data.revision;
}
export async function uploadSurveyFile(jobId: string, surveyRevisionId: string, file: File) {
  const body = new FormData(); body.append('file', file);
  await apiClient.post(`/engineering/design-jobs/${jobId}/surveys/${surveyRevisionId}/files`, body);
}
export async function finalizeSurveyRevision(jobId: string, surveyRevisionId: string, expectedVersion: number) {
  await apiClient.post(`/engineering/design-jobs/${jobId}/surveys/${surveyRevisionId}/finalize`, { expectedVersion });
}
export function surveyFileUrl(jobId: string, surveyRevisionId: string, fileId: string) {
  return apiClient.getUri({ url: `/engineering/design-jobs/${jobId}/surveys/${surveyRevisionId}/files/${fileId}` });
}
export async function uploadDesignFile(jobId: string, revisionId: string, kind: 'cad' | 'pdf', file: File) {
  const body = new FormData(); body.append('file', file);
  await apiClient.post(`/engineering/design-jobs/${jobId}/revisions/${revisionId}/files/${kind}`, body);
}
export async function submitDesignRevision(jobId: string, revisionId: string, expectedVersion: number) {
  await apiClient.post(`/engineering/design-jobs/${jobId}/revisions/${revisionId}/submit`, { expectedVersion });
}
export async function reviewDesignRevision(jobId: string, revisionId: string, input: { decision: 'approved' | 'returned'; reason?: string; expectedVersion: number }) {
  await apiClient.post(`/engineering/design-jobs/${jobId}/revisions/${revisionId}/review`, input);
}
export async function sendDesignToCustomer(jobId: string, revisionId: string, expectedVersion: number) {
  await apiClient.post(`/engineering/design-jobs/${jobId}/revisions/${revisionId}/send-to-customer`, { expectedVersion });
}
export async function recordDesignCustomerDecision(jobId: string, revisionId: string, input: { decision: 'approved' | 'changes_requested' | 'abandoned'; evidenceReference: string; lossReason?: string; notes?: string; expectedVersion: number }) {
  // Match the API constraints before sending a decision; whitespace is not evidence.
  const payload = z.object({
    decision: z.enum(['approved', 'changes_requested', 'abandoned']),
    evidenceReference: z.string().trim()
      .min(3, 'Enter a traceable evidence reference of at least 3 characters.')
      .max(1_000, 'Evidence reference must be 1,000 characters or fewer.'),
    lossReason: z.string().trim().max(500).optional(),
    notes: z.string().trim().max(1_000, 'Notes must be 1,000 characters or fewer.').optional(),
    expectedVersion: z.number().int().positive('The revision version is unavailable. Refresh and try again.'),
  }).parse(input);
  await apiClient.post(`/engineering/design-jobs/${jobId}/revisions/${revisionId}/customer-decision`, payload);
}
export function designFileUrl(jobId: string, revisionId: string, fileId: string) {
  return apiClient.getUri({ url: `/engineering/design-jobs/${jobId}/revisions/${revisionId}/files/${fileId}` });
}

export type BoqLineVisibility = 'customer' | 'internal_bundled';

export type BoqFamilySpecMetaItem = {
  key: string;
  label: string;
  unitLabel: string | null;
  sortOrder: number;
};

export type BoqLine = {
  id: string; parentLineId?: string | null; lineVisibility?: BoqLineVisibility;
  lineNumber: number; sortOrder: number; section: string; itemId: string; itemCode: string; itemName: string;
  specification: string; variantLabel?: string | null;
  categoryName: string; categoryDisplayOrder?: number;
  familyId?: string | null; familyCode?: string | null; familyName: string | null;
  familyScopeDescription?: string | null;
  familyGroupVariantsInDocuments?: boolean;
  familyGroupVariantsInPdf?: boolean;
  sharedBoqDescription?: string | null;
  specificationValues?: Record<string, string> | null;
  familySpecsMeta?: BoqFamilySpecMetaItem[];
  hasCustomSpecificationOverride?: boolean;
  allowFractional: boolean;
  itemType?: 'standard' | 'consumable'; defaultBoqVisibility?: BoqLineVisibility;
  catalogScope?: 'master' | 'draft_custom';
  brand: string | null; model: string | null; unitId: string; unitSymbol: string;
  quantity: string; drawingReference: string | null; notes: string | null;
  sourceRowIndex?: number | null;
  tenderSectionPath?: string | null;
  tenderItemCode?: string | null;
  tenderDescription?: string | null;
  isRateOnly?: boolean;
  matchedVia?: 'exact_code' | 'alias' | 'fuzzy' | 'manual' | 'draft_custom' | null;
  rowVersion: number;
};
export type EstimateCategory = 'material' | 'labour' | 'transport' | 'subcontracting' | 'overhead' | 'wastage' | 'margin';
export const boqPdfUrl = (jobId: string, boqId: string, template?: PdfTemplateStyle) =>
  apiClient.getUri({
    url: `/engineering/design-jobs/${jobId}/boqs/${boqId}/export.pdf`,
    params: template ? { template } : undefined,
  });
export const boqCustomerExcelUrl = (jobId: string, boqId: string) =>
  apiClient.getUri({
    url: `/engineering/design-jobs/${jobId}/boqs/${boqId}/export/customer-excel`,
  });
export type EstimateLine = {
  id: string; boqLineId: string | null; lineNumber: number; category: EstimateCategory; description: string;
  quantity: string; unitRate: string; lineTotal: string; notes: string | null; rowVersion: number;
  rateVersionId: string | null; offeringId: string | null; brandId: string | null; brandName: string | null;
  manufacturerModel: string | null; manufacturerSku: string | null; isPreferredOffering: boolean | null;
  supplyRate: string | null; labourRate: string | null; miscellaneousRate: string | null;
  markupPercent: string | null; markupAmount: string | null; quotedUnitRate: string | null;
};
export type BoqRevision = {
  id: string; designRevisionId: string; revisionNumber: number; title: string; changeSummary: string;
  status: 'draft' | 'submitted' | 'design_head_review' | 'costing' | 'purchase_review' | 'admin_review' | 'returned' | 'approved'; estimateCurrency: string;
  createdByUserId: string; submittedByUserId: string | null; submittedAt: string | null; rowVersion: number;
  templateId: string | null; templateNameSnapshot: string | null;
  sectionOrder?: string[] | null;
  costingUserId: string | null;
  purchaseHeadUserId: string | null; adminApproverUserId: string | null;
  technicalLines: BoqLine[];
  reviews: Array<{ reviewStage: 'legacy' | 'design_head' | 'purchase' | 'admin'; decision: 'approved' | 'returned'; reason: string | null; actorUserId: string; actedAt: string }>;
  canViewEstimate: boolean; canEditQuantity: boolean; canDesignHeadReview?: boolean; canEditCosting: boolean; canPurchaseReview: boolean; canFinalReview: boolean; canReassignChain?: boolean;
};
export type BoqCatalogDefaultAccessory = {
  childItemId: string;
  childItemCode: string;
  childItemName: string;
  childUnitId: string;
  childUnitSymbol: string;
  childAllowFractional: boolean;
  defaultQtyPerUnit: string;
  sortOrder: number;
  notes: string | null;
};

export type BoqCatalogItem = {
  id: string; code: string; name: string; specification: string | null;
  variantLabel?: string | null;
  itemType?: 'standard' | 'consumable';
  defaultBoqVisibility?: BoqLineVisibility;
  defaultAccessories?: BoqCatalogDefaultAccessory[];
  categoryId: string; categoryName: string; categoryDisplayOrder?: number;
  familyId: string | null; familyCode?: string | null; familyName: string | null;
  familyScopeDescription?: string | null;
  familyGroupVariantsInDocuments?: boolean;
  familyGroupVariantsInPdf?: boolean;
  specificationValues?: Record<string, string> | null;
  familySpecsMeta?: BoqFamilySpecMetaItem[];
  unitId: string; unitName: string; unitSymbol: string; allowFractional: boolean;
  createdVia?: 'manual' | 'inline_variant' | 'boq_import';
};
export type BoqTemplateStatus = 'draft' | 'active' | 'inactive';

export type DocumentBrandingPreviewConfig = {
  defaultPdfTemplate: PdfTemplateStyle;
  sectionBandColor: string;
  subSectionBandColor?: string;
  totalRowColor?: string;
  headerMode: CompanyQuotationSettings['headerMode'];
  showFooterBanner?: boolean;
  showSummaryCover?: boolean;
  showBrochurePage?: boolean;
  brochurePlacement?: CompanyQuotationSettings['brochurePlacement'];
  repeatLetterheadMode?: CompanyQuotationSettings['repeatLetterheadMode'];
  repeatMetaBoxMode?: CompanyQuotationSettings['repeatMetaBoxMode'];
  termsPlacement?: CompanyQuotationSettings['termsPlacement'];
  titles?: CompanyQuotationSettings['titles'];
  labels?: CompanyQuotationSettings['labels'];
  pdfColumns: QuotationPdfColumnsConfig;
  hasFullLetterhead: boolean;
  hasFullFooter?: boolean;
  hasBrochurePage?: boolean;
  hasLogo: boolean;
  hasSignature: boolean;
  hasStamp: boolean;
  brandingVersion: number;
  senderName: string;
  senderTagline: string | null;
  senderAddress: string | null;
  senderContact: string | null;
  senderGstin: string | null;
};

export type BoqTemplateSummary = { id: string; code: string; sectorId: string; sectorName: string; name: string; itemCount: number };
export type ConfigurableFamilySpecification = {
  familyId?: string;
  key: string;
  label: string;
  valueType: 'text' | 'number' | 'boolean' | string;
  unitLabel: string | null;
  unitOptionsJsonb?: Array<{ unit: string; toBaseFactor: number }> | null;
  isRequired: boolean;
  sortOrder: number;
};

export type ConfigurableFamilyInfo = {
  id: string;
  code: string;
  name: string;
  categoryId: string;
  categoryName?: string;
  defaultUnitId?: string | null;
  unitSymbol?: string | null;
  allowFractional?: boolean;
  groupVariantsInPdf?: boolean;
  allowInlineVariantConfig?: boolean;
  variantCodePrefix?: string | null;
  variantNameTemplate?: string | null;
  variantLabelTemplate?: string | null;
  specifications?: ConfigurableFamilySpecification[];
};

export type BoqWorkspace = {
  job: DesignJob;
  eligibleDesignRevisions: Array<{ id: string; revisionNumber: number; title: string; status: 'customer_approved' }>;
  documentBranding?: DocumentBrandingPreviewConfig;
  availableTemplates: BoqTemplateSummary[];
  categories?: Array<{ id: string; code: string; name: string; displayOrder: number }>;
  families?: ConfigurableFamilyInfo[];
  canCreateBoq?: boolean;
  boqs: BoqRevision[];
};

export type BoqTemplateItem = {
  id: string;
  parentLineId?: string | null;
  lineVisibility?: BoqLineVisibility;
  itemId: string;
  section: string;
  sortOrder: number;
  defaultQuantity: string;
  notes: string | null;
  itemCode: string;
  itemName: string;
  specification?: string | null;
  variantLabel?: string | null;
  itemStatus?: 'active' | 'inactive';
  itemType?: 'standard' | 'consumable';
  defaultBoqVisibility?: BoqLineVisibility;
  categoryId?: string;
  categoryName?: string;
  categoryDisplayOrder?: number;
  familyId?: string | null;
  familyName?: string | null;
  familyGroupVariantsInPdf?: boolean;
  unitId: string;
  unitSymbol: string;
  unitStatus?: 'active' | 'inactive';
  allowFractional: boolean;
};

export type BoqTemplate = {
  id: string;
  code: string;
  sectorId: string;
  sectorName: string;
  purposeId: string | null;
  purposeName: string | null;
  name: string;
  description: string | null;
  sectionOrder?: string[] | null;
  costingUserId?: string | null;
  costingUserName?: string | null;
  purchaseHeadUserId?: string | null;
  purchaseHeadUserName?: string | null;
  adminApproverUserId?: string | null;
  adminApproverUserName?: string | null;
  status: BoqTemplateStatus;
  rowVersion: number;
  updatedAt: string;
  itemCount: number;
  sectionCount: number;
  items?: BoqTemplateItem[];
};

export type BoqTemplateListFilters = {
  search?: string;
  sectorId?: string;
  purposeId?: string;
  status?: BoqTemplateStatus;
  page?: number;
  pageSize?: number;
};

export type BoqTemplateListResponse = {
  items: BoqTemplate[];
  total: number;
  page: number;
  pageSize: number;
};

export type BoqTemplateOptions = {
  sectors: Array<{ id: string; name: string; code: string; status: 'active' | 'inactive'; rowVersion: number }>;
  purposes: Array<{ id: string; code: string; name: string; status: 'active' | 'inactive' }>;
  categories: Array<{ id: string; code: string; name: string; displayOrder?: number }>;
  families: ConfigurableFamilyInfo[];
  items: BoqCatalogItem[];
};

export type BoqTemplateCatalogFilters = {
  search?: string;
  categoryId?: string;
  familyId?: string;
  page?: number;
  limit?: number;
};

export type BoqTemplateSaveInput = {
  sectorId: string;
  purposeId?: string | null;
  code?: string;
  name: string;
  description?: string | null;
  sectionOrder?: string[] | null;
  status?: BoqTemplateStatus;
  costingUserId?: string;
  purchaseHeadUserId?: string;
  adminApproverUserId?: string;
  expectedVersion?: number;
  items: Array<{
    clientId?: string;
    parentClientId?: string | null;
    lineVisibility?: BoqLineVisibility;
    itemId: string;
    section: string;
    defaultQuantity?: string;
    notes?: string | null;
  }>;
};

export const boqWorkspaceQuery = (jobId?: string) => queryOptions({
  queryKey: ['engineering', 'design-job', jobId, 'boqs'] as const,
  enabled: Boolean(jobId),
  queryFn: async ({ signal }) => {
    const response = await apiClient.get<ApiEnvelope<BoqWorkspace>>(`/engineering/design-jobs/${jobId}/boqs`, { signal });
    return response.data.data;
  },
});

export const boqCatalogQuery = (jobId?: string) => queryOptions({
  queryKey: ['engineering', 'design-job', jobId, 'boq-items'] as const,
  enabled: Boolean(jobId),
  queryFn: async ({ signal }) => {
    const response = await apiClient.get<ApiEnvelope<{ items: BoqCatalogItem[] }>>(`/engineering/design-jobs/${jobId}/boq-items`, { signal });
    return response.data.data.items;
  },
});

export const boqTemplatesQuery = (filters: BoqTemplateListFilters = {}) => queryOptions({
  queryKey: ['engineering', 'boq-templates', filters] as const,
  queryFn: async ({ signal }) => {
    const response = await apiClient.get<ApiEnvelope<BoqTemplateListResponse>>('/engineering/boq-templates', {
      params: filters,
      signal,
    });
    return response.data.data;
  },
});

export const boqTemplateDetailQuery = (templateId?: string) => queryOptions({
  queryKey: ['engineering', 'boq-templates', 'detail', templateId] as const,
  enabled: Boolean(templateId),
  queryFn: async ({ signal }) => {
    const response = await apiClient.get<ApiEnvelope<{ template: BoqTemplate & { items: BoqTemplateItem[] } }>>(
      `/engineering/boq-templates/${templateId}`,
      { signal },
    );
    return response.data.data.template;
  },
});

export const boqTemplateCatalogQuery = (filters: BoqTemplateCatalogFilters = {}) => queryOptions({
  queryKey: ['engineering', 'boq-templates', 'catalog', filters] as const,
  queryFn: async ({ signal }) => {
    const response = await apiClient.get<ApiEnvelope<{ items: BoqCatalogItem[]; total: number; page: number; limit: number }>>(
      '/engineering/boq-templates/catalog',
      { params: filters, signal },
    );
    return response.data.data;
  },
});

export const boqTemplateOptionsQuery = queryOptions({
  queryKey: ['engineering', 'boq-templates', 'options'] as const,
  queryFn: async ({ signal }) => (await apiClient.get<ApiEnvelope<BoqTemplateOptions>>('/engineering/boq-templates/options', { signal })).data.data,
});

export async function saveBoqTemplate(templateId: string | undefined, input: BoqTemplateSaveInput) {
  const response = await apiClient.request<ApiEnvelope<{ template: BoqTemplate }>>({
    method: templateId ? 'patch' : 'post',
    url: `/engineering/boq-templates${templateId ? `/${templateId}` : ''}`,
    data: input,
  });
  return response.data.data.template;
}

export async function cloneBoqTemplate(templateId: string, input: { name?: string; code?: string } = {}) {
  const response = await apiClient.post<ApiEnvelope<{ template: BoqTemplate }>>(
    `/engineering/boq-templates/${templateId}/clone`,
    input,
  );
  return response.data.data.template;
}

export async function updateBoqTemplateStatus(
  templateId: string,
  input: { status: BoqTemplateStatus; expectedVersion: number },
) {
  const response = await apiClient.patch<ApiEnvelope<{ template: BoqTemplate }>>(
    `/engineering/boq-templates/${templateId}/status`,
    input,
  );
  return response.data.data.template;
}

export async function createBoqRevision(jobId: string, input: { designRevisionId: string; sourceBoqRevisionId?: string; templateId?: string; startBlank?: boolean; title: string; changeSummary: string }) { await apiClient.post(`/engineering/design-jobs/${jobId}/boqs`, input); }
export async function saveBoqQuantity(jobId: string, boqId: string, line: BoqLine, quantity: string, expectedBoqVersion: number) { await apiClient.patch(`/engineering/design-jobs/${jobId}/boqs/${boqId}/lines/${line.id}`, { quantity, expectedBoqVersion, expectedLineVersion: line.rowVersion }); }
export type BoqSyncLineInput = {
  id?: string | null;
  clientId: string;
  parentClientId: string | null;
  sectionName?: string;
  itemId: string;
  description?: string;
  quantity: string;
  unitId: string;
  lineVisibility: BoqLineVisibility;
  notes?: string | null;
  sortOrder: number;
};

export async function syncBoqTemplateItems(
  templateId: string,
  input: {
    rowVersion: number;
    sectionOrder?: string[] | null;
    lines: BoqSyncLineInput[];
  },
) {
  const response = await apiClient.put<ApiEnvelope<{ rowVersion: number; template: BoqTemplate; items: BoqTemplateItem[] }>>(
    `/engineering/boq-templates/${templateId}/items`,
    input,
  );
  return response.data.data;
}

export async function syncBoqLines(
  jobId: string,
  boqId: string,
  input: {
    rowVersion: number;
    sectionOrder?: string[] | null;
    lines: BoqSyncLineInput[];
  },
) {
  const response = await apiClient.put<ApiEnvelope<{ rowVersion: number; sectionOrder?: string[] | null; technicalLines: BoqLine[] }>>(
    `/engineering/design-jobs/${jobId}/boqs/${boqId}/lines`,
    input,
  );
  return response.data.data;
}

export async function saveBoqQuantitiesBatch(jobId: string, boqId: string, input: { expectedVersion: number; updates: Array<{ lineId: string; quantity: string }> }) {
  return (await apiClient.patch<ApiEnvelope<{ rowVersion: number; technicalLines: BoqLine[] }>>(`/engineering/design-jobs/${jobId}/boqs/${boqId}/lines/quantities`, input)).data.data;
}
export async function reorderBoqLines(jobId: string, boqId: string, input: { expectedVersion: number; orderedLineIds: string[] }) {
  return (await apiClient.patch<ApiEnvelope<{ rowVersion: number; technicalLines: BoqLine[] }>>(`/engineering/design-jobs/${jobId}/boqs/${boqId}/lines/reorder`, input)).data.data;
}
export async function applyBoqTemplate(jobId: string, boqId: string, input: { expectedVersion: number; templateId: string; mode: 'replace' | 'append' }) {
  return (await apiClient.post<ApiEnvelope<{ revision: BoqRevision; technicalLines: BoqLine[] }>>(`/engineering/design-jobs/${jobId}/boqs/${boqId}/apply-template`, input)).data.data;
}
export async function addBoqLines(jobId: string, boqId: string, input: { expectedVersion: number; items: Array<{ itemId: string; section?: string; quantity?: string; drawingReference?: string; notes?: string }> }) {
  return (await apiClient.post<ApiEnvelope<{ rowVersion: number; technicalLines: BoqLine[] }>>(`/engineering/design-jobs/${jobId}/boqs/${boqId}/lines`, input)).data.data;
}
export async function removeBoqLine(jobId: string, boqId: string, lineId: string, expectedVersion: number) {
  return (await apiClient.delete<ApiEnvelope<{ rowVersion: number; technicalLines: BoqLine[] }>>(`/engineering/design-jobs/${jobId}/boqs/${boqId}/lines/${lineId}`, { data: { expectedVersion } })).data.data;
}
export async function bulkDeleteBoqLines(jobId: string, boqId: string, input: { expectedVersion: number; lineIds: string[] }) {
  return (await apiClient.post<ApiEnvelope<{ rowVersion: number; technicalLines: BoqLine[] }>>(`/engineering/design-jobs/${jobId}/boqs/${boqId}/lines/bulk-delete`, input)).data.data;
}
export async function bulkUpdateBoqLines(jobId: string, boqId: string, input: { expectedVersion: number; lineIds: string[]; patch: { sectionName?: string; quantity?: string } }) {
  return (await apiClient.patch<ApiEnvelope<{ rowVersion: number; technicalLines: BoqLine[] }>>(`/engineering/design-jobs/${jobId}/boqs/${boqId}/lines/bulk-update`, input)).data.data;
}
export async function duplicateBoqLines(jobId: string, boqId: string, input: { expectedVersion: number; lineIds: string[] }) {
  return (await apiClient.post<ApiEnvelope<{ rowVersion: number; technicalLines: BoqLine[] }>>(`/engineering/design-jobs/${jobId}/boqs/${boqId}/lines/duplicate`, input)).data.data;
}
export function boqTechnicalExcelUrl(jobId: string, boqId: string) {
  const baseUrl = import.meta.env.VITE_API_BASE_URL || '/api/v1';
  return `${baseUrl}/engineering/design-jobs/${jobId}/boqs/${boqId}/export/technical-excel`;
}
export function boqTemplateExcelUrl(templateId: string) {
  const baseUrl = import.meta.env.VITE_API_BASE_URL || '/api/v1';
  return `${baseUrl}/engineering/boq-templates/${templateId}/export/excel`;
}
export async function submitBoq(jobId: string, boqId: string, expectedVersion: number) { await apiClient.post(`/engineering/design-jobs/${jobId}/boqs/${boqId}/submit`, { expectedVersion }); }
export async function reviewBoq(jobId: string, boqId: string, input: { decision: 'approved' | 'returned'; reason?: string; expectedVersion: number }) { await apiClient.post(`/engineering/design-jobs/${jobId}/boqs/${boqId}/design-head-review`, input); }
