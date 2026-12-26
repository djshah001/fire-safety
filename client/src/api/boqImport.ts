import { apiClient, type ApiEnvelope } from '@/api/client';

export type BoqImportColumnMapping = {
  slNoCol?: number | null;
  codeCol?: number | null;
  sectionCol?: number | null;
  descriptionCol: number;
  unitCol?: number | null;
  quantityCol?: number | null;
  rateOnlyCol?: number | null;
  notesCol?: number | null;
};

export type BoqImportSheetInfo = {
  name: string;
  rowCount: number;
  columnCount: number;
  hidden: boolean;
  detectedHeaderRowIndex: number;
  detectedMapping: Partial<BoqImportColumnMapping>;
  previewRows: Array<{
    rowIndex: number;
    cells: string[];
  }>;
};

export type BoqImportCandidate = {
  itemId: string;
  itemCode: string;
  itemName: string;
  specification: string | null;
  unitId: string;
  unitSymbol: string;
  categoryId: string;
  categoryName: string;
  score: number;
};

export type BoqImportParsedRow = {
  sourceRowIndex: number;
  rowKind: 'section_header' | 'line_item';
  tenderSectionPath: string;
  tenderItemCode: string | null;
  tenderDescription: string;
  rawUnit: string | null;
  normalizedUnitToken: string | null;
  rawQuantity: string | null;
  quantity: string;
  isRateOnly: boolean;
  notes: string | null;
  resolvedUnitId: string | null;
  resolvedUnitSymbol: string | null;
  unitResolutionStatus: 'matched' | 'alias_matched' | 'ambiguous' | 'unknown' | 'not_required';
  matchedVia: 'exact_code' | 'alias' | 'fuzzy' | 'manual' | 'draft_custom' | null;
  matchTier: 'exact_code' | 'fuzzy' | 'unmatched' | 'section_header';
  matchedItemId: string | null;
  matchedItemCode: string | null;
  matchedItemName: string | null;
  matchedSpecification: string | null;
  fuzzyScore: number | null;
  candidates: BoqImportCandidate[];
};

export type BoqImportParseSummary = {
  totalRawRows: number;
  headerRowIndex: number;
  sectionCount: number;
  lineItemCount: number;
  rateOnlyCount: number;
  exactMatchCount: number;
  fuzzyMatchCount: number;
  unmatchedCount: number;
  unknownUnitCount: number;
  ambiguousUnitCount: number;
};

export type BoqImportDuplicateInfo = {
  isDuplicate: boolean;
  priorImports: Array<{
    id: string;
    designJobId: string;
    boqRevisionId: string;
    sameBoqRevision: boolean;
    sameDesignJob: boolean;
    originalFilename: string;
    committedAt: string | null;
    committedByUserId: string | null;
  }>;
};

export type BoqImportUnitOption = {
  id: string;
  code: string;
  name: string;
  symbol: string;
  allowFractional: boolean;
};

export type BoqImportCategoryOption = {
  id: string;
  code: string;
  name: string;
};

export type BoqImportPreviewResponse = {
  importId: string;
  status: string;
  originalFilename: string;
  fileSha256: string;
  byteSize: number;
  selectedSheetName: string;
  headerRowIndex: number;
  columnMapping: BoqImportColumnMapping;
  sheets: BoqImportSheetInfo[];
  summary: BoqImportParseSummary;
  rows: BoqImportParsedRow[];
  duplicateInfo: BoqImportDuplicateInfo;
  availableUnits?: BoqImportUnitOption[];
  availableCategories?: BoqImportCategoryOption[];
};

export type BoqImportRowOverride = {
  sourceRowIndex: number;
  skip?: boolean;
  itemId?: string | null;
  createDraftCustom?: boolean;
  unitId?: string | null;
  rememberAlias?: boolean;
  quantity?: string;
  isRateOnly?: boolean;
  tenderSectionPath?: string;
  tenderDescription?: string;
  tenderItemCode?: string | null;
  notes?: string | null;
};

export type BoqImportCommitResponse = {
  importId: string;
  boqRevisionId: string;
  rowVersion: number;
  updatedAt: string;
  insertedCount: number;
  createdDraftCustomCount: number;
  rateOnlyLinesCount: number;
  savedAliasesCount: number;
};

export const FORBIDDEN_UNIT_ALIAS_TOKENS = new Set([
  'ro',
  'r/o',
  'r.o',
  'rate only',
  'rate-only',
  'rateonly',
  'mt',
  'm',
]);

export function isForbiddenUnitToken(rawToken: string | null | undefined): boolean {
  if (!rawToken) return true;
  const norm = rawToken.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!norm) return true;
  if (FORBIDDEN_UNIT_ALIAS_TOKENS.has(norm)) return true;
  return FORBIDDEN_UNIT_ALIAS_TOKENS.has(norm.replace(/[.]/g, '').trim());
}

export async function previewBoqExcelImport(
  jobId: string,
  boqId: string,
  file: File,
): Promise<BoqImportPreviewResponse> {
  const formData = new FormData();
  formData.append('file', file);
  const response = await apiClient.post<ApiEnvelope<BoqImportPreviewResponse>>(
    `/engineering/design-jobs/${jobId}/boqs/${boqId}/import-excel/preview`,
    formData,
  );
  return response.data.data;
}

export async function remapBoqExcelImport(
  jobId: string,
  boqId: string,
  importId: string,
  input: {
    sheetName: string;
    headerRowIndex: number;
    columnMapping: BoqImportColumnMapping;
  },
): Promise<BoqImportPreviewResponse> {
  const response = await apiClient.post<ApiEnvelope<BoqImportPreviewResponse>>(
    `/engineering/design-jobs/${jobId}/boqs/${boqId}/import-excel/${importId}/remap`,
    input,
  );
  return response.data.data;
}

export async function commitBoqExcelImport(
  jobId: string,
  boqId: string,
  importId: string,
  input: {
    expectedVersion: number;
    mode: 'append' | 'replace';
    createDraftCustomForUnmatched: boolean;
    acknowledgeDuplicate: boolean;
    fallbackCategoryId?: string;
    rowOverrides?: BoqImportRowOverride[];
  },
): Promise<BoqImportCommitResponse> {
  const response = await apiClient.post<ApiEnvelope<BoqImportCommitResponse>>(
    `/engineering/design-jobs/${jobId}/boqs/${boqId}/import-excel/${importId}/commit`,
    input,
  );
  return response.data.data;
}

export type ResolveDraftItemInput =
  | {
      mode: 'remap_master';
      masterItemId: string;
      expectedBoqVersion?: number;
    }
  | {
      mode: 'promote_to_master';
      code: string;
      name: string;
      categoryId: string;
    familyId?: string;
      unitId?: string;
      specification?: string;
      expectedBoqVersion?: number;
    };

export async function resolveBoqDraftItem(
  jobId: string,
  boqId: string,
  lineId: string,
  input: ResolveDraftItemInput,
): Promise<{ resolvedLineId: string; boqRevisionRowVersion: number }> {
  const response = await apiClient.post<
    ApiEnvelope<{ resolvedLineId: string; boqRevisionRowVersion: number }>
  >(`/engineering/design-jobs/${jobId}/boqs/${boqId}/lines/${lineId}/resolve-draft-item`, input);
  return response.data.data;
}
