import { is } from 'drizzle-orm';
import { PgTable, getTableConfig } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import * as schema from '../database/schema/index.js';
import {
  FILE_COLUMN_REGEX,
  FILE_REFERENCES,
  JSON_FILE_REFERENCES,
  JSON_OBJECT_FILE_REFERENCES,
  getRegisteredFileColumnsSet,
} from './fileStorageRegistry.js';

describe('fileStorageRegistry completeness', () => {
  it('registers every file-bearing column across all Drizzle schema tables', () => {
    const registered = getRegisteredFileColumnsSet();
    const unregistered: string[] = [];
    const schemaTables = new Set<string>();

    for (const exported of Object.values(schema)) {
      if (!is(exported, PgTable)) continue;
      const cfg = getTableConfig(exported);
      schemaTables.add(cfg.name);
      for (const col of cfg.columns) {
        if (FILE_COLUMN_REGEX.test(col.name)) {
          const full = `${cfg.name}.${col.name}`;
          if (!registered.has(full)) {
            unregistered.push(full);
          }
        }
      }
    }

    expect(unregistered).toEqual([]);
    for (const ref of [...FILE_REFERENCES, ...JSON_FILE_REFERENCES, ...JSON_OBJECT_FILE_REFERENCES]) {
      expect(schemaTables.has(ref.table)).toBe(true);
    }
  });
});
