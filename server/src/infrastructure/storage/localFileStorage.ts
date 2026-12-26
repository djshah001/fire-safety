import { randomUUID } from 'node:crypto';
import { createReadStream, mkdirSync } from 'node:fs';
import { constants } from 'node:fs';
import {
  access,
  lstat,
  mkdir,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  statfs,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import multer from 'multer';
import { env } from '../../config/env.js';
import { AppError } from '../../core/errors/appError.js';
import { logger } from '../../core/logger/logger.js';
import {
  assertUploadContentSafe,
  canonicalExtension,
  normalizeDisplayFilename,
} from './fileSignature.js';
import { STAGING_DIR, TRASH_DIR } from './fileSweep.js';
import { UPLOAD_POLICIES, type UploadPolicyKey } from './uploads.config.js';

const uploadRoot = path.resolve(env.UPLOAD_ROOT);
const stagingRoot = path.join(uploadRoot, STAGING_DIR);
const trashRoot = path.join(uploadRoot, TRASH_DIR);
const LEGACY_FLAT_KEY_REGEX = /^[a-f0-9-]{36}(?:\.[a-z0-9]{1,10})?$/i;
const SUBFOLDER_KEY_REGEX =
  /^[A-Za-z0-9_-]{1,64}\/(leads|opportunities|design|surveys|quotations|boq_imports|procurement|store_challans|execution|quality_handover|finance|amc|hr_kyc|hr_attendance|hr_leave|hr_payslips)\/(?:\d{4}-\d{2}_)?[a-f0-9-]{36}(?:\.[a-z0-9]{1,10})?$/i;

const ROOT_ID_FILENAME = '.root-id';

const SAFE_INLINE_MIMES: ReadonlySet<string> = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
]);

// Per-actor upload concurrency and rolling 24-hour quota counters
const activeUploadCounts = new Map<string, number>();
const dailyUploadUsage = new Map<string, { windowStartMs: number; files: number; bytes: number }>();

function getUploadActorKey(request: Request): string {
  const maybePrincipal = (request as { principal?: { userId?: string } }).principal;
  if (maybePrincipal?.userId) return `user:${maybePrincipal.userId}`;
  return `ip:${request.ip || 'unknown'}`;
}

function consumeDailyQuota(actorKey: string, fileCount: number, byteCount: number) {
  const now = Date.now();
  const windowMs = 24 * 60 * 60 * 1_000;
  let usage = dailyUploadUsage.get(actorKey);
  if (!usage || now - usage.windowStartMs >= windowMs) {
    usage = { windowStartMs: now, files: 0, bytes: 0 };
  }
  if (
    usage.files + fileCount > env.UPLOAD_USER_DAILY_QUOTA_FILES ||
    usage.bytes + byteCount > env.UPLOAD_USER_DAILY_QUOTA_BYTES
  ) {
    throw new AppError(
      'UPLOAD_QUOTA_EXCEEDED',
      'Daily upload quota exceeded. Please try again later or contact your administrator.',
      429,
    );
  }
  usage.files += fileCount;
  usage.bytes += byteCount;
  dailyUploadUsage.set(actorKey, usage);
}

