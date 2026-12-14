import type { QueryClient } from '@tanstack/react-query';
import axios from 'axios';
import { apiClient, getApiErrorMessage, type ApiEnvelope, type ApiErrorEnvelope } from '@/api/client';
import type { ModuleKey } from '@/api/platform';

export type DataExchangeModule =
  | 'items'
  | 'clients'
  | 'vendors'
  | 'employees'
  | 'hr-employees'
  | 'hr-attendance-punches'
  | 'hr-attendance-muster'
  | 'hr-leave-balances'
  | 'hr-leave-register'
  | 'hr-salary-structures'
  | 'hr-payroll-register'
  | 'opening-stock'
  | 'active-amcs';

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

export type DryRunResult = {
  module: DataExchangeModule;
  summary: {
    totalRows: number;
    validRows: number;
    errorRows: number;
    toCreate: number;
    toUpdate: number;
    adminGrantCount?: number;
    adminGrantCodes?: string[];
  };
  errors: ValidationErrorEntry[];
  preview: DryRunPreviewRow[];
};

export type CommitResult = {
  module: DataExchangeModule;
  summary: {
    totalRows: number;
    created: number;
    updated: number;
  };
};

export const DATA_EXCHANGE_MODULE_META: Record<
  DataExchangeModule,
  {
    label: string;
    moduleGate?: ModuleKey;
    requireAdmin?: boolean;
    exportPermission: string;
    importPermission: string;
  }
> = {
  items: {
    label: 'Catalogue Items',
    moduleGate: 'masters',
    exportPermission: 'masters.item.export',
    importPermission: 'masters.item.import',
  },
  clients: {
    label: 'Clients',
    moduleGate: 'crm',
    exportPermission: 'crm.customer.export',
    importPermission: 'crm.customer.import',
  },
  vendors: {
    label: 'Vendors',
    moduleGate: 'masters',
    exportPermission: 'masters.vendor.export',
    importPermission: 'masters.vendor.import',
  },
  employees: {
    label: 'Employees',
    requireAdmin: true,
    exportPermission: 'identity.employee.export',
    importPermission: 'identity.employee.import',
  },
  'hr-employees': {
    label: 'HR Employees',
    moduleGate: 'hr',
    exportPermission: 'hr.employee.export',
    importPermission: 'hr.employee.import',
  },
  'hr-attendance-punches': {
    label: 'Biometric Attendance Punches',
    moduleGate: 'hr',
    exportPermission: 'hr.attendance.export',
    importPermission: 'hr.attendance.import',
  },
  'hr-attendance-muster': {
    label: 'Monthly Attendance Muster',
    moduleGate: 'hr',
    exportPermission: 'hr.attendance.export',
    importPermission: 'hr.attendance.export',
  },
  'hr-leave-balances': {
    label: 'HR Leave Balances',
    moduleGate: 'hr',
    exportPermission: 'hr.leave.export',
    importPermission: 'hr.leave.import',
  },
  'hr-leave-register': {
    label: 'HR Leave Register',
    moduleGate: 'hr',
    exportPermission: 'hr.leave.export',
    importPermission: 'hr.leave.export',
  },
  'hr-salary-structures': {
    label: 'HR Salary Structures',
    moduleGate: 'hr',
    exportPermission: 'hr.payroll.export',
    importPermission: 'hr.payroll.import',
  },
  'hr-payroll-register': {
    label: 'HR Payroll Register',
    moduleGate: 'hr',
    exportPermission: 'hr.payroll.export',
    importPermission: 'hr.payroll.export',
  },
  'opening-stock': {
    label: 'Opening Stock Balances',
    moduleGate: 'inventory',
    exportPermission: 'inventory.opening_stock.export',
    importPermission: 'inventory.opening_stock.import',
  },
  'active-amcs': {
    label: 'AMC Contracts',
    moduleGate: 'amc',
    exportPermission: 'amc.contract.export',
    importPermission: 'amc.contract.import',
  },
};

export async function getDataExchangeErrorMessage(
  error: unknown,
  fallback = 'The request could not be completed.',
): Promise<string> {
  if (axios.isAxiosError(error) && error.response?.data instanceof Blob) {
    try {
      const text = await error.response.data.text();
      const parsed = JSON.parse(text) as Partial<ApiErrorEnvelope>;
      const apiError = parsed.error;
      if (apiError?.fieldErrors?.length) {
        return apiError.fieldErrors
          .map((issue) => `${issue.path}: ${issue.message}`)
          .join(' ');
      }
      if (apiError?.message) return apiError.message;
    } catch {
      // Fall through to default extractor
    }
  }
  return getApiErrorMessage(error, fallback);
}

