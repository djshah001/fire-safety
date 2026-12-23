import { and, eq, ne, sql } from 'drizzle-orm';
import { Decimal } from 'decimal.js';
import { AppError } from '../../core/errors/appError.js';
import { getBusinessDayString } from '../platform/platform.businessDays.js';
import type { DatabaseExecutor } from '../../infrastructure/database/db.js';
import {
  boqLines,
  deliveryChallanLines,
  itemCategories,
  items,
  materialIssueRequestLines,
  materialIssueRequests,
  projectCommercialBaselines,
  projectMilestones,
  projectPaymentMilestones,
  projects,
  projectSystemPacks,
  projectTasks,
  qualityTestReports,
  quotationLines,
  siteReturns,
} from '../../infrastructure/database/schema/index.js';
import { recordAuditEvent } from '../platform/auditWriter.js';

const CATEGORY_TO_PACK_CODE: Readonly<Record<string, string>> = {
  // Pumping Station
  FIRE_PUMP: 'PACK-PUMP',
  PUMP_PANEL: 'PACK-PUMP',
  VFD_PANEL: 'PACK-PUMP',
  PRESSURE_GAUGE: 'PACK-PUMP',
  PRESSURE_SWITCH: 'PACK-PUMP',
  AIR_VESSEL: 'PACK-PUMP',
  BELLOWS: 'PACK-PUMP',
  WATER_MONITOR: 'PACK-PUMP',
  BLADDER_TANK: 'PACK-PUMP',
  METER: 'PACK-PUMP',
  // External & Internal Hydrant Network
  GI_PIPE_B: 'PACK-HYDRANT',
  GI_PIPE_C: 'PACK-HYDRANT',
  MS_PIPE_B: 'PACK-HYDRANT',
  MS_PIPE_C: 'PACK-HYDRANT',
  MS_STRUCTURE: 'PACK-HYDRANT',
  VALVES: 'PACK-HYDRANT',
  HYDRANT_FITTINGS: 'PACK-HYDRANT',
  ANTICORROSIVE: 'PACK-HYDRANT',
  PAINT: 'PACK-HYDRANT',
  // Automatic Sprinkler System
  SPRINKLERS: 'PACK-SPRINKLER',
  // Fire Alarm & Detection
  ADDRESSABLE_ALARM: 'PACK-ALARM',
  CONVENTIONAL_ALARM: 'PACK-ALARM',
  CABLE: 'PACK-ALARM',
  CABLE_TRAY: 'PACK-ALARM',
  ELECTRICAL_ITEMS: 'PACK-ALARM',
  LED_LIGHT: 'PACK-ALARM',
  GAS_SUPPRESSION: 'PACK-ALARM',
  // Portable Extinguishers & Fire Safety Signage
  EXTINGUISHERS: 'PACK-EXTINGUISHER',
  EXTINGUISHER_STAND: 'PACK-EXTINGUISHER',
  EXTINGUISHER_REFILLING: 'PACK-EXTINGUISHER',
  FIRE_BUCKET_STAND: 'PACK-EXTINGUISHER',
  SIGNAGES: 'PACK-EXTINGUISHER',
  FIRE_DOOR: 'PACK-EXTINGUISHER',
  // Common Mobilization & Unmapped Misc Items
  HARDWARE: 'PACK-COMMON',
  CHEMICAL_TUBE: 'PACK-COMMON',
  TOOLS: 'PACK-COMMON',
  SAFETY_KIT: 'PACK-COMMON',
  STATIONERY: 'PACK-COMMON',
  SERVICES: 'PACK-COMMON',
  OTHER: 'PACK-COMMON',
};

export function resolvePackCodeForItemCategory(categoryCode: string | null | undefined): string {
  if (!categoryCode) return 'PACK-COMMON';
  return CATEGORY_TO_PACK_CODE[categoryCode.trim().toUpperCase()] ?? 'PACK-COMMON';
}

