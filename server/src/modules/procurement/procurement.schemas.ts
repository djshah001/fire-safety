import { Decimal } from 'decimal.js';
import { z } from 'zod';

const uuid = z.uuid();
const version = z.coerce.number().int().positive();
const date = z.iso.date();
const quantity = z.string().trim().regex(/^\d{1,14}(?:\.\d{1,4})?$/, 'Enter a positive quantity with at most four decimal places.')
  .refine((value) => new Decimal(value).gt(0), 'Quantity must be greater than zero.');
const nonNegativeQuantity = z.string().trim().regex(/^\d{1,14}(?:\.\d{1,4})?$/, 'Enter a non-negative quantity with at most four decimal places.');
const money = z.string().trim().regex(/^\d{1,16}(?:\.\d{1,2})?$/, 'Enter a non-negative amount with at most two decimal places.');

export const requisitionListQuerySchema = z.object({
  search: z.string().trim().max(120).optional(),
  status: z.enum(['pending_approval', 'open', 'sourcing', 'selected']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(10).max(100).default(20),
  sort: z.enum(['requisitionNumber', 'title', 'status', 'requiredBy', 'updatedAt']).default('updatedAt'),
  direction: z.enum(['asc', 'desc']).default('desc'),
});

export const projectParamsSchema = z.object({ projectId: uuid });
export const requisitionParamsSchema = z.object({ requisitionId: uuid });
export const rfqParamsSchema = z.object({ rfqId: uuid });
export const addRfqVendorsSchema = z.object({
  vendorIds: z.array(uuid).min(1).max(20),
  expectedVersion: version.optional(),
});
export const requisitionOptionsQuerySchema = z.object({
  projectId: uuid.optional(),
  warehouseId: uuid.optional(),
});

export const createRequisitionSchema = z.object({
  projectId: uuid,
  requestCategory: z.enum(['boq_scope', 'site_consumable']).optional().default('boq_scope'),
  quotationRevisionId: uuid.optional().nullable(),
  warehouseId: uuid.optional().nullable(),
  deliveryDestinationType: z.enum(['central_warehouse', 'direct_to_site']).optional(),
  deliveryWarehouseId: uuid.optional().nullable(),
  title: z.string().trim().min(2).max(200),
  purchaseManagerUserId: uuid,
  requiredBy: date,
  deliveryLocation: z.string().trim().min(3).max(500),
  reason: z.string().trim().max(1_000).optional().nullable(),
  nonConsumableExceptionReason: z.string().trim().max(1_000).optional().nullable(),
  notes: z.string().trim().max(2_000).optional(),
  lines: z.array(z.object({
    quotationLineId: uuid.optional().nullable(),
    itemId: uuid.optional().nullable(),
    brandOfferingId: uuid.optional().nullable(),
    unitId: uuid.optional().nullable(),
    quantity,
    projectAllocationQty: nonNegativeQuantity.optional(),
    storeReplenishmentQty: nonNegativeQuantity.optional(),
    deliveryDestinationType: z.enum(['central_warehouse', 'direct_to_site']).optional().nullable(),
    destinationType: z.enum(['warehouse', 'direct_to_site']).optional().nullable(),
  })).min(1).max(200),
}).superRefine((value, context) => {
  if (value.deliveryDestinationType === 'central_warehouse') {
    const resolvedWh = value.deliveryWarehouseId ?? value.warehouseId;
    if (!resolvedWh) {
      context.addIssue({
        code: 'custom',
        path: ['deliveryWarehouseId'],
        message: 'Choose an active Central Warehouse when delivery destination is Central Warehouse.',
      });
    }
  }
  if (value.requestCategory === 'boq_scope') {
    if (!value.quotationRevisionId) {
      context.addIssue({ code: 'custom', path: ['quotationRevisionId'], message: 'Accepted quotation revision is required for BOQ scope requisitions.' });
    }
    const qLineIds = value.lines.map((line) => line.quotationLineId).filter((id): id is string => Boolean(id));
    if (qLineIds.length !== value.lines.length) {
      context.addIssue({ code: 'custom', path: ['lines'], message: 'Every line in a BOQ scope requisition must reference a quotation line.' });
    }
    if (new Set(qLineIds).size !== qLineIds.length) {
      context.addIssue({ code: 'custom', path: ['lines'], message: 'Each quotation line can appear only once.' });
    }
  } else {
    if (!value.reason || value.reason.trim().length < 5) {
      context.addIssue({ code: 'custom', path: ['reason'], message: 'Provide a clear reason (at least 5 characters) for site consumable requisitions.' });
    }
    value.lines.forEach((line, index) => {
      if (!line.itemId) {
        context.addIssue({ code: 'custom', path: ['lines', index, 'itemId'], message: 'Choose an item for each site consumable requisition line.' });
      }
    });
  }
  value.lines.forEach((line, index) => {
    if (line.projectAllocationQty !== undefined || line.storeReplenishmentQty !== undefined) {
      const proj = new Decimal(line.projectAllocationQty ?? '0');
      const store = new Decimal(line.storeReplenishmentQty ?? '0');
      const total = new Decimal(line.quantity);
      if (!proj.plus(store).eq(total)) {
        context.addIssue({
          code: 'custom',
          path: ['lines', index, 'quantity'],
          message: 'Project allocation plus store replenishment must equal total order quantity.',
        });
      }
    }
  });
});

export const approveRequisitionSchema = z.object({
  reason: z.string().trim().max(1_000).optional(),
});

export const createRfqSchema = z.object({
  vendorIds: z.array(uuid).min(1).max(20),
  responseDueDate: date,
  commercialTerms: z.string().trim().min(3).max(2_000),
  expectedVersion: version,
}).superRefine((value, context) => {
  if (new Set(value.vendorIds).size !== value.vendorIds.length) {
    context.addIssue({ code: 'custom', path: ['vendorIds'], message: 'Choose each vendor only once.' });
  }
});

const offerLineSchema = z.object({
  rfqLineId: uuid,
  unitRate: money,
  brandOffered: z.string().trim().min(1).max(160),
  specificationOffered: z.string().trim().min(2).max(2_000),
  equivalence: z.enum(['equivalent', 'deviation', 'unknown']),
  deviationNotes: z.string().trim().max(1_000).optional(),
}).superRefine((value, context) => {
  if (value.equivalence === 'deviation' && !value.deviationNotes) {
    context.addIssue({ code: 'custom', path: ['deviationNotes'], message: 'Describe every technical deviation.' });
  }
});

export const createVendorOfferSchema = z.object({
  vendorId: uuid,
  vendorReference: z.string().trim().min(2).max(160),
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, 'Use a three-letter currency code.'),
  taxBasis: z.string().trim().min(2).max(500),
  freightAmount: money,
  leadTimeDays: z.coerce.number().int().min(0).max(3_650).optional(),
  paymentTerms: z.string().trim().min(2).max(1_000),
  warranty: z.string().trim().min(2).max(500),
  validUntil: date.optional(),
  lines: z.array(offerLineSchema).min(1).max(200),
}).superRefine((value, context) => {
  if (new Set(value.lines.map((line) => line.rfqLineId)).size !== value.lines.length) {
    context.addIssue({ code: 'custom', path: ['lines'], message: 'Each RFQ line can appear only once.' });
  }
});

