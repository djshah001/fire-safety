import type { AxiosAdapter, InternalAxiosRequestConfig } from 'axios';
import { afterEach, describe, expect, it } from 'vitest';
import { apiClient, resetRuntimeCsrfForTests, setRuntimeCsrfCookieName } from '@/api/client';
import {
  canManageVendorBankAccounts,
  isVendorBankAccountPendingVerification,
  verifyVendorBankAccount,
} from '@/api/masters';

describe('vendor bank account verification helpers and API contract', () => {
  const originalAdapter = apiClient.defaults.adapter;

  afterEach(() => {
    apiClient.defaults.adapter = originalAdapter;
    resetRuntimeCsrfForTests();
  });

  it('gates bank verification actions by procurement.vendor.manage or system.access.all and identifies pending_verification rows', () => {
    expect(canManageVendorBankAccounts(['procurement.vendor.read'])).toBe(false);
    expect(canManageVendorBankAccounts(['procurement.vendor.read', 'procurement.vendor.manage'])).toBe(true);
    expect(canManageVendorBankAccounts(['system.access.all'])).toBe(true);

    expect(isVendorBankAccountPendingVerification({ verificationStatus: 'pending_verification' })).toBe(true);
    expect(isVendorBankAccountPendingVerification({ status: 'pending_verification' })).toBe(true);
    expect(isVendorBankAccountPendingVerification({ verificationStatus: 'verified' })).toBe(false);
  });

  it('posts verifyVendorBankAccount with makeDefault=false and makeDefault=true', async () => {
    setRuntimeCsrfCookieName('fs_csrf');
    const calls: Array<{ url?: string; data: unknown }> = [];

    const mockAdapter: AxiosAdapter = async (config: InternalAxiosRequestConfig) => {
      const parsedBody = typeof config.data === 'string' ? JSON.parse(config.data) : config.data;
      calls.push({ url: config.url, data: parsedBody });
      return {
        data: {
          data: {
            bankAccount: {
              id: 'bank-1',
              accountHolderName: 'Acme Fire Co',
              accountNumber: '123456789012',
              ifscCode: 'SBIN0001234',
              bankName: 'State Bank of India',
              branch: 'GIDC',
              upiId: null,
              isDefault: Boolean(parsedBody.makeDefault),
              verificationStatus: 'verified',
            },
          },
          requestId: 'req-verify',
        },
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
      };
    };
    apiClient.defaults.adapter = mockAdapter;

    const keepNonDefault = await verifyVendorBankAccount('vendor-1', 'bank-1', false);
    const promoteDefault = await verifyVendorBankAccount('vendor-1', 'bank-1', true);

    expect(calls).toEqual([
      { url: '/masters/vendors/vendor-1/bank-accounts/bank-1/verify', data: { makeDefault: false } },
      { url: '/masters/vendors/vendor-1/bank-accounts/bank-1/verify', data: { makeDefault: true } },
    ]);
    expect(keepNonDefault.isDefault).toBe(false);
    expect(keepNonDefault.verificationStatus).toBe('verified');
    expect(promoteDefault.isDefault).toBe(true);
  });
});
