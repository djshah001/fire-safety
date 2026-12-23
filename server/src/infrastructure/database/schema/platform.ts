import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { users } from './identity.js';
import { companies } from './organizations.js';
import { outboxJobs } from './shared.js';
import type { CompanyQuotationSettings } from '../../../core/documents/quotationSettings.js';

export type CompanyBankDetails = {
  bankName?: string;
  accountName?: string;
  accountNumber?: string;
  ifscCode?: string;
  branchName?: string;
  upiId?: string;
};

export const companyCommercialSettings = pgTable(
  'company_commercial_settings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    legalName: varchar('legal_name', { length: 200 }),
    tradeName: varchar('trade_name', { length: 160 }),
    tagline: varchar('tagline', { length: 240 }),
    addressLine: varchar('address_line', { length: 500 }),
    gstin: varchar('gstin', { length: 15 }),
    pan: varchar('pan', { length: 10 }),
    contactPhone: varchar('contact_phone', { length: 40 }),
    contactEmail: varchar('contact_email', { length: 254 }),
    bankAccountDetailsJson: jsonb('bank_account_details_json')
      .$type<CompanyBankDetails>()
      .notNull()
      .default({}),
    fullLetterheadStorageName: varchar('full_letterhead_storage_name', { length: 255 }),
    fullFooterStorageName: varchar('full_footer_storage_name', { length: 255 }),
    brochureStorageName: varchar('brochure_storage_name', { length: 255 }),
    logoStorageName: varchar('logo_storage_name', { length: 255 }),
    signatureStorageName: varchar('signature_storage_name', { length: 255 }),
    stampStorageName: varchar('stamp_storage_name', { length: 255 }),
    quotationSettingsJsonb: jsonb('quotation_settings_jsonb')
      .$type<CompanyQuotationSettings>()
      .notNull()
      .default({} as CompanyQuotationSettings),
    defaultMarkupBasis: varchar('default_markup_basis', { length: 30 })
      .notNull()
      .default('supply_and_labour'),
    isProductionCommercialEnabled: boolean('is_production_commercial_enabled')
      .notNull()
      .default(false),
    documentNumberPrefix: varchar('document_number_prefix', { length: 12 })
      .notNull()
      .default('FS'),
    defaultSupervisorUserId: uuid('default_supervisor_user_id').references(
      () => users.id,
      { onDelete: 'set null' },
    ),
    adminOverrideDualApprovalThreshold: numeric(
      'admin_override_dual_approval_threshold',
      { precision: 18, scale: 2 },
    ).default('500000.00'),
    projectStartBackdateLimitDays: integer('project_start_backdate_limit_days')
      .notNull()
      .default(30),
    expenseReceiptThreshold: numeric('expense_receipt_threshold', {
      precision: 18,
      scale: 2,
    })
      .notNull()
      .default('500.00'),
    rowVersion: integer('row_version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex('company_commercial_settings_company_uidx').on(table.companyId),
    check(
      'company_commercial_settings_gstin_valid',
      sql`${table.gstin} is null or ${table.gstin} ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'`,
    ),
    check(
      'company_commercial_settings_pan_valid',
      sql`${table.pan} is null or ${table.pan} ~ '^[A-Z]{5}[0-9]{4}[A-Z]$'`,
    ),
    check(
      'company_commercial_settings_prefix_valid',
      sql`length(trim(${table.documentNumberPrefix})) between 1 and 12`,
    ),
    check(
      'company_commercial_settings_row_version_positive',
      sql`${table.rowVersion} > 0`,
    ),
    check(
      'company_commercial_settings_dual_threshold_nonneg',
      sql`${table.adminOverrideDualApprovalThreshold} is null or ${table.adminOverrideDualApprovalThreshold} >= 0`,
    ),
    check(
      'company_commercial_settings_backdate_limit_nonneg',
      sql`${table.projectStartBackdateLimitDays} >= 0`,
    ),
    check(
      'company_commercial_settings_expense_receipt_nonneg',
      sql`${table.expenseReceiptThreshold} >= 0`,
    ),
    check(
      'company_commercial_settings_default_markup_basis_valid',
      sql`${table.defaultMarkupBasis} in ('supply_and_labour', 'supply_only')`,
    ),
  ],
);

