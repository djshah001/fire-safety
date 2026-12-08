import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  assertPdfHasNoActiveContent,
  assertSafeZipArchive,
  assertSignatureMatchesMime,
  assertUploadContentSafe,
  canonicalExtension,
  normalizeDisplayFilename,
} from './fileSignature.js';

let dir: string;
beforeAll(async () => { dir = await mkdtemp(path.join(os.tmpdir(), 'sig-')); });
afterAll(async () => { await rm(dir, { recursive: true, force: true }); });

const write = async (name: string, bytes: Buffer | string) => {
  const file = path.join(dir, name);
  await writeFile(file, bytes);
  return file;
};

describe('canonicalExtension', () => {
  it('ignores the client extension when the MIME type fixes it', () => {
    expect(canonicalExtension('application/pdf', 'evil.html')).toBe('.pdf');
    expect(canonicalExtension('image/png', 'x.svg')).toBe('.png');
  });
  it('keeps only allow-listed client extensions for other types', () => {
    expect(canonicalExtension('application/octet-stream', 'Plan.DWG')).toBe('.dwg');
    expect(canonicalExtension('application/octet-stream', 'x.html')).toBe('');
    expect(canonicalExtension('application/octet-stream', 'noext')).toBe('');
  });
});

describe('assertSignatureMatchesMime', () => {
  it('accepts real PDF, PNG, JPEG, WebP and ZIP/xlsx content', async () => {
    await assertSignatureMatchesMime(await write('a.pdf', '%PDF-1.7\n...'), 'application/pdf');
    await assertSignatureMatchesMime(await write('a.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])), 'image/png');
    await assertSignatureMatchesMime(await write('a.jpg', Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0])), 'image/jpeg');
    await assertSignatureMatchesMime(await write('a.webp', Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP')])), 'image/webp');
    await assertSignatureMatchesMime(await write('a.xlsx', Buffer.from([0x50, 0x4b, 0x03, 0x04, 0])), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  });
  it('rejects HTML/script disguised as a PDF or image, and empty files', async () => {
    await expect(assertSignatureMatchesMime(await write('b.pdf', '<html><script>alert(1)</script>'), 'application/pdf')).rejects.toMatchObject({ code: 'UPLOAD_CONTENT_MISMATCH' });
    await expect(assertSignatureMatchesMime(await write('b.png', '<svg onload=alert(1)>'), 'image/png')).rejects.toMatchObject({ code: 'UPLOAD_CONTENT_MISMATCH' });
    await expect(assertSignatureMatchesMime(await write('empty.pdf', ''), 'application/pdf')).rejects.toMatchObject({ code: 'UPLOAD_CONTENT_MISMATCH' });
  });
  it('lets types without a known signature through (CAD etc.)', async () => {
    await assertSignatureMatchesMime(await write('c.dwg', 'AC1032'), 'application/octet-stream');
  });
});

describe('active content, archive bounds, CAD signatures, and filename normalization', () => {
  it('rejects PDFs containing JavaScript, Launch actions, or EmbeddedFiles with 415', async () => {
    const jsPdf = await write('js.pdf', '%PDF-1.7\n1 0 obj << /JavaScript (app.alert(1)) >> endobj');
    const launchPdf = await write('launch.pdf', '%PDF-1.7\n1 0 obj << /Action /Launch >> endobj');
    const embeddedPdf = await write('emb.pdf', '%PDF-1.7\n1 0 obj << /Names << /EmbeddedFiles 2 0 R >> >> endobj');
    const cleanPdf = await write('clean.pdf', '%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj');

    await expect(assertPdfHasNoActiveContent(jsPdf)).rejects.toMatchObject({
      code: 'UPLOAD_ACTIVE_CONTENT_FORBIDDEN',
      statusCode: 415,
    });
    await expect(assertPdfHasNoActiveContent(launchPdf)).rejects.toMatchObject({
      code: 'UPLOAD_ACTIVE_CONTENT_FORBIDDEN',
      statusCode: 415,
    });
    await expect(assertPdfHasNoActiveContent(embeddedPdf)).rejects.toMatchObject({
      code: 'UPLOAD_ACTIVE_CONTENT_FORBIDDEN',
      statusCode: 415,
    });
    await assertPdfHasNoActiveContent(cleanPdf);
  });

  it('validates valid xlsx archives and rejects entry/size zip bombs', async () => {
    const wb = new ExcelJS.Workbook();
    wb.addWorksheet('Sheet1').addRow(['Hello', 'World']);
    const validXlsx = await write('ok.xlsx', Buffer.from(await wb.xlsx.writeBuffer()));
    await assertSafeZipArchive(validXlsx);
    await expect(assertSafeZipArchive(validXlsx, { maxEntries: 1 })).rejects.toMatchObject({
      code: 'UPLOAD_MALICIOUS_ARCHIVE',
      statusCode: 415,
    });
    await expect(assertSafeZipArchive(validXlsx, { maxUncompressedBytes: 10 })).rejects.toMatchObject({
      code: 'UPLOAD_MALICIOUS_ARCHIVE',
      statusCode: 415,
    });
  });

  it('validates CAD headers (DWG/DXF) and sanitizes display filenames', async () => {
    const goodDwg = await write('good.dwg', 'AC1032\x00\x00');
    const badDwg = await write('bad.dwg', '<html><script>alert(1)</script></html>');
    await assertUploadContentSafe(goodDwg, 'application/octet-stream', 'plan.dwg');
    await expect(assertUploadContentSafe(badDwg, 'application/octet-stream', 'plan.dwg')).rejects.toMatchObject({
      code: 'UPLOAD_CONTENT_MISMATCH',
      statusCode: 415,
    });

    expect(normalizeDisplayFilename('../../evil\x00\nname.pdf')).toBe('evil_name.pdf');
    expect(normalizeDisplayFilename('...hidden.pdf')).toBe('hidden.pdf');
  });
});
