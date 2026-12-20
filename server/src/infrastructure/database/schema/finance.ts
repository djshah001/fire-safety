import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { customers } from './crm.js';
import { quotationRevisions } from './engineering.js';
import { projectMilestones, projectVariations } from './execution.js';
import { users } from './identity.js';
import { items, vendors } from './masters.js';
import { companies } from './organizations.js';
import { goodsReceiptLines, purchaseOrderLines, purchaseOrders } from './procurement.js';
import { projects } from './projects.js';

export const invoiceStatusEnum = pgEnum('invoice_status', [
  'draft',
  'pending_approval',
  'issued',
  'partially_paid',
  'paid',
  'cancelled',
]);

export const creditNoteStatusEnum = pgEnum('credit_note_status', [
  'draft',
  'issued',
]);

export const financePaymentMethodEnum = pgEnum('finance_payment_method', [
  'cash',
  'bank_transfer',
  'cheque',
  'upi',
  'other',
]);

export const financePaymentBucketEnum = pgEnum('finance_payment_bucket', [
  'cash',
  'non_cash',
]);

export const receiptStatusEnum = pgEnum('receipt_status', [
  'recorded',
  'verified',
  'reversed',
]);

export const vendorBillStatusEnum = pgEnum('vendor_bill_status', [
  'draft',
  'pending_approval',
  'approved',
  'partially_paid',
  'paid',
  'cancelled',
]);

export const vendorBillMatchStatusEnum = pgEnum('vendor_bill_match_status', [
  'matched',
  'variance_flagged',
]);

export const projectPaymentScheduleRowTypeEnum = pgEnum('project_payment_schedule_row_type', [
  'base_contract',
  'variation_addition',
  'variation_credit',
]);

export const projectPaymentScheduleTriggerTypeEnum = pgEnum('project_payment_schedule_trigger_type', [
  'on_project_start',
  'on_milestone_complete',
  'on_gate_verified',
  'variation',
]);

export const projectPaymentScheduleBillingStatusEnum = pgEnum('project_payment_schedule_billing_status', [
  'pending',
  'ready_for_invoicing',
  'invoiced',
  'credited',
]);

export const tallyExportFormatEnum = pgEnum('tally_export_format', [
  'xlsx',
  'csv',
  'tally_xml',
]);

export type TaxBreakdownItem = {
  label: string;
  ratePercent: string;
  taxableAmount: string;
  taxAmount: string;
};

export type TallyExportRecordCounts = {
  invoices: number;
  creditNotes: number;
  receipts: number;
  cashReceipts: number;
  nonCashReceipts: number;
  vendorBills: number;
  vendorPayments: number;
};

