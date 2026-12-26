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
  projectFloors,
  projectStructures,
  projects,
  siteFloors,
  siteStructures,
  sites,
} from '../../infrastructure/database/schema/index.js';
import { createAuthRepository } from '../auth/auth.repository.js';
import { hasPermission } from '../auth/auth.middleware.js';
import type { AuthenticatedPrincipal } from '../auth/auth.types.js';
import {
  buildGeneratedLayoutPlan,
  type CloneStructureInput,
  type CreateFloorInput,
  type CreateStructureInput,
  type GenerateSiteLayoutInput,
  type SiteLayoutStatus,
  type UpdateFloorInput,
  type UpdateStructureInput,
  type VerifySiteLayoutInput,
} from './siteLayout.schemas.js';

export type SiteLayoutSummary = {
  totalStructures: number;
  totalTowers: number;
  totalFloors: number;
  activeStructureCount: number;
  activeFloorCount: number;
  layoutStatus: SiteLayoutStatus;
  layoutVerifiedAt: Date | null;
};

function normalizeName(value: string): string {
  return value.trim().toLowerCase();
}

function hasElevatedLayoutAuthority(principal: AuthenticatedPrincipal): boolean {
  return (
    isAdministrator(principal) ||
    hasPermission(principal, 'site.layout.verify') ||
    hasPermission(principal, 'engineering.design.write') ||
    hasPermission(principal, 'project.scope.manage') ||
    hasPermission(principal, 'amc.contract.manage')
  );
}

export async function getSiteLayoutSummariesBySiteIds(
  executor: DatabaseExecutor,
  companyId: string,
  siteIds: string[],
): Promise<Map<string, Omit<SiteLayoutSummary, 'layoutStatus' | 'layoutVerifiedAt'>>> {
  const map = new Map<string, Omit<SiteLayoutSummary, 'layoutStatus' | 'layoutVerifiedAt'>>();
  if (siteIds.length === 0) return map;

  const [structureRows, floorRows] = await Promise.all([
    executor
      .select({
        siteId: siteStructures.siteId,
        structureType: siteStructures.structureType,
        status: siteStructures.status,
      })
      .from(siteStructures)
      .where(and(eq(siteStructures.companyId, companyId), inArray(siteStructures.siteId, siteIds))),
    executor
      .select({
        siteId: siteFloors.siteId,
        status: siteFloors.status,
      })
      .from(siteFloors)
      .where(and(eq(siteFloors.companyId, companyId), inArray(siteFloors.siteId, siteIds))),
  ]);

  for (const id of siteIds) {
    map.set(id, {
      totalStructures: 0,
      totalTowers: 0,
      totalFloors: 0,
      activeStructureCount: 0,
      activeFloorCount: 0,
    });
  }

  for (const row of structureRows) {
    const entry = map.get(row.siteId);
    if (!entry) continue;
    entry.totalStructures += 1;
    if (row.status === 'active') {
      entry.activeStructureCount += 1;
      if (row.structureType === 'tower' || row.structureType === 'wing' || row.structureType === 'block') {
        entry.totalTowers += 1;
      }
    }
  }

  for (const row of floorRows) {
    const entry = map.get(row.siteId);
    if (!entry) continue;
    entry.totalFloors += 1;
    if (row.status === 'active') {
      entry.activeFloorCount += 1;
    }
  }

  return map;
}

export class SiteLayoutService {
  constructor(private readonly database: Database = db) {}

  private async getSiteOrThrow(executor: DatabaseExecutor, companyId: string, siteId: string) {
    const [site] = await executor
      .select()
      .from(sites)
      .where(and(eq(sites.companyId, companyId), eq(sites.id, siteId)))
      .limit(1);
    if (!site) throw new NotFoundError('Customer site not found.');
    return site;
  }

