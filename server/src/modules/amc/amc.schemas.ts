import { z } from 'zod';

const isoDateRegex = /^\d{4}-\d{2}-\d{2}$/;
const signatureDataUrlRegex =
  /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;

const paginationQuery = {
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  sort: z.string().trim().max(40).optional(),
  direction: z.enum(['asc', 'desc']).default('desc'),
  search: z.string().trim().max(120).optional(),
};

export const listContractsQuerySchema = z.object({
  ...paginationQuery,
  status: z
    .enum(['draft', 'active', 'expired', 'renewed', 'cancelled'])
    .optional(),
  contractType: z.enum(['comprehensive', 'non_comprehensive']).optional(),
  customerId: z.string().uuid().optional(),
  sourceProjectId: z.string().uuid().optional(),
});

export const listVisitsQuerySchema = z.object({
  ...paginationQuery,
  amcContractId: z.string().uuid().optional(),
  status: z
    .enum([
      'scheduled',
      'in_progress',
      'completed',
      'verified',
      'missed',
      'cancelled',
    ])
    .optional(),
  technicianUserId: z.string().uuid().optional(),
});

export const listTicketsQuerySchema = z.object({
  ...paginationQuery,
  amcContractId: z.string().uuid().optional(),
  status: z
    .enum([
      'open',
      'assigned',
      'in_progress',
      'resolved',
      'closed',
      'cancelled',
    ])
    .optional(),
  priority: z.enum(['low', 'medium', 'high', 'critical']).optional(),
});

export const stockAvailabilityQuerySchema = z.object({
  warehouseId: z.string().uuid(),
  itemId: z.string().uuid(),
});

export const createAmcAssetInputSchema = z.object({
  itemId: z.string().uuid().optional().nullable(),
  assetName: z.string().trim().min(1).max(240),
  assetCategory: z
    .enum([
      'hydrant_piping',
      'fire_alarm',
      'sprinkler_system',
      'fire_pump',
      'extinguishers',
      'general',
    ])
    .default('general'),
  brandMake: z.string().trim().max(120).optional().nullable(),
  modelSerialNo: z.string().trim().max(160).optional().nullable(),
  locationTag: z.string().trim().max(200).optional().nullable(),
  quantity: z.coerce.number().positive().default(1),
  warrantyEndDate: z
    .string()
    .regex(isoDateRegex)
    .optional()
    .nullable(),
  nextRefillOrHydrotestDate: z
    .string()
    .regex(isoDateRegex)
    .optional()
    .nullable(),
});

export const updateAmcAssetInputSchema = createAmcAssetInputSchema
  .partial()
  .extend({
    status: z.enum(['active', 'decommissioned']).optional(),
  });

export const createAmcContractSchema = z
  .object({
    customerId: z.string().uuid(),
    siteId: z.string().uuid(),
    sourceProjectId: z.string().uuid().optional().nullable(),
    contractType: z.enum(['comprehensive', 'non_comprehensive']),
    startDate: z.string().regex(isoDateRegex),
    endDate: z.string().regex(isoDateRegex),
    visitFrequency: z.enum(['monthly', 'quarterly', 'half_yearly']),
    billingFrequency: z.enum(['upfront', 'quarterly', 'half_yearly']),
    contractValue: z
      .union([z.string(), z.number()])
      .transform((v) => String(v).trim())
      .refine(
        (v) => /^\d+(\.\d{1,2})?$/.test(v) && Number(v) >= 0,
        'Enter a valid non-negative contract value.',
      ),
    currency: z.string().regex(/^[A-Z]{3}$/).default('INR'),
    assignedManagerUserId: z.string().uuid().optional(),
    defaultTechnicianUserId: z.string().uuid().optional().nullable(),
    termsNotes: z.string().trim().max(4000).optional().nullable(),
    assets: z.array(createAmcAssetInputSchema).max(200).default([]),
  })
  .refine((v) => v.endDate > v.startDate, {
    message: 'End date must be strictly after start date.',
    path: ['endDate'],
  });

export const createAmcFromProjectSchema = z
  .object({
    contractType: z.enum(['comprehensive', 'non_comprehensive']),
    startDate: z.string().regex(isoDateRegex),
    endDate: z.string().regex(isoDateRegex),
    visitFrequency: z.enum(['monthly', 'quarterly', 'half_yearly']),
    billingFrequency: z.enum(['upfront', 'quarterly', 'half_yearly']),
    contractValue: z
      .union([z.string(), z.number()])
      .transform((v) => String(v).trim())
      .refine(
        (v) => /^\d+(\.\d{1,2})?$/.test(v) && Number(v) >= 0,
        'Enter a valid non-negative contract value.',
      ),
    currency: z.string().regex(/^[A-Z]{3}$/).default('INR'),
    assignedManagerUserId: z.string().uuid().optional(),
    defaultTechnicianUserId: z.string().uuid().optional().nullable(),
    termsNotes: z.string().trim().max(4000).optional().nullable(),
    assets: z.array(createAmcAssetInputSchema).max(200).optional(),
  })
  .refine((v) => v.endDate > v.startDate, {
    message: 'End date must be strictly after start date.',
    path: ['endDate'],
  });

