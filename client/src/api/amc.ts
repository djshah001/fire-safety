import { queryOptions } from '@tanstack/react-query';
import { apiClient, type ApiEnvelope } from '@/api/client';

export type AmcContractType = 'comprehensive' | 'non_comprehensive';
export type AmcContractStatus =
  | 'draft'
  | 'active'
  | 'expired'
  | 'renewed'
  | 'cancelled';
export type AmcVisitFrequency = 'monthly' | 'quarterly' | 'half_yearly';
export type AmcBillingFrequency = 'upfront' | 'quarterly' | 'half_yearly';
export type AmcAssetCategory =
  | 'hydrant_piping'
  | 'fire_alarm'
  | 'sprinkler_system'
  | 'fire_pump'
  | 'extinguishers'
  | 'general';
export type AmcVisitStatus =
  | 'scheduled'
  | 'in_progress'
  | 'completed'
  | 'verified'
  | 'missed'
  | 'cancelled';
export type AmcTicketPriority = 'low' | 'medium' | 'high' | 'critical';
export type AmcTicketStatus =
  | 'open'
  | 'assigned'
  | 'in_progress'
  | 'resolved'
  | 'closed'
  | 'cancelled';

export type AmcChecklistItemType =
  | 'boolean_status'
  | 'numeric_reading'
  | 'select'
  | 'text';

export type AmcChecklistModuleScope =
  | 'amc_pm'
  | 'both'
  | 'quality_inspection';

export type AmcChecklistTemplateSummary = {
  id: string;
  code: string;
  title: string;
  category: AmcAssetCategory;
  description: string | null;
  moduleScope: AmcChecklistModuleScope;
  version: number;
  items: AmcChecklistTemplateItem[];
  isActive: boolean;
  rowVersion: number;
  usageCount?: number;
  createdAt: string;
  updatedAt: string;
};

export type SaveAmcChecklistTemplatePayload = {
  code?: string;
  title: string;
  category: AmcAssetCategory;
  moduleScope: AmcChecklistModuleScope;
  description?: string | null;
  isActive: boolean;
  expectedVersion?: number;
  items: Array<{
    itemKey: string;
    sectionKey: string;
    sectionTitle: string;
    itemType: AmcChecklistItemType;
    title: string;
    description?: string;
    acceptanceCriteria: string;
    unit?: string;
    minValue?: number | null;
    maxValue?: number | null;
    options?: string[];
    isMandatory: boolean;
    requirePhotoOnFail: boolean;
  }>;
};

export type AmcContractSummary = {
  id: string;
  amcNumber: string;
  customerId: string;
  customerName: string;
  siteId: string;
  siteName: string;
  sourceProjectId: string | null;
  sourceProjectNumber: string | null;
  renewedFromAmcId: string | null;
  contractType: AmcContractType;
  status: AmcContractStatus;
  startDate: string;
  endDate: string;
  visitFrequency: AmcVisitFrequency;
  billingFrequency: AmcBillingFrequency;
  contractValue: string;
  currency: string;
  assignedManagerUserId: string;
  defaultTechnicianUserId: string | null;
  rowVersion: number;
  createdAt: string;
};

export type AmcInstalledAsset = {
  id: string;
  amcContractId: string;
  siteId: string;
  itemId: string | null;
  itemCode?: string | null;
  itemName?: string | null;
  assetName: string;
  assetCategory: AmcAssetCategory;
  brandMake: string | null;
  modelSerialNo: string | null;
  locationTag: string | null;
  quantity: string;
  warrantyEndDate: string | null;
  nextRefillOrHydrotestDate: string | null;
  refillAlertSentAt: string | null;
  status: 'active' | 'decommissioned';
};

export type AmcBillingSchedule = {
  id: string;
  amcContractId: string;
  installmentNumber: number;
  dueDate: string;
  amount: string;
  billingStatus: 'pending' | 'ready_for_invoicing' | 'invoiced' | 'cancelled';
  linkedInvoiceId: string | null;
};

