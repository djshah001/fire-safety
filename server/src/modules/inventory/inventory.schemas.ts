import { z } from 'zod';
import { Decimal } from 'decimal.js';

export const createWarehouseSchema = z.object({
  code: z.string().trim().min(2).max(40),
  name: z.string().trim().min(2).max(160),
  warehouseType: z.enum(['central_warehouse', 'regional_depot', 'project_site_store']),
  projectId: z.string().uuid().optional().nullable(),
  addressLine1: z.string().trim().min(3).max(255),
  city: z.string().trim().min(2).max(100),
  state: z.string().trim().min(2).max(100),
  postalCode: z.string().trim().max(20).optional().nullable(),
  inChargeUserId: z.string().uuid().optional().nullable(),
});

export const updateWarehouseSchema = createWarehouseSchema.partial().extend({
  isActive: z.number().int().min(0).max(1).optional(),
});

export const createStockLocationSchema = z.object({
  code: z.string().trim().min(1).max(50),
  name: z.string().trim().min(1).max(120),
});

export const postGrnToStockSchema = z.object({
  warehouseId: z.string().uuid(),
  goodsReceiptLineId: z.string().uuid(),
  notes: z.string().trim().max(1000).optional(),
});

export const createStockTransferSchema = z.object({
  sourceWarehouseId: z.string().uuid(),
  destinationWarehouseId: z.string().uuid(),
  projectId: z.string().uuid().optional().nullable(),
  challanNumber: z.string().trim().max(100).optional().nullable(),
  vehicleNumber: z.string().trim().max(50).optional().nullable(),
  transporterName: z.string().trim().max(160).optional().nullable(),
  notes: z.string().trim().max(2000).optional().nullable(),
  lines: z.array(
    z.object({
      itemId: z.string().uuid(),
      brandOfferingId: z.string().uuid().optional().nullable(),
      dispatchedQuantity: z.string().regex(/^\d+(\.\d{1,4})?$/, 'Must be a positive decimal quantity'),
      notes: z.string().trim().max(1000).optional(),
    })
  ).min(1, 'At least one line is required'),
});

export const receiveStockTransferSchema = z.object({
  lines: z.array(
    z.object({
      transferLineId: z.string().uuid(),
      receivedQuantity: z.string().regex(/^\d+(\.\d{1,4})?$/, 'Must be a nonnegative decimal quantity'),
    })
  ).min(1),
  notes: z.string().trim().max(1000).optional(),
});

export const createStockReservationSchema = z.object({
  projectId: z.string().uuid(),
  warehouseId: z.string().uuid(),
  boqLineId: z.string().uuid().optional().nullable(),
  itemId: z.string().uuid(),
  brandOfferingId: z.string().uuid().optional().nullable(),
  quantityReserved: z.string().regex(/^\d+(\.\d{1,4})?$/, 'Must be a positive decimal quantity'),
  notes: z.string().trim().max(1000).optional(),
});

