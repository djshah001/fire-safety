import { Decimal } from 'decimal.js';
import {
  and,
  asc,
  count,
  eq,
  gt,
  inArray,
  isNull,
  ne,
  or,
  sql,
} from 'drizzle-orm';
import { z } from 'zod';
import { testReportTypeEnum } from '../quality/quality.schemas.js';
import { loadActiveHolidayDatesSet } from '../../core/date/workingDays.js';
import { AppError, ForbiddenError, NotFoundError } from '../../core/errors/appError.js';
import { db, type DatabaseExecutor } from '../../infrastructure/database/db.js';
import {
  deliveryChallanLines,
  deliveryChallans,
  documentCounters,
  projectAppliedPacks,
  projectMembers,
  projectMilestones,
  projectPaymentMilestones,
  projects,
  projectSystemPacks,
  projectSystemPackTasks,
  projectTasks,
  qualityTestReports,
  roles,
  userRoleAssignments,
  users,
} from '../../infrastructure/database/schema/index.js';
import { seedProjectSystemPacks } from '../../db/seeds/seedProjectSystemPacks.js';
import { hasPermission } from '../auth/auth.middleware.js';
import type { AuthenticatedPrincipal } from '../auth/auth.types.js';
import { recordAuditEvent } from '../platform/auditWriter.js';
import { executeWithIdempotency, hashIdempotencyPayload } from '../platform/idempotency.js';
import { getBusinessDayString } from '../platform/platform.businessDays.js';
import { projectAccessCondition } from '../projects/project.repository.js';
import {
  assertProjectWritable,
  type ProjectWriteAction,
} from '../projects/projectWriteLock.js';
import {
  computePackSchedulePreview,
  deriveMilestoneProgressWeights,
  type ExistingProjectTaskRef,
  type PackInput,
  type PackSchedulePreviewResult,
  type PackTaskInput,
} from './systemPackScheduler.js';

export const previewPacksSchema = z.object({
  packIds: z.array(z.string().uuid()).min(1).max(30),
  anchorStartDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD'),
  paceFactor: z.number().min(0.25).max(3.0).optional().default(1.0),
  includeCoreDefaults: z.boolean().optional().default(true),
});

export const applyPacksSchema = z.object({
  packIds: z.array(z.string().uuid()).min(1).max(30),
  anchorStartDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD'),
  paceFactor: z.number().min(0.25).max(3.0).optional().default(1.0),
  idempotencyKey: z.string().trim().min(8).max(160),
});

const autoHookTypeEnum = z.enum([
  'pod_delivery',
  'site_return_accepted',
  'noc_accepted',
  'handover_certified',
]);

const systemPackTaskMutationSchema = z.object({
  code: z.string().trim().min(2).max(50),
  title: z.string().trim().min(2).max(200),
  taskType: z.enum(['execution', 'procurement', 'quality_gate', 'statutory', 'closeout']),
  defaultRole: z.string().trim().max(60).optional().nullable(),
  durationDays: z.coerce.number().int().min(1).max(365),
  orderIndex: z.coerce.number().int().min(1).max(999).optional(),
  dependsOnTaskCodes: z.array(z.string().trim().min(1)).default([]),
  requiresPackCodes: z.array(z.string().trim().min(1)).default([]),
  defaultWeightage: z
    .string()
    .regex(/^\d+(\.\d{1,2})?$/, 'Weightage must have up to 2 decimal places.'),
  requiredTestTypes: z.array(testReportTypeEnum).default([]),
  autoHookType: z.preprocess(
    (val) => (typeof val === 'string' && val.trim() === '' ? null : val),
    autoHookTypeEnum.nullable().optional(),
  ),
  isExternalWait: z.boolean().default(false),
  externalWaitParty: z.preprocess(
    (val) => (typeof val === 'string' && val.trim() === '' ? null : val),
    z.string().trim().max(120).nullable().optional(),
  ),
  isActive: z.boolean().default(true),
});

const createSystemPackSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(
      /^[A-Z0-9][A-Z0-9-]{2,39}$/,
      'Pack code must be 3–40 uppercase letters, digits, or hyphens.',
    ),
  name: z.string().trim().min(2).max(150),
  description: z.string().trim().max(1000).optional().nullable(),
  isCore: z.boolean().optional().default(false),
  orderIndex: z.coerce.number().int().min(0).max(999).optional(),
  isActive: z.boolean().optional().default(true),
  tasks: z.array(systemPackTaskMutationSchema).min(1, 'At least one task is required.'),
});

const updateSystemPackSchema = z.object({
  name: z.string().trim().min(2).max(150),
  description: z.string().trim().max(1000).optional().nullable(),
  isCore: z.boolean().optional(),
  orderIndex: z.coerce.number().int().min(0).max(999).optional(),
  isActive: z.boolean().optional(),
  tasks: z.array(systemPackTaskMutationSchema).min(1, 'At least one task is required.'),
});

const listSystemPacksQuerySchema = z.object({
  search: z.string().trim().max(120).optional(),
  scope: z.enum(['all', 'global', 'custom']).optional().default('all'),
  coreOnly: z.preprocess(
    (val) => (val === 'true' ? true : val === 'false' ? false : val),
    z.boolean().optional(),
  ),
  status: z.enum(['all', 'active', 'inactive']).optional(),
  sort: z
    .enum(['orderIndex', 'code', 'name', 'scope', 'taskCount'])
    .optional()
    .default('orderIndex'),
  direction: z.enum(['asc', 'desc']).optional().default('asc'),
  page: z.coerce.number().int().min(1).optional().default(1),
  pageSize: z.coerce.number().int().min(1).max(100).optional().default(20),
});

type ParsedPackTask = z.infer<typeof systemPackTaskMutationSchema>;

type EffectivePackRow = PackInput & {
  companyId: string | null;
  clonedFromPackId: string | null;
  isActive: boolean;
};

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

function matchesDefaultRole(
  defaultRole: string | null,
  projectRole: string,
  systemRoleCodes: readonly string[],
): boolean {
  if (!defaultRole) return false;
  if (projectRole === defaultRole) return true;
  switch (defaultRole) {
    case 'site_engineer':
      return systemRoleCodes.includes('site_engineer');
    case 'design':
      return (
        systemRoleCodes.includes('design_engineer') ||
        systemRoleCodes.includes('design_head')
      );
    case 'purchase':
      return (
        systemRoleCodes.includes('purchase_executive') ||
        systemRoleCodes.includes('purchase_manager')
      );
    case 'project_manager':
      return systemRoleCodes.includes('project_manager');
    default:
      return systemRoleCodes.includes(defaultRole);
  }
}

async function allocateExecutionTaskNumber(
  companyId: string,
  executor: DatabaseExecutor,
): Promise<string> {
  const year = Number(getBusinessDayString(new Date(), 'Asia/Kolkata').slice(0, 4));
  const periodKey = `${year}`;
  const now = new Date();

  const [counter] = await executor
    .insert(documentCounters)
    .values({
      companyId,
      documentType: 'project_task',
      periodKey,
      nextValue: 2,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [
        documentCounters.companyId,
        documentCounters.documentType,
        documentCounters.periodKey,
      ],
      set: {
        nextValue: sql`${documentCounters.nextValue} + 1`,
        updatedAt: now,
      },
    })
    .returning({ allocated: sql<number>`${documentCounters.nextValue} - 1` });

  if (!counter) {
    throw new Error('Failed to allocate project_task document number.');
  }
  return `TSK-${year}-${String(counter.allocated).padStart(5, '0')}`;
}

export class SystemPacksService {
  private async ensureGlobalPacksSeeded(executor: DatabaseExecutor): Promise<void> {
    const [existingGlobal] = await executor
      .select({ value: count() })
      .from(projectSystemPacks)
      .where(isNull(projectSystemPacks.companyId));
    if (Number(existingGlobal?.value ?? 0) === 0) {
      await seedProjectSystemPacks(executor);
    }
  }

