import { sql } from 'drizzle-orm';
import { db } from '../database/db.js';

/**
 * Single registry of every database column that points at a stored private file.
 * Adding a file-bearing column WITHOUT registering it here fails `fileStorageRegistry.test.ts` AND
 * causes the cleanup sweep to refuse to run (`findUnregisteredFileColumns`), because an incomplete
 * registry could treat live files as orphans.
 */
export type FileReference = {
  table: string;
  column: string;
  where?: string;
};

export type JsonFileReference = {
  table: string;
  column: string;
  key: string;
};

export const FILE_REFERENCES: readonly FileReference[] = [
  { table: 'company_commercial_settings', column: 'full_letterhead_storage_name' },
  { table: 'company_commercial_settings', column: 'full_footer_storage_name' },
  { table: 'company_commercial_settings', column: 'brochure_storage_name' },
  { table: 'company_commercial_settings', column: 'logo_storage_name' },
  { table: 'company_commercial_settings', column: 'signature_storage_name' },
  { table: 'company_commercial_settings', column: 'stamp_storage_name' },
  { table: 'lead_attachments', column: 'storage_name' },
  { table: 'opportunity_attachments', column: 'storage_name' },
  { table: 'design_revision_files', column: 'storage_name' },
  { table: 'survey_revision_files', column: 'storage_name' },
  { table: 'quotation_issue_documents', column: 'storage_name' },
  { table: 'boq_excel_imports', column: 'storage_key', where: "status in ('staged', 'committed')" },
  { table: 'vendor_documents', column: 'storage_name' },
  { table: 'purchase_order_revisions', column: 'issued_pdf_storage_id' },
  { table: 'supplier_returns', column: 'pdf_storage_name' },
  { table: 'delivery_challans', column: 'pdf_storage_name' },
  { table: 'delivery_challans', column: 'pod_photo_storage_name' },
  { table: 'invoices', column: 'pdf_storage_name' },
  { table: 'credit_notes', column: 'pdf_storage_name' },
  { table: 'receipts', column: 'evidence_storage_name' },
  { table: 'vendor_bills', column: 'attachment_storage_name' },
  { table: 'accounting_export_runs', column: 'file_storage_name' },
  { table: 'amc_visits', column: 'report_pdf_storage_name' },
  { table: 'crm_import_batches', column: 'storage_name', where: "status in ('committing', 'completed')" },
  { table: 'master_import_batches', column: 'storage_name', where: "status in ('committing', 'completed')" },
  { table: 'project_expenses', column: 'receipt_file_url' },
  { table: 'project_punch_items', column: 'photo_url' },
  { table: 'project_punch_items', column: 'rectification_photo_url' },
  { table: 'project_handover_records', column: 'clearance_certificate_file_url' },
  { table: 'project_handover_records', column: 'noc_file_url' },
  { table: 'project_handover_records', column: 'completion_document_file_url' },
  { table: 'quality_test_reports', column: 'certificate_url' },
  { table: 'project_private_files', column: 'storage_name' },
  { table: 'hr_employee_documents', column: 'storage_name' },
  { table: 'hr_attendance_punches', column: 'photo_storage_name' },
  { table: 'hr_leave_requests', column: 'attachment_storage_name' },
  { table: 'hr_payroll_lines', column: 'payslip_storage_name' },
];

/** JSON array columns whose elements carry `{ storageName }`. */
export const JSON_FILE_REFERENCES: readonly JsonFileReference[] = [
  { table: 'amc_visits', column: 'photo_storage_names_json', key: 'storageName' },
];

/** JSON object columns whose keys directly hold stored-file identifiers. */
export const JSON_OBJECT_FILE_REFERENCES: readonly JsonFileReference[] = [
  { table: 'quotation_revisions', column: 'pdf_render_snapshot_jsonb', key: 'fullLetterheadStorageName' },
  { table: 'quotation_revisions', column: 'pdf_render_snapshot_jsonb', key: 'fullFooterStorageName' },
  { table: 'quotation_revisions', column: 'pdf_render_snapshot_jsonb', key: 'brochureStorageName' },
  { table: 'quotation_revisions', column: 'pdf_render_snapshot_jsonb', key: 'logoStorageName' },
  { table: 'quotation_revisions', column: 'pdf_render_snapshot_jsonb', key: 'signatureStorageName' },
  { table: 'quotation_revisions', column: 'pdf_render_snapshot_jsonb', key: 'stampStorageName' },
];

/** `table.column` entries matching `FILE_COLUMN_PATTERN` that intentionally do NOT hold stored-file keys. */
export const NOT_FILE_COLUMNS: ReadonlySet<string> = new Set<string>([]);

export const FILE_COLUMN_PATTERN =
  '(storage_name|storage_names_json|storage_id|storage_key|file_url|photo_url|certificate_url)$';

export const FILE_COLUMN_REGEX = new RegExp(FILE_COLUMN_PATTERN);

const IDENTIFIER = /^[a-z_][a-z0-9_]*$/;
for (const ref of [...FILE_REFERENCES, ...JSON_FILE_REFERENCES, ...JSON_OBJECT_FILE_REFERENCES]) {
  if (!IDENTIFIER.test(ref.table) || !IDENTIFIER.test(ref.column) || ('key' in ref && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(ref.key))) {
    throw new Error(`Invalid file reference identifier: ${ref.table}.${ref.column}`);
  }
}

export function buildReferencedFilesUnionSql(): string {
  const plain = FILE_REFERENCES.map(
    (ref) =>
      `select ${ref.column} as ref from ${ref.table} where ${ref.column} is not null${
        ref.where ? ` and ${ref.where}` : ''
      }`,
  );
  const json = JSON_FILE_REFERENCES.map(
    (ref) =>
      `select elem->>'${ref.key}' as ref from ${ref.table}, jsonb_array_elements(${ref.column}) as elem where elem->>'${ref.key}' is not null`,
  );
  const jsonObject = JSON_OBJECT_FILE_REFERENCES.map(
    (ref) =>
      `select ${ref.column}->>'${ref.key}' as ref from ${ref.table} where ${ref.column} is not null and ${ref.column}->>'${ref.key}' is not null`,
  );
  return [...plain, ...json, ...jsonObject].join('\n union all ');
}

export function getRegisteredFileColumnsSet(): Set<string> {
  return new Set<string>([
    ...FILE_REFERENCES.map((r) => `${r.table}.${r.column}`),
    ...JSON_FILE_REFERENCES.map((r) => `${r.table}.${r.column}`),
    ...JSON_OBJECT_FILE_REFERENCES.map((r) => `${r.table}.${r.column}`),
    ...NOT_FILE_COLUMNS,
  ]);
}

export async function findUnregisteredFileColumns(): Promise<string[]> {
  const registered = getRegisteredFileColumnsSet();
  const rows = await db.execute<{ table_name: string; column_name: string }>(sql`
    select c.table_name, c.column_name
    from information_schema.columns c
    join information_schema.tables t
      on t.table_schema = c.table_schema and t.table_name = c.table_name
    where c.table_schema = current_schema()
      and t.table_type = 'BASE TABLE'
      and c.column_name ~ ${FILE_COLUMN_PATTERN}
  `);
  return rows.rows
    .map((row) => `${row.table_name}.${row.column_name}`)
    .filter((name) => !registered.has(name));
}