export const invoices = pgTable('invoices', {
  id: uuid('id').primaryKey().defaultRandom(),
  companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'restrict' }),
  invoiceNumber: varchar('invoice_number', { length: 40 }).notNull(),
  projectId: uuid('project_id').references(() => projects.id, { onDelete: 'restrict' }),
  amcContractId: uuid('amc_contract_id'),
  customerId: uuid('customer_id').notNull().references(() => customers.id, { onDelete: 'restrict' }),
  quotationRevisionId: uuid('quotation_revision_id').references(() => quotationRevisions.id, { onDelete: 'restrict' }),
  milestoneId: uuid('milestone_id').references(() => projectMilestones.id, { onDelete: 'set null' }),
  paymentScheduleRowId: uuid('payment_schedule_row_id').references((): AnyPgColumn => projectPaymentMilestones.id, { onDelete: 'set null' }),
  status: invoiceStatusEnum('status').notNull().default('draft'),
  invoiceDate: date('invoice_date').notNull(),
  dueDate: date('due_date').notNull(),
  currency: varchar('currency', { length: 3 }).notNull().default('INR'),
  subtotal: numeric('subtotal', { precision: 18, scale: 2 }).notNull().default('0.00'),
  discountAmount: numeric('discount_amount', { precision: 18, scale: 2 }).notNull().default('0.00'),
  taxAmount: numeric('tax_amount', { precision: 18, scale: 2 }).notNull().default('0.00'),
  retentionAmount: numeric('retention_amount', { precision: 18, scale: 2 }).notNull().default('0.00'),
  roundingAdjustment: numeric('rounding_adjustment', { precision: 18, scale: 2 }).notNull().default('0.00'),
  grandTotal: numeric('grand_total', { precision: 18, scale: 2 }).notNull().default('0.00'),
  creditNoteTotal: numeric('credit_note_total', { precision: 18, scale: 2 }).notNull().default('0.00'),
  amountPaid: numeric('amount_paid', { precision: 18, scale: 2 }).notNull().default('0.00'),
  balanceDue: numeric('balance_due', { precision: 18, scale: 2 }).notNull().default('0.00'),
  taxBreakdownJson: jsonb('tax_breakdown_json').$type<TaxBreakdownItem[]>().notNull().default([]),
  notes: text('notes'),
  pdfStorageName: varchar('pdf_storage_name', { length: 255 }),
  pdfChecksumSha256: varchar('pdf_checksum_sha256', { length: 64 }),
  createdByUserId: uuid('created_by_user_id').notNull().references(() => users.id, { onDelete: 'restrict' }),
  approvedByUserId: uuid('approved_by_user_id').references(() => users.id, { onDelete: 'restrict' }),
  issuedAt: timestamp('issued_at', { withTimezone: true }),
  rowVersion: integer('row_version').notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex('invoices_company_number_uidx').on(table.companyId, table.invoiceNumber),
  index('invoices_company_project_idx').on(table.companyId, table.projectId, table.status),
  index('invoices_company_customer_idx').on(table.companyId, table.customerId, table.invoiceDate),
  index('invoices_milestone_idx').on(table.companyId, table.milestoneId),
  uniqueIndex('invoices_payment_schedule_active_uidx')
    .on(table.paymentScheduleRowId)
    .where(sql`${table.paymentScheduleRowId} is not null and ${table.status} <> 'cancelled' and ${table.creditNoteTotal} < ${table.grandTotal}`),
  index('invoices_company_amc_idx').on(table.companyId, table.amcContractId, table.status),
  check('invoices_project_or_amc_required', sql`${table.projectId} is not null or ${table.amcContractId} is not null`),
  check('invoices_single_milestone_source', sql`not (${table.milestoneId} is not null and ${table.paymentScheduleRowId} is not null)`),
  check('invoices_currency_format', sql`${table.currency} ~ '^[A-Z]{3}$'`),
  check('invoices_dates_valid', sql`${table.dueDate} >= ${table.invoiceDate}`),
  check(
    'invoices_amounts_valid',
    sql`${table.subtotal} >= 0 and ${table.discountAmount} >= 0 and ${table.taxAmount} >= 0 and ${table.retentionAmount} >= 0 and ${table.grandTotal} >= 0 and ${table.creditNoteTotal} >= 0 and ${table.amountPaid} >= 0 and ${table.balanceDue} >= 0`,
  ),
  check('invoices_row_version_positive', sql`${table.rowVersion} > 0`),
]);

export const invoiceLines = pgTable('invoice_lines', {
  id: uuid('id').primaryKey().defaultRandom(),
  companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'restrict' }),
  invoiceId: uuid('invoice_id').notNull().references(() => invoices.id, { onDelete: 'cascade' }),
  lineNumber: integer('line_number').notNull(),
  description: varchar('description', { length: 500 }).notNull(),
  hsnSacCode: varchar('hsn_sac_code', { length: 30 }),
  quantity: numeric('quantity', { precision: 18, scale: 4 }).notNull(),
  unitSymbol: varchar('unit_symbol', { length: 20 }).notNull().default('LS'),
  unitRate: numeric('unit_rate', { precision: 18, scale: 2 }).notNull(),
  taxPercent: numeric('tax_percent', { precision: 5, scale: 2 }).notNull().default('0.00'),
  taxAmount: numeric('tax_amount', { precision: 18, scale: 2 }).notNull().default('0.00'),
  lineTotal: numeric('line_total', { precision: 18, scale: 2 }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex('invoice_lines_invoice_line_uidx').on(table.invoiceId, table.lineNumber),
  index('invoice_lines_company_invoice_idx').on(table.companyId, table.invoiceId),
  check('invoice_lines_number_positive', sql`${table.lineNumber} > 0`),
  check('invoice_lines_description_required', sql`length(trim(${table.description})) > 0`),
  check('invoice_lines_quantity_positive', sql`${table.quantity} > 0`),
  check('invoice_lines_rate_nonnegative', sql`${table.unitRate} >= 0`),
  check('invoice_lines_tax_percent_range', sql`${table.taxPercent} >= 0 and ${table.taxPercent} <= 100`),
  check('invoice_lines_total_nonnegative', sql`${table.lineTotal} >= 0`),
]);

