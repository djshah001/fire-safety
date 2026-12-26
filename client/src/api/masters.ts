import { queryOptions } from '@tanstack/react-query';
import { apiClient, type ApiEnvelope } from '@/api/client';

export type MasterStatus = 'active' | 'inactive';
export type MasterSort = 'code' | 'name' | 'status' | 'updatedAt' | 'displayOrder';
export type MasterFilters = {
  search?: string; status?: MasterStatus; isActive?: boolean;
  createdVia?: 'manual' | 'inline_variant' | 'boq_import';
  categoryId?: string; brandId?: string; familyId?: string;
  page?: number; pageSize?: number; limit?: number;
  sort?: MasterSort; direction?: 'asc' | 'desc';
};
export type Unit = {
  id: string; code: string; name: string; symbol: string; allowFractional: boolean; status: MasterStatus;
  rowVersion: number; updatedAt: string;
};
export type ItemCategory = {
  id: string; code: string; name: string; displayOrder: number; status: MasterStatus; rowVersion: number; updatedAt: string;
};
export type Brand = {
  id: string; code: string; name: string; status: MasterStatus; rowVersion: number; updatedAt: string;
};
export type ItemFamilySpecification = {
  key: string;
  label: string;
  valueType: 'text' | 'number' | 'boolean';
  unitLabel: string | null;
  unitOptionsJsonb?: Array<{ unit: string; toBaseFactor: number }> | null;
  isRequired: boolean;
  sortOrder: number;
};

export type ItemFamily = {
  id: string; code: string; name: string; scopeDescription: string; categoryId: string; categoryName: string;
  defaultUnitId: string | null; defaultUnitName: string | null; defaultUnitSymbol: string | null;
  groupVariantsInDocuments?: boolean; groupVariantsInPdf: boolean; sharedBoqDescription: string | null;
  allowInlineVariantConfig?: boolean;
  variantCodePrefix?: string | null;
  variantNameTemplate?: string | null;
  variantLabelTemplate?: string | null;
  specifications: ItemFamilySpecification[];
  status: MasterStatus; rowVersion: number; updatedAt: string;
};
export type ItemType = 'standard' | 'consumable';
export type BoqLineVisibility = 'customer' | 'internal_bundled';

export type Item = {
  id: string; code: string; name: string; specification: string | null;
  variantLabel: string | null;
  itemType: ItemType; defaultBoqVisibility: BoqLineVisibility; defaultAccessoryCount?: number;
  familyId: string | null; familyName: string | null; familyGroupVariantsInDocuments?: boolean; familyGroupVariantsInPdf?: boolean;
  model: string | null; specificationValues: Record<string, string | number | boolean>;
  categoryId: string; categoryName: string; unitId: string; unitName: string; unitSymbol: string;
  brands: Array<{ id: string; code: string; name: string; status: MasterStatus }>;
  createdVia?: 'manual' | 'inline_variant' | 'boq_import';
  status: MasterStatus; rowVersion: number; updatedAt: string;
};

export type ItemDefaultAccessory = {
  id?: string;
  childItemId: string;
  childItemCode: string;
  childItemName: string;
  childItemType?: ItemType;
  childUnitId: string;
  childUnitSymbol: string;
  childAllowFractional: boolean;
  defaultQtyPerUnit: string;
  sortOrder: number;
  notes: string | null;
};
export type ItemRateVersion = {
  id: string; itemId: string; offeringId: string; currency: string; effectiveFrom: string; supplyRate: string;
  labourRate: string; miscellaneousRate: string; miscellaneousNote: string | null; createdAt: string;
};
export type ItemOffering = {
  id: string; itemId: string; brandId: string | null; brandCode: string | null; brandName: string | null;
  manufacturerModel: string; manufacturerSku: string | null; isPreferred: boolean;
  status: MasterStatus; rowVersion: number; updatedAt: string;
};
export type VendorType =
  | 'material_supplier'
  | 'manufacturer'
  | 'distributor_dealer'
  | 'service_provider'
  | 'installation_contractor'
  | 'labour_contractor'
  | 'transport_logistics'
  | 'other';

export type VendorApprovalStatus = 'draft' | 'pending_approval' | 'active' | 'rejected';

