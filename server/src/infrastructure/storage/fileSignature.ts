import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { open } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { env } from '../../config/env.js';
import { AppError } from '../../core/errors/appError.js';

const execFileAsync = promisify(execFile);

/**
 * Server-side content checks for uploads. Multer's `file.mimetype` is client-claimed, and
 * filenames on disk use UUID + canonical allowlisted extension only.
 */
type Signature = 'pdf' | 'jpeg' | 'png' | 'webp' | 'gif' | 'zip';

const MIME_SIGNATURE: Readonly<Record<string, Signature>> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpeg',
  'image/jpg': 'jpeg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'application/zip': 'zip',
  'application/x-zip-compressed': 'zip',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'zip',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'zip',
};

const MIME_EXTENSION: Readonly<Record<string, string>> = {
  'application/pdf': '.pdf',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
};

const SAFE_CLIENT_EXTENSIONS: ReadonlySet<string> = new Set([
  '.pdf', '.jpg', '.jpeg', '.png', '.webp', '.gif', '.xlsx', '.xls', '.csv', '.docx', '.doc', '.txt',
  '.dwg', '.dxf', '.dwf', '.zip',
]);

const CAD_EXTENSIONS: ReadonlySet<string> = new Set(['.dwg', '.dxf', '.dwf']);
const PDF_DANGEROUS_TOKENS = [
  Buffer.from('/JavaScript'),
  Buffer.from('/JS'),
  Buffer.from('/Launch'),
  Buffer.from('/EmbeddedFile'),
  Buffer.from('/EmbeddedFiles'),
  Buffer.from('/RichMedia'),
];

const MAX_ZIP_ENTRIES_DEFAULT = 200;
const MAX_ZIP_UNCOMPRESSED_BYTES_DEFAULT = 25 * 1024 * 1024;
const PDF_SCAN_MAX_BYTES = 8 * 1024 * 1024;

export function normalizeDisplayFilename(originalName: string): string {
  const base = path.basename((originalName || 'file').replace(/\0/g, ''));
  const sanitized = Array.from(base)
    .map((ch) => {
      const code = ch.codePointAt(0) ?? 0;
      if (code <= 31 || code === 127 || ch === '/' || ch === '\\') return '_';
      return ch;
    })
    .join('')
    .replace(/^\.+/, '')
    .trim();
  if (!sanitized) return 'file';
  return sanitized.slice(0, 200);
}

export function canonicalExtension(mimeType: string, originalName: string): string {
  const fixed = MIME_EXTENSION[mimeType.toLowerCase()];
  if (fixed) return fixed;
  const dot = originalName.lastIndexOf('.');
  const clientExtension = dot >= 0 ? originalName.slice(dot).toLowerCase() : '';
  return SAFE_CLIENT_EXTENSIONS.has(clientExtension) ? clientExtension : '';
}

function matches(signature: Signature, head: Buffer): boolean {
  switch (signature) {
    case 'pdf':
      return head.subarray(0, 1024).includes(Buffer.from('%PDF-'));
    case 'jpeg':
      return head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
    case 'png':
      return head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    case 'webp':
      return head.length >= 12 && head.subarray(0, 4).toString('latin1') === 'RIFF' && head.subarray(8, 12).toString('latin1') === 'WEBP';
    case 'gif':
      return head.length >= 6 && ['GIF87a', 'GIF89a'].includes(head.subarray(0, 6).toString('latin1'));
    case 'zip':
      return head.length >= 4 && head[0] === 0x50 && head[1] === 0x4b && [0x03, 0x05, 0x07].includes(head[2] ?? -1);
  }
}

/** Throws 415 (`UPLOAD_CONTENT_MISMATCH`) when the file's bytes do not match its claimed MIME type. */
export async function assertSignatureMatchesMime(filePath: string, mimeType: string): Promise<void> {
  const signature = MIME_SIGNATURE[mimeType.toLowerCase()];
  if (!signature) return;
  const handle = await open(filePath, 'r');
  try {
    const head = Buffer.alloc(1024);
    const { bytesRead } = await handle.read(head, 0, head.length, 0);
    if (bytesRead === 0 || !matches(signature, head.subarray(0, bytesRead))) {
      throw new AppError('UPLOAD_CONTENT_MISMATCH', 'The file content does not match its declared type.', 415);
    }
  } finally {
    await handle.close();
  }
}

