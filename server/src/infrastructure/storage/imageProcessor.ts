import { randomUUID } from 'node:crypto';
import { mkdir, open, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { env } from '../../config/env.js';
import { AppError } from '../../core/errors/appError.js';
import { STAGING_DIR } from './fileSweep.js';

export type BrandingImageKind =
  | 'full_letterhead'
  | 'full_footer'
  | 'brochure_page'
  | 'logo'
  | 'signature'
  | 'stamp';

export const BRANDING_IMAGE_BOUNDS: Readonly<
  Record<BrandingImageKind, { width: number; height: number; webpQuality: number }>
> = {
  full_letterhead: { width: 2480, height: 600, webpQuality: 85 },
  full_footer: { width: 2480, height: 350, webpQuality: 85 },
  brochure_page: { width: 1654, height: 2339, webpQuality: 84 },
  logo: { width: 1200, height: 400, webpQuality: 82 },
  signature: { width: 600, height: 250, webpQuality: 82 },
  stamp: { width: 500, height: 500, webpQuality: 82 },
};

export type ProcessedWebpResult = {
  stagedFilename: string;
  stagedPath: string;
  mimeType: 'image/webp';
  width: number;
  height: number;
  sizeBytes: number;
};

/**
 * Checks leading magic bytes directly on disk so spoofed extensions or MIME headers
 * cannot pass into image decoding. Only PNG, JPEG, and WebP are accepted.
 */
export async function detectSupportedImageFormat(
  filePath: string,
): Promise<'png' | 'jpeg' | 'webp' | null> {
  const handle = await open(filePath, 'r');
  try {
    const head = Buffer.alloc(16);
    const { bytesRead } = await handle.read(head, 0, head.length, 0);
    if (bytesRead >= 8 && head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
      return 'png';
    }
    if (bytesRead >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) {
      return 'jpeg';
    }
    if (
      bytesRead >= 12 &&
      head.subarray(0, 4).toString('latin1') === 'RIFF' &&
      head.subarray(8, 12).toString('latin1') === 'WEBP'
    ) {
      return 'webp';
    }
    return null;
  } finally {
    await handle.close();
  }
}

/**
 * Validates magic bytes, resizes proportionally (`fit: 'inside'`, `withoutEnlargement: true`),
 * converts to lossless-alpha WebP (`quality: 82`, `alphaQuality: 90`), writes the processed `.webp`
 * into `.staging/`, and deletes the raw uploaded file cleanly.
 */
export async function processBrandingImageToWebp(
  rawStagedFilePath: string,
  kind: BrandingImageKind,
): Promise<ProcessedWebpResult> {
  const detected = await detectSupportedImageFormat(rawStagedFilePath);
  if (!detected) {
    throw new AppError(
      'INVALID_IMAGE_FILE',
      'Upload a valid PNG, JPEG, or WebP image file.',
      422,
    );
  }

  const bounds = BRANDING_IMAGE_BOUNDS[kind];
  const stagingRoot = path.join(path.resolve(env.UPLOAD_ROOT), STAGING_DIR);
  const outFilename = `${randomUUID()}.webp`;
  const outPath = path.join(stagingRoot, outFilename);

  try {
    const inputBuffer = await readFile(rawStagedFilePath);
    const { data: outputBuffer, info } = await sharp(inputBuffer, {
      failOn: 'error',
      limitInputPixels: 25_000_000,
    })
      .rotate()
      .resize({
        width: bounds.width,
        height: bounds.height,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .webp({
        quality: bounds.webpQuality,
        alphaQuality: 90,
      })
      .toBuffer({ resolveWithObject: true });

    await mkdir(stagingRoot, { recursive: true });
    await writeFile(outPath, outputBuffer);
    const result: ProcessedWebpResult = {
      stagedFilename: outFilename,
      stagedPath: outPath,
      mimeType: 'image/webp',
      width: info.width,
      height: info.height,
      sizeBytes: outputBuffer.byteLength,
    };

    if (path.resolve(rawStagedFilePath) !== path.resolve(outPath)) {
      await rm(rawStagedFilePath, { force: true }).catch(() => undefined);
    }
    return result;
  } catch (err) {
    await rm(outPath, { force: true }).catch(() => undefined);
    if (err instanceof AppError) throw err;
    throw new AppError(
      'INVALID_IMAGE_FILE',
      'Uploaded image could not be decoded or exceeds safe pixel bounds.',
      422,
    );
  }
}
