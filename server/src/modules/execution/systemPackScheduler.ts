import { Decimal } from 'decimal.js';
import { addWorkingDays, snapForwardToWorkingDay } from '../../core/date/workingDays.js';
import { AppError } from '../../core/errors/appError.js';

export type PackTaskInput = {
  id: string;
  packId: string;
  packCode: string;
  packName: string;
  code: string;
  title: string;
  taskType: 'execution' | 'procurement' | 'quality_gate' | 'statutory' | 'closeout';
  defaultRole: string | null;
  durationDays: number;
  orderIndex: number;
  dependsOnTaskCodes: string[];
  requiresPackCodes: string[];
  defaultWeightage: string;
  requiredTestTypes: string[];
  autoHookType: string | null;
  isExternalWait: boolean;
  externalWaitParty: string | null;
  isActive?: boolean;
};

export type PackInput = {
  id: string;
  code: string;
  name: string;
  description: string | null;
  isCore: boolean;
  version: number;
  orderIndex: number;
  tasks: PackTaskInput[];
};

export type ExistingProjectTaskRef = {
  id: string;
  milestoneId: string | null;
  sourcePackId: string | null;
  sourcePackTaskId: string | null;
  packTaskCode: string | null;
  dependsOnPackTaskCodes?: string[];
  dependsOnTaskId: string | null;
  plannedStartDate: string;
  plannedEndDate: string;
  status: string;
  durationDaysHint?: number;
};

export type PrunedDependency = {
  taskCode: string;
  droppedDependencyCode: string;
  reason: string;
};

export type ScheduledTaskPreview = {
  sourcePackId: string;
  sourcePackCode: string;
  sourcePackTaskId: string;
  code: string;
  title: string;
  taskType: PackTaskInput['taskType'];
  defaultRole: string | null;
  durationDays: number;
  scaledDurationDays: number;
  orderIndex: number;
  weightage: string;
  plannedStartDate: string;
  plannedEndDate: string;
  primaryPredecessorCode: string | null;
  existingPredecessorTaskId: string | null;
  allPredecessorCodes: string[];
  requiredTestTypes: string[];
  autoHookType: string | null;
  progressSource: 'manual_dpr' | 'system_hook';
  isExternalWait: boolean;
  externalWaitParty: string | null;
  isActive?: boolean;
};

export type ScheduledMilestonePreview = {
  packId: string;
  packCode: string;
  packName: string;
  isCore: boolean;
  packVersion: number;
  orderIndex: number;
  targetDate: string;
  progressWeight: string;
  totalDurationDays: number;
  taskCount: number;
};

export type LateLinkUpUpdate = {
  existingTaskId: string;
  existingTaskCode: string;
  newPredecessorCode: string | null;
  nextPlannedStartDate: string;
  nextPlannedEndDate: string;
  needsDateUpdate: boolean;
};

export type PackSchedulePreviewResult = {
  requestedAnchorStartDate: string;
  snappedStartDate: string;
  paceFactor: number;
  hasPastTargetDates: boolean;
  milestones: ScheduledMilestonePreview[];
  tasks: ScheduledTaskPreview[];
  skippedTasks: Array<{ code: string; title: string; requiresPackCodes: string[] }>;
  prunedDependencies: PrunedDependency[];
  lateLinkUps: LateLinkUpUpdate[];
};

/**
 * Derives proportional milestone progress weights (`progress_weight`) across packs
 * from each pack's active included task durations, summing to `100.00%`.
 */
export function deriveMilestoneProgressWeights(
  durations: ReadonlyArray<{ packId: string; totalDurationDays: number }>,
): Map<string, string> {
  const result = new Map<string, string>();
  if (durations.length === 0) return result;

  const grandTotal = durations.reduce(
    (sum, item) => sum.plus(new Decimal(Math.max(1, item.totalDurationDays))),
    new Decimal(0),
  );

  let running = new Decimal(0);
  for (let i = 0; i < durations.length; i++) {
    const item = durations[i]!;
    if (i === durations.length - 1) {
      result.set(
        item.packId,
        new Decimal(100)
          .minus(running)
          .toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
          .toFixed(2),
      );
    } else {
      const w = new Decimal(Math.max(1, item.totalDurationDays))
        .mul(100)
        .div(grandTotal)
        .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      running = running.plus(w);
      result.set(item.packId, w.toFixed(2));
    }
  }
  return result;
}

/**
 * Pure DAG scheduler and pack composer.
 * Handles conditional task pruning (`requires_pack_codes`), missing dependency pruning,
 * cycle detection, `addWorkingDays` IST calendar math, late-pack link-ups, and exact `100.00%` weights.
 */
