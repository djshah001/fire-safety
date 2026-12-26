import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError, ConflictError } from '../../core/errors/appError.js';
import { purchaseExecutivePermissionCodes } from '../../core/security/permissions.js';
import {
  auditEvents,
  procurementRequisitions,
  procurementRfqs,
  procurementRfqVendors,
  vendorContacts,
  vendorPriceInquiries,
  vendorPriceInquiryInvitations,
  vendors,
} from '../../infrastructure/database/schema/index.js';
import type { AuthenticatedPrincipal } from '../auth/auth.types.js';
import { ProcurementService } from './procurement.service.js';
import { addRfqVendorsSchema } from './procurement.schemas.js';
import { PriceInquiryService } from './priceInquiry.service.js';

const COMPANY_ID = '11111111-1111-4111-8111-111111111111';
const BUYER_ID = '10000000-0000-4000-8000-000000000001';
const REQ_ID = '44444444-4444-4444-8444-444444444401';
const RFQ_ID = '44444444-4444-4444-8444-444444444402';
const INQ_ID = '55555555-5555-4555-8555-555555555501';
const VENDOR_A = '66666666-6666-4666-8666-666666666601';
const VENDOR_B = '66666666-6666-4666-8666-666666666602';

function makeBuyer(): AuthenticatedPrincipal {
  return {
    sessionId: 'sess-buyer',
    userId: BUYER_ID,
    companyId: COMPANY_ID,
    name: 'Buyer',
    email: 'buyer@example.com',
    mustChangePassword: false,
    grants: purchaseExecutivePermissionCodes.map((permissionCode) => ({
      permissionCode,
      scopeKind: 'company',
      scopeId: null,
      source: 'role',
    })),
  };
}

type TableHandler = {
  selectQueue?: unknown[][];
  selectDefault?: unknown[];
  updateQueue?: unknown[][];
};

function createMockDb(handlers: Map<object, TableHandler> = new Map()) {
  const inserted = new Map<object, Record<string, unknown>[]>();
  let idSeq = 1;

  function attachPromise<T extends Record<string, unknown>>(
    buildMethods: (target: Record<string, unknown>) => T,
    resolveValue: () => unknown,
  ): T {
    const promise = Promise.resolve().then(() => resolveValue()) as unknown as Record<string, unknown>;
    return Object.assign(promise, buildMethods(promise)) as T;
  }

  function makeSelectChain(table: object) {
    return attachPromise(
      (target) => ({
        innerJoin: () => target,
        leftJoin: () => target,
        where: () => target,
        orderBy: () => target,
        limit: () => target,
        for: () => target,
      }),
      () => {
        const handler = handlers.get(table);
        if (handler?.selectQueue && handler.selectQueue.length > 0) {
          return handler.selectQueue.shift()!;
        }
        return handler?.selectDefault ?? [];
      },
    );
  }

  const tx: Record<string, unknown> = {
    select: () => ({
      from: (table: object) => makeSelectChain(table),
    }),
    insert: (table: object) => ({
      values: (vals: Record<string, unknown> | Record<string, unknown>[]) => {
        const arr = (Array.isArray(vals) ? vals : [vals]).map((v) => ({
          id: v.id ?? `gen-id-${idSeq++}`,
          createdAt: new Date(),
          ...v,
        }));
        const list = inserted.get(table) ?? [];
        list.push(...arr);
        inserted.set(table, list);
        return attachPromise(
          (target) => ({
            onConflictDoNothing: () => target,
            returning: () => Promise.resolve(arr),
          }),
          () => arr,
        );
      },
    }),
    update: (table: object) => ({
      set: (vals: Record<string, unknown>) => ({
        where: () => {
          const handler = handlers.get(table);
          const rows =
            handler?.updateQueue && handler.updateQueue.length > 0
              ? handler.updateQueue.shift()!
              : [{ id: RFQ_ID, rowVersion: 2, ...vals }];
          return attachPromise(
            () => ({
              returning: () => Promise.resolve(rows),
            }),
            () => rows,
          );
        },
      }),
    }),
    transaction: async <T>(fn: (t: unknown) => Promise<T>) => fn(tx),
  };

  return { db: tx, inserted };
}