export type VendorContact = {
  id: string;
  name: string;
  jobTitle: string | null;
  phone: string | null;
  alternatePhone: string | null;
  email: string | null;
  isPrimary: boolean;
  status: MasterStatus;
};

export type VendorAddress = {
  id: string;
  addressType: string;
  addressLine1: string;
  addressLine2: string | null;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  isDefault: boolean;
};

export type VendorBankAccountVerificationStatus =
  | 'pending_verification'
  | 'verified'
  | 'rejected';

export type VendorBankAccount = {
  id: string;
  accountHolderName: string;
  accountNumber: string;
  accountNumberMasked?: string;
  ifscCode: string;
  bankName: string;
  branch: string | null;
  upiId: string | null;
  isDefault: boolean;
  verificationStatus?: VendorBankAccountVerificationStatus;
  status?: VendorBankAccountVerificationStatus;
  verifiedByUserId?: string | null;
  verifiedAt?: string | null;
};

export type VendorDocument = {
  id: string;
  documentType: string;
  originalFileName: string;
  fileSize: number;
  mimeType: string;
  uploadedAt: string;
};

export type VendorPriceListItem = {
  id: string;
  vendorId: string;
  itemId: string | null;
  vendorProductCode: string | null;
  vendorProductName: string;
  description: string | null;
  unitRate: string;
  currency: string;
  leadTimeDays: number | null;
  minimumOrderQuantity: string;
  effectiveFrom: string;
  itemCode?: string | null;
  itemName?: string | null;
};

export type Vendor = {
  id: string;
  code: string;
  displayName: string;
  tradeName: string | null;
  vendorType: VendorType;
  supplierCategories: string[];
  categories?: Array<{ id: string; code: string; name: string }>;
  brands?: Array<{ id: string; code: string; name: string; isAuthorizedDealer?: boolean }>;
  website: string | null;
  companyDescription: string | null;
  legalName: string | null;
  gstStatus: 'registered' | 'unregistered';
  gstin: string | null;
  pan: string | null;
  taxIdentifier: string | null;
  addressLine1: string | null;
  addressLine2: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
  country: string | null;
  brandsSupplied: string[];
  deliveryLocations: string | null;
  typicalLeadTimeDays: number | null;
  minimumOrderValue: string | null;
  paymentTerms: string | null;
  creditPeriodDays: number | null;
  creditLimit: string | null;
  preferredCurrency: string;
  assignedBuyerUserId: string | null;
  internalNotes: string | null;
  approvalStatus: VendorApprovalStatus;
  isArchived: boolean;
  approvedAt: string | null;
  status: MasterStatus;
  rowVersion: number;
  updatedAt: string;
  createdAt?: string;
  primaryContact: {
    id: string;
    name: string;
    jobTitle: string | null;
    phone: string | null;
    alternatePhone?: string | null;
    email: string | null;
  } | null;
  contacts?: VendorContact[];
  addresses?: VendorAddress[];
  bankAccounts?: VendorBankAccount[];
  documents?: VendorDocument[];
  priceList?: VendorPriceListItem[];
};

export type VendorInvitation = {
  id: string;
  token: string;
  whatsappNumber: string;
  contactName: string;
  companyName: string | null;
  status: string;
  expiresAt: string;
  registrationUrl: string;
  whatsappUrl: string;
  messageText: string;
  msg91Delivery?: {
    success: boolean;
    status: 'sent' | 'unconfigured' | 'failed';
    messageId?: string;
    error?: string;
  };
};

export type MasterPage<T> = { items: T[]; total: number; page: number; pageSize: number };
export type MasterResource = 'vendors' | 'items' | 'item-families' | 'item-categories' | 'brands' | 'units';

const compact = (input: MasterFilters) => Object.fromEntries(
  Object.entries(input).filter(([, value]) => value !== undefined && value !== ''),
);

export const masterListQuery = <T>(resource: MasterResource, filters: MasterFilters) => queryOptions({
  queryKey: ['masters', resource, filters] as const,
  queryFn: async ({ signal }) => {
    const response = await apiClient.get<ApiEnvelope<MasterPage<T>>>(`/masters/${resource}`, {
      params: compact({ ...filters, page: filters.page ?? 1 }), signal,
    });
    return response.data.data;
  },
});