  async loadEffectiveCompanyPacks(
    companyId: string,
    executor: DatabaseExecutor = db,
    includeInactiveTasks = false,
  ): Promise<EffectivePackRow[]> {
    await this.ensureGlobalPacksSeeded(executor);

    const rows = await executor
      .select()
      .from(projectSystemPacks)
      .where(
        and(
          eq(projectSystemPacks.isActive, true),
          or(
            isNull(projectSystemPacks.companyId),
            eq(projectSystemPacks.companyId, companyId),
          ),
        ),
      )
      .orderBy(asc(projectSystemPacks.orderIndex), asc(projectSystemPacks.code));

    if (rows.length === 0) return [];

    const clonedGlobalIds = new Set(
      rows
        .filter((r) => r.companyId === companyId && r.clonedFromPackId)
        .map((r) => r.clonedFromPackId!),
    );

    // Substitute company clones over their global source pack in the picker
    const effectiveRows = rows.filter(
      (r) => !(r.companyId === null && clonedGlobalIds.has(r.id)),
    );

    return this.attachPackTasks(effectiveRows, executor, includeInactiveTasks);
  }

  private async loadDirectoryPacks(
    companyId: string,
    executor: DatabaseExecutor = db,
  ): Promise<EffectivePackRow[]> {
    await this.ensureGlobalPacksSeeded(executor);

    const rows = await executor
      .select()
      .from(projectSystemPacks)
      .where(
        or(
          isNull(projectSystemPacks.companyId),
          eq(projectSystemPacks.companyId, companyId),
        ),
      )
      .orderBy(asc(projectSystemPacks.orderIndex), asc(projectSystemPacks.code));

    return this.attachPackTasks(rows, executor, true);
  }

  private async attachPackTasks(
    packRows: Array<typeof projectSystemPacks.$inferSelect>,
    executor: DatabaseExecutor,
    includeInactiveTasks: boolean,
  ): Promise<EffectivePackRow[]> {
    if (packRows.length === 0) return [];
    const packIds = packRows.map((r) => r.id);
    const taskRows = await executor
      .select()
      .from(projectSystemPackTasks)
      .where(
        and(
          inArray(projectSystemPackTasks.packId, packIds),
          ...(includeInactiveTasks ? [] : [eq(projectSystemPackTasks.isActive, true)]),
        ),
      )
      .orderBy(asc(projectSystemPackTasks.orderIndex), asc(projectSystemPackTasks.code));

    const packMap = new Map(packRows.map((r) => [r.id, r]));
    const tasksByPack = new Map<string, PackTaskInput[]>();
    for (const tr of taskRows) {
      const parent = packMap.get(tr.packId);
      if (!parent) continue;
      const list = tasksByPack.get(tr.packId) ?? [];
      list.push({
        id: tr.id,
        packId: tr.packId,
        packCode: parent.code,
        packName: parent.name,
        code: tr.code,
        title: tr.title,
        taskType: tr.taskType,
        defaultRole: tr.defaultRole,
        durationDays: tr.durationDays,
        orderIndex: tr.orderIndex,
        dependsOnTaskCodes: tr.dependsOnTaskCodes ?? [],
        requiresPackCodes: tr.requiresPackCodes ?? [],
        defaultWeightage: tr.defaultWeightage,
        requiredTestTypes: tr.requiredTestTypes ?? [],
        autoHookType: tr.autoHookType,
        isExternalWait: tr.isExternalWait,
        externalWaitParty: tr.externalWaitParty,
        isActive: tr.isActive,
      });
      tasksByPack.set(tr.packId, list);
    }

    return packRows.map((r) => ({
      id: r.id,
      companyId: r.companyId,
      clonedFromPackId: r.clonedFromPackId,
      code: r.code,
      name: r.name,
      description: r.description,
      isCore: r.isCore,
      isActive: r.isActive,
      version: r.version,
      orderIndex: r.orderIndex,
      tasks: tasksByPack.get(r.id) ?? [],
    }));
  }

  async listSystemPacks(
    principal: AuthenticatedPrincipal,
    rawQuery?: Record<string, unknown>,
  ) {
    if (
      !hasPermission(principal, 'project.start') &&
      !hasPermission(principal, 'project.task.manage') &&
      !hasPermission(principal, 'project.template.manage')
    ) {
      throw new ForbiddenError('Missing permission to view project system packs.');
    }

    const directoryKeys = [
      'search',
      'scope',
      'coreOnly',
      'status',
      'sort',
      'direction',
      'page',
      'pageSize',
    ] as const;
    const isDirectoryRequest = Boolean(
      rawQuery &&
        directoryKeys.some(
          (k) => rawQuery[k] !== undefined && rawQuery[k] !== '',
        ),
    );

    if (!isDirectoryRequest) {
      const packs = await this.loadEffectiveCompanyPacks(principal.companyId);
      return { packs };
    }

    const q = listSystemPacksQuerySchema.parse(rawQuery ?? {});
    const allPacks = await this.loadDirectoryPacks(principal.companyId);

    const searchLower = q.search?.toLowerCase();
    const filtered = allPacks.filter((p) => {
      if (q.scope === 'global' && p.companyId !== null) return false;
      if (q.scope === 'custom' && p.companyId !== principal.companyId) return false;
      if (q.coreOnly === true && !p.isCore) return false;
      if (q.coreOnly === false && p.isCore) return false;
      if (q.status === 'active' && !p.isActive) return false;
      if (q.status === 'inactive' && p.isActive) return false;
      if (searchLower) {
        const haystack = `${p.code} ${p.name} ${p.description ?? ''}`.toLowerCase();
        if (!haystack.includes(searchLower)) return false;
      }
      return true;
    });

    const dirMultiplier = q.direction === 'desc' ? -1 : 1;
    const sorted = [...filtered].sort((a, b) => {
      let cmp = 0;
      switch (q.sort) {
        case 'code':
          cmp = a.code.localeCompare(b.code);
          break;
        case 'name':
          cmp = a.name.localeCompare(b.name);
          break;
        case 'scope': {
          const sa = a.companyId === null ? 0 : 1;
          const sb = b.companyId === null ? 0 : 1;
          cmp = sa - sb || a.orderIndex - b.orderIndex;
          break;
        }
        case 'taskCount': {
          const ca = a.tasks.filter((t) => t.isActive !== false).length;
          const cb = b.tasks.filter((t) => t.isActive !== false).length;
          cmp = ca - cb;
          break;
        }
        case 'orderIndex':
        default:
          cmp = a.orderIndex - b.orderIndex;
          break;
      }
      if (cmp === 0) cmp = a.code.localeCompare(b.code);
      return cmp * dirMultiplier;
    });

    const total = sorted.length;
    const offset = (q.page - 1) * q.pageSize;
    const items = sorted.slice(offset, offset + q.pageSize);

    return {
      items,
      total,
      page: q.page,
      pageSize: q.pageSize,
      packs: items,
    };
  }

  private resolveSelectedPacks(
    effectivePacks: readonly EffectivePackRow[],
    requestedPackIds: readonly string[],
    includeCoreDefaults: boolean,
  ): EffectivePackRow[] {
    const byId = new Map(effectivePacks.map((p) => [p.id, p]));
    const selectedMap = new Map<string, EffectivePackRow>();

    for (const pid of requestedPackIds) {
      const found = byId.get(pid);
      if (!found) {
        throw new NotFoundError(`System pack "${pid}" not found or inactive for this company.`);
      }
      selectedMap.set(found.id, found);
    }

    if (includeCoreDefaults) {
      for (const pack of effectivePacks) {
        if (pack.isCore) {
          selectedMap.set(pack.id, pack);
        }
      }
    }

    return Array.from(selectedMap.values()).sort((a, b) => a.orderIndex - b.orderIndex);
  }

