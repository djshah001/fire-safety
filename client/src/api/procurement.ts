import { queryOptions } from '@tanstack/react-query';
import { apiClient, type ApiEnvelope } from '@/api/client';

export type RequisitionStatus = 'pending_approval' | 'open' | 'sourcing' | 'selected';
export type RequisitionCategory = 'boq_scope' | 'site_consumable';
export type Equivalence = 'equivalent' | 'deviation' | 'unknown';

export type ProcurementRequisition = {
  id: string; requisitionNumber: string; title: string; status: RequisitionStatus;
  requestCategory?: RequisitionCategory;
  reason?: string | null;
  nonConsumableExceptionBy?: string | null;
  nonConsumableExceptionReason?: string | null;
  approvedByUserId?: string | null;
  approvedByName?: string | null;
  approvedAt?: string | null;
  projectId: string; projectNumber: string; projectTitle: string;
  quotationRevisionId?: string | null; quotationNumber?: string | null; quotationRevisionNumber?: number | null;
  buyerUserId: string; purchaseManagerUserId: string; requiredBy: string;
  deliveryLocation: string;
  deliveryDestinationType?: 'central_warehouse' | 'direct_to_site';
  deliveryWarehouseId?: string | null;
  deliveryWarehouseName?: string | null;
  rowVersion: number; updatedAt: string;
  rfqId: string | null; rfqNumber: string | null; rfqStatus: 'open' | 'selected' | 'cancelled' | null;
  offerCount: number;
};

export type DemandLine = {
  id: string; lineNumber: number; itemId: string;
  categoryId?: string | null; categoryName?: string | null;
  brandOfferingId?: string | null; quotationLineId?: string | null;
  brandNameSnapshot?: string | null; modelSkuSnapshot?: string | null;
  projectAllocationQty?: string; storeReplenishmentQty?: string;
  destinationType?: 'warehouse' | 'direct_to_site';
  deliveryDestinationType?: 'central_warehouse' | 'direct_to_site' | null;
  itemCodeSnapshot: string; itemNameSnapshot: string;
  specificationSnapshot: string; unitId: string; unitSymbolSnapshot: string; quantity: string;
};

export type EligibleBrand = {
  id: string;
  name: string;
  code: string;
  model: string | null;
  sku: string | null;
  isPreferred: boolean;
};

export type RfqLine = DemandLine & {
  rfqId: string;
  requisitionLineId: string;
  eligibleBrands?: EligibleBrand[];
};

export type VendorOfferLine = {
  id: string; vendorOfferId: string; rfqLineId: string; lineNumber: number; unitRate: string; lineTotal: string;
  brandOffered: string; specificationOffered: string; equivalence: Equivalence; deviationNotes: string | null;
  substitutionReview: null | { id: string; vendorOfferLineId: string; decision: 'approved' | 'rejected'; reason: string; reviewedByUserId: string; reviewedByName: string; reviewedAt: string };
};

export type VendorOffer = {
  id: string; vendorId: string; vendorName: string; vendorCode: string; vendorReference: string;
  currency: string; taxBasis: string; freightAmount: string; leadTimeDays: number | null;
  paymentTerms: string; warranty: string; validUntil: string | null; subtotal: string; total: string;
  status: 'submitted'; recordedByUserId: string; submittedAt: string; lines: VendorOfferLine[];
};

export type LineAward = {
  id: string;
  selectionDecisionId: string;
  rfqLineId: string;
  winningVendorId: string;
  winningOfferId: string;
  winningOfferLineId: string;
  awardedQuantity: string;
  selectionReason: string;
  generatedPoId: string | null;
  vendorName: string;
  vendorCode: string;
  poNumber: string | null;
  createdAt: string;
};