export type AmcVisitChecklistResult = {
  itemKey: string;
  sectionKey?: string | null;
  sectionTitle?: string | null;
  itemType?: AmcChecklistItemType;
  title: string;
  status: 'pass' | 'fail' | 'na';
  numericValue?: number | null;
  unit?: string | null;
  minValue?: number | null;
  maxValue?: number | null;
  selectedOption?: string | null;
  outOfRange?: boolean;
  isMandatory?: boolean;
  requirePhotoOnFail?: boolean;
  remarks?: string | null;
};

export type AmcVisitItem = {
  id: string;
  visitNumber: string;
  amcContractId: string;
  amcNumber?: string;
  contractType?: AmcContractType;
  customerName?: string;
  siteName?: string;
  scheduledDate: string;
  actualVisitDate: string | null;
  assignedTechnicianUserId: string | null;
  technicianName: string | null;
  checklistTemplateId: string | null;
  checklistResultsJson: AmcVisitChecklistResult[];
  healthScorePct?: string | null;
  findingsSummary: string | null;
  clientSignatoryName: string | null;
  clientSignatureDataUrl?: string | null;
  clientRemarks: string | null;
  rejectionRemarks?: string | null;
  cancellationReason?: string | null;
  hasPdf: boolean;
  photos: Array<{
    index: number;
    originalName: string;
    mimeType: string;
    sizeBytes: number;
  }>;
  status: AmcVisitStatus;
  startedAt?: string | null;
  completedByUserId: string | null;
  completedAt: string | null;
  verifiedByUserId: string | null;
  verifiedAt: string | null;
  cancelledAt?: string | null;
  rowVersion: number;
};

export type AmcTicketItem = {
  id: string;
  ticketNumber: string;
  amcContractId: string;
  amcNumber?: string;
  customerName?: string;
  siteName?: string;
  assetId: string | null;
  sourceVisitId?: string | null;
  assetName: string | null;
  priority: AmcTicketPriority;
  reportedByName: string;
  reportedAt: string;
  respondedAt?: string | null;
  slaResponseDueAt?: string | null;
  slaResolutionDueAt?: string | null;
  issueDescription: string;
  assignedTechnicianUserId: string | null;
  technicianName: string | null;
  rootCause: string | null;
  resolutionNotes: string | null;
  clientSignatoryName: string | null;
  status: AmcTicketStatus;
  resolvedByUserId?: string | null;
  resolvedAt: string | null;
  closedByUserId: string | null;
  closedAt: string | null;
  cancelledAt?: string | null;
  cancellationReason?: string | null;
  rowVersion: number;
};

export type AmcSpareConsumption = {
  id: string;
  amcContractId: string;
  visitId: string | null;
  ticketId: string | null;
  warehouseId: string;
  warehouseName: string;
  itemId: string;
  itemCode: string;
  itemName: string;
  unitSymbol: string;
  brandOfferingId: string | null;
  brandName?: string | null;
  manufacturerModel?: string | null;
  quantity: string;
  unitRate: string;
  isBillable: boolean;
  billingStatus: 'not_billable' | 'ready_for_invoicing' | 'invoiced';
  linkedInvoiceId: string | null;
  returnedAt?: string | null;
  returnReason?: string | null;
  returnedByUserId?: string | null;
  createdAt: string;
};

export type AmcProfitabilitySummary = {
  invoicedValue: string;
  comprehensiveSparesCost: string;
  billableSparesValue: string;
  unbilledSparesCount: number;
  grossMarginPct: string;
};

export type AmcContractDetail = AmcContractSummary & {
  customerDisplayName: string;
  customerLegalName: string | null;
  customerGstin: string | null;
  siteAddress: string;
  sourceProjectTitle: string | null;
  companyName: string;
  managerName: string;
  defaultTechnicianName: string | null;
  termsNotes: string | null;
  expiryAlert60dSentAt: string | null;
  expiryAlert30dSentAt: string | null;
  cancelledAt?: string | null;
  cancellationReason?: string | null;
  profitability?: AmcProfitabilitySummary;
  assets: AmcInstalledAsset[];
  billingSchedules: AmcBillingSchedule[];
  visits: AmcVisitItem[];
  tickets: AmcTicketItem[];
  spares: AmcSpareConsumption[];
};

export type AmcChecklistTemplateItem = {
  itemKey: string;
  sectionKey?: string;
  sectionTitle?: string;
  itemType?: AmcChecklistItemType;
  title: string;
  description?: string;
  acceptanceCriteria?: string;
  unit?: string;
  minValue?: number;
  maxValue?: number;
  options?: string[];
  isMandatory?: boolean;
  requirePhotoOnFail?: boolean;
};

