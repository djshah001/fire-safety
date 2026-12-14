import type { Response } from 'express';
import ExcelJS from 'exceljs';
import { activeCompanyProfile } from '../../../config/profiles/index.js';
import { getBusinessDayString } from '../../platform/platform.businessDays.js';
import { MAX_IMPORT_ROWS, XLSX_MIME_TYPE } from '../dataExchange.schema.js';
import type {
  ColumnDef,
  DataExchangeModuleDefinition,
  ValidationErrorEntry,
} from '../dataExchange.types.js';
import type { z } from 'zod';

export function neutralizeSpreadsheetCell(value: string | number | null | undefined): string {
  const str = value == null ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    return `'${str}`;
  }
  return str;
}

export function columnIndexToLetter(columnNumber: number): string {
  let num = columnNumber;
  let result = '';
  while (num > 0) {
    const remainder = (num - 1) % 26;
    result = String.fromCharCode(65 + remainder) + result;
    num = Math.floor((num - 1) / 26);
  }
  return result;
}

export function getVisibleColumns<
  TSchema extends z.ZodType<Record<string, unknown>>,
  TFilterSchema extends z.ZodTypeAny,
>(
  definition: DataExchangeModuleDefinition<TSchema, TFilterSchema>,
  includePricing: boolean,
): ReadonlyArray<ColumnDef<Extract<keyof z.infer<TSchema>, string>>> {
  return definition.columns.filter((col) => includePricing || !col.pricingSensitive);
}

export async function buildTemplateWorkbook<
  TSchema extends z.ZodType<Record<string, unknown>>,
  TFilterSchema extends z.ZodTypeAny,