  private async assertProjectReadableAndLockable(
    principal: AuthenticatedPrincipal,
    projectId: string,
    executor: DatabaseExecutor = db,
    writeAction?: ProjectWriteAction,
  ) {
    const [row] = await executor
      .select({ id: projects.id, status: projects.status, billingMode: projects.billingMode })
      .from(projects)
      .where(
        and(
          eq(projects.companyId, principal.companyId),
          eq(projects.id, projectId),
          projectAccessCondition(principal.companyId, principal.userId),
        ),
      )
      .limit(1);

    if (!row) {
      throw new NotFoundError('Project not found or outside your access scope.');
    }
    if (writeAction) {
      assertProjectWritable(row.status, writeAction);
    }
    return row;
  }

  private async loadExistingProjectPackContext(
    companyId: string,
    projectId: string,
    executor: DatabaseExecutor,
  ) {
    const [appliedRows, milestoneRows, taskRows, templateTasks] = await Promise.all([
      executor
        .select({
          id: projectAppliedPacks.id,
          packId: projectAppliedPacks.packId,
          code: projectSystemPacks.code,
          isCore: projectSystemPacks.isCore,
        })
        .from(projectAppliedPacks)
        .innerJoin(projectSystemPacks, eq(projectSystemPacks.id, projectAppliedPacks.packId))
        .where(
          and(
            eq(projectAppliedPacks.companyId, companyId),
            eq(projectAppliedPacks.projectId, projectId),
          ),
        ),
      executor
        .select()
        .from(projectMilestones)
        .where(
          and(
            eq(projectMilestones.companyId, companyId),
            eq(projectMilestones.projectId, projectId),
            ne(projectMilestones.status, 'cancelled'),
          ),
        ),
      executor
        .select()
        .from(projectTasks)
        .where(
          and(
            eq(projectTasks.companyId, companyId),
            eq(projectTasks.projectId, projectId),
            ne(projectTasks.status, 'cancelled'),
          ),
        ),
      executor
        .select({
          id: projectSystemPackTasks.id,
          code: projectSystemPackTasks.code,
          durationDays: projectSystemPackTasks.durationDays,
          dependsOnTaskCodes: projectSystemPackTasks.dependsOnTaskCodes,
        })
        .from(projectSystemPackTasks),
    ]);

    const tplById = new Map(templateTasks.map((t) => [t.id, t]));
    const existingTasks: ExistingProjectTaskRef[] = taskRows.map((t) => {
      const tpl = t.sourcePackTaskId ? tplById.get(t.sourcePackTaskId) : undefined;
      return {
        id: t.id,
        milestoneId: t.milestoneId,
        sourcePackId: t.sourcePackId,
        sourcePackTaskId: t.sourcePackTaskId,
        packTaskCode: tpl?.code ?? null,
        dependsOnPackTaskCodes: tpl?.dependsOnTaskCodes ?? [],
        dependsOnTaskId: t.dependsOnTaskId,
        plannedStartDate: t.plannedStartDate,
        plannedEndDate: t.plannedEndDate,
        status: t.status,
        durationDaysHint: tpl?.durationDays,
      };
    });

    const existingPackDurations: Array<{ packId: string; totalDurationDays: number }> = [];
    for (const appRow of appliedRows) {
      const packTasks = existingTasks.filter((t) => t.sourcePackId === appRow.packId);
      const totalDurationDays = Math.max(
        1,
        packTasks.reduce((sum, t) => sum + (t.durationDaysHint ?? 2), 0),
      );
      existingPackDurations.push({ packId: appRow.packId, totalDurationDays });
    }

    return {
      appliedRows,
      alreadyAppliedPackIds: new Set(appliedRows.map((a) => a.packId)),
      alreadyAppliedPackCodes: appliedRows.map((a) => a.code),
      milestoneRows,
      existingTasks,
      existingPackDurations,
    };
  }

  /**
   * Pre-creation preview for Start Project sheet before project record exists.
   */
  async previewForDesignJob(
    companyId: string,
    payload: unknown,
    executor: DatabaseExecutor = db,
  ): Promise<PackSchedulePreviewResult> {
    const parsed = previewPacksSchema.parse(payload);
    const effectivePacks = await this.loadEffectiveCompanyPacks(companyId, executor);
    const selectedPacks = this.resolveSelectedPacks(
      effectivePacks,
      parsed.packIds,
      parsed.includeCoreDefaults,
    );
    const holidays = await loadActiveHolidayDatesSet(executor, companyId);
    const todayIst = getBusinessDayString(new Date(), 'Asia/Kolkata');

    return computePackSchedulePreview({
      selectedPacks,
      anchorStartDate: parsed.anchorStartDate,
      paceFactor: parsed.paceFactor,
      holidays,
      todayIst,
    });
  }

  /**
   * Preview adding unapplied packs to an existing project (`POST /execution/projects/:projectId/packs/preview`).
   */
  async previewForProject(
    principal: AuthenticatedPrincipal,
    projectId: string,
    payload: unknown,
  ): Promise<PackSchedulePreviewResult> {
    if (!hasPermission(principal, 'project.task.manage')) {
      throw new ForbiddenError('Missing permission project.task.manage.');
    }
    await this.assertProjectReadableAndLockable(principal, projectId);
    const parsed = previewPacksSchema.parse(payload);

    const [effectivePacks, ctx, holidays] = await Promise.all([
      this.loadEffectiveCompanyPacks(principal.companyId),
      this.loadExistingProjectPackContext(principal.companyId, projectId, db),
      loadActiveHolidayDatesSet(db, principal.companyId),
    ]);

    const resolved = this.resolveSelectedPacks(effectivePacks, parsed.packIds, false).filter(
      (p) => !ctx.alreadyAppliedPackIds.has(p.id),
    );
    if (resolved.length === 0) {
      throw new AppError(
        'PACK_ALREADY_APPLIED',
        'All selected system packs are already applied to this project.',
        409,
      );
    }

    const todayIst = getBusinessDayString(new Date(), 'Asia/Kolkata');
    return computePackSchedulePreview({
      selectedPacks: resolved,
      alreadyAppliedPackCodes: ctx.alreadyAppliedPackCodes,
      existingPackDurations: ctx.existingPackDurations,
      existingTasks: ctx.existingTasks,
      anchorStartDate: parsed.anchorStartDate,
      paceFactor: parsed.paceFactor,
      holidays,
      todayIst,
    });
  }

