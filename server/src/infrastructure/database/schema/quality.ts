import { sql } from 'drizzle-orm';
import { boolean, check, date, index, integer, jsonb, numeric, pgTable, text, timestamp, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core';
import { companies } from './organizations.js';
import { projectTasks } from './execution.js';
import { projectFloors, projectPrivateFiles, projectStructures, projects } from './projects.js';
import { users } from './identity.js';

export const qualityChecklistTemplates = pgTable('quality_checklist_templates', {
  id: uuid('id').primaryKey().defaultRandom(),
  companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'restrict' }),
  code: varchar('code', { length: 50 }).notNull(),
  title: varchar('title', { length: 200 }).notNull(),
  category: varchar('category', { length: 50 }).notNull(),
  description: varchar('description', { length: 1_000 }),
  moduleScope: varchar('module_scope', { length: 30 }).notNull().default('quality_inspection'),
  version: integer('version').notNull().default(1),
  items: jsonb('items').notNull().default('[]'),
  isActive: boolean('is_active').notNull().default(true),
  rowVersion: integer('row_version').notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex('quality_checklist_templates_code_uidx').on(table.companyId, table.code),
  index('quality_checklist_templates_category_idx').on(table.companyId, table.category, table.isActive),
  check('quality_checklist_templates_category_valid', sql`${table.category} in ('hydrant_piping', 'fire_alarm', 'sprinkler_system', 'fire_pump', 'extinguishers', 'general')`),
  check('quality_checklist_templates_module_scope_valid', sql`${table.moduleScope} in ('quality_inspection', 'amc_pm', 'both')`),
  check('quality_checklist_templates_version_positive', sql`${table.version} > 0`),
  check('quality_checklist_templates_row_version_positive', sql`${table.rowVersion} > 0`),
]);

export const qualityInspections = pgTable('quality_inspections', {
  id: uuid('id').primaryKey().defaultRandom(),
  companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'restrict' }),
  projectId: uuid('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  templateId: uuid('template_id').references(() => qualityChecklistTemplates.id, { onDelete: 'set null' }),
  projectStructureId: uuid('project_structure_id').references(() => projectStructures.id, { onDelete: 'restrict' }),
  projectFloorId: uuid('project_floor_id').references(() => projectFloors.id, { onDelete: 'restrict' }),
  inspectionNumber: varchar('inspection_number', { length: 50 }).notNull(),
  title: varchar('title', { length: 200 }).notNull(),
  category: varchar('category', { length: 50 }).notNull(),
  inspectionDate: date('inspection_date').notNull(),
  inspectorUserId: uuid('inspector_user_id').notNull().references(() => users.id, { onDelete: 'restrict' }),
  witnessName: varchar('witness_name', { length: 100 }),
  isDlpItem: boolean('is_dlp_item').notNull().default(false),
  status: varchar('status', { length: 30 }).notNull().default('scheduled'),
  results: jsonb('results').notNull().default('[]'),
  summaryRemarks: varchar('summary_remarks', { length: 2_000 }),
  checklistSnapshotJsonb: jsonb('checklist_snapshot_jsonb')
    .$type<Array<{ itemCode?: string | null; description: string; status: string; remarks?: string | null }>>()
    .notNull()
    .default([]),
  executorOutcome: varchar('executor_outcome', { length: 30 }),
  reviewerDecision: varchar('reviewer_decision', { length: 30 }).notNull().default('pending'),
  reviewedByUserId: uuid('reviewed_by_user_id').references(() => users.id, { onDelete: 'restrict' }),
  reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
  rowVersion: integer('row_version').notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex('quality_inspections_number_uidx').on(table.companyId, table.inspectionNumber),
  index('quality_inspections_project_status_idx').on(table.companyId, table.projectId, table.status),
  index('quality_inspections_location_idx').on(table.companyId, table.projectId, table.projectStructureId, table.projectFloorId),
  check('quality_inspections_category_valid', sql`${table.category} in ('hydrant_piping', 'fire_alarm', 'sprinkler_system', 'fire_pump', 'extinguishers', 'general')`),
  check('quality_inspections_status_valid', sql`${table.status} in ('scheduled', 'in_progress', 'passed', 'failed_with_punch_items', 'rejected')`),
  check('quality_inspections_executor_outcome_valid', sql`${table.executorOutcome} is null or ${table.executorOutcome} in ('passed', 'failed_with_punch_items', 'rejected')`),
  check('quality_inspections_reviewer_decision_valid', sql`${table.reviewerDecision} in ('pending', 'approved', 'returned')`),
  check('quality_inspections_row_version_positive', sql`${table.rowVersion} > 0`),
]);

