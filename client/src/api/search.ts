import { apiClient, type ApiEnvelope } from '@/api/client';

export type SearchEntityType =
  | 'leads'
  | 'customers'
  | 'sites'
  | 'design_jobs'
  | 'projects'
  | 'vendors'
  | 'purchase_orders'
  | 'delivery_challans'
  | 'invoices'
  | 'amc_contracts';

export type GlobalSearchHit = {
  entityType: SearchEntityType;
  id: string;
  title: string;
  subtitle: string;
  badge?: string;
  href: string;
  metadata?: Record<string, string | null>;
};

export type GlobalSearchGroup = {
  entityType: SearchEntityType;
  label: string;
  items: GlobalSearchHit[];
};

export type GlobalSearchResponse = {
  groups: GlobalSearchGroup[];
  total: number;
};

export function canAccessDesignJobs(permissions: readonly string[]) {
  if (permissions.includes('system.access.all')) return true;
  return [
    'engineering.design.write',
    'engineering.design.review',
    'engineering.design.customer_decision',
    'engineering.estimate.read',
    'project.start',
  ].some((perm) => permissions.includes(perm));
}

export function canAccessBoqs(permissions: readonly string[]) {
  if (permissions.includes('system.access.all')) return true;
  return [
    'engineering.design.write',
    'engineering.design.review',
    'engineering.design.customer_decision',
    'engineering.estimate.read',
  ].some((perm) => permissions.includes(perm));
}

export async function searchErpRecords(
  query: string,
  signal?: AbortSignal,
  types?: SearchEntityType[],
): Promise<GlobalSearchResponse> {
  const response = await apiClient.get<ApiEnvelope<GlobalSearchResponse>>('/search', {
    params: {
      q: query,
      ...(types && types.length > 0 ? { types: types.join(',') } : {}),
    },
    signal,
  });
  return response.data.data;
}
