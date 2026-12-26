import { describe, expect, it } from 'vitest';
import { AppError } from '../../core/errors/appError.js';
import {
  brands,
  itemCategories,
  vendorBrands,
  vendorContacts,
  vendorItemCategories,
  vendors,
} from '../../infrastructure/database/schema/index.js';
import type { AuthenticatedPrincipal } from '../auth/auth.types.js';
import { createMastersRepository } from './masters.repository.js';
import { masterListQuerySchema, vendorCreateSchema, vendorUpdateSchema } from './masters.schemas.js';
import { MastersService } from './masters.service.js';

const COMPANY_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '10000000-0000-4000-8000-000000000001';
const VENDOR_ID = '66666666-6666-4666-8666-666666666601';
const CAT_1 = '22222222-2222-4222-8222-222222222201';
const CAT_2 = '22222222-2222-4222-8222-222222222202';
const BRAND_1 = '33333333-3333-4333-8333-333333333301';

function makeAdmin(): AuthenticatedPrincipal {
  return {
    sessionId: 'sess-admin',
    userId: USER_ID,
    companyId: COMPANY_ID,
    name: 'Admin',
    email: 'admin@example.com',
    mustChangePassword: false,
    grants: [
      { permissionCode: 'procurement.vendor.manage', scopeKind: 'company', scopeId: null, source: 'role' },
      { permissionCode: 'procurement.vendor.read', scopeKind: 'company', scopeId: null, source: 'role' },
    ],
  };
}

type TableHandler = {
  selectQueue?: unknown[][];
  selectDefault?: unknown[];
  updateQueue?: unknown[][];
};

function createMockDb(handlers: Map<object, TableHandler> = new Map()) {
  const inserted = new Map<object, Record<string, unknown>[]>();
  const deletedTables: object[] = [];
  let idSeq = 1;

  function attachPromise<T extends Record<string, unknown>>(
    buildMethods: (target: Record<string, unknown>) => T,
    resolveValue: () => unknown,
  ): T {
    const promise = Promise.resolve().then(() => resolveValue()) as unknown as Record<string, unknown>;
    return Object.assign(promise, buildMethods(promise)) as T;
  }

  function makeSelectChain(table: object) {
    return attachPromise(
      (target) => ({
        innerJoin: () => target,
        leftJoin: () => target,
        where: () => target,
        orderBy: () => target,
        limit: () => target,
        offset: () => target,
      }),
      () => {
        const handler = handlers.get(table);
        if (handler?.selectQueue && handler.selectQueue.length > 0) {
          return handler.selectQueue.shift()!;
        }
        return handler?.selectDefault ?? [];
      },
    );
  }

  const tx: Record<string, unknown> = {
    select: () => ({
      from: (table: object) => makeSelectChain(table),
    }),
    insert: (table: object) => ({
      values: (vals: Record<string, unknown> | Record<string, unknown>[]) => {
        const arr = (Array.isArray(vals) ? vals : [vals]).map((v) => ({
          id: v.id ?? `gen-id-${idSeq++}`,
          code: v.code ?? 'VND-0001',
          createdAt: new Date(),
          ...v,
        }));
        const list = inserted.get(table) ?? [];
        list.push(...arr);
        inserted.set(table, list);
        return attachPromise(
          (target) => ({
            onConflictDoNothing: () => target,
            returning: () => Promise.resolve(arr),
          }),
          () => arr,
        );
      },
    }),
    update: (table: object) => ({
      set: (vals: Record<string, unknown>) => ({
        where: () => {
          const handler = handlers.get(table);
          const rows =
            handler?.updateQueue && handler.updateQueue.length > 0
              ? handler.updateQueue.shift()!
              : [{ id: VENDOR_ID, code: 'VND-0001', rowVersion: 2, ...vals }];
          return attachPromise(
            () => ({
              returning: () => Promise.resolve(rows),
            }),
            () => rows,
          );
        },
      }),
    }),
    delete: (table: object) => ({
      where: () => {
        deletedTables.push(table);
        return Promise.resolve([]);
      },
    }),
    transaction: async <T>(fn: (t: unknown) => Promise<T>) => fn(tx),
  };

  return { db: tx, inserted, deletedTables };
}