export type AmcStockAvailabilityOffering = {
  balanceId: string;
  brandOfferingId: string | null;
  brandName: string;
  manufacturerModel: string | null;
  isPreferred: boolean;
  quantityOnHand: string;
  quantityReserved: string;
  freeAvailable: string;
  supplyRate: string;
  labourRate: string;
  miscellaneousRate: string;
  unitRate: string;
};

export type AmcProjectPreviewAsset = {
  itemId: string | null;
  assetName: string;
  assetCategory: AmcAssetCategory;
  brandMake: string | null;
  modelSerialNo: string | null;
  locationTag: string | null;
  quantity: number;
  unitSymbol: string | null;
};

export type AmcLookups = {
  customers: Array<{
    id: string;
    displayName: string;
    legalName: string | null;
    gstin: string | null;
  }>;
  sites: Array<{
    id: string;
    customerId: string;
    name: string;
    address: string;
  }>;
  warehouses: Array<{
    id: string;
    code: string;
    name: string;
    warehouseType: string;
  }>;
  items: Array<{
    id: string;
    code: string;
    name: string;
    unitSymbol: string;
    categoryName: string | null;
    categoryCode: string | null;
  }>;
  brandOfferings: Array<{
    id: string;
    itemId: string;
    make: string | null;
    modelLabel: string;
    isDefault: boolean;
  }>;
  checklistTemplates: Array<{
    id: string;
    code: string;
    title: string;
    category: string;
    moduleScope?: string;
    version?: number;
    items: AmcChecklistTemplateItem[];
  }>;
  users: Array<{
    id: string;
    name: string;
    email: string;
    employeeCode: string | null;
  }>;
  completedProjects: Array<{
    id: string;
    projectNumber: string;
    title: string;
    customerId: string;
    siteId: string;
    handoverStatus: string;
  }>;
};

export const amcLookupsQuery = () =>
  queryOptions({
    queryKey: ['amc', 'lookups'],
    queryFn: async () => {
      const { data } = await apiClient.get<ApiEnvelope<AmcLookups>>(
        '/amc/lookups',
      );
      return data.data;
    },
  });

export const amcContractsQuery = (params: {
  page?: number;
  limit?: number;
  sort?: string;
  direction?: 'asc' | 'desc';
  search?: string;
  status?: AmcContractStatus;
  contractType?: AmcContractType;
}) =>
  queryOptions({
    queryKey: ['amc', 'contracts', params],
    queryFn: async () => {
      const { data } = await apiClient.get<
        ApiEnvelope<{
          items: AmcContractSummary[];
          total: number;
          page: number;
          limit: number;
        }>
      >('/amc/contracts', { params });
      return data.data;
    },
  });

export const amcContractDetailQuery = (contractId: string) =>
  queryOptions({
    queryKey: ['amc', 'contracts', 'detail', contractId],
    enabled: Boolean(contractId),
    queryFn: async () => {
      const { data } = await apiClient.get<
        ApiEnvelope<{ contract: AmcContractDetail }>
      >(`/amc/contracts/${contractId}`);
      return data.data.contract;
    },
  });

export const amcProjectImportPreviewQuery = (
  projectId: string,
  enabled = true,
) =>
  queryOptions({
    queryKey: ['amc', 'project-preview', projectId],
    enabled: enabled && Boolean(projectId),
    queryFn: async () => {
      const { data } = await apiClient.get<
        ApiEnvelope<{
          project: {
            id: string;
            projectNumber: string;
            title: string;
            customerId: string;
            siteId: string;
            handoverStatus: string | null;
          };
          assets: AmcProjectPreviewAsset[];
        }>
      >(`/amc/contracts/from-project/${projectId}/preview`);
      return data.data;
    },
  });

export const amcStockAvailabilityQuery = (
  warehouseId: string,
  itemId: string,
) =>
  queryOptions({
    queryKey: ['amc', 'stock-availability', warehouseId, itemId],
    enabled: Boolean(warehouseId && itemId),
    queryFn: async () => {
      const { data } = await apiClient.get<
        ApiEnvelope<{
          warehouseId: string;
          warehouseName: string;
          itemId: string;
          offerings: AmcStockAvailabilityOffering[];
        }>
      >('/amc/spares/stock-availability', {
        params: { warehouseId, itemId },
      });
      return data.data;
    },
  });