export const qualityTestReports = pgTable('quality_test_reports', {
  id: uuid('id').primaryKey().defaultRandom(),
  companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'restrict' }),
  projectId: uuid('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  inspectionId: uuid('inspection_id').references(() => qualityInspections.id, { onDelete: 'set null' }),
  linkedTaskId: uuid('linked_task_id').references(() => projectTasks.id, { onDelete: 'set null' }),
  projectStructureId: uuid('project_structure_id').references(() => projectStructures.id, { onDelete: 'restrict' }),
  projectFloorId: uuid('project_floor_id').references(() => projectFloors.id, { onDelete: 'restrict' }),
  systemPackCode: text('system_pack_code'),
  reportNumber: varchar('report_number', { length: 50 }).notNull(),
  testType: varchar('test_type', { length: 50 }).notNull(),
  testDate: date('test_date').notNull(),
  testLocation: varchar('test_location', { length: 200 }).notNull(),
  parameters: jsonb('parameters').notNull().default('{}'),
  acceptanceCriteriaJsonb: jsonb('acceptance_criteria_jsonb').$type<Record<string, unknown> | null>(),
  computedResult: varchar('computed_result', { length: 20 }).notNull().default('pending'),
  conductedByUserId: uuid('conducted_by_user_id').notNull().references(() => users.id, { onDelete: 'restrict' }),
  witnessedBy: varchar('witnessed_by', { length: 150 }),
  isDlpItem: boolean('is_dlp_item').notNull().default(false),
  status: varchar('status', { length: 30 }).notNull().default('draft'),
  certificateUrl: varchar('certificate_url', { length: 500 }),
  certificateFileId: uuid('certificate_file_id').references(() => projectPrivateFiles.id, { onDelete: 'restrict' }),
  remarks: varchar('remarks', { length: 1_000 }),
  rowVersion: integer('row_version').notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex('quality_test_reports_number_uidx').on(table.companyId, table.reportNumber),
  index('quality_test_reports_project_status_idx').on(table.companyId, table.projectId, table.status),
  index('quality_test_reports_location_idx').on(table.companyId, table.projectId, table.projectStructureId, table.projectFloorId),
  check('quality_test_reports_type_valid', sql`${table.testType} in ('hydrostatic_pressure', 'flushing', 'smoke_detector_response', 'sounder_db_level', 'insulation_resistance', 'pump_flow_head', 'other')`),
  check('quality_test_reports_status_valid', sql`${table.status} in ('draft', 'verified', 'rejected')`),
  check('quality_test_reports_computed_result_valid', sql`${table.computedResult} in ('pass', 'fail', 'pending')`),
  check('quality_test_reports_row_version_positive', sql`${table.rowVersion} > 0`),
]);