>(
  definition: DataExchangeModuleDefinition<TSchema, TFilterSchema>,
  lookups: Record<string, string[]>,
  includePricing: boolean,
): Promise<Buffer> {
  const columns = getVisibleColumns(definition, includePricing);
  const workbook = new ExcelJS.Workbook();
  workbook.creator = activeCompanyProfile.defaults.defaultErpName;
  workbook.created = new Date();

  // 1. Instructions sheet first
  const instructions = workbook.addWorksheet('Instructions');
  instructions.columns = [
    { header: 'Field / Rule', key: 'label', width: 32 },
    { header: 'Requirement / Guidance', key: 'detail', width: 88 },
  ];
  const instHeader = instructions.getRow(1);
  instHeader.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  instHeader.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
  instHeader.height = 24;

  const guidanceRows: Array<[string, string]> = [
    ['Module', `${definition.displayName} (${definition.moduleKey})`],
    ['Data Sheet', `Enter data on the "${definition.sheetName}" tab starting at Row 3.`],
    ['Header Row (Row 1)', 'Do not rename, reorder, or delete columns. Columns marked with * are mandatory.'],
    ['Example Row (Row 2)', 'Row 2 is an italic example row and is ignored during import.'],
    ['Row Limit', `Maximum ${definition.maxImportRows ?? MAX_IMPORT_ROWS} data rows per upload (max file size 5 MB, .xlsx only).`],
    ['Upsert Key', `Matched by ${definition.uniqueKeyLabel}. Existing matching records are updated; new keys are created.`],
    ['Text Columns', 'Codes, GSTIN, PAN, phones, IFSC, bank account numbers, and pincodes are formatted as Text (@). Do not enter them as numeric cells.'],
    ['Dates', 'Use YYYY-MM-DD format (e.g. 2026-12-02).'],
    ['Formulas', 'Formulas are rejected on upload. Paste plain values only.'],
    ['', ''],
    ['Column Reference', 'Format & Rules'],
  ];
  for (const col of columns) {
    const flags: string[] = [];
    if (col.required) flags.push('Required');
    if (col.textFormat) flags.push('Text (@)');
    if (col.dateFormat) flags.push('Date (YYYY-MM-DD)');
    if (col.numericBounds) {
      flags.push(
        `${col.numericBounds.kind === 'whole' ? 'Integer' : 'Decimal'}${col.numericBounds.min !== undefined ? ` >= ${col.numericBounds.min}` : ''}${col.numericBounds.max !== undefined ? ` <= ${col.numericBounds.max}` : ''}`,
      );
    }
    if (col.dropdownKey) flags.push('Dropdown from master/enum');
    if (col.lookupHintKey) {
      const hintValues = lookups[col.lookupHintKey] ?? [];
      flags.push(
        hintValues.length > 0
          ? `Valid values (comma-separated allowed): ${hintValues.slice(0, 25).join(', ')}`
          : 'Valid lookup codes (see _Lookups tab)',
      );
    }
    if (col.pricingSensitive) flags.push(`${col.sensitivityLabel ?? 'Pricing'}-restricted`);
    const summary = [flags.join(' · '), col.description].filter(Boolean).join(' — ');
    guidanceRows.push([`${col.header}${col.required ? ' *' : ''}`, summary || 'Optional text']);
  }
  for (const row of guidanceRows) {
    instructions.addRow(row);
  }

  // 2. Hidden _Lookups sheet
  const lookupsSheet = workbook.addWorksheet('_Lookups', { state: 'veryHidden' });
  const lookupRanges = new Map<string, string>();
  let lookupColIndex = 1;
  for (const col of columns) {
    const key = col.dropdownKey ?? col.lookupHintKey;
    if (!key || lookupRanges.has(key)) continue;
    const values = lookups[key] ?? [];
    if (values.length === 0) continue;
    const colLetter = columnIndexToLetter(lookupColIndex);
    lookupsSheet.getCell(1, lookupColIndex).value = key;
    values.forEach((value, idx) => {
      lookupsSheet.getCell(idx + 2, lookupColIndex).value = value;
    });
    lookupRanges.set(
      key,
      `=_Lookups!$${colLetter}$2:$${colLetter}$${values.length + 1}`,
    );
    lookupColIndex += 1;
  }

  // 3. Data sheet
  const dataSheet = workbook.addWorksheet(definition.sheetName, {
    views: [{ state: 'frozen', ySplit: 2 }],
  });

  dataSheet.columns = columns.map((col) => ({
    header: col.required ? `${col.header} *` : col.header,
    key: col.field,
    width: col.width,
  }));

  const headerRow = dataSheet.getRow(1);
  headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  headerRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFBE123C' } };
  headerRow.alignment = { vertical: 'middle' };
  headerRow.height = 24;
  headerRow.eachCell((cell) => {
    cell.protection = { locked: true };
  });

  const exampleValues = columns.map((col) => {
    const key = col.dropdownKey ?? col.lookupHintKey;
    if (key) {
      const firstValue = lookups[key]?.[0];
      if (firstValue) return firstValue;
    }
    return col.getExampleValue ? col.getExampleValue() : col.exampleValue;
  });

  const exampleRow = dataSheet.addRow(exampleValues);
  exampleRow.font = { italic: true, color: { argb: 'FF475569' } };
  exampleRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
  exampleRow.eachCell((cell) => {
    cell.protection = { locked: true };
  });

  const dataStartRow = 3;
  const dataEndRow = dataStartRow + MAX_IMPORT_ROWS - 1;

  columns.forEach((col, zeroBasedIdx) => {
    const colNumber = zeroBasedIdx + 1;
    const colLetter = columnIndexToLetter(colNumber);
    const excelCol = dataSheet.getColumn(colNumber);
    if (col.textFormat) {
      excelCol.numFmt = '@';
    } else if (col.dateFormat) {
      excelCol.numFmt = 'yyyy-mm-dd';
    }

    if (col.lookupHintKey) {
      const hintValues = lookups[col.lookupHintKey] ?? [];
      if (hintValues.length > 0) {
        dataSheet.getCell(`${colLetter}1`).note =
          `Valid values (comma-separated supported): ${hintValues.join(', ')}`;
      }
    }

    for (let rowNum = dataStartRow; rowNum <= dataEndRow; rowNum += 1) {
      const cell = dataSheet.getCell(`${colLetter}${rowNum}`);
      cell.protection = { locked: false };
      if (col.textFormat) {
        cell.numFmt = '@';
      } else if (col.dateFormat) {
        cell.numFmt = 'yyyy-mm-dd';
      }
    }

    const validationRange = `${colLetter}${dataStartRow}:${colLetter}${dataEndRow}`;
    const sheetWithValidations = dataSheet as ExcelJS.Worksheet & {
      dataValidations: { add(address: string, validation: ExcelJS.DataValidation): void };
    };
    if (col.dropdownKey) {
      const formula = lookupRanges.get(col.dropdownKey);
      if (formula) {
        sheetWithValidations.dataValidations.add(validationRange, {
          type: 'list',
          allowBlank: !col.required,
          formulae: [formula],
          showErrorMessage: true,
          errorTitle: 'Invalid Selection',
          error: `Choose a valid value from the ${col.header} lookup list.`,
        });
      }
    } else if (col.numericBounds) {
      const { kind, min, max } = col.numericBounds;
      const operator =
        min !== undefined && max !== undefined
          ? 'between'
          : min !== undefined
            ? 'greaterThanOrEqual'
            : 'lessThanOrEqual';
      const formulae: number[] = [];
      if (min !== undefined) formulae.push(min);
      if (max !== undefined) formulae.push(max);
      sheetWithValidations.dataValidations.add(validationRange, {
        type: kind,
        operator,
        allowBlank: !col.required,
        formulae,
        showErrorMessage: true,
        errorTitle: 'Invalid Number',
        error: `Enter a valid ${kind === 'whole' ? 'integer' : 'number'}.`,
      });
    } else if (col.dateFormat) {
      sheetWithValidations.dataValidations.add(validationRange, {
        type: 'date',
        operator: 'greaterThanOrEqual',
        allowBlank: !col.required,
        formulae: [new Date(Date.UTC(2000, 0, 1))],
        showErrorMessage: true,
        errorTitle: 'Invalid Date',
        error: 'Enter a valid date in YYYY-MM-DD format.',
      });
    }
  });

  await dataSheet.protect('', {
    selectLockedCells: true,
    selectUnlockedCells: true,
    formatColumns: true,
    insertRows: true,
  });

  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer);
}