export async function assertTaskProgressAllowedAndQualityGateMet(
  executor: DatabaseExecutor,
  companyId: string,
  projectId: string,
  taskId: string,
  opts: {
    modifyingProgressOrStatus: boolean;
    targetStatus?: string;
    targetProgress?: number;
  },
): Promise<void> {
  if (!executor || typeof executor.select !== 'function') return;
  const [task] = await executor
    .select({
      id: projectTasks.id,
      projectId: projectTasks.projectId,
      title: projectTasks.title,
      progressSource: projectTasks.progressSource,
      requiredTestTypes: projectTasks.requiredTestTypes,
      sourcePackId: projectTasks.sourcePackId,
    })
    .from(projectTasks)
    .where(
      and(
        eq(projectTasks.companyId, companyId),
        eq(projectTasks.projectId, projectId),
        eq(projectTasks.id, taskId),
      ),
    )
    .limit(1);
  if (!task) return;

  if (opts.modifyingProgressOrStatus && task.progressSource === 'system_hook') {
    throw new AppError(
      'TASK_PROGRESS_SYSTEM_DRIVEN',
      `Task "${task.title}" is updated automatically by verified warehouse deliveries, site returns, Fire NOC, or handover certification and cannot be manually edited.`,
      422,
    );
  }

  const isCompleting = opts.targetStatus === 'completed' || opts.targetProgress === 100;
  const requiredTypes = task.requiredTestTypes ?? [];
  if (!isCompleting || requiredTypes.length === 0) return;

  let taskPackCode: string | null = null;
  if (task.sourcePackId) {
    const [packRow] = await executor
      .select({ code: projectSystemPacks.code })
      .from(projectSystemPacks)
      .where(eq(projectSystemPacks.id, task.sourcePackId))
      .limit(1);
    taskPackCode = packRow?.code ?? null;
  }

  const verifiedReports = await executor
    .select({
      id: qualityTestReports.id,
      testType: qualityTestReports.testType,
      linkedTaskId: qualityTestReports.linkedTaskId,
      systemPackCode: qualityTestReports.systemPackCode,
    })
    .from(qualityTestReports)
    .where(
      and(
        eq(qualityTestReports.companyId, companyId),
        eq(qualityTestReports.projectId, projectId),
        eq(qualityTestReports.status, 'verified'),
      ),
    );

  const missingTypes: string[] = [];
  for (const reqType of requiredTypes) {
    const matched = verifiedReports.some((r) => {
      if (r.testType !== reqType) return false;
      if (r.linkedTaskId) {
        return r.linkedTaskId === task.id;
      }
      if (taskPackCode) {
        return r.systemPackCode === taskPackCode;
      }
      return r.systemPackCode === null;
    });
    if (!matched) {
      missingTypes.push(reqType);
    }
  }

  if (missingTypes.length > 0) {
    throw new AppError(
      'QUALITY_GATE_TEST_REQUIRED',
      `Cannot complete "${task.title}": verified quality test report required for [${missingTypes.join(', ')}]${taskPackCode ? ` (${taskPackCode})` : ''}.`,
      422,
      { missingTestTypes: missingTypes, taskPackCode },
    );
  }
}

