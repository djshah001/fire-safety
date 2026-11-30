import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { env } from '../../config/env.js';
import { AppError } from '../../core/errors/appError.js';
import { resolvePrivateFile } from './localFileStorage.js';

export const DOCUMENT_SUBFOLDERS = [
  'leads',
  'opportunities',
  'design',
  'surveys',
  'quotations',
  'procurement',
  'store_challans',
  'execution',
  'quality_handover',
  'finance',
  'amc',
] as const;

export type DocumentSubfolder = (typeof DOCUMENT_SUBFOLDERS)[number];

const SUBFOLDER_SET: ReadonlySet<string> = new Set(DOCUMENT_SUBFOLDERS);
const UUID_FILENAME_REGEX = /^[a-f0-9-]{36}(?:\.[a-z0-9]{1,10})?$/i;

export function sanitizeEntityFolderSlug(entityName?: string | null): string {
  const cleaned = (entityName ?? '')
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, ' ')
    .trim()
    .replace(/[\s-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64)
    .replace(/_+$/, '');

  if (!cleaned || cleaned === '.' || cleaned === '..') {
    return 'Unassigned';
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
  const sourcePath = resolvePrivateFile(flatFilename);
  const destination = await resolvePrivateDocumentPath({
    entityName: params.entityName,
    subfolder: params.subfolder,
    generatedFilename: path.basename(flatFilename),
  });

  if (sourcePath !== destination.absolutePath) {
    try {
      await rename(sourcePath, destination.absolutePath);
    } catch {
      await copyFile(sourcePath, destination.absolutePath);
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
  const sourcePath = resolvePrivateFile(storageName);
  if (!existsSync(sourcePath)) {
    return storageName;
  }
  const moved = await relocatePrivateUploadToSubfolder(storageName, params);
  return moved.storageName;
}
