import type { z } from 'zod';
import type { DatabaseExecutor } from '../../../infrastructure/database/db.js';
import type { AuthenticatedPrincipal } from '../../auth/auth.types.js';
import type {
  ColumnDef,
  DataExchangeModuleDefinition,
  DataExchangeModuleKey,
  DataExchangeTransaction,
  ParsedWorkbookRow,
  PreparedImportAction,
  ValidationErrorEntry,
} from '../dataExchange.types.js';
import { activeAmcsDataExchangeModule } from './activeAmcs.module.js';
import { clientsDataExchangeModule } from './clients.module.js';
import { employeesDataExchangeModule } from './employees.module.js';
import { itemsDataExchangeModule } from './items.module.js';
import { openingStockDataExchangeModule } from './openingStock.module.js';
import { vendorsDataExchangeModule } from './vendors.module.js';

export type RuntimeModuleDefinition = {
  moduleKey: DataExchangeModuleKey;
  moduleGate?: DataExchangeModuleDefinition<z.ZodType<Record<string, unknown>>>['moduleGate'];
  requireAdministrator?: boolean;
  displayName: string;
  sheetName: string;
  fileNamePrefix: string;
  uniqueKeyLabel: string;
  exportPermission: DataExchangeModuleDefinition<z.ZodType<Record<string, unknown>>>['exportPermission'];
  importPermission: DataExchangeModuleDefinition<z.ZodType<Record<string, unknown>>>['importPermission'];
  hasPricingGrant: (principal: AuthenticatedPrincipal) => boolean;
  exportFilterSchema: z.ZodTypeAny;
  columns: ReadonlyArray<ColumnDef<string>>;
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
    prepared: Array<PreparedImportAction<Record<string, unknown>>>;
    meta?: {
      adminGrantCount?: number;
      adminGrantCodes?: string[];
    };
  }>;
  commitRow: (
    tx: DataExchangeTransaction,
    principal: AuthenticatedPrincipal,
    item: PreparedImportAction<Record<string, unknown>>,
    requestId: string,
  ) => Promise<'created' | 'updated'>;
  exportRows: (
    executor: DatabaseExecutor,
    principal: AuthenticatedPrincipal,
    filters: unknown,
    includePricing: boolean,
    maxRows: number,
  ) => Promise<Array<Record<string, string | number | null>>>;
};

// Registers Run 1 (items, clients, vendors), Run 2 (employees), and Run 3 (opening-stock, active-amcs).
export const MODULE_REGISTRY = {
  items: itemsDataExchangeModule,
  clients: clientsDataExchangeModule,
  vendors: vendorsDataExchangeModule,
  employees: employeesDataExchangeModule,
  'opening-stock': openingStockDataExchangeModule,
  'active-amcs': activeAmcsDataExchangeModule,
} as const;

export function getDataExchangeModule(moduleKey: DataExchangeModuleKey): RuntimeModuleDefinition {
  return MODULE_REGISTRY[moduleKey] as unknown as RuntimeModuleDefinition;
}
