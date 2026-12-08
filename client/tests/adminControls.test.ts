import { type AxiosAdapter, type AxiosResponse } from 'axios';
import { afterEach, describe, expect, it } from 'vitest';
import {
  downloadOverrideReport,
  monthlyOverrideReportQuery,
  updateCompanySettings,
} from '@/api/admin';
import { apiClient, resetRuntimeCsrfForTests, setRuntimeCsrfCookieName } from '@/api/client';
import {
  approveDualApproval,
  dualApprovalsQuery,
  rejectDualApproval,
} from '@/api/platform';

describe('Admin compensating controls client API helpers', () => {
  const originalAdapter = apiClient.defaults.adapter;

  afterEach(() => {
    apiClient.defaults.adapter = originalAdapter;
    resetRuntimeCsrfForTests();
  });

  it('fetches monthly override JSON reports and CSV/XLSX downloads with month query params', async () => {
    const calls: Array<{ url?: string; params?: Record<string, unknown>; responseType?: string }> = [];
    apiClient.defaults.adapter = (async (config) => {
      calls.push({
        url: config.url,
        params: config.params as Record<string, unknown>,
        responseType: config.responseType,
      });
      if (config.params?.format === 'csv') {
        return {
          status: 200,
          statusText: 'OK',
          headers: {},
          config,
          data: new Blob(['Month,Total\n2026-11,2'], { type: 'text/csv' }),
        } as AxiosResponse;
      }
      return {
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
        data: {
          data: {
            report: {
              companyId: 'co-1',
              month: '2026-11',
              windowStartIso: '2026-10-31T18:30:00.000Z',
              windowEndExclusiveIso: '2026-11-30T18:30:00.000Z',
              totalOverrides: 2,
              byActor: [],
              byAction: [],
              rows: [],
            },
          },
          requestId: 'req-1',
        },
      } as AxiosResponse;
    }) as AxiosAdapter;

    const queryFactory = monthlyOverrideReportQuery('2026-11');
    const report = await queryFactory.queryFn!({} as never);
    expect(report.totalOverrides).toBe(2);
    expect(calls[0]?.url).toBe('/admin/audit-logs/override-report');
    expect(calls[0]?.params).toEqual({ month: '2026-11', format: 'json' });

    const blob = await downloadOverrideReport('2026-11', 'csv');
    expect(blob).toBeInstanceOf(Blob);
    expect(calls[1]?.responseType).toBe('blob');
    expect(calls[1]?.params).toEqual({ month: '2026-11', format: 'csv' });
  });

  it('sends adminOverrideDualApprovalThreshold when updating company commercial settings', async () => {
    setRuntimeCsrfCookieName('fs_csrf');
    let sentBody: Record<string, unknown> | undefined;
    apiClient.defaults.adapter = (async (config) => {
      sentBody = typeof config.data === 'string' ? JSON.parse(config.data) : config.data;
      return {
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
        data: {
          data: {
            settings: {
              id: 's-1',
              companyId: 'co-1',
              legalName: 'Fire Relief',
              tradeName: 'Fire Relief',
              tagline: null,
              addressLine: null,
              gstin: null,
              pan: null,
              contactPhone: null,
              contactEmail: null,
              bankAccountDetailsJson: {},
              logoStorageName: null,
              isProductionCommercialEnabled: false,
              documentNumberPrefix: 'FS',
              defaultSupervisorUserId: null,
              adminOverrideDualApprovalThreshold: '750000.00',
              rowVersion: 2,
              updatedAt: '2026-12-06T12:00:00.000Z',
            },
          },
          requestId: 'req-settings',
        },
      } as AxiosResponse;
    }) as AxiosAdapter;

    const updated = await updateCompanySettings({
      expectedVersion: 1,
      bankAccountDetailsJson: {},
      isProductionCommercialEnabled: false,
      documentNumberPrefix: 'FS',
      adminOverrideDualApprovalThreshold: '750000.00',
    });

    expect(sentBody?.adminOverrideDualApprovalThreshold).toBe('750000.00');
    expect(updated.adminOverrideDualApprovalThreshold).toBe('750000.00');
  });

  it('lists and countersigns (approve/reject) dual-approval requests cleanly', async () => {
    setRuntimeCsrfCookieName('fs_csrf');
    const requests: Array<{ url?: string; method?: string; data?: string }> = [];
    apiClient.defaults.adapter = (async (config) => {
      requests.push({ url: config.url, method: config.method, data: config.data as string });
      if (config.url === '/approvals/dual-approvals') {
        return {
          status: 200,
          statusText: 'OK',
          headers: {},
          config,
          data: {
            data: {
              items: [
                {
                  id: 'dc-1',
                  companyId: 'co-1',
                  entityType: 'purchase_order_revision',
                  entityId: 'rev-1',
                  revisionId: 'rev-1',
                  action: 'procurement.purchase_order_revision_approved',
                  amount: '600000.00',
                  currency: 'INR',
                  initiatorUserId: 'u-1',
                  initiatorName: 'Admin One',
                  initiatorEmail: 'a@example.test',
                  status: 'pending',
                  countersignerUserId: null,
                  countersignerName: null,
                  countersignerEmail: null,
                  initiatorReason: 'Urgent order',
                  decisionReason: null,
                  createdAt: '2026-12-06T12:00:00.000Z',
                  decidedAt: null,
                  expiresAt: '2026-12-13T12:00:00.000Z',
                  canCountersign: true,
                },
              ],
            },
            requestId: 'req-dc-list',
          },
        } as AxiosResponse;
      }
      return {
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
        data: {
          data: {
            countersign: {
              id: 'dc-1',
              status: config.url?.endsWith('/approve') ? 'approved' : 'rejected',
            },
          },
          requestId: 'req-dc-act',
        },
      } as AxiosResponse;
    }) as AxiosAdapter;

    const list = await dualApprovalsQuery('pending').queryFn!({} as never);
    expect(list).toHaveLength(1);
    expect(list[0]?.canCountersign).toBe(true);

    const approved = await approveDualApproval('dc-1', 'Verified commercial value');
    expect(approved.status).toBe('approved');

    const rejected = await rejectDualApproval('dc-1', 'Missing budget sign-off');
    expect(rejected.status).toBe('rejected');

    expect(requests.map((r) => `${r.method?.toUpperCase()} ${r.url}`)).toEqual([
      'GET /approvals/dual-approvals',
      'POST /approvals/dual-approvals/dc-1/approve',
      'POST /approvals/dual-approvals/dc-1/reject',
    ]);
  });
});
