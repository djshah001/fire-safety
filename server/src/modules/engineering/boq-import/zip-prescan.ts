import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { open, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { crc32, createInflateRaw, deflateRawSync } from 'node:zlib';
import { AppError } from '../../../core/errors/appError.js';

export const BOQ_EXCEL_MAX_FILE_BYTES = 10 * 1024 * 1024;
export const BOQ_EXCEL_MAX_ZIP_ENTRIES = 250;
export const BOQ_EXCEL_MAX_UNCOMPRESSED_BYTES = 50 * 1024 * 1024;
export const BOQ_EXCEL_MAX_ROWS = 5_000;
export const BOQ_EXCEL_MAX_COLS = 200;
export const BOQ_EXCEL_OOXML_MAX_COLS = 16_384;

type ZipEntryRecord = {
  fileName: string;
  fileNameBytes: Buffer;
  versionMadeBy: number;
  versionNeeded: number;
  generalPurposeFlag: number;
  compressionMethod: number;
  lastModTime: number;
  lastModDate: number;
  crc32: number;
  compressedSize: number;
  uncompressedSize: number;
  internalAttrs: number;
  externalAttrs: number;
  localHeaderOffset: number;
};

const DANGEROUS_XML_PATTERNS = [/<!DOCTYPE\b/i, /<!ENTITY\b/i];
const EXTERNAL_REL_PATTERN = /TargetMode\s*=\s*["']External["']/i;
const HYPERLINK_REL_TYPE_PATTERN = /Type\s*=\s*["'][^"']*\/relationships\/hyperlink["']/i;
const MACRO_CONTENT_TYPE_PATTERN =
  /vnd\.ms-excel\.(?:sheet|template|addin)\.macroEnabled/i;

const NON_DATA_ENTRY_PREFIXES = [
  'xl/drawings/',
  'xl/media/',
  'xl/printersettings/',
  'xl/activex/',
  'xl/embeddings/',
  'xl/threadedcomments/',
  'xl/persons/',
];

export function isStrippedNonDataZipEntry(normalizedPath: string): boolean {
  const clean = normalizedPath.replace(/^\/+/, '');
  if (clean === 'xl/calcchain.xml') return true;
  if (/^xl\/comments\d*\.xml$/i.test(clean)) return true;
  return NON_DATA_ENTRY_PREFIXES.some((prefix) => clean.startsWith(prefix));
}

export function colLettersToNumber(letters: string): number {
  let num = 0;
  const upper = letters.toUpperCase();
  for (let i = 0; i < upper.length; i += 1) {
    const code = upper.charCodeAt(i);
    if (code < 65 || code > 90) return 0;
    num = num * 26 + (code - 64);
  }
  return num;
}

function parseCentralDirectory(buf: Buffer): ZipEntryRecord[] {
  // Detect legacy binary .xls (OLE2 Compound File) renamed to .xlsx
  if (
    buf.length >= 8 &&
    buf[0] === 0xd0 &&
    buf[1] === 0xcf &&
    buf[2] === 0x11 &&
    buf[3] === 0xe0 &&
    buf[4] === 0xa1 &&
    buf[5] === 0xb1 &&
    buf[6] === 0x1a &&
    buf[7] === 0xe1
  ) {
    throw new AppError(
      'VALIDATION_ERROR',
      'This file is a legacy Excel 97-2003 binary workbook (.xls) renamed to .xlsx. Open it in Excel and Save As "Excel Workbook (.xlsx)", then upload again.',
      422,
    );
  }

  if (buf.length < 22 || buf[0] !== 0x50 || buf[1] !== 0x4b) {
    throw new AppError(
      'UPLOAD_MALICIOUS_ARCHIVE',
      'Invalid workbook archive: not a valid .xlsx ZIP container.',
      422,
    );
  }

  const minEocdOffset = Math.max(0, buf.length - 65_557);
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= minEocdOffset; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new AppError(
      'UPLOAD_MALICIOUS_ARCHIVE',
      'Corrupted .xlsx ZIP container (missing central directory end record).',
      422,
    );
  }

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const centralDirSize = buf.readUInt32LE(eocdOffset + 12);
  const centralDirOffset = buf.readUInt32LE(eocdOffset + 16);

  if (totalEntries === 0xffff || centralDirSize === 0xffffffff || centralDirOffset === 0xffffffff) {
    throw new AppError(
      'UPLOAD_MALICIOUS_ARCHIVE',
      'ZIP64 workbooks exceeding standard limits are not permitted for BOQ import.',
      422,
    );
  }
  if (totalEntries > BOQ_EXCEL_MAX_ZIP_ENTRIES) {
    throw new AppError(
      'UPLOAD_MALICIOUS_ARCHIVE',
      `Workbook contains too many archive entries (${totalEntries} > ${BOQ_EXCEL_MAX_ZIP_ENTRIES}).`,
      422,
    );
  }
  if (centralDirOffset + centralDirSize > buf.length) {
    throw new AppError(
      'UPLOAD_MALICIOUS_ARCHIVE',
      'Corrupted .xlsx ZIP central directory bounds.',
      422,
    );
  }

  const entries: ZipEntryRecord[] = [];
  let offset = centralDirOffset;
  let declaredUncompressedTotal = 0;

  for (let i = 0; i < totalEntries; i += 1) {
    if (offset + 46 > buf.length || buf.readUInt32LE(offset) !== 0x02014b50) {
      throw new AppError(
        'UPLOAD_MALICIOUS_ARCHIVE',
        'Invalid ZIP central directory entry header.',
        422,
      );
    }

    const versionMadeBy = buf.readUInt16LE(offset + 4);
    const versionNeeded = buf.readUInt16LE(offset + 6);
    const generalPurposeFlag = buf.readUInt16LE(offset + 8);
    const compressionMethod = buf.readUInt16LE(offset + 10);
    const lastModTime = buf.readUInt16LE(offset + 12);
    const lastModDate = buf.readUInt16LE(offset + 14);
    const entryCrc = buf.readUInt32LE(offset + 16);
    const compressedSize = buf.readUInt32LE(offset + 20);
    const uncompressedSize = buf.readUInt32LE(offset + 24);
    const fileNameLen = buf.readUInt16LE(offset + 28);
    const extraLen = buf.readUInt16LE(offset + 30);
    const commentLen = buf.readUInt16LE(offset + 32);
    const internalAttrs = buf.readUInt16LE(offset + 36);
    const externalAttrs = buf.readUInt32LE(offset + 38);
    const localHeaderOffset = buf.readUInt32LE(offset + 42);

    if (offset + 46 + fileNameLen > buf.length) {
      throw new AppError('UPLOAD_MALICIOUS_ARCHIVE', 'Truncated ZIP entry filename.', 422);
    }
    const fileNameBytes = buf.subarray(offset + 46, offset + 46 + fileNameLen);
    const fileName = fileNameBytes.toString('utf8');

    if ((generalPurposeFlag & 0x0001) !== 0) {
      throw new AppError(
        'UPLOAD_ACTIVE_CONTENT_FORBIDDEN',
        'Encrypted or password-protected Excel workbooks cannot be imported.',
        422,
      );
    }

    declaredUncompressedTotal += uncompressedSize;
    if (
      uncompressedSize > BOQ_EXCEL_MAX_UNCOMPRESSED_BYTES ||
      declaredUncompressedTotal > BOQ_EXCEL_MAX_UNCOMPRESSED_BYTES
    ) {
      throw new AppError(
        'UPLOAD_MALICIOUS_ARCHIVE',
        'Workbook uncompressed size exceeds the 50 MiB security limit.',
        422,
      );
    }

    if (
      compressedSize > 0 &&
      uncompressedSize > 1024 * 1024 &&
      uncompressedSize / compressedSize > 250
    ) {
      throw new AppError(
        'UPLOAD_MALICIOUS_ARCHIVE',
        'Workbook compression ratio indicates a suspected ZIP bomb.',
        422,
      );
    }

    entries.push({
      fileName,
      fileNameBytes,
      versionMadeBy,
      versionNeeded,
      generalPurposeFlag,
      compressionMethod,
      lastModTime,
      lastModDate,
      crc32: entryCrc,
      compressedSize,
      uncompressedSize,
      internalAttrs,
      externalAttrs,
      localHeaderOffset,
    });

    offset += 46 + fileNameLen + extraLen + commentLen;
  }

  return entries;
}

function sliceCompressedPayload(buf: Buffer, entry: ZipEntryRecord): Buffer {
  const lh = entry.localHeaderOffset;
  if (lh + 30 > buf.length || buf.readUInt32LE(lh) !== 0x04034b50) {
    throw new AppError(
      'UPLOAD_MALICIOUS_ARCHIVE',
      'Corrupted ZIP local file header.',
      422,
    );
  }
  const nameLen = buf.readUInt16LE(lh + 26);
  const extraLen = buf.readUInt16LE(lh + 28);
  const dataStart = lh + 30 + nameLen + extraLen;
  const dataEnd = dataStart + entry.compressedSize;
  if (dataEnd > buf.length) {
    throw new AppError(
      'UPLOAD_MALICIOUS_ARCHIVE',
      'Corrupted ZIP compressed payload bounds.',
      422,
    );
  }
  return buf.subarray(dataStart, dataEnd);
}

async function readAndDecompressEntry(
  buf: Buffer,
  entry: ZipEntryRecord,
  remainingBudget: { bytes: number },
): Promise<Buffer> {
  const compressedSlice = sliceCompressedPayload(buf, entry);

  if (entry.compressionMethod === 0) {
    remainingBudget.bytes -= compressedSlice.length;
    if (remainingBudget.bytes < 0) {
      throw new AppError(
        'UPLOAD_MALICIOUS_ARCHIVE',
        'Workbook decompressed XML payload exceeds the 50 MiB limit.',
        422,
      );
    }
    return compressedSlice;
  }

  if (entry.compressionMethod !== 8) {
    throw new AppError(
      'UPLOAD_MALICIOUS_ARCHIVE',
      `Unsupported ZIP compression method (${entry.compressionMethod}) inside .xlsx archive.`,
      422,
    );
  }

  const chunks: Buffer[] = [];
  const inflate = createInflateRaw();
  let inflatedBytes = 0;

  await pipeline(
    Readable.from(compressedSlice),
    inflate,
    async (source: AsyncIterable<Buffer>) => {
      for await (const chunk of source) {
        inflatedBytes += chunk.length;
        remainingBudget.bytes -= chunk.length;
        if (remainingBudget.bytes < 0 || inflatedBytes > BOQ_EXCEL_MAX_UNCOMPRESSED_BYTES) {
          throw new AppError(
            'UPLOAD_MALICIOUS_ARCHIVE',
            'Workbook decompressed XML payload exceeds the 50 MiB security limit.',
            422,
          );
        }
        chunks.push(chunk);
      }
    },
  );

  return Buffer.concat(chunks, inflatedBytes);
}

/**
 * Validates and sanitizes worksheet XML:
 * 1. CVE-2026-128338 protection: hard-rejects `<col>` tags with `min < 1`, `min > 16384`, `max > 16384`, or `max < min`.
 * 2. Sanitizes legitimate trailing Excel formatting `<col>` ranges where `max > 200` and `max <= 16384`:
 *    - Removes `<col>` tags where `min > 200`.
 *    - Clamps `max="200"` where `min <= 200` and `max > 200`.
 * 3. Rejects rows with `r > 5000` and actual `<c r="([A-Z]+)\d+">` cell coordinates past column `200` (`GR`).
 * 4. Strips `<drawing .../>`, `<legacyDrawing .../>`, `<hyperlinks>...</hyperlinks>`, and `<pageSetup r:id="..."/>`.
 * 5. Neutralizes overlapping shared formulas to `<f>1</f>` while preserving cached `<v>` values.
 */
export function inspectAndSanitizeWorksheetXml(
  xmlText: string,
  fileName: string,
): { sanitizedXml: string; changed: boolean } {
  for (const pattern of DANGEROUS_XML_PATTERNS) {
    if (pattern.test(xmlText)) {
      throw new AppError(
        'UPLOAD_ACTIVE_CONTENT_FORBIDDEN',
        'Workbook XML contains disallowed DTD or external ENTITY declarations.',
        422,
      );
    }
  }

  let changed = false;

  const colTagRegex = /<col\b[^>]*>(?:\s*<\/col\s*>)?/gi;
  let sanitizedXml = xmlText.replace(colTagRegex, (tag) => {
    const minMatch = /\bmin\s*=\s*(["'])(-?\d+)\1/i.exec(tag);
    const maxMatch = /\bmax\s*=\s*(["'])(-?\d+)\1/i.exec(tag);

    const colMin = minMatch ? Number(minMatch[2]) : null;
    const colMax = maxMatch ? Number(maxMatch[2]) : null;

    if (
      colMin !== null &&
      (!Number.isFinite(colMin) || colMin < 1 || colMin > BOQ_EXCEL_OOXML_MAX_COLS)
    ) {
      throw new AppError(
        'VALIDATION_ERROR',
        `Worksheet "${fileName}" contains an out-of-range column definition (min=${colMin}).`,
        422,
      );
    }

    if (
      colMax !== null &&
      (!Number.isFinite(colMax) || colMax < 1 || colMax > BOQ_EXCEL_OOXML_MAX_COLS)
    ) {
      throw new AppError(
        'VALIDATION_ERROR',
        `Worksheet "${fileName}" contains an out-of-range column definition (max=${colMax}).`,
        422,
      );
    }

    if (colMin !== null && colMax !== null && colMax < colMin) {
      throw new AppError(
        'VALIDATION_ERROR',
        `Worksheet "${fileName}" contains an invalid column definition (max=${colMax} < min=${colMin}).`,
        422,
      );
    }

    if (colMax !== null && colMax > BOQ_EXCEL_MAX_COLS) {
      changed = true;
      if ((colMin ?? 1) > BOQ_EXCEL_MAX_COLS) {
        return '';
      }
      return tag.replace(/\bmax\s*=\s*(["'])(-?\d+)\1/i, (_m, q: string) => `max=${q}${BOQ_EXCEL_MAX_COLS}${q}`);
    }

    return tag;
  });

  // Remove empty <cols></cols> wrapper if all <col> elements were stripped
  sanitizedXml = sanitizedXml.replace(/<cols\s*>\s*<\/cols\s*>/gi, () => {
    changed = true;
    return '';
  });

  // Strip <drawing .../>, <legacyDrawing .../>, <hyperlinks>...</hyperlinks>, and pageSetup r:id attributes
  const strippedDrawing = sanitizedXml
    .replace(/<drawing\b[^>]*(?:\/>|>[\s\S]*?<\/drawing\s*>)/gi, () => {
      changed = true;
      return '';
    })
    .replace(/<legacyDrawing(?:HF)?\b[^>]*(?:\/>|>[\s\S]*?<\/legacyDrawing(?:HF)?\s*>)/gi, () => {
      changed = true;
      return '';
    })
    .replace(/<hyperlinks\b[^>]*>[\s\S]*?<\/hyperlinks\s*>/gi, () => {
      changed = true;
      return '';
    })
    .replace(/<pageSetup\b[^>]*\sr:id\s*=\s*(["'])[^"']*\1[^>]*\/?>/gi, (tag) => {
      changed = true;
      return tag.replace(/\s+r:id\s*=\s*(["'])[^"']*\1/i, '');
    });

  // Neutralize formulas (especially overlapping shared formulas) to <f>1</f>.
  // Preserving <f> + cached <v> keeps cell.formula/cell.result intact while bypassing
  // exceljs's broken shared-formula reconciler.
  sanitizedXml = strippedDrawing.replace(
    /<f\b(?:[^>"']|"[^"]*"|'[^']*')*?(?:\/>|>[\s\S]*?<\/f\s*>)/gi,
    () => {
      changed = true;
      return '<f>1</f>';
    },
  );

  // Reject row r > 5000 before instantiating ExcelJS
  const rowRegex = /<row\b[^>]*\br\s*=\s*["'](\d+)["'][^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = rowRegex.exec(sanitizedXml)) !== null) {
    const rowIndex = Number(match[1]);
    if (Number.isFinite(rowIndex) && rowIndex > BOQ_EXCEL_MAX_ROWS) {
      throw new AppError(
        'VALIDATION_ERROR',
        `Worksheet "${fileName}" exceeds the maximum allowed row limit (${rowIndex} > ${BOQ_EXCEL_MAX_ROWS}).`,
        422,
      );
    }
  }

  // Enforce MAX_COLS = 200 strictly against actual cell coordinates <c r="COL+ROW">
  const cellRefRegex = /<c\b[^>]*\br\s*=\s*["']([A-Za-z]+)(\d+)["']/gi;
  while ((match = cellRefRegex.exec(sanitizedXml)) !== null) {
    const colNum = colLettersToNumber(match[1]!);
    const rowNum = Number(match[2]!);
    if (colNum > BOQ_EXCEL_MAX_COLS) {
      throw new AppError(
        'VALIDATION_ERROR',
        `Worksheet "${fileName}" has cell "${match[1]}${match[2]}" past the maximum allowed column limit (${colNum} > ${BOQ_EXCEL_MAX_COLS}).`,
        422,
      );
    }
    if (Number.isFinite(rowNum) && rowNum > BOQ_EXCEL_MAX_ROWS) {
      throw new AppError(
        'VALIDATION_ERROR',
        `Worksheet "${fileName}" has cell "${match[1]}${match[2]}" past the maximum allowed row limit (${rowNum} > ${BOQ_EXCEL_MAX_ROWS}).`,
        422,
      );
    }
  }

  return { sanitizedXml, changed };
}

function inspectAndStripRelationships(
  xmlText: string,
  targetPattern: RegExp,
): { sanitizedXml: string; changed: boolean } {
  let changed = false;
  const sanitizedXml = xmlText.replace(
    /<Relationship\b[^>]*>(?:\s*<\/Relationship\s*>)?/gi,
    (relTag) => {
      // Allow stripping harmless clickable mailto:/https: cell hyperlinks,
      // while strictly forbidding non-hyperlink external data/workbook/OLE links.
      if (EXTERNAL_REL_PATTERN.test(relTag)) {
        if (HYPERLINK_REL_TYPE_PATTERN.test(relTag)) {
          changed = true;
          return '';
        }
        throw new AppError(
          'UPLOAD_ACTIVE_CONTENT_FORBIDDEN',
          'Workbooks with external network or file links (TargetMode="External") are forbidden.',
          422,
        );
      }
      if (targetPattern.test(relTag)) {
        changed = true;
        return '';
      }
      return relTag;
    },
  );
  return { sanitizedXml, changed };
}

function stripDroppedContentTypeOverrides(xmlText: string): {
  sanitizedXml: string;
  changed: boolean;
} {
  let changed = false;
  const sanitizedXml = xmlText.replace(/<Override\b[^>]*\/?>/gi, (tag) => {
    if (
      /PartName\s*=\s*["']\/?xl\/(?:drawings|media|printersettings|calcchain|activex|embeddings|comments|threadedcomments|persons)[^"']*["']/i.test(
        tag,
      )
    ) {
      changed = true;
      return '';
    }
    return tag;
  });
  return { sanitizedXml, changed };
}

function rebuildSanitizedZipBuffer(
  originalBuffer: Buffer,
  entries: ZipEntryRecord[],
  replacedXmlByIndex: Map<number, Buffer>,
  droppedIndices: Set<number>,
): Buffer {
  if (replacedXmlByIndex.size === 0 && droppedIndices.size === 0) return originalBuffer;

  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let currentOffset = 0;
  let keptCount = 0;

  for (let i = 0; i < entries.length; i += 1) {
    if (droppedIndices.has(i)) continue;
    keptCount += 1;

    const entry = entries[i]!;
    const replacementRaw = replacedXmlByIndex.get(i);

    let payload: Buffer;
    let compressionMethod = entry.compressionMethod;
    let entryCrc = entry.crc32;
    let compressedSize = entry.compressedSize;
    let uncompressedSize = entry.uncompressedSize;
    const flag = entry.generalPurposeFlag & ~0x0008;

    if (replacementRaw) {
      payload = deflateRawSync(replacementRaw);
      compressionMethod = 8;
      entryCrc = crc32(replacementRaw) >>> 0;
      compressedSize = payload.length;
      uncompressedSize = replacementRaw.length;
    } else {
      payload = sliceCompressedPayload(originalBuffer, entry);
    }

    const nameLen = entry.fileNameBytes.length;
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(entry.versionNeeded || 20, 4);
    localHeader.writeUInt16LE(flag, 6);
    localHeader.writeUInt16LE(compressionMethod, 8);
    localHeader.writeUInt16LE(entry.lastModTime, 10);
    localHeader.writeUInt16LE(entry.lastModDate, 12);
    localHeader.writeUInt32LE(entryCrc >>> 0, 14);
    localHeader.writeUInt32LE(compressedSize >>> 0, 18);
    localHeader.writeUInt32LE(uncompressedSize >>> 0, 22);
    localHeader.writeUInt16LE(nameLen, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, entry.fileNameBytes, payload);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(entry.versionMadeBy || 20, 4);
    centralHeader.writeUInt16LE(entry.versionNeeded || 20, 6);
    centralHeader.writeUInt16LE(flag, 8);
    centralHeader.writeUInt16LE(compressionMethod, 10);
    centralHeader.writeUInt16LE(entry.lastModTime, 12);
    centralHeader.writeUInt16LE(entry.lastModDate, 14);
    centralHeader.writeUInt32LE(entryCrc >>> 0, 16);
    centralHeader.writeUInt32LE(compressedSize >>> 0, 20);
    centralHeader.writeUInt32LE(uncompressedSize >>> 0, 24);
    centralHeader.writeUInt16LE(nameLen, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(entry.internalAttrs, 36);
    centralHeader.writeUInt32LE(entry.externalAttrs, 38);
    centralHeader.writeUInt32LE(currentOffset >>> 0, 42);

    centralParts.push(centralHeader, entry.fileNameBytes);
    currentOffset += localHeader.length + nameLen + payload.length;
  }

  const centralDirBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(keptCount, 8);
  eocd.writeUInt16LE(keptCount, 10);
  eocd.writeUInt32LE(centralDirBuf.length >>> 0, 12);
  eocd.writeUInt32LE(currentOffset >>> 0, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDirBuf, eocd]);
}

async function inspectAndSanitizeZipBuffer(buffer: Buffer): Promise<{
  entries: ZipEntryRecord[];
  worksheetCount: number;
  sanitizedBuffer: Buffer;
}> {
  const entries = parseCentralDirectory(buffer);

  const normalizedNames = entries.map((e) => e.fileName.replace(/\\/g, '/').toLowerCase());
  if (
    normalizedNames.some(
      (name) =>
        name === 'xl/vbaproject.bin' ||
        name.endsWith('/vbaproject.bin') ||
        (name.endsWith('.bin') && name.includes('vba')),
    )
  ) {
    throw new AppError(
      'UPLOAD_ACTIVE_CONTENT_FORBIDDEN',
      'Workbooks containing VBA macros (vbaProject.bin) are forbidden.',
      422,
    );
  }

  const worksheetEntries = entries.filter((entry) => {
    const normalized = entry.fileName.replace(/\\/g, '/').toLowerCase();
    return normalized.startsWith('xl/worksheets/') && normalized.endsWith('.xml');
  });

  if (worksheetEntries.length === 0) {
    throw new AppError(
      'VALIDATION_ERROR',
      'The .xlsx archive does not contain any readable worksheets.',
      422,
    );
  }

  const remainingBudget = { bytes: BOQ_EXCEL_MAX_UNCOMPRESSED_BYTES };
  const replacedXmlByIndex = new Map<number, Buffer>();
  const droppedIndices = new Set<number>();

  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i]!;
    const normalized = entry.fileName.replace(/\\/g, '/').toLowerCase();
    const isXmlOrRels = normalized.endsWith('.xml') || normalized.endsWith('.rels');

    if (!isXmlOrRels) {
      remainingBudget.bytes -= entry.uncompressedSize;
      if (remainingBudget.bytes < 0) {
        throw new AppError(
          'UPLOAD_MALICIOUS_ARCHIVE',
          'Workbook uncompressed payload exceeds the 50 MiB limit.',
          422,
        );
      }
      if (isStrippedNonDataZipEntry(normalized)) {
        droppedIndices.add(i);
      }
      continue;
    }

    const xmlBuf = await readAndDecompressEntry(buffer, entry, remainingBudget);
    const xmlText = xmlBuf.toString('utf8');

    for (const pattern of DANGEROUS_XML_PATTERNS) {
      if (pattern.test(xmlText)) {
        throw new AppError(
          'UPLOAD_ACTIVE_CONTENT_FORBIDDEN',
          'Workbook XML contains disallowed DTD or external ENTITY declarations.',
          422,
        );
      }
    }

    if (normalized === '[content_types].xml') {
      if (MACRO_CONTENT_TYPE_PATTERN.test(xmlText)) {
        throw new AppError(
          'UPLOAD_ACTIVE_CONTENT_FORBIDDEN',
          'Macro-enabled spreadsheet content types are forbidden.',
          422,
        );
      }
      const { sanitizedXml, changed } = stripDroppedContentTypeOverrides(xmlText);
      if (changed) replacedXmlByIndex.set(i, Buffer.from(sanitizedXml, 'utf8'));
      continue;
    }

    if (isStrippedNonDataZipEntry(normalized)) {
      droppedIndices.add(i);
      continue;
    }

    if (normalized.startsWith('xl/worksheets/_rels/') && normalized.endsWith('.rels')) {
      const { sanitizedXml, changed } = inspectAndStripRelationships(
        xmlText,
        /Target\s*=\s*["'][^"']*(?:drawings|media|printersettings|activex|embeddings|calcchain|comments\d*\.xml|threadedcomments|vmlDrawing)[^"']*["']/i,
      );
      if (changed) replacedXmlByIndex.set(i, Buffer.from(sanitizedXml, 'utf8'));
      continue;
    }

    if (normalized === 'xl/_rels/workbook.xml.rels') {
      const { sanitizedXml, changed } = inspectAndStripRelationships(
        xmlText,
        /Target\s*=\s*["'][^"']*(?:calcchain\.xml|threadedcomments|persons)[^"']*["']/i,
      );
      if (changed) replacedXmlByIndex.set(i, Buffer.from(sanitizedXml, 'utf8'));
      continue;
    }

    if (normalized.endsWith('.rels')) {
      const { sanitizedXml, changed } = inspectAndStripRelationships(xmlText, /(?!)/);
      if (changed) replacedXmlByIndex.set(i, Buffer.from(sanitizedXml, 'utf8'));
      continue;
    }

    if (normalized.startsWith('xl/worksheets/') && normalized.endsWith('.xml')) {
      const { sanitizedXml, changed } = inspectAndSanitizeWorksheetXml(xmlText, entry.fileName);
      if (changed) replacedXmlByIndex.set(i, Buffer.from(sanitizedXml, 'utf8'));
    }
  }

  return {
    entries,
    worksheetCount: worksheetEntries.length,
    sanitizedBuffer: rebuildSanitizedZipBuffer(
      buffer,
      entries,
      replacedXmlByIndex,
      droppedIndices,
    ),
  };
}

export type ZipPreScanResult = {
  byteSize: number;
  fileSha256: string;
  entryCount: number;
  worksheetCount: number;
  sanitizedBuffer: Buffer;
};

/**
 * Runs zero-ExcelJS structural and security inspection on an uploaded `.xlsx` file on disk.
 */
export async function prescanBoqWorkbookFile(
  filePath: string,
  originalFilename: string,
): Promise<ZipPreScanResult> {
  const ext = path.extname(originalFilename || '').toLowerCase();
  if (ext !== '.xlsx') {
    throw new AppError(
      'VALIDATION_ERROR',
      ext === '.xlsm'
        ? 'Macro-enabled Excel files (.xlsm) are rejected. Upload an .xlsx workbook.'
        : 'Only standard .xlsx Excel workbooks are supported for BOQ import.',
      422,
    );
  }

  const info = await stat(filePath);
  if (info.size <= 0 || info.size > BOQ_EXCEL_MAX_FILE_BYTES) {
    throw new AppError(
      'VALIDATION_ERROR',
      `Workbook size must be between 1 byte and ${BOQ_EXCEL_MAX_FILE_BYTES / (1024 * 1024)} MiB.`,
      422,
    );
  }

  const handle = await open(filePath, 'r');
  let buffer: Buffer;
  try {
    buffer = Buffer.allocUnsafe(info.size);
    const { bytesRead } = await handle.read(buffer, 0, info.size, 0);
    buffer = buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }

  const fileSha256 = createHash('sha256').update(buffer).digest('hex');
  const inspected = await inspectAndSanitizeZipBuffer(buffer);

  return {
    byteSize: info.size,
    fileSha256,
    entryCount: inspected.entries.length,
    worksheetCount: inspected.worksheetCount,
    sanitizedBuffer: inspected.sanitizedBuffer,
  };
}

/**
 * Reads an `.xlsx` file from disk, enforces all ZIP/XML limits, strips drawings/media/printer/calcChain,
 * and sanitizes trailing `<col>` formatting spans (`max <= 16384`) down to `200` before `ExcelJS`.
 */
export async function prepareSanitizedWorkbookBuffer(filePath: string): Promise<Buffer> {
  const buffer = await readFile(filePath);
  if (buffer.length <= 0 || buffer.length > BOQ_EXCEL_MAX_FILE_BYTES) {
    throw new AppError(
      'VALIDATION_ERROR',
      `Workbook size must be between 1 byte and ${BOQ_EXCEL_MAX_FILE_BYTES / (1024 * 1024)} MiB.`,
      422,
    );
  }
  const { sanitizedBuffer } = await inspectAndSanitizeZipBuffer(buffer);
  return sanitizedBuffer;
}

export async function computeFileSha256(filePath: string): Promise<string> {
  const hash = createHash('sha256');
  await new Promise<void>((resolve, reject) => {
    const stream = createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve());
  });
  return hash.digest('hex');
}
