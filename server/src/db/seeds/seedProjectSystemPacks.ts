import { Decimal } from 'decimal.js';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { pathToFileURL } from 'node:url';
import { closeDatabase, db, type DatabaseExecutor } from '../../infrastructure/database/db.js';
import {
  projectSystemPacks,
  projectSystemPackTasks,
} from '../../infrastructure/database/schema/execution.js';

export type SeedPackTaskDef = {
  code: string;
  title: string;
  taskType: 'execution' | 'procurement' | 'quality_gate' | 'statutory' | 'closeout';
  defaultRole: 'site_engineer' | 'design' | 'purchase' | 'project_manager';
  durationDays: number;
  dependsOnTaskCodes?: string[];
  requiresPackCodes?: string[];
  requiredTestTypes?: string[];
  autoHookType?: 'pod_delivery' | 'site_return_accepted' | 'noc_accepted' | 'handover_certified';
  isExternalWait?: boolean;
  externalWaitParty?: 'client' | 'authority' | 'mep_contractor';
};

export type SeedPackDef = {
  code: string;
  name: string;
  description: string;
  isCore: boolean;
  version: number;
  orderIndex: number;
  tasks: SeedPackTaskDef[];
};

export const GLOBAL_SYSTEM_PACKS: readonly SeedPackDef[] = [
  {
    code: 'PACK-COMMON',
    name: 'Common Site Mobilization & Approvals',
    description:
      'Core site mobilization, client civil/power readiness, working shop drawings, and material submittals.',
    isCore: true,
    version: 1,
    orderIndex: 1,
    tasks: [
      {
        code: 'C-01',
        title: 'Site handover, safety induction, hot-work permits & store space',
        taskType: 'execution',
        defaultRole: 'site_engineer',
        durationDays: 3,
      },
      {
        code: 'C-02',
        title: 'Client readiness: water tank, pump room civil & 3-phase power',
        taskType: 'execution',
        defaultRole: 'site_engineer',
        durationDays: 5,
        dependsOnTaskCodes: ['C-01'],
        requiresPackCodes: ['PACK-PUMP', 'PACK-HYDRANT', 'PACK-SPRINKLER'],
        isExternalWait: true,
        externalWaitParty: 'client',
      },
      {
        code: 'C-03',
        title: 'Working shop drawings & authority drawing approval',
        taskType: 'statutory',
        defaultRole: 'design',
        durationDays: 7,
        dependsOnTaskCodes: ['C-01'],
        isExternalWait: true,
        externalWaitParty: 'authority',
      },
      {
        code: 'C-04',
        title: 'Material & brand submittal approval',
        taskType: 'procurement',
        defaultRole: 'purchase',
        durationDays: 4,
        dependsOnTaskCodes: ['C-03'],
      },
    ],
  },
  {
    code: 'PACK-PUMP',
    name: 'Fire Pump Room & Control Panel System',
    description:
      'Main electric, jockey & diesel fire pump positioning, headers, valves, control panel, cabling & dry run.',
    isCore: false,
    version: 1,
    orderIndex: 2,
    tasks: [
      {
        code: 'P-01',
        title: 'Material delivery (MIR -> DC -> POD): Pumps, Panel & Valves',
        taskType: 'procurement',
        defaultRole: 'purchase',
        durationDays: 10,
        dependsOnTaskCodes: ['C-04'],
        autoHookType: 'pod_delivery',
      },
      {
        code: 'P-02',
        title: 'Positioning & alignment of Main, Jockey & Diesel Fire Pumps',
        taskType: 'execution',
        defaultRole: 'site_engineer',
        durationDays: 4,
        dependsOnTaskCodes: ['C-02', 'P-01'],
      },
      {
        code: 'P-03',
        title: 'Suction/delivery header, Y-strainers, NRVs & butterfly valves',
        taskType: 'execution',
        defaultRole: 'site_engineer',
        durationDays: 5,
        dependsOnTaskCodes: ['P-02'],
      },
      {
        code: 'P-04',
        title: 'Fire Control Panel, battery/charger, pressure switches & gauges',
        taskType: 'execution',
        defaultRole: 'site_engineer',
        durationDays: 3,
        dependsOnTaskCodes: ['P-02'],
      },
      {
        code: 'P-05',
        title: 'Power/control cabling (pump to panel) & earthing',
        taskType: 'execution',
        defaultRole: 'site_engineer',
        durationDays: 3,
        dependsOnTaskCodes: ['P-04'],
      },
      {
        code: 'P-06',
        title: 'Pre-commissioning dry run, rotation & interlock checks',
        taskType: 'execution',
        defaultRole: 'site_engineer',
        durationDays: 2,
        dependsOnTaskCodes: ['P-03', 'P-05'],
      },
    ],
  },
  {
    code: 'PACK-HYDRANT',
    name: 'Fire Hydrant & Wet Riser System',
    description:
      'GI/MS ring mains, risers, valves, flushing & hydrostatic testing, painting, and hose boxes.',
    isCore: false,
    version: 1,
    orderIndex: 3,
    tasks: [
      {
        code: 'H-01',
        title: 'Material delivery (MIR -> DC -> POD): GI/MS Pipes, Valves & Hose Boxes',
        taskType: 'procurement',
        defaultRole: 'purchase',
        durationDays: 8,
        dependsOnTaskCodes: ['C-04'],
        autoHookType: 'pod_delivery',
      },
      {
        code: 'H-02',
        title: 'Core cutting & MS structural pipe supports/clamps',
        taskType: 'execution',
        defaultRole: 'site_engineer',
        durationDays: 5,
        dependsOnTaskCodes: ['C-01', 'H-01'],
      },
      {
        code: 'H-03',
        title: 'Ring main & vertical riser welding, jointing & anti-corrosive primer',
        taskType: 'execution',
        defaultRole: 'site_engineer',
        durationDays: 10,
        dependsOnTaskCodes: ['H-02'],
      },
      {
        code: 'H-04',
        title: 'Install Butterfly/Ball/Air Release Valves, Hydrant Valves & Fire Brigade Inlet',
        taskType: 'execution',
        defaultRole: 'site_engineer',
        durationDays: 4,
        dependsOnTaskCodes: ['H-03'],
      },
      {
        code: 'H-05',
        title: 'Hydrant pipeline flushing test',
        taskType: 'quality_gate',
        defaultRole: 'site_engineer',
        durationDays: 2,
        dependsOnTaskCodes: ['H-04'],
        requiredTestTypes: ['flushing'],
      },
      {
        code: 'H-06',
        title: 'Hydrant hydrostatic pressure test',
        taskType: 'quality_gate',
        defaultRole: 'site_engineer',
        durationDays: 2,
        dependsOnTaskCodes: ['H-05'],
        requiredTestTypes: ['hydrostatic_pressure'],
      },
      {
        code: 'H-07',
        title: 'Final Fire Red enamel painting & Hose Box / Hosepipe / Reel fitting',
        taskType: 'execution',
        defaultRole: 'site_engineer',
        durationDays: 4,
        dependsOnTaskCodes: ['H-06'],
      },
    ],
  },
  {
    code: 'PACK-SPRINKLER',
    name: 'Automatic Sprinkler System',
    description:
      'Sprinkler distribution piping, ICV/zone control valves, flushing & hydro tests, and sprinkler heads.',
    isCore: false,
    version: 1,
    orderIndex: 4,
    tasks: [
      {
        code: 'S-01',
        title: 'Material delivery (MIR -> DC -> POD): Sprinkler Pipes, Heads & ICV',
        taskType: 'procurement',
        defaultRole: 'purchase',
        durationDays: 8,
        dependsOnTaskCodes: ['C-04'],
        autoHookType: 'pod_delivery',
      },
      {
        code: 'S-02',
        title: 'Sprinkler branch piping, hangers, primer & zone control valve',
        taskType: 'execution',
        defaultRole: 'site_engineer',
        durationDays: 8,
        dependsOnTaskCodes: ['C-01', 'S-01'],
      },
      {
        code: 'S-03',
        title: 'Sprinkler line flushing test',
        taskType: 'quality_gate',
        defaultRole: 'site_engineer',
        durationDays: 2,
        dependsOnTaskCodes: ['S-02'],
        requiredTestTypes: ['flushing'],
      },
      {
        code: 'S-04',
        title: 'Sprinkler hydrostatic pressure & flow switch test',
        taskType: 'quality_gate',
        defaultRole: 'site_engineer',
        durationDays: 2,
        dependsOnTaskCodes: ['S-03'],
        requiredTestTypes: ['hydrostatic_pressure'],
      },
      {
        code: 'S-05',
        title: 'Final Fire Red painting & sprinkler head / rosette plate installation',
        taskType: 'execution',
        defaultRole: 'site_engineer',
        durationDays: 4,
        dependsOnTaskCodes: ['S-04'],
      },
    ],
  },
  {
    code: 'PACK-ALARM',
    name: 'Fire Detection & Alarm System (FACP)',
    description:
      'FRLS cabling, detectors, MCPs/hooters, FACP programming, third-party integration & acoustic/loop tests.',
    isCore: false,
    version: 1,
    orderIndex: 5,
    tasks: [
      {
        code: 'A-01',
        title: 'Material delivery (MIR -> DC -> POD): FRLS Cable, Detectors & FACP',
        taskType: 'procurement',
        defaultRole: 'purchase',
        durationDays: 7,
        dependsOnTaskCodes: ['C-04'],
        autoHookType: 'pod_delivery',
      },
      {
        code: 'A-02',
        title: '2-core armoured/FRLS cabling & conduiting',
        taskType: 'execution',
        defaultRole: 'site_engineer',
        durationDays: 6,
        dependsOnTaskCodes: ['C-01', 'A-01'],
      },
      {
        code: 'A-03',
        title: 'Install Smoke/Heat Detectors, MCPs, Hooters & PA Speakers',
        taskType: 'execution',
        defaultRole: 'site_engineer',
        durationDays: 5,
        dependsOnTaskCodes: ['A-02'],
      },
      {
        code: 'A-04',
        title: 'Install, terminate & program Main Fire Alarm Panel (FACP)',
        taskType: 'execution',
        defaultRole: 'site_engineer',
        durationDays: 3,
        dependsOnTaskCodes: ['A-03'],
      },
      {
        code: 'A-05',
        title: 'Third-party integration: AHU shutdown, lift recall & PA interface',
        taskType: 'execution',
        defaultRole: 'site_engineer',
        durationDays: 3,
        dependsOnTaskCodes: ['A-04'],
        isExternalWait: true,
        externalWaitParty: 'mep_contractor',
      },
      {
        code: 'A-06',
        title: 'Loop insulation, smoke response & sounder dB tests',
        taskType: 'quality_gate',
        defaultRole: 'site_engineer',
        durationDays: 2,
        dependsOnTaskCodes: ['A-05'],
        requiredTestTypes: [
          'insulation_resistance',
          'smoke_detector_response',
          'sounder_db_level',
        ],
      },
    ],
  },
  {
    code: 'PACK-EXTINGUISHER',
    name: 'Portable Fire Extinguishers & Safety Signages',
    description:
      'Delivery and installation of ABC/CO2/Foam extinguishers and photoluminescent safety signages.',
    isCore: false,
    version: 1,
    orderIndex: 6,
    tasks: [
      {
        code: 'E-01',
        title: 'Material delivery (MIR -> DC -> POD): Extinguishers & Signages',
        taskType: 'procurement',
        defaultRole: 'purchase',
        durationDays: 5,
        dependsOnTaskCodes: ['C-04'],
        autoHookType: 'pod_delivery',
      },
      {
        code: 'E-02',
        title: 'Mounting of ABC, CO2, and Foam Extinguishers with brackets',
        taskType: 'execution',
        defaultRole: 'site_engineer',
        durationDays: 2,
        dependsOnTaskCodes: ['C-01', 'E-01'],
      },
      {
        code: 'E-03',
        title: 'Installation of photoluminescent Fire Safety & Exit Signages',
        taskType: 'execution',
        defaultRole: 'site_engineer',
        durationDays: 2,
        dependsOnTaskCodes: ['E-01'],
      },
    ],
  },
  {
    code: 'PACK-CLOSEOUT',
    name: 'Testing, Fire NOC & Handover Closeout',
    description:
      'Integrated pump flow trial, final punch closure, site stock return, Fire NOC, and operational handover.',
    isCore: true,
    version: 1,
    orderIndex: 7,
    tasks: [
      {
        code: 'Z-01',
        title: 'Integrated Pump Flow/Head & auto cut-in/cut-out trial',
        taskType: 'quality_gate',
        defaultRole: 'site_engineer',
        durationDays: 2,
        dependsOnTaskCodes: ['P-06', 'H-06', 'S-04'],
        requiresPackCodes: ['PACK-PUMP'],
        requiredTestTypes: ['pump_flow_head'],
      },
      {
        code: 'Z-02',
        title: 'Final Quality Inspection & Punch List closure + retests',
        taskType: 'closeout',
        defaultRole: 'site_engineer',
        durationDays: 4,
        dependsOnTaskCodes: ['Z-01', 'A-06', 'E-03'],
      },
      {
        code: 'Z-03',
        title: 'Return leftover SITE stock to MAIN Store (RTN)',
        taskType: 'closeout',
        defaultRole: 'site_engineer',
        durationDays: 2,
        dependsOnTaskCodes: ['Z-02'],
        autoHookType: 'site_return_accepted',
      },
      {
        code: 'Z-04',
        title: 'Client operator training, As-Built Drawings & O&M Manual',
        taskType: 'closeout',
        defaultRole: 'site_engineer',
        durationDays: 2,
        dependsOnTaskCodes: ['Z-02'],
      },
      {
        code: 'Z-05',
        title: 'Fire Department Inspection, Clearance & Fire NOC',
        taskType: 'statutory',
        defaultRole: 'project_manager',
        durationDays: 10,
        dependsOnTaskCodes: ['Z-02'],
        isExternalWait: true,
        externalWaitParty: 'authority',
        autoHookType: 'noc_accepted',
      },
      {
        code: 'Z-06',
        title: 'Practical Completion Certificate, Operational Handover & DLP Start',
        taskType: 'closeout',
        defaultRole: 'project_manager',
        durationDays: 2,
        dependsOnTaskCodes: ['Z-04', 'Z-05'],
        autoHookType: 'handover_certified',
      },
    ],
  },
];