export const creditNotes = pgTable('credit_notes', {
  id: uuid('id').primaryKey().defaultRandom(),
  creditNoteNumber: varchar('credit_note_number', { length: 40 }).notNull(),
  companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'restrict' }),
  invoiceId: uuid('invoice_id').notNull().references(() => invoices.id, { onDelete: 'restrict' }),
  projectId: uuid('project_id').references(() => projects.id, { onDelete: 'restrict' }),
  amcContractId: uuid('amc_contract_id'),
  customerId: uuid('customer_id').notNull().references(() => customers.id, { onDelete: 'restrict' }),
  status: creditNoteStatusEnum('status').notNull().default('draft'),
  creditDate: date('credit_date').notNull(),
  reason: text('reason').notNull(),
  subtotal: numeric('subtotal', { precision: 18, scale: 2 }).notNull(),
  taxAmount: numeric('tax_amount', { precision: 18, scale: 2 }).notNull().default('0.00'),
  totalAmount: numeric('total_amount', { precision: 18, scale: 2 }).notNull(),
  pdfStorageName: varchar('pdf_storage_name', { length: 255 }),
  pdfChecksumSha256: varchar('pdf_checksum_sha256', { length: 64 }),
  createdByUserId: uuid('created_by_user_id').notNull().references(() => users.id, { onDelete: 'restrict' }),
  approvedByUserId: uuid('approved_by_user_id').references(() => users.id, { onDelete: 'restrict' }),
  issuedAt: timestamp('issued_at', { withTimezone: true }),
  rowVersion: integer('row_version').notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex('credit_notes_company_number_uidx').on(table.companyId, table.creditNoteNumber),
  index('credit_notes_company_invoice_idx').on(table.companyId, table.invoiceId, table.status),
  index('credit_notes_company_project_idx').on(table.companyId, table.projectId, table.creditDate),
  check('credit_notes_reason_required', sql`length(trim(${table.reason})) > 0`),
  check('credit_notes_amounts_valid', sql`${table.subtotal} >= 0 and ${table.taxAmount} >= 0 and ${table.totalAmount} > 0 and ${table.totalAmount} = ${table.subtotal} + ${table.taxAmount}`),
  check('credit_notes_row_version_positive', sql`${table.rowVersion} > 0`),
]);

export const projectPaymentMilestones = pgTable('project_payment_milestones', {
  id: uuid('id').primaryKey().defaultRandom(),
  companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'restrict' }),
  projectId: uuid('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  rowType: projectPaymentScheduleRowTypeEnum('row_type').notNull().default('base_contract'),
  title: text('title').notNull(),
  orderIndex: integer('order_index').notNull(),
  billingPercentage: numeric('billing_percentage', { precision: 5, scale: 2 }).notNull().default('0.00'),
  amount: numeric('amount', { precision: 18, scale: 2 }).notNull(),
  nonCashAmount: numeric('non_cash_amount', { precision: 18, scale: 2 }).notNull().default('0.00'),
  cashAmount: numeric('cash_amount', { precision: 18, scale: 2 }).notNull().default('0.00'),
  triggerType: projectPaymentScheduleTriggerTypeEnum('trigger_type').notNull(),
  linkedMilestoneId: uuid('linked_milestone_id').references(() => projectMilestones.id, { onDelete: 'set null' }),
  needsTriggerRelink: boolean('needs_trigger_relink').notNull().default(false),
  requiredGateType: text('required_gate_type'),
  variationId: uuid('variation_id').references(() => projectVariations.id, { onDelete: 'set null' }),
  billingStatus: projectPaymentScheduleBillingStatusEnum('billing_status').notNull().default('pending'),
  invoiceId: uuid('invoice_id').references(() => invoices.id, { onDelete: 'set null' }),
  supersededInvoiceIds: uuid('superseded_invoice_ids').array().notNull().default(sql`'{}'::uuid[]`),
  creditNoteId: uuid('credit_note_id').references(() => creditNotes.id, { onDelete: 'set null' }),
  rowVersion: integer('row_version').notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index('project_payment_milestones_project_order_idx').on(table.companyId, table.projectId, table.orderIndex),
  index('project_payment_milestones_linked_milestone_idx').on(table.companyId, table.linkedMilestoneId),
  uniqueIndex('project_payment_milestones_invoice_uidx')
    .on(table.invoiceId)
    .where(sql`${table.invoiceId} is not null`),
  check(
    'project_payment_milestones_trigger_milestone',
    sql`${table.triggerType} <> 'on_milestone_complete' or ${table.linkedMilestoneId} is not null or ${table.needsTriggerRelink} = true`,
  ),
  check(
    'project_payment_milestones_trigger_gate',
    sql`${table.triggerType} <> 'on_gate_verified' or ${table.requiredGateType} is not null`,
  ),
  check(
    'project_payment_milestones_amount_valid',
    sql`${table.rowType} = 'variation_credit' or ${table.amount} >= 0`,
  ),
  check(
    'project_payment_milestones_split_sum',
    sql`${table.nonCashAmount} + ${table.cashAmount} = ${table.amount}`,
  ),
  check('project_payment_milestones_row_version_positive', sql`${table.rowVersion} > 0`),
]);