export async function buildErrorReportWorkbook<
  TSchema extends z.ZodType<Record<string, unknown>>,
  TFilterSchema extends z.ZodTypeAny,
>(
  definition: DataExchangeModuleDefinition<TSchema, TFilterSchema>,
  includePricing: boolean,
  rows: Array<{ rowNumber: number; rawValues: Record<string, string | null> }>,
  errors: ValidationErrorEntry[],
): Promise<Buffer> {
  const columns = getVisibleColumns(definition, includePricing);
  const workbook = new ExcelJS.Workbook();
  workbook.creator = activeCompanyProfile.defaults.defaultErpName;
  workbook.created = new Date();

  const sheet = workbook.addWorksheet(`${definition.sheetName} Errors`, {
    views: [{ state: 'frozen', ySplit: 1 }],
  });

  sheet.columns = [
    { header: 'Row Number', key: '__rowNumber', width: 14 },
    { header: 'Validation Errors', key: '__errors', width: 52 },
    ...columns.map((col) => ({
      header: col.required ? `${col.header} *` : col.header,
      key: col.field,
      width: col.width,
    })),
  ];

  const headerRow = sheet.getRow(1);
  headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  headerRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF991B1B' } };
  headerRow.height = 24;

  const errorsByRow = new Map<number, ValidationErrorEntry[]>();
  for (const err of errors) {
    const existing = errorsByRow.get(err.rowNumber) ?? [];
    existing.push(err);
    errorsByRow.set(err.rowNumber, existing);
  }

  for (const row of rows) {
    const rowErrors = errorsByRow.get(row.rowNumber) ?? [];
    const errorText = rowErrors
      .map((err) => `[${err.column || err.field}] ${err.message}`)
      .join(' | ');
    const record: Record<string, string | number | null> = {
      __rowNumber: row.rowNumber,
      __errors: neutralizeSpreadsheetCell(errorText || 'Valid'),
    };
    for (const col of columns) {
      const raw = row.rawValues[col.field] ?? '';
      record[col.field] = raw ? neutralizeSpreadsheetCell(raw) : '';
    }
    const added = sheet.addRow(record);
    if (rowErrors.length > 0) {
      added.getCell(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } };
      added.getCell(2).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } };
      added.getCell(2).font = { color: { argb: 'FF991B1B' } };
    }
  }

  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer);
}

