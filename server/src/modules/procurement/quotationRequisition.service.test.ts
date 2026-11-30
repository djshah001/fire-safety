import { describe, expect, it } from 'vitest';
import { AppError, ConflictError, ForbiddenError } from '../../core/errors/appError.js';
import {
  purchaseExecutivePermissionCodes,
  storekeeperPermissionCodes,
} from '../../core/security/permissions.js';
import {
  auditEvents,
  documentCounters,
  materialIssueRequestLines,
  notifications,
  procurementRequisitionLines,
  projectMembers,
  projects,
  purchaseOrderLines,
  quotationLines,
  quotationRevisions,
  stockBalances,
  stockLocations,
  users,
  warehouseItemThresholds,
  warehouses,
} from '../../infrastructure/database/schema/index.js';
import type { AuthenticatedPrincipal } from '../auth/auth.types.js';
import { ProcurementService } from './procurement.service.js';

const COMPANY_ID = '11111111-1111-4111-8111-111111111111';
const PROJECT_ID = '22222222-2222-4222-8222-222222222222';
const OPPORTUNITY_ID = '22222222-2222-4222-8222-222222222299';
const QUOTATION_ID = '33333333-3333-4333-8333-333333333300';
const ACCEPTED_REV_ID = '33333333-3333-4333-8333-333333333301';
const DRAFT_REV_ID = '33333333-3333-4333-8333-333333333302';
const BOQ_REV_ID = '33333333-3333-4333-8333-333333333303';
const BOQ_LINE_ID = '33333333-3333-4333-8333-333333333304';
const Q_LINE_1 = '44444444-4444-4444-8444-444444444401';
const ITEM_ID = '55555555-5555-4555-8555-555555555501';
const UNIT_ID = '66666666-6666-4666-8666-666666666601';
const BRAND_A = '77777777-7777-4777-8777-777777777701';
const BRAND_B = '77777777-7777-4777-8777-777777777702';
const WAREHOUSE_ID = '88888888-8888-4888-8888-888888888801';
const MAIN_LOC_ID = '88888888-8888-4888-8888-888888888802';
const BUYER_ID = '99999999-9999-4999-8999-999999999901';
const MANAGER_ID = '99999999-9999-4999-8999-999999999902';