export const masterLookupsQuery = (resource: 'units' | 'item-families' | 'item-categories' | 'brands' | 'items') => masterListQuery<Unit | ItemFamily | ItemCategory | Brand | Item>(resource, {
  status: 'active', page: 1, pageSize: 100, sort: 'name', direction: 'asc',
});

export const vendorLookupsQuery = () => masterListQuery<Vendor>('vendors', {
  status: 'active', page: 1, pageSize: 200, sort: 'name', direction: 'asc',
});

export const itemOfferingsQuery = (itemId?: string) => queryOptions({
  queryKey: ['masters', 'items', itemId, 'offerings'] as const,
  enabled: Boolean(itemId),
  queryFn: async ({ signal }) => (await apiClient.get<ApiEnvelope<{ offerings: ItemOffering[] }>>(`/masters/items/${itemId}/offerings`, { signal })).data.data.offerings,
});

export const offeringRatesQuery = (itemId?: string, offeringId?: string) => queryOptions({
  queryKey: ['masters', 'items', itemId, 'offerings', offeringId, 'rates'] as const,
  enabled: Boolean(itemId && offeringId),
  queryFn: async ({ signal }) => (await apiClient.get<ApiEnvelope<{ rates: ItemRateVersion[] }>>(`/masters/items/${itemId}/offerings/${offeringId}/rates`, { signal })).data.data.rates,
});

export const itemDefaultAccessoriesQuery = (itemId?: string) => queryOptions({
  queryKey: ['masters', 'items', itemId, 'default-accessories'] as const,
  enabled: Boolean(itemId),
  queryFn: async ({ signal }) =>
    (await apiClient.get<ApiEnvelope<{ accessories: ItemDefaultAccessory[] }>>(`/masters/items/${itemId}/default-accessories`, { signal })).data.data.accessories,
});

export async function putItemDefaultAccessories(
  itemId: string,
  accessories: Array<{ childItemId: string; defaultQtyPerUnit: string; notes?: string | null; sortOrder?: number }>,
) {
  return (
    await apiClient.put<ApiEnvelope<{ accessories: ItemDefaultAccessory[] }>>(
      `/masters/items/${itemId}/default-accessories`,
      { accessories },
    )
  ).data.data.accessories;
}

export async function createItemOffering(itemId: string, input: Record<string, unknown>) {
  await apiClient.post(`/masters/items/${itemId}/offerings`, input);
}

export async function updateItemOffering(itemId: string, offeringId: string, input: Record<string, unknown>) {
  await apiClient.put(`/masters/items/${itemId}/offerings/${offeringId}`, input);
}

export async function deactivateItemOffering(itemId: string, offeringId: string, expectedVersion: number, reason: string) {
  await apiClient.post(`/masters/items/${itemId}/offerings/${offeringId}/deactivate`, { expectedVersion, reason });
}

export async function createItemRate(itemId: string, offeringId: string, input: Record<string, unknown>) {
  await apiClient.post(`/masters/items/${itemId}/offerings/${offeringId}/rates`, input);
}

export type VariantSpecInputValue = {
  value: number | string;
  unit?: string;
};

export type ResolvedVariantItem = {
  id: string;
  companyId: string;
  code: string;
  name: string;
  specification: string | null;
  variantLabel: string | null;
  familyId: string | null;
  familyName: string | null;
  familyCode: string | null;
  categoryId: string;
  categoryName: string;
  unitId: string;
  unitName: string;
  unitSymbol: string;
  allowFractional: boolean;
  itemType: ItemType;
  defaultBoqVisibility: BoqLineVisibility;
  specificationValues: Record<string, string | number | boolean>;
  variantSpecKey: string | null;
  createdVia: 'manual' | 'inline_variant';
  status: MasterStatus;
  rowVersion: number;
  activeOfferingCount: number;
  rateCount: number;
  hasRates: boolean;
};

export type VariantMatchResult = {
  status: 'exact_match' | 'inactive_match' | 'new_variant';
  item?: ResolvedVariantItem;
  previewCode: string;
  previewName: string;
  previewVariantLabel: string;
  canonicalSpecKey: string;
};

export type VariantResolveResult = {
  created: boolean;
  canonicalSpecKey: string;
  item: ResolvedVariantItem;
};

