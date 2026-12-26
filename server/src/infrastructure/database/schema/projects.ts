import { sql } from 'drizzle-orm';
import { boolean, check, date, index, integer, jsonb, numeric, pgEnum, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core';
import { customers, opportunities, siteFloors, siteStructures, sites } from './crm.js';
import { boqRevisions, designCustomerDecisions, designJobs, designPackageRevisions, quotationCustomerDecisions, quotationRevisions } from './engineering.js';
import { users } from './identity.js';
import { companies } from './organizations.js';

export const projectBillingModeEnum = pgEnum('project_billing_mode', [
  'legacy_milestone',
  'payment_schedule',
]);

export type DlpRemediationSnapshot = {
  reopenedAt: string;
  reopenedByUserId: string;
  reason: string;
  closedAt?: string | null;
  closedByUserId?: string | null;
  closureNotes?: string | null;
  openPunchItemIds?: string[];
  warrantyMirIds?: string[];
  warrantyDcIds?: string[];
};

export const projects = pgTable('projects', {
  id: uuid('id').primaryKey().defaultRandom(),
  companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'restrict' }),
  projectNumber: varchar('project_number', { length: 40 }).notNull(),
  opportunityId: uuid('opportunity_id').notNull().references(() => opportunities.id, { onDelete: 'restrict' }),
  customerId: uuid('customer_id').notNull().references(() => customers.id, { onDelete: 'restrict' }),
  siteId: uuid('site_id').notNull().references(() => sites.id, { onDelete: 'restrict' }),
  title: varchar('title', { length: 200 }).notNull(),
  status: varchar('status', { length: 30 }).notNull().default('started'),
  startDate: date('start_date').notNull(),
  targetCompletionDate: date('target_completion_date').notNull(),
  startReason: varchar('start_reason', { length: 1_000 }).notNull(),
  startedByUserId: uuid('started_by_user_id').notNull().references(() => users.id, { onDelete: 'restrict' }),
  manualFulfillmentPlan: boolean('manual_fulfillment_plan').notNull().default(false),
  billingMode: projectBillingModeEnum('billing_mode').notNull().default('legacy_milestone'),
  dlpRemediationSnapshotsJsonb: jsonb('dlp_remediation_snapshots_jsonb')
    .$type<DlpRemediationSnapshot[]>()
    .notNull()
    .default([]),
  rowVersion: integer('row_version').notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex('projects_company_number_uidx').on(table.companyId, table.projectNumber),
  uniqueIndex('projects_company_opportunity_uidx').on(table.companyId, table.opportunityId),
  index('projects_company_status_idx').on(table.companyId, table.status, table.targetCompletionDate),
  index('projects_company_status_opp_idx').on(table.companyId, table.status, table.opportunityId),
  index('projects_company_customer_idx').on(table.companyId, table.customerId),
  index('projects_company_site_idx').on(table.companyId, table.siteId),
  index('projects_project_number_trgm_idx').using('gin', table.projectNumber.op('gin_trgm_ops')),
  index('projects_title_trgm_idx').using('gin', table.title.op('gin_trgm_ops')),
  check('projects_status_valid', sql`${table.status} in ('started', 'on_hold', 'completed', 'dlp_reopened', 'commercial_closed', 'cancelled')`),
  check('projects_dates_valid', sql`${table.targetCompletionDate} >= ${table.startDate}`),
  check('projects_start_reason_required', sql`length(trim(${table.startReason})) > 0`),
  check('projects_row_version_positive', sql`${table.rowVersion} > 0`),
]);

