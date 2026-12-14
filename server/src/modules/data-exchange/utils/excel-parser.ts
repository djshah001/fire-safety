import path from 'node:path';
import ExcelJS from 'exceljs';
import type { z } from 'zod';
import { AppError } from '../../../core/errors/appError.js';
import {
  MAX_DECOMPRESSED_BYTES,
  MAX_IMPORT_ROWS,
  MAX_UPLOAD_BYTES,
  MAX_ZIP_ENTRIES,
  XLSX_MIME_TYPE,
} from '../dataExchange.schema.js';
import type {
  ColumnDef,
  DataExchangeModuleDefinition,
  ParsedWorkbookRow,
  ValidationErrorEntry,
} from '../dataExchange.types.js';
import { getVisibleColumns } from './excel-builder.js';

export function normalizeHeaderName(raw: string): string {
  return raw
    .replace(/\s*\*+\s*$/, '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
}

export function formatExcelDateUtc(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function formatExcelDateTimeUtc(date: Date): string {
  const d = formatExcelDateUtc(date);
  const hh = String(date.getUTCHours()).padStart(2, '0');
  const mm = String(date.getUTCMinutes()).padStart(2, '0');
  const ss = String(date.getUTCSeconds()).padStart(2, '0');
  return `${d} ${hh}:${mm}:${ss}`;
}

/**
 * Inspects ZIP central directory / local file headers before ExcelJS inflates the workbook
 * to reject non-ZIP payloads and zip bombs exceeding MAX_DECOMPRESSED_BYTES or MAX_ZIP_ENTRIES.
 */
export function inspectZipSafety(buffer: Buffer): void {
  if (buffer.length < 4 || buffer[0] !== 0x50 || buffer[1] !== 0x4b) {
    throw new AppError(
      'VALIDATION_ERROR',
      'Invalid file format: expected an .xlsx workbook starting with ZIP (PK) magic bytes.',
      422,
    );
  }

  // Locate End of Central Directory (EOCD) record: 0x06054b50
  const minOffset = Math.max(0, buffer.length - 65_557);
  let eocdOffset = -1;
  for (let i = buffer.length - 22; i >= minOffset; i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }

  if (eocdOffset === -1) {
    throw new AppError('VALIDATION_ERROR', 'Corrupted or invalid .xlsx ZIP container.', 422);
  }

  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  const centralDirSize = buffer.readUInt32LE(eocdOffset + 12);
  const centralDirOffset = buffer.readUInt32LE(eocdOffset + 16);

  if (totalEntries > MAX_ZIP_ENTRIES) {
    throw new AppError(
      'VALIDATION_ERROR',
      `Workbook contains too many internal ZIP entries (${totalEntries} > ${MAX_ZIP_ENTRIES}).`,
      422,
    );
  }

  if (centralDirOffset + centralDirSize > buffer.length) {
    throw new AppError('VALIDATION_ERROR', 'Corrupted .xlsx ZIP central directory.', 422);
  }

  let offset = centralDirOffset;
  let totalUncompressed = 0;
  for (let entryIdx = 0; entryIdx < totalEntries; entryIdx += 1) {
    if (offset + 46 > buffer.length || buffer.readUInt32LE(offset) !== 0x02014b50) {
      throw new AppError('VALIDATION_ERROR', 'Invalid .xlsx ZIP central directory entry.', 422);
    }
    const uncompressedSize = buffer.readUInt32LE(offset + 24);
    totalUncompressed += uncompressedSize;
    if (totalUncompressed > MAX_DECOMPRESSED_BYTES) {
      throw new AppError(
        'VALIDATION_ERROR',
        'Workbook exceeds the maximum allowed decompressed size limit.',
        422,
      );
    }
    const fileNameLen = buffer.readUInt16LE(offset + 28);
    const extraLen = buffer.readUInt16LE(offset + 30);
    const commentLen = buffer.readUInt16LE(offset + 32);
    offset += 46 + fileNameLen + extraLen + commentLen;
  }
}

export function extractCellValue(
  cell: ExcelJS.Cell | undefined,
  colDef: ColumnDef<string>,
): { value: string | null; cellError?: string } {
  if (!cell || cell.type === ExcelJS.ValueType.Null || cell.value === null || cell.value === undefined) {
    return { value: null };
  }

  const rawVal = cell.value;

  // Reject formula cells explicitly without reading cached results
  if (
    cell.type === ExcelJS.ValueType.Formula ||
    (typeof rawVal === 'object' &&
      rawVal !== null &&
      ('formula' in rawVal || 'sharedFormula' in rawVal))
  ) {
    return {
      value: null,
      cellError: `Formula cells are not allowed in "${colDef.header}". Enter a plain value.`,
    };
  }

  if (rawVal instanceof Date) {
    return {
      value: colDef.datetimeFormat ? formatExcelDateTimeUtc(rawVal) : formatExcelDateUtc(rawVal),
    };
  }

  // Handle native Excel serial datetimes when the cell inherits Text (@) formatting
  if (
    colDef.datetimeFormat &&
    (cell.type === ExcelJS.ValueType.Number || typeof rawVal === 'number') &&
    typeof rawVal === 'number' &&
    Number.isFinite(rawVal) &&
    rawVal > 20_000 &&
    rawVal < 100_000
  ) {
    const dt = new Date(Math.round((rawVal - 25_569) * 86_400 * 1000));
    return { value: formatExcelDateTimeUtc(dt) };
  }

  // Reject numeric cells in text-format columns (prevents scientific notation / leading-zero loss)
  if (colDef.textFormat && (cell.type === ExcelJS.ValueType.Number || typeof rawVal === 'number')) {
    return {
      value: String(rawVal),
      cellError: `Column "${colDef.header}" must be formatted as Text (@), not a numeric cell, to prevent digit/leading-zero loss.`,
    };
  }

  if (typeof rawVal === 'object' && rawVal !== null) {
    if ('richText' in rawVal && Array.isArray(rawVal.richText)) {
      const combined = rawVal.richText.map((part) => String(part.text ?? '')).join('').trim();
      return { value: combined || null };
    }
    if ('text' in rawVal) {
      const textVal = String((rawVal as { text?: unknown }).text ?? '').trim();
      return { value: textVal || null };
    }
    if ('error' in rawVal) {
      return {
        value: null,
        cellError: `Invalid Excel error value in "${colDef.header}".`,
      };
    }
  }

  const text = (typeof rawVal === 'string' ? rawVal : cell.text ?? String(rawVal)).trim();
  return { value: text || null };
}

export function validateUploadEnvelope(
  file: { buffer: Buffer; originalname: string; mimetype: string; size: number },
): void {
  if (!file || !file.buffer || file.size <= 0) {
    throw new AppError('VALIDATION_ERROR', 'Choose a non-empty .xlsx workbook to upload.', 422);
  }
  if (file.size > MAX_UPLOAD_BYTES || file.buffer.length > MAX_UPLOAD_BYTES) {
    throw new AppError('VALIDATION_ERROR', 'The uploaded file exceeds the 5 MB size limit.', 422);
  }
  const ext = path.extname(file.originalname || '').toLowerCase();
  if (ext !== '.xlsx') {
    throw new AppError('VALIDATION_ERROR', 'Only .xlsx Excel files are accepted.', 422);
  }
  if (file.mimetype !== XLSX_MIME_TYPE) {
    throw new AppError(
      'VALIDATION_ERROR',
      'Invalid MIME type. Upload a valid .xlsx Excel workbook.',
      422,
    );
  }
  inspectZipSafety(file.buffer);
}

export async function parseImportWorkbook<
  TSchema extends z.ZodType<Record<string, unknown>>,
  TFilterSchema extends z.ZodTypeAny,
>(
  file: { buffer: Buffer; originalname: string; mimetype: string; size: number },
  definition: DataExchangeModuleDefinition<TSchema, TFilterSchema>,
  includePricing: boolean,
): Promise<{
  rows: ParsedWorkbookRow[];
  cellErrors: ValidationErrorEntry[];
}> {
  validateUploadEnvelope(file);

  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(file.buffer as unknown as Parameters<typeof workbook.xlsx.load>[0]);

  const worksheet = workbook.getWorksheet(definition.sheetName);
  if (!worksheet) {
    const available = workbook.worksheets
      .filter((ws) => ws.state === 'visible')
      .map((ws) => ws.name)
      .join(', ');
    throw new AppError(
      'VALIDATION_ERROR',
      `Invalid workbook header signature: expected worksheet "${definition.sheetName}"${available ? `, found [${available}]` : ''}.`,
      422,
    );
  }

  const visibleColumns = getVisibleColumns(definition, includePricing);
  const allDefinedHeaders = new Map<string, ColumnDef<string>>();
  for (const col of definition.columns) {
    allDefinedHeaders.set(normalizeHeaderName(col.header), col);
    allDefinedHeaders.set(normalizeHeaderName(col.field), col);
  }

  const headerPositions = new Map<string, number>();
  const row1 = worksheet.getRow(1);
  row1.eachCell({ includeEmpty: false }, (cell, colIdx) => {
    const rawText = cell.text?.trim() ?? '';
    if (!rawText) return;
    const normalized = normalizeHeaderName(rawText);
    const matched = allDefinedHeaders.get(normalized);
    if (matched) {
      if (matched.pricingSensitive && !includePricing) {
        throw new AppError(
          'FORBIDDEN',
          `You do not have permission to import ${matched.sensitivityLabel ?? 'pricing'} column "${matched.header}".`,
          403,
        );
      }
      headerPositions.set(matched.field, colIdx);
    }
  });

  // Verify header signature against expected columns for this module
  const missingHeaders = visibleColumns
    .filter((col) => !headerPositions.has(col.field))
    .map((col) => col.header);
  if (missingHeaders.length > 0) {
    throw new AppError(
      'VALIDATION_ERROR',
      `Header signature mismatch for ${definition.displayName}: missing columns [${missingHeaders.join(', ')}]. Download the latest template.`,
      422,
    );
  }

  const rows: ParsedWorkbookRow[] = [];
  const cellErrors: ValidationErrorEntry[] = [];
  const lastRow = worksheet.rowCount;

  for (let rowNumber = 3; rowNumber <= lastRow; rowNumber += 1) {
    const row = worksheet.getRow(rowNumber);
    const rawValues: Record<string, string | null> = {};
    const rowSpecificErrors: ValidationErrorEntry[] = [];
    let hasAnyContent = false;

    for (const col of visibleColumns) {
      const colIdx = headerPositions.get(col.field);
      const cell = colIdx ? row.getCell(colIdx) : undefined;
      const extracted = extractCellValue(cell, col);
      rawValues[col.field] = extracted.value;
      if (extracted.value !== null || extracted.cellError) {
        hasAnyContent = true;
      }
      if (extracted.cellError) {
        rowSpecificErrors.push({
          rowNumber,
          column: col.header,
          field: col.field,
          value: extracted.value,
          message: extracted.cellError,
        });
      }
    }

    if (!hasAnyContent) continue;

    rows.push({ rowNumber, rawValues });
    cellErrors.push(...rowSpecificErrors);

    const maxRows = definition.maxImportRows ?? MAX_IMPORT_ROWS;
    if (rows.length > maxRows) {
      throw new AppError(
        'VALIDATION_ERROR',
        `A single import may contain at most ${maxRows} data rows.`,
        422,
      );
    }
  }

  if (rows.length === 0) {
    throw new AppError(
      'VALIDATION_ERROR',
      'The worksheet does not contain any non-empty data rows starting from Row 3.',
      422,
    );
  }

  return { rows, cellErrors };
}