/**
 * Derives proportional task weights (`default_weightage`) from `durationDays`
 * so active tasks in a pack sum to exactly `100.00%` using `decimal.js`.
 */
export function deriveProportionalTaskWeights(
  tasks: ReadonlyArray<{ durationDays: number }>,
): string[] {
  if (tasks.length === 0) return [];
  const totalDays = tasks.reduce(
    (sum, t) => sum.plus(new Decimal(t.durationDays)),
    new Decimal(0),
  );
  if (totalDays.lte(0)) {
    throw new Error('Pack tasks must have positive total durationDays.');
  }

  const weights: string[] = [];
  let running = new Decimal(0);
  for (let i = 0; i < tasks.length; i++) {
    if (i === tasks.length - 1) {
      weights.push(
        new Decimal(100)
          .minus(running)
          .toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
          .toFixed(2),
      );
    } else {
      const w = new Decimal(tasks[i]!.durationDays)
        .mul(100)
        .div(totalDays)
        .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      running = running.plus(w);
      weights.push(w.toFixed(2));
    }
  }
  return weights;
}

/**
 * Idempotent versioned upsert of the 7 global Project System Packs (`company_id IS NULL`).
 * Never hard-deletes tasks referenced by applied projects; removed task codes are marked `isActive = false`.
 */