/** Ensures `UPLOAD_ROOT` exists, is writable, shares a filesystem with `.staging`, and matches `.root-id`. */
export async function ensureUploadRoot(customRoot?: string) {
  const root = path.resolve(customRoot ?? env.UPLOAD_ROOT);
  const staging = path.join(root, STAGING_DIR);
  const trash = path.join(root, TRASH_DIR);

  await mkdir(root, { recursive: true });
  await mkdir(staging, { recursive: true });
  await mkdir(trash, { recursive: true });

  await Promise.all([
    access(root, constants.R_OK | constants.W_OK),
    access(staging, constants.R_OK | constants.W_OK),
  ]);

  const probeName = `.write-probe-${process.pid}-${randomUUID()}`;
  const rootProbe = path.join(root, probeName);
  const stagingProbe = path.join(staging, probeName);
  await writeFile(rootProbe, 'ok');
  await rm(rootProbe, { force: true });
  await writeFile(stagingProbe, 'ok');
  await rm(stagingProbe, { force: true });

  const [rootStat, stagingStat] = await Promise.all([stat(root), stat(staging)]);
  if (rootStat.dev !== stagingStat.dev) {
    throw new AppError(
      'STORAGE_FILESYSTEM_MISMATCH',
      'UPLOAD_ROOT and .staging must reside on the same filesystem for atomic file commits.',
      500,
    );
  }

  const rootIdPath = path.join(root, ROOT_ID_FILENAME);
  const expectedKey = env.COMPANY_PROFILE_KEY;
  try {
    const existingRaw = await readFile(rootIdPath, 'utf8');
    let storedKey = '';
    try {
      const parsed = JSON.parse(existingRaw) as { companyProfileKey?: string };
      storedKey = typeof parsed.companyProfileKey === 'string' ? parsed.companyProfileKey.trim() : '';
    } catch {
      storedKey = existingRaw.trim();
    }
    if (storedKey && storedKey !== expectedKey) {
      throw new AppError(
        'UPLOAD_ROOT_PROFILE_MISMATCH',
        `UPLOAD_ROOT belongs to company profile "${storedKey}" and cannot be used by "${expectedKey}".`,
        500,
      );
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      try {
        await writeFile(
          rootIdPath,
          JSON.stringify({ companyProfileKey: expectedKey, createdAt: new Date().toISOString() }) + '\n',
          { flag: 'wx' },
        );
      } catch (writeErr) {
        if ((writeErr as NodeJS.ErrnoException).code !== 'EEXIST') throw writeErr;
      }
    } else {
      throw error;
    }
  }
}

export async function assertSufficientDiskSpace(requiredBytes: number, rootPath = uploadRoot) {
  try {
    await mkdir(rootPath, { recursive: true });
    const stats = await statfs(rootPath);
    const freeBytes = Number(stats.bavail) * Number(stats.bsize);
    if (freeBytes < env.UPLOAD_MIN_FREE_BYTES + requiredBytes) {
      throw new AppError(
        'UPLOAD_STORAGE_FULL',
        'Insufficient server storage capacity available for this upload.',
        507,
      );
    }
  } catch (error) {
    if (error instanceof AppError) throw error;
    logger.warn({ err: error }, 'Could not inspect filesystem free space via statfs');
  }
}

/** The stored extension comes from a server-side allowlist, never directly from the client file name. */
function generatedFilename(file: { originalname: string; mimetype: string }) {
  return `${randomUUID()}${canonicalExtension(file.mimetype, file.originalname)}`;
}

const stagingDiskStorage = multer.diskStorage({
  destination: (_request, _file, callback) => {
    try {
      mkdirSync(stagingRoot, { recursive: true });
      callback(null, stagingRoot);
    } catch (error) {
      callback(error as Error, stagingRoot);
    }
  },
  filename: (_request, file, callback) => callback(null, generatedFilename(file)),
});

export type UploadedFileLike = { path: string; mimetype: string; originalname: string; filename: string; size?: number };

function collectUploadedFiles(request: Request): UploadedFileLike[] {
  const found: UploadedFileLike[] = [];
  const single = (request as { file?: UploadedFileLike }).file;
  if (single) found.push(single);
  const many = (request as { files?: UploadedFileLike[] | Record<string, UploadedFileLike[]> }).files;
  if (Array.isArray(many)) found.push(...many);
  else if (many) for (const group of Object.values(many)) found.push(...group);
  return found;
}