export const selectVendorOfferSchema = z.object({
  offerId: uuid,
  selectionReason: z.string().trim().min(3).max(2_000),
  singleSourceExceptionReason: z.string().trim().min(3).max(2_000).optional(),
  expectedVersion: version,
});

export const convertInquiryOffersSchema = z.object({
  inquiryId: uuid,
  vendorIds: z.array(uuid).max(50).optional(),
});

export const selectSplitAwardSchema = z.object({
  awards: z
    .array(
      z.object({
        rfqLineId: uuid,
        winningOfferId: uuid,
        winningOfferLineId: uuid,
        selectionReason: z.string().trim().min(3).max(2_000).optional(),
      }),
    )
    .min(1)
    .max(200),
  selectionReason: z.string().trim().min(3).max(2_000).optional(),
  singleSourceExceptionReason: z.string().trim().min(3).max(2_000).optional(),
  expectedVersion: version,
}).superRefine((value, context) => {
  if (new Set(value.awards.map((award) => award.rfqLineId)).size !== value.awards.length) {
    context.addIssue({ code: 'custom', path: ['awards'], message: 'Each RFQ line can be awarded only once.' });
  }
  if (new Set(value.awards.map((award) => award.winningOfferLineId)).size !== value.awards.length) {
    context.addIssue({ code: 'custom', path: ['awards'], message: 'Each vendor offer line can win only once.' });
  }
});

