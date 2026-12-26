import { queryOptions } from "@tanstack/react-query";
import {
  calculateQuotationLinePricing,
  type MarkupBasis,
  type PdfTemplateStyle,
  type QuotationPdfRenderSnapshot,
} from "@fire-safety/shared/pdf-templates";

export type { MarkupBasis };
import { apiClient, type ApiEnvelope } from "@/api/client";
import type { DesignJob, DocumentBrandingPreviewConfig } from "@/api/engineering";

export type QuotationStatus =
  | "draft"
  | "submitted"
  | "returned"
  | "approved"
  | "issued"
  | "accepted"
  | "declined";

export type QuotationQueueStatusFilter = QuotationStatus | "not_prepared";

export type QuotationQueueSortField =
  | "quotationNumber"
  | "title"
  | "status"
  | "commercialState"
  | "revisionNumber"
  | "updatedAt"
  | "grandTotal";

export type QuotationQueueSummary = {
  notPrepared: number;
  readyToQuote: number;
  draft: number;
  submitted: number;
  returned: number;
  approved: number;
  issued: number;
  accepted: number;
  declined: number;
  pipelineValue: string;
};

export type QuotationDocumentDetails = {
  senderName?: string;
  senderTagline?: string;
  senderAddress?: string;
  senderContact?: string;
  senderGstin?: string;
  recipientAddress?: string;
  recipientGstin?: string;
  documentDate?: string;
  recipientContact?: string;
  recipientPhone?: string;
  bankDetails?: string;
  signatory?: string;
};

export type QuotationQueueItem = {
  jobId: string;
  jobTitle: string;
  leadNumber: string;
  customerName?: string | null;
  sectorId?: string;
  sectorName?: string;
  opportunityCommercialState:
    | "unawarded"
    | "quoted"
    | "awarded"
    | "lost"
    | "on_hold";
  quotationId: string | null;
  quotationNumber: string | null;
  revisionId: string | null;
  revisionNumber: number | null;
  status: QuotationStatus | null;
  quotationStatusBucket?: QuotationQueueStatusFilter;
  currency: string | null;
  grandTotal: string | null;
  validityDays?: number | null;
  issuedAt?: string | null;
  validUntil?: string | null;
  updatedAt: string | null;
  jobUpdatedAt?: string | null;
  revisionCount?: number;
  lineCount?: number;
  missingOfferingCount?: number;
  zeroRateCount?: number;
  approvedBoqRevisionNumber?: number | null;
};

type Page<T> = {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  quoteSummary?: QuotationQueueSummary;
};

export const quotationQueueQuery = (filters: {
  search?: string;
  status?: QuotationQueueStatusFilter;
  commercialState?: "unawarded" | "quoted" | "awarded" | "lost" | "on_hold";
  sectorId?: string;
  assigneeUserId?: string;
  page: number;
  pageSize: number;
  sort: QuotationQueueSortField;
  direction: "asc" | "desc";
}) =>
  queryOptions({
    queryKey: ["engineering", "quotations", filters] as const,
    queryFn: async ({ signal }) => {
      const params = Object.fromEntries(
        Object.entries(filters).filter(([, v]) => v !== undefined && v !== ""),
      );
      const response = await apiClient.get<
        ApiEnvelope<Page<QuotationQueueItem>>
      >("/engineering/quotations", { params, signal });
      return response.data.data;
    },
  });

export function quotationQueueExcelUrl(filters: {
  search?: string;
  status?: QuotationQueueStatusFilter;
  commercialState?: "unawarded" | "quoted" | "awarded" | "lost" | "on_hold";
  sectorId?: string;
  assigneeUserId?: string;
  sort?: QuotationQueueSortField;
  direction?: "asc" | "desc";
}) {
  const params = Object.fromEntries(
    Object.entries(filters).filter(([, v]) => v !== undefined && v !== ""),
  );
  return apiClient.getUri({
    url: "/engineering/quotations/export.xlsx",
    params,
  });
}