  /**
   * Applies packs atomically inside an open transaction (`tx`).
   * Used both by `POST /execution/projects/:projectId/packs/apply` and `startProjectFromDesign`.
   */
  async applyPacksInsideTx(
    tx: Tx,
    params: {
      companyId: string;
      projectId: string;
      actorUserId: string;
      packIds: readonly string[];
      anchorStartDate: string;
      paceFactor: number;
      includeCoreDefaults: boolean;
      requestId: string;
    },
  ) {
    const [effectivePacks, ctx, holidays] = await Promise.all([
      this.loadEffectiveCompanyPacks(params.companyId, tx),
      this.loadExistingProjectPackContext(params.companyId, params.projectId, tx),
      loadActiveHolidayDatesSet(tx, params.companyId),
    ]);

    const requestedPacks = this.resolveSelectedPacks(
      effectivePacks,
      params.packIds,
      params.includeCoreDefaults,
    );

    const alreadyAppliedInRequest = requestedPacks.filter((p) =>
      ctx.alreadyAppliedPackIds.has(p.id),
    );
    if (alreadyAppliedInRequest.length > 0 && !params.includeCoreDefaults) {
      throw new AppError(
        'PACK_ALREADY_APPLIED',
        `System pack "${alreadyAppliedInRequest[0]!.name}" is already applied to this project.`,
        409,
      );
    }

    const packsToApply = requestedPacks.filter(
      (p) => !ctx.alreadyAppliedPackIds.has(p.id),
    );
    if (packsToApply.length === 0) {
      throw new AppError(
        'PACK_ALREADY_APPLIED',
        'No unapplied system packs remain to apply.',
        409,
      );
    }

    const todayIst = getBusinessDayString(new Date(), 'Asia/Kolkata');
    const preview = computePackSchedulePreview({
      selectedPacks: packsToApply,
      alreadyAppliedPackCodes: ctx.alreadyAppliedPackCodes,
      existingPackDurations: ctx.existingPackDurations,
      existingTasks: ctx.existingTasks,
      anchorStartDate: params.anchorStartDate,
      paceFactor: params.paceFactor,
      holidays,
      todayIst,
    });

    // Load active project members + their company roles + open task counts for Role Auto-Assignment
    const [memberRows, roleRows, openTaskCounts] = await Promise.all([
      tx
        .select({
          userId: projectMembers.userId,
          projectRole: projectMembers.role,
          userStatus: users.status,
        })
        .from(projectMembers)
        .innerJoin(users, eq(users.id, projectMembers.userId))
        .where(
          and(
            eq(projectMembers.companyId, params.companyId),
            eq(projectMembers.projectId, params.projectId),
          ),
        ),
      tx
        .select({
          userId: userRoleAssignments.userId,
          roleCode: roles.code,
        })
        .from(userRoleAssignments)
        .innerJoin(roles, eq(roles.id, userRoleAssignments.roleId))
        .where(eq(userRoleAssignments.companyId, params.companyId)),
      tx
        .select({
          assignedUserId: projectTasks.assignedUserId,
          total: count(),
        })
        .from(projectTasks)
        .where(
          and(
            eq(projectTasks.companyId, params.companyId),
            eq(projectTasks.projectId, params.projectId),
            ne(projectTasks.status, 'completed'),
            ne(projectTasks.status, 'cancelled'),
          ),
        )
        .groupBy(projectTasks.assignedUserId),
    ]);

    const rolesByUser = new Map<string, string[]>();
    for (const r of roleRows) {
      const list = rolesByUser.get(r.userId) ?? [];
      list.push(r.roleCode);
      rolesByUser.set(r.userId, list);
    }

    const activeMembers = memberRows.filter(
      (m) => m.userStatus === 'active',
    );
    const pmFallbackUserId =
      activeMembers.find((m) => m.projectRole === 'project_manager')?.userId ?? null;

    const loadMap = new Map<string, number>();
    for (const m of activeMembers) loadMap.set(m.userId, 0);
    for (const c of openTaskCounts) {
      if (c.assignedUserId) {
        loadMap.set(c.assignedUserId, Number(c.total));
      }
    }

    const pickAssigneeForRole = (defaultRole: string | null): string | null => {
      if (activeMembers.length === 0) return null;
      const candidates = activeMembers.filter((m) =>
        matchesDefaultRole(defaultRole, m.projectRole, rolesByUser.get(m.userId) ?? []),
      );
      if (candidates.length === 0) return pmFallbackUserId;
      candidates.sort((a, b) => {
        const la = loadMap.get(a.userId) ?? 0;
        const lb = loadMap.get(b.userId) ?? 0;
        if (la !== lb) return la - lb;
        return a.userId.localeCompare(b.userId);
      });
      const chosen = candidates[0]!.userId;
      loadMap.set(chosen, (loadMap.get(chosen) ?? 0) + 1);
      return chosen;
    };

    // Determine next safe milestone number & order index avoiding gaps/collisions
    const allExistingMilestones = await tx
      .select({
        id: projectMilestones.id,
        sourcePackId: projectMilestones.sourcePackId,
        milestoneNumber: projectMilestones.milestoneNumber,
        orderIndex: projectMilestones.orderIndex,
      })
      .from(projectMilestones)
      .where(
        and(
          eq(projectMilestones.companyId, params.companyId),
          eq(projectMilestones.projectId, params.projectId),
        ),
      );

    let nextOrderIndex = allExistingMilestones.reduce(
      (max, m) => Math.max(max, m.orderIndex ?? 0),
      0,
    );
    let nextMsNumberSeq = allExistingMilestones.reduce((max, m) => {
      const match = /^MS-(\d+)$/.exec(m.milestoneNumber);
      return match ? Math.max(max, Number(match[1])) : max;
    }, 0);

    const now = new Date();
    const milestoneIdByPackId = new Map<string, string>();
    const createdMilestones: Array<typeof projectMilestones.$inferSelect> = [];

    // Update progress_weight on existing pack milestones before inserting new ones
    for (const ms of preview.milestones) {
      nextOrderIndex += 1;
      nextMsNumberSeq += 1;
      const milestoneNumber = `MS-${String(nextMsNumberSeq).padStart(2, '0')}`;

      const [insertedMs] = await tx
        .insert(projectMilestones)
        .values({
          companyId: params.companyId,
          projectId: params.projectId,
          sourcePackId: ms.packId,
          milestoneNumber,
          name: ms.packName,
          description: `System Pack (${ms.packCode}) execution scope`,
          targetDate: ms.targetDate,
          status: 'pending',
          progressWeight: ms.progressWeight,
          billingPercentage: '0.00',
          billingStatus: 'not_applicable',
          orderIndex: nextOrderIndex,
          createdAt: now,
          updatedAt: now,
        })
        .returning();

      milestoneIdByPackId.set(ms.packId, insertedMs!.id);
      createdMilestones.push(insertedMs!);

      await tx.insert(projectAppliedPacks).values({
        companyId: params.companyId,
        projectId: params.projectId,
        packId: ms.packId,
        packVersion: ms.packVersion,
        appliedBy: params.actorUserId,
        appliedAt: now,
      });
    }

    // Also update progressWeight on any previously applied pack milestones to keep project weights summing to 100.00%
    if (ctx.existingPackDurations.length > 0) {
      const combinedWeights = deriveMilestoneProgressWeights([
        ...ctx.existingPackDurations,
        ...preview.milestones.map((m) => ({
          packId: m.packId,
          totalDurationDays: Math.max(1, m.totalDurationDays),
        })),
      ]);
      for (const existingApp of ctx.appliedRows) {
        const nextW = combinedWeights.get(existingApp.packId);
        if (nextW) {
          await tx
            .update(projectMilestones)
            .set({ progressWeight: nextW, updatedAt: now })
            .where(
              and(
                eq(projectMilestones.companyId, params.companyId),
                eq(projectMilestones.projectId, params.projectId),
                eq(projectMilestones.sourcePackId, existingApp.packId),
                ne(projectMilestones.status, 'cancelled'),
              ),
            );
        }
      }
    }

    // Insert tasks in topological order so internal predecessors map immediately to newly created UUIDs
    const createdTaskIdByCode = new Map<string, string>();
    const createdTasks: Array<typeof projectTasks.$inferSelect> = [];

    for (const st of preview.tasks) {
      const taskNumber = await allocateExecutionTaskNumber(params.companyId, tx);
      const dependsOnTaskId = st.existingPredecessorTaskId
        ? st.existingPredecessorTaskId
        : st.primaryPredecessorCode
          ? (createdTaskIdByCode.get(st.primaryPredecessorCode) ?? null)
          : null;
      const assignedUserId = pickAssigneeForRole(st.defaultRole);

      const [insertedTask] = await tx
        .insert(projectTasks)
        .values({
          companyId: params.companyId,
          projectId: params.projectId,
          milestoneId: milestoneIdByPackId.get(st.sourcePackId) ?? null,
          dependsOnTaskId,
          sourcePackId: st.sourcePackId,
          sourcePackTaskId: st.sourcePackTaskId,
          taskNumber,
          title: st.title,
          description: `${st.code} (${st.sourcePackCode})`,
          taskType: st.taskType,
          progressSource: st.progressSource,
          requiredTestTypes: st.requiredTestTypes,
          autoHookType: st.autoHookType,
          isExternalWait: st.isExternalWait,
          externalWaitParty: st.externalWaitParty,
          assignedUserId,
          plannedStartDate: st.plannedStartDate,
          plannedEndDate: st.plannedEndDate,
          status: 'not_started',
          progressPercentage: 0,
          weightage: st.weightage,
          createdAt: now,
          updatedAt: now,
        })
        .returning();

      createdTaskIdByCode.set(st.code, insertedTask!.id);
      createdTasks.push(insertedTask!);
    }

    // Apply Late Pack Link-Up updates to non-completed existing tasks & sync their milestones
    const impactedMilestoneIds = new Set<string>();
    for (const lu of preview.lateLinkUps) {
      const predId = lu.newPredecessorCode
        ? (createdTaskIdByCode.get(lu.newPredecessorCode) ?? undefined)
        : undefined;
      const [updated] = await tx
        .update(projectTasks)
        .set({
          ...(predId ? { dependsOnTaskId: predId } : {}),
          ...(lu.needsDateUpdate
            ? {
                plannedStartDate: lu.nextPlannedStartDate,
                plannedEndDate: lu.nextPlannedEndDate,
              }
            : {}),
          updatedAt: now,
          rowVersion: sql`${projectTasks.rowVersion} + 1`,
        })
        .where(eq(projectTasks.id, lu.existingTaskId))
        .returning({ milestoneId: projectTasks.milestoneId });
      if (updated?.milestoneId) {
        impactedMilestoneIds.add(updated.milestoneId);
      }
    }

    // Extend target date of any existing milestone whose tasks were pushed later
    for (const msId of impactedMilestoneIds) {
      const msTasks = await tx
        .select({ plannedEndDate: projectTasks.plannedEndDate })
        .from(projectTasks)
        .where(
          and(
            eq(projectTasks.companyId, params.companyId),
            eq(projectTasks.milestoneId, msId),
            ne(projectTasks.status, 'cancelled'),
          ),
        );
      const maxEnd = msTasks.reduce(
        (m, t) => (t.plannedEndDate > m ? t.plannedEndDate : m),
        '',
      );
      if (maxEnd) {
        await tx
          .update(projectMilestones)
          .set({
            targetDate: sql`GREATEST(${projectMilestones.targetDate}, ${maxEnd}::date)`,
            updatedAt: now,
            rowVersion: sql`${projectMilestones.rowVersion} + 1`,
          })
          .where(eq(projectMilestones.id, msId));
      }
    }

    // Extend project targetCompletionDate cleanly if newly generated milestones go beyond it
    const maxMilestoneDate = preview.milestones.reduce(
      (m, ms) => (ms.targetDate > m ? ms.targetDate : m),
      '',
    );
    const maxUpdatedTaskDate = preview.lateLinkUps.reduce(
      (m, u) => (u.nextPlannedEndDate > m ? u.nextPlannedEndDate : m),
      maxMilestoneDate,
    );
    if (maxUpdatedTaskDate) {
      await tx
        .update(projects)
        .set({
          targetCompletionDate: sql`GREATEST(${projects.targetCompletionDate}, ${maxUpdatedTaskDate}::date)`,
          updatedAt: now,
        })
        .where(
          and(
            eq(projects.companyId, params.companyId),
            eq(projects.id, params.projectId),
          ),
        );
    }

    await recordAuditEvent(tx, {
      companyId: params.companyId,
      actorUserId: params.actorUserId,
      action: 'project.packs_applied',
      targetType: 'project',
      targetId: params.projectId,
      requestId: params.requestId,
      metadata: {
        appliedPackCodes: packsToApply.map((p) => p.code),
        milestoneCount: createdMilestones.length,
        taskCount: createdTasks.length,
        lateLinkUpCount: preview.lateLinkUps.length,
      },
    });

    return {
      appliedPacks: packsToApply.map((p) => ({ id: p.id, code: p.code, name: p.name })),
      milestones: createdMilestones,
      tasks: createdTasks,
      lateLinkUps: preview.lateLinkUps,
      prunedDependencies: preview.prunedDependencies,
      skippedTasks: preview.skippedTasks,
      milestoneIdByPackId: Object.fromEntries(milestoneIdByPackId.entries()),
    };
  }