export const updateAmcContractSchema = z.object({
  contractType: z.enum(['comprehensive', 'non_comprehensive']).optional(),
  startDate: z.string().regex(isoDateRegex).optional(),
  endDate: z.string().regex(isoDateRegex).optional(),
  visitFrequency: z.enum(['monthly', 'quarterly', 'half_yearly']).optional(),
  billingFrequency: z.enum(['upfront', 'quarterly', 'half_yearly']).optional(),
  contractValue: z
    .union([z.string(), z.number()])
    .transform((v) => String(v).trim())
    .refine(
      (v) => /^\d+(\.\d{1,2})?$/.test(v) && Number(v) >= 0,
      'Enter a valid non-negative contract value.',
    )
    .optional(),
  assignedManagerUserId: z.string().uuid().optional(),
  defaultTechnicianUserId: z.string().uuid().optional().nullable(),
  termsNotes: z.string().trim().max(4000).optional().nullable(),
  expectedVersion: z.coerce.number().int().positive().optional(),
});

export const activateAmcContractSchema = z.object({
  expectedVersion: z.coerce.number().int().positive().optional(),
});

export const cancelAmcContractSchema = z.object({
  reason: z.string().trim().min(3).max(1000),
  forceCancel: z.boolean().optional().default(false),
  expectedVersion: z.coerce.number().int().positive().optional(),
});

export const renewAmcContractSchema = z
  .object({
    startDate: z.string().regex(isoDateRegex).optional(),
    endDate: z.string().regex(isoDateRegex).optional(),
    contractType: z.enum(['comprehensive', 'non_comprehensive']).optional(),
    visitFrequency: z.enum(['monthly', 'quarterly', 'half_yearly']).optional(),
    billingFrequency: z.enum(['upfront', 'quarterly', 'half_yearly']).optional(),
    contractValue: z
      .union([z.string(), z.number()])
      .transform((v) => String(v).trim())
      .refine(
        (v) => /^\d+(\.\d{1,2})?$/.test(v) && Number(v) >= 0,
        'Enter a valid non-negative contract value.',
      )
      .optional(),
    termsNotes: z.string().trim().max(4000).optional().nullable(),
  })
  .refine(
    (v) => !v.startDate || !v.endDate || v.endDate > v.startDate,
    'End date must be strictly after start date.',
  );

export const createRenewalLeadSchema = z.object({
  inquiryName: z.string().trim().min(3).max(160).optional(),
  serviceCategoryId: z.string().uuid().optional(),
  purposeId: z.string().uuid().optional(),
  sectorId: z.string().uuid().optional(),
  ownerUserId: z.string().uuid().optional(),
  phone: z.string().trim().max(30).optional().nullable(),
  email: z.string().trim().email().max(254).optional().nullable(),
  notes: z.string().trim().max(1000).optional(),
});

export const assignVisitSchema = z.object({
  assignedTechnicianUserId: z.string().uuid(),
  scheduledDate: z.string().regex(isoDateRegex).optional(),
  checklistTemplateId: z.string().uuid().optional().nullable(),
  expectedVersion: z.coerce.number().int().positive().optional(),
});

export const startVisitSchema = z.object({
  expectedVersion: z.coerce.number().int().positive().optional(),
});

export const returnVisitSchema = z.object({
  rejectionRemarks: z.string().trim().min(3).max(2000),
  expectedVersion: z.coerce.number().int().positive().optional(),
});

export const cancelVisitSchema = z.object({
  reason: z.string().trim().min(3).max(1000),
  expectedVersion: z.coerce.number().int().positive().optional(),
});

export const visitChecklistItemSchema = z.object({
  itemKey: z.string().trim().min(1).max(80),
  sectionKey: z.string().trim().max(80).optional().nullable(),
  sectionTitle: z.string().trim().max(160).optional().nullable(),
  itemType: z
    .enum(['boolean_status', 'numeric_reading', 'select', 'text'])
    .optional(),
  title: z.string().trim().min(1).max(240),
  status: z.enum(['pass', 'fail', 'na']),
  numericValue: z.number().finite().optional().nullable(),
  unit: z.string().trim().max(30).optional().nullable(),
  minValue: z.number().finite().optional().nullable(),
  maxValue: z.number().finite().optional().nullable(),
  selectedOption: z.string().trim().max(120).optional().nullable(),
  outOfRange: z.boolean().optional(),
  isMandatory: z.boolean().optional(),
  requirePhotoOnFail: z.boolean().optional(),
  remarks: z.string().trim().max(500).optional().nullable(),
});