export async function unlockGatePaymentRowsInTx(
  tx: DatabaseExecutor,
  params: {
    companyId: string;
    projectId: string;
    gateType: 'pod_delivery' | 'noc_accepted' | 'handover_certified';
    isVerified: boolean;
    actorUserId: string;
    requestId: string;
  },
) {
  if (!tx || typeof tx.select !== 'function') return;
  const rows = await tx
    .select()
    .from(projectPaymentMilestones)
    .where(
      and(
        eq(projectPaymentMilestones.companyId, params.companyId),
        eq(projectPaymentMilestones.projectId, params.projectId),
        eq(projectPaymentMilestones.triggerType, 'on_gate_verified'),
        eq(projectPaymentMilestones.requiredGateType, params.gateType),
      ),
    )
    .for('update');

  const now = new Date();
  for (const row of rows) {
    if (params.isVerified && row.billingStatus === 'pending') {
      await tx
        .update(projectPaymentMilestones)
        .set({
          billingStatus: 'ready_for_invoicing',
          updatedAt: now,
          rowVersion: sql`${projectPaymentMilestones.rowVersion} + 1`,
        })
        .where(eq(projectPaymentMilestones.id, row.id));

      await recordAuditEvent(tx, {
        companyId: params.companyId,
        actorUserId: params.actorUserId,
        action: 'payment_schedule.gate_unlocked',
        targetType: 'project_payment_milestone',
        targetId: row.id,
        requestId: params.requestId,
        metadata: { projectId: params.projectId, gateType: params.gateType, actorType: 'system' },
      });
    } else if (!params.isVerified) {
      if (row.billingStatus === 'invoiced' || row.invoiceId !== null) {
        throw new AppError(
          'PAYMENT_MILESTONE_INVOICED',
          `Cannot revert "${row.title}" because an invoice has already been generated for this gate.`,
          409,
        );
      }
      if (row.billingStatus === 'ready_for_invoicing') {
        await tx
          .update(projectPaymentMilestones)
          .set({
            billingStatus: 'pending',
            updatedAt: now,
            rowVersion: sql`${projectPaymentMilestones.rowVersion} + 1`,
          })
          .where(eq(projectPaymentMilestones.id, row.id));
      }
    }
  }
}

export async function syncPackMilestoneAndPaymentsInTx(
  tx: DatabaseExecutor,
  params: {
    companyId: string;
    projectId: string;
    milestoneId: string;
    actorUserId: string;
    requestId: string;
  },
) {
  if (!tx || typeof tx.select !== 'function') return;
  const [ms] = await tx
    .select()
    .from(projectMilestones)
    .where(
      and(
        eq(projectMilestones.companyId, params.companyId),
        eq(projectMilestones.projectId, params.projectId),
        eq(projectMilestones.id, params.milestoneId),
      ),
    )
    .for('update')
    .limit(1);
  if (!ms || ms.status === 'cancelled') return;

  const tasks = await tx
    .select({ id: projectTasks.id, status: projectTasks.status })
    .from(projectTasks)
    .where(
      and(
        eq(projectTasks.companyId, params.companyId),
        eq(projectTasks.projectId, params.projectId),
        eq(projectTasks.milestoneId, params.milestoneId),
      ),
    );
  if (tasks.length === 0) return;

  const activeTasks = tasks.filter((t) => t.status !== 'cancelled');
  const allCompleted = activeTasks.length > 0 && activeTasks.every((t) => t.status === 'completed');
  const todayIst = getBusinessDayString(new Date(), 'Asia/Kolkata');

  if (allCompleted) {
    if (ms.status !== 'completed') {
      await tx
        .update(projectMilestones)
        .set({
          status: 'completed',
          actualDate: ms.actualDate ?? todayIst,
          updatedAt: new Date(),
          rowVersion: sql`${projectMilestones.rowVersion} + 1`,
        })
        .where(eq(projectMilestones.id, ms.id));
    }

    const linkedPaymentRows = await tx
      .select()
      .from(projectPaymentMilestones)
      .where(
        and(
          eq(projectPaymentMilestones.companyId, params.companyId),
          eq(projectPaymentMilestones.projectId, params.projectId),
          eq(projectPaymentMilestones.triggerType, 'on_milestone_complete'),
          eq(projectPaymentMilestones.linkedMilestoneId, params.milestoneId),
          eq(projectPaymentMilestones.needsTriggerRelink, false),
        ),
      )
      .for('update');

    for (const row of linkedPaymentRows) {
      if (row.billingStatus === 'pending') {
        await tx
          .update(projectPaymentMilestones)
          .set({
            billingStatus: 'ready_for_invoicing',
            updatedAt: new Date(),
            rowVersion: sql`${projectPaymentMilestones.rowVersion} + 1`,
          })
          .where(eq(projectPaymentMilestones.id, row.id));
        await recordAuditEvent(tx, {
          companyId: params.companyId,
          actorUserId: params.actorUserId,
          action: 'payment_schedule.milestone_unlocked',
          targetType: 'project_payment_milestone',
          targetId: row.id,
          requestId: params.requestId,
          metadata: { projectId: params.projectId, milestoneId: params.milestoneId, actorType: 'system' },
        });
      }
    }
  } else if (ms.status === 'completed') {
    const linkedPaymentRows = await tx
      .select()
      .from(projectPaymentMilestones)
      .where(
        and(
          eq(projectPaymentMilestones.companyId, params.companyId),
          eq(projectPaymentMilestones.projectId, params.projectId),
          eq(projectPaymentMilestones.triggerType, 'on_milestone_complete'),
          eq(projectPaymentMilestones.linkedMilestoneId, params.milestoneId),
        ),
      )
      .for('update');

    if (
      ms.billingStatus === 'invoiced' ||
      linkedPaymentRows.some((r) => r.billingStatus === 'invoiced' || r.invoiceId !== null)
    ) {
      throw new AppError(
        'PAYMENT_MILESTONE_INVOICED',
        'Cannot reopen task/milestone because a linked invoice has already been generated.',
        409,
      );
    }

    await tx
      .update(projectMilestones)
      .set({
        status: 'in_progress',
        actualDate: null,
        updatedAt: new Date(),
        rowVersion: sql`${projectMilestones.rowVersion} + 1`,
      })
      .where(eq(projectMilestones.id, ms.id));

    for (const row of linkedPaymentRows) {
      if (row.billingStatus === 'ready_for_invoicing') {
        await tx
          .update(projectPaymentMilestones)
          .set({
            billingStatus: 'pending',
            updatedAt: new Date(),
            rowVersion: sql`${projectPaymentMilestones.rowVersion} + 1`,
          })
          .where(eq(projectPaymentMilestones.id, row.id));
      }
    }
  }
}

