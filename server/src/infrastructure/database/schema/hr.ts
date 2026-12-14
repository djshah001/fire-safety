import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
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
import { amcVisits } from './amc.js';
import { users } from './identity.js';
import { branches, companies } from './organizations.js';
import { projects } from './projects.js';

export const hrGenderValues = ['male', 'female', 'other', 'prefer_not_to_say'] as const;
export type HrGender = (typeof hrGenderValues)[number];

export const hrEmploymentTypeValues = [
  'permanent',
  'contract',
  'field_technician',
  'intern',
  'consultant',
] as const;
export type HrEmploymentType = (typeof hrEmploymentTypeValues)[number];

export const hrEmploymentStatusValues = [
  'active',
  'probation',
  'on_notice',
  'exited',
  'suspended',
] as const;
export type HrEmploymentStatus = (typeof hrEmploymentStatusValues)[number];

export const hrBankVerificationStatusValues = [
  'unprovided',
  'pending_verification',
  'verified',
] as const;
export type HrBankVerificationStatus = (typeof hrBankVerificationStatusValues)[number];

export const hrDocumentTypeValues = [
  'offer_letter',
  'appointment_letter',
  'pan_card',
  'aadhaar_card',
  'cancelled_cheque',
  'safety_certificate',
  'police_verification',
  'experience_letter',
  'other',
] as const;
export type HrDocumentType = (typeof hrDocumentTypeValues)[number];

export const hrDepartments = pgTable(
  'hr_departments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    code: varchar('code', { length: 30 }).notNull(),
    name: varchar('name', { length: 120 }).notNull(),
    description: text('description'),
    isActive: boolean('is_active').notNull().default(true),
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
    uniqueIndex('hr_departments_company_code_uidx').on(table.companyId, table.code),
    uniqueIndex('hr_departments_company_lower_name_uidx').on(
      table.companyId,
      sql`lower(${table.name})`,
    ),
    check('hr_departments_row_version_positive', sql`${table.rowVersion} > 0`),
  ],
);

export const hrDesignations = pgTable(
  'hr_designations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    code: varchar('code', { length: 30 }).notNull(),
    name: varchar('name', { length: 120 }).notNull(),
    departmentId: uuid('department_id').references(() => hrDepartments.id, {
      onDelete: 'restrict',
    }),
    isActive: boolean('is_active').notNull().default(true),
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
    uniqueIndex('hr_designations_company_code_uidx').on(table.companyId, table.code),
    check('hr_designations_row_version_positive', sql`${table.rowVersion} > 0`),
  ],
);

export const hrShifts = pgTable(
  'hr_shifts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    code: varchar('code', { length: 30 }).notNull(),
    name: varchar('name', { length: 120 }).notNull(),
    startTime: varchar('start_time', { length: 5 }).notNull(),
    endTime: varchar('end_time', { length: 5 }).notNull(),
    isOvernight: boolean('is_overnight').notNull().default(false),
    breakMinutes: integer('break_minutes').notNull().default(60),
    graceMinutes: integer('grace_minutes').notNull().default(15),
    lateMarksPerHalfDay: integer('late_marks_per_half_day').notNull().default(3),
    minHalfDayMinutes: integer('min_half_day_minutes').notNull().default(240),
    minFullDayMinutes: integer('min_full_day_minutes').notNull().default(480),
    overtimeEligible: boolean('overtime_eligible').notNull().default(false),
    overtimeThresholdMinutes: integer('overtime_threshold_minutes').notNull().default(540),
    isDefault: boolean('is_default').notNull().default(false),
    isActive: boolean('is_active').notNull().default(true),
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
    uniqueIndex('hr_shifts_company_code_uidx').on(table.companyId, table.code),
    uniqueIndex('hr_shifts_company_default_active_uidx')
      .on(table.companyId)
      .where(sql`${table.isDefault} = true and ${table.isActive} = true`),
    check(
      'hr_shifts_start_time_format',
      sql`${table.startTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'`,
    ),
    check(
      'hr_shifts_end_time_format',
      sql`${table.endTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'`,
    ),
    check(
      'hr_shifts_non_overnight_order',
      sql`${table.isOvernight} = true or ${table.endTime} > ${table.startTime}`,
    ),
    check('hr_shifts_break_minutes_non_neg', sql`${table.breakMinutes} >= 0`),
    check('hr_shifts_grace_minutes_non_neg', sql`${table.graceMinutes} >= 0`),
    check('hr_shifts_late_marks_non_neg', sql`${table.lateMarksPerHalfDay} >= 0`),
    check('hr_shifts_min_half_day_positive', sql`${table.minHalfDayMinutes} > 0`),
    check(
      'hr_shifts_min_full_day_ge_half',
      sql`${table.minFullDayMinutes} >= ${table.minHalfDayMinutes}`,
    ),
    check(
      'hr_shifts_overtime_ge_full_day',
      sql`${table.overtimeThresholdMinutes} >= ${table.minFullDayMinutes}`,
    ),
    check('hr_shifts_row_version_positive', sql`${table.rowVersion} > 0`),
  ],
);

export const hrEmployees = pgTable(
  'hr_employees',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    employeeCode: varchar('employee_code', { length: 50 }).notNull(),
    biometricUserId: varchar('biometric_user_id', { length: 64 }),
    fullName: varchar('full_name', { length: 160 }).notNull(),
    workEmail: varchar('work_email', { length: 180 }),
    personalEmail: varchar('personal_email', { length: 180 }),
    phone: varchar('phone', { length: 20 }),
    alternatePhone: varchar('alternate_phone', { length: 20 }),
    emergencyContactName: varchar('emergency_contact_name', { length: 120 }),
    emergencyContactPhone: varchar('emergency_contact_phone', { length: 20 }),
    emergencyContactRelation: varchar('emergency_contact_relation', { length: 60 }),
    dateOfBirth: date('date_of_birth', { mode: 'string' }),
    gender: varchar('gender', { length: 20 }),
    currentAddress: text('current_address'),
    permanentAddress: text('permanent_address'),
    branchId: uuid('branch_id').references(() => branches.id, { onDelete: 'restrict' }),
    departmentId: uuid('department_id').references(() => hrDepartments.id, {
      onDelete: 'restrict',
    }),
    designationId: uuid('designation_id').references(() => hrDesignations.id, {
      onDelete: 'restrict',
    }),
    reportingManagerEmployeeId: uuid('reporting_manager_employee_id').references(
      (): AnyPgColumn => hrEmployees.id,
      { onDelete: 'set null' },
    ),
    defaultShiftId: uuid('default_shift_id').references(() => hrShifts.id, {
      onDelete: 'restrict',
    }),
    employmentType: varchar('employment_type', { length: 30 }).notNull().default('permanent'),
    employmentStatus: varchar('employment_status', { length: 30 }).notNull().default('active'),
    joiningDate: date('joining_date', { mode: 'string' }).notNull(),
    probationEndDate: date('probation_end_date', { mode: 'string' }),
    confirmationDate: date('confirmation_date', { mode: 'string' }),
    resignationDate: date('resignation_date', { mode: 'string' }),
    exitDate: date('exit_date', { mode: 'string' }),
    pan: varchar('pan', { length: 10 }),
    aadhaarLast4: varchar('aadhaar_last4', { length: 4 }),
    pfUan: varchar('pf_uan', { length: 20 }),
    esicNumber: varchar('esic_number', { length: 30 }),
    esicCoveredUntilPeriodEnd: date('esic_covered_until_period_end', { mode: 'string' }),
    bankAccountHolderName: varchar('bank_account_holder_name', { length: 160 }),
    bankName: varchar('bank_name', { length: 120 }),
    bankBranch: varchar('bank_branch', { length: 120 }),
    bankAccountNumber: varchar('bank_account_number', { length: 40 }),
    bankIfscCode: varchar('bank_ifsc_code', { length: 11 }),
    upiId: varchar('upi_id', { length: 100 }),
    bankVerificationStatus: varchar('bank_verification_status', { length: 30 })
      .notNull()
      .default('unprovided'),
    bankUpdatedByUserId: uuid('bank_updated_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    bankVerifiedByUserId: uuid('bank_verified_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    bankVerifiedAt: timestamp('bank_verified_at', { withTimezone: true }),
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
    uniqueIndex('hr_employees_company_code_uidx').on(table.companyId, table.employeeCode),
    uniqueIndex('hr_employees_company_user_uidx')
      .on(table.companyId, table.userId)
      .where(sql`${table.userId} is not null`),
    uniqueIndex('hr_employees_company_biometric_uidx')
      .on(table.companyId, table.biometricUserId)
      .where(sql`${table.biometricUserId} is not null`),
    index('hr_employees_company_status_idx').on(table.companyId, table.employmentStatus),
    index('hr_employees_company_department_idx').on(table.companyId, table.departmentId),
    index('hr_employees_company_branch_idx').on(table.companyId, table.branchId),
    index('hr_employees_company_manager_idx').on(
      table.companyId,
      table.reportingManagerEmployeeId,
    ),
    check(
      'hr_employees_gender_valid',
      sql`${table.gender} is null or ${table.gender} in ('male', 'female', 'other', 'prefer_not_to_say')`,
    ),
    check(
      'hr_employees_employment_type_valid',
      sql`${table.employmentType} in ('permanent', 'contract', 'field_technician', 'intern', 'consultant')`,
    ),
    check(
      'hr_employees_employment_status_valid',
      sql`${table.employmentStatus} in ('active', 'probation', 'on_notice', 'exited', 'suspended')`,
    ),
    check(
      'hr_employees_bank_status_valid',
      sql`${table.bankVerificationStatus} in ('unprovided', 'pending_verification', 'verified')`,
    ),
    check(
      'hr_employees_no_self_manager',
      sql`${table.reportingManagerEmployeeId} is null or ${table.reportingManagerEmployeeId} <> ${table.id}`,
    ),
    check(
      'hr_employees_confirmation_ge_joining',
      sql`${table.confirmationDate} is null or ${table.confirmationDate} >= ${table.joiningDate}`,
    ),
    check(
      'hr_employees_resignation_ge_joining',
      sql`${table.resignationDate} is null or ${table.resignationDate} >= ${table.joiningDate}`,
    ),
    check(
      'hr_employees_exit_ge_joining',
      sql`${table.exitDate} is null or ${table.exitDate} >= ${table.joiningDate}`,
    ),
    check(
      'hr_employees_exited_requires_exit_date',
      sql`${table.employmentStatus} <> 'exited' or ${table.exitDate} is not null`,
    ),
    check(
      'hr_employees_aadhaar_last4_format',
      sql`${table.aadhaarLast4} is null or ${table.aadhaarLast4} ~ '^[0-9]{4}$'`,
    ),
    check('hr_employees_row_version_positive', sql`${table.rowVersion} > 0`),
  ],
);