export const substitutionReviewListQuerySchema = z.object({
  search: z.string().trim().max(120).optional(),
  status: z.enum(['pending', 'approved', 'rejected']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(10).max(100).default(20),
  sort: z.enum(['requisitionNumber', 'vendorName', 'itemName', 'status', 'updatedAt']).default('updatedAt'),
  direction: z.enum(['asc', 'desc']).default('desc'),
});

export const substitutionReviewParamsSchema = z.object({ requisitionId: uuid, offerLineId: uuid });

export const substitutionDecisionSchema = z.object({
  decision: z.enum(['approved', 'rejected']),
  reason: z.string().trim().min(3).max(2_000),
});
export const fulfillmentParamsSchema = z.object({ quotationRevisionId: uuid });
export const fulfillmentQuerySchema = z.object({ warehouseId: uuid });
export const fromFulfillmentPlanSchema = z.object({
  quotationRevisionId: uuid,
  projectId: uuid,
  purchaseManagerUserId: uuid.optional(),
  title: z.string().trim().min(2).max(200).optional(),
  requiredBy: date.optional(),
  deliveryLocation: z.string().trim().min(3).max(500).optional(),
  notes: z.string().trim().max(2_000).optional(),
  lines: z.array(z.object({
    quotationLineId: uuid.optional().nullable(),
    variationLineId: uuid.optional().nullable(),
    projectAllocationQty: z.string().regex(/^\d+(?:\.\d{1,4})?$/),
    storeReplenishmentQty: z.string().regex(/^\d+(?:\.\d{1,4})?$/),
    destinationType: z.enum(['warehouse', 'direct_to_site']),
  })).min(1).max(200),
}).superRefine((value, ctx) => {
  for (let i = 0; i < value.lines.length; i++) {
    const line = value.lines[i]!;
    if (!line.quotationLineId && !line.variationLineId) {
      ctx.addIssue({ code: 'custom', path: ['lines', i, 'quotationLineId'], message: 'Each fulfillment line must reference a quotation line or an approved variation line.' });
    }
    const project = new Decimal(line.projectAllocationQty);
    const store = new Decimal(line.storeReplenishmentQty);
    if (project.add(store).lte(0)) ctx.addIssue({ code: 'custom', path: ['lines', i], message: 'At least one allocation quantity must be greater than zero.' });
  }
});

export const fromSrrSchema = z.object({
  srrIds: z.array(uuid).min(1).max(100),
  purchaseManagerUserId: uuid.optional(),
  title: z.string().trim().min(2).max(200).optional(),
  requiredBy: date.optional(),
  deliveryLocation: z.string().trim().min(3).max(500).optional(),
  notes: z.string().trim().max(2_000).optional(),
});

export const fromConsumableMirSchema = z.object({
  mirId: uuid,
  lineIds: z.array(uuid).min(1).max(200).optional(),
  purchaseManagerUserId: uuid.optional(),
  title: z.string().trim().min(2).max(200).optional(),
  requiredBy: date.optional(),
  deliveryLocation: z.string().trim().min(3).max(500).optional(),
  notes: z.string().trim().max(2_000).optional(),
});
