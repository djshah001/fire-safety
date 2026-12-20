import type { RequestHandler } from 'express';
import { describe, expect, it } from 'vitest';
import { apiCsrfGuard, createApp, isCsrfExemptApiPath } from './app.js';
import { moduleGateHandlers } from './core/http/moduleGate.js';
import { requireAuthentication, requireCsrf } from './modules/auth/auth.middleware.js';
import { verifyMessagingWebhook } from './modules/platform/webhookAuth.js';

type RouterLayer = {
  name?: string;
  path?: string;
  slash?: boolean;
  handle: RequestHandler & { stack?: RouterLayer[] };
  matchers?: Array<(path: string) => { path: string; params: Record<string, string> } | false>;
  route?: {
    path: string | string[];
    methods: Record<string, boolean>;
    stack: Array<{ handle: RequestHandler }>;
  };
};

type DiscoveredRoute = {
  method: string;
  fullPath: string;
  middlewares: RequestHandler[];
};

const KNOWN_APP_MOUNT_PREFIXES = [
  '/api/v1/vendor-onboarding',
  '/api/v1/notifications',
  '/api/v1/data-exchange',
  '/api/v1/vendor-price',
  '/api/v1/engineering',
  '/api/v1/boq',
  '/api/v1/procurement',
  '/api/v1/quotations',
  '/api/v1/inventory',
  '/api/v1/execution',
  '/api/v1/projects',
  '/api/v1/masters',
  '/api/v1/quality',
  '/api/v1/finance',
  '/api/v1/health',
  '/api/v1/admin',
  '/api/v1/auth',
  '/api/v1/crm',
  '/api/v1/amc',
  '/api/v1/hr',
  '/api/v1',
];

function normalizeRoutePath(prefix: string, subPath: string): string {
  const joined = `${prefix}${subPath === '/' ? '' : subPath}`.replace(/\/+/g, '/');
  return joined || '/';
}

function sampleMatchPath(pattern: string): string {
  return pattern.replace(/:([A-Za-z0-9_]+)/g, 'sample-$1');
}

function matchesPrefix(layer: RouterLayer, candidatePath: string): boolean {
  if (layer.slash) return true;
  if (!layer.matchers || layer.matchers.length === 0) return false;
  return layer.matchers.some((matcher) => Boolean(matcher(candidatePath)));
}

function resolveMountPrefix(layer: RouterLayer, parentPrefix: string): string {
  if (layer.slash) return parentPrefix;
  if (layer.matchers && layer.matchers.length > 0) {
    for (const candidate of KNOWN_APP_MOUNT_PREFIXES) {
      for (const matcher of layer.matchers) {
        const matched = matcher(candidate);
        if (matched && matched.path === candidate) {
          return matched.path;
        }
      }
    }
  }
  throw new Error(
    `Route audit encountered an unrecognized mounted router under "${parentPrefix}" (${layer.name ?? 'unknown'}). Add it to KNOWN_APP_MOUNT_PREFIXES after reviewing auth/module/CSRF coverage.`,
  );
}

function collectRoutes(
  stack: RouterLayer[],
  currentPrefix: string,
  inheritedMiddlewares: RequestHandler[],
  results: DiscoveredRoute[],
) {
  const activeParentMiddlewares = [...inheritedMiddlewares];

  for (const layer of stack) {
    if (layer.route) {
      const routePaths = Array.isArray(layer.route.path) ? layer.route.path : [layer.route.path];
      const routeHandlers = layer.route.stack.map((s) => s.handle);
      const methods = Object.entries(layer.route.methods)
        .filter(([, enabled]) => enabled)
        .map(([method]) => method.toUpperCase());

      for (const routePath of routePaths) {
        const fullPath = normalizeRoutePath(currentPrefix, routePath);
        const applicableParentMiddlewares = activeParentMiddlewares.filter((fn) => fn !== undefined);
        const siblingMiddlewares = stack
          .slice(0, stack.indexOf(layer))
          .filter((prev) => !prev.route && prev.name !== 'router' && matchesPrefix(prev, sampleMatchPath(routePath)))
          .map((prev) => prev.handle);

        for (const method of methods) {
          results.push({
            method,
            fullPath,
            middlewares: [...applicableParentMiddlewares, ...siblingMiddlewares, ...routeHandlers],
          });
        }
      }
      continue;
    }

    if (layer.name === 'router' && Array.isArray(layer.handle?.stack)) {
      const mountPrefix = resolveMountPrefix(layer, currentPrefix);
      const precedingForMount = stack
        .slice(0, stack.indexOf(layer))
        .filter((prev) => !prev.route && prev.name !== 'router' && matchesPrefix(prev, `${mountPrefix}/probe`))
        .map((prev) => prev.handle);

      collectRoutes(
        layer.handle.stack,
        mountPrefix,
        [...activeParentMiddlewares, ...precedingForMount],
        results,
      );
    }
  }
}

