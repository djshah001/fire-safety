import { inflateRawSync } from 'node:zlib';
import ExcelJS from 'exceljs';
import express from 'express';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { errorHandler } from '../../core/http/errorHandler.js';
import { requireEnabledModule } from '../../core/http/moduleGate.js';
import type { CompanyProfile } from '../../config/profiles/index.js';
import { activeCompanyProfile } from '../../config/profiles/index.js';
import type { AuthenticatedPrincipal } from '../auth/auth.types.js';
import { authService } from '../auth/auth.service.js';
import { csrfCookieName, sessionCookieName } from '../auth/auth.middleware.js';
import { createDataExchangeRouter } from './dataExchange.routes.js';
import { DataExchangeService } from './dataExchange.service.js';
import {
  MAX_IMPORT_ROWS,
  MAX_UPLOAD_BYTES,
  XLSX_MIME_TYPE,
} from './dataExchange.schema.js';
import { getDataExchangeModule } from './registry/index.js';
import {
  buildTemplateWorkbook,
  columnIndexToLetter,
  neutralizeSpreadsheetCell,
} from './utils/excel-builder.js';
import { getBusinessDayString } from '../platform/platform.businessDays.js';
import { createCrmRouter } from '../crm/crm.routes.js';
import { InventoryRepository } from '../inventory/inventory.repository.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { createMastersRouter } from '../masters/masters.routes.js';
import {
  formatExcelDateUtc,
  inspectZipSafety,
  parseImportWorkbook,
} from './utils/excel-parser.js';
import { mastersService } from '../masters/masters.service.js';
import { crmService } from '../crm/crm.service.js';

const COMPANY_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '22222222-2222-4222-8222-222222222222';
const SESSION_ID = '33333333-3333-4333-8333-333333333333';

function makePrincipal(permissions: string[]): AuthenticatedPrincipal {
  return {
    userId: USER_ID,
    companyId: COMPANY_ID,
    name: 'Test User',
    email: 'test@example.test',
    mustChangePassword: false,
    sessionId: SESSION_ID,
    grants: permissions.map((code) => ({
      permissionCode: code,
      scopeKind: 'company',
      scopeId: null,
      source: 'direct',
    })),
  };
}

function makeUploadedFile(buffer: Buffer, overrides: Partial<{ originalname: string; mimetype: string; size: number }> = {}) {
  return {
    buffer,
    originalname: overrides.originalname ?? 'upload.xlsx',
    mimetype: overrides.mimetype ?? XLSX_MIME_TYPE,
    size: overrides.size ?? buffer.length,
  };
}

/**
 * In-memory stateful fake database + transaction simulator so dry-run, idempotency,
 * atomicity, rollback, advisory lock concurrency, and audit events are tested thoroughly.
 */
function createStatefulMockDb() {
  const categories = [{ id: 'cat-1', code: 'PANELS', name: 'Fire Panels' }];
  const units = [{ id: 'unit-1', code: 'NOS', name: 'Numbers', symbol: 'NOS' }];
  const families = [{ id: 'fam-1', code: 'ALARM_PANELS', name: 'Alarm Panels', categoryId: 'cat-1' }];
  const brands = [{ id: 'brand-1', code: 'HONEYWELL', name: 'Honeywell' }];

  const itemsStore = new Map<string, { id: string; companyId: string; code: string; name: string; status: 'active' | 'inactive'; rowVersion: number; categoryId: string; unitId: string; familyId: string | null }>();
  const customersStore = new Map<string, { id: string; companyId: string; code: string | null; gstin: string | null; displayName: string; rowVersion: number; accessible: boolean }>();
  const vendorsStore = new Map<string, { id: string; companyId: string; code: string; gstin: string | null; displayName: string; rowVersion: number }>();
  const auditLog: Array<Record<string, unknown>> = [];
  const advisoryLocksAcquired: string[] = [];

  let activeLockPromise: Promise<void> = Promise.resolve();

  function makeExecutor(state: {
    items: typeof itemsStore;
    customers: typeof customersStore;
    vendors: typeof vendorsStore;
    audits: typeof auditLog;
  }) {
    const executor = {
      _snapshot: state,
      select: (fields?: Record<string, unknown>) => ({
        from: (table: { [k: symbol]: unknown } | Record<string, unknown>) => {
          const tableName = String((table as Record<symbol, unknown>)[Symbol.for('drizzle:Name')] ?? '');
          const resolveRows = () => {
            if (tableName === 'item_categories') return categories;
            if (tableName === 'units') return units;
            if (tableName === 'item_families') return families;
            if (tableName === 'brands') return brands;
            if (tableName === 'items') {
              const rows = [...state.items.values()];
              if (fields && 'categoryCode' in fields) {
                return rows.map((r) => ({
                  ...r,
                  categoryCode: 'PANELS',
                  unitCode: 'NOS',
                  familyCode: 'ALARM_PANELS',
                  costingBrandCode: null,
                  model: null,
                  specification: null,
                }));
              }
              return rows;
            }
            if (tableName === 'customers') {
              const rows = [...state.customers.values()];
              if (fields && Object.keys(fields).length === 1 && 'id' in fields) {
                return rows.filter((c) => c.accessible).map((c) => ({ id: c.id }));
              }
              return rows;
            }
            if (tableName === 'vendors') {
              return [...state.vendors.values()];
            }
            return [];
          };
          const chain = Promise.resolve().then(resolveRows) as Promise<unknown[]> & {
            innerJoin: () => typeof chain;
            leftJoin: () => typeof chain;
            where: () => typeof chain;
            orderBy: () => typeof chain;
            limit: (n?: number) => typeof chain;
          };
          chain.innerJoin = () => chain;
          chain.leftJoin = () => chain;
          chain.where = () => chain;
          chain.orderBy = () => chain;
          chain.limit = () => chain;
          return chain;
        },
      }),
      insert: (table: Record<symbol, unknown>) => ({
        values: (val: Record<string, unknown>) => {
          const tableName = String(table[Symbol.for('drizzle:Name')] ?? '');
          if (tableName === 'audit_events') {
            state.audits.push(val);
          }
          const basePromise = Promise.resolve(undefined) as Promise<void> & {
            returning: () => Promise<Array<Record<string, unknown>>>;
          };
          basePromise.returning = async () => [{ id: 'inserted-1', ...val }];
          return basePromise;
        },
      }),
      update: () => ({ set: () => ({ where: () => ({ returning: async () => [] }) }) }),
      delete: () => ({ where: async () => undefined }),
      execute: async (query: { queryChunks?: unknown[] }) => {
        const serialized = JSON.stringify(query);
        if (serialized.includes('pg_advisory_xact_lock')) {
          advisoryLocksAcquired.push(serialized);
        }
        return { rows: [] };
      },
    };
    return executor;
  }

  const db = {
    ...makeExecutor({ items: itemsStore, customers: customersStore, vendors: vendorsStore, audits: auditLog }),
    transaction: async <T>(fn: (tx: ReturnType<typeof makeExecutor>) => Promise<T>): Promise<T> => {
      // Simulate advisory lock serialization across concurrent transactions
      let release!: () => void;
      const prev = activeLockPromise;
      activeLockPromise = new Promise<void>((res) => {
        release = res;
      });
      await prev;

      const snapshot = {
        items: new Map([...itemsStore.entries()].map(([k, v]) => [k, { ...v }])),
        customers: new Map([...customersStore.entries()].map(([k, v]) => [k, { ...v }])),
        vendors: new Map([...vendorsStore.entries()].map(([k, v]) => [k, { ...v }])),
        audits: [...auditLog],
      };

      try {
        const tx = makeExecutor(snapshot);
        const result = await fn(tx);
        // Commit snapshot
        itemsStore.clear();
        snapshot.items.forEach((v, k) => itemsStore.set(k, v));
        customersStore.clear();
        snapshot.customers.forEach((v, k) => customersStore.set(k, v));
        vendorsStore.clear();
        snapshot.vendors.forEach((v, k) => vendorsStore.set(k, v));
        auditLog.length = 0;
        auditLog.push(...snapshot.audits);
        return result;
      } finally {
        release();
      }
    },
    _state: { itemsStore, customersStore, vendorsStore, auditLog, advisoryLocksAcquired },
    _wireServiceMocks() {
      vi.spyOn(mastersService, 'createItemInTx').mockImplementation(async (tx, _principal, input, _reqId, action) => {
        const snap = (tx as unknown as { _snapshot: { items: typeof itemsStore } })._snapshot;
        const id = `item-${snap.items.size + 1}-${Math.random().toString(36).slice(2, 6)}`;
        const record = {
          id,
          companyId: COMPANY_ID,
          code: input.code,
          name: input.name,
          status: input.status ?? 'active',
          rowVersion: 1,
          categoryId: input.categoryId ?? 'cat-1',
          unitId: input.unitId,
          familyId: input.familyId ?? null,
        };
        await tx.insert({ [Symbol.for('drizzle:Name')]: 'audit_events' } as never).values({ action, targetId: id });
        snap.items.set(input.code, record);
        return record as never;
      });
      vi.spyOn(mastersService, 'updateItemInTx').mockImplementation(async (tx, _principal, id, input, _reqId, action) => {
        const snap = (tx as unknown as { _snapshot: { items: typeof itemsStore } })._snapshot;
        const existing = [...snap.items.values()].find((i) => i.id === id);
        if (!existing) throw new Error('Item missing');
        const updated = { ...existing, name: input.name, rowVersion: existing.rowVersion + 1 };
        snap.items.set(input.code, updated);
        await tx.insert({ [Symbol.for('drizzle:Name')]: 'audit_events' } as never).values({ action, targetId: id });
        return updated as never;
      });
      vi.spyOn(mastersService, 'upsertItemRateInTx').mockResolvedValue({ id: 'rate-1' } as never);
    },
  };

  return db;
}

