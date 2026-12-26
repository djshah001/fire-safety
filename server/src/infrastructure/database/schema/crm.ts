import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { users } from './identity.js';
import { companies } from './organizations.js';

export const masterStatusEnum = pgEnum('master_status', ['active', 'inactive']);
export const leadStageEnum = pgEnum('lead_stage', [
  'new',
  'contacted',
  'qualified',
  'design_authorized',
  'commercial_negotiation',
  'won',
  'lost',
  'on_hold',
]);
export const opportunityCommercialStateEnum = pgEnum('opportunity_commercial_state', [
  'unawarded',
  'quoted',
  'awarded',
  'lost',
  'on_hold',
]);
export const crmActivityTypeEnum = pgEnum('crm_activity_type', ['call', 'meeting', 'note']);
export const reminderRecurrenceEnum = pgEnum('reminder_recurrence', ['none', 'daily', 'weekly', 'monthly']);
export const reminderRuleStatusEnum = pgEnum('reminder_rule_status', ['active', 'completed', 'cancelled']);
export const reminderOccurrenceStatusEnum = pgEnum('reminder_occurrence_status', ['pending', 'completed', 'cancelled']);
export const crmImportTypeEnum = pgEnum('crm_import_type', ['customers', 'open_leads']);
export const crmImportBatchStatusEnum = pgEnum('crm_import_batch_status', ['staged', 'committing', 'completed', 'cancelled']);
export const crmImportRowStatusEnum = pgEnum('crm_import_row_status', ['valid', 'invalid', 'created', 'failed']);

export const serviceCategories = pgTable('service_categories', {
  id: uuid('id').primaryKey().defaultRandom(),
  companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'restrict' }),
  code: varchar('code', { length: 40 }).notNull(),
  name: varchar('name', { length: 120 }).notNull(),
  nameNormalized: varchar('name_normalized', { length: 120 }).notNull(),
  status: masterStatusEnum('status').notNull().default('active'),
  rowVersion: integer('row_version').notNull().default(1),
  createdByUserId: uuid('created_by_user_id').notNull().references(() => users.id, { onDelete: 'restrict' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex('service_categories_company_code_uidx').on(table.companyId, table.code),
  uniqueIndex('service_categories_company_name_uidx').on(table.companyId, table.nameNormalized),
  index('service_categories_company_status_idx').on(table.companyId, table.status),
  check('service_categories_row_version_positive', sql`${table.rowVersion} > 0`),
]);

export const leadPurposes = pgTable('lead_purposes', {
  id: uuid('id').primaryKey().defaultRandom(),
  companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'restrict' }),
  code: varchar('code', { length: 40 }).notNull(),
  name: varchar('name', { length: 120 }).notNull(),
  nameNormalized: varchar('name_normalized', { length: 120 }).notNull(),
  status: masterStatusEnum('status').notNull().default('active'),
  rowVersion: integer('row_version').notNull().default(1),
  createdByUserId: uuid('created_by_user_id').notNull().references(() => users.id, { onDelete: 'restrict' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex('lead_purposes_company_code_uidx').on(table.companyId, table.code),
  uniqueIndex('lead_purposes_company_name_uidx').on(table.companyId, table.nameNormalized),
  index('lead_purposes_company_status_idx').on(table.companyId, table.status),
  check('lead_purposes_row_version_positive', sql`${table.rowVersion} > 0`),
]);

export const marketSectors = pgTable('market_sectors', {
  id: uuid('id').primaryKey().defaultRandom(),
  companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'restrict' }),
  code: varchar('code', { length: 40 }).notNull(),
  name: varchar('name', { length: 120 }).notNull(),
  nameNormalized: varchar('name_normalized', { length: 120 }).notNull(),
  status: masterStatusEnum('status').notNull().default('active'),
  rowVersion: integer('row_version').notNull().default(1),
  createdByUserId: uuid('created_by_user_id').notNull().references(() => users.id, { onDelete: 'restrict' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex('market_sectors_company_code_uidx').on(table.companyId, table.code),
  uniqueIndex('market_sectors_company_name_uidx').on(table.companyId, table.nameNormalized),
  index('market_sectors_company_status_idx').on(table.companyId, table.status),
  check('market_sectors_row_version_positive', sql`${table.rowVersion} > 0`),
]);