export type ProcurementWorkspace = {
  requisition: ProcurementRequisition & {
    boqRevisionId: string | null;
    quotationRevisionId: string | null;
    quotationNumber?: string | null;
    quotationRevisionNumber?: number | null;
    notes: string | null;
    createdAt: string;
    buyerName: string;
    purchaseManagerName: string;
  };
  lines: DemandLine[];
  activeVendors: Array<{
    id: string;
    code: string;
    name: string;
    categories?: Array<{ id: string; code: string; name: string }>;
    brands?: Array<{ id: string; code: string; name: string }>;
  }>;
  priceInquiries?: Array<{ id: string; inquiryCode: string; title: string; status: string; createdAt: string }>;
  generatedPurchaseOrders?: Array<{ id: string; poNumber: string; vendorId: string; status: string }>;
  rfq: null | { id: string; rfqNumber: string; status: 'open' | 'selected' | 'cancelled'; responseDueDate: string; commercialTerms: string; rowVersion: number; createdAt: string };
  rfqLines: RfqLine[];
  invitedVendors: Array<{ id: string; code: string; name: string }>;
  offers: VendorOffer[];
  comparison: null | { id: string; status: 'open' | 'selected'; rowVersion: number; createdAt: string; updatedAt: string };
  selection: null | { id: string; selectedOfferId: string; selectionReason: string; singleSourceExceptionReason: string | null; selectedByUserId: string; selectedAt: string };
  lineAwards: LineAward[];
  capabilities: { canManageRfq: boolean; canRecordOffer: boolean; canSelect: boolean };
};

export type RequisitionOptionQuotation = {
  quotationRevisionId: string;
  quotationId: string;
  quotationNumber: string;
  revisionNumber: number;
  title: string;
  acceptedAt: string | null;
  grandTotal: string;
  currency: string;
};

export type RequisitionOptionLine = {
  quotationLineId: string;
  lineNumber: number;
  sectionName?: string | null;
  itemId: string;
  itemCode: string;
  itemName: string;
  itemType?: 'standard' | 'consumable' | 'service';
  specification: string;
  unitId: string;
  unitSymbol: string;
  allowFractional?: boolean;
  brandOfferingId: string | null;
  brandName: string | null;
  modelSku: string | null;
  quotedQty: string;
  alreadyMirRequestedQty: string;
  alreadyRequisitionedOrOrderedQty: string;
  remainingNeedQty: string;
  storeOnHandQty: string;
  storeReservedQty: string;
  storeFreeAvailableQty: string;
  centralStoreStock?: {
    onHand: string;
    reserved: string;
    freeQty: string;
  };
  siteStockOnHandQty?: string;
  incomingOpenPoQty: string;
  minStock: string;
  maxStock: string;
  suggestedShortageQty: string;
  suggestedReplenishmentQty: string;
  suggestedOrderQty: string;
};

export type RequisitionCatalogItem = {
  id: string;
  code: string;
  name: string;
  itemType: 'standard' | 'consumable';
  specification: string | null;
  unitId: string;
  unitSymbol: string;
  allowFractional: boolean;
};

export type ProcurementCreateOptions = {
  projects: Array<{
    id: string;
    projectNumber: string;
    title: string;
    siteName?: string | null;
    siteAddress?: string | null;
    defaultDeliveryLocation: string;
    acceptedQuotation: RequisitionOptionQuotation | null;
    managers: Array<{ id: string; name: string; email: string }>;
  }>;
  warehouses: Array<{
    id: string;
    code: string;
    name: string;
    warehouseType: string;
  }>;
  selectedWarehouseId: string | null;
  selectedProjectId: string | null;
  acceptedQuotation: RequisitionOptionQuotation | null;
  activeCatalogItems?: RequisitionCatalogItem[];
  lines: RequisitionOptionLine[];
};

type Page<T> = { items: T[]; total: number; page: number; pageSize: number };
type ListFilters = { search?: string; status?: RequisitionStatus; page: number; pageSize: number; sort: 'requisitionNumber' | 'title' | 'status' | 'requiredBy' | 'updatedAt'; direction: 'asc' | 'desc' };