export const projectMembers = pgTable('project_members', {
  projectId: uuid('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'restrict' }),
  companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'restrict' }),
  role: varchar('role', { length: 30 }).notNull(),
  assignedByUserId: uuid('assigned_by_user_id').notNull().references(() => users.id, { onDelete: 'restrict' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  primaryKey({ name: 'project_members_pk', columns: [table.projectId, table.userId] }),
  index('project_members_user_idx').on(table.companyId, table.userId, table.projectId),
  index('project_members_user_project_idx').on(table.userId, table.projectId),
  check('project_members_role_valid', sql`${table.role} in ('project_manager', 'sales', 'design', 'purchase', 'site_engineer', 'member', 'viewer')`),
]);

export const projectDesignBaselines = pgTable('project_design_baselines', {
  id: uuid('id').primaryKey().defaultRandom(),
  companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'restrict' }),
  projectId: uuid('project_id').notNull().references(() => projects.id, { onDelete: 'restrict' }),
  designJobId: uuid('design_job_id').notNull().references(() => designJobs.id, { onDelete: 'restrict' }),
  designRevisionId: uuid('design_revision_id').notNull().references(() => designPackageRevisions.id, { onDelete: 'restrict' }),
  designCustomerDecisionId: uuid('design_customer_decision_id').notNull().references(() => designCustomerDecisions.id, { onDelete: 'restrict' }),
  boqRevisionId: uuid('boq_revision_id').references(() => boqRevisions.id, { onDelete: 'restrict' }),
  customerEvidenceSnapshot: varchar('customer_evidence_snapshot', { length: 1_000 }).notNull(),
  createdByUserId: uuid('created_by_user_id').notNull().references(() => users.id, { onDelete: 'restrict' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex('project_design_baselines_project_uidx').on(table.projectId),
  index('project_design_baselines_revision_idx').on(table.companyId, table.designRevisionId),
]);

export const projectCommercialBaselines = pgTable('project_commercial_baselines', {
  id: uuid('id').primaryKey().defaultRandom(),
  companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'restrict' }),
  projectId: uuid('project_id').notNull().references(() => projects.id, { onDelete: 'restrict' }),
  quotationRevisionId: uuid('quotation_revision_id').notNull().references(() => quotationRevisions.id, { onDelete: 'restrict' }),
  quotationCustomerDecisionId: uuid('quotation_customer_decision_id').notNull().references(() => quotationCustomerDecisions.id, { onDelete: 'restrict' }),
  customerEvidenceSnapshot: varchar('customer_evidence_snapshot', { length: 1_000 }).notNull(),
  customerOrderReference: varchar('customer_order_reference', { length: 500 }),
  originalContractValue: numeric('original_contract_value', { precision: 18, scale: 2 }),
  variationCostDelta: numeric('variation_cost_delta', { precision: 18, scale: 2 }).notNull().default('0.00'),
  revisedContractValue: numeric('revised_contract_value', { precision: 18, scale: 2 }),
  contractualCompletionDate: date('contractual_completion_date'),
  ldEnabled: boolean('ld_enabled').notNull().default(false),
  ldRatePercentPerWeek: numeric('ld_rate_percent_per_week', { precision: 5, scale: 2 }).notNull().default('0.50'),
  ldCapPercent: numeric('ld_cap_percent', { precision: 5, scale: 2 }).notNull().default('5.00'),
  retentionPercent: numeric('retention_percent', { precision: 5, scale: 2 }).notNull().default('0.00'),
  acceptedAt: timestamp('accepted_at', { withTimezone: true }).notNull(),
  createdByUserId: uuid('created_by_user_id').notNull().references(() => users.id, { onDelete: 'restrict' }),
  rowVersion: integer('row_version').notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }),
}, (table) => [
  uniqueIndex('project_commercial_baselines_project_uidx').on(table.projectId),
  uniqueIndex('project_commercial_baselines_quotation_uidx').on(table.quotationRevisionId),
  check('project_commercial_baselines_row_version_positive', sql`${table.rowVersion} > 0`),
]);

