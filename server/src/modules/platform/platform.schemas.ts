import { z } from 'zod';

export const SEARCH_ENTITY_TYPES = [
  'leads',
  'customers',
  'sites',
  'design_jobs',
  'projects',
  'vendors',
  'purchase_orders',
  'delivery_challans',
  'invoices',
  'amc_contracts',
] as const;

export type SearchEntityType = (typeof SEARCH_ENTITY_TYPES)[number];

export const searchQuerySchema = z.object({
  q: z.string().trim().min(1, 'Enter at least 1 character to search.').max(120),
  types: z
    .union([z.string(), z.array(z.string())])
    .optional()
    .transform((raw) => {
      if (!raw) return [...SEARCH_ENTITY_TYPES] as SearchEntityType[];
      const parts = (Array.isArray(raw) ? raw.join(',') : raw)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const allowed = new Set<string>(SEARCH_ENTITY_TYPES);
      const filtered = parts.filter((p): p is SearchEntityType => allowed.has(p));
      return filtered.length > 0 ? filtered : ([...SEARCH_ENTITY_TYPES] as SearchEntityType[]);
    }),
});

export const APPROVAL_MODULE_FILTERS = [
  'all',
  'engineering',
  'procurement',
  'execution',
  'finance',
  'amc',
  'hr',
] as const;

export const approvalsQuerySchema = z.object({
  module: z.enum(APPROVAL_MODULE_FILTERS).default('all'),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});

export const messagingWebhookParamsSchema = z.object({
  provider: z.enum(['msg91', 'twilio', 'smtp', 'generic']),
});

export const messagingWebhookBodySchema = z
  .object({
    providerMessageId: z.string().trim().min(1).max(200).optional(),
    messageId: z.string().trim().min(1).max(200).optional(),
    requestId: z.string().trim().min(1).max(200).optional(),
    request_id: z.string().trim().min(1).max(200).optional(),
    status: z.string().trim().min(1).max(60).optional(),
    event: z.string().trim().min(1).max(60).optional(),
    reason: z.string().trim().max(1_000).optional(),
    error: z.string().trim().max(1_000).optional(),
    errorMessage: z.string().trim().max(1_000).optional(),
    deliveredAt: z.string().datetime().optional(),
  })
  .passthrough();

export const dualApprovalsQuerySchema = z.object({
  status: z.enum(['pending', 'approved', 'rejected', 'expired', 'all']).default('pending'),
});

export const dualApprovalParamsSchema = z.object({
  id: z.uuid(),
});

export const dualApprovalDecisionBodySchema = z.object({
  reason: z.string().trim().min(3, 'Provide a decision reason (at least 3 characters).').max(2_000),
});
