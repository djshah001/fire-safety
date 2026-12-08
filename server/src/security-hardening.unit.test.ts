import type { NextFunction, Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import { apiCsrfGuard, isCsrfExemptApiPath } from './app.js';
import { AppError, ForbiddenError } from './core/errors/appError.js';
import { originGuard } from './core/http/originGuard.js';
import {
  auditEvents,
  projectMembers,
  purchaseOrders,
  roles,
  rolePermissions,
  stockBalances,
  supplierReturns,
  userRoleAssignments,
  users,
  warehouses,
} from './infrastructure/database/schema/index.js';
import type { AuthenticatedPrincipal } from './modules/auth/auth.types.js';
import { createDataExchangeRepository } from './modules/data-exchange/dataExchange.repository.js';
import { employeesDataExchangeModule } from './modules/data-exchange/registry/employees.module.js';
import { openingStockDataExchangeModule } from './modules/data-exchange/registry/openingStock.module.js';
import { onboardingTokenParamsSchema, vendorCreateSchema } from './modules/masters/masters.schemas.js';
import { MastersService } from './modules/masters/masters.service.js';
import { priceInquiryTokenParamsSchema } from './modules/procurement/priceInquiry.schemas.js';
import { PurchaseOrderService } from './modules/procurement/purchaseOrder.service.js';

const COMPANY_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '22222222-2222-4222-8222-222222222222';
const OTHER_USER_ID = '33333333-3333-4333-8333-333333333333';
const PROJECT_A = '44444444-4444-4444-8444-444444444441';
const WH_A = '55555555-5555-4555-8555-555555555551';
const WH_B = '55555555-5555-4555-8555-555555555552';

function createMockQueryBuilder(
  resolveRows: () => unknown[],
  extras: Record<string, unknown> = {},
): Record<string, unknown> {
  const chain: Record<string, unknown> = {
    from: () => chain,
    leftJoin: () => chain,
    innerJoin: () => chain,
    where: () => chain,
    orderBy: () => chain,
    limit: () => chain,
    returning: async () => resolveRows(),
    ...extras,
    // oxlint-disable-next-line unicorn/no-thenable
    then: (resolve: (v: unknown) => void) => resolve(resolveRows()),
  };
  return chain;
}

function makePrincipal(
  permissions: string[],
  userId = USER_ID,
): AuthenticatedPrincipal {
  return {
    sessionId: 'sess-sec-unit',
    userId,
    companyId: COMPANY_ID,
    name: 'Test Employee',
    email: 'employee@example.test',
    mustChangePassword: false,
    grants: permissions.map((permissionCode) => ({
      permissionCode,
      scopeKind: 'company',
      scopeId: null,
      source: 'role',
    })),
  };
}

function invokeMiddleware(
  mw: (req: Request, res: Response, next: NextFunction) => void,
  opts: {
    method: string;
    path: string;
    headers?: Record<string, string>;
    cookies?: Record<string, string>;
  },
) {
  const normalizedHeaders: Record<string, string> = {};
  for (const [k, v] of Object.entries(opts.headers ?? {})) {
    normalizedHeaders[k.toLowerCase()] = v;
  }
  const req = {
    method: opts.method,
    path: opts.path,
    cookies: opts.cookies ?? {},
    get: (name: string) => normalizedHeaders[name.toLowerCase()],
  } as unknown as Request;
  const res = {} as Response;
  const next = vi.fn();
  mw(req, res, next);
  return { next };
}

describe('Security hardening unit tests (non-admin & fail-closed)', () => {
  it('blocks Sec-Fetch-Site: cross-site unsafe requests even without Origin, and enforces fail-closed CSRF without Origin', () => {
    const crossSite = invokeMiddleware(originGuard, {
      method: 'POST',
      path: '/api/v1/admin/users',
      headers: { 'Sec-Fetch-Site': 'cross-site' },
    });
    expect(crossSite.next).toHaveBeenCalledOnce();
    expect(crossSite.next.mock.calls[0]![0]).toBeInstanceOf(ForbiddenError);

    // Same-site GET passes originGuard
    const safeGet = invokeMiddleware(originGuard, {
      method: 'GET',
      path: '/api/v1/auth/me',
      headers: { 'Sec-Fetch-Site': 'cross-site' },
    });
    expect(safeGet.next).toHaveBeenCalledWith();

    // apiCsrfGuard blocks unsafe mutation with no Origin and no CSRF tokens
    const missingCsrf = invokeMiddleware(apiCsrfGuard, {
      method: 'POST',
      path: '/admin/users',
      headers: {},
      cookies: {},
    });
    expect(missingCsrf.next).toHaveBeenCalledOnce();
    expect(missingCsrf.next.mock.calls[0]![0]).toBeInstanceOf(ForbiddenError);

    // Explicit allow-list exemptions work for public & webhook routes only
    expect(isCsrfExemptApiPath('POST', '/auth/login')).toBe(true);
    expect(isCsrfExemptApiPath('POST', '/auth/password-reset/request')).toBe(true);
    expect(isCsrfExemptApiPath('POST', '/auth/password-reset/confirm')).toBe(true);
    expect(isCsrfExemptApiPath('POST', '/webhooks/messaging/msg91')).toBe(true);
    expect(isCsrfExemptApiPath('POST', `/webhooks/messaging/msg91/${'a'.repeat(32)}`)).toBe(true);
    expect(isCsrfExemptApiPath('POST', `/vendor-onboarding/${'a'.repeat(48)}/submit`)).toBe(true);
    expect(isCsrfExemptApiPath('POST', `/vendor-price/${'a'.repeat(64)}/submit`)).toBe(true);
    expect(isCsrfExemptApiPath('POST', '/masters/vendors/check-duplicates')).toBe(false);
    expect(isCsrfExemptApiPath('POST', '/auth/logout')).toBe(false);
  });

  it('rejects low-entropy public vendor onboarding and price inquiry tokens', () => {
    expect(onboardingTokenParamsSchema.safeParse({ token: 'short12345' }).success).toBe(false);
    expect(onboardingTokenParamsSchema.safeParse({ token: 'z'.repeat(48) }).success).toBe(false);
    expect(onboardingTokenParamsSchema.safeParse({ token: 'a'.repeat(48) }).success).toBe(true);

    expect(priceInquiryTokenParamsSchema.safeParse({ token: '1234567890' }).success).toBe(false);
    expect(priceInquiryTokenParamsSchema.safeParse({ token: 'not-hex'.repeat(6) }).success).toBe(false);
    expect(priceInquiryTokenParamsSchema.safeParse({ token: 'f'.repeat(64) }).success).toBe(true);
  });

  it('forces public vendor onboarding bank details to pending_verification and isDefault=false', async () => {
    const insertedBanks: Array<Record<string, unknown>> = [];
    const invitation = {
      id: 'inv-1',
      companyId: COMPANY_ID,
      token: 'a'.repeat(48),
      status: 'pending',
      expiresAt: new Date(Date.now() + 3600_000),
      invitedByUserId: USER_ID,
      vendorId: null,
    };

    const makeBuilder = (rows: unknown[]) => createMockQueryBuilder(() => rows);

    let vendorInserted = false;
    const mockTx = {
      select: () => ({
        from: (table: { [k: symbol]: unknown }) => {
          const name = String(table[Symbol.for('drizzle:Name')] ?? '');
          if (name === 'vendor_onboarding_invitations') return makeBuilder([invitation]);
          if (name === 'vendors') return makeBuilder([]);
          return makeBuilder([]);
        },
      }),
      insert: (table: { [k: symbol]: unknown }) => {
        const name = String(table[Symbol.for('drizzle:Name')] ?? '');
        return {
          values: (vals: Record<string, unknown>) => {
            if (name === 'vendor_bank_accounts') {
              insertedBanks.push(vals);
            }
            if (name === 'vendors') {
              vendorInserted = true;
              return {
                returning: async () => [{ id: 'vendor-new-1', ...vals, createdByUserId: USER_ID }],
              };
            }
            if (name === 'document_counters') {
              return {
                onConflictDoUpdate: () => ({
                  returning: async () => [{ allocated: 1 }],
                }),
              };
            }
            return createMockQueryBuilder(() => [{ id: 'row-1', ...vals }]);
          },
        };
      },
      update: () => ({
        set: (vals: Record<string, unknown>) => ({
          where: () => ({
            returning: async () => [{ ...invitation, ...vals }],
          }),
        }),
      }),
    };

    const mockDb = {
      transaction: async <T>(cb: (tx: unknown) => Promise<T>): Promise<T> => cb(mockTx),
    };

    const service = new MastersService(mockDb as never);
    const result = await service.submitPublicOnboarding(
      'a'.repeat(48),
      vendorCreateSchema.parse({
        displayName: 'Acme Fire Co',
        vendorType: 'material_supplier',
        supplierCategories: ['Sprinklers'],
        primaryContact: {
          name: 'Ravi Patel',
          phone: '9876543210',
          isPrimary: true,
        },
        additionalContacts: [],
        addressLine1: 'Plot 12 GIDC',
        city: 'Ahmedabad',
        state: 'Gujarat',
        postalCode: '380001',
        country: 'India',
        additionalAddresses: [],
        gstStatus: 'unregistered',
        bankAccounts: [
          {
            accountHolderName: 'Acme Fire Co',
            accountNumber: '123456789012',
            ifscCode: 'SBIN0001234',
            bankName: 'State Bank of India',
            isDefault: true,
          },
        ],
      }),
      'req-onboarding',
    );

    expect(vendorInserted).toBe(true);
    expect(result.vendorId).toBe('vendor-new-1');
    expect(insertedBanks).toHaveLength(1);
    expect(insertedBanks[0]).toMatchObject({
      verificationStatus: 'pending_verification',
      verifiedByUserId: null,
      verifiedAt: null,
      isDefault: false,
    });
  });

  it('blocks non-admin RTV creator from settling own RTV credit and records audited override for system_admin', async () => {
    const audits: Array<Record<string, unknown>> = [];
    const rtvRow = {
      id: 'rtv-1',
      companyId: COMPANY_ID,
      purchaseOrderId: 'po-1',
      rtvNumber: 'RTV-2026-0001',
      status: 'dispatched',
      resolutionType: 'credit_note',
      createdByUserId: USER_ID,
      rowVersion: 1,
    };
    const poRow = {
      id: 'po-1',
      companyId: COMPANY_ID,
      projectId: PROJECT_A,
      poNumber: 'PO-2026-0001',
    };

    const makeMockDb = () => ({
      transaction: async <T>(cb: (tx: unknown) => Promise<T>): Promise<T> => {
        const tx = {
          select: () => ({
            from: (table: unknown) => ({
              where: () =>
                createMockQueryBuilder(
                  () => {
                    if (table === supplierReturns) return [rtvRow];
                    if (table === purchaseOrders) return [poRow];
                    return [];
                  },
                  {
                    limit: async () => {
                      if (table === purchaseOrders) return [poRow];
                      if (table === projectMembers) return [{ userId: USER_ID }];
                      return [];
                    },
                  },
                ),
            }),
          }),
          update: () => ({
            set: () => ({
              where: () => ({
                returning: async () => [{ ...rtvRow, status: 'credit_settled', rowVersion: 2 }],
              }),
            }),
          }),
          insert: (table: unknown) => ({
            values: (vals: Record<string, unknown>) => {
              if (table === auditEvents) audits.push(vals);
              return Promise.resolve([vals]);
            },
          }),
        };
        return cb(tx);
      },
    });

    const poService = new PurchaseOrderService(makeMockDb() as never);
    const nonAdminCreator = makePrincipal(['procurement.purchase_order.approve'], USER_ID);
    await expect(
      poService.settleSupplierReturnCredit(
        nonAdminCreator,
        'rtv-1',
        { expectedVersion: 1, creditNoteReference: 'CN-001' },
        'req-rtv-1',
      ),
    ).rejects.toBeInstanceOf(AppError);

    const adminUser = makePrincipal(['system.access.all'], USER_ID);
    const adminResult = await poService.settleSupplierReturnCredit(
      adminUser,
      'rtv-1',
      { expectedVersion: 1, creditNoteReference: 'CN-001' },
      'req-rtv-2',
    );
    expect(adminResult.status).toBe('credit_settled');
    expect(audits).toHaveLength(1);
    expect(audits[0]?.metadata).toMatchObject({ administratorOverride: true, creditNoteReference: 'CN-001' });
  });

  it('scopes opening-stock template, import validation, and export by warehouse assignments for non-admin users', async () => {
    const memberPrincipal = makePrincipal([
      'inventory.opening_stock.export',
      'inventory.opening_stock.import',
    ]);

    const warehouseFixtures = [
      { id: WH_A, companyId: COMPANY_ID, code: 'WH-A', name: 'Assigned Store', inChargeUserId: USER_ID, projectId: null, isActive: 1 },
      { id: WH_B, companyId: COMPANY_ID, code: 'WH-B', name: 'Other Store', inChargeUserId: OTHER_USER_ID, projectId: null, isActive: 1 },
    ];
    const itemFixtures = [
      { id: 'item-1', companyId: COMPANY_ID, code: 'PIPE-01', name: 'MS Pipe', status: 'active' },
    ];
    const balanceFixtures = [
      { warehouseId: WH_A, locationId: 'loc-a', itemId: 'item-1', brandOfferingId: null, quantityOnHand: '10.0000' },
      { warehouseId: WH_B, locationId: 'loc-b', itemId: 'item-1', brandOfferingId: null, quantityOnHand: '50.0000' },
    ];

    const makeExecutor = (assignedIds: string[]) => ({
      select: () => ({
        from: (table: unknown) =>
          createMockQueryBuilder(() => {
            if (table === projectMembers) return [];
            if (table === warehouses) {
              // When called inside resolveAllowedWarehouseIds, caller filters by inChargeUserId / projectIds;
              // we simulate DB filtering using assignedIds.
              return warehouseFixtures.filter((w) => assignedIds.includes(w.id));
            }
            if (table === stockBalances) {
              return balanceFixtures
                .filter((b) => assignedIds.includes(b.warehouseId))
                .map((b) => ({
                  warehouseId: b.warehouseId,
                  warehouseCode: warehouseFixtures.find((w) => w.id === b.warehouseId)!.code,
                  itemCode: 'PIPE-01',
                  brandCode: null,
                  quantityOnHand: b.quantityOnHand,
                }));
            }
            return [];
          }),
      }),
    });

    // Unassigned user (0 warehouses) sees no warehouse codes in lookups and exports 0 rows
    const noWarehouseExec = makeExecutor([]);
    const emptyLookups = await openingStockDataExchangeModule.loadLookups(
      noWarehouseExec as never,
      COMPANY_ID,
      memberPrincipal,
    );
    expect(emptyLookups.warehouses).toEqual([]);
    const emptyExport = await openingStockDataExchangeModule.exportRows(
      noWarehouseExec as never,
      memberPrincipal,
      {},
      false,
      100,
    );
    expect(emptyExport).toEqual([]);

    // User assigned ONLY to WH-A cannot import into WH-B (mocking context where DB returns WH-B if queried by code)
    let whQueryCount = 0;
    const validationExec = {
      select: () => ({
        from: (table: unknown) =>
          createMockQueryBuilder(() => {
            if (table === projectMembers) return [];
            if (table === warehouses) {
              whQueryCount += 1;
              if (whQueryCount === 1) return [warehouseFixtures[0]!];
              return warehouseFixtures;
            }
            if (table === 'items' || (table as { [k: symbol]: unknown })[Symbol.for('drizzle:Name')] === 'items') {
              return itemFixtures;
            }
            return [];
          }),
      }),
    };

    const validationResult = await openingStockDataExchangeModule.validateBatch(
      validationExec as never,
      memberPrincipal,
      [{ rowNumber: 2, rawValues: { itemCode: 'PIPE-01', warehouseCode: 'WH-B', brandCode: null, quantity: '5', notes: null } }],
      { includePricing: false },
    );
    expect(validationResult.prepared).toHaveLength(0);
    expect(validationResult.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          rowNumber: 2,
          field: 'warehouseCode',
          message: "You are not assigned to warehouse 'WH-B'.",
        }),
      ]),
    );

    // Repository export honors explicit allowedWarehouseIds=[] short-circuit
    const repo = createDataExchangeRepository(noWarehouseExec as never);
    expect(
      await repo.listOpeningStockForExport(COMPANY_ID, { allowedWarehouseIds: [] }, false, 100),
    ).toEqual([]);
  });

  it('requires explicit confirmAdminGrant=true to assign system_admin via employee import', async () => {
    const adminPrincipal = makePrincipal(['system.access.all'], USER_ID);
    const adminRoleId = '99999999-9999-4999-8999-999999999991';
    const salesRoleId = '99999999-9999-4999-8999-999999999992';

    const mockExecutor = {
      select: () => ({
        from: (table: unknown) =>
          createMockQueryBuilder(() => {
            if (table === users) {
              return [
                { id: USER_ID, employeeCode: 'EMP-1', name: 'Admin', email: 'a@example.test', emailNormalized: 'a@example.test', status: 'active', rowVersion: 1 },
              ];
            }
            if (table === roles) {
              return [
                { id: adminRoleId, code: 'system_admin', name: 'System Admin' },
                { id: salesRoleId, code: 'sales_executive', name: 'Sales' },
              ];
            }
            if (table === rolePermissions) return [{ roleId: adminRoleId }];
            if (table === userRoleAssignments) return [{ userId: USER_ID, roleId: adminRoleId }];
            return [];
          }),
      }),
    };

    const row = [
      {
        rowNumber: 2,
        rawValues: {
          employeeCode: 'EMP-NEW',
          name: 'Elevated User',
          email: 'elevated@example.test',
          roleCodes: 'system_admin',
          status: 'active',
        },
      },
    ];

    const blocked = await employeesDataExchangeModule.validateBatch(
      mockExecutor as never,
      adminPrincipal,
      row,
      { includePricing: false },
    );
    expect(blocked.prepared).toHaveLength(0);
    expect(blocked.errors[0]?.message).toContain('confirmAdminGrant=true');

    const dryRunOnly = await employeesDataExchangeModule.validateBatch(
      mockExecutor as never,
      adminPrincipal,
      Array.from({ length: 55 }, (_, i) => ({
        rowNumber: i + 2,
        rawValues: {
          employeeCode: `EMP-${i + 2}`,
          name: `User ${i + 2}`,
          email: `user${i + 2}@example.test`,
          roleCodes: i === 54 ? 'system_admin' : 'sales_executive',
          status: 'active',
        },
      })),
      { includePricing: false, isDryRun: true },
    );
    expect(dryRunOnly.errors).toEqual([]);
    expect(dryRunOnly.meta).toEqual({
      adminGrantCount: 1,
      adminGrantCodes: ['EMP-56'],
    });

    const confirmed = await employeesDataExchangeModule.validateBatch(
      mockExecutor as never,
      adminPrincipal,
      row,
      { includePricing: false, confirmAdminGrant: true },
    );
    expect(confirmed.errors).toEqual([]);
    expect(confirmed.prepared).toHaveLength(1);
  });
});