function makePrincipal(userId: string, codes: string[]): AuthenticatedPrincipal {
  return {
    sessionId: `sess-${userId}`,
    userId,
    companyId: COMPANY_ID,
    name: `User ${userId}`,
    email: `${userId}@example.com`,
    mustChangePassword: false,
    grants: codes.map((permissionCode) => ({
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
};

function createMockDb(handlers: Map<object, TableHandler>) {
  const inserted = new Map<object, Record<string, unknown>[]>();
  let idSeq = 1;

  function makeSelectChain(table: object) {
    const promise = Promise.resolve().then(() => {
      const entry = handlers.get(table);
      return entry?.selectQueue && entry.selectQueue.length > 0
        ? (entry.selectQueue.shift() ?? [])
        : (entry?.selectDefault ?? []);
    }) as unknown as Record<string, unknown>;

    return Object.assign(promise, {
      innerJoin: () => promise,
      leftJoin: () => promise,
      where: () => promise,
      groupBy: () => promise,
      orderBy: () => promise,
      limit: () => promise,
      for: () => promise,
    });
  }

  const db: Record<string, unknown> = {
    select: () => ({
      from: (table: object) => makeSelectChain(table),
    }),
    insert: (table: object) => ({
      values: (values: Record<string, unknown> | Record<string, unknown>[]) => {
        const rows = (Array.isArray(values) ? values : [values]).map((row) => ({
          id: `00000000-0000-4000-8000-${String(idSeq++).padStart(12, '0')}`,
          ...row,
        }));
        const existing = inserted.get(table) ?? [];
        existing.push(...rows);
        inserted.set(table, existing);
        const resolvedPromise = Promise.resolve(rows);
        return Object.assign(resolvedPromise, {
          onConflictDoUpdate: () => ({
            returning: () => Promise.resolve(rows.map((r) => ({ allocated: 1, ...r }))),
          }),
          onConflictDoNothing: () => ({
            returning: () => Promise.resolve(rows),
          }),
          returning: () => Promise.resolve(rows),
        });
      },
    }),
    transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(db),
  };

  return { db, inserted };
}

describe('ProcurementService quotation-backed requisitions & live stock', () => {
  it('blocks storekeeper from viewing options or creating requisitions (403 Forbidden)', async () => {
    const { db } = createMockDb(new Map());
    const svc = new ProcurementService(db as never);
    const storekeeper = makePrincipal('store-1', storekeeperPermissionCodes);

    await expect(svc.getRequisitionOptions(storekeeper, {})).rejects.toThrow(ForbiddenError);
    await expect(
      svc.create(
        storekeeper,
        {
          projectId: PROJECT_ID,
          quotationRevisionId: ACCEPTED_REV_ID,
          title: 'Test',
          purchaseManagerUserId: MANAGER_ID,
          requiredBy: '2026-12-15',
          deliveryLocation: 'Main Site',
          lines: [{ quotationLineId: Q_LINE_1, quantity: '5.0000' }],
        },
        'req-store-block',
      ),
    ).rejects.toThrow(ForbiddenError);
  });

  it('rejects creating a requisition from an unaccepted quotation revision with 409 Conflict', async () => {
    const { db } = createMockDb(
      new Map<object, TableHandler>([
        [users, { selectDefault: [{ id: MANAGER_ID, name: 'Manager', email: 'm@example.com' }] }],
        [
          projects,
          {
            selectDefault: [
              {
                projectId: PROJECT_ID,
                projectNumber: 'PRJ-001',
                projectTitle: 'Factory Fire System',
                opportunityId: OPPORTUNITY_ID,
              },
            ],
          },
        ],
        [
          quotationRevisions,
          {
            selectDefault: [
              {
                id: DRAFT_REV_ID,
                boqRevisionId: BOQ_REV_ID,
                quotationId: QUOTATION_ID,
                quotationNumber: 'QTN-2026-00001',
                revisionNumber: 2,
                title: 'Draft Rev',
                status: 'draft',
              },
            ],
          },
        ],
      ]),
    );

    const svc = new ProcurementService(db as never);
    const buyer = makePrincipal(BUYER_ID, purchaseExecutivePermissionCodes);

    await expect(
      svc.create(
        buyer,
        {
          projectId: PROJECT_ID,
          quotationRevisionId: DRAFT_REV_ID,
          title: 'Draft Quote Req',
          purchaseManagerUserId: MANAGER_ID,
          requiredBy: '2026-12-20',
          deliveryLocation: 'Main Site',
          lines: [{ quotationLineId: Q_LINE_1, quantity: '10.0000' }],
        },
        'req-unaccepted',
      ),
    ).rejects.toThrow(ConflictError);
  });

  it('snapshots exact brandOfferingId, brandNameSnapshot, modelSkuSnapshot, and allocation splits on create', async () => {
    const { db, inserted } = createMockDb(
      new Map<object, TableHandler>([
        [users, { selectDefault: [{ id: MANAGER_ID, name: 'Manager', email: 'm@example.com' }] }],
        [
          projects,
          {
            selectDefault: [
              {
                projectId: PROJECT_ID,
                projectNumber: 'PRJ-001',
                projectTitle: 'Factory Fire System',
                opportunityId: OPPORTUNITY_ID,
              },
            ],
          },
        ],
        [
          quotationRevisions,
          {
            selectDefault: [
              {
                id: ACCEPTED_REV_ID,
                boqRevisionId: BOQ_REV_ID,
                quotationId: QUOTATION_ID,
                quotationNumber: 'QTN-2026-00001',
                revisionNumber: 1,
                title: 'Accepted Quote',
                status: 'accepted',
              },
            ],
          },
        ],
        [projectMembers, { selectDefault: [{ userId: BUYER_ID }, { userId: MANAGER_ID }] }],
        [
          quotationLines,
          {
            selectDefault: [
              {
                quotationLine: {
                  id: Q_LINE_1,
                  boqLineId: BOQ_LINE_ID,
                  offeringId: BRAND_A,
                  brandNameSnapshot: 'Tyco',
                  manufacturerModelSnapshot: 'TY-FRB',
                  manufacturerSkuSnapshot: 'SKU-TY-01',
                  itemCodeSnapshot: 'SPR-15MM',
                  itemNameSnapshot: 'Pendent Sprinkler 68C',
                  specificationSnapshot: 'Brass 68C UL Listed',
                  unitSymbolSnapshot: 'Nos',
                  quantity: '50.0000',
                },
                boqLine: { id: BOQ_LINE_ID, itemId: ITEM_ID, unitId: UNIT_ID },
                brandName: 'Tyco',
                offeringModel: 'TY-FRB',
                offeringSku: 'SKU-TY-01',
              },
            ],
          },
        ],
        [documentCounters, { selectDefault: [] }],
        [notifications, { selectDefault: [] }],
        [auditEvents, { selectDefault: [] }],
      ]),
    );

    const svc = new ProcurementService(db as never);
    const buyer = makePrincipal(BUYER_ID, purchaseExecutivePermissionCodes);

    const req = await svc.create(
      buyer,
      {
        projectId: PROJECT_ID,
        quotationRevisionId: ACCEPTED_REV_ID,
        title: 'Accepted Quotation Requisition',
        purchaseManagerUserId: MANAGER_ID,
        requiredBy: '2026-12-20',
        deliveryLocation: 'Plant 2 Site',
        lines: [
          {
            quotationLineId: Q_LINE_1,
            quantity: '65.0000',
            projectAllocationQty: '40.0000',
            storeReplenishmentQty: '25.0000',
          },
        ],
      },
      'req-accepted',
    );

    expect(req.quotationRevisionId).toBe(ACCEPTED_REV_ID);
    const insertedLines = inserted.get(procurementRequisitionLines) ?? [];
    expect(insertedLines).toHaveLength(1);
    expect(insertedLines[0]).toMatchObject({
      quotationLineId: Q_LINE_1,
      itemId: ITEM_ID,
      brandOfferingId: BRAND_A,
      brandNameSnapshot: 'Tyco',
      modelSkuSnapshot: 'TY-FRB · SKU-TY-01',
      quantity: '65.0000',
      projectAllocationQty: '40.0000',
      storeReplenishmentQty: '25.0000',
    });
  });

  it('blocks non-admin buyer self-assignment while permitting system_admin self-assignment', async () => {
    const { db } = createMockDb(
      new Map<object, TableHandler>([
        [users, { selectDefault: [{ id: BUYER_ID, name: 'Admin Buyer', email: 'admin@example.com' }] }],
        [
          projects,
          {
            selectDefault: [
              {
                projectId: PROJECT_ID,
                projectNumber: 'PRJ-001',
                projectTitle: 'Factory Fire System',
                opportunityId: OPPORTUNITY_ID,
              },
            ],
          },
        ],
        [
          quotationRevisions,
          {
            selectDefault: [
              {
                id: ACCEPTED_REV_ID,
                boqRevisionId: BOQ_REV_ID,
                quotationId: QUOTATION_ID,
                quotationNumber: 'QTN-2026-00001',
                revisionNumber: 1,
                title: 'Accepted Quote',
                status: 'accepted',
              },
            ],
          },
        ],
        [projectMembers, { selectDefault: [{ userId: BUYER_ID }] }],
        [
          quotationLines,
          {
            selectDefault: [
              {
                quotationLine: {
                  id: Q_LINE_1,
                  boqLineId: BOQ_LINE_ID,
                  offeringId: BRAND_A,
                  brandNameSnapshot: 'Tyco',
                  manufacturerModelSnapshot: 'TY-FRB',
                  manufacturerSkuSnapshot: 'SKU-TY-01',
                  itemCodeSnapshot: 'SPR-15MM',
                  itemNameSnapshot: 'Pendent Sprinkler 68C',
                  specificationSnapshot: 'Brass 68C',
                  unitSymbolSnapshot: 'Nos',
                  quantity: '50.0000',
                },
                boqLine: { id: BOQ_LINE_ID, itemId: ITEM_ID, unitId: UNIT_ID },
                brandName: 'Tyco',
                offeringModel: 'TY-FRB',
                offeringSku: 'SKU-TY-01',
              },
            ],
          },
        ],
        [documentCounters, { selectDefault: [] }],
        [notifications, { selectDefault: [] }],
        [auditEvents, { selectDefault: [] }],
      ]),
    );

    const svc = new ProcurementService(db as never);
    const nonAdminBuyer = makePrincipal(BUYER_ID, purchaseExecutivePermissionCodes);
    await expect(
      svc.create(
        nonAdminBuyer,
        {
          projectId: PROJECT_ID,
          quotationRevisionId: ACCEPTED_REV_ID,
          title: 'Non-admin self assign',
          purchaseManagerUserId: BUYER_ID,
          requiredBy: '2026-12-20',
          deliveryLocation: 'Site',
          lines: [{ quotationLineId: Q_LINE_1, quantity: '5.0000' }],
        },
        'req-non-admin-self',
      ),
    ).rejects.toThrow(AppError);

    const adminPrincipal = makePrincipal(BUYER_ID, ['system.access.all']);
    const adminReq = await svc.create(
      adminPrincipal,
      {
        projectId: PROJECT_ID,
        quotationRevisionId: ACCEPTED_REV_ID,
        title: 'Admin self assign',
        purchaseManagerUserId: BUYER_ID,
        requiredBy: '2026-12-20',
        deliveryLocation: 'Site',
        lines: [{ quotationLineId: Q_LINE_1, quantity: '5.0000' }],
      },
      'req-admin-self',
    );
    expect(adminReq.buyerUserId).toBe(BUYER_ID);
    expect(adminReq.purchaseManagerUserId).toBe(BUYER_ID);
  });

  it('computes brand-exact Store freeAvailableQty and accurate suggestedShortageQty / suggestedOrderQty', async () => {
    const { db } = createMockDb(
      new Map<object, TableHandler>([
        [
          projects,
          {
            selectDefault: [
              {
                projectId: PROJECT_ID,
                projectNumber: 'PRJ-001',
                projectTitle: 'Factory Fire System',
                opportunityId: OPPORTUNITY_ID,
                siteName: 'Plant 2',
                siteAddressLine1: 'Plot 12 GIDC',
                siteCity: 'Ahmedabad',
                quotationRevisionId: ACCEPTED_REV_ID,
                quotationId: QUOTATION_ID,
                quotationNumber: 'QTN-2026-00001',
                revisionNumber: 1,
                quotationTitle: 'Accepted Commercial Offer',
                acceptedAt: new Date('2026-11-28T10:00:00Z'),
                grandTotal: '150000.00',
                currency: 'INR',
              },
            ],
          },
        ],
        [
          users,
          { selectDefault: [{ id: MANAGER_ID, name: 'Manager', email: 'm@example.com' }] },
        ],
        [
          warehouses,
          {
            selectDefault: [
              {
                id: WAREHOUSE_ID,
                code: 'WH-MAIN',
                name: 'Central Warehouse',
                warehouseType: 'central_warehouse',
              },
            ],
          },
        ],
        [projectMembers, { selectDefault: [{ userId: BUYER_ID }, { userId: MANAGER_ID }] }],
        [
          quotationLines,
          {
            selectDefault: [
              {
                quotationLine: {
                  id: Q_LINE_1,
                  lineNumber: 1,
                  offeringId: BRAND_A,
                  brandNameSnapshot: 'Tyco',
                  manufacturerModelSnapshot: 'TY-FRB',
                  manufacturerSkuSnapshot: 'SKU-TY-01',
                  itemCodeSnapshot: 'SPR-15MM',
                  itemNameSnapshot: 'Pendent Sprinkler 68C',
                  specificationSnapshot: 'Brass 68C',
                  unitSymbolSnapshot: 'Nos',
                  quantity: '100.0000',
                },
                boqLine: { id: BOQ_LINE_ID, itemId: ITEM_ID, unitId: UNIT_ID },
                brandName: 'Tyco',
                offeringModel: 'TY-FRB',
                offeringSku: 'SKU-TY-01',
              },
            ],
          },
        ],
        [stockLocations, { selectDefault: [{ id: MAIN_LOC_ID }] }],
        // MIR requested = 20
        [
          materialIssueRequestLines,
          { selectDefault: [{ quotationLineId: Q_LINE_1, requestedQty: '20.0000' }] },
        ],
        // Active PO ordered = 10 -> remainingNeedQty = 100 - 20 - 10 = 70
        [
          purchaseOrderLines,
          {
            selectQueue: [
              [
                {
                  quotationLineId: Q_LINE_1,
                  requisitionLineId: 'req-line-old',
                  projectAllocationQty: '10.0000',
                  shortClosedQuantity: '0.0000',
                  poStatus: 'issued',
                },
              ],
              // Second query on purchaseOrderLines = incoming Store replenishment PO = 5
              [
                {
                  itemId: ITEM_ID,
                  brandOfferingId: BRAND_A,
                  qty: '10.0000',
                  received: '5.0000',
                },
                // Brand B incoming must NOT match Brand A!
                {
                  itemId: ITEM_ID,
                  brandOfferingId: BRAND_B,
                  qty: '99.0000',
                  received: '0.0000',
                },
              ],
            ],
          },
        ],
        // Pending req for req-line-old is skipped because req-line-old already has an active PO
        [
          procurementRequisitionLines,
          {
            selectDefault: [
              {
                id: 'req-line-old',
                quotationLineId: Q_LINE_1,
                projectAllocationQty: '10.0000',
              },
            ],
          },
        ],
        // Brand A: OnHand 30, Reserved 10 -> Free 20. Brand B has 50 OnHand -> MUST NOT leak!
        [
          stockBalances,
          {
            selectDefault: [
              {
                itemId: ITEM_ID,
                brandOfferingId: BRAND_A,
                onHand: '30.0000',
                reserved: '10.0000',
              },
              {
                itemId: ITEM_ID,
                brandOfferingId: BRAND_B,
                onHand: '50.0000',
                reserved: '0.0000',
              },
            ],
          },
        ],
        // MaxStock = 40 -> coveredByStore = min(70, 20) = 20 -> projectedAfterUse = (20 - 20) + 5 = 5 -> replenishment = 40 - 5 = 35
        [
          warehouseItemThresholds,
          {
            selectDefault: [
              {
                itemId: ITEM_ID,
                brandOfferingId: BRAND_A,
                minStock: '10.0000',
                maxStock: '40.0000',
              },
            ],
          },
        ],
      ]),
    );

    const svc = new ProcurementService(db as never);
    const buyer = makePrincipal(BUYER_ID, purchaseExecutivePermissionCodes);

    const options = await svc.getRequisitionOptions(buyer, {
      projectId: PROJECT_ID,
      warehouseId: WAREHOUSE_ID,
    });

    expect(options.acceptedQuotation?.quotationNumber).toBe('QTN-2026-00001');
    expect(options.lines).toHaveLength(1);
    expect(options.lines[0]).toMatchObject({
      quotationLineId: Q_LINE_1,
      brandOfferingId: BRAND_A,
      brandName: 'Tyco',
      modelSku: 'TY-FRB · SKU-TY-01',
      quotedQty: '100.0000',
      alreadyMirRequestedQty: '20.0000',
      alreadyRequisitionedOrOrderedQty: '10.0000',
      remainingNeedQty: '70.0000',
      storeOnHandQty: '30.0000',
      storeReservedQty: '10.0000',
      storeFreeAvailableQty: '20.0000',
      incomingOpenPoQty: '5.0000',
      minStock: '10.0000',
      maxStock: '40.0000',
      // 70 remaining - 20 free = 50 shortage
      suggestedShortageQty: '50.0000',
      // Max 40 - ((20 - 20) + 5 incoming) = 35 replenishment
      suggestedReplenishmentQty: '35.0000',
      suggestedOrderQty: '85.0000',
    });
  });
});