const AUTH_ALLOWLIST = new Set([
  'GET /api/v1/health',
  'GET /api/v1/health/live',
  'GET /api/v1/health/ready',
  'POST /api/v1/auth/login',
  'POST /api/v1/auth/password-reset/request',
  'POST /api/v1/auth/password-reset/confirm',
  'GET /api/v1/platform/bootstrap',
  'GET /api/v1/platform/logo',
  'GET /api/v1/uploads/policy',
  'POST /api/v1/webhooks/messaging/:provider',
  'POST /api/v1/webhooks/messaging/:provider/:token',
  'GET /api/v1/vendor-onboarding/:token',
  'POST /api/v1/vendor-onboarding/:token/submit',
  'POST /api/v1/vendor-onboarding/:token/documents',
  'GET /api/v1/vendor-price/:token',
  'POST /api/v1/vendor-price/:token/submit',
]);

const MODULE_GATE_ALLOWLIST_PREFIXES = [
  '/api/v1/health',
  '/api/v1/auth/',
  '/api/v1/notifications',
  '/api/v1/admin',
  '/api/v1/data-exchange/', // gated dynamically per :module inside resolveModuleAndGate
  '/api/v1/platform/bootstrap',
  '/api/v1/platform/logo',
  '/api/v1/uploads/policy',
  '/api/v1/search',
  '/api/v1/approvals/',
  '/api/v1/dashboard/summary',
  '/api/v1/webhooks/messaging/',
];

const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

describe('Express v5 API route security audit', () => {
  it('verifies every /api/v1 route enforces auth, module gate, and CSRF unless explicitly allow-listed', () => {
    const app = createApp({ checkReadiness: async () => undefined });
    const expressV5Router = (app as unknown as { router?: { stack?: RouterLayer[] } }).router;
    expect(expressV5Router?.stack).toBeDefined();

    const routes: DiscoveredRoute[] = [];
    collectRoutes(expressV5Router!.stack!, '', [], routes);

    const apiRoutes = routes.filter((r) => r.fullPath.startsWith('/api/v1'));
    expect(apiRoutes.length).toBeGreaterThan(80);

    const failures: string[] = [];

    for (const route of apiRoutes) {
      const signature = `${route.method} ${route.fullPath}`;

      // 1. Authentication check
      const hasAuth = route.middlewares.includes(requireAuthentication);
      if (!hasAuth && !AUTH_ALLOWLIST.has(signature)) {
        failures.push(`Missing requireAuthentication on ${signature}`);
      }

      // 2. Webhook secret check
      if (route.fullPath.startsWith('/api/v1/webhooks/messaging/')) {
        if (!route.middlewares.includes(verifyMessagingWebhook)) {
          failures.push(`Missing verifyMessagingWebhook on ${signature}`);
        }
      }

      // 3. Module gate check
      const hasStaticModuleGate = route.middlewares.some((fn) => moduleGateHandlers.has(fn));
      const isAllowlistedFromStaticGate = MODULE_GATE_ALLOWLIST_PREFIXES.some((prefix) =>
        route.fullPath.startsWith(prefix),
      );
      if (!hasStaticModuleGate && !isAllowlistedFromStaticGate) {
        failures.push(`Missing requireEnabledModule(...) on feature route ${signature}`);
      }

      // 4. CSRF check for unsafe methods
      if (UNSAFE_METHODS.has(route.method)) {
        if (!route.middlewares.includes(apiCsrfGuard)) {
          failures.push(`Missing global apiCsrfGuard on unsafe route ${signature}`);
        }
        const subPath = route.fullPath.replace(/^\/api\/v1/, '');
        const isCsrfExempt = isCsrfExemptApiPath(route.method, sampleMatchPath(subPath));
        const hasRouteCsrf = route.middlewares.includes(requireCsrf);
        if (!isCsrfExempt && !hasRouteCsrf) {
          failures.push(`Missing route-level requireCsrf on unsafe route ${signature}`);
        }
        if (isCsrfExempt && !AUTH_ALLOWLIST.has(signature)) {
          failures.push(`Unexpected CSRF exemption for ${signature}`);
        }
      }
    }

    expect(failures).toEqual([]);
  });
});