  /**
   * `POST /api/v1/execution/projects/:projectId/packs/apply`
   * Idempotency check runs BEFORE `PACK_ALREADY_APPLIED` inside one `db.transaction(tx)`.
   */
  async applyPacksToProject(
    principal: AuthenticatedPrincipal,
    projectId: string,
    payload: unknown,
    requestId: string,
  ) {
    if (!hasPermission(principal, 'project.task.manage')) {
      throw new ForbiddenError('Missing permission project.task.manage.');
    }
    const parsed = applyPacksSchema.parse(payload);
    await this.assertProjectReadableAndLockable(
      principal,
      projectId,
      db,
      'milestone_create',
    );

    const payloadHash = hashIdempotencyPayload({
      projectId,
      packIds: [...parsed.packIds].sort(),
      anchorStartDate: parsed.anchorStartDate,
      paceFactor: parsed.paceFactor,
    });

    const idemResult = await db.transaction(async (tx) => {
      // Lock project row first to serialize concurrent pack applies safely
      const lockedProj = await this.assertProjectReadableAndLockable(
        principal,
        projectId,
        tx,
        'milestone_create',
      );
      void lockedProj;

      return executeWithIdempotency({
        tx,
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'execution.packs.apply',
        idempotencyKey: parsed.idempotencyKey,
        payloadHash,
        statusCode: 200,
        run: async () => {
          const applied = await this.applyPacksInsideTx(tx, {
            companyId: principal.companyId,
            projectId,
            actorUserId: principal.userId,
            packIds: parsed.packIds,
            anchorStartDate: parsed.anchorStartDate,
            paceFactor: parsed.paceFactor,
            includeCoreDefaults: false,
            requestId,
          });
          return applied as unknown as Record<string, unknown>;
        },
      });
    });

    return {
      replayed: idemResult.replayed,
      ...idemResult.body,
    };
  }