export const amcVisitsQuery = (params: {
  page?: number;
  limit?: number;
  sort?: string;
  direction?: 'asc' | 'desc';
  search?: string;
  status?: AmcVisitStatus;
  amcContractId?: string;
}) =>
  queryOptions({
    queryKey: ['amc', 'visits', params],
    queryFn: async () => {
      const { data } = await apiClient.get<
        ApiEnvelope<{
          items: AmcVisitItem[];
          total: number;
          page: number;
          limit: number;
        }>
      >('/amc/visits', { params });
      return data.data;
    },
  });

export const amcTicketsQuery = (params: {
  page?: number;
  limit?: number;
  sort?: string;
  direction?: 'asc' | 'desc';
  search?: string;
  status?: AmcTicketStatus;
  priority?: AmcTicketPriority;
  amcContractId?: string;
}) =>
  queryOptions({
    queryKey: ['amc', 'tickets', params],
    queryFn: async () => {
      const { data } = await apiClient.get<
        ApiEnvelope<{
          items: AmcTicketItem[];
          total: number;
          page: number;
          limit: number;
        }>
      >('/amc/tickets', { params });
      return data.data;
    },
  });

export async function createAmcContract(payload: {
  customerId: string;
  siteId: string;
  sourceProjectId?: string | null;
  contractType: AmcContractType;
  startDate: string;
  endDate: string;
  visitFrequency: AmcVisitFrequency;
  billingFrequency: AmcBillingFrequency;
  contractValue: string;
  assignedManagerUserId?: string;
  defaultTechnicianUserId?: string | null;
  termsNotes?: string | null;
}) {
  const { data } = await apiClient.post<
    ApiEnvelope<{ contract: AmcContractDetail }>
  >('/amc/contracts', payload);
  return data.data.contract;
}

export async function createAmcFromProject(
  projectId: string,
  payload: {
    contractType: AmcContractType;
    startDate: string;
    endDate: string;
    visitFrequency: AmcVisitFrequency;
    billingFrequency: AmcBillingFrequency;
    contractValue: string;
    assignedManagerUserId?: string;
    defaultTechnicianUserId?: string | null;
    termsNotes?: string | null;
    assets?: Array<{
      itemId?: string | null;
      assetName: string;
      assetCategory: AmcAssetCategory;
      brandMake?: string | null;
      modelSerialNo?: string | null;
      locationTag?: string | null;
      quantity: number;
    }>;
  },
) {
  const { data } = await apiClient.post<
    ApiEnvelope<{ contract: AmcContractDetail }>
  >(`/amc/contracts/from-project/${projectId}`, payload);
  return data.data.contract;
}

export async function updateAmcContract(
  contractId: string,
  payload: {
    contractType?: AmcContractType;
    startDate?: string;
    endDate?: string;
    visitFrequency?: AmcVisitFrequency;
    billingFrequency?: AmcBillingFrequency;
    contractValue?: string;
    assignedManagerUserId?: string;
    defaultTechnicianUserId?: string | null;
    termsNotes?: string | null;
    expectedVersion?: number;
  },
) {
  const { data } = await apiClient.patch<
    ApiEnvelope<{ contract: AmcContractDetail }>
  >(`/amc/contracts/${contractId}`, payload);
  return data.data.contract;
}

export async function cancelAmcContract(
  contractId: string,
  payload: { reason: string; forceCancel?: boolean; expectedVersion?: number },
) {
  const { data } = await apiClient.post<
    ApiEnvelope<{ contract: AmcContractDetail }>
  >(`/amc/contracts/${contractId}/cancel`, payload);
  return data.data.contract;
}

export async function activateAmcContract(
  contractId: string,
  expectedVersion?: number,
) {
  const { data } = await apiClient.post<
    ApiEnvelope<{ contract: AmcContractDetail }>
  >(`/amc/contracts/${contractId}/activate`, { expectedVersion });
  return data.data.contract;
}

