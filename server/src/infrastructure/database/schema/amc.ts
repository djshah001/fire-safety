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
import { customers, sites } from './crm.js';
import { invoices } from './finance.js';
import { users } from './identity.js';
import { stockLedgerEntries, warehouses } from './inventory.js';
import { itemBrandOfferings, items } from './masters.js';
import { companies } from './organizations.js';
import { projects } from './projects.js';
import { qualityChecklistTemplates } from './quality.js';

export const amcContractTypeEnum = pgEnum('amc_contract_type', [
  'comprehensive',
  'non_comprehensive',
]);

export const amcContractStatusEnum = pgEnum('amc_contract_status', [
  'draft',
  'active',
  'expired',
  'renewed',
  'cancelled',
]);

export const amcVisitFrequencyEnum = pgEnum('amc_visit_frequency', [
  'monthly',
  'quarterly',
  'half_yearly',
]);

export const amcBillingFrequencyEnum = pgEnum('amc_billing_frequency', [
  'upfront',
  'quarterly',
  'half_yearly',
]);

export const amcAssetCategoryEnum = pgEnum('amc_asset_category', [
  'hydrant_piping',
  'fire_alarm',
  'sprinkler_system',
  'fire_pump',
  'extinguishers',
  'general',
]);

export const amcAssetStatusEnum = pgEnum('amc_asset_status', [
  'active',
  'decommissioned',
]);

export const amcBillingStatusEnum = pgEnum('amc_billing_status', [
  'pending',
  'ready_for_invoicing',
  'invoiced',
  'cancelled',
]);

export const amcVisitStatusEnum = pgEnum('amc_visit_status', [
  'scheduled',
  'in_progress',
  'completed',
  'verified',
  'missed',
  'cancelled',
]);

export const amcTicketPriorityEnum = pgEnum('amc_ticket_priority', [
  'low',
  'medium',
  'high',
  'critical',
]);

export const amcTicketStatusEnum = pgEnum('amc_ticket_status', [
  'open',
  'assigned',
  'in_progress',
  'resolved',
  'closed',
  'cancelled',
]);

export const amcSpareBillingStatusEnum = pgEnum('amc_spare_billing_status', [
  'not_billable',
  'ready_for_invoicing',
  'invoiced',
]);

export type AmcChecklistItemType =
  | 'boolean_status'
  | 'numeric_reading'
  | 'select'
  | 'text';

export type AmcVisitChecklistResult = {
  itemKey: string;
  sectionKey?: string | null;
  sectionTitle?: string | null;
  itemType?: AmcChecklistItemType;
  title: string;
  status: 'pass' | 'fail' | 'na';
  numericValue?: number | null;
  unit?: string | null;
  minValue?: number | null;
  maxValue?: number | null;
  selectedOption?: string | null;
  outOfRange?: boolean;
  isMandatory?: boolean;
  requirePhotoOnFail?: boolean;
  remarks?: string | null;
};

export type AmcVisitPhotoFile = {
  storageName: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  checksumSha256: string;
};