export const projectPrivateFiles = pgTable('project_private_files', {
  id: uuid('id').primaryKey().defaultRandom(),
  companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'restrict' }),
  projectId: uuid('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  category: varchar('category', { length: 50 }).notNull(),
  originalName: varchar('original_name', { length: 255 }).notNull(),
  storageName: varchar('storage_name', { length: 255 }).notNull(),
  mimeType: varchar('mime_type', { length: 120 }).notNull(),
  sizeBytes: integer('size_bytes').notNull(),
  checksumSha256: varchar('checksum_sha256', { length: 64 }).notNull(),
  uploadedByUserId: uuid('uploaded_by_user_id').notNull().references(() => users.id, { onDelete: 'restrict' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex('project_private_files_storage_uidx').on(table.companyId, table.storageName),
  index('project_private_files_project_category_idx').on(table.companyId, table.projectId, table.category),
  check(
    'project_private_files_category_valid',
    sql`${table.category} in ('expense_receipt', 'inspection_photo', 'test_certificate', 'punch_photo', 'handover_clearance', 'handover_noc', 'handover_completion', 'pod_photo', 'eot_evidence', 'variation_evidence', 'general')`,
  ),
  check('project_private_files_size_positive', sql`${table.sizeBytes} > 0`),
]);

export const projectReviewDelegates = pgTable('project_review_delegates', {
  id: uuid('id').primaryKey().defaultRandom(),
  companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'restrict' }),
  projectId: uuid('project_id').references(() => projects.id, { onDelete: 'cascade' }),
  delegatorUserId: uuid('delegator_user_id').notNull().references(() => users.id, { onDelete: 'restrict' }),
  delegateUserId: uuid('delegate_user_id').notNull().references(() => users.id, { onDelete: 'restrict' }),
  permissionCode: varchar('permission_code', { length: 120 }).notNull(),
  validFrom: timestamp('valid_from', { withTimezone: true }).notNull(),
  validTo: timestamp('valid_to', { withTimezone: true }).notNull(),
  reason: text('reason'),
  isActive: boolean('is_active').notNull().default(true),
  createdByUserId: uuid('created_by_user_id').notNull().references(() => users.id, { onDelete: 'restrict' }),
  revokedByUserId: uuid('revoked_by_user_id').references(() => users.id, { onDelete: 'restrict' }),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index('project_review_delegates_lookup_idx').on(table.companyId, table.delegateUserId, table.permissionCode, table.isActive),
  index('project_review_delegates_project_idx').on(table.companyId, table.projectId, table.isActive),
  check('project_review_delegates_not_self', sql`${table.delegatorUserId} <> ${table.delegateUserId}`),
  check('project_review_delegates_valid_range', sql`${table.validTo} > ${table.validFrom}`),
  check('project_review_delegates_max_30_days', sql`${table.validTo} <= ${table.validFrom} + interval '30 days'`),
]);

export const projectStructures = pgTable('project_structures', {
  id: uuid('id').primaryKey().defaultRandom(),
  companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'restrict' }),
  projectId: uuid('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  siteStructureId: uuid('site_structure_id').notNull().references(() => siteStructures.id, { onDelete: 'restrict' }),
  nameSnapshot: text('name_snapshot').notNull(),
  structureType: text('structure_type').notNull(),
  sortOrder: integer('sort_order').notNull().default(1),
  isInScope: boolean('is_in_scope').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex('project_structures_company_project_site_uidx').on(table.companyId, table.projectId, table.siteStructureId),
  index('project_structures_project_order_idx').on(table.companyId, table.projectId, table.sortOrder),
]);

export const projectFloors = pgTable('project_floors', {
  id: uuid('id').primaryKey().defaultRandom(),
  companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'restrict' }),
  projectId: uuid('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  projectStructureId: uuid('project_structure_id').notNull().references(() => projectStructures.id, { onDelete: 'cascade' }),
  siteFloorId: uuid('site_floor_id').notNull().references(() => siteFloors.id, { onDelete: 'restrict' }),
  nameSnapshot: text('name_snapshot').notNull(),
  floorType: text('floor_type').notNull(),
  levelIndex: integer('level_index').notNull(),
  sortOrder: integer('sort_order').notNull().default(1),
  isInScope: boolean('is_in_scope').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex('project_floors_company_project_site_uidx').on(table.companyId, table.projectId, table.siteFloorId),
  index('project_floors_structure_level_idx').on(table.companyId, table.projectStructureId, table.levelIndex, table.sortOrder),
]);

export type ProjectStructure = typeof projectStructures.$inferSelect;
export type ProjectFloor = typeof projectFloors.$inferSelect;
