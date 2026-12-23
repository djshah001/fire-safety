import { describe, expect, it } from 'vitest';
import { AppError, ConflictError, ForbiddenError } from '../../core/errors/appError.js';
import {
  purchaseExecutivePermissionCodes,
  siteEngineerPermissionCodes,
} from '../../core/security/permissions.js';
import {
  deliveryChallanLines,
  itemBrandOfferings,
  items,
  materialIssueRequestLines,
  procurementRequisitionLines,
  projectCommercialBaselines,
  projectMembers,
  purchaseOrderLines,
  quotationLines,
  quotationRevisions,
  siteReturnLines,
  stockBalances,
  stockLocations,
  units,
  warehouseItemThresholds,
  warehouses,
} from '../../infrastructure/database/schema/index.js';
import type { AuthenticatedPrincipal } from '../auth/auth.types.js';
import { ProcurementService } from './procurement.service.js';

const COMPANY_ID = '11111111-1111-4111-8111-111111111111';
const WAREHOUSE_ID = '22222222-2222-4222-8222-222222222222';
const MAIN_LOC_ID = '22222222-2222-4222-8222-222222222201';
const PROJECT_ID = '33333333-3333-4333-8333-333333333333';
const QUOTATION_REV_ID = '44444444-4444-4444-8444-444444444444';
const QUOTATION_ID = '44444444-4444-4444-8444-444444444400';
const ITEM_ID = '55555555-5555-4555-8555-555555555555';
const UNIT_ID = '66666666-6666-4666-8666-666666666666';
const BRAND_A = '77777777-7777-4777-8777-777777777701';

function makePurchasePrincipal(): AuthenticatedPrincipal {
  return {
    sessionId: 'sess-buyer',
    userId: 'buyer-1',
    companyId: COMPANY_ID,
    name: 'Buyer One',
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

type TableEntry = unknown[] | { queue: unknown[][] };

function createPlanMockDb(tableRows: Map<object, TableEntry>) {
  function makeChain(table: object) {
    const promise = Promise.resolve().then(() => {
      const entry = tableRows.get(table);
      return Array.isArray(entry)
        ? entry
        : entry && entry.queue.length > 0
          ? (entry.queue.shift() ?? [])
          : [];
    });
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
      from: (table: object) => makeChain(table),
    }),
    transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(db),
  };
  return db;
}

