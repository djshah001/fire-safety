import type { z } from 'zod';
import type { ModuleKey } from '../../config/profiles/index.js';
import type { PermissionCode } from '../../core/security/permissions.js';
import type { Database, DatabaseExecutor } from '../../infrastructure/database/db.js';
import type { AuthenticatedPrincipal } from '../auth/auth.types.js';

export type DataExchangeTransaction = Parameters<Parameters<Database['transaction']>[0]>[0];

export const DATA_EXCHANGE_MODULE_KEYS = [
  'items',
  'clients',
  'vendors',
  'employees',
  'opening-stock',
  'active-amcs',
] as const;
export type DataExchangeModuleKey = (typeof DATA_EXCHANGE_MODULE_KEYS)[number];

export type ValidationErrorEntry = {
  rowNumber: number;
  column: string;
  field: string;
  value: string | null;
  message: string;
};

export type DryRunPreviewRow = {
  rowNumber: number;
  action: 'create' | 'update';
  key: string;
  summary: string;
  data: Record<string, string | null>;
};

export type DryRunSummary = {
  totalRows: number;
  validRows: number;
  errorRows: number;
  toCreate: number;
  toUpdate: number;
  adminGrantCount?: number;
  adminGrantCodes?: string[];
};

export type DryRunResult = {
  module: DataExchangeModuleKey;
  summary: DryRunSummary;
  errors: ValidationErrorEntry[];
  preview: DryRunPreviewRow[];
};

export type CommitResult = {
  module: DataExchangeModuleKey;
  summary: {
    totalRows: number;
    created: number;
    updated: number;
  };
};

export type NumericBounds = {
  kind: 'whole' | 'decimal';
  min?: number;
  max?: number;
};

export type ColumnDef<TField extends string = string> = {
  field: TField;
  header: string;
  width: number;
  required?: boolean;
  textFormat?: boolean;
  dateFormat?: boolean;
  numericBounds?: NumericBounds;
  dropdownKey?: string;
  lookupHintKey?: string;
  pricingSensitive?: boolean;
  sensitivityLabel?: string;
  exampleValue: string;
  exportType?: 'string' | 'number' | 'date';
  description?: string;
};

export type ParsedWorkbookRow = {
  rowNumber: number;
  rawValues: Record<string, string | null>;
};

export type PreparedImportAction<TParsed> = {
  rowNumber: number;
  action: 'create' | 'update';
  key: string;
  summary: string;
  parsed: TParsed;
  existingId?: string;
  existingVersion?: number;
  rawValues: Record<string, string | null>;
};

export interface DataExchangeModuleDefinition<
  TSchema extends z.ZodType<Record<string, unknown>>,
  TFilterSchema extends z.ZodTypeAny = z.ZodTypeAny,
> {
  moduleKey: DataExchangeModuleKey;
  moduleGate?: ModuleKey;
  requireAdministrator?: boolean;
  displayName: string;
  sheetName: string;
  fileNamePrefix: string;
  uniqueKeyLabel: string;
  exportPermission: PermissionCode;
  importPermission: PermissionCode;
  importPricingPermission?: PermissionCode;
  hasPricingGrant: (principal: AuthenticatedPrincipal) => boolean;
  importSchema: TSchema;
  exportFilterSchema: TFilterSchema;
  columns: ReadonlyArray<ColumnDef<Extract<keyof z.infer<TSchema>, string>>>;
  loadLookups: (
    executor: DatabaseExecutor,
    companyId: string,
    principal?: AuthenticatedPrincipal,
  ) => Promise<Record<string, string[]>>;
  validateBatch: (
    executor: DatabaseExecutor,
    principal: AuthenticatedPrincipal,
    rows: ParsedWorkbookRow[],
    options: { includePricing: boolean; confirmAdminGrant?: boolean; isDryRun?: boolean },
  ) => Promise<{
    errors: ValidationErrorEntry[];
    prepared: Array<PreparedImportAction<z.infer<TSchema>>>;
    meta?: {
      adminGrantCount?: number;
      adminGrantCodes?: string[];
    };
  }>;
  commitRow: (
    tx: DataExchangeTransaction,
    principal: AuthenticatedPrincipal,
    item: PreparedImportAction<z.infer<TSchema>>,
    requestId: string,
  ) => Promise<'created' | 'updated'>;
  exportRows: (
    executor: DatabaseExecutor,
    principal: AuthenticatedPrincipal,
    filters: z.infer<TFilterSchema>,
    includePricing: boolean,
    maxRows: number,
  ) => Promise<Array<Record<string, string | number | null>>>;
}