export const receipts = pgTable('receipts', {
  id: uuid('id').primaryKey().defaultRandom(),
  receiptNumber: varchar('receipt_number', { length: 40 }).notNull(),
  companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'restrict' }),
  projectId: uuid('project_id').references(() => projects.id, { onDelete: 'restrict' }),
  amcContractId: uuid('amc_contract_id'),
  customerId: uuid('customer_id').notNull().references(() => customers.id, { onDelete: 'restrict' }),
  paymentMethod: financePaymentMethodEnum('payment_method').notNull(),
  paymentBucket: financePaymentBucketEnum('payment_bucket').notNull(),
  receiptDate: date('receipt_date').notNull(),
  amount: numeric('amount', { precision: 18, scale: 2 }).notNull(),
  allocatedAmount: numeric('allocated_amount', { precision: 18, scale: 2 }).notNull().default('0.00'),
  unallocatedAmount: numeric('unallocated_amount', { precision: 18, scale: 2 }).notNull(),
  referenceNumber: varchar('reference_number', { length: 160 }),
  evidenceStorageName: varchar('evidence_storage_name', { length: 255 }),
  evidenceChecksumSha256: varchar('evidence_checksum_sha256', { length: 64 }),
  evidenceMimeType: varchar('evidence_mime_type', { length: 100 }),
  evidenceOriginalName: varchar('evidence_original_name', { length: 255 }),
  status: receiptStatusEnum('status').notNull().default('recorded'),
  recordedByUserId: uuid('recorded_by_user_id').notNull().references(() => users.id, { onDelete: 'restrict' }),
  verifiedByUserId: uuid('verified_by_user_id').references(() => users.id, { onDelete: 'restrict' }),
  verifiedAt: timestamp('verified_at', { withTimezone: true }),
  reversalReason: text('reversal_reason'),
  reversedAt: timestamp('reversed_at', { withTimezone: true }),
  notes: text('notes'),
  rowVersion: integer('row_version').notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex('receipts_company_number_uidx').on(table.companyId, table.receiptNumber),
  index('receipts_company_project_idx').on(table.companyId, table.projectId, table.status),
  index('receipts_company_bucket_idx').on(table.companyId, table.projectId, table.paymentBucket),
  check('receipts_amount_positive', sql`${table.amount} > 0`),
  check(
    'receipts_allocations_consistent',
    sql`${table.allocatedAmount} >= 0 and ${table.unallocatedAmount} >= 0 and ${table.allocatedAmount} + ${table.unallocatedAmount} = ${table.amount}`,
  ),
  check(
    'receipts_bucket_consistent',
    sql`(${table.paymentMethod} = 'cash' and ${table.paymentBucket} = 'cash') or (${table.paymentMethod} <> 'cash' and ${table.paymentBucket} = 'non_cash')`,
  ),
  check('receipts_row_version_positive', sql`${table.rowVersion} > 0`),
]);

export const receiptAllocations = pgTable('receipt_allocations', {
  id: uuid('id').primaryKey().defaultRandom(),
  companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'restrict' }),
  receiptId: uuid('receipt_id').notNull().references(() => receipts.id, { onDelete: 'restrict' }),
  invoiceId: uuid('invoice_id').notNull().references(() => invoices.id, { onDelete: 'restrict' }),
  allocatedAmount: numeric('allocated_amount', { precision: 18, scale: 2 }).notNull(),
  allocatedByUserId: uuid('allocated_by_user_id').notNull().references(() => users.id, { onDelete: 'restrict' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex('receipt_allocations_receipt_invoice_uidx').on(table.receiptId, table.invoiceId),
  index('receipt_allocations_company_invoice_idx').on(table.companyId, table.invoiceId),
  check('receipt_allocations_amount_positive', sql`${table.allocatedAmount} > 0`),
]);