  /**
   * `DELETE /api/v1/execution/projects/:projectId/packs/:packId`
   * Safely removes an unused non-core system pack, unlinks dependencies & uninvoiced schedule rows,
   * recomputes milestone weights across remaining packs to 100.00%, and writes `project.pack_removed`.
   */
  async removePackFromProject(
    principal: AuthenticatedPrincipal,
    projectId: string,
    packId: string,
    requestId: string,
  ) {
    if (!hasPermission(principal, 'project.task.manage')) {
      throw new ForbiddenError('Missing permission project.task.manage.');
    }
    await this.assertProjectReadableAndLockable(
      principal,
      projectId,
      db,
      'milestone_update',
    );

    return db.transaction(async (tx) => {
      await this.assertProjectReadableAndLockable(
        principal,
        projectId,
        tx,
        'milestone_update',
      );

      const [appliedRow] = await tx
        .select({
          appliedId: projectAppliedPacks.id,
          packId: projectSystemPacks.id,
          packCode: projectSystemPacks.code,
          packName: projectSystemPacks.name,
          isCore: projectSystemPacks.isCore,
        })
        .from(projectAppliedPacks)
        .innerJoin(projectSystemPacks, eq(projectSystemPacks.id, projectAppliedPacks.packId))
        .where(
          and(
            eq(projectAppliedPacks.companyId, principal.companyId),
            eq(projectAppliedPacks.projectId, projectId),
            eq(projectAppliedPacks.packId, packId),
          ),
        )
        .limit(1);

      if (!appliedRow) {
        throw new NotFoundError('Applied system pack not found on this project.');
      }

      if (appliedRow.isCore) {
        throw new AppError(
          'CORE_PACK_CANNOT_BE_REMOVED',
          `Core system pack "${appliedRow.packName}" cannot be removed from a project.`,
          422,
        );
      }

      const [packMilestoneRows, packTaskRows] = await Promise.all([
        tx
          .select()
          .from(projectMilestones)
          .where(
            and(
              eq(projectMilestones.companyId, principal.companyId),
              eq(projectMilestones.projectId, projectId),
              eq(projectMilestones.sourcePackId, packId),
            ),
          ),
        tx
          .select()
          .from(projectTasks)
          .where(
            and(
              eq(projectTasks.companyId, principal.companyId),
              eq(projectTasks.projectId, projectId),
              eq(projectTasks.sourcePackId, packId),
            ),
          ),
      ]);

      const packTaskIds = packTaskRows.map((t) => t.id);
      const packMilestoneIds = packMilestoneRows.map((m) => m.id);

      // Guard 1: Any task progress > 0 or completed
      if (packTaskRows.some((t) => t.progressPercentage > 0 || t.status === 'completed')) {
        throw new AppError(
          'PACK_HAS_ACTIVE_WORK',
          'Cannot remove pack because one or more tasks already have logged progress or are completed.',
          409,
        );
      }

      // Guard 2: Any submitted or approved DPR referencing tasks in this pack
      if (packTaskIds.length > 0) {
        const [linkedRevDpr] = await tx.execute(sql`
          select dpr.id
          from daily_report_task_progress drtp
          join daily_report_revisions drr on drr.id = drtp.daily_report_revision_id
          join daily_progress_reports dpr on dpr.id = drr.daily_report_id
          where drtp.company_id = ${principal.companyId}
            and dpr.project_id = ${projectId}
            and drtp.task_id in (${sql.join(packTaskIds.map((id) => sql`${id}`), sql`, `)})
            and dpr.status in ('submitted', 'approved')
          limit 1
        `).then((res) => res.rows);
        if (linkedRevDpr) {
          throw new AppError(
            'PACK_HAS_ACTIVE_WORK',
            'Cannot remove pack because submitted or approved Daily Progress Reports reference its tasks.',
            409,
          );
        }
      }

      // Guard 3: Any verified test reports or verified POD delivery challans referencing this pack
      const [verifiedTest] = await tx
        .select({ id: qualityTestReports.id })
        .from(qualityTestReports)
        .where(
          and(
            eq(qualityTestReports.companyId, principal.companyId),
            eq(qualityTestReports.projectId, projectId),
            eq(qualityTestReports.status, 'verified'),
            or(
              eq(qualityTestReports.systemPackCode, appliedRow.packCode),
              ...(packTaskIds.length > 0
                ? [inArray(qualityTestReports.linkedTaskId, packTaskIds)]
                : []),
            ),
          ),
        )
        .limit(1);
      if (verifiedTest) {
        throw new AppError(
          'PACK_HAS_ACTIVE_WORK',
          'Cannot remove pack because verified quality test reports reference it.',
          409,
        );
      }

      const [verifiedPodLine] = await tx
        .select({ id: deliveryChallanLines.id })
        .from(deliveryChallanLines)
        .innerJoin(deliveryChallans, eq(deliveryChallans.id, deliveryChallanLines.dcId))
        .where(
          and(
            eq(deliveryChallanLines.companyId, principal.companyId),
            eq(deliveryChallans.projectId, projectId),
            eq(deliveryChallanLines.systemPackCode, appliedRow.packCode),
            gt(deliveryChallanLines.verifiedReceivedQty, '0'),
          ),
        )
        .limit(1);
      if (verifiedPodLine) {
        throw new AppError(
          'PACK_HAS_ACTIVE_WORK',
          'Cannot remove pack because verified POD material deliveries are linked to it.',
          409,
        );
      }

      // Guard 4: Any invoiced/credited payment schedule rows or legacy invoiced milestone pointing to this milestone
      if (packMilestoneIds.length > 0) {
        if (packMilestoneRows.some((m) => m.billingStatus === 'invoiced')) {
          throw new AppError(
            'PACK_HAS_ACTIVE_WORK',
            'Cannot remove pack because its milestone has been invoiced.',
            409,
          );
        }

        const [invoicedScheduleRow] = await tx
          .select({ id: projectPaymentMilestones.id })
          .from(projectPaymentMilestones)
          .where(
            and(
              eq(projectPaymentMilestones.companyId, principal.companyId),
              eq(projectPaymentMilestones.projectId, projectId),
              inArray(projectPaymentMilestones.linkedMilestoneId, packMilestoneIds),
              inArray(projectPaymentMilestones.billingStatus, ['invoiced', 'credited']),
            ),
          )
          .limit(1);
        if (invoicedScheduleRow) {
          throw new AppError(
            'PACK_HAS_ACTIVE_WORK',
            'Cannot remove pack because an invoiced payment schedule row is linked to its milestone.',
            409,
          );
        }

        // Clear/flag any uninvoiced payment schedule rows pointing to the removed milestone
        await tx
          .update(projectPaymentMilestones)
          .set({
            linkedMilestoneId: null,
            needsTriggerRelink: true,
            billingStatus: 'pending',
            updatedAt: new Date(),
            rowVersion: sql`${projectPaymentMilestones.rowVersion} + 1`,
          })
          .where(
            and(
              eq(projectPaymentMilestones.companyId, principal.companyId),
              eq(projectPaymentMilestones.projectId, projectId),
              inArray(projectPaymentMilestones.linkedMilestoneId, packMilestoneIds),
            ),
          );
      }

      // Prune incoming dependencies on surviving tasks & non-verified test report task references
      if (packTaskIds.length > 0) {
        await tx
          .update(projectTasks)
          .set({ dependsOnTaskId: null, updatedAt: new Date() })
          .where(
            and(
              eq(projectTasks.companyId, principal.companyId),
              eq(projectTasks.projectId, projectId),
              inArray(projectTasks.dependsOnTaskId, packTaskIds),
            ),
          );

        await tx
          .update(qualityTestReports)
          .set({ linkedTaskId: null, updatedAt: new Date() })
          .where(
            and(
              eq(qualityTestReports.companyId, principal.companyId),
              eq(qualityTestReports.projectId, projectId),
              inArray(qualityTestReports.linkedTaskId, packTaskIds),
            ),
          );

        await tx
          .delete(projectTasks)
          .where(
            and(
              eq(projectTasks.companyId, principal.companyId),
              eq(projectTasks.projectId, projectId),
              inArray(projectTasks.id, packTaskIds),
            ),
          );
      }

      if (packMilestoneIds.length > 0) {
        await tx
          .delete(projectMilestones)
          .where(
            and(
              eq(projectMilestones.companyId, principal.companyId),
              eq(projectMilestones.projectId, projectId),
              inArray(projectMilestones.id, packMilestoneIds),
            ),
          );
      }

      await tx
        .delete(projectAppliedPacks)
        .where(eq(projectAppliedPacks.id, appliedRow.appliedId));

      // Recompute remaining pack milestone progress weights to sum to 100.00%
      const remainingCtx = await this.loadExistingProjectPackContext(
        principal.companyId,
        projectId,
        tx,
      );
      if (remainingCtx.existingPackDurations.length > 0) {
        const nextWeights = deriveMilestoneProgressWeights(remainingCtx.existingPackDurations);
        for (const entry of remainingCtx.existingPackDurations) {
          const w = nextWeights.get(entry.packId) ?? '0.00';
          await tx
            .update(projectMilestones)
            .set({ progressWeight: w, updatedAt: new Date() })
            .where(
              and(
                eq(projectMilestones.companyId, principal.companyId),
                eq(projectMilestones.projectId, projectId),
                eq(projectMilestones.sourcePackId, entry.packId),
                ne(projectMilestones.status, 'cancelled'),
              ),
            );
        }
      }

      await recordAuditEvent(tx, {
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'project.pack_removed',
        targetType: 'project',
        targetId: projectId,
        requestId,
        metadata: {
          removedPackId: packId,
          removedPackCode: appliedRow.packCode,
          removedPackName: appliedRow.packName,
          removedTaskCount: packTaskIds.length,
        },
      });

      return {
        removedPackId: packId,
        removedPackCode: appliedRow.packCode,
        removedTaskCount: packTaskIds.length,
      };
    });
  }