export const approvalEscalationLogs = pgTable(
  'approval_escalation_logs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    entityType: varchar('entity_type', { length: 60 }).notNull(),
    entityId: uuid('entity_id').notNull(),
    cycleKey: varchar('cycle_key', { length: 120 }).notNull().default('legacy'),
    pendingApproverUserId: uuid('pending_approver_user_id').references(
      () => users.id,
      { onDelete: 'set null' },
    ),
    reminderSentAt: timestamp('reminder_sent_at', { withTimezone: true }),
    escalatedAt: timestamp('escalated_at', { withTimezone: true }),
    escalatedToUserId: uuid('escalated_to_user_id').references(
      () => users.id,
      { onDelete: 'set null' },
    ),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex('approval_escalation_logs_entity_uidx').on(
      table.companyId,
      table.entityType,
      table.entityId,
      table.cycleKey,
    ),
    index('approval_escalation_logs_company_idx').on(
      table.companyId,
      table.entityType,
    ),
  ],
);

export const notificationDeliveries = pgTable(
  'notification_deliveries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    outboxJobId: uuid('outbox_job_id').references(() => outboxJobs.id, {
      onDelete: 'set null',
    }),
    channel: varchar('channel', { length: 30 }).notNull(),
    provider: varchar('provider', { length: 40 }),
    recipientName: varchar('recipient_name', { length: 160 }),
    recipientContact: varchar('recipient_contact', { length: 320 }).notNull(),
    status: varchar('status', { length: 30 }).notNull().default('queued'),
    providerMessageId: varchar('provider_message_id', { length: 200 }),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
    errorMessage: varchar('error_message', { length: 1_000 }),
    providerWebhookPayloadJson: jsonb('provider_webhook_payload_json').$type<
      Record<string, unknown> | null
    >(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index('notification_deliveries_provider_msg_idx').on(
      table.companyId,
      table.providerMessageId,
    ),
    uniqueIndex('notification_deliveries_provider_msg_uidx')
      .on(table.provider, table.providerMessageId)
      .where(sql`${table.provider} is not null and ${table.providerMessageId} is not null`),
    index('notification_deliveries_status_idx').on(
      table.companyId,
      table.status,
      table.createdAt,
    ),
  ],
);

export const adminOverrideCountersigns = pgTable(
  'admin_override_countersigns',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    entityType: varchar('entity_type', { length: 80 }).notNull(),
    entityId: uuid('entity_id').notNull(),
    revisionId: uuid('revision_id'),
    action: varchar('action', { length: 120 }).notNull(),
    amount: numeric('amount', { precision: 18, scale: 2 }),
    currency: varchar('currency', { length: 10 }),
    initiatorUserId: uuid('initiator_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    status: varchar('status', { length: 20 }).notNull().default('pending'),
    countersignerUserId: uuid('countersigner_user_id').references(
      () => users.id,
      { onDelete: 'restrict' },
    ),
    initiatorReason: text('initiator_reason').notNull(),
    decisionReason: text('decision_reason'),
    payloadHash: varchar('payload_hash', { length: 64 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    uniqueIndex('admin_override_countersigns_pending_uidx')
      .on(table.companyId, table.entityType, table.entityId, table.action)
      .where(sql`${table.status} = 'pending'`),
    index('admin_override_countersigns_company_status_idx').on(
      table.companyId,
      table.status,
      table.createdAt,
    ),
    check(
      'admin_override_countersigns_status_valid',
      sql`${table.status} in ('pending', 'approved', 'rejected', 'expired')`,
    ),
    check(
      'admin_override_countersigns_distinct_signer',
      sql`${table.countersignerUserId} is null or ${table.countersignerUserId} <> ${table.initiatorUserId}`,
    ),
  ],
);

export const companyHolidays = pgTable(
  'company_holidays',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    holidayDate: date('holiday_date', { mode: 'string' }).notNull(),
    name: varchar('name', { length: 120 }).notNull(),
    holidayType: varchar('holiday_type', { length: 30 }).notNull().default('company'),
    isActive: boolean('is_active').notNull().default(true),
    notes: text('notes'),
    rowVersion: integer('row_version').notNull().default(1),
    createdByUserId: uuid('created_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    updatedByUserId: uuid('updated_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('company_holidays_company_date_uidx').on(table.companyId, table.holidayDate),
    index('company_holidays_company_active_date_idx').on(
      table.companyId,
      table.isActive,
      table.holidayDate,
    ),
    check(
      'company_holidays_type_valid',
      sql`${table.holidayType} in ('national', 'regional', 'company')`,
    ),
    check('company_holidays_row_version_positive', sql`${table.rowVersion} > 0`),
  ],
);