export const customers = pgTable('customers', {
  id: uuid('id').primaryKey().defaultRandom(),
  companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'restrict' }),
  code: varchar('code', { length: 50 }),
  displayName: varchar('display_name', { length: 160 }).notNull(),
  displayNameNormalized: varchar('display_name_normalized', { length: 160 }).notNull(),
  legalName: varchar('legal_name', { length: 200 }),
  customerType: varchar('customer_type', { length: 30 }).notNull().default('business'),
  taxIdentifier: varchar('tax_identifier', { length: 40 }),
  gstin: varchar('gstin', { length: 15 }),
  pan: varchar('pan', { length: 10 }),
  status: masterStatusEnum('status').notNull().default('active'),
  mergedIntoCustomerId: uuid('merged_into_customer_id').references((): AnyPgColumn => customers.id, { onDelete: 'set null' }),
  mergedAt: timestamp('merged_at', { withTimezone: true }),
  rowVersion: integer('row_version').notNull().default(1),
  createdByUserId: uuid('created_by_user_id').notNull().references(() => users.id, { onDelete: 'restrict' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index('customers_company_name_idx').on(table.companyId, table.displayNameNormalized),
  uniqueIndex('customers_company_code_uidx').on(table.companyId, table.code).where(sql`${table.code} is not null`),
  uniqueIndex('customers_company_gstin_uidx').on(table.companyId, table.gstin).where(sql`${table.gstin} is not null`),
  index('customers_company_status_idx').on(table.companyId, table.status),
  index('customers_merged_into_idx').on(table.companyId, table.mergedIntoCustomerId),
  index('customers_display_name_trgm_idx').using('gin', table.displayName.op('gin_trgm_ops')),
  index('customers_legal_name_trgm_idx').using('gin', table.legalName.op('gin_trgm_ops')),
  check('customers_type_valid', sql`${table.customerType} in ('business', 'individual', 'government', 'other')`),
  check('customers_gstin_valid', sql`${table.gstin} is null or ${table.gstin} ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'`),
  check('customers_pan_valid', sql`${table.pan} is null or ${table.pan} ~ '^[A-Z]{5}[0-9]{4}[A-Z]$'`),
  check('customers_row_version_positive', sql`${table.rowVersion} > 0`),
]);

export const customerMembers = pgTable('customer_members', {
  customerId: uuid('customer_id').notNull().references(() => customers.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'cascade' }),
  role: varchar('role', { length: 30 }).notNull().default('editor'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  primaryKey({ name: 'customer_members_pk', columns: [table.customerId, table.userId] }),
  index('customer_members_user_idx').on(table.companyId, table.userId),
  check('customer_members_role_valid', sql`${table.role} in ('owner', 'editor', 'viewer')`),
]);

export const customerContacts = pgTable('customer_contacts', {
  id: uuid('id').primaryKey().defaultRandom(),
  companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'restrict' }),
  customerId: uuid('customer_id').notNull().references(() => customers.id, { onDelete: 'restrict' }),
  name: varchar('name', { length: 120 }).notNull(),
  jobTitle: varchar('job_title', { length: 100 }),
  phone: varchar('phone', { length: 30 }),
  phoneNormalized: varchar('phone_normalized', { length: 20 }),
  email: varchar('email', { length: 254 }),
  emailNormalized: varchar('email_normalized', { length: 254 }),
  isPrimary: boolean('is_primary').notNull().default(false),
  status: masterStatusEnum('status').notNull().default('active'),
  rowVersion: integer('row_version').notNull().default(1),
  createdByUserId: uuid('created_by_user_id').notNull().references(() => users.id, { onDelete: 'restrict' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index('customer_contacts_customer_status_idx').on(table.customerId, table.status),
  uniqueIndex('customer_contacts_customer_primary_uidx')
    .on(table.customerId)
    .where(sql`${table.isPrimary} = true and ${table.status} = 'active'`),
  index('customer_contacts_company_phone_idx').on(table.companyId, table.phoneNormalized),
  index('customer_contacts_company_email_idx').on(table.companyId, table.emailNormalized),
  check('customer_contacts_method_required', sql`${table.phoneNormalized} is not null or ${table.emailNormalized} is not null`),
  check('customer_contacts_row_version_positive', sql`${table.rowVersion} > 0`),
]);