export async function onPodVerifiedInTx(
  tx: DatabaseExecutor,
  params: {
    companyId: string;
    projectId: string | null | undefined;
    actorUserId: string;
    requestId: string;
  },
) {
  if (!params.projectId || !tx || typeof tx.select !== 'function') return;
  const [proj] = await tx
    .select({ id: projects.id, status: projects.status })
    .from(projects)
    .where(and(eq(projects.companyId, params.companyId), eq(projects.id, params.projectId)))
    .limit(1);
  if (
    !proj ||
    proj.status === 'cancelled' ||
    proj.status === 'commercial_closed' ||
    proj.status === 'dlp_reopened'
  ) {
    return;
  }

  const podTasks = await tx
    .select({
      task: projectTasks,
      packCode: projectSystemPacks.code,
    })
    .from(projectTasks)
    .leftJoin(projectSystemPacks, eq(projectSystemPacks.id, projectTasks.sourcePackId))
    .where(
      and(
        eq(projectTasks.companyId, params.companyId),
        eq(projectTasks.projectId, params.projectId),
        eq(projectTasks.autoHookType, 'pod_delivery'),
      ),
    );
  if (podTasks.length === 0) return;

  // Map project accepted quotation fulfillment lines & verified POD quantities
  const [baseline] = await tx
    .select({ quotationRevisionId: projectCommercialBaselines.quotationRevisionId })
    .from(projectCommercialBaselines)
    .where(
      and(
        eq(projectCommercialBaselines.companyId, params.companyId),
        eq(projectCommercialBaselines.projectId, params.projectId),
      ),
    )
    .limit(1);

  const mirLinesRows = await tx
    .select({
      id: materialIssueRequestLines.id,
      quotationLineId: materialIssueRequestLines.quotationLineId,
      systemPackCode: materialIssueRequestLines.systemPackCode,
      requestedQty: materialIssueRequestLines.requestedQty,
      verifiedReceivedQty: materialIssueRequestLines.verifiedReceivedQty,
      mirStatus: materialIssueRequests.status,
      categoryCode: itemCategories.code,
    })
    .from(materialIssueRequestLines)
    .innerJoin(
      materialIssueRequests,
      eq(materialIssueRequests.id, materialIssueRequestLines.mirId),
    )
    .innerJoin(items, eq(items.id, materialIssueRequestLines.itemId))
    .leftJoin(itemCategories, eq(itemCategories.id, items.categoryId))
    .where(
      and(
        eq(materialIssueRequestLines.companyId, params.companyId),
        eq(materialIssueRequests.projectId, params.projectId),
        ne(materialIssueRequests.status, 'cancelled'),
      ),
    );

  // Check BOQ fulfillment lines from the accepted quotation
  const boqScopeLines = baseline?.quotationRevisionId
    ? await tx
        .select({
          quotationLineId: quotationLines.id,
          boqQuantity: boqLines.quantity,
          categoryCode: itemCategories.code,
        })
        .from(quotationLines)
        .innerJoin(boqLines, eq(boqLines.id, quotationLines.boqLineId))
        .innerJoin(items, eq(items.id, boqLines.itemId))
        .leftJoin(itemCategories, eq(itemCategories.id, items.categoryId))
        .where(
          and(
            eq(quotationLines.companyId, params.companyId),
            eq(quotationLines.quotationRevisionId, baseline.quotationRevisionId),
          ),
        )
    : [];

  const verifiedByQuotationLine = new Map<string, Decimal>();
  const overridePackByQuotationLine = new Map<string, string>();
  for (const ml of mirLinesRows) {
    if (ml.quotationLineId) {
      verifiedByQuotationLine.set(
        ml.quotationLineId,
        (verifiedByQuotationLine.get(ml.quotationLineId) ?? new Decimal(0)).plus(
          ml.verifiedReceivedQty ?? '0',
        ),
      );
      if (ml.systemPackCode) {
        overridePackByQuotationLine.set(ml.quotationLineId, ml.systemPackCode);
      }
    }
  }

  const dcVerifiedLines = await tx
    .select({
      mirLineId: deliveryChallanLines.mirLineId,
      systemPackCode: deliveryChallanLines.systemPackCode,
      verifiedQty: deliveryChallanLines.verifiedReceivedQty,
    })
    .from(deliveryChallanLines)
    .where(eq(deliveryChallanLines.companyId, params.companyId));
  const dcPackOverrideByMirLine = new Map<string, string>();
  for (const dcl of dcVerifiedLines) {
    if (dcl.mirLineId && dcl.systemPackCode && new Decimal(dcl.verifiedQty ?? '0').gt(0)) {
      dcPackOverrideByMirLine.set(dcl.mirLineId, dcl.systemPackCode);
    }
  }

  const packBoqComplete = new Map<string, boolean>();
  if (boqScopeLines.length > 0) {
    const groupedBoq = new Map<string, Array<{ expected: Decimal; verified: Decimal }>>();
    for (const ql of boqScopeLines) {
      const packCode =
        overridePackByQuotationLine.get(ql.quotationLineId) ??
        resolvePackCodeForItemCategory(ql.categoryCode);
      const list = groupedBoq.get(packCode) ?? [];
      list.push({
        expected: new Decimal(ql.boqQuantity ?? '0'),
        verified: verifiedByQuotationLine.get(ql.quotationLineId) ?? new Decimal(0),
      });
      groupedBoq.set(packCode, list);
    }
    for (const [packCode, entries] of groupedBoq.entries()) {
      const allMet =
        entries.length > 0 && entries.every((e) => e.expected.lte(0) || e.verified.gte(e.expected));
      packBoqComplete.set(packCode, allMet);
    }
  }

  const allBoqComplete =
    boqScopeLines.length > 0 &&
    boqScopeLines.every((ql) =>
      (verifiedByQuotationLine.get(ql.quotationLineId) ?? new Decimal(0)).gte(
        new Decimal(ql.boqQuantity ?? '0'),
      ),
    );

  // Also allow pack completion when explicit MIR lines exist for that pack & all reached 100% verified
  const groupedMirByPack = new Map<string, Array<{ req: Decimal; ver: Decimal }>>();
  for (const ml of mirLinesRows) {
    const packCode =
      dcPackOverrideByMirLine.get(ml.id) ??
      ml.systemPackCode ??
      resolvePackCodeForItemCategory(ml.categoryCode);
    const list = groupedMirByPack.get(packCode) ?? [];
    list.push({
      req: new Decimal(ml.requestedQty ?? '0'),
      ver: new Decimal(ml.verifiedReceivedQty ?? '0'),
    });
    groupedMirByPack.set(packCode, list);
  }
  const allMirComplete =
    mirLinesRows.length > 0 &&
    mirLinesRows.every((ml) =>
      new Decimal(ml.verifiedReceivedQty ?? '0').gte(new Decimal(ml.requestedQty ?? '0')),
    );

  const todayIst = getBusinessDayString(new Date(), 'Asia/Kolkata');
  const touchedMilestones = new Set<string>();

  for (const { task, packCode } of podTasks) {
    if (task.status === 'completed' || task.status === 'cancelled') continue;
    const code = packCode ?? 'PACK-COMMON';

    const hasBoqMapping = packBoqComplete.has(code);
    const mirGroup = groupedMirByPack.get(code);
    const hasMirMapping = Boolean(mirGroup && mirGroup.length > 0);

    const satisfied = hasBoqMapping
      ? packBoqComplete.get(code) === true
      : hasMirMapping
        ? mirGroup!.every((m) => m.ver.gte(m.req))
        : (allBoqComplete || (boqScopeLines.length === 0 && allMirComplete));

    if (!satisfied) continue;

    await tx
      .update(projectTasks)
      .set({
        status: 'completed',
        progressPercentage: 100,
        actualStartDate: task.actualStartDate ?? todayIst,
        actualEndDate: task.actualEndDate ?? todayIst,
        updatedAt: new Date(),
        rowVersion: sql`${projectTasks.rowVersion} + 1`,
      })
      .where(eq(projectTasks.id, task.id));

    await recordAuditEvent(tx, {
      companyId: params.companyId,
      actorUserId: params.actorUserId,
      action: 'execution.task_auto_completed_by_hook',
      targetType: 'project_task',
      targetId: task.id,
      requestId: params.requestId,
      metadata: { projectId: params.projectId, hookType: 'pod_delivery', packCode: code, actorType: 'system' },
    });

    if (task.milestoneId) touchedMilestones.add(task.milestoneId);
  }

  for (const msId of touchedMilestones) {
    await syncPackMilestoneAndPaymentsInTx(tx, {
      companyId: params.companyId,
      projectId: params.projectId,
      milestoneId: msId,
      actorUserId: params.actorUserId,
      requestId: params.requestId,
    });
  }

  const remainingPod = await tx
    .select({ id: projectTasks.id })
    .from(projectTasks)
    .where(
      and(
        eq(projectTasks.companyId, params.companyId),
        eq(projectTasks.projectId, params.projectId),
        eq(projectTasks.autoHookType, 'pod_delivery'),
        ne(projectTasks.status, 'completed'),
        ne(projectTasks.status, 'cancelled'),
      ),
    )
    .limit(1);

  if (remainingPod.length === 0) {
    await unlockGatePaymentRowsInTx(tx, {
      companyId: params.companyId,
      projectId: params.projectId,
      gateType: 'pod_delivery',
      isVerified: true,
      actorUserId: params.actorUserId,
      requestId: params.requestId,
    });
  }
}

