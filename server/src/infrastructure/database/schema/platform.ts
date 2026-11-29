import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { users } from './identity.js';
import { companies } from './organizations.js';
import { outboxJobs } from './shared.js';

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
    logoStorageName: varchar('logo_storage_name', { length: 255 }),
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
    index('notification_deliveries_status_idx').on(
      table.companyId,
      table.status,
      table.createdAt,
    ),
  ],
);