export const vendorBills = pgTable('vendor_bills', {
  id: uuid('id').primaryKey().defaultRandom(),
  billEntryNumber: varchar('bill_entry_number', { length: 40 }).notNull(),
  companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'restrict' }),
  projectId: uuid('project_id').references(() => projects.id, { onDelete: 'restrict' }),
  vendorId: uuid('vendor_id').notNull().references(() => vendors.id, { onDelete: 'restrict' }),
  purchaseOrderId: uuid('purchase_order_id').notNull().references(() => purchaseOrders.id, { onDelete: 'restrict' }),
  vendorInvoiceNumber: varchar('vendor_invoice_number', { length: 100 }).notNull(),
  billDate: date('bill_date').notNull(),
  dueDate: date('due_date').notNull(),
  status: vendorBillStatusEnum('status').notNull().default('draft'),
  subtotal: numeric('subtotal', { precision: 18, scale: 2 }).notNull().default('0.00'),
  taxAmount: numeric('tax_amount', { precision: 18, scale: 2 }).notNull().default('0.00'),
  deductionAmount: numeric('deduction_amount', { precision: 18, scale: 2 }).notNull().default('0.00'),
  grandTotal: numeric('grand_total', { precision: 18, scale: 2 }).notNull().default('0.00'),
  amountPaid: numeric('amount_paid', { precision: 18, scale: 2 }).notNull().default('0.00'),
  balanceDue: numeric('balance_due', { precision: 18, scale: 2 }).notNull().default('0.00'),
  matchStatus: vendorBillMatchStatusEnum('match_status').notNull().default('matched'),
  varianceNotes: text('variance_notes'),
  attachmentStorageName: varchar('attachment_storage_name', { length: 255 }),
  attachmentChecksumSha256: varchar('attachment_checksum_sha256', { length: 64 }),
  attachmentMimeType: varchar('attachment_mime_type', { length: 100 }),
  attachmentOriginalName: varchar('attachment_original_name', { length: 255 }),
  createdByUserId: uuid('created_by_user_id').notNull().references(() => users.id, { onDelete: 'restrict' }),
  approvedByUserId: uuid('approved_by_user_id').references(() => users.id, { onDelete: 'restrict' }),
  approvedAt: timestamp('approved_at', { withTimezone: true }),
  rowVersion: integer('row_version').notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex('vendor_bills_company_entry_number_uidx').on(table.companyId, table.billEntryNumber),
  uniqueIndex('vendor_bills_company_vendor_invoice_uidx').on(table.companyId, table.vendorId, table.vendorInvoiceNumber),
  index('vendor_bills_company_po_idx').on(table.companyId, table.purchaseOrderId, table.status),
  index('vendor_bills_company_project_idx').on(table.companyId, table.projectId, table.status),
  check('vendor_bills_vendor_invoice_required', sql`length(trim(${table.vendorInvoiceNumber})) > 0`),
  check('vendor_bills_dates_valid', sql`${table.dueDate} >= ${table.billDate}`),
  check(
    'vendor_bills_amounts_valid',
    sql`${table.subtotal} >= 0 and ${table.taxAmount} >= 0 and ${table.deductionAmount} >= 0 and ${table.grandTotal} >= 0 and ${table.amountPaid} >= 0 and ${table.balanceDue} >= 0`,
  ),
  check('vendor_bills_row_version_positive', sql`${table.rowVersion} > 0`),
]);