export async function renewAmcContract(
  contractId: string,
  payload: {
    startDate?: string;
    endDate?: string;
    contractType?: AmcContractType;
    visitFrequency?: AmcVisitFrequency;
    billingFrequency?: AmcBillingFrequency;
    contractValue?: string;
    termsNotes?: string | null;
  },
) {
  const { data } = await apiClient.post<
    ApiEnvelope<{ contract: AmcContractDetail }>
  >(`/amc/contracts/${contractId}/renew`, payload);
  return data.data.contract;
}

export async function createAmcRenewalLead(
  contractId: string,
  payload: {
    inquiryName?: string;
    phone?: string | null;
    email?: string | null;
    notes?: string;
  } = {},
) {
  const { data } = await apiClient.post<
    ApiEnvelope<{ lead: { id: string; leadNumber: string } }>
  >(`/amc/contracts/${contractId}/create-renewal-lead`, payload);
  return data.data.lead;
}

export async function addAmcAsset(
  contractId: string,
  payload: {
    itemId?: string | null;
    assetName: string;
    assetCategory: AmcAssetCategory;
    brandMake?: string | null;
    modelSerialNo?: string | null;
    locationTag?: string | null;
    quantity: number;
    warrantyEndDate?: string | null;
    nextRefillOrHydrotestDate?: string | null;
  },
) {
  const { data } = await apiClient.post<
    ApiEnvelope<{ asset: AmcInstalledAsset }>
  >(`/amc/contracts/${contractId}/assets`, payload);
  return data.data.asset;
}

export async function updateAmcAsset(
  contractId: string,
  assetId: string,
  payload: {
    itemId?: string | null;
    assetName?: string;
    assetCategory?: AmcAssetCategory;
    brandMake?: string | null;
    modelSerialNo?: string | null;
    locationTag?: string | null;
    quantity?: number;
    warrantyEndDate?: string | null;
    nextRefillOrHydrotestDate?: string | null;
    status?: 'active' | 'decommissioned';
  },
) {
  const { data } = await apiClient.patch<
    ApiEnvelope<{ asset: AmcInstalledAsset }>
  >(`/amc/contracts/${contractId}/assets/${assetId}`, payload);
  return data.data.asset;
}

export async function deleteAmcAsset(contractId: string, assetId: string) {
  const { data } = await apiClient.delete<
    ApiEnvelope<{ asset: AmcInstalledAsset }>
  >(`/amc/contracts/${contractId}/assets/${assetId}`);
  return data.data.asset;
}

export async function assignAmcVisit(
  visitId: string,
  payload: {
    assignedTechnicianUserId: string;
    scheduledDate?: string;
    checklistTemplateId?: string | null;
    expectedVersion?: number;
  },
) {
  const { data } = await apiClient.post<ApiEnvelope<{ visit: AmcVisitItem }>>(
    `/amc/visits/${visitId}/assign`,
    payload,
  );
  return data.data.visit;
}

export async function startAmcVisit(visitId: string, expectedVersion?: number) {
  const { data } = await apiClient.post<ApiEnvelope<{ visit: AmcVisitItem }>>(
    `/amc/visits/${visitId}/start`,
    { expectedVersion },
  );
  return data.data.visit;
}

export async function returnAmcVisit(
  visitId: string,
  payload: { rejectionRemarks: string; expectedVersion?: number },
) {
  const { data } = await apiClient.post<ApiEnvelope<{ visit: AmcVisitItem }>>(
    `/amc/visits/${visitId}/return`,
    payload,
  );
  return data.data.visit;
}

export async function cancelAmcVisit(
  visitId: string,
  payload: { reason: string; expectedVersion?: number },
) {
  const { data } = await apiClient.post<ApiEnvelope<{ visit: AmcVisitItem }>>(
    `/amc/visits/${visitId}/cancel`,
    payload,
  );
  return data.data.visit;
}

export async function createTicketFromAmcVisit(
  visitId: string,
  payload: {
    assetId?: string | null;
    priority?: AmcTicketPriority;
    reportedByName?: string;
    issueDescription?: string;
    assignedTechnicianUserId?: string | null;
  } = {},
) {
  const { data } = await apiClient.post<ApiEnvelope<{ ticket: AmcTicketItem }>>(
    `/amc/visits/${visitId}/create-ticket`,
    payload,
  );
  return data.data.ticket;
}