export const amcContracts = pgTable(
  'amc_contracts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    amcNumber: varchar('amc_number', { length: 40 }).notNull(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'restrict' }),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id, { onDelete: 'restrict' }),
    siteId: uuid('site_id')
      .notNull()
      .references(() => sites.id, { onDelete: 'restrict' }),
    sourceProjectId: uuid('source_project_id').references(() => projects.id, {
      onDelete: 'set null',
    }),
    renewedFromAmcId: uuid('renewed_from_amc_id').references(
      (): AnyPgColumn => amcContracts.id,
      { onDelete: 'set null' },
    ),
    contractType: amcContractTypeEnum('contract_type').notNull(),
    status: amcContractStatusEnum('status').notNull().default('draft'),
    startDate: date('start_date').notNull(),
    endDate: date('end_date').notNull(),
    visitFrequency: amcVisitFrequencyEnum('visit_frequency').notNull(),
    billingFrequency: amcBillingFrequencyEnum('billing_frequency').notNull(),
    contractValue: numeric('contract_value', { precision: 18, scale: 2 })
      .notNull()
      .default('0.00'),
    currency: varchar('currency', { length: 3 }).notNull().default('INR'),
    assignedManagerUserId: uuid('assigned_manager_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    defaultTechnicianUserId: uuid('default_technician_user_id').references(
      () => users.id,
      { onDelete: 'restrict' },
    ),
    termsNotes: text('terms_notes'),
    expiryAlert60dSentAt: timestamp('expiry_alert_60d_sent_at', {
      withTimezone: true,
    }),
    expiryAlert30dSentAt: timestamp('expiry_alert_30d_sent_at', {
      withTimezone: true,
    }),
    createdByUserId: uuid('created_by_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancellationReason: text('cancellation_reason'),
    rowVersion: integer('row_version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex('amc_contracts_company_number_uidx').on(
      table.companyId,
      table.amcNumber,
    ),
    index('amc_contracts_company_status_idx').on(
      table.companyId,
      table.status,
      table.endDate,
    ),
    index('amc_contracts_company_customer_idx').on(
      table.companyId,
      table.customerId,
    ),
    index('amc_contracts_source_project_idx').on(
      table.companyId,
      table.sourceProjectId,
    ),
    check('amc_contracts_dates_valid', sql`${table.endDate} >= ${table.startDate}`),
    check('amc_contracts_value_nonnegative', sql`${table.contractValue} >= 0`),
    check('amc_contracts_currency_format', sql`${table.currency} ~ '^[A-Z]{3}$'`),
    check('amc_contracts_row_version_positive', sql`${table.rowVersion} > 0`),
  ],
);

export const amcInstalledAssets = pgTable(
  'amc_installed_assets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'restrict' }),
    amcContractId: uuid('amc_contract_id')
      .notNull()
      .references(() => amcContracts.id, { onDelete: 'cascade' }),
    siteId: uuid('site_id')
      .notNull()
      .references(() => sites.id, { onDelete: 'restrict' }),
    itemId: uuid('item_id').references(() => items.id, {
      onDelete: 'set null',
    }),
    assetName: varchar('asset_name', { length: 240 }).notNull(),
    assetCategory: amcAssetCategoryEnum('asset_category')
      .notNull()
      .default('general'),
    brandMake: varchar('brand_make', { length: 120 }),
    modelSerialNo: varchar('model_serial_no', { length: 160 }),
    locationTag: varchar('location_tag', { length: 200 }),
    quantity: numeric('quantity', { precision: 18, scale: 4 })
      .notNull()
      .default('1.0000'),
    warrantyEndDate: date('warranty_end_date'),
    nextRefillOrHydrotestDate: date('next_refill_or_hydrotest_date'),
    refillAlertSentAt: timestamp('refill_alert_sent_at', { withTimezone: true }),
    status: amcAssetStatusEnum('status').notNull().default('active'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index('amc_installed_assets_contract_idx').on(
      table.companyId,
      table.amcContractId,
      table.status,
    ),
    index('amc_installed_assets_refill_idx').on(
      table.companyId,
      table.nextRefillOrHydrotestDate,
      table.status,
    ),
    check(
      'amc_installed_assets_name_required',
      sql`length(trim(${table.assetName})) > 0`,
    ),
    check('amc_installed_assets_quantity_positive', sql`${table.quantity} > 0`),
  ],
);

export const amcBillingSchedules = pgTable(
  'amc_billing_schedules',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'restrict' }),
    amcContractId: uuid('amc_contract_id')
      .notNull()
      .references(() => amcContracts.id, { onDelete: 'cascade' }),
    installmentNumber: integer('installment_number').notNull(),
    dueDate: date('due_date').notNull(),
    amount: numeric('amount', { precision: 18, scale: 2 }).notNull(),
    billingStatus: amcBillingStatusEnum('billing_status')
      .notNull()
      .default('pending'),
    linkedInvoiceId: uuid('linked_invoice_id').references(() => invoices.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex('amc_billing_schedules_contract_installment_uidx').on(
      table.amcContractId,
      table.installmentNumber,
    ),
    index('amc_billing_schedules_company_status_due_idx').on(
      table.companyId,
      table.billingStatus,
      table.dueDate,
    ),
    check(
      'amc_billing_schedules_installment_positive',
      sql`${table.installmentNumber} > 0`,
    ),
    check(
      'amc_billing_schedules_amount_nonnegative',
      sql`${table.amount} >= 0`,
    ),
  ],
);