export const INVALID_CHECKLIST_JSON_SENTINEL = '__INVALID_CHECKLIST_JSON__';

export const completeVisitSchema = z.object({
  actualVisitDate: z.string().regex(isoDateRegex).optional(),
  checklistTemplateId: z.string().uuid().optional().nullable(),
  checklistResults: z
    .preprocess((val) => {
      if (typeof val === 'string') {
        const trimmed = val.trim();
        if (!trimmed) return [];
        try {
          return JSON.parse(trimmed);
        } catch {
          return INVALID_CHECKLIST_JSON_SENTINEL;
        }
      }
      return val;
    }, z.array(visitChecklistItemSchema).max(200))
    .default([]),
  findingsSummary: z.string().trim().min(3).max(4000),
  clientSignatoryName: z.string().trim().min(2).max(160),
  clientSignatureDataUrl: z
    .string()
    .max(300_000)
    .regex(signatureDataUrlRegex, 'Invalid client signature image data URL.')
    .optional()
    .nullable(),
  clientRemarks: z.string().trim().max(2000).optional().nullable(),
  expectedVersion: z.coerce.number().int().positive().optional(),
});

export const verifyVisitSchema = z.object({
  expectedVersion: z.coerce.number().int().positive().optional(),
});

export const createTicketSchema = z.object({
  amcContractId: z.string().uuid(),
  assetId: z.string().uuid().optional().nullable(),
  priority: z.enum(['low', 'medium', 'high', 'critical']).default('medium'),
  reportedByName: z.string().trim().min(2).max(160),
  issueDescription: z.string().trim().min(5).max(4000),
  assignedTechnicianUserId: z.string().uuid().optional().nullable(),
});

export const createTicketFromVisitSchema = z.object({
  assetId: z.string().uuid().optional().nullable(),
  priority: z.enum(['low', 'medium', 'high', 'critical']).default('high'),
  reportedByName: z.string().trim().min(2).max(160).optional(),
  issueDescription: z.string().trim().min(5).max(4000).optional(),
  assignedTechnicianUserId: z.string().uuid().optional().nullable(),
});

export const assignTicketSchema = z.object({
  assignedTechnicianUserId: z.string().uuid(),
  expectedVersion: z.coerce.number().int().positive().optional(),
});

export const startTicketSchema = z.object({
  expectedVersion: z.coerce.number().int().positive().optional(),
});

export const cancelTicketSchema = z.object({
  reason: z.string().trim().min(3).max(1000),
  expectedVersion: z.coerce.number().int().positive().optional(),
});

export const resolveTicketSchema = z.object({
  rootCause: z.string().trim().min(3).max(2000),
  resolutionNotes: z.string().trim().min(3).max(4000),
  clientSignatoryName: z.string().trim().max(160).optional().nullable(),
  expectedVersion: z.coerce.number().int().positive().optional(),
});

export const closeTicketSchema = z.object({
  expectedVersion: z.coerce.number().int().positive().optional(),
});

export const consumeSpareSchema = z
  .object({
    amcContractId: z.string().uuid(),
    visitId: z.string().uuid().optional().nullable(),
    ticketId: z.string().uuid().optional().nullable(),
    warehouseId: z.string().uuid(),
    itemId: z.string().uuid(),
    brandOfferingId: z.string().uuid().optional().nullable(),
    quantity: z
      .union([z.string(), z.number()])
      .transform((v) => String(v).trim())
      .refine(
        (v) => /^\d+(\.\d{1,4})?$/.test(v) && Number(v) > 0,
        'Enter a positive spare quantity.',
      ),
    unitRate: z
      .union([z.string(), z.number()])
      .transform((v) => String(v).trim())
      .refine(
        (v) => /^\d+(\.\d{1,2})?$/.test(v) && Number(v) >= 0,
        'Enter a valid non-negative unit rate.',
      )
      .optional(),
  })
  .refine(
    (v) => {
      const hasVisit = Boolean(v.visitId);
      const hasTicket = Boolean(v.ticketId);
      return hasVisit !== hasTicket;
    },
    {
      message:
        'Provide either visitId or ticketId (never both) when consuming spare parts.',
      path: ['visitId'],
    },
  );

export const returnSpareSchema = z.object({
  reason: z.string().trim().min(3).max(1000),
});

// ==========================================
// AMC Checklist Templates
// ==========================================

export const amcChecklistCategoryEnum = z.enum([
  'hydrant_piping',
  'fire_alarm',
  'sprinkler_system',
  'fire_pump',
  'extinguishers',
  'general',
]);