export const customerAddresses = pgTable('customer_addresses', {
  id: uuid('id').primaryKey().defaultRandom(),
  companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'restrict' }),
  customerId: uuid('customer_id').notNull().references(() => customers.id, { onDelete: 'restrict' }),
  label: varchar('label', { length: 80 }).notNull(),
  addressLine1: varchar('address_line_1', { length: 200 }).notNull(),
  addressLine2: varchar('address_line_2', { length: 200 }),
  city: varchar('city', { length: 100 }).notNull(),
  state: varchar('state', { length: 100 }),
  postalCode: varchar('postal_code', { length: 20 }),
  country: varchar('country', { length: 100 }),
  status: masterStatusEnum('status').notNull().default('active'),
  rowVersion: integer('row_version').notNull().default(1),
  createdByUserId: uuid('created_by_user_id').notNull().references(() => users.id, { onDelete: 'restrict' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index('customer_addresses_customer_status_idx').on(table.customerId, table.status),
  check('customer_addresses_row_version_positive', sql`${table.rowVersion} > 0`),
]);

export const sites = pgTable('sites', {
  id: uuid('id').primaryKey().defaultRandom(),
  companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'restrict' }),
  customerId: uuid('customer_id').notNull().references(() => customers.id, { onDelete: 'restrict' }),
  name: varchar('name', { length: 120 }).notNull(),
  addressLine1: varchar('address_line_1', { length: 200 }).notNull(),
  addressLine2: varchar('address_line_2', { length: 200 }),
  city: varchar('city', { length: 100 }).notNull(),
  state: varchar('state', { length: 100 }),
  postalCode: varchar('postal_code', { length: 20 }),
  country: varchar('country', { length: 100 }),
  siteType: text('site_type').notNull().default('commercial'),
  layoutStatus: text('layout_status').notNull().default('pending'),
  layoutVerifiedByUserId: uuid('layout_verified_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  layoutVerifiedAt: timestamp('layout_verified_at', { withTimezone: true }),
  status: masterStatusEnum('status').notNull().default('active'),
  rowVersion: integer('row_version').notNull().default(1),
  createdByUserId: uuid('created_by_user_id').notNull().references(() => users.id, { onDelete: 'restrict' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index('sites_customer_status_idx').on(table.customerId, table.status),
  index('sites_company_name_idx').on(table.companyId, table.name),
  index('sites_name_trgm_idx').using('gin', table.name.op('gin_trgm_ops')),
  check('sites_site_type_valid', sql`${table.siteType} in ('residential', 'commercial', 'industrial', 'warehouse', 'institutional', 'mixed_use')`),
  check('sites_layout_status_valid', sql`${table.layoutStatus} in ('pending', 'draft', 'verified', 'not_applicable')`),
  check('sites_row_version_positive', sql`${table.rowVersion} > 0`),
]);

export const siteStructures = pgTable('site_structures', {
  id: uuid('id').primaryKey().defaultRandom(),
  companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'restrict' }),
  siteId: uuid('site_id').notNull().references(() => sites.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  nameNormalized: text('name_normalized').notNull(),
  structureType: text('structure_type').notNull().default('tower'),
  sortOrder: integer('sort_order').notNull().default(1),
  status: text('status').notNull().default('active'),
  notes: text('notes'),
  rowVersion: integer('row_version').notNull().default(1),
  createdByUserId: uuid('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex('site_structures_company_site_name_active_uidx')
    .on(table.companyId, table.siteId, table.nameNormalized)
    .where(sql`${table.status} = 'active'`),
  index('site_structures_company_site_order_idx').on(table.companyId, table.siteId, table.sortOrder),
  check('site_structures_name_required', sql`length(trim(${table.name})) > 0`),
  check('site_structures_type_valid', sql`${table.structureType} in ('tower', 'wing', 'block', 'shed', 'podium', 'utility', 'yard')`),
  check('site_structures_status_valid', sql`${table.status} in ('active', 'archived')`),
  check('site_structures_row_version_positive', sql`${table.rowVersion} > 0`),
]);

export const siteFloors = pgTable('site_floors', {
  id: uuid('id').primaryKey().defaultRandom(),
  companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'restrict' }),
  siteId: uuid('site_id').notNull().references(() => sites.id, { onDelete: 'cascade' }),
  structureId: uuid('structure_id').notNull().references(() => siteStructures.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  nameNormalized: text('name_normalized').notNull(),
  floorType: text('floor_type').notNull().default('typical'),
  levelIndex: integer('level_index').notNull(),
  sortOrder: integer('sort_order').notNull().default(1),
  status: text('status').notNull().default('active'),
  rowVersion: integer('row_version').notNull().default(1),
  createdByUserId: uuid('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex('site_floors_company_structure_name_active_uidx')
    .on(table.companyId, table.structureId, table.nameNormalized)
    .where(sql`${table.status} = 'active'`),
  index('site_floors_company_structure_level_idx').on(table.companyId, table.structureId, table.levelIndex, table.sortOrder),
  check('site_floors_name_required', sql`length(trim(${table.name})) > 0`),
  check('site_floors_type_valid', sql`${table.floorType} in ('basement', 'stilt', 'lower_ground', 'ground', 'podium', 'mezzanine', 'typical', 'refuge', 'service', 'terrace', 'roof', 'open_yard')`),
  check('site_floors_status_valid', sql`${table.status} in ('active', 'archived')`),
  check('site_floors_row_version_positive', sql`${table.rowVersion} > 0`),
]);

export const leads = pgTable('leads', {
  id: uuid('id').primaryKey().defaultRandom(),
  companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'restrict' }),
  leadNumber: varchar('lead_number', { length: 40 }).notNull(),
  inquiryName: varchar('inquiry_name', { length: 160 }).notNull(),
  companyName: varchar('company_name', { length: 200 }),
  contactName: varchar('contact_name', { length: 120 }).notNull(),
  phone: varchar('phone', { length: 30 }),
  phoneNormalized: varchar('phone_normalized', { length: 20 }),
  email: varchar('email', { length: 254 }),
  emailNormalized: varchar('email_normalized', { length: 254 }),
  address: varchar('address', { length: 500 }),
  source: varchar('source', { length: 100 }).notNull(),
  serviceCategoryId: uuid('service_category_id').notNull().references(() => serviceCategories.id, { onDelete: 'restrict' }),
  purposeId: uuid('purpose_id').notNull().references(() => leadPurposes.id, { onDelete: 'restrict' }),
  sectorId: uuid('sector_id').notNull().references(() => marketSectors.id, { onDelete: 'restrict' }),
  ownerUserId: uuid('owner_user_id').notNull().references(() => users.id, { onDelete: 'restrict' }),
  customerId: uuid('customer_id').references(() => customers.id, { onDelete: 'restrict' }),
  primaryContactId: uuid('primary_contact_id').references(() => customerContacts.id, { onDelete: 'restrict' }),
  siteId: uuid('site_id').references(() => sites.id, { onDelete: 'restrict' }),
  stage: leadStageEnum('stage').notNull().default('new'),
  previousStage: leadStageEnum('previous_stage'),
  lostReason: varchar('lost_reason', { length: 500 }),
  qualificationNotes: varchar('qualification_notes', { length: 1000 }),
  estimatedTowers: integer('estimated_towers'),
  estimatedFloors: integer('estimated_floors'),
  rowVersion: integer('row_version').notNull().default(1),
  createdByUserId: uuid('created_by_user_id').notNull().references(() => users.id, { onDelete: 'restrict' }),
  updatedByUserId: uuid('updated_by_user_id').references(() => users.id, { onDelete: 'restrict' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex('leads_company_number_uidx').on(table.companyId, table.leadNumber),
  index('leads_company_owner_stage_idx').on(table.companyId, table.ownerUserId, table.stage),
  index('leads_company_updated_by_idx').on(table.companyId, table.updatedByUserId),
  index('leads_company_purpose_idx').on(table.companyId, table.purposeId),
  index('leads_company_sector_idx').on(table.companyId, table.sectorId),
  index('leads_company_phone_idx').on(table.companyId, table.phoneNormalized),
  index('leads_company_email_idx').on(table.companyId, table.emailNormalized),
  check('leads_contact_method_required', sql`${table.phoneNormalized} is not null or ${table.emailNormalized} is not null`),
  check('leads_lost_reason_consistent', sql`(${table.stage} = 'lost' and ${table.lostReason} is not null) or (${table.stage} <> 'lost' and ${table.lostReason} is null)`),
  check('leads_estimated_towers_positive', sql`${table.estimatedTowers} is null or ${table.estimatedTowers} > 0`),
  check('leads_estimated_floors_positive', sql`${table.estimatedFloors} is null or ${table.estimatedFloors} > 0`),
  check('leads_row_version_positive', sql`${table.rowVersion} > 0`),
]);

export const leadServiceCategories = pgTable('lead_service_categories', {
  id: uuid('id').primaryKey().defaultRandom(),
  companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'cascade' }),
  leadId: uuid('lead_id').notNull().references(() => leads.id, { onDelete: 'cascade' }),
  serviceCategoryId: uuid('service_category_id').notNull().references(() => serviceCategories.id, { onDelete: 'restrict' }),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex('lead_service_categories_company_lead_cat_uidx').on(table.companyId, table.leadId, table.serviceCategoryId),
  index('lead_service_categories_company_cat_lead_idx').on(table.companyId, table.serviceCategoryId, table.leadId),
]);