/** Normalizes display names, verifies magic bytes + active content + AV hook, and cleans up on error or abort. */
function withHardenedPipeline(
  handler: RequestHandler,
  options: {
    maxFileBytes: number;
    maxFileBytesByExtension?: Readonly<Record<string, number>>;
    maxFiles: number;
    allowedExtensions?: readonly string[];
    preValidate?: (request: Request) => Promise<void> | void;
  },
): RequestHandler {
  const allowedExtSet = options.allowedExtensions
    ? new Set(options.allowedExtensions.map((e) => e.toLowerCase()))
    : undefined;
  const effectiveMaxDiskBytes = options.maxFileBytesByExtension
    ? Math.max(options.maxFileBytes, ...Object.values(options.maxFileBytesByExtension))
    : options.maxFileBytes;

  return (request: Request, response: Response, next: NextFunction) => {
    const actorKey = getUploadActorKey(request);
    const currentConcurrent = activeUploadCounts.get(actorKey) ?? 0;
    if (currentConcurrent >= env.UPLOAD_USER_MAX_CONCURRENT) {
      next(
        new AppError(
          'UPLOAD_CONCURRENCY_EXCEEDED',
          'Too many simultaneous uploads in progress. Please wait for an active upload to finish.',
          429,
        ),
      );
      return;
    }

    activeUploadCounts.set(actorKey, currentConcurrent + 1);
    let released = false;
    const releaseConcurrency = () => {
      if (released) return;
      released = true;
      const count = activeUploadCounts.get(actorKey) ?? 1;
      if (count <= 1) activeUploadCounts.delete(actorKey);
      else activeUploadCounts.set(actorKey, count - 1);
    };

    const cleanupStagedFiles = () => {
      const files = collectUploadedFiles(request);
      if (files.length === 0) return;
      void Promise.all(files.map((f) => rm(f.path, { force: true }).catch(() => undefined)));
    };

    response.once('close', () => {
      releaseConcurrency();
      if (!response.writableEnded) {
        cleanupStagedFiles();
      }
    });
    response.once('finish', releaseConcurrency);

    void (async () => {
      if (options.preValidate) {
        await options.preValidate(request);
      }
      await assertSufficientDiskSpace(effectiveMaxDiskBytes);
    })().then(
      () => {
        handler(request, response, (multerError?: unknown) => {
          if (multerError) {
            cleanupStagedFiles();
            releaseConcurrency();
            next(multerError);
            return;
          }
          const files = collectUploadedFiles(request);
          void (async () => {
            try {
              const totalBytes = files.reduce((sum, f) => sum + (f.size ?? 0), 0);
              consumeDailyQuota(actorKey, files.length, totalBytes);
              for (const file of files) {
                if (file.originalname.includes('\0')) {
                  throw new AppError('VALIDATION_ERROR', 'Invalid null byte in file name.', 400);
                }
                file.originalname = normalizeDisplayFilename(file.originalname);
                const ext = path.extname(file.originalname).toLowerCase();
                if (allowedExtSet) {
                  const canonical = canonicalExtension(file.mimetype, file.originalname);
                  if (!allowedExtSet.has(ext) && (!canonical || !allowedExtSet.has(canonical))) {
                    throw new AppError(
                      'UPLOAD_TYPE_NOT_ALLOWED',
                      'This file extension is not permitted for this upload.',
                      415,
                    );
                  }
                }
                const perExtLimit = options.maxFileBytesByExtension?.[ext] ?? options.maxFileBytes;
                if ((file.size ?? 0) > perExtLimit) {
                  const limitMiB = Math.round(perExtLimit / (1024 * 1024));
                  throw new AppError(
                    'UPLOAD_TOO_LARGE',
                    `The uploaded file exceeds the maximum allowed size (${limitMiB} MiB for ${ext || 'this file type'}).`,
                    413,
                  );
                }
                await assertUploadContentSafe(file.path, file.mimetype, file.originalname);
              }
            } catch (failure) {
              cleanupStagedFiles();
              releaseConcurrency();
              throw failure;
            }
          })().then(
            () => next(),
            (failure: unknown) => next(failure),
          );
        });
      },
      (preErr: unknown) => {
        releaseConcurrency();
        next(preErr);
      },
    );
  };
}