export type QuotationReadinessItem = {
  key: string;
  label: string;
  status: "complete" | "missing" | "warning";
  detail: string;
  actionTarget:
    | "lines"
    | "document_details"
    | "terms"
    | "review"
    | "issue"
    | "customer_decision"
    | "payment_plan"
    | "project_start";
};

export type QuotationNextStepReadiness = {
  currentStage: QuotationStatus;
  nextStageLabel: string;
  isReady: boolean;
  completedCount: number;
  totalCount: number;
  items: QuotationReadinessItem[];
};

export type QuotationLine = {
  id: string;
  boqLineId: string;
  parentLineId?: string | null;
  lineVisibility?: "customer" | "internal_bundled";
  bundlePricingMode?: "rollup_children" | "lump_sum_parent";
  lineNumber: number;
  sortOrder?: number;
  section: string;
  categoryDisplayOrder?: number;
  familyId?: string | null;
  familyCode?: string | null;
  familyName?: string | null;
  familyScopeDescription?: string | null;
  familyGroupVariantsInDocuments?: boolean;
  familyGroupVariantsInPdf?: boolean;
  sharedBoqDescription?: string | null;
  variantLabel?: string | null;
  specificationValues?: Record<string, string> | null;
  familySpecsMeta?: Array<{ key: string; label: string; unitLabel: string | null; sortOrder: number }>;
  hasCustomSpecificationOverride?: boolean;
  itemCode: string;
  itemName: string;
  specification: string;
  offeringId: string | null;
  boqCostOptionId: string | null;
  brandId: string | null;
  brandName: string | null;
  manufacturerModel: string | null;
  manufacturerSku: string | null;
  offeringOptions: Array<{
    id: string;
    costOptionId: string;
    rateVersionId?: string | null;
    brandId: string | null;
    brandName: string | null;
    manufacturerModel: string;
    manufacturerSku: string | null;
    isPreferred: boolean;
    supplyRate: string;
    labourRate: string;
    miscellaneousRate: string;
    markupPercent: string;
    markupAmount: string;
    quotedUnitRate: string;
    lineTotal: string;
  }>;
  defaultRateVersionId?: string | null;
  defaultSupplyRate?: string;
  defaultLabourRate?: string;
  defaultMiscRate?: string;
  isRateOverridden?: boolean;
  isRateOnly?: boolean;
  itemId?: string | null;
  catalogScope?: 'master' | 'draft_custom';
  tenderSectionPath?: string | null;
  tenderItemCode?: string | null;
  tenderDescription?: string | null;
  matchedVia?: string | null;
  unitSymbol: string;
  quantity: string;
  unitRate: string;
  supplyRate: string;
  labourRate: string;
  miscellaneousRate: string;
  markupPercent: string;
  markupAmount: string;
  updatedSupplyRate?: string;
  quotedUnitRate: string;
  discountAmount: string;
  lineSubtotal: string;
  lineTotal: string;
  notes: string | null;
  rowVersion: number;
};

export type QuotationRevision = {
  documentDetails: QuotationDocumentDetails;
  sectionOrder?: string[] | null;
  hideMiscellaneous?: boolean;
  markupBasis?: MarkupBasis;
  id: string;
  quotationId: string;
  boqRevisionId: string;
  revisionNumber: number;
  status: QuotationStatus;
  title: string;
  customerName: string;
  currency: string;
  validityDays: number;
  exclusions: string;
  deliveryTerms: string;
  paymentTerms: string;
  taxLabel: string | null;
  subtotal: string;
  lineDiscountTotal: string;
  additionalDiscount: string;
  taxAmount: string;
  roundingAdjustment: string;
  grandTotal: string;
  paymentPlan?: null | { cashPercentage: string; nonCashPercentage: string };
  unresolvedDraftItemsCount?: number;
  createdByUserId: string;
  submittedByUserId: string | null;
  submittedAt: string | null;
  approvedByUserId: string | null;
  approvedAt: string | null;
  issuedByUserId: string | null;
  issuedAt: string | null;
  rowVersion: number;
  createdAt: string;
  updatedAt: string;
  lines: QuotationLine[];
  overriddenLineCount?: number;
  nextStepReadiness?: QuotationNextStepReadiness;
  isContributor: boolean;
  review: null | {
    decision: "approved" | "returned";
    reason: string | null;
    actorUserId: string;
    actedAt: string;
  };
  issueDocument: null | {
    id: string;
    originalName: string;
    mimeType: string;
    sizeBytes: number;
    templateVersion: string;
    isDemo: boolean;
    createdAt: string;
  };
  customerDecision: null | {
    decision: "accepted" | "declined";
    evidenceReference: string;
    customerOrderReference: string | null;
    notes: string | null;
    recordedByUserId: string;
    recordedAt: string;
  };
};