describe('ProcurementService.getFulfillmentPlan', () => {
  it('computes exact brand-matched Free Available, Project Shortage, Store Replenishment, and Total PO Qty', async () => {
    const tableRows = new Map<object, TableEntry>([
      [
        quotationRevisions,
        [
          {
            revision: {
              id: QUOTATION_REV_ID,
              companyId: COMPANY_ID,
              quotationId: QUOTATION_ID,
              revisionNumber: 1,
              status: 'accepted',
            },
            quotation: {
              id: QUOTATION_ID,
              quotationNumber: 'QTN-2026-00010',
            },
          },
        ],
      ],
      [
        projectCommercialBaselines,
        [
          {
            projectId: PROJECT_ID,
            projectNumber: 'PRJ-2026-00005',
            projectTitle: 'Warehouse Sprinkler Retrofit',
          },
        ],
      ],
      [warehouses, [{ id: WAREHOUSE_ID, name: 'Central Store' }]],
      [stockLocations, [{ id: MAIN_LOC_ID }]],
      [
        quotationLines,
        [
          {
            quotationLine: {
              id: 'ql-1',
              quantity: '50.0000',
              offeringId: BRAND_A,
              itemCodeSnapshot: 'SPR-15MM',
              itemNameSnapshot: 'Pendent Sprinkler 68C',
              unitSymbolSnapshot: 'Nos',
            },
            boqLine: {
              id: 'boq-line-1',
              itemId: ITEM_ID,
              unitId: UNIT_ID,
            },
            brandName: 'Tyco',
          },
        ],
      ],
      // Brand A in MAIN: OnHand = 30, Reserved = 10 -> Free Available = 20
      [
        stockBalances,
        [
          {
            onHand: '30.0000',
            reserved: '10.0000',
          },
        ],
      ],
      // Threshold for Brand A: Min = 15, Max = 60
      [
        warehouseItemThresholds,
        [
          {
            minStock: '15.0000',
            maxStock: '60.0000',
          },
        ],
      ],
      // Already requested via MIR = 10 (5 verified at site, 5 in transit)
      [
        materialIssueRequestLines,
        [
          {
            requestedQty: '10.0000',
            dispatchedQty: '10.0000',
            verifiedAtSiteQty: '5.0000',
            verifiedAtSite: '5.0000',
            shortClosedQty: '0.0000',
            requested: '10.0000',
            dispatched: '10.0000',
            verified: '5.0000',
          },
        ],
      ],
      [deliveryChallanLines, [{ qty: '5.0000', verified: '5.0000', verifiedReceivedQty: '5.0000' }]],
      // Incoming open PO queries:
      // 1) Project PO lines -> ordered qty = 5, allocatedReceived = 0 -> alreadyOrdered = 5
      // 2) Store replenishment PO lines -> storeReplenishmentQty = 20, storeReceivedQty = 5 -> incoming = 15
      [
        purchaseOrderLines,
        {
          queue: [
            [
              {
                qty: '5.0000',
                allocatedReceived: '0.0000',
                destinationType: 'warehouse',
                poStatus: 'issued',
              },
            ],
            [
              {
                qty: '20.0000',
                received: '5.0000',
              },
            ],
          ],
        },
      ],
      [items, [{ code: 'SPR-15MM', name: 'Pendent Sprinkler 68C' }]],
      [itemBrandOfferings, [{ brandName: 'Tyco' }]],
      [units, [{ symbol: 'Nos' }]],
    ]);

    const db = createPlanMockDb(tableRows);
    const service = new ProcurementService(db as never);
    const plan = await service.getFulfillmentPlan(makePurchasePrincipal(), QUOTATION_REV_ID, WAREHOUSE_ID);

    expect(plan.quotationNumber).toBe('QTN-2026-00010');
    expect(plan.projectNumber).toBe('PRJ-2026-00005');
    expect(plan.warehouseName).toBe('Central Store');
    expect(plan.lines).toHaveLength(1);

    const line = plan.lines[0]!;
    expect(line.quotedQty).toBe('50.0000');
    expect(line.alreadyRequestedFromStoreQty).toBe('10.0000');
    expect(line.alreadyDispatchedQty).toBe('10.0000');
    expect(line.alreadyVerifiedAtSiteQty).toBe('5.0000');
    expect(line.alreadyOrderedForProjectQty).toBe('5.0000');
    expect(line.remainingProjectNeed).toBe('35.0000');
    expect(line.freeAvailable).toBe('20.0000');
    expect(line.suggestedStoreIssueQty).toBe('20.0000');
    expect(line.projectShortageQty).toBe('15.0000');
    expect(line.projectedStoreAfterIssue).toBe('15.0000');
    expect(line.incomingStoreOpenPoQty).toBe('15.0000');
    expect(line.suggestedStoreReplenishmentQty).toBe('45.0000');
    expect(line.suggestedTotalPoQty).toBe('60.0000');
  });

  it('prevents duplicate MIRs when awaiting_stock exists, tracks open requisitions & site returns, and enforces project access', async () => {
    const baseEntries = (): Array<[object, TableEntry]> => [
      [
        quotationRevisions,
        [
          {
            revision: {
              id: QUOTATION_REV_ID,
              companyId: COMPANY_ID,
              quotationId: QUOTATION_ID,
              revisionNumber: 1,
              status: 'accepted',
            },
            quotation: {
              id: QUOTATION_ID,
              quotationNumber: 'QTN-2026-00011',
            },
          },
        ],
      ],
      [
        projectCommercialBaselines,
        [
          {
            projectId: PROJECT_ID,
            projectNumber: 'PRJ-2026-00006',
            projectTitle: 'Plant Hydrant Expansion',
          },
        ],
      ],
      [warehouses, [{ id: WAREHOUSE_ID, name: 'Central Store', code: 'WH-CENTRAL' }]],
      [stockLocations, [{ id: MAIN_LOC_ID }]],
      [
        quotationLines,
        [
          {
            quotationLine: {
              id: 'ql-1',
              quantity: '20.0000',
              offeringId: BRAND_A,
              itemCodeSnapshot: 'PIPE-65',
              itemNameSnapshot: 'GI Pipe 65mm',
              unitSymbolSnapshot: 'm',
            },
            boqLine: { id: 'boq-line-1', itemId: ITEM_ID, unitId: UNIT_ID },
            brandName: 'Asian',
          },
        ],
      ],
      // Free available stock in warehouse = 8
      [stockBalances, [{ onHand: '8.0000', reserved: '0.0000' }]],
      [warehouseItemThresholds, []],
      // Unconverted open requisition already allocates 5 for project shortage
      [
        procurementRequisitionLines,
        [
          {
            reqLineId: 'req-line-1',
            quotationLineId: 'ql-1',
            projectAllocationQty: '5.0000',
            linkedPoId: null,
            linkedPoStatus: null,
          },
        ],
      ],
      // Active awaiting_stock MIR already requests 12 (0 reserved/dispatched), 8 delivered & 2 returned (net 6)
      [
        materialIssueRequestLines,
        [
          {
            requestedQty: '12.0000',
            reservedQty: '0.0000',
            dispatchedQty: '0.0000',
            directFulfilledQty: '0.0000',
            mirStatus: 'awaiting_stock',
          },
        ],
      ],
      [
        deliveryChallanLines,
        [
          {
            dcStatus: 'verified',
            dispatchedQty: '8.0000',
            qty: '8.0000',
            damagedOrShortQty: '0.0000',
          },
        ],
      ],
      [siteReturnLines, [{ itemId: ITEM_ID, brandOfferingId: BRAND_A, quantity: '2.0000' }]],
      [purchaseOrderLines, { queue: [[], []] }],
    ];

    // 1. Unassigned site engineer gets ForbiddenError on unassigned project
    const siteEngPrincipal: AuthenticatedPrincipal = {
      sessionId: 'sess-se',
      userId: 'site-eng-1',
      companyId: COMPANY_ID,
      name: 'Site Eng',
      email: 'se@example.com',
      mustChangePassword: false,
      grants: siteEngineerPermissionCodes.map((permissionCode) => ({
        permissionCode,
        scopeKind: 'company',
        scopeId: null,
        source: 'role',
      })),
    };
    const forbiddenDb = createPlanMockDb(new Map([...baseEntries(), [projectMembers, []]]));
    await expect(
      new ProcurementService(forbiddenDb as never).getFulfillmentPlan(
        siteEngPrincipal,
        QUOTATION_REV_ID,
        WAREHOUSE_ID,
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);

    // 2. Assigned site engineer / purchase buyer sees reconciled caps:
    // Quoted=20, GrossDelv=8, Returned=2 -> NetDelv=6, OpenReq=5 -> remainingNeed = 20 - 6 - 5 = 9
    // MIR hold = NetDelv(6) + awaitingStock(12) = 18 -> mirRequestableQty = 20 - 18 = 2
    // suggestedStoreIssueQty = min(min(9, 2), free=8) = 2; projectShortageQty = 9 - 2 = 7
    const okDb = createPlanMockDb(new Map([...baseEntries(), [projectMembers, [{ userId: 'site-eng-1' }]]]));
    const plan = await new ProcurementService(okDb as never).getFulfillmentPlan(
      makePurchasePrincipal(),
      QUOTATION_REV_ID,
      WAREHOUSE_ID,
    );
    const line = plan.lines[0]!;
    expect(line.alreadyVerifiedAtSiteQty).toBe('6.0000');
    expect(line.returnedToStoreQty).toBe('2.0000');
    expect(line.alreadyInRequisitionsQty).toBe('5.0000');
    expect(line.awaitingStockMirQty).toBe('12.0000');
    expect(line.mirRequestableQty).toBe('2.0000');
    expect(line.remainingProjectNeed).toBe('9.0000');
    expect(line.suggestedStoreIssueQty).toBe('2.0000');
    expect(line.projectShortageQty).toBe('7.0000');
  });

  it('rejects direct_to_site replenishment and over-requisitioning beyond remaining BOQ shortage', async () => {
    const db = createPlanMockDb(
      new Map<object, TableEntry>([
        [quotationRevisions, [{ id: QUOTATION_REV_ID, status: 'accepted', companyId: COMPANY_ID }]],
        [projectCommercialBaselines, [{ projectId: PROJECT_ID, projectStatus: 'started' }]],
        [
          quotationLines,
          [
            {
              itemId: ITEM_ID,
              line: {
                id: '55555555-5555-4555-8555-555555555501',
                quantity: '10.0000',
                offeringId: BRAND_A,
                itemCodeSnapshot: 'PIPE-65',
                itemNameSnapshot: 'GI Pipe 65mm',
                unitSymbolSnapshot: 'm',
              },
              boqLine: { id: 'boq-1', itemId: ITEM_ID, unitId: UNIT_ID },
              brandName: 'Asian',
              offeringModel: null,
              offeringSku: null,
            },
          ],
        ],
        [siteReturnLines, []],
        [procurementRequisitionLines, []],
        [materialIssueRequestLines, []],
        [deliveryChallanLines, []],
        [purchaseOrderLines, [{ qty: '6.0000', allocatedReceived: '0.0000', shortClosed: '0.0000', destinationType: 'warehouse', poStatus: 'issued' }]],
      ]),
    );
    const service = new ProcurementService(db as never);
    const buyer = makePurchasePrincipal();
    const qLineId = '55555555-5555-4555-8555-555555555501';

    await expect(
      service.createRequisitionFromFulfillmentPlan(
        buyer,
        {
          quotationRevisionId: QUOTATION_REV_ID,
          projectId: PROJECT_ID,
          lines: [
            {
              quotationLineId: qLineId,
              projectAllocationQty: '2.0000',
              storeReplenishmentQty: '5.0000',
              destinationType: 'direct_to_site',
            },
          ],
        },
        'req-invalid-replen',
      ),
    ).rejects.toBeInstanceOf(AppError);

    // Remaining shortage is 10 - 6 = 4, so requesting 5 fails with ConflictError
    await expect(
      service.createRequisitionFromFulfillmentPlan(
        buyer,
        {
          quotationRevisionId: QUOTATION_REV_ID,
          projectId: PROJECT_ID,
          lines: [
            {
              quotationLineId: qLineId,
              projectAllocationQty: '5.0000',
              storeReplenishmentQty: '0.0000',
              destinationType: 'warehouse',
            },
          ],
        },
        'req-over-shortage',
      ),
    ).rejects.toBeInstanceOf(ConflictError);
  });
});