export function computePackSchedulePreview(params: {
  selectedPacks: readonly PackInput[];
  alreadyAppliedPackCodes?: readonly string[];
  existingPackDurations?: ReadonlyArray<{ packId: string; totalDurationDays: number }>;
  existingTasks?: readonly ExistingProjectTaskRef[];
  anchorStartDate: string;
  paceFactor?: number;
  holidays?: ReadonlySet<string>;
  todayIst: string;
}): PackSchedulePreviewResult {
  const paceFactor = params.paceFactor ?? 1.0;
  const holidays = params.holidays ?? new Set<string>();
  const snappedStartDate = snapForwardToWorkingDay(params.anchorStartDate, holidays);

  const existingCodeMap = new Map<string, ExistingProjectTaskRef>();
  for (const et of params.existingTasks ?? []) {
    if (et.packTaskCode) {
      existingCodeMap.set(et.packTaskCode, et);
    }
  }

  const combinedPackCodes = new Set<string>([
    ...(params.alreadyAppliedPackCodes ?? []),
    ...params.selectedPacks.map((p) => p.code),
  ]);

  const orderedPacks = [...params.selectedPacks].sort((a, b) => a.orderIndex - b.orderIndex);
  const includedTaskByCode = new Map<string, PackTaskInput>();
  const skippedTasks: Array<{ code: string; title: string; requiresPackCodes: string[] }> = [];

  for (const pack of orderedPacks) {
    const sortedTasks = [...pack.tasks].sort((a, b) => a.orderIndex - b.orderIndex);
    for (const task of sortedTasks) {
      if (
        task.requiresPackCodes.length > 0 &&
        !task.requiresPackCodes.some((reqCode) => combinedPackCodes.has(reqCode))
      ) {
        skippedTasks.push({
          code: task.code,
          title: task.title,
          requiresPackCodes: task.requiresPackCodes,
        });
        continue;
      }
      if (!existingCodeMap.has(task.code)) {
        includedTaskByCode.set(task.code, task);
      }
    }
  }

  // Filter and prune dependencies across newly included tasks
  const prunedDependencies: PrunedDependency[] = [];
  const newActiveDeps = new Map<string, string[]>();
  const inDegree = new Map<string, number>();
  const dependents = new Map<string, string[]>();

  for (const [code, task] of includedTaskByCode.entries()) {
    const kept: string[] = [];
    for (const depCode of task.dependsOnTaskCodes) {
      if (includedTaskByCode.has(depCode) || existingCodeMap.has(depCode)) {
        kept.push(depCode);
      } else {
        prunedDependencies.push({
          taskCode: code,
          droppedDependencyCode: depCode,
          reason: `Dependency "${depCode}" omitted because its pack or conditional task is not active.`,
        });
      }
    }
    newActiveDeps.set(code, kept);
    const newOnlyDeps = kept.filter((d) => includedTaskByCode.has(d));
    inDegree.set(code, newOnlyDeps.length);
    for (const d of newOnlyDeps) {
      const list = dependents.get(d) ?? [];
      list.push(code);
      dependents.set(d, list);
    }
  }

  // Topological sort (Kahn) preserving pack order & task orderIndex
  const packOrderMap = new Map<string, number>(
    orderedPacks.map((p, idx) => [p.id, idx]),
  );
  const compareTaskCodes = (aCode: string, bCode: string) => {
    const ta = includedTaskByCode.get(aCode)!;
    const tb = includedTaskByCode.get(bCode)!;
    const pa = packOrderMap.get(ta.packId) ?? 0;
    const pb = packOrderMap.get(tb.packId) ?? 0;
    if (pa !== pb) return pa - pb;
    if (ta.orderIndex !== tb.orderIndex) return ta.orderIndex - tb.orderIndex;
    return aCode.localeCompare(bCode);
  };

  const readyQueue = Array.from(includedTaskByCode.keys())
    .filter((code) => (inDegree.get(code) ?? 0) === 0)
    .sort(compareTaskCodes);

  const topoOrder: string[] = [];
  while (readyQueue.length > 0) {
    const current = readyQueue.shift()!;
    topoOrder.push(current);
    for (const childCode of dependents.get(current) ?? []) {
      const nextIn = (inDegree.get(childCode) ?? 0) - 1;
      inDegree.set(childCode, nextIn);
      if (nextIn === 0) {
        readyQueue.push(childCode);
        readyQueue.sort(compareTaskCodes);
      }
    }
  }

  if (topoOrder.length !== includedTaskByCode.size) {
    throw new AppError(
      'PACK_DEPENDENCY_CYCLE',
      'System pack task dependencies contain a circular dependency cycle.',
      422,
    );
  }

  const endDatesByCode = new Map<string, string>();
  for (const [code, existingTask] of existingCodeMap.entries()) {
    endDatesByCode.set(code, existingTask.plannedEndDate);
  }

  const scheduledTaskByCode = new Map<string, ScheduledTaskPreview>();
  for (const code of topoOrder) {
    const task = includedTaskByCode.get(code)!;
    const deps = newActiveDeps.get(code) ?? [];
    const scaledDuration = Math.max(1, Math.round(task.durationDays * paceFactor));

    let plannedStartDate = snappedStartDate;
    let primaryPredecessorCode: string | null = null;
    let maxPredEnd = '';
    for (const depCode of deps) {
      const depEnd = endDatesByCode.get(depCode);
      if (depEnd && depEnd > maxPredEnd) {
        maxPredEnd = depEnd;
        primaryPredecessorCode = depCode;
      }
    }
    if (maxPredEnd) {
      plannedStartDate = addWorkingDays(maxPredEnd, 1, holidays);
    }

    const plannedEndDate = addWorkingDays(
      plannedStartDate,
      Math.max(0, scaledDuration - 1),
      holidays,
    );
    endDatesByCode.set(code, plannedEndDate);

    const existingPred =
      primaryPredecessorCode && existingCodeMap.has(primaryPredecessorCode)
        ? existingCodeMap.get(primaryPredecessorCode)!
        : null;

    scheduledTaskByCode.set(code, {
      sourcePackId: task.packId,
      sourcePackCode: task.packCode,
      sourcePackTaskId: task.id,
      code: task.code,
      title: task.title,
      taskType: task.taskType,
      defaultRole: task.defaultRole,
      durationDays: task.durationDays,
      scaledDurationDays: scaledDuration,
      orderIndex: task.orderIndex,
      weightage: task.defaultWeightage,
      plannedStartDate,
      plannedEndDate,
      primaryPredecessorCode: existingPred ? null : primaryPredecessorCode,
      existingPredecessorTaskId: existingPred ? existingPred.id : null,
      allPredecessorCodes: deps,
      requiredTestTypes: task.requiredTestTypes,
      autoHookType: task.autoHookType,
      progressSource: task.autoHookType ? 'system_hook' : 'manual_dpr',
      isExternalWait: task.isExternalWait,
      externalWaitParty: task.externalWaitParty,
    });
  }

  // Recompute weights proportionally per pack across ONLY the included tasks in each pack so every applied pack's active tasks sum cleanly
  const tasksByPack = new Map<string, ScheduledTaskPreview[]>();
  for (const task of scheduledTaskByCode.values()) {
    const arr = tasksByPack.get(task.sourcePackId) ?? [];
    arr.push(task);
    tasksByPack.set(task.sourcePackId, arr);
  }
  for (const packTasks of tasksByPack.values()) {
    packTasks.sort((a, b) => a.orderIndex - b.orderIndex);
    const totalDur = packTasks.reduce((s, t) => s + t.scaledDurationDays, 0);
    let running = new Decimal(0);
    for (let i = 0; i < packTasks.length; i++) {
      const t = packTasks[i]!;
      if (i === packTasks.length - 1) {
        t.weightage = new Decimal(100).minus(running).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
      } else {
        const w = new Decimal(t.scaledDurationDays).mul(100).div(totalDur).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
        running = running.plus(w);
        t.weightage = w.toFixed(2);
      }
    }
  }

  // Derive milestone weights combining already applied packs + newly selected packs
  const durationEntries: Array<{ packId: string; totalDurationDays: number }> = [
    ...(params.existingPackDurations ?? []),
  ];
  for (const pack of orderedPacks) {
    const packTasks = tasksByPack.get(pack.id) ?? [];
    const totalDurationDays = Math.max(
      1,
      packTasks.reduce((sum, t) => sum + t.scaledDurationDays, 0),
    );
    durationEntries.push({ packId: pack.id, totalDurationDays });
  }
  const weightMap = deriveMilestoneProgressWeights(durationEntries);

  const milestones: ScheduledMilestonePreview[] = orderedPacks.map((pack) => {
    const packTasks = tasksByPack.get(pack.id) ?? [];
    const targetDate = packTasks.reduce(
      (max, t) => (t.plannedEndDate > max ? t.plannedEndDate : max),
      snappedStartDate,
    );
    const totalDurationDays = packTasks.reduce((sum, t) => sum + t.scaledDurationDays, 0);
    return {
      packId: pack.id,
      packCode: pack.code,
      packName: pack.name,
      isCore: pack.isCore,
      packVersion: pack.version,
      orderIndex: pack.orderIndex,
      targetDate,
      progressWeight: weightMap.get(pack.id) ?? '0.00',
      totalDurationDays,
      taskCount: packTasks.length,
    };
  });

  // Late pack link-up: check existing non-completed tasks whose template depended on any newly added task code,
  // or whose downstream dates depend on those linked tasks.
  const lateLinkUps: LateLinkUpUpdate[] = [];
  if (params.existingTasks && params.existingTasks.length > 0) {
    const existingById = new Map(params.existingTasks.map((et) => [et.id, { ...et }]));
    const updatesById = new Map<string, LateLinkUpUpdate>();
    const queue: Array<{ taskId: string; newPredCode: string | null }> = [];

    for (const et of params.existingTasks) {
      if (et.status === 'completed' || et.status === 'cancelled') continue;
      const deps = et.dependsOnPackTaskCodes ?? [];
      let bestPredCode: string | null = null;
      let maxPredEnd = '';
      for (const depCode of deps) {
        const newPred = scheduledTaskByCode.get(depCode);
        if (newPred && newPred.plannedEndDate > maxPredEnd) {
          maxPredEnd = newPred.plannedEndDate;
          bestPredCode = depCode;
        }
      }
      if (!bestPredCode || !maxPredEnd) continue;

      const minStart = addWorkingDays(maxPredEnd, 1, holidays);
      const needsDateUpdate = et.plannedStartDate < minStart;
      const durationWorking = Math.max(1, et.durationDaysHint ?? 2);
      const nextStart = needsDateUpdate ? minStart : et.plannedStartDate;
      const candidateEnd = addWorkingDays(nextStart, durationWorking - 1, holidays);
      const nextEnd = et.plannedEndDate > candidateEnd && !needsDateUpdate ? et.plannedEndDate : candidateEnd;

      et.plannedStartDate = nextStart;
      et.plannedEndDate = nextEnd;
      updatesById.set(et.id, {
        existingTaskId: et.id,
        existingTaskCode: et.packTaskCode ?? et.id,
        newPredecessorCode: bestPredCode,
        nextPlannedStartDate: nextStart,
        nextPlannedEndDate: nextEnd,
        needsDateUpdate,
      });
      queue.push({ taskId: et.id, newPredCode: bestPredCode });
    }

    // Propagate schedule shift along existing depends_on_task_id edges without touching completed tasks
    let propagationSteps = 0;
    const maxPropagationSteps = Math.max(20, params.existingTasks.length * 4);
    while (queue.length > 0) {
      const curr = queue.shift()!;
      propagationSteps++;
      if (propagationSteps > maxPropagationSteps) {
        throw new AppError(
          'PACK_DEPENDENCY_CYCLE',
          'Adding this pack creates a circular task dependency cycle on existing tasks.',
          422,
        );
      }
      const predTask = updatesById.get(curr.taskId);
      const predEnd = predTask?.nextPlannedEndDate ?? existingById.get(curr.taskId)?.plannedEndDate;
      if (!predEnd) continue;

      for (const child of params.existingTasks) {
        if (child.dependsOnTaskId !== curr.taskId) continue;
        if (child.status === 'completed' || child.status === 'cancelled') continue;
        const minChildStart = addWorkingDays(predEnd, 1, holidays);
        if (child.plannedStartDate < minChildStart) {
          const dur = Math.max(1, child.durationDaysHint ?? 2);
          const nextChildEnd = addWorkingDays(minChildStart, dur - 1, holidays);
          const existingUpdate = updatesById.get(child.id);
          updatesById.set(child.id, {
            existingTaskId: child.id,
            existingTaskCode: child.packTaskCode ?? child.id,
            newPredecessorCode: existingUpdate?.newPredecessorCode ?? null,
            nextPlannedStartDate: minChildStart,
            nextPlannedEndDate: nextChildEnd,
            needsDateUpdate: true,
          });
          queue.push({ taskId: child.id, newPredCode: null });
        }
      }
    }

    for (const u of updatesById.values()) {
      lateLinkUps.push(u);
    }
  }

  const hasPastTargetDates = milestones.some((m) => m.targetDate < params.todayIst);
  const scheduledTasks = Array.from(scheduledTaskByCode.values()).sort((a, b) => {
    const pa = packOrderMap.get(a.sourcePackId) ?? 0;
    const pb = packOrderMap.get(b.sourcePackId) ?? 0;
    if (pa !== pb) return pa - pb;
    return a.orderIndex - b.orderIndex;
  });

  return {
    requestedAnchorStartDate: params.anchorStartDate,
    snappedStartDate,
    paceFactor,
    hasPastTargetDates,
    milestones,
    tasks: scheduledTasks,
    skippedTasks,
    prunedDependencies,
    lateLinkUps,
  };
}