export type QuotationWorkspace = {
  defaults: {
    validityDays: number;
    exclusions: string;
    deliveryTerms: string;
    paymentTerms: string;
  };
  job: DesignJob;
  context: {
    jobId: string;
    jobTitle: string;
    opportunityId: string;
    opportunityCommercialState: string;
    leadId: string;
    leadNumber: string;
    leadStage: string;
    customerId: string;
    customerName: string;
  };
  quotation: null | { id: string; quotationNumber: string; createdAt: string };
  eligibleBoqs: Array<{
    id: string;
    revisionNumber: number;
    title: string;
    designRevisionId: string;
  }>;
  revisions: QuotationRevision[];
  capabilities: {
    canWrite: boolean;
    canApprove: boolean;
    canOverrideApprovals: boolean;
    canIssue: boolean;
    canRecordDecision: boolean;
    canViewPaymentPlan: boolean;
    canWritePaymentPlan: boolean;
  };
  documentMode: "demo";
  quotationPolicy?: {
    allowedParentPricingModes: Array<"rollup_children" | "lump_sum_parent">;
    defaultParentPricingMode: "rollup_children" | "lump_sum_parent";
    defaultMarkupBasis?: MarkupBasis;
  };
  documentBranding?: DocumentBrandingPreviewConfig;
};

export const quotationWorkspaceQuery = (jobId?: string) =>
  queryOptions({
    queryKey: ["engineering", "design-job", jobId, "quotations"] as const,
    enabled: Boolean(jobId),
    queryFn: async ({ signal }) => {
      const response = await apiClient.get<ApiEnvelope<QuotationWorkspace>>(
        `/engineering/design-jobs/${jobId}/quotations`,
        { signal },
      );
      return response.data.data;
    },
  });

export async function createQuotationRevision(
  jobId: string,
  input: {
    boqRevisionId: string;
    sourceRevisionId?: string;
    title: string;
    exclusions: string;
    deliveryTerms: string;
    paymentTerms: string;
  },
) {
  await apiClient.post(`/engineering/design-jobs/${jobId}/quotations`, input);
}

export async function updateQuotationHeader(
  jobId: string,
  revisionId: string,
  input: {
    title: string;
    validityDays: number;
    exclusions: string;
    deliveryTerms: string;
    paymentTerms: string;
    additionalDiscount: string;
    taxLabel?: string;
    taxAmount: string;
    roundingAdjustment: string;
    sectionOrder?: string[] | null;
    expectedVersion: number;
  },
) {
  await apiClient.patch(
    `/engineering/design-jobs/${jobId}/quotations/${revisionId}`,
    input,
  );
}

export async function updateQuotationSectionOrder(
  jobId: string,
  revisionId: string,
  input: { expectedVersion: number; sectionOrder: string[] | null },
) {
  await apiClient.patch(
    `/engineering/design-jobs/${jobId}/quotations/${revisionId}/section-order`,
    input,
  );
}