export const leadMembers = pgTable('lead_members', {
  leadId: uuid('lead_id').notNull().references(() => leads.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'cascade' }),
  role: varchar('role', { length: 30 }).notNull().default('collaborator'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  primaryKey({ name: 'lead_members_pk', columns: [table.leadId, table.userId] }),
  index('lead_members_user_idx').on(table.companyId, table.userId),
  check('lead_members_role_valid', sql`${table.role} in ('owner', 'collaborator', 'viewer')`),
]);

export const crmActivities = pgTable('crm_activities', {
  id: uuid('id').primaryKey().defaultRandom(),
  companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'restrict' }),
  leadId: uuid('lead_id').notNull().references(() => leads.id, { onDelete: 'restrict' }),
  type: crmActivityTypeEnum('type').notNull(),
  summary: varchar('summary', { length: 2_000 }).notNull(),
  occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
  createdByUserId: uuid('created_by_user_id').notNull().references(() => users.id, { onDelete: 'restrict' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index('crm_activities_lead_occurred_idx').on(table.companyId, table.leadId, table.occurredAt),
]);

export const reminderRules = pgTable('reminder_rules', {
  id: uuid('id').primaryKey().defaultRandom(),
  companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'restrict' }),
  leadId: uuid('lead_id').notNull().references(() => leads.id, { onDelete: 'restrict' }),
  assigneeUserId: uuid('assignee_user_id').notNull().references(() => users.id, { onDelete: 'restrict' }),
  title: varchar('title', { length: 200 }).notNull(),
  timezone: varchar('timezone', { length: 80 }).notNull(),
  recurrence: reminderRecurrenceEnum('recurrence').notNull().default('none'),
  status: reminderRuleStatusEnum('status').notNull().default('active'),
  rowVersion: integer('row_version').notNull().default(1),
  createdByUserId: uuid('created_by_user_id').notNull().references(() => users.id, { onDelete: 'restrict' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index('reminder_rules_lead_status_idx').on(table.companyId, table.leadId, table.status),
  check('reminder_rules_row_version_positive', sql`${table.rowVersion} > 0`),
]);

