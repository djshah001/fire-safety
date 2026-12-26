import { describe, expect, it } from 'vitest';
import { AppError, ConflictError } from '../../core/errors/appError.js';
import { projectManagerPermissionCodes } from '../../core/security/permissions.js';
import {
  dailyProgressReports,
  materialIssueRequests,
  projectFloors,
  projectPunchItems,
  projectStructures,
  projects,
  qualityInspections,
  qualityTestReports,
  siteFloors,
  siteStructures,
  sites,
} from '../../infrastructure/database/schema/index.js';
import type { AuthenticatedPrincipal } from '../auth/auth.types.js';
import { SiteLayoutService } from '../crm/siteLayout.service.js';
import {
  ProjectLocationsService,
  snapshotSiteScopeToProjectInTx,
  validateProjectLocationInTx,
} from './projectLocations.service.js';

const COMPANY_ID = '11111111-1111-4111-8111-111111111111';
const SITE_ID = '22222222-2222-4222-8222-222222222201';
const PROJECT_ID = '33333333-3333-4333-8333-333333333301';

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
  const updated = new Map<object, Record<string, unknown>[]>();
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
        from(t: object) {
          return makeSelectChain(t);
        },
        where() {
          return target;
        },
        orderBy() {
          return target;
        },
        groupBy() {
          return target;
        },
        limit() {
          return target;
        },
      }),
      () => {
        const handler = handlers.get(table);
        if (handler?.selectQueue && handler.selectQueue.length > 0) {
          return handler.selectQueue.shift() ?? [];
        }
        return handler?.selectDefault ?? [];
      },
    );
  }

  function makeInsertChain(table: object) {
    let pendingRows: Record<string, unknown>[] = [];
    return attachPromise(
      (target) => ({
        values(vals: Record<string, unknown> | Record<string, unknown>[]) {
          const arr = Array.isArray(vals) ? vals : [vals];
          pendingRows = arr.map((r) => ({
            id: r.id ?? `00000000-0000-4000-8000-${String(idSeq++).padStart(12, '0')}`,
            createdAt: new Date(),
            updatedAt: new Date(),
            ...r,
          }));
          const existing = inserted.get(table) ?? [];
          existing.push(...pendingRows);
          inserted.set(table, existing);
          return target;
        },
        onConflictDoNothing() {
          return target;
        },
        returning() {
          return target;
        },
      }),
      () => pendingRows,
    );
  }

  function makeUpdateChain(table: object) {
    let pendingPatch: Record<string, unknown> = {};
    return attachPromise(
      (target) => ({
        set(patch: Record<string, unknown>) {
          pendingPatch = patch;
          const existing = updated.get(table) ?? [];
          existing.push(patch);
          updated.set(table, existing);
          return target;
        },
        where() {
          return target;
        },
        returning() {
          return target;
        },
      }),
      () => [{ id: 'updated-1', ...pendingPatch }],
    );
  }

  const dbObj = {
    select: () => makeSelectChain({}),
    insert: (table: object) => makeInsertChain(table),
    update: (table: object) => makeUpdateChain(table),
    transaction: async <T>(fn: (tx: unknown) => Promise<T>) => fn(dbObj),
  };

  return { db: dbObj as never, inserted, updated };
}