/**
 * Streams an .xlsx export directly to the Express response using ExcelJS's streaming WorkbookWriter.
 * Security note: String values are passed through `neutralizeSpreadsheetCell` so any leading
 * `=`, `+`, `-`, `@`, tab, or CR triggers are prefixed with `'` per rules.md Section 7.
 */
export async function streamExportWorkbook<
  TSchema extends z.ZodType<Record<string, unknown>>,
  TFilterSchema extends z.ZodTypeAny,
>(
  response: Response,
  definition: DataExchangeModuleDefinition<TSchema, TFilterSchema>,
  includePricing: boolean,
  rows: Array<Record<string, string | number | null>>,
): Promise<void> {
  const columns = getVisibleColumns(definition, includePricing);
  const stamp = getBusinessDayString(new Date());
  const fileName = `${definition.fileNamePrefix}-export-${stamp}.xlsx`;

  response.status(200);
  response.setHeader('Content-Type', XLSX_MIME_TYPE);
  response.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);

  const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({
    stream: response,
    useStyles: true,
    useSharedStrings: true,
  });

  const computedWidths = columns.map((col) => {
    let maxLen = col.header.length + 4;
    for (const row of rows) {
      const raw = row[col.field];
      if (raw !== null && raw !== undefined) {
        maxLen = Math.max(maxLen, String(raw).length + 3);
      }
    }
    return Math.min(54, Math.max(col.width, maxLen));
  });

  const worksheet = workbook.addWorksheet(definition.sheetName, {
    views: [{ state: 'frozen', ySplit: 1 }],
  });

  worksheet.columns = columns.map((col, idx) => ({
    header: col.header,
    key: col.field,
    width: computedWidths[idx] ?? col.width,
    style: col.textFormat
      ? { numFmt: '@' }
      : col.dateFormat
        ? { numFmt: 'yyyy-mm-dd' }
        : undefined,
  }));

  const headerRow = worksheet.getRow(1);
  headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  headerRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
  headerRow.height = 22;
  headerRow.commit();

  for (const rowData of rows) {
    const rowValues = columns.map((col) => {
      const value = rowData[col.field];
      if (value === null || value === undefined || value === '') return '';
      if (col.exportType === 'number' && typeof value === 'number') {
        return Number.isFinite(value) ? value : String(value);
      }
      if (col.exportType === 'number' && typeof value === 'string' && /^-?\d+(?:\.\d+)?$/.test(value)) {
        const parsed = Number(value);
        if (Number.isSafeInteger(parsed) || (value.length <= 15 && Number.isFinite(parsed))) {
          return parsed;
        }
      }
      return neutralizeSpreadsheetCell(String(value));
    });
    const addedRow = worksheet.addRow(rowValues);
    columns.forEach((col, idx) => {
      const cell = addedRow.getCell(idx + 1);
      if (col.textFormat) cell.numFmt = '@';
      else if (col.dateFormat) cell.numFmt = 'yyyy-mm-dd';
    });
    addedRow.commit();
  }

  await workbook.commit();
}
