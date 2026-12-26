import { z } from 'zod';

export const siteTypeEnum = z.enum([
  'residential',
  'commercial',
  'industrial',
  'warehouse',
  'institutional',
  'mixed_use',
]);

export const siteLayoutStatusEnum = z.enum([
  'pending',
  'draft',
  'verified',
  'not_applicable',
]);

export const structureTypeEnum = z.enum([
  'tower',
  'wing',
  'block',
  'shed',
  'podium',
  'utility',
  'yard',
]);

export const floorTypeEnum = z.enum([
  'basement',
  'stilt',
  'lower_ground',
  'ground',
  'podium',
  'mezzanine',
  'typical',
  'refuge',
  'service',
  'terrace',
  'roof',
  'open_yard',
]);

export const siteLayoutParamsSchema = z.object({
  siteId: z.uuid(),
});

export const siteStructureParamsSchema = z.object({
  siteId: z.uuid(),
  structureId: z.uuid(),
});

export const siteFloorParamsSchema = z.object({
  siteId: z.uuid(),
  floorId: z.uuid(),
});

export const generateHighRiseLayoutSchema = z.object({
  mode: z.literal('high_rise'),
  baseName: z.string().trim().min(1).max(60).default('Tower'),
  count: z.coerce.number().int().min(1).max(20).default(1),
  namingStyle: z.enum(['alpha', 'numeric']).default('alpha'),
  structureType: structureTypeEnum.default('tower'),
  basements: z.coerce.number().int().min(0).max(5).default(0),
  hasStilt: z.boolean().default(false),
  hasGround: z.boolean().default(true),
  podiums: z.coerce.number().int().min(0).max(5).default(0),
  typicalFloors: z.coerce.number().int().min(0).max(80).default(1),
  refugeFloors: z.array(z.coerce.number().int().min(1).max(80)).max(20).default([]),
  hasTerrace: z.boolean().default(true),
  replaceExisting: z.boolean().default(false),
});

export const generateIndustrialLayoutSchema = z.object({
  mode: z.literal('industrial'),
  blocks: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(120),
        structureType: structureTypeEnum.default('shed'),
        floors: z.coerce.number().int().min(1).max(15).default(1),
        hasMezzanine: z.boolean().default(false),
        hasRoof: z.boolean().default(false),
      }),
    )
    .min(1)
    .max(30),
  replaceExisting: z.boolean().default(false),
});

export const explicitStructureFloorSchema = z.object({
  name: z.string().trim().min(1).max(120),
  floorType: floorTypeEnum.default('typical'),
  levelIndex: z.coerce.number().int().min(-20).max(1000),
});

export const generateExplicitLayoutSchema = z.object({
  mode: z.literal('explicit'),
  structures: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(120),
        structureType: structureTypeEnum.default('tower'),
        notes: z.string().trim().max(500).optional(),
        floors: z.array(explicitStructureFloorSchema).min(1).max(120),
      }),
    )
    .min(1)
    .max(30),
  replaceExisting: z.boolean().default(false),
});

export const generateSiteLayoutSchema = z.discriminatedUnion('mode', [
  generateHighRiseLayoutSchema,
  generateIndustrialLayoutSchema,
  generateExplicitLayoutSchema,
]);

export const createStructureSchema = z.object({
  name: z.string().trim().min(1).max(120),
  structureType: structureTypeEnum.default('tower'),
  notes: z.string().trim().max(500).optional(),
  sortOrder: z.coerce.number().int().min(1).max(1000).optional(),
  initialFloors: z.array(explicitStructureFloorSchema).max(120).optional(),
});

export const updateStructureSchema = z.object({
  expectedVersion: z.coerce.number().int().positive(),
  name: z.string().trim().min(1).max(120).optional(),
  structureType: structureTypeEnum.optional(),
  sortOrder: z.coerce.number().int().min(1).max(1000).optional(),
  status: z.enum(['active', 'archived']).optional(),
  notes: z.string().trim().max(500).nullable().optional(),
});

export const cloneStructureSchema = z.object({
  targetNames: z.array(z.string().trim().min(1).max(120)).min(1).max(20),
});

export const createFloorSchema = z.object({
  name: z.string().trim().min(1).max(120),
  floorType: floorTypeEnum.default('typical'),
  levelIndex: z.coerce.number().int().min(-20).max(1000),
  sortOrder: z.coerce.number().int().min(1).max(1000).optional(),
});

export const updateFloorSchema = z.object({
  expectedVersion: z.coerce.number().int().positive(),
  name: z.string().trim().min(1).max(120).optional(),
  floorType: floorTypeEnum.optional(),
  levelIndex: z.coerce.number().int().min(-20).max(1000).optional(),
  sortOrder: z.coerce.number().int().min(1).max(1000).optional(),
  status: z.enum(['active', 'archived']).optional(),
});

export const verifySiteLayoutSchema = z.object({
  status: z.enum(['verified', 'not_applicable']).default('verified'),
});

export type SiteType = z.infer<typeof siteTypeEnum>;
export type SiteLayoutStatus = z.infer<typeof siteLayoutStatusEnum>;
export type StructureType = z.infer<typeof structureTypeEnum>;
export type FloorType = z.infer<typeof floorTypeEnum>;
export type GenerateSiteLayoutInput = z.infer<typeof generateSiteLayoutSchema>;
export type CreateStructureInput = z.infer<typeof createStructureSchema>;
export type UpdateStructureInput = z.infer<typeof updateStructureSchema>;
export type CloneStructureInput = z.infer<typeof cloneStructureSchema>;
export type CreateFloorInput = z.infer<typeof createFloorSchema>;
export type UpdateFloorInput = z.infer<typeof updateFloorSchema>;
export type VerifySiteLayoutInput = z.infer<typeof verifySiteLayoutSchema>;