describe('ProjectLocationsService & Scope Snapshotting', () => {
  it('snapshots partial tower selection (Tower A & B of A, B, C) into project_structures and project_floors', async () => {
    const structA = { id: 's-a', companyId: COMPANY_ID, siteId: SITE_ID, name: 'Tower A', structureType: 'tower', sortOrder: 1, status: 'active' };
    const structB = { id: 's-b', companyId: COMPANY_ID, siteId: SITE_ID, name: 'Tower B', structureType: 'tower', sortOrder: 2, status: 'active' };
    const structC = { id: 's-c', companyId: COMPANY_ID, siteId: SITE_ID, name: 'Tower C', structureType: 'tower', sortOrder: 3, status: 'active' };

    const floors = [
      { id: 'f-a1', companyId: COMPANY_ID, siteId: SITE_ID, structureId: 's-a', name: 'Ground Floor', floorType: 'ground', levelIndex: 0, sortOrder: 1, status: 'active' },
      { id: 'f-a2', companyId: COMPANY_ID, siteId: SITE_ID, structureId: 's-a', name: '1st Floor', floorType: 'typical', levelIndex: 1, sortOrder: 2, status: 'active' },
      { id: 'f-b1', companyId: COMPANY_ID, siteId: SITE_ID, structureId: 's-b', name: 'Ground Floor', floorType: 'ground', levelIndex: 0, sortOrder: 1, status: 'active' },
      { id: 'f-b2', companyId: COMPANY_ID, siteId: SITE_ID, structureId: 's-b', name: '1st Floor', floorType: 'typical', levelIndex: 1, sortOrder: 2, status: 'active' },
      { id: 'f-c1', companyId: COMPANY_ID, siteId: SITE_ID, structureId: 's-c', name: 'Ground Floor', floorType: 'ground', levelIndex: 0, sortOrder: 1, status: 'active' },
    ];

    const { db, inserted } = createMockDb(
      new Map<object, TableHandler>([
        [siteStructures, { selectDefault: [structA, structB, structC] }],
        [siteFloors, { selectDefault: floors }],
      ]),
    );

    const summary = await snapshotSiteScopeToProjectInTx(
      db,
      COMPANY_ID,
      PROJECT_ID,
      SITE_ID,
      {
        scopedSiteStructureIds: ['s-a', 's-b'],
        scopedSiteFloorIds: ['f-a1', 'f-a2', 'f-b1', 'f-b2'],
      },
    );

    expect(summary).toEqual({ structureCount: 2, floorCount: 4 });
    const psRows = inserted.get(projectStructures) ?? [];
    expect(psRows).toHaveLength(3);
    expect(psRows.find((r) => r.siteStructureId === 's-a')?.isInScope).toBe(true);
    expect(psRows.find((r) => r.siteStructureId === 's-b')?.isInScope).toBe(true);
    expect(psRows.find((r) => r.siteStructureId === 's-c')?.isInScope).toBe(false);

    const pfRows = inserted.get(projectFloors) ?? [];
    expect(pfRows).toHaveLength(5);
    expect(pfRows.find((r) => r.siteFloorId === 'f-c1')?.isInScope).toBe(false);
  });

  it('validateProjectLocationInTx accepts valid floor, auto-derives structure, and rejects mismatches with 422', async () => {
    const validFloor = {
      id: 'pf-1',
      companyId: COMPANY_ID,
      projectId: PROJECT_ID,
      projectStructureId: 'ps-a',
      isInScope: true,
    };
    const validStruct = {
      id: 'ps-a',
      companyId: COMPANY_ID,
      projectId: PROJECT_ID,
      isInScope: true,
    };

    // Valid floor only -> auto-derives projectStructureId
    const { db: dbValid } = createMockDb(
      new Map<object, TableHandler>([
        [projectFloors, { selectDefault: [validFloor] }],
        [projectStructures, { selectDefault: [validStruct] }],
      ]),
    );
    const resolved = await validateProjectLocationInTx(dbValid, COMPANY_ID, PROJECT_ID, {
      projectFloorId: 'pf-1',
    });
    expect(resolved).toEqual({ projectStructureId: 'ps-a', projectFloorId: 'pf-1' });

    // Cross-tower mismatch -> 422
    const { db: dbCross } = createMockDb(
      new Map<object, TableHandler>([
        [projectFloors, { selectDefault: [validFloor] }],
      ]),
    );
    await expect(
      validateProjectLocationInTx(dbCross, COMPANY_ID, PROJECT_ID, {
        projectStructureId: 'ps-other',
        projectFloorId: 'pf-1',
      }),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof AppError && err.statusCode === 422,
    );

    // Out-of-scope floor -> 422
    const { db: dbOos } = createMockDb(
      new Map<object, TableHandler>([
        [projectFloors, { selectDefault: [{ ...validFloor, isInScope: false }] }],
      ]),
    );
    await expect(
      validateProjectLocationInTx(dbOos, COMPANY_ID, PROJECT_ID, {
        projectFloorId: 'pf-1',
      }),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof AppError && err.statusCode === 422,
    );

    // Cross-project / missing floor -> 422
    const { db: dbMissing } = createMockDb(
      new Map<object, TableHandler>([[projectFloors, { selectDefault: [] }]]),
    );
    await expect(
      validateProjectLocationInTx(dbMissing, COMPANY_ID, PROJECT_ID, {
        projectFloorId: 'pf-unknown',
      }),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof AppError && err.statusCode === 422,
    );
  });

  it('getProjectLocations returns accurate per-floor DPR/MIR/snag/QC metrics and scope totals', async () => {
    const pm = makePrincipal('pm-1', projectManagerPermissionCodes);
    const { db } = createMockDb(
      new Map<object, TableHandler>([
        [projects, { selectDefault: [{ id: PROJECT_ID, companyId: COMPANY_ID, siteId: SITE_ID }] }],
        [sites, { selectDefault: [{ id: SITE_ID, layoutStatus: 'verified' }] }],
        [
          projectStructures,
          {
            selectDefault: [
              { id: 'ps-1', siteStructureId: 'ss-1', nameSnapshot: 'Tower A', structureType: 'tower', sortOrder: 1, isInScope: true },
              { id: 'ps-2', siteStructureId: 'ss-2', nameSnapshot: 'Tower B', structureType: 'tower', sortOrder: 2, isInScope: false },
            ],
          },
        ],
        [
          projectFloors,
          {
            selectDefault: [
              { id: 'pf-1', projectStructureId: 'ps-1', siteFloorId: 'sf-1', nameSnapshot: 'Ground Floor', floorType: 'ground', levelIndex: 0, sortOrder: 1, isInScope: true },
            ],
          },
        ],
        [siteStructures, { selectDefault: [{ id: 'ss-1' }, { id: 'ss-2' }, { id: 'ss-3' }] }],
        [dailyProgressReports, { selectDefault: [{ projectFloorId: 'pf-1' }, { projectFloorId: 'pf-1' }, { projectFloorId: 'pf-1' }] }],
        [materialIssueRequests, { selectDefault: [{ projectFloorId: 'pf-1' }, { projectFloorId: 'pf-1' }] }],
        [projectPunchItems, { selectDefault: [{ projectFloorId: 'pf-1', status: 'open' }, { projectFloorId: 'pf-1', status: 'verified_closed' }] }],
        [qualityInspections, { selectDefault: [{ projectFloorId: 'pf-1', status: 'passed' }, { projectFloorId: 'pf-1', status: 'passed' }, { projectFloorId: 'pf-1', status: 'passed' }, { projectFloorId: 'pf-1', status: 'passed' }] }],
        [qualityTestReports, { selectDefault: [{ projectFloorId: 'pf-1', status: 'verified' }, { projectFloorId: 'pf-1', status: 'verified' }, { projectFloorId: 'pf-1', status: 'rejected' }] }],
      ]),
    );

    const svc = new ProjectLocationsService(db);
    const result = await svc.getProjectLocations(pm, PROJECT_ID);

    expect(result.summary).toEqual({
      inScopeStructures: 1,
      inScopeTowers: 1,
      inScopeFloors: 1,
      siteStructuresCount: 3,
      siteFloorsCount: 0,
    });
    expect(result.structures[0]?.floors[0]?.metrics).toEqual({
      dprCount: 3,
      mirCount: 2,
      openPunchCount: 1,
      inspectionCount: 4,
      verifiedTestCount: 2,
    });
  });

  it('syncProjectLocations blocks unchecking a floor referenced by a DPR with 409', async () => {
    const pm = makePrincipal('pm-1', projectManagerPermissionCodes);
    const { db } = createMockDb(
      new Map<object, TableHandler>([
        [projects, { selectDefault: [{ id: PROJECT_ID, companyId: COMPANY_ID, siteId: SITE_ID }] }],
        [siteStructures, { selectDefault: [] }],
        [siteFloors, { selectDefault: [] }],
        [projectStructures, { selectDefault: [] }],
        [
          projectFloors,
          {
            selectDefault: [
              { id: 'pf-1', projectStructureId: 'ps-1', siteFloorId: 'sf-1', nameSnapshot: '1st Floor', isInScope: true },
            ],
          },
        ],
        [dailyProgressReports, { selectDefault: [{ id: 'dpr-1' }] }],
      ]),
    );

    const svc = new ProjectLocationsService(db);
    await expect(
      svc.syncProjectLocations(pm, PROJECT_ID, {
        inScopeFloorIds: [],
      }, 'test-req'),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof ConflictError && err.statusCode === 409,
    );
  });

  it('SiteLayoutService.deleteFloor rejects with 409 FLOOR_IN_USE when referenced by project_floors', async () => {
    const pm = makePrincipal('pm-1', projectManagerPermissionCodes);
    const { db } = createMockDb(
      new Map<object, TableHandler>([
        [sites, { selectDefault: [{ id: SITE_ID, companyId: COMPANY_ID, layoutStatus: 'draft' }] }],
        [siteFloors, { selectDefault: [{ id: 'sf-1', companyId: COMPANY_ID, siteId: SITE_ID, structureId: 'ss-1', name: '1st Floor', status: 'active' }] }],
        [projectFloors, { selectDefault: [{ id: 'pf-1' }] }],
      ]),
    );

    const svc = new SiteLayoutService(db);
    await expect(svc.deleteFloor(pm, SITE_ID, 'sf-1', 'test-req')).rejects.toSatisfy(
      (err: unknown) => err instanceof AppError && err.statusCode === 409 && err.code === 'FLOOR_IN_USE',
    );
  });
});