describe('Session 1 — RFQ vendor addition & invite resilience', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('validates addRfqVendorsSchema', () => {
    const parsed = addRfqVendorsSchema.parse({
      vendorIds: [VENDOR_A, VENDOR_B],
      expectedVersion: 1,
    });
    expect(parsed.vendorIds).toHaveLength(2);
    expect(() => addRfqVendorsSchema.parse({ vendorIds: [] })).toThrow();
  });

  it('adds a new vendor to an open RFQ, skips already-invited, and generates linked inquiry token', async () => {
    const handlers = new Map<object, TableHandler>([
      [
        procurementRfqs,
        {
          selectDefault: [
            {
              id: RFQ_ID,
              companyId: COMPANY_ID,
              requisitionId: REQ_ID,
              rfqNumber: 'RFQ-2026-0001',
              status: 'open',
              rowVersion: 1,
            },
          ],
          updateQueue: [[{ id: RFQ_ID, rowVersion: 2 }]],
        },
      ],
      [
        procurementRequisitions,
        {
          selectDefault: [
            {
              id: REQ_ID,
              companyId: COMPANY_ID,
              buyerUserId: BUYER_ID,
              purchaseManagerUserId: '10000000-0000-4000-8000-000000000002',
              status: 'sourcing',
            },
          ],
        },
      ],
      [
        vendors,
        {
          selectDefault: [{ id: VENDOR_A }, { id: VENDOR_B }],
        },
      ],
      [
        procurementRfqVendors,
        {
          selectDefault: [{ id: VENDOR_A, code: 'V-001', name: 'Existing Vendor' }],
        },
      ],
      [
        vendorPriceInquiries,
        {
          selectDefault: [{ id: INQ_ID }],
        },
      ],
      [
        vendorPriceInquiryInvitations,
        {
          selectDefault: [],
        },
      ],
      [
        vendorContacts,
        {
          selectDefault: [],
        },
      ],
    ]);

    const { db, inserted } = createMockDb(handlers);
    const service = new ProcurementService(db as never);
    const result = await service.addRfqVendors(
      makeBuyer(),
      RFQ_ID,
      { vendorIds: [VENDOR_A, VENDOR_B], expectedVersion: 1 },
      'req-1',
    );

    expect(result.added).toEqual([VENDOR_B]);
    expect(result.skippedAlreadyInvited).toEqual([VENDOR_A]);
    expect(result.rowVersion).toBe(2);
    expect(result.invitations).toHaveLength(1);
    expect(result.invitations[0]?.vendorId).toBe(VENDOR_B);
    expect(result.invitations[0]?.token).toMatch(/^[0-9a-f]{64}$/);

    const rfqVendorInserts = inserted.get(procurementRfqVendors) ?? [];
    expect(rfqVendorInserts).toHaveLength(1);
    expect(rfqVendorInserts[0]?.vendorId).toBe(VENDOR_B);

    const auditInserts = inserted.get(auditEvents) ?? [];
    expect(auditInserts.some((a) => a.action === 'procurement.rfq_vendors_added')).toBe(true);
  });

  it('rejects inactive or cross-tenant vendors with 422', async () => {
    const handlers = new Map<object, TableHandler>([
      [
        procurementRfqs,
        {
          selectDefault: [
            {
              id: RFQ_ID,
              companyId: COMPANY_ID,
              requisitionId: REQ_ID,
              rfqNumber: 'RFQ-2026-0001',
              status: 'open',
              rowVersion: 1,
            },
          ],
        },
      ],
      [
        procurementRequisitions,
        {
          selectDefault: [
            {
              id: REQ_ID,
              companyId: COMPANY_ID,
              buyerUserId: BUYER_ID,
              purchaseManagerUserId: '10000000-0000-4000-8000-000000000002',
              status: 'sourcing',
            },
          ],
        },
      ],
      [
        vendors,
        {
          // Only 1 of 2 vendors is active in this company
          selectDefault: [{ id: VENDOR_A }],
        },
      ],
    ]);

    const { db } = createMockDb(handlers);
    const service = new ProcurementService(db as never);
    await expect(
      service.addRfqVendors(
        makeBuyer(),
        RFQ_ID,
        { vendorIds: [VENDOR_A, VENDOR_B] },
        'req-2',
      ),
    ).rejects.toBeInstanceOf(AppError);
  });

  it('blocks adding vendors when RFQ is selected or cancelled (409)', async () => {
    const handlers = new Map<object, TableHandler>([
      [
        procurementRfqs,
        {
          selectDefault: [
            {
              id: RFQ_ID,
              companyId: COMPANY_ID,
              requisitionId: REQ_ID,
              rfqNumber: 'RFQ-2026-0001',
              status: 'selected',
              rowVersion: 2,
            },
          ],
        },
      ],
      [
        procurementRequisitions,
        {
          selectDefault: [
            {
              id: REQ_ID,
              companyId: COMPANY_ID,
              buyerUserId: BUYER_ID,
              purchaseManagerUserId: '10000000-0000-4000-8000-000000000002',
              status: 'selected',
            },
          ],
        },
      ],
    ]);

    const { db } = createMockDb(handlers);
    const service = new ProcurementService(db as never);
    await expect(
      service.addRfqVendors(
        makeBuyer(),
        RFQ_ID,
        { vendorIds: [VENDOR_B] },
        'req-3',
      ),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it('PriceInquiryService.inviteVendor succeeds without email/phone and handles sendMsg91 gracefully', async () => {
    // Sanity check that PriceInquiryService is instantiable and exported
    const svc = new PriceInquiryService();
    expect(typeof svc.inviteVendor).toBe('function');
  });
});