export async function matchFamilyVariant(
  familyId: string,
  specs: Record<string, VariantSpecInputValue | number | string>,
  signal?: AbortSignal,
) {
  const response = await apiClient.get<ApiEnvelope<VariantMatchResult>>(
    `/masters/item-families/${familyId}/match-variant`,
    {
      params: { specs: JSON.stringify(specs) },
      signal,
    },
  );
  return response.data.data;
}

export async function resolveFamilyVariant(
  familyId: string,
  specs: Record<string, VariantSpecInputValue | number | string>,
) {
  const response = await apiClient.post<ApiEnvelope<VariantResolveResult>>(
    `/masters/item-families/${familyId}/resolve-variant`,
    { specs },
  );
  return response.data.data;
}

export async function reactivateMasterItem(itemId: string, expectedVersion: number) {
  const response = await apiClient.post<ApiEnvelope<{ item: Item }>>(
    `/masters/items/${itemId}/reactivate`,
    { expectedVersion },
  );
  return response.data.data.item;
}

export async function createMaster(resource: MasterResource, input: Record<string, unknown>) {
  await apiClient.post(`/masters/${resource}`, input);
}

export async function updateMaster(resource: MasterResource, id: string, input: Record<string, unknown>) {
  await apiClient.put(`/masters/${resource}/${id}`, input);
}

export async function deactivateMaster(resource: MasterResource, id: string, expectedVersion: number, reason: string) {
  await apiClient.post(`/masters/${resource}/${id}/deactivate`, { expectedVersion, reason });
}

export async function reorderItemCategories(orderedIds: string[]) {
  const response = await apiClient.put<ApiEnvelope<{ items: ItemCategory[] }>>(
    '/masters/item-categories/reorder',
    { orderedIds },
  );
  return response.data.data.items;
}

export const vendorDetailQuery = (id?: string) => queryOptions({
  queryKey: ['masters', 'vendors', id] as const,
  enabled: Boolean(id),
  queryFn: async ({ signal }) => (await apiClient.get<ApiEnvelope<{ vendor: Vendor }>>(`/masters/vendors/${id}`, { signal })).data.data.vendor,
});

export const vendorPriceListQuery = (vendorId?: string) => queryOptions({
  queryKey: ['masters', 'vendors', vendorId, 'price-list'] as const,
  enabled: Boolean(vendorId),
  queryFn: async ({ signal }) => (await apiClient.get<ApiEnvelope<{ items: VendorPriceListItem[] }>>(`/masters/vendors/${vendorId}/price-list`, { signal })).data.data.items,
});

export async function checkVendorDuplicates(input: { displayName?: string; gstin?: string; phone?: string; excludeVendorId?: string }) {
  const response = await apiClient.post<ApiEnvelope<{
    gstinMatch?: { id: string; code: string; displayName: string; gstin: string };
    nameMatches: Array<{ id: string; code: string; displayName: string }>;
    phoneMatches: Array<{ id: string; code: string; displayName: string; contactPhone: string }>;
    hasWarnings: boolean;
    hasBlockingDuplicate: boolean;
  }>>('/masters/vendors/check-duplicates', input);
  return response.data.data;
}

export async function createVendor(input: Record<string, unknown>) {
  const response = await apiClient.post<ApiEnvelope<{ vendor: Vendor }>>('/masters/vendors', input);
  return response.data.data.vendor;
}

export async function updateVendor(id: string, input: Record<string, unknown>) {
  const response = await apiClient.put<ApiEnvelope<{ vendor: Vendor }>>(`/masters/vendors/${id}`, input);
  return response.data.data.vendor;
}

export async function archiveVendor(id: string, expectedVersion: number, reason?: string) {
  const response = await apiClient.post<ApiEnvelope<{ vendor: Vendor }>>(`/masters/vendors/${id}/archive`, { expectedVersion, reason });
  return response.data.data.vendor;
}

export async function approveVendor(id: string, expectedVersion: number) {
  const response = await apiClient.post<ApiEnvelope<{ vendor: Vendor }>>(`/masters/vendors/${id}/approve`, { expectedVersion });
  return response.data.data.vendor;
}

export function canManageVendorBankAccounts(permissions: readonly string[] | undefined): boolean {
  return Boolean(
    permissions?.includes('system.access.all') ||
      permissions?.includes('procurement.vendor.manage'),
  );
}

