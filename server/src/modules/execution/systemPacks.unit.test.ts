import { Decimal } from 'decimal.js';
import { describe, expect, it } from 'vitest';
import { addWorkingDays, snapForwardToWorkingDay } from '../../core/date/workingDays.js';
import {
  deriveProportionalTaskWeights,
  GLOBAL_SYSTEM_PACKS,
} from '../../db/seeds/seedProjectSystemPacks.js';
import {
  computePackSchedulePreview,
  type PackInput,
  type PackTaskInput,
} from './systemPackScheduler.js';
import {
  allocateAmountsAcrossRows,
  deriveContractSplits,
} from '../finance/paymentSchedule.service.js';
import { resolvePackCodeForItemCategory } from './systemHooks.service.js';

function toPackInputs(): PackInput[] {
  return GLOBAL_SYSTEM_PACKS.map((p) => {
    const weights = deriveProportionalTaskWeights(p.tasks);
    const tasks: PackTaskInput[] = p.tasks.map((t, idx) => ({
      id: `${p.code}:${t.code}`,
      packId: p.code,
      packCode: p.code,
      packName: p.name,
      code: t.code,
      title: t.title,
      taskType: t.taskType,
      defaultRole: t.defaultRole,
      durationDays: t.durationDays,
      orderIndex: idx + 1,
      dependsOnTaskCodes: t.dependsOnTaskCodes ?? [],
      requiresPackCodes: t.requiresPackCodes ?? [],
      defaultWeightage: weights[idx]!,
      requiredTestTypes: t.requiredTestTypes ?? [],
      autoHookType: t.autoHookType ?? null,
      isExternalWait: Boolean(t.isExternalWait),
      externalWaitParty: t.externalWaitParty ?? null,
    }));
    return {
      id: p.code,
      code: p.code,
      name: p.name,
      description: p.description,
      isCore: p.isCore,
      version: p.version,
      orderIndex: p.orderIndex,
      tasks,
    };
  });
}

describe('Phase 0060a: Working Days, Seed Weights & Pack Scheduler', () => {
  it('skips Sundays and company_holidays in addWorkingDays and snapForwardToWorkingDay', () => {
    const holidays = new Set(['2026-12-25', '2026-12-26']);
    // 2026-12-27 is Sunday; snapping 2026-12-25 (holiday Fri) jumps Fri -> Sat(hol) -> Sun(off) -> Mon 2026-12-28
    expect(snapForwardToWorkingDay('2026-12-25', holidays)).toBe('2026-12-28');
    // Adding 2 working days from Thursday 2026-12-24 skips Fri 25, Sat 26 (holidays) and Sun 27 -> Tue 2026-12-29
    expect(addWorkingDays('2026-12-24', 2, holidays)).toBe('2026-12-29');
    // Standard Saturday + 1 working day skips Sunday -> Monday
    expect(addWorkingDays('2026-12-19', 1)).toBe('2026-12-21');
  });

  it('derives active task default weights per pack summing to exact 100.00%', () => {
    for (const pack of GLOBAL_SYSTEM_PACKS) {
      const weights = deriveProportionalTaskWeights(pack.tasks);
      const sum = weights.reduce((acc, w) => acc.plus(new Decimal(w)), new Decimal(0));
      expect(sum.toFixed(2)).toBe('100.00');
    }
  });

  it('prunes C-02 and Z-01 on Extinguisher-only subset while summing milestone weights to 100.00%', () => {
    const allPacks = toPackInputs();
    const subset = allPacks.filter((p) =>
      ['PACK-COMMON', 'PACK-EXTINGUISHER', 'PACK-CLOSEOUT'].includes(p.code),
    );
    const preview = computePackSchedulePreview({
      selectedPacks: subset,
      anchorStartDate: '2026-12-20', // Sunday -> should snap to Monday 2026-12-21
      paceFactor: 1.0,
      holidays: new Set(),
      todayIst: '2026-12-19',
    });

    expect(preview.snappedStartDate).toBe('2026-12-21');
    const codes = new Set(preview.tasks.map((t) => t.code));
    expect(codes.has('C-02')).toBe(false);
    expect(codes.has('Z-01')).toBe(false);
    expect(codes.has('E-01')).toBe(true);
    expect(codes.has('Z-02')).toBe(true);
    expect(preview.skippedTasks.map((s) => s.code)).toEqual(['C-02', 'Z-01']);

    // Z-02 pruned Z-01 & A-06 cleanly, leaving E-03 as predecessor
    const z02 = preview.tasks.find((t) => t.code === 'Z-02')!;
    expect(z02.primaryPredecessorCode).toBe('E-03');

    // Milestone progress weights sum to exactly 100.00%
    const totalWeight = preview.milestones.reduce(
      (sum, m) => sum.plus(new Decimal(m.progressWeight)),
      new Decimal(0),
    );
    expect(totalWeight.toFixed(2)).toBe('100.00');

    // Flag hasPastTargetDates when anchorStartDate is backdated in past
    const backdatedPreview = computePackSchedulePreview({
      selectedPacks: subset,
      anchorStartDate: '2025-01-01',
      paceFactor: 1.0,
      holidays: new Set(),
      todayIst: '2026-12-19',
    });
    expect(backdatedPreview.hasPastTargetDates).toBe(true);
  });

  it('prunes Z-01 on Alarm-only subset and preserves system_hook progressSource', () => {
    const allPacks = toPackInputs();
    const subset = allPacks.filter((p) =>
      ['PACK-COMMON', 'PACK-ALARM', 'PACK-CLOSEOUT'].includes(p.code),
    );
    const preview = computePackSchedulePreview({
      selectedPacks: subset,
      anchorStartDate: '2026-12-21',
      paceFactor: 1.0,
      holidays: new Set(),
      todayIst: '2026-12-19',
    });

    const codes = new Set(preview.tasks.map((t) => t.code));
    expect(codes.has('C-02')).toBe(false);
    expect(codes.has('Z-01')).toBe(false);
    expect(codes.has('A-06')).toBe(true);
    const hookTasks = preview.tasks.filter((t) => t.progressSource === 'system_hook');
    expect(hookTasks.map((t) => t.code)).toEqual(['A-01', 'Z-03', 'Z-05', 'Z-06']);
  });
});