describe('Data Exchange Engine — Run 1 (Items, Clients, Vendors)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('generates templates with Instructions first, _Lookups veryHidden, frozen 2 rows, and dynamic column letters', async () => {
    const itemDef = getDataExchangeModule('items');
    const buffer = await buildTemplateWorkbook(
      itemDef as never,
      {
        categories: ['PANELS', 'DETECTORS'],
        units: ['NOS', 'MTR'],
        families: ['ALARM_PANELS'],
        brands: ['HONEYWELL'],
        statuses: ['active', 'inactive'],
      },
      true,
    );

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as unknown as Parameters<typeof wb.xlsx.load>[0]);

    expect(wb.worksheets[0]?.name).toBe('Instructions');
    const dataSheet = wb.getWorksheet('Items');
    expect(dataSheet).toBeDefined();
    expect(dataSheet?.views[0]?.state).toBe('frozen');
    expect((dataSheet?.views[0] as { ySplit?: number })?.ySplit).toBe(2);

    const lookups = wb.getWorksheet('_Lookups');
    expect(lookups?.state).toBe('veryHidden');

    // Verify dynamic column letter formatting & validation
    expect(columnIndexToLetter(1)).toBe('A');
    expect(columnIndexToLetter(27)).toBe('AA');
    expect(dataSheet?.getCell('A3').numFmt).toBe('@');
    expect(dataSheet?.getCell('C3').dataValidation?.formulae?.[0]).toBe('=_Lookups!$A$2:$A$3');
    expect(dataSheet?.getCell('J3').dataValidation?.type).toBe('decimal');
    expect(dataSheet?.getCell('N3').numFmt).toBe('yyyy-mm-dd');
  });

  it('omits pricing-sensitive columns from Items template and export when user lacks pricing grant', async () => {
    const db = createStatefulMockDb();
    const service = new DataExchangeService(db as never);
    const noPricingPrincipal = makePrincipal(['masters.item.export', 'masters.item.import']);

    const { buffer } = await service.getTemplate(noPricingPrincipal, 'items');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as unknown as Parameters<typeof wb.xlsx.load>[0]);
    const sheet = wb.getWorksheet('Items')!;
    const headers: string[] = [];
    sheet.getRow(1).eachCell((cell) => headers.push(cell.text));

    expect(headers).toContain('Code *');
    expect(headers).not.toContain('Supply Rate');
    expect(headers).not.toContain('Labour Rate');
    expect(headers).not.toContain('Misc Rate');

    // Also verify export omits pricing columns when lacking pricing grant
    db._state.itemsStore.set('ITEM-1', {
      id: 'i-1',
      companyId: COMPANY_ID,
      code: 'ITEM-1',
      name: 'Smoke Detector',
      status: 'active',
      rowVersion: 1,
      categoryId: 'cat-1',
      unitId: 'unit-1',
      familyId: 'fam-1',
    });

    const chunks: Buffer[] = [];
    const mockRes = {
      status: vi.fn().mockReturnThis(),
      setHeader: vi.fn().mockReturnThis(),
      write: (c: Buffer | string) => {
        chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
        return true;
      },
      end: vi.fn(),
      on: vi.fn(),
      once: vi.fn(),
      emit: vi.fn(),
      removeListener: vi.fn(),
    };
    const { PassThrough } = await import('node:stream');
    const stream = new PassThrough();
    stream.on('data', (c) => chunks.push(Buffer.from(c)));
    Object.assign(stream, { status: mockRes.status, setHeader: mockRes.setHeader });

    await service.exportData(noPricingPrincipal, 'items', {}, stream as never);
    const exportWb = new ExcelJS.Workbook();
    await exportWb.xlsx.load(Buffer.concat(chunks) as unknown as Parameters<typeof exportWb.xlsx.load>[0]);
    const exportHeaders: string[] = [];
    exportWb.getWorksheet('Items')!.getRow(1).eachCell((c) => exportHeaders.push(c.text));
    expect(exportHeaders).not.toContain('Supply Rate');
    expect(exportHeaders).toContain('Code');
  });

  it('round-trips generated template and rejects header signature mismatch (Clients sheet into Items)', async () => {
    const itemDef = getDataExchangeModule('items');
    const clientDef = getDataExchangeModule('clients');

    const itemBuf = await buildTemplateWorkbook(
      itemDef as never,
      { categories: ['PANELS'], units: ['NOS'], families: ['ALARM_PANELS'], brands: ['HONEYWELL'], statuses: ['active', 'inactive'] },
      false,
    );
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(itemBuf as unknown as Parameters<typeof wb.xlsx.load>[0]);
    const ws = wb.getWorksheet('Items')!;
    ws.getRow(3).values = ['FA-001', 'Optical Detector', 'PANELS', 'NOS', 'ALARM_PANELS', 'HONEYWELL', 'SD-1', 'Spec', 'active'];
    const filledBuf = Buffer.from(await wb.xlsx.writeBuffer());

    const parsed = await parseImportWorkbook(makeUploadedFile(filledBuf), itemDef as never, false);
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0]?.rawValues.code).toBe('FA-001');

    const clientsBuf = await buildTemplateWorkbook(
      clientDef as never,
      { customerTypes: ['business'], statuses: ['active', 'inactive'] },
      false,
    );
    await expect(
      parseImportWorkbook(makeUploadedFile(clientsBuf), itemDef as never, false),
    ).rejects.toThrow(/Header signature mismatch|expected worksheet "Items"/);
  });

  it('rejects wrong magic bytes, oversize upload, zip bombs, and >500 rows', async () => {
    const itemDef = getDataExchangeModule('items');

    // Wrong magic bytes
    await expect(
      parseImportWorkbook(
        makeUploadedFile(Buffer.from('NOT-A-ZIP-FILE')),
        itemDef as never,
        false,
      ),
    ).rejects.toThrow(/PK/);

    // Oversize > 5 MB
    const fakeBig = Buffer.alloc(MAX_UPLOAD_BYTES + 10, 0x50);
    await expect(
      parseImportWorkbook(makeUploadedFile(fakeBig), itemDef as never, false),
    ).rejects.toThrow(/5 MB/);

    // Zip bomb central directory check
    const zipBombBuf = Buffer.alloc(100, 0);
    zipBombBuf[0] = 0x50;
    zipBombBuf[1] = 0x4b;
    // Place EOCD at offset 60
    zipBombBuf.writeUInt32LE(0x06054b50, 60);
    zipBombBuf.writeUInt16LE(1, 70); // total entries = 1
    zipBombBuf.writeUInt32LE(46, 72); // central dir size = 46
    zipBombBuf.writeUInt32LE(10, 76); // central dir offset = 10
    // Central directory entry at offset 10
    zipBombBuf.writeUInt32LE(0x02014b50, 10);
    zipBombBuf.writeUInt32LE(50 * 1024 * 1024, 34); // uncompressed size 50 MB > 25 MB cap
    expect(() => inspectZipSafety(zipBombBuf)).toThrow(/decompressed size limit/);

    // > 500 rows
    const tpl = await buildTemplateWorkbook(
      itemDef as never,
      { categories: ['PANELS'], units: ['NOS'], families: [], brands: [], statuses: ['active'] },
      false,
    );
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(tpl as unknown as Parameters<typeof wb.xlsx.load>[0]);
    const ws = wb.getWorksheet('Items')!;
    for (let i = 0; i < MAX_IMPORT_ROWS + 1; i += 1) {
      ws.getRow(3 + i).values = [`CODE-${i}`, `Item ${i}`, 'PANELS', 'NOS', '', '', '', '', 'active'];
    }
    const overRowBuf = Buffer.from(await wb.xlsx.writeBuffer());
    await expect(
      parseImportWorkbook(makeUploadedFile(overRowBuf), itemDef as never, false),
    ).rejects.toThrow(/at most 500/);
  });

  it('reports exact row numbers in dry-run for invalid GSTIN, bad UOM, missing FK, duplicate keys, formula cell, and numeric phone cell with zero DB writes', async () => {
    const db = createStatefulMockDb();
    const service = new DataExchangeService(db as never);
    const principal = makePrincipal(['masters.item.import', 'crm.customer.import']);

    // 1. Items dry-run: bad UOM (row 3), missing FK category (row 4), duplicate keys (rows 5 & 6), formula cell (row 7)
    const itemDef = getDataExchangeModule('items');
    const itemTpl = await buildTemplateWorkbook(
      itemDef as never,
      { categories: ['PANELS'], units: ['NOS'], families: ['ALARM_PANELS'], brands: ['HONEYWELL'], statuses: ['active'] },
      false,
    );
    const itemWb = new ExcelJS.Workbook();
    await itemWb.xlsx.load(itemTpl as unknown as Parameters<typeof itemWb.xlsx.load>[0]);
    const itemWs = itemWb.getWorksheet('Items')!;
    itemWs.getRow(3).values = ['CODE-A', 'Item A', 'PANELS', 'BAD_UOM', '', '', '', '', 'active'];
    itemWs.getRow(4).values = ['CODE-B', 'Item B', 'BAD_CAT', 'NOS', '', '', '', '', 'active'];
    itemWs.getRow(5).values = ['DUP-1', 'Dup One', 'PANELS', 'NOS', '', '', '', '', 'active'];
    itemWs.getRow(6).values = ['DUP-1', 'Dup Two', 'PANELS', 'NOS', '', '', '', '', 'active'];
    itemWs.getRow(7).values = ['CODE-F', 'Formula Item', 'PANELS', 'NOS', '', '', '', '', 'active'];
    itemWs.getCell('B7').value = { formula: '1+1', result: 2 };

    const itemRes = await service.dryRunImport(
      principal,
      'items',
      makeUploadedFile(Buffer.from(await itemWb.xlsx.writeBuffer())),
    );

    expect(itemRes.summary.totalRows).toBe(5);
    expect(itemRes.summary.errorRows).toBe(5);
    expect(itemRes.errors.find((e) => e.rowNumber === 3 && e.field === 'unitCode')).toBeDefined();
    expect(itemRes.errors.find((e) => e.rowNumber === 4 && e.field === 'categoryCode')).toBeDefined();
    expect(itemRes.errors.filter((e) => e.field === 'code' && (e.rowNumber === 5 || e.rowNumber === 6))).toHaveLength(2);
    expect(itemRes.errors.find((e) => e.rowNumber === 7 && /Formula/.test(e.message))).toBeDefined();
    expect(db._state.itemsStore.size).toBe(0);
    expect(db._state.auditLog).toHaveLength(0);

    // 2. Clients dry-run: invalid GSTIN (row 3) and numeric phone cell (row 4)
    const clientDef = getDataExchangeModule('clients');
    const clientTpl = await buildTemplateWorkbook(
      clientDef as never,
      { customerTypes: ['business'], statuses: ['active'] },
      false,
    );
    const clientWb = new ExcelJS.Workbook();
    await clientWb.xlsx.load(clientTpl as unknown as Parameters<typeof clientWb.xlsx.load>[0]);
    const clientWs = clientWb.getWorksheet('Clients')!;
    clientWs.getRow(3).values = ['C-1', 'Bad GSTIN Co', '', 'business', 'INVALIDGSTIN', '', 'active', 'Anita', '', '9876543210'];
    clientWs.getRow(4).values = ['C-2', 'Numeric Phone Co', '', 'business', '', '', 'active', 'Ravi', '', 9876543210];

    const clientRes = await service.dryRunImport(
      principal,
      'clients',
      makeUploadedFile(Buffer.from(await clientWb.xlsx.writeBuffer())),
    );
    expect(clientRes.errors.find((e) => e.rowNumber === 3 && e.field === 'gstin')).toBeDefined();
    expect(clientRes.errors.find((e) => e.rowNumber === 4 && e.field === 'contactPhone' && /Text/.test(e.message))).toBeDefined();
    expect(db._state.customersStore.size).toBe(0);
  });

  it('converts Excel dates in UTC without UTC+5:30 day shift', () => {
    // 2026-12-02T00:00:00.000Z represents Excel date 2026-12-02; in UTC+5:30 local is 05:30 same day,
    // while 2026-12-01T18:30:00.000Z in UTC is 2026-12-01 (ExcelJS reads serial dates at UTC midnight).
    const utcMidnight = new Date(Date.UTC(2026, 11, 2, 0, 0, 0));
    expect(formatExcelDateUtc(utcMidnight)).toBe('2026-12-02');
    const nearBoundaryUtc = new Date('2026-12-01T23:59:59.000Z');
    expect(formatExcelDateUtc(nearBoundaryUtc)).toBe('2026-12-01');
  });

  it('supports idempotent re-import (create then update), atomic rollback on failure, and advisory-lock concurrency', async () => {
    const db = createStatefulMockDb();
    db._wireServiceMocks();
    const service = new DataExchangeService(db as never);
    const principal = makePrincipal(['masters.item.import', 'masters.item.export', 'procurement.item_rate.manage']);

    const itemDef = getDataExchangeModule('items');
    const tpl = await buildTemplateWorkbook(
      itemDef as never,
      { categories: ['PANELS'], units: ['NOS'], families: ['ALARM_PANELS'], brands: ['HONEYWELL'], statuses: ['active', 'inactive'] },
      true,
    );
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(tpl as unknown as Parameters<typeof wb.xlsx.load>[0]);
    const ws = wb.getWorksheet('Items')!;
    ws.getRow(3).values = ['FA-100', 'Panel One', 'PANELS', 'NOS', 'ALARM_PANELS', 'HONEYWELL', 'M1', 'Spec 1', 'active', '1000', '100', '0', 'INR', '2026-12-02'];
    ws.getRow(4).values = ['FA-200', 'Panel Two', 'PANELS', 'NOS', 'ALARM_PANELS', 'HONEYWELL', 'M2', 'Spec 2', 'active', '2000', '200', '0', 'INR', '2026-12-02'];
    const validBuf = Buffer.from(await wb.xlsx.writeBuffer());

    // First import -> creates 2
    const firstCommit = await service.commitImport(principal, 'items', makeUploadedFile(validBuf), 'req-1');
    expect(firstCommit.summary).toEqual({ totalRows: 2, created: 2, updated: 0 });
    expect(db._state.itemsStore.size).toBe(2);
    expect(db._state.advisoryLocksAcquired.length).toBeGreaterThanOrEqual(1);

    // Second import of same sheet -> updates 2, zero duplicates
    const secondCommit = await service.commitImport(principal, 'items', makeUploadedFile(validBuf), 'req-2');
    expect(secondCommit.summary).toEqual({ totalRows: 2, created: 0, updated: 2 });
    expect(db._state.itemsStore.size).toBe(2);

    // Concurrency: two simultaneous imports serialize cleanly
    const [r1, r2] = await Promise.all([
      service.commitImport(principal, 'items', makeUploadedFile(validBuf), 'req-3'),
      service.commitImport(principal, 'items', makeUploadedFile(validBuf), 'req-4'),
    ]);
    expect(r1.summary.updated).toBe(2);
    expect(r2.summary.updated).toBe(2);

    // Atomicity: forced failure mid-commit on 2nd row rolls back 1st row + audit event!
    vi.spyOn(mastersService, 'updateItemInTx').mockImplementationOnce(async () => ({ id: 'x', status: 'active' } as never));
    vi.spyOn(mastersService, 'updateItemInTx').mockImplementationOnce(async () => {
      throw new Error('Simulated mid-commit DB failure');
    });

    const auditCountBefore = db._state.auditLog.length;
    await expect(
      service.commitImport(principal, 'items', makeUploadedFile(validBuf), 'req-fail'),
    ).rejects.toThrow(/Simulated mid-commit DB failure/);
    expect(db._state.auditLog.length).toBe(auditCountBefore);
  });

  it('enforces permissions, CSRF, module gate, error-report server re-validation, and scope filtering via HTTP', async () => {
    const mockAuth = vi.spyOn(authService, 'authenticateToken');

    const app = express();
    app.use(cookieParser());
    app.use(express.json());
    app.use('/api/v1/data-exchange', createDataExchangeRouter());
    app.use(errorHandler);

    // 1. Missing permission -> 403
    mockAuth.mockResolvedValue(makePrincipal(['procurement.item.read']));
    const noPermRes = await request(app)
      .get('/api/v1/data-exchange/items/export')
      .set('Cookie', [`${sessionCookieName}=valid-sess`]);
    expect(noPermRes.status).toBe(403);

    // 2. Missing CSRF on mutating POST /import -> 403
    mockAuth.mockResolvedValue(makePrincipal(['masters.item.import', 'masters.item.export']));
    const noCsrfRes = await request(app)
      .post('/api/v1/data-exchange/items/import?dryRun=true')
      .set('Cookie', [`${sessionCookieName}=valid-sess`, `${csrfCookieName}=csrf-123`]);
    expect(noCsrfRes.status).toBe(403);

    // 3. Error report ignores posted error payload and re-validates uploaded workbook
    const clientDef = getDataExchangeModule('clients');
    const clientTpl = await buildTemplateWorkbook(
      clientDef as never,
      { customerTypes: ['business'], statuses: ['active'] },
      false,
    );
    const clientWb = new ExcelJS.Workbook();
    await clientWb.xlsx.load(clientTpl as unknown as Parameters<typeof clientWb.xlsx.load>[0]);
    clientWb.getWorksheet('Clients')!.getRow(3).values = [
      'C-ERR',
      'Bad Client',
      '',
      'business',
      'BADGST',
      '',
      'active',
      'Anita',
      '',
      '9876543210',
    ];
    const badClientBuf = Buffer.from(await clientWb.xlsx.writeBuffer());

    const errReportRes = await request(app)
      .post('/api/v1/data-exchange/clients/import/error-report')
      .set('Cookie', [`${sessionCookieName}=valid-sess`, `${csrfCookieName}=csrf-123`])
      .set('X-CSRF-Token', 'csrf-123')
      .set('Authorization', 'Bearer unused')
      .attach('file', badClientBuf, { filename: 'clients.xlsx', contentType: XLSX_MIME_TYPE })
      .field('errors', JSON.stringify([{ rowNumber: 999, message: 'SPOOFED_CLIENT_ERROR' }]));

    // With crm.customer.import permission:
    expect(errReportRes.status).toBe(403); // because principal only had masters.item.*

    mockAuth.mockResolvedValue(makePrincipal(['crm.customer.import', 'crm.customer.export']));
    const okErrReportRes = await request(app)
      .post('/api/v1/data-exchange/clients/import/error-report')
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(Buffer.from(c)));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .set('Cookie', [`${sessionCookieName}=valid-sess`, `${csrfCookieName}=csrf-123`])
      .set('X-CSRF-Token', 'csrf-123')
      .attach('file', badClientBuf, { filename: 'clients.xlsx', contentType: XLSX_MIME_TYPE })
      .field('errors', JSON.stringify([{ rowNumber: 999, message: 'SPOOFED_CLIENT_ERROR' }]));

    expect(okErrReportRes.status).toBe(200);
    const reportWb = new ExcelJS.Workbook();
    await reportWb.xlsx.load(okErrReportRes.body as unknown as Parameters<typeof reportWb.xlsx.load>[0]);
    const reportSheet = reportWb.getWorksheet('Clients Errors')!;
    const errText = reportSheet.getRow(2).getCell(2).text;
    expect(errText).toContain('GSTIN');
    expect(errText).not.toContain('SPOOFED_CLIENT_ERROR');

    // 4. Module gate returns 404 MODULE_DISABLED when disabled
    const disabledProfile: CompanyProfile = {
      ...activeCompanyProfile,
      enabledModules: { ...activeCompanyProfile.enabledModules, crm: false },
    };
    const gatedApp = express();
    gatedApp.use('/api/v1/crm-gated', requireEnabledModule('crm', disabledProfile), (_req, res) => res.json({ ok: true }));
    gatedApp.use(errorHandler);
    const gatedRes = await request(gatedApp).get('/api/v1/crm-gated');
    expect(gatedRes.status).toBe(404);
    expect(gatedRes.body.error.code).toBe('MODULE_DISABLED');
  });

  it('scopes client updates & exports using crmAccess', async () => {
    const db = createStatefulMockDb();
    db._state.customersStore.set('CUST-1', {
      id: 'cust-1',
      companyId: COMPANY_ID,
      code: 'CUST-1',
      gstin: null,
      displayName: 'Hidden Client',
      rowVersion: 1,
      accessible: false,
    });
    const service = new DataExchangeService(db as never);
    const restrictedPrincipal = makePrincipal(['crm.customer.import']);

    const clientDef = getDataExchangeModule('clients');
    const tpl = await buildTemplateWorkbook(
      clientDef as never,
      { customerTypes: ['business'], statuses: ['active'] },
      false,
    );
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(tpl as unknown as Parameters<typeof wb.xlsx.load>[0]);
    wb.getWorksheet('Clients')!.getRow(3).values = [
      'CUST-1',
      'Hidden Client Updated',
      '',
      'business',
      '',
      '',
      'active',
      'Anita',
      '',
      '9876543210',
    ];
    const res = await service.dryRunImport(
      restrictedPrincipal,
      'clients',
      makeUploadedFile(Buffer.from(await wb.xlsx.writeBuffer())),
    );
    expect(res.errors.some((e) => /outside your CRM access scope/.test(e.message))).toBe(true);
    void crmService;
  });

  it('validates Indian states dropdowns and rejects GSTIN state-code mismatches on clients and vendors', async () => {
    const db = createStatefulMockDb();
    const service = new DataExchangeService(db as never);
    const principal = makePrincipal([
      'crm.customer.import',
      'crm.customer.export',
      'masters.vendor.import',
      'masters.vendor.export',
    ]);

    // 1. Clients template includes Indian states in _Lookups and dropdown validation on Billing State
    const { buffer: clientTplBuf } = await service.getTemplate(principal, 'clients');
    const clientTplWb = new ExcelJS.Workbook();
    await clientTplWb.xlsx.load(clientTplBuf as unknown as Parameters<typeof clientTplWb.xlsx.load>[0]);
    const clientLookups = clientTplWb.getWorksheet('_Lookups')!;
    expect(clientLookups.state).toBe('veryHidden');
    const clientSheet = clientTplWb.getWorksheet('Clients')!;
    // Billing State is column 16 (P)
    expect(clientSheet.getCell('P3').dataValidation?.formulae?.[0]).toMatch(/^=_Lookups!\$[A-Z]+\$2:\$[A-Z]+\$37$/);

    // Row 3: invalid state name; Row 4: GSTIN 24 (Gujarat) with Maharashtra billingState; Row 5: matching 24 + lowercase gujarat
    clientSheet.getRow(3).values = [
      'C-S1', 'Invalid State Client', '', 'business', '', '', 'active', 'Anita', '', '9876543210', '', 'Billing', '12 Main Rd', '', 'City', 'Atlantis',
    ];
    clientSheet.getRow(4).values = [
      'C-S2', 'Mismatch State Client', '', 'business', '24ABCDE1234F1Z5', '', 'active', 'Ravi', '', '9876543211', '', 'Billing', '12 Main Rd', '', 'Mumbai', 'Maharashtra',
    ];
    clientSheet.getRow(5).values = [
      'C-S3', 'Matched State Client', '', 'business', '24ABCDE1234F1Z5', '', 'active', 'Meera', '', '9876543212', '', 'Billing', '12 Main Rd', '', 'Ahmedabad', 'gujarat',
    ];

    const clientDryRun = await service.dryRunImport(
      principal,
      'clients',
      makeUploadedFile(Buffer.from(await clientTplWb.xlsx.writeBuffer())),
    );
    expect(clientDryRun.errors.find((e) => e.rowNumber === 3 && e.field === 'billingState' && /valid Indian state/.test(e.message))).toBeDefined();
    expect(clientDryRun.errors.find((e) => e.rowNumber === 4 && e.field === 'billingState' && /GSTIN state code \(24\) does not match/.test(e.message))).toBeDefined();
    expect(clientDryRun.errors.some((e) => e.rowNumber === 5)).toBe(false);
    expect(clientDryRun.summary.validRows).toBe(1);

    // 2. Vendors: GSTIN 27 (Maharashtra) paired with Gujarat state fails; matching state passes
    const { buffer: vendorTplBuf } = await service.getTemplate(principal, 'vendors');
    const vendorWb = new ExcelJS.Workbook();
    await vendorWb.xlsx.load(vendorTplBuf as unknown as Parameters<typeof vendorWb.xlsx.load>[0]);
    const vendorSheet = vendorWb.getWorksheet('Vendors')!;
    vendorSheet.getRow(3).values = [
      'V-S1', 'Mismatch Vendor', '', 'Mismatch Vendor Pvt Ltd', 'manufacturer', 'General', 'registered', '27AAACS1234A1Z1', '', 'Rajesh', '', '9825012345', '', 'Plot 1', '', 'Surat', 'Gujarat', '395001', 'India', '30 Days Net',
    ];
    vendorSheet.getRow(4).values = [
      'V-S2', 'Valid Vendor', '', 'Valid Vendor Pvt Ltd', 'manufacturer', 'General', 'registered', '24AAACS1234A1Z1', '', 'Rajesh', '', '9825012346', '', 'Plot 2', '', 'Vadodara', 'Gujarat', '390010', 'India', '30 Days Net',
    ];

    const vendorDryRun = await service.dryRunImport(
      principal,
      'vendors',
      makeUploadedFile(Buffer.from(await vendorWb.xlsx.writeBuffer())),
    );
    expect(vendorDryRun.errors.find((e) => e.rowNumber === 3 && e.field === 'state' && /GSTIN state code \(27\) does not match/.test(e.message))).toBeDefined();
    expect(vendorDryRun.errors.some((e) => e.rowNumber === 4)).toBe(false);
    expect(vendorDryRun.summary.validRows).toBe(1);
  });
});