export const hrEmployeeDocuments = pgTable(
  'hr_employee_documents',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => hrEmployees.id, { onDelete: 'restrict' }),
    documentType: varchar('document_type', { length: 40 }).notNull(),
    title: varchar('title', { length: 160 }).notNull(),
    originalName: varchar('original_name', { length: 255 }).notNull(),
    storageName: varchar('storage_name', { length: 255 }).notNull(),
    mimeType: varchar('mime_type', { length: 120 }).notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    checksumSha256: varchar('checksum_sha256', { length: 64 }).notNull(),
    issuedDate: date('issued_date', { mode: 'string' }),
    expiryDate: date('expiry_date', { mode: 'string' }),
    isArchived: boolean('is_archived').notNull().default(false),
    uploadedByUserId: uuid('uploaded_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('hr_employee_documents_active_checksum_uidx')
      .on(table.companyId, table.employeeId, table.checksumSha256)
      .where(sql`${table.isArchived} = false`),
    index('hr_employee_documents_employee_idx').on(
      table.companyId,
      table.employeeId,
      table.isArchived,
    ),
    check(
      'hr_employee_documents_type_valid',
      sql`${table.documentType} in ('offer_letter', 'appointment_letter', 'pan_card', 'aadhaar_card', 'cancelled_cheque', 'safety_certificate', 'police_verification', 'experience_letter', 'other')`,
    ),
    check('hr_employee_documents_size_positive', sql`${table.sizeBytes} > 0`),
  ],
);

export type HrDepartment = typeof hrDepartments.$inferSelect;
export type HrDesignation = typeof hrDesignations.$inferSelect;
export type HrShift = typeof hrShifts.$inferSelect;
export type HrEmployee = typeof hrEmployees.$inferSelect;
export type HrEmployeeDocument = typeof hrEmployeeDocuments.$inferSelect;

export const hrAttendanceDirectionValues = ['auto', 'in', 'out'] as const;
export type HrAttendanceDirection = (typeof hrAttendanceDirectionValues)[number];

export const hrAttendanceSourceValues = [
  'biometric_import',
  'mobile_field',
  'manual_hr',
  'regularization',
] as const;
export type HrAttendanceSource = (typeof hrAttendanceSourceValues)[number];

export const hrDailyAttendanceStatusValues = [
  'present',
  'half_day',
  'absent',
  'in_progress',
  'on_leave',
  'holiday',
  'week_off',
  'on_duty',
  'missed_punch',
] as const;
export type HrDailyAttendanceStatus = (typeof hrDailyAttendanceStatusValues)[number];

export const hrRegularizationTypeValues = [
  'missed_punch',
  'on_duty',
  'status_correction',
] as const;
export type HrRegularizationType = (typeof hrRegularizationTypeValues)[number];

export const hrRegularizationRequestedStatusValues = ['present', 'half_day', 'on_duty'] as const;
export type HrRegularizationRequestedStatus =
  (typeof hrRegularizationRequestedStatusValues)[number];

export const hrRegularizationStatusValues = [
  'pending',
  'approved',
  'rejected',
  'cancelled',
] as const;
export type HrRegularizationStatus = (typeof hrRegularizationStatusValues)[number];

export const hrMonthLockStatusValues = ['open', 'locked'] as const;
export type HrMonthLockStatus = (typeof hrMonthLockStatusValues)[number];

export const hrAttendanceRegularizations = pgTable(
  'hr_attendance_regularizations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    requestNumber: varchar('request_number', { length: 40 }).notNull(),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => hrEmployees.id, { onDelete: 'restrict' }),
    attendanceDate: date('attendance_date', { mode: 'string' }).notNull(),
    requestType: varchar('request_type', { length: 30 }).notNull(),
    requestedInAt: timestamp('requested_in_at', { withTimezone: true }),
    requestedOutAt: timestamp('requested_out_at', { withTimezone: true }),
    requestedStatus: varchar('requested_status', { length: 20 }),
    reason: text('reason').notNull(),
    status: varchar('status', { length: 20 }).notNull().default('pending'),
    requestedByUserId: uuid('requested_by_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    decidedByUserId: uuid('decided_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    decisionReason: text('decision_reason'),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    rowVersion: integer('row_version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('hr_attendance_regularizations_number_uidx').on(
      table.companyId,
      table.requestNumber,
    ),
    uniqueIndex('hr_attendance_regularizations_pending_day_uidx')
      .on(table.companyId, table.employeeId, table.attendanceDate)
      .where(sql`${table.status} = 'pending'`),
    index('hr_attendance_regularizations_status_date_idx').on(
      table.companyId,
      table.status,
      table.attendanceDate,
    ),
    index('hr_attendance_regularizations_status_created_idx').on(
      table.companyId,
      table.status,
      table.createdAt,
    ),
    check(
      'hr_attendance_regularizations_type_valid',
      sql`${table.requestType} in ('missed_punch', 'on_duty', 'status_correction')`,
    ),
    check(
      'hr_attendance_regularizations_requested_status_valid',
      sql`${table.requestedStatus} is null or ${table.requestedStatus} in ('present', 'half_day', 'on_duty')`,
    ),
    check('hr_attendance_regularizations_reason_len', sql`length(trim(${table.reason})) >= 5`),
    check(
      'hr_attendance_regularizations_status_valid',
      sql`${table.status} in ('pending', 'approved', 'rejected', 'cancelled')`,
    ),
    check(
      'hr_attendance_regularizations_window_order',
      sql`${table.requestedInAt} is null or ${table.requestedOutAt} is null or ${table.requestedOutAt} > ${table.requestedInAt}`,
    ),
    check(
      'hr_attendance_regularizations_missed_punch_times',
      sql`${table.requestType} <> 'missed_punch' or (${table.requestedInAt} is not null and ${table.requestedOutAt} is not null)`,
    ),
    check(
      'hr_attendance_regularizations_status_required',
      sql`${table.requestType} not in ('on_duty', 'status_correction') or ${table.requestedStatus} is not null`,
    ),
    check(
      'hr_attendance_regularizations_rejected_reason',
      sql`${table.status} <> 'rejected' or (${table.decisionReason} is not null and length(trim(${table.decisionReason})) >= 3)`,
    ),
    check('hr_attendance_regularizations_row_version_positive', sql`${table.rowVersion} > 0`),
  ],
);