export async function syncSingleHookTaskInTx(
  tx: DatabaseExecutor,
  params: {
    companyId: string;
    projectId: string;
    hookType: 'site_return_accepted' | 'noc_accepted' | 'handover_certified';
    isComplete: boolean;
    actorUserId: string;
    requestId: string;
  },
) {
  if (!tx || typeof tx.select !== 'function') return;
  const tasks = await tx
    .select()
    .from(projectTasks)
    .where(
      and(
        eq(projectTasks.companyId, params.companyId),
        eq(projectTasks.projectId, params.projectId),
        eq(projectTasks.autoHookType, params.hookType),
      ),
    );
  const todayIst = getBusinessDayString(new Date(), 'Asia/Kolkata');
  const touchedMilestones = new Set<string>();

  for (const task of tasks) {
    if (task.status === 'cancelled') continue;
    if (params.isComplete && task.status !== 'completed') {
      await tx
        .update(projectTasks)
        .set({
          status: 'completed',
          progressPercentage: 100,
          actualStartDate: task.actualStartDate ?? todayIst,
          actualEndDate: task.actualEndDate ?? todayIst,
          updatedAt: new Date(),
          rowVersion: sql`${projectTasks.rowVersion} + 1`,
        })
        .where(eq(projectTasks.id, task.id));

      await recordAuditEvent(tx, {
        companyId: params.companyId,
        actorUserId: params.actorUserId,
        action: 'execution.task_auto_completed_by_hook',
        targetType: 'project_task',
        targetId: task.id,
        requestId: params.requestId,
        metadata: { projectId: params.projectId, hookType: params.hookType, actorType: 'system' },
      });
      if (task.milestoneId) touchedMilestones.add(task.milestoneId);
    } else if (!params.isComplete && task.status === 'completed') {
      await tx
        .update(projectTasks)
        .set({
          status: 'in_progress',
          progressPercentage: 50,
          actualEndDate: null,
          updatedAt: new Date(),
          rowVersion: sql`${projectTasks.rowVersion} + 1`,
        })
        .where(eq(projectTasks.id, task.id));

      await recordAuditEvent(tx, {
        companyId: params.companyId,
        actorUserId: params.actorUserId,
        action: 'execution.task_reverted_by_hook',
        targetType: 'project_task',
        targetId: task.id,
        requestId: params.requestId,
        metadata: { projectId: params.projectId, hookType: params.hookType, actorType: 'system' },
      });
      if (task.milestoneId) touchedMilestones.add(task.milestoneId);
    }
  }

  for (const msId of touchedMilestones) {
    await syncPackMilestoneAndPaymentsInTx(tx, {
      companyId: params.companyId,
      projectId: params.projectId,
      milestoneId: msId,
      actorUserId: params.actorUserId,
      requestId: params.requestId,
    });
  }
}