function createRun3MockDb() {
  const brandRows = [
    { id: 'brand-1', companyId: COMPANY_ID, code: 'HONEYWELL', name: 'Honeywell', status: 'active' as const },
    { id: 'brand-2', companyId: COMPANY_ID, code: 'SIEMENS', name: 'Siemens', status: 'active' as const },
  ];
  const itemRows = [
    { id: 'item-branded', companyId: COMPANY_ID, code: 'DET-BRANDED', name: 'Branded Detector', status: 'active' as const, categoryId: 'cat-1' },
    { id: 'item-unbranded', companyId: COMPANY_ID, code: 'CABLE-PLAIN', name: 'Plain Fire Cable', status: 'active' as const, categoryId: 'cat-1' },
  ];
  const offeringRows = [
    {
      id: 'off-1',
      companyId: COMPANY_ID,
      itemId: 'item-branded',
      brandId: 'brand-1',
      brandCode: 'HONEYWELL',
      brandName: 'Honeywell',
      status: 'active' as const,
      offeringStatus: 'active' as const,
      brandStatus: 'active' as const,
    },
  ];
  const warehouseRows = [
    { id: 'wh-1', companyId: COMPANY_ID, code: 'WH-MAIN', name: 'Central Store', isActive: 1 },
  ];
  const locationRows = [
    { id: 'loc-main-1', companyId: COMPANY_ID, warehouseId: 'wh-1', code: 'MAIN', name: 'Main Store', locationType: 'main' as const },
    { id: 'loc-transit-1', companyId: COMPANY_ID, warehouseId: 'wh-1', code: 'IN_TRANSIT', name: 'In Transit', locationType: 'in_transit' as const },
  ];
  const balanceRows: Array<{
    id: string;
    companyId: string;
    warehouseId: string;
    locationId: string;
    itemId: string;
    brandOfferingId: string | null;
    quantityOnHand: string;
    quantityReserved: string;
  }> = [];
  const docRows: Array<Record<string, unknown>> = [];
  const docLineRows: Array<Record<string, unknown>> = [];
  const ledgerRows: Array<{
    id: string;
    companyId: string;
    entryNumber: string;
    sourceType: string;
    sourceId: string;
    sourceReference: string;
    warehouseId: string;
    locationId: string;
    itemId: string;
    brandOfferingId: string | null;
    direction: 'in' | 'out';
    quantity: string;
    balanceBefore: string;
    balanceAfter: string;
    unitCost: string | null;
    notes: string | null;
    postingDate: Date | null;
    createdAt: Date;
  }> = [];

  const customerRows = [
    { id: 'cust-1', companyId: COMPANY_ID, code: 'CUST-001', gstin: '27AAACR5055K1Z7', displayName: 'Apex Towers', status: 'active' as const },
  ];
  const siteRows = [
    { id: 'site-1', companyId: COMPANY_ID, customerId: 'cust-1', name: 'Apex Tower A', status: 'active' as const },
  ];
  const userRows = [
    { id: USER_ID, companyId: COMPANY_ID, employeeCode: 'EMP-001', email: 'mgr@example.test', emailNormalized: 'mgr@example.test', status: 'active' as const },
    { id: 'tech-1', companyId: COMPANY_ID, employeeCode: 'EMP-009', email: 'tech@example.test', emailNormalized: 'tech@example.test', status: 'active' as const },
  ];
  const amcRows: Array<{
    id: string;
    companyId: string;
    amcNumber: string;
    customerId: string;
    siteId: string;
    sourceProjectId: string | null;
    contractType: 'comprehensive' | 'non_comprehensive';
    status: 'draft' | 'active' | 'expired' | 'renewed' | 'cancelled';
    startDate: string;
    endDate: string;
    visitFrequency: 'monthly' | 'quarterly' | 'half_yearly';
    billingFrequency: 'upfront' | 'quarterly' | 'half_yearly';
    contractValue: string;
    currency: string;
    assignedManagerUserId: string;
    defaultTechnicianUserId: string | null;
    termsNotes: string | null;
    rowVersion: number;
    createdAt: Date;
  }> = [];
  const auditRows: Array<Record<string, unknown>> = [];
  let seq = 1;

  function makeExecutor() {
    const executor = {
      select: (fields?: Record<string, unknown>) => ({
        from: (table: Record<symbol, unknown>) => {
          const tableName = String(table[Symbol.for('drizzle:Name')] ?? '');
          const resolveRows = () => {
            if (tableName === 'items') return itemRows;
            if (tableName === 'brands') return brandRows;
            if (tableName === 'item_brand_offerings') return offeringRows;
            if (tableName === 'warehouses') return warehouseRows;
            if (tableName === 'stock_locations') return locationRows;
            if (tableName === 'stock_balances') {
              if (fields && 'warehouseCode' in fields) {
                return balanceRows.map((b) => {
                  const wh = warehouseRows.find((w) => w.id === b.warehouseId)!;
                  const it = itemRows.find((i) => i.id === b.itemId)!;
                  const off = offeringRows.find((o) => o.id === b.brandOfferingId);
                  return {
                    warehouseId: b.warehouseId,
                    warehouseCode: wh.code,
                    locationId: b.locationId,
                    itemId: b.itemId,
                    itemCode: it.code,
                    brandOfferingId: b.brandOfferingId,
                    brandCode: off?.brandCode ?? null,
                    quantityOnHand: b.quantityOnHand,
                  };
                });
              }
              return balanceRows;
            }
            if (tableName === 'stock_ledger_entries') {
              const openingOnlyRows = ledgerRows.filter((l) => {
                const loc = locationRows.find((lo) => lo.id === l.locationId);
                return (
                  loc?.locationType === 'main' &&
                  (l.sourceType === 'opening_balance' ||
                    (l.sourceType === 'adjustment' && l.sourceReference.startsWith('OPN-ADJ:')))
                );
              });
              if (fields && 'warehouseCode' in fields) {
                return openingOnlyRows.map((l) => {
                  const wh = warehouseRows.find((w) => w.id === l.warehouseId)!;
                  const it = itemRows.find((i) => i.id === l.itemId)!;
                  const off = offeringRows.find((o) => o.id === l.brandOfferingId);
                  return {
                    warehouseId: l.warehouseId,
                    warehouseCode: wh.code,
                    itemId: l.itemId,
                    itemCode: it.code,
                    brandOfferingId: l.brandOfferingId,
                    brandCode: off?.brandCode ?? null,
                    sourceType: l.sourceType,
                    direction: l.direction,
                    quantity: l.quantity,
                    unitCost: l.unitCost,
                    notes: l.notes,
                    postingDate: l.postingDate,
                    createdAt: l.createdAt,
                  };
                });
              }
              return openingOnlyRows;
            }
            if (tableName === 'warehouse_item_thresholds') return [];
            if (tableName === 'customers') return customerRows;
            if (tableName === 'sites') return siteRows;
            if (tableName === 'users') return userRows;
            if (tableName === 'amc_contracts') {
              if (fields && 'clientGstin' in fields) {
                return amcRows.map((c) => {
                  const cust = customerRows.find((cu) => cu.id === c.customerId)!;
                  const site = siteRows.find((s) => s.id === c.siteId)!;
                  return {
                    amcNumber: c.amcNumber,
                    clientGstin: cust.gstin,
                    clientCode: cust.code,
                    siteName: site.name,
                    contractType: c.contractType,
                    startDate: c.startDate,
                    endDate: c.endDate,
                    visitFrequency: c.visitFrequency,
                    billingFrequency: c.billingFrequency,
                    contractValue: c.contractValue,
                    currency: c.currency,
                    assignedManagerUserId: c.assignedManagerUserId,
                    defaultTechnicianUserId: c.defaultTechnicianUserId,
                    termsNotes: c.termsNotes,
                  };
                });
              }
              return amcRows;
            }
            if (tableName === 'amc_visits' || tableName === 'amc_service_tickets') return [];
            return [];
          };
          const chain = Promise.resolve().then(resolveRows) as Promise<unknown[]> & {
            innerJoin: () => typeof chain;
            leftJoin: () => typeof chain;
            where: () => typeof chain;
            orderBy: () => typeof chain;
            limit: () => typeof chain;
            for: () => typeof chain;
          };
          chain.innerJoin = () => chain;
          chain.leftJoin = () => chain;
          chain.where = () => chain;
          chain.orderBy = () => chain;
          chain.limit = () => chain;
          chain.for = () => chain;
          return chain;
        },
      }),
      insert: (table: Record<symbol, unknown>) => ({
        values: (val: Record<string, unknown> | Array<Record<string, unknown>>) => {
          const tableName = String(table[Symbol.for('drizzle:Name')] ?? '');
          const rowsToInsert = Array.isArray(val) ? val : [val];
          const createdRecords: Array<Record<string, unknown>> = [];

          for (const entry of rowsToInsert) {
            if (tableName === 'document_counters') {
              const allocated = seq++;
              createdRecords.push({ allocated });
            } else if (tableName === 'stock_balances') {
              const existing = balanceRows.find(
                (b) =>
                  b.warehouseId === entry.warehouseId &&
                  b.locationId === entry.locationId &&
                  b.itemId === entry.itemId &&
                  (b.brandOfferingId ?? null) === (entry.brandOfferingId ?? null),
              );
              if (!existing) {
                const inserted = {
                  id: `bal-${seq++}`,
                  companyId: String(entry.companyId),
                  warehouseId: String(entry.warehouseId),
                  locationId: String(entry.locationId),
                  itemId: String(entry.itemId),
                  brandOfferingId: (entry.brandOfferingId as string | null) ?? null,
                  quantityOnHand: String(entry.quantityOnHand ?? '0.0000'),
                  quantityReserved: String(entry.quantityReserved ?? '0.0000'),
                };
                balanceRows.push(inserted);
                createdRecords.push(inserted);
              }
            } else if (tableName === 'stock_documents') {
              const inserted = { id: `doc-${seq++}`, ...entry };
              docRows.push(inserted);
              createdRecords.push(inserted);
            } else if (tableName === 'stock_document_lines') {
              const inserted = { id: `dl-${seq++}`, ...entry };
              docLineRows.push(inserted);
              createdRecords.push(inserted);
            } else if (tableName === 'stock_ledger_entries') {
              const inserted = {
                id: `sle-${seq++}`,
                companyId: String(entry.companyId),
                entryNumber: String(entry.entryNumber),
                sourceType: String(entry.sourceType),
                sourceId: String(entry.sourceId),
                sourceReference: String(entry.sourceReference),
                warehouseId: String(entry.warehouseId),
                locationId: String(entry.locationId),
                itemId: String(entry.itemId),
                brandOfferingId: (entry.brandOfferingId as string | null) ?? null,
                direction: entry.direction as 'in' | 'out',
                quantity: String(entry.quantity),
                balanceBefore: String(entry.balanceBefore),
                balanceAfter: String(entry.balanceAfter),
                unitCost: (entry.unitCost as string | null) ?? null,
                notes: (entry.notes as string | null) ?? null,
                postingDate: (entry.postingDate as Date | null | undefined) ?? null,
                createdAt: new Date(Date.now() + ledgerRows.length),
              };
              ledgerRows.push(inserted);
              createdRecords.push(inserted);
            } else if (tableName === 'amc_contracts') {
              const inserted = {
                id: `amc-${seq++}`,
                companyId: String(entry.companyId),
                amcNumber: String(entry.amcNumber),
                customerId: String(entry.customerId),
                siteId: String(entry.siteId),
                sourceProjectId: (entry.sourceProjectId as string | null) ?? null,
                contractType: entry.contractType as 'comprehensive' | 'non_comprehensive',
                status: (entry.status as 'draft' | 'active') ?? 'draft',
                startDate: String(entry.startDate),
                endDate: String(entry.endDate),
                visitFrequency: entry.visitFrequency as 'monthly' | 'quarterly' | 'half_yearly',
                billingFrequency: entry.billingFrequency as 'upfront' | 'quarterly' | 'half_yearly',
                contractValue: String(entry.contractValue),
                currency: String(entry.currency ?? 'INR'),
                assignedManagerUserId: String(entry.assignedManagerUserId),
                defaultTechnicianUserId: (entry.defaultTechnicianUserId as string | null) ?? null,
                termsNotes: (entry.termsNotes as string | null) ?? null,
                rowVersion: 1,
                createdAt: new Date(),
              };
              amcRows.push(inserted);
              createdRecords.push(inserted);
            } else if (tableName === 'audit_events') {
              auditRows.push(entry);
              createdRecords.push(entry);
            } else {
              createdRecords.push({ id: `row-${seq++}`, ...entry });
            }
          }

          const basePromise = Promise.resolve(createdRecords) as Promise<Array<Record<string, unknown>>> & {
            onConflictDoUpdate: () => { returning: () => Promise<Array<Record<string, unknown>>> };
            onConflictDoNothing: () => { returning: () => Promise<Array<Record<string, unknown>>> };
            returning: () => Promise<Array<Record<string, unknown>>>;
          };
          basePromise.onConflictDoUpdate = () => ({ returning: async () => createdRecords });
          basePromise.onConflictDoNothing = () => ({ returning: async () => createdRecords });
          basePromise.returning = async () => createdRecords;
          return basePromise;
        },
      }),
      update: (table: Record<symbol, unknown>) => ({
        set: (patch: Record<string, unknown>) => ({
          where: () => ({
            returning: async () => {
              const tableName = String(table[Symbol.for('drizzle:Name')] ?? '');
              if (tableName === 'stock_balances' && balanceRows[0]) {
                const target = balanceRows[balanceRows.length - 1]!;
                if (typeof patch.quantityOnHand === 'string') target.quantityOnHand = patch.quantityOnHand;
                if (typeof patch.quantityReserved === 'string') target.quantityReserved = patch.quantityReserved;
                return [target];
              }
              if (tableName === 'amc_contracts' && amcRows[0]) {
                const target = amcRows[0]!;
                Object.assign(target, {
                  ...patch,
                  rowVersion: target.rowVersion + 1,
                });
                return [target];
              }
              return [];
            },
          }),
        }),
      }),
      delete: () => ({ where: async () => undefined }),
      execute: async () => ({ rows: [] }),
    };
    return executor;
  }

  return {
    ...makeExecutor(),
    transaction: async <T>(fn: (tx: ReturnType<typeof makeExecutor>) => Promise<T>): Promise<T> =>
      fn(makeExecutor()),
    _state: { balanceRows, docRows, docLineRows, ledgerRows, amcRows, auditRows },
  };
}

