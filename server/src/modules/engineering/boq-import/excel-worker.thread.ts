/**
 * Pure standalone Node `worker_threads` entrypoint for BOQ `.xlsx` parsing.
 *
 * IMPORTANT: Keep this file free of ALL server/app imports (`logger`, `env`,
 * `dotenv`, `AppError`, DB, config, etc.) so spawning a worker never re-runs
 * `dotenv` or inflates heap usage under `resourceLimits.maxOldGenerationSizeMb`.
 */
import { inspect } from 'node:util';
import {
  isMainThread,
  parentPort,
  workerData,
  type MessagePort,
} from 'node:worker_threads';
import ExcelJS from 'exceljs';
import {
  BOQ_EXCEL_WORKER_PROTOCOL,
  type BoqImportColumnMapping,
  type BoqImportSheetInfo,
  type WorkerExtractedRow,
  type WorkerParseRequest,
  type WorkerParseResponse,
  type WorkerResponse,
} from './boqImport.types.js';

export type {
  WorkerExtractedRow,
  WorkerParseRequest,
  WorkerParseResponse,
  WorkerResponse,
};

const BOQ_EXCEL_MAX_ROWS = 5_000;
const BOQ_EXCEL_MAX_COLS = 200;
const PREVIEW_ROW_COUNT = 25;

const INTERNAL_RUNTIME_ERROR_CODES = new Set([
  'ERR_UNKNOWN_FILE_EXTENSION',
  'ERR_MODULE_NOT_FOUND',
  'MODULE_NOT_FOUND',
  'ERR_WORKER_OUT_OF_MEMORY',
  'ENOENT',
  'EACCES',
  'EPERM',
]);

export class WorkerParseError extends Error {
  readonly code: string;
  readonly statusCode: number;