export async function onSiteReturnStatusChangedInTx(
  tx: DatabaseExecutor,
  params: {
    companyId: string;
    projectId: string | null | undefined;
    isAccepted: boolean;
    actorUserId: string;
    requestId: string;
  },
) {
  if (!params.projectId || !tx || typeof tx.select !== 'function') return;
  if (!params.isAccepted) {
    const otherAccepted = await tx
      .select({ id: siteReturns.id })
      .from(siteReturns)
      .where(
        and(
          eq(siteReturns.companyId, params.companyId),
          eq(siteReturns.projectId, params.projectId),
          eq(siteReturns.status, 'accepted'),
        ),
      )
      .limit(1);
    if (otherAccepted.length > 0) return;
  }

  await syncSingleHookTaskInTx(tx, {
    companyId: params.companyId,
    projectId: params.projectId,
    hookType: 'site_return_accepted',
    isComplete: params.isAccepted,
    actorUserId: params.actorUserId,
    requestId: params.requestId,
  });
}

export async function onNocStatusChangedInTx(
  tx: DatabaseExecutor,
  params: {
    companyId: string;
    projectId: string;
    nocStatus: string;
    actorUserId: string;
    requestId: string;
  },
) {
  const isVerified = params.nocStatus === 'accepted' || params.nocStatus === 'waived';
  await unlockGatePaymentRowsInTx(tx, {
    companyId: params.companyId,
    projectId: params.projectId,
    gateType: 'noc_accepted',
    isVerified,
    actorUserId: params.actorUserId,
    requestId: params.requestId,
  });
  await syncSingleHookTaskInTx(tx, {
    companyId: params.companyId,
    projectId: params.projectId,
    hookType: 'noc_accepted',
    isComplete: isVerified,
    actorUserId: params.actorUserId,
    requestId: params.requestId,
  });
}

