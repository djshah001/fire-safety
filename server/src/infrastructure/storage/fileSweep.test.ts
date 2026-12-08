import { mkdir, mkdtemp, readdir, rm, symlink, utimes, writeFile, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  pruneEmptyLeafDirs,
  purgeStagedFiles,
  purgeTrash,
  quarantineFile,
  scanOrphans,
} from './fileSweep.js';

const SUBFOLDERS = ['leads', 'design', 'finance'] as const;
const id = (n: number) => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`;
let root: string;
const future = () => Date.now() + 30 * 24 * 3600 * 1000; // "now" in 30 days so fresh test files count as old

beforeEach(async () => { root = await mkdtemp(path.join(os.tmpdir(), 'sweep-')); });
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

async function put(rel: string, body = 'x') {
  const full = path.join(root, rel);
  await mkdir(path.dirname(full), { recursive: true });
  await writeFile(full, body);
  return full;
}

describe('scanOrphans', () => {
  it('finds unreferenced flat AND nested files, and skips referenced ones', async () => {
    await put(`${id(1)}.pdf`);                           // flat orphan
    await put(`${id(2)}.pdf`);                           // flat referenced
    await put(`Acme_Ltd/design/${id(3)}.pdf`);           // nested orphan
    await put(`Acme_Ltd/design/${id(4)}.pdf`);           // nested referenced by full key
    await put(`Acme_Ltd/leads/${id(5)}.jpg`);            // nested referenced by basename only
    const referenced = new Set([`${id(2)}.pdf`, `Acme_Ltd/design/${id(4)}.pdf`, `${id(5)}.jpg`]);
    const result = await scanOrphans({
      uploadRoot: root, subfolders: SUBFOLDERS, olderThanMs: 7 * 86400000, nowMs: future(),
      isReferenced: (key, name) => referenced.has(key) || referenced.has(name),
    });
    expect(result.flat.map((c) => c.key)).toEqual([`${id(1)}.pdf`]);
    expect(result.nested.map((c) => c.key)).toEqual([`Acme_Ltd/design/${id(3)}.pdf`]);
    expect(result.scanned).toEqual({ flat: 2, nested: 3 });
  });
  it('never returns recent files', async () => {
    await put(`${id(1)}.pdf`);
    await put(`Acme/design/${id(2)}.pdf`);
    const result = await scanOrphans({ uploadRoot: root, subfolders: SUBFOLDERS, olderThanMs: 7 * 86400000, isReferenced: () => false });
    expect(result.flat).toHaveLength(0);
    expect(result.nested).toHaveLength(0);
  });
  it('ignores non-UUID names, unknown subfolders, dot folders and symlinks', async () => {
    await put('README.txt');
    await put('.root-id');
    await put(`.trash/2026-01-01/${id(1)}.pdf`);
    await put(`Acme/unknown_folder/${id(2)}.pdf`);
    await put(`Acme/design/not-a-uuid.pdf`);
    await put(`exports/${id(6)}.pdf`);
    await put(`backups/${id(7)}.pdf`);
    await put(`templates/${id(8)}.pdf`);
    await put(`.staging/${id(10)}.pdf`);
    await put(`${id(11)}.pdf.tmp`);
    const outsideDir = await mkdtemp(path.join(os.tmpdir(), 'sweep-outside-'));
    try {
      const targetDir = path.join(outsideDir, 'leads');
      await mkdir(targetDir, { recursive: true });
      const target = path.join(targetDir, `${id(9)}.pdf`);
      await writeFile(target, 'outside secret');
      await mkdir(path.join(root, 'Acme/leads'), { recursive: true });
      try {
        await symlink(target, path.join(root, 'Acme/leads', `${id(3)}.pdf`));
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'EPERM' && process.platform === 'win32') {
          await symlink(outsideDir, path.join(root, 'SymlinkEntity'), 'junction');
        } else {
          throw err;
        }
      }
      const result = await scanOrphans({ uploadRoot: root, subfolders: SUBFOLDERS, olderThanMs: 1, nowMs: future(), isReferenced: () => false });
      expect(result.flat).toHaveLength(0);
      expect(result.nested).toHaveLength(0);
    } finally {
      await rm(outsideDir, { recursive: true, force: true });
    }
  });
  it('never marks restored files whose mtime is old but ctime is recent', async () => {
    const restored = await put(`${id(12)}.pdf`);
    const oldDate = new Date(Date.now() - 30 * 24 * 3600 * 1000);
    await utimes(restored, oldDate, oldDate);
    const result = await scanOrphans({
      uploadRoot: root,
      subfolders: SUBFOLDERS,
      olderThanMs: 7 * 86400000,
      isReferenced: () => false,
    });
    expect(result.flat).toHaveLength(0);
  });
  it('returns nothing when the upload root does not exist', async () => {
    const result = await scanOrphans({ uploadRoot: path.join(root, 'missing'), subfolders: SUBFOLDERS, olderThanMs: 1, isReferenced: () => false });
    expect(result.scanned).toEqual({ flat: 0, nested: 0 });
  });
});

describe('quarantineFile / purgeTrash', () => {
  it('moves instead of deleting, preserving the key under .trash/<day>/', async () => {
    const full = await put(`Acme/design/${id(1)}.pdf`, 'keep me');
    const dest = await quarantineFile(root, { key: `Acme/design/${id(1)}.pdf`, absolutePath: full, layout: 'nested' }, '2026-12-06');
    expect(dest).toBe(path.join(root, '.trash', '2026-12-06', 'Acme', 'design', `${id(1)}.pdf`));
    expect((await stat(dest)).isFile()).toBe(true);
    await expect(stat(full)).rejects.toThrow();
  });
  it('purges only trash folders older than the retention window', async () => {
    await put('.trash/2026-11-01/a.pdf');
    await put('.trash/2026-12-05/b.pdf');
    await put('.trash/not-a-date/c.pdf');
    const removed = await purgeTrash(root, 14, new Date('2026-12-06T00:00:00Z'));
    expect(removed).toBe(1);
    expect((await readdir(path.join(root, '.trash'))).sort()).toEqual(['2026-12-05', 'not-a-date']);
  });
  it('purges .staging files strictly by age (24h) and prunes empty leaf dirs while keeping entity/subfolder roots', async () => {
    await put(`.staging/${id(1)}.pdf`);
    await put(`.staging/sub/${id(2)}.tmp`);
    await mkdir(path.join(root, 'Acme_Corp/leads'), { recursive: true });
    await mkdir(path.join(root, 'Acme_Corp/leads/nested_leaf'), { recursive: true });

    const tooSoon = await purgeStagedFiles({
      uploadRoot: root,
      olderThanMs: 24 * 3600 * 1000,
      nowMs: Date.now(),
    });
    expect(tooSoon.deleted).toBe(0);

    const aged = await purgeStagedFiles({
      uploadRoot: root,
      olderThanMs: 24 * 3600 * 1000,
      nowMs: future(),
    });
    expect(aged.deleted).toBe(2);

    const pruned = await pruneEmptyLeafDirs(root, SUBFOLDERS);
    expect(pruned).toBeGreaterThanOrEqual(2);
    expect((await stat(path.join(root, 'Acme_Corp/leads'))).isDirectory()).toBe(true);
    await expect(stat(path.join(root, 'Acme_Corp/leads/nested_leaf'))).rejects.toThrow();
  });
});
