import { randomUUID } from 'node:crypto';
import { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import multer from 'multer';
import { env } from '../../config/env.js';
import { AppError } from '../../core/errors/appError.js';

const uploadRoot = path.resolve(env.UPLOAD_ROOT);
const LEGACY_FLAT_KEY_REGEX = /^[a-f0-9-]{36}(?:\.[a-z0-9]{1,10})?$/i;
const SUBFOLDER_KEY_REGEX =
  /^[A-Za-z0-9_-]{1,64}\/(leads|opportunities|design|surveys|quotations|procurement|store_challans|execution|quality_handover|finance|amc)\/[a-f0-9-]{36}(?:\.[a-z0-9]{1,10})?$/i;

export async function ensureUploadRoot() {
  await mkdir(uploadRoot, { recursive: true });
}

function generatedFilename(originalName: string) {
  const extension = path.extname(originalName).toLowerCase();
  const safeExtension = /^\.[a-z0-9]{1,10}$/.test(extension) ? extension : '';
  return `${randomUUID()}${safeExtension}`;
}

const diskStorage = multer.diskStorage({
  destination: uploadRoot,
  filename: (_request, file, callback) => callback(null, generatedFilename(file.originalname)),
});

export function createPrivateUpload(options: {
  allowedMimeTypes: ReadonlySet<string>;
  maxFileBytes: number;
  maxFiles?: number;
}) {
  return multer({
    storage: diskStorage,
    limits: {
      fileSize: options.maxFileBytes,
      files: options.maxFiles ?? 1,
    },
    fileFilter: (_request, file, callback) => {
      if (!options.allowedMimeTypes.has(file.mimetype)) {
        callback(new AppError('UPLOAD_TYPE_NOT_ALLOWED', 'This file type is not allowed for this upload.', 422));
        return;
      }
      callback(null, true);
    },
  });
}

export function resolvePrivateFile(storageName: string) {
  if (
    !storageName ||
    storageName.includes('\\') ||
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

export async function removePrivateFile(storageName: string) {
  await rm(resolvePrivateFile(storageName), { force: true });
}