describe('Phase 0060b: Payment Schedule Decimal Splits & Normalization', () => {
  it('derives exact Cash/Non-Cash totals and allocates across rows with zero paise drift', () => {
    const splits = deriveContractSplits('1000001.00', '60.00', '40.00');
    expect(splits.confirmedCashTotal.toFixed(2)).toBe('400000.40');
    expect(splits.confirmedNonCashTotal.toFixed(2)).toBe('600000.60');
    expect(splits.confirmedCashTotal.plus(splits.confirmedNonCashTotal).toFixed(2)).toBe('1000001.00');

    const rows = allocateAmountsAcrossRows(
      ['33.33', '33.33', '33.34'],
      splits.originalContractValue,
      splits.confirmedNonCashTotal,
    );
    const sumAmount = rows.reduce((s, r) => s.plus(r.amount), new Decimal(0));
    const sumNonCash = rows.reduce((s, r) => s.plus(r.nonCashAmount), new Decimal(0));
    const sumCash = rows.reduce((s, r) => s.plus(r.cashAmount), new Decimal(0));

    expect(sumAmount.toFixed(2)).toBe('1000001.00');
    expect(sumNonCash.toFixed(2)).toBe('600000.60');
    expect(sumCash.toFixed(2)).toBe('400000.40');
    for (const r of rows) {
      expect(new Decimal(r.nonCashAmount).plus(r.cashAmount).toFixed(2)).toBe(r.amount);
    }
  });
});

describe('Phase 0060c: Item Category -> System Pack Mapping', () => {
  it('maps major MEP & fire protection categories accurately and defaults unknown to PACK-COMMON', () => {
    expect(resolvePackCodeForItemCategory('FIRE_PUMP')).toBe('PACK-PUMP');
    expect(resolvePackCodeForItemCategory('GI_PIPE_B')).toBe('PACK-HYDRANT');
    expect(resolvePackCodeForItemCategory('SPRINKLERS')).toBe('PACK-SPRINKLER');
    expect(resolvePackCodeForItemCategory('ADDRESSABLE_ALARM')).toBe('PACK-ALARM');
    expect(resolvePackCodeForItemCategory('EXTINGUISHERS')).toBe('PACK-EXTINGUISHER');
    expect(resolvePackCodeForItemCategory('HARDWARE')).toBe('PACK-COMMON');
    expect(resolvePackCodeForItemCategory(null)).toBe('PACK-COMMON');
    expect(resolvePackCodeForItemCategory('UNMAPPED_CUSTOM')).toBe('PACK-COMMON');
  });
});