export const reminderOccurrences = pgTable('reminder_occurrences', {
  id: uuid('id').primaryKey().defaultRandom(),
  companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'restrict' }),
  ruleId: uuid('rule_id').notNull().references(() => reminderRules.id, { onDelete: 'restrict' }),
  leadId: uuid('lead_id').notNull().references(() => leads.id, { onDelete: 'restrict' }),
  assigneeUserId: uuid('assignee_user_id').notNull().references(() => users.id, { onDelete: 'restrict' }),
  dueAt: timestamp('due_at', { withTimezone: true }).notNull(),
  status: reminderOccurrenceStatusEnum('status').notNull().default('pending'),
  completedAt: timestamp('completed_at', { withTimezone: true }),
  completedByUserId: uuid('completed_by_user_id').references(() => users.id, { onDelete: 'restrict' }),
  rowVersion: integer('row_version').notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex('reminder_occurrences_rule_due_uidx').on(table.ruleId, table.dueAt),
  index('reminder_occurrences_assignee_due_idx').on(table.companyId, table.assigneeUserId, table.status, table.dueAt),
  index('reminder_occurrences_lead_due_idx').on(table.companyId, table.leadId, table.dueAt),
  check('reminder_occurrences_row_version_positive', sql`${table.rowVersion} > 0`),
  check('reminder_occurrences_completion_consistent', sql`(${table.status} = 'completed' and ${table.completedAt} is not null and ${table.completedByUserId} is not null) or (${table.status} <> 'completed' and ${table.completedAt} is null and ${table.completedByUserId} is null)`),
]);

