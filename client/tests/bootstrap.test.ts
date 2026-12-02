import { QueryClient } from '@tanstack/react-query';
import type { AxiosAdapter, InternalAxiosRequestConfig } from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearSessionCache, completeLoginSession, type CurrentUser } from '@/api/auth';
import {
  apiClient,
  getRuntimeCsrfCookieName,
  resetRuntimeCsrfForTests,
} from '@/api/client';
import { platformBootstrapQuery } from '@/api/platform';

function makeMockDocument(initialCookie = '') {
  return {
    cookie: initialCookie,
  } as unknown as Document;
}

describe('client multi-company bootstrap and dynamic CSRF wiring', () => {
  const originalDocument = globalThis.document;
  const originalAdapter = apiClient.defaults.adapter;

  beforeEach(() => {
    resetRuntimeCsrfForTests();
  });

  afterEach(() => {
    apiClient.defaults.adapter = originalAdapter;
    if (originalDocument) {
      globalThis.document = originalDocument;
    } else {
      // @ts-expect-error cleanup test shim
      delete globalThis.document;
    }
    vi.restoreAllMocks();
  });

  it('awaits bootstrap before first mutation and sends CSRF header from runtime csrfCookieName (e.g. kanha_csrf)', async () => {
    globalThis.document = makeMockDocument('kanha_csrf=kanha-secret-token-123');

    const callLog: Array<{ url?: string; method?: string; csrfHeader?: string }> = [];
    const mockAdapter: AxiosAdapter = async (config: InternalAxiosRequestConfig) => {
      const csrfHeader = config.headers?.get?.('X-CSRF-Token') as string | undefined;
      callLog.push({ url: config.url, method: config.method, csrfHeader });

      if (config.url === '/platform/bootstrap') {
        return {
          data: {
            data: {
              companyName: 'Kanha Fire Safety Pvt Ltd',
              tradeName: 'Kanha Fire Safety',
              tagline: null,
              profileKey: 'kanha_fire_safety',
              themeKey: 'crimson',
              hasLogo: false,
              csrfCookieName: 'kanha_csrf',
            },
            requestId: 'req-boot',
          },
          status: 200,
          statusText: 'OK',
          headers: {},
          config,
        };
      }

      return {
        data: {
          data: { ok: true },
          requestId: 'req-mut',
        },
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
      };
    };

    apiClient.defaults.adapter = mockAdapter;

    // Trigger mutation without pre-loading bootstrap manually
    const res = await apiClient.post('/auth/login', {
      email: 'kanha@example.test',
      password: 'Password123!',
    });

    expect(res.data.data).toEqual({ ok: true });
    expect(getRuntimeCsrfCookieName()).toBe('kanha_csrf');
    expect(callLog.map((entry) => entry.url)).toEqual(['/platform/bootstrap', '/auth/login']);
    expect(callLog[1]?.csrfHeader).toBe('kanha-secret-token-123');
  });

  it('populates enabledModules immediately after login using user-scoped bootstrap key without page reload', async () => {
    globalThis.document = makeMockDocument('kanha_csrf=token-xyz');
    let authenticated = false;

    const mockAdapter: AxiosAdapter = async (config: InternalAxiosRequestConfig) => {
      if (config.url === '/platform/bootstrap') {
        return {
          data: {
            data: authenticated
              ? {
                  companyName: 'Kanha Fire Safety',
                  tradeName: 'Kanha Fire Safety',
                  tagline: 'Industrial Protection',
                  profileKey: 'kanha_fire_safety',
                  themeKey: 'crimson',
                  hasLogo: false,
                  csrfCookieName: 'kanha_csrf',
                  enabledModules: {
                    crm: true,
                    masters: true,
                    engineering: true,
                    projects: true,
                    procurement: true,
                    inventory: true,
                    execution: true,
                    quality: true,
                    finance: true,
                    amc: false,
                  },
                  capabilities: {
                    hasLogo: false,
                    isProductionCommercialEnabled: true,
                  },
                }
              : {
                  companyName: 'Kanha Fire Safety',
                  tradeName: 'Kanha Fire Safety',
                  tagline: 'Industrial Protection',
                  profileKey: 'kanha_fire_safety',
                  themeKey: 'crimson',
                  hasLogo: false,
                  csrfCookieName: 'kanha_csrf',
                },
            requestId: 'req-boot',
          },
          status: 200,
          statusText: 'OK',
          headers: {},
          config,
        };
      }
      throw new Error(`Unexpected URL ${config.url}`);
    };

    apiClient.defaults.adapter = mockAdapter;

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    // Step 1: Anonymous bootstrap has no enabledModules and is keyed by 'anon'
    const anonData = await queryClient.fetchQuery(platformBootstrapQuery(null));
    expect(anonData.enabledModules).toBeUndefined();

    // Step 2: Login switches session & fetches user-scoped bootstrap immediately
    authenticated = true;
    const loggedInUser: CurrentUser = {
      id: 'user-kanha-1',
      companyId: 'company-kanha-1',
      name: 'Kanha User',
      email: 'user@kanha.example',
      mustChangePassword: false,
      permissions: ['crm.lead.read'],
    };

    await completeLoginSession(queryClient, loggedInUser);

    const userBootstrap = queryClient.getQueryData(
      platformBootstrapQuery(loggedInUser.id).queryKey,
    );
    expect(userBootstrap?.enabledModules).toMatchObject({
      crm: true,
      finance: true,
      amc: false,
    });
    expect(userBootstrap?.themeKey).toBe('crimson');
    expect(userBootstrap?.capabilities?.isProductionCommercialEnabled).toBe(true);

    // Step 3: Logout / cache clear removes stale user bootstrap
    await clearSessionCache(queryClient);
    expect(
      queryClient.getQueryData(platformBootstrapQuery(loggedInUser.id).queryKey),
    ).toBeUndefined();
  });
});