export function createPrivateUpload(options: {
  policy?: UploadPolicyKey;
  allowedMimeTypes?: ReadonlySet<string>;
  allowedExtensions?: readonly string[];
  maxFileBytes?: number;
  maxFileBytesByExtension?: Readonly<Record<string, number>>;
  maxFiles?: number;
  preValidate?: (request: Request) => Promise<void> | void;
}) {
  const policySpec = options.policy ? UPLOAD_POLICIES[options.policy] : undefined;
  const allowedMimeTypes = options.allowedMimeTypes ?? policySpec?.allowedMimeTypes;
  const allowedExtensions = options.allowedExtensions ?? policySpec?.allowedExtensions;
  const maxFileBytes = options.maxFileBytes ?? policySpec?.maxFileBytes ?? 20 * 1024 * 1024;
  const maxFileBytesByExtension = options.maxFileBytesByExtension ?? policySpec?.maxFileBytesByExtension;
  const maxFiles = options.maxFiles ?? policySpec?.maxFiles ?? 1;
  const multerFileSizeLimit = maxFileBytesByExtension
    ? Math.max(maxFileBytes, ...Object.values(maxFileBytesByExtension))
    : maxFileBytes;

  if (!allowedMimeTypes) {
    throw new Error('createPrivateUpload requires either `policy` or `allowedMimeTypes`.');
  }

  const instance = multer({
    storage: stagingDiskStorage,
    limits: {
      fileSize: multerFileSizeLimit,
      files: maxFiles,
    },
    fileFilter: (_request, file, callback) => {
      if (file.originalname.includes('\0')) {
        callback(new AppError('VALIDATION_ERROR', 'Invalid null byte in file name.', 400));
        return;
      }
      const ext = path.extname(file.originalname).toLowerCase();
      const mimeLower = file.mimetype.toLowerCase();
      const allowedSet =
        allowedExtensions && allowedExtensions.length > 0
          ? new Set(allowedExtensions.map((e) => e.toLowerCase()))
          : undefined;
      const isCadFallback =
        ['.dwg', '.dxf', '.dwf'].includes(ext) &&
        (!allowedSet || allowedSet.has(ext)) &&
        (mimeLower === '' || mimeLower === 'application/octet-stream' || allowedMimeTypes.has(file.mimetype));

      if (!isCadFallback && !allowedMimeTypes.has(file.mimetype)) {
        callback(
          new AppError(
            'UPLOAD_TYPE_NOT_ALLOWED',
            'This file type is not allowed for this upload.',
            415,
          ),
        );
        return;
      }
      if (
        mimeLower === 'application/octet-stream' &&
        ['.pdf', '.jpg', '.jpeg', '.png', '.webp', '.gif'].includes(ext)
      ) {
        callback(
          new AppError(
            'UPLOAD_TYPE_NOT_ALLOWED',
            'This file extension requires its standard media type.',
            415,
          ),
        );
        return;
      }
      if (allowedSet) {
        const canonical = canonicalExtension(file.mimetype, file.originalname);
        if (!allowedSet.has(ext) && (!canonical || !allowedSet.has(canonical))) {
          callback(
            new AppError(
              'UPLOAD_TYPE_NOT_ALLOWED',
              'This file extension is not allowed for this upload.',
              415,
            ),
          );
          return;
        }
      }
      callback(null, true);
    },
  });

  const pipelineCfg = {
    maxFileBytes,
    maxFileBytesByExtension,
    maxFiles,
    allowedExtensions,
    preValidate: options.preValidate,
  };

  return {
    single: (field: string) => withHardenedPipeline(instance.single(field), pipelineCfg),
    array: (field: string, maxCount?: number) =>
      withHardenedPipeline(instance.array(field, maxCount), pipelineCfg),
    fields: (specs: readonly multer.Field[]) =>
      withHardenedPipeline(instance.fields(specs), pipelineCfg),
    any: () => withHardenedPipeline(instance.any(), pipelineCfg),
    none: () => instance.none(),
  };
}

/** Resolves a staged upload strictly inside `<UPLOAD_ROOT>/.staging/<uuid>[.ext]`. */
export function resolveStagedFile(filename: string): string {
  if (
    !filename ||
    filename.includes('/') ||
    filename.includes('\\') ||
    filename.includes('\0') ||
    filename.includes('..') ||
    !LEGACY_FLAT_KEY_REGEX.test(filename)
  ) {
    throw new AppError('INVALID_STORAGE_KEY', 'The staged file identifier is invalid.', 400);
  }
  const resolved = path.resolve(stagingRoot, filename);
  const relative = path.relative(stagingRoot, resolved);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new AppError('INVALID_STORAGE_KEY', 'The staged file identifier escapes staging root.', 400);
  }
  return resolved;
}

/** Resolves a committed private file inside `UPLOAD_ROOT`. Never resolves `.staging/` or `.trash/`. */
export function resolvePrivateFile(storageName: string) {
  if (
    !storageName ||
    storageName.includes('\\') ||
    storageName.includes('\0') ||
    storageName.length > 255 ||
    storageName.includes('..') ||
    (!LEGACY_FLAT_KEY_REGEX.test(storageName) && !SUBFOLDER_KEY_REGEX.test(storageName))
  ) {
    throw new AppError('INVALID_STORAGE_KEY', 'The stored file identifier is invalid.', 400);
  }

  const resolved = path.resolve(uploadRoot, storageName);
  const relative = path.relative(uploadRoot, resolved);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new AppError('INVALID_STORAGE_KEY', 'The stored file identifier is invalid.', 400);
  }
  return resolved;
}