/** Rejects PDF files containing embedded JavaScript, Launch actions, or embedded files/RichMedia. */
export async function assertPdfHasNoActiveContent(filePath: string): Promise<void> {
  const handle = await open(filePath, 'r');
  try {
    const info = await handle.stat();
    const toRead = Math.min(info.size, PDF_SCAN_MAX_BYTES);
    const buf = Buffer.allocUnsafe(toRead);
    const { bytesRead } = await handle.read(buf, 0, toRead, 0);
    const slice = buf.subarray(0, bytesRead);
    for (const token of PDF_DANGEROUS_TOKENS) {
      let idx = slice.indexOf(token);
      while (idx !== -1) {
        const nextByte = slice[idx + token.length];
        // Require delimiter after PDF name token (/JS followed by non-letter so /JSState isn't falsely matched)
        const isLetter =
          nextByte !== undefined &&
          ((nextByte >= 0x41 && nextByte <= 0x5a) || (nextByte >= 0x61 && nextByte <= 0x7a));
        if (!isLetter) {
          throw new AppError(
            'UPLOAD_ACTIVE_CONTENT_FORBIDDEN',
            'PDF files containing JavaScript, launch actions, or embedded executables/files are not allowed.',
            415,
          );
        }
        idx = slice.indexOf(token, idx + token.length);
      }
    }
  } finally {
    await handle.close();
  }
}

/**
 * Inspects a ZIP/XLSX archive's central directory without decompressing entries to prevent ZIP bombs.
 */
export async function assertSafeZipArchive(
  filePath: string,
  limits: { maxEntries?: number; maxUncompressedBytes?: number } = {},
): Promise<void> {
  const maxEntries = limits.maxEntries ?? MAX_ZIP_ENTRIES_DEFAULT;
  const maxUncompressedBytes = limits.maxUncompressedBytes ?? MAX_ZIP_UNCOMPRESSED_BYTES_DEFAULT;

  const handle = await open(filePath, 'r');
  try {
    const info = await handle.stat();
    if (info.size < 22) {
      throw new AppError('UPLOAD_MALICIOUS_ARCHIVE', 'The archive file is truncated or malformed.', 415);
    }
    const tailLen = Math.min(info.size, 65_557);
    const tail = Buffer.alloc(tailLen);
    await handle.read(tail, 0, tailLen, info.size - tailLen);

    let eocdOffset = -1;
    for (let i = tailLen - 22; i >= 0; i--) {
      if (tail.readUInt32LE(i) === 0x06054b50) {
        eocdOffset = i;
        break;
      }
    }
    if (eocdOffset < 0) {
      throw new AppError('UPLOAD_MALICIOUS_ARCHIVE', 'Invalid ZIP archive structure.', 415);
    }

    const totalEntries = tail.readUInt16LE(eocdOffset + 10);
    if (totalEntries > maxEntries) {
      throw new AppError(
        'UPLOAD_MALICIOUS_ARCHIVE',
        `Archive exceeds maximum allowed entry count (${maxEntries}).`,
        415,
      );
    }

    const cdSize = tail.readUInt32LE(eocdOffset + 12);
    const cdOffset = tail.readUInt32LE(eocdOffset + 16);
    if (cdOffset + cdSize > info.size || cdSize > 4 * 1024 * 1024) {
      throw new AppError('UPLOAD_MALICIOUS_ARCHIVE', 'Archive central directory exceeds safe bounds.', 415);
    }

    const cd = Buffer.alloc(cdSize);
    await handle.read(cd, 0, cdSize, cdOffset);

    let ptr = 0;
    let totalUncompressed = 0;
    let counted = 0;
    while (ptr + 46 <= cd.length) {
      if (cd.readUInt32LE(ptr) !== 0x02014b50) {
        throw new AppError('UPLOAD_MALICIOUS_ARCHIVE', 'Malformed archive entry header.', 415);
      }
      const uncompressedSize = cd.readUInt32LE(ptr + 24);
      const nameLen = cd.readUInt16LE(ptr + 28);
      const extraLen = cd.readUInt16LE(ptr + 30);
      const commentLen = cd.readUInt16LE(ptr + 32);
      const entryName = cd.subarray(ptr + 46, ptr + 46 + nameLen).toString('utf8');
      if (entryName.includes('..') || path.isAbsolute(entryName)) {
        throw new AppError('UPLOAD_MALICIOUS_ARCHIVE', 'Archive contains unsafe entry paths.', 415);
      }
      totalUncompressed += uncompressedSize;
      if (totalUncompressed > maxUncompressedBytes) {
        throw new AppError(
          'UPLOAD_MALICIOUS_ARCHIVE',
          `Archive uncompressed size exceeds safe limit (${Math.round(maxUncompressedBytes / 1048576)} MiB).`,
          415,
        );
      }
      counted++;
      if (counted > maxEntries) {
        throw new AppError('UPLOAD_MALICIOUS_ARCHIVE', 'Archive exceeds maximum allowed entries.', 415);
      }
      ptr += 46 + nameLen + extraLen + commentLen;
    }
  } finally {
    await handle.close();
  }
}