export function getVendorBankVerificationStatus(
  account: Pick<VendorBankAccount, 'verificationStatus' | 'status'>,
): VendorBankAccountVerificationStatus | undefined {
  return account.verificationStatus ?? account.status;
}

export function isVendorBankAccountPendingVerification(
  account: Pick<VendorBankAccount, 'verificationStatus' | 'status'>,
): boolean {
  return getVendorBankVerificationStatus(account) === 'pending_verification';
}

export async function verifyVendorBankAccount(
  vendorId: string,
  bankAccountId: string,
  makeDefault: boolean,
) {
  const response = await apiClient.post<ApiEnvelope<{ bankAccount: VendorBankAccount }>>(
    `/masters/vendors/${vendorId}/bank-accounts/${bankAccountId}/verify`,
    { makeDefault },
  );
  return response.data.data.bankAccount;
}

export async function createVendorInvitation(input: {
  whatsappNumber: string;
  contactName: string;
  companyName?: string;
  validDays?: number;
  sendViaMsg91?: boolean;
}) {
  const response = await apiClient.post<ApiEnvelope<{ invitation: VendorInvitation }>>('/masters/vendors/invitations', input);
  return response.data.data.invitation;
}

export async function sendVendorInvitationMsg91(invitationId: string) {
  const response = await apiClient.post<ApiEnvelope<{
    result: {
      success: boolean;
      status: 'sent' | 'unconfigured' | 'failed';
      messageId?: string;
      error?: string;
    };
  }>>(`/masters/vendors/invitations/${invitationId}/send-msg91`);
  return response.data.data.result;
}

export async function createVendorPriceListItem(vendorId: string, input: Record<string, unknown>) {
  const response = await apiClient.post<ApiEnvelope<{ item: VendorPriceListItem }>>(`/masters/vendors/${vendorId}/price-list`, input);
  return response.data.data.item;
}

export async function updateVendorPriceListItem(vendorId: string, priceListId: string, input: Record<string, unknown>) {
  const response = await apiClient.put<ApiEnvelope<{ item: VendorPriceListItem }>>(`/masters/vendors/${vendorId}/price-list/${priceListId}`, input);
  return response.data.data.item;
}

export async function deleteVendorPriceListItem(vendorId: string, priceListId: string) {
  await apiClient.delete(`/masters/vendors/${vendorId}/price-list/${priceListId}`);
}

export async function uploadVendorDocument(vendorId: string, documentType: string, file: File) {
  const formData = new FormData();
  formData.append('documentType', documentType);
  formData.append('file', file);
  const response = await apiClient.post<ApiEnvelope<{ document: VendorDocument }>>(`/masters/vendors/${vendorId}/documents`, formData);
  return response.data.data.document;
}

export async function deleteVendorDocument(vendorId: string, documentId: string) {
  await apiClient.delete(`/masters/vendors/${vendorId}/documents/${documentId}`);
}

export function vendorDocumentUrl(vendorId: string, documentId: string, inline = true) {
  return apiClient.getUri({
    url: `/masters/vendors/${vendorId}/documents/${documentId}/download`,
    params: inline ? { inline: 1 } : undefined,
  });
}

// Public Vendor Onboarding APIs
export const publicOnboardingInvitationQuery = (token?: string) => queryOptions({
  queryKey: ['public-onboarding', token] as const,
  enabled: Boolean(token),
  queryFn: async ({ signal }) => {
    const response = await apiClient.get<ApiEnvelope<{
      status: 'pending' | 'submitted' | 'expired';
      invitation: { contactName: string; companyName: string | null; whatsappNumber: string };
    }>>(`/vendor-onboarding/${token}`, { signal });
    return response.data.data;
  },
});

export async function submitPublicOnboarding(token: string, input: Record<string, unknown>) {
  const response = await apiClient.post<ApiEnvelope<{ success: boolean; vendorId: string; code: string; displayName: string }>>(`/vendor-onboarding/${token}/submit`, input);
  return response.data.data;
}

export async function uploadPublicOnboardingDocument(token: string, documentType: string, file: File) {
  const formData = new FormData();
  formData.append('documentType', documentType);
  formData.append('file', file);
  const response = await apiClient.post<ApiEnvelope<{ document: VendorDocument }>>(`/vendor-onboarding/${token}/documents`, formData);
  return response.data.data.document;
}