function ordinalFloorName(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th Floor`;
  switch (n % 10) {
    case 1:
      return `${n}st Floor`;
    case 2:
      return `${n}nd Floor`;
    case 3:
      return `${n}rd Floor`;
    default:
      return `${n}th Floor`;
  }
}

function alphaSuffix(index: number): string {
  // 0 -> A, 1 -> B ... 25 -> Z, 26 -> AA
  let n = index;
  let result = '';
  do {
    result = String.fromCharCode(65 + (n % 26)) + result;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return result;
}

export type PlannedFloor = {
  name: string;
  floorType: FloorType;
  levelIndex: number;
  sortOrder: number;
};

export type PlannedStructure = {
  name: string;
  structureType: StructureType;
  sortOrder: number;
  notes?: string;
  floors: PlannedFloor[];
};

export function buildGeneratedLayoutPlan(input: GenerateSiteLayoutInput): PlannedStructure[] {
  if (input.mode === 'explicit') {
    return input.structures.map((s, sIdx) => ({
      name: s.name.trim(),
      structureType: s.structureType,
      sortOrder: sIdx + 1,
      notes: s.notes,
      floors: s.floors.map((f, fIdx) => ({
        name: f.name.trim(),
        floorType: f.floorType,
        levelIndex: f.levelIndex,
        sortOrder: fIdx + 1,
      })),
    }));
  }

  if (input.mode === 'industrial') {
    return input.blocks.map((block, bIdx) => {
      const floors: PlannedFloor[] = [];
      let sortOrder = 1;
      floors.push({
        name: block.structureType === 'yard' ? 'Open Yard' : 'Ground Floor',
        floorType: block.structureType === 'yard' ? 'open_yard' : 'ground',
        levelIndex: 0,
        sortOrder: sortOrder++,
      });
      if (block.hasMezzanine) {
        floors.push({
          name: 'Mezzanine',
          floorType: 'mezzanine',
          levelIndex: 1,
          sortOrder: sortOrder++,
        });
      }
      const startUpper = block.hasMezzanine ? 2 : 1;
      for (let f = 1; f < block.floors; f++) {
        const levelNum = startUpper + f - 1;
        floors.push({
          name: ordinalFloorName(f),
          floorType: 'typical',
          levelIndex: levelNum,
          sortOrder: sortOrder++,
        });
      }
      if (block.hasRoof) {
        floors.push({
          name: 'Roof',
          floorType: 'roof',
          levelIndex: 999,
          sortOrder: sortOrder++,
        });
      }
      return {
        name: block.name.trim(),
        structureType: block.structureType,
        sortOrder: bIdx + 1,
        floors,
      };
    });
  }

  // high_rise mode
  const refugeSet = new Set(input.refugeFloors);
  const templateFloors: PlannedFloor[] = [];
  let sortOrder = 1;

  for (let b = input.basements; b >= 1; b--) {
    templateFloors.push({
      name: `Basement ${b}`,
      floorType: 'basement',
      levelIndex: -b,
      sortOrder: sortOrder++,
    });
  }
  if (input.hasStilt) {
    templateFloors.push({
      name: 'Stilt',
      floorType: 'stilt',
      levelIndex: 0,
      sortOrder: sortOrder++,
    });
  }
  if (input.hasGround) {
    templateFloors.push({
      name: 'Ground Floor',
      floorType: 'ground',
      levelIndex: 0,
      sortOrder: sortOrder++,
    });
  }
  for (let p = 1; p <= input.podiums; p++) {
    templateFloors.push({
      name: input.podiums === 1 ? 'Podium' : `Podium ${p}`,
      floorType: 'podium',
      levelIndex: p,
      sortOrder: sortOrder++,
    });
  }
  for (let f = 1; f <= input.typicalFloors; f++) {
    const isRefuge = refugeSet.has(f);
    templateFloors.push({
      name: isRefuge ? `${ordinalFloorName(f)} (Refuge)` : ordinalFloorName(f),
      floorType: isRefuge ? 'refuge' : 'typical',
      levelIndex: input.podiums + f,
      sortOrder: sortOrder++,
    });
  }
  if (input.hasTerrace) {
    templateFloors.push({
      name: 'Terrace',
      floorType: 'terrace',
      levelIndex: 999,
      sortOrder: sortOrder++,
    });
  }

  if (templateFloors.length === 0) {
    templateFloors.push({
      name: 'Ground Floor',
      floorType: 'ground',
      levelIndex: 0,
      sortOrder: 1,
    });
  }

  const base = input.baseName.trim();
  const structures: PlannedStructure[] = [];
  for (let i = 0; i < input.count; i++) {
    const suffix = input.namingStyle === 'numeric' ? String(i + 1) : alphaSuffix(i);
    const name = input.count === 1 && base.toLowerCase().includes(suffix.toLowerCase()) ? base : `${base} ${suffix}`;
    structures.push({
      name,
      structureType: input.structureType,
      sortOrder: i + 1,
      floors: templateFloors.map((fl) => ({ ...fl })),
    });
  }
  return structures;
}