  private async assertSiteLayoutWritable(
    executor: DatabaseExecutor,
    principal: AuthenticatedPrincipal,
    site: typeof sites.$inferSelect,
  ) {
    if (!hasPermission(principal, 'site.layout.write')) {
      throw new ForbiddenError('You do not have permission to modify site building layouts.');
    }
    if (hasElevatedLayoutAuthority(principal)) {
      return;
    }
    // Sales / CRM-only user: locked once CAD-verified or any project exists on this site.
    if (site.layoutStatus === 'verified') {
      throw new AppError(
        'SITE_LAYOUT_LOCKED_FOR_SALES',
        'Building layout is verified or active in project execution. Ask Design Head, Project Manager, or Admin to update.',
        403,
      );
    }
    const existingProjects = await executor
      .select({ id: projects.id })
      .from(projects)
      .where(and(eq(projects.companyId, principal.companyId), eq(projects.siteId, site.id)))
      .limit(1);
    if (existingProjects.length > 0) {
      throw new AppError(
        'SITE_LAYOUT_LOCKED_FOR_SALES',
        'Building layout is verified or active in project execution. Ask Design Head, Project Manager, or Admin to update.',
        403,
      );
    }
  }

  protected async countStructureReferences(
    executor: DatabaseExecutor,
    companyId: string,
    structureId: string,
  ): Promise<number> {
    const rows = await executor
      .select({ id: projectStructures.id })
      .from(projectStructures)
      .where(
        and(
          eq(projectStructures.companyId, companyId),
          eq(projectStructures.siteStructureId, structureId),
        ),
      );
    return rows.length;
  }

  protected async countFloorReferences(
    executor: DatabaseExecutor,
    companyId: string,
    floorId: string,
  ): Promise<number> {
    const rows = await executor
      .select({ id: projectFloors.id })
      .from(projectFloors)
      .where(
        and(
          eq(projectFloors.companyId, companyId),
          eq(projectFloors.siteFloorId, floorId),
        ),
      );
    return rows.length;
  }

  async getSiteLayout(principal: AuthenticatedPrincipal, siteId: string) {
    if (!hasPermission(principal, 'site.layout.read')) {
      throw new ForbiddenError('You do not have permission to view site building layouts.');
    }
    const site = await this.getSiteOrThrow(this.database, principal.companyId, siteId);
    const [structures, floors, projectRows] = await Promise.all([
      this.database
        .select()
        .from(siteStructures)
        .where(and(eq(siteStructures.companyId, principal.companyId), eq(siteStructures.siteId, siteId)))
        .orderBy(asc(siteStructures.sortOrder), asc(siteStructures.name)),
      this.database
        .select()
        .from(siteFloors)
        .where(and(eq(siteFloors.companyId, principal.companyId), eq(siteFloors.siteId, siteId)))
        .orderBy(asc(siteFloors.levelIndex), asc(siteFloors.sortOrder), asc(siteFloors.name)),
      this.database
        .select({ id: projects.id })
        .from(projects)
        .where(and(eq(projects.companyId, principal.companyId), eq(projects.siteId, siteId)))
        .limit(1),
    ]);

    const floorsByStructure = new Map<string, Array<typeof siteFloors.$inferSelect & { canDelete: boolean }>>();
    for (const floor of floors) {
      const refCount = await this.countFloorReferences(this.database, principal.companyId, floor.id);
      const list = floorsByStructure.get(floor.structureId) ?? [];
      list.push({ ...floor, canDelete: refCount === 0 });
      floorsByStructure.set(floor.structureId, list);
    }

    const enrichedStructures = await Promise.all(
      structures.map(async (s) => {
        const refCount = await this.countStructureReferences(this.database, principal.companyId, s.id);
        return {
          ...s,
          canDelete: refCount === 0,
          floors: floorsByStructure.get(s.id) ?? [],
        };
      }),
    );

    const activeStructures = structures.filter((s) => s.status === 'active');
    const activeFloors = floors.filter((f) => f.status === 'active');
    const totalTowers = activeStructures.filter(
      (s) => s.structureType === 'tower' || s.structureType === 'wing' || s.structureType === 'block',
    ).length;

    const canWrite =
      hasPermission(principal, 'site.layout.write') &&
      (hasElevatedLayoutAuthority(principal) ||
        (site.layoutStatus !== 'verified' && projectRows.length === 0));

    return {
      site: {
        id: site.id,
        customerId: site.customerId,
        name: site.name,
        siteType: site.siteType,
        layoutStatus: site.layoutStatus as SiteLayoutStatus,
        layoutVerifiedByUserId: site.layoutVerifiedByUserId,
        layoutVerifiedAt: site.layoutVerifiedAt,
      },
      summary: {
        totalStructures: structures.length,
        totalTowers,
        totalFloors: floors.length,
        activeStructureCount: activeStructures.length,
        activeFloorCount: activeFloors.length,
        layoutStatus: site.layoutStatus as SiteLayoutStatus,
        layoutVerifiedAt: site.layoutVerifiedAt,
      } satisfies SiteLayoutSummary,
      capabilities: {
        canWrite,
        canVerify: hasPermission(principal, 'site.layout.verify'),
        isLockedForSales:
          !hasElevatedLayoutAuthority(principal) &&
          (site.layoutStatus === 'verified' || projectRows.length > 0),
      },
      structures: enrichedStructures,
    };
  }