export const amcChecklistModuleScopeEnum = z.enum([
  'amc_pm',
  'both',
  'quality_inspection',
]);

export const amcChecklistItemTypeEnum = z.enum([
  'boolean_status',
  'numeric_reading',
  'select',
  'text',
]);

export const amcChecklistTemplateItemInputSchema = z
  .object({
    itemKey: z
      .string()
      .trim()
      .min(1, 'Check key is required.')
      .max(80)
      .regex(
        /^[a-zA-Z0-9_.-]+$/,
        'Check key may only contain letters, numbers, _, -, or .',
      ),
    sectionKey: z.string().trim().min(1, 'Section key is required.').max(80),
    sectionTitle: z
      .string()
      .trim()
      .min(1, 'Section title is required.')
      .max(160),
    itemType: amcChecklistItemTypeEnum.default('boolean_status'),
    title: z.string().trim().min(2, 'Check title is required.').max(240),
    description: z.string().trim().max(500).optional(),
    acceptanceCriteria: z
      .string()
      .trim()
      .min(1, 'Acceptance criteria is required.')
      .max(500),
    unit: z.string().trim().max(30).optional(),
    minValue: z.coerce.number().finite().optional().nullable(),
    maxValue: z.coerce.number().finite().optional().nullable(),
    options: z.array(z.string().trim().min(1).max(120)).max(25).optional(),
    isMandatory: z.boolean().default(true),
    requirePhotoOnFail: z.boolean().default(false),
  })
  .superRefine((item, ctx) => {
    if (
      item.itemType === 'numeric_reading' &&
      item.minValue !== undefined &&
      item.minValue !== null &&
      item.maxValue !== undefined &&
      item.maxValue !== null &&
      item.minValue > item.maxValue
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Minimum reading cannot exceed maximum reading.',
        path: ['maxValue'],
      });
    }
    if (item.itemType === 'select') {
      const cleaned = (item.options ?? []).map((o) => o.trim()).filter(Boolean);
      if (cleaned.length === 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Select checks require at least one dropdown option.',
          path: ['options'],
        });
      }
    }
  });

function validateUniqueItemKeys(
  items: Array<z.infer<typeof amcChecklistTemplateItemInputSchema>>,
  ctx: z.RefinementCtx,
) {
  const seen = new Set<string>();
  items.forEach((it, idx) => {
    const key = it.itemKey.trim().toLowerCase();
    if (seen.has(key)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Duplicate check key "${it.itemKey}". Each check key must be unique within a template.`,
        path: [idx, 'itemKey'],
      });
    }
    seen.add(key);
  });
}

export const listChecklistTemplatesQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  search: z.string().trim().max(120).optional(),
  category: amcChecklistCategoryEnum.optional(),
  moduleScope: amcChecklistModuleScopeEnum.optional(),
  status: z.enum(['active', 'inactive']).optional(),
});

export const createAmcChecklistTemplateSchema = z.object({
  code: z
    .string()
    .trim()
    .max(50)
    .regex(
      /^[A-Za-z0-9_-]*$/,
      'Template code may only contain letters, numbers, hyphens, and underscores.',
    )
    .optional()
    .or(z.literal('')),
  title: z.string().trim().min(3, 'Title must be at least 3 characters.').max(200),
  category: amcChecklistCategoryEnum.default('general'),
  moduleScope: amcChecklistModuleScopeEnum.default('amc_pm'),
  description: z.string().trim().max(1000).optional().nullable(),
  isActive: z.boolean().default(true),
  items: z
    .array(amcChecklistTemplateItemInputSchema)
    .min(1, 'At least one checklist item is required.')
    .max(200)
    .superRefine(validateUniqueItemKeys),
});

export const updateAmcChecklistTemplateSchema = z.object({
  code: z
    .string()
    .trim()
    .min(2)
    .max(50)
    .regex(
      /^[A-Za-z0-9_-]+$/,
      'Template code may only contain letters, numbers, hyphens, and underscores.',
    )
    .optional(),
  title: z.string().trim().min(3).max(200).optional(),
  category: amcChecklistCategoryEnum.optional(),
  moduleScope: amcChecklistModuleScopeEnum.optional(),
  description: z.string().trim().max(1000).optional().nullable(),
  isActive: z.boolean().optional(),
  items: z
    .array(amcChecklistTemplateItemInputSchema)
    .min(1, 'At least one checklist item is required.')
    .max(200)
    .superRefine(validateUniqueItemKeys)
    .optional(),
  expectedVersion: z.coerce.number().int().positive().optional(),
});

export const toggleAmcChecklistTemplateStatusSchema = z.object({
  isActive: z.boolean(),
  expectedVersion: z.coerce.number().int().positive().optional(),
});