export async function updateQuotationMiscVisibility(
  jobId: string,
  revisionId: string,
  input: { expectedVersion: number; hideMiscellaneous: boolean },
) {
  await apiClient.patch(
    `/engineering/design-jobs/${jobId}/quotations/${revisionId}/miscellaneous-visibility`,
    input,
  );
}

export async function updateQuotationMarkupBasis(
  jobId: string,
  revisionId: string,
  input: { expectedVersion: number; markupBasis: MarkupBasis },
) {
  const response = await apiClient.patch<
    ApiEnvelope<{ revision: QuotationRevision; lines: QuotationLine[] }>
  >(
    `/engineering/design-jobs/${jobId}/quotations/${revisionId}/markup-basis`,
    input,
  );
  return response.data.data;
}

export const quotationPreviewUrl = (
  jobId: string,
  revisionId: string,
  template?: PdfTemplateStyle,
) =>
  apiClient.getUri({
    url: `/engineering/design-jobs/${jobId}/quotations/${revisionId}/preview.pdf`,
    params: template ? { template } : undefined,
  });

export async function updateQuotationDocumentDetails(
  jobId: string,
  revisionId: string,
  details: QuotationDocumentDetails,
  expectedVersion: number,
) {
  await apiClient.patch(
    `/engineering/design-jobs/${jobId}/quotations/${revisionId}/document-details`,
    { details, expectedVersion },
  );
}

export async function updateQuotationLine(
  jobId: string,
  revisionId: string,
  lineId: string,
  input: {
    offeringId: string;
    supplyRate?: string;
    labourRate?: string;
    miscellaneousRate?: string;
    markupPercent?: string;
    notes?: string;
    expectedRevisionVersion: number;
    expectedLineVersion: number;
  },
) {
  await apiClient.patch(
    `/engineering/design-jobs/${jobId}/quotations/${revisionId}/lines/${lineId}`,
    input,
  );
}

export type QuotationLinePricingUpdate = {
  lineId: string;
  expectedLineVersion?: number;
  offeringId?: string;
  bundlePricingMode?: "rollup_children" | "lump_sum_parent";
  supplyRate?: string;
  labourRate?: string;
  miscellaneousRate?: string;
  markupPercent?: string;
  notes?: string | null;
};

export async function updateQuotationLinesPricing(
  jobId: string,
  revisionId: string,
  input: { expectedVersion: number; updates: QuotationLinePricingUpdate[] },
) {
  const response = await apiClient.patch<
    ApiEnvelope<{ revision: QuotationRevision; lines: QuotationLine[] }>
  >(
    `/engineering/design-jobs/${jobId}/quotations/${revisionId}/lines/pricing`,
    input,
  );
  return response.data.data;
}

export async function bulkMarkupQuotation(
  revisionId: string,
  input: {
    expectedVersion: number;
    lineIds?: string[];
    sectionName?: string;
    markupPercent: string;
  },
) {
  const response = await apiClient.patch<
    ApiEnvelope<{ revision: QuotationRevision; lines: QuotationLine[] }>
  >(`/quotations/${revisionId}/bulk-markup`, input);
  return response.data.data;
}

function isValidNonNeg4(raw: string): boolean {
  return /^\d{1,14}(?:\.\d{1,4})?$/.test(raw.trim());
}

