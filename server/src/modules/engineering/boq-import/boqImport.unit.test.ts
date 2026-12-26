import { inflateRawSync } from 'node:zlib';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  boqImportCommitSchema,
  boqImportRemapSchema,
  resolveDraftItemSchema,
} from '../boqImport.schemas.js';
import {
  evaluateBoqImportRows,
  isForbiddenUnitAliasToken,
  resolveUnitToken,
  type MatchingCompanyUnit,
  type MatchingMasterItem,
  type MatchingUnitAlias,
} from './matching.engine.js';
import {
  detectHeaderAndColumnMapping,
  extractBoqRowsFromGrid,
  parseBoqWorkbookInWorker,
  parseWorkbookDirect,
} from './excel-worker.js';
import { serializeWorkerError, WorkerParseError } from './excel-worker.thread.js';
import {
  inspectAndSanitizeWorksheetXml,
  prepareSanitizedWorkbookBuffer,
  prescanBoqWorkbookFile,
} from './zip-prescan.js';

/** Builds a valid STORED (method=0) ZIP buffer from exact entry filenames & buffers for low-level XML security tests. */
function buildRawStoredZip(entries: Array<{ name: string; content: Buffer }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const data = entry.content;

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0, 6);
    localHeader.writeUInt16LE(0, 8); // STORE
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(0, 14);
    localHeader.writeUInt32LE(data.length, 18);
    localHeader.writeUInt32LE(data.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, data);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0, 8);
    centralHeader.writeUInt16LE(0, 10); // STORE
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(0, 16);
    centralHeader.writeUInt32LE(data.length, 20);
    centralHeader.writeUInt32LE(data.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + data.length;
  }

  const centralDirBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDirBuf, eocd]);
}