export const vendorBillLines = pgTable('vendor_bill_lines', {
  id: uuid('id').primaryKey().defaultRandom(),
  companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'restrict' }),
  vendorBillId: uuid('vendor_bill_id').notNull().references(() => vendorBills.id, { onDelete: 'cascade' }),
  purchaseOrderLineId: uuid('purchase_order_line_id').notNull().references(() => purchaseOrderLines.id, { onDelete: 'restrict' }),
  goodsReceiptLineId: uuid('goods_receipt_line_id').references(() => goodsReceiptLines.id, { onDelete: 'set null' }),
  itemId: uuid('item_id').notNull().references(() => items.id, { onDelete: 'restrict' }),
  descriptionSnapshot: varchar('description_snapshot', { length: 500 }).notNull(),
  billedQuantity: numeric('billed_quantity', { precision: 18, scale: 4 }).notNull(),
  billedUnitRate: numeric('billed_unit_rate', { precision: 18, scale: 2 }).notNull(),
  poUnitRate: numeric('po_unit_rate', { precision: 18, scale: 2 }).notNull(),
  acceptedGrnQuantity: numeric('accepted_grn_quantity', { precision: 18, scale: 4 }).notNull().default('0.0000'),
  taxPercent: numeric('tax_percent', { precision: 5, scale: 2 }).notNull().default('0.00'),
  taxAmount: numeric('tax_amount', { precision: 18, scale: 2 }).notNull().default('0.00'),
  lineTotal: numeric('line_total', { precision: 18, scale: 2 }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index('vendor_bill_lines_bill_idx').on(table.companyId, table.vendorBillId),
  index('vendor_bill_lines_po_line_idx').on(table.companyId, table.purchaseOrderLineId),
  check('vendor_bill_lines_qty_positive', sql`${table.billedQuantity} > 0`),
  check('vendor_bill_lines_rates_nonnegative', sql`${table.billedUnitRate} >= 0 and ${table.poUnitRate} >= 0 and ${table.acceptedGrnQuantity} >= 0`),
  check('vendor_bill_lines_tax_percent_range', sql`${table.taxPercent} >= 0 and ${table.taxPercent} <= 100`),
  check('vendor_bill_lines_total_nonnegative', sql`${table.lineTotal} >= 0`),
]);

export const vendorPayments = pgTable('vendor_payments', {
  id: uuid('id').primaryKey().defaultRandom(),
  paymentNumber: varchar('payment_number', { length: 40 }).notNull(),
  companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'restrict' }),
  vendorId: uuid('vendor_id').notNull().references(() => vendors.id, { onDelete: 'restrict' }),
  vendorBillId: uuid('vendor_bill_id').notNull().references(() => vendorBills.id, { onDelete: 'restrict' }),
  paymentDate: date('payment_date').notNull(),
  paymentMethod: financePaymentMethodEnum('payment_method').notNull(),
  amount: numeric('amount', { precision: 18, scale: 2 }).notNull(),
  referenceNumber: varchar('reference_number', { length: 160 }),
  status: receiptStatusEnum('status').notNull().default('recorded'),
  recordedByUserId: uuid('recorded_by_user_id').notNull().references(() => users.id, { onDelete: 'restrict' }),
  verifiedByUserId: uuid('verified_by_user_id').references(() => users.id, { onDelete: 'restrict' }),
  verifiedAt: timestamp('verified_at', { withTimezone: true }),
  notes: text('notes'),
  rowVersion: integer('row_version').notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex('vendor_payments_company_number_uidx').on(table.companyId, table.paymentNumber),
  index('vendor_payments_company_bill_idx').on(table.companyId, table.vendorBillId, table.status),
  index('vendor_payments_company_vendor_idx').on(table.companyId, table.vendorId, table.paymentDate),
  check('vendor_payments_amount_positive', sql`${table.amount} > 0`),
  check('vendor_payments_row_version_positive', sql`${table.rowVersion} > 0`),
]);

export const accountingExportRuns = pgTable('accounting_export_runs', {
  id: uuid('id').primaryKey().defaultRandom(),
  exportNumber: varchar('export_number', { length: 40 }).notNull(),
  companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'restrict' }),
  dateFrom: date('date_from').notNull(),
  dateTo: date('date_to').notNull(),
  exportFormat: tallyExportFormatEnum('export_format').notNull(),
  recordCountsJson: jsonb('record_counts_json').$type<TallyExportRecordCounts>().notNull(),
  fileStorageName: varchar('file_storage_name', { length: 255 }).notNull(),
  fileChecksumSha256: varchar('file_checksum_sha256', { length: 64 }).notNull(),
  generatedByUserId: uuid('generated_by_user_id').notNull().references(() => users.id, { onDelete: 'restrict' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex('accounting_export_runs_company_number_uidx').on(table.companyId, table.exportNumber),
  index('accounting_export_runs_company_created_idx').on(table.companyId, table.createdAt),
  check('accounting_export_runs_dates_valid', sql`${table.dateTo} >= ${table.dateFrom}`),
]);