export const hrAttendancePunches = pgTable(
  'hr_attendance_punches',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => hrEmployees.id, { onDelete: 'restrict' }),
    punchedAt: timestamp('punched_at', { withTimezone: true }).notNull(),
    attendanceDate: date('attendance_date', { mode: 'string' }).notNull(),
    isDebounced: boolean('is_debounced').notNull().default(false),
    direction: varchar('direction', { length: 10 }).notNull().default('auto'),
    source: varchar('source', { length: 30 }).notNull(),
    deviceLabel: varchar('device_label', { length: 80 }),
    projectId: uuid('project_id').references(() => projects.id, { onDelete: 'set null' }),
    amcVisitId: uuid('amc_visit_id').references(() => amcVisits.id, { onDelete: 'set null' }),
    latitude: numeric('latitude', { precision: 9, scale: 6 }),
    longitude: numeric('longitude', { precision: 9, scale: 6 }),
    locationAccuracyMeters: integer('location_accuracy_meters'),
    photoStorageName: varchar('photo_storage_name', { length: 255 }),
    photoOriginalName: varchar('photo_original_name', { length: 255 }),
    photoMimeType: varchar('photo_mime_type', { length: 120 }),
    photoSizeBytes: integer('photo_size_bytes'),
    photoChecksumSha256: varchar('photo_checksum_sha256', { length: 64 }),
    regularizationId: uuid('regularization_id').references(
      () => hrAttendanceRegularizations.id,
      { onDelete: 'restrict' },
    ),
    notes: text('notes'),
    createdByUserId: uuid('created_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('hr_attendance_punches_dedup_uidx').on(
      table.companyId,
      table.employeeId,
      table.punchedAt,
    ),
    index('hr_attendance_punches_date_idx').on(table.companyId, table.attendanceDate),
    index('hr_attendance_punches_emp_date_idx').on(
      table.companyId,
      table.employeeId,
      table.attendanceDate,
    ),
    check(
      'hr_attendance_punches_direction_valid',
      sql`${table.direction} in ('auto', 'in', 'out')`,
    ),
    check(
      'hr_attendance_punches_source_valid',
      sql`${table.source} in ('biometric_import', 'mobile_field', 'manual_hr', 'regularization')`,
    ),
    check(
      'hr_attendance_punches_single_context',
      sql`not (${table.projectId} is not null and ${table.amcVisitId} is not null)`,
    ),
    check(
      'hr_attendance_punches_latitude_range',
      sql`${table.latitude} is null or (${table.latitude} >= -90 and ${table.latitude} <= 90)`,
    ),
    check(
      'hr_attendance_punches_longitude_range',
      sql`${table.longitude} is null or (${table.longitude} >= -180 and ${table.longitude} <= 180)`,
    ),
    check(
      'hr_attendance_punches_accuracy_non_neg',
      sql`${table.locationAccuracyMeters} is null or ${table.locationAccuracyMeters} >= 0`,
    ),
    check(
      'hr_attendance_punches_photo_size_positive',
      sql`${table.photoSizeBytes} is null or ${table.photoSizeBytes} > 0`,
    ),
  ],
);

export const hrDailyAttendance = pgTable(
  'hr_daily_attendance',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => hrEmployees.id, { onDelete: 'restrict' }),
    attendanceDate: date('attendance_date', { mode: 'string' }).notNull(),
    shiftId: uuid('shift_id').references(() => hrShifts.id, { onDelete: 'restrict' }),
    status: varchar('status', { length: 20 }).notNull(),
    firstInAt: timestamp('first_in_at', { withTimezone: true }),
    lastOutAt: timestamp('last_out_at', { withTimezone: true }),
    grossMinutes: integer('gross_minutes').notNull().default(0),
    workedMinutes: integer('worked_minutes').notNull().default(0),
    lateMinutes: integer('late_minutes').notNull().default(0),
    earlyExitMinutes: integer('early_exit_minutes').notNull().default(0),
    overtimeMinutes: integer('overtime_minutes').notNull().default(0),
    punchCount: integer('punch_count').notNull().default(0),
    isLate: boolean('is_late').notNull().default(false),
    workedOnHoliday: boolean('worked_on_holiday').notNull().default(false),
    workedOnWeekOff: boolean('worked_on_week_off').notNull().default(false),
    leaveDayFraction: numeric('leave_day_fraction', { precision: 3, scale: 1 }).notNull().default('0.0'),
    paidLeaveFraction: numeric('paid_leave_fraction', { precision: 3, scale: 1 }).notNull().default('0.0'),
    unpaidLeaveFraction: numeric('unpaid_leave_fraction', { precision: 3, scale: 1 }).notNull().default('0.0'),
    approvedRegularizationId: uuid('approved_regularization_id').references(
      () => hrAttendanceRegularizations.id,
      { onDelete: 'restrict' },
    ),
    isManualOverride: boolean('is_manual_override').notNull().default(false),
    overrideReason: text('override_reason'),
    overriddenByUserId: uuid('overridden_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    overriddenAt: timestamp('overridden_at', { withTimezone: true }),
    rowVersion: integer('row_version').notNull().default(1),
    computedAt: timestamp('computed_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('hr_daily_attendance_emp_date_uidx').on(
      table.companyId,
      table.employeeId,
      table.attendanceDate,
    ),
    index('hr_daily_attendance_date_status_idx').on(
      table.companyId,
      table.attendanceDate,
      table.status,
    ),
    check(
      'hr_daily_attendance_status_valid',
      sql`${table.status} in ('present', 'half_day', 'absent', 'in_progress', 'on_leave', 'holiday', 'week_off', 'on_duty', 'missed_punch')`,
    ),
    check('hr_daily_attendance_gross_non_neg', sql`${table.grossMinutes} >= 0`),
    check('hr_daily_attendance_worked_non_neg', sql`${table.workedMinutes} >= 0`),
    check('hr_daily_attendance_late_non_neg', sql`${table.lateMinutes} >= 0`),
    check('hr_daily_attendance_early_exit_non_neg', sql`${table.earlyExitMinutes} >= 0`),
    check('hr_daily_attendance_overtime_non_neg', sql`${table.overtimeMinutes} >= 0`),
    check('hr_daily_attendance_punch_count_non_neg', sql`${table.punchCount} >= 0`),
    check('hr_daily_attendance_leave_fraction_valid', sql`${table.leaveDayFraction} in (0.0, 0.5, 1.0)`),
    check('hr_daily_attendance_paid_leave_fraction_valid', sql`${table.paidLeaveFraction} in (0.0, 0.5, 1.0)`),
    check('hr_daily_attendance_unpaid_leave_fraction_valid', sql`${table.unpaidLeaveFraction} in (0.0, 0.5, 1.0)`),
    check(
      'hr_daily_attendance_leave_fraction_sum',
      sql`${table.paidLeaveFraction} + ${table.unpaidLeaveFraction} = ${table.leaveDayFraction}`,
    ),
    check(
      'hr_daily_attendance_override_reason_req',
      sql`${table.isManualOverride} = false or (${table.overrideReason} is not null and length(trim(${table.overrideReason})) >= 3)`,
    ),
    check('hr_daily_attendance_row_version_positive', sql`${table.rowVersion} > 0`),
  ],
);

