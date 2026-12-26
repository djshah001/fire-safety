import { describe, expect, it, vi } from 'vitest';
import { AppError, NotFoundError } from '../../core/errors/appError.js';
import {
  purchaseExecutivePermissionCodes,
  purchaseManagerPermissionCodes,
} from '../../core/security/permissions.js';
import {
  boqLines,
  companies,
  documentCounters,
  itemCategories,
  items,
  materialIssueRequestLines,
  procurementRequisitionLines,
  procurementRequisitions,
  procurementRfqLines,
  procurementRfqs,
  procurementSelectionDecisions,
  projectCommercialBaselines,
  projectMembers,
  projects,
  purchaseOrderLines,
  purchaseOrderRevisions,
  purchaseOrders,
  quotationLines,
  quotationRevisions,
  quotations,
  stockBalances,
  stockLocations,
  units,
  users,
  vendorOffers,
  vendorOfferLines,
  vendors,
  warehouseItemThresholds,
  warehouses,
} from '../../infrastructure/database/schema/index.js';
import type { AuthenticatedPrincipal } from '../auth/auth.types.js';
import { createRequisitionSchema } from './procurement.schemas.js';
import { ProcurementService, procurementService } from './procurement.service.js';
import { PurchaseOrderService } from './purchaseOrder.service.js';

const COMPANY_ID = '11111111-1111-4111-8111-111111111111';
const PROJECT_ID = '22222222-2222-4222-8222-222222222222';
const OPP_ID = '22222222-2222-4222-8222-222222222223';
const QUOT_ID = '33333333-3333-4333-8333-333333333301';
const QUOT_REV_ID = '33333333-3333-4333-8333-333333333302';
const QUOT_LINE_ID = '33333333-3333-4333-8333-333333333303';
const BOQ_LINE_ID = '33333333-3333-4333-8333-333333333304';
const BOQ_REV_ID = '33333333-3333-4333-8333-333333333305';
const ITEM_ID = '44444444-4444-4444-8444-444444444401';
const UNIT_ID = '44444444-4444-4444-8444-444444444402';
const CENTRAL_WH_ID = '55555555-5555-4555-8555-555555555501';
const SITE_WH_ID = '55555555-5555-4555-8555-555555555502';
const MAIN_LOC_ID = '55555555-5555-4555-8555-555555555503';
const BUYER_ID = '66666666-6666-4666-8666-666666666601';
const MANAGER_ID = '66666666-6666-4666-8666-666666666602';

function makePrincipal(userId: string, permissionCodes: string[]): AuthenticatedPrincipal {
  return {
    sessionId: `sess-${userId}`,
    userId,
    companyId: COMPANY_ID,
    name: `User ${userId}`,
    email: `${userId}@example.com`,
    mustChangePassword: false,
    grants: permissionCodes.map((permissionCode) => ({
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
        from(t: object) {
          return makeSelectChain(t);
        },
        innerJoin() {
          return target;
        },
        leftJoin() {
          return target;
        },
        where() {
          return target;
        },
        orderBy() {
          return target;
        },
        limit() {
          return target;
        },
      }),
      () => {
        const handler = handlers.get(table);
        if (handler?.selectQueue && handler.selectQueue.length > 0) {
          return handler.selectQueue.shift() ?? [];
        }
        return handler?.selectDefault ?? [];
      },
    );
  }

  function makeInsertChain(table: object) {
    let pendingRows: Record<string, unknown>[] = [];
    return attachPromise(
      (target) => ({
        values(vals: Record<string, unknown> | Record<string, unknown>[]) {
          const arr = Array.isArray(vals) ? vals : [vals];
          pendingRows = arr.map((r) => ({
            id: r.id ?? `00000000-0000-4000-9000-${String(idSeq++).padStart(12, '0')}`,
            allocated: 1,
            createdAt: new Date(),
            updatedAt: new Date(),
            ...r,
          }));
          const existing = inserted.get(table) ?? [];
          existing.push(...pendingRows);
          inserted.set(table, existing);
          return target;
        },
        onConflictDoUpdate() {
          return target;
        },
        onConflictDoNothing() {
          return target;
        },
        returning() {
          return target;
        },
      }),
      () => pendingRows,
    );
  }

  const dbObj = {
    select: () => makeSelectChain({}),
    insert: (table: object) => makeInsertChain(table),
    transaction: async <T>(fn: (tx: unknown) => Promise<T>) => fn(dbObj),
  };

  return { db: dbObj as never, inserted };
}

