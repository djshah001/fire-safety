import { z } from 'zod';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Must be YYYY-MM-DD date');
const moneyInput = z
  .union([z.string(), z.number()])
  .transform((val) => String(val).trim())
  .refine((val) => /^-?\d+(\.\d{1,4})?$/.test(val), 'Invalid numeric decimal value');

const nonNegativeMoney = moneyInput.refine((val) => Number(val) >= 0, 'Must be non-negative');
const positiveDecimal = moneyInput.refine((val) => Number(val) > 0, 'Must be greater than zero');
const percentInput = moneyInput.refine(
  (val) => Number(val) >= 0 && Number(val) <= 100,
  'Percentage must be between 0 and 100',
);

export const listInvoicesQuerySchema = z.object({
  projectId: z.string().uuid().optional(),
  status: z.enum(['draft', 'pending_approval', 'issued', 'partially_paid', 'paid', 'cancelled']).optional(),
  search: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  sort: z.enum(['invoiceNumber', 'invoiceDate', 'dueDate', 'grandTotal', 'balanceDue', 'status', 'createdAt']).default('createdAt'),
  direction: z.enum(['asc', 'desc']).default('desc'),
});

export const createInvoiceLineSchema = z.object({
  description: z.string().trim().min(2).max(500),
  hsnSacCode: z.string().trim().max(30).optional().nullable(),
  quantity: positiveDecimal,
  unitSymbol: z.string().trim().min(1).max(20).default('LS'),
  unitRate: nonNegativeMoney,
  taxPercent: percentInput.default('0.00'),
});

export const taxBreakdownItemSchema = z.object({
  label: z.string().trim().min(1).max(80),
  ratePercent: percentInput,
  taxableAmount: nonNegativeMoney,
  taxAmount: nonNegativeMoney,
});

export const createInvoiceSchema = z.object({
  projectId: z.string().uuid(),
  milestoneId: z.string().uuid().optional().nullable(),
  invoiceDate: isoDate,
  dueDate: isoDate,
  currency: z.string().trim().regex(/^[A-Z]{3}$/).default('INR'),
  discountAmount: nonNegativeMoney.default('0.00'),
  retentionAmount: nonNegativeMoney.default('0.00'),
  roundingAdjustment: moneyInput.default('0.00'),
  taxBreakdownJson: z.array(taxBreakdownItemSchema).optional(),
  notes: z.string().trim().max(2000).optional().nullable(),
  lines: z.array(createInvoiceLineSchema).min(1),
});

export const createInvoiceFromMilestoneSchema = z.object({
  idempotencyKey: z.string().trim().min(1).max(100),
  invoiceDate: isoDate.optional(),
  dueDate: isoDate.optional(),
  taxPercent: percentInput.default('0.00'),
  taxLabel: z.string().trim().max(80).optional().nullable(),
  discountAmount: nonNegativeMoney.default('0.00'),
  retentionAmount: nonNegativeMoney.default('0.00'),
  roundingAdjustment: moneyInput.default('0.00'),
  hsnSacCode: z.string().trim().max(30).optional().nullable(),
  notes: z.string().trim().max(2000).optional().nullable(),
});

export const createInvoiceFromAmcScheduleSchema = createInvoiceFromMilestoneSchema.extend({
  idempotencyKey: z.string().trim().min(1).max(100).optional(),
  includeUnbilledSpares: z.boolean().default(true),
  spareIds: z.array(z.string().uuid()).optional(),
});

export const createInvoiceFromAmcSparesSchema = createInvoiceFromMilestoneSchema.extend({
  idempotencyKey: z.string().trim().min(1).max(100).optional(),
  spareConsumptionIds: z.array(z.string().uuid()).optional(),
});

export const cancelInvoiceSchema = z.object({
  reason: z.string().trim().min(3).max(1000),
  expectedVersion: z.number().int().positive().optional(),
});

export const versionGuardSchema = z.object({
  expectedVersion: z.number().int().positive().optional(),
});