export const amcVisits = pgTable(
  'amc_visits',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    visitNumber: varchar('visit_number', { length: 40 }).notNull(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'restrict' }),
    amcContractId: uuid('amc_contract_id')
      .notNull()
      .references(() => amcContracts.id, { onDelete: 'cascade' }),
    scheduledDate: date('scheduled_date').notNull(),
    actualVisitDate: date('actual_visit_date'),
    assignedTechnicianUserId: uuid('assigned_technician_user_id').references(
      () => users.id,
      { onDelete: 'restrict' },
    ),
    checklistTemplateId: uuid('checklist_template_id').references(
      () => qualityChecklistTemplates.id,
      { onDelete: 'set null' },
    ),
    checklistResultsJson: jsonb('checklist_results_json')
      .$type<AmcVisitChecklistResult[]>()
      .notNull()
      .default([]),
    findingsSummary: text('findings_summary'),
    clientSignatoryName: varchar('client_signatory_name', { length: 160 }),
    clientSignatureDataUrl: text('client_signature_data_url'),
    clientRemarks: text('client_remarks'),
    healthScorePct: numeric('health_score_pct', { precision: 5, scale: 2 }),
    photoStorageNamesJson: jsonb('photo_storage_names_json')
      .$type<AmcVisitPhotoFile[]>()
      .notNull()
      .default([]),
    reportPdfStorageName: varchar('report_pdf_storage_name', { length: 255 }),
    reportPdfChecksumSha256: varchar('report_pdf_checksum_sha256', {
      length: 64,
    }),
    status: amcVisitStatusEnum('status').notNull().default('scheduled'),
    startedAt: timestamp('started_at', { withTimezone: true }),
    completedByUserId: uuid('completed_by_user_id').references(() => users.id, {
      onDelete: 'restrict',
    }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    verifiedByUserId: uuid('verified_by_user_id').references(() => users.id, {
      onDelete: 'restrict',
    }),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    rejectionRemarks: text('rejection_remarks'),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancellationReason: text('cancellation_reason'),
    rowVersion: integer('row_version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex('amc_visits_company_number_uidx').on(
      table.companyId,
      table.visitNumber,
    ),
    index('amc_visits_contract_status_idx').on(
      table.companyId,
      table.amcContractId,
      table.status,
      table.scheduledDate,
    ),
    index('amc_visits_technician_idx').on(
      table.companyId,
      table.assignedTechnicianUserId,
      table.status,
    ),
    check('amc_visits_row_version_positive', sql`${table.rowVersion} > 0`),
  ],
);