export const projectPunchItems = pgTable('project_punch_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'restrict' }),
  projectId: uuid('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  inspectionId: uuid('inspection_id').references(() => qualityInspections.id, { onDelete: 'set null' }),
  sourceInspectionId: uuid('source_inspection_id').references(() => qualityInspections.id, { onDelete: 'set null' }),
  sourceTestReportId: uuid('source_test_report_id').references(() => qualityTestReports.id, { onDelete: 'set null' }),
  retestInspectionId: uuid('retest_inspection_id').references(() => qualityInspections.id, { onDelete: 'set null' }),
  retestTestReportId: uuid('retest_test_report_id').references(() => qualityTestReports.id, { onDelete: 'set null' }),
  itemNumber: varchar('item_number', { length: 50 }).notNull(),
  title: varchar('title', { length: 200 }).notNull(),
  description: varchar('description', { length: 1_000 }).notNull(),
  location: varchar('location', { length: 200 }).notNull(),
  projectStructureId: uuid('project_structure_id').references(() => projectStructures.id, { onDelete: 'restrict' }),
  projectFloorId: uuid('project_floor_id').references(() => projectFloors.id, { onDelete: 'restrict' }),
  severity: varchar('severity', { length: 30 }).notNull().default('major'),
  isDlpItem: boolean('is_dlp_item').notNull().default(false),
  status: varchar('status', { length: 30 }).notNull().default('open'),
  assignedToUserId: uuid('assigned_to_user_id').references(() => users.id, { onDelete: 'set null' }),
  dueDate: date('due_date'),
  photoUrl: varchar('photo_url', { length: 500 }),
  photoFileId: uuid('photo_file_id').references(() => projectPrivateFiles.id, { onDelete: 'restrict' }),
  rectifiedAt: timestamp('rectified_at', { withTimezone: true }),
  rectificationNotes: varchar('rectification_notes', { length: 1_000 }),
  rectificationPhotoUrl: varchar('rectification_photo_url', { length: 500 }),
  rectificationPhotoFileId: uuid('rectification_photo_file_id').references(() => projectPrivateFiles.id, { onDelete: 'restrict' }),
  closedByUserId: uuid('closed_by_user_id').references(() => users.id, { onDelete: 'restrict' }),
  closedAt: timestamp('closed_at', { withTimezone: true }),
  closureRemarks: varchar('closure_remarks', { length: 1_000 }),
  reportedByUserId: uuid('reported_by_user_id').notNull().references(() => users.id, { onDelete: 'restrict' }),
  cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
  cancelledBy: uuid('cancelled_by').references(() => users.id, { onDelete: 'restrict' }),
  cancellationReason: text('cancellation_reason'),
  rowVersion: integer('row_version').notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex('project_punch_items_number_uidx').on(table.companyId, table.itemNumber),
  index('project_punch_items_project_status_idx').on(table.companyId, table.projectId, table.status),
  index('project_punch_items_location_idx').on(table.companyId, table.projectId, table.projectStructureId, table.projectFloorId),
  index('project_punch_items_severity_idx').on(table.companyId, table.severity),
  check('project_punch_items_severity_valid', sql`${table.severity} in ('critical', 'major', 'minor')`),
  check('project_punch_items_status_valid', sql`${table.status} in ('open', 'assigned', 'rectified', 'verified_closed', 'cancelled')`),
  check('project_punch_items_row_version_positive', sql`${table.rowVersion} > 0`),
]);

