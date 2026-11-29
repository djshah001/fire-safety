import { z } from 'zod';

const isoDateRegex = /^\d{4}-\d{2}-\d{2}$/;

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
  .refine((v) => v.endDate >= v.startDate, {
    message: 'End date must be on or after start date.',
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
  })
  .refine((v) => v.endDate >= v.startDate, {
    message: 'End date must be on or after start date.',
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
    (v) => !v.startDate || !v.endDate || v.endDate >= v.startDate,
    'End date must be on or after start date.',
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

export const visitChecklistItemSchema = z.object({
  itemKey: z.string().trim().min(1).max(80),
  title: z.string().trim().min(1).max(200),
  status: z.enum(['pass', 'fail', 'na']),
  remarks: z.string().trim().max(500).optional().nullable(),
});

export const completeVisitSchema = z.object({
  actualVisitDate: z.string().regex(isoDateRegex).optional(),
  checklistTemplateId: z.string().uuid().optional().nullable(),
  checklistResults: z.preprocess((val) => {
    if (typeof val === 'string') {
      try {
        return JSON.parse(val);
      } catch {
        return [];
      }
    }
    return val;
  }, z.array(visitChecklistItemSchema).max(100)).default([]),
  findingsSummary: z.string().trim().min(3).max(4000),
  clientSignatoryName: z.string().trim().min(2).max(160),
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

export const assignTicketSchema = z.object({
  assignedTechnicianUserId: z.string().uuid(),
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
  .refine((v) => Boolean(v.visitId || v.ticketId), {
    message: 'Either visitId or ticketId is required when consuming spare parts.',
    path: ['visitId'],
  });
