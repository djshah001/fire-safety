import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { env } from '../../config/env.js';
import { errorHandler } from '../../core/http/errorHandler.js';
import { createPrivateUpload, ensureUploadRoot, resolvePrivateFile, sendPrivateFile } from './localFileStorage.js';
import { UPLOAD_POLICIES } from './uploads.config.js';

describe('upload hardening, policy endpoint, and storage startup guards', () => {
  let tempRoot = '';

  beforeAll(async () => {
    tempRoot = await mkdtemp(path.join(os.tmpdir(), 'upload-guard-'));
  });

  afterAll(async () => {
    if (tempRoot) await rm(tempRoot, { recursive: true, force: true });
  });

  it('never uses multer.memoryStorage anywhere in server/src', async () => {
    const srcDir = path.resolve(import.meta.dirname, '..', '..');
    async function walk(dir: string): Promise<string[]> {
      const entries = await readdir(dir, { withFileTypes: true });
      const nested = await Promise.all(
        entries.map(async (entry) => {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) return walk(full);
          return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') ? [full] : [];
        }),
      );
      return nested.flat();
    }
    const files = await walk(srcDir);
    const hits = (
      await Promise.all(
        files.map(async (file) => {
          const content = await readFile(file, 'utf8');
          return content.includes('memoryStorage') ? path.relative(srcDir, file) : null;
        }),
      )
    ).filter((hit): hit is string => hit !== null);
    expect(hits).toEqual([]);
  }, 15_000);

  it('exposes sanitized upload policy catalog at GET /api/v1/uploads/policy', async () => {
    const app = createApp({ checkReadiness: async () => undefined });
    const res = await request(app).get('/api/v1/uploads/policy');
    expect(res.status).toBe(200);
    expect(res.body.data.policies).toBeDefined();
    expect(Object.keys(res.body.data.policies).sort()).toEqual(Object.keys(UPLOAD_POLICIES).sort());
    expect(res.body.data.policies.engineeringCad.maxFileBytes).toBe(100 * 1024 * 1024);
    expect(res.body.data.policies.companyLogo.maxFileBytes).toBe(5 * 1024 * 1024);
    expect(res.body.data.policies.companySignature.maxFileBytes).toBe(5 * 1024 * 1024);
    expect(res.body.data.policies.companyStamp.maxFileBytes).toBe(5 * 1024 * 1024);
    expect(res.body.data.quotas.maxConcurrentPerUser).toBe(env.UPLOAD_USER_MAX_CONCURRENT);
  });

  it('creates .staging/.trash/.root-id on startup and fails fast on COMPANY_PROFILE_KEY mismatch', async () => {
    await ensureUploadRoot(tempRoot);
    const marker = JSON.parse(await readFile(path.join(tempRoot, '.root-id'), 'utf8')) as {
      companyProfileKey: string;
    };
    expect(marker.companyProfileKey).toBe(env.COMPANY_PROFILE_KEY);

    // Simulate pointing another company instance at this directory
    const foreignRoot = path.join(tempRoot, 'foreign');
    await ensureUploadRoot(foreignRoot);
    await writeFile(
      path.join(foreignRoot, '.root-id'),
      JSON.stringify({ companyProfileKey: 'kanha_fire_safety' }),
    );
    if (env.COMPANY_PROFILE_KEY !== 'kanha_fire_safety') {
      await expect(ensureUploadRoot(foreignRoot)).rejects.toMatchObject({
        code: 'UPLOAD_ROOT_PROFILE_MISMATCH',
      });
    }
  });

  it('rejects .staging, .trash, and path escapes when resolving private files', () => {
    expect(() => resolvePrivateFile('.staging/00000000-0000-4000-8000-000000000000.pdf')).toThrow();
    expect(() => resolvePrivateFile('.trash/2026-12-06/00000000-0000-4000-8000-000000000000.pdf')).toThrow();
    expect(() => resolvePrivateFile('../secrets.txt')).toThrow();
    expect(() => resolvePrivateFile('Acme/design/file\0.pdf')).toThrow();
  });

  it('returns 413 for oversized files, 415 for disguised/JS PDFs, and runs preValidate BEFORE Multer', async () => {
    let preValidateCalled = 0;
    const upload = createPrivateUpload({
      policy: 'companyLogo',
      preValidate: (req) => {
        preValidateCalled++;
        if (req.headers['x-reject-pre'] === '1') {
          throw new Error('Blocked before Multer');
        }
      },
    });
    const pdfUpload = createPrivateUpload({ policy: 'engineeringPdf' });

    const app = express();
    app.post('/logo', upload.single('file'), (_req, res) => res.json({ ok: true }));
    app.post('/pdf', pdfUpload.single('file'), (_req, res) => res.json({ ok: true }));
    app.get('/dl/:name', async (req, res) => {
      await sendPrivateFile(req, res, {
        storageName: req.params.name,
        mimeType: 'application/pdf',
        originalName: 'doc; "quoted" .pdf',
        inline: true,
      });
    });
    app.use(errorHandler);

    // Pre-validation failure stops before Multer parses multipart
    const preFail = await request(app)
      .post('/logo')
      .set('x-reject-pre', '1')
      .attach('file', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), {
        filename: 'logo.png',
        contentType: 'image/png',
      });
    expect(preFail.status).toBe(500);
    expect(preValidateCalled).toBe(1);

    // Oversized file -> 413 UPLOAD_TOO_LARGE
    const tooBig = await request(app)
      .post('/logo')
      .attach('file', Buffer.alloc(5 * 1024 * 1024 + 64 * 1024, 0xff), {
        filename: 'big.png',
        contentType: 'image/png',
      });
    expect(tooBig.status).toBe(413);
    expect(tooBig.body.error.code).toBe('UPLOAD_TOO_LARGE');

    // Disguised HTML sent as PDF -> 415
    const disguised = await request(app)
      .post('/pdf')
      .attach('file', Buffer.from('<html><script>alert(1)</script></html>'), {
        filename: 'evil.pdf',
        contentType: 'application/pdf',
      });
    expect(disguised.status).toBe(415);
    expect(disguised.body.error.code).toBe('UPLOAD_CONTENT_MISMATCH');

    // PDF containing /JavaScript -> 415
    const jsPdf = await request(app)
      .post('/pdf')
      .attach('file', Buffer.from('%PDF-1.7\n1 0 obj << /JavaScript (alert(1)) >> endobj'), {
        filename: 'js.pdf',
        contentType: 'application/pdf',
      });
    expect(jsPdf.status).toBe(415);
    expect(jsPdf.body.error.code).toBe('UPLOAD_ACTIVE_CONTENT_FORBIDDEN');

    // CAD (.dwg / .dxf) with application/octet-stream or empty MIME fallback -> 200
    const cadUpload = createPrivateUpload({ policy: 'crmAttachment' });
    const cadApp = express();
    cadApp.post('/cad', cadUpload.single('file'), (_req, res) => res.json({ ok: true }));
    cadApp.use(errorHandler);

    const dwgOctet = await request(cadApp)
      .post('/cad')
      .attach('file', Buffer.from('AC1032\x00\x00\x00\x00'), {
        filename: 'floor-plan.dwg',
        contentType: 'application/octet-stream',
      });
    expect(dwgOctet.status).toBe(200);

    const dxfEmptyMime = await request(cadApp)
      .post('/cad')
      .attach('file', Buffer.from('0\nSECTION\n2\nHEADER\n0\nENDSEC\n0\nEOF\n'), {
        filename: 'riser.dxf',
        contentType: '',
      });
    expect(dxfEmptyMime.status).toBe(200);

    // Non-CAD PDF claiming application/octet-stream -> still rejected 415
    const pdfOctet = await request(cadApp)
      .post('/cad')
      .attach('file', Buffer.from('%PDF-1.7\n'), {
        filename: 'disguised.pdf',
        contentType: 'application/octet-stream',
      });
    expect(pdfOctet.status).toBe(415);
    expect(pdfOctet.body.error.code).toBe('UPLOAD_TYPE_NOT_ALLOWED');
  });
});
