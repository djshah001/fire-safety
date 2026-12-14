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
import { hrAttendanceMusterDataExchangeModule } from './hrAttendanceMuster.module.js';
import { hrAttendancePunchesDataExchangeModule } from './hrAttendancePunches.module.js';
import { hrEmployeesDataExchangeModule } from './hrEmployees.module.js';
import { hrLeaveBalancesDataExchangeModule } from './hrLeaveBalances.module.js';
import { hrLeaveRegisterDataExchangeModule } from './hrLeaveRegister.module.js';
import { hrPayrollRegisterDataExchangeModule } from './hrPayrollRegister.module.js';
import { hrSalaryStructuresDataExchangeModule } from './hrSalaryStructures.module.js';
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
  maxImportRows?: number;
  supportsImport?: boolean;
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
  commitBatch?: (
    tx: DataExchangeTransaction,
    principal: AuthenticatedPrincipal,
    items: ReadonlyArray<PreparedImportAction<Record<string, unknown>>>,
    requestId: string,
  ) => Promise<{ created: number; updated: number }>;
  streamCustomExport?: (
    executor: DatabaseExecutor,
    principal: AuthenticatedPrincipal,
    filters: unknown,
    response: import('express').Response,
    requestId?: string,
  ) => Promise<void>;
  exportRows: (
    executor: DatabaseExecutor,
    principal: AuthenticatedPrincipal,
    filters: unknown,
    includePricing: boolean,
    maxRows: number,
    requestId?: string,
  ) => Promise<Array<Record<string, string | number | null>>>;
  sanitizePreviewValues?: (rawValues: Record<string, string | null>) => Record<string, string | null>;
  sanitizeErrorEntry?: (entry: ValidationErrorEntry) => ValidationErrorEntry;
};

// Registers Run 1 (items, clients, vendors), Run 2 (employees), and Run 3 (opening-stock, active-amcs).
export const MODULE_REGISTRY = {
  items: itemsDataExchangeModule,
  clients: clientsDataExchangeModule,
  vendors: vendorsDataExchangeModule,
  employees: employeesDataExchangeModule,
  'hr-employees': hrEmployeesDataExchangeModule,
  'hr-attendance-punches': hrAttendancePunchesDataExchangeModule,
  'hr-attendance-muster': hrAttendanceMusterDataExchangeModule,
  'hr-leave-balances': hrLeaveBalancesDataExchangeModule,
  'hr-leave-register': hrLeaveRegisterDataExchangeModule,
  'hr-salary-structures': hrSalaryStructuresDataExchangeModule,
  'hr-payroll-register': hrPayrollRegisterDataExchangeModule,
  'opening-stock': openingStockDataExchangeModule,
  'active-amcs': activeAmcsDataExchangeModule,
} as const;

export function getDataExchangeModule(moduleKey: DataExchangeModuleKey): RuntimeModuleDefinition {
  return MODULE_REGISTRY[moduleKey] as unknown as RuntimeModuleDefinition;
}