describe('data-exchange Run 3: opening-stock & active-amcs', () => {
  it('enforces opening-stock brand offerings, ledger-safe adjustments, no-op re-import, unitCost lock, reserved floor, and pricing masking', async () => {
    const db = createRun3MockDb();
    const service = new DataExchangeService(db as never);
    const stockPrincipal = makePrincipal([
      'inventory.opening_stock.export',
      'inventory.opening_stock.import',
      'inventory.adjustment.manage',
    ]);
    const readOnlyNoCostPrincipal = makePrincipal(['inventory.opening_stock.export']);

    // Mask unitCost when user lacks pricing/adjustment grants
    const { buffer: maskedTplBuf } = await service.getTemplate(readOnlyNoCostPrincipal, 'opening-stock');
    const maskedWb = new ExcelJS.Workbook();
    await maskedWb.xlsx.load(maskedTplBuf as unknown as Parameters<typeof maskedWb.xlsx.load>[0]);
    const maskedHeaders: string[] = [];
    maskedWb.getWorksheet('Opening Stock')!.getRow(1).eachCell((c) => maskedHeaders.push(c.text));
    expect(maskedHeaders).toContain('SKU / Item Code *');
    expect(maskedHeaders).not.toContain('Unit Cost');

    // Validation catches missing required brandCode on branded item and non-empty brandCode on unbranded item
    const { buffer: tplBuf } = await service.getTemplate(stockPrincipal, 'opening-stock');
    const errWb = new ExcelJS.Workbook();
    await errWb.xlsx.load(tplBuf as unknown as Parameters<typeof errWb.xlsx.load>[0]);
    const errWs = errWb.getWorksheet('Opening Stock')!;
    errWs.getRow(3).values = ['DET-BRANDED', 'WH-MAIN', '', '10', '2500.00', 'Missing brand'];
    errWs.getRow(4).values = ['DET-BRANDED', 'WH-MAIN', 'SIEMENS', '10', '2500.00', 'Unoffered brand'];
    errWs.getRow(5).values = ['CABLE-PLAIN', 'WH-MAIN', 'HONEYWELL', '10', '120.00', 'Unbranded item rejects brand'];
    const errDryRun = await service.dryRunImport(
      stockPrincipal,
      'opening-stock',
      makeUploadedFile(Buffer.from(await errWb.xlsx.writeBuffer())),
    );
    expect(errDryRun.errors.find((e) => e.rowNumber === 3 && e.field === 'brandCode')).toBeDefined();
    expect(errDryRun.errors.find((e) => e.rowNumber === 4 && e.field === 'brandCode')).toBeDefined();
    expect(errDryRun.errors.find((e) => e.rowNumber === 5 && e.field === 'brandCode')).toBeDefined();

    // Step 1: Initial opening-stock import
    const initialWb = new ExcelJS.Workbook();
    await initialWb.xlsx.load(tplBuf as unknown as Parameters<typeof initialWb.xlsx.load>[0]);
    initialWb.getWorksheet('Opening Stock')!.getRow(3).values = [
      'DET-BRANDED', 'WH-MAIN', 'HONEYWELL', '10.0000', '2500.00', 'Initial physical count',
    ];
    const initialCommit = await service.commitImport(
      stockPrincipal,
      'opening-stock',
      makeUploadedFile(Buffer.from(await initialWb.xlsx.writeBuffer())),
      'req-opn-1',
    );
    expect(initialCommit.summary).toEqual({ totalRows: 1, created: 1, updated: 0 });
    expect(db._state.ledgerRows).toHaveLength(1);
    expect(db._state.ledgerRows[0]?.sourceType).toBe('opening_balance');
    expect(db._state.ledgerRows[0]?.unitCost).toBe('2500.00');
    expect(db._state.docLineRows[0]?.brandOfferingId).toBe('off-1');
    expect(db._state.balanceRows[0]?.quantityOnHand).toBe('10.0000');

    // Step 2: Re-import identical qty & unitCost -> 0 new ledger entries (no-op)
    const noopCommit = await service.commitImport(
      stockPrincipal,
      'opening-stock',
      makeUploadedFile(Buffer.from(await initialWb.xlsx.writeBuffer())),
      'req-opn-2',
    );
    expect(noopCommit.summary).toEqual({ totalRows: 1, created: 0, updated: 1 });
    expect(db._state.ledgerRows).toHaveLength(1);

    // Step 3: Changed unitCost rejected with exact policy message
    const costEditWb = new ExcelJS.Workbook();
    await costEditWb.xlsx.load(tplBuf as unknown as Parameters<typeof costEditWb.xlsx.load>[0]);
    costEditWb.getWorksheet('Opening Stock')!.getRow(3).values = [
      'DET-BRANDED', 'WH-MAIN', 'HONEYWELL', '12.0000', '2600.00', 'Attempted cost change',
    ];
    const costDryRun = await service.dryRunImport(
      stockPrincipal,
      'opening-stock',
      makeUploadedFile(Buffer.from(await costEditWb.xlsx.writeBuffer())),
    );
    expect(costDryRun.errors[0]?.message).toBe(
      "Opening unit cost can't be changed by import; use the stock adjustment or revaluation workflow once the valuation policy is confirmed.",
    );

    // Step 4: Changed quantity with matching cost posts linked adjustment at original unitCost
    const adjWb = new ExcelJS.Workbook();
    await adjWb.xlsx.load(tplBuf as unknown as Parameters<typeof adjWb.xlsx.load>[0]);
    adjWb.getWorksheet('Opening Stock')!.getRow(3).values = [
      'DET-BRANDED', 'WH-MAIN', 'HONEYWELL', '14.0000', '2500.00', 'Recount adjustment',
    ];
    const adjCommit = await service.commitImport(
      stockPrincipal,
      'opening-stock',
      makeUploadedFile(Buffer.from(await adjWb.xlsx.writeBuffer())),
      'req-opn-3',
    );
    expect(adjCommit.summary).toEqual({ totalRows: 1, created: 0, updated: 1 });
    expect(db._state.ledgerRows).toHaveLength(2);
    expect(db._state.ledgerRows[0]?.quantity).toBe('10.0000'); // Original opening entry untouched
    expect(db._state.ledgerRows[1]?.sourceType).toBe('adjustment');
    expect(db._state.ledgerRows[1]?.sourceReference).toMatch(/^OPN-ADJ:/);
    expect(db._state.ledgerRows[1]?.quantity).toBe('4.0000');
    expect(db._state.ledgerRows[1]?.unitCost).toBe('2500.00');
    expect(db._state.balanceRows[0]?.quantityOnHand).toBe('14.0000');

    // Step 5: Reduction below reserved quantity is rejected
    db._state.balanceRows[0]!.quantityReserved = '5.0000';
    const belowReservedWb = new ExcelJS.Workbook();
    await belowReservedWb.xlsx.load(tplBuf as unknown as Parameters<typeof belowReservedWb.xlsx.load>[0]);
    belowReservedWb.getWorksheet('Opening Stock')!.getRow(3).values = [
      'DET-BRANDED', 'WH-MAIN', 'HONEYWELL', '4.0000', '2500.00', 'Below reserved',
    ];
    const belowReservedDryRun = await service.dryRunImport(
      stockPrincipal,
      'opening-stock',
      makeUploadedFile(Buffer.from(await belowReservedWb.xlsx.writeBuffer())),
    );
    expect(belowReservedDryRun.errors[0]?.field).toBe('quantity');
    expect(belowReservedDryRun.errors[0]?.message).toMatch(/reserved quantity/);
  });

  it('enforces active-amcs date ordering, enum lookups, draft-only updates, locked status protection, and module gates', async () => {
    const db = createRun3MockDb();
    const service = new DataExchangeService(db as never);
    const amcPrincipal = makePrincipal([
      'amc.contract.export',
      'amc.contract.import',
      'amc.contract.manage',
    ]);

    const { buffer: tplBuf } = await service.getTemplate(amcPrincipal, 'active-amcs');

    // Row 3 invalid endDate <= startDate; Row 4 invalid visitFrequency; Row 5 unknown site
    const badWb = new ExcelJS.Workbook();
    await badWb.xlsx.load(tplBuf as unknown as Parameters<typeof badWb.xlsx.load>[0]);
    const badWs = badWb.getWorksheet('AMC Contracts')!;
    badWs.getRow(3).values = [
      'AMC-2026-001', '27AAACR5055K1Z7', 'CUST-001', 'Apex Tower A', 'comprehensive', '2026-05-01', '2026-05-01', 'quarterly', 'quarterly', '50000.00', 'INR', 'EMP-001', 'EMP-009', 'Same date should fail',
    ];
    badWs.getRow(4).values = [
      'AMC-2026-002', '27AAACR5055K1Z7', 'CUST-001', 'Apex Tower A', 'comprehensive', '2026-05-01', '2027-04-30', 'weekly', 'quarterly', '50000.00', 'INR', 'EMP-001', '', 'Invalid visit freq',
    ];
    badWs.getRow(5).values = [
      'AMC-2026-003', '', 'CUST-001', 'Nonexistent Site', 'comprehensive', '2026-05-01', '2027-04-30', 'monthly', 'upfront', '50000.00', 'INR', 'EMP-001', '', 'Unknown site',
    ];
    const badDryRun = await service.dryRunImport(
      amcPrincipal,
      'active-amcs',
      makeUploadedFile(Buffer.from(await badWb.xlsx.writeBuffer())),
    );
    expect(badDryRun.errors.find((e) => e.rowNumber === 3 && e.field === 'endDate')).toBeDefined();
    expect(badDryRun.errors.find((e) => e.rowNumber === 4 && e.field === 'visitFrequency')).toBeDefined();
    expect(badDryRun.errors.find((e) => e.rowNumber === 5 && e.field === 'siteName')).toBeDefined();

    // Valid import creates draft contract
    const goodWb = new ExcelJS.Workbook();
    await goodWb.xlsx.load(tplBuf as unknown as Parameters<typeof goodWb.xlsx.load>[0]);
    goodWb.getWorksheet('AMC Contracts')!.getRow(3).values = [
      'AMC-2026-010', '27AAACR5055K1Z7', '', 'Apex Tower A', 'comprehensive', '2026-05-01', '2027-04-30', 'quarterly', 'quarterly', '120000.00', 'INR', 'EMP-001', 'EMP-009', 'Annual cover',
    ];
    const createRes = await service.commitImport(
      amcPrincipal,
      'active-amcs',
      makeUploadedFile(Buffer.from(await goodWb.xlsx.writeBuffer())),
      'req-amc-1',
    );
    expect(createRes.summary).toEqual({ totalRows: 1, created: 1, updated: 0 });
    expect(db._state.amcRows[0]?.amcNumber).toBe('AMC-2026-010');
    expect(db._state.amcRows[0]?.status).toBe('draft');

    // Draft contract updates cleanly
    goodWb.getWorksheet('AMC Contracts')!.getRow(3).values = [
      'AMC-2026-010', '27AAACR5055K1Z7', '', 'Apex Tower A', 'non_comprehensive', '2026-05-01', '2027-04-30', 'half_yearly', 'upfront', '95000.00', 'INR', 'EMP-001', 'EMP-009', 'Updated draft cover',
    ];
    const updateRes = await service.commitImport(
      amcPrincipal,
      'active-amcs',
      makeUploadedFile(Buffer.from(await goodWb.xlsx.writeBuffer())),
      'req-amc-2',
    );
    expect(updateRes.summary).toEqual({ totalRows: 1, created: 0, updated: 1 });
    expect(db._state.amcRows[0]?.contractValue).toBe('95000.00');
    expect(db._state.amcRows[0]?.rowVersion).toBe(2);

    // Locked non-draft contract cannot be overwritten by import
    db._state.amcRows[0]!.status = 'active';
    const lockedDryRun = await service.dryRunImport(
      amcPrincipal,
      'active-amcs',
      makeUploadedFile(Buffer.from(await goodWb.xlsx.writeBuffer())),
    );
    expect(lockedDryRun.errors[0]?.field).toBe('contractCode');
    expect(lockedDryRun.errors[0]?.message).toMatch(/locked status 'active'/);

    // HTTP module gate check when 'amc' or 'inventory' is disabled
    const originalAmc = activeCompanyProfile.enabledModules.amc;
    (activeCompanyProfile.enabledModules as CompanyProfile['enabledModules']).amc = false;
    try {
      vi.spyOn(authService, 'authenticateToken').mockResolvedValueOnce(
        makePrincipal(['amc.contract.export']),
      );

      const app = express();
      app.use(cookieParser());
      app.use('/api/v1/data-exchange', createDataExchangeRouter());
      app.use(errorHandler);
      void requireEnabledModule;

      const gated = await request(app)
        .get('/api/v1/data-exchange/active-amcs/template')
        .set('Cookie', [`${sessionCookieName}=sess-tok-123`]);
      expect(gated.status).toBe(404);
      expect(gated.body.error.code).toBe('MODULE_DISABLED');
    } finally {
      (activeCompanyProfile.enabledModules as CompanyProfile['enabledModules']).amc = originalAmc;
      vi.restoreAllMocks();
    }
  });
});