/** Validates CAD file magic bytes (.dwg AC10xx, ASCII .dxf SECTION/0, .dwf header/ZIP). */
export async function assertCadSignature(filePath: string, originalName: string): Promise<void> {
  const ext = path.extname(originalName).toLowerCase();
  if (!CAD_EXTENSIONS.has(ext)) return;
  const handle = await open(filePath, 'r');
  try {
    const head = Buffer.alloc(512);
    const { bytesRead } = await handle.read(head, 0, head.length, 0);
    if (bytesRead === 0) {
      throw new AppError('UPLOAD_CONTENT_MISMATCH', 'Empty CAD file is not allowed.', 415);
    }
    const text = head.subarray(0, bytesRead).toString('latin1');
    if (ext === '.dwg') {
      if (!/^AC10\d\d/.test(text)) {
        throw new AppError('UPLOAD_CONTENT_MISMATCH', 'Invalid DWG header signature.', 415);
      }
      return;
    }
    if (ext === '.dxf') {
      const isBinaryDxf = text.startsWith('AutoCAD Binary DXF');
      const isAsciiDxf = text.includes('SECTION') || /^\s*0\r?\n/.test(text);
      if (!isBinaryDxf && !isAsciiDxf) {
        throw new AppError('UPLOAD_CONTENT_MISMATCH', 'Invalid DXF drawing structure.', 415);
      }
      return;
    }
    if (ext === '.dwf') {
      const isDwfAscii = text.startsWith('(DWF');
      const isZip = bytesRead >= 4 && head[0] === 0x50 && head[1] === 0x4b;
      if (!isDwfAscii && !isZip) {
        throw new AppError('UPLOAD_CONTENT_MISMATCH', 'Invalid DWF file signature.', 415);
      }
    }
  } finally {
    await handle.close();
  }
}

export type AvScanResult = { clean: true } | { clean: false; reason: string };

/**
 * Pluggable antivirus scan hook. In `disabled` mode (default unless ClamAV is provisioned),
 * passes cleanly without pretending to scan; in `clamav` mode invokes `clamdscan --no-summary`.
 */
export async function scanFile(
  filePath: string,
  mode: 'disabled' | 'clamav' | 'hook' = env.UPLOAD_AV_MODE,
): Promise<AvScanResult> {
  if (mode === 'disabled' || mode === 'hook') {
    return { clean: true };
  }
  try {
    await execFileAsync('clamdscan', ['--no-summary', filePath], { timeout: 15_000 });
    return { clean: true };
  } catch (error) {
    const err = error as { code?: number | string; stdout?: string; stderr?: string };
    if (err.code === 1) {
      return { clean: false, reason: 'Antivirus scan flagged malware in uploaded file.' };
    }
    throw new AppError('UPLOAD_SCANNER_UNAVAILABLE', 'File antivirus scanner is currently unavailable.', 503);
  }
}

/** Streams file contents through SHA-256 without buffering multi-megabyte CAD files in RAM. */
export async function computeFileSha256(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    const stream = createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

/**
 * Full server-side content safety pipeline run on every staged file before returning from upload middleware.
 */
export async function assertUploadContentSafe(
  filePath: string,
  mimeType: string,
  originalName: string,
): Promise<void> {
  const lowerMime = mimeType.toLowerCase();
  const ext = path.extname(originalName).toLowerCase();

  await assertSignatureMatchesMime(filePath, mimeType);

  if (lowerMime === 'application/pdf') {
    await assertPdfHasNoActiveContent(filePath);
  } else if (
    lowerMime === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' ||
    lowerMime === 'application/zip' ||
    lowerMime === 'application/x-zip-compressed' ||
    ext === '.xlsx' ||
    ext === '.zip'
  ) {
    await assertSignatureMatchesMime(filePath, 'application/zip');
    await assertSafeZipArchive(filePath);
  } else if (CAD_EXTENSIONS.has(ext)) {
    await assertCadSignature(filePath, originalName);
  }

  const avResult = await scanFile(filePath);
  if (!avResult.clean) {
    throw new AppError('UPLOAD_MALWARE_DETECTED', avResult.reason, 415);
  }
}