/** Extracts entries from a real ExcelJS-generated `.xlsx` buffer so tests can mutate sheet XML authentically. */
function unpackZipEntriesForTest(buf: Buffer): Array<{ name: string; content: Buffer }> {
  const minEocd = Math.max(0, buf.length - 65_557);
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= minEocd; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  let cdOffset = buf.readUInt32LE(eocdOffset + 16);
  const out: Array<{ name: string; content: Buffer }> = [];
  for (let i = 0; i < totalEntries; i += 1) {
    const method = buf.readUInt16LE(cdOffset + 10);
    const compSize = buf.readUInt32LE(cdOffset + 20);
    const nameLen = buf.readUInt16LE(cdOffset + 28);
    const extraLen = buf.readUInt16LE(cdOffset + 30);
    const commentLen = buf.readUInt16LE(cdOffset + 32);
    const lhOffset = buf.readUInt32LE(cdOffset + 42);
    const name = buf.subarray(cdOffset + 46, cdOffset + 46 + nameLen).toString('utf8');
    const lhNameLen = buf.readUInt16LE(lhOffset + 26);
    const lhExtraLen = buf.readUInt16LE(lhOffset + 28);
    const payload = buf.subarray(lhOffset + 30 + lhNameLen + lhExtraLen, lhOffset + 30 + lhNameLen + lhExtraLen + compSize);
    out.push({ name, content: method === 8 ? inflateRawSync(payload) : payload });
    cdOffset += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

describe('BOQ Excel Import — ZIP pre-scan security, Worker parser & Matching Engine', () => {
  let tempDir = '';

  beforeAll(async () => {
    tempDir = await mkdtemp(path.join(os.tmpdir(), 'fs-boq-import-test-'));
  });

  afterAll(async () => {
    if (tempDir) await rm(tempDir, { recursive: true, force: true });
  });

  it('rejects .xlsm extensions and archives containing xl/vbaProject.bin before opening ExcelJS', async () => {
    const validMinimalZip = buildRawStoredZip([
      {
        name: '[Content_Types].xml',
        content: Buffer.from('<?xml version="1.0"?><Types></Types>', 'utf8'),
      },
      {
        name: 'xl/worksheets/sheet1.xml',
        content: Buffer.from('<?xml version="1.0"?><worksheet><sheetData/></worksheet>', 'utf8'),
      },
    ]);

    const xlsmPath = path.join(tempDir, 'tender.xlsm');
    await writeFile(xlsmPath, validMinimalZip);
    await expect(prescanBoqWorkbookFile(xlsmPath, 'tender.xlsm')).rejects.toMatchObject({
      statusCode: 422,
    });

    const macroXlsxBuf = buildRawStoredZip([
      {
        name: '[Content_Types].xml',
        content: Buffer.from('<?xml version="1.0"?><Types></Types>', 'utf8'),
      },
      {
        name: 'xl/worksheets/sheet1.xml',
        content: Buffer.from('<?xml version="1.0"?><worksheet><sheetData/></worksheet>', 'utf8'),
      },
      {
        name: 'xl/vbaProject.bin',
        content: Buffer.from('FAKE-VBA-PAYLOAD', 'utf8'),
      },
    ]);
    const macroXlsxPath = path.join(tempDir, 'macro-disguised.xlsx');
    await writeFile(macroXlsxPath, macroXlsxBuf);
    await expect(prescanBoqWorkbookFile(macroXlsxPath, 'macro-disguised.xlsx')).rejects.toMatchObject({
      code: 'UPLOAD_ACTIVE_CONTENT_FORBIDDEN',
      statusCode: 422,
    });
  });

  it('rejects external .rels targets and XXE DOCTYPE declarations', async () => {
    const externalRelZip = buildRawStoredZip([
      { name: '[Content_Types].xml', content: Buffer.from('<Types/>', 'utf8') },
      {
        name: 'xl/_rels/workbook.xml.rels',
        content: Buffer.from(
          '<Relationships><Relationship Id="rId9" Type="http://x" Target="https://evil.test/steal.xlsx" TargetMode="External"/></Relationships>',
          'utf8',
        ),
      },
      {
        name: 'xl/worksheets/sheet1.xml',
        content: Buffer.from('<worksheet><sheetData/></worksheet>', 'utf8'),
      },
    ]);
    const extPath = path.join(tempDir, 'external-link.xlsx');
    await writeFile(extPath, externalRelZip);
    await expect(prescanBoqWorkbookFile(extPath, 'external-link.xlsx')).rejects.toMatchObject({
      code: 'UPLOAD_ACTIVE_CONTENT_FORBIDDEN',
      statusCode: 422,
    });

    const xxeZip = buildRawStoredZip([
      { name: '[Content_Types].xml', content: Buffer.from('<Types/>', 'utf8') },
      {
        name: 'xl/worksheets/sheet1.xml',
        content: Buffer.from('<!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><worksheet/>', 'utf8'),
      },
    ]);
    const xxePath = path.join(tempDir, 'xxe.xlsx');
    await writeFile(xxePath, xxeZip);
    await expect(prescanBoqWorkbookFile(xxePath, 'xxe.xlsx')).rejects.toMatchObject({
      code: 'UPLOAD_ACTIVE_CONTENT_FORBIDDEN',
      statusCode: 422,
    });
  });

  it('sanitizes trailing Microsoft Excel <col min="18" max="16384" style="1"/> formatting tags and parses A1:Q50 cleanly', async () => {
    const sheetXmlCheck = inspectAndSanitizeWorksheetXml(
      '<worksheet><cols><col min="1" max="17" width="12"/><col min="18" max="16384" width="9.140625" style="1"/><col min="201" max="16384" style="2"/></cols><sheetData><row r="1"><c r="Q1" t="inlineStr"><is><t>OK</t></is></c></row></sheetData></worksheet>',
      'sheet1.xml',
    );
    expect(sheetXmlCheck.changed).toBe(true);
    expect(sheetXmlCheck.sanitizedXml).toContain('<col min="18" max="200" width="9.140625" style="1"/>');
    expect(sheetXmlCheck.sanitizedXml).not.toContain('min="201"');

    // Generate an authentic ExcelJS workbook (with styles.xml & A1:Q50 cells), then inject trailing <col min="18" max="16384" .../>
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('QuoteFormat');
    ws.getRow(1).values = ['Sl No', 'Item Code', 'Description', 'Unit', 'Qty'];
    ws.getRow(1).font = { bold: true };
    for (let r = 2; r <= 50; r += 1) {
      ws.getRow(r).values = [r - 1, `SKU-${r}`, `Fire Hydrant Valve Row ${r}`, 'Nos', 10];
    }
    ws.getRow(50).getCell(17).value = 'End Col Q'; // Col Q = 17
    const baseBuf = Buffer.from((await wb.xlsx.writeBuffer()) as ArrayBuffer);

    const unpacked = unpackZipEntriesForTest(baseBuf);
    const mutated = unpacked.map((entry) => {
      if (entry.name !== 'xl/worksheets/sheet1.xml') return entry;
      const xml = entry.content.toString('utf8');
      const injectedCols = '<cols><col min="1" max="17" width="15"/><col min="18" max="16384" width="9.140625" style="1"/></cols>';
      const updatedXml = xml.includes('<cols>')
        ? xml.replace(/<cols>[\s\S]*?<\/cols>/i, injectedCols)
        : xml.replace('<sheetData>', `${injectedCols}<sheetData>`);
      return { name: entry.name, content: Buffer.from(updatedXml, 'utf8') };
    });

    const excelTrailingPath = path.join(tempDir, 'INDUSTRIALquotation format-1.xlsx');
    await writeFile(excelTrailingPath, buildRawStoredZip(mutated));

    const prescan = await prescanBoqWorkbookFile(excelTrailingPath, 'INDUSTRIALquotation format-1.xlsx');
    expect(prescan.worksheetCount).toBe(1);

    const sanitized = await prepareSanitizedWorkbookBuffer(excelTrailingPath);
    expect(sanitized.length).toBeGreaterThan(0);

    const parsed = await parseBoqWorkbookInWorker({ filePath: excelTrailingPath });
    expect(parsed.selectedSheetName).toBe('QuoteFormat');
    const items = parsed.rows.filter((r) => r.rowKind === 'line_item');
    expect(items).toHaveLength(49);
    expect(items[0]?.tenderItemCode).toBe('SKU-2');
    expect(items[48]?.tenderItemCode).toBe('SKU-50');
  }, 30_000);

  it('rejects crafted <col min="1" max="500000"/>, invalid min/max bounds, real cell at GS1 (col 201), and <row r > 5000> before instantiating ExcelJS', async () => {
    const hugeColsZip = buildRawStoredZip([
      { name: '[Content_Types].xml', content: Buffer.from('<Types/>', 'utf8') },
      {
        name: 'xl/worksheets/sheet1.xml',
        content: Buffer.from(
          '<worksheet><cols><col min="1" max="500000" width="10"/></cols><sheetData/></worksheet>',
          'utf8',
        ),
      },
    ]);
    const colsPath = path.join(tempDir, 'cve-cols.xlsx');
    await writeFile(colsPath, hugeColsZip);
    await expect(prescanBoqWorkbookFile(colsPath, 'cve-cols.xlsx')).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      statusCode: 422,
    });

    const invertedColsZip = buildRawStoredZip([
      { name: '[Content_Types].xml', content: Buffer.from('<Types/>', 'utf8') },
      {
        name: 'xl/worksheets/sheet1.xml',
        content: Buffer.from(
          '<worksheet><cols><col min="10" max="5"/></cols><sheetData/></worksheet>',
          'utf8',
        ),
      },
    ]);
    const invPath = path.join(tempDir, 'inverted-cols.xlsx');
    await writeFile(invPath, invertedColsZip);
    await expect(prescanBoqWorkbookFile(invPath, 'inverted-cols.xlsx')).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      statusCode: 422,
    });

    const realCellPastMaxZip = buildRawStoredZip([
      { name: '[Content_Types].xml', content: Buffer.from('<Types/>', 'utf8') },
      {
        name: 'xl/worksheets/sheet1.xml',
        content: Buffer.from(
          '<worksheet><sheetData><row r="1"><c r="GS1"><v>201</v></c></row></sheetData></worksheet>',
          'utf8',
        ),
      },
    ]);
    const gs1Path = path.join(tempDir, 'cell-gs1.xlsx');
    await writeFile(gs1Path, realCellPastMaxZip);
    await expect(prescanBoqWorkbookFile(gs1Path, 'cell-gs1.xlsx')).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      statusCode: 422,
    });

    const hugeRowsZip = buildRawStoredZip([
      { name: '[Content_Types].xml', content: Buffer.from('<Types/>', 'utf8') },
      {
        name: 'xl/worksheets/sheet1.xml',
        content: Buffer.from(
          '<worksheet><sheetData><row r="5001"><c r="A5001"><v>1</v></c></row></sheetData></worksheet>',
          'utf8',
        ),
      },
    ]);
    const rowsPath = path.join(tempDir, 'huge-rows.xlsx');
    await writeFile(rowsPath, hugeRowsZip);
    await expect(prescanBoqWorkbookFile(rowsPath, 'huge-rows.xlsx')).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      statusCode: 422,
    });
  });

  it('extracts dirty tender BOQs with merged headers, hierarchical sections, cached formulas, and R/O rows inside worker_threads', async () => {
    const wb = new ExcelJS.Workbook();
    const sheet = wb.addWorksheet('Fire Tender BOQ');

    sheet.mergeCells('A1:F1');
    sheet.getCell('A1').value = 'PROPOSED COMMERCIAL PROJECT - TENDER FIRE FIGHTING BOQ';
    sheet.getRow(1).font = { bold: true };

    // Stacked/merged header at row 3 & 4
    sheet.getRow(3).values = ['Sr. No.', 'Item Code', 'Item Description', 'Unit', 'Quantity', 'Remarks'];
    sheet.getRow(3).font = { bold: true };

    // Section header (merged across columns)
    sheet.mergeCells('A4:F4');
    sheet.getCell('A4').value = 'PART A - HYDRANT PIPING & PUMPS';
    sheet.getRow(4).font = { bold: true };

    // Sub-section row
    sheet.getRow(5).values = ['1.1', undefined, 'Pump House Equipment', undefined, undefined, undefined];
    sheet.getRow(5).font = { bold: true };

    // Exact code line item with cached formula quantity
    sheet.getRow(6).values = [
      '1.1.1',
      'PMP-ELCX-031',
      'Supply and SITC of Electric Driven Main Pump 2280 LPM 80m head 60 HP',
      'Nos',
      { formula: '1+1', result: 2 },
      'Make Kirloskar',
    ];

    // Fuzzy line item with ambiguous unit MT
    sheet.getRow(7).values = [
      '1.1.2',
      undefined,
      'Supply installation testing commissioning of 150 mm dia GI B Class heavy duty pipe complete with fittings',
      'MT',
      125,
      undefined,
    ];

    // Rate-only item (qty "R/O")
    sheet.getRow(8).values = [
      '1.1.3',
      undefined,
      'Optional MS Structural Support Fabrication for riser brackets',
      'Kg',
      'R/O',
      'Quoted as rate only item',
    ];

    // Summary footer should be ignored cleanly
    sheet.getRow(9).values = [undefined, undefined, 'Total Amount (Rs.)', undefined, undefined, undefined];

    const xlsxPath = path.join(tempDir, 'messy-tender.xlsx');
    await wb.xlsx.writeFile(xlsxPath);

    const prescan = await prescanBoqWorkbookFile(xlsxPath, 'messy-tender.xlsx');
    expect(prescan.worksheetCount).toBe(1);

    const parsed = await parseBoqWorkbookInWorker({ filePath: xlsxPath });
    expect(parsed.selectedSheetName).toBe('Fire Tender BOQ');
    expect(parsed.headerRowIndex).toBe(3);

    const lineItems = parsed.rows.filter((r) => r.rowKind === 'line_item');
    expect(lineItems).toHaveLength(3);

    expect(lineItems[0]).toMatchObject({
      tenderItemCode: 'PMP-ELCX-031',
      quantity: '2.0000',
      isRateOnly: false,
      rawUnit: 'Nos',
      tenderSectionPath: 'PART A - HYDRANT PIPING & PUMPS > 1.1 Pump House Equipment',
    });

    expect(lineItems[1]).toMatchObject({
      rawUnit: 'MT',
      quantity: '125.0000',
      isRateOnly: false,
    });

    expect(lineItems[2]).toMatchObject({
      rawUnit: 'Kg',
      quantity: '0.0000',
      isRateOnly: true,
    });
  }, 30_000);

  it('keeps M and MT ambiguous, rejects reserved persistent aliases, and runs 3-tier item matching', async () => {
    const companyUnits: MatchingCompanyUnit[] = [
      { id: 'u-nos', code: 'NOS', name: 'Number', nameNormalized: 'number', symbol: 'Nos', allowFractional: false },
      { id: 'u-mtr', code: 'MTR', name: 'Meter', nameNormalized: 'meter', symbol: 'm', allowFractional: true },
      { id: 'u-mtn', code: 'MTN', name: 'Metric Ton', nameNormalized: 'metric ton', symbol: 'MT', allowFractional: true },
      { id: 'u-kg', code: 'KG', name: 'Kilogram', nameNormalized: 'kilogram', symbol: 'kg', allowFractional: true },
    ];
    const aliases: MatchingUnitAlias[] = [
      { aliasNormalized: 'rmt', unitId: 'u-mtr' },
      { aliasNormalized: 'nos', unitId: 'u-nos' },
    ];
    const masterItems: MatchingMasterItem[] = [
      {
        id: 'item-pump',
        code: 'PMP-ELCX-031',
        name: 'ELECTRIC DRIVEN MAIN PUMP 2280 LPM 80M HEAD 60 HP',
        specification: 'Horizontal centrifugal main fire pump 2280 LPM 80M head 60 HP',
        categoryId: 'cat-pump',
        categoryName: 'Fire Pumps',
        unitId: 'u-nos',
        unitSymbol: 'Nos',
      },
      {
        id: 'item-gi-150',
        code: 'PIPE-GI-B-150',
        name: '150 MM DIA GI B CLASS PIPE',
        specification: 'G.I. B Class pipeline 150 mm dia IS 1239 complete with fittings',
        categoryId: 'cat-pipe',
        categoryName: 'GI Pipe B Class',
        unitId: 'u-mtr',
        unitSymbol: 'm',
      },
    ];

    expect(isForbiddenUnitAliasToken('MT')).toBe(true);
    expect(isForbiddenUnitAliasToken('m')).toBe(true);
    expect(isForbiddenUnitAliasToken('R/O')).toBe(true);
    expect(isForbiddenUnitAliasToken('Rate Only')).toBe(true);
    expect(isForbiddenUnitAliasToken('rmt')).toBe(false);

    const evaluated = evaluateBoqImportRows({
      totalRawRows: 4,
      headerRowIndex: 1,
      masterItems,
      companyUnits,
      aliases,
      extractedRows: [
        {
          sourceRowIndex: 2,
          rowKind: 'line_item',
          tenderSectionPath: 'Pumps',
          tenderItemCode: 'pmp-elcx-031',
          tenderDescription: 'Main Fire Pump',
          rawUnit: 'Nos',
          rawQuantity: '2',
          quantity: '2.0000',
          isRateOnly: false,
          notes: null,
        },
        {
          sourceRowIndex: 3,
          rowKind: 'line_item',
          tenderSectionPath: 'Piping',
          tenderItemCode: null,
          tenderDescription: '150 mm dia G.I. B Class pipeline complete with fittings',
          rawUnit: 'rmt',
          rawQuantity: '85.5',
          quantity: '85.5000',
          isRateOnly: false,
          notes: null,
        },
        {
          sourceRowIndex: 4,
          rowKind: 'line_item',
          tenderSectionPath: 'Piping',
          tenderItemCode: null,
          tenderDescription: 'Specialized deluge skid custom panel controller with bespoke PLC interlock',
          rawUnit: 'MT',
          rawQuantity: '1',
          quantity: '1.0000',
          isRateOnly: false,
          notes: null,
        },
        {
          sourceRowIndex: 5,
          rowKind: 'line_item',
          tenderSectionPath: 'Extras',
          tenderItemCode: null,
          tenderDescription: 'Standby jockey seal repair optional rate only',
          rawUnit: 'M',
          rawQuantity: 'RO',
          quantity: '0.0000',
          isRateOnly: true,
          notes: null,
        },
      ],
    });

    expect(evaluated.summary).toMatchObject({
      exactMatchCount: 1,
      fuzzyMatchCount: 1,
      unmatchedCount: 2,
      rateOnlyCount: 1,
      ambiguousUnitCount: 1, // 'MT' on non-RO row 4; row 5 is RO so not_required
    });

    expect(evaluated.rows[0]?.matchTier).toBe('exact_code');
    expect(evaluated.rows[0]?.matchedItemId).toBe('item-pump');

    expect(evaluated.rows[1]?.matchTier).toBe('fuzzy');
    expect(evaluated.rows[1]?.matchedItemId).toBe('item-gi-150');
    expect(evaluated.rows[1]?.unitResolutionStatus).toBe('alias_matched');

    expect(evaluated.rows[2]?.matchTier).toBe('unmatched');
    expect(evaluated.rows[2]?.unitResolutionStatus).toBe('ambiguous');
    expect(evaluated.rows[2]?.resolvedUnitId).toBeNull();

    expect(evaluated.rows[3]?.isRateOnly).toBe(true);
    expect(evaluated.rows[3]?.unitResolutionStatus).toBe('not_required');
  });

  it('provides direct grid extraction helper consistency', () => {
    const grid = new Map<number, string[]>([
      [1, ['S.No', 'Description', 'UOM', 'Qty']],
      [2, ['1', 'Portable ABC Fire Extinguisher 6kg', 'Nos', '10']],
    ]);
    const detected = detectHeaderAndColumnMapping(grid, 4);
    expect(detected.headerRowIndex).toBe(1);
    const extracted = extractBoqRowsFromGrid(grid, new Set(), new Map(), 1, {
      slNoCol: detected.mapping.slNoCol ?? null,
      descriptionCol: detected.mapping.descriptionCol ?? 1,
      unitCol: detected.mapping.unitCol ?? null,
      quantityCol: detected.mapping.quantityCol ?? null,
    });
    expect(extracted).toHaveLength(1);
    expect(extracted[0]?.quantity).toBe('10.0000');
  });

  it('handles parseWorkbookDirect cleanly without leaking formulas', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Sheet1');
    ws.getRow(1).values = ['Description', 'Unit', 'Qty'];
    ws.getRow(2).values = ['Hydrant Valve 63mm', 'Nos', { formula: 'SUM(1,2)', result: 3 }];
    const p = path.join(tempDir, 'formula-result.xlsx');
    await wb.xlsx.writeFile(p);
    const res = await parseWorkbookDirect({ filePath: p });
    expect(res.rows[0]?.quantity).toBe('3.0000');
  });

  it('enforces worker thread timeout and terminates runaway parses cleanly', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Sheet1');
    ws.getRow(1).values = ['Description', 'Unit', 'Qty'];
    ws.getRow(2).values = ['Gate Valve 100mm', 'Nos', 4];
    const p = path.join(tempDir, 'timeout-test.xlsx');
    await wb.xlsx.writeFile(p);

    await expect(parseBoqWorkbookInWorker({ filePath: p }, 1)).rejects.toMatchObject({
      code: 'EXCEL_PARSE_TIMEOUT',
      statusCode: 422,
    });
  }, 15_000);

  it('keeps M and MT ambiguous even in direct resolveUnitToken calls', () => {
    const units: MatchingCompanyUnit[] = [
      { id: 'u-nos', code: 'NOS', name: 'Number', nameNormalized: 'number', symbol: 'Nos', allowFractional: false },
      { id: 'u-mtr', code: 'MTR', name: 'Meter', nameNormalized: 'meter', symbol: 'm', allowFractional: true },
      { id: 'u-mtn', code: 'MTN', name: 'Metric Ton', nameNormalized: 'metric ton', symbol: 'MT', allowFractional: true },
      { id: 'u-lot', code: 'LOT', name: 'Lot', nameNormalized: 'lot', symbol: 'lot', allowFractional: true },
    ];
    const directMap = new Map<string, MatchingCompanyUnit>();
    for (const unit of units) {
      for (const key of [unit.code.toLowerCase(), unit.symbol.toLowerCase(), unit.nameNormalized]) {
        directMap.set(key, unit);
      }
    }
    const corruptedLotAlias = new Map<string, MatchingCompanyUnit>([
      ['nos', units.find((u) => u.code === 'LOT')!],
    ]);
    for (const token of ['Nos', 'Nos.', 'No', 'No.', 'Each', 'EA']) {
      const resolved = resolveUnitToken(token, false, corruptedLotAlias, directMap);
      expect(resolved.resolvedUnitId).toBe('u-nos');
      expect(resolved.resolvedUnitSymbol).toBe('Nos');
      expect(resolved.unitResolutionStatus).not.toBe('unknown');
    }
    expect(resolveUnitToken('', false, corruptedLotAlias, directMap).unitResolutionStatus).toBe('unknown');
    expect(resolveUnitToken('M', false, new Map(), directMap).unitResolutionStatus).toBe('ambiguous');
    expect(resolveUnitToken('mt', false, new Map(), directMap).unitResolutionStatus).toBe('ambiguous');
  });

  it('validates Session 1 Zod schemas strictly', () => {
    expect(
      boqImportCommitSchema.parse({
        expectedVersion: 1,
        mode: 'append',
        rowOverrides: [
          { sourceRowIndex: 5, unitId: '11111111-1111-4111-8111-111111111111', rememberAlias: true },
        ],
      }),
    ).toMatchObject({
      createDraftCustomForUnmatched: false,
      acknowledgeDuplicate: false,
    });

    expect(() =>
      boqImportRemapSchema.parse({
        sheetName: 'BOQ',
        headerRowIndex: 0,
        columnMapping: { descriptionCol: 2 },
      }),
    ).toThrow();

    expect(
      resolveDraftItemSchema.parse({
        mode: 'promote_to_master',
        code: 'VALVE-BF-150',
        name: 'Butterfly Valve 150mm',
        categoryId: '11111111-1111-4111-8111-111111111111',
      }),
    ).toMatchObject({ mode: 'promote_to_master' });
  });

  it('uses only valid quotation revision enum statuses for open snapshot synchronization', async () => {
    const source = await readFile(
      path.resolve(process.cwd(), 'src/modules/engineering/boq-import/boqImport.repository.ts'),
      'utf8',
    );
    expect(source).not.toContain("'superseded'");
    expect(source).not.toContain("'expired'");
    expect(source).toContain("'draft', 'submitted', 'returned', 'approved', 'issued'");
  });

  it('scores Summary below BOQ when a workbook contains multiple visible sheets', async () => {
    const wb = new ExcelJS.Workbook();
    wb.addWorksheet('Summary');
    const summary = wb.getWorksheet('Summary')!;
    summary.getRow(1).values = ['Tender Summary'];
    for (let row = 2; row <= 8; row += 1) summary.getRow(row).values = ['Cover', '', '', ''];

    const boq = wb.addWorksheet('BOQ');
    boq.getRow(1).values = ['Sr No', 'Description', 'Unit', 'Qty'];
    for (let row = 2; row <= 42; row += 1) {
      boq.getRow(row).values = [row - 1, `Fire Pump Item ${row}`, 'Nos', row];
    }

    const workbookBuffer = Buffer.from(await wb.xlsx.writeBuffer() as ArrayBuffer);
    const prescan = await prescanBoqWorkbookFile(
      await writeFile(path.join(tempDir, '123D.xlsx'), workbookBuffer).then(() => path.join(tempDir, '123D.xlsx')),
      '123D.xlsx',
    );
    const parsed = await parseBoqWorkbookInWorker({
      buffer: new Uint8Array(prescan.sanitizedBuffer),
    });
    expect(parsed.selectedSheetName).toBe('BOQ');
    expect(parsed.sheets.find((sheet) => sheet.name === 'Summary')).toBeDefined();
  }, 15_000);

  it('extracts Make/Brand hints into parsed row notes', () => {
    const rawGrid = new Map<number, string[]>([
      [1, ['Sr No', 'Description', 'Unit', 'Qty']],
      [2, ['1', 'Main fire pump Make: AIRMASTER/ISI', 'Nos', '2']],
    ]);
    const rows = extractBoqRowsFromGrid(
      rawGrid,
      new Set(),
      new Map(),
      1,
      { descriptionCol: 1, unitCol: 2, quantityCol: 3, slNoCol: 0 },
      new Set(),
    );
    expect(rows.filter((row) => row.rowKind === 'line_item')[0]?.notes).toContain('Make: AIRMASTER/ISI');
  });

  it('verifies migration 0075 seeds unambiguous unit aliases only and omits MT and M', async () => {
    const sqlText = await readFile(
      path.resolve(process.cwd(), 'drizzle/0075_external_boq_excel_import.sql'),
      'utf8',
    );
    expect(sqlText).toContain('catalog_scope');
    expect(sqlText).toContain('boq_excel_imports');
    expect(sqlText).toContain('company_unit_aliases');
    expect(sqlText).toContain('is_rate_only');
    expect(sqlText).toContain("'rmt'");
    expect(sqlText).toContain("'nos.'");
    expect(sqlText).toContain("'mtn'");
    expect(sqlText).not.toMatch(/\n\s*\('mt',/i);
    expect(sqlText).not.toMatch(/\n\s*\('m',/i);
  });

  it('strips xl/drawings (AutoShapes), xl/media, xl/printerSettings, xl/calcChain and parses structured-cloned Uint8Array buffers', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('DrawingStripTest');
    ws.getRow(1).values = ['Sr No', 'Description', 'Unit', 'Qty'];
    ws.getRow(2).values = [1, 'Fire Pump Panel 60HP', 'Set', 1];
    const baseBuf = Buffer.from((await wb.xlsx.writeBuffer()) as ArrayBuffer);

    const unpacked = unpackZipEntriesForTest(baseBuf);
    const mutated = unpacked.map((entry) => {
      if (entry.name === '[Content_Types].xml') {
        return {
          name: entry.name,
          content: Buffer.from(
            entry.content
              .toString('utf8')
              .replace(
                '</Types>',
                '<Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>' +
                  '<Override PartName="/xl/calcChain.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.calcChain+xml"/>' +
                  '</Types>',
              ),
            'utf8',
          ),
        };
      }
      if (entry.name === 'xl/worksheets/sheet1.xml') {
        return {
          name: entry.name,
          content: Buffer.from(
            entry.content
              .toString('utf8')
              .replace(
                '</worksheet>',
                '<pageSetup paperSize="9" orientation="portrait" r:id="rId1"/><drawing r:id="rId2"/></worksheet>',
              ),
            'utf8',
          ),
        };
      }
      return entry;
    });

    mutated.push(
      {
        name: 'xl/drawings/drawing1.xml',
        content: Buffer.from('<xdr:wsDr><xdr:twoCellAnchor><xdr:sp><xdr:nvSpPr><xdr:cNvPr id="2" name="AutoShape 1"/></xdr:nvSpPr></xdr:sp></xdr:twoCellAnchor></xdr:wsDr>', 'utf8'),
      },
      { name: 'xl/media/image1.png', content: Buffer.from([0x89, 0x50, 0x4e, 0x47]) },
      { name: 'xl/printerSettings/printerSettings1.bin', content: Buffer.from('PRINTER-BIN') },
      { name: 'xl/calcChain.xml', content: Buffer.from('<calcChain/>', 'utf8') },
      {
        name: 'xl/worksheets/_rels/sheet1.xml.rels',
        content: Buffer.from(
          '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
            '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/printerSettings" Target="../printerSettings/printerSettings1.bin"/>' +
            '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing1.xml"/>' +
            '</Relationships>',
          'utf8',
        ),
      },
    );

    const dirtyPath = path.join(tempDir, 'autoshape-stripped.xlsx');
    await writeFile(dirtyPath, buildRawStoredZip(mutated));

    const prescan = await prescanBoqWorkbookFile(dirtyPath, 'autoshape-stripped.xlsx');
    const cleanEntries = unpackZipEntriesForTest(prescan.sanitizedBuffer).map((e) => e.name);
    expect(cleanEntries.some((n) => n.startsWith('xl/drawings/'))).toBe(false);
    expect(cleanEntries.some((n) => n.startsWith('xl/media/'))).toBe(false);
    expect(cleanEntries.some((n) => n.startsWith('xl/printerSettings/'))).toBe(false);
    expect(cleanEntries).not.toContain('xl/calcChain.xml');

    // Pass Uint8Array view to confirm worker converts structured-cloned Uint8Array via Buffer.from
    const parsed = await parseBoqWorkbookInWorker({
      buffer: new Uint8Array(prescan.sanitizedBuffer),
    });
    expect(parsed.selectedSheetName).toBe('DrawingStripTest');
    expect(parsed.rows.filter((r) => r.rowKind === 'line_item')).toHaveLength(1);
  }, 15_000);

  it('neutralizes overlapping shared formulas to <f>1</f> without eating cached <v> values', () => {
    const sampleXml =
      '<worksheet><sheetData>' +
      '<row r="27"><c r="G27"><f t="shared" ref="G27:G78" si="0">E27+F27</f><v>100</v></c></row>' +
      '<row r="29"><c r="G29"><f t="shared" si="0"/><v>0</v></c><c r="H29"><f>G29*C29</f><v>42</v></c></row>' +
      '<row r="32"><c r="G32"><f t="shared" ref="G32" si="1">E32+F32</f><v>25</v></c></row>' +
      '</sheetData><pageSetup paperSize="9" orientation="portrait" r:id="rId1"/><drawing r:id="rId2"/></worksheet>';

    const { sanitizedXml, changed } = inspectAndSanitizeWorksheetXml(sampleXml, 'sheet1.xml');
    expect(changed).toBe(true);
    expect(sanitizedXml).not.toContain('si="0"');
    expect(sanitizedXml).not.toContain('si="1"');
    expect(sanitizedXml).toContain('<c r="G27"><f>1</f><v>100</v></c>');
    expect(sanitizedXml).toContain('<c r="G29"><f>1</f><v>0</v></c><c r="H29"><f>1</f><v>42</v></c>');
    expect(sanitizedXml).toContain('<c r="G32"><f>1</f><v>25</v></c>');
    expect(sanitizedXml).not.toContain('r:id="rId1"');
    expect(sanitizedXml).toContain('<pageSetup paperSize="9" orientation="portrait"/>');
    expect(sanitizedXml).not.toContain('<drawing');
  });

  it('rejects legacy binary .xls renamed to .xlsx with a clear 422 message and strips comments/VML/leading-slash rels cleanly', async () => {
    const fakeXlsHeader = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00, 0x00]);
    const xlsPath = path.join(tempDir, 'legacy-renamed.xlsx');
    await writeFile(xlsPath, fakeXlsHeader);

    await expect(prescanBoqWorkbookFile(xlsPath, 'legacy-renamed.xlsx')).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      statusCode: 422,
      message: expect.stringContaining('legacy Excel 97-2003 binary workbook (.xls)'),
    });

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('CommentsAndSlashRels');
    ws.getRow(1).values = ['Sr No', 'Description', 'Unit', 'Qty'];
    ws.getRow(2).values = [1, 'Hydrant Landing Valve', 'Nos', 6];
    const baseBuf = Buffer.from((await wb.xlsx.writeBuffer()) as ArrayBuffer);

    const unpacked = unpackZipEntriesForTest(baseBuf).map((entry) => {
      if (entry.name === 'xl/worksheets/sheet1.xml') {
        return {
          name: entry.name,
          content: Buffer.from(
            entry.content
              .toString('utf8')
              .replace('</worksheet>', '<legacyDrawing r:id="rId9"/><legacyDrawingHF r:id="rId10"/></worksheet>'),
            'utf8',
          ),
        };
      }
      return entry;
    });

    unpacked.push(
      { name: 'xl/comments1.xml', content: Buffer.from('<comments/>', 'utf8') },
      { name: 'xl/threadedComments/threadedComment1.xml', content: Buffer.from('<ThreadedComments/>', 'utf8') },
      { name: 'xl/drawings/vmlDrawing1.vml', content: Buffer.from('<xml/>', 'utf8') },
      {
        name: 'xl/worksheets/_rels/sheet1.xml.rels',
        content: Buffer.from(
          '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
            '<Relationship Id="rId9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/vmlDrawing" Target="/xl/drawings/vmlDrawing1.vml"/>' +
            '<Relationship Id="rId10" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments" Target="/xl/comments1.xml"/>' +
            '</Relationships>',
          'utf8',
        ),
      },
    );

    const dirtyCommentsPath = path.join(tempDir, 'comments-vml-slash.xlsx');
    await writeFile(dirtyCommentsPath, buildRawStoredZip(unpacked));

    const prescan = await prescanBoqWorkbookFile(dirtyCommentsPath, 'comments-vml-slash.xlsx');
    const keptNames = unpackZipEntriesForTest(prescan.sanitizedBuffer).map((e) => e.name);
    expect(keptNames).not.toContain('xl/comments1.xml');
    expect(keptNames).not.toContain('xl/threadedComments/threadedComment1.xml');
    expect(keptNames).not.toContain('xl/drawings/vmlDrawing1.vml');

    const parsed = await parseBoqWorkbookInWorker({ filePath: dirtyCommentsPath, buffer: prescan.sanitizedBuffer });
    expect(parsed.selectedSheetName).toBe('CommentsAndSlashRels');
    expect(parsed.rows.filter((r) => r.rowKind === 'line_item')).toHaveLength(1);
  }, 15_000);

  it('guarantees serializeWorkerError never emits empty messages on non-Error or blank-message throws', () => {
    const emptyErr = new WorkerParseError('VALIDATION_ERROR', '', 422);
    const s1 = serializeWorkerError(emptyErr);
    expect(s1.message.length).toBeGreaterThan(0);
    expect(s1.code).toBe('VALIDATION_ERROR');
    expect(s1.raw).toContain('WorkerParseError');

    const plainThrow = { weird: 42 };
    const s2 = serializeWorkerError(plainThrow);
    expect(s2.message).toBe('Unable to read .xlsx workbook: [object Object]');
    expect(s2.raw).toContain('weird: 42');
    expect(s2.statusCode).toBe(422);

    const zeroThrow = 0;
    const s3 = serializeWorkerError(zeroThrow);
    expect(s3.message).toContain('Failed to parse workbook.');
    expect(s3.raw).toBe('0');
  });
});