export const hrAttendanceMonthLocks = pgTable(
  'hr_attendance_month_locks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    year: integer('year').notNull(),
    month: integer('month').notNull(),
    status: varchar('status', { length: 20 }).notNull().default('locked'),
    lockedByUserId: uuid('locked_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    lockedAt: timestamp('locked_at', { withTimezone: true }),
    unlockedByUserId: uuid('unlocked_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    unlockedAt: timestamp('unlocked_at', { withTimezone: true }),
    unlockReason: text('unlock_reason'),
    rowVersion: integer('row_version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('hr_attendance_month_locks_period_uidx').on(
      table.companyId,
      table.year,
      table.month,
    ),
    check('hr_attendance_month_locks_year_range', sql`${table.year} >= 2020 and ${table.year} <= 2100`),
    check('hr_attendance_month_locks_month_range', sql`${table.month} >= 1 and ${table.month} <= 12`),
    check('hr_attendance_month_locks_status_valid', sql`${table.status} in ('open', 'locked')`),
    check(
      'hr_attendance_month_locks_locked_fields',
      sql`${table.status} <> 'locked' or (${table.lockedByUserId} is not null and ${table.lockedAt} is not null)`,
    ),
    check(
      'hr_attendance_month_locks_open_fields',
      sql`${table.status} <> 'open' or (${table.unlockReason} is not null and length(trim(${table.unlockReason})) >= 5 and ${table.unlockedByUserId} is not null and ${table.unlockedAt} is not null)`,
    ),
    check('hr_attendance_month_locks_row_version_positive', sql`${table.rowVersion} > 0`),
  ],
);

export type HrAttendanceRegularization = typeof hrAttendanceRegularizations.$inferSelect;
export type HrAttendancePunch = typeof hrAttendancePunches.$inferSelect;
export type HrDailyAttendance = typeof hrDailyAttendance.$inferSelect;
export type HrAttendanceMonthLock = typeof hrAttendanceMonthLocks.$inferSelect;

// ---- HR Phase 3 (Leave Policies, Balances, Requests & Ledger) ----

export const hrLeaveSessionValues = ['full', 'first_half', 'second_half'] as const;
export type HrLeaveSession = (typeof hrLeaveSessionValues)[number];

export const hrLeaveRequestStatusValues = [
  'pending',
  'approved',
  'rejected',
  'cancelled',
  'revoked',
] as const;
export type HrLeaveRequestStatus = (typeof hrLeaveRequestStatusValues)[number];

export const hrLeaveLedgerEntryTypeValues = [
  'opening',
  'annual_grant',
  'carry_forward',
  'request_deduct',
  'request_refund',
  'manual_adjustment',
] as const;
export type HrLeaveLedgerEntryType = (typeof hrLeaveLedgerEntryTypeValues)[number];

export const hrLeaveTypes = pgTable(
  'hr_leave_types',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    code: varchar('code', { length: 30 }).notNull(),
    name: varchar('name', { length: 120 }).notNull(),
    description: text('description'),
    isPaid: boolean('is_paid').notNull().default(true),
    annualQuotaDays: numeric('annual_quota_days', { precision: 6, scale: 1 }).notNull().default('0.0'),
    allowHalfDay: boolean('allow_half_day').notNull().default(true),
    allowNegativeBalance: boolean('allow_negative_balance').notNull().default(false),
    includeSandwichedOffDays: boolean('include_sandwiched_off_days').notNull().default(false),
    maxCarryForwardDays: numeric('max_carry_forward_days', { precision: 6, scale: 1 })
      .notNull()
      .default('0.0'),
    maxConsecutiveDays: integer('max_consecutive_days'),
    requiresDocumentAfterDays: numeric('requires_document_after_days', { precision: 6, scale: 1 }),
    isActive: boolean('is_active').notNull().default(true),
    rowVersion: integer('row_version').notNull().default(1),
    createdByUserId: uuid('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    updatedByUserId: uuid('updated_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('hr_leave_types_company_code_uidx').on(table.companyId, table.code),
    uniqueIndex('hr_leave_types_company_name_lower_uidx').on(
      table.companyId,
      sql`lower(${table.name})`,
    ),
    check(
      'hr_leave_types_annual_quota_valid',
      sql`${table.annualQuotaDays} >= 0 and mod((${table.annualQuotaDays} * 10)::numeric, 5) = 0`,
    ),
    check(
      'hr_leave_types_max_cf_valid',
      sql`${table.maxCarryForwardDays} >= 0 and mod((${table.maxCarryForwardDays} * 10)::numeric, 5) = 0`,
    ),
    check(
      'hr_leave_types_max_consec_valid',
      sql`${table.maxConsecutiveDays} is null or ${table.maxConsecutiveDays} >= 1`,
    ),
    check(
      'hr_leave_types_req_doc_days_valid',
      sql`${table.requiresDocumentAfterDays} is null or (${table.requiresDocumentAfterDays} >= 0.5 and mod((${table.requiresDocumentAfterDays} * 10)::numeric, 5) = 0)`,
    ),
    check('hr_leave_types_row_version_positive', sql`${table.rowVersion} > 0`),
  ],
);

export const hrEmployeeLeaveBalances = pgTable(
  'hr_employee_leave_balances',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => hrEmployees.id, { onDelete: 'restrict' }),
    leaveTypeId: uuid('leave_type_id')
      .notNull()
      .references(() => hrLeaveTypes.id, { onDelete: 'restrict' }),
    leaveYear: integer('leave_year').notNull(),
    openingDays: numeric('opening_days', { precision: 6, scale: 1 }).notNull().default('0.0'),
    accruedDays: numeric('accrued_days', { precision: 6, scale: 1 }).notNull().default('0.0'),
    carryForwardDays: numeric('carry_forward_days', { precision: 6, scale: 1 })
      .notNull()
      .default('0.0'),
    adjustedDays: numeric('adjusted_days', { precision: 6, scale: 1 }).notNull().default('0.0'),
    usedDays: numeric('used_days', { precision: 6, scale: 1 }).notNull().default('0.0'),
    pendingDays: numeric('pending_days', { precision: 6, scale: 1 }).notNull().default('0.0'),
    rowVersion: integer('row_version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('hr_emp_leave_balances_emp_type_year_uidx').on(
      table.companyId,
      table.employeeId,
      table.leaveTypeId,
      table.leaveYear,
    ),
    index('hr_emp_leave_balances_year_idx').on(table.companyId, table.leaveYear),
    check('hr_emp_leave_balances_year_range', sql`${table.leaveYear} >= 2020 and ${table.leaveYear} <= 2100`),
    check(
      'hr_emp_leave_balances_opening_valid',
      sql`${table.openingDays} >= 0 and mod((${table.openingDays} * 10)::numeric, 5) = 0`,
    ),
    check(
      'hr_emp_leave_balances_accrued_valid',
      sql`${table.accruedDays} >= 0 and mod((${table.accruedDays} * 10)::numeric, 5) = 0`,
    ),
    check(
      'hr_emp_leave_balances_cf_valid',
      sql`${table.carryForwardDays} >= 0 and mod((${table.carryForwardDays} * 10)::numeric, 5) = 0`,
    ),
    check(
      'hr_emp_leave_balances_adjusted_valid',
      sql`mod((${table.adjustedDays} * 10)::numeric, 5) = 0`,
    ),
    check(
      'hr_emp_leave_balances_used_valid',
      sql`${table.usedDays} >= 0 and mod((${table.usedDays} * 10)::numeric, 5) = 0`,
    ),
    check(
      'hr_emp_leave_balances_pending_valid',
      sql`${table.pendingDays} >= 0 and mod((${table.pendingDays} * 10)::numeric, 5) = 0`,
    ),
    check('hr_emp_leave_balances_row_version_positive', sql`${table.rowVersion} > 0`),
  ],
);

export const hrLeaveRequests = pgTable(
  'hr_leave_requests',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    requestNumber: varchar('request_number', { length: 40 }).notNull(),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => hrEmployees.id, { onDelete: 'restrict' }),
    leaveTypeId: uuid('leave_type_id')
      .notNull()
      .references(() => hrLeaveTypes.id, { onDelete: 'restrict' }),
    leaveYear: integer('leave_year').notNull(),
    startDate: date('start_date', { mode: 'string' }).notNull(),
    endDate: date('end_date', { mode: 'string' }).notNull(),
    startSession: varchar('start_session', { length: 20 }).notNull().default('full'),
    endSession: varchar('end_session', { length: 20 }).notNull().default('full'),
    totalDays: numeric('total_days', { precision: 6, scale: 1 }).notNull(),
    sandwichedDays: numeric('sandwiched_days', { precision: 6, scale: 1 }).notNull().default('0.0'),
    reason: text('reason').notNull(),
    status: varchar('status', { length: 20 }).notNull().default('pending'),
    coveringUserId: uuid('covering_user_id').references(() => users.id, { onDelete: 'set null' }),
    attachmentStorageName: varchar('attachment_storage_name', { length: 255 }),
    attachmentOriginalName: varchar('attachment_original_name', { length: 255 }),
    attachmentMimeType: varchar('attachment_mime_type', { length: 120 }),
    attachmentSizeBytes: integer('attachment_size_bytes'),
    attachmentChecksumSha256: varchar('attachment_checksum_sha256', { length: 64 }),
    requestedByUserId: uuid('requested_by_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    decidedByUserId: uuid('decided_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    decisionReason: text('decision_reason'),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    revokedByUserId: uuid('revoked_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    revokeReason: text('revoke_reason'),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    rowVersion: integer('row_version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('hr_leave_requests_number_uidx').on(table.companyId, table.requestNumber),
    uniqueIndex('hr_leave_requests_attachment_dedup_uidx')
      .on(table.companyId, table.employeeId, table.attachmentChecksumSha256)
      .where(sql`${table.attachmentChecksumSha256} is not null and ${table.status} in ('pending', 'approved')`),
    index('hr_leave_requests_status_dates_idx').on(
      table.companyId,
      table.status,
      table.startDate,
      table.endDate,
    ),
    index('hr_leave_requests_emp_year_idx').on(table.companyId, table.employeeId, table.leaveYear),
    check('hr_leave_requests_year_range', sql`${table.leaveYear} >= 2020 and ${table.leaveYear} <= 2100`),
    check('hr_leave_requests_date_order', sql`${table.endDate} >= ${table.startDate}`),
    check(
      'hr_leave_requests_same_calendar_year',
      sql`extract(year from ${table.startDate}) = ${table.leaveYear} and extract(year from ${table.endDate}) = ${table.leaveYear}`,
    ),
    check(
      'hr_leave_requests_sessions_valid',
      sql`${table.startSession} in ('full', 'first_half', 'second_half') and ${table.endSession} in ('full', 'first_half', 'second_half')`,
    ),
    check(
      'hr_leave_requests_single_day_session_match',
      sql`${table.startDate} <> ${table.endDate} or ${table.startSession} = ${table.endSession}`,
    ),
    check(
      'hr_leave_requests_multi_day_session_boundaries',
      sql`${table.startDate} = ${table.endDate} or (${table.startSession} in ('full', 'second_half') and ${table.endSession} in ('full', 'first_half'))`,
    ),
    check(
      'hr_leave_requests_total_days_valid',
      sql`${table.totalDays} > 0 and mod((${table.totalDays} * 10)::numeric, 5) = 0`,
    ),
    check(
      'hr_leave_requests_sandwiched_days_valid',
      sql`${table.sandwichedDays} >= 0 and mod((${table.sandwichedDays} * 10)::numeric, 5) = 0`,
    ),
    check('hr_leave_requests_reason_len', sql`length(trim(${table.reason})) >= 5`),
    check(
      'hr_leave_requests_status_valid',
      sql`${table.status} in ('pending', 'approved', 'rejected', 'cancelled', 'revoked')`,
    ),
    check(
      'hr_leave_requests_reject_reason_req',
      sql`${table.status} <> 'rejected' or (${table.decisionReason} is not null and length(trim(${table.decisionReason})) >= 3)`,
    ),
    check(
      'hr_leave_requests_revoke_fields_req',
      sql`${table.status} <> 'revoked' or (${table.revokeReason} is not null and length(trim(${table.revokeReason})) >= 5 and ${table.revokedByUserId} is not null and ${table.revokedAt} is not null)`,
    ),
    check(
      'hr_leave_requests_att_size_pos',
      sql`${table.attachmentSizeBytes} is null or ${table.attachmentSizeBytes} > 0`,
    ),
    check('hr_leave_requests_row_version_positive', sql`${table.rowVersion} > 0`),
  ],
);

