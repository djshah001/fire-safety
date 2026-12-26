import ExcelJS from 'exceljs';
import { Decimal } from 'decimal.js';
import {
  buildBoqPresentation,
  DEFAULT_DOCUMENT_LABELS,
  DEFAULT_DOCUMENT_TITLES,
  deriveBrandPalette,
  describeQuotationLine,
  quotationTerms,
  resolveCompanyQuotationSettings,
  type SharedDocumentData,
  type SharedDocumentLine,
} from '@fire-safety/shared/pdf-templates';
import { activeCompanyProfile } from '../../config/profiles/index.js';
import { AppError } from '../../core/errors/appError.js';
import { neutralizeSpreadsheetCell } from '../data-exchange/utils/excel-builder.js';

export type CustomerExcelMode = 'quotation' | 'boq';

const INDIAN_MONEY_FORMAT = '#,##,##0.00';

const THIN_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
};

function toArgb(hex: string): string {
  return `FF${hex.replace('#', '').toUpperCase()}`;
}

function numeric(value: string): number {
  const decimal = new Decimal(value);
  const significant = decimal
    .toString()
    .replace(/[-.]/g, '')
    .replace(/^0+/, '')
    .replace(/0+$/, '').length;
  const num = Number(value);
  if (!Number.isFinite(num) || significant > 15 || !new Decimal(num.toString()).eq(decimal)) {
    throw new AppError(
      'EXCEL_PRECISION_LIMIT',
      'A value exceeds Excel numeric precision. Use the PDF export for exact values.',
      422,
    );
  }
  return num;
}

function colLetter(colNumber: number): string {
  let n = colNumber;
  let result = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    result = String.fromCharCode(65 + rem) + result;
    n = Math.floor((n - 1) / 26);
  }
  return result;
}

function calcRowHeight(text: string, charsPerLine: number, minHeight = 18): number {
  const lines = text.split('\n').reduce((acc, part) => {
    return acc + Math.max(1, Math.ceil(Math.max(1, part.length) / charsPerLine));
  }, 0);
  return Math.max(minHeight, lines * 12 + 6);
}

function safeText(value: string | null | undefined): string {
  return neutralizeSpreadsheetCell(value ?? '');
}

function formatLineDescription(
  line: SharedDocumentLine,
  options?: { sharedScope?: boolean; commonFields?: string[]; explicitDescription?: string },
): string {
  if (options?.explicitDescription) {
    return safeText(options.explicitDescription);
  }
  const parsed = describeQuotationLine(line);
  const bodyLines: string[] = [];
  if (!options?.sharedScope) {
    bodyLines.push(line.itemName);
    if (parsed.scope) bodyLines.push(parsed.scope);
  }
  const extraFields = parsed.fields.filter(
    (field) => !options?.commonFields?.includes(field),
  );
  for (const field of extraFields) {
    bodyLines.push(field);
  }
  return safeText(bodyLines.filter(Boolean).join('\n') || line.itemName);
}