export async function onHandoverCertifiedInTx(
  tx: DatabaseExecutor,
  params: {
    companyId: string;
    projectId: string;
    actorUserId: string;
    requestId: string;
  },
) {
  await unlockGatePaymentRowsInTx(tx, {
    companyId: params.companyId,
    projectId: params.projectId,
    gateType: 'handover_certified',
    isVerified: true,
    actorUserId: params.actorUserId,
    requestId: params.requestId,
  });
  await syncSingleHookTaskInTx(tx, {
    companyId: params.companyId,
    projectId: params.projectId,
    hookType: 'handover_certified',
    isComplete: true,
    actorUserId: params.actorUserId,
    requestId: params.requestId,
  });
}

export async function recomputeQualityGatedTasksAfterTestRejectInTx(
  tx: DatabaseExecutor,
  params: {
    companyId: string;
    projectId: string;
    testReportId: string;
    actorUserId: string;
    requestId: string;
  },
) {
  if (!tx || typeof tx.select !== 'function') return;
  const completedGatedTasks = await tx
    .select({
      task: projectTasks,
      packCode: projectSystemPacks.code,
    })
    .from(projectTasks)
    .leftJoin(projectSystemPacks, eq(projectSystemPacks.id, projectTasks.sourcePackId))
    .where(
      and(
        eq(projectTasks.companyId, params.companyId),
        eq(projectTasks.projectId, params.projectId),
        eq(projectTasks.status, 'completed'),
      ),
    );

  const gated = completedGatedTasks.filter((x) => (x.task.requiredTestTypes ?? []).length > 0);
  if (gated.length === 0) return;

  const verifiedReports = await tx
    .select({
      id: qualityTestReports.id,
      testType: qualityTestReports.testType,
      linkedTaskId: qualityTestReports.linkedTaskId,
      systemPackCode: qualityTestReports.systemPackCode,
    })
    .from(qualityTestReports)
    .where(
      and(
        eq(qualityTestReports.companyId, params.companyId),
        eq(qualityTestReports.projectId, params.projectId),
        eq(qualityTestReports.status, 'verified'),
        ne(qualityTestReports.id, params.testReportId),
      ),
    );

  const touchedMilestones = new Set<string>();
  for (const { task, packCode } of gated) {
    const reqTypes = task.requiredTestTypes ?? [];
    const stillSatisfied = reqTypes.every((reqType) =>
      verifiedReports.some((r) => {
        if (r.testType !== reqType) return false;
        if (r.linkedTaskId) return r.linkedTaskId === task.id;
        if (packCode) return r.systemPackCode === packCode;
        return r.systemPackCode === null;
      }),
    );
    if (stillSatisfied) continue;

    await tx
      .update(projectTasks)
      .set({
        status: 'in_progress',
        progressPercentage: 90,
        actualEndDate: null,
        updatedAt: new Date(),
        rowVersion: sql`${projectTasks.rowVersion} + 1`,
      })
      .where(eq(projectTasks.id, task.id));

    await recordAuditEvent(tx, {
      companyId: params.companyId,
      actorUserId: params.actorUserId,
      action: 'execution.quality_gate_task_reverted',
      targetType: 'project_task',
      targetId: task.id,
      requestId: params.requestId,
      metadata: { projectId: params.projectId, testReportId: params.testReportId, actorType: 'system' },
    });
    if (task.milestoneId) touchedMilestones.add(task.milestoneId);
  }

  for (const msId of touchedMilestones) {
    await syncPackMilestoneAndPaymentsInTx(tx, {
      companyId: params.companyId,
      projectId: params.projectId,
      milestoneId: msId,
      actorUserId: params.actorUserId,
      requestId: params.requestId,
    });
  }
}