export const leadAttachments = pgTable('lead_attachments', {
  id: uuid('id').primaryKey().defaultRandom(),
  companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'restrict' }),
  leadId: uuid('lead_id').notNull().references(() => leads.id, { onDelete: 'restrict' }),
  originalName: varchar('original_name', { length: 255 }).notNull(),
  storageName: varchar('storage_name', { length: 255 }).notNull(),
  mimeType: varchar('mime_type', { length: 100 }).notNull(),
  sizeBytes: integer('size_bytes').notNull(),
  checksumSha256: varchar('checksum_sha256', { length: 64 }).notNull(),
  createdByUserId: uuid('created_by_user_id').notNull().references(() => users.id, { onDelete: 'restrict' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex('lead_attachments_storage_name_uidx').on(table.storageName),
  index('lead_attachments_lead_created_idx').on(table.companyId, table.leadId, table.createdAt),
  check('lead_attachments_size_positive', sql`${table.sizeBytes} > 0 and ${table.sizeBytes} <= 20971520`),
]);

export type CrmImportPayload = Record<string, string | null>;
export type CrmImportIssue = { field?: string; message: string };

export const crmImportBatches = pgTable('crm_import_batches', {
  id: uuid('id').primaryKey().defaultRandom(),
  companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'restrict' }),
  type: crmImportTypeEnum('type').notNull(),
  status: crmImportBatchStatusEnum('status').notNull().default('staged'),
  originalName: varchar('original_name', { length: 255 }).notNull(),
  storageName: varchar('storage_name', { length: 255 }).notNull(),
  mimeType: varchar('mime_type', { length: 100 }).notNull(),
  sizeBytes: integer('size_bytes').notNull(),
  checksumSha256: varchar('checksum_sha256', { length: 64 }).notNull(),
  totalRows: integer('total_rows').notNull(),
  validRows: integer('valid_rows').notNull(),
  invalidRows: integer('invalid_rows').notNull(),
  rowVersion: integer('row_version').notNull().default(1),
  createdByUserId: uuid('created_by_user_id').notNull().references(() => users.id, { onDelete: 'restrict' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  committedAt: timestamp('committed_at', { withTimezone: true }),
}, (table) => [
  uniqueIndex('crm_import_batches_storage_name_uidx').on(table.storageName),
  index('crm_import_batches_company_created_idx').on(table.companyId, table.createdAt),
  check('crm_import_batches_counts_valid', sql`${table.totalRows} >= 0 and ${table.validRows} >= 0 and ${table.invalidRows} >= 0 and ${table.totalRows} = ${table.validRows} + ${table.invalidRows}`),
  check('crm_import_batches_file_size_valid', sql`${table.sizeBytes} > 0 and ${table.sizeBytes} <= 5242880`),
  check('crm_import_batches_row_version_positive', sql`${table.rowVersion} > 0`),
]);

export const crmImportRows = pgTable('crm_import_rows', {
  id: uuid('id').primaryKey().defaultRandom(),
  companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'restrict' }),
  batchId: uuid('batch_id').notNull().references(() => crmImportBatches.id, { onDelete: 'cascade' }),
  rowNumber: integer('row_number').notNull(),
  payload: jsonb('payload').$type<CrmImportPayload>().notNull(),
  issues: jsonb('issues').$type<CrmImportIssue[]>().notNull().default([]),
  warnings: jsonb('warnings').$type<CrmImportIssue[]>().notNull().default([]),
  status: crmImportRowStatusEnum('status').notNull(),
  createdRecordId: uuid('created_record_id'),
  resultMessage: varchar('result_message', { length: 500 }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex('crm_import_rows_batch_row_uidx').on(table.batchId, table.rowNumber),
  index('crm_import_rows_batch_status_idx').on(table.companyId, table.batchId, table.status),
  check('crm_import_rows_row_number_valid', sql`${table.rowNumber} >= 2`),
  check('crm_import_rows_result_consistent', sql`(${table.status} = 'created' and ${table.createdRecordId} is not null) or ${table.status} <> 'created'`),
]);

