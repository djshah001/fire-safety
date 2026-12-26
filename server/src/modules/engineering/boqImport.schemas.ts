import { z } from 'zod';

const uuid = z.uuid();
const version = z.coerce.number().int().positive();
const nonNegativeDecimal = z
  .string()
  .trim()
  .regex(/^\d{1,14}(?:\.\d{1,4})?$/, 'Enter a non-negative decimal with at most four decimal places.');

export const boqImportParamsSchema = z.object({
  jobId: uuid,
  boqId: uuid,
});

export const boqImportSessionParamsSchema = z.object({
  jobId: uuid,
  boqId: uuid,
  importId: uuid,
});

export const boqImportResolveLineParamsSchema = z.object({
  jobId: uuid,
  boqId: uuid,
  lineId: uuid,
});

const colIndexNullable = z.number().int().min(0).max(199).nullable().optional();

export const boqImportColumnMappingSchema = z
  .object({
    slNoCol: colIndexNullable,
    codeCol: colIndexNullable,
    sectionCol: colIndexNullable,
    descriptionCol: z.number().int().min(0).max(199),
    unitCol: colIndexNullable,
    quantityCol: colIndexNullable,
    rateOnlyCol: colIndexNullable,
    notesCol: colIndexNullable,
  })
  .strict();

export const boqImportRemapSchema = z
  .object({
    sheetName: z.string().trim().min(1).max(120),
    headerRowIndex: z.number().int().min(1).max(500),
    columnMapping: boqImportColumnMappingSchema,
  })
  .strict();

export const boqImportRowOverrideSchema = z
  .object({
    sourceRowIndex: z.number().int().min(1).max(5_000),
    skip: z.boolean().optional(),
    itemId: uuid.nullable().optional(),
    createDraftCustom: z.boolean().optional(),
    unitId: uuid.nullable().optional(),
    rememberAlias: z.boolean().optional().default(false),
    quantity: nonNegativeDecimal.optional(),
    isRateOnly: z.boolean().optional(),
    tenderSectionPath: z.string().trim().min(1).max(400).optional(),
    tenderDescription: z.string().trim().min(1).max(2_000).optional(),
    tenderItemCode: z.string().trim().max(64).nullable().optional(),
    notes: z.string().trim().max(1_000).nullable().optional(),
  })
  .strict();

export const boqImportCommitSchema = z
  .object({
    expectedVersion: version,
    mode: z.enum(['append', 'replace']),
    createDraftCustomForUnmatched: z.boolean().default(false),
    acknowledgeDuplicate: z.boolean().default(false),
    fallbackCategoryId: uuid.optional(),
    rowOverrides: z.array(boqImportRowOverrideSchema).max(5_000).optional().default([]),
  })
  .strict();

export const resolveDraftItemSchema = z.discriminatedUnion('mode', [
  z
    .object({
      mode: z.literal('remap_master'),
      masterItemId: uuid,
      expectedBoqVersion: version.optional(),
    })
    .strict(),
  z
    .object({
      mode: z.literal('promote_to_master'),
      code: z
        .string()
        .trim()
        .min(2)
        .max(50)
        .regex(/^[A-Za-z0-9][A-Za-z0-9._/-]*$/, 'Item code may contain letters, digits, ., _, /, and -.'),
      name: z.string().trim().min(2).max(160),
      categoryId: uuid,
      familyId: uuid.optional(),
      unitId: uuid.optional(),
      specification: z.string().trim().min(2).max(2_000).optional(),
      expectedBoqVersion: version.optional(),
    })
    .strict(),
]);