export const amcServiceTickets = pgTable(
  'amc_service_tickets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ticketNumber: varchar('ticket_number', { length: 40 }).notNull(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'restrict' }),
    amcContractId: uuid('amc_contract_id')
      .notNull()
      .references(() => amcContracts.id, { onDelete: 'cascade' }),
    assetId: uuid('asset_id').references(() => amcInstalledAssets.id, {
      onDelete: 'set null',
    }),
    sourceVisitId: uuid('source_visit_id').references(() => amcVisits.id, {
      onDelete: 'set null',
    }),
    priority: amcTicketPriorityEnum('priority').notNull().default('medium'),
    reportedByName: varchar('reported_by_name', { length: 160 }).notNull(),
    reportedAt: timestamp('reported_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    respondedAt: timestamp('responded_at', { withTimezone: true }),
    slaResponseDueAt: timestamp('sla_response_due_at', { withTimezone: true }),
    slaResolutionDueAt: timestamp('sla_resolution_due_at', { withTimezone: true }),
    issueDescription: text('issue_description').notNull(),
    assignedTechnicianUserId: uuid('assigned_technician_user_id').references(
      () => users.id,
      { onDelete: 'restrict' },
    ),
    rootCause: text('root_cause'),
    resolutionNotes: text('resolution_notes'),
    clientSignatoryName: varchar('client_signatory_name', { length: 160 }),
    status: amcTicketStatusEnum('status').notNull().default('open'),
    resolvedByUserId: uuid('resolved_by_user_id').references(() => users.id, {
      onDelete: 'restrict',
    }),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    closedByUserId: uuid('closed_by_user_id').references(() => users.id, {
      onDelete: 'restrict',
    }),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancellationReason: text('cancellation_reason'),
    rowVersion: integer('row_version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex('amc_service_tickets_company_number_uidx').on(
      table.companyId,
      table.ticketNumber,
    ),
    index('amc_service_tickets_contract_status_idx').on(
      table.companyId,
      table.amcContractId,
      table.status,
      table.priority,
    ),
    index('amc_service_tickets_technician_idx').on(
      table.companyId,
      table.assignedTechnicianUserId,
      table.status,
    ),
    check(
      'amc_service_tickets_reported_by_required',
      sql`length(trim(${table.reportedByName})) > 0`,
    ),
    check(
      'amc_service_tickets_issue_required',
      sql`length(trim(${table.issueDescription})) > 0`,
    ),
    check(
      'amc_service_tickets_row_version_positive',
      sql`${table.rowVersion} > 0`,
    ),
  ],
);

export const amcSpareConsumptions = pgTable(
  'amc_spare_consumptions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'restrict' }),
    amcContractId: uuid('amc_contract_id')
      .notNull()
      .references(() => amcContracts.id, { onDelete: 'cascade' }),
    visitId: uuid('visit_id').references(() => amcVisits.id, {
      onDelete: 'set null',
    }),
    ticketId: uuid('ticket_id').references(() => amcServiceTickets.id, {
      onDelete: 'set null',
    }),
    warehouseId: uuid('warehouse_id')
      .notNull()
      .references(() => warehouses.id, { onDelete: 'restrict' }),
    itemId: uuid('item_id')
      .notNull()
      .references(() => items.id, { onDelete: 'restrict' }),
    brandOfferingId: uuid('brand_offering_id').references(
      () => itemBrandOfferings.id,
      { onDelete: 'restrict' },
    ),
    quantity: numeric('quantity', { precision: 18, scale: 4 }).notNull(),
    unitRate: numeric('unit_rate', { precision: 18, scale: 2 })
      .notNull()
      .default('0.00'),
    isBillable: boolean('is_billable').notNull().default(false),
    billingStatus: amcSpareBillingStatusEnum('billing_status')
      .notNull()
      .default('not_billable'),
    linkedInvoiceId: uuid('linked_invoice_id').references(() => invoices.id, {
      onDelete: 'set null',
    }),
    stockLedgerEntryId: uuid('stock_ledger_entry_id').references(
      () => stockLedgerEntries.id,
      { onDelete: 'set null' },
    ),
    returnLedgerEntryId: uuid('return_ledger_entry_id').references(
      () => stockLedgerEntries.id,
      { onDelete: 'set null' },
    ),
    returnedByUserId: uuid('returned_by_user_id').references(() => users.id, {
      onDelete: 'restrict',
    }),
    returnedAt: timestamp('returned_at', { withTimezone: true }),
    returnReason: text('return_reason'),
    consumedByUserId: uuid('consumed_by_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index('amc_spare_consumptions_contract_idx').on(
      table.companyId,
      table.amcContractId,
      table.billingStatus,
    ),
    index('amc_spare_consumptions_visit_idx').on(table.visitId),
    index('amc_spare_consumptions_ticket_idx').on(table.ticketId),
    check(
      'amc_spare_consumptions_source_target_required',
      sql`${table.visitId} is not null or ${table.ticketId} is not null`,
    ),
    check('amc_spare_consumptions_qty_positive', sql`${table.quantity} > 0`),
    check(
      'amc_spare_consumptions_rate_nonnegative',
      sql`${table.unitRate} >= 0`,
    ),
  ],
);