export const hrLeaveRequestDays = pgTable(
  'hr_leave_request_days',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    leaveRequestId: uuid('leave_request_id')
      .notNull()
      .references(() => hrLeaveRequests.id, { onDelete: 'restrict' }),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => hrEmployees.id, { onDelete: 'restrict' }),
    leaveTypeId: uuid('leave_type_id')
      .notNull()
      .references(() => hrLeaveTypes.id, { onDelete: 'restrict' }),
    leaveDate: date('leave_date', { mode: 'string' }).notNull(),
    session: varchar('session', { length: 20 }).notNull(),
    dayFraction: numeric('day_fraction', { precision: 3, scale: 1 }).notNull(),
    isPaid: boolean('is_paid').notNull(),
    isSandwiched: boolean('is_sandwiched').notNull().default(false),
    isActive: boolean('is_active').notNull().default(true),
  },
  (table) => [
    uniqueIndex('hr_leave_request_days_first_half_uidx')
      .on(table.companyId, table.employeeId, table.leaveDate)
      .where(sql`${table.isActive} = true and ${table.session} in ('full', 'first_half')`),
    uniqueIndex('hr_leave_request_days_second_half_uidx')
      .on(table.companyId, table.employeeId, table.leaveDate)
      .where(sql`${table.isActive} = true and ${table.session} in ('full', 'second_half')`),
    index('hr_leave_request_days_date_active_idx').on(
      table.companyId,
      table.leaveDate,
      table.isActive,
    ),
    index('hr_leave_request_days_request_idx').on(table.companyId, table.leaveRequestId),
    check(
      'hr_leave_request_days_session_valid',
      sql`${table.session} in ('full', 'first_half', 'second_half')`,
    ),
    check(
      'hr_leave_request_days_fraction_match',
      sql`(${table.session} = 'full' and ${table.dayFraction} = 1.0) or (${table.session} in ('first_half', 'second_half') and ${table.dayFraction} = 0.5)`,
    ),
    check(
      'hr_leave_request_days_sandwich_full_only',
      sql`${table.isSandwiched} = false or ${table.session} = 'full'`,
    ),
  ],
);

export const hrLeaveBalanceLedger = pgTable(
  'hr_leave_balance_ledger',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    balanceId: uuid('balance_id')
      .notNull()
      .references(() => hrEmployeeLeaveBalances.id, { onDelete: 'restrict' }),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => hrEmployees.id, { onDelete: 'restrict' }),
    leaveTypeId: uuid('leave_type_id')
      .notNull()
      .references(() => hrLeaveTypes.id, { onDelete: 'restrict' }),
    leaveYear: integer('leave_year').notNull(),
    entryType: varchar('entry_type', { length: 30 }).notNull(),
    daysDelta: numeric('days_delta', { precision: 6, scale: 1 }).notNull(),
    balanceAfter: numeric('balance_after', { precision: 6, scale: 1 }).notNull(),
    leaveRequestId: uuid('leave_request_id').references(() => hrLeaveRequests.id, {
      onDelete: 'restrict',
    }),
    dedupKey: varchar('dedup_key', { length: 160 }),
    reason: text('reason').notNull(),
    createdByUserId: uuid('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('hr_leave_balance_ledger_dedup_uidx')
      .on(table.companyId, table.dedupKey)
      .where(sql`${table.dedupKey} is not null`),
    index('hr_leave_balance_ledger_bal_created_idx').on(
      table.companyId,
      table.balanceId,
      table.createdAt,
    ),
    check(
      'hr_leave_balance_ledger_entry_type_valid',
      sql`${table.entryType} in ('opening', 'annual_grant', 'carry_forward', 'request_deduct', 'request_refund', 'manual_adjustment')`,
    ),
    check(
      'hr_leave_balance_ledger_delta_valid',
      sql`${table.daysDelta} <> 0 and mod((${table.daysDelta} * 10)::numeric, 5) = 0`,
    ),
    check(
      'hr_leave_balance_ledger_balance_after_half_step',
      sql`mod((${table.balanceAfter} * 10)::numeric, 5) = 0`,
    ),
    check('hr_leave_balance_ledger_reason_len', sql`length(trim(${table.reason})) >= 3`),
  ],
);

export type HrLeaveType = typeof hrLeaveTypes.$inferSelect;
export type HrEmployeeLeaveBalance = typeof hrEmployeeLeaveBalances.$inferSelect;
export type HrLeaveRequest = typeof hrLeaveRequests.$inferSelect;
export type HrLeaveRequestDay = typeof hrLeaveRequestDays.$inferSelect;
export type HrLeaveBalanceLedgerEntry = typeof hrLeaveBalanceLedger.$inferSelect;

// ---- HR Phase 4 (Statutory Configs, Salary Structures, Advances, Payroll & Payslips) ----

export const hrOvertimeWageBasisValues = ['basic', 'gross'] as const;
export type HrOvertimeWageBasis = (typeof hrOvertimeWageBasisValues)[number];

export const hrSalaryPayoutModeValues = ['bank_transfer', 'cheque_cash'] as const;
export type HrSalaryPayoutMode = (typeof hrSalaryPayoutModeValues)[number];

export const hrPayrollLinePayoutModeValues = ['bank_transfer', 'cheque_cash', 'hold'] as const;
export type HrPayrollLinePayoutMode = (typeof hrPayrollLinePayoutModeValues)[number];

export const hrAdvanceStatusValues = ['pending', 'active', 'settled', 'rejected', 'cancelled'] as const;
export type HrAdvanceStatus = (typeof hrAdvanceStatusValues)[number];

export const hrAdvanceLedgerEntryTypeValues = [
  'disbursement',
  'payroll_recovery',
  'manual_repayment',
  'waiver',
] as const;
export type HrAdvanceLedgerEntryType = (typeof hrAdvanceLedgerEntryTypeValues)[number];

export const hrPayrollRunTypeValues = ['regular'] as const;
export type HrPayrollRunType = (typeof hrPayrollRunTypeValues)[number];

export interface TallyLedgerMapping {
  salaryExpenseLedger: string;
  employerEpfExpenseLedger: string;
  employerEsicExpenseLedger: string;
  netSalaryPayableLedger: string;
  epfPayableLedger: string;
  esicPayableLedger: string;
  ptPayableLedger: string;
  tdsPayableLedger: string;
  employeeAdvanceLedger: string;
}

export const DEFAULT_TALLY_LEDGER_MAPPING: TallyLedgerMapping = {
  salaryExpenseLedger: 'Salary Expense',
  employerEpfExpenseLedger: 'Employer EPF & EDLI Expense',
  employerEsicExpenseLedger: 'Employer ESIC Expense',
  netSalaryPayableLedger: 'Salary Payable',
  epfPayableLedger: 'EPF & EPS Payable',
  esicPayableLedger: 'ESIC Payable',
  ptPayableLedger: 'Professional Tax Payable',
  tdsPayableLedger: 'TDS Payable - Salary',
  employeeAdvanceLedger: 'Staff Advances',
};

export const hrPayrollRunStatusValues = [
  'draft',
  'submitted',
  'approved',
  'paid',
  'cancelled',
] as const;
export type HrPayrollRunStatus = (typeof hrPayrollRunStatusValues)[number];

export const hrPayrollAdjustmentTypeValues = [
  'arrears',
  'bonus',
  'site_allowance',
  'reimbursement',
  'other_earning',
  'penalty',
  'other_deduction',
] as const;
export type HrPayrollAdjustmentType = (typeof hrPayrollAdjustmentTypeValues)[number];

export const hrPayrollAdjustmentDirectionValues = ['earning', 'deduction'] as const;
export type HrPayrollAdjustmentDirection = (typeof hrPayrollAdjustmentDirectionValues)[number];

export type PlannedAdvanceRecoveryItem = {
  advanceId: string;
  advanceNumber: string;
  scheduledAmount: string;
  actualAmount: string;
  expectedRemainingBalance?: string;
  skippedReason?: string | null;
};

