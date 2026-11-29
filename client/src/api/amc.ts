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
  billingStatus: 'pending' | 'ready_for_invoicing' | 'invoiced';
  linkedInvoiceId: string | null;
};

export type AmcVisitChecklistResult = {
  itemKey: string;
  title: string;
  status: 'pass' | 'fail' | 'na';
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
  findingsSummary: string | null;
  clientSignatoryName: string | null;
  clientRemarks: string | null;
  hasPdf: boolean;
  photos: Array<{
    index: number;
    originalName: string;
    mimeType: string;
    sizeBytes: number;
  }>;
  status: AmcVisitStatus;
  completedByUserId: string | null;
  completedAt: string | null;
  verifiedByUserId: string | null;
  verifiedAt: string | null;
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
  assetName: string | null;
  priority: AmcTicketPriority;
  reportedByName: string;
  reportedAt: string;
  issueDescription: string;
  assignedTechnicianUserId: string | null;
  technicianName: string | null;
  rootCause: string | null;
  resolutionNotes: string | null;
  clientSignatoryName: string | null;
  status: AmcTicketStatus;
  resolvedAt: string | null;
  closedByUserId: string | null;
  closedAt: string | null;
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
  quantity: string;
  unitRate: string;
  isBillable: boolean;
  billingStatus: 'not_billable' | 'ready_for_invoicing' | 'invoiced';
  linkedInvoiceId: string | null;
  createdAt: string;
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
  assets: AmcInstalledAsset[];
  billingSchedules: AmcBillingSchedule[];
  visits: AmcVisitItem[];
  tickets: AmcTicketItem[];
  spares: AmcSpareConsumption[];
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
    categoryName: string;
    categoryCode: string;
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
    items: Array<{
      itemKey: string;
      title: string;
      acceptanceCriteria?: string;
      isMandatory?: boolean;
    }>;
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
        '/api/v1/amc/lookups',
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
      >('/api/v1/amc/contracts', { params });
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
      >(`/api/v1/amc/contracts/${contractId}`);
      return data.data.contract;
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
      >('/api/v1/amc/visits', { params });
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
      >('/api/v1/amc/tickets', { params });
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
  >('/api/v1/amc/contracts', payload);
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
  },
) {
  const { data } = await apiClient.post<
    ApiEnvelope<{ contract: AmcContractDetail }>
  >(`/api/v1/amc/contracts/from-project/${projectId}`, payload);
  return data.data.contract;
}

export async function activateAmcContract(
  contractId: string,
  expectedVersion?: number,
) {
  const { data } = await apiClient.post<
    ApiEnvelope<{ contract: AmcContractDetail }>
  >(`/api/v1/amc/contracts/${contractId}/activate`, { expectedVersion });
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
  >(`/api/v1/amc/contracts/${contractId}/renew`, payload);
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
  >(`/api/v1/amc/contracts/${contractId}/create-renewal-lead`, payload);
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
  >(`/api/v1/amc/contracts/${contractId}/assets`, payload);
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
    `/api/v1/amc/visits/${visitId}/assign`,
    payload,
  );
  return data.data.visit;
}

export async function completeAmcVisit(
  visitId: string,
  payload: {
    actualVisitDate?: string;
    checklistTemplateId?: string | null;
    checklistResults: AmcVisitChecklistResult[];
    findingsSummary: string;
    clientSignatoryName: string;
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
  if (payload.clientRemarks) form.append('clientRemarks', payload.clientRemarks);
  if (payload.expectedVersion !== undefined) {
    form.append('expectedVersion', String(payload.expectedVersion));
  }
  for (const file of payload.photos ?? []) {
    form.append('photos', file);
  }
  const { data } = await apiClient.post<ApiEnvelope<{ visit: AmcVisitItem }>>(
    `/api/v1/amc/visits/${visitId}/complete`,
    form,
    { headers: { 'Content-Type': 'multipart/form-data' } },
  );
  return data.data.visit;
}

export async function verifyAmcVisit(visitId: string, expectedVersion?: number) {
  const { data } = await apiClient.post<ApiEnvelope<{ visit: AmcVisitItem }>>(
    `/api/v1/amc/visits/${visitId}/verify`,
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
    '/api/v1/amc/tickets',
    payload,
  );
  return data.data.ticket;
}

export async function assignAmcTicket(
  ticketId: string,
  payload: { assignedTechnicianUserId: string; expectedVersion?: number },
) {
  const { data } = await apiClient.post<ApiEnvelope<{ ticket: AmcTicketItem }>>(
    `/api/v1/amc/tickets/${ticketId}/assign`,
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
    `/api/v1/amc/tickets/${ticketId}/resolve`,
    payload,
  );
  return data.data.ticket;
}

export async function closeAmcTicket(ticketId: string, expectedVersion?: number) {
  const { data } = await apiClient.post<ApiEnvelope<{ ticket: AmcTicketItem }>>(
    `/api/v1/amc/tickets/${ticketId}/close`,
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
  >('/api/v1/amc/spares/consume', payload);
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
  >(`/api/v1/finance/invoices/from-amc-schedule/${scheduleId}`, payload);
  return data.data.invoice;
}