export const procurementRequisitionsQuery = (filters: ListFilters) => queryOptions({
  queryKey: ['procurement', 'requisitions', filters] as const,
  queryFn: async ({ signal }) => (await apiClient.get<ApiEnvelope<Page<ProcurementRequisition>>>('/procurement/requisitions', { params: filters, signal })).data.data,
});

export const procurementCreateOptionsQuery = (params?: { projectId?: string; warehouseId?: string; enabled?: boolean }) => queryOptions({
  queryKey: ['procurement', 'requisitions', 'options', params?.projectId ?? '', params?.warehouseId ?? ''] as const,
  enabled: params?.enabled ?? true,
  queryFn: async ({ signal }) =>
    (
      await apiClient.get<ApiEnvelope<ProcurementCreateOptions>>('/procurement/requisitions/options', {
        params: {
          projectId: params?.projectId || undefined,
          warehouseId: params?.warehouseId || undefined,
        },
        signal,
      })
    ).data.data,
});

export const procurementWorkspaceQuery = (requisitionId?: string) => queryOptions({
  queryKey: ['procurement', 'requisitions', requisitionId] as const,
  enabled: Boolean(requisitionId),
  queryFn: async ({ signal }) => (await apiClient.get<ApiEnvelope<ProcurementWorkspace>>(`/procurement/requisitions/${requisitionId}`, { signal })).data.data,
});

export async function createProcurementRequisition(input: {
  projectId: string;
  requestCategory?: RequisitionCategory;
  quotationRevisionId?: string | null;
  warehouseId?: string;
  deliveryDestinationType?: 'central_warehouse' | 'direct_to_site';
  deliveryWarehouseId?: string | null;
  title: string;
  purchaseManagerUserId: string;
  requiredBy: string;
  deliveryLocation: string;
  reason?: string | null;
  nonConsumableExceptionReason?: string | null;
  notes?: string;
  lines: Array<{
    quotationLineId?: string | null;
    itemId?: string | null;
    brandOfferingId?: string | null;
    unitId?: string | null;
    quantity: string;
    projectAllocationQty?: string;
    storeReplenishmentQty?: string;
    deliveryDestinationType?: 'central_warehouse' | 'direct_to_site' | null;
    destinationType?: 'warehouse' | 'direct_to_site' | null;
  }>;
}) {
  return (await apiClient.post<ApiEnvelope<{ requisition: { id: string } }>>('/procurement/requisitions', input)).data.data.requisition;
}

export async function approveProcurementRequisition(requisitionId: string, reason?: string) {
  return (
    await apiClient.post<ApiEnvelope<{ requisition: ProcurementRequisition }>>(
      `/procurement/requisitions/${requisitionId}/approve`,
      reason ? { reason } : {},
    )
  ).data.data.requisition;
}

export async function createProcurementRfq(requisitionId: string, input: { vendorIds: string[]; responseDueDate: string; commercialTerms: string; expectedVersion: number }) {
  return (await apiClient.post<ApiEnvelope<{ rfq: { id: string } }>>(`/procurement/requisitions/${requisitionId}/rfq`, input)).data.data.rfq;
}

export async function addRfqVendors(rfqId: string, input: { vendorIds: string[]; expectedVersion?: number }) {
  return (
    await apiClient.post<
      ApiEnvelope<{
        rfqId: string;
        added: string[];
        skippedAlreadyInvited: string[];
        rowVersion: number;
        invitations: Array<{ vendorId: string; token: string }>;
      }>
    >(`/procurement/rfqs/${rfqId}/vendors`, input)
  ).data.data;
}

export async function recordVendorOffer(requisitionId: string, input: { vendorId: string; vendorReference: string; currency: string; taxBasis: string; freightAmount: string; leadTimeDays?: number; paymentTerms: string; warranty: string; validUntil?: string; lines: Array<{ rfqLineId: string; unitRate: string; brandOffered: string; specificationOffered: string; equivalence: Equivalence; deviationNotes?: string }> }) {
  return (await apiClient.post<ApiEnvelope<{ offer: { id: string } }>>(`/procurement/requisitions/${requisitionId}/offers`, input)).data.data.offer;
}