export const hrStatutoryConfigs = pgTable(
  'hr_statutory_configs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    epfEnabled: boolean('epf_enabled').notNull().default(false),
    epfWageCeiling: numeric('epf_wage_ceiling', { precision: 18, scale: 2 })
      .notNull()
      .default('25000.00'),
    epsWageCeiling: numeric('eps_wage_ceiling', { precision: 18, scale: 2 })
      .notNull()
      .default('25000.00'),
    epfEmployeeRate: numeric('epf_employee_rate', { precision: 6, scale: 4 })
      .notNull()
      .default('0.1200'),
    epfEmployerRate: numeric('epf_employer_rate', { precision: 6, scale: 4 })
      .notNull()
      .default('0.1200'),
    epsEmployerRate: numeric('eps_employer_rate', { precision: 6, scale: 4 })
      .notNull()
      .default('0.0833'),
    edliRate: numeric('edli_rate', { precision: 6, scale: 4 }).notNull().default('0.0050'),
    epfAdminRate: numeric('epf_admin_rate', { precision: 6, scale: 4 }).notNull().default('0.0050'),
    esicEnabled: boolean('esic_enabled').notNull().default(false),
    esicWageCeiling: numeric('esic_wage_ceiling', { precision: 18, scale: 2 })
      .notNull()
      .default('21000.00'),
    esicDisabledWageCeiling: numeric('esic_disabled_wage_ceiling', { precision: 18, scale: 2 })
      .notNull()
      .default('25000.00'),
    esicEmployeeRate: numeric('esic_employee_rate', { precision: 6, scale: 4 })
      .notNull()
      .default('0.0075'),
    esicEmployerRate: numeric('esic_employer_rate', { precision: 6, scale: 4 })
      .notNull()
      .default('0.0325'),
    ptEnabled: boolean('pt_enabled').notNull().default(false),
    ptStateCode: varchar('pt_state_code', { length: 10 }).notNull().default('GJ'),
    applyLateMarkPenalty: boolean('apply_late_mark_penalty').notNull().default(false),
    overtimeWageBasis: varchar('overtime_wage_basis', { length: 10 }).notNull().default('gross'),
    overtimeRateMultiplier: numeric('overtime_rate_multiplier', { precision: 5, scale: 2 })
      .notNull()
      .default('1.00'),
    holidayWorkMultiplier: numeric('holiday_work_multiplier', { precision: 5, scale: 2 })
      .notNull()
      .default('0.00'),
    weekOffWorkMultiplier: numeric('week_off_work_multiplier', { precision: 5, scale: 2 })
      .notNull()
      .default('0.00'),
    tallyLedgerMappingJsonb: jsonb('tally_ledger_mapping_jsonb')
      .$type<TallyLedgerMapping>()
      .notNull()
      .default(DEFAULT_TALLY_LEDGER_MAPPING),
    rowVersion: integer('row_version').notNull().default(1),
    updatedByUserId: uuid('updated_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('hr_statutory_configs_company_uidx').on(table.companyId),
    check('hr_statutory_configs_epf_ceiling_non_neg', sql`${table.epfWageCeiling} >= 0`),
    check('hr_statutory_configs_eps_ceiling_non_neg', sql`${table.epsWageCeiling} >= 0`),
    check('hr_statutory_configs_esic_ceiling_non_neg', sql`${table.esicWageCeiling} >= 0`),
    check(
      'hr_statutory_configs_esic_dis_ceiling_non_neg',
      sql`${table.esicDisabledWageCeiling} >= 0`,
    ),
    check(
      'hr_statutory_configs_rates_range',
      sql`${table.epfEmployeeRate} >= 0 and ${table.epfEmployeeRate} <= 1 and ${table.epfEmployerRate} >= 0 and ${table.epfEmployerRate} <= 1 and ${table.epsEmployerRate} >= 0 and ${table.epsEmployerRate} <= 1 and ${table.edliRate} >= 0 and ${table.edliRate} <= 1 and ${table.epfAdminRate} >= 0 and ${table.epfAdminRate} <= 1 and ${table.esicEmployeeRate} >= 0 and ${table.esicEmployeeRate} <= 1 and ${table.esicEmployerRate} >= 0 and ${table.esicEmployerRate} <= 1`,
    ),
    check(
      'hr_statutory_configs_ot_basis_valid',
      sql`${table.overtimeWageBasis} in ('basic', 'gross')`,
    ),
    check(
      'hr_statutory_configs_multipliers_non_neg',
      sql`${table.overtimeRateMultiplier} >= 0 and ${table.holidayWorkMultiplier} >= 0 and ${table.weekOffWorkMultiplier} >= 0`,
    ),
    check('hr_statutory_configs_row_version_pos', sql`${table.rowVersion} > 0`),
  ],
);

export const hrPtSlabs = pgTable(
  'hr_pt_slabs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    minGross: numeric('min_gross', { precision: 18, scale: 2 }).notNull(),
    maxGross: numeric('max_gross', { precision: 18, scale: 2 }),
    monthlyTax: numeric('monthly_tax', { precision: 18, scale: 2 }).notNull(),
    isActive: boolean('is_active').notNull().default(true),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (table) => [
    index('hr_pt_slabs_company_active_sort_idx').on(table.companyId, table.isActive, table.sortOrder),
    check('hr_pt_slabs_min_gross_non_neg', sql`${table.minGross} >= 0`),
    check(
      'hr_pt_slabs_max_gross_valid',
      sql`${table.maxGross} is null or ${table.maxGross} >= ${table.minGross}`,
    ),
    check('hr_pt_slabs_monthly_tax_non_neg', sql`${table.monthlyTax} >= 0`),
  ],
);

export const hrSalaryStructures = pgTable(
  'hr_salary_structures',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => hrEmployees.id, { onDelete: 'restrict' }),
    effectiveFrom: date('effective_from', { mode: 'string' }).notNull(),
    basicSalary: numeric('basic_salary', { precision: 18, scale: 2 }).notNull(),
    dearnessAllowance: numeric('dearness_allowance', { precision: 18, scale: 2 })
      .notNull()
      .default('0.00'),
    hra: numeric('hra', { precision: 18, scale: 2 }).notNull().default('0.00'),
    conveyanceAllowance: numeric('conveyance_allowance', { precision: 18, scale: 2 })
      .notNull()
      .default('0.00'),
    specialAllowance: numeric('special_allowance', { precision: 18, scale: 2 })
      .notNull()
      .default('0.00'),
    otherFixedAllowance: numeric('other_fixed_allowance', { precision: 18, scale: 2 })
      .notNull()
      .default('0.00'),
    monthlyGross: numeric('monthly_gross', { precision: 18, scale: 2 }).notNull(),
    pfApplicable: boolean('pf_applicable').notNull().default(false),
    pfCappedAtCeiling: boolean('pf_capped_at_ceiling').notNull().default(true),
    epsEligible: boolean('eps_eligible').notNull().default(true),
    esicApplicable: boolean('esic_applicable').notNull().default(false),
    isDisabledEmployee: boolean('is_disabled_employee').notNull().default(false),
    ptApplicable: boolean('pt_applicable').notNull().default(false),
    defaultPayoutMode: varchar('default_payout_mode', { length: 20 })
      .notNull()
      .default('bank_transfer'),
    notes: text('notes'),
    isActive: boolean('is_active').notNull().default(true),
    rowVersion: integer('row_version').notNull().default(1),
    createdByUserId: uuid('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    updatedByUserId: uuid('updated_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('hr_salary_structures_emp_eff_active_uidx')
      .on(table.companyId, table.employeeId, table.effectiveFrom)
      .where(sql`${table.isActive} = true`),
    index('hr_salary_structures_company_emp_eff_idx').on(
      table.companyId,
      table.employeeId,
      table.effectiveFrom,
    ),
    check(
      'hr_salary_structures_effective_first_of_month',
      sql`extract(day from ${table.effectiveFrom}) = 1`,
    ),
    check(
      'hr_salary_structures_components_non_neg',
      sql`${table.basicSalary} >= 0 and ${table.dearnessAllowance} >= 0 and ${table.hra} >= 0 and ${table.conveyanceAllowance} >= 0 and ${table.specialAllowance} >= 0 and ${table.otherFixedAllowance} >= 0`,
    ),
    check(
      'hr_salary_structures_monthly_gross_match',
      sql`${table.monthlyGross} > 0 and ${table.monthlyGross} = ${table.basicSalary} + ${table.dearnessAllowance} + ${table.hra} + ${table.conveyanceAllowance} + ${table.specialAllowance} + ${table.otherFixedAllowance}`,
    ),
    check(
      'hr_salary_structures_payout_mode_valid',
      sql`${table.defaultPayoutMode} in ('bank_transfer', 'cheque_cash')`,
    ),
    check('hr_salary_structures_row_version_pos', sql`${table.rowVersion} > 0`),
  ],
);

