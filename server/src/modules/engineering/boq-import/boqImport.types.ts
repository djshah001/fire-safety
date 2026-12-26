export type BoqImportColumnRole =
  | 'sl_no'
  | 'tender_item_code'
  | 'section'
  | 'description'
  | 'unit'
  | 'quantity'
  | 'rate_only_flag'
  | 'notes';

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

export type BoqImportMatchTier = 'exact_code' | 'fuzzy' | 'unmatched' | 'section_header';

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
  matchTier: BoqImportMatchTier;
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

export type WorkerExtractedRow = {
  sourceRowIndex: number;
  rowKind: 'section_header' | 'line_item';
  tenderSectionPath: string;
  tenderItemCode: string | null;
  tenderDescription: string;
  rawUnit: string | null;
  rawQuantity: string | null;
  quantity: string;
  isRateOnly: boolean;
  notes: string | null;
};

export type WorkerParseRequest = {
  filePath?: string;
  buffer?: Buffer | Uint8Array;
  sheetName?: string | null;
  headerRowIndex?: number | null;
  columnMapping?: Partial<BoqImportColumnMapping> | null;
};

export type WorkerParseResponse = {
  sheets: BoqImportSheetInfo[];
  selectedSheetName: string;
  headerRowIndex: number;
  columnMapping: BoqImportColumnMapping;
  totalRawRows: number;
  rows: WorkerExtractedRow[];
};

export type WorkerErrorDetails = {
  name: string;
  message: string;
  stack: string;
  code: string;
  statusCode: number;
  raw: string;
};

export const BOQ_EXCEL_WORKER_PROTOCOL = 'boq-excel-import/v1' as const;

export type WorkerResponse =
  | { protocol: typeof BOQ_EXCEL_WORKER_PROTOCOL; ok: true; result: WorkerParseResponse }
  | { protocol: typeof BOQ_EXCEL_WORKER_PROTOCOL; ok: false; error: WorkerErrorDetails };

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