  constructor(code: string, message: string, statusCode = 422) {
    super(message);
    this.name = 'WorkerParseError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

function resolveWorkbookConstructor(): typeof ExcelJS.Workbook {
  const candidate = ExcelJS as unknown as {
    Workbook?: typeof ExcelJS.Workbook;
    default?: { Workbook?: typeof ExcelJS.Workbook };
  };
  const Ctor = candidate.Workbook ?? candidate.default?.Workbook;
  if (typeof Ctor !== 'function') {
    throw new WorkerParseError(
      'EXCEL_WORKER_INTERNAL_ERROR',
      'ExcelJS.Workbook constructor could not be resolved in worker thread.',
      500,
    );
  }
  return Ctor;
}

function cleanText(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  let out = '';
  const source = String(raw);
  for (let i = 0; i < source.length; i += 1) {
    const code = source.charCodeAt(i);
    if (code === 0) continue;
    // Normalize non-breaking spaces (\u00A0) to regular space
    if (code === 160) {
      out += ' ';
    } else if (
      (code >= 1 && code <= 8) ||
      code === 11 ||
      code === 12 ||
      (code >= 14 && code <= 31) ||
      code === 127
    ) {
      out += ' ';
    } else {
      out += source[i];
    }
  }
  return out
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

function isFormulaMissingCache(cell: ExcelJS.Cell | undefined): boolean {
  if (!cell || !cell.value || typeof cell.value !== 'object') return false;
  if (!('formula' in cell.value || 'sharedFormula' in cell.value)) return false;
  const result = (cell.value as ExcelJS.CellFormulaValue).result;
  if (result === null || result === undefined) return true;
  if (typeof result === 'object' && 'error' in result) return true;
  return false;
}

/**
 * Extracts ONLY static/cached display values from ExcelJS cells. Never evaluates formulas.
 * Preserves displayed text for numeric Sr. No. cells (avoiding IEEE-754 artifacts like 5.0999999999999996).
 */
export function extractExcelCellDisplayText(cell: ExcelJS.Cell | undefined): string {
  if (!cell || cell.type === ExcelJS.ValueType.Null || cell.value === null || cell.value === undefined) {
    return '';
  }
  const value = cell.value;

  if (typeof value === 'string') return cleanText(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return '';
    // Prefer formatted cell.text when custom format preserves trailing zeroes (e.g. "5.10")
    try {
      const displayed = typeof cell.text === 'string' ? cleanText(cell.text) : '';
      if (displayed && !displayed.includes('###') && !displayed.startsWith('#')) {
        return displayed;
      }
    } catch {
      // Fallback to IEEE-754 cleaned number string below
    }
    return cleanText(Number(value.toPrecision(12)));
  }
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (value instanceof Date) return value.toISOString().slice(0, 10);

  if (typeof value === 'object') {
    // Formula cell: read ONLY cached `result`, never evaluate formula text
    if ('formula' in value || 'sharedFormula' in value) {
      const result = (value as ExcelJS.CellFormulaValue).result;
      if (result === null || result === undefined) return '';
      if (typeof result === 'object' && 'error' in result) return '';
      if (typeof result === 'number') {
        if (!Number.isFinite(result)) return '';
        return cleanText(Number(result.toPrecision(12)));
      }
      if (result instanceof Date) return result.toISOString().slice(0, 10);
      return cleanText(result);
    }
    if ('richText' in value && Array.isArray((value as ExcelJS.CellRichTextValue).richText)) {
      return cleanText(
        (value as ExcelJS.CellRichTextValue).richText.map((part) => part.text ?? '').join(''),
      );
    }
    if ('text' in value) {
      return cleanText((value as ExcelJS.CellHyperlinkValue).text);
    }
    if ('error' in value) {
      return '';
    }
  }
  return '';
}

function parseColRefToNumber(colLetters: string): number {
  let num = 0;
  for (let i = 0; i < colLetters.length; i += 1) {
    const code = colLetters.charCodeAt(i);
    if (code < 65 || code > 90) return 0;
    num = num * 26 + (code - 64);
  }
  return num;
}

function parseCellRange(rangeStr: string): {
  top: number;
  left: number;
  bottom: number;
  right: number;
} | null {
  const match = /^([A-Z]+)(\d+):([A-Z]+)(\d+)$/i.exec(rangeStr.trim());
  if (!match) return null;
  const left = parseColRefToNumber(match[1]!.toUpperCase());
  const top = Number(match[2]!);
  const right = parseColRefToNumber(match[3]!.toUpperCase());
  const bottom = Number(match[4]!);
  if (!left || !top || !right || !bottom) return null;
  return {
    top: Math.min(top, bottom),
    left: Math.min(left, right),
    bottom: Math.max(top, bottom),
    right: Math.max(left, right),
  };
}

function extractSheetGrid(worksheet: ExcelJS.Worksheet): {
  rawGrid: Map<number, string[]>;
  headerScanGrid: Map<number, string[]>;
  missingFormulaCells: Set<string>;
  maxRow: number;
  maxCol: number;
  boldRows: Set<number>;
  mergedBanners: Map<number, string>;
} {
  const rawMaxRow = Math.max(worksheet.rowCount || 0, worksheet.actualRowCount || 0);
  const rawMaxCol = Math.max(worksheet.columnCount || 0, worksheet.actualColumnCount || 0);

  if (rawMaxRow > BOQ_EXCEL_MAX_ROWS) {
    throw new WorkerParseError(
      'VALIDATION_ERROR',
      `Worksheet "${worksheet.name}" exceeds ${BOQ_EXCEL_MAX_ROWS} rows (${rawMaxRow}).`,
      422,
    );
  }
  if (rawMaxCol > BOQ_EXCEL_MAX_COLS) {
    throw new WorkerParseError(
      'VALIDATION_ERROR',
      `Worksheet "${worksheet.name}" exceeds ${BOQ_EXCEL_MAX_COLS} columns (${rawMaxCol}).`,
      422,
    );
  }

  const rawGrid = new Map<number, string[]>();
  const boldRows = new Set<number>();
  const mergedBanners = new Map<number, string>();
  const missingFormulaCells = new Set<string>();

  let observedMaxCol = Math.min(rawMaxCol, BOQ_EXCEL_MAX_COLS);

  worksheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (rowNumber > BOQ_EXCEL_MAX_ROWS) {
      throw new WorkerParseError(
        'VALIDATION_ERROR',
        `Worksheet "${worksheet.name}" exceeds ${BOQ_EXCEL_MAX_ROWS} rows.`,
        422,
      );
    }

    const rowValues: string[] = [];
    let nonEmptyInRow = 0;
    let boldCountInRow = 0;

    row.eachCell({ includeEmpty: false }, (cell, colNumber) => {
      if (colNumber > BOQ_EXCEL_MAX_COLS) {
        throw new WorkerParseError(
          'VALIDATION_ERROR',
          `Worksheet "${worksheet.name}" exceeds ${BOQ_EXCEL_MAX_COLS} columns.`,
          422,
        );
      }
      if (colNumber > observedMaxCol) observedMaxCol = colNumber;
      if (isFormulaMissingCache(cell)) {
        missingFormulaCells.add(`${rowNumber}:${colNumber - 1}`);
      }
      const text = extractExcelCellDisplayText(cell);
      if (text) {
        rowValues[colNumber - 1] = text;
        nonEmptyInRow += 1;
        if (cell.font?.bold) boldCountInRow += 1;
      }
    });

    if (nonEmptyInRow > 0) {
      if (boldCountInRow >= nonEmptyInRow) boldRows.add(rowNumber);
      rawGrid.set(rowNumber, rowValues);
    }
  });

  // Build separate headerScanGrid with merged cells propagated ONLY for top rows (header detection)
  const headerScanGrid = new Map<number, string[]>();
  for (const [r, cells] of rawGrid.entries()) {
    if (r <= 40) headerScanGrid.set(r, [...cells]);
  }

  const merges = (worksheet.model as { merges?: string[] } | undefined)?.merges ?? [];
  for (const mergeRange of merges) {
    const parsed = parseCellRange(mergeRange);
    if (!parsed) continue;
    if (parsed.bottom > BOQ_EXCEL_MAX_ROWS || parsed.right > BOQ_EXCEL_MAX_COLS) continue;

    const topRow = rawGrid.get(parsed.top);
    const topLeftText = topRow?.[parsed.left - 1] ?? '';
    if (!topLeftText) continue;

    const colSpan = parsed.right - parsed.left + 1;
    if (parsed.top === parsed.bottom && colSpan >= 3) {
      mergedBanners.set(parsed.top, topLeftText);
    }

    if (parsed.top <= 40) {
      for (let r = parsed.top; r <= Math.min(parsed.bottom, 40); r += 1) {
        const target = headerScanGrid.get(r) ?? [];
        for (let c = parsed.left; c <= parsed.right; c += 1) {
          if (!target[c - 1]) target[c - 1] = topLeftText;
        }
        headerScanGrid.set(r, target);
      }
    }
  }

  return {
    rawGrid,
    headerScanGrid,
    missingFormulaCells,
    maxRow: rawMaxRow,
    maxCol: observedMaxCol,
    boldRows,
    mergedBanners,
  };
}

function normalizeHeaderToken(val: string): string {
  return val
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function matchHeaderRole(headerText: string): keyof BoqImportColumnMapping | null {
  const norm = normalizeHeaderToken(headerText);
  if (!norm) return null;

  if (
    /^(?:sr|sl|s|serial)\s*(?:no|num|number|#)?$/.test(norm) ||
    norm === 'sno' ||
    norm === 'srno' ||
    norm === 'slno'
  ) {
    return 'slNoCol';
  }
  if (
    norm.includes('item code') ||
    norm.includes('boq code') ||
    norm.includes('part code') ||
    norm.includes('sku') ||
    norm === 'code' ||
    norm === 'ref code' ||
    norm === 'tag no'
  ) {
    return 'codeCol';
  }
  if (
    norm === 'section' ||
    norm === 'system' ||
    norm === 'head' ||
    norm === 'sub head' ||
    norm === 'group' ||
    norm === 'category'
  ) {
    return 'sectionCol';
  }
  if (
    norm.includes('description') ||
    norm.includes('particulars') ||
    norm.includes('nomenclature') ||
    norm.includes('scope of work') ||
    norm === 'item' ||
    norm === 'item name' ||
    norm === 'work item' ||
    norm === 'specification'
  ) {
    return 'descriptionCol';
  }
  if (
    norm === 'unit' ||
    norm === 'uom' ||
    norm === 'units' ||
    norm === 'u o m' ||
    norm.includes('unit of measure')
  ) {
    return 'unitCol';
  }
  if (
    norm === 'qty' ||
    norm === 'quantity' ||
    norm === 'qnty' ||
    norm.includes('qty') ||
    norm.includes('quantity')
  ) {
    return 'quantityCol';
  }
  if (norm.includes('rate only') || norm === 'ro' || norm === 'r o') {
    return 'rateOnlyCol';
  }
  if (
    norm === 'notes' ||
    norm === 'note' ||
    norm === 'remarks' ||
    norm === 'remark' ||
    norm === 'make' ||
    norm === 'brand' ||
    norm === 'make brand'
  ) {
    return 'notesCol';
  }
  return null;
}

export function detectHeaderAndColumnMapping(
  grid: Map<number, string[]>,
  maxCol: number,
): { headerRowIndex: number; mapping: Partial<BoqImportColumnMapping> } {
  const candidateRows = [...grid.keys()].filter((r) => r >= 1 && r <= 35).sort((a, b) => a - b);
  let bestRow = candidateRows[0] ?? 1;
  let bestScore = -1;
  let bestMapping: Partial<BoqImportColumnMapping> = {};

  for (const r of candidateRows) {
    const rowCells = grid.get(r) ?? [];
    const nextCells = grid.get(r + 1) ?? [];
    const assigned = new Set<keyof BoqImportColumnMapping>();
    const mapping: Partial<BoqImportColumnMapping> = {};
    let score = 0;

    for (let c = 1; c <= maxCol; c += 1) {
      const currentCell = rowCells[c - 1] ?? '';
      const childCell = nextCells[c - 1] ?? '';
      let role = matchHeaderRole(currentCell);
      if (!role && childCell && currentCell !== childCell) {
        role = matchHeaderRole(`${currentCell} ${childCell}`);
      }
      if (role && !assigned.has(role)) {
        assigned.add(role);
        (mapping as Record<string, number>)[role] = c - 1;
        score += role === 'descriptionCol' ? 5 : role === 'unitCol' || role === 'quantityCol' ? 4 : 2;
      }
    }

    if (
      mapping.descriptionCol !== undefined &&
      (mapping.unitCol !== undefined || mapping.quantityCol !== undefined)
    ) {
      score += 5;
    }

    if (score > bestScore) {
      bestScore = score;
      bestRow = r;
      bestMapping = mapping;
    }
  }

  if (bestMapping.descriptionCol === undefined && maxCol > 0) {
    let bestCol = 0;
    let bestAvgLen = -1;
    for (let c = 0; c < maxCol; c += 1) {
      let sum = 0;
      let count = 0;
      for (const [r, cells] of grid.entries()) {
        if (r <= bestRow || r > bestRow + 40) continue;
        const val = cells[c] ?? '';
        if (val) {
          sum += val.length;
          count += 1;
        }
      }
      const avg = count > 0 ? sum / count : 0;
      if (avg > bestAvgLen) {
        bestAvgLen = avg;
        bestCol = c;
      }
    }
    bestMapping.descriptionCol = bestCol;
  }

  return { headerRowIndex: bestRow, mapping: bestMapping };
}

const RATE_ONLY_TEXT_REGEX = /^(?:r\s*\/?\s*o|rate\s*-?\s*only|only\s*rate)$/i;
const SUMMARY_FOOTER_REGEX =
  /^(?:sub[\s-]*total|grand[\s-]*total|total(?:\s*(?:amount|value|cost|rs|inr|:|-|of|for)\b|\s*$)|net\s+total|gst\b|cgst\b|sgst\b|igst\b|tax\b|round\s*off|carried\s+forward|brought\s+forward)/i;
const TERMS_CUTOFF_REGEX =
  /^(?:terms\s*(?:&|and)\s*conditions?|general\s+terms|commercial\s+terms|payment\s+terms\s*:)\b/i;
const TRUE_SECTION_REGEX =
  /^(?:part\s*[:\-]?\s*[a-z0-9]+|section\s*[:\-]?\s*[a-z0-9]+|sec\.?\s*[a-z0-9]+|chapter\s+[a-z0-9]+|[A-Z]\.\s+[A-Z])/i;
const SUB_PART_SECTION_REGEX = /^part\s*[:\-]?\s*[a-z]\s*\d+/i;
const SUB_ITEM_SLNO_REGEX = /^(?:[a-z]\)|[a-z]\.|\([a-z]\)|[ivx]+\)|[ivx]+\.|\d+\.\d+(?:\.\d+)?)$/i;
const SINGLE_ALPHA_SLNO_REGEX = /^[a-z]$/i;
const TOP_NUMBER_SLNO_REGEX = /^\d+\.?$/;
const SIZE_ONLY_DESC_REGEX =
  /^(?:\(?\s*\d+(?:\.\d+)?\s*(?:x|\*|×)\s*\d+(?:\.\d+)?|\d+(?:\.\d+)?\s*(?:mm|nb|mtr|m|kg|ltr|hp|bhp|lpm|cm|inch|")\b)/i;
const DECIMAL_QTY_REGEX = /^([+-]?\d[\d,]*(?:\.\d+)?)$/;

function parseQuantityOrRateOnly(
  rawQty: string | null,
  rawUnit: string | null,
  rawRateOnly: string | null,
): { quantity: string; isRateOnly: boolean; hasNumericQty: boolean } {
  const qtyTrim = (rawQty ?? '').trim();
  const unitTrim = (rawUnit ?? '').trim();
  const rateOnlyTrim = (rawRateOnly ?? '').trim();

  if (
    RATE_ONLY_TEXT_REGEX.test(qtyTrim) ||
    RATE_ONLY_TEXT_REGEX.test(unitTrim) ||
    RATE_ONLY_TEXT_REGEX.test(rateOnlyTrim) ||
    ['yes', 'true', 'y', '1'].includes(rateOnlyTrim.toLowerCase())
  ) {
    return { quantity: '0.0000', isRateOnly: true, hasNumericQty: false };
  }

  // Handle Indian number formatting (e.g. "1,25,000.50") cleanly
  const normalizedQty = qtyTrim.replace(/,/g, '');
  if (DECIMAL_QTY_REGEX.test(normalizedQty)) {
    const num = Number(normalizedQty);
    if (Number.isFinite(num) && num >= 0) {
      return { quantity: num.toFixed(4), isRateOnly: false, hasNumericQty: true };
    }
  }

  return { quantity: '0.0000', isRateOnly: false, hasNumericQty: false };
}

function isLikelySubSectionTitle(desc: string, slNo: string): boolean {
  if (/^\d+\.\d+/.test(slNo.trim())) return true;
  if (/^[a-z]\)|^[ivx]+\./i.test(slNo.trim())) return true;
  if (/^(?:sub[\s-]*section|sub[\s-]*head)/i.test(desc)) return true;
  return false;
}

export function extractBoqRowsFromGrid(
  rawGrid: Map<number, string[]>,
  boldRows: Set<number>,
  mergedBanners: Map<number, string>,
  headerRowIndex: number,
  mapping: BoqImportColumnMapping,
  missingFormulaCells?: Set<string>,
): WorkerExtractedRow[] {
  const rows: WorkerExtractedRow[] = [];
  const sortedRowIndices = [...rawGrid.keys()]
    .filter((r) => r > headerRowIndex)
    .sort((a, b) => a - b);

  let firstDataRowIdx = 0;
  if (sortedRowIndices.length > 0 && sortedRowIndices[0] === headerRowIndex + 1) {
    const subRow = rawGrid.get(sortedRowIndices[0]!) ?? [];
    const headerRow = rawGrid.get(headerRowIndex) ?? [];
    const nonEmpty = subRow.filter(Boolean);
    const sameOrHeaderTokens = nonEmpty.filter((cell) => {
      const role = matchHeaderRole(cell);
      return role !== null || headerRow.includes(cell);
    });
    if (nonEmpty.length >= 2 && sameOrHeaderTokens.length === nonEmpty.length) {
      firstDataRowIdx = 1;
    }
  }

  let primarySection = '';
  let subSection = '';
  let pendingParent: { slNo: string; desc: string; rowIdx: number } | null = null;
  let lastEmittedItem: WorkerExtractedRow | null = null;
  let lastEmittedRowIdx = -1;

  const getCell = (cells: string[], colIdx: number | null | undefined): string => {
    if (colIdx === null || colIdx === undefined || colIdx < 0) return '';
    return (cells[colIdx] ?? '').trim();
  };

  const buildSectionPath = (explicitSection: string): string => {
    if (explicitSection) return explicitSection.slice(0, 400);
    if (primarySection && subSection) return `${primarySection} > ${subSection}`.slice(0, 400);
    return (primarySection || subSection || 'General').slice(0, 400);
  };

  for (let i = firstDataRowIdx; i < sortedRowIndices.length; i += 1) {
    const rowIdx = sortedRowIndices[i]!;
    const cells = rawGrid.get(rowIdx) ?? [];

    // Stop cleanly at Terms & Conditions / Commercial Terms footer blocks
    const firstCells = cells.slice(0, 3).filter(Boolean);
    const firstJoined = firstCells.join(' ').trim();
    if (
      TERMS_CUTOFF_REGEX.test(firstJoined) ||
      firstCells.some((c) => TERMS_CUTOFF_REGEX.test(c))
    ) {
      break;
    }

    const bannerText = mergedBanners.get(rowIdx);
    if (bannerText) {
      if (SUMMARY_FOOTER_REGEX.test(bannerText)) {
        pendingParent = null;
        lastEmittedItem = null;
        continue;
      }
      pendingParent = null;
      lastEmittedItem = null;
      if (primarySection && isLikelySubSectionTitle(bannerText, '')) {
        subSection = bannerText;
      } else {
        primarySection = bannerText;
        subSection = '';
      }
      rows.push({
        sourceRowIndex: rowIdx,
        rowKind: 'section_header',
        tenderSectionPath: buildSectionPath(''),
        tenderItemCode: null,
        tenderDescription: bannerText.slice(0, 2_000),
        rawUnit: null,
        rawQuantity: null,
        quantity: '0.0000',
        isRateOnly: false,
        notes: null,
      });
      continue;
    }

    const slNo = getCell(cells, mapping.slNoCol);
    const explicitCode = getCell(cells, mapping.codeCol);
    const explicitSection = getCell(cells, mapping.sectionCol);
    const description = getCell(cells, mapping.descriptionCol).slice(0, 2_000);
    const rawUnit = getCell(cells, mapping.unitCol);
    const rawQty = getCell(cells, mapping.quantityCol);
    const rawRateOnly = getCell(cells, mapping.rateOnlyCol);
    let rawNotes = getCell(cells, mapping.notesCol).slice(0, 1_000);

    const tenderBrandMatch = `${description}\n${rawNotes}`.match(
      /(?:make|brand)\s*[:-]\s*([^.;\n]{2,60})/i,
    );
    if (tenderBrandMatch?.[1]) {
      const tenderMakeNote = `Make: ${tenderBrandMatch[1].trim()}`;
      if (!rawNotes.toLowerCase().includes(tenderMakeNote.toLowerCase())) {
        rawNotes = rawNotes ? `${rawNotes} | ${tenderMakeNote}`.slice(0, 1_000) : tenderMakeNote;
      }
    }

    if (!description && !explicitCode && !explicitSection && !slNo) continue;

    if (
      (SUMMARY_FOOTER_REGEX.test(description) || SUMMARY_FOOTER_REGEX.test(slNo)) &&
      !rawUnit
    ) {
      pendingParent = null;
      lastEmittedItem = null;
      continue;
    }

    // Handle rows whose Sr. No. column holds a Part/Section prefix (e.g. "Part : A", "Part : E 1", "Part : D")
    if (slNo && TRUE_SECTION_REGEX.test(slNo)) {
      const heading =
        description && !description.toLowerCase().startsWith(slNo.toLowerCase())
          ? `${slNo} ${description}`.trim()
          : description || slNo;
      pendingParent = null;
      lastEmittedItem = null;

      if (SUB_PART_SECTION_REGEX.test(slNo) && primarySection) {
        subSection = heading;
      } else {
        primarySection = heading;
        subSection = '';
      }
      const sectionPath = buildSectionPath(explicitSection);
      rows.push({
        sourceRowIndex: rowIdx,
        rowKind: 'section_header',
        tenderSectionPath: sectionPath,
        tenderItemCode: null,
        tenderDescription: heading.slice(0, 2_000),
        rawUnit: null,
        rawQuantity: null,
        quantity: '0.0000',
        isRateOnly: false,
        notes: null,
      });

      // Some tenders (e.g. "Part : D | Hardware Package | Unit: Lot") are both a Part heading and a Lot line item
      if (rawUnit) {
        const parsedPartQty = parseQuantityOrRateOnly(rawQty || null, rawUnit, rawRateOnly || null);
        const partItem: WorkerExtractedRow = {
          sourceRowIndex: rowIdx,
          rowKind: 'line_item',
          tenderSectionPath: sectionPath,
          tenderItemCode: explicitCode ? explicitCode.slice(0, 64) : null,
          tenderDescription: (description || heading).slice(0, 2_000),
          rawUnit,
          rawQuantity: rawQty || null,
          quantity: parsedPartQty.quantity,
          isRateOnly: parsedPartQty.isRateOnly,
          notes: rawNotes || null,
        };
        rows.push(partItem);
        lastEmittedItem = partItem;
        lastEmittedRowIdx = rowIdx;
      }
      continue;
    }

    if (!description && !explicitCode && !explicitSection) continue;

    // Flag missing cached formula value on the quantity cell so users never miss unrecalculated formulas
    if (
      missingFormulaCells &&
      mapping.quantityCol !== null &&
      mapping.quantityCol !== undefined &&
      missingFormulaCells.has(`${rowIdx}:${mapping.quantityCol}`)
    ) {
      const warning = 'Missing cached formula value in Excel quantity cell — verify or enter quantity manually.';
      rawNotes = rawNotes ? `${rawNotes} | ${warning}`.slice(0, 1_000) : warning;
    }

    const parsedQty = parseQuantityOrRateOnly(rawQty || null, rawUnit || null, rawRateOnly || null);
    const hasUnitOrQty =
      Boolean(rawUnit) || parsedQty.hasNumericQty || parsedQty.isRateOnly;

    // Look ahead to the next non-empty row to distinguish parent specs from section headers
    const nextRowIdx = sortedRowIndices[i + 1];
    const nextCells = nextRowIdx !== undefined ? (rawGrid.get(nextRowIdx) ?? []) : [];
    const nextSl = nextRowIdx !== undefined ? getCell(nextCells, mapping.slNoCol) : '';
    const nextDesc = nextRowIdx !== undefined ? getCell(nextCells, mapping.descriptionCol) : '';
    const nextUnit = nextRowIdx !== undefined ? getCell(nextCells, mapping.unitCol) : '';
    const nextQty = nextRowIdx !== undefined ? getCell(nextCells, mapping.quantityCol) : '';
    const nextRateOnly = nextRowIdx !== undefined ? getCell(nextCells, mapping.rateOnlyCol) : '';
    const nextParsedQty = parseQuantityOrRateOnly(nextQty || null, nextUnit || null, nextRateOnly || null);
    const nextHasUnitOrQty =
      Boolean(nextUnit) || nextParsedQty.hasNumericQty || nextParsedQty.isRateOnly;

    if (!hasUnitOrQty && !explicitCode) {
      const isNumberedItemSl = Boolean(
        slNo && (TOP_NUMBER_SLNO_REGEX.test(slNo) || SUB_ITEM_SLNO_REGEX.test(slNo)),
      );
      const nextIsChildOfThis =
        nextRowIdx !== undefined &&
        nextHasUnitOrQty &&
        (!nextSl ||
          SUB_ITEM_SLNO_REGEX.test(nextSl) ||
          SINGLE_ALPHA_SLNO_REGEX.test(nextSl) ||
          SIZE_ONLY_DESC_REGEX.test(nextDesc));

      // Trailing continuation spec row right after an emitted line item
      // (e.g. "50hp against total head 80m", "a) 30m long 25mm water hose" after Hose Reel)
      const isTrailingContinuation =
        lastEmittedItem !== null &&
        rowIdx - lastEmittedRowIdx <= 2 &&
        !nextIsChildOfThis &&
        (!slNo || (SUB_ITEM_SLNO_REGEX.test(slNo) && !nextHasUnitOrQty));

      if (isTrailingContinuation) {
        if (lastEmittedItem) {
          lastEmittedItem.tenderDescription = `${lastEmittedItem.tenderDescription} — ${description}`.slice(0, 2_000);
        }
        lastEmittedRowIdx = rowIdx;
        continue;
      }

      if (nextIsChildOfThis || isNumberedItemSl) {
        // Numbered sub-section (e.g. "1.1 Pump House Equipment" followed by "1.1.1 ...")
        const cleanSlPrefix = slNo.replace(/\.$/, '');
        const nextIsSubsectionChild = Boolean(
          cleanSlPrefix && nextSl && nextSl.startsWith(`${cleanSlPrefix}.`),
        );
        if (nextIsSubsectionChild && description.length <= 80) {
          const heading =
            slNo && !description.startsWith(slNo) ? `${slNo} ${description}`.trim() : description;
          if (primarySection) {
            subSection = heading;
          } else {
            primarySection = heading;
          }
          pendingParent = null;
          lastEmittedItem = null;
          rows.push({
            sourceRowIndex: rowIdx,
            rowKind: 'section_header',
            tenderSectionPath: buildSectionPath(explicitSection),
            tenderItemCode: null,
            tenderDescription: heading.slice(0, 2_000),
            rawUnit: null,
            rawQuantity: null,
            quantity: '0.0000',
            isRateOnly: false,
            notes: null,
          });
          continue;
        }

        // Parent specification row for subsequent a)/b)/c) or size-only child rows
        pendingParent = { slNo, desc: description, rowIdx };
        lastEmittedItem = null;
        continue;
      }

      // True standalone section header
      if (
        TRUE_SECTION_REGEX.test(description) ||
        (boldRows.has(rowIdx) && description.length <= 120)
      ) {
        const heading =
          slNo && !description.startsWith(slNo) ? `${slNo} ${description}`.trim() : description;
        if (primarySection && isLikelySubSectionTitle(description, slNo)) {
          subSection = heading;
        } else {
          primarySection = heading;
          subSection = '';
        }
        pendingParent = null;
        lastEmittedItem = null;
        rows.push({
          sourceRowIndex: rowIdx,
          rowKind: 'section_header',
          tenderSectionPath: buildSectionPath(explicitSection),
          tenderItemCode: null,
          tenderDescription: heading.slice(0, 2_000),
          rawUnit: null,
          rawQuantity: null,
          quantity: '0.0000',
          isRateOnly: false,
          notes: null,
        });
      }
      continue;
    }

    // Line item row (has unit, qty, rate-only flag, or explicit item code)
    const isChildRow =
      pendingParent !== null &&
      (!slNo ||
        SUB_ITEM_SLNO_REGEX.test(slNo) ||
        SINGLE_ALPHA_SLNO_REGEX.test(slNo) ||
        SIZE_ONLY_DESC_REGEX.test(description));

    let fullDescription: string;
    if (isChildRow && pendingParent) {
      fullDescription = `${pendingParent.desc} — ${description || explicitCode}`.slice(0, 2_000);
    } else {
      pendingParent = null;
      fullDescription = (description || explicitCode || explicitSection).slice(0, 2_000);
    }

    if (!fullDescription) continue;

    const lineItem: WorkerExtractedRow = {
      sourceRowIndex: rowIdx,
      rowKind: 'line_item',
      tenderSectionPath: buildSectionPath(explicitSection),
      tenderItemCode: explicitCode ? explicitCode.slice(0, 64) : null,
      tenderDescription: fullDescription,
      rawUnit: rawUnit || null,
      rawQuantity: rawQty || null,
      quantity: parsedQty.quantity,
      isRateOnly: parsedQty.isRateOnly,
      notes: rawNotes || null,
    };

    rows.push(lineItem);
    lastEmittedItem = lineItem;
    lastEmittedRowIdx = rowIdx;
  }

  return rows;
}

export async function parseSanitizedWorkbookBuffer(
  request: WorkerParseRequest & { buffer: Buffer | Uint8Array },
): Promise<WorkerParseResponse> {
  // Structured-clone across worker_threads delivers a Uint8Array; wrap safely as a Node Buffer
  const sanitizedBuffer = Buffer.isBuffer(request.buffer)
    ? request.buffer
    : Buffer.from(request.buffer.buffer, request.buffer.byteOffset, request.buffer.byteLength);

  const WorkbookCtor = resolveWorkbookConstructor();
  const workbook = new WorkbookCtor();
  await workbook.xlsx.load(
    sanitizedBuffer as unknown as Parameters<ExcelJS.Workbook['xlsx']['load']>[0],
  );

  if (workbook.worksheets.length === 0) {
    throw new WorkerParseError('VALIDATION_ERROR', 'Workbook contains no worksheets.', 422);
  }

  const sheetBundles = workbook.worksheets.map((ws) => {
    const extracted = extractSheetGrid(ws);
    const detected = detectHeaderAndColumnMapping(extracted.headerScanGrid, extracted.maxCol);

    const previewRowNumbers = [...extracted.rawGrid.keys()]
      .sort((a, b) => a - b)
      .slice(0, PREVIEW_ROW_COUNT);
    const previewRows = previewRowNumbers.map((rowIndex) => {
      const cells = extracted.rawGrid.get(rowIndex) ?? [];
      const padded: string[] = [];
      for (let c = 0; c < Math.min(extracted.maxCol, 40); c += 1) {
        padded.push(cells[c] ?? '');
      }
      return { rowIndex, cells: padded };
    });

    const info: BoqImportSheetInfo = {
      name: ws.name,
      rowCount: extracted.maxRow,
      columnCount: extracted.maxCol,
      hidden: ws.state !== 'visible',
      detectedHeaderRowIndex: detected.headerRowIndex,
      detectedMapping: detected.mapping,
      previewRows,
    };

    return { ws, extracted, detected, info };
  });

  const scoreSheet = (bundle: (typeof sheetBundles)[number]): number => {
    if (bundle.info.hidden) return Number.NEGATIVE_INFINITY;
    let score = 0;
    if (/\b(boq|bill\s+of\s+quant(?:ity|ities)?|schedule|estimate|quote|quotation)\b/i.test(bundle.info.name)) {
      score += 20;
    }
    if (/\b(summary|cover|index|terms|t&c|abstract|notes)\b/i.test(bundle.info.name)) {
      score -= 25;
    }
    const mapping = bundle.detected.mapping;
    if (
      bundle.detected.headerRowIndex > 0 &&
      (mapping.descriptionCol ?? -1) >= 0 &&
      (mapping.unitCol !== null && mapping.unitCol !== undefined ||
        mapping.quantityCol !== null && mapping.quantityCol !== undefined)
    ) {
      score += 10;
    }
    score += Math.min(10, Math.floor(bundle.extracted.rawGrid.size / 20));
    return score;
  };

  const selected =
    (request.sheetName
      ? sheetBundles.find((b) => b.info.name === request.sheetName)
      : undefined) ??
    [...sheetBundles]
      .filter((b) => !b.info.hidden && b.extracted.rawGrid.size > 0)
      .sort((a, b) => scoreSheet(b) - scoreSheet(a))[0] ??
    sheetBundles[0]!;

  if (request.sheetName && !sheetBundles.some((b) => b.info.name === request.sheetName)) {
    throw new WorkerParseError(
      'VALIDATION_ERROR',
      `Worksheet "${request.sheetName}" was not found.`,
      422,
    );
  }

  const headerRowIndex = request.headerRowIndex ?? selected.detected.headerRowIndex;
  const fallbackDescCol = selected.detected.mapping.descriptionCol ?? 0;
  const columnMapping: BoqImportColumnMapping = {
    slNoCol:
      request.columnMapping && 'slNoCol' in request.columnMapping
        ? request.columnMapping.slNoCol ?? null
        : selected.detected.mapping.slNoCol ?? null,
    codeCol:
      request.columnMapping && 'codeCol' in request.columnMapping
        ? request.columnMapping.codeCol ?? null
        : selected.detected.mapping.codeCol ?? null,
    sectionCol:
      request.columnMapping && 'sectionCol' in request.columnMapping
        ? request.columnMapping.sectionCol ?? null
        : selected.detected.mapping.sectionCol ?? null,
    descriptionCol: request.columnMapping?.descriptionCol ?? fallbackDescCol,
    unitCol:
      request.columnMapping && 'unitCol' in request.columnMapping
        ? request.columnMapping.unitCol ?? null
        : selected.detected.mapping.unitCol ?? null,
    quantityCol:
      request.columnMapping && 'quantityCol' in request.columnMapping
        ? request.columnMapping.quantityCol ?? null
        : selected.detected.mapping.quantityCol ?? null,
    rateOnlyCol:
      request.columnMapping && 'rateOnlyCol' in request.columnMapping
        ? request.columnMapping.rateOnlyCol ?? null
        : selected.detected.mapping.rateOnlyCol ?? null,
    notesCol:
      request.columnMapping && 'notesCol' in request.columnMapping
        ? request.columnMapping.notesCol ?? null
        : selected.detected.mapping.notesCol ?? null,
  };

  const rows = extractBoqRowsFromGrid(
    selected.extracted.rawGrid,
    selected.extracted.boldRows,
    selected.extracted.mergedBanners,
    headerRowIndex,
    columnMapping,
    selected.extracted.missingFormulaCells,
  );

  return {
    sheets: sheetBundles.map((b) => b.info),
    selectedSheetName: selected.info.name,
    headerRowIndex,
    columnMapping,
    totalRawRows: selected.extracted.maxRow,
    rows,
  };
}

export function serializeWorkerError(err: unknown): Extract<WorkerResponse, { ok: false }>['error'] {
  const nodeCode =
    err && typeof err === 'object' && 'code' in err
      ? String((err as { code?: unknown }).code ?? '').trim()
      : '';
  const name =
    err instanceof Error
      ? err.name || 'Error'
      : err === null
        ? 'NullError'
        : typeof err;
  const rawMessage =
    err instanceof Error
      ? err.message || err.name || 'Failed to parse workbook.'
      : String(err || 'Failed to parse workbook.');
  const stack = err instanceof Error ? String(err.stack ?? '') : '';
  let raw: string;
  try {
    raw = inspect(err, { depth: 4 });
  } catch {
    raw = String(err);
  }

  if (err instanceof WorkerParseError) {
    const nonEmptyMessage = rawMessage || err.code || 'Failed to parse workbook.';
    return {
      name,
      message: nonEmptyMessage,
      stack,
      code: err.code || 'VALIDATION_ERROR',
      statusCode: err.statusCode,
      raw,
    };
  }

  const isInternalRuntimeError = INTERNAL_RUNTIME_ERROR_CODES.has(nodeCode);
  const code = isInternalRuntimeError
    ? 'EXCEL_WORKER_INTERNAL_ERROR'
    : nodeCode || 'VALIDATION_ERROR';
  const message = isInternalRuntimeError
    ? `Internal Excel worker error (${nodeCode}): ${rawMessage}`
    : `Unable to read .xlsx workbook: ${rawMessage}`;

  return {
    name,
    message,
    stack,
    code,
    statusCode: isInternalRuntimeError ? 500 : 422,
    raw,
  };
}

// Worker thread entrypoint (runs ONLY when launched via `new Worker(...)`)
if (!isMainThread && parentPort) {
  const rawInput = workerData as
    | (WorkerParseRequest & { replyPort?: MessagePort })
    | undefined;
  const replyPort = rawInput?.replyPort ?? parentPort;

  const sendReply = (response: WorkerResponse) => {
    replyPort.postMessage(response);
  };

  Promise.resolve()
    .then(async () => {
      if (!rawInput?.buffer) {
        throw new WorkerParseError(
          'EXCEL_WORKER_INTERNAL_ERROR',
          'Sanitized workbook buffer missing in workerData.',
          500,
        );
      }
      return await parseSanitizedWorkbookBuffer({
        ...rawInput,
        buffer: Buffer.isBuffer(rawInput.buffer)
          ? rawInput.buffer
          : Buffer.from(
              rawInput.buffer.buffer,
              rawInput.buffer.byteOffset,
              rawInput.buffer.byteLength,
            ),
      });
    })
    .then((result) => {
      sendReply({ protocol: BOQ_EXCEL_WORKER_PROTOCOL, ok: true, result });
    })
    .catch((err: unknown) => {
      sendReply({
        protocol: BOQ_EXCEL_WORKER_PROTOCOL,
        ok: false,
        error: serializeWorkerError(err),
      });
    });
}