export const projectHandoverRecords = pgTable('project_handover_records', {
  id: uuid('id').primaryKey().defaultRandom(),
  companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'restrict' }),
  projectId: uuid('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  status: varchar('status', { length: 30 }).notNull().default('in_progress'),

  // Document 1: Fire Department Clearance Certificate (Mandatory)
  clearanceCertificateNumber: varchar('clearance_certificate_number', { length: 100 }),
  clearanceCertificateIssuer: varchar('clearance_certificate_issuer', { length: 200 }),
  clearanceCertificateDate: date('clearance_certificate_date'),
  clearanceCertificateFileUrl: varchar('clearance_certificate_file_url', { length: 500 }),
  clearanceCertificateFileId: uuid('clearance_certificate_file_id').references(() => projectPrivateFiles.id, { onDelete: 'restrict' }),
  clearanceCertificateStatus: varchar('clearance_certificate_status', { length: 30 }).notNull().default('pending'),
  clearanceUploadedByUserId: uuid('clearance_uploaded_by_user_id').references(() => users.id, { onDelete: 'restrict' }),
  clearanceAcceptedByUserId: uuid('clearance_accepted_by_user_id').references(() => users.id, { onDelete: 'restrict' }),
  clearanceAcceptedAt: timestamp('clearance_accepted_at', { withTimezone: true }),

  // Document 2: Fire Department No Objection Certificate (NOC) (Mandatory)
  nocNumber: varchar('noc_number', { length: 100 }),
  nocIssuer: varchar('noc_issuer', { length: 200 }),
  nocDate: date('noc_date'),
  nocExpiryDate: date('noc_expiry_date'),
  nocFileUrl: varchar('noc_file_url', { length: 500 }),
  nocFileId: uuid('noc_file_id').references(() => projectPrivateFiles.id, { onDelete: 'restrict' }),
  nocStatus: varchar('noc_status', { length: 30 }).notNull().default('pending'),
  nocUploadedByUserId: uuid('noc_uploaded_by_user_id').references(() => users.id, { onDelete: 'restrict' }),
  nocAcceptedByUserId: uuid('noc_accepted_by_user_id').references(() => users.id, { onDelete: 'restrict' }),
  nocAcceptedAt: timestamp('noc_accepted_at', { withTimezone: true }),
  nocExpiryAlert60dSentAt: timestamp('noc_expiry_alert_60d_sent_at', { withTimezone: true }),
  nocExpiryAlert30dSentAt: timestamp('noc_expiry_alert_30d_sent_at', { withTimezone: true }),

  // Document 3: Practical Project Completion Document signed by client (Mandatory)
  completionDocumentNumber: varchar('completion_document_number', { length: 100 }),
  completionSignatoryName: varchar('completion_signatory_name', { length: 200 }),
  completionDate: date('completion_date'),
  completionDocumentFileUrl: varchar('completion_document_file_url', { length: 500 }),
  completionDocumentFileId: uuid('completion_document_file_id').references(() => projectPrivateFiles.id, { onDelete: 'restrict' }),
  completionDocumentStatus: varchar('completion_document_status', { length: 30 }).notNull().default('pending'),
  completionUploadedByUserId: uuid('completion_uploaded_by_user_id').references(() => users.id, { onDelete: 'restrict' }),
  completionAcceptedByUserId: uuid('completion_accepted_by_user_id').references(() => users.id, { onDelete: 'restrict' }),
  completionAcceptedAt: timestamp('completion_accepted_at', { withTimezone: true }),

  // Operational Completion Gate & Quality Requirements
  isLocked: boolean('is_locked').notNull().default(false),
  requiredTestTypesJsonb: jsonb('required_test_types_jsonb')
    .$type<string[]>()
    .notNull()
    .default(['hydrostatic_pressure']),
  operationalCompletionDate: timestamp('operational_completion_date', { withTimezone: true }),
  completedByUserId: uuid('completed_by_user_id').references(() => users.id, { onDelete: 'restrict' }),
  completionNotes: varchar('completion_notes', { length: 2_000 }),

  // Liquidated Damages explicit decision at completion
  ldDecision: varchar('ld_decision', { length: 20 }).notNull().default('pending'),
  ldAmount: numeric('ld_amount', { precision: 18, scale: 2 }),
  ldNotes: text('ld_notes'),
  ldDecidedByUserId: uuid('ld_decided_by_user_id').references(() => users.id, { onDelete: 'restrict' }),
  ldDecidedAt: timestamp('ld_decided_at', { withTimezone: true }),

  // Commercial Settlement / Closure (Independent)
  commercialClosureDate: timestamp('commercial_closure_date', { withTimezone: true }),
  commercialClosureNotes: varchar('commercial_closure_notes', { length: 2_000 }),
  closureExceptionReason: text('closure_exception_reason'),
  closureExceptionApprovedByUserId: uuid('closure_exception_approved_by_user_id').references(() => users.id, { onDelete: 'restrict' }),
  closureReconciliationSnapshot: jsonb('closure_reconciliation_snapshot').$type<Record<string, unknown> | null>(),

  rowVersion: integer('row_version').notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex('project_handover_records_project_uidx').on(table.companyId, table.projectId),
  index('project_handover_records_status_idx').on(table.companyId, table.status),
  check('project_handover_status_valid', sql`${table.status} in ('in_progress', 'ready_for_inspection', 'documents_submitted', 'operationally_complete', 'closed')`),
  check('project_handover_clearance_status_valid', sql`${table.clearanceCertificateStatus} in ('pending', 'uploaded', 'pending_review', 'accepted', 'rejected', 'waived')`),
  check('project_handover_noc_status_valid', sql`${table.nocStatus} in ('pending', 'uploaded', 'pending_review', 'accepted', 'rejected', 'waived')`),
  check('project_handover_comp_doc_status_valid', sql`${table.completionDocumentStatus} in ('pending', 'uploaded', 'pending_review', 'accepted', 'rejected', 'waived')`),
  check('project_handover_ld_decision_valid', sql`${table.ldDecision} in ('pending', 'confirmed', 'waived')`),
  check('project_handover_row_version_positive', sql`${table.rowVersion} > 0`),
]);

