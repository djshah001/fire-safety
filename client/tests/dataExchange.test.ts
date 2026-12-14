import { QueryClient } from '@tanstack/react-query';
import { AxiosError, type AxiosResponse, type AxiosAdapter, type InternalAxiosRequestConfig } from 'axios';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiClient, resetRuntimeCsrfForTests, setRuntimeCsrfCookieName } from '@/api/client';
import {
  commitDataExchangeImport,
  DATA_EXCHANGE_MODULE_META,
  getAdminGrantImportGate,
  getDataExchangeErrorMessage,
  invalidateDataExchangeQueries,
  type DryRunResult,
} from '@/api/dataExchange';

describe('dataExchange client helpers', () => {
  it('registers Run 1, Run 2, and Run 3 modules with exact permission keys, admin gates, and module gates', () => {
    expect(Object.keys(DATA_EXCHANGE_MODULE_META)).toEqual([
      'items',
      'clients',
      'vendors',
      'employees',
      'hr-employees',
      'hr-attendance-punches',
      'hr-attendance-muster',
      'hr-leave-balances',
      'hr-leave-register',
      'hr-salary-structures',
      'hr-payroll-register',
      'opening-stock',
      'active-amcs',
    ]);
    expect(DATA_EXCHANGE_MODULE_META.items.exportPermission).toBe('masters.item.export');
    expect(DATA_EXCHANGE_MODULE_META.clients.importPermission).toBe('crm.customer.import');
    expect(DATA_EXCHANGE_MODULE_META.vendors.exportPermission).toBe('masters.vendor.export');
    expect(DATA_EXCHANGE_MODULE_META.employees).toEqual({
      label: 'Employees',
      requireAdmin: true,
      exportPermission: 'identity.employee.export',
      importPermission: 'identity.employee.import',
    });
    expect(DATA_EXCHANGE_MODULE_META['hr-employees']).toEqual({
      label: 'HR Employees',
      moduleGate: 'hr',
      exportPermission: 'hr.employee.export',
      importPermission: 'hr.employee.import',
    });
    expect(DATA_EXCHANGE_MODULE_META['hr-attendance-punches']).toEqual({
      label: 'Biometric Attendance Punches',
      moduleGate: 'hr',
      exportPermission: 'hr.attendance.export',
      importPermission: 'hr.attendance.import',
    });
    expect(DATA_EXCHANGE_MODULE_META['hr-attendance-muster']).toEqual({
      label: 'Monthly Attendance Muster',
      moduleGate: 'hr',
      exportPermission: 'hr.attendance.export',
      importPermission: 'hr.attendance.export',
    });
    expect(DATA_EXCHANGE_MODULE_META['opening-stock']).toEqual({
      label: 'Opening Stock Balances',
      moduleGate: 'inventory',
      exportPermission: 'inventory.opening_stock.export',
      importPermission: 'inventory.opening_stock.import',
    });
    expect(DATA_EXCHANGE_MODULE_META['active-amcs']).toEqual({
      label: 'AMC Contracts',
      moduleGate: 'amc',
      exportPermission: 'amc.contract.export',
      importPermission: 'amc.contract.import',
    });
    expect(DATA_EXCHANGE_MODULE_META['hr-salary-structures']).toEqual({
      label: 'HR Salary Structures',
      moduleGate: 'hr',
      exportPermission: 'hr.payroll.export',
      importPermission: 'hr.payroll.import',
    });
    expect(DATA_EXCHANGE_MODULE_META['hr-payroll-register']).toEqual({
      label: 'HR Payroll Register',
      moduleGate: 'hr',
      exportPermission: 'hr.payroll.export',
      importPermission: 'hr.payroll.export',
    });
  });

  it('extracts JSON error messages from Axios Blob responses instead of [object Blob]', async () => {
    const blobPayload = new Blob(
      [
        JSON.stringify({
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Header signature mismatch for Catalogue Items.',
          },
        }),
      ],
      { type: 'application/json' },
    );

    const err = new AxiosError(
      'Request failed with status code 422',
      'ERR_BAD_REQUEST',
      undefined,
      undefined,
      {
        status: 422,
        statusText: 'Unprocessable Entity',
        headers: {},
        config: {} as never,
        data: blobPayload,
      } as AxiosResponse,
    );

    const message = await getDataExchangeErrorMessage(err);
    expect(message).toBe('Header signature mismatch for Catalogue Items.');
  });

  const originalAdapter = apiClient.defaults.adapter;

  afterEach(() => {
    apiClient.defaults.adapter = originalAdapter;
    resetRuntimeCsrfForTests();
  });

  it('requires explicit confirmation before enabling employee commit when adminGrantCount > 0 and appends confirmAdminGrant=true only when confirmed', async () => {
    const dryRunWithAdmins: DryRunResult = {
      module: 'employees',
      summary: {
        totalRows: 3,
        validRows: 3,
        errorRows: 0,
        toCreate: 2,
        toUpdate: 1,
        adminGrantCount: 2,
        adminGrantCodes: ['EMP-01', 'EMP-02'],
      },
      errors: [],
      preview: [],
    };

    const unconfirmedGate = getAdminGrantImportGate('employees', dryRunWithAdmins, false);
    expect(unconfirmedGate.requiresConfirm).toBe(true);
    expect(unconfirmedGate.canCommit).toBe(false);
    expect(unconfirmedGate.adminGrantCount).toBe(2);

    const confirmedGate = getAdminGrantImportGate('employees', dryRunWithAdmins, true);
    expect(confirmedGate.requiresConfirm).toBe(true);
    expect(confirmedGate.canCommit).toBe(true);

    const nonEmployeeGate = getAdminGrantImportGate('vendors', dryRunWithAdmins, false);
    expect(nonEmployeeGate.requiresConfirm).toBe(false);
    expect(nonEmployeeGate.canCommit).toBe(true);

    setRuntimeCsrfCookieName('fs_csrf');
    const recordedRequests: Array<{ url?: string; params?: Record<string, unknown> }> = [];
    const mockAdapter: AxiosAdapter = async (config: InternalAxiosRequestConfig) => {
      recordedRequests.push({ url: config.url, params: config.params as Record<string, unknown> });
      return {
        data: {
          data: {
            module: 'employees',
            summary: { totalRows: 3, created: 2, updated: 1 },
          },
          requestId: 'req-dx',
        },
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
      };
    };
    apiClient.defaults.adapter = mockAdapter;

    const fakeFile = new File(['xlsx'], 'employees.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });

    await commitDataExchangeImport('employees', fakeFile, { confirmAdminGrant: true });
    await commitDataExchangeImport('employees', fakeFile);
    await commitDataExchangeImport('vendors', fakeFile, { confirmAdminGrant: false });

    expect(recordedRequests).toEqual([
      { url: '/data-exchange/employees/import', params: { dryRun: 'false', confirmAdminGrant: 'true' } },
      { url: '/data-exchange/employees/import', params: { dryRun: 'false' } },
      { url: '/data-exchange/vendors/import', params: { dryRun: 'false' } },
    ]);
  });

  it('invalidates all configured DataExchange queryKeysToInvalidate including master list and lookups caches', async () => {
    const queryClient = new QueryClient();
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries').mockResolvedValue(undefined);

    await invalidateDataExchangeQueries(
      queryClient,
      undefined,
      [['masters', 'items'], ['master-lookups']],
    );

    expect(invalidateSpy).toHaveBeenCalledTimes(2);
    expect(invalidateSpy).toHaveBeenNthCalledWith(1, { queryKey: ['masters', 'items'] });
    expect(invalidateSpy).toHaveBeenNthCalledWith(2, { queryKey: ['master-lookups'] });

    invalidateSpy.mockClear();
    await invalidateDataExchangeQueries(
      queryClient,
      ['inventory', 'stock-summary'],
      [['inventory', 'stock-ledger']],
    );
    expect(invalidateSpy).toHaveBeenCalledTimes(2);
    expect(invalidateSpy).toHaveBeenNthCalledWith(1, { queryKey: ['inventory', 'stock-ledger'] });
    expect(invalidateSpy).toHaveBeenNthCalledWith(2, { queryKey: ['inventory', 'stock-summary'] });
  });
});