export const opportunities = pgTable('opportunities', {
  id: uuid('id').primaryKey().defaultRandom(),
  companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'restrict' }),
  leadId: uuid('lead_id').notNull().references(() => leads.id, { onDelete: 'restrict' }),
  customerId: uuid('customer_id').notNull().references(() => customers.id, { onDelete: 'restrict' }),
  primaryContactId: uuid('primary_contact_id').notNull().references(() => customerContacts.id, { onDelete: 'restrict' }),
  siteId: uuid('site_id').references(() => sites.id, { onDelete: 'restrict' }),
  title: varchar('title', { length: 200 }).notNull(),
  commercialState: opportunityCommercialStateEnum('commercial_state').notNull().default('unawarded'),
  previousCommercialState: opportunityCommercialStateEnum('previous_commercial_state'),
  rowVersion: integer('row_version').notNull().default(1),
  createdByUserId: uuid('created_by_user_id').notNull().references(() => users.id, { onDelete: 'restrict' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex('opportunities_company_lead_uidx').on(table.companyId, table.leadId),
  index('opportunities_company_customer_idx').on(table.companyId, table.customerId),
  index('opportunities_company_commercial_state_idx').on(table.companyId, table.commercialState),
  check('opportunities_row_version_positive', sql`${table.rowVersion} > 0`),
]);

export const opportunityAttachments = pgTable('opportunity_attachments', {
  id: uuid('id').primaryKey().defaultRandom(),
  companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'restrict' }),
  opportunityId: uuid('opportunity_id').notNull().references(() => opportunities.id, { onDelete: 'restrict' }),
  originalName: varchar('original_name', { length: 255 }).notNull(),
  storageName: varchar('storage_name', { length: 255 }).notNull(),
  mimeType: varchar('mime_type', { length: 100 }).notNull(),
  sizeBytes: integer('size_bytes').notNull(),
  checksumSha256: varchar('checksum_sha256', { length: 64 }).notNull(),
  uploadedByUserId: uuid('uploaded_by_user_id').notNull().references(() => users.id, { onDelete: 'restrict' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex('opportunity_attachments_storage_name_uidx').on(table.storageName),
  index('opportunity_attachments_opportunity_created_idx').on(table.companyId, table.opportunityId, table.createdAt),
  check(
    'opportunity_attachments_size_positive',
    sql`${table.sizeBytes} > 0 and ((lower(${table.originalName}) ~ '\\.(dwg|dxf)$' and ${table.sizeBytes} <= 104857600) or (lower(${table.originalName}) !~ '\\.(dwg|dxf)$' and ${table.sizeBytes} <= 20971520))`,
  ),
]);

export const opportunityMembers = pgTable('opportunity_members', {
  opportunityId: uuid('opportunity_id').notNull().references(() => opportunities.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'cascade' }),
  role: varchar('role', { length: 30 }).notNull().default('member'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  primaryKey({ name: 'opportunity_members_pk', columns: [table.opportunityId, table.userId] }),
  index('opportunity_members_user_idx').on(table.companyId, table.userId),
  check('opportunity_members_role_valid', sql`${table.role} in ('owner', 'sales', 'viewer')`),
]);

export type Customer = typeof customers.$inferSelect;
export type Site = typeof sites.$inferSelect;
export type SiteStructure = typeof siteStructures.$inferSelect;
export type SiteFloor = typeof siteFloors.$inferSelect;
export type Lead = typeof leads.$inferSelect;
export type LeadServiceCategory = typeof leadServiceCategories.$inferSelect;
export type Opportunity = typeof opportunities.$inferSelect;
export type OpportunityAttachment = typeof opportunityAttachments.$inferSelect;
export type CrmActivity = typeof crmActivities.$inferSelect;
export type ReminderOccurrence = typeof reminderOccurrences.$inferSelect;
export type LeadAttachment = typeof leadAttachments.$inferSelect;
export type CrmImportBatch = typeof crmImportBatches.$inferSelect;
export type CrmImportRow = typeof crmImportRows.$inferSelect;