  async applyInitialLayoutInTx(
    transaction: DatabaseExecutor,
    principal: AuthenticatedPrincipal,
    siteId: string,
    input: GenerateSiteLayoutInput,
    requestId: string,
  ) {
    const plan = buildGeneratedLayoutPlan(input);
    const createdStructures: Array<typeof siteStructures.$inferSelect> = [];
    let createdFloorCount = 0;

    for (const s of plan) {
      const [insertedStructure] = await transaction
        .insert(siteStructures)
        .values({
          companyId: principal.companyId,
          siteId,
          name: s.name,
          nameNormalized: normalizeName(s.name),
          structureType: s.structureType,
          sortOrder: s.sortOrder,
          notes: s.notes ?? null,
          status: 'active',
          createdByUserId: principal.userId,
        })
        .returning();
      createdStructures.push(insertedStructure!);

      if (s.floors.length > 0) {
        const insertedFloors = await transaction
          .insert(siteFloors)
          .values(
            s.floors.map((f) => ({
              companyId: principal.companyId,
              siteId,
              structureId: insertedStructure!.id,
              name: f.name,
              nameNormalized: normalizeName(f.name),
              floorType: f.floorType,
              levelIndex: f.levelIndex,
              sortOrder: f.sortOrder,
              status: 'active',
              createdByUserId: principal.userId,
            })),
          )
          .returning();
        createdFloorCount += insertedFloors.length;
      }
    }

    await transaction
      .update(sites)
      .set({
        layoutStatus: 'draft',
        updatedAt: new Date(),
      })
      .where(and(eq(sites.companyId, principal.companyId), eq(sites.id, siteId)));

    await createAuthRepository(transaction).appendAuditEvent({
      companyId: principal.companyId,
      actorUserId: principal.userId,
      action: 'crm.site_layout_generated',
      targetType: 'site',
      targetId: siteId,
      requestId,
      metadata: {
        mode: input.mode,
        structureCount: createdStructures.length,
        floorCount: createdFloorCount,
      },
    });

    return {
      structureCount: createdStructures.length,
      floorCount: createdFloorCount,
    };
  }

