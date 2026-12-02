import type { Request, Response } from 'express';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { hasCompanyPermission, hasExplicitCompanyGrant, hasPermission, isValidCsrfToken } from './auth.middleware.js';
import type { AuthenticatedPrincipal } from './auth.types.js';

const principal: AuthenticatedPrincipal = {
  sessionId: 'session-id',
  userId: 'user-id',
  companyId: 'company-id',
  name: 'Employee',
  email: 'employee@example.test',
  mustChangePassword: false,
  grants: [
    { permissionCode: 'identity.users.read', scopeKind: 'company', scopeId: null, source: 'role' },
    { permissionCode: 'identity.users.manage', scopeKind: 'branch', scopeId: 'branch-id', source: 'role' },
  ],
};

describe('authentication guards', () => {
  it('gives administrator company visibility without broadening ordinary role grants', () => {
    const adminPrincipal: AuthenticatedPrincipal = {
      ...principal,
      grants: [{ permissionCode: 'system.access.all', scopeKind: 'company', scopeId: null, source: 'role' }],
    };
    expect(hasExplicitCompanyGrant(adminPrincipal, 'crm.lead.read')).toBe(true);
    expect(hasPermission(adminPrincipal, 'engineering.boq.create')).toBe(true);
    expect(hasCompanyPermission(adminPrincipal, 'identity.users.manage')).toBe(true);
    expect(hasExplicitCompanyGrant(principal, 'crm.lead.read')).toBe(false);
  });
  it('requires an exact CSRF cookie and header match', () => {
    expect(isValidCsrfToken('same-token', 'same-token')).toBe(true);
    expect(isValidCsrfToken('same-token', 'different-token')).toBe(false);
    expect(isValidCsrfToken(undefined, 'same-token')).toBe(false);
  });

  it('does not treat a branch grant as a company-wide permission', () => {
    expect(hasCompanyPermission(principal, 'identity.users.read')).toBe(true);
    expect(hasCompanyPermission(principal, 'identity.users.manage')).toBe(false);
    expect(hasCompanyPermission(principal, 'finance.read')).toBe(false);
  });

  it('separates an action-bearing role from explicit company-wide record visibility', () => {
    expect(hasPermission(principal, 'identity.users.read')).toBe(true);
    expect(hasExplicitCompanyGrant(principal, 'identity.users.read')).toBe(false);
    expect(hasExplicitCompanyGrant({
      ...principal,
      grants: [{
        permissionCode: 'crm.lead.read',
        scopeKind: 'company',
        scopeId: null,
        source: 'direct',
      }],
    }, 'crm.lead.read')).toBe(true);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('wires custom cookie names and optional domain from environment configuration', async () => {
    vi.resetModules();
    vi.stubEnv('SESSION_COOKIE_NAME', 'kanha_session');
    vi.stubEnv('CSRF_COOKIE_NAME', 'kanha_csrf');
    vi.stubEnv('COOKIE_DOMAIN', 'erp.kanha.example');

    const dynamicAuth = await import('./auth.middleware.js');
    expect(dynamicAuth.sessionCookieName).toBe('kanha_session');
    expect(dynamicAuth.csrfCookieName).toBe('kanha_csrf');
    expect(dynamicAuth.cookieOptions).toMatchObject({
      domain: 'erp.kanha.example',
      sameSite: 'strict',
      path: '/',
    });

    const next = vi.fn();
    dynamicAuth.requireCsrf(
      {
        cookies: { kanha_csrf: 'kanha-token' },
        get: (header: string) => (header.toLowerCase() === 'x-csrf-token' ? 'kanha-token' : undefined),
      } as unknown as Request,
      {} as Response,
      next,
    );
    expect(next).toHaveBeenCalledWith();
  });
});