  /**
   * Clone a global (or existing company) system pack into a company-scoped customizable pack.
   */
  async cloneSystemPack(
    principal: AuthenticatedPrincipal,
    packId: string,
    payload: unknown = {},
    requestId = 'pack-clone',
  ) {
    if (!hasPermission(principal, 'project.template.manage')) {
      throw new ForbiddenError('Missing permission project.template.manage.');
    }

    const parsed = z
      .object({
        name: z.string().trim().min(2).max(150).optional(),
        code: z.string().trim().min(2).max(50).optional(),
        description: z.string().trim().max(1000).optional().nullable(),
      })
      .parse(payload ?? {});

    const [source] = await db
      .select()
      .from(projectSystemPacks)
      .where(
        and(
          eq(projectSystemPacks.id, packId),
          or(
            isNull(projectSystemPacks.companyId),
            eq(projectSystemPacks.companyId, principal.companyId),
          ),
        ),
      )
      .limit(1);
    if (!source) throw new NotFoundError('System pack not found.');

    const sourceTasks = await db
      .select()
      .from(projectSystemPackTasks)
      .where(eq(projectSystemPackTasks.packId, source.id))
      .orderBy(asc(projectSystemPackTasks.orderIndex), asc(projectSystemPackTasks.code));

    return db.transaction(async (tx) => {
      const existingCloneSameCode = await tx
        .select({ id: projectSystemPacks.id, code: projectSystemPacks.code })
        .from(projectSystemPacks)
        .where(eq(projectSystemPacks.companyId, principal.companyId));

      const takenCodes = new Set(existingCloneSameCode.map((c) => c.code));
      let nextCode = parsed.code ?? source.code;
      if (takenCodes.has(nextCode)) {
        nextCode = `${source.code}-CUSTOM`.slice(0, 50);
        let idx = 2;
        while (takenCodes.has(nextCode)) {
          nextCode = `${source.code}-${idx}`.slice(0, 50);
          idx++;
        }
      }

      const [cloned] = await tx
        .insert(projectSystemPacks)
        .values({
          companyId: principal.companyId,
          clonedFromPackId: source.companyId === null ? source.id : source.clonedFromPackId,
          code: nextCode,
          name: parsed.name ?? `${source.name} (Custom)`.slice(0, 150),
          description: parsed.description !== undefined ? parsed.description : source.description,
          isCore: source.isCore,
          isActive: true,
          version: 1,
          orderIndex: source.orderIndex,
        })
        .returning();

      if (sourceTasks.length > 0) {
        await tx.insert(projectSystemPackTasks).values(
          sourceTasks.map((t) => ({
            packId: cloned!.id,
            code: t.code,
            title: t.title,
            taskType: t.taskType,
            defaultRole: t.defaultRole,
            durationDays: t.durationDays,
            orderIndex: t.orderIndex,
            dependsOnTaskCodes: t.dependsOnTaskCodes ?? [],
            requiresPackCodes: t.requiresPackCodes ?? [],
            defaultWeightage: t.defaultWeightage,
            requiredTestTypes: t.requiredTestTypes ?? [],
            autoHookType: t.autoHookType,
            isExternalWait: t.isExternalWait,
            externalWaitParty: t.externalWaitParty,
            isActive: t.isActive,
          })),
        );
      }

      await recordAuditEvent(tx, {
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'system_pack.cloned',
        targetType: 'project_system_pack',
        targetId: cloned!.id,
        requestId,
        metadata: { sourcePackId: source.id, code: cloned!.code, name: cloned!.name },
      });

      const effective = await this.loadEffectiveCompanyPacks(principal.companyId, tx, true);
      return effective.find((p) => p.id === cloned!.id) ?? cloned!;
    });
  }

  private async validatePackTasksInTx(params: {
    companyId: string;
    excludePackId?: string;
    tasks: ParsedPackTask[];
    executor: DatabaseExecutor;
    errorCodes: {
      duplicateTaskCode: string;
      weightSumCode: string;
      cycleCode: string;
      exactWeightMatch: boolean;
    };
  }) {
    const { companyId, excludePackId, tasks, executor, errorCodes } = params;
    const seenCodes = new Set<string>();
    let activeWeightSum = new Decimal(0);

    for (const t of tasks) {
      if (seenCodes.has(t.code)) {
        throw new AppError(
          errorCodes.duplicateTaskCode,
          `Duplicate task code "${t.code}" within pack.`,
          422,
        );
      }
      seenCodes.add(t.code);
      if (t.isActive) {
        if (new Decimal(t.defaultWeightage).lte(0)) {
          throw new AppError(
            'VALIDATION_ERROR',
            `Active task "${t.code}" weightage must be greater than zero.`,
            422,
          );
        }
        activeWeightSum = activeWeightSum.plus(t.defaultWeightage);
      }
    }

    const activeTasks = tasks.filter((t) => t.isActive);
    if (activeTasks.length === 0) {
      throw new AppError('VALIDATION_ERROR', 'Pack must retain at least one active task.', 422);
    }
    const weightInvalid = errorCodes.exactWeightMatch
      ? !activeWeightSum.eq(100)
      : activeWeightSum.minus(100).abs().gt('0.05');
    if (weightInvalid) {
      throw new AppError(
        errorCodes.weightSumCode,
        `Active task weights must sum to 100.00% (currently ${activeWeightSum.toFixed(2)}%).`,
        422,
      );
    }

    const adj = new Map<string, string[]>(tasks.map((t) => [t.code, t.dependsOnTaskCodes]));
    const state = new Map<string, 'visiting' | 'visited'>();
    const visit = (code: string) => {
      const s = state.get(code);
      if (s === 'visiting') {
        throw new AppError(
          errorCodes.cycleCode,
          `Circular dependency detected involving task "${code}".`,
          422,
        );
      }
      if (s === 'visited') return;
      state.set(code, 'visiting');
      for (const dep of adj.get(code) ?? []) {
        if (adj.has(dep)) visit(dep);
      }
      state.set(code, 'visited');
    };
    for (const t of tasks) visit(t.code);

    const allEffective = await this.loadEffectiveCompanyPacks(companyId, executor, false);
    const otherTaskCodes = new Set<string>();
    for (const p of allEffective) {
      if (excludePackId && p.id === excludePackId) continue;
      for (const t of p.tasks) otherTaskCodes.add(t.code);
    }
    for (const t of activeTasks) {
      if (otherTaskCodes.has(t.code)) {
        throw new AppError(
          errorCodes.duplicateTaskCode,
          `Task code "${t.code}" collides with an existing active pack task.`,
          422,
        );
      }
    }
  }

