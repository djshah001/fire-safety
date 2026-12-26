import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import {
  AppError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from '../../core/errors/appError.js';
import { isAdministrator } from '../../core/security/administrator.js';
import { db, type Database, type DatabaseExecutor } from '../../infrastructure/database/db.js';
import {
  dailyProgressReports,
  materialIssueRequests,
  projectFloors,
  projectPunchItems,
  projectStructures,
  projectTasks,
  projects,
  qualityInspections,
  qualityTestReports,
  siteFloors,
  siteStructures,
  sites,
} from '../../infrastructure/database/schema/index.js';
import { createAuthRepository } from '../auth/auth.repository.js';
import { hasPermission } from '../auth/auth.middleware.js';
import type { AuthenticatedPrincipal } from '../auth/auth.types.js';

export type ProjectLocationSelectionInput = {
  scopedSiteStructureIds?: string[];
  scopedSiteFloorIds?: string[];
  markSingleArea?: boolean;
};

export async function validateProjectLocationInTx(
  executor: DatabaseExecutor,
  companyId: string,
  projectId: string,
  input: { projectStructureId?: string | null; projectFloorId?: string | null },
): Promise<{ projectStructureId: string | null; projectFloorId: string | null }> {
  let resolvedStructureId = input.projectStructureId ?? null;
  const resolvedFloorId = input.projectFloorId ?? null;

  if (resolvedFloorId) {
    const [floor] = await executor
      .select()
      .from(projectFloors)
      .where(
        and(
          eq(projectFloors.companyId, companyId),
          eq(projectFloors.projectId, projectId),
          eq(projectFloors.id, resolvedFloorId),
        ),
      )
      .limit(1);
    if (!floor) {
      throw new AppError(
        'VALIDATION_ERROR',
        'Selected floor does not belong to this project.',
        422,
      );
    }
    if (!floor.isInScope) {
      throw new AppError(
        'VALIDATION_ERROR',
        'Selected floor is not in scope for this project.',
        422,
      );
    }
    if (resolvedStructureId && floor.projectStructureId !== resolvedStructureId) {
      throw new AppError(
        'VALIDATION_ERROR',
        'Selected floor does not belong to the selected tower/structure.',
        422,
      );
    }
    resolvedStructureId = floor.projectStructureId;
  }

  if (resolvedStructureId) {
    const [structure] = await executor
      .select()
      .from(projectStructures)
      .where(
        and(
          eq(projectStructures.companyId, companyId),
          eq(projectStructures.projectId, projectId),
          eq(projectStructures.id, resolvedStructureId),
        ),
      )
      .limit(1);
    if (!structure) {
      throw new AppError(
        'VALIDATION_ERROR',
        'Selected tower/structure does not belong to this project.',
        422,
      );
    }
    if (!structure.isInScope) {
      throw new AppError(
        'VALIDATION_ERROR',
        'Selected tower/structure is not in scope for this project.',
        422,
      );
    }
  }

  return {
    projectStructureId: resolvedStructureId,
    projectFloorId: resolvedFloorId,
  };
}

export async function snapshotSiteScopeToProjectInTx(
  executor: DatabaseExecutor,
  companyId: string,
  projectId: string,
  siteId: string,
  selection?: ProjectLocationSelectionInput,
): Promise<{ structureCount: number; floorCount: number }> {
  if (typeof (executor as { select?: unknown }).select !== 'function') {
    return { structureCount: 0, floorCount: 0 };
  }
  const [siteStructRows, siteFloorRows] = await Promise.all([
    executor
      .select()
      .from(siteStructures)
      .where(
        and(
          eq(siteStructures.companyId, companyId),
          eq(siteStructures.siteId, siteId),
          eq(siteStructures.status, 'active'),
        ),
      )
      .orderBy(asc(siteStructures.sortOrder), asc(siteStructures.name)),
    executor
      .select()
      .from(siteFloors)
      .where(
        and(
          eq(siteFloors.companyId, companyId),
          eq(siteFloors.siteId, siteId),
          eq(siteFloors.status, 'active'),
        ),
      )
      .orderBy(asc(siteFloors.levelIndex), asc(siteFloors.sortOrder), asc(siteFloors.name)),
  ]);

  if (selection?.markSingleArea && siteStructRows.length === 0) {
    await executor
      .update(sites)
      .set({ layoutStatus: 'not_applicable', updatedAt: new Date() })
      .where(and(eq(sites.companyId, companyId), eq(sites.id, siteId)));
    return { structureCount: 0, floorCount: 0 };
  }

  if (siteStructRows.length === 0) {
    return { structureCount: 0, floorCount: 0 };
  }

  const scopedStructSet = selection?.scopedSiteStructureIds
    ? new Set(selection.scopedSiteStructureIds)
    : null;
  const scopedFloorSet = selection?.scopedSiteFloorIds
    ? new Set(selection.scopedSiteFloorIds)
    : null;

  let structureCount = 0;
  let floorCount = 0;

  for (const s of siteStructRows) {
    const structInScope = scopedStructSet ? scopedStructSet.has(s.id) : true;
    const [insertedStruct] = await executor
      .insert(projectStructures)
      .values({
        companyId,
        projectId,
        siteStructureId: s.id,
        nameSnapshot: s.name,
        structureType: s.structureType,
        sortOrder: s.sortOrder,
        isInScope: structInScope,
      })
      .onConflictDoNothing()
      .returning();

    if (insertedStruct && structInScope) {
      structureCount += 1;
    }

    const floorsForStruct = siteFloorRows.filter((f) => f.structureId === s.id);
    if (insertedStruct && floorsForStruct.length > 0) {
      const insertedFloors = await executor
        .insert(projectFloors)
        .values(
          floorsForStruct.map((f) => ({
            companyId,
            projectId,
            projectStructureId: insertedStruct.id,
            siteFloorId: f.id,
            nameSnapshot: f.name,
            floorType: f.floorType,
            levelIndex: f.levelIndex,
            sortOrder: f.sortOrder,
            isInScope: structInScope && (scopedFloorSet ? scopedFloorSet.has(f.id) : true),
          })),
        )
        .onConflictDoNothing()
        .returning();
      floorCount += insertedFloors.filter((fl) => fl.isInScope).length;
    }
  }

  return { structureCount, floorCount };
}

export class ProjectLocationsService {
  constructor(private readonly database: Database = db) {}

  async getProjectLocations(principal: AuthenticatedPrincipal, projectId: string) {
    const [project] = await this.database
      .select()
      .from(projects)
      .where(and(eq(projects.companyId, principal.companyId), eq(projects.id, projectId)))
      .limit(1);
    if (!project) throw new NotFoundError('Project not found.');

    const [projStructs, projFloors, siteStructsCountRows, siteFloorsCountRows, dprs, mirs, punches, inspections, tests] =
      await Promise.all([
        this.database
          .select()
          .from(projectStructures)
          .where(and(eq(projectStructures.companyId, principal.companyId), eq(projectStructures.projectId, projectId)))
          .orderBy(asc(projectStructures.sortOrder), asc(projectStructures.nameSnapshot)),
        this.database
          .select()
          .from(projectFloors)
          .where(and(eq(projectFloors.companyId, principal.companyId), eq(projectFloors.projectId, projectId)))
          .orderBy(asc(projectFloors.levelIndex), asc(projectFloors.sortOrder), asc(projectFloors.nameSnapshot)),
        this.database
          .select({ id: siteStructures.id })
          .from(siteStructures)
          .where(
            and(
              eq(siteStructures.companyId, principal.companyId),
              eq(siteStructures.siteId, project.siteId),
              eq(siteStructures.status, 'active'),
            ),
          ),
        this.database
          .select({ id: siteFloors.id })
          .from(siteFloors)
          .where(
            and(
              eq(siteFloors.companyId, principal.companyId),
              eq(siteFloors.siteId, project.siteId),
              eq(siteFloors.status, 'active'),
            ),
          ),
        this.database
          .select({ projectFloorId: dailyProgressReports.projectFloorId })
          .from(dailyProgressReports)
          .where(and(eq(dailyProgressReports.companyId, principal.companyId), eq(dailyProgressReports.projectId, projectId))),
        this.database
          .select({ projectFloorId: materialIssueRequests.projectFloorId })
          .from(materialIssueRequests)
          .where(and(eq(materialIssueRequests.companyId, principal.companyId), eq(materialIssueRequests.projectId, projectId))),
        this.database
          .select({ projectFloorId: projectPunchItems.projectFloorId, status: projectPunchItems.status })
          .from(projectPunchItems)
          .where(and(eq(projectPunchItems.companyId, principal.companyId), eq(projectPunchItems.projectId, projectId))),
        this.database
          .select({ projectFloorId: qualityInspections.projectFloorId, status: qualityInspections.status })
          .from(qualityInspections)
          .where(and(eq(qualityInspections.companyId, principal.companyId), eq(qualityInspections.projectId, projectId))),
        this.database
          .select({ projectFloorId: qualityTestReports.projectFloorId, status: qualityTestReports.status })
          .from(qualityTestReports)
          .where(and(eq(qualityTestReports.companyId, principal.companyId), eq(qualityTestReports.projectId, projectId))),
      ]);

    const metricsByFloor = new Map<
      string,
      { dprCount: number; mirCount: number; openPunchCount: number; inspectionCount: number; verifiedTestCount: number }
    >();
    const ensureMetrics = (floorId: string) => {
      let m = metricsByFloor.get(floorId);
      if (!m) {
        m = { dprCount: 0, mirCount: 0, openPunchCount: 0, inspectionCount: 0, verifiedTestCount: 0 };
        metricsByFloor.set(floorId, m);
      }
      return m;
    };

    for (const r of dprs) {
      if (r.projectFloorId) ensureMetrics(r.projectFloorId).dprCount += 1;
    }
    for (const r of mirs) {
      if (r.projectFloorId) ensureMetrics(r.projectFloorId).mirCount += 1;
    }
    for (const r of punches) {
      if (r.projectFloorId && !['verified_closed', 'cancelled'].includes(r.status)) {
        ensureMetrics(r.projectFloorId).openPunchCount += 1;
      }
    }
    for (const r of inspections) {
      if (r.projectFloorId) ensureMetrics(r.projectFloorId).inspectionCount += 1;
    }
    for (const r of tests) {
      if (r.projectFloorId && r.status === 'verified') {
        ensureMetrics(r.projectFloorId).verifiedTestCount += 1;
      }
    }

    const floorsByStruct = new Map<string, Array<typeof projFloors[number] & { metrics: ReturnType<typeof ensureMetrics> }>>();
    for (const fl of projFloors) {
      const list = floorsByStruct.get(fl.projectStructureId) ?? [];
      list.push({
        ...fl,
        metrics: ensureMetrics(fl.id),
      });
      floorsByStruct.set(fl.projectStructureId, list);
    }

    const structures = projStructs.map((s) => ({
      ...s,
      floors: floorsByStruct.get(s.id) ?? [],
    }));

    const inScopeStructs = projStructs.filter((s) => s.isInScope);
    const inScopeTowers = inScopeStructs.filter(
      (s) => s.structureType === 'tower' || s.structureType === 'wing' || s.structureType === 'block',
    ).length;
    const inScopeFloors = projFloors.filter((f) => f.isInScope).length;

    return {
      projectId: project.id,
      siteId: project.siteId,
      canManageScope:
        isAdministrator(principal) || hasPermission(principal, 'project.scope.manage'),
      summary: {
        inScopeStructures: inScopeStructs.length,
        inScopeTowers,
        inScopeFloors,
        siteStructuresCount: siteStructsCountRows.length,
        siteFloorsCount: siteFloorsCountRows.length,
      },
      structures,
    };
  }

  async syncProjectLocations(
    principal: AuthenticatedPrincipal,
    projectId: string,
    input: {
      inScopeStructureIds?: string[];
      inScopeFloorIds?: string[];
    },
    requestId: string,
  ) {
    if (!isAdministrator(principal) && !hasPermission(principal, 'project.scope.manage')) {
      throw new ForbiddenError('You do not have permission to manage project building scope.');
    }

    return this.database.transaction(async (transaction) => {
      const [project] = await transaction
        .select()
        .from(projects)
        .where(and(eq(projects.companyId, principal.companyId), eq(projects.id, projectId)))
        .limit(1);
      if (!project) throw new NotFoundError('Project not found.');

      // 1. Pull any new active site_structures & site_floors into project_structures & project_floors
      const [siteStructs, siteFls, existingProjStructs, existingProjFloors] = await Promise.all([
        transaction
          .select()
          .from(siteStructures)
          .where(
            and(
              eq(siteStructures.companyId, principal.companyId),
              eq(siteStructures.siteId, project.siteId),
              eq(siteStructures.status, 'active'),
            ),
          ),
        transaction
          .select()
          .from(siteFloors)
          .where(
            and(
              eq(siteFloors.companyId, principal.companyId),
              eq(siteFloors.siteId, project.siteId),
              eq(siteFloors.status, 'active'),
            ),
          ),
        transaction
          .select()
          .from(projectStructures)
          .where(and(eq(projectStructures.companyId, principal.companyId), eq(projectStructures.projectId, projectId))),
        transaction
          .select()
          .from(projectFloors)
          .where(and(eq(projectFloors.companyId, principal.companyId), eq(projectFloors.projectId, projectId))),
      ]);

      const projStructBySiteId = new Map(existingProjStructs.map((ps) => [ps.siteStructureId, ps]));
      const projFloorBySiteId = new Map(existingProjFloors.map((pf) => [pf.siteFloorId, pf]));

      for (const s of siteStructs) {
        let ps = projStructBySiteId.get(s.id);
        if (!ps) {
          const [inserted] = await transaction
            .insert(projectStructures)
            .values({
              companyId: principal.companyId,
              projectId,
              siteStructureId: s.id,
              nameSnapshot: s.name,
              structureType: s.structureType,
              sortOrder: s.sortOrder,
              isInScope: true,
            })
            .returning();
          ps = inserted!;
          projStructBySiteId.set(s.id, ps);
        }
        const floorsForS = siteFls.filter((f) => f.structureId === s.id);
        for (const f of floorsForS) {
          if (!projFloorBySiteId.has(f.id)) {
            const [insertedFloor] = await transaction
              .insert(projectFloors)
              .values({
                companyId: principal.companyId,
                projectId,
                projectStructureId: ps.id,
                siteFloorId: f.id,
                nameSnapshot: f.name,
                floorType: f.floorType,
                levelIndex: f.levelIndex,
                sortOrder: f.sortOrder,
                isInScope: ps.isInScope,
              })
              .returning();
            projFloorBySiteId.set(f.id, insertedFloor!);
          }
        }
      }

      // 2. Toggle isInScope if requested, blocking unchecking referenced floors/structures with 409
      if (input.inScopeFloorIds) {
        const keepFloorSet = new Set(input.inScopeFloorIds);
        const allFloors = Array.from(projFloorBySiteId.values());
        for (const fl of allFloors) {
          const nextInScope = keepFloorSet.has(fl.id);
          if (fl.isInScope && !nextInScope) {
            const refCount = await this.countProjectFloorExecutionRefs(transaction, principal.companyId, fl.id);
            if (refCount > 0) {
              throw new ConflictError(
                `Cannot remove floor "${fl.nameSnapshot}" from scope because it already has ${refCount} execution record(s).`,
              );
            }
          }
          if (fl.isInScope !== nextInScope) {
            await transaction
              .update(projectFloors)
              .set({ isInScope: nextInScope, updatedAt: new Date() })
              .where(eq(projectFloors.id, fl.id));
          }
        }
      }

      if (input.inScopeStructureIds) {
        const keepStructSet = new Set(input.inScopeStructureIds);
        const allStructs = Array.from(projStructBySiteId.values());
        for (const st of allStructs) {
          const nextInScope = keepStructSet.has(st.id);
          if (st.isInScope && !nextInScope) {
            const refCount = await this.countProjectStructureExecutionRefs(transaction, principal.companyId, st.id);
            if (refCount > 0) {
              throw new ConflictError(
                `Cannot remove structure "${st.nameSnapshot}" from scope because it already has ${refCount} execution record(s).`,
              );
            }
          }
          if (st.isInScope !== nextInScope) {
            await transaction
              .update(projectStructures)
              .set({ isInScope: nextInScope, updatedAt: new Date() })
              .where(eq(projectStructures.id, st.id));
          }
        }
      }

      await createAuthRepository(transaction).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'project.locations_synced',
        targetType: 'project',
        targetId: projectId,
        requestId,
        metadata: {
          inScopeStructureIds: input.inScopeStructureIds ?? null,
          inScopeFloorIds: input.inScopeFloorIds ?? null,
        },
      });

      return this.getProjectLocations(principal, projectId);
    });
  }

  private async countProjectFloorExecutionRefs(
    executor: DatabaseExecutor,
    companyId: string,
    projectFloorId: string,
  ): Promise<number> {
    const [dprs, mirs, punches, tasks, insps, tests] = await Promise.all([
      executor.select({ id: dailyProgressReports.id }).from(dailyProgressReports).where(and(eq(dailyProgressReports.companyId, companyId), eq(dailyProgressReports.projectFloorId, projectFloorId))).limit(1),
      executor.select({ id: materialIssueRequests.id }).from(materialIssueRequests).where(and(eq(materialIssueRequests.companyId, companyId), eq(materialIssueRequests.projectFloorId, projectFloorId))).limit(1),
      executor.select({ id: projectPunchItems.id }).from(projectPunchItems).where(and(eq(projectPunchItems.companyId, companyId), eq(projectPunchItems.projectFloorId, projectFloorId))).limit(1),
      executor.select({ id: projectTasks.id }).from(projectTasks).where(and(eq(projectTasks.companyId, companyId), eq(projectTasks.projectFloorId, projectFloorId))).limit(1),
      executor.select({ id: qualityInspections.id }).from(qualityInspections).where(and(eq(qualityInspections.companyId, companyId), eq(qualityInspections.projectFloorId, projectFloorId))).limit(1),
      executor.select({ id: qualityTestReports.id }).from(qualityTestReports).where(and(eq(qualityTestReports.companyId, companyId), eq(qualityTestReports.projectFloorId, projectFloorId))).limit(1),
    ]);
    return dprs.length + mirs.length + punches.length + tasks.length + insps.length + tests.length;
  }

  private async countProjectStructureExecutionRefs(
    executor: DatabaseExecutor,
    companyId: string,
    projectStructureId: string,
  ): Promise<number> {
    const [dprs, mirs, punches, tasks, insps, tests] = await Promise.all([
      executor.select({ id: dailyProgressReports.id }).from(dailyProgressReports).where(and(eq(dailyProgressReports.companyId, companyId), eq(dailyProgressReports.projectStructureId, projectStructureId))).limit(1),
      executor.select({ id: materialIssueRequests.id }).from(materialIssueRequests).where(and(eq(materialIssueRequests.companyId, companyId), eq(materialIssueRequests.projectStructureId, projectStructureId))).limit(1),
      executor.select({ id: projectPunchItems.id }).from(projectPunchItems).where(and(eq(projectPunchItems.companyId, companyId), eq(projectPunchItems.projectStructureId, projectStructureId))).limit(1),
      executor.select({ id: projectTasks.id }).from(projectTasks).where(and(eq(projectTasks.companyId, companyId), eq(projectTasks.projectStructureId, projectStructureId))).limit(1),
      executor.select({ id: qualityInspections.id }).from(qualityInspections).where(and(eq(qualityInspections.companyId, companyId), eq(qualityInspections.projectStructureId, projectStructureId))).limit(1),
      executor.select({ id: qualityTestReports.id }).from(qualityTestReports).where(and(eq(qualityTestReports.companyId, companyId), eq(qualityTestReports.projectStructureId, projectStructureId))).limit(1),
    ]);
    return dprs.length + mirs.length + punches.length + tasks.length + insps.length + tests.length;
  }
}

export const projectLocationsService = new ProjectLocationsService();
