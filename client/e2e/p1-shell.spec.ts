import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { makeE2eBootstrapPayload } from './helpers/bootstrap';

const adminUser = {
  id: '00000000-0000-4000-8000-000000000201',
  companyId: '00000000-0000-4000-8000-000000000202',
  name: 'P1 Test Administrator',
  email: 'p1-admin@example.test',
  mustChangePassword: false,
  permissions: ['system.access.all', 'identity.users.read', 'identity.users.manage', 'identity.roles.manage'],
};

async function mockP1Shell(page: Page, context: BrowserContext) {
  let signedIn = false;
  await context.addCookies([
    { name: 'fs_csrf', value: 'p1-csrf-token', url: 'http://localhost:4173' },
  ]);

  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (path.endsWith('/platform/bootstrap')) {
      await route.fulfill({ json: { data: makeE2eBootstrapPayload(signedIn), requestId: 'p1-boot' } });
    } else if (path.endsWith('/auth/login')) {
      signedIn = true;
      await context.addCookies([
        { name: 'fs_session', value: 'p1-session', url: 'http://localhost:4173', httpOnly: true, sameSite: 'Strict' },
      ]);
      await route.fulfill({ json: { data: { user: adminUser }, requestId: 'p1-login' } });
    } else if (path.endsWith('/auth/me')) {
      if (!signedIn) {
        await route.fulfill({ status: 401, json: { error: { code: 'UNAUTHENTICATED', message: 'Not signed in' } } });
      } else {
        await route.fulfill({ json: { data: { user: adminUser }, requestId: 'p1-me' } });
      }
    } else if (path.endsWith('/admin/users')) {
      await route.fulfill({
        json: {
          data: {
            items: [{
              id: '00000000-0000-4000-8000-000000000203',
              employeeCode: 'P1-SALES',
              name: 'P1 Sales Fixture',
              email: 'p1-sales@example.test',
              status: 'active',
              mustChangePassword: false,
              rowVersion: 1,
              lastLoginAt: null,
              roles: [],
            }],
            total: 1,
            page: 1,
            pageSize: 25,
          },
          requestId: 'p1-users',
        },
      });
    } else if (path.endsWith('/admin/roles')) {
      await route.fulfill({ json: { data: { items: [] }, requestId: 'p1-roles' } });
    } else if (path.endsWith('/dashboard/summary')) {
      await route.fulfill({
        json: {
          data: {
            core: {
              openLeadsCount: 0,
              pendingRemindersCount: 0,
              activeDesignJobsCount: 0,
              activeProjectsCount: 0,
              pendingApprovalsCount: 0,
              escalatedApprovalsCount: 0,
            },
            approvalsCountsByModule: { engineering: 0, procurement: 0, execution: 0, finance: 0, amc: 0 },
            store: null,
            executionQuality: null,
            finance: null,
            amc: null,
          },
          requestId: 'p1-summary',
        },
      });
    } else if (path.endsWith('/notifications') || path.endsWith('/notifications/unread-count')) {
      await route.fulfill({ json: { data: { items: [], unreadCount: 0 }, requestId: 'p1-notif' } });
    } else {
      await route.fulfill({ json: { data: {}, requestId: 'p1-noop' } });
    }
  });
}

test.describe('P1 responsive shell', () => {
  test('renders the completed login screen on desktop in light mode', async ({ browser }, testInfo) => {
    const context = await browser.newContext({
      colorScheme: 'light',
      viewport: { width: 1440, height: 900 },
    });
    const page = await context.newPage();
    await mockP1Shell(page, context);
    await page.goto('/login');
    await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
    await expect(page.locator('html')).not.toHaveClass(/dark/);
    await expect(page.getByLabel('Email')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Forgot password?' })).toHaveAttribute('href', '/forgot-password');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath('login-desktop-light.png'), fullPage: true });
    await context.close();
  });

  test('renders the completed login screen on mobile in dark mode', async ({ browser }, testInfo) => {
    const context = await browser.newContext({
      colorScheme: 'dark',
      viewport: { width: 390, height: 844 },
    });
    const page = await context.newPage();
    await mockP1Shell(page, context);
    await page.goto('/login');
    await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
    await expect(page.locator('html')).toHaveClass(/dark/);
    await expect(page.getByText('Employee sign in')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath('login-mobile-dark.png'), fullPage: true });
    await context.close();
  });

  test('signs in and exposes employee controls only to the administrator', async ({ page, context }) => {
    await mockP1Shell(page, context);
    await page.goto('/login');
    await page.getByLabel('Email').fill('p1-admin@example.test');
    await page.getByLabel('Password').fill('Adm2nP!');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('heading', { name: 'Welcome back, P1 Test Administrator' })).toBeVisible();
    const browserStorageKeys = await page.evaluate(() => [
      ...Object.keys(window.localStorage),
      ...Object.keys(window.sessionStorage),
    ]);
    expect(browserStorageKeys.filter((key) => /token|session|auth/i.test(key))).toEqual([]);
    const cookies = await page.context().cookies();
    expect(cookies.find((cookie) => cookie.name === 'fs_session')).toMatchObject({
      httpOnly: true,
      sameSite: 'Strict',
    });
    await page.getByRole('button', { name: 'Administration' }).click();
    await page.getByRole('link', { name: 'Employees' }).click();
    await expect(page.getByRole('heading', { name: 'Employees' })).toBeVisible();
    await expect(page.getByText('P1 Sales Fixture')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add employee' })).toBeVisible();
    await page.getByRole('button', { name: 'Reset' }).click();
    await expect(page.getByRole('heading', { name: 'Reset temporary password' })).toBeVisible();
    await page.getByRole('button', { name: 'Close' }).click();
  });

  test('opens the authenticated navigation without horizontal overflow on mobile', async ({ browser }) => {
    const context = await browser.newContext({
      colorScheme: 'dark',
      viewport: { width: 390, height: 844 },
    });
    const page = await context.newPage();
    await mockP1Shell(page, context);
    await page.goto('/login');
    await page.getByLabel('Email').fill('p1-admin@example.test');
    await page.getByLabel('Password').fill('Adm2nP!');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('heading', { name: 'Welcome back, P1 Test Administrator' })).toBeVisible();
    await page.getByRole('button', { name: 'Toggle Sidebar' }).click();
    await page.getByRole('button', { name: 'Administration' }).click();
    await expect(page.getByRole('link', { name: 'Employees' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await context.close();
  });
});