export async function completeAmcVisit(
  visitId: string,
  payload: {
    actualVisitDate?: string;
    checklistTemplateId?: string | null;
    checklistResults: AmcVisitChecklistResult[];
    findingsSummary: string;
    clientSignatoryName: string;
    clientSignatureDataUrl?: string | null;
    clientRemarks?: string | null;
    expectedVersion?: number;
    photos?: File[];
  },
) {
  const form = new FormData();
  if (payload.actualVisitDate) form.append('actualVisitDate', payload.actualVisitDate);
  if (payload.checklistTemplateId) {
    form.append('checklistTemplateId', payload.checklistTemplateId);
  }
  form.append('checklistResults', JSON.stringify(payload.checklistResults));
  form.append('findingsSummary', payload.findingsSummary);
  form.append('clientSignatoryName', payload.clientSignatoryName);
  if (payload.clientSignatureDataUrl) {
    form.append('clientSignatureDataUrl', payload.clientSignatureDataUrl);
  }
  if (payload.clientRemarks) form.append('clientRemarks', payload.clientRemarks);
  if (payload.expectedVersion !== undefined) {
    form.append('expectedVersion', String(payload.expectedVersion));
  }
  for (const file of payload.photos ?? []) {
    form.append('photos', file);
  }
  const { data } = await apiClient.post<ApiEnvelope<{ visit: AmcVisitItem }>>(
    `/amc/visits/${visitId}/complete`,
    form,
    { headers: { 'Content-Type': 'multipart/form-data' } },
  );
  return data.data.visit;
}

export async function verifyAmcVisit(visitId: string, expectedVersion?: number) {
  const { data } = await apiClient.post<ApiEnvelope<{ visit: AmcVisitItem }>>(
    `/amc/visits/${visitId}/verify`,
    { expectedVersion },
  );
  return data.data.visit;
}

export function amcVisitPdfUrl(visitId: string) {
  return `/api/v1/amc/visits/${visitId}/pdf`;
}

export function amcVisitPhotoUrl(visitId: string, index: number) {
  return `/api/v1/amc/visits/${visitId}/photos/${index}`;
}

export async function createAmcTicket(payload: {
  amcContractId: string;
  assetId?: string | null;
  priority: AmcTicketPriority;
  reportedByName: string;
  issueDescription: string;
  assignedTechnicianUserId?: string | null;
}) {
  const { data } = await apiClient.post<ApiEnvelope<{ ticket: AmcTicketItem }>>(
    '/amc/tickets',
    payload,
  );
  return data.data.ticket;
}

export async function assignAmcTicket(
  ticketId: string,
  payload: { assignedTechnicianUserId: string; expectedVersion?: number },
) {
  const { data } = await apiClient.post<ApiEnvelope<{ ticket: AmcTicketItem }>>(
    `/amc/tickets/${ticketId}/assign`,
    payload,
  );
  return data.data.ticket;
}

export async function startAmcTicket(ticketId: string, expectedVersion?: number) {
  const { data } = await apiClient.post<ApiEnvelope<{ ticket: AmcTicketItem }>>(
    `/amc/tickets/${ticketId}/start`,
    { expectedVersion },
  );
  return data.data.ticket;
}

export async function cancelAmcTicket(
  ticketId: string,
  payload: { reason: string; expectedVersion?: number },
) {
  const { data } = await apiClient.post<ApiEnvelope<{ ticket: AmcTicketItem }>>(
    `/amc/tickets/${ticketId}/cancel`,
    payload,
  );
  return data.data.ticket;
}

export async function resolveAmcTicket(
  ticketId: string,
  payload: {
    rootCause: string;
    resolutionNotes: string;
    clientSignatoryName?: string | null;
    expectedVersion?: number;
  },
) {
  const { data } = await apiClient.post<ApiEnvelope<{ ticket: AmcTicketItem }>>(
    `/amc/tickets/${ticketId}/resolve`,
    payload,
  );
  return data.data.ticket;
}

export async function closeAmcTicket(ticketId: string, expectedVersion?: number) {
  const { data } = await apiClient.post<ApiEnvelope<{ ticket: AmcTicketItem }>>(
    `/amc/tickets/${ticketId}/close`,
    { expectedVersion },
  );
  return data.data.ticket;
}