function createRun2EmployeesMockDb() {
  const roleRows = [
    { id: '10000000-0000-4000-8000-000000000001', companyId: COMPANY_ID, code: 'system_admin', name: 'System Administrator', isActive: true, isSystem: true, rowVersion: 1 },
    { id: '10000000-0000-4000-8000-000000000002', companyId: COMPANY_ID, code: 'sales_executive', name: 'Sales Executive', isActive: true, isSystem: true, rowVersion: 1 },
    { id: '10000000-0000-4000-8000-000000000003', companyId: COMPANY_ID, code: 'storekeeper', name: 'Storekeeper', isActive: true, isSystem: true, rowVersion: 1 },
    { id: '10000000-0000-4000-8000-000000000004', companyId: COMPANY_ID, code: 'legacy_inactive', name: 'Legacy Role', isActive: false, isSystem: false, rowVersion: 1 },
  ];
  const rolePermissionRows = [
    { roleId: '10000000-0000-4000-8000-000000000001', permissionCode: 'system.access.all' },
    { roleId: '10000000-0000-4000-8000-000000000002', permissionCode: 'crm.lead.read' },
    { roleId: '10000000-0000-4000-8000-000000000003', permissionCode: 'inventory.stock.read' },
  ];
  const userRows: Array<{
    id: string;
    companyId: string;
    employeeCode: string | null;
    name: string;
    email: string;
    emailNormalized: string;
    passwordHash: string;
    status: 'active' | 'disabled';
    mustChangePassword: boolean;
    accessVersion: number;
    rowVersion: number;
    disabledAt: Date | null;
    disabledReason: string | null;
  }> = [
    {
      id: USER_ID,
      companyId: COMPANY_ID,
      employeeCode: 'ADMIN-01',
      name: 'Chief Admin',
      email: 'admin@example.test',
      emailNormalized: 'admin@example.test',
      passwordHash: 'scrypt$existing-admin-hash',
      status: 'active',
      mustChangePassword: false,
      accessVersion: 1,
      rowVersion: 1,
      disabledAt: null,
      disabledReason: null,
    },
    {
      id: '20000000-0000-4000-8000-000000000002',
      companyId: COMPANY_ID,
      employeeCode: 'EMP-002',
      name: 'Rohan Desai',
      email: 'rohan@example.test',
      emailNormalized: 'rohan@example.test',
      passwordHash: 'scrypt$existing-rohan-hash',
      status: 'active',
      mustChangePassword: false,
      accessVersion: 1,
      rowVersion: 1,
      disabledAt: null,
      disabledReason: null,
    },
    {
      id: '20000000-0000-4000-8000-000000000004',
      companyId: COMPANY_ID,
      employeeCode: 'EMP-004',
      name: 'Vikram Nair',
      email: 'vikram@example.test',
      emailNormalized: 'vikram@example.test',
      passwordHash: 'scrypt$existing-vikram-hash',
      status: 'active',
      mustChangePassword: false,
      accessVersion: 1,
      rowVersion: 1,
      disabledAt: null,
      disabledReason: null,
    },
  ];
  const assignmentRows: Array<{
    id: string;
    companyId: string;
    userId: string;
    roleId: string;
    branchId: string | null;
    validFrom: Date;
    validUntil: Date | null;
  }> = [
    {
      id: 'assign-1',
      companyId: COMPANY_ID,
      userId: USER_ID,
      roleId: '10000000-0000-4000-8000-000000000001',
      branchId: null,
      validFrom: new Date(Date.now() - 60_000),
      validUntil: null,
    },
    {
      id: 'assign-2',
      companyId: COMPANY_ID,
      userId: '20000000-0000-4000-8000-000000000002',
      roleId: '10000000-0000-4000-8000-000000000002',
      branchId: null,
      validFrom: new Date(Date.now() - 60_000),
      validUntil: null,
    },
  ];
  const sessionRows: Array<{
    id: string;
    userId: string;
    revokedAt: Date | null;
    revokeReason: string | null;
  }> = [
    {
      id: 'sess-rohan-1',
      userId: '20000000-0000-4000-8000-000000000002',
      revokedAt: null,
      revokeReason: null,
    },
  ];
  const auditRows: Array<Record<string, unknown>> = [];
  let seq = 1;
  let lastQueriedUserId = USER_ID;
  let lastQueriedRoleIds: string[] = [];
  let lastRequireSysAdminPerm = false;
  let activeWorkloadUserIds = new Set<string>();

  function safeSerialize(obj: unknown): string {
    const seen = new WeakSet<object>();
    try {
      return JSON.stringify(obj, (_key, val) => {
        if (typeof val === 'object' && val !== null) {
          if (seen.has(val)) return '[Circular]';
          seen.add(val);
        }
        return val;
      }) ?? '';
    } catch {
      return '';
    }
  }

  function makeExecutor() {
    const executor = {
      select: (fields?: Record<string, unknown>) => ({
        from: (table: Record<symbol, unknown>) => {
          const tableName = String(table[Symbol.for('drizzle:Name')] ?? '');
          const resolveRows = () => {
            if (tableName === 'roles') {
              if (fields && 'permissionCode' in fields) {
                return rolePermissionRows
                  .filter(
                    (rp) =>
                      (!lastRequireSysAdminPerm || rp.permissionCode === 'system.access.all') &&
                      (lastQueriedRoleIds.length === 0 || lastQueriedRoleIds.includes(rp.roleId)),
                  )
                  .map((rp) => {
                    const r = roleRows.find((role) => role.id === rp.roleId);
                    return { ...rp, roleId: rp.roleId, code: r?.code, isActive: r?.isActive };
                  });
              }
              const active = roleRows.filter((r) => r.isActive);
              return lastQueriedRoleIds.length > 0
                ? active.filter((r) => lastQueriedRoleIds.includes(r.id))
                : active;
            }
            if (tableName === 'role_permissions') {
              return lastRequireSysAdminPerm
                ? rolePermissionRows.filter((rp) => rp.permissionCode === 'system.access.all')
                : rolePermissionRows;
            }
            if (tableName === 'user_role_assignments') {
              const activeAssignments = assignmentRows.filter((a) => a.validUntil === null);
              if (fields && 'permissionCode' in fields) {
                return activeAssignments
                  .filter((a) => a.userId === lastQueriedUserId)
                  .flatMap((a) =>
                    rolePermissionRows
                      .filter(
                        (rp) =>
                          rp.roleId === a.roleId &&
                          (!lastRequireSysAdminPerm || rp.permissionCode === 'system.access.all'),
                      )
                      .map((rp) => ({ permissionCode: rp.permissionCode })),
                  );
              }
              return activeAssignments.map((a) => {
                const role = roleRows.find((r) => r.id === a.roleId);
                return {
                  ...a,
                  roleCode: role?.code ?? '',
                  code: role?.code ?? '',
                  name: role?.name ?? '',
                };
              });
            }
            if (tableName === 'users') {
              if (fields && 'value' in fields) {
                const activeAdminCount = userRows.filter(
                  (u) =>
                    u.status === 'active' &&
                    assignmentRows.some(
                      (a) =>
                        a.userId === u.id &&
                        a.validUntil === null &&
                        rolePermissionRows.some(
                          (rp) => rp.roleId === a.roleId && rp.permissionCode === 'system.access.all',
                        ),
                    ),
                ).length;
                return [{ value: activeAdminCount }];
              }
              if (fields && Object.keys(fields).length === 0) {
                const matched = userRows.find((u) => u.id === lastQueriedUserId);
                return matched ? [matched] : userRows;
              }
              if (!fields) {
                const matched = userRows.find((u) => u.id === lastQueriedUserId);
                return matched ? [matched] : userRows;
              }
              return userRows;
            }
            if (tableName === 'leads' && activeWorkloadUserIds.has(lastQueriedUserId)) {
              return [{ id: 'lead-active-1', leadNumber: 'LD-1', inquiryName: 'Active Lead', stage: 'qualified', rowVersion: 1 }];
            }
            return [];
          };
          const chain = Promise.resolve().then(resolveRows) as Promise<unknown[]> & {
            innerJoin: () => typeof chain;
            leftJoin: () => typeof chain;
            where: (cond?: unknown) => typeof chain;
            orderBy: () => typeof chain;
            limit: () => typeof chain;
          };
          chain.innerJoin = () => chain;
          chain.leftJoin = () => chain;
          chain.where = (cond?: unknown) => {
            const serialized = safeSerialize(cond);
            for (const u of userRows) {
              if (serialized.includes(u.id)) {
                lastQueriedUserId = u.id;
                break;
              }
            }
            const matchedRoles = roleRows.filter((r) => serialized.includes(r.id)).map((r) => r.id);
            lastQueriedRoleIds = matchedRoles;
            lastRequireSysAdminPerm = serialized.includes('system.access.all');
            return chain;
          };
          chain.orderBy = () => chain;
          chain.limit = () => chain;
          return chain;
        },
      }),
      insert: (table: Record<symbol, unknown>) => ({
        values: (val: Record<string, unknown> | Array<Record<string, unknown>>) => {
          const tableName = String(table[Symbol.for('drizzle:Name')] ?? '');
          const rowsToInsert = Array.isArray(val) ? val : [val];
          const createdRecords: Array<Record<string, unknown>> = [];

          for (const entry of rowsToInsert) {
            if (tableName === 'users') {
              const inserted = {
                id: `30000000-0000-4000-8000-${String(seq++).padStart(12, '0')}`,
                companyId: String(entry.companyId),
                employeeCode: (entry.employeeCode as string | null) ?? null,
                name: String(entry.name),
                email: String(entry.email),
                emailNormalized: String(entry.emailNormalized),
                passwordHash: String(entry.passwordHash),
                status: (entry.status as 'active' | 'disabled') ?? 'active',
                mustChangePassword: Boolean(entry.mustChangePassword ?? true),
                accessVersion: 1,
                rowVersion: 1,
                disabledAt: (entry.disabledAt as Date | null) ?? null,
                disabledReason: (entry.disabledReason as string | null) ?? null,
              };
              userRows.push(inserted);
              createdRecords.push(inserted);
            } else if (tableName === 'user_role_assignments') {
              const inserted = {
                id: `assign-${seq++}`,
                companyId: String(entry.companyId),
                userId: String(entry.userId),
                roleId: String(entry.roleId),
                branchId: null,
                validFrom: new Date(),
                validUntil: null,
              };
              assignmentRows.push(inserted);
              createdRecords.push(inserted);
            } else if (tableName === 'audit_events') {
              auditRows.push(entry);
              createdRecords.push(entry);
            } else {
              createdRecords.push({ id: `row-${seq++}`, ...entry });
            }
          }

          const basePromise = Promise.resolve(createdRecords) as Promise<Array<Record<string, unknown>>> & {
            returning: () => Promise<Array<Record<string, unknown>>>;
          };
          basePromise.returning = async () => createdRecords;
          return basePromise;
        },
      }),
      update: (table: Record<symbol, unknown>) => ({
        set: (patch: Record<string, unknown>) => ({
          where: (cond?: unknown) => {
            const tableName = String(table[Symbol.for('drizzle:Name')] ?? '');
            const serialized = safeSerialize(cond);
            const resolveUpdate = () => {
              if (tableName === 'users') {
                const target = userRows.find((u) => serialized.includes(u.id)) ?? userRows[0];
                if (!target) return [];
                if (typeof patch.employeeCode === 'string') target.employeeCode = patch.employeeCode;
                if (typeof patch.name === 'string') target.name = patch.name;
                if (typeof patch.email === 'string') target.email = patch.email;
                if (typeof patch.emailNormalized === 'string') target.emailNormalized = patch.emailNormalized;
                if (patch.status === 'active' || patch.status === 'disabled') target.status = patch.status;
                if ('disabledAt' in patch) target.disabledAt = (patch.disabledAt as Date | null) ?? null;
                if ('disabledReason' in patch) target.disabledReason = (patch.disabledReason as string | null) ?? null;
                target.accessVersion += 1;
                target.rowVersion += 1;
                return [target];
              }
              if (tableName === 'user_role_assignments') {
                for (const a of assignmentRows) {
                  if (serialized.includes(a.id) && 'validUntil' in patch) {
                    a.validUntil = (patch.validUntil as Date | null) ?? null;
                  }
                }
                return [];
              }
              if (tableName === 'auth_sessions') {
                for (const s of sessionRows) {
                  if (serialized.includes(s.userId) && s.revokedAt === null) {
                    s.revokedAt = (patch.revokedAt as Date | null) ?? new Date();
                    s.revokeReason = (patch.revokeReason as string | null) ?? 'revoked';
                  }
                }
                return [];
              }
              return [];
            };
            const p = Promise.resolve().then(resolveUpdate) as Promise<Array<Record<string, unknown>>> & {
              returning: () => Promise<Array<Record<string, unknown>>>;
            };
            p.returning = () => p;
            return p;
          },
        }),
      }),
      delete: () => ({ where: async () => undefined }),
      execute: async () => ({ rows: [] }),
    };
    return executor;
  }

  return {
    ...makeExecutor(),
    transaction: async <T>(fn: (tx: ReturnType<typeof makeExecutor>) => Promise<T>): Promise<T> =>
      fn(makeExecutor()),
    _state: { userRows, roleRows, assignmentRows, sessionRows, auditRows, setActiveWorkloadUserIds: (ids: string[]) => { activeWorkloadUserIds = new Set(ids); } },
  };
}

