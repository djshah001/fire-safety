import { queryOptions } from '@tanstack/react-query';
import { apiClient, type ApiEnvelope } from '@/api/client';

export type SiteType =
  | 'residential'
  | 'commercial'
  | 'industrial'
  | 'warehouse'
  | 'institutional'
  | 'mixed_use';

export type SiteLayoutStatus = 'pending' | 'draft' | 'verified' | 'not_applicable';

export type StructureType =
  | 'tower'
  | 'wing'
  | 'block'
  | 'shed'
  | 'podium'
  | 'utility'
  | 'yard';

export type FloorType =
  | 'basement'
  | 'stilt'
  | 'lower_ground'
  | 'ground'
  | 'podium'
  | 'mezzanine'
  | 'typical'
  | 'refuge'
  | 'service'
  | 'terrace'
  | 'roof'
  | 'open_yard';

export type SiteFloor = {
  id: string;
  companyId: string;
  siteId: string;
  structureId: string;
  name: string;
  floorType: FloorType;
  levelIndex: number;
  sortOrder: number;
  status: 'active' | 'archived';
  rowVersion: number;
  canDelete: boolean;
};

export type SiteStructure = {
  id: string;
  companyId: string;
  siteId: string;
  name: string;
  structureType: StructureType;
  sortOrder: number;
  status: 'active' | 'archived';
  notes: string | null;
  rowVersion: number;
  canDelete: boolean;
  floors: SiteFloor[];
};

export type SiteLayoutSummary = {
  totalStructures: number;
  totalTowers: number;
  totalFloors: number;
  activeStructureCount: number;
  activeFloorCount: number;
  layoutStatus: SiteLayoutStatus;
  layoutVerifiedAt: string | null;
};

export type SiteLayoutResponse = {
  site: {
    id: string;
    customerId: string;
    name: string;
    siteType: SiteType;
    layoutStatus: SiteLayoutStatus;
    layoutVerifiedByUserId: string | null;
    layoutVerifiedAt: string | null;
  };
  summary: SiteLayoutSummary;
  capabilities: {
    canWrite: boolean;
    canVerify: boolean;
    isLockedForSales: boolean;
  };
  structures: SiteStructure[];
};

export type GenerateSiteLayoutInput =
  | {
      mode: 'high_rise';
      baseName: string;
      count: number;
      namingStyle: 'alpha' | 'numeric';
      structureType: StructureType;
      basements: number;
      hasStilt: boolean;
      hasGround: boolean;
      podiums: number;
      typicalFloors: number;
      refugeFloors: number[];
      hasTerrace: boolean;
      replaceExisting?: boolean;
    }
  | {
      mode: 'industrial';
      blocks: Array<{
        name: string;
        structureType: StructureType;
        floors: number;
        hasMezzanine?: boolean;
        hasRoof?: boolean;
      }>;
      replaceExisting?: boolean;
    }
  | {
      mode: 'explicit';
      structures: Array<{
        name: string;
        structureType: StructureType;
        notes?: string;
        floors: Array<{
          name: string;
          floorType: FloorType;
          levelIndex: number;
        }>;
      }>;
      replaceExisting?: boolean;
    };

export const siteLayoutQuery = (siteId?: string | null) =>
  queryOptions({
    queryKey: ['crm', 'site-layout', siteId] as const,
    enabled: Boolean(siteId),
    queryFn: async ({ signal }) =>
      (
        await apiClient.get<ApiEnvelope<SiteLayoutResponse>>(
          `/crm/sites/${siteId}/layout`,
          { signal },
        )
      ).data.data,
  });

export async function generateSiteLayout(siteId: string, input: GenerateSiteLayoutInput) {
  return (
    await apiClient.post<ApiEnvelope<{ addedStructures: number; addedFloors: number }>>(
      `/crm/sites/${siteId}/layout/generate`,
      input,
    )
  ).data.data;
}

export async function verifySiteLayout(
  siteId: string,
  status: 'verified' | 'not_applicable' = 'verified',
) {
  return (
    await apiClient.post<ApiEnvelope<{ site: { id: string; layoutStatus: SiteLayoutStatus } }>>(
      `/crm/sites/${siteId}/layout/verify`,
      { status },
    )
  ).data.data.site;
}

export async function createSiteStructure(
  siteId: string,
  input: {
    name: string;
    structureType: StructureType;
    notes?: string;
    initialFloors?: Array<{ name: string; floorType: FloorType; levelIndex: number }>;
  },
) {
  return (
    await apiClient.post<ApiEnvelope<{ structure: SiteStructure }>>(
      `/crm/sites/${siteId}/structures`,
      input,
    )
  ).data.data.structure;
}

export async function updateSiteStructure(
  siteId: string,
  structureId: string,
  input: {
    expectedVersion: number;
    name?: string;
    structureType?: StructureType;
    sortOrder?: number;
    status?: 'active' | 'archived';
    notes?: string | null;
  },
) {
  return (
    await apiClient.patch<ApiEnvelope<{ structure: SiteStructure }>>(
      `/crm/sites/${siteId}/structures/${structureId}`,
      input,
    )
  ).data.data.structure;
}

export async function deleteSiteStructure(siteId: string, structureId: string) {
  return (
    await apiClient.delete<ApiEnvelope<{ deleted: boolean; id: string }>>(
      `/crm/sites/${siteId}/structures/${structureId}`,
    )
  ).data.data;
}

export async function cloneSiteStructure(
  siteId: string,
  structureId: string,
  targetNames: string[],
) {
  return (
    await apiClient.post<ApiEnvelope<{ cloned: SiteStructure[]; floorCountEach: number }>>(
      `/crm/sites/${siteId}/structures/${structureId}/clone`,
      { targetNames },
    )
  ).data.data;
}

export async function createSiteFloor(
  siteId: string,
  structureId: string,
  input: { name: string; floorType: FloorType; levelIndex: number },
) {
  return (
    await apiClient.post<ApiEnvelope<{ floor: SiteFloor }>>(
      `/crm/sites/${siteId}/structures/${structureId}/floors`,
      input,
    )
  ).data.data.floor;
}

export async function updateSiteFloor(
  siteId: string,
  floorId: string,
  input: {
    expectedVersion: number;
    name?: string;
    floorType?: FloorType;
    levelIndex?: number;
    status?: 'active' | 'archived';
  },
) {
  return (
    await apiClient.patch<ApiEnvelope<{ floor: SiteFloor }>>(
      `/crm/sites/${siteId}/floors/${floorId}`,
      input,
    )
  ).data.data.floor;
}

export async function deleteSiteFloor(siteId: string, floorId: string) {
  return (
    await apiClient.delete<ApiEnvelope<{ deleted: boolean; id: string }>>(
      `/crm/sites/${siteId}/floors/${floorId}`,
    )
  ).data.data;
}