export const createCreditNoteSchema = z.object({
  invoiceId: z.string().uuid(),
  creditDate: isoDate,
  reason: z.string().trim().min(5).max(1000),
  subtotal: nonNegativeMoney,
  taxAmount: nonNegativeMoney.default('0.00'),
  issueImmediately: z.boolean().optional().default(false),
});

export const listReceiptsQuerySchema = z.object({
  projectId: z.string().uuid().optional(),
  paymentBucket: z.enum(['cash', 'non_cash']).optional(),
  status: z.enum(['recorded', 'verified', 'reversed']).optional(),
  search: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  sort: z.enum(['receiptNumber', 'receiptDate', 'amount', 'unallocatedAmount', 'status', 'createdAt']).default('createdAt'),
  direction: z.enum(['asc', 'desc']).default('desc'),
});

export const createReceiptSchema = z.object({
  projectId: z.string().uuid(),
  paymentMethod: z.enum(['cash', 'bank_transfer', 'cheque', 'upi', 'other']),
  receiptDate: isoDate,
  amount: positiveDecimal,
  referenceNumber: z.string().trim().max(160).optional().nullable(),
  notes: z.string().trim().max(2000).optional().nullable(),
});

export const reverseReceiptSchema = z.object({
  reversalReason: z.string().trim().min(5).max(1000),
  expectedVersion: z.number().int().positive().optional(),
});

export const allocateReceiptSchema = z.object({
  expectedVersion: z.number().int().positive().optional(),
  idempotencyKey: z.string().trim().min(4).max(100).optional(),
  allocations: z
    .array(
      z.object({
        invoiceId: z.string().uuid(),
        amount: positiveDecimal,
      }),
    )
    .min(1),
});

export const listVendorBillsQuerySchema = z.object({
  projectId: z.string().uuid().optional(),
  vendorId: z.string().uuid().optional(),
  purchaseOrderId: z.string().uuid().optional(),
  status: z.enum(['draft', 'pending_approval', 'approved', 'partially_paid', 'paid', 'cancelled']).optional(),
  matchStatus: z.enum(['matched', 'variance_flagged']).optional(),
  search: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  sort: z.enum(['billEntryNumber', 'billDate', 'dueDate', 'grandTotal', 'balanceDue', 'status', 'createdAt']).default('createdAt'),
  direction: z.enum(['asc', 'desc']).default('desc'),
});

export const createVendorBillSchema = z.object({
  purchaseOrderId: z.string().uuid(),
  vendorInvoiceNumber: z.string().trim().min(1).max(100),
  billDate: isoDate,
  dueDate: isoDate,
  deductionAmount: nonNegativeMoney.default('0.00'),
  varianceNotes: z.string().trim().max(2000).optional().nullable(),
  lines: z
    .array(
      z.object({
        purchaseOrderLineId: z.string().uuid(),
        goodsReceiptLineId: z.string().uuid().optional().nullable(),
        billedQuantity: positiveDecimal,
        billedUnitRate: nonNegativeMoney,
        taxPercent: percentInput.default('0.00'),
      }),
    )
    .min(1),
});

export const approveVendorBillSchema = z.object({
  varianceNotes: z.string().trim().max(2000).optional().nullable(),
  expectedVersion: z.number().int().positive().optional(),
});

export const createVendorPaymentSchema = z.object({
  vendorBillId: z.string().uuid(),
  paymentDate: isoDate,
  paymentMethod: z.enum(['cash', 'bank_transfer', 'cheque', 'upi', 'other']),
  amount: positiveDecimal,
  referenceNumber: z.string().trim().max(160).optional().nullable(),
  notes: z.string().trim().max(2000).optional().nullable(),
});

export const listTallyExportsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export const createTallyExportSchema = z.object({
  dateFrom: isoDate,
  dateTo: isoDate,
  format: z.enum(['xlsx', 'csv', 'tally_xml']),
});