export async function consumeAmcSpare(payload: {
  amcContractId: string;
  visitId?: string | null;
  ticketId?: string | null;
  warehouseId: string;
  itemId: string;
  brandOfferingId?: string | null;
  quantity: string;
  unitRate?: string;
}) {
  const { data } = await apiClient.post<
    ApiEnvelope<{ consumption: AmcSpareConsumption }>
  >('/amc/spares/consume', payload);
  return data.data.consumption;
}

export async function returnAmcSpare(
  consumptionId: string,
  payload: { reason: string },
) {
  const { data } = await apiClient.post<
    ApiEnvelope<{ consumption: AmcSpareConsumption }>
  >(`/amc/spares/${consumptionId}/return`, payload);
  return data.data.consumption;
}

export async function createInvoiceFromAmcSchedule(
  scheduleId: string,
  payload: {
    taxPercent?: string;
    taxLabel?: string | null;
    hsnSacCode?: string | null;
    includeUnbilledSpares?: boolean;
    notes?: string | null;
  },
) {
  const { data } = await apiClient.post<
    ApiEnvelope<{ invoice: { id: string; invoiceNumber: string } }>
  >(`/finance/invoices/from-amc-schedule/${scheduleId}`, payload);
  return data.data.invoice;
}

export async function createInvoiceFromAmcSpares(
  contractId: string,
  payload: {
    spareConsumptionIds?: string[];
    taxPercent?: string;
    taxLabel?: string | null;
    hsnSacCode?: string | null;
    notes?: string | null;
  },
) {
  const { data } = await apiClient.post<
    ApiEnvelope<{ invoice: { id: string; invoiceNumber: string } }>
  >(`/finance/invoices/from-amc-spares/${contractId}`, payload);
  return data.data.invoice;
}

export const amcChecklistTemplatesQuery = (params: {
  page?: number;
  limit?: number;
  search?: string;
  category?: AmcAssetCategory;
  moduleScope?: AmcChecklistModuleScope;
  status?: 'active' | 'inactive';
}) =>
  queryOptions({
    queryKey: ['amc', 'checklist-templates', params],
    queryFn: async () => {
      const { data } = await apiClient.get<
        ApiEnvelope<{
          items: AmcChecklistTemplateSummary[];
          total: number;
          page: number;
          limit: number;
        }>
      >('/amc/checklist-templates', { params });
      return data.data;
    },
  });

export const amcChecklistTemplateDetailQuery = (templateId?: string) =>
  queryOptions({
    queryKey: ['amc', 'checklist-template', templateId],
    enabled: Boolean(templateId),
    queryFn: async () => {
      const { data } = await apiClient.get<
        ApiEnvelope<{ template: AmcChecklistTemplateSummary }>
      >(`/amc/checklist-templates/${templateId}`);
      return data.data.template;
    },
  });

export async function createAmcChecklistTemplate(
  payload: SaveAmcChecklistTemplatePayload,
) {
  const { data } = await apiClient.post<
    ApiEnvelope<{ template: AmcChecklistTemplateSummary }>
  >('/amc/checklist-templates', payload);
  return data.data.template;
}

export async function updateAmcChecklistTemplate(
  templateId: string,
  payload: Partial<SaveAmcChecklistTemplatePayload> & {
    expectedVersion?: number;
  },
) {
  const { data } = await apiClient.put<
    ApiEnvelope<{ template: AmcChecklistTemplateSummary }>
  >(`/amc/checklist-templates/${templateId}`, payload);
  return data.data.template;
}

export async function toggleAmcChecklistTemplateStatus(
  templateId: string,
  payload: { isActive: boolean; expectedVersion?: number },
) {
  const { data } = await apiClient.patch<
    ApiEnvelope<{ template: AmcChecklistTemplateSummary }>
  >(`/amc/checklist-templates/${templateId}/status`, payload);
  return data.data.template;
}

export async function cloneAmcChecklistTemplate(templateId: string) {
  const { data } = await apiClient.post<
    ApiEnvelope<{ template: AmcChecklistTemplateSummary }>
  >(`/amc/checklist-templates/${templateId}/clone`);
  return data.data.template;
}