describe('Session 1 — Requisition Direct-to-Site & Central Store Stock Decoupling', () => {
  it('rejects deliveryDestinationType = central_warehouse without a valid deliveryWarehouseId (422)', () => {
    expect(() =>
      createRequisitionSchema.parse({
        projectId: PROJECT_ID,
        quotationRevisionId: QUOT_REV_ID,
        deliveryDestinationType: 'central_warehouse',
        title: 'Main Pump Set',
        purchaseManagerUserId: MANAGER_ID,
        requiredBy: '2026-12-30',
        deliveryLocation: 'Central Warehouse - Ahmedabad',
        lines: [{ quotationLineId: QUOT_LINE_ID, quantity: '2' }],
      }),
    ).toThrow(/Choose an active Central Warehouse/);
  });

  it('persists deliveryDestinationType = direct_to_site and rejects fractional quantity on whole-unit items', async () => {
    const buyer = makePrincipal(BUYER_ID, purchaseExecutivePermissionCodes);
    const managerUser = { id: MANAGER_ID, name: 'PM', email: 'pm@example.com' };
    const handlers = new Map<object, TableHandler>([
      [users, { selectDefault: [managerUser] }],
      [projects, { selectDefault: [{ projectId: PROJECT_ID, projectNumber: 'PRJ-1', projectTitle: 'Alpha Towers', opportunityId: OPP_ID, siteName: 'Alpha Site', siteAddressLine1: 'SG Highway', siteCity: 'Ahmedabad', status: 'started' }] }],
      [warehouses, { selectDefault: [{ id: SITE_WH_ID }] }],
      [quotationRevisions, { selectDefault: [{ id: QUOT_REV_ID, boqRevisionId: BOQ_REV_ID, quotationId: QUOT_ID, quotationNumber: 'QT-1', revisionNumber: 1, title: 'Quote 1', status: 'accepted' }] }],
      [projectMembers, { selectDefault: [{ userId: MANAGER_ID }] }],
      [
        quotationLines,
        {
          selectDefault: [
            {
              quotationLine: {
                id: QUOT_LINE_ID,
                boqLineId: BOQ_LINE_ID,
                itemCodeSnapshot: 'ABC-06',
                itemNameSnapshot: 'ABC Fire Extinguisher 6 kg',
                specificationSnapshot: 'ISI Marked ABC',
                unitSymbolSnapshot: 'Nos',
                quantity: '10.0000',
                offeringId: null,
                brandNameSnapshot: 'SAFEPRO',
                manufacturerModelSnapshot: null,
                manufacturerSkuSnapshot: null,
              },
              boqLine: { itemId: ITEM_ID, unitId: UNIT_ID },
              brandName: 'SAFEPRO',
              offeringModel: null,
              offeringSku: null,
              allowFractional: false,
            },
          ],
        },
      ],
      [documentCounters, { selectDefault: [] }],
      [companies, { selectDefault: [{ documentCodePrefix: 'KFS' }] }],
    ]);

    const { db, inserted } = createMockDb(handlers);
    const svc = new ProcurementService(db);

    await expect(
      svc.create(
        buyer,
        {
          projectId: PROJECT_ID,
          requestCategory: 'boq_scope',
          quotationRevisionId: QUOT_REV_ID,
          deliveryDestinationType: 'direct_to_site',
          title: 'Direct Delivery Req',
          purchaseManagerUserId: MANAGER_ID,
          requiredBy: '2026-12-30',
          deliveryLocation: 'Alpha Site, Ahmedabad',
          lines: [{ quotationLineId: QUOT_LINE_ID, quantity: '2.5000' }],
        },
        'req-frac',
      ),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof AppError && err.statusCode === 422 && err.message.includes('Whole-unit quantity'),
    );

    const created = await svc.create(
      buyer,
      {
        projectId: PROJECT_ID,
        requestCategory: 'boq_scope',
        quotationRevisionId: QUOT_REV_ID,
        deliveryDestinationType: 'direct_to_site',
        title: 'Direct Delivery Req',
        purchaseManagerUserId: MANAGER_ID,
        requiredBy: '2026-12-30',
        deliveryLocation: 'Alpha Site, Ahmedabad',
        lines: [{ quotationLineId: QUOT_LINE_ID, quantity: '4.0000' }],
      },
      'req-ok',
    );

    expect(created.deliveryDestinationType).toBe('direct_to_site');
    const reqLines = inserted.get(procurementRequisitionLines) ?? [];
    expect(reqLines[0]).toMatchObject({
      destinationType: 'direct_to_site',
      quantity: '4.0000',
    });
  });

  it('rejects cross-tenant or missing deliveryWarehouseId with 404 NotFoundError', async () => {
    const buyer = makePrincipal(BUYER_ID, purchaseExecutivePermissionCodes);
    const handlers = new Map<object, TableHandler>([
      [users, { selectDefault: [{ id: MANAGER_ID, name: 'PM', email: 'pm@example.com' }] }],
      [projects, { selectDefault: [{ projectId: PROJECT_ID, projectNumber: 'PRJ-1', projectTitle: 'Alpha', opportunityId: OPP_ID }] }],
      [warehouses, { selectDefault: [] }],
    ]);

    const { db } = createMockDb(handlers);
    const svc = new ProcurementService(db);

    await expect(
      svc.create(
        buyer,
        {
          projectId: PROJECT_ID,
          requestCategory: 'boq_scope',
          quotationRevisionId: QUOT_REV_ID,
          deliveryDestinationType: 'central_warehouse',
          deliveryWarehouseId: '99999999-9999-4999-8999-999999999999',
          title: 'Cross-Tenant Warehouse Test',
          purchaseManagerUserId: MANAGER_ID,
          requiredBy: '2026-12-30',
          deliveryLocation: 'Central Warehouse',
          lines: [{ quotationLineId: QUOT_LINE_ID, quantity: '2' }],
        },
        'req-wh',
      ),
    ).rejects.toSatisfy((err: unknown) => err instanceof NotFoundError && err.statusCode === 404);
  });

  it('getRequisitionOptions checks Central Warehouse stock (never empty Project Site Store)', async () => {
    const buyer = makePrincipal(BUYER_ID, purchaseExecutivePermissionCodes);
    const handlers = new Map<object, TableHandler>([
      [
        projects,
        {
          selectDefault: [
            {
              projectId: PROJECT_ID,
              projectNumber: 'PRJ-1',
              projectTitle: 'Alpha Towers',
              opportunityId: OPP_ID,
              siteName: 'Alpha Site',
              siteAddressLine1: 'SG Highway',
              siteCity: 'Ahmedabad',
              quotationRevisionId: QUOT_REV_ID,
              quotationId: QUOT_ID,
              quotationNumber: 'QT-1',
              revisionNumber: 1,
              quotationTitle: 'Quote 1',
              acceptedAt: new Date(),
              grandTotal: '1000.00',
              currency: 'INR',
            },
          ],
        },
      ],
      [users, { selectDefault: [{ id: MANAGER_ID, name: 'PM', email: 'pm@example.com' }] }],
      [
        warehouses,
        {
          selectDefault: [
            { id: CENTRAL_WH_ID, code: 'WH-CENT', name: 'Central Warehouse', warehouseType: 'central_warehouse' },
            { id: SITE_WH_ID, code: 'WH-SITE', name: 'Alpha Site Store', warehouseType: 'project_site_store' },
          ],
        },
      ],
      [projectMembers, { selectDefault: [{ userId: MANAGER_ID }] }],
      [items, { selectDefault: [] }],
      [
        quotationLines,
        {
          selectDefault: [
            {
              quotationLine: {
                id: QUOT_LINE_ID,
                boqLineId: BOQ_LINE_ID,
                parentLineId: null,
                lineVisibility: 'customer',
                bundlePricingMode: 'rollup_children',
                lineNumber: 1,
                sectionSnapshot: 'FIRE FIGHTING',
                itemCodeSnapshot: 'ABC-06',
                itemNameSnapshot: 'ABC Fire Extinguisher 6 kg',
                specificationSnapshot: 'Stored pressure',
                unitSymbolSnapshot: 'Nos',
                quantity: '10.0000',
                offeringId: null,
                brandNameSnapshot: 'SAFEPRO',
                manufacturerModelSnapshot: null,
                manufacturerSkuSnapshot: null,
              },
              boqLine: { itemId: ITEM_ID, unitId: UNIT_ID },
              brandName: 'SAFEPRO',
              offeringModel: null,
              offeringSku: null,
              itemType: 'standard',
              categoryCode: 'EXT',
              categoryName: 'Extinguishers',
              allowFractional: false,
            },
          ],
        },
      ],
      [stockLocations, { selectDefault: [{ id: MAIN_LOC_ID, warehouseId: CENTRAL_WH_ID }] }],
      [materialIssueRequestLines, { selectDefault: [] }],
      [purchaseOrderLines, { selectDefault: [] }],
      [procurementRequisitionLines, { selectDefault: [] }],
      [
        stockBalances,
        {
          selectQueue: [
            [{ itemId: ITEM_ID, brandOfferingId: null, onHand: '9.0000', reserved: '2.0000' }],
            [], // empty site balance
          ],
        },
      ],
      [warehouseItemThresholds, { selectDefault: [] }],
    ]);

    const { db } = createMockDb(handlers);
    const svc = new ProcurementService(db);

    const options = await svc.getRequisitionOptions(buyer, {
      projectId: PROJECT_ID,
      warehouseId: SITE_WH_ID, // even if client passes site store id, Central Store stock is decoupled
    });

    expect(options.selectedWarehouseId).toBe(CENTRAL_WH_ID);
    expect(options.lines[0]?.storeFreeAvailableQty).toBe('7.0000');
    expect(options.lines[0]?.centralStoreStock).toEqual({
      onHand: '9.0000',
      reserved: '2.0000',
      freeQty: '7.0000',
    });
    expect(options.lines[0]?.allowFractional).toBe(false);
    expect(options.lines[0]?.itemType).toBe('standard');
  });

  it('propagates requisition deliveryDestinationType = direct_to_site into downstream PurchaseOrderService.createFromRequisition', async () => {
    const pm = makePrincipal(MANAGER_ID, purchaseManagerPermissionCodes);
    const REQ_ID = '77777777-7777-4777-8777-777777777701';
    const REQ_LINE_ID = '77777777-7777-4777-8777-777777777702';
    const RFQ_ID = '77777777-7777-4777-8777-777777777703';
    const RFQ_LINE_ID = '77777777-7777-4777-8777-777777777704';
    const OFFER_ID = '77777777-7777-4777-8777-777777777705';
    const OFFER_LINE_ID = '77777777-7777-4777-8777-777777777706';
    const VENDOR_ID = '77777777-7777-4777-8777-777777777707';

    const handlers = new Map<object, TableHandler>([
      [
        procurementRequisitions,
        {
          selectDefault: [
            {
              id: REQ_ID,
              companyId: COMPANY_ID,
              projectId: PROJECT_ID,
              projectNumber: 'PRJ-1',
              projectTitle: 'Alpha Towers',
              status: 'selected',
              title: 'Direct Site PO Req',
              buyerUserId: BUYER_ID,
              purchaseManagerUserId: MANAGER_ID,
              requiredBy: '2026-12-30',
              deliveryLocation: 'Alpha Site, Ahmedabad',
              deliveryDestinationType: 'direct_to_site',
              deliveryWarehouseId: null,
            },
          ],
        },
      ],
      [
        procurementRequisitionLines,
        {
          selectDefault: [
            {
              line: {
                id: REQ_LINE_ID,
                lineNumber: 1,
                itemId: ITEM_ID,
                quotationLineId: QUOT_LINE_ID,
                variationLineId: null,
                srrId: null,
                brandOfferingId: null,
                quantity: '5.0000',
                projectAllocationQty: '5.0000',
                storeReplenishmentQty: '0.0000',
                destinationType: 'direct_to_site',
                deliveryDestinationType: 'direct_to_site',
              },
              categoryId: null,
              categoryName: null,
            },
          ],
        },
      ],
      [vendors, { selectDefault: [] }],
      [procurementRfqs, { selectDefault: [{ id: RFQ_ID, rfqNumber: 'RFQ-1', status: 'selected' }] }],
      [
        procurementRfqLines,
        {
          selectDefault: [
            {
              id: RFQ_LINE_ID,
              rfqId: RFQ_ID,
              requisitionLineId: REQ_LINE_ID,
              itemId: ITEM_ID,
              itemCodeSnapshot: 'ABC-06',
              itemNameSnapshot: 'ABC Fire Extinguisher 6 kg',
              specificationSnapshot: 'Stored pressure',
              unitId: UNIT_ID,
              unitSymbolSnapshot: 'Nos',
              quantity: '5.0000',
            },
          ],
        },
      ],
      [
        vendorOffers,
        {
          selectDefault: [
            {
              id: OFFER_ID,
              vendorId: VENDOR_ID,
              vendorName: 'FlameTech',
              vendorCode: 'V-01',
              currency: 'INR',
              paymentTerms: '30 days',
            },
          ],
        },
      ],
      [
        vendorOfferLines,
        {
          selectDefault: [
            {
              id: OFFER_LINE_ID,
              vendorOfferId: OFFER_ID,
              rfqLineId: RFQ_LINE_ID,
              unitRate: '900.00',
              brandOffered: 'FlameTech',
              specificationOffered: 'Stored pressure',
            },
          ],
        },
      ],
      [procurementSelectionDecisions, { selectDefault: [{ id: 'sel-1', selectedOfferId: OFFER_ID }] }],
      [projects, { selectDefault: [{ status: 'started' }] }],
      [documentCounters, { selectDefault: [] }],
      [companies, { selectDefault: [{ documentCodePrefix: 'KFS' }] }],
    ]);

    const { db, inserted } = createMockDb(
      new Map<object, TableHandler>([
        [projects, { selectDefault: [{ status: 'started' }] }],
        [documentCounters, { selectDefault: [] }],
        [companies, { selectDefault: [{ documentCodePrefix: 'KFS' }] }],
      ]),
    );
    const getSpy = vi.spyOn(procurementService, 'get').mockResolvedValueOnce({
      requisition: {
        id: REQ_ID,
        requisitionNumber: 'KFS-REQ-2026-000001',
        companyId: COMPANY_ID,
        projectId: PROJECT_ID,
        projectNumber: 'PRJ-1',
        projectTitle: 'Alpha Towers',
        status: 'selected',
        title: 'Direct Site PO Req',
        buyerUserId: BUYER_ID,
        purchaseManagerUserId: MANAGER_ID,
        requiredBy: '2026-12-30',
        deliveryLocation: 'Alpha Site, Ahmedabad',
        deliveryDestinationType: 'direct_to_site',
        deliveryWarehouseId: null,
      },
      lines: [
        {
          id: REQ_LINE_ID,
          lineNumber: 1,
          itemId: ITEM_ID,
          quotationLineId: QUOT_LINE_ID,
          variationLineId: null,
          srrId: null,
          brandOfferingId: null,
          quantity: '5.0000',
          projectAllocationQty: '5.0000',
          storeReplenishmentQty: '0.0000',
          destinationType: 'direct_to_site',
          deliveryDestinationType: 'direct_to_site',
        },
      ],
      rfq: { id: RFQ_ID, rfqNumber: 'RFQ-1', status: 'selected' },
      rfqLines: [
        {
          id: RFQ_LINE_ID,
          rfqId: RFQ_ID,
          requisitionLineId: REQ_LINE_ID,
          itemId: ITEM_ID,
          itemCodeSnapshot: 'ABC-06',
          itemNameSnapshot: 'ABC Fire Extinguisher 6 kg',
          specificationSnapshot: 'Stored pressure',
          unitId: UNIT_ID,
          unitSymbolSnapshot: 'Nos',
          quantity: '5.0000',
        },
      ],
      offers: [
        {
          id: OFFER_ID,
          vendorId: VENDOR_ID,
          vendorName: 'FlameTech',
          vendorCode: 'V-01',
          currency: 'INR',
          paymentTerms: '30 days',
          lines: [
            {
              id: OFFER_LINE_ID,
              vendorOfferId: OFFER_ID,
              rfqLineId: RFQ_LINE_ID,
              unitRate: '900.00',
              brandOffered: 'FlameTech',
              specificationOffered: 'Stored pressure',
            },
          ],
        },
      ],
      selection: { id: 'sel-1', selectedOfferId: OFFER_ID },
    } as never);

    const poSvc = new PurchaseOrderService(db);
    await poSvc.createFromRequisition(pm, { requisitionId: REQ_ID }, 'req-po');
    getSpy.mockRestore();

    const poLineRows = inserted.get(purchaseOrderLines) ?? [];
    expect(poLineRows).toHaveLength(1);
    expect(poLineRows[0]).toMatchObject({
      destinationType: 'direct_to_site',
      quantity: '5.0000',
    });
  });
});
