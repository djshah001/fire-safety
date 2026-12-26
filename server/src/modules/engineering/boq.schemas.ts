import { z } from 'zod';

const uuid = z.uuid();
const version = z.coerce.number().int().positive();
const decimal = z.string().trim().regex(/^\d{1,14}(?:\.\d{1,4})?$/, 'Enter a positive decimal with at most four decimal places.').refine((value) => Number(value) > 0, 'Value must be greater than zero.');
const nonNegativeDecimal = z.string().trim().regex(/^\d{1,14}(?:\.\d{1,4})?$/, 'Enter a non-negative decimal with at most four decimal places.');
const money = z.string().trim().regex(/^\d{1,16}(?:\.\d{1,2})?$/, 'Enter a non-negative amount with at most two decimal places.');
const markup = z.string().trim().regex(/^\d{1,3}(?:\.\d{1,4})?$/, 'Enter a percentage from 0 to 1000 with at most four decimal places.')
  .refine((value) => Number(value) <= 1000, 'Markup must not exceed 1000%.');

export const boqParamsSchema = z.object({ jobId: uuid, boqId: uuid });
export const boqLineParamsSchema = z.object({ jobId: uuid, boqId: uuid, lineId: uuid });
export const boqRevisionParamsSchema = z.object({ boqId: uuid });
export const boqRevisionLineParamsSchema = z.object({ boqId: uuid, lineId: uuid });

export const createBoqSchema = z.object({
  designRevisionId: uuid,
  sourceBoqRevisionId: uuid.optional(),
  templateId: uuid.optional(),
  startBlank: z.boolean().optional(),
  title: z.string().trim().min(2).max(200),
  changeSummary: z.string().trim().min(2).max(1_000),
});

export const boqQuantityInputSchema = z.object({
  quantity: decimal,
  expectedBoqVersion: version,
  expectedLineVersion: version,
});

export const estimateLineInputSchema = z.object({
  boqLineId: uuid.optional(),
  category: z.enum(['material', 'labour', 'transport', 'subcontracting', 'overhead', 'wastage', 'margin']),
  description: z.string().trim().min(2).max(300),
  quantity: decimal,
  unitRate: money,
  notes: z.string().trim().max(1_000).optional(),
  expectedBoqVersion: version,
  expectedLineVersion: version.optional(),
});
export const estimateLineUpdateSchema = estimateLineInputSchema.extend({ expectedLineVersion: version });

export const boqMarkupInputSchema = z.object({
  markupPercent: markup,
  expectedBoqVersion: version,
  expectedLineVersion: version,
}).strict();

export const boqReorderLinesSchema = z.object({
  expectedVersion: version,
  orderedLineIds: z.array(uuid).min(1).max(1_000).refine(
    (ids) => new Set(ids).size === ids.length,
    'Ordered line IDs must be unique.',
  ),
}).strict();

export const boqBatchQuantitiesSchema = z.object({
  expectedVersion: version,
  updates: z.array(z.object({
    lineId: uuid,
    quantity: nonNegativeDecimal,
  }).strict()).min(1).max(1_000).refine(
    (updates) => new Set(updates.map((u) => u.lineId)).size === updates.length,
    'Each BOQ line may appear once in a batch quantity update.',
  ),
}).strict();

export const boqApplyTemplateSchema = z.object({
  expectedVersion: version,
  templateId: uuid,
  mode: z.enum(['replace', 'append']),
}).strict();

const boqAddLineEntrySchema = z.object({
  itemId: uuid,
  section: z.string().trim().min(1).max(120).optional(),
  quantity: nonNegativeDecimal.optional(),
  drawingReference: z.string().trim().max(200).optional(),
  notes: z.string().trim().max(1_000).optional(),
}).strict();

export const boqAddLinesSchema = z.union([
  z.object({
    expectedVersion: version,
    items: z.array(boqAddLineEntrySchema).min(1).max(200),
  }).strict(),
  boqAddLineEntrySchema.extend({ expectedVersion: version }).strict(),
]);

export const boqBulkDeleteLinesSchema = z.object({
  expectedVersion: version,
  lineIds: z.array(uuid).min(1).max(1_000).refine(
    (ids) => new Set(ids).size === ids.length,
    'Line IDs must be unique.',
  ),
}).strict();

export const boqBulkDuplicateLinesSchema = boqBulkDeleteLinesSchema;

const boqBulkPatchSchema = z.object({
  sectionName: z.string().trim().min(1).max(120).optional(),
  quantity: nonNegativeDecimal.optional(),
}).strict();

export const boqBulkUpdateLinesSchema = z.object({
  expectedVersion: version,
  lineIds: z.array(uuid).min(1).max(1_000).refine(
    (ids) => new Set(ids).size === ids.length,
    'Line IDs must be unique.',
  ),
  patch: boqBulkPatchSchema.optional(),
  sectionName: z.string().trim().min(1).max(120).optional(),
  quantity: nonNegativeDecimal.optional(),
}).strict().superRefine((value, context) => {
  const sectionName = value.patch?.sectionName ?? value.sectionName;
  const quantity = value.patch?.quantity ?? value.quantity;
  if (sectionName === undefined && quantity === undefined) {
    context.addIssue({
      code: 'custom',
      path: ['patch'],
      message: 'Provide a section name or quantity to update.',
    });
  }
});

