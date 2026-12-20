import { queryOptions } from "@tanstack/react-query";
import type {
  PdfTemplateStyle,
  QuotationPdfRenderSnapshot,
} from "@fire-safety/shared/pdf-templates";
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
  currency: string | null;
  grandTotal: string | null;
  updatedAt: string | null;
};

type Page<T> = { items: T[]; total: number; page: number; pageSize: number };

export const quotationQueueQuery = (filters: {
  search?: string;
  status?: QuotationStatus;
  commercialState?: "unawarded" | "quoted" | "awarded" | "lost" | "on_hold";
  sectorId?: string;
  assigneeUserId?: string;
  page: number;
  pageSize: number;
  sort: "quotationNumber" | "title" | "status" | "updatedAt" | "grandTotal";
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
  unitSymbol: string;
  quantity: string;
  unitRate: string;
  supplyRate: string;
  labourRate: string;
  miscellaneousRate: string;
  markupPercent: string;
  markupAmount: string;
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

function parseScaled4(raw: string): bigint | null {
  const trimmed = raw.trim();
  if (!/^\d{1,14}(?:\.\d{1,4})?$/.test(trimmed)) return null;
  const [whole = "0", frac = ""] = trimmed.split(".");
  return BigInt(whole) * 10_000n + BigInt(frac.padEnd(4, "0"));
}

function roundDivHalfUp(numerator: bigint, denominator: bigint): bigint {
  return (numerator + denominator / 2n) / denominator;
}

function formatScaled(value: bigint, decimals: number): string {
  const factor = BigInt(10 ** decimals);
  const whole = value / factor;
  const frac = value % factor;
  return `${whole.toString()}.${frac.toString().padStart(decimals, "0")}`;
}

export function calculateQuotationLinePreview(input: {
  quantity: string;
  supplyRate: string;
  labourRate: string;
  miscellaneousRate: string;
  markupPercent: string;
}): {
  valid: boolean;
  markupAmount: string;
  quotedUnitRate: string;
  lineTotal: string;
} {
  const qty = parseScaled4(input.quantity);
  const supply = parseScaled4(input.supplyRate);
  const labour = parseScaled4(input.labourRate);
  const misc = parseScaled4(input.miscellaneousRate);
  const markupPct = parseScaled4(input.markupPercent);
  if (
    qty === null ||
    supply === null ||
    labour === null ||
    misc === null ||
    markupPct === null ||
    markupPct > 10_000_000n
  ) {
    return {
      valid: false,
      markupAmount: "0.0000",
      quotedUnitRate: "0.0000",
      lineTotal: "0.00",
    };
  }
  const base = supply + labour;
  const markupAmount = roundDivHalfUp(base * markupPct, 1_000_000n);
  const quotedUnitRate = base + markupAmount + misc;
  const lineTotal2 = roundDivHalfUp(qty * quotedUnitRate, 1_000_000n);
  return {
    valid: true,
    markupAmount: formatScaled(markupAmount, 4),
    quotedUnitRate: formatScaled(quotedUnitRate, 4),
    lineTotal: formatScaled(lineTotal2, 2),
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