function triggerBlobDownload(blob: Blob, fallbackFileName: string, contentDisposition?: string) {
  let fileName = fallbackFileName;
  if (contentDisposition) {
    const match = /filename="?([^";\n]+)"?/i.exec(contentDisposition);
    if (match?.[1]) fileName = match[1];
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
}

function compactFilters(filters?: Record<string, unknown>) {
  if (!filters) return undefined;
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(filters)) {
    if (value !== undefined && value !== '' && value !== null) {
      result[key] = value;
    }
  }
  return result;
}

export async function downloadDataExchangeTemplate(module: DataExchangeModule) {
  const response = await apiClient.get<Blob>(`/data-exchange/${module}/template`, {
    responseType: 'blob',
  });
  triggerBlobDownload(
    response.data,
    `${module}-template.xlsx`,
    response.headers['content-disposition'],
  );
}

export async function exportDataExchange(
  module: DataExchangeModule,
  filters?: Record<string, unknown>,
) {
  const response = await apiClient.get<Blob>(`/data-exchange/${module}/export`, {
    params: compactFilters(filters),
    responseType: 'blob',
  });
  triggerBlobDownload(
    response.data,
    `${module}-export.xlsx`,
    response.headers['content-disposition'],
  );
}

export async function dryRunDataExchangeImport(
  module: DataExchangeModule,
  file: File,
): Promise<DryRunResult> {
  const formData = new FormData();
  formData.append('file', file);
  const response = await apiClient.post<ApiEnvelope<DryRunResult>>(
    `/data-exchange/${module}/import`,
    formData,
    { params: { dryRun: 'true' } },
  );
  return response.data.data;
}

export function getAdminGrantImportGate(
  module: DataExchangeModule,
  dryRunResult: DryRunResult | undefined,
  confirmAdminGrant: boolean,
) {
  const hasErrors = Boolean(dryRunResult && dryRunResult.errors.length > 0);
  const adminGrantCount =
    module === 'employees' ? (dryRunResult?.summary.adminGrantCount ?? 0) : 0;
  const adminGrantCodes =
    module === 'employees' ? (dryRunResult?.summary.adminGrantCodes ?? []) : [];
  const requiresConfirm = module === 'employees' && adminGrantCount > 0 && !hasErrors;
  return {
    hasErrors,
    adminGrantCount,
    adminGrantCodes,
    requiresConfirm,
    canCommit: Boolean(dryRunResult) && !hasErrors && (!requiresConfirm || confirmAdminGrant),
  };
}

export async function commitDataExchangeImport(
  module: DataExchangeModule,
  file: File,
  options?: { confirmAdminGrant?: boolean },
): Promise<CommitResult> {
  const formData = new FormData();
  formData.append('file', file);
  const response = await apiClient.post<ApiEnvelope<CommitResult>>(
    `/data-exchange/${module}/import`,
    formData,
    {
      params: {
        dryRun: 'false',
        ...(options?.confirmAdminGrant ? { confirmAdminGrant: 'true' } : {}),
      },
    },
  );
  return response.data.data;
}

export async function invalidateDataExchangeQueries(
  queryClient: QueryClient,
  queryKeyToInvalidate?: readonly unknown[],
  queryKeysToInvalidate?: ReadonlyArray<readonly unknown[]>,
) {
  const keys = [
    ...(queryKeysToInvalidate ?? []),
    ...(queryKeyToInvalidate ? [queryKeyToInvalidate] : []),
  ];
  await Promise.all(
    keys.map((queryKey) => queryClient.invalidateQueries({ queryKey })),
  );
}

export async function downloadDataExchangeErrorReport(
  module: DataExchangeModule,
  file: File,
) {
  const formData = new FormData();
  formData.append('file', file);
  const response = await apiClient.post<Blob>(
    `/data-exchange/${module}/import/error-report`,
    formData,
    { responseType: 'blob' },
  );
  triggerBlobDownload(
    response.data,
    `${module}-error-report.xlsx`,
    response.headers['content-disposition'],
  );
}