export async function selectVendorOffer(requisitionId: string, input: { offerId: string; selectionReason: string; singleSourceExceptionReason?: string; expectedVersion: number }) {
  return (await apiClient.post<ApiEnvelope<{ selection: { id: string } }>>(`/procurement/requisitions/${requisitionId}/select`, input)).data.data.selection;
}

export async function convertInquiryOffers(requisitionId: string, input: { inquiryId: string; vendorIds?: string[] }) {
  return (
    await apiClient.post<
      ApiEnvelope<{
        imported: Array<{ vendorId: string; offerId: string; total: string }>;
        skipped: Array<{ vendorId: string; reason: string }>;
      }>
    >(`/procurement/requisitions/${requisitionId}/offers/from-inquiry`, input)
  ).data.data;
}

export async function selectSplitAwards(
  requisitionId: string,
  input: {
    awards: Array<{
      rfqLineId: string;
      winningOfferId: string;
      winningOfferLineId: string;
      selectionReason?: string;
    }>;
    selectionReason?: string;
    singleSourceExceptionReason?: string;
    expectedVersion: number;
  },
) {
  return (
    await apiClient.post<ApiEnvelope<{ decision: { id: string }; lineAwards: LineAward[] }>>(
      `/procurement/requisitions/${requisitionId}/select-split`,
      input,
    )
  ).data.data;
}

export type SubstitutionReviewQueueItem = {
  id: string; requisitionId: string; requisitionNumber: string; projectNumber: string; projectTitle: string;
  vendorName: string; itemName: string; itemCode: string; offeredBrand: string; equivalence: 'deviation' | 'unknown';
  status: 'pending' | 'approved' | 'rejected'; updatedAt: string;
};

export type SubstitutionReviewWorkspace = {
  context: { requisitionId: string; requisitionNumber: string; requisitionTitle: string; requisitionStatus: RequisitionStatus; projectId: string; projectNumber: string; projectTitle: string; designJobId: string; designTitle: string; buyerUserId: string; purchaseManagerUserId: string };
  items: Array<{ offerLineId: string; offerId: string; vendorName: string; vendorCode: string; vendorReference: string; lineNumber: number; itemCode: string; itemName: string; approvedSpecification: string; offeredBrand: string; offeredSpecification: string; equivalence: 'deviation' | 'unknown'; deviationNotes: string | null; recordedByUserId: string; decision: 'approved' | 'rejected' | null; reviewReason: string | null; reviewedByUserId: string | null; reviewedByName: string | null; reviewedAt: string | null }>;
  capabilities: { canReview: boolean };
};

export const substitutionReviewsQuery = (filters: { search?: string; status?: 'pending' | 'approved' | 'rejected'; page: number; pageSize: number; sort: 'requisitionNumber' | 'vendorName' | 'itemName' | 'status' | 'updatedAt'; direction: 'asc' | 'desc' }) => queryOptions({
  queryKey: ['procurement', 'substitution-reviews', filters] as const,
  queryFn: async ({ signal }) => (await apiClient.get<ApiEnvelope<Page<SubstitutionReviewQueueItem>>>('/procurement/substitution-reviews', { params: filters, signal })).data.data,
});

export const substitutionReviewWorkspaceQuery = (requisitionId?: string) => queryOptions({
  queryKey: ['procurement', 'substitution-reviews', requisitionId] as const,
  enabled: Boolean(requisitionId),
  queryFn: async ({ signal }) => (await apiClient.get<ApiEnvelope<SubstitutionReviewWorkspace>>(`/procurement/substitution-reviews/${requisitionId}`, { signal })).data.data,
});

export async function reviewSubstitution(requisitionId: string, offerLineId: string, input: { decision: 'approved' | 'rejected'; reason: string }) {
  return (await apiClient.post<ApiEnvelope<{ review: { id: string } }>>(`/procurement/substitution-reviews/${requisitionId}/lines/${offerLineId}/decision`, input)).data.data.review;
}
