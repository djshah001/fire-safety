import { describe, expect, it } from 'vitest';
import { AppError, ForbiddenError } from '../../core/errors/appError.js';
import {
  designHeadPermissionCodes,
  projectManagerPermissionCodes,
  salesExecutivePermissionCodes,
  siteEngineerPermissionCodes,
} from '../../core/security/permissions.js';
import {
  projects,
  siteFloors,
  siteStructures,
  sites,
} from '../../infrastructure/database/schema/index.js';
import type { AuthenticatedPrincipal } from '../auth/auth.types.js';
import { buildGeneratedLayoutPlan, generateSiteLayoutSchema } from './siteLayout.schemas.js';
import { SiteLayoutService } from './siteLayout.service.js';

const COMPANY_ID = '11111111-1111-4111-8111-111111111111';
const SITE_ID = '22222222-2222-4222-8222-222222222201';
const STRUCT_ID = '33333333-3333-4333-8333-333333333301';
const FLOOR_ID = '44444444-4444-4444-8444-444444444401';

function makePrincipal(userId: string, permissionCodes: string[]): AuthenticatedPrincipal {
  return {
    sessionId: `sess-${userId}`,
    userId,
    companyId: COMPANY_ID,
    name: `User ${userId}`,
    email: `${userId}@example.com`,
    mustChangePassword: false,
    grants: permissionCodes.map((permissionCode) => ({
      permissionCode,
      scopeKind: 'company',
      scopeId: null,
      source: 'role',
    })),
  };
}