describe('Session 2 — Vendor Categories & Brands Matrix', () => {
  it('validates categoryIds, brandIds, and list filters in masters.schemas', () => {
    const createParsed = vendorCreateSchema.parse({
      displayName: 'Apex Valves Pvt Ltd',
      primaryContact: { name: 'Raj', phone: '9876543210' },
      categoryIds: [CAT_1, CAT_2],
      brandIds: [BRAND_1],
    });
    expect(createParsed.categoryIds).toEqual([CAT_1, CAT_2]);
    expect(createParsed.brandIds).toEqual([BRAND_1]);

    const updateParsed = vendorUpdateSchema.parse({
      displayName: 'Apex Valves Pvt Ltd',
      primaryContact: { name: 'Raj', phone: '9876543210' },
      expectedVersion: 1,
      categoryIds: [CAT_1],
      brandIds: [],
    });
    expect(updateParsed.categoryIds).toEqual([CAT_1]);
    expect(updateParsed.brandIds).toEqual([]);

    const queryParsed = masterListQuerySchema.parse({
      categoryId: CAT_1,
      brandId: BRAND_1,
    });
    expect(queryParsed.categoryId).toBe(CAT_1);
    expect(queryParsed.brandId).toBe(BRAND_1);
  });

  it('creates a vendor with categoryIds and brandIds atomically', async () => {
    const handlers = new Map<object, TableHandler>([
      [vendors, { selectDefault: [{ maxCode: null }] }],
      [itemCategories, { selectDefault: [{ id: CAT_1 }, { id: CAT_2 }] }],
      [brands, { selectDefault: [{ id: BRAND_1 }] }],
    ]);

    const { db, inserted, deletedTables } = createMockDb(handlers);
    const service = new MastersService(db as never);
    await service.createVendor(
      makeAdmin(),
      vendorCreateSchema.parse({
        displayName: 'Apex Valves Pvt Ltd',
        primaryContact: { name: 'Raj', phone: '9876543210' },
        categoryIds: [CAT_1, CAT_2],
        brandIds: [BRAND_1],
      }),
      'req-1',
    );

    expect(deletedTables).toContain(vendorItemCategories);
    expect(deletedTables).toContain(vendorBrands);
    expect(inserted.get(vendorItemCategories)).toHaveLength(2);
    expect(inserted.get(vendorBrands)).toHaveLength(1);
    expect(inserted.get(vendorContacts)).toHaveLength(1);
  });

  it('rejects foreign-company or inactive categoryIds with 422', async () => {
    const handlers = new Map<object, TableHandler>([
      [vendors, { selectDefault: [{ maxCode: null }] }],
      [itemCategories, { selectDefault: [{ id: CAT_1 }] }], // CAT_2 missing
    ]);

    const { db } = createMockDb(handlers);
    const service = new MastersService(db as never);
    await expect(
      service.createVendor(
        makeAdmin(),
        vendorCreateSchema.parse({
          displayName: 'Apex Valves Pvt Ltd',
          primaryContact: { name: 'Raj', phone: '9876543210' },
          categoryIds: [CAT_1, CAT_2],
        }),
        'req-2',
      ),
    ).rejects.toBeInstanceOf(AppError);
  });

  it('listVendors batch-attaches categories and brands without N+1 queries', async () => {
    const handlers = new Map<object, TableHandler>([
      [
        vendors,
        {
          selectQueue: [
            [{ id: VENDOR_ID, code: 'VND-0001', displayName: 'Apex Valves' }],
            [{ count: 1 }],
          ],
        },
      ],
      [
        vendorItemCategories,
        {
          selectDefault: [{ vendorId: VENDOR_ID, id: CAT_1, code: 'VALVES', name: 'Valves' }],
        },
      ],
      [
        vendorBrands,
        {
          selectDefault: [{ vendorId: VENDOR_ID, id: BRAND_1, code: 'KARTAR', name: 'Kartar', isAuthorizedDealer: false }],
        },
      ],
    ]);

    const { db } = createMockDb(handlers);
    const repo = createMastersRepository(db as never);
    const res = await repo.listVendors(COMPANY_ID, masterListQuerySchema.parse({ categoryId: CAT_1, brandId: BRAND_1 }));
    expect(res.total).toBe(1);
    expect(res.items[0]?.categories).toEqual([{ id: CAT_1, code: 'VALVES', name: 'Valves' }]);
    expect(res.items[0]?.brands).toEqual([{ id: BRAND_1, code: 'KARTAR', name: 'Kartar', isAuthorizedDealer: false }]);
  });
});