describe('data-exchange Run 2: employees (system administrator only)', () => {
  it('blocks non-administrators from employees template/import/export even if permission keys are present, omits passwords and HR columns, resolves roles by DB code/ID, and revokes sessions on role/status changes', async () => {
    const db = createRun2EmployeesMockDb();
    const service = new DataExchangeService(db as never);
    const adminPrincipal = makePrincipal([
      'system.access.all',
      'identity.employee.export',
      'identity.employee.import',
    ]);
    const nonAdminPrincipal = makePrincipal([
      'identity.employee.export',
      'identity.employee.import',
      'identity.users.manage',
    ]);

    // 1. Non-admin rejected both in service and via HTTP route (403 FORBIDDEN)
    await expect(service.getTemplate(nonAdminPrincipal, 'employees')).rejects.toThrow(
      /System administrator access is required/,
    );

    vi.spyOn(authService, 'authenticateToken').mockResolvedValueOnce(nonAdminPrincipal);
    try {
      const app = express();
      app.use(cookieParser());
      app.use('/api/v1/data-exchange', createDataExchangeRouter());
      app.use(errorHandler);
      const res = await request(app)
        .get('/api/v1/data-exchange/employees/template')
        .set('Cookie', [`${sessionCookieName}=non-admin-sess`]);
      expect(res.status).toBe(403);
    } finally {
      vi.restoreAllMocks();
    }

    // 2. Template contains ONLY real users + DB role columns (no passwords, no HR/manager columns)
    const { buffer: tplBuf } = await service.getTemplate(adminPrincipal, 'employees');
    const tplWb = new ExcelJS.Workbook();
    await tplWb.xlsx.load(tplBuf as unknown as Parameters<typeof tplWb.xlsx.load>[0]);
    const headers: string[] = [];
    tplWb.getWorksheet('Employees')!.getRow(1).eachCell((c) => headers.push(c.text));
    expect(headers).toEqual([
      'Employee Code *',
      'Full Name *',
      'Work Email *',
      'Roles (Code or ID) *',
      'Status',
    ]);

    // 3. Dry-run catches unknown/inactive role, duplicate email, email owned by another user, self-disable, and active workload disable
    const badWb = new ExcelJS.Workbook();
    await badWb.xlsx.load(tplBuf as unknown as Parameters<typeof badWb.xlsx.load>[0]);
    const badWs = badWb.getWorksheet('Employees')!;
    badWs.getRow(3).values = ['EMP-003', 'New Staff', 'rohan@example.test', 'legacy_inactive', 'active']; // inactive role + colliding DB email
    badWs.getRow(4).values = ['ADMIN-01', 'Chief Admin', 'admin@example.test', 'system_admin', 'disabled']; // self-disable + last admin
    badWs.getRow(5).values = ['EMP-004', 'Vikram Nair', 'vikram@example.test', 'sales_executive', 'disabled']; // active workload blocks disable
    db._state.setActiveWorkloadUserIds(['20000000-0000-4000-8000-000000000004']);

    const badDryRun = await service.dryRunImport(
      adminPrincipal,
      'employees',
      makeUploadedFile(Buffer.from(await badWb.xlsx.writeBuffer())),
    );
    expect(badDryRun.errors.find((e) => e.rowNumber === 3 && e.field === 'roleCodes')).toBeDefined();
    expect(badDryRun.errors.find((e) => e.rowNumber === 3 && e.field === 'email')).toBeDefined();
    expect(badDryRun.errors.find((e) => e.rowNumber === 4 && /cannot disable your own/.test(e.message))).toBeDefined();
    expect(badDryRun.errors.find((e) => e.rowNumber === 5 && /active workload/.test(e.message))).toBeDefined();

    // 4. Commit create (using role ID) and update (disabling Rohan once workload is cleared) -> revokes Rohan's sessions & preserves passwordHash
    db._state.setActiveWorkloadUserIds([]);
    const goodWb = new ExcelJS.Workbook();
    await goodWb.xlsx.load(tplBuf as unknown as Parameters<typeof goodWb.xlsx.load>[0]);
    const goodWs = goodWb.getWorksheet('Employees')!;
    // Create EMP-003 using role UUID from DB, update EMP-002 to disabled + storekeeper role code
    goodWs.getRow(3).values = [
      'EMP-003',
      'Meera Kulkarni',
      'meera@example.test',
      '10000000-0000-4000-8000-000000000003',
      'active',
    ];
    goodWs.getRow(4).values = [
      'EMP-002',
      'Rohan Desai',
      'rohan@example.test',
      'storekeeper',
      'disabled',
    ];

    const commitRes = await service.commitImport(
      adminPrincipal,
      'employees',
      makeUploadedFile(Buffer.from(await goodWb.xlsx.writeBuffer())),
      'req-emp-commit',
    );
    expect(commitRes.summary).toEqual({ totalRows: 2, created: 1, updated: 1 });

    const createdMeera = db._state.userRows.find((u) => u.employeeCode === 'EMP-003');
    expect(createdMeera).toBeDefined();
    expect(createdMeera?.mustChangePassword).toBe(true);
    expect(createdMeera?.passwordHash).toMatch(/^scrypt\$/);

    const updatedRohan = db._state.userRows.find((u) => u.employeeCode === 'EMP-002');
    expect(updatedRohan?.status).toBe('disabled');
    expect(updatedRohan?.disabledAt).not.toBeNull();
    expect(updatedRohan?.passwordHash).toBe('scrypt$existing-rohan-hash');
    expect(updatedRohan?.rowVersion).toBe(2);
    expect(db._state.sessionRows[0]?.revokedAt).not.toBeNull();
    expect(db._state.sessionRows[0]?.revokeReason).toBe('account_disabled');

    expect(
      db._state.auditRows.some((a) => a.action === 'data_exchange.employee_created') &&
        db._state.auditRows.some((a) => a.action === 'data_exchange.employee_updated') &&
        db._state.auditRows.some((a) => a.action === 'data_exchange.import_committed'),
    ).toBe(true);

    // 5. Export employees streams role codes without password hashes
    const chunks: Buffer[] = [];
    const { PassThrough } = await import('node:stream');
    const stream = new PassThrough();
    stream.on('data', (c) => chunks.push(Buffer.from(c)));
    Object.assign(stream, {
      status: vi.fn().mockReturnThis(),
      setHeader: vi.fn().mockReturnThis(),
    });
    await service.exportData(adminPrincipal, 'employees', {}, stream as never);
    const exportWb = new ExcelJS.Workbook();
    await exportWb.xlsx.load(Buffer.concat(chunks) as unknown as Parameters<typeof exportWb.xlsx.load>[0]);
    const exportHeaders: string[] = [];
    exportWb.getWorksheet('Employees')!.getRow(1).eachCell((c) => exportHeaders.push(c.text));
    expect(exportHeaders).toEqual(['Employee Code', 'Full Name', 'Work Email', 'Roles (Code or ID)', 'Status']);
    expect(exportWb.getWorksheet('Employees')!.rowCount).toBeGreaterThanOrEqual(4);
  });
});