export const boqBulkMarkupSchema = z.object({
  expectedVersion: version,
  lineIds: z.array(uuid).min(1).max(2_000).refine(
    (ids) => new Set(ids).size === ids.length,
    'Line IDs must be unique.',
  ).optional(),
  sectionName: z.string().trim().min(1).max(120).optional(),
  markupPercent: markup,
}).strict();

export const boqReassignChainSchema = z.object({
  expectedVersion: version,
  costingUserId: uuid,
  purchaseHeadUserId: uuid,
  adminApproverUserId: uuid,
}).strict();

export const boqSyncLineEntrySchema = z.object({
  id: uuid.nullable().optional(),
  clientId: z.string().trim().min(1).max(120),
  parentClientId: z.string().trim().min(1).max(120).nullable(),
  sectionName: z.string().trim().max(120).optional(),
  itemId: uuid,
  description: z.string().trim().max(2_000).optional(),
  quantity: nonNegativeDecimal,
  unitId: uuid,
  lineVisibility: z.enum(['customer', 'internal_bundled']).default('customer'),
  notes: z.string().trim().max(1_000).nullable().optional(),
  sortOrder: z.coerce.number().int().min(0),
}).strict();

const sectionOrderSchema = z.array(z.string().trim().min(1).max(120)).max(200).nullable().optional();

export const boqTemplateSyncItemsSchema = z.object({
  rowVersion: version,
  sectionOrder: sectionOrderSchema,
  lines: z.array(boqSyncLineEntrySchema).min(1).max(1_000),
}).strict();

export const boqRevisionSyncLinesSchema = z.object({
  rowVersion: version,
  sectionOrder: sectionOrderSchema,
  lines: z.array(boqSyncLineEntrySchema).max(1_000),
}).strict();

export const versionInputSchema = z.object({ expectedVersion: version });
export const deleteLineSchema = z.object({ expectedBoqVersion: version, expectedLineVersion: version });
export const boqReviewSchema = z.object({
  decision: z.enum(['approved', 'returned']),
  reason: z.string().trim().max(1_000).optional(),
  expectedVersion: version,
}).superRefine((value, context) => {
  if (value.decision === 'returned' && !value.reason) context.addIssue({ code: 'custom', path: ['reason'], message: 'A return reason is required.' });
});

const templateCode = z
  .string()
  .trim()
  .min(2)
  .max(60)
  .regex(/^[A-Za-z0-9_-]+$/, 'Use letters, numbers, hyphens, or underscores only.')
  .transform((value) => value.toUpperCase());

const booleanQuery = z.preprocess(
  (val) => (val === 'true' ? true : val === 'false' ? false : val),
  z.boolean().optional(),
);

export const boqTemplateParamsSchema = z.object({ templateId: uuid });

export const boqTemplateListQuerySchema = z.object({
  search: z.string().trim().max(120).optional().transform((v) => v || undefined),
  sectorId: uuid.optional(),
  marketSector: uuid.optional(),
  purposeId: uuid.optional(),
  leadPurpose: uuid.optional(),
  status: z.enum(['draft', 'active', 'inactive']).optional(),
  isActive: booleanQuery,
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});

export const boqTemplateInputSchema = z.object({
  sectorId: uuid,
  purposeId: uuid.nullable().optional(),
  code: templateCode.optional(),
  name: z.string().trim().min(2).max(160),
  description: z.string().trim().max(2_000).nullable().optional(),
  sectionOrder: sectionOrderSchema,
  status: z.enum(['draft', 'active', 'inactive']).optional(),
  costingUserId: uuid.optional(),
  purchaseHeadUserId: uuid.optional(),
  adminApproverUserId: uuid.optional(),
  expectedVersion: version.optional(),
  items: z.array(
    z.object({
      clientId: z.string().trim().min(1).max(120).optional(),
      parentClientId: z.string().trim().min(1).max(120).nullable().optional(),
      lineVisibility: z.enum(['customer', 'internal_bundled']).optional(),
      itemId: uuid,
      section: z.string().trim().min(1).max(120).optional(),
      sectionName: z.string().trim().min(1).max(120).optional(),
      defaultQuantity: z.preprocess((v) => (typeof v === 'number' ? String(v) : v), decimal).optional(),
      notes: z.string().trim().max(500).nullable().optional(),
    }).transform((entry) => ({
      ...(entry.clientId !== undefined ? { clientId: entry.clientId } : {}),
      ...(entry.parentClientId !== undefined ? { parentClientId: entry.parentClientId } : {}),
      ...(entry.lineVisibility !== undefined ? { lineVisibility: entry.lineVisibility } : {}),
      itemId: entry.itemId,
      section: (entry.section ?? entry.sectionName ?? 'General').trim() || 'General',
      defaultQuantity: entry.defaultQuantity ?? '1.0000',
      notes: entry.notes ? entry.notes.trim() : null,
    })),
  ).min(1).max(1_000),
});

export const boqTemplateStatusSchema = z.object({
  status: z.enum(['draft', 'active', 'inactive']),
  expectedVersion: version,
});

export const boqTemplateCloneSchema = z.object({
  name: z.string().trim().min(2).max(160).optional(),
  code: templateCode.optional(),
}).default({});

export const itemCatalogQuerySchema = z.object({
  search: z.string().trim().max(120).optional().transform((v) => v || undefined),
  categoryId: uuid.optional(),
  familyId: uuid.optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(200).default(30),
});
