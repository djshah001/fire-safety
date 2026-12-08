import { expect, test } from '@playwright/test';

const enabledModules = {
  crm: true,
  masters: true,
  engineering: true,
  projects: true,
  procurement: true,
  inventory: true,
  execution: true,
  quality: true,
  finance: true,
  amc: true,
};

function makeBootstrapPayload(isAuthenticated = true) {
  return {
    companyName: 'Fire Safety Test Corp',
    tradeName: 'Fire Safety',
    tagline: null,
    profileKey: 'fire_relief',
    themeKey: 'cobalt',
    hasLogo: false,
    csrfCookieName: 'fs_csrf',
    ...(isAuthenticated
      ? {
          enabledModules,
          capabilities: { hasLogo: false, isProductionCommercialEnabled: true },
        }
      : {}),
  };
}

test.describe('Security closure UI workflows', () => {
  test('gates pending vendor bank verification by permission and verifies bank account with makeDefault toggle', async ({
    page,
    context,
  }) => {
    await context.addCookies([
      {
        name: 'fs_csrf',
        value: 'playwright-csrf-token',
        url: 'http://localhost:4173',
      },
    ]);

    let verified = false;
    let isDefault = false;
    let userPermissions = ['procurement.vendor.read'];
    let lastVerifyPayload: Record<string, unknown> | null = null;

    const buildVendorDetail = () => ({
      id: '00000000-0000-4000-8000-000000000501',
      code: 'VEN-001',
      displayName: 'Acme Hydrant Co',
      tradeName: null,
      vendorType: 'material_supplier',
      supplierCategories: ['Hydrants'],
      website: null,
      companyDescription: null,
      legalName: 'Acme Hydrant Pvt Ltd',
      gstStatus: 'unregistered',
      gstin: null,
      pan: null,
      taxIdentifier: null,
      addressLine1: 'Plot 5 GIDC',
      addressLine2: null,
      city: 'Ahmedabad',
      state: 'Gujarat',
      postalCode: '380001',
      country: 'India',
      brandsSupplied: [],
      deliveryLocations: null,
      typicalLeadTimeDays: null,
      minimumOrderValue: null,
      paymentTerms: null,
      creditPeriodDays: null,
      creditLimit: null,
      preferredCurrency: 'INR',
      assignedBuyerUserId: null,
      internalNotes: null,
      approvalStatus: 'active',
      isArchived: false,
      approvedAt: null,
      status: 'active',
      rowVersion: 1,
      updatedAt: '2026-12-05T08:00:00.000Z',
      primaryContact: { id: 'c1', name: 'Ravi', jobTitle: null, phone: '9876543210', email: null },
      contacts: [],
      addresses: [],
      bankAccounts: [
        {
          id: '00000000-0000-4000-8000-000000000502',
          accountHolderName: 'Acme Hydrant Co',
          accountNumber: '123456789012',
          accountNumberMasked: '••••••••9012',
          ifscCode: 'SBIN0001234',
          bankName: 'State Bank of India',
          branch: 'GIDC Vatva',
          upiId: null,
          isDefault,
          verificationStatus: verified ? 'verified' : 'pending_verification',
        },
      ],
      documents: [],
      priceList: [],
    });

    await page.route('**/api/v1/**', async (route) => {
      const url = new URL(route.request().url());
      const path = url.pathname;
      const method = route.request().method();

      if (path.endsWith('/platform/bootstrap')) {
        await route.fulfill({ json: { data: makeBootstrapPayload(true), requestId: 'e2e-boot' } });
      } else if (path.endsWith('/auth/me')) {
        await route.fulfill({
          json: {
            data: {
              user: {
                id: '00000000-0000-4000-8000-000000000101',
                companyId: '00000000-0000-4000-8000-000000000102',
                name: 'Procurement Tester',
                email: 'proc@example.test',
                mustChangePassword: false,
                permissions: userPermissions,
              },
            },
            requestId: 'e2e-me',
          },
        });
      } else if (path.endsWith('/notifications') || path.endsWith('/notifications/unread-count')) {
        await route.fulfill({ json: { data: { items: [], unreadCount: 0 }, requestId: 'e2e-notif' } });
      } else if (path.endsWith('/masters/vendors')) {
        await route.fulfill({
          json: {
            data: { items: [buildVendorDetail()], total: 1, page: 1, pageSize: 20 },
            requestId: 'e2e-vendors',
          },
        });
      } else if (path.endsWith('/masters/vendors/00000000-0000-4000-8000-000000000501')) {
        await route.fulfill({
          json: { data: { vendor: buildVendorDetail() }, requestId: 'e2e-vendor-detail' },
        });
      } else if (
        method === 'POST' &&
        path.endsWith(
          '/masters/vendors/00000000-0000-4000-8000-000000000501/bank-accounts/00000000-0000-4000-8000-000000000502/verify',
        )
      ) {
        lastVerifyPayload = route.request().postDataJSON() as Record<string, unknown>;
        verified = true;
        isDefault = Boolean(lastVerifyPayload.makeDefault);
        await route.fulfill({
          json: {
            data: { bankAccount: buildVendorDetail().bankAccounts[0] },
            requestId: 'e2e-verify-bank',
          },
        });
      } else {
        await route.fulfill({ json: { data: {}, requestId: 'e2e-noop' } });
      }
    });

    // 1. User with read-only vendor permission cannot click Verify Bank Account
    await page.goto('/masters/vendors?selectedId=00000000-0000-4000-8000-000000000501');
    await page.getByRole('button', { name: /Bank Accounts \(1\)/ }).click();
    await expect(page.getByText('Pending Verification', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Verify Bank Account' })).toHaveCount(0);

    // 2. User with procurement.vendor.manage sees Verify Bank Account, opens Dialog, checks default, and verifies
    userPermissions = ['procurement.vendor.read', 'procurement.vendor.manage'];
    await page.reload();
    await page.getByRole('button', { name: /Bank Accounts \(1\)/ }).click();
    await expect(page.getByText('Pending Verification', { exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'Verify Bank Account' }).click();
    const dialog = page.getByRole('dialog', { name: 'Verify Bank Account' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText('123456789012')).toBeVisible();
    await expect(dialog.getByText('SBIN0001234')).toBeVisible();

    const makeDefaultCheckbox = dialog.getByRole('checkbox', {
      name: 'Set as default bank account',
    });
    await expect(makeDefaultCheckbox).not.toBeChecked();
    await makeDefaultCheckbox.check();

    await dialog.getByRole('button', { name: 'Confirm Verification' }).click();

    await expect.poll(() => lastVerifyPayload).toEqual({ makeDefault: true });
    await expect(page.getByText('Verified', { exact: true })).toBeVisible();
    await expect(page.getByText('Default Account', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Verify Bank Account' })).toHaveCount(0);
  });

  test('gates employee Excel import assigning system_admin behind explicit checkbox and sends confirmAdminGrant=true', async ({
    page,
    context,
  }) => {
    await context.addCookies([
      {
        name: 'fs_csrf',
        value: 'playwright-csrf-token',
        url: 'http://localhost:4173',
      },
    ]);

    const capturedImports: Array<{ dryRun: string | null; confirmAdminGrant: string | null }> = [];

    await page.route('**/api/v1/**', async (route) => {
      const url = new URL(route.request().url());
      const path = url.pathname;
      const method = route.request().method();

      if (path.endsWith('/platform/bootstrap')) {
        await route.fulfill({ json: { data: makeBootstrapPayload(true), requestId: 'e2e-boot' } });
      } else if (path.endsWith('/auth/me')) {
        await route.fulfill({
          json: {
            data: {
              user: {
                id: '00000000-0000-4000-8000-000000000101',
                companyId: '00000000-0000-4000-8000-000000000102',
                name: 'System Admin',
                email: 'admin@example.test',
                mustChangePassword: false,
                permissions: ['system.access.all', 'identity.users.read', 'identity.users.manage'],
              },
            },
            requestId: 'e2e-me',
          },
        });
      } else if (path.endsWith('/notifications') || path.endsWith('/notifications/unread-count')) {
        await route.fulfill({ json: { data: { items: [], unreadCount: 0 }, requestId: 'e2e-notif' } });
      } else if (path.endsWith('/admin/roles')) {
        await route.fulfill({ json: { data: { items: [] }, requestId: 'e2e-roles' } });
      } else if (path.endsWith('/admin/users')) {
        await route.fulfill({
          json: {
            data: { items: [], total: 0, page: 1, pageSize: 25 },
            requestId: 'e2e-users',
          },
        });
      } else if (method === 'POST' && path.endsWith('/data-exchange/employees/import')) {
        const dryRun = url.searchParams.get('dryRun');
        const confirmAdminGrant = url.searchParams.get('confirmAdminGrant');
        capturedImports.push({ dryRun, confirmAdminGrant });

        if (dryRun === 'true') {
          await route.fulfill({
            json: {
              data: {
                module: 'employees',
                summary: {
                  totalRows: 2,
                  validRows: 2,
                  errorRows: 0,
                  toCreate: 2,
                  toUpdate: 0,
                  adminGrantCount: 2,
                  adminGrantCodes: ['EMP-10', 'EMP-11'],
                },
                errors: [],
                preview: [
                  {
                    rowNumber: 3,
                    action: 'create',
                    key: 'EMP-10',
                    summary: 'Create EMP-10 · Priya Shah (active)',
                    data: {},
                  },
                ],
              },
              requestId: 'e2e-dry-run',
            },
          });
          return;
        }

        await route.fulfill({
          json: {
            data: {
              module: 'employees',
              summary: { totalRows: 2, created: 2, updated: 0 },
            },
            requestId: 'e2e-commit',
          },
        });
      } else {
        await route.fulfill({ json: { data: {}, requestId: 'e2e-noop' } });
      }
    });

    await page.goto('/admin/employees');
    await expect(page.getByRole('heading', { name: 'Employees', exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'Import Data' }).click();
    const dialog = page.getByRole('dialog', { name: 'Import Employees' });
    await expect(dialog).toBeVisible();

    // Select a synthetic .xlsx file
    const fileInput = dialog.locator('input[type="file"]');
    await fileInput.setInputFiles({
      name: 'employees.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: Buffer.from('PK\x03\x04mock-xlsx'),
    });

    await dialog.getByRole('button', { name: 'Validate' }).click();

    await expect(
      dialog.getByText(/This import assigns.*system_admin.*privileges to 2 employee\(s\)\./),
    ).toBeVisible();

    const confirmBtn = dialog.getByRole('button', { name: 'Confirm & Import' });
    await expect(confirmBtn).toBeDisabled();

    const adminConfirmCheckbox = dialog.getByRole('checkbox', {
      name: /I confirm granting.*system_admin.*access to these employee record\(s\)\./,
    });
    await expect(adminConfirmCheckbox).not.toBeChecked();
    await adminConfirmCheckbox.check();
    await expect(confirmBtn).toBeEnabled();

    await confirmBtn.click();
    await expect(dialog.getByText('Import completed')).toBeVisible();
    expect(capturedImports).toEqual([
      { dryRun: 'true', confirmAdminGrant: null },
      { dryRun: 'false', confirmAdminGrant: 'true' },
    ]);
  });
});
