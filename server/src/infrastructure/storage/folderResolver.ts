import { createHash, randomUUID } from 'node:crypto';
import { copyFile, lstat, mkdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { env } from '../../config/env.js';
import { AppError } from '../../core/errors/appError.js';
import { logger } from '../../core/logger/logger.js';
import { resolvePrivateFile, resolveStagedFile } from './localFileStorage.js';

export const DOCUMENT_SUBFOLDERS = [
  'leads',
  'opportunities',
  'design',
  'surveys',
  'quotations',
  'boq_imports',
  'procurement',
  'store_challans',
  'execution',
  'quality_handover',
  'finance',
  'amc',
  'hr_kyc',
  'hr_attendance',
  'hr_leave',
  'hr_payslips',
] as const;

export type DocumentSubfolder = (typeof DOCUMENT_SUBFOLDERS)[number];

const SUBFOLDER_SET: ReadonlySet<string> = new Set(DOCUMENT_SUBFOLDERS);
const UUID_FILENAME_REGEX = /^(?:\d{4}-\d{2}_)?[a-f0-9-]{36}(?:\.[a-z0-9]{1,10})?$/i;

export function sanitizeEntityFolderSlug(entityName?: string | null): string {
  const original = (entityName ?? '').normalize('NFC').trim();
  if (!original || original === '.' || original === '..') {
    return 'Unassigned';
  }
  const cleaned = original
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, ' ')
    .trim()
    .replace(/[\s-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64)
    .replace(/_+$/, '');

  if (!cleaned || cleaned === '.' || cleaned === '..') {
    // Names written only in non-Latin script (Gujarati, Hindi, ...) have no ASCII letters left after
    // normalisation. Give each distinct name its own stable folder instead of one shared "Unassigned".
    return `Entity_${createHash('sha1').update(original).digest('hex').slice(0, 10)}`;
  }
  return cleaned;
}

export async function resolvePrivateDocumentPath(params: {
  entityName?: string | null;
  subfolder: DocumentSubfolder;
  generatedFilename?: string;
  originalName?: string;
}): Promise<{ storageName: string; absolutePath: string }> {
  if (!SUBFOLDER_SET.has(params.subfolder)) {
    throw new AppError('INVALID_DOCUMENT_SUBFOLDER', 'The requested document subfolder is invalid.', 400);
  }

  let filename = params.generatedFilename;
  if (filename) {
    if (
      filename.includes('/') ||
      filename.includes('\\') ||
      filename.includes('..') ||
      !UUID_FILENAME_REGEX.test(filename)
    ) {
      throw new AppError('INVALID_STORAGE_KEY', 'The generated filename is invalid.', 400);
    }
  } else {
    const ext = params.originalName ? path.extname(params.originalName).toLowerCase() : '.bin';
    const safeExt = /^\.[a-z0-9]{1,10}$/.test(ext) ? ext : '';
    filename = `${randomUUID()}${safeExt}`;
  }

  const entitySlug = sanitizeEntityFolderSlug(params.entityName);
  const uploadRoot = path.resolve(env.UPLOAD_ROOT);
  const targetDir = path.resolve(uploadRoot, entitySlug, params.subfolder);
  const relDir = path.relative(uploadRoot, targetDir);
  if (!relDir || relDir.startsWith('..') || path.isAbsolute(relDir)) {
    throw new AppError('INVALID_STORAGE_KEY', 'Document path escapes storage root.', 400);
  }

  await mkdir(targetDir, { recursive: true });

  const storageName = `${entitySlug}/${params.subfolder}/${filename}`;
  const absolutePath = resolvePrivateFile(storageName);
  return { storageName, absolutePath };
}

export async function relocatePrivateUploadToSubfolder(
  flatFilename: string,
  params: {
    entityName?: string | null;
    subfolder: DocumentSubfolder;
  },
): Promise<{ storageName: string; absolutePath: string }> {
  let sourcePath = resolveStagedFile(flatFilename);
  const stagedStat = await lstat(sourcePath).catch(() => null);
  if (!stagedStat || !stagedStat.isFile()) {
    sourcePath = resolvePrivateFile(flatFilename);
  } else if (stagedStat.isSymbolicLink()) {
    throw new AppError('INVALID_STORAGE_KEY', 'Symlinked staged upload rejected.', 400);
  }

  const destination = await resolvePrivateDocumentPath({
    entityName: params.entityName,
    subfolder: params.subfolder,
    generatedFilename: path.basename(flatFilename),
  });

  if (sourcePath !== destination.absolutePath) {
    try {
      await rename(sourcePath, destination.absolutePath);
    } catch {
      try {
        await copyFile(sourcePath, destination.absolutePath);
      } catch (copyError) {
        // Do not leave a partial copy behind as an unreferenced file.
        await rm(destination.absolutePath, { force: true });
        throw copyError;
      }
      await rm(sourcePath, { force: true });
    }
  }

  return destination;
}

export async function relocateUploadedFileIfPresent(
  storageName: string,
  params: {
    entityName?: string | null;
    subfolder: DocumentSubfolder;
  },
): Promise<string> {
  if (!UUID_FILENAME_REGEX.test(storageName)) {
    return storageName;
  }
  const stagedPath = resolveStagedFile(storageName);
  const stagedExists = await lstat(stagedPath).then(
    (info) => !info.isSymbolicLink() && info.isFile(),
    () => false,
  );
  if (!stagedExists) {
    const sourcePath = resolvePrivateFile(storageName);
    const sourceExists = await stat(sourcePath).then(
      (info) => info.isFile(),
      () => false,
    );
    if (!sourceExists) {
      // Not relocatable (already moved, or the staged file expired). The caller keeps the flat name.
      logger.warn({ storageName }, 'Staged upload not found on disk; keeping flat storage name');
      return storageName;
    }
  }
  const moved = await relocatePrivateUploadToSubfolder(storageName, params);
  return moved.storageName;
}