export async function renderCustomerBoqOrQuotationExcel(input: {
  mode: CustomerExcelMode;
  doc: SharedDocumentData;
}): Promise<Buffer> {
  const { mode, doc } = input;
  const isQuotation = mode === 'quotation';

  const resolvedSettings = resolveCompanyQuotationSettings(
    {
      pdfColumns: doc.pdfColumns,
      titles: doc.titles,
      labels: doc.labels,
      sectionBandColor: doc.sectionBandColor,
    },
    {},
  );
  const columns = resolvedSettings.pdfColumns;
  const titles = resolvedSettings.titles ?? { ...DEFAULT_DOCUMENT_TITLES };
  const labels = resolvedSettings.labels ?? { ...DEFAULT_DOCUMENT_LABELS };
  const palette = deriveBrandPalette(
    doc.sectionBandColor ?? resolvedSettings.sectionBandColor,
    {
      subSectionBandColor: doc.subSectionBandColor ?? resolvedSettings.subSectionBandColor,
      totalRowColor: doc.totalRowColor ?? resolvedSettings.totalRowColor,
    },
  );
  const presentation = buildBoqPresentation(doc.lines, {
    sectionOrder: doc.sectionOrder,
  });

  const senderName =
    doc.details?.senderName ||
    doc.defaultCompanyName ||
    activeCompanyProfile.defaults.defaultTradeName;
  const workbook = new ExcelJS.Workbook();
  workbook.creator = senderName;
  workbook.calcProperties.fullCalcOnLoad = true;

  // Create Tab 1 (SUMMARY) first and Tab 2 (BOQ) second so Sheet 1 links cleanly to Sheet 2 cells.
  const summarySheet = workbook.addWorksheet('SUMMARY', {
    pageSetup: {
      orientation: 'portrait',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      paperSize: 9,
    },
    views: [{ showGridLines: true }],
  });

  const boqSheet = workbook.addWorksheet('BOQ', {
    pageSetup: {
      orientation: 'portrait',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      paperSize: 9,
    },
    views: [{ state: 'frozen', ySplit: 6, showGridLines: true }],
  });

  // --- Sheet 2: BOQ ---
  const showMake = columns.showMakeModel;
  const headers: string[] = ['Sr. No.', 'Description'];
  const widths: number[] = [9, 54];
  if (showMake) {
    headers.push('Make / Model');
    widths.push(18);
  }
  headers.push('Unit', 'Qty');
  widths.push(9, 11);

  const qtyCol = headers.length;
  const qtyColLetter = colLetter(qtyCol);
  let rateCol = 0;
  let rateColLetter = '';
  let amountCol = 0;
  let amountColLetter = '';

  if (isQuotation) {
    headers.push(labels.rateColumnLabel, labels.amountColumnLabel);
    widths.push(15, 18);
    rateCol = headers.length - 1;
    rateColLetter = colLetter(rateCol);
    amountCol = headers.length;
    amountColLetter = colLetter(amountCol);
  }

  const totalCols = headers.length;
  const lastColLetter = colLetter(totalCols);
  boqSheet.columns = widths.map((width) => ({ width }));

  const detailTitle =
    doc.documentTitle ??
    (isQuotation
      ? titles.detailPageTitle
      : titles.detailPageTitle === DEFAULT_DOCUMENT_TITLES.detailPageTitle
        ? 'BILL OF QUANTITIES'
        : titles.detailPageTitle);

  boqSheet.mergeCells(`A1:${lastColLetter}1`);
  boqSheet.getCell('A1').value = safeText(senderName);
  boqSheet.getCell('A1').font = { name: 'Arial', size: 12, bold: true, color: { argb: toArgb(palette.bandBg) } };
  boqSheet.getRow(1).height = 22;

  boqSheet.mergeCells(`A2:${lastColLetter}2`);
  boqSheet.getCell('A2').value = safeText(`${detailTitle} — ${titles.detailSectionHeading}`);
  boqSheet.getCell('A2').font = { name: 'Arial', size: 10, bold: true };
  boqSheet.getRow(2).height = 18;

  const formattedDate = doc.details?.documentDate
    ? doc.details.documentDate.split('-').reverse().join('.')
    : '';
  boqSheet.mergeCells(`A3:B3`);
  boqSheet.getCell('A3').value = safeText(`Customer: ${doc.customerName}`);
  boqSheet.mergeCells(`C3:${lastColLetter}3`);
  boqSheet.getCell('C3').value = safeText(
    `Ref: ${doc.quotationNumber} / R${doc.revisionNumber}${formattedDate ? ` · Date: ${formattedDate}` : ''}`,
  );
  boqSheet.getRow(3).font = { name: 'Arial', size: 9, bold: true };
  boqSheet.getRow(3).height = 18;

  boqSheet.mergeCells(`A4:${lastColLetter}4`);
  boqSheet.getCell('A4').value = safeText(`Project / Title: ${doc.title}`);
  boqSheet.getRow(4).font = { name: 'Arial', size: 9 };
  boqSheet.getRow(4).height = 18;

  const boqStatusNote = doc.preview
    ? 'PREVIEW — NOT ISSUED'
    : !isQuotation
      ? 'TECHNICAL BOQ — COMMERCIAL PRICING EXCLUDED'
      : '';
  boqSheet.mergeCells(`A5:${lastColLetter}5`);
  boqSheet.getCell('A5').value = boqStatusNote;
  boqSheet.getCell('A5').font = { name: 'Arial', size: 8, bold: true, color: { argb: 'FF963B14' } };
  boqSheet.getRow(5).height = 15;

  const boqTableHeaderRow = 6;
  boqSheet.getRow(boqTableHeaderRow).values = headers;
  boqSheet.getRow(boqTableHeaderRow).height = 24;
  for (let c = 1; c <= totalCols; c += 1) {
    const cell = boqSheet.getCell(boqTableHeaderRow, c);
    cell.font = {
      name: 'Arial',
      size: 9,
      bold: true,
      color: { argb: toArgb(palette.tableHeaderText) },
    };
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: toArgb(palette.tableHeaderBg) },
    };
    cell.alignment = {
      vertical: 'middle',
      horizontal: c === 2 ? 'left' : 'center',
      wrapText: true,
    };
    cell.border = THIN_BORDER;
  }

  let rowNumber = 7;
  const sectionRefs: Array<{
    sectionLetter: string;
    sectionName: string;
    lineItemsCount: number;
    sectionTotal: string;
    subtotalCellRef: string | null;
  }> = [];

  const styleDataRow = (r: number, height: number) => {
    boqSheet.getRow(r).height = height;
    for (let c = 1; c <= totalCols; c += 1) {
      const cell = boqSheet.getCell(r, c);
      cell.font = { name: 'Arial', size: 8.5 };
      cell.border = THIN_BORDER;
      cell.alignment = {
        vertical: 'middle',
        horizontal: c === 2 ? 'left' : 'center',
        wrapText: true,
      };
      if (c === qtyCol) {
        cell.numFmt = '#,##0.###';
      }
      if (isQuotation && (c === rateCol || c === amountCol)) {
        cell.numFmt = INDIAN_MONEY_FORMAT;
      }
    }
  };

  for (const sec of presentation.sections) {
    // Section Header Band
    boqSheet.getRow(rowNumber).height = 22;
    boqSheet.getCell(rowNumber, 1).value = sec.sectionLetter;
    if (totalCols > 2) {
      boqSheet.mergeCells(rowNumber, 2, rowNumber, totalCols);
    }
    boqSheet.getCell(rowNumber, 2).value = safeText(sec.sectionName.toUpperCase());
    for (let c = 1; c <= totalCols; c += 1) {
      const cell = boqSheet.getCell(rowNumber, c);
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: toArgb(palette.bandBg) },
      };
      cell.font = {
        name: 'Arial',
        size: 9.5,
        bold: true,
        color: { argb: toArgb(palette.bandText) },
      };
      cell.alignment = {
        vertical: 'middle',
        horizontal: c === 1 ? 'center' : 'left',
      };
      cell.border = THIN_BORDER;
    }
    rowNumber += 1;

    const sectionDataStartRow = rowNumber;
    let sectionItemCount = 0;

    for (const row of sec.rows) {
      if (row.kind === 'item') {
        sectionItemCount += 1;
        const line = row.line;
        const desc = formatLineDescription(line);
        const make = safeText((line.brandName ?? 'Unbranded').replaceAll(' · ', '\n'));
        styleDataRow(rowNumber, Math.max(calcRowHeight(desc, 52), calcRowHeight(make, 18)));
        boqSheet.getCell(rowNumber, 1).value = row.srNo;
        boqSheet.getCell(rowNumber, 2).value = desc;
        if (showMake) {
          boqSheet.getCell(rowNumber, 3).value = make;
        }
        const unitCol = showMake ? 4 : 3;
        boqSheet.getCell(rowNumber, unitCol).value = safeText(line.unitSymbol);
        boqSheet.getCell(rowNumber, qtyCol).value = line.isRateOnly ? 'Rate Only' : numeric(line.quantity);

        if (isQuotation) {
          const disc = new Decimal(line.discountAmount || '0');
          boqSheet.getCell(rowNumber, rateCol).value = numeric(line.quotedUnitRate);
          boqSheet.getCell(rowNumber, amountCol).value = line.isRateOnly
            ? 'Rate Only'
            : {
                formula: disc.isZero()
                  ? `${qtyColLetter}${rowNumber}*${rateColLetter}${rowNumber}`
                  : `ROUND(${qtyColLetter}${rowNumber}*${rateColLetter}${rowNumber},2)-${disc.toFixed(2)}`,
                result: numeric(line.lineTotal),
              };
          boqSheet.getCell(rowNumber, amountCol).font = { name: 'Arial', size: 8.5, bold: true };
        }
        rowNumber += 1;
      } else {
        // Variant Group Header Row
        const headerDesc = safeText(
          [row.familyName, row.headerDescription, ...row.commonFields].filter(Boolean).join('\n'),
        );
        styleDataRow(rowNumber, calcRowHeight(headerDesc, 52, 22));
        boqSheet.getCell(rowNumber, 1).value = row.srNo;
        boqSheet.getCell(rowNumber, 2).value = headerDesc;
        for (let c = 1; c <= totalCols; c += 1) {
          const cell = boqSheet.getCell(rowNumber, c);
          cell.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: toArgb(palette.subBandBg) },
          };
          if (c === 1 || c === 2) {
            cell.font = { name: 'Arial', size: 8.5, bold: true };
          }
        }
        rowNumber += 1;

        for (const sub of row.subRows) {
          sectionItemCount += 1;
          const line = sub.line;
          const rawSubDesc = formatLineDescription(line, {
            sharedScope: true,
            commonFields: row.commonFields,
            explicitDescription: sub.description,
          });
          const desc = safeText(`  ${rawSubDesc}`);
          const make = safeText(sub.makeDisplay.replaceAll(' · ', '\n'));
          styleDataRow(rowNumber, Math.max(calcRowHeight(desc, 52), calcRowHeight(make, 18)));
          boqSheet.getCell(rowNumber, 1).value = sub.subLabel;
          boqSheet.getCell(rowNumber, 2).value = desc;
          if (showMake && sub.renderMakeCell) {
            boqSheet.getCell(rowNumber, 3).value = make;
          }
          const unitCol = showMake ? 4 : 3;
          boqSheet.getCell(rowNumber, unitCol).value = safeText(line.unitSymbol);
          boqSheet.getCell(rowNumber, qtyCol).value = line.isRateOnly ? 'Rate Only' : numeric(line.quantity);

          if (isQuotation) {
            const disc = new Decimal(line.discountAmount || '0');
            boqSheet.getCell(rowNumber, rateCol).value = numeric(line.quotedUnitRate);
            boqSheet.getCell(rowNumber, amountCol).value = line.isRateOnly
              ? 'Rate Only'
              : {
                  formula: disc.isZero()
                    ? `${qtyColLetter}${rowNumber}*${rateColLetter}${rowNumber}`
                    : `ROUND(${qtyColLetter}${rowNumber}*${rateColLetter}${rowNumber},2)-${disc.toFixed(2)}`,
                  result: numeric(line.lineTotal),
                };
            boqSheet.getCell(rowNumber, amountCol).font = { name: 'Arial', size: 8.5, bold: true };
          }
          if (showMake && sub.renderMakeCell && sub.makeRowSpan > 1) {
            boqSheet.mergeCells(rowNumber, 3, rowNumber + sub.makeRowSpan - 1, 3);
          }
          rowNumber += 1;
        }
      }
    }

    if (isQuotation) {
      const sectionDataEndRow = Math.max(sectionDataStartRow, rowNumber - 1);
      boqSheet.getRow(rowNumber).height = 22;
      boqSheet.mergeCells(rowNumber, 1, rowNumber, totalCols - 1);
      boqSheet.getCell(rowNumber, 1).value = safeText(
        `${labels.subtotalRowLabel} - ${sec.sectionLetter} (${sec.sectionName})`,
      );
      const subtotalCellRef = `${amountColLetter}${rowNumber}`;
      boqSheet.getCell(rowNumber, amountCol).value = {
        formula: `SUM(${amountColLetter}${sectionDataStartRow}:${amountColLetter}${sectionDataEndRow})`,
        result: numeric(sec.sectionTotal),
      };
      for (let c = 1; c <= totalCols; c += 1) {
        const cell = boqSheet.getCell(rowNumber, c);
        cell.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: toArgb(palette.totalRowBg) },
        };
        cell.font = { name: 'Arial', size: 9, bold: true };
        cell.border = THIN_BORDER;
        cell.alignment = {
          vertical: 'middle',
          horizontal: c === amountCol ? 'center' : 'right',
        };
        if (c === amountCol) {
          cell.numFmt = INDIAN_MONEY_FORMAT;
        }
      }
      sectionRefs.push({
        sectionLetter: sec.sectionLetter,
        sectionName: sec.sectionName,
        lineItemsCount: sectionItemCount,
        sectionTotal: sec.sectionTotal,
        subtotalCellRef,
      });
      rowNumber += 1;
    } else {
      sectionRefs.push({
        sectionLetter: sec.sectionLetter,
        sectionName: sec.sectionName,
        lineItemsCount: sectionItemCount,
        sectionTotal: '0.00',
        subtotalCellRef: null,
      });
    }
  }

  boqSheet.pageSetup.printTitlesRow = `${boqTableHeaderRow}:${boqTableHeaderRow}`;
  boqSheet.pageSetup.printArea = `A1:${lastColLetter}${Math.max(boqTableHeaderRow, rowNumber - 1)}`;

  // --- Sheet 1: SUMMARY ---
  summarySheet.columns = [{ width: 12 }, { width: 58 }, { width: 22 }];

  summarySheet.mergeCells('A1:C1');
  summarySheet.getCell('A1').value = safeText(senderName);
  summarySheet.getCell('A1').font = { name: 'Arial', size: 13, bold: true, color: { argb: toArgb(palette.bandBg) } };
  summarySheet.getRow(1).height = 24;

  summarySheet.mergeCells('A2:C2');
  summarySheet.getCell('A2').value = safeText(titles.summaryPageTitle);
  summarySheet.getCell('A2').font = { name: 'Arial', size: 11, bold: true };
  summarySheet.getRow(2).height = 20;

  summarySheet.mergeCells('A3:B3');
  summarySheet.getCell('A3').value = safeText(`Customer: ${doc.customerName}`);
  summarySheet.getCell('C3').value = safeText(
    `Ref: ${doc.quotationNumber} / R${doc.revisionNumber}${formattedDate ? ` · ${formattedDate}` : ''}`,
  );
  summarySheet.getRow(3).font = { name: 'Arial', size: 9, bold: true };
  summarySheet.getRow(3).height = 18;

  summarySheet.mergeCells('A4:C4');
  summarySheet.getCell('A4').value = safeText(`Subject: ${doc.title}`);
  summarySheet.getRow(4).font = { name: 'Arial', size: 9 };
  summarySheet.getRow(4).height = 18;

  summarySheet.mergeCells('A6:C6');
  summarySheet.getCell('A6').value = safeText(titles.summarySectionHeading);
  summarySheet.getCell('A6').font = {
    name: 'Arial',
    size: 10,
    bold: true,
    color: { argb: toArgb(palette.bandText) },
  };
  summarySheet.getCell('A6').fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: toArgb(palette.bandBg) },
  };
  summarySheet.getCell('A6').alignment = { vertical: 'middle', horizontal: 'left' };
  summarySheet.getRow(6).height = 22;

  const summaryHeaderRow = 7;
  summarySheet.getRow(summaryHeaderRow).values = [
    'SR. NO.',
    'DESCRIPTION OF WORKS',
    isQuotation ? `${labels.amountColumnLabel} (${doc.currency})` : 'LINE ITEMS',
  ];
  summarySheet.getRow(summaryHeaderRow).height = 22;
  for (let c = 1; c <= 3; c += 1) {
    const cell = summarySheet.getCell(summaryHeaderRow, c);
    cell.font = {
      name: 'Arial',
      size: 9,
      bold: true,
      color: { argb: toArgb(palette.tableHeaderText) },
    };
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: toArgb(palette.tableHeaderBg) },
    };
    cell.alignment = { vertical: 'middle', horizontal: c === 2 ? 'left' : 'center' };
    cell.border = THIN_BORDER;
  }

  let sRow = 8;
  const summaryFirstDataRow = sRow;
  for (const ref of sectionRefs) {
    summarySheet.getRow(sRow).height = 20;
    summarySheet.getCell(sRow, 1).value = `${ref.sectionLetter}.`;
    summarySheet.getCell(sRow, 2).value = safeText(ref.sectionName);
    if (isQuotation && ref.subtotalCellRef) {
      summarySheet.getCell(sRow, 3).value = {
        formula: `BOQ!${ref.subtotalCellRef}`,
        result: numeric(ref.sectionTotal),
      };
      summarySheet.getCell(sRow, 3).numFmt = INDIAN_MONEY_FORMAT;
    } else {
      summarySheet.getCell(sRow, 3).value = ref.lineItemsCount;
      summarySheet.getCell(sRow, 3).numFmt = '#,##0';
    }
    for (let c = 1; c <= 3; c += 1) {
      const cell = summarySheet.getCell(sRow, c);
      cell.font = { name: 'Arial', size: 9 };
      cell.border = THIN_BORDER;
      cell.alignment = {
        vertical: 'middle',
        horizontal: c === 2 ? 'left' : 'center',
      };
    }
    sRow += 1;
  }
  const summaryLastDataRow = Math.max(summaryFirstDataRow, sRow - 1);

  summarySheet.getRow(sRow).height = 22;
  summarySheet.getCell(sRow, 1).value = '';
  summarySheet.getCell(sRow, 2).value = isQuotation
    ? `TOTAL OF WORKS (${doc.currency})`
    : 'TOTAL LINE ITEMS';
  if (isQuotation) {
    summarySheet.getCell(sRow, 3).value =
      sectionRefs.length > 0
        ? {
            formula: `SUM(C${summaryFirstDataRow}:C${summaryLastDataRow})`,
            result: numeric(presentation.sectionsTotal),
          }
        : 0;
    summarySheet.getCell(sRow, 3).numFmt = INDIAN_MONEY_FORMAT;
  } else {
    summarySheet.getCell(sRow, 3).value =
      sectionRefs.length > 0
        ? {
            formula: `SUM(C${summaryFirstDataRow}:C${summaryLastDataRow})`,
            result: presentation.totalCustomerLines,
          }
        : 0;
    summarySheet.getCell(sRow, 3).numFmt = '#,##0';
  }
  for (let c = 1; c <= 3; c += 1) {
    const cell = summarySheet.getCell(sRow, c);
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: toArgb(palette.totalRowBg) },
    };
    cell.font = { name: 'Arial', size: 9.5, bold: true };
    cell.border = THIN_BORDER;
    cell.alignment = { vertical: 'middle', horizontal: c === 2 ? 'left' : 'center' };
  }
  const totalWorksRow = sRow;
  sRow += 1;

  if (isQuotation) {
    const addDisc = new Decimal(doc.additionalDiscount || '0');
    const taxAmt = new Decimal(doc.taxAmount || '0');
    const roundingAmt = new Decimal(doc.roundingAdjustment || '0');
    if (!addDisc.isZero() || !taxAmt.isZero() || !roundingAmt.isZero()) {
      const adjustments: Array<[string, string]> = [];
      if (!addDisc.isZero()) adjustments.push(['Less: Additional Discount', addDisc.negated().toFixed(2)]);
      if (!taxAmt.isZero()) adjustments.push([doc.taxLabel ?? 'Tax / GST', taxAmt.toFixed(2)]);
      if (!roundingAmt.isZero()) adjustments.push(['Rounding Adjustment', roundingAmt.toFixed(2)]);
      const adjStart = sRow;
      for (const [label, val] of adjustments) {
        summarySheet.getRow(sRow).height = 19;
        summarySheet.getCell(sRow, 2).value = safeText(label);
        summarySheet.getCell(sRow, 3).value = numeric(val);
        summarySheet.getCell(sRow, 3).numFmt = INDIAN_MONEY_FORMAT;
        for (let c = 1; c <= 3; c += 1) {
          const cell = summarySheet.getCell(sRow, c);
          cell.font = { name: 'Arial', size: 8.5 };
          cell.border = THIN_BORDER;
          cell.alignment = { vertical: 'middle', horizontal: c === 2 ? 'left' : 'center' };
        }
        sRow += 1;
      }
      const adjEnd = sRow - 1;
      summarySheet.getRow(sRow).height = 23;
      summarySheet.getCell(sRow, 2).value = `GRAND TOTAL (${doc.currency})`;
      summarySheet.getCell(sRow, 3).value = {
        formula: `SUM(C${totalWorksRow},C${adjStart}:C${adjEnd})`,
        result: numeric(doc.grandTotal),
      };
      summarySheet.getCell(sRow, 3).numFmt = INDIAN_MONEY_FORMAT;
      for (let c = 1; c <= 3; c += 1) {
        const cell = summarySheet.getCell(sRow, c);
        cell.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: toArgb(palette.totalRowBg) },
        };
        cell.font = { name: 'Arial', size: 10, bold: true };
        cell.border = THIN_BORDER;
        cell.alignment = { vertical: 'middle', horizontal: c === 2 ? 'left' : 'center' };
      }
      sRow += 1;
    }

    sRow += 1;
    summarySheet.mergeCells(`A${sRow}:C${sRow}`);
    summarySheet.getCell(`A${sRow}`).value = safeText(
      doc.gstNote?.trim() ||
        (doc.taxLabel && !taxAmt.isZero()
          ? `Note: ${doc.taxLabel} included as shown above.`
          : 'Note: GST shall be paid extra @ 18%.'),
    );
    summarySheet.getCell(`A${sRow}`).font = { name: 'Arial', size: 8.5, bold: true };
    summarySheet.getRow(sRow).height = 18;
    sRow += 2;

    const { terms, inlinePayment } = quotationTerms(doc.exclusions, doc.paymentTerms);
    const termSections: Array<[string, string]> = [
      ['Terms and Conditions', terms],
      ['Delivery Terms', doc.deliveryTerms],
      ...(!inlinePayment ? ([['Payment Terms', doc.paymentTerms]] as Array<[string, string]>) : []),
    ];
    for (const [heading, text] of termSections) {
      if (!text.trim()) continue;
      summarySheet.mergeCells(`A${sRow}:C${sRow}`);
      summarySheet.getCell(`A${sRow}`).value = heading;
      summarySheet.getCell(`A${sRow}`).font = { name: 'Arial', size: 9, bold: true };
      summarySheet.getRow(sRow).height = 18;
      sRow += 1;
      for (const paragraph of text.split(/\r?\n/).filter(Boolean)) {
        summarySheet.mergeCells(`A${sRow}:C${sRow}`);
        summarySheet.getCell(`A${sRow}`).value = safeText(paragraph);
        summarySheet.getCell(`A${sRow}`).font = { name: 'Arial', size: 8.5 };
        summarySheet.getCell(`A${sRow}`).alignment = { vertical: 'middle', wrapText: true };
        summarySheet.getRow(sRow).height = calcRowHeight(paragraph, 82, 16);
        sRow += 1;
      }
    }
  } else {
    sRow += 1;
    summarySheet.mergeCells(`A${sRow}:C${sRow}`);
    summarySheet.getCell(`A${sRow}`).value =
      'Technical Bill of Quantities — Commercial pricing omitted.';
    summarySheet.getCell(`A${sRow}`).font = { name: 'Arial', size: 8.5, italic: true };
    summarySheet.getRow(sRow).height = 18;
  }

  summarySheet.pageSetup.printArea = `A1:C${Math.max(summaryHeaderRow, sRow - 1)}`;

  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer);
}