export async function seedProjectSystemPacks(
  executor: DatabaseExecutor = db,
): Promise<{ packsProcessed: number; tasksUpserted: number }> {
  let packsProcessed = 0;
  let tasksUpserted = 0;
  const now = new Date();

  for (const packDef of GLOBAL_SYSTEM_PACKS) {
    const [existingPack] = await executor
      .select()
      .from(projectSystemPacks)
      .where(
        and(
          isNull(projectSystemPacks.companyId),
          eq(projectSystemPacks.code, packDef.code),
        ),
      )
      .limit(1);

    let packId: string;
    if (!existingPack) {
      const [inserted] = await executor
        .insert(projectSystemPacks)
        .values({
          companyId: null,
          clonedFromPackId: null,
          code: packDef.code,
          name: packDef.name,
          description: packDef.description,
          isCore: packDef.isCore,
          isActive: true,
          version: packDef.version,
          orderIndex: packDef.orderIndex,
          createdAt: now,
          updatedAt: now,
        })
        .returning({ id: projectSystemPacks.id });
      packId = inserted!.id;
    } else {
      packId = existingPack.id;
      await executor
        .update(projectSystemPacks)
        .set({
          name: packDef.name,
          description: packDef.description,
          isCore: packDef.isCore,
          isActive: true,
          version: Math.max(existingPack.version, packDef.version),
          orderIndex: packDef.orderIndex,
          updatedAt: now,
        })
        .where(eq(projectSystemPacks.id, packId));
    }

    const weights = deriveProportionalTaskWeights(packDef.tasks);
    const activeCodes = new Set<string>();

    for (let idx = 0; idx < packDef.tasks.length; idx++) {
      const t = packDef.tasks[idx]!;
      const weight = weights[idx]!;
      activeCodes.add(t.code);

      await executor
        .insert(projectSystemPackTasks)
        .values({
          packId,
          code: t.code,
          title: t.title,
          taskType: t.taskType,
          defaultRole: t.defaultRole,
          durationDays: t.durationDays,
          orderIndex: idx + 1,
          dependsOnTaskCodes: t.dependsOnTaskCodes ?? [],
          requiresPackCodes: t.requiresPackCodes ?? [],
          defaultWeightage: weight,
          requiredTestTypes: t.requiredTestTypes ?? [],
          autoHookType: t.autoHookType ?? null,
          isExternalWait: Boolean(t.isExternalWait),
          externalWaitParty: t.externalWaitParty ?? null,
          isActive: true,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [projectSystemPackTasks.packId, projectSystemPackTasks.code],
          set: {
            title: t.title,
            taskType: t.taskType,
            defaultRole: t.defaultRole,
            durationDays: t.durationDays,
            orderIndex: idx + 1,
            dependsOnTaskCodes: t.dependsOnTaskCodes ?? [],
            requiresPackCodes: t.requiresPackCodes ?? [],
            defaultWeightage: weight,
            requiredTestTypes: t.requiredTestTypes ?? [],
            autoHookType: t.autoHookType ?? null,
            isExternalWait: Boolean(t.isExternalWait),
            externalWaitParty: t.externalWaitParty ?? null,
            isActive: true,
            updatedAt: now,
          },
        });
      tasksUpserted++;
    }

    const existingTasks = await executor
      .select({ id: projectSystemPackTasks.id, code: projectSystemPackTasks.code })
      .from(projectSystemPackTasks)
      .where(eq(projectSystemPackTasks.packId, packId));

    const removedIds = existingTasks
      .filter((row) => !activeCodes.has(row.code))
      .map((row) => row.id);
    if (removedIds.length > 0) {
      await executor
        .update(projectSystemPackTasks)
        .set({ isActive: false, updatedAt: now })
        .where(inArray(projectSystemPackTasks.id, removedIds));
    }

    packsProcessed++;
  }

  return { packsProcessed, tasksUpserted };
}

const invokedDirectly =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (invokedDirectly) {
  seedProjectSystemPacks()
    .then((res) => {
      console.log(
        `Seeded ${res.packsProcessed} global project system packs (${res.tasksUpserted} tasks).`,
      );
    })
    .catch((err) => {
      console.error('Failed to seed project system packs:', err);
      process.exitCode = 1;
    })
    .finally(() => closeDatabase());
}