export const createStockDocumentSchema = z.object({
  documentType: z.enum(['opening_balance', 'site_issue', 'site_return', 'adjustment']),
  sourceWarehouseId: z.string().uuid().optional().nullable(),
  destinationWarehouseId: z.string().uuid().optional().nullable(),
  projectId: z.string().uuid().optional().nullable(),
  referenceNumber: z.string().trim().max(100).optional().nullable(),
  documentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD required'),
  reason: z.string().trim().max(2000).optional().nullable(),
  notes: z.string().trim().max(2000).optional().nullable(),
  lines: z.array(
    z.object({
      itemId: z.string().uuid(),
      brandOfferingId: z.string().uuid().optional().nullable(),
      quantity: z.string().regex(/^\d+(\.\d{1,4})?$/, 'Must be a positive decimal quantity')
        .refine((v) => new Decimal(v).gt(0), 'Quantity must be greater than zero.'),
      unitRate: z.string().regex(/^\d+(\.\d{1,2})?$/).optional().nullable(),
      notes: z.string().trim().max(1000).optional().nullable(),
    })
  ).min(1, 'At least one line is required'),
}).superRefine((value, ctx) => {
  const effectiveReason = (value.reason ?? '').trim() || (value.notes ?? '').trim();
  if (value.documentType === 'site_issue') {
    if (!value.sourceWarehouseId) {
      ctx.addIssue({
        code: 'custom',
        path: ['sourceWarehouseId'],
        message: 'Source warehouse is required for site issue.',
      });
    }
    if (!value.projectId) {
      ctx.addIssue({
        code: 'custom',
        path: ['projectId'],
        message: 'Project is required for direct site issue.',
      });
    }
    if ((value.reason ?? '').trim().length < 10) {
      ctx.addIssue({
        code: 'custom',
        path: ['reason'],
        message: 'Provide a clear emergency/migration reason (at least 10 characters) for direct site issue.',
      });
    }
  } else {
    if (!value.destinationWarehouseId) {
      ctx.addIssue({
        code: 'custom',
        path: ['destinationWarehouseId'],
        message: `Destination warehouse is required for ${value.documentType}.`,
      });
    }
    if (effectiveReason.length < 3) {
      ctx.addIssue({
        code: 'custom',
        path: ['notes'],
        message: 'Provide notes or a reason of at least 3 characters.',
      });
    }
  }

  const seenKeys = new Set<string>();
  value.lines.forEach((line, index) => {
    const key = `${line.itemId}:${line.brandOfferingId ?? 'generic'}`;
    if (seenKeys.has(key)) {
      ctx.addIssue({
        code: 'custom',
        path: ['lines', index, 'itemId'],
        message: 'Duplicate item and brand combination in the same stock document.',
      });
    }
    seenKeys.add(key);
  });
});
export const upsertThresholdSchema = z.object({
  warehouseId: z.string().uuid(),
  itemId: z.string().uuid(),
  brandOfferingId: z.string().uuid().optional().nullable(),
  minStock: z.string().regex(/^\d+(\.\d{1,4})?$/, 'Enter a non-negative decimal quantity'),
  maxStock: z.string().regex(/^\d+(\.\d{1,4})?$/, 'Enter a non-negative decimal quantity'),
}).superRefine((value, ctx) => {
  if (new Decimal(value.maxStock).lt(new Decimal(value.minStock))) {
    ctx.addIssue({ code: 'custom', path: ['maxStock'], message: 'Max stock must be greater than or equal to min stock.' });
  }
});

export const createReplenishmentRequestSchema = z.object({
  warehouseId: z.string().uuid(),
  itemId: z.string().uuid(),
  brandOfferingId: z.string().uuid().optional().nullable(),
  requestedQty: z.string().regex(/^\d+(\.\d{1,4})?$/, 'Enter a positive decimal quantity'),
  notes: z.string().trim().max(2000).optional(),
}).refine((value) => new Decimal(value.requestedQty).gt(0), 'Requested quantity must be greater than zero');

export const createMirSchema = z.object({
  projectId: z.string().uuid(),
  requestCategory: z.enum(['boq_scope', 'site_consumable']).optional().default('boq_scope'),
  isWarrantyCost: z.boolean().optional().default(false),
  quotationRevisionId: z.string().uuid().optional().nullable(),
  warehouseId: z.string().uuid(),
  projectStructureId: z.string().uuid().optional().nullable(),
  projectFloorId: z.string().uuid().optional().nullable(),
  reason: z.string().trim().max(1000).optional().nullable(),
  nonConsumableExceptionReason: z.string().trim().max(1000).optional().nullable(),
  lines: z.array(z.object({
    quotationLineId: z.string().uuid().optional().nullable(),
    variationLineId: z.string().uuid().optional().nullable(),
    itemId: z.string().uuid(),
    brandOfferingId: z.string().uuid().optional().nullable(),
    unitId: z.string().uuid(),
    systemPackCode: z.string().trim().max(40).optional().nullable(),
    requestedQty: z.string().regex(/^\d+(\.\d{1,4})?$/, 'Enter a positive decimal quantity')
      .refine((value) => new Decimal(value).gt(0), 'Requested quantity must be greater than zero.'),
  })).min(1).max(200),
  notes: z.string().trim().max(2000).optional(),
}).superRefine((value, ctx) => {
  if (value.requestCategory === 'boq_scope') {
    if (!value.quotationRevisionId) {
      ctx.addIssue({
        code: 'custom',
        path: ['quotationRevisionId'],
        message: 'Accepted quotation revision is required for BOQ Scope MIRs.',
      });
    }
    value.lines.forEach((line, index) => {
      if (!line.quotationLineId && !line.variationLineId) {
        ctx.addIssue({
          code: 'custom',
          path: ['lines', index, 'quotationLineId'],
          message: 'Quotation line or approved variation line reference is required for BOQ Scope MIR lines.',
        });
      }
    });
  } else {
    if (!value.reason || value.reason.trim().length < 5) {
      ctx.addIssue({
        code: 'custom',
        path: ['reason'],
        message: 'Provide a clear reason (at least 5 characters) for site consumable requests.',
      });
    }
  }
});