export async function renderTechnicalBoqExcel(input: {
  title: string;
  subtitle?: string;
  sectionOrder?: string[] | null;
  lines: Array<{
    id: string;
    parentLineId: string | null;
    lineVisibility: 'customer' | 'internal_bundled';
    section: string;
    itemCode: string;
    itemName: string;
    specification: string | null;
    quantity: string;
    unitSymbol: string;
    notes: string | null;
  }>;
}): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Fire Safety ERP';
  const sheet = workbook.addWorksheet('Technical BOQ', {
    views: [{ state: 'frozen', ySplit: 4 }],
  });

  sheet.addRow([safeText(input.title)]);
  sheet.getRow(1).font = { name: 'Arial', size: 12, bold: true };
  sheet.addRow([safeText(input.subtitle ?? 'Technical Bill of Quantities (All Scope & Bundled Items · Commercial Pricing Omitted)')]);
  sheet.getRow(2).font = { name: 'Arial', size: 9, italic: true };
  sheet.addRow([]);

  const headerRow = sheet.addRow([
    'Sr. No.',
    'Section',
    'Visibility',
    'Item Code',
    'Item Name',
    'Specification / Variant',
    'Quantity',
    'UoM',
    'Notes',
  ]);
  headerRow.font = { name: 'Arial', size: 9.5, bold: true };
  headerRow.eachCell((cell) => {
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FFE2E8F0' },
    };
    cell.border = THIN_BORDER;
  });

  const sections: string[] = [];
  const seenSections = new Set<string>();
  const addSectionKey = (raw: string | undefined) => {
    const trimmed = raw?.trim() || 'General';
    const norm = trimmed.toLowerCase();
    if (!seenSections.has(norm)) {
      seenSections.add(norm);
      sections.push(trimmed);
    }
  };
  for (const sec of input.sectionOrder ?? []) addSectionKey(sec);
  for (const line of input.lines) addSectionKey(line.section);

  let parentSeq = 0;
  for (const secName of sections) {
    const normSec = secName.toLowerCase();
    const secLines = input.lines.filter(
      (l) => (l.section?.trim() || 'General').toLowerCase() === normSec,
    );
    if (secLines.length === 0) continue;

    const secRow = sheet.addRow([safeText(secName)]);
    sheet.mergeCells(`A${secRow.number}:I${secRow.number}`);
    secRow.font = { name: 'Arial', size: 10, bold: true };
    secRow.eachCell((cell) => {
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FFF1F5F9' },
      };
      cell.border = THIN_BORDER;
    });

    const parentNoMap = new Map<string, number>();
    const childSeqMap = new Map<string, number>();
    for (const line of secLines) {
      if (line.lineVisibility !== 'internal_bundled') {
        parentSeq += 1;
        parentNoMap.set(line.id, parentSeq);
      }
    }

    for (const line of secLines) {
      let srNo = '';
      if (line.lineVisibility !== 'internal_bundled') {
        srNo = String(parentNoMap.get(line.id) ?? '');
      } else {
        const pId = line.parentLineId ?? '';
        const childCount = (childSeqMap.get(pId) ?? 0) + 1;
        childSeqMap.set(pId, childCount);
        srNo = `${parentNoMap.get(pId) ?? '?'}.${childCount}`;
      }
      const dataRow = sheet.addRow([
        srNo,
        safeText(line.section),
        line.lineVisibility === 'internal_bundled' ? 'Bundled Accessory' : 'Customer Scope',
        safeText(line.itemCode),
        safeText(line.itemName),
        safeText(line.specification),
        Number(line.quantity),
        safeText(line.unitSymbol),
        safeText(line.notes),
      ]);
      dataRow.getCell(7).numFmt = '#,##0.####';
      dataRow.eachCell((cell) => {
        cell.font = { name: 'Arial', size: 9 };
        cell.border = THIN_BORDER;
      });
    }
  }

  sheet.columns.forEach((col, idx) => {
    if (idx === 0) col.width = 10;
    else if (idx === 1) col.width = 22;
    else if (idx === 2) col.width = 18;
    else if (idx === 3) col.width = 18;
    else if (idx === 4) col.width = 34;
    else if (idx === 5) col.width = 40;
    else if (idx === 6 || idx === 7) col.width = 12;
    else col.width = 28;
  });

  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer);
}