export const projectHandoverDocuments = pgTable('project_handover_documents', {
  id: uuid('id').primaryKey().defaultRandom(),
  companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'restrict' }),
  projectId: uuid('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  handoverRecordId: uuid('handover_record_id').notNull().references(() => projectHandoverRecords.id, { onDelete: 'cascade' }),
  documentType: varchar('document_type', { length: 30 }).notNull(),
  versionNumber: integer('version_number').notNull().default(1),
  isCurrent: boolean('is_current').notNull().default(true),
  documentNumber: varchar('document_number', { length: 100 }),
  issuerOrSignatory: varchar('issuer_or_signatory', { length: 200 }),
  documentDate: date('document_date'),
  expiryDate: date('expiry_date'),
  fileId: uuid('file_id').references(() => projectPrivateFiles.id, { onDelete: 'restrict' }),
  reviewStatus: varchar('review_status', { length: 30 }).notNull().default('pending_review'),
  reviewNotes: text('review_notes'),
  uploadedByUserId: uuid('uploaded_by_user_id').references(() => users.id, { onDelete: 'restrict' }),
  acceptedByUserId: uuid('accepted_by_user_id').references(() => users.id, { onDelete: 'restrict' }),
  acceptedAt: timestamp('accepted_at', { withTimezone: true }),
  waiverReason: text('waiver_reason'),
  waiverApprovedByUserId: uuid('waiver_approved_by_user_id').references(() => users.id, { onDelete: 'restrict' }),
  waiverApprovedAt: timestamp('waiver_approved_at', { withTimezone: true }),
  isLocked: boolean('is_locked').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex('project_handover_documents_version_uidx').on(table.handoverRecordId, table.documentType, table.versionNumber),
  uniqueIndex('project_handover_documents_current_type_uidx')
    .on(table.handoverRecordId, table.documentType)
    .where(sql`${table.isCurrent} = true`),
  uniqueIndex('project_handover_documents_current_doc_uidx')
    .on(table.companyId, table.documentType, table.documentNumber)
    .where(sql`${table.isCurrent} = true and ${table.documentNumber} is not null`),
  index('project_handover_documents_project_idx').on(table.companyId, table.projectId, table.documentType),
  check('project_handover_documents_type_valid', sql`${table.documentType} in ('clearance', 'noc', 'completion')`),
  check('project_handover_documents_review_status_valid', sql`${table.reviewStatus} in ('pending_review', 'accepted', 'rejected', 'waived')`),
  check('project_handover_documents_version_positive', sql`${table.versionNumber} > 0`),
]);