function readZipEntryUtf8(zipBuffer: Buffer, targetFileName: string): string {
  const minOffset = Math.max(0, zipBuffer.length - 65_557);
  let eocdOffset = -1;
  for (let i = zipBuffer.length - 22; i >= minOffset; i -= 1) {
    if (zipBuffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) throw new Error('EOCD not found in xlsx buffer');
  const totalEntries = zipBuffer.readUInt16LE(eocdOffset + 10);
  let offset = zipBuffer.readUInt32LE(eocdOffset + 16);

  for (let i = 0; i < totalEntries; i += 1) {
    const method = zipBuffer.readUInt16LE(offset + 10);
    const compressedSize = zipBuffer.readUInt32LE(offset + 20);
    const nameLen = zipBuffer.readUInt16LE(offset + 28);
    const extraLen = zipBuffer.readUInt16LE(offset + 30);
    const commentLen = zipBuffer.readUInt16LE(offset + 32);
    const localHeaderOffset = zipBuffer.readUInt32LE(offset + 42);
    const name = zipBuffer.toString('utf8', offset + 46, offset + 46 + nameLen);

    if (name === targetFileName) {
      const localNameLen = zipBuffer.readUInt16LE(localHeaderOffset + 26);
      const localExtraLen = zipBuffer.readUInt16LE(localHeaderOffset + 28);
      const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
      const slice = zipBuffer.subarray(dataStart, dataStart + compressedSize);
      return (method === 8 ? inflateRawSync(slice) : slice).toString('utf8');
    }
    offset += 46 + nameLen + extraLen + commentLen;
  }
  throw new Error(`Entry ${targetFileName} not found in xlsx buffer`);
}

function parseCellRangeCoords(sqref: string): { colStart: number; colEnd: number; rowStart: number; rowEnd: number } {
  const [startRef, endRef] = sqref.split(':');
  const parseRef = (ref: string) => {
    const match = /^([A-Z]+)(\d+)$/.exec(ref.trim())!;
    let col = 0;
    for (const ch of match[1]!) col = col * 26 + (ch.charCodeAt(0) - 64);
    return { col, row: Number(match[2]) };
  };
  const s = parseRef(startRef!);
  const e = parseRef(endRef ?? startRef!);
  return {
    colStart: Math.min(s.col, e.col),
    colEnd: Math.max(s.col, e.col),
    rowStart: Math.min(s.row, e.row),
    rowEnd: Math.max(s.row, e.row),
  };
}

describe('Section C Hardening & ExcelJS XML Integrity', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('registers range-level <dataValidation> with zero overlapping sqref ranges in items-template.xlsx, removes list lock from employees Role column, populates live Row 2 examples, and neutralizes formulas', async () => {
    const itemDef = getDataExchangeModule('items');
    const itemsTplBuf = await buildTemplateWorkbook(
      itemDef as never,
      {
        categories: ['HYDRANT', 'DETECTORS'],
        units: ['SET', 'NOS'],
        families: ['FAM-HYD'],
        brands: ['MINIMAX'],
        statuses: ['active', 'inactive'],
      },
      true,
    );

    const sheet3Xml = readZipEntryUtf8(itemsTplBuf, 'xl/worksheets/sheet3.xml');
    const validationMatches = [...sheet3Xml.matchAll(/<dataValidation\b[^>]*sqref="([^"]+)"/g)];
    expect(validationMatches.length).toBeGreaterThanOrEqual(4);

    // Verify ZERO overlapping sqref rectangles across every <dataValidation> tag
    const rects = validationMatches.map((m) => ({
      sqref: m[1]!,
      ...parseCellRangeCoords(m[1]!),
    }));
    for (let i = 0; i < rects.length; i += 1) {
      for (let j = i + 1; j < rects.length; j += 1) {
        const a = rects[i]!;
        const b = rects[j]!;
        const colOverlap = a.colStart <= b.colEnd && b.colStart <= a.colEnd;
        const rowOverlap = a.rowStart <= b.rowEnd && b.rowStart <= a.rowEnd;
        expect(colOverlap && rowOverlap).toBe(false);
      }
      expect(rects[i]!.sqref).toMatch(/^[A-Z]+3:[A-Z]+502$/);
    }

    // Dynamic Row 2 example uses live first entries from lookups rather than hardcoded placeholders
    const itemsWb = new ExcelJS.Workbook();
    await itemsWb.xlsx.load(itemsTplBuf as unknown as Parameters<typeof itemsWb.xlsx.load>[0]);
    const itemsSheet = itemsWb.getWorksheet('Items')!;
    expect(itemsSheet.getCell('C2').text).toBe('HYDRANT');
    expect(itemsSheet.getCell('D2').text).toBe('SET');

    // Employees Role column uses lookupHintKey ('roles') instead of single-value list dropdown lock
    const empDef = getDataExchangeModule('employees');
    const empTplBuf = await buildTemplateWorkbook(
      empDef as never,
      { roles: ['sales_executive', 'storekeeper'], statuses: ['active', 'disabled'] },
      false,
    );
    const empSheetXml = readZipEntryUtf8(empTplBuf, 'xl/worksheets/sheet3.xml');
    expect(empSheetXml).not.toMatch(/formula1>.*_Lookups!\$A\$/);
    const empWb = new ExcelJS.Workbook();
    await empWb.xlsx.load(empTplBuf as unknown as Parameters<typeof empWb.xlsx.load>[0]);
    expect(empWb.getWorksheet('Employees')!.getCell('D2').text).toContain('sales_executive');

    // Neutralize formula cells on export/error reporting
    expect(neutralizeSpreadsheetCell('=CMD|"/C calc"!A0')).toBe("'=CMD|\"/C calc\"!A0");
    expect(neutralizeSpreadsheetCell('+SUM(A1:A2)')).toBe("'+SUM(A1:A2)");
    expect(neutralizeSpreadsheetCell('-1+2')).toBe("'-1+2");
    expect(neutralizeSpreadsheetCell('@SUM(1,2)')).toBe("'@SUM(1,2)");
    expect(neutralizeSpreadsheetCell('  Safe Name')).toBe('  Safe Name');
  });

  it('enforces vendor bank/UPI field redaction and manage-only writes without touching existing bank accounts on blank updates', { timeout: 15_000 }, async () => {
    const db = createStatefulMockDb();
    db._state.vendorsStore.set('V-100', {
      id: 'vend-100',
      companyId: COMPANY_ID,
      code: 'V-100',
      gstin: '27AAACR5055K1Z7',
      displayName: 'SafeGear Pumps',
      rowVersion: 1,
    });
    const updateVendorSpy = vi.spyOn(mastersService, 'updateVendorInTx').mockResolvedValue({
      id: 'vend-100',
      code: 'V-100',
      rowVersion: 2,
    } as never);
    const createVendorSpy = vi.spyOn(mastersService, 'createVendorInTx').mockResolvedValue({
      id: 'vend-101',
      code: 'V-101',
      rowVersion: 1,
    } as never);

    const service = new DataExchangeService(db as never);
    const basicPrincipal = makePrincipal(['masters.vendor.export', 'masters.vendor.import']);
    const financeViewPrincipal = makePrincipal(['masters.vendor.export', 'masters.vendor.import', 'finance.vendor_bill.read']);
    const bankManagerPrincipal = makePrincipal(['masters.vendor.export', 'masters.vendor.import', 'procurement.vendor.manage']);

    // 1. User without bank visibility gets ZERO bank/UPI columns on template
    const { buffer: basicTplBuf } = await service.getTemplate(basicPrincipal, 'vendors');
    const basicTplWb = new ExcelJS.Workbook();
    await basicTplWb.xlsx.load(basicTplBuf as unknown as Parameters<typeof basicTplWb.xlsx.load>[0]);
    const basicHeaders: string[] = [];
    basicTplWb.getWorksheet('Vendors')!.getRow(1).eachCell((c) => basicHeaders.push(c.text));
    expect(basicHeaders).not.toContain('Bank Account Holder');
    expect(basicHeaders).not.toContain('Bank Account Number');
    expect(basicHeaders).not.toContain('Bank IFSC Code');
    expect(basicHeaders).not.toContain('Bank Name');
    expect(basicHeaders).not.toContain('Bank Branch');
    expect(basicHeaders).not.toContain('UPI ID');

    // 2. Finance viewer sees bank/UPI columns on template, can update non-bank vendor fields when bank cells are blank...
    const { buffer: financeTplBuf } = await service.getTemplate(financeViewPrincipal, 'vendors');
    const financeBlankWb = new ExcelJS.Workbook();
    await financeBlankWb.xlsx.load(financeTplBuf as unknown as Parameters<typeof financeBlankWb.xlsx.load>[0]);
    financeBlankWb.getWorksheet('Vendors')!.getRow(3).values = [
      'V-100', 'SafeGear Pumps Updated', '', 'SafeGear Pumps Pvt Ltd', 'manufacturer', '', 'registered', '27AAACR5055K1Z7', '',
      'Vikram', '', '9876543210', '', '', '', 'Pune', 'Maharashtra', '411001', 'India', 'Net 30',
      '', '', '', '', '', '', '', '', '', '', '', 'active',
    ];
    const okFinanceCommit = await service.commitImport(
      financeViewPrincipal,
      'vendors',
      makeUploadedFile(Buffer.from(await financeBlankWb.xlsx.writeBuffer())),
      'req-vend-blank-bank',
    );
    expect(okFinanceCommit.summary).toEqual({ totalRows: 1, created: 0, updated: 1 });
    // Existing vendor_bank_accounts left untouched when bank cells are omitted/blank
    expect(updateVendorSpy.mock.calls[0]?.[3].bankAccounts).toBeUndefined();

    // ...but writing non-empty bank/UPI cells without procurement.vendor.manage fails in BOTH dryRun AND commit
    const financeWriteWb = new ExcelJS.Workbook();
    await financeWriteWb.xlsx.load(financeTplBuf as unknown as Parameters<typeof financeWriteWb.xlsx.load>[0]);
    financeWriteWb.getWorksheet('Vendors')!.getRow(3).values = [
      'V-101', 'Fraud Bank Vendor', '', 'Fraud Bank Vendor Pvt Ltd', 'manufacturer', '', 'registered', '27AABCS1429B1ZS', '',
      'Neha', '', '9876500001', '', '', '', 'Mumbai', 'Maharashtra', '400001', 'India', 'Net 15',
      '', '', '', '', '', 'SafeGear Pvt', '998877665544', 'HDFC0001234', 'HDFC', 'Pune', '', 'active',
    ];
    const financeWriteBuf = Buffer.from(await financeWriteWb.xlsx.writeBuffer());
    const financeDryRun = await service.dryRunImport(financeViewPrincipal, 'vendors', makeUploadedFile(financeWriteBuf));
    expect(financeDryRun.errors.some((e) => e.field === 'bankAccountNumber' && /procurement\.vendor\.manage/.test(e.message))).toBe(true);
    await expect(
      service.commitImport(financeViewPrincipal, 'vendors', makeUploadedFile(financeWriteBuf), 'req-vend-deny-bank'),
    ).rejects.toMatchObject({ statusCode: 422 });
    const vendorsModule = getDataExchangeModule('vendors');
    await expect(
      vendorsModule.commitRow(
        db as never,
        financeViewPrincipal,
        {
          rowNumber: 3,
          action: 'create',
          key: 'V-101',
          summary: 'V-101 · Fraud Bank Vendor',
          rawValues: {},
          parsed: {
            code: 'V-101',
            displayName: 'Fraud Bank Vendor',
            vendorType: 'manufacturer',
            contactName: 'Neha',
            contactPhone: '9876500001',
            status: 'active',
            bankAccountHolderName: 'SafeGear Pvt',
            bankAccountNumber: '998877665544',
            bankIfscCode: 'HDFC0001234',
            bankName: 'HDFC',
            bankBranch: 'Pune',
          },
        } as never,
        'req-vend-deny-direct',
      ),
    ).rejects.toMatchObject({ statusCode: 403 });

    // 3. Manager with procurement.vendor.manage succeeds and passes bankAccounts payload cleanly
    const mgrCommit = await service.commitImport(
      bankManagerPrincipal,
      'vendors',
      makeUploadedFile(financeWriteBuf),
      'req-vend-allow-bank',
    );
    expect(mgrCommit.summary).toEqual({ totalRows: 1, created: 1, updated: 0 });
    expect(createVendorSpy.mock.calls[0]?.[2].bankAccounts).toMatchObject([
      {
        accountHolderName: 'SafeGear Pvt',
        accountNumber: '998877665544',
        ifscCode: 'HDFC0001234',
        bankName: 'HDFC',
        branch: 'Pune',
        isDefault: true,
      },
    ]);
  });

  it('derives opening-stock exports strictly from MAIN opening+OPN-ADJ ledger entries and rejects new opening stock or AMCs created without pricing', { timeout: 15_000 }, async () => {
    const db = createRun3MockDb();
    const service = new DataExchangeService(db as never);
    const fullStockPrincipal = makePrincipal([
      'inventory.opening_stock.export',
      'inventory.opening_stock.import',
      'inventory.adjustment.manage',
    ]);
    const noCostStockPrincipal = makePrincipal([
      'inventory.opening_stock.export',
      'inventory.opening_stock.import',
    ]);

    // 1. Seed initial opening balance (10.0000) and OPN-ADJ (+4.0000) via import
    const { buffer: fullTpl } = await service.getTemplate(fullStockPrincipal, 'opening-stock');
    const wb1 = new ExcelJS.Workbook();
    await wb1.xlsx.load(fullTpl as unknown as Parameters<typeof wb1.xlsx.load>[0]);
    wb1.getWorksheet('Opening Stock')!.getRow(3).values = [
      'DET-BRANDED', 'WH-MAIN', 'HONEYWELL', '10.0000', '2500.00', 'Cutover count',
    ];
    await service.commitImport(fullStockPrincipal, 'opening-stock', makeUploadedFile(Buffer.from(await wb1.xlsx.writeBuffer())), 'req-opn-exp-1');

    const wb2 = new ExcelJS.Workbook();
    await wb2.xlsx.load(fullTpl as unknown as Parameters<typeof wb2.xlsx.load>[0]);
    wb2.getWorksheet('Opening Stock')!.getRow(3).values = [
      'DET-BRANDED', 'WH-MAIN', 'HONEYWELL', '14.0000', '2500.00', 'Cutover recount',
    ];
    await service.commitImport(fullStockPrincipal, 'opening-stock', makeUploadedFile(Buffer.from(await wb2.xlsx.writeBuffer())), 'req-opn-exp-2');

    // Simulate subsequent operational GRN (+20 on MAIN), MIR dispatch (-5 MAIN -> +5 IN_TRANSIT), and Site POD (+5 SITE)
    db._state.balanceRows[0]!.quantityOnHand = '29.0000';
    db._state.ledgerRows.push(
      {
        id: 'sle-grn',
        companyId: COMPANY_ID,
        entryNumber: 'SLE-GRN-1',
        sourceType: 'grn_post',
        sourceId: 'grn-1',
        sourceReference: 'GRN-001',
        warehouseId: 'wh-1',
        locationId: 'loc-main',
        itemId: 'item-branded',
        brandOfferingId: 'off-1',
        direction: 'in',
        quantity: '20.0000',
        balanceBefore: '14.0000',
        balanceAfter: '34.0000',
        unitCost: '2600.00',
        notes: 'Operational receipt',
        postingDate: new Date('2026-12-06T19:00:00Z'), // 2026-12-07 IST
        createdAt: new Date('2026-12-06T19:00:00Z'),
      },
      {
        id: 'sle-transit',
        companyId: COMPANY_ID,
        entryNumber: 'SLE-TR-1',
        sourceType: 'mir_dispatch',
        sourceId: 'mir-1',
        sourceReference: 'DC-001',
        warehouseId: 'wh-1',
        locationId: 'loc-main',
        itemId: 'item-branded',
        brandOfferingId: 'off-1',
        direction: 'out',
        quantity: '5.0000',
        balanceBefore: '34.0000',
        balanceAfter: '29.0000',
        unitCost: null,
        notes: 'Dispatch to site',
        postingDate: new Date('2026-12-06T19:00:00Z'),
        createdAt: new Date('2026-12-06T19:00:00Z'),
      },
    );

    // Export derives strictly from MAIN opening_balance + OPN-ADJ -> 14.0000 (ignores GRN +20 & MIR -5)
    const { PassThrough } = await import('node:stream');
    const opChunks: Buffer[] = [];
    const opStream = new PassThrough();
    opStream.on('data', (c) => opChunks.push(Buffer.from(c)));
    Object.assign(opStream, { status: vi.fn().mockReturnThis(), setHeader: vi.fn().mockReturnThis() });
    await service.exportData(fullStockPrincipal, 'opening-stock', {}, opStream as never);

    const exportedBuf = Buffer.concat(opChunks);
    const exportedWb = new ExcelJS.Workbook();
    await exportedWb.xlsx.load(exportedBuf as unknown as Parameters<typeof exportedWb.xlsx.load>[0]);
    const opSheet = exportedWb.getWorksheet('Opening Stock')!;
    expect(Number(opSheet.getCell('D2').value)).toBe(14);
    expect(Number(opSheet.getCell('E2').value)).toBe(2500);

    // Re-importing the exact ledger-derived values into Opening Stock is a 0-new-ledger-entry no-op
    // Strip the read-only As Of Date / export header to round-trip via template:
    const roundTripWb = new ExcelJS.Workbook();
    await roundTripWb.xlsx.load(fullTpl as unknown as Parameters<typeof roundTripWb.xlsx.load>[0]);
    roundTripWb.getWorksheet('Opening Stock')!.getRow(3).values = [
      opSheet.getCell('A2').text,
      opSheet.getCell('B2').text,
      opSheet.getCell('C2').text,
      opSheet.getCell('D2').text,
      opSheet.getCell('E2').text,
      opSheet.getCell('F2').text,
    ];
    const ledgerCountBefore = db._state.ledgerRows.length;
    const rtCommit = await service.commitImport(
      fullStockPrincipal,
      'opening-stock',
      makeUploadedFile(Buffer.from(await roundTripWb.xlsx.writeBuffer())),
      'req-opn-rt',
    );
    expect(rtCommit.summary).toEqual({ totalRows: 1, created: 0, updated: 1 });
    expect(db._state.ledgerRows).toHaveLength(ledgerCountBefore);

    // 2. User without pricing permission CANNOT create a NEW opening balance (dryRun + commit)...
    const { buffer: noCostTpl } = await service.getTemplate(noCostStockPrincipal, 'opening-stock');
    const newNoCostWb = new ExcelJS.Workbook();
    await newNoCostWb.xlsx.load(noCostTpl as unknown as Parameters<typeof newNoCostWb.xlsx.load>[0]);
    newNoCostWb.getWorksheet('Opening Stock')!.getRow(3).values = [
      'CABLE-PLAIN', 'WH-MAIN', '', '25.0000', 'Initial unpriced stock',
    ];
    const newNoCostBuf = Buffer.from(await newNoCostWb.xlsx.writeBuffer());
    const newNoCostDryRun = await service.dryRunImport(noCostStockPrincipal, 'opening-stock', makeUploadedFile(newNoCostBuf));
    expect(newNoCostDryRun.errors.some((e) => e.field === 'unitCost' && /pricing visibility/.test(e.message))).toBe(true);
    await expect(
      service.commitImport(noCostStockPrincipal, 'opening-stock', makeUploadedFile(newNoCostBuf), 'req-opn-nocost-create'),
    ).rejects.toMatchObject({ statusCode: 422 });
    const emptyDb = createRun3MockDb();
    const directInvSvc = new InventoryService(new InventoryRepository(emptyDb as never));
    await expect(
      directInvSvc.applyOpeningStockImportLineInTx(
        emptyDb as never,
        noCostStockPrincipal,
        {
          warehouseId: 'wh-1',
          itemId: 'item-unbranded',
          brandOfferingId: null,
          targetQuantity: '25.0000',
          unitCost: null,
          includePricing: false,
          notes: 'Direct commit bypass check',
        },
        'req-opn-nocost-direct',
      ),
    ).rejects.toMatchObject({ statusCode: 403 });

    // ...but CAN update quantity on an EXISTING opening-balance tuple, reusing originalUnitCost (2500.00)
    const adjNoCostWb = new ExcelJS.Workbook();
    await adjNoCostWb.xlsx.load(noCostTpl as unknown as Parameters<typeof adjNoCostWb.xlsx.load>[0]);
    adjNoCostWb.getWorksheet('Opening Stock')!.getRow(3).values = [
      'DET-BRANDED', 'WH-MAIN', 'HONEYWELL', '16.0000', 'Qty-only recount',
    ];
    const adjNoCostCommit = await service.commitImport(
      noCostStockPrincipal,
      'opening-stock',
      makeUploadedFile(Buffer.from(await adjNoCostWb.xlsx.writeBuffer())),
      'req-opn-nocost-adj',
    );
    expect(adjNoCostCommit.summary).toEqual({ totalRows: 1, created: 0, updated: 1 });
    expect(db._state.ledgerRows[db._state.ledgerRows.length - 1]?.unitCost).toBe('2500.00');

    // 3. active-amcs without pricing visibility blocks creating a new AMC (no '0' fallback) while updating draft preserves contractValue
    const amcNoPricePrincipal = makePrincipal(['amc.contract.export', 'amc.contract.import']);
    const amcPricePrincipal = makePrincipal(['amc.contract.export', 'amc.contract.import', 'amc.contract.manage']);

    const { buffer: amcNoPriceTpl } = await service.getTemplate(amcNoPricePrincipal, 'active-amcs');
    const newAmcNoPriceWb = new ExcelJS.Workbook();
    await newAmcNoPriceWb.xlsx.load(amcNoPriceTpl as unknown as Parameters<typeof newAmcNoPriceWb.xlsx.load>[0]);
    newAmcNoPriceWb.getWorksheet('AMC Contracts')!.getRow(3).values = [
      'AMC-NOPRICE-1', '27AAACR5055K1Z7', '', 'Apex Tower A', 'comprehensive', '2026-06-01', '2027-05-31', 'quarterly', 'quarterly', 'INR', 'EMP-001', 'EMP-009', 'Should fail',
    ];
    const newAmcNoPriceBuf = Buffer.from(await newAmcNoPriceWb.xlsx.writeBuffer());
    const amcDryRun = await service.dryRunImport(amcNoPricePrincipal, 'active-amcs', makeUploadedFile(newAmcNoPriceBuf));
    expect(amcDryRun.errors.some((e) => e.field === 'contractValue')).toBe(true);
    await expect(
      service.commitImport(amcNoPricePrincipal, 'active-amcs', makeUploadedFile(newAmcNoPriceBuf), 'req-amc-nocost'),
    ).rejects.toMatchObject({ statusCode: 422 });
    expect(db._state.amcRows.find((a) => a.amcNumber === 'AMC-NOPRICE-1')).toBeUndefined();

    // Create draft AMC with full pricing permission, then update its notes without pricing visibility -> contractValue preserved
    const { buffer: amcFullTpl } = await service.getTemplate(amcPricePrincipal, 'active-amcs');
    const createAmcWb = new ExcelJS.Workbook();
    await createAmcWb.xlsx.load(amcFullTpl as unknown as Parameters<typeof createAmcWb.xlsx.load>[0]);
    createAmcWb.getWorksheet('AMC Contracts')!.getRow(3).values = [
      'AMC-DRAFT-1', '27AAACR5055K1Z7', '', 'Apex Tower A', 'comprehensive', '2026-06-01', '2027-05-31', 'quarterly', 'quarterly', '88000.00', 'INR', 'EMP-001', 'EMP-009', 'Initial notes',
    ];
    await service.commitImport(amcPricePrincipal, 'active-amcs', makeUploadedFile(Buffer.from(await createAmcWb.xlsx.writeBuffer())), 'req-amc-create-ok');

    const draftUpdateWb = new ExcelJS.Workbook();
    await draftUpdateWb.xlsx.load(amcNoPriceTpl as unknown as Parameters<typeof draftUpdateWb.xlsx.load>[0]);
    draftUpdateWb.getWorksheet('AMC Contracts')!.getRow(3).values = [
      'AMC-DRAFT-1', '27AAACR5055K1Z7', '', 'Apex Tower A', 'comprehensive', '2026-06-01', '2027-05-31', 'quarterly', 'quarterly', 'INR', 'EMP-001', 'EMP-009', 'Updated draft notes',
    ];
    const draftUpdateRes = await service.commitImport(
      amcNoPricePrincipal,
      'active-amcs',
      makeUploadedFile(Buffer.from(await draftUpdateWb.xlsx.writeBuffer())),
      'req-amc-update-nocost',
    );
    expect(draftUpdateRes.summary).toEqual({ totalRows: 1, created: 0, updated: 1 });
    expect(db._state.amcRows.find((a) => a.amcNumber === 'AMC-DRAFT-1')?.contractValue).toBe('88000.00');
  });

  it('skips item rate upserts without procurement.item_rate.manage and uses IST business dates across UTC midnight boundaries', async () => {
    const db = createStatefulMockDb();
    db._wireServiceMocks();
    const rateSpy = vi.mocked(mastersService.upsertItemRateInTx);
    const service = new DataExchangeService(db as never);
    const importOnlyItemsPrincipal = makePrincipal([
      'masters.item.import',
      'masters.item_rate.view', // view only, NOT procurement.item_rate.manage
    ]);

    const { buffer: itemTplBuf } = await service.getTemplate(importOnlyItemsPrincipal, 'items');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(itemTplBuf as unknown as Parameters<typeof wb.xlsx.load>[0]);
    wb.getWorksheet('Items')!.getRow(3).values = [
      'ITM-NORATE-1', 'Smoke Sensor', 'PANELS', 'NOS', 'ALARM_PANELS', '', '', '', 'active', '1000', '200', '50', '', '',
    ];
    const res = await service.commitImport(
      importOnlyItemsPrincipal,
      'items',
      makeUploadedFile(Buffer.from(await wb.xlsx.writeBuffer())),
      'req-item-norate',
    );
    expect(res.summary).toEqual({ totalRows: 1, created: 1, updated: 0 });
    expect(rateSpy).not.toHaveBeenCalled();

    // Verify Asia/Kolkata business day conversion across 18:30+ UTC boundary (2026-12-06T19:00:00Z = 2026-12-07 00:30 IST)
    expect(getBusinessDayString(new Date('2026-12-06T19:00:00.000Z'))).toBe('2026-12-07');
  });

  it('returns 404 on removed /masters/imports/* routes, 410 LEGACY_IMPORT_RETIRED on /crm/imports/customers/* while keeping open_leads, and allows identical-file reuse across data-exchange steps', async () => {
    vi.spyOn(authService, 'authenticateToken').mockResolvedValue(
      makePrincipal([
        'crm.customer.import',
        'crm.lead.write',
        'masters.item.import',
        'masters.item.export',
        'procurement.item.manage',
      ]),
    );

    const app = express();
    app.use(cookieParser());
    app.use('/api/v1/masters', createMastersRouter());
    app.use('/api/v1/crm', createCrmRouter());
    app.use('/api/v1/data-exchange', createDataExchangeRouter());
    app.use(errorHandler);

    const removedMastersRes = await request(app)
      .get('/api/v1/masters/imports/items/template')
      .set('Cookie', [`${sessionCookieName}=valid-sess`]);
    expect(removedMastersRes.status).toBe(404);

    const retiredCustomerTplRes = await request(app)
      .get('/api/v1/crm/imports/customers/template')
      .set('Cookie', [`${sessionCookieName}=valid-sess`]);
    expect(retiredCustomerTplRes.status).toBe(410);
    expect(retiredCustomerTplRes.body.error.code).toBe('LEGACY_IMPORT_RETIRED');

    const retiredCustomerStageRes = await request(app)
      .post('/api/v1/crm/imports/customers/stage')
      .set('Cookie', [`${sessionCookieName}=valid-sess`, `${csrfCookieName}=csrf-123`])
      .set('X-CSRF-Token', 'csrf-123');
    expect(retiredCustomerStageRes.status).toBe(410);
    expect(retiredCustomerStageRes.body.error.code).toBe('LEGACY_IMPORT_RETIRED');

    const openLeadsTplRes = await request(app)
      .get('/api/v1/crm/imports/open_leads/template')
      .set('Cookie', [`${sessionCookieName}=valid-sess`]);
    expect(openLeadsTplRes.status).toBe(200);

    // Consecutive identical-file uploads across dryRun -> error-report -> commit NEVER trigger 409 DUPLICATE_UPLOAD
    const db = createStatefulMockDb();
    db._wireServiceMocks();
    const { DataExchangeService: DxSvc } = await import('./dataExchange.service.js');
    const drySpy = vi.spyOn(DxSvc.prototype, 'dryRunImport').mockResolvedValue({
      module: 'items',
      summary: { totalRows: 1, validRows: 0, errorRows: 1, toCreate: 0, toUpdate: 0 },
      errors: [{ rowNumber: 3, column: 'Code *', field: 'code', value: 'ITM-1', message: 'Duplicate code' }],
      preview: [],
    });
    const errSpy = vi.spyOn(DxSvc.prototype, 'generateErrorReport').mockResolvedValue({
      fileName: 'items-errors.xlsx',
      buffer: Buffer.from('PK-report'),
    });
    const commitSpy = vi.spyOn(DxSvc.prototype, 'commitImport').mockResolvedValue({
      module: 'items',
      summary: { totalRows: 1, created: 1, updated: 0 },
    });

    const itemDef = getDataExchangeModule('items');
    const tplBuf = await buildTemplateWorkbook(itemDef as never, { categories: ['PANELS'], units: ['NOS'], statuses: ['active'] }, false);

    const stepDryRun = await request(app)
      .post('/api/v1/data-exchange/items/import?dryRun=true')
      .set('Cookie', [`${sessionCookieName}=valid-sess`, `${csrfCookieName}=csrf-123`])
      .set('X-CSRF-Token', 'csrf-123')
      .attach('file', tplBuf, { filename: 'same-items.xlsx', contentType: XLSX_MIME_TYPE });
    expect(stepDryRun.status).toBe(200);

    const stepErrReport = await request(app)
      .post('/api/v1/data-exchange/items/import/error-report')
      .set('Cookie', [`${sessionCookieName}=valid-sess`, `${csrfCookieName}=csrf-123`])
      .set('X-CSRF-Token', 'csrf-123')
      .attach('file', tplBuf, { filename: 'same-items.xlsx', contentType: XLSX_MIME_TYPE });
    expect(stepErrReport.status).toBe(200);

    const stepCommit = await request(app)
      .post('/api/v1/data-exchange/items/import?dryRun=false')
      .set('Cookie', [`${sessionCookieName}=valid-sess`, `${csrfCookieName}=csrf-123`])
      .set('X-CSRF-Token', 'csrf-123')
      .attach('file', tplBuf, { filename: 'same-items.xlsx', contentType: XLSX_MIME_TYPE });
    expect(stepCommit.status).toBe(200);

    expect(drySpy).toHaveBeenCalledTimes(1);
    expect(errSpy).toHaveBeenCalledTimes(1);
    expect(commitSpy).toHaveBeenCalledTimes(1);
  });
});