  async generateSiteLayout(
    principal: AuthenticatedPrincipal,
    siteId: string,
    input: GenerateSiteLayoutInput,
    requestId: string,
  ) {
    return this.database.transaction(async (transaction) => {
      const site = await this.getSiteOrThrow(transaction, principal.companyId, siteId);
      await this.assertSiteLayoutWritable(transaction, principal, site);

      const existingStructures = await transaction
        .select()
        .from(siteStructures)
        .where(and(eq(siteStructures.companyId, principal.companyId), eq(siteStructures.siteId, siteId)));

      if (input.replaceExisting && existingStructures.length > 0) {
        for (const s of existingStructures) {
          const refs = await this.countStructureReferences(transaction, principal.companyId, s.id);
          if (refs > 0) {
            throw new ConflictError(
              `Cannot replace existing layout because structure "${s.name}" is already referenced by downstream records.`,
            );
          }
        }
        await transaction
          .delete(siteStructures)
          .where(and(eq(siteStructures.companyId, principal.companyId), eq(siteStructures.siteId, siteId)));
      }

      const plan = buildGeneratedLayoutPlan(input);
      const existingNames = input.replaceExisting
        ? new Set<string>()
        : new Set(existingStructures.filter((s) => s.status === 'active').map((s) => s.nameNormalized));

      const baseOrder = input.replaceExisting ? 0 : existingStructures.length;
      let addedStructures = 0;
      let addedFloors = 0;

      for (const s of plan) {
        const norm = normalizeName(s.name);
        if (existingNames.has(norm)) {
          throw new ConflictError(`An active structure named "${s.name}" already exists on this site.`);
        }
        existingNames.add(norm);

        const [insertedStructure] = await transaction
          .insert(siteStructures)
          .values({
            companyId: principal.companyId,
            siteId,
            name: s.name,
            nameNormalized: norm,
            structureType: s.structureType,
            sortOrder: baseOrder + s.sortOrder,
            notes: s.notes ?? null,
            status: 'active',
            createdByUserId: principal.userId,
          })
          .returning();
        addedStructures += 1;

        if (s.floors.length > 0) {
          const insertedFloors = await transaction
            .insert(siteFloors)
            .values(
              s.floors.map((f) => ({
                companyId: principal.companyId,
                siteId,
                structureId: insertedStructure!.id,
                name: f.name,
                nameNormalized: normalizeName(f.name),
                floorType: f.floorType,
                levelIndex: f.levelIndex,
                sortOrder: f.sortOrder,
                status: 'active',
                createdByUserId: principal.userId,
              })),
            )
            .returning();
          addedFloors += insertedFloors.length;
        }
      }

      if (site.layoutStatus === 'pending' || site.layoutStatus === 'not_applicable') {
        await transaction
          .update(sites)
          .set({ layoutStatus: 'draft', updatedAt: new Date() })
          .where(and(eq(sites.companyId, principal.companyId), eq(sites.id, siteId)));
      }

      await createAuthRepository(transaction).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'crm.site_layout_generated',
        targetType: 'site',
        targetId: siteId,
        requestId,
        metadata: {
          mode: input.mode,
          replaceExisting: input.replaceExisting,
          addedStructures,
          addedFloors,
        },
      });

      return { addedStructures, addedFloors };
    });
  }

  async createStructure(
    principal: AuthenticatedPrincipal,
    siteId: string,
    input: CreateStructureInput,
    requestId: string,
  ) {
    return this.database.transaction(async (transaction) => {
      const site = await this.getSiteOrThrow(transaction, principal.companyId, siteId);
      await this.assertSiteLayoutWritable(transaction, principal, site);

      const norm = normalizeName(input.name);
      const [dup] = await transaction
        .select({ id: siteStructures.id })
        .from(siteStructures)
        .where(
          and(
            eq(siteStructures.companyId, principal.companyId),
            eq(siteStructures.siteId, siteId),
            eq(siteStructures.nameNormalized, norm),
            eq(siteStructures.status, 'active'),
          ),
        )
        .limit(1);
      if (dup) {
        throw new ConflictError(`An active structure named "${input.name.trim()}" already exists on this site.`);
      }

      const existing = await transaction
        .select({ id: siteStructures.id })
        .from(siteStructures)
        .where(and(eq(siteStructures.companyId, principal.companyId), eq(siteStructures.siteId, siteId)));

      const [structure] = await transaction
        .insert(siteStructures)
        .values({
          companyId: principal.companyId,
          siteId,
          name: input.name.trim(),
          nameNormalized: norm,
          structureType: input.structureType,
          sortOrder: input.sortOrder ?? existing.length + 1,
          notes: input.notes ?? null,
          status: 'active',
          createdByUserId: principal.userId,
        })
        .returning();

      if (input.initialFloors && input.initialFloors.length > 0) {
        await transaction.insert(siteFloors).values(
          input.initialFloors.map((f, idx) => ({
            companyId: principal.companyId,
            siteId,
            structureId: structure!.id,
            name: f.name.trim(),
            nameNormalized: normalizeName(f.name),
            floorType: f.floorType,
            levelIndex: f.levelIndex,
            sortOrder: idx + 1,
            status: 'active',
            createdByUserId: principal.userId,
          })),
        );
      }

      if (site.layoutStatus === 'pending' || site.layoutStatus === 'not_applicable') {
        await transaction
          .update(sites)
          .set({ layoutStatus: 'draft', updatedAt: new Date() })
          .where(and(eq(sites.companyId, principal.companyId), eq(sites.id, siteId)));
      }

      await createAuthRepository(transaction).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'crm.site_structure_created',
        targetType: 'site_structure',
        targetId: structure!.id,
        requestId,
        metadata: { siteId, name: structure!.name, structureType: structure!.structureType },
      });

      return structure!;
    });
  }

  async updateStructure(
    principal: AuthenticatedPrincipal,
    siteId: string,
    structureId: string,
    input: UpdateStructureInput,
    requestId: string,
  ) {
    return this.database.transaction(async (transaction) => {
      const site = await this.getSiteOrThrow(transaction, principal.companyId, siteId);
      await this.assertSiteLayoutWritable(transaction, principal, site);

      const [existing] = await transaction
        .select()
        .from(siteStructures)
        .where(
          and(
            eq(siteStructures.companyId, principal.companyId),
            eq(siteStructures.siteId, siteId),
            eq(siteStructures.id, structureId),
          ),
        )
        .limit(1);
      if (!existing) throw new NotFoundError('Site structure not found.');

      const nextName = input.name ? input.name.trim() : existing.name;
      const nextNorm = normalizeName(nextName);
      const nextStatus = input.status ?? existing.status;

      if (nextStatus === 'active' && (nextNorm !== existing.nameNormalized || existing.status !== 'active')) {
        const [dup] = await transaction
          .select({ id: siteStructures.id })
          .from(siteStructures)
          .where(
            and(
              eq(siteStructures.companyId, principal.companyId),
              eq(siteStructures.siteId, siteId),
              eq(siteStructures.nameNormalized, nextNorm),
              eq(siteStructures.status, 'active'),
            ),
          )
          .limit(1);
        if (dup && dup.id !== structureId) {
          throw new ConflictError(`An active structure named "${nextName}" already exists on this site.`);
        }
      }

      const [updated] = await transaction
        .update(siteStructures)
        .set({
          name: nextName,
          nameNormalized: nextNorm,
          structureType: input.structureType ?? existing.structureType,
          sortOrder: input.sortOrder ?? existing.sortOrder,
          status: nextStatus,
          notes: input.notes !== undefined ? input.notes : existing.notes,
          rowVersion: sql`${siteStructures.rowVersion} + 1`,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(siteStructures.companyId, principal.companyId),
            eq(siteStructures.id, structureId),
            eq(siteStructures.rowVersion, input.expectedVersion),
          ),
        )
        .returning();

      if (!updated) {
        throw new ConflictError('Structure changed concurrently. Refresh and try again.');
      }

      await createAuthRepository(transaction).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'crm.site_structure_updated',
        targetType: 'site_structure',
        targetId: structureId,
        requestId,
        metadata: { siteId, status: updated.status, name: updated.name },
      });

      return updated;
    });
  }

  async deleteStructure(
    principal: AuthenticatedPrincipal,
    siteId: string,
    structureId: string,
    requestId: string,
  ) {
    return this.database.transaction(async (transaction) => {
      const site = await this.getSiteOrThrow(transaction, principal.companyId, siteId);
      await this.assertSiteLayoutWritable(transaction, principal, site);

      const [existing] = await transaction
        .select()
        .from(siteStructures)
        .where(
          and(
            eq(siteStructures.companyId, principal.companyId),
            eq(siteStructures.siteId, siteId),
            eq(siteStructures.id, structureId),
          ),
        )
        .limit(1);
      if (!existing) throw new NotFoundError('Site structure not found.');

      const refCount = await this.countStructureReferences(transaction, principal.companyId, structureId);
      if (refCount > 0) {
        throw new AppError(
          'STRUCTURE_IN_USE',
          `Structure "${existing.name}" is referenced by ${refCount} project/execution record(s). Archive or rename it instead.`,
          409,
        );
      }

      await transaction
        .delete(siteStructures)
        .where(and(eq(siteStructures.companyId, principal.companyId), eq(siteStructures.id, structureId)));

      await createAuthRepository(transaction).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'crm.site_structure_deleted',
        targetType: 'site_structure',
        targetId: structureId,
        requestId,
        metadata: { siteId, name: existing.name },
      });

      return { deleted: true, id: structureId };
    });
  }

  async cloneStructure(
    principal: AuthenticatedPrincipal,
    siteId: string,
    structureId: string,
    input: CloneStructureInput,
    requestId: string,
  ) {
    return this.database.transaction(async (transaction) => {
      const site = await this.getSiteOrThrow(transaction, principal.companyId, siteId);
      await this.assertSiteLayoutWritable(transaction, principal, site);

      const [source] = await transaction
        .select()
        .from(siteStructures)
        .where(
          and(
            eq(siteStructures.companyId, principal.companyId),
            eq(siteStructures.siteId, siteId),
            eq(siteStructures.id, structureId),
          ),
        )
        .limit(1);
      if (!source) throw new NotFoundError('Source site structure not found.');

      const sourceFloors = await transaction
        .select()
        .from(siteFloors)
        .where(
          and(
            eq(siteFloors.companyId, principal.companyId),
            eq(siteFloors.structureId, structureId),
            eq(siteFloors.status, 'active'),
          ),
        )
        .orderBy(asc(siteFloors.levelIndex), asc(siteFloors.sortOrder));

      const existingStructures = await transaction
        .select()
        .from(siteStructures)
        .where(and(eq(siteStructures.companyId, principal.companyId), eq(siteStructures.siteId, siteId)));
      const activeNames = new Set(
        existingStructures.filter((s) => s.status === 'active').map((s) => s.nameNormalized),
      );

      const cloned: Array<typeof siteStructures.$inferSelect> = [];
      let order = existingStructures.length + 1;

      for (const rawName of input.targetNames) {
        const trimmed = rawName.trim();
        const norm = normalizeName(trimmed);
        if (activeNames.has(norm)) {
          throw new ConflictError(`An active structure named "${trimmed}" already exists on this site.`);
        }
        activeNames.add(norm);

        const [created] = await transaction
          .insert(siteStructures)
          .values({
            companyId: principal.companyId,
            siteId,
            name: trimmed,
            nameNormalized: norm,
            structureType: source.structureType,
            sortOrder: order++,
            notes: source.notes,
            status: 'active',
            createdByUserId: principal.userId,
          })
          .returning();
        cloned.push(created!);

        if (sourceFloors.length > 0) {
          await transaction.insert(siteFloors).values(
            sourceFloors.map((f) => ({
              companyId: principal.companyId,
              siteId,
              structureId: created!.id,
              name: f.name,
              nameNormalized: f.nameNormalized,
              floorType: f.floorType,
              levelIndex: f.levelIndex,
              sortOrder: f.sortOrder,
              status: 'active',
              createdByUserId: principal.userId,
            })),
          );
        }
      }

      await createAuthRepository(transaction).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'crm.site_structure_cloned',
        targetType: 'site_structure',
        targetId: structureId,
        requestId,
        metadata: { siteId, targetNames: input.targetNames, clonedCount: cloned.length },
      });

      return { cloned, floorCountEach: sourceFloors.length };
    });
  }

  async createFloor(
    principal: AuthenticatedPrincipal,
    siteId: string,
    structureId: string,
    input: CreateFloorInput,
    requestId: string,
  ) {
    return this.database.transaction(async (transaction) => {
      const site = await this.getSiteOrThrow(transaction, principal.companyId, siteId);
      await this.assertSiteLayoutWritable(transaction, principal, site);

      const [structure] = await transaction
        .select()
        .from(siteStructures)
        .where(
          and(
            eq(siteStructures.companyId, principal.companyId),
            eq(siteStructures.siteId, siteId),
            eq(siteStructures.id, structureId),
          ),
        )
        .limit(1);
      if (!structure) throw new NotFoundError('Site structure not found.');

      const norm = normalizeName(input.name);
      const [dup] = await transaction
        .select({ id: siteFloors.id })
        .from(siteFloors)
        .where(
          and(
            eq(siteFloors.companyId, principal.companyId),
            eq(siteFloors.structureId, structureId),
            eq(siteFloors.nameNormalized, norm),
            eq(siteFloors.status, 'active'),
          ),
        )
        .limit(1);
      if (dup) {
        throw new ConflictError(`An active floor named "${input.name.trim()}" already exists in ${structure.name}.`);
      }

      const existingFloors = await transaction
        .select({ id: siteFloors.id })
        .from(siteFloors)
        .where(and(eq(siteFloors.companyId, principal.companyId), eq(siteFloors.structureId, structureId)));

      const [floor] = await transaction
        .insert(siteFloors)
        .values({
          companyId: principal.companyId,
          siteId,
          structureId,
          name: input.name.trim(),
          nameNormalized: norm,
          floorType: input.floorType,
          levelIndex: input.levelIndex,
          sortOrder: input.sortOrder ?? existingFloors.length + 1,
          status: 'active',
          createdByUserId: principal.userId,
        })
        .returning();

      await createAuthRepository(transaction).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'crm.site_floor_created',
        targetType: 'site_floor',
        targetId: floor!.id,
        requestId,
        metadata: { siteId, structureId, name: floor!.name, levelIndex: floor!.levelIndex },
      });

      return floor!;
    });
  }

  async updateFloor(
    principal: AuthenticatedPrincipal,
    siteId: string,
    floorId: string,
    input: UpdateFloorInput,
    requestId: string,
  ) {
    return this.database.transaction(async (transaction) => {
      const site = await this.getSiteOrThrow(transaction, principal.companyId, siteId);
      await this.assertSiteLayoutWritable(transaction, principal, site);

      const [existing] = await transaction
        .select()
        .from(siteFloors)
        .where(
          and(
            eq(siteFloors.companyId, principal.companyId),
            eq(siteFloors.siteId, siteId),
            eq(siteFloors.id, floorId),
          ),
        )
        .limit(1);
      if (!existing) throw new NotFoundError('Site floor not found.');

      const nextName = input.name ? input.name.trim() : existing.name;
      const nextNorm = normalizeName(nextName);
      const nextStatus = input.status ?? existing.status;

      if (nextStatus === 'active' && (nextNorm !== existing.nameNormalized || existing.status !== 'active')) {
        const [dup] = await transaction
          .select({ id: siteFloors.id })
          .from(siteFloors)
          .where(
            and(
              eq(siteFloors.companyId, principal.companyId),
              eq(siteFloors.structureId, existing.structureId),
              eq(siteFloors.nameNormalized, nextNorm),
              eq(siteFloors.status, 'active'),
            ),
          )
          .limit(1);
        if (dup && dup.id !== floorId) {
          throw new ConflictError(`An active floor named "${nextName}" already exists in this structure.`);
        }
      }

      const [updated] = await transaction
        .update(siteFloors)
        .set({
          name: nextName,
          nameNormalized: nextNorm,
          floorType: input.floorType ?? existing.floorType,
          levelIndex: input.levelIndex ?? existing.levelIndex,
          sortOrder: input.sortOrder ?? existing.sortOrder,
          status: nextStatus,
          rowVersion: sql`${siteFloors.rowVersion} + 1`,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(siteFloors.companyId, principal.companyId),
            eq(siteFloors.id, floorId),
            eq(siteFloors.rowVersion, input.expectedVersion),
          ),
        )
        .returning();

      if (!updated) {
        throw new ConflictError('Floor changed concurrently. Refresh and try again.');
      }

      await createAuthRepository(transaction).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'crm.site_floor_updated',
        targetType: 'site_floor',
        targetId: floorId,
        requestId,
        metadata: { siteId, structureId: existing.structureId, status: updated.status, name: updated.name },
      });

      return updated;
    });
  }

  async deleteFloor(
    principal: AuthenticatedPrincipal,
    siteId: string,
    floorId: string,
    requestId: string,
  ) {
    return this.database.transaction(async (transaction) => {
      const site = await this.getSiteOrThrow(transaction, principal.companyId, siteId);
      await this.assertSiteLayoutWritable(transaction, principal, site);

      const [existing] = await transaction
        .select()
        .from(siteFloors)
        .where(
          and(
            eq(siteFloors.companyId, principal.companyId),
            eq(siteFloors.siteId, siteId),
            eq(siteFloors.id, floorId),
          ),
        )
        .limit(1);
      if (!existing) throw new NotFoundError('Site floor not found.');

      const refCount = await this.countFloorReferences(transaction, principal.companyId, floorId);
      if (refCount > 0) {
        throw new AppError(
          'FLOOR_IN_USE',
          `Floor "${existing.name}" is referenced by ${refCount} project/execution record(s). Archive or rename it instead.`,
          409,
        );
      }

      await transaction
        .delete(siteFloors)
        .where(and(eq(siteFloors.companyId, principal.companyId), eq(siteFloors.id, floorId)));

      await createAuthRepository(transaction).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'crm.site_floor_deleted',
        targetType: 'site_floor',
        targetId: floorId,
        requestId,
        metadata: { siteId, structureId: existing.structureId, name: existing.name },
      });

      return { deleted: true, id: floorId };
    });
  }

  async verifySiteLayout(
    principal: AuthenticatedPrincipal,
    siteId: string,
    input: VerifySiteLayoutInput,
    requestId: string,
  ) {
    if (!hasPermission(principal, 'site.layout.verify')) {
      throw new ForbiddenError('Only Design Head or Admin can verify site building layouts.');
    }
    return this.database.transaction(async (transaction) => {
      await this.getSiteOrThrow(transaction, principal.companyId, siteId);
      const now = new Date();
      const [updated] = await transaction
        .update(sites)
        .set({
          layoutStatus: input.status,
          layoutVerifiedByUserId: principal.userId,
          layoutVerifiedAt: now,
          rowVersion: sql`${sites.rowVersion} + 1`,
          updatedAt: now,
        })
        .where(and(eq(sites.companyId, principal.companyId), eq(sites.id, siteId)))
        .returning();

      await createAuthRepository(transaction).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'crm.site_layout_verified',
        targetType: 'site',
        targetId: siteId,
        requestId,
        metadata: { layoutStatus: input.status },
      });

      return updated!;
    });
  }
}

export const siteLayoutService = new SiteLayoutService();
