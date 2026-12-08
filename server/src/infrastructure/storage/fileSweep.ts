import { lstat, mkdir, readdir, realpath, rename, rm, rmdir } from 'node:fs/promises';
import path from 'node:path';

export const UUID_FILE_REGEX = /^[a-f0-9-]{36}(?:\.[a-z0-9]{1,10})?$/i;
const SLUG_DIR_REGEX = /^[A-Za-z0-9_-]{1,64}$/;
export const TRASH_DIR = '.trash';
export const STAGING_DIR = '.staging';
export const RESERVED_TOP_LEVEL_DIRS: ReadonlySet<string> = new Set([
  'exports',
  'backups',
  'templates',
]);

const MAX_TRAVERSAL_DEPTH = 4;

export type OrphanCandidate = {
  /** Storage key: flat name, or `<slug>/<subfolder>/<name>`. */
  key: string;
  absolutePath: string;
  layout: 'flat' | 'nested';
};

export type ScanResult = {
  scanned: { flat: number; nested: number };
  flat: OrphanCandidate[];
  nested: OrphanCandidate[];
};

async function listDir(directory: string) {
  try {
    return await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}

async function resolveRealRoot(uploadRoot: string): Promise<string | null> {
  try {
    return await realpath(uploadRoot);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

async function isInsideRealRoot(realRoot: string, targetPath: string): Promise<boolean> {
  try {
    const resolved = await realpath(targetPath);
    const rel = path.relative(realRoot, resolved);
    return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

async function oldEnough(filePath: string, cutoffMs: number): Promise<boolean> {
  try {
    const info = await lstat(filePath); // lstat: never follow symlinks
    // Both timestamps: mtime survives `cp -p`/rsync, ctime changes on restore/rename.
    return !info.isSymbolicLink() && info.isFile() && info.mtimeMs < cutoffMs && info.ctimeMs < cutoffMs;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

function isTempOrExcludedFile(name: string): boolean {
  const lower = name.toLowerCase();
  return lower.endsWith('.tmp') || name.startsWith('.');
}

/**
 * Finds UNREFERENCED, OLD, UUID-named files. Does not modify anything.
 * Only `<root>/<uuid>[.ext]` and `<root>/<slug>/<known subfolder>/<uuid>[.ext]` are considered;
 * dot-directories (.staging, .trash), reserved dirs (exports, backups, templates), symlinks, `.tmp`,
 * and any non-UUID file name are never touched.
 */
export async function scanOrphans(params: {
  uploadRoot: string;
  subfolders: readonly string[];
  isReferenced: (key: string, fileName: string) => boolean;
  olderThanMs: number;
  nowMs?: number;
}): Promise<ScanResult> {
  const realRoot = await resolveRealRoot(params.uploadRoot);
  if (!realRoot) return { scanned: { flat: 0, nested: 0 }, flat: [], nested: [] };

  const cutoffMs = (params.nowMs ?? Date.now()) - params.olderThanMs;
  const result: ScanResult = { scanned: { flat: 0, nested: 0 }, flat: [], nested: [] };

  for (const entry of await listDir(params.uploadRoot)) {
    if (entry.isSymbolicLink() || entry.name.startsWith('.') || RESERVED_TOP_LEVEL_DIRS.has(entry.name)) {
      continue;
    }
    const entryPath = path.join(params.uploadRoot, entry.name);

    if (entry.isFile()) {
      if (isTempOrExcludedFile(entry.name) || !UUID_FILE_REGEX.test(entry.name)) continue;
      if (!(await isInsideRealRoot(realRoot, entryPath))) continue;
      result.scanned.flat++;
      if (!params.isReferenced(entry.name, entry.name) && (await oldEnough(entryPath, cutoffMs))) {
        result.flat.push({ key: entry.name, absolutePath: entryPath, layout: 'flat' });
      }
      continue;
    }

    if (entry.isDirectory() && SLUG_DIR_REGEX.test(entry.name)) {
      const dirInfo = await lstat(entryPath).catch(() => null);
      if (!dirInfo || dirInfo.isSymbolicLink() || !dirInfo.isDirectory()) continue;
      if (!(await isInsideRealRoot(realRoot, entryPath))) continue;
      for (const subfolder of params.subfolders) {
        const directory = path.join(entryPath, subfolder);
        const subInfo = await lstat(directory).catch(() => null);
        if (!subInfo || subInfo.isSymbolicLink() || !subInfo.isDirectory()) continue;
        for (const file of await listDir(directory)) {
          if (file.isSymbolicLink() || !file.isFile()) continue;
          if (isTempOrExcludedFile(file.name) || !UUID_FILE_REGEX.test(file.name)) continue;
          const absolutePath = path.join(directory, file.name);
          if (!(await isInsideRealRoot(realRoot, absolutePath))) continue;
          result.scanned.nested++;
          const key = `${entry.name}/${subfolder}/${file.name}`;
          if (!params.isReferenced(key, file.name) && (await oldEnough(absolutePath, cutoffMs))) {
            result.nested.push({ key, absolutePath, layout: 'nested' });
          }
        }
      }
    }
  }
  return result;
}

/**
 * Purges old uncommitted files in `<UPLOAD_ROOT>/.staging/` strictly by age (default 24h),
 * without consulting the DB. Never follows symlinks or escapes uploadRoot.
 */
export async function purgeStagedFiles(params: {
  uploadRoot: string;
  olderThanMs: number;
  nowMs?: number;
  dryRun?: boolean;
}): Promise<{ deleted: number; candidates: string[] }> {
  const realRoot = await resolveRealRoot(params.uploadRoot);
  if (!realRoot) return { deleted: 0, candidates: [] };

  const stagingRoot = path.join(params.uploadRoot, STAGING_DIR);
  const stagingInfo = await lstat(stagingRoot).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  });
  if (!stagingInfo || stagingInfo.isSymbolicLink() || !stagingInfo.isDirectory()) {
    return { deleted: 0, candidates: [] };
  }
  if (!(await isInsideRealRoot(realRoot, stagingRoot))) {
    return { deleted: 0, candidates: [] };
  }

  const cutoffMs = (params.nowMs ?? Date.now()) - params.olderThanMs;
  const candidates: string[] = [];
  let deleted = 0;

  async function walk(dir: string, depth: number) {
    if (depth > MAX_TRAVERSAL_DEPTH) return;
    for (const entry of await listDir(dir)) {
      if (entry.isSymbolicLink() || entry.name.startsWith('.')) continue;
      const fullPath = path.join(dir, entry.name);
      if (!(await isInsideRealRoot(realRoot!, fullPath))) continue;
      if (entry.isDirectory()) {
        await walk(fullPath, depth + 1);
      } else if (entry.isFile()) {
        if (await oldEnough(fullPath, cutoffMs)) {
          const relKey = path.relative(stagingRoot, fullPath).replace(/\\/g, '/');
          candidates.push(relKey);
          if (!params.dryRun) {
            await rm(fullPath, { force: true }).catch((error: unknown) => {
              if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
            });
            deleted++;
          }
        }
      }
    }
  }

  await walk(stagingRoot, 0);
  return { deleted, candidates };
}

/** Moves a file to `.trash/<yyyy-mm-dd>/<key>` (same filesystem, atomic). Never deletes. */
export async function quarantineFile(uploadRoot: string, candidate: OrphanCandidate, dayStamp: string) {
  const destination = path.join(uploadRoot, TRASH_DIR, dayStamp, ...candidate.key.split('/'));
  await mkdir(path.dirname(destination), { recursive: true });
  await rename(candidate.absolutePath, destination);
  return destination;
}

/** Permanently removes dated trash folders older than `keepDays`. Returns folders removed. */
export async function purgeTrash(uploadRoot: string, keepDays: number, now = new Date()): Promise<number> {
  const trashRoot = path.join(uploadRoot, TRASH_DIR);
  const cutoff = now.getTime() - keepDays * 24 * 60 * 60 * 1000;
  let removed = 0;
  for (const entry of await listDir(trashRoot)) {
    if (entry.isSymbolicLink() || !entry.isDirectory() || !/^\d{4}-\d{2}-\d{2}$/.test(entry.name)) {
      continue;
    }
    const stamp = Date.parse(`${entry.name}T00:00:00Z`);
    if (Number.isNaN(stamp) || stamp >= cutoff) continue;
    await rm(path.join(trashRoot, entry.name), { recursive: true, force: true });
    removed++;
  }
  return removed;
}

/**
 * Removes empty leaf directories inside `.staging/`, `.trash/` (preserving root `.staging` and `.trash`),
 * or leaf subdirs nested deeper than `<entitySlug>/<subfolder>` (preserving entity and subfolder roots).
 */
export async function pruneEmptyLeafDirs(
  uploadRoot: string,
  subfolders: readonly string[],
): Promise<number> {
  let removed = 0;
  const realRoot = await resolveRealRoot(uploadRoot);
  if (!realRoot) return 0;

  async function pruneChildren(dir: string, depth: number, deleteSelfWhenEmpty: boolean): Promise<boolean> {
    if (depth > MAX_TRAVERSAL_DEPTH) return false;
    const entries = await listDir(dir);
    let remaining = 0;
    for (const entry of entries) {
      if (entry.isSymbolicLink()) {
        remaining++;
        continue;
      }
      const childPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        const emptied = await pruneChildren(childPath, depth + 1, true);
        if (!emptied) remaining++;
      } else {
        remaining++;
      }
    }
    if (deleteSelfWhenEmpty && remaining === 0) {
      try {
        await rmdir(dir);
        removed++;
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }

  await pruneChildren(path.join(uploadRoot, STAGING_DIR), 0, false);
  await pruneChildren(path.join(uploadRoot, TRASH_DIR), 0, false);

  for (const entry of await listDir(uploadRoot)) {
    if (entry.isSymbolicLink() || !entry.isDirectory() || !SLUG_DIR_REGEX.test(entry.name)) continue;
    for (const subfolder of subfolders) {
      const subPath = path.join(uploadRoot, entry.name, subfolder);
      for (const child of await listDir(subPath)) {
        if (child.isSymbolicLink() || !child.isDirectory()) continue;
        await pruneChildren(path.join(subPath, child.name), 0, true);
      }
    }
  }

  return removed;
}