/** Atomically promotes a staged `.staging/<uuid>[.ext]` upload to committed flat `<UPLOAD_ROOT>/<uuid>[.ext]`. */
export async function commitStagedFileToFlat(filename: string): Promise<string> {
  const stagedPath = resolveStagedFile(filename);
  const stagedInfo = await lstat(stagedPath).catch(() => null);
  if (!stagedInfo || stagedInfo.isSymbolicLink() || !stagedInfo.isFile()) {
    throw new AppError('STORAGE_FILE_MISSING', 'The uploaded staged file is no longer available.', 400);
  }
  const finalPath = resolvePrivateFile(filename);
  await rename(stagedPath, finalPath);
  return filename;
}

export async function removePrivateFile(storageName: string) {
  await rm(resolvePrivateFile(storageName), { force: true });
  const staged = path.resolve(stagingRoot, path.basename(storageName));
  if (LEGACY_FLAT_KEY_REGEX.test(path.basename(storageName))) {
    await rm(staged, { force: true }).catch(() => undefined);
  }
}

export async function removeStagedFile(filename: string) {
  await rm(resolveStagedFile(filename), { force: true });
}

function buildContentDisposition(inline: boolean, originalName: string): string {
  const cleaned = normalizeDisplayFilename(originalName);
  const asciiFallback = cleaned.replace(/[^\x20-\x7e]|["\\;]/g, '_') || 'download';
  const encoded = encodeURIComponent(cleaned).replace(
    /['()*!]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  const kind = inline ? 'inline' : 'attachment';
  return `${kind}; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}

/**
 * Hardened file streaming responder for all download and inline-preview routes:
 * validates storage key/path against symlinks & root escape, prevents caching/sniffing, enforces
 * sandboxed CSP for safe inline previews (PDF/PNG/JPEG/WebP), and streams via Node `pipeline`.
 */
export async function sendPrivateFile(
  _request: Request,
  response: Response,
  options: {
    storageName?: string;
    filePath?: string;
    mimeType: string;
    originalName: string;
    inline?: boolean;
    cacheControl?: string;
  },
): Promise<void> {
  const targetPath = options.storageName
    ? resolvePrivateFile(options.storageName)
    : path.resolve(options.filePath ?? '');

  if (!targetPath) {
    throw new AppError('INVALID_STORAGE_KEY', 'The requested file path is invalid.', 400);
  }

  const [realRoot, targetStat, realTarget] = await Promise.all([
    realpath(uploadRoot),
    lstat(targetPath).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new AppError('NOT_FOUND', 'Requested file was not found.', 404);
      }
      throw error;
    }),
    realpath(targetPath).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new AppError('NOT_FOUND', 'Requested file was not found.', 404);
      }
      throw error;
    }),
  ]);

  if (targetStat.isSymbolicLink() || !targetStat.isFile()) {
    throw new AppError('INVALID_STORAGE_KEY', 'The requested file cannot be served.', 400);
  }

  const rel = path.relative(realRoot, realTarget);
  if (
    !rel ||
    rel.startsWith('..') ||
    path.isAbsolute(rel) ||
    rel.startsWith(`${STAGING_DIR}${path.sep}`) ||
    rel.startsWith(`${TRASH_DIR}${path.sep}`)
  ) {
    throw new AppError('INVALID_STORAGE_KEY', 'Requested file escapes authorized storage root.', 400);
  }

  const normalizedMime = options.mimeType.toLowerCase();
  const allowInline = Boolean(options.inline && SAFE_INLINE_MIMES.has(normalizedMime));

  response.status(200);
  response.setHeader('Content-Type', options.mimeType);
  response.setHeader('Content-Length', String(targetStat.size));
  response.setHeader('Content-Disposition', buildContentDisposition(allowInline, options.originalName));
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Cache-Control', options.cacheControl ?? 'private, no-store');
  if (allowInline) {
    response.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; img-src 'self'; object-src 'self'; frame-ancestors 'self'; sandbox",
    );
  }

  try {
    await pipeline(createReadStream(realTarget), response);
  } catch (error) {
    const err = error as NodeJS.ErrnoException;
    if (err.code === 'ERR_STREAM_PREMATURE_CLOSE') {
      return;
    }
    throw error;
  }
}

export { trashRoot, uploadRoot };