export const hrEmployeeAdvances = pgTable(
  'hr_employee_advances',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    advanceNumber: varchar('advance_number', { length: 40 }).notNull(),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => hrEmployees.id, { onDelete: 'restrict' }),
    principalAmount: numeric('principal_amount', { precision: 18, scale: 2 }).notNull(),
    monthlyEmiAmount: numeric('monthly_emi_amount', { precision: 18, scale: 2 }).notNull(),
    remainingBalance: numeric('remaining_balance', { precision: 18, scale: 2 }).notNull(),
    status: varchar('status', { length: 20 }).notNull().default('pending'),
    disbursedAt: date('disbursed_at', { mode: 'string' }),
    recoveryStartMonth: varchar('recovery_start_month', { length: 7 }).notNull(),
    reason: text('reason').notNull(),
    requestedByUserId: uuid('requested_by_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    approvedByUserId: uuid('approved_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    decisionReason: text('decision_reason'),
    rowVersion: integer('row_version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('hr_employee_advances_number_uidx').on(table.companyId, table.advanceNumber),
    index('hr_employee_advances_emp_status_idx').on(
      table.companyId,
      table.employeeId,
      table.status,
    ),
    check('hr_employee_advances_principal_pos', sql`${table.principalAmount} > 0`),
    check(
      'hr_employee_advances_emi_valid',
      sql`${table.monthlyEmiAmount} > 0 and ${table.monthlyEmiAmount} <= ${table.principalAmount}`,
    ),
    check(
      'hr_employee_advances_balance_valid',
      sql`${table.remainingBalance} >= 0 and ${table.remainingBalance} <= ${table.principalAmount}`,
    ),
    check(
      'hr_employee_advances_status_valid',
      sql`${table.status} in ('pending', 'active', 'settled', 'rejected', 'cancelled')`,
    ),
    check(
      'hr_employee_advances_recovery_month_fmt',
      sql`${table.recoveryStartMonth} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`,
    ),
    check('hr_employee_advances_reason_len', sql`length(trim(${table.reason})) >= 5`),
    check('hr_employee_advances_row_version_pos', sql`${table.rowVersion} > 0`),
  ],
);