type TableHandler = {
  selectQueue?: unknown[][];
  selectDefault?: unknown[];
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
    update: () => ({
      set: (vals: Record<string, unknown>) => ({
        where: () => {
          const rows = [{ id: SITE_ID, rowVersion: 2, ...vals }];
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

describe('Session 1 — Site Building Layout Engine & RBAC Governance', () => {
  it('generates 3 Towers x (2B + G + 14 + Terrace) = 3 structures, 54 floors with exact levelIndex ordering and refuge tags', () => {
    const input = generateSiteLayoutSchema.parse({
      mode: 'high_rise',
      baseName: 'Tower',
      count: 3,
      namingStyle: 'alpha',
      structureType: 'tower',
      basements: 2,
      hasStilt: false,
      hasGround: true,
      podiums: 0,
      typicalFloors: 14,
      refugeFloors: [7, 14],
      hasTerrace: true,
    });

    const plan = buildGeneratedLayoutPlan(input);
    expect(plan).toHaveLength(3);
    expect(plan.map((s) => s.name)).toEqual(['Tower A', 'Tower B', 'Tower C']);

    const totalFloors = plan.reduce((sum, s) => sum + s.floors.length, 0);
    expect(totalFloors).toBe(54);

    const towerAFloors = plan[0]!.floors;
    expect(towerAFloors[0]).toMatchObject({ name: 'Basement 2', floorType: 'basement', levelIndex: -2 });
    expect(towerAFloors[1]).toMatchObject({ name: 'Basement 1', floorType: 'basement', levelIndex: -1 });
    expect(towerAFloors[2]).toMatchObject({ name: 'Ground Floor', floorType: 'ground', levelIndex: 0 });
    expect(towerAFloors[9]).toMatchObject({ name: '7th Floor (Refuge)', floorType: 'refuge', levelIndex: 7 });
    expect(towerAFloors[16]).toMatchObject({ name: '14th Floor (Refuge)', floorType: 'refuge', levelIndex: 14 });
    expect(towerAFloors[17]).toMatchObject({ name: 'Terrace', floorType: 'terrace', levelIndex: 999 });
  });

  it('generates industrial layout and supports structure cloning', async () => {
    const indInput = generateSiteLayoutSchema.parse({
      mode: 'industrial',
      blocks: [
        { name: 'Production Shed 1', structureType: 'shed', floors: 2, hasMezzanine: true, hasRoof: true },
        { name: 'Fire Pump House', structureType: 'utility', floors: 1 },
      ],
    });
    const indPlan = buildGeneratedLayoutPlan(indInput);
    expect(indPlan).toHaveLength(2);
    expect(indPlan[0]?.floors.map((f) => f.name)).toEqual(['Ground Floor', 'Mezzanine', '1st Floor', 'Roof']);

    const handlers = new Map<object, TableHandler>([
      [sites, { selectDefault: [{ id: SITE_ID, companyId: COMPANY_ID, layoutStatus: 'draft' }] }],
      [siteStructures, { selectQueue: [[{ id: STRUCT_ID, name: 'Tower A', structureType: 'tower', notes: null }], [{ id: STRUCT_ID, name: 'Tower A', nameNormalized: 'tower a', status: 'active' }]] }],
      [siteFloors, { selectDefault: [{ name: 'Ground Floor', nameNormalized: 'ground floor', floorType: 'ground', levelIndex: 0, sortOrder: 1 }] }],
    ]);
    const { db, inserted } = createMockDb(handlers);
    const service = new SiteLayoutService(db as never);
    const res = await service.cloneStructure(
      makePrincipal('10000000-0000-4000-8000-000000000001', designHeadPermissionCodes),
      SITE_ID,
      STRUCT_ID,
      { targetNames: ['Tower B', 'Tower C'] },
      'req-clone',
    );
    expect(res.cloned).toHaveLength(2);
    expect(inserted.get(siteFloors)).toHaveLength(2);
  });

  it('blocks Sales after layout is verified or project exists (403), allows Design Head & PM, blocks Site Engineer (403)', async () => {
    const verifiedHandlers = new Map<object, TableHandler>([
      [sites, { selectDefault: [{ id: SITE_ID, companyId: COMPANY_ID, layoutStatus: 'verified' }] }],
      [projects, { selectDefault: [] }],
    ]);
    const { db: dbVerified } = createMockDb(verifiedHandlers);
    const svcVerified = new SiteLayoutService(dbVerified as never);

    // Sales blocked on verified site
    await expect(
      svcVerified.createStructure(
        makePrincipal('10000000-0000-4000-8000-000000000002', salesExecutivePermissionCodes),
        SITE_ID,
        { name: 'Tower D', structureType: 'tower' },
        'req-sales-1',
      ),
    ).rejects.toMatchObject({ statusCode: 403, code: 'SITE_LAYOUT_LOCKED_FOR_SALES' });

    // Site Engineer strictly read-only (no site.layout.write)
    await expect(
      svcVerified.createStructure(
        makePrincipal('10000000-0000-4000-8000-000000000003', siteEngineerPermissionCodes),
        SITE_ID,
        { name: 'Tower D', structureType: 'tower' },
        'req-se-1',
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);

    // Design Head & PM allowed on verified site
    const allowHandlers = new Map<object, TableHandler>([
      [sites, { selectDefault: [{ id: SITE_ID, companyId: COMPANY_ID, layoutStatus: 'verified' }] }],
      [siteStructures, { selectQueue: [[], []] }],
    ]);
    const { db: dbAllow } = createMockDb(allowHandlers);
    const svcAllow = new SiteLayoutService(dbAllow as never);
    const createdByDh = await svcAllow.createStructure(
      makePrincipal('10000000-0000-4000-8000-000000000004', designHeadPermissionCodes),
      SITE_ID,
      { name: 'Pump House', structureType: 'utility' },
      'req-dh-1',
    );
    expect(createdByDh.name).toBe('Pump House');

    const allowPmHandlers = new Map<object, TableHandler>([
      [sites, { selectDefault: [{ id: SITE_ID, companyId: COMPANY_ID, layoutStatus: 'verified' }] }],
      [siteStructures, { selectQueue: [[], []] }],
    ]);
    const { db: dbPm } = createMockDb(allowPmHandlers);
    const svcPm = new SiteLayoutService(dbPm as never);
    const createdByPm = await svcPm.createStructure(
      makePrincipal('10000000-0000-4000-8000-000000000005', projectManagerPermissionCodes),
      SITE_ID,
      { name: 'Substation', structureType: 'utility' },
      'req-pm-1',
    );
    expect(createdByPm.name).toBe('Substation');
  });

  it('hard-deletes unreferenced structure/floor and returns 409 when referenced', async () => {
    const unrefHandlers = new Map<object, TableHandler>([
      [sites, { selectDefault: [{ id: SITE_ID, companyId: COMPANY_ID, layoutStatus: 'draft' }] }],
      [siteStructures, { selectDefault: [{ id: STRUCT_ID, name: 'Tower A' }] }],
      [siteFloors, { selectDefault: [{ id: FLOOR_ID, structureId: STRUCT_ID, name: '1st Floor' }] }],
    ]);
    const { db, deletedTables } = createMockDb(unrefHandlers);
    const unrefSvc = new SiteLayoutService(db as never);
    const delStruct = await unrefSvc.deleteStructure(
      makePrincipal('10000000-0000-4000-8000-000000000004', designHeadPermissionCodes),
      SITE_ID,
      STRUCT_ID,
      'req-del-1',
    );
    expect(delStruct.deleted).toBe(true);
    expect(deletedTables).toContain(siteStructures);

    class ReferencedSiteLayoutService extends SiteLayoutService {
      protected override async countStructureReferences() {
        return 2;
      }
      protected override async countFloorReferences() {
        return 1;
      }
    }
    const { db: refDb } = createMockDb(unrefHandlers);
    const refSvc = new ReferencedSiteLayoutService(refDb as never);
    await expect(
      refSvc.deleteStructure(
        makePrincipal('10000000-0000-4000-8000-000000000004', designHeadPermissionCodes),
        SITE_ID,
        STRUCT_ID,
        'req-del-2',
      ),
    ).rejects.toBeInstanceOf(AppError);

    await expect(
      refSvc.deleteFloor(
        makePrincipal('10000000-0000-4000-8000-000000000004', designHeadPermissionCodes),
        SITE_ID,
        FLOOR_ID,
        'req-del-3',
      ),
    ).rejects.toMatchObject({ statusCode: 409, code: 'FLOOR_IN_USE' });
  });
});