export const approveMirSchema = z.object({
  decision: z.enum(['approved', 'rejected']).optional().default('approved'),
  reason: z.string().trim().max(1000).optional(),
}).superRefine((value, ctx) => {
  if (value.decision === 'rejected' && (!value.reason || value.reason.trim().length < 5)) {
    ctx.addIssue({
      code: 'custom',
      path: ['reason'],
      message: 'Rejection reason (at least 5 characters) is required.',
    });
  }
});

export const dispatchMirSchema = z.object({
  lines: z.array(z.object({
    mirLineId: z.string().uuid(),
    systemPackCode: z.string().trim().max(40).optional().nullable(),
    dispatchedQty: z.string().regex(/^\d{1,14}(?:\.\d{1,4})?$/, 'Enter a positive decimal quantity')
      .refine((value) => new Decimal(value).gt(0), 'Dispatch quantity must be greater than zero.'),
  })).min(1).max(200),
  transporterName: z.string().trim().max(160).optional(),
  vehicleNumber: z.string().trim().max(50).optional(),
  receiverName: z.string().trim().max(160).optional(),
});

export const verifyPodSchema = z.object({
  idempotencyKey: z.string().trim().min(1).max(100),
  rowVersion: z.number().int().positive(),
  verificationNotes: z.string().trim().max(2000).optional(),
  lines: z.array(z.object({
    dcLineId: z.string().uuid(),
    verifiedReceivedQty: z.string().regex(/^\d+(\.\d{1,4})?$/, 'Enter a non-negative decimal quantity'),
    damagedOrShortQty: z.string().regex(/^\d+(\.\d{1,4})?$/, 'Enter a non-negative decimal quantity'),
    lineRemarks: z.string().trim().max(1000).optional(),
  })).min(1).max(200),
});

export const resolveDeliveryDiscrepancySchema = z.object({
  resolutionType: z.enum([
    'picking_error',
    'replacement_dc',
    'write_off',
    'return_damaged_to_store',
    'vendor_claim_rtv',
  ]),
  resolutionNotes: z.string().trim().min(3).max(2000),
  rowVersion: z.number().int().positive().optional(),
  dispatchImmediately: z.boolean().optional().default(false),
});

export const createSiteReturnSchema = z.object({
  idempotencyKey: z.string().trim().min(1).max(100),
  projectId: z.string().uuid(),
  warehouseId: z.string().uuid(),
  reason: z.string().trim().min(3).max(1000),
  notes: z.string().trim().max(2000).optional(),
  lines: z.array(z.object({
    itemId: z.string().uuid(),
    brandOfferingId: z.string().uuid().optional().nullable(),
    quantity: z.string().regex(/^\d+(\.\d{1,4})?$/, 'Enter a positive decimal quantity'),
    returnCondition: z.enum(['usable', 'damaged']).optional().default('usable'),
    damageNotes: z.string().trim().max(1000).optional().nullable(),
    conditionNotes: z.string().trim().max(1000).optional(),
  })).min(1).max(200),
});

export const rejectSiteReturnSchema = z.object({
  reason: z.string().trim().min(3).max(1000),
  rowVersion: z.number().int().positive().optional(),
});

export const cancelMirSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(5, 'Provide a cancellation reason (at least 5 characters).')
    .max(1000)
    .optional(),
  resolutionAction: z
    .enum(['reallocate_to_store', 'amend_or_short_close_po'])
    .optional(),
  purchaseOrderId: z.string().uuid().optional(),
});

export const createPoDirectDcSchema = z.object({
  purchaseOrderId: z.string().uuid(),
  vendorChallanNumber: z.string().trim().min(1).max(100).optional(),
  transporterName: z.string().trim().max(160).optional(),
  vehicleNumber: z.string().trim().max(50).optional(),
  receiverName: z.string().trim().max(160).optional(),
  notes: z.string().trim().max(2000).optional(),
  lines: z
    .array(
      z.object({
        purchaseOrderLineId: z.string().uuid(),
        dispatchedQty: z
          .string()
          .regex(/^\d+(\.\d{1,4})?$/, 'Enter a positive decimal quantity')
          .refine((val) => Number(val) > 0, 'Dispatch quantity must be greater than zero'),
      }),
    )
    .min(1)
    .max(200),
});

export const backfillPoDirectDcSchema = z.object({
  receiverName: z.string().trim().max(160).optional(),
  notes: z.string().trim().max(2000).optional(),
});

export const cancelPoDirectDcSchema = z.object({
  rowVersion: z.number().int().positive().optional(),
  reason: z.string().trim().min(3).max(1000),
});