export const hrPayrollRuns = pgTable(
  'hr_payroll_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    runNumber: varchar('run_number', { length: 40 }).notNull(),
    year: integer('year').notNull(),
    month: integer('month').notNull(),
    runType: varchar('run_type', { length: 20 }).notNull().default('regular'),
    status: varchar('status', { length: 20 }).notNull().default('draft'),
    employeeCount: integer('employee_count').notNull().default(0),
    totalGrossEarnings: numeric('total_gross_earnings', { precision: 18, scale: 2 })
      .notNull()
      .default('0.00'),
    totalEmployeeDeductions: numeric('total_employee_deductions', { precision: 18, scale: 2 })
      .notNull()
      .default('0.00'),
    totalAdvanceRecoveries: numeric('total_advance_recoveries', { precision: 18, scale: 2 })
      .notNull()
      .default('0.00'),
    totalNetPay: numeric('total_net_pay', { precision: 18, scale: 2 }).notNull().default('0.00'),
    totalEmployerContributions: numeric('total_employer_contributions', {
      precision: 18,
      scale: 2,
    })
      .notNull()
      .default('0.00'),
    statutoryConfigSnapshotJsonb: jsonb('statutory_config_snapshot_jsonb')
      .$type<Record<string, unknown>>()
      .notNull(),
    preparedByUserId: uuid('prepared_by_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    submittedByUserId: uuid('submitted_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    approvedByUserId: uuid('approved_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    approvalNotes: text('approval_notes'),
    paidByUserId: uuid('paid_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    paidAt: timestamp('paid_at', { withTimezone: true }),
    paymentDate: date('payment_date', { mode: 'string' }),
    paymentReference: varchar('payment_reference', { length: 120 }),
    cancelledByUserId: uuid('cancelled_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelReason: text('cancel_reason'),
    rowVersion: integer('row_version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('hr_payroll_runs_number_uidx').on(table.companyId, table.runNumber),
    uniqueIndex('hr_payroll_runs_regular_month_uidx')
      .on(table.companyId, table.year, table.month)
      .where(sql`${table.runType} = 'regular' and ${table.status} <> 'cancelled'`),
    index('hr_payroll_runs_company_period_idx').on(table.companyId, table.year, table.month),
    index('hr_payroll_runs_company_status_idx').on(table.companyId, table.status),
    check('hr_payroll_runs_year_range', sql`${table.year} >= 2020 and ${table.year} <= 2100`),
    check('hr_payroll_runs_month_range', sql`${table.month} >= 1 and ${table.month} <= 12`),
    check('hr_payroll_runs_type_valid', sql`${table.runType} = 'regular'`),
    check(
      'hr_payroll_runs_status_valid',
      sql`${table.status} in ('draft', 'submitted', 'approved', 'paid', 'cancelled')`,
    ),
    check('hr_payroll_runs_emp_count_non_neg', sql`${table.employeeCount} >= 0`),
    check(
      'hr_payroll_runs_totals_non_neg',
      sql`${table.totalGrossEarnings} >= 0 and ${table.totalEmployeeDeductions} >= 0 and ${table.totalAdvanceRecoveries} >= 0 and ${table.totalNetPay} >= 0 and ${table.totalEmployerContributions} >= 0`,
    ),
    check(
      'hr_payroll_runs_paid_fields_req',
      sql`${table.status} <> 'paid' or (${table.paymentDate} is not null and ${table.paidByUserId} is not null and ${table.paidAt} is not null)`,
    ),
    check('hr_payroll_runs_row_version_pos', sql`${table.rowVersion} > 0`),
  ],
);

export const hrPayrollLines = pgTable(
  'hr_payroll_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    payrollRunId: uuid('payroll_run_id')
      .notNull()
      .references(() => hrPayrollRuns.id, { onDelete: 'restrict' }),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => hrEmployees.id, { onDelete: 'restrict' }),
    salaryStructureId: uuid('salary_structure_id').references(() => hrSalaryStructures.id, {
      onDelete: 'restrict',
    }),
    daysInMonth: integer('days_in_month').notNull(),
    employedDays: integer('employed_days').notNull(),
    nonEmployedDays: integer('non_employed_days').notNull(),
    payableDays: numeric('payable_days', { precision: 5, scale: 1 }).notNull(),
    lopDays: numeric('lop_days', { precision: 5, scale: 1 }).notNull(),
    paidLeaveDays: numeric('paid_leave_days', { precision: 5, scale: 1 }).notNull().default('0.0'),
    unpaidLeaveDays: numeric('unpaid_leave_days', { precision: 5, scale: 1 })
      .notNull()
      .default('0.0'),
    latePenaltyDays: numeric('late_penalty_days', { precision: 5, scale: 1 })
      .notNull()
      .default('0.0'),
    unresolvedMissedPunchDays: integer('unresolved_missed_punch_days').notNull().default(0),
    overtimeMinutes: integer('overtime_minutes').notNull().default(0),
    workedOnHolidayDays: integer('worked_on_holiday_days').notNull().default(0),
    workedOnWeekOffDays: integer('worked_on_week_off_days').notNull().default(0),
    earnedBasic: numeric('earned_basic', { precision: 18, scale: 2 }).notNull().default('0.00'),
    earnedDa: numeric('earned_da', { precision: 18, scale: 2 }).notNull().default('0.00'),
    earnedHra: numeric('earned_hra', { precision: 18, scale: 2 }).notNull().default('0.00'),
    earnedConveyance: numeric('earned_conveyance', { precision: 18, scale: 2 })
      .notNull()
      .default('0.00'),
    earnedSpecial: numeric('earned_special', { precision: 18, scale: 2 }).notNull().default('0.00'),
    earnedOtherFixed: numeric('earned_other_fixed', { precision: 18, scale: 2 })
      .notNull()
      .default('0.00'),
    overtimePay: numeric('overtime_pay', { precision: 18, scale: 2 }).notNull().default('0.00'),
    holidayWorkPay: numeric('holiday_work_pay', { precision: 18, scale: 2 })
      .notNull()
      .default('0.00'),
    weekOffWorkPay: numeric('week_off_work_pay', { precision: 18, scale: 2 })
      .notNull()
      .default('0.00'),
    positiveAdjustmentsTotal: numeric('positive_adjustments_total', { precision: 18, scale: 2 })
      .notNull()
      .default('0.00'),
    grossEarnings: numeric('gross_earnings', { precision: 18, scale: 2 }).notNull().default('0.00'),
    pfWages: numeric('pf_wages', { precision: 18, scale: 2 }).notNull().default('0.00'),
    epsWages: numeric('eps_wages', { precision: 18, scale: 2 }).notNull().default('0.00'),
    edliWages: numeric('edli_wages', { precision: 18, scale: 2 }).notNull().default('0.00'),
    empEpf: numeric('emp_epf', { precision: 18, scale: 2 }).notNull().default('0.00'),
    esicWages: numeric('esic_wages', { precision: 18, scale: 2 }).notNull().default('0.00'),
    empEsic: numeric('emp_esic', { precision: 18, scale: 2 }).notNull().default('0.00'),
    ptAmount: numeric('pt_amount', { precision: 18, scale: 2 }).notNull().default('0.00'),
    tdsAmount: numeric('tds_amount', { precision: 18, scale: 2 }).notNull().default('0.00'),
    negativeAdjustmentsTotal: numeric('negative_adjustments_total', { precision: 18, scale: 2 })
      .notNull()
      .default('0.00'),
    netBeforeAdvance: numeric('net_before_advance', { precision: 18, scale: 2 })
      .notNull()
      .default('0.00'),
    advanceRecoveryAmount: numeric('advance_recovery_amount', { precision: 18, scale: 2 })
      .notNull()
      .default('0.00'),
    totalDeductions: numeric('total_deductions', { precision: 18, scale: 2 })
      .notNull()
      .default('0.00'),
    netPay: numeric('net_pay', { precision: 18, scale: 2 }).notNull().default('0.00'),
    emprEpf: numeric('empr_epf', { precision: 18, scale: 2 }).notNull().default('0.00'),
    emprEps: numeric('empr_eps', { precision: 18, scale: 2 }).notNull().default('0.00'),
    emprEdli: numeric('empr_edli', { precision: 18, scale: 2 }).notNull().default('0.00'),
    epfAdminCharges: numeric('epf_admin_charges', { precision: 18, scale: 2 })
      .notNull()
      .default('0.00'),
    emprEsic: numeric('empr_esic', { precision: 18, scale: 2 }).notNull().default('0.00'),
    totalEmployerContributions: numeric('total_employer_contributions', {
      precision: 18,
      scale: 2,
    })
      .notNull()
      .default('0.00'),
    plannedAdvanceRecoveriesJsonb: jsonb('planned_advance_recoveries_jsonb')
      .$type<PlannedAdvanceRecoveryItem[]>()
      .notNull()
      .default([]),
    payoutMode: varchar('payout_mode', { length: 20 }).notNull().default('bank_transfer'),
    holdReason: text('hold_reason'),
    employeeCodeSnapshot: varchar('employee_code_snapshot', { length: 50 }).notNull().default(''),
    employeeNameSnapshot: varchar('employee_name_snapshot', { length: 160 }).notNull().default(''),
    departmentNameSnapshot: varchar('department_name_snapshot', { length: 120 }),
    designationNameSnapshot: varchar('designation_name_snapshot', { length: 120 }),
    panSnapshot: varchar('pan_snapshot', { length: 10 }),
    pfUanSnapshot: varchar('pf_uan_snapshot', { length: 20 }),
    esicNumberSnapshot: varchar('esic_number_snapshot', { length: 30 }),
    bankVerificationStatusSnapshot: varchar('bank_verification_status_snapshot', {
      length: 30,
    }).notNull(),
    bankMaskedSnapshot: varchar('bank_masked_snapshot', { length: 60 }),
    payslipStorageName: varchar('payslip_storage_name', { length: 255 }),
    payslipChecksumSha256: varchar('payslip_checksum_sha256', { length: 64 }),
    payslipGeneratedAt: timestamp('payslip_generated_at', { withTimezone: true }),
    rowVersion: integer('row_version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('hr_payroll_lines_run_emp_uidx').on(
      table.companyId,
      table.payrollRunId,
      table.employeeId,
    ),
    index('hr_payroll_lines_emp_idx').on(table.companyId, table.employeeId),
    check('hr_payroll_lines_days_valid', sql`${table.daysInMonth} in (28, 29, 30, 31) and ${table.employedDays} >= 0 and ${table.nonEmployedDays} >= 0 and ${table.employedDays} + ${table.nonEmployedDays} = ${table.daysInMonth}`),
    check(
      'hr_payroll_lines_payable_non_neg',
      sql`${table.payableDays} >= 0 and ${table.lopDays} >= 0 and ${table.paidLeaveDays} >= 0 and ${table.unpaidLeaveDays} >= 0 and ${table.latePenaltyDays} >= 0 and ${table.unresolvedMissedPunchDays} >= 0 and ${table.overtimeMinutes} >= 0 and ${table.workedOnHolidayDays} >= 0 and ${table.workedOnWeekOffDays} >= 0`,
    ),
    check(
      'hr_payroll_lines_earnings_non_neg',
      sql`${table.earnedBasic} >= 0 and ${table.earnedDa} >= 0 and ${table.earnedHra} >= 0 and ${table.earnedConveyance} >= 0 and ${table.earnedSpecial} >= 0 and ${table.earnedOtherFixed} >= 0 and ${table.overtimePay} >= 0 and ${table.holidayWorkPay} >= 0 and ${table.weekOffWorkPay} >= 0 and ${table.positiveAdjustmentsTotal} >= 0 and ${table.grossEarnings} >= 0`,
    ),
    check(
      'hr_payroll_lines_deductions_non_neg',
      sql`${table.pfWages} >= 0 and ${table.epsWages} >= 0 and ${table.edliWages} >= 0 and ${table.empEpf} >= 0 and ${table.esicWages} >= 0 and ${table.empEsic} >= 0 and ${table.ptAmount} >= 0 and ${table.tdsAmount} >= 0 and ${table.negativeAdjustmentsTotal} >= 0 and ${table.advanceRecoveryAmount} >= 0 and ${table.totalDeductions} >= 0 and ${table.netPay} >= 0`,
    ),
    check(
      'hr_payroll_lines_employer_non_neg',
      sql`${table.emprEpf} >= 0 and ${table.emprEps} >= 0 and ${table.emprEdli} >= 0 and ${table.epfAdminCharges} >= 0 and ${table.emprEsic} >= 0 and ${table.totalEmployerContributions} >= 0`,
    ),
    check(
      'hr_payroll_lines_payout_mode_valid',
      sql`${table.payoutMode} in ('bank_transfer', 'cheque_cash', 'hold')`,
    ),
    check(
      'hr_payroll_lines_hold_reason_req',
      sql`${table.payoutMode} <> 'hold' or (${table.holdReason} is not null and length(trim(${table.holdReason})) >= 3)`,
    ),
    check('hr_payroll_lines_row_version_pos', sql`${table.rowVersion} > 0`),
  ],
);

export const hrPayrollLineAdjustments = pgTable(
  'hr_payroll_line_adjustments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    payrollLineId: uuid('payroll_line_id')
      .notNull()
      .references(() => hrPayrollLines.id, { onDelete: 'cascade' }),
    adjustmentType: varchar('adjustment_type', { length: 30 }).notNull(),
    direction: varchar('direction', { length: 10 }).notNull(),
    isEsicTaxable: boolean('is_esic_taxable').notNull().default(true),
    amount: numeric('amount', { precision: 18, scale: 2 }).notNull(),
    description: varchar('description', { length: 200 }).notNull(),
    createdByUserId: uuid('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('hr_payroll_line_adjustments_line_idx').on(table.companyId, table.payrollLineId),
    check(
      'hr_payroll_line_adj_type_valid',
      sql`${table.adjustmentType} in ('arrears', 'bonus', 'site_allowance', 'reimbursement', 'other_earning', 'penalty', 'other_deduction')`,
    ),
    check(
      'hr_payroll_line_adj_direction_valid',
      sql`${table.direction} in ('earning', 'deduction')`,
    ),
    check('hr_payroll_line_adj_amount_pos', sql`${table.amount} > 0`),
    check('hr_payroll_line_adj_desc_req', sql`length(trim(${table.description})) >= 1`),
  ],
);

export const hrAdvanceLedger = pgTable(
  'hr_advance_ledger',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    advanceId: uuid('advance_id')
      .notNull()
      .references(() => hrEmployeeAdvances.id, { onDelete: 'restrict' }),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => hrEmployees.id, { onDelete: 'restrict' }),
    entryType: varchar('entry_type', { length: 30 }).notNull(),
    amountDelta: numeric('amount_delta', { precision: 18, scale: 2 }).notNull(),
    balanceAfter: numeric('balance_after', { precision: 18, scale: 2 }).notNull(),
    payrollRunId: uuid('payroll_run_id').references(() => hrPayrollRuns.id, {
      onDelete: 'restrict',
    }),
    reason: text('reason').notNull(),
    createdByUserId: uuid('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('hr_advance_ledger_payroll_recovery_uidx')
      .on(table.companyId, table.advanceId, table.payrollRunId)
      .where(sql`${table.entryType} = 'payroll_recovery' and ${table.payrollRunId} is not null`),
    index('hr_advance_ledger_adv_created_idx').on(
      table.companyId,
      table.advanceId,
      table.createdAt,
    ),
    check(
      'hr_advance_ledger_entry_type_valid',
      sql`${table.entryType} in ('disbursement', 'payroll_recovery', 'manual_repayment', 'waiver')`,
    ),
    check('hr_advance_ledger_delta_non_zero', sql`${table.amountDelta} <> 0`),
    check('hr_advance_ledger_balance_non_neg', sql`${table.balanceAfter} >= 0`),
    check('hr_advance_ledger_reason_len', sql`length(trim(${table.reason})) >= 3`),
  ],
);

export type HrStatutoryConfig = typeof hrStatutoryConfigs.$inferSelect;
export type HrPtSlab = typeof hrPtSlabs.$inferSelect;
export type HrSalaryStructure = typeof hrSalaryStructures.$inferSelect;
export type HrEmployeeAdvance = typeof hrEmployeeAdvances.$inferSelect;
export type HrPayrollRun = typeof hrPayrollRuns.$inferSelect;
export type HrPayrollLine = typeof hrPayrollLines.$inferSelect;
export type HrPayrollLineAdjustment = typeof hrPayrollLineAdjustments.$inferSelect;
export type HrAdvanceLedgerEntry = typeof hrAdvanceLedger.$inferSelect;