  /**
   * Create a brand-new company-scoped system pack template from scratch (`POST /execution/system-packs`).
   */
  async createSystemPack(
    principal: AuthenticatedPrincipal,
    payload: unknown,
    requestId = 'pack-create',
  ) {
    if (!hasPermission(principal, 'project.template.manage')) {
      throw new ForbiddenError('Missing permission project.template.manage.');
    }

    const parsed = createSystemPackSchema.parse(payload);

    return db.transaction(async (tx) => {
      await this.ensureGlobalPacksSeeded(tx);

      const existingSameCode = await tx
        .select({
          id: projectSystemPacks.id,
          companyId: projectSystemPacks.companyId,
          isActive: projectSystemPacks.isActive,
        })
        .from(projectSystemPacks)
        .where(
          and(
            eq(projectSystemPacks.code, parsed.code),
            or(
              eq(projectSystemPacks.companyId, principal.companyId),
              and(isNull(projectSystemPacks.companyId), eq(projectSystemPacks.isActive, true)),
            ),
          ),
        )
        .limit(1);

      if (existingSameCode.length > 0) {
        throw new AppError(
          'PACK_CODE_ALREADY_EXISTS',
          `A system pack with code "${parsed.code}" already exists. Use a unique code or clone the global template.`,
          409,
        );
      }

      await this.validatePackTasksInTx({
        companyId: principal.companyId,
        tasks: parsed.tasks,
        executor: tx,
        errorCodes: {
          duplicateTaskCode: 'DUPLICATE_TASK_CODE',
          weightSumCode: 'INVALID_PACK_WEIGHT_SUM',
          cycleCode: 'TASK_DEPENDENCY_CYCLE',
          exactWeightMatch: true,
        },
      });

      let orderIndex = parsed.orderIndex;
      if (orderIndex === undefined) {
        const [maxRow] = await tx
          .select({ maxOrder: sql<number>`coalesce(max(${projectSystemPacks.orderIndex}), 0)` })
          .from(projectSystemPacks)
          .where(
            or(
              isNull(projectSystemPacks.companyId),
              eq(projectSystemPacks.companyId, principal.companyId),
            ),
          );
        orderIndex = Number(maxRow?.maxOrder ?? 0) + 1;
      }

      const [created] = await tx
        .insert(projectSystemPacks)
        .values({
          companyId: principal.companyId,
          clonedFromPackId: null,
          code: parsed.code,
          name: parsed.name,
          description: parsed.description ?? null,
          isCore: parsed.isCore,
          isActive: parsed.isActive,
          version: 1,
          orderIndex,
        })
        .returning();

      await tx.insert(projectSystemPackTasks).values(
        parsed.tasks.map((t, idx) => ({
          packId: created!.id,
          code: t.code,
          title: t.title,
          taskType: t.taskType,
          defaultRole: t.defaultRole ?? null,
          durationDays: t.durationDays,
          orderIndex: t.orderIndex ?? idx + 1,
          dependsOnTaskCodes: t.dependsOnTaskCodes,
          requiresPackCodes: t.requiresPackCodes,
          defaultWeightage: new Decimal(t.defaultWeightage).toFixed(2),
          requiredTestTypes: t.requiredTestTypes,
          autoHookType: t.autoHookType ?? null,
          isExternalWait: t.isExternalWait,
          externalWaitParty: t.externalWaitParty ?? null,
          isActive: t.isActive,
        })),
      );

      await recordAuditEvent(tx, {
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'execution.system_pack_created',
        targetType: 'project_system_pack',
        targetId: created!.id,
        requestId,
        metadata: {
          code: created!.code,
          name: created!.name,
          isCore: created!.isCore,
          taskCount: parsed.tasks.length,
        },
      });

      const dir = await this.loadDirectoryPacks(principal.companyId, tx);
      return dir.find((p) => p.id === created!.id) ?? created!;
    });
  }

  /**
   * Update a company-scoped system pack template (`PUT /execution/system-packs/:packId`).
   * Rejects direct edits on Global (`company_id IS NULL`) templates with 403 GLOBAL_PACK_IMMUTABLE.
   */
  async updateSystemPack(
    principal: AuthenticatedPrincipal,
    packId: string,
    payload: unknown,
    requestId = 'pack-update',
  ) {
    if (!hasPermission(principal, 'project.template.manage')) {
      throw new ForbiddenError('Missing permission project.template.manage.');
    }

    const parsed = updateSystemPackSchema.parse(payload);

    return db.transaction(async (tx) => {
      const [pack] = await tx
        .select()
        .from(projectSystemPacks)
        .where(eq(projectSystemPacks.id, packId))
        .limit(1);
      if (!pack) throw new NotFoundError('System pack not found.');
      if (pack.companyId === null) {
        throw new AppError(
          'GLOBAL_PACK_IMMUTABLE',
          'Global system pack templates are read-only. Clone the pack into your company to customize it.',
          403,
        );
      }
      if (pack.companyId !== principal.companyId) {
        throw new ForbiddenError('Cannot modify a system pack belonging to another company.');
      }

      await this.validatePackTasksInTx({
        companyId: principal.companyId,
        excludePackId: packId,
        tasks: parsed.tasks,
        executor: tx,
        errorCodes: {
          duplicateTaskCode: 'DUPLICATE_PACK_TASK_CODE',
          weightSumCode: 'PACK_TASK_WEIGHTS_NOT_100',
          cycleCode: 'PACK_DEPENDENCY_CYCLE',
          exactWeightMatch: false,
        },
      });

      const [updatedPack] = await tx
        .update(projectSystemPacks)
        .set({
          name: parsed.name,
          description: parsed.description !== undefined ? parsed.description : pack.description,
          ...(parsed.isCore !== undefined ? { isCore: parsed.isCore } : {}),
          ...(parsed.orderIndex !== undefined ? { orderIndex: parsed.orderIndex } : {}),
          ...(parsed.isActive !== undefined ? { isActive: parsed.isActive } : {}),
          version: pack.version + 1,
          updatedAt: new Date(),
        })
        .where(eq(projectSystemPacks.id, packId))
        .returning();

      await tx.delete(projectSystemPackTasks).where(eq(projectSystemPackTasks.packId, packId));
      await tx.insert(projectSystemPackTasks).values(
        parsed.tasks.map((t, idx) => ({
          packId,
          code: t.code,
          title: t.title,
          taskType: t.taskType,
          defaultRole: t.defaultRole ?? null,
          durationDays: t.durationDays,
          orderIndex: t.orderIndex ?? idx + 1,
          dependsOnTaskCodes: t.dependsOnTaskCodes,
          requiresPackCodes: t.requiresPackCodes,
          defaultWeightage: new Decimal(t.defaultWeightage).toFixed(2),
          requiredTestTypes: t.requiredTestTypes,
          autoHookType: t.autoHookType ?? null,
          isExternalWait: t.isExternalWait,
          externalWaitParty: t.externalWaitParty ?? null,
          isActive: t.isActive,
        })),
      );

      await recordAuditEvent(tx, {
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'system_pack.updated',
        targetType: 'project_system_pack',
        targetId: packId,
        requestId,
        metadata: { code: updatedPack!.code, version: updatedPack!.version, taskCount: parsed.tasks.length },
      });

      const dir = await this.loadDirectoryPacks(principal.companyId, tx);
      return dir.find((p) => p.id === packId) ?? updatedPack!;
    });
  }

  /**
   * Delete or deactivate a company-scoped custom system pack (`DELETE /execution/system-packs/:packId`).
   */
  async deleteSystemPack(
    principal: AuthenticatedPrincipal,
    packId: string,
    requestId = 'pack-delete',
  ) {
    if (!hasPermission(principal, 'project.template.manage')) {
      throw new ForbiddenError('Missing permission project.template.manage.');
    }

    const [pack] = await db
      .select()
      .from(projectSystemPacks)
      .where(eq(projectSystemPacks.id, packId))
      .limit(1);
    if (!pack) throw new NotFoundError('System pack not found.');
    if (pack.companyId === null) {
      throw new AppError(
        'GLOBAL_PACK_IMMUTABLE',
        'Global system pack templates cannot be deleted.',
        403,
      );
    }
    if (pack.companyId !== principal.companyId) {
      throw new ForbiddenError('Cannot delete a system pack belonging to another company.');
    }

    return db.transaction(async (tx) => {
      const [applied] = await tx
        .select({ id: projectAppliedPacks.id })
        .from(projectAppliedPacks)
        .where(eq(projectAppliedPacks.packId, packId))
        .limit(1);

      if (applied) {
        await tx
          .update(projectSystemPacks)
          .set({ isActive: false, updatedAt: new Date() })
          .where(eq(projectSystemPacks.id, packId));
      } else {
        await tx.delete(projectSystemPacks).where(eq(projectSystemPacks.id, packId));
      }

      await recordAuditEvent(tx, {
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'system_pack.deleted',
        targetType: 'project_system_pack',
        targetId: packId,
        requestId,
        metadata: { code: pack.code, mode: applied ? 'deactivated' : 'deleted' },
      });

      return { id: packId, mode: applied ? 'deactivated' : 'deleted' };
    });
  }
}

export const systemPacksService = new SystemPacksService();