export function calculateQuotationLinePreview(input: {
  quantity: string;
  supplyRate: string;
  labourRate: string;
  miscellaneousRate: string;
  markupPercent: string;
  markupBasis?: MarkupBasis;
}): {
  valid: boolean;
  markupAmount: string;
  updatedSupplyRate: string;
  quotedUnitRate: string;
  lineTotal: string;
} {
  if (
    !isValidNonNeg4(input.quantity) ||
    !isValidNonNeg4(input.supplyRate) ||
    !isValidNonNeg4(input.labourRate) ||
    !isValidNonNeg4(input.miscellaneousRate) ||
    !isValidNonNeg4(input.markupPercent) ||
    Number(input.markupPercent.trim()) > 1000
  ) {
    return {
      valid: false,
      markupAmount: "0.0000",
      updatedSupplyRate: "0.0000",
      quotedUnitRate: "0.0000",
      lineTotal: "0.00",
    };
  }
  const res = calculateQuotationLinePricing({
    quantity: input.quantity.trim(),
    supplyRate: input.supplyRate.trim(),
    labourRate: input.labourRate.trim(),
    miscellaneousRate: input.miscellaneousRate.trim(),
    markupPercent: input.markupPercent.trim(),
    markupBasis: input.markupBasis,
  });
  return {
    valid: true,
    markupAmount: res.markupAmount,
    updatedSupplyRate: res.updatedSupplyRate,
    quotedUnitRate: res.quotedUnitRate,
    lineTotal: res.lineAmount,
  };
}

export async function updateQuotationPaymentPlan(
  jobId: string,
  revisionId: string,
  input: {
    cashPercentage: string;
    nonCashPercentage: string;
    expectedVersion: number;
  },
) {
  await apiClient.patch(
    `/engineering/design-jobs/${jobId}/quotations/${revisionId}/payment-plan`,
    input,
  );
}

export async function submitQuotation(
  jobId: string,
  revisionId: string,
  expectedVersion: number,
) {
  await apiClient.post(
    `/engineering/design-jobs/${jobId}/quotations/${revisionId}/submit`,
    { expectedVersion },
  );
}

export async function reviewQuotation(
  jobId: string,
  revisionId: string,
  input: {
    decision: "approved" | "returned";
    reason?: string;
    expectedVersion: number;
  },
) {
  await apiClient.post(
    `/engineering/design-jobs/${jobId}/quotations/${revisionId}/review`,
    input,
  );
}

export async function issueQuotation(
  jobId: string,
  revisionId: string,
  expectedVersion: number,
  template?: PdfTemplateStyle,
) {
  await apiClient.post(
    `/engineering/design-jobs/${jobId}/quotations/${revisionId}/issue`,
    template ? { expectedVersion, template } : { expectedVersion },
  );
}

export type QuotationPdfRenderSnapshotRef = QuotationPdfRenderSnapshot;

export type QuotationDeclineOutcome =
  | "keep_negotiating"
  | "mark_lost"
  | "put_on_hold";

export async function recordQuotationDecision(
  jobId: string,
  revisionId: string,
  input: {
    decision: "accepted" | "declined";
    leadOutcome?: QuotationDeclineOutcome;
    evidenceReference: string;
    customerOrderReference?: string;
    notes?: string;
    expectedVersion: number;
  },
) {
  await apiClient.post(
    `/engineering/design-jobs/${jobId}/quotations/${revisionId}/customer-decision`,
    input,
  );
}

export function quotationDocumentUrl(
  jobId: string,
  revisionId: string,
  documentId: string,
) {
  return apiClient.getUri({
    url: `/engineering/design-jobs/${jobId}/quotations/${revisionId}/documents/${documentId}`,
  });
}

export function quotationExcelUrl(jobId: string, revisionId: string) {
  return apiClient.getUri({
    url: `/engineering/design-jobs/${jobId}/quotations/${revisionId}/export.xlsx`,
  });
}

export function quotationCustomerExcelUrl(jobId: string, revisionId: string) {
  return apiClient.getUri({
    url: `/engineering/design-jobs/${jobId}/quotations/${revisionId}/export/customer-excel`,
  });
}

export async function applyPreferredQuotationOfferings(
  jobId: string,
  revisionId: string,
  input: {
    expectedVersion: number;
    lineIds?: string[];
    onlyUnselected?: boolean;
  },
) {
  const response = await apiClient.post<
    ApiEnvelope<{ appliedCount: number; revision: QuotationRevision; lines: QuotationLine[] }>
  >(`/engineering/design-jobs/${jobId}/quotations/${revisionId}/lines/apply-preferred`, input);
  return response.data.data;
}
