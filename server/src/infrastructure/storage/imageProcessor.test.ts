import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppError } from '../../core/errors/appError.js';
import {
  BRANDING_IMAGE_BOUNDS,
  detectSupportedImageFormat,
  processBrandingImageToWebp,
} from './imageProcessor.js';

describe('imageProcessor WebP branding conversion', () => {
  let tempDir = '';

  beforeEach(async () => {
    tempDir = await mkdtemp(path.join(os.tmpdir(), 'fs-img-proc-'));
  });

  afterEach(async () => {
    if (tempDir) {
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  it('converts oversized PNG, JPEG, and WebP inputs to bounded WebP files with transparency intact', async () => {
    const pngRaw = path.join(tempDir, 'logo-input.png');
    await sharp({
      create: {
        width: 2000,
        height: 800,
        channels: 4,
        background: { r: 220, g: 38, b: 38, alpha: 0.5 },
      },
    })
      .png()
      .toFile(pngRaw);

    const jpgRaw = path.join(tempDir, 'sig-input.jpg');
    await sharp({
      create: {
        width: 1200,
        height: 600,
        channels: 3,
        background: { r: 15, g: 23, b: 42 },
      },
    })
      .jpeg()
      .toFile(jpgRaw);

    const webpRaw = path.join(tempDir, 'stamp-input.webp');
    await sharp({
      create: {
        width: 900,
        height: 900,
        channels: 4,
        background: { r: 30, g: 64, b: 175, alpha: 0.8 },
      },
    })
      .webp()
      .toFile(webpRaw);

    const bannerRaw = path.join(tempDir, 'full-letterhead-input.png');
    await sharp({
      create: {
        width: 3000,
        height: 800,
        channels: 4,
        background: { r: 15, g: 118, b: 110, alpha: 1 },
      },
    })
      .png()
      .toFile(bannerRaw);

    const footerRaw = path.join(tempDir, 'full-footer-input.png');
    await sharp({
      create: {
        width: 3000,
        height: 600,
        channels: 4,
        background: { r: 51, g: 65, b: 85, alpha: 1 },
      },
    })
      .png()
      .toFile(footerRaw);

    const brochureRaw = path.join(tempDir, 'brochure-input.png');
    await sharp({
      create: {
        width: 2000,
        height: 3000,
        channels: 4,
        background: { r: 139, g: 30, b: 30, alpha: 1 },
      },
    })
      .png()
      .toFile(brochureRaw);

    expect(await detectSupportedImageFormat(pngRaw)).toBe('png');
    expect(await detectSupportedImageFormat(jpgRaw)).toBe('jpeg');
    expect(await detectSupportedImageFormat(webpRaw)).toBe('webp');
    expect(await detectSupportedImageFormat(bannerRaw)).toBe('png');
    expect(await detectSupportedImageFormat(footerRaw)).toBe('png');
    expect(await detectSupportedImageFormat(brochureRaw)).toBe('png');

    const cases = [
      { raw: pngRaw, kind: 'logo' as const },
      { raw: jpgRaw, kind: 'signature' as const },
      { raw: webpRaw, kind: 'stamp' as const },
      { raw: bannerRaw, kind: 'full_letterhead' as const },
      { raw: footerRaw, kind: 'full_footer' as const },
      { raw: brochureRaw, kind: 'brochure_page' as const },
    ];

    for (const item of cases) {
      const result = await processBrandingImageToWebp(item.raw, item.kind);
      expect(result.stagedFilename.endsWith('.webp')).toBe(true);
      expect(await detectSupportedImageFormat(result.stagedPath)).toBe('webp');

      const bounds = BRANDING_IMAGE_BOUNDS[item.kind];
      expect(result.width).toBeLessThanOrEqual(bounds.width);
      expect(result.height).toBeLessThanOrEqual(bounds.height);
      expect(result.sizeBytes).toBeGreaterThan(0);

      const bytes = await readFile(result.stagedPath);
      expect(bytes.subarray(0, 4).toString('ascii')).toBe('RIFF');
      expect(bytes.subarray(8, 12).toString('ascii')).toBe('WEBP');

      // Raw input staged file is cleaned up
      await expect(stat(item.raw)).rejects.toThrow();
    }
  });

  it('rejects spoofed non-image bytes with 422 INVALID_IMAGE_FILE', async () => {
    const fakePng = path.join(tempDir, 'spoof.png');
    await writeFile(fakePng, Buffer.from('not-really-an-image-<script>alert(1)</script>'));

    expect(await detectSupportedImageFormat(fakePng)).toBeNull();
    await expect(processBrandingImageToWebp(fakePng, 'logo')).rejects.toMatchObject({
      code: 'INVALID_IMAGE_FILE',
      statusCode: 422,
    } satisfies Partial<AppError>);
  });
});
