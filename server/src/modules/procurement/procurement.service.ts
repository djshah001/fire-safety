import crypto from "crypto";
import { isAdministrator } from "../../core/security/administrator.js";
import { Decimal } from "decimal.js";
import {
  AppError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from "../../core/errors/appError.js";
import {
  db,
  type Database,
  type DatabaseExecutor,
} from "../../infrastructure/database/db.js";
import { createAuthRepository } from "../auth/auth.repository.js";
import { hasPermission } from "../auth/auth.middleware.js";
import type { AuthenticatedPrincipal } from "../auth/auth.types.js";
import { createCrmRepository } from '../crm/crm.repository.js';
import { createNotificationRepository } from '../notifications/notification.repository.js';
import { assertProjectWritable } from '../projects/projectWriteLock.js';
import { createProcurementRepository } from './procurement.repository.js';
import { isMasterCatalogItemCondition } from '../masters/catalogScope.js';
import {
  approveRequisitionSchema,
  fromConsumableMirSchema,
  fromFulfillmentPlanSchema,
  fromSrrSchema,
} from "./procurement.schemas.js";
import { and, asc, desc, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { canViewCommercialFields } from "../inventory/boqStatus.service.js";
import { acquireProjectBoqLock, boqScopeKey } from "../inventory/boqBalance.service.js";
import {
  customers,
  quotations,
  quotationRevisions,
  quotationLines,
  boqLines,
  stockLocations,
  stockBalances,
  warehouseItemThresholds,
  materialIssueRequests,
  materialIssueRequestLines,
  deliveryChallans,
  deliveryChallanLines,
  purchaseOrders,
  purchaseOrderLines,
  procurementRequisitions,
  procurementRequisitionLines,
  projectCommercialBaselines,
  projectMembers,
  projects,
  projectVariations,
  projectVariationLines,
  siteReturns,
  siteReturnLines,
  warehouses,
  items,
  itemCategories,
  units,
  itemBrandOfferings,
  brands,
  storeReplenishmentRequests,
  vendorContacts,
  vendorPriceInquiries,
  vendorPriceInquiryInvitations,
  vendorPriceInquiryResponses,
} from "../../infrastructure/database/schema/index.js";

type ListInput = {
  search?: string;
  status?: string;
  page: number;
  pageSize: number;
  sort: "requisitionNumber" | "title" | "status" | "requiredBy" | "updatedAt";
  direction: "asc" | "desc";
};
type RequisitionInput = {
  projectId: string;
  requestCategory?: "boq_scope" | "site_consumable";
  quotationRevisionId?: string | null;
  warehouseId?: string | null;
  deliveryDestinationType?: "central_warehouse" | "direct_to_site";
  deliveryWarehouseId?: string | null;
  title: string;
  purchaseManagerUserId: string;
  requiredBy: string;
  deliveryLocation: string;
  reason?: string | null;
  nonConsumableExceptionReason?: string | null;
  notes?: string;
  lines: Array<{
    quotationLineId?: string | null;
    itemId?: string | null;
    brandOfferingId?: string | null;
    unitId?: string | null;
    quantity: string;
    projectAllocationQty?: string;
    storeReplenishmentQty?: string;
    deliveryDestinationType?: "central_warehouse" | "direct_to_site" | null;
    destinationType?: "warehouse" | "direct_to_site" | null;
  }>;
};
type OfferInput = {
  vendorId: string;
  vendorReference: string;
  currency: string;
  taxBasis: string;
  freightAmount: string;
  leadTimeDays?: number;
  paymentTerms: string;
  warranty: string;
  validUntil?: string;
  lines: Array<{
    rfqLineId: string;
    unitRate: string;
    brandOffered: string;
    specificationOffered: string;
    equivalence: "equivalent" | "deviation" | "unknown";
    deviationNotes?: string;
  }>;
};

function validation(message: string) {
  return new AppError("VALIDATION_ERROR", message, 422);
}

export class ProcurementService {
  constructor(private readonly database: Database = db) {}

  private assert(
    principal: AuthenticatedPrincipal,
    permission:
      | "procurement.sourcing.read"
      | "procurement.requisition.create"
      | "procurement.rfq.manage"
      | "procurement.offer.manage"
      | "procurement.comparison.select"
      | "procurement.substitution.review",
  ) {
    if (principal.mustChangePassword)
      throw new ForbiddenError(
        "Change the temporary password before using this feature.",
      );
    if (!hasPermission(principal, permission)) throw new ForbiddenError();
  }

  async list(principal: AuthenticatedPrincipal, input: ListInput) {
    this.assert(principal, "procurement.sourcing.read");
    const result = await createProcurementRepository(this.database).list(
      principal.companyId,
      principal.userId,
      {
        ...input,
        limit: input.pageSize,
        offset: (input.page - 1) * input.pageSize,
      },
    );
    return { ...result, page: input.page, pageSize: input.pageSize };
  }

  async getRequisitionOptions(
    principal: AuthenticatedPrincipal,
    query?: { projectId?: string; warehouseId?: string },
  ) {
    this.assert(principal, "procurement.requisition.create");
    const repository = createProcurementRepository(this.database);
    const [projectRows, managers, activeWarehouses] = await Promise.all([
      repository.listStartedProjectsWithAcceptedQuotations(
        principal.companyId,
        principal.userId,
      ),
      createCrmRepository(this.database).listEligibleUsers(
        principal.companyId,
        "procurement.comparison.select",
      ),
      repository.listActiveWarehouses(principal.companyId),
    ]);

    const projectMap = new Map<
      string,
      {
        id: string;
        projectNumber: string;
        title: string;
        siteName: string | null;
        siteAddress: string | null;
        defaultDeliveryLocation: string;
        acceptedQuotation: null | {
          quotationRevisionId: string;
          quotationId: string;
          quotationNumber: string;
          revisionNumber: number;
          title: string;
          acceptedAt: Date | null;
          grandTotal: string;
          currency: string;
        };
        managers: Array<{ id: string; name: string; email: string }>;
      }
    >();

    for (const row of projectRows) {
      if (!projectMap.has(row.projectId)) {
        const siteAddress =
          [row.siteAddressLine1, row.siteCity].filter(Boolean).join(", ") || null;
        const defaultLocation =
          [row.siteName, row.siteAddressLine1, row.siteCity]
            .filter(Boolean)
            .join(", ") || row.projectTitle;
        projectMap.set(row.projectId, {
          id: row.projectId,
          projectNumber: row.projectNumber,
          title: row.projectTitle,
          siteName: row.siteName ?? null,
          siteAddress,
          defaultDeliveryLocation: defaultLocation,
          acceptedQuotation:
            row.quotationRevisionId && row.quotationId && row.quotationNumber
              ? {
                  quotationRevisionId: row.quotationRevisionId,
                  quotationId: row.quotationId,
                  quotationNumber: row.quotationNumber,
                  revisionNumber: row.revisionNumber ?? 1,
                  title: row.quotationTitle ?? "",
                  acceptedAt: row.acceptedAt ?? null,
                  grandTotal: row.grandTotal ?? "0.00",
                  currency: row.currency ?? "INR",
                }
              : null,
          managers: [],
        });
      }
    }

    await Promise.all(
      [...projectMap.values()].map(async (project) => {
        const memberIds = new Set(
          (
            await repository.listProjectMemberIds(
              principal.companyId,
              project.id,
            )
          ).map((member) => member.userId),
        );
        project.managers = managers.filter(
          (manager) =>
            memberIds.has(manager.id) &&
            (manager.id !== principal.userId || isAdministrator(principal)),
        );
      }),
    );

    const centralStoreWarehouses = activeWarehouses.filter(
      (wh) => wh.warehouseType !== "project_site_store",
    );
    const stockPoolWarehouses =
      centralStoreWarehouses.length > 0 ? centralStoreWarehouses : activeWarehouses;

    const requestedWarehouse = query?.warehouseId
      ? activeWarehouses.find((wh) => wh.id === query.warehouseId)
      : undefined;
    if (query?.warehouseId && !requestedWarehouse) {
      throw new NotFoundError("Warehouse not found.");
    }
    const selectedWarehouse =
      requestedWarehouse && requestedWarehouse.warehouseType !== "project_site_store"
        ? requestedWarehouse
        : (stockPoolWarehouses[0] ?? null);
    const selectedWarehouseId = selectedWarehouse?.id ?? null;
    const stockCheckWarehouseIds =
      requestedWarehouse && requestedWarehouse.warehouseType !== "project_site_store"
        ? [requestedWarehouse.id]
        : stockPoolWarehouses.map((wh) => wh.id);

    const activeCatalogItems = await this.database
      .select({
        id: items.id,
        code: items.code,
        name: items.name,
        itemType: items.itemType,
        specification: items.specification,
        unitId: items.unitId,
        unitSymbol: units.symbol,
        allowFractional: units.allowFractional,
      })
      .from(items)
      .innerJoin(units, eq(units.id, items.unitId))
      .where(and(eq(items.companyId, principal.companyId), isMasterCatalogItemCondition(), eq(items.status, "active")))
      .orderBy(asc(items.name));

    if (!query?.projectId) {
      return {
        projects: [...projectMap.values()],
        warehouses: activeWarehouses,
        selectedWarehouseId,
        selectedProjectId: null,
        acceptedQuotation: null,
        activeCatalogItems,
        lines: [],
      };
    }

    const selectedProject = projectMap.get(query.projectId);
    if (!selectedProject) {
      throw new NotFoundError(
        "The started project is outside your assigned scope.",
      );
    }
    if (!selectedProject.acceptedQuotation) {
      return {
        projects: [...projectMap.values()],
        warehouses: activeWarehouses,
        selectedWarehouseId,
        selectedProjectId: selectedProject.id,
        acceptedQuotation: null,
        activeCatalogItems,
        lines: [],
      };
    }

    const quotationRevisionId = selectedProject.acceptedQuotation.quotationRevisionId;
    const rawLines = await this.database
      .select({
        quotationLine: quotationLines,
        boqLine: boqLines,
        brandName: brands.name,
        offeringModel: itemBrandOfferings.manufacturerModel,
        offeringSku: itemBrandOfferings.manufacturerSku,
        itemType: items.itemType,
        categoryCode: itemCategories.code,
        categoryName: itemCategories.name,
        allowFractional: units.allowFractional,
      })
      .from(quotationLines)
      .innerJoin(boqLines, eq(boqLines.id, quotationLines.boqLineId))
      .innerJoin(items, eq(items.id, boqLines.itemId))
      .innerJoin(units, eq(units.id, boqLines.unitId))
      .leftJoin(itemCategories, eq(itemCategories.id, items.categoryId))
      .leftJoin(
        itemBrandOfferings,
        eq(itemBrandOfferings.id, quotationLines.offeringId),
      )
      .leftJoin(brands, eq(brands.id, itemBrandOfferings.brandId))
      .where(
        and(
          eq(quotationLines.companyId, principal.companyId),
          eq(quotationLines.quotationRevisionId, quotationRevisionId),
        ),
      )
      .orderBy(asc(quotationLines.sortOrder), asc(quotationLines.id));

    if (rawLines.length === 0) {
      return {
        projects: [...projectMap.values()],
        warehouses: activeWarehouses,
        selectedWarehouseId,
        selectedProjectId: selectedProject.id,
        acceptedQuotation: selectedProject.acceptedQuotation,
        lines: [],
      };
    }

    const quotationLineIds = rawLines.map((row) => row.quotationLine.id);
    const itemIds = Array.from(
      new Set(rawLines.map((row) => row.boqLine.itemId)),
    );

    const mainLocations =
      stockCheckWarehouseIds.length > 0
        ? await this.database
            .select({ id: stockLocations.id, warehouseId: stockLocations.warehouseId })
            .from(stockLocations)
            .where(
              and(
                eq(stockLocations.companyId, principal.companyId),
                inArray(stockLocations.warehouseId, stockCheckWarehouseIds),
                eq(stockLocations.locationType, "main"),
              ),
            )
        : [];
    const mainLocationIds = mainLocations.map((l) => l.id);

    const projectSiteStore = activeWarehouses.find(
      (wh) => wh.warehouseType === "project_site_store",
    );
    const siteLocations = projectSiteStore
      ? await this.database
          .select({ id: stockLocations.id })
          .from(stockLocations)
          .innerJoin(warehouses, eq(warehouses.id, stockLocations.warehouseId))
          .where(
            and(
              eq(stockLocations.companyId, principal.companyId),
              eq(warehouses.projectId, selectedProject.id),
              eq(warehouses.warehouseType, "project_site_store"),
              eq(stockLocations.locationType, "site"),
            ),
          )
      : [];
    const siteLocationIds = siteLocations.map((l) => l.id);

    const [mirRows, poProjectRows, reqProjectRows, balanceRows, siteBalanceRows, incomingPoRows, thresholdRows] =
      await Promise.all([
        this.database
          .select({
            quotationLineId: materialIssueRequestLines.quotationLineId,
            requestedQty: materialIssueRequestLines.requestedQty,
          })
          .from(materialIssueRequestLines)
          .innerJoin(
            materialIssueRequests,
            eq(materialIssueRequests.id, materialIssueRequestLines.mirId),
          )
          .where(
            and(
              eq(materialIssueRequestLines.companyId, principal.companyId),
              eq(materialIssueRequests.projectId, selectedProject.id),
              inArray(materialIssueRequestLines.quotationLineId, quotationLineIds),
              ne(materialIssueRequests.status, "cancelled"),
            ),
          ),
        this.database
          .select({
            quotationLineId: purchaseOrderLines.quotationLineId,
            requisitionLineId: purchaseOrderLines.requisitionLineId,
            projectAllocationQty: purchaseOrderLines.projectAllocationQty,
            shortClosedQuantity: purchaseOrderLines.shortClosedQuantity,
            poStatus: purchaseOrders.status,
          })
          .from(purchaseOrderLines)
          .innerJoin(
            purchaseOrders,
            eq(purchaseOrders.id, purchaseOrderLines.purchaseOrderId),
          )
          .where(
            and(
              eq(purchaseOrderLines.companyId, principal.companyId),
              eq(purchaseOrders.projectId, selectedProject.id),
              inArray(purchaseOrderLines.quotationLineId, quotationLineIds),
              ne(purchaseOrders.status, "cancelled"),
            ),
          ),
        this.database
          .select({
            id: procurementRequisitionLines.id,
            quotationLineId: procurementRequisitionLines.quotationLineId,
            projectAllocationQty: procurementRequisitionLines.projectAllocationQty,
          })
          .from(procurementRequisitionLines)
          .innerJoin(
            procurementRequisitions,
            eq(
              procurementRequisitions.id,
              procurementRequisitionLines.requisitionId,
            ),
          )
          .where(
            and(
              eq(procurementRequisitionLines.companyId, principal.companyId),
              eq(procurementRequisitions.projectId, selectedProject.id),
              inArray(
                procurementRequisitionLines.quotationLineId,
                quotationLineIds,
              ),
            ),
          ),
        mainLocationIds.length > 0
          ? this.database
              .select({
                itemId: stockBalances.itemId,
                brandOfferingId: stockBalances.brandOfferingId,
                onHand: stockBalances.quantityOnHand,
                reserved: stockBalances.quantityReserved,
              })
              .from(stockBalances)
              .where(
                and(
                  eq(stockBalances.companyId, principal.companyId),
                  inArray(stockBalances.warehouseId, stockCheckWarehouseIds),
                  inArray(stockBalances.locationId, mainLocationIds),
                  inArray(stockBalances.itemId, itemIds),
                ),
              )
          : Promise.resolve([]),
        siteLocationIds.length > 0
          ? this.database
              .select({
                itemId: stockBalances.itemId,
                brandOfferingId: stockBalances.brandOfferingId,
                onHand: stockBalances.quantityOnHand,
              })
              .from(stockBalances)
              .where(
                and(
                  eq(stockBalances.companyId, principal.companyId),
                  inArray(stockBalances.locationId, siteLocationIds),
                  inArray(stockBalances.itemId, itemIds),
                ),
              )
          : Promise.resolve([]),
        this.database
          .select({
            itemId: purchaseOrderLines.itemId,
            brandOfferingId: purchaseOrderLines.brandOfferingId,
            qty: purchaseOrderLines.storeReplenishmentQty,
            received: purchaseOrderLines.storeReceivedQty,
          })
          .from(purchaseOrderLines)
          .innerJoin(
            purchaseOrders,
            eq(purchaseOrders.id, purchaseOrderLines.purchaseOrderId),
          )
          .where(
            and(
              eq(purchaseOrderLines.companyId, principal.companyId),
              inArray(purchaseOrderLines.itemId, itemIds),
              inArray(purchaseOrders.status, [
                "approved",
                "issued",
                "partially_delivered",
              ]),
            ),
          ),
        selectedWarehouseId
          ? this.database
              .select({
                itemId: warehouseItemThresholds.itemId,
                brandOfferingId: warehouseItemThresholds.brandOfferingId,
                minStock: warehouseItemThresholds.minStock,
                maxStock: warehouseItemThresholds.maxStock,
              })
              .from(warehouseItemThresholds)
              .where(
                and(
                  eq(warehouseItemThresholds.companyId, principal.companyId),
                  eq(warehouseItemThresholds.warehouseId, selectedWarehouseId),
                  inArray(warehouseItemThresholds.itemId, itemIds),
                ),
              )
          : Promise.resolve([]),
      ]);

    const mirByQLine = new Map<string, Decimal>();
    for (const row of mirRows) {
      if (!row.quotationLineId) continue;
      mirByQLine.set(
        row.quotationLineId,
        (mirByQLine.get(row.quotationLineId) ?? new Decimal(0)).plus(
          row.requestedQty,
        ),
      );
    }

    const poByQLine = new Map<string, Decimal>();
    const poCoveredReqLineIds = new Set<string>();
    for (const row of poProjectRows) {
      if (row.requisitionLineId) {
        poCoveredReqLineIds.add(row.requisitionLineId);
      }
      if (!row.quotationLineId) continue;
      const effectiveQty =
        row.poStatus === "short_closed"
          ? Decimal.max(
              new Decimal(0),
              new Decimal(row.projectAllocationQty).minus(
                row.shortClosedQuantity ?? "0",
              ),
            )
          : new Decimal(row.projectAllocationQty);
      poByQLine.set(
        row.quotationLineId,
        (poByQLine.get(row.quotationLineId) ?? new Decimal(0)).plus(
          effectiveQty,
        ),
      );
    }

    const reqPendingByQLine = new Map<string, Decimal>();
    for (const row of reqProjectRows) {
      if (!row.quotationLineId || poCoveredReqLineIds.has(row.id)) continue;
      reqPendingByQLine.set(
        row.quotationLineId,
        (reqPendingByQLine.get(row.quotationLineId) ?? new Decimal(0)).plus(
          row.projectAllocationQty,
        ),
      );
    }

    const stockKey = (itemId: string, offeringId: string | null | undefined) =>
      `${itemId}::${offeringId ?? "unbranded"}`;

    const balanceByKey = new Map<
      string,
      { onHand: Decimal; reserved: Decimal }
    >();
    for (const row of balanceRows) {
      const k = stockKey(row.itemId, row.brandOfferingId);
      const prev = balanceByKey.get(k) ?? {
        onHand: new Decimal(0),
        reserved: new Decimal(0),
      };
      balanceByKey.set(k, {
        onHand: prev.onHand.plus(row.onHand),
        reserved: prev.reserved.plus(row.reserved),
      });
    }

    const siteOnHandByKey = new Map<string, Decimal>();
    for (const row of siteBalanceRows) {
      const k = stockKey(row.itemId, row.brandOfferingId);
      siteOnHandByKey.set(
        k,
        (siteOnHandByKey.get(k) ?? new Decimal(0)).plus(row.onHand),
      );
    }

    const incomingByKey = new Map<string, Decimal>();
    for (const row of incomingPoRows) {
      const k = stockKey(row.itemId, row.brandOfferingId);
      const openQty = Decimal.max(
        new Decimal(0),
        new Decimal(row.qty).minus(row.received),
      );
      incomingByKey.set(k, (incomingByKey.get(k) ?? new Decimal(0)).plus(openQty));
    }

    const thresholdByKey = new Map<
      string,
      { minStock: Decimal; maxStock: Decimal }
    >();
    for (const row of thresholdRows) {
      thresholdByKey.set(stockKey(row.itemId, row.brandOfferingId), {
        minStock: new Decimal(row.minStock),
        maxStock: new Decimal(row.maxStock),
      });
    }

    const enrichedLines = rawLines.map((row) => {
      const qLine = row.quotationLine;
      const bLine = row.boqLine;
      const key = stockKey(bLine.itemId, qLine.offeringId);

      const quotedQty = new Decimal(qLine.quantity);
      const alreadyMirRequestedQty =
        mirByQLine.get(qLine.id) ?? new Decimal(0);
      const alreadyRequisitionedOrOrderedQty = (
        poByQLine.get(qLine.id) ?? new Decimal(0)
      ).plus(reqPendingByQLine.get(qLine.id) ?? new Decimal(0));
      const remainingNeedQty = Decimal.max(
        new Decimal(0),
        quotedQty
          .minus(alreadyMirRequestedQty)
          .minus(alreadyRequisitionedOrOrderedQty),
      );

      const balance = balanceByKey.get(key);
      const storeOnHandQty = balance?.onHand ?? new Decimal(0);
      const storeReservedQty = balance?.reserved ?? new Decimal(0);
      const storeFreeAvailableQty = Decimal.max(
        new Decimal(0),
        storeOnHandQty.minus(storeReservedQty),
      );

      const incomingOpenPoQty = incomingByKey.get(key) ?? new Decimal(0);
      const threshold = thresholdByKey.get(key);
      const minStock = threshold?.minStock ?? new Decimal(0);
      const maxStock = threshold?.maxStock ?? new Decimal(0);

      const suggestedShortageQty = Decimal.max(
        new Decimal(0),
        remainingNeedQty.minus(storeFreeAvailableQty),
      );
      const coveredByStore = Decimal.min(remainingNeedQty, storeFreeAvailableQty);
      const projectedStoreAfterUse = storeFreeAvailableQty
        .minus(coveredByStore)
        .plus(incomingOpenPoQty);
      const suggestedReplenishmentQty =
        maxStock.gt(0) && projectedStoreAfterUse.lt(maxStock)
          ? Decimal.max(new Decimal(0), maxStock.minus(projectedStoreAfterUse))
          : new Decimal(0);
      const suggestedOrderQty = suggestedShortageQty.plus(
        suggestedReplenishmentQty,
      );

      const manufacturerModel =
        qLine.manufacturerModelSnapshot ?? row.offeringModel ?? null;
      const manufacturerSku =
        qLine.manufacturerSkuSnapshot ?? row.offeringSku ?? null;
      const modelSku =
        [manufacturerModel, manufacturerSku].filter(Boolean).join(" · ") ||
        null;
      const isServiceItem =
        row.categoryCode?.toUpperCase() === "SERVICES" ||
        /\bservices?\b/i.test(row.categoryName ?? "") ||
        qLine.itemCodeSnapshot.toUpperCase().startsWith("SRV-");
      const resolvedItemType: "standard" | "consumable" | "service" = isServiceItem
        ? "service"
        : row.itemType === "consumable"
          ? "consumable"
          : "standard";
      const siteStockOnHandQty = siteOnHandByKey.get(key) ?? new Decimal(0);

      return {
        quotationLineId: qLine.id,
        parentLineId: qLine.parentLineId ?? null,
        lineVisibility: (qLine.lineVisibility as "customer" | "internal_bundled") ?? "customer",
        bundlePricingMode: (qLine.bundlePricingMode as "rollup_children" | "lump_sum_parent") ?? "rollup_children",
        lineNumber: qLine.lineNumber,
        sectionName: qLine.sectionSnapshot ?? null,
        itemId: bLine.itemId,
        itemCode: qLine.itemCodeSnapshot,
        itemName: qLine.itemNameSnapshot,
        itemType: resolvedItemType,
        specification: qLine.specificationSnapshot,
        unitId: bLine.unitId,
        unitSymbol: qLine.unitSymbolSnapshot,
        allowFractional: row.allowFractional,
        brandOfferingId: qLine.offeringId ?? null,
        brandName: qLine.brandNameSnapshot ?? row.brandName ?? null,
        modelSku,
        quotedQty: quotedQty.toFixed(4),
        alreadyMirRequestedQty: alreadyMirRequestedQty.toFixed(4),
        alreadyRequisitionedOrOrderedQty:
          alreadyRequisitionedOrOrderedQty.toFixed(4),
        remainingNeedQty: remainingNeedQty.toFixed(4),
        storeOnHandQty: storeOnHandQty.toFixed(4),
        storeReservedQty: storeReservedQty.toFixed(4),
        storeFreeAvailableQty: storeFreeAvailableQty.toFixed(4),
        centralStoreStock: {
          onHand: storeOnHandQty.toFixed(4),
          reserved: storeReservedQty.toFixed(4),
          freeQty: storeFreeAvailableQty.toFixed(4),
        },
        siteStockOnHandQty: siteStockOnHandQty.toFixed(4),
        incomingOpenPoQty: incomingOpenPoQty.toFixed(4),
        minStock: minStock.toFixed(4),
        maxStock: maxStock.toFixed(4),
        suggestedShortageQty: suggestedShortageQty.toFixed(4),
        suggestedReplenishmentQty: suggestedReplenishmentQty.toFixed(4),
        suggestedOrderQty: suggestedOrderQty.toFixed(4),
      };
    });

    return {
      projects: [...projectMap.values()],
      warehouses: activeWarehouses,
      selectedWarehouseId,
      selectedProjectId: selectedProject.id,
      acceptedQuotation: selectedProject.acceptedQuotation,
      activeCatalogItems,
      lines: enrichedLines,
    };
  }

  async create(
    principal: AuthenticatedPrincipal,
    input: RequisitionInput,
    requestId: string,
  ) {
    this.assert(principal, "procurement.requisition.create");
    if (
      !isAdministrator(principal) &&
      input.purchaseManagerUserId === principal.userId
    ) {
      throw validation(
        "The buyer and purchase manager must be different employees.",
      );
    }
    const manager = await createCrmRepository(this.database).findEligibleUser(
      principal.companyId,
      input.purchaseManagerUserId,
      "procurement.comparison.select",
    );
    if (!manager)
      throw validation(
        "Choose an active employee eligible for purchase comparison selection.",
      );

    const requestCategory = input.requestCategory ?? "boq_scope";
    const isSiteConsumable = requestCategory === "site_consumable";

    return this.database.transaction(async (transaction) => {
      const repository = createProcurementRepository(transaction);
      const projectContext = await repository.findStartedProject(
        principal.companyId,
        principal.userId,
        input.projectId,
      );
      if (!projectContext)
        throw new NotFoundError(
          "The started project is outside your assigned scope.",
        );

      const now = new Date();
      const deliveryDestinationType: "central_warehouse" | "direct_to_site" =
        input.deliveryDestinationType ?? "central_warehouse";
      let resolvedDeliveryWarehouseId: string | null =
        input.deliveryWarehouseId ?? input.warehouseId ?? null;

      if (deliveryDestinationType === "central_warehouse") {
        if (input.deliveryDestinationType === "central_warehouse" && !resolvedDeliveryWarehouseId) {
          throw validation(
            "Choose an active Central Warehouse when delivery destination is Central Warehouse.",
          );
        }
        if (resolvedDeliveryWarehouseId) {
          const [wh] = await transaction
            .select({
              id: warehouses.id,
              isActive: warehouses.isActive,
              warehouseType: warehouses.warehouseType,
            })
            .from(warehouses)
            .where(
              and(
                eq(warehouses.companyId, principal.companyId),
                eq(warehouses.id, resolvedDeliveryWarehouseId),
              ),
            )
            .limit(1);
          if (!wh) {
            throw new NotFoundError("Selected delivery warehouse was not found.");
          }
          if (wh.isActive !== 1) {
            throw validation("Selected delivery warehouse is inactive.");
          }
          if (wh.warehouseType === "project_site_store") {
            throw validation(
              "Central Warehouse delivery requires a central store warehouse, not a Project Site Store.",
            );
          }
        }
      } else {
        if (resolvedDeliveryWarehouseId) {
          const [wh] = await transaction
            .select({ id: warehouses.id, isActive: warehouses.isActive })
            .from(warehouses)
            .where(
              and(
                eq(warehouses.companyId, principal.companyId),
                eq(warehouses.id, resolvedDeliveryWarehouseId),
              ),
            )
            .limit(1);
          if (!wh) {
            throw new NotFoundError("Selected delivery warehouse was not found.");
          }
        } else {
          const [siteWh] = await transaction
            .select({ id: warehouses.id })
            .from(warehouses)
            .where(
              and(
                eq(warehouses.companyId, principal.companyId),
                eq(warehouses.projectId, input.projectId),
                eq(warehouses.warehouseType, "project_site_store"),
                eq(warehouses.isActive, 1),
              ),
            )
            .limit(1);
          resolvedDeliveryWarehouseId = siteWh?.id ?? null;
        }
      }

      const siteFallbackAddress = [
        projectContext.siteName,
        projectContext.siteAddressLine1,
        projectContext.siteCity,
      ]
        .filter(Boolean)
        .join(", ");
      const resolvedDeliveryLocation =
        input.deliveryLocation?.trim() ||
        siteFallbackAddress ||
        projectContext.projectTitle;

      if (isSiteConsumable) {
        const memberIds = new Set(
          (
            await repository.listProjectMemberIds(
              principal.companyId,
              input.projectId,
            )
          ).map((member) => member.userId),
        );
        if (!memberIds.has(input.purchaseManagerUserId))
          throw validation(
            "The purchase manager must be an explicit member of this project.",
          );
        const itemIds = Array.from(
          new Set(input.lines.map((line) => line.itemId).filter((id): id is string => Boolean(id))),
        );
        const itemRows = await transaction
          .select({
            id: items.id,
            code: items.code,
            name: items.name,
            specification: items.specification,
            itemType: items.itemType,
            status: items.status,
            unitId: items.unitId,
            unitSymbol: units.symbol,
            allowFractional: units.allowFractional,
          })
          .from(items)
          .innerJoin(units, eq(units.id, items.unitId))
          .where(and(eq(items.companyId, principal.companyId), inArray(items.id, itemIds)));
        const itemMap = new Map(itemRows.map((row) => [row.id, row]));

        let hasNonConsumableItem = false;
        for (const line of input.lines) {
          const item = line.itemId ? itemMap.get(line.itemId) : undefined;
          if (!item || item.status !== "active") {
            throw validation("Every site consumable line must reference an active item.");
          }
          if (!item.allowFractional && !new Decimal(line.quantity).isInteger()) {
            throw validation(`Whole-unit quantity is required for ${item.name}.`);
          }
          if (item.itemType !== "consumable") {
            hasNonConsumableItem = true;
          }
        }

        const canGrantException =
          isAdministrator(principal) ||
          hasPermission(principal, "project.variation.approve") ||
          hasPermission(principal, "project.expense.review");
        if (hasNonConsumableItem) {
          const trimmedException = input.nonConsumableExceptionReason?.trim() ?? "";
          if (!canGrantException || trimmedException.length < 5) {
            throw new AppError(
              "NON_CONSUMABLE_REQUIRES_EXCEPTION",
              "Standard or equipment items cannot be requested under Site Consumables without Project Manager / Management override and an exception reason (at least 5 characters).",
              422,
            );
          }
        }

        const requisition = await repository.createRequisition({
          companyId: principal.companyId,
          projectId: input.projectId,
          boqRevisionId: null,
          quotationRevisionId: null,
          requisitionNumber: await repository.allocateNumber(
            principal.companyId,
            "REQUISITION",
            "REQ",
            now,
          ),
          status: "pending_approval",
          requestCategory: "site_consumable",
          reason: input.reason?.trim() ?? null,
          nonConsumableExceptionBy: hasNonConsumableItem ? principal.userId : null,
          nonConsumableExceptionReason: hasNonConsumableItem
            ? (input.nonConsumableExceptionReason?.trim() ?? null)
            : null,
          title: input.title,
          buyerUserId: principal.userId,
          purchaseManagerUserId: input.purchaseManagerUserId,
          requiredBy: input.requiredBy,
          deliveryLocation: resolvedDeliveryLocation,
          deliveryDestinationType,
          deliveryWarehouseId: resolvedDeliveryWarehouseId,
          notes: input.notes,
        });

        await repository.createRequisitionLines(
          input.lines.map((reqInput, index) => {
            const item = itemMap.get(reqInput.itemId!)!;
            const totalQty = new Decimal(reqInput.quantity);
            const projQty = new Decimal(reqInput.projectAllocationQty ?? reqInput.quantity);
            const storeQty = new Decimal(reqInput.storeReplenishmentQty ?? "0");
            const effectiveLineDest =
              reqInput.deliveryDestinationType ?? deliveryDestinationType;
            const resolvedDestType: "warehouse" | "direct_to_site" =
              reqInput.destinationType ??
              (effectiveLineDest === "direct_to_site"
                ? "direct_to_site"
                : "warehouse");
            return {
              companyId: principal.companyId,
              requisitionId: requisition.id,
              boqLineId: null,
              quotationLineId: null,
              requestCategory: "site_consumable" as const,
              lineNumber: index + 1,
              itemId: item.id,
              brandOfferingId: reqInput.brandOfferingId ?? null,
              brandNameSnapshot: null,
              modelSkuSnapshot: null,
              itemCodeSnapshot: item.code,
              itemNameSnapshot: item.name,
              specificationSnapshot: item.specification ?? item.name,
              unitId: reqInput.unitId ?? item.unitId,
              unitSymbolSnapshot: item.unitSymbol,
              quantity: totalQty.toFixed(4),
              projectAllocationQty: projQty.toFixed(4),
              storeReplenishmentQty: storeQty.toFixed(4),
              destinationType: resolvedDestType,
              deliveryDestinationType: reqInput.deliveryDestinationType ?? null,
            };
          }),
        );

        await createNotificationRepository(transaction).create({
          companyId: principal.companyId,
          recipientUserId: input.purchaseManagerUserId,
          type: "procurement.requisition_pending_approval",
          severity: "info",
          title: "Site Consumable Requisition Awaiting Approval",
          message: `${requisition.requisitionNumber} requests site consumables and requires approval before RFQ.`,
          link: `/procurement/requisitions/${requisition.id}`,
          targetType: "procurement_requisition",
          targetId: requisition.id,
          dedupKey: `procurement-requisition-pending:${requisition.id}`,
        });

        const authRepo = createAuthRepository(transaction);
        if (hasNonConsumableItem) {
          await authRepo.appendAuditEvent({
            companyId: principal.companyId,
            actorUserId: principal.userId,
            action: "procurement.non_consumable_exception",
            targetType: "procurement_requisition",
            targetId: requisition.id,
            requestId,
            metadata: {
              projectId: input.projectId,
              nonConsumableExceptionReason: input.nonConsumableExceptionReason?.trim(),
            },
          });
        }
        await authRepo.appendAuditEvent({
          companyId: principal.companyId,
          actorUserId: principal.userId,
          action: "procurement.requisition_created",
          targetType: "procurement_requisition",
          targetId: requisition.id,
          requestId,
          metadata: {
            projectId: input.projectId,
            requestCategory: "site_consumable",
            reason: input.reason?.trim() ?? null,
            nonConsumableExceptionBy: hasNonConsumableItem ? principal.userId : null,
            warehouseId: input.warehouseId ?? null,
            lineCount: input.lines.length,
            purchaseManagerUserId: input.purchaseManagerUserId,
          },
        });
        return requisition;
      }

      const quotationRevision = await repository.findProjectQuotationRevision(
        principal.companyId,
        projectContext.projectId,
        projectContext.opportunityId,
        input.quotationRevisionId!,
      );
      if (!quotationRevision)
        throw new NotFoundError(
          "The selected quotation revision does not belong to this project.",
        );
      if (quotationRevision.status !== "accepted")
        throw new ConflictError(
          "Only an Accepted quotation revision can be used to create a requisition.",
        );

      const memberIds = new Set(
        (
          await repository.listProjectMemberIds(
            principal.companyId,
            input.projectId,
          )
        ).map((member) => member.userId),
      );
      if (!memberIds.has(input.purchaseManagerUserId))
        throw validation(
          "The purchase manager must be an explicit member of this project.",
        );

      const qLines = await transaction
        .select({
          quotationLine: quotationLines,
          boqLine: boqLines,
          brandName: brands.name,
          offeringModel: itemBrandOfferings.manufacturerModel,
          offeringSku: itemBrandOfferings.manufacturerSku,
          allowFractional: units.allowFractional,
        })
        .from(quotationLines)
        .innerJoin(boqLines, eq(boqLines.id, quotationLines.boqLineId))
        .innerJoin(units, eq(units.id, boqLines.unitId))
        .leftJoin(
          itemBrandOfferings,
          eq(itemBrandOfferings.id, quotationLines.offeringId),
        )
        .leftJoin(brands, eq(brands.id, itemBrandOfferings.brandId))
        .where(
          and(
            eq(quotationLines.companyId, principal.companyId),
            eq(quotationLines.quotationRevisionId, input.quotationRevisionId!),
          ),
        )
        .orderBy(asc(quotationLines.sortOrder), asc(quotationLines.id));

      const requested = new Map(
        input.lines.map((line) => [line.quotationLineId!, line]),
      );
      const selected = qLines.filter((row) =>
        requested.has(row.quotationLine.id),
      );
      if (selected.length !== input.lines.length)
        throw validation(
          "Every requisition line must belong to the selected accepted quotation.",
        );

      for (const row of selected) {
        const reqLine = requested.get(row.quotationLine.id)!;
        const totalQty = new Decimal(reqLine.quantity);
        if (!row.allowFractional && !totalQty.isInteger()) {
          throw validation(
            `Whole-unit quantity is required for ${row.quotationLine.itemNameSnapshot} (${row.quotationLine.unitSymbolSnapshot}).`,
          );
        }
        const projQty = new Decimal(
          reqLine.projectAllocationQty ?? reqLine.quantity,
        );
        if (projQty.gt(row.quotationLine.quantity))
          throw validation(
            `Project allocation quantity for ${row.quotationLine.itemCodeSnapshot} cannot exceed the accepted quotation quantity.`,
          );
      }

      const requisition = await repository.createRequisition({
        companyId: principal.companyId,
        projectId: input.projectId,
        boqRevisionId: quotationRevision.boqRevisionId,
        quotationRevisionId: input.quotationRevisionId!,
        requisitionNumber: await repository.allocateNumber(
          principal.companyId,
          "REQUISITION",
          "REQ",
          now,
        ),
        status: "open",
        requestCategory: "boq_scope",
        title: input.title,
        buyerUserId: principal.userId,
        purchaseManagerUserId: input.purchaseManagerUserId,
        requiredBy: input.requiredBy,
        deliveryLocation: resolvedDeliveryLocation,
        deliveryDestinationType,
        deliveryWarehouseId: resolvedDeliveryWarehouseId,
        notes: input.notes,
      });

      await repository.createRequisitionLines(
        selected.map((row, index) => {
          const qLine = row.quotationLine;
          const bLine = row.boqLine;
          const reqInput = requested.get(qLine.id)!;
          const totalQty = new Decimal(reqInput.quantity);
          const projQty = new Decimal(
            reqInput.projectAllocationQty ?? reqInput.quantity,
          );
          const storeQty = new Decimal(reqInput.storeReplenishmentQty ?? "0");
          const brandName = qLine.brandNameSnapshot ?? row.brandName ?? null;
          const manufacturerModel =
            qLine.manufacturerModelSnapshot ?? row.offeringModel ?? null;
          const manufacturerSku =
            qLine.manufacturerSkuSnapshot ?? row.offeringSku ?? null;
          const modelSku =
            [manufacturerModel, manufacturerSku].filter(Boolean).join(" · ") ||
            null;
          const effectiveLineDest =
            reqInput.deliveryDestinationType ?? deliveryDestinationType;
          const resolvedDestType: "warehouse" | "direct_to_site" =
            reqInput.destinationType ??
            (effectiveLineDest === "direct_to_site"
              ? "direct_to_site"
              : "warehouse");

          return {
            companyId: principal.companyId,
            requisitionId: requisition.id,
            boqLineId: qLine.boqLineId,
            quotationLineId: qLine.id,
            lineNumber: index + 1,
            itemId: bLine.itemId,
            brandOfferingId: qLine.offeringId ?? null,
            brandNameSnapshot: brandName,
            modelSkuSnapshot: modelSku,
            itemCodeSnapshot: qLine.itemCodeSnapshot,
            itemNameSnapshot: qLine.itemNameSnapshot,
            specificationSnapshot: qLine.specificationSnapshot,
            unitId: bLine.unitId,
            unitSymbolSnapshot: qLine.unitSymbolSnapshot,
            quantity: totalQty.toFixed(4),
            projectAllocationQty: projQty.toFixed(4),
            storeReplenishmentQty: storeQty.toFixed(4),
            destinationType: resolvedDestType,
            deliveryDestinationType: reqInput.deliveryDestinationType ?? null,
          };
        }),
      );
      await createNotificationRepository(transaction).create({
        companyId: principal.companyId,
        recipientUserId: input.purchaseManagerUserId,
        type: "procurement.requisition_created",
        severity: "info",
        title: "Procurement requisition assigned",
        message: `${requisition.requisitionNumber} was assigned for supplier selection.`,
        link: `/procurement/requisitions/${requisition.id}`,
        targetType: "procurement_requisition",
        targetId: requisition.id,
        dedupKey: `procurement-requisition:${requisition.id}`,
      });
      await createAuthRepository(transaction).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: "procurement.requisition_created",
        targetType: "procurement_requisition",
        targetId: requisition.id,
        requestId,
        metadata: {
          projectId: input.projectId,
          quotationRevisionId: input.quotationRevisionId,
          warehouseId: input.warehouseId ?? null,
          lineCount: selected.length,
          purchaseManagerUserId: input.purchaseManagerUserId,
        },
      });
      return requisition;
    });
  }

  async approveRequisition(
    principal: AuthenticatedPrincipal,
    requisitionId: string,
    payload: unknown,
    requestId: string,
  ) {
    const canApprove =
      isAdministrator(principal) ||
      hasPermission(principal, "procurement.comparison.select") ||
      hasPermission(principal, "procurement.purchase_order.approve") ||
      hasPermission(principal, "project.variation.approve") ||
      hasPermission(principal, "project.expense.review");
    if (!canApprove) {
      throw new ForbiddenError(
        "Forbidden: missing permission to approve site consumable requisitions.",
      );
    }
    const parsed = approveRequisitionSchema.parse(payload ?? {});

    return this.database.transaction(async (transaction) => {
      const [requisition] = await transaction
        .select()
        .from(procurementRequisitions)
        .where(
          and(
            eq(procurementRequisitions.companyId, principal.companyId),
            eq(procurementRequisitions.id, requisitionId),
          ),
        )
        .for("update")
        .limit(1);
      if (!requisition) {
        throw new NotFoundError("Procurement requisition not found.");
      }

      const isAllowedByAssignmentOrPm =
        isAdministrator(principal) ||
        requisition.purchaseManagerUserId === principal.userId ||
        requisition.buyerUserId === principal.userId;
      if (!isAllowedByAssignmentOrPm) {
        if (
          requisition.projectId &&
          (hasPermission(principal, "project.variation.approve") ||
            hasPermission(principal, "project.expense.review"))
        ) {
          const members = await createProcurementRepository(
            transaction,
          ).listProjectMemberIds(principal.companyId, requisition.projectId);
          if (!members.some((m) => m.userId === principal.userId)) {
            throw new ForbiddenError(
              "Procurement requisition is outside your project scope.",
            );
          }
        } else {
          throw new ForbiddenError(
            "Procurement requisition is outside your assigned scope.",
          );
        }
      }

      if (requisition.status !== "pending_approval") {
        throw new ConflictError(
          `Only pending-approval requisitions can be approved (current status: ${requisition.status}).`,
        );
      }
      if (
        !isAdministrator(principal) &&
        requisition.buyerUserId === principal.userId
      ) {
        throw new ForbiddenError(
          "You cannot approve a procurement requisition that you created (B-09).",
        );
      }

      const updated = await createProcurementRepository(
        transaction,
      ).approvePendingRequisition(
        principal.companyId,
        requisitionId,
        principal.userId,
      );
      if (!updated) {
        throw new ConflictError("Requisition state changed concurrently.");
      }

      await createNotificationRepository(transaction).create({
        companyId: principal.companyId,
        recipientUserId: requisition.buyerUserId,
        type: "procurement.requisition_approved",
        severity: "info",
        title: "Site Consumable Requisition Approved",
        message: `${requisition.requisitionNumber} was approved and is open for RFQ.`,
        link: `/procurement/requisitions/${requisition.id}`,
        targetType: "procurement_requisition",
        targetId: requisition.id,
        dedupKey: `procurement-requisition-approved:${requisition.id}`,
      });

      await createAuthRepository(transaction).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: "procurement.requisition_approved",
        targetType: "procurement_requisition",
        targetId: requisition.id,
        requestId,
        metadata: {
          requisitionNumber: requisition.requisitionNumber,
          projectId: requisition.projectId,
          requestCategory: requisition.requestCategory,
          reason: parsed.reason ?? null,
        },
      });

      return updated;
    });
  }

  private async requisition(
    principal: AuthenticatedPrincipal,
    requisitionId: string,
  ) {
    this.assert(principal, "procurement.sourcing.read");
    const requisition = await createProcurementRepository(this.database).find(
      principal.companyId,
      principal.userId,
      requisitionId,
    );
    if (!requisition)
      throw new NotFoundError("Procurement requisition not found.");
    return requisition;
  }

  async get(principal: AuthenticatedPrincipal, requisitionId: string) {
    const requisition = await this.requisition(principal, requisitionId);
    const repository = createProcurementRepository(this.database);
    const [lines, linkedInquiries, linkedPos] = await Promise.all([
      repository.listRequisitionLines(principal.companyId, requisitionId),
      this.database
        .select({
          id: vendorPriceInquiries.id,
          inquiryCode: vendorPriceInquiries.inquiryCode,
          title: vendorPriceInquiries.title,
          status: vendorPriceInquiries.status,
          createdAt: vendorPriceInquiries.createdAt,
        })
        .from(vendorPriceInquiries)
        .where(
          and(
            eq(vendorPriceInquiries.companyId, principal.companyId),
            eq(vendorPriceInquiries.requisitionId, requisitionId),
          ),
        )
        .orderBy(desc(vendorPriceInquiries.createdAt)),
      this.database
        .select({
          id: purchaseOrders.id,
          poNumber: purchaseOrders.poNumber,
          vendorId: purchaseOrders.vendorId,
          status: purchaseOrders.status,
        })
        .from(purchaseOrders)
        .where(
          and(
            eq(purchaseOrders.companyId, principal.companyId),
            eq(purchaseOrders.requisitionId, requisitionId),
            ne(purchaseOrders.status, "cancelled"),
          ),
        )
        .orderBy(desc(purchaseOrders.createdAt)),
    ]);
    const activeVendors =
      requisition.buyerUserId === principal.userId || isAdministrator(principal)
        ? await repository.listActiveVendors(principal.companyId)
        : [];
    const rfq = await repository.findRfq(principal.companyId, requisitionId);
    if (!rfq)
      return {
        requisition,
        lines,
        activeVendors,
        priceInquiries: linkedInquiries,
        generatedPurchaseOrders: linkedPos,
        rfq: null,
        rfqLines: [],
        invitedVendors: [],
        offers: [],
        comparison: null,
        selection: null,
        lineAwards: [],
        capabilities: this.capabilities(principal, requisition),
      };
    const [rfqLines, invitedVendors, offers, comparison] = await Promise.all([
      repository.listRfqLines(principal.companyId, rfq.id),
      repository.listRfqVendors(principal.companyId, rfq.id),
      repository.listOffers(principal.companyId, rfq.id),
      repository.findComparison(principal.companyId, rfq.id),
    ]);
    const itemIds = Array.from(
      new Set(rfqLines.map((line) => line.itemId).filter(Boolean)),
    );
    const itemBrandsList = await repository.listBrandsForItems(
      principal.companyId,
      itemIds,
    );
    const rfqLinesWithBrands = rfqLines.map((line) => ({
      ...line,
      eligibleBrands: itemBrandsList.filter((b) => b.itemId === line.itemId),
    }));
    const offerLines = await repository.listOfferLines(
      principal.companyId,
      offers.map((offer) => offer.id),
    );
    const substitutionReviews = await repository.listSubstitutionReviews(
      principal.companyId,
      offerLines.map((line) => line.id),
    );
    const offersWithLines = offers.map((offer) => ({
      ...offer,
      lines: offerLines
        .filter((line) => line.vendorOfferId === offer.id)
        .map((line) => ({
          ...line,
          substitutionReview:
            substitutionReviews.find(
              (review) => review.vendorOfferLineId === line.id,
            ) ?? null,
        })),
    }));
    const selection = comparison
      ? await repository.findSelection(principal.companyId, comparison.id)
      : null;
    const lineAwards = selection
      ? await repository.listSelectionLineAwards(
          principal.companyId,
          selection.id,
        )
      : [];
    return {
      requisition,
      lines,
      activeVendors,
      priceInquiries: linkedInquiries,
      generatedPurchaseOrders: linkedPos,
      rfq,
      rfqLines: rfqLinesWithBrands,
      invitedVendors,
      offers: offersWithLines,
      comparison,
      selection,
      lineAwards,
      capabilities: this.capabilities(principal, requisition),
    };
  }

  private capabilities(
    principal: AuthenticatedPrincipal,
    requisition: { buyerUserId: string; purchaseManagerUserId: string },
  ) {
    return {
      canManageRfq:
        (requisition.buyerUserId === principal.userId ||
          isAdministrator(principal)) &&
        hasPermission(principal, "procurement.rfq.manage"),
      canRecordOffer:
        (requisition.buyerUserId === principal.userId ||
          isAdministrator(principal)) &&
        hasPermission(principal, "procurement.offer.manage"),
      canSelect:
        (requisition.purchaseManagerUserId === principal.userId ||
          isAdministrator(principal)) &&
        (requisition.buyerUserId !== principal.userId ||
          isAdministrator(principal)) &&
        hasPermission(principal, "procurement.comparison.select"),
    };
  }

  async createRfq(
    principal: AuthenticatedPrincipal,
    requisitionId: string,
    input: {
      vendorIds: string[];
      responseDueDate: string;
      commercialTerms: string;
      expectedVersion: number;
    },
    requestId: string,
  ) {
    this.assert(principal, "procurement.rfq.manage");
    const requisition = await this.requisition(principal, requisitionId);
    if (
      !isAdministrator(principal) &&
      requisition.buyerUserId !== principal.userId
    )
      throw new ForbiddenError("Only the assigned buyer can create this RFQ.");
    if (requisition.status === "pending_approval") {
      throw new ConflictError(
        "This site consumable requisition must be approved before creating an RFQ.",
      );
    }
    if (requisition.status !== "open")
      throw new ConflictError("This requisition is already in sourcing.");
    const repository = createProcurementRepository(this.database);
    const vendors = await repository.findActiveVendors(
      principal.companyId,
      input.vendorIds,
    );
    if (vendors.length !== input.vendorIds.length)
      throw validation(
        "Every invited vendor must be active and belong to this company.",
      );
    const requisitionLines = await repository.listRequisitionLines(
      principal.companyId,
      requisitionId,
    );
    if (requisitionLines.length === 0)
      throw validation(
        "The requisition must contain at least one demand line.",
      );

    return this.database.transaction(async (transaction) => {
      const tx = createProcurementRepository(transaction);
      const now = new Date();
      const rfq = await tx.createRfq({
        companyId: principal.companyId,
        requisitionId,
        rfqNumber: await tx.allocateNumber(
          principal.companyId,
          "RFQ",
          "RFQ",
          now,
        ),
        responseDueDate: input.responseDueDate,
        commercialTerms: input.commercialTerms,
        createdByUserId: principal.userId,
      });
      if (!rfq)
        throw new ConflictError("An RFQ already exists for this requisition.");
      await tx.createRfqVendors(
        input.vendorIds.map((vendorId) => ({
          companyId: principal.companyId,
          rfqId: rfq.id,
          vendorId,
        })),
      );
      await tx.createRfqLines(
        requisitionLines.map((line) => ({
          companyId: principal.companyId,
          rfqId: rfq.id,
          requisitionLineId: line.id,
          lineNumber: line.lineNumber,
          itemId: line.itemId,
          itemCodeSnapshot: line.itemCodeSnapshot,
          itemNameSnapshot: line.itemNameSnapshot,
          specificationSnapshot: line.specificationSnapshot,
          unitId: line.unitId,
          unitSymbolSnapshot: line.unitSymbolSnapshot,
          quantity: line.quantity,
        })),
      );
      await tx.createComparison({
        companyId: principal.companyId,
        rfqId: rfq.id,
      });
      if (
        !(await tx.transitionRequisition(
          principal.companyId,
          requisitionId,
          input.expectedVersion,
          "open",
          "sourcing",
        ))
      ) {
        throw new ConflictError(
          "The requisition changed. Refresh and try again.",
        );
      }
      await createAuthRepository(transaction).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: "procurement.rfq_created",
        targetType: "procurement_rfq",
        targetId: rfq.id,
        requestId,
        metadata: {
          requisitionId,
          vendorIds: input.vendorIds,
          lineCount: requisitionLines.length,
          responseDueDate: input.responseDueDate,
          externalDelivery: false,
        },
      });
      return rfq;
    });
  }

  async addRfqVendors(
    principal: AuthenticatedPrincipal,
    rfqId: string,
    input: { vendorIds: string[]; expectedVersion?: number },
    requestId: string,
  ) {
    this.assert(principal, "procurement.rfq.manage");
    const repository = createProcurementRepository(this.database);
    const rfq = await repository.findRfqById(principal.companyId, rfqId);
    if (!rfq) {
      throw new NotFoundError("RFQ not found.");
    }
    const requisition = await this.requisition(principal, rfq.requisitionId);
    if (
      !isAdministrator(principal) &&
      requisition.buyerUserId !== principal.userId
    ) {
      throw new ForbiddenError("Only the assigned buyer can add vendors to this RFQ.");
    }
    if (rfq.status !== "open") {
      throw new ConflictError(
        `Cannot add vendors because RFQ ${rfq.rfqNumber} is ${rfq.status}.`,
      );
    }
    if (
      input.expectedVersion !== undefined &&
      rfq.rowVersion !== input.expectedVersion
    ) {
      throw new ConflictError("The RFQ changed. Refresh and try again.");
    }

    const uniqueVendorIds = Array.from(new Set(input.vendorIds));
    const activeVendors = await repository.findActiveVendors(
      principal.companyId,
      uniqueVendorIds,
    );
    if (activeVendors.length !== uniqueVendorIds.length) {
      throw validation(
        "Every invited vendor must be active and belong to this company.",
      );
    }

    const existingInvited = await repository.listRfqVendors(
      principal.companyId,
      rfq.id,
    );
    const alreadyInvitedSet = new Set(existingInvited.map((v) => v.id));
    const addedVendorIds = uniqueVendorIds.filter(
      (id) => !alreadyInvitedSet.has(id),
    );
    const skippedAlreadyInvited = uniqueVendorIds.filter((id) =>
      alreadyInvitedSet.has(id),
    );

    if (addedVendorIds.length === 0) {
      return {
        rfqId: rfq.id,
        added: [] as string[],
        skippedAlreadyInvited,
        rowVersion: rfq.rowVersion,
        invitations: [] as Array<{ vendorId: string; token: string }>,
      };
    }

    return this.database.transaction(async (transaction) => {
      const tx = createProcurementRepository(transaction);
      const updatedRfq = await tx.incrementRfqVersion(
        principal.companyId,
        rfq.id,
        input.expectedVersion,
      );
      if (!updatedRfq) {
        throw new ConflictError("The RFQ changed or is no longer open.");
      }

      await tx.createRfqVendors(
        addedVendorIds.map((vendorId) => ({
          companyId: principal.companyId,
          rfqId: rfq.id,
          vendorId,
        })),
      );

      // If there is an active linked price inquiry for this requisition, ensure portal quote tokens exist for newly added vendors.
      const [activeInquiry] = await transaction
        .select({ id: vendorPriceInquiries.id })
        .from(vendorPriceInquiries)
        .where(
          and(
            eq(vendorPriceInquiries.companyId, principal.companyId),
            eq(vendorPriceInquiries.requisitionId, rfq.requisitionId),
            eq(vendorPriceInquiries.status, "active"),
          ),
        )
        .orderBy(desc(vendorPriceInquiries.createdAt))
        .limit(1);

      const generatedInvitations: Array<{ vendorId: string; token: string }> = [];
      if (activeInquiry) {
        const existingInvitations = await transaction
          .select({ vendorId: vendorPriceInquiryInvitations.vendorId })
          .from(vendorPriceInquiryInvitations)
          .where(
            and(
              eq(vendorPriceInquiryInvitations.inquiryId, activeInquiry.id),
              inArray(vendorPriceInquiryInvitations.vendorId, addedVendorIds),
            ),
          );
        const invitedInInquiry = new Set(existingInvitations.map((r) => r.vendorId));
        const missingInquiryVendors = addedVendorIds.filter(
          (id) => !invitedInInquiry.has(id),
        );

        if (missingInquiryVendors.length > 0) {
          const primaryContacts = await transaction
            .select({
              vendorId: vendorContacts.vendorId,
              phone: vendorContacts.phone,
            })
            .from(vendorContacts)
            .where(
              and(
                eq(vendorContacts.companyId, principal.companyId),
                inArray(vendorContacts.vendorId, missingInquiryVendors),
                eq(vendorContacts.isPrimary, true),
              ),
            );
          const phoneMap = new Map(
            primaryContacts
              .filter((c) => c.phone?.trim())
              .map((c) => [c.vendorId, c.phone!.trim()]),
          );
          const expiresAt = new Date();
          expiresAt.setDate(expiresAt.getDate() + 14);
          const newInvitations = missingInquiryVendors.map((vendorId) => ({
            inquiryId: activeInquiry.id,
            companyId: principal.companyId,
            vendorId,
            token: crypto.randomBytes(32).toString("hex"),
            whatsappNumber: phoneMap.get(vendorId) ?? null,
            status: "pending" as const,
            expiresAt,
          }));
          const inserted = await transaction
            .insert(vendorPriceInquiryInvitations)
            .values(newInvitations)
            .returning({
              vendorId: vendorPriceInquiryInvitations.vendorId,
              token: vendorPriceInquiryInvitations.token,
            });
          generatedInvitations.push(...inserted);
        }
      }

      await createAuthRepository(transaction).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: "procurement.rfq_vendors_added",
        targetType: "procurement_rfq",
        targetId: rfq.id,
        requestId,
        metadata: {
          requisitionId: rfq.requisitionId,
          addedVendorIds,
          skippedAlreadyInvited,
        },
      });

      return {
        rfqId: rfq.id,
        added: addedVendorIds,
        skippedAlreadyInvited,
        rowVersion: updatedRfq.rowVersion,
        invitations: generatedInvitations,
      };
    });
  }

  async recordOffer(
    principal: AuthenticatedPrincipal,
    requisitionId: string,
    input: OfferInput,
    requestId: string,
  ) {
    this.assert(principal, "procurement.offer.manage");
    const requisition = await this.requisition(principal, requisitionId);
    if (
      !isAdministrator(principal) &&
      requisition.buyerUserId !== principal.userId
    )
      throw new ForbiddenError(
        "Only the assigned buyer can record vendor offers.",
      );
    const repository = createProcurementRepository(this.database);
    const rfq = await repository.findRfq(principal.companyId, requisitionId);
    if (!rfq || rfq.status !== "open" || requisition.status !== "sourcing")
      throw new ConflictError("This RFQ is not open for offers.");
    if (
      !(await repository.isInvitedVendor(
        principal.companyId,
        rfq.id,
        input.vendorId,
      ))
    )
      throw validation("Choose a vendor invited to this RFQ.");
    const rfqLines = await repository.listRfqLines(principal.companyId, rfq.id);
    const submittedLines = new Map(
      input.lines.map((line) => [line.rfqLineId, line]),
    );
    if (
      rfqLines.length !== input.lines.length ||
      rfqLines.some((line) => !submittedLines.has(line.id))
    ) {
      throw validation("Record one offer line for every RFQ line.");
    }
    const computed = rfqLines.map((line) => {
      const inputLine = submittedLines.get(line.id)!;
      return {
        line,
        input: inputLine,
        total: new Decimal(line.quantity)
          .mul(inputLine.unitRate)
          .toDecimalPlaces(2),
      };
    });
    const subtotal = computed.reduce(
      (sum, line) => sum.plus(line.total),
      new Decimal(0),
    );
    const freight = new Decimal(input.freightAmount);

    return this.database.transaction(async (transaction) => {
      const tx = createProcurementRepository(transaction);
      const offer = await tx.createOffer({
        companyId: principal.companyId,
        rfqId: rfq.id,
        vendorId: input.vendorId,
        vendorReference: input.vendorReference,
        currency: input.currency,
        taxBasis: input.taxBasis,
        freightAmount: freight.toFixed(2),
        leadTimeDays: input.leadTimeDays,
        paymentTerms: input.paymentTerms,
        warranty: input.warranty,
        validUntil: input.validUntil,
        subtotal: subtotal.toFixed(2),
        total: subtotal.plus(freight).toFixed(2),
        recordedByUserId: principal.userId,
      });
      if (!offer)
        throw new ConflictError(
          "An offer for this vendor is already recorded against the RFQ.",
        );
      await tx.createOfferLines(
        computed.map(({ line, input: offerLine, total }) => ({
          companyId: principal.companyId,
          vendorOfferId: offer.id,
          rfqLineId: line.id,
          lineNumber: line.lineNumber,
          unitRate: new Decimal(offerLine.unitRate).toFixed(2),
          lineTotal: total.toFixed(2),
          brandOffered: offerLine.brandOffered,
          specificationOffered: offerLine.specificationOffered,
          equivalence: offerLine.equivalence,
          deviationNotes: offerLine.deviationNotes,
        })),
      );
      const needsEngineeringReview = computed.some(
        ({ input: line }) => line.equivalence !== "equivalent",
      );
      const engineeringReviewer = needsEngineeringReview
        ? await tx.findEngineeringReviewer(principal.companyId, requisitionId)
        : undefined;
      if (
        engineeringReviewer?.userId &&
        engineeringReviewer.userId !== principal.userId
      ) {
        await createNotificationRepository(transaction).create({
          companyId: principal.companyId,
          recipientUserId: engineeringReviewer.userId,
          type: "procurement.substitution_review_requested",
          severity: "warning",
          title: "Technical offer review requested",
          message: `${requisition.requisitionNumber} contains a vendor deviation or unknown equivalence requiring your decision.`,
          link: `/procurement/substitution-reviews/${requisitionId}`,
          targetType: "vendor_offer",
          targetId: offer.id,
          dedupKey: `procurement-substitution-review:${offer.id}`,
        });
      }
      await createNotificationRepository(transaction).create({
        companyId: principal.companyId,
        recipientUserId: requisition.purchaseManagerUserId,
        type: "procurement.offer_recorded",
        severity: "info",
        title: "Vendor offer recorded",
        message: `${requisition.requisitionNumber} has another submitted vendor offer.`,
        link: `/procurement/requisitions/${requisitionId}`,
        targetType: "vendor_offer",
        targetId: offer.id,
        dedupKey: `vendor-offer:${offer.id}`,
      });
      await createAuthRepository(transaction).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: "procurement.vendor_offer_recorded",
        targetType: "vendor_offer",
        targetId: offer.id,
        requestId,
        metadata: {
          requisitionId,
          rfqId: rfq.id,
          vendorId: input.vendorId,
          currency: input.currency,
          total: offer.total,
          lineCount: computed.length,
        },
      });
      return offer;
    });
  }

  async selectOffer(
    principal: AuthenticatedPrincipal,
    requisitionId: string,
    input: {
      offerId: string;
      selectionReason: string;
      singleSourceExceptionReason?: string;
      expectedVersion: number;
    },
    requestId: string,
  ) {
    this.assert(principal, "procurement.comparison.select");
    const requisition = await this.requisition(principal, requisitionId);
    if (
      !isAdministrator(principal) &&
      requisition.purchaseManagerUserId !== principal.userId
    )
      throw new ForbiddenError(
        "Only the assigned purchase manager can select the supplier.",
      );
    if (
      !isAdministrator(principal) &&
      requisition.buyerUserId === principal.userId
    )
      throw new ForbiddenError(
        "The buyer cannot approve their own sourcing work.",
      );
    const repository = createProcurementRepository(this.database);
    const rfq = await repository.findRfq(principal.companyId, requisitionId);
    if (!rfq || rfq.status !== "open" || requisition.status !== "sourcing")
      throw new ConflictError("This comparison is not open for selection.");
    const [offers, comparison] = await Promise.all([
      repository.listOffers(principal.companyId, rfq.id),
      repository.findComparison(principal.companyId, rfq.id),
    ]);
    if (!comparison) throw new NotFoundError("Purchase comparison not found.");
    const selected = offers.find((offer) => offer.id === input.offerId);
    if (!selected) throw validation("Choose a submitted offer from this RFQ.");
    if (offers.length < 2 && !input.singleSourceExceptionReason)
      throw validation(
        "A purchase-manager single-source exception reason is required when fewer than two vendor offers are available.",
      );
    // Technical reviews not required per business update: purchase manager can select offer directly
    const sameCurrency = offers.filter(
      (offer) => offer.currency === selected.currency,
    );
    const lowestComparable = sameCurrency.reduce(
      (lowest, offer) =>
        new Decimal(offer.total).lt(lowest) ? new Decimal(offer.total) : lowest,
      new Decimal(selected.total),
    );
    const nonLowest = new Decimal(selected.total).gt(lowestComparable);

    return this.database.transaction(async (transaction) => {
      const tx = createProcurementRepository(transaction);
      const locked = await tx.lockComparison(
        principal.companyId,
        comparison.id,
      );
      if (
        !locked ||
        locked.status !== "open" ||
        locked.rowVersion !== input.expectedVersion
      )
        throw new ConflictError(
          "The comparison changed or was already selected.",
        );
      if (
        !(await tx.transitionComparison(
          principal.companyId,
          comparison.id,
          input.expectedVersion,
        ))
      )
        throw new ConflictError(
          "The comparison changed or was already selected.",
        );
      if (
        !(await tx.transitionRfq(principal.companyId, rfq.id, rfq.rowVersion))
      )
        throw new ConflictError("The RFQ changed or was already closed.");
      if (
        !(await tx.transitionRequisition(
          principal.companyId,
          requisitionId,
          requisition.rowVersion,
          "sourcing",
          "selected",
        ))
      )
        throw new ConflictError(
          "The requisition changed. Refresh and try again.",
        );
      const decision = await tx.createSelection({
        companyId: principal.companyId,
        comparisonId: comparison.id,
        selectedOfferId: selected.id,
        selectionReason: input.selectionReason,
        singleSourceExceptionReason:
          offers.length < 2 ? input.singleSourceExceptionReason : undefined,
        selectedByUserId: principal.userId,
      });
      await createNotificationRepository(transaction).create({
        companyId: principal.companyId,
        recipientUserId: requisition.buyerUserId,
        type: "procurement.supplier_selected",
        severity: "success",
        title: "Supplier selected",
        message: `${selected.vendorName} was selected for ${requisition.requisitionNumber}.`,
        link: `/procurement/requisitions/${requisitionId}`,
        targetType: "procurement_selection",
        targetId: decision.id,
        dedupKey: `supplier-selected:${comparison.id}`,
      });
      await createAuthRepository(transaction).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: "procurement.supplier_selected",
        targetType: "procurement_selection",
        targetId: decision.id,
        requestId,
        metadata: {
          administratorOverride: isAdministrator(principal),
          requisitionId,
          rfqId: rfq.id,
          selectedOfferId: selected.id,
          vendorId: selected.vendorId,
          offerCount: offers.length,
          singleSourceException: offers.length < 2,
          nonLowestComparable: nonLowest,
          currency: selected.currency,
          total: selected.total,
        },
      });
      return decision;
    });
  }

  async convertInquiryResponsesToOffers(
    principal: AuthenticatedPrincipal,
    requisitionId: string,
    input: { inquiryId: string; vendorIds?: string[] },
    requestId: string,
  ) {
    this.assert(principal, "procurement.offer.manage");
    const requisition = await this.requisition(principal, requisitionId);
    if (
      !isAdministrator(principal) &&
      requisition.buyerUserId !== principal.userId
    )
      throw new ForbiddenError(
        "Only the assigned buyer can import price-inquiry responses.",
      );
    const repository = createProcurementRepository(this.database);
    const rfq = await repository.findRfq(principal.companyId, requisitionId);
    if (!rfq || rfq.status !== "open" || requisition.status !== "sourcing")
      throw new ConflictError("This RFQ is not open for offers.");

    const [inquiry] = await this.database
      .select()
      .from(vendorPriceInquiries)
      .where(
        and(
          eq(vendorPriceInquiries.companyId, principal.companyId),
          eq(vendorPriceInquiries.id, input.inquiryId),
        ),
      );
    if (!inquiry) throw new NotFoundError("Price inquiry not found.");
    if (inquiry.requisitionId && inquiry.requisitionId !== requisitionId)
      throw validation(
        "This price inquiry belongs to a different requisition.",
      );

    const responseFilters = [
      eq(vendorPriceInquiryResponses.companyId, principal.companyId),
      eq(vendorPriceInquiryResponses.inquiryId, inquiry.id),
    ];
    if (input.vendorIds?.length)
      responseFilters.push(
        inArray(vendorPriceInquiryResponses.vendorId, input.vendorIds),
      );
    const responses = await this.database
      .select()
      .from(vendorPriceInquiryResponses)
      .where(and(...responseFilters))
      .orderBy(desc(vendorPriceInquiryResponses.submittedAt));

    const rfqLines = await repository.listRfqLines(principal.companyId, rfq.id);
    if (rfqLines.length === 0)
      throw validation("This RFQ has no lines to award.");
    const existingOffers = await repository.listOffers(
      principal.companyId,
      rfq.id,
    );
    const existingVendorIds = new Set(
      existingOffers.map((offer) => offer.vendorId),
    );
    const existingResponseIds = new Set(
      existingOffers
        .map((offer) => offer.sourcePriceInquiryResponseId)
        .filter((id): id is string => Boolean(id)),
    );

    type VendorResponse = {
      vendorId: string;
      responseId: string;
      line: (typeof rfqLines)[number];
      response: (typeof responses)[number];
    };
    const responsesByVendor = new Map<string, VendorResponse[]>();
    for (const response of responses) {
      const itemRef = (response.itemRef ?? {}) as {
        itemId?: string;
        itemCode?: string;
        itemName?: string;
        brandOffered?: string;
        specification?: string;
      };
      const rfqLine =
        rfqLines.find(
          (line) => itemRef.itemId && line.itemId === itemRef.itemId,
        ) ??
        rfqLines.find(
          (line) =>
            itemRef.itemCode &&
            line.itemCodeSnapshot.toLowerCase() ===
              itemRef.itemCode.toLowerCase(),
        ) ??
        rfqLines.find(
          (line) =>
            itemRef.itemName &&
            line.itemNameSnapshot.toLowerCase() ===
              itemRef.itemName.toLowerCase(),
        );
      if (!rfqLine) continue;
      const bucket = responsesByVendor.get(response.vendorId) ?? [];
      if (bucket.some((entry) => entry.line.id === rfqLine.id)) continue;
      bucket.push({
        vendorId: response.vendorId,
        responseId: response.id,
        line: rfqLine,
        response,
      });
      responsesByVendor.set(response.vendorId, bucket);
    }

    const imported: Array<{ vendorId: string; offerId: string; total: string }> =
      [];
    const skipped: Array<{ vendorId: string; reason: string }> = [];

    return this.database.transaction(async (transaction) => {
      const tx = createProcurementRepository(transaction);
      if (!inquiry.requisitionId) {
        await transaction
          .update(vendorPriceInquiries)
          .set({ requisitionId, updatedAt: new Date() })
          .where(
            and(
              eq(vendorPriceInquiries.companyId, principal.companyId),
              eq(vendorPriceInquiries.id, inquiry.id),
            ),
          );
      }
      for (const [vendorId, entries] of responsesByVendor) {
        if (entries.some((entry) => existingResponseIds.has(entry.responseId))) {
          skipped.push({ vendorId, reason: "already_imported" });
          continue;
        }
        if (existingVendorIds.has(vendorId)) {
          skipped.push({ vendorId, reason: "offer_already_recorded" });
          continue;
        }
        if (entries.length !== rfqLines.length) {
          skipped.push({ vendorId, reason: "incomplete_line_coverage" });
          continue;
        }
        const currencies = new Set(
          entries.map((entry) => entry.response.currency),
        );
        if (currencies.size > 1) {
          skipped.push({ vendorId, reason: "mixed_currencies" });
          continue;
        }
        const ordered = [...entries].sort(
          (a, b) => a.line.lineNumber - b.line.lineNumber,
        );
        let subtotal = new Decimal(0);
        const computed = ordered.map((entry) => {
          const rate = new Decimal(entry.response.unitRate);
          const lineTotal = new Decimal(entry.line.quantity)
            .mul(rate)
            .toDecimalPlaces(2);
          subtotal = subtotal.plus(lineTotal);
          return { entry, rate, lineTotal };
        });
        const leadTimes = entries
          .map((entry) => entry.response.leadTimeDays)
          .filter((value): value is number => typeof value === "number");
        const validUntil = entries
          .map((entry) => entry.response.validUntil)
          .filter((value): value is string => Boolean(value))
          .sort()[0];
        const offer = await tx.createOffer({
          companyId: principal.companyId,
          rfqId: rfq.id,
          vendorId,
          vendorReference: `Price inquiry ${inquiry.inquiryCode}`,
          currency: ordered[0]!.response.currency,
          taxBasis: "As quoted in price inquiry",
          freightAmount: "0.00",
          leadTimeDays: leadTimes.length ? Math.max(...leadTimes) : null,
          paymentTerms: "As per price inquiry response",
          warranty: "As per vendor confirmation",
          validUntil: validUntil ?? null,
          subtotal: subtotal.toFixed(2),
          total: subtotal.toFixed(2),
          recordedByUserId: principal.userId,
          sourcePriceInquiryResponseId: ordered[0]!.responseId,
        });
        if (!offer) {
          skipped.push({ vendorId, reason: "offer_already_recorded" });
          continue;
        }
        await tx.createOfferLines(
          computed.map(({ entry, rate, lineTotal }) => {
            const itemRef = (entry.response.itemRef ?? {}) as {
              brandOffered?: string;
              specification?: string;
            };
            return {
              companyId: principal.companyId,
              vendorOfferId: offer.id,
              rfqLineId: entry.line.id,
              lineNumber: entry.line.lineNumber,
              unitRate: rate.toFixed(2),
              lineTotal: lineTotal.toFixed(2),
              brandOffered:
                itemRef.brandOffered?.trim() || "As per price inquiry response",
              specificationOffered:
                itemRef.specification?.trim() ||
                entry.line.specificationSnapshot,
              equivalence: "equivalent" as const,
              deviationNotes: null,
            };
          }),
        );
        imported.push({
          vendorId,
          offerId: offer.id,
          total: offer.total,
        });
      }

      if (imported.length > 0) {
        await createNotificationRepository(transaction).create({
          companyId: principal.companyId,
          recipientUserId: requisition.purchaseManagerUserId,
          type: "procurement.offer_recorded",
          severity: "info",
          title: "Price inquiry offers imported",
          message: `${imported.length} vendor offer(s) were imported into ${requisition.requisitionNumber} from inquiry ${inquiry.inquiryCode}.`,
          link: `/procurement/requisitions/${requisitionId}`,
          targetType: "procurement_requisition",
          targetId: requisitionId,
          dedupKey: `price-inquiry-import:${inquiry.id}`,
        });
      }
      await createAuthRepository(transaction).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: "procurement.inquiry_offers_imported",
        targetType: "procurement_requisition",
        targetId: requisitionId,
        requestId,
        metadata: {
          requisitionId,
          rfqId: rfq.id,
          inquiryId: inquiry.id,
          importedVendorIds: imported.map((entry) => entry.vendorId),
          skipped,
        },
      });
      return { imported, skipped };
    });
  }

  async selectSplit(
    principal: AuthenticatedPrincipal,
    requisitionId: string,
    input: {
      awards: Array<{
        rfqLineId: string;
        winningOfferId: string;
        winningOfferLineId: string;
        selectionReason?: string;
      }>;
      selectionReason?: string;
      singleSourceExceptionReason?: string;
      expectedVersion: number;
    },
    requestId: string,
  ) {
    this.assert(principal, "procurement.comparison.select");
    const requisition = await this.requisition(principal, requisitionId);
    if (
      !isAdministrator(principal) &&
      requisition.purchaseManagerUserId !== principal.userId
    )
      throw new ForbiddenError(
        "Only the assigned purchase manager can select the supplier.",
      );
    if (
      !isAdministrator(principal) &&
      requisition.buyerUserId === principal.userId
    )
      throw new ForbiddenError(
        "The buyer cannot approve their own sourcing work.",
      );
    const repository = createProcurementRepository(this.database);
    const rfq = await repository.findRfq(principal.companyId, requisitionId);
    if (!rfq || rfq.status !== "open" || requisition.status !== "sourcing")
      throw new ConflictError("This comparison is not open for selection.");
    const [rfqLines, offers, comparison] = await Promise.all([
      repository.listRfqLines(principal.companyId, rfq.id),
      repository.listOffers(principal.companyId, rfq.id),
      repository.findComparison(principal.companyId, rfq.id),
    ]);
    if (!comparison) throw new NotFoundError("Purchase comparison not found.");
    const offerLines = await repository.listOfferLines(
      principal.companyId,
      offers.map((offer) => offer.id),
    );
    const offerById = new Map(offers.map((offer) => [offer.id, offer]));
    const offerLineById = new Map(offerLines.map((line) => [line.id, line]));
    const rfqLineById = new Map(rfqLines.map((line) => [line.id, line]));

    const resolved = input.awards.map((award) => {
      const rfqLine = rfqLineById.get(award.rfqLineId);
      if (!rfqLine)
        throw validation("Every award must reference a line from this RFQ.");
      const offer = offerById.get(award.winningOfferId);
      if (!offer)
        throw validation("Every award must reference a submitted vendor offer.");
      const offerLine = offerLineById.get(award.winningOfferLineId);
      if (
        !offerLine ||
        offerLine.vendorOfferId !== offer.id ||
        offerLine.rfqLineId !== rfqLine.id
      )
        throw validation(
          "Each winning offer line must belong to the selected vendor offer and RFQ line.",
        );
      return { award, rfqLine, offer, offerLine };
    });

    for (const { rfqLine } of resolved) {
      const competingVendors = new Set(
        offerLines
          .filter((line) => line.rfqLineId === rfqLine.id)
          .map((line) => offerById.get(line.vendorOfferId)?.vendorId)
          .filter((vendorId): vendorId is string => Boolean(vendorId)),
      );
      if (competingVendors.size < 2 && !input.singleSourceExceptionReason)
        throw validation(
          `Line #${rfqLine.lineNumber} has fewer than two comparable vendor offers. Record a purchase-manager single-source exception reason to proceed.`,
        );
    }

    const awardedValueByOffer = new Map<string, Decimal>();
    for (const { offer, offerLine } of resolved) {
      const current = awardedValueByOffer.get(offer.id) ?? new Decimal(0);
      awardedValueByOffer.set(
        offer.id,
        current.plus(new Decimal(offerLine.lineTotal)),
      );
    }
    let primaryOfferId = resolved[0]!.offer.id;
    let primaryValue = new Decimal(-1);
    for (const [offerId, value] of awardedValueByOffer) {
      if (value.gt(primaryValue)) {
        primaryValue = value;
        primaryOfferId = offerId;
      }
    }
    const primaryOffer = offerById.get(primaryOfferId)!;
    const defaultReason =
      input.selectionReason?.trim() ||
      `Split award across ${awardedValueByOffer.size} vendor(s) based on line-level comparison.`;
    const awardReason =
      input.selectionReason?.trim() || "Line-level split award.";

    return this.database.transaction(async (transaction) => {
      const tx = createProcurementRepository(transaction);
      const locked = await tx.lockComparison(
        principal.companyId,
        comparison.id,
      );
      if (
        !locked ||
        locked.status !== "open" ||
        locked.rowVersion !== input.expectedVersion
      )
        throw new ConflictError(
          "The comparison changed or was already selected.",
        );
      if (
        !(await tx.transitionComparison(
          principal.companyId,
          comparison.id,
          input.expectedVersion,
        ))
      )
        throw new ConflictError(
          "The comparison changed or was already selected.",
        );
      if (
        !(await tx.transitionRfq(principal.companyId, rfq.id, rfq.rowVersion))
      )
        throw new ConflictError("The RFQ changed or was already closed.");
      if (
        !(await tx.transitionRequisition(
          principal.companyId,
          requisitionId,
          requisition.rowVersion,
          "sourcing",
          "selected",
        ))
      )
        throw new ConflictError(
          "The requisition changed. Refresh and try again.",
        );
      const decision = await tx.createSelection({
        companyId: principal.companyId,
        comparisonId: comparison.id,
        selectedOfferId: primaryOffer.id,
        selectionReason: defaultReason,
        singleSourceExceptionReason: input.singleSourceExceptionReason,
        selectedByUserId: principal.userId,
      });
      const lineAwards = await tx.createSelectionLineAwards(
        resolved.map(({ award, rfqLine, offer, offerLine }) => ({
          companyId: principal.companyId,
          selectionDecisionId: decision.id,
          rfqLineId: rfqLine.id,
          winningVendorId: offer.vendorId,
          winningOfferId: offer.id,
          winningOfferLineId: offerLine.id,
          awardedQuantity: rfqLine.quantity,
          selectionReason: award.selectionReason?.trim() || awardReason,
        })),
      );
      const vendorIds = Array.from(
        new Set(resolved.map(({ offer }) => offer.vendorId)),
      );
      await createNotificationRepository(transaction).create({
        companyId: principal.companyId,
        recipientUserId: requisition.buyerUserId,
        type: "procurement.supplier_selected",
        severity: "success",
        title: "Line-level supplier selection recorded",
        message: `${requisition.requisitionNumber} was awarded across ${vendorIds.length} vendor(s) by line.`,
        link: `/procurement/requisitions/${requisitionId}`,
        targetType: "procurement_selection",
        targetId: decision.id,
        dedupKey: `supplier-selected:${comparison.id}`,
      });
      await createAuthRepository(transaction).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: "procurement.split_award_selected",
        targetType: "procurement_selection",
        targetId: decision.id,
        requestId,
        metadata: {
          administratorOverride: isAdministrator(principal),
          requisitionId,
          rfqId: rfq.id,
          primaryOfferId: primaryOffer.id,
          offerCount: offers.length,
          vendorCount: vendorIds.length,
          singleSourceException: Boolean(input.singleSourceExceptionReason),
          lineAwards: lineAwards.map((award) => ({
            awardId: award.id,
            rfqLineId: award.rfqLineId,
            vendorId: award.winningVendorId,
            offerId: award.winningOfferId,
            offerLineId: award.winningOfferLineId,
            quantity: award.awardedQuantity,
          })),
        },
      });
      return { decision, lineAwards };
    });
  }

  async listSubstitutionReviews(
    principal: AuthenticatedPrincipal,
    input: {
      search?: string;
      status?: "pending" | "approved" | "rejected";
      page: number;
      pageSize: number;
      sort:
        | "requisitionNumber"
        | "vendorName"
        | "itemName"
        | "status"
        | "updatedAt";
      direction: "asc" | "desc";
    },
  ) {
    this.assert(principal, "procurement.substitution.review");
    const result = await createProcurementRepository(
      this.database,
    ).listSubstitutionReviewQueue(principal.companyId, principal.userId, {
      ...input,
      limit: input.pageSize,
      offset: (input.page - 1) * input.pageSize,
    });
    return { ...result, page: input.page, pageSize: input.pageSize };
  }

  async getSubstitutionReview(
    principal: AuthenticatedPrincipal,
    requisitionId: string,
  ) {
    this.assert(principal, "procurement.substitution.review");
    const repository = createProcurementRepository(this.database);
    const context = await repository.findTechnicalReviewContext(
      principal.companyId,
      principal.userId,
      requisitionId,
    );
    if (!context)
      throw new NotFoundError(
        "Technical substitution review not found or outside your project assignment.",
      );
    const items = await repository.listTechnicalReviewItems(
      principal.companyId,
      requisitionId,
    );
    return {
      context,
      items,
      capabilities: { canReview: context.requisitionStatus === "sourcing" },
    };
  }

  async reviewSubstitution(
    principal: AuthenticatedPrincipal,
    requisitionId: string,
    offerLineId: string,
    input: { decision: "approved" | "rejected"; reason: string },
    requestId: string,
  ) {
    this.assert(principal, "procurement.substitution.review");
    const repository = createProcurementRepository(this.database);
    const context = await repository.findTechnicalReviewContext(
      principal.companyId,
      principal.userId,
      requisitionId,
    );
    if (!context)
      throw new NotFoundError(
        "Technical substitution review not found or outside your project assignment.",
      );
    if (context.requisitionStatus !== "sourcing")
      throw new ConflictError(
        "This sourcing comparison is no longer open for technical review.",
      );
    const line = await repository.findOfferLineForReview(
      principal.companyId,
      requisitionId,
      offerLineId,
    );
    if (!line || line.equivalence === "equivalent")
      throw new NotFoundError("Technical deviation line not found.");
    if (
      !isAdministrator(principal) &&
      line.recordedByUserId === principal.userId
    )
      throw new ForbiddenError(
        "You cannot authorize a vendor offer that you recorded.",
      );

    return this.database.transaction(async (transaction) => {
      const tx = createProcurementRepository(transaction);
      const review = await tx.createSubstitutionReview({
        companyId: principal.companyId,
        vendorOfferLineId: offerLineId,
        decision: input.decision,
        reason: input.reason,
        reviewedByUserId: principal.userId,
      });
      if (!review)
        throw new ConflictError(
          "This technical line already has an immutable engineering decision.",
        );
      for (const recipientUserId of new Set([
        context.buyerUserId,
        context.purchaseManagerUserId,
      ])) {
        if (recipientUserId === principal.userId) continue;
        await createNotificationRepository(transaction).create({
          companyId: principal.companyId,
          recipientUserId,
          type: "procurement.substitution_reviewed",
          severity: input.decision === "approved" ? "success" : "warning",
          title: `Technical substitution ${input.decision}`,
          message: `${line.vendorName} · ${line.itemName} was ${input.decision} for ${context.requisitionNumber}.`,
          link: `/procurement/requisitions/${requisitionId}`,
          targetType: "procurement_substitution_review",
          targetId: review.id,
          dedupKey: `procurement-substitution-reviewed:${review.id}:${recipientUserId}`,
        });
      }
      await createAuthRepository(transaction).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: `procurement.substitution_${input.decision}`,
        targetType: "vendor_offer_line",
        targetId: offerLineId,
        requestId,
        metadata: {
          administratorOverride: isAdministrator(principal),
          requisitionId,
          decision: input.decision,
          reason: input.reason,
          vendorName: line.vendorName,
          itemName: line.itemName,
        },
      });
      return review;
    });
  }

  private hasCompanyFulfillmentVisibility(
    principal: AuthenticatedPrincipal,
  ): boolean {
    if (isAdministrator(principal)) return true;
    return (
      hasPermission(principal, "procurement.sourcing.read") ||
      hasPermission(principal, "procurement.requisition.create") ||
      hasPermission(principal, "inventory.dispatch.execute") ||
      hasPermission(principal, "inventory.warehouse.manage") ||
      hasPermission(principal, "inventory.receipt.post")
    );
  }

  async listAcceptedQuotations(principal: AuthenticatedPrincipal) {
    if (
      !hasPermission(principal, "procurement.sourcing.read") &&
      !hasPermission(principal, "procurement.requisition.create") &&
      !hasPermission(principal, "inventory.request.create") &&
      !isAdministrator(principal)
    ) {
      throw new ForbiddenError();
    }
    const companyWide = this.hasCompanyFulfillmentVisibility(principal);
    const showCommercial =
      canViewCommercialFields(principal) ||
      hasPermission(principal, "engineering.quotation.read");

    const rows = await this.database
      .select({
        quotationRevisionId: quotationRevisions.id,
        quotationId: quotations.id,
        quotationNumber: quotations.quotationNumber,
        revisionNumber: quotationRevisions.revisionNumber,
        title: quotationRevisions.title,
        customerName: customers.displayName,
        grandTotal: quotationRevisions.grandTotal,
        currency: quotationRevisions.currency,
        acceptedAt: projectCommercialBaselines.acceptedAt,
        projectId: projects.id,
        projectNumber: projects.projectNumber,
        projectTitle: projects.title,
      })
      .from(projectCommercialBaselines)
      .innerJoin(
        projects,
        eq(projects.id, projectCommercialBaselines.projectId),
      )
      .innerJoin(customers, eq(customers.id, projects.customerId))
      .innerJoin(
        quotationRevisions,
        eq(
          quotationRevisions.id,
          projectCommercialBaselines.quotationRevisionId,
        ),
      )
      .innerJoin(quotations, eq(quotations.id, quotationRevisions.quotationId))
      .where(
        and(
          eq(projectCommercialBaselines.companyId, principal.companyId),
          eq(quotationRevisions.status, "accepted"),
          companyWide
            ? sql`true`
            : sql`exists (
                select 1 from project_members pm
                where pm.company_id = ${principal.companyId}
                  and pm.project_id = ${projects.id}
                  and pm.user_id = ${principal.userId}
              )`,
        ),
      )
      .orderBy(desc(projectCommercialBaselines.acceptedAt));

    return rows.map((row) => ({
      ...row,
      grandTotal: showCommercial ? row.grandTotal : null,
    }));
  }

  private async computeQuotationFulfillmentContext(
    tx: DatabaseExecutor,
    companyId: string,
    projectId: string,
    quotationRevisionId: string,
    itemScopeCounts: Map<string, number>,
  ) {
    const siteReturnRows = await tx
      .select({
        itemId: siteReturnLines.itemId,
        brandOfferingId: siteReturnLines.brandOfferingId,
        quantity: siteReturnLines.quantity,
        returnCondition: siteReturnLines.returnCondition,
      })
      .from(siteReturnLines)
      .innerJoin(siteReturns, eq(siteReturns.id, siteReturnLines.siteReturnId))
      .where(
        and(
          eq(siteReturns.companyId, companyId),
          eq(siteReturns.projectId, projectId),
          eq(siteReturns.status, "accepted"),
        ),
      );
    const usableReturnedByExactKey = new Map<string, Decimal>();
    const usableReturnedByItem = new Map<string, Decimal>();
    const damagedReturnedByExactKey = new Map<string, Decimal>();
    const damagedReturnedByItem = new Map<string, Decimal>();
    for (const ret of siteReturnRows) {
      const key = `${ret.itemId}:${ret.brandOfferingId ?? ""}`;
      if (ret.returnCondition === "damaged") {
        damagedReturnedByExactKey.set(
          key,
          (damagedReturnedByExactKey.get(key) ?? new Decimal(0)).plus(ret.quantity),
        );
        if (!ret.brandOfferingId) {
          damagedReturnedByItem.set(
            ret.itemId,
            (damagedReturnedByItem.get(ret.itemId) ?? new Decimal(0)).plus(ret.quantity),
          );
        }
      } else {
        usableReturnedByExactKey.set(
          key,
          (usableReturnedByExactKey.get(key) ?? new Decimal(0)).plus(ret.quantity),
        );
        if (!ret.brandOfferingId) {
          usableReturnedByItem.set(
            ret.itemId,
            (usableReturnedByItem.get(ret.itemId) ?? new Decimal(0)).plus(ret.quantity),
          );
        }
      }
    }

    const openReqRows = await tx
      .select({
        reqLineId: procurementRequisitionLines.id,
        quotationLineId: procurementRequisitionLines.quotationLineId,
        variationLineId: procurementRequisitionLines.variationLineId,
        projectAllocationQty: procurementRequisitionLines.projectAllocationQty,
        linkedPoId: purchaseOrderLines.id,
        linkedPoStatus: purchaseOrders.status,
      })
      .from(procurementRequisitionLines)
      .innerJoin(
        procurementRequisitions,
        eq(procurementRequisitions.id, procurementRequisitionLines.requisitionId),
      )
      .leftJoin(
        purchaseOrderLines,
        eq(purchaseOrderLines.requisitionLineId, procurementRequisitionLines.id),
      )
      .leftJoin(
        purchaseOrders,
        eq(purchaseOrders.id, purchaseOrderLines.purchaseOrderId),
      )
      .where(
        and(
          eq(procurementRequisitions.companyId, companyId),
          eq(procurementRequisitions.quotationRevisionId, quotationRevisionId),
          eq(procurementRequisitions.requestCategory, "boq_scope"),
          inArray(procurementRequisitions.status, [
            "pending_approval",
            "open",
            "sourcing",
            "selected",
          ]),
        ),
      );
    const openReqProjectByQLine = new Map<string, Decimal>();
    const openReqProjectByVLine = new Map<string, Decimal>();
    const seenOpenReqLineIds = new Set<string>();
    for (const req of openReqRows) {
      if (seenOpenReqLineIds.has(req.reqLineId)) continue;
      const hasActivePo =
        Boolean(req.linkedPoId) && req.linkedPoStatus !== "cancelled";
      seenOpenReqLineIds.add(req.reqLineId);
      if (!hasActivePo) {
        if (req.quotationLineId) {
          openReqProjectByQLine.set(
            req.quotationLineId,
            (openReqProjectByQLine.get(req.quotationLineId) ?? new Decimal(0)).plus(
              req.projectAllocationQty,
            ),
          );
        } else if (req.variationLineId) {
          openReqProjectByVLine.set(
            req.variationLineId,
            (openReqProjectByVLine.get(req.variationLineId) ?? new Decimal(0)).plus(
              req.projectAllocationQty,
            ),
          );
        }
      }
    }

    const getReturnedQuantities = (itemId: string, offeringId: string | null) => {
      const exactKey = `${itemId}:${offeringId ?? ""}`;
      const isUniqueScope = (itemScopeCounts.get(itemId) ?? 0) === 1;
      const usable =
        usableReturnedByExactKey.get(exactKey) ??
        (isUniqueScope
          ? (usableReturnedByItem.get(itemId) ?? new Decimal(0))
          : new Decimal(0));
      const damaged =
        damagedReturnedByExactKey.get(exactKey) ??
        (isUniqueScope
          ? (damagedReturnedByItem.get(itemId) ?? new Decimal(0))
          : new Decimal(0));
      return { usable, damaged, total: usable.plus(damaged) };
    };

    const getReturnedQty = (itemId: string, offeringId: string | null) =>
      getReturnedQuantities(itemId, offeringId).total;

    return { openReqProjectByQLine, openReqProjectByVLine, getReturnedQuantities, getReturnedQty };
  }

  private async computeQuotationLineMetrics(
    tx: DatabaseExecutor,
    companyId: string,
    line: {
      id: string | null;
      variationLineIds?: string[];
      quantity: string;
      offeringId: string | null;
      itemId: string;
    },
    returnedToStore: { usable: Decimal; damaged: Decimal; total: Decimal },
    alreadyInRequisitionsQty: Decimal,
  ) {
    const quoted = Decimal.max(new Decimal(0), new Decimal(line.quantity));

    const vIds = (line.variationLineIds ?? []).filter(Boolean);
    const mirFilter =
      line.id && vIds.length > 0
        ? or(
            eq(materialIssueRequestLines.quotationLineId, line.id),
            inArray(materialIssueRequestLines.variationLineId, vIds),
          )
        : line.id
          ? eq(materialIssueRequestLines.quotationLineId, line.id)
          : inArray(materialIssueRequestLines.variationLineId, vIds);

    const dcFilter =
      line.id && vIds.length > 0
        ? or(
            eq(materialIssueRequestLines.quotationLineId, line.id),
            inArray(materialIssueRequestLines.variationLineId, vIds),
          )
        : line.id
          ? eq(materialIssueRequestLines.quotationLineId, line.id)
          : inArray(materialIssueRequestLines.variationLineId, vIds);

    const poFilter =
      line.id && vIds.length > 0
        ? or(
            eq(purchaseOrderLines.quotationLineId, line.id),
            inArray(purchaseOrderLines.variationLineId, vIds),
          )
        : line.id
          ? eq(purchaseOrderLines.quotationLineId, line.id)
          : inArray(purchaseOrderLines.variationLineId, vIds);

    const mirRows = await tx
      .select({
        requestedQty: materialIssueRequestLines.requestedQty,
        reservedQty: materialIssueRequestLines.reservedQty,
        dispatchedQty: materialIssueRequestLines.dispatchedQty,
        directFulfilledQty: materialIssueRequestLines.directFulfilledQty,
        mirStatus: materialIssueRequests.status,
      })
      .from(materialIssueRequestLines)
      .innerJoin(
        materialIssueRequests,
        eq(materialIssueRequests.id, materialIssueRequestLines.mirId),
      )
      .where(
        and(
          eq(materialIssueRequestLines.companyId, companyId),
          mirFilter,
          ne(materialIssueRequests.status, "cancelled"),
        ),
      );
    const alreadyRequested = mirRows.reduce(
      (sum, r) => sum.plus(r.requestedQty),
      new Decimal(0),
    );
    const alreadyDispatched = mirRows.reduce(
      (sum, r) => sum.plus(r.dispatchedQty),
      new Decimal(0),
    );
    const coveredByStoreMirs = mirRows.reduce((sum, r) => {
      if (r.mirStatus === "short_closed") {
        return sum.plus(r.dispatchedQty ?? "0");
      }
      const reserved = new Decimal(r.reservedQty ?? r.dispatchedQty ?? "0");
      const dispatched = new Decimal(r.dispatchedQty ?? "0");
      return sum.plus(Decimal.max(reserved, dispatched));
    }, new Decimal(0));
    const awaitingStockMirQty = mirRows.reduce((sum, r) => {
      if (r.mirStatus === "short_closed") {
        return sum;
      }
      const reserved = new Decimal(r.reservedQty ?? r.dispatchedQty ?? "0");
      const dispatched = new Decimal(r.dispatchedQty ?? "0");
      const directFulfilled = new Decimal(r.directFulfilledQty ?? "0");
      const unreservedWait = Decimal.max(
        new Decimal(0),
        new Decimal(r.requestedQty)
          .minus(Decimal.max(reserved, dispatched))
          .minus(directFulfilled),
      );
      return sum.plus(unreservedWait);
    }, new Decimal(0));

    const dcRows = await tx
      .select({
        dcStatus: deliveryChallans.status,
        dispatchedQty: deliveryChallanLines.dispatchedQty,
        qty: deliveryChallanLines.verifiedReceivedQty,
        damagedOrShortQty: deliveryChallanLines.damagedOrShortQty,
      })
      .from(deliveryChallanLines)
      .innerJoin(
        deliveryChallans,
        eq(deliveryChallans.id, deliveryChallanLines.dcId),
      )
      .innerJoin(
        materialIssueRequestLines,
        eq(materialIssueRequestLines.id, deliveryChallanLines.mirLineId),
      )
      .where(
        and(
          eq(deliveryChallanLines.companyId, companyId),
          eq(deliveryChallanLines.mirLineId, materialIssueRequestLines.id),
          dcFilter,
          ne(deliveryChallans.status, "cancelled"),
        ),
      );
    const verifiedFromDc = dcRows.reduce(
      (sum, r) => sum.plus(r.qty ?? "0"),
      new Decimal(0),
    );
    const dcInTransitQty = dcRows.reduce((sum, r) => {
      if (r.dcStatus === "dispatched") {
        return sum.plus(r.dispatchedQty ?? "0");
      }
      if (!r.dcStatus) {
        return sum.plus(
          Decimal.max(
            new Decimal(0),
            new Decimal(r.dispatchedQty ?? "0").minus(r.qty ?? "0"),
          ),
        );
      }
      return sum;
    }, new Decimal(0));
    const dcDisputedQty = dcRows.reduce((sum, r) => {
      if (r.dcStatus === "discrepancy_pending") {
        return sum.plus(r.damagedOrShortQty ?? "0");
      }
      return sum;
    }, new Decimal(0));

    const poRows = await tx
      .select({
        qty: purchaseOrderLines.projectAllocationQty,
        allocatedReceived: purchaseOrderLines.allocatedReceivedQty,
        shortClosed: purchaseOrderLines.shortClosedQuantity,
        destinationType: purchaseOrderLines.destinationType,
        poStatus: purchaseOrders.status,
      })
      .from(purchaseOrderLines)
      .innerJoin(
        purchaseOrders,
        eq(purchaseOrders.id, purchaseOrderLines.purchaseOrderId),
      )
      .where(
        and(
          eq(purchaseOrderLines.companyId, companyId),
          poFilter,
          inArray(purchaseOrders.status, [
            "pending_approval",
            "approved",
            "issued",
            "partially_delivered",
            "delivered",
            "short_closed",
          ]),
        ),
      );
    const alreadyOrdered = poRows.reduce((sum, r) => {
      const effectiveQty =
        r.poStatus === "short_closed"
          ? Decimal.max(new Decimal(0), new Decimal(r.qty).minus(r.shortClosed ?? "0"))
          : new Decimal(r.qty);
      return sum.plus(effectiveQty);
    }, new Decimal(0));
    const openPoProjectRemainingQty = poRows.reduce((sum, r) => {
      if (
        r.poStatus === "pending_approval" ||
        r.poStatus === "approved" ||
        r.poStatus === "issued" ||
        r.poStatus === "partially_delivered"
      ) {
        return sum.plus(
          Decimal.max(
            new Decimal(0),
            new Decimal(r.qty)
              .minus(r.allocatedReceived ?? "0")
              .minus(r.shortClosed ?? "0"),
          ),
        );
      }
      return sum;
    }, new Decimal(0));
    const directToSiteVerified = poRows
      .filter((r) => r.destinationType === "direct_to_site")
      .reduce((sum, r) => sum.plus(r.allocatedReceived ?? "0"), new Decimal(0));

    const grossVerified = verifiedFromDc.plus(directToSiteVerified);
    const alreadyVerified = Decimal.max(
      new Decimal(0),
      grossVerified.minus(returnedToStore.total),
    );
    const effectiveDeliveredForReopen = Decimal.max(
      new Decimal(0),
      grossVerified.minus(returnedToStore.usable),
    );
    const hasExplicitDcBreakdown = dcRows.some((r) => Boolean(r.dcStatus));
    const inTransitFromStoreQty = hasExplicitDcBreakdown
      ? dcInTransitQty
      : Decimal.max(new Decimal(0), alreadyDispatched.minus(verifiedFromDc));
    const reservedInMirQty = Decimal.max(
      new Decimal(0),
      coveredByStoreMirs.minus(alreadyDispatched),
    );

    const mirRequestableQty = Decimal.max(
      new Decimal(0),
      quoted
        .minus(effectiveDeliveredForReopen)
        .minus(inTransitFromStoreQty)
        .minus(dcDisputedQty)
        .minus(reservedInMirQty)
        .minus(awaitingStockMirQty),
    );
    const remaining = Decimal.max(
      new Decimal(0),
      quoted
        .minus(effectiveDeliveredForReopen)
        .minus(inTransitFromStoreQty)
        .minus(dcDisputedQty)
        .minus(reservedInMirQty)
        .minus(openPoProjectRemainingQty)
        .minus(alreadyInRequisitionsQty),
    );

    return {
      quoted,
      alreadyRequested,
      alreadyDispatched,
      awaitingStockMirQty,
      reservedInMirQty,
      inTransitFromStoreQty,
      dcDisputedQty,
      alreadyVerified,
      alreadyOrdered,
      openPoProjectRemainingQty,
      alreadyInRequisitionsQty,
      mirRequestableQty,
      remaining,
    };
  }

  async getFulfillmentPlan(
    principal: AuthenticatedPrincipal,
    quotationRevisionId: string,
    warehouseId: string,
  ) {
    if (
      !hasPermission(principal, "procurement.sourcing.read") &&
      !hasPermission(principal, "procurement.requisition.create") &&
      !hasPermission(principal, "inventory.request.create") &&
      !isAdministrator(principal)
    ) {
      throw new ForbiddenError();
    }
    const companyWide = this.hasCompanyFulfillmentVisibility(principal);
    return this.database.transaction(async (tx) => {
      const [revision] = await tx
        .select({ revision: quotationRevisions, quotation: quotations })
        .from(quotationRevisions)
        .innerJoin(
          quotations,
          eq(quotations.id, quotationRevisions.quotationId),
        )
        .where(
          and(
            eq(quotationRevisions.companyId, principal.companyId),
            eq(quotationRevisions.id, quotationRevisionId),
            eq(quotationRevisions.status, "accepted"),
          ),
        )
        .limit(1);
      if (!revision)
        throw new NotFoundError("Accepted quotation revision not found.");

      const projectCommercial = await tx
        .select({
          projectId: projectCommercialBaselines.projectId,
          projectTitle: projects.title,
          projectNumber: projects.projectNumber,
        })
        .from(projectCommercialBaselines)
        .innerJoin(
          projects,
          eq(projects.id, projectCommercialBaselines.projectId),
        )
        .where(
          and(
            eq(projectCommercialBaselines.companyId, principal.companyId),
            eq(
              projectCommercialBaselines.quotationRevisionId,
              quotationRevisionId,
            ),
          ),
        )
        .limit(1);
      if (!projectCommercial[0])
        throw new ConflictError(
          "This accepted quotation has no project commercial baseline.",
        );

      const projectId = projectCommercial[0].projectId;
      if (!companyWide) {
        const [member] = await tx
          .select({ userId: projectMembers.userId })
          .from(projectMembers)
          .where(
            and(
              eq(projectMembers.companyId, principal.companyId),
              eq(projectMembers.projectId, projectId),
              eq(projectMembers.userId, principal.userId),
            ),
          )
          .limit(1);
        if (!member) {
          throw new ForbiddenError(
            "Forbidden: you do not have active assigned project access for this quotation.",
          );
        }
      }

      const [whRow] = await tx
        .select({
          id: warehouses.id,
          name: warehouses.name,
          code: warehouses.code,
        })
        .from(warehouses)
        .where(
          and(
            eq(warehouses.companyId, principal.companyId),
            eq(warehouses.id, warehouseId),
          ),
        )
        .limit(1);
      if (!whRow) throw new NotFoundError("Warehouse not found.");

      const [mainLocation] = await tx
        .select({ id: stockLocations.id })
        .from(stockLocations)
        .where(
          and(
            eq(stockLocations.companyId, principal.companyId),
            eq(stockLocations.warehouseId, warehouseId),
            eq(stockLocations.locationType, "main"),
          ),
        )
        .limit(1);
      if (!mainLocation)
        throw new NotFoundError("Main warehouse location not found.");

      const lines = await tx
        .select({
          quotationLine: quotationLines,
          boqLine: boqLines,
          brandName: brands.name,
        })
        .from(quotationLines)
        .innerJoin(boqLines, eq(boqLines.id, quotationLines.boqLineId))
        .leftJoin(
          itemBrandOfferings,
          eq(itemBrandOfferings.id, quotationLines.offeringId),
        )
        .leftJoin(brands, eq(brands.id, itemBrandOfferings.brandId))
        .where(
          and(
            eq(quotationLines.companyId, principal.companyId),
            eq(quotationLines.quotationRevisionId, quotationRevisionId),
          ),
        )
        .orderBy(quotationLines.sortOrder, quotationLines.id);

      const itemScopeCounts = new Map<string, number>();
      for (const row of lines) {
        itemScopeCounts.set(
          row.boqLine.itemId,
          (itemScopeCounts.get(row.boqLine.itemId) ?? 0) + 1,
        );
      }
      const { openReqProjectByQLine, openReqProjectByVLine, getReturnedQuantities } =
        await this.computeQuotationFulfillmentContext(
          tx,
          principal.companyId,
          projectId,
          quotationRevisionId,
          itemScopeCounts,
        );

      const approvedVarRows = await tx
        .select({
          variationLineId: projectVariationLines.id,
          itemId: projectVariationLines.itemId,
          brandOfferingId: projectVariationLines.brandOfferingId,
          unitId: sql<string>`coalesce(${projectVariationLines.unitId}, ${items.unitId})`,
          quantity: projectVariationLines.quantity,
          itemCode: items.code,
          itemName: items.name,
          itemSpecification: items.specification,
          unitSymbol: units.symbol,
          brandName: brands.name,
        })
        .from(projectVariationLines)
        .innerJoin(
          projectVariations,
          eq(projectVariations.id, projectVariationLines.variationId),
        )
        .innerJoin(items, eq(items.id, projectVariationLines.itemId))
        .innerJoin(
          units,
          eq(units.id, sql`coalesce(${projectVariationLines.unitId}, ${items.unitId})`),
        )
        .leftJoin(
          itemBrandOfferings,
          eq(itemBrandOfferings.id, projectVariationLines.brandOfferingId),
        )
        .leftJoin(brands, eq(brands.id, itemBrandOfferings.brandId))
        .where(
          and(
            eq(projectVariations.companyId, principal.companyId),
            eq(projectVariations.projectId, projectId),
            eq(projectVariations.status, "customer_approved"),
          ),
        )
        .orderBy(asc(projectVariationLines.lineNumber), asc(projectVariationLines.id));

      const qLineByScope = new Map<string, string>();
      for (const row of lines) {
        const k = boqScopeKey(row.boqLine.itemId, row.quotationLine.offeringId ?? null);
        if (!qLineByScope.has(k)) qLineByScope.set(k, row.quotationLine.id);
      }
      const variationDeltaByQLine = new Map<string, Decimal>();
      const variationOnlyScopes = new Map<
        string,
        {
          variationLineIds: string[];
          primaryVariationLineId: string;
          itemId: string;
          brandOfferingId: string | null;
          unitId: string;
          itemCode: string;
          itemName: string;
          specification: string;
          unitSymbol: string;
          brandName: string | null;
          quantity: Decimal;
        }
      >();
      for (const vRow of approvedVarRows) {
        const exactKey = boqScopeKey(vRow.itemId, vRow.brandOfferingId ?? null);
        let matchedQLineId = qLineByScope.get(exactKey) ?? null;
        if (!matchedQLineId && !vRow.brandOfferingId && (itemScopeCounts.get(vRow.itemId) ?? 0) === 1) {
          const singleRow = lines.find((l) => l.boqLine.itemId === vRow.itemId);
          matchedQLineId = singleRow?.quotationLine.id ?? null;
        }
        if (matchedQLineId) {
          variationDeltaByQLine.set(
            matchedQLineId,
            (variationDeltaByQLine.get(matchedQLineId) ?? new Decimal(0)).plus(vRow.quantity),
          );
        } else {
          const existingVar = variationOnlyScopes.get(exactKey);
          if (existingVar) {
            existingVar.variationLineIds.push(vRow.variationLineId);
            existingVar.quantity = existingVar.quantity.plus(vRow.quantity);
          } else {
            variationOnlyScopes.set(exactKey, {
              variationLineIds: [vRow.variationLineId],
              primaryVariationLineId: vRow.variationLineId,
              itemId: vRow.itemId,
              brandOfferingId: vRow.brandOfferingId ?? null,
              unitId: vRow.unitId,
              itemCode: vRow.itemCode,
              itemName: vRow.itemName,
              specification: vRow.itemSpecification ?? vRow.itemName,
              unitSymbol: vRow.unitSymbol,
              brandName: vRow.brandName ?? null,
              quantity: new Decimal(vRow.quantity),
            });
          }
        }
      }

      const planLines = [];
      for (const row of lines) {
        const line = row.quotationLine;
        const boqLine = row.boqLine;
        const returnedQuantities = getReturnedQuantities(
          boqLine.itemId,
          line.offeringId,
        );
        const returnedToStoreQty = returnedQuantities.total;
        const variationApprovedQty =
          variationDeltaByQLine.get(line.id) ?? new Decimal(0);
        const effectiveApprovedQty = Decimal.max(
          new Decimal(0),
          new Decimal(line.quantity).plus(variationApprovedQty),
        );
        const {
          quoted,
          alreadyRequested,
          alreadyDispatched,
          awaitingStockMirQty,
          reservedInMirQty,
          inTransitFromStoreQty,
          dcDisputedQty,
          alreadyVerified,
          alreadyOrdered,
          openPoProjectRemainingQty,
          alreadyInRequisitionsQty,
          mirRequestableQty,
          remaining,
        } = await this.computeQuotationLineMetrics(
          tx,
          principal.companyId,
          {
            id: line.id,
            quantity: effectiveApprovedQty.toFixed(4),
            offeringId: line.offeringId,
            itemId: boqLine.itemId,
          },
          returnedQuantities,
          openReqProjectByQLine.get(line.id) ?? new Decimal(0),
        );

        const balanceRows = await tx
          .select({
            onHand: stockBalances.quantityOnHand,
            reserved: stockBalances.quantityReserved,
          })
          .from(stockBalances)
          .where(
            and(
              eq(stockBalances.companyId, principal.companyId),
              eq(stockBalances.warehouseId, warehouseId),
              eq(stockBalances.locationId, mainLocation.id),
              eq(stockBalances.itemId, boqLine.itemId),
              line.offeringId
                ? eq(stockBalances.brandOfferingId, line.offeringId)
                : isNull(stockBalances.brandOfferingId),
            ),
          )
          .limit(1);
        const onHand = new Decimal(balanceRows[0]?.onHand ?? "0");
        const reserved = new Decimal(balanceRows[0]?.reserved ?? "0");
        const free = Decimal.max(new Decimal(0), onHand.minus(reserved));

        const incomingRows = await tx
          .select({
            qty: purchaseOrderLines.storeReplenishmentQty,
            received: purchaseOrderLines.storeReceivedQty,
          })
          .from(purchaseOrderLines)
          .innerJoin(
            purchaseOrders,
            eq(purchaseOrders.id, purchaseOrderLines.purchaseOrderId),
          )
          .where(
            and(
              eq(purchaseOrderLines.companyId, principal.companyId),
              eq(purchaseOrderLines.itemId, boqLine.itemId),
              line.offeringId
                ? eq(purchaseOrderLines.brandOfferingId, line.offeringId)
                : isNull(purchaseOrderLines.brandOfferingId),
              inArray(purchaseOrders.status, [
                "pending_approval",
                "approved",
                "issued",
                "partially_delivered",
              ]),
            ),
          );
        const incoming = incomingRows.reduce(
          (sum, r) =>
            sum.plus(
              Decimal.max(new Decimal(0), new Decimal(r.qty).minus(r.received)),
            ),
          new Decimal(0),
        );

        const threshold = await tx
          .select()
          .from(warehouseItemThresholds)
          .where(
            and(
              eq(warehouseItemThresholds.companyId, principal.companyId),
              eq(warehouseItemThresholds.warehouseId, warehouseId),
              eq(warehouseItemThresholds.itemId, boqLine.itemId),
              line.offeringId
                ? eq(warehouseItemThresholds.brandOfferingId, line.offeringId)
                : isNull(warehouseItemThresholds.brandOfferingId),
            ),
          )
          .limit(1);
        const minStock = new Decimal(threshold[0]?.minStock ?? "0");
        const maxStock = new Decimal(threshold[0]?.maxStock ?? "0");

        const suggestedIssue = Decimal.min(
          Decimal.min(remaining, mirRequestableQty),
          free,
        );
        const shortage = Decimal.max(
          new Decimal(0),
          remaining.minus(suggestedIssue),
        );
        const projectedStore = free.minus(suggestedIssue).plus(incoming);
        const replenishment =
          maxStock.gt(0) && projectedStore.lt(maxStock)
            ? Decimal.max(new Decimal(0), maxStock.minus(projectedStore))
            : new Decimal(0);

        planLines.push({
          quotationLineId: line.id,
          variationLineId: null as string | null,
          isVariationOnly: false,
          parentLineId: line.parentLineId ?? null,
          lineVisibility: (line.lineVisibility as "customer" | "internal_bundled") ?? "customer",
          bundlePricingMode: (line.bundlePricingMode as "rollup_children" | "lump_sum_parent") ?? "rollup_children",
          itemId: boqLine.itemId,
          itemCode: line.itemCodeSnapshot,
          itemName: line.itemNameSnapshot,
          brandOfferingId: line.offeringId,
          brandName: row.brandName ?? null,
          unitId: boqLine.unitId,
          unitSymbol: line.unitSymbolSnapshot,
          baseQuotedQty: new Decimal(line.quantity).toFixed(4),
          variationApprovedQty: variationApprovedQty.toFixed(4),
          quotedQty: quoted.toFixed(4),
          alreadyRequestedFromStoreQty: alreadyRequested.toFixed(4),
          awaitingStockMirQty: awaitingStockMirQty.toFixed(4),
          reservedInMirQty: reservedInMirQty.toFixed(4),
          inTransitFromStoreQty: inTransitFromStoreQty.toFixed(4),
          disputedDeliveryQty: dcDisputedQty.toFixed(4),
          returnedToStoreQty: returnedToStoreQty.toFixed(4),
          alreadyDispatchedQty: alreadyDispatched.toFixed(4),
          alreadyVerifiedAtSiteQty: alreadyVerified.toFixed(4),
          alreadyOrderedForProjectQty: alreadyOrdered.toFixed(4),
          openPoProjectRemainingQty: openPoProjectRemainingQty.toFixed(4),
          alreadyInRequisitionsQty: alreadyInRequisitionsQty.toFixed(4),
          mirRequestableQty: mirRequestableQty.toFixed(4),
          remainingProjectNeed: remaining.toFixed(4),
          warehouseOnHand: onHand.toFixed(4),
          warehouseReserved: reserved.toFixed(4),
          freeAvailable: free.toFixed(4),
          incomingStoreOpenPoQty: incoming.toFixed(4),
          minStock: minStock.toFixed(4),
          maxStock: maxStock.toFixed(4),
          suggestedStoreIssueQty: suggestedIssue.toFixed(4),
          projectShortageQty: shortage.toFixed(4),
          projectedStoreAfterIssue: projectedStore.toFixed(4),
          suggestedStoreReplenishmentQty: replenishment.toFixed(4),
          suggestedTotalPoQty: shortage.plus(replenishment).toFixed(4),
        });
      }

      for (const vScope of variationOnlyScopes.values()) {
        if (vScope.quantity.lte(0)) continue;
        const returnedQuantities = getReturnedQuantities(
          vScope.itemId,
          vScope.brandOfferingId,
        );
        const returnedToStoreQty = returnedQuantities.total;
        const openReqForVar = vScope.variationLineIds.reduce(
          (sum, vId) => sum.plus(openReqProjectByVLine.get(vId) ?? 0),
          new Decimal(0),
        );
        const {
          quoted,
          alreadyRequested,
          alreadyDispatched,
          awaitingStockMirQty,
          reservedInMirQty,
          inTransitFromStoreQty,
          dcDisputedQty,
          alreadyVerified,
          alreadyOrdered,
          openPoProjectRemainingQty,
          alreadyInRequisitionsQty,
          mirRequestableQty,
          remaining,
        } = await this.computeQuotationLineMetrics(
          tx,
          principal.companyId,
          {
            id: null,
            variationLineIds: vScope.variationLineIds,
            quantity: vScope.quantity.toFixed(4),
            offeringId: vScope.brandOfferingId,
            itemId: vScope.itemId,
          },
          returnedQuantities,
          openReqForVar,
        );

        const balanceRows = await tx
          .select({
            onHand: stockBalances.quantityOnHand,
            reserved: stockBalances.quantityReserved,
          })
          .from(stockBalances)
          .where(
            and(
              eq(stockBalances.companyId, principal.companyId),
              eq(stockBalances.warehouseId, warehouseId),
              eq(stockBalances.locationId, mainLocation.id),
              eq(stockBalances.itemId, vScope.itemId),
              vScope.brandOfferingId
                ? eq(stockBalances.brandOfferingId, vScope.brandOfferingId)
                : isNull(stockBalances.brandOfferingId),
            ),
          )
          .limit(1);
        const onHand = new Decimal(balanceRows[0]?.onHand ?? "0");
        const reserved = new Decimal(balanceRows[0]?.reserved ?? "0");
        const free = Decimal.max(new Decimal(0), onHand.minus(reserved));

        const incomingRows = await tx
          .select({
            qty: purchaseOrderLines.storeReplenishmentQty,
            received: purchaseOrderLines.storeReceivedQty,
          })
          .from(purchaseOrderLines)
          .innerJoin(
            purchaseOrders,
            eq(purchaseOrders.id, purchaseOrderLines.purchaseOrderId),
          )
          .where(
            and(
              eq(purchaseOrderLines.companyId, principal.companyId),
              eq(purchaseOrderLines.itemId, vScope.itemId),
              vScope.brandOfferingId
                ? eq(purchaseOrderLines.brandOfferingId, vScope.brandOfferingId)
                : isNull(purchaseOrderLines.brandOfferingId),
              inArray(purchaseOrders.status, [
                "pending_approval",
                "approved",
                "issued",
                "partially_delivered",
              ]),
            ),
          );
        const incoming = incomingRows.reduce(
          (sum, r) =>
            sum.plus(
              Decimal.max(new Decimal(0), new Decimal(r.qty).minus(r.received)),
            ),
          new Decimal(0),
        );

        const threshold = await tx
          .select()
          .from(warehouseItemThresholds)
          .where(
            and(
              eq(warehouseItemThresholds.companyId, principal.companyId),
              eq(warehouseItemThresholds.warehouseId, warehouseId),
              eq(warehouseItemThresholds.itemId, vScope.itemId),
              vScope.brandOfferingId
                ? eq(warehouseItemThresholds.brandOfferingId, vScope.brandOfferingId)
                : isNull(warehouseItemThresholds.brandOfferingId),
            ),
          )
          .limit(1);
        const minStock = new Decimal(threshold[0]?.minStock ?? "0");
        const maxStock = new Decimal(threshold[0]?.maxStock ?? "0");
        const suggestedIssue = Decimal.min(
          Decimal.min(remaining, mirRequestableQty),
          free,
        );
        const shortage = Decimal.max(
          new Decimal(0),
          remaining.minus(suggestedIssue),
        );
        const projectedStore = free.minus(suggestedIssue).plus(incoming);
        const replenishment =
          maxStock.gt(0) && projectedStore.lt(maxStock)
            ? Decimal.max(new Decimal(0), maxStock.minus(projectedStore))
            : new Decimal(0);

        planLines.push({
          quotationLineId: null,
          variationLineId: vScope.primaryVariationLineId,
          isVariationOnly: true,
          parentLineId: null,
          lineVisibility: "customer" as const,
          bundlePricingMode: "rollup_children" as const,
          itemId: vScope.itemId,
          itemCode: vScope.itemCode,
          itemName: vScope.itemName,
          brandOfferingId: vScope.brandOfferingId,
          brandName: vScope.brandName,
          unitId: vScope.unitId,
          unitSymbol: vScope.unitSymbol,
          baseQuotedQty: "0.0000",
          variationApprovedQty: vScope.quantity.toFixed(4),
          quotedQty: quoted.toFixed(4),
          alreadyRequestedFromStoreQty: alreadyRequested.toFixed(4),
          awaitingStockMirQty: awaitingStockMirQty.toFixed(4),
          reservedInMirQty: reservedInMirQty.toFixed(4),
          inTransitFromStoreQty: inTransitFromStoreQty.toFixed(4),
          disputedDeliveryQty: dcDisputedQty.toFixed(4),
          returnedToStoreQty: returnedToStoreQty.toFixed(4),
          alreadyDispatchedQty: alreadyDispatched.toFixed(4),
          alreadyVerifiedAtSiteQty: alreadyVerified.toFixed(4),
          alreadyOrderedForProjectQty: alreadyOrdered.toFixed(4),
          openPoProjectRemainingQty: openPoProjectRemainingQty.toFixed(4),
          alreadyInRequisitionsQty: alreadyInRequisitionsQty.toFixed(4),
          mirRequestableQty: mirRequestableQty.toFixed(4),
          remainingProjectNeed: remaining.toFixed(4),
          warehouseOnHand: onHand.toFixed(4),
          warehouseReserved: reserved.toFixed(4),
          freeAvailable: free.toFixed(4),
          incomingStoreOpenPoQty: incoming.toFixed(4),
          minStock: minStock.toFixed(4),
          maxStock: maxStock.toFixed(4),
          suggestedStoreIssueQty: suggestedIssue.toFixed(4),
          projectShortageQty: shortage.toFixed(4),
          projectedStoreAfterIssue: projectedStore.toFixed(4),
          suggestedStoreReplenishmentQty: replenishment.toFixed(4),
          suggestedTotalPoQty: shortage.plus(replenishment).toFixed(4),
        });
      }

      return {
        quotationRevisionId,
        quotationNumber: revision.quotation.quotationNumber,
        projectId,
        projectNumber: projectCommercial[0]!.projectNumber,
        projectTitle: projectCommercial[0]!.projectTitle,
        warehouseId,
        warehouseName: whRow.name,
        lines: planLines,
      };
    });
  }

  private async resolveDistinctPurchaseManager(
    tx: DatabaseExecutor,
    principal: AuthenticatedPrincipal,
    requestedManagerId?: string,
    projectId?: string,
  ): Promise<string> {
    const companyId = principal.companyId;
    const buyerUserId = principal.userId;
    const allowSelf = isAdministrator(principal);

    if (requestedManagerId) {
      if (!allowSelf && requestedManagerId === buyerUserId) {
        throw validation(
          "The purchase manager must be different from the buyer creating this requisition.",
        );
      }
      const eligible = await createCrmRepository(tx).findEligibleUser(
        companyId,
        requestedManagerId,
        "procurement.comparison.select",
      );
      if (!eligible)
        throw validation(
          "Choose an active employee eligible for purchase comparison selection.",
        );
      return eligible.id;
    }

    const candidates = await createCrmRepository(tx).listEligibleUsers(
      companyId,
      "procurement.comparison.select",
    );
    const distinctCandidates = candidates.filter((c) => c.id !== buyerUserId);
    if (projectId) {
      const memberIds = new Set(
        (
          await createProcurementRepository(tx).listProjectMemberIds(
            companyId,
            projectId,
          )
        ).map((m) => m.userId),
      );
      const projectCandidate = distinctCandidates.find((c) =>
        memberIds.has(c.id),
      );
      if (projectCandidate) return projectCandidate.id;
    }
    if (distinctCandidates[0]) return distinctCandidates[0].id;
    if (allowSelf) return buyerUserId;
    throw validation(
      "An independent Purchase Manager account (different from the buyer) is required to assign a requisition.",
    );
  }

  async createRequisitionFromFulfillmentPlan(
    principal: AuthenticatedPrincipal,
    input: unknown,
    requestId: string,
  ) {
    this.assert(principal, "procurement.requisition.create");
    const parsed = fromFulfillmentPlanSchema.parse(input);
    return this.database.transaction(async (tx) => {
      const [accepted] = await tx
        .select()
        .from(quotationRevisions)
        .where(
          and(
            eq(quotationRevisions.companyId, principal.companyId),
            eq(quotationRevisions.id, parsed.quotationRevisionId),
            eq(quotationRevisions.status, "accepted"),
          ),
        )
        .limit(1);
      if (!accepted)
        throw new ConflictError(
          "Only an Accepted quotation revision can generate a fulfillment requisition.",
        );

      const projectCommercial = await tx
        .select({
          projectId: projectCommercialBaselines.projectId,
          projectStatus: projects.status,
        })
        .from(projectCommercialBaselines)
        .innerJoin(projects, eq(projects.id, projectCommercialBaselines.projectId))
        .where(
          and(
            eq(projectCommercialBaselines.companyId, principal.companyId),
            eq(
              projectCommercialBaselines.quotationRevisionId,
              parsed.quotationRevisionId,
            ),
            eq(projectCommercialBaselines.projectId, parsed.projectId),
          ),
        )
        .limit(1);
      if (!projectCommercial[0])
        throw new NotFoundError(
          "Accepted quotation is not linked to this project.",
        );
      assertProjectWritable(projectCommercial[0].projectStatus, "procurement_project_create");
      await acquireProjectBoqLock(tx, principal.companyId, parsed.projectId);

      const seenLineKeys = new Set<string>();
      for (const l of parsed.lines) {
        const key = l.quotationLineId
          ? `q:${l.quotationLineId}`
          : `v:${l.variationLineId}`;
        if (seenLineKeys.has(key)) {
          throw new AppError(
            "VALIDATION_ERROR",
            "Duplicate line in fulfillment requisition payload.",
            422,
          );
        }
        seenLineKeys.add(key);
      }

      const allQLineScopes = await tx
        .select({ itemId: boqLines.itemId })
        .from(quotationLines)
        .innerJoin(boqLines, eq(boqLines.id, quotationLines.boqLineId))
        .where(
          and(
            eq(quotationLines.companyId, principal.companyId),
            eq(quotationLines.quotationRevisionId, parsed.quotationRevisionId),
          ),
        );
      const itemScopeCounts = new Map<string, number>();
      for (const s of allQLineScopes) {
        itemScopeCounts.set(s.itemId, (itemScopeCounts.get(s.itemId) ?? 0) + 1);
      }
      const { openReqProjectByQLine, openReqProjectByVLine, getReturnedQuantities } =
        await this.computeQuotationFulfillmentContext(
          tx,
          principal.companyId,
          parsed.projectId,
          parsed.quotationRevisionId,
          itemScopeCounts,
        );

      const approvedVarRowsForReq = await tx
        .select({
          variationLineId: projectVariationLines.id,
          itemId: projectVariationLines.itemId,
          brandOfferingId: projectVariationLines.brandOfferingId,
          quantity: projectVariationLines.quantity,
        })
        .from(projectVariationLines)
        .innerJoin(
          projectVariations,
          eq(projectVariations.id, projectVariationLines.variationId),
        )
        .where(
          and(
            eq(projectVariations.companyId, principal.companyId),
            eq(projectVariations.projectId, parsed.projectId),
            eq(projectVariations.status, "customer_approved"),
          ),
        );
      const variationQtyByItemBrand = new Map<string, Decimal>();
      const variationIdsByItemBrand = new Map<string, string[]>();
      for (const vRow of approvedVarRowsForReq) {
        const key = boqScopeKey(vRow.itemId, vRow.brandOfferingId ?? null);
        variationQtyByItemBrand.set(
          key,
          (variationQtyByItemBrand.get(key) ?? new Decimal(0)).plus(vRow.quantity),
        );
        const list = variationIdsByItemBrand.get(key) ?? [];
        list.push(vRow.variationLineId);
        variationIdsByItemBrand.set(key, list);
      }

      const resolvedMatches: Array<{
        inputLine: (typeof parsed.lines)[number];
        projectAllocation: Decimal;
        storeReplenishment: Decimal;
        total: Decimal;
        itemId: string;
        boqLineId: string | null;
        quotationLineId: string | null;
        variationLineId: string | null;
        brandOfferingId: string | null;
        itemCodeSnapshot: string;
        itemNameSnapshot: string;
        specificationSnapshot: string;
        unitId: string;
        unitSymbolSnapshot: string;
        brandName: string | null;
        offeringModel: string | null;
        offeringSku: string | null;
      }> = [];

      for (const inputLine of parsed.lines) {
        const projectAllocation = new Decimal(inputLine.projectAllocationQty);
        const storeReplenishment = new Decimal(inputLine.storeReplenishmentQty);
        const total = projectAllocation.plus(storeReplenishment);
        if (total.lte(0))
          throw new AppError(
            "VALIDATION_ERROR",
            "Fulfillment line quantity must be greater than zero.",
            422,
          );
        if (
          inputLine.destinationType === "direct_to_site" &&
          storeReplenishment.gt(0)
        ) {
          throw new AppError(
            "VALIDATION_ERROR",
            "Store replenishment quantity must be 0 when delivery destination is Direct to Site.",
            422,
          );
        }

        if (inputLine.quotationLineId) {
          const [match] = await tx
            .select({
              line: quotationLines,
              boqLine: boqLines,
              brandName: brands.name,
              offeringModel: itemBrandOfferings.manufacturerModel,
              offeringSku: itemBrandOfferings.manufacturerSku,
            })
            .from(quotationLines)
            .innerJoin(boqLines, eq(boqLines.id, quotationLines.boqLineId))
            .leftJoin(
              itemBrandOfferings,
              eq(itemBrandOfferings.id, quotationLines.offeringId),
            )
            .leftJoin(brands, eq(brands.id, itemBrandOfferings.brandId))
            .where(
              and(
                eq(quotationLines.companyId, principal.companyId),
                eq(
                  quotationLines.quotationRevisionId,
                  parsed.quotationRevisionId,
                ),
                eq(quotationLines.id, inputLine.quotationLineId),
              ),
            )
            .limit(1);
          if (!match)
            throw new AppError(
              "VALIDATION_ERROR",
              "Quotation line not found in fulfillment requisition.",
              422,
            );

          if (projectAllocation.gt(0)) {
            const exactVarDelta =
              variationQtyByItemBrand.get(
                boqScopeKey(match.boqLine.itemId, match.line.offeringId ?? null),
              ) ??
              (!match.line.offeringId
                ? new Decimal(0)
                : (itemScopeCounts.get(match.boqLine.itemId) === 1
                    ? (variationQtyByItemBrand.get(boqScopeKey(match.boqLine.itemId, null)) ??
                      new Decimal(0))
                    : new Decimal(0)));
            const effectiveQty = Decimal.max(
              new Decimal(0),
              new Decimal(match.line.quantity).plus(exactVarDelta),
            );
            const lineMetrics = await this.computeQuotationLineMetrics(
              tx,
              principal.companyId,
              {
                id: match.line.id,
                quantity: effectiveQty.toFixed(4),
                offeringId: match.line.offeringId,
                itemId: match.boqLine.itemId,
              },
              getReturnedQuantities(match.boqLine.itemId, match.line.offeringId),
              openReqProjectByQLine.get(match.line.id) ?? new Decimal(0),
            );
            if (projectAllocation.gt(lineMetrics.remaining)) {
              throw new ConflictError(
                `Requested project allocation (${projectAllocation.toFixed(4)}) exceeds remaining un-ordered shortage (${lineMetrics.remaining.toFixed(4)}) for ${match.line.itemCodeSnapshot} - ${match.line.itemNameSnapshot}.`,
              );
            }
          }

          resolvedMatches.push({
            inputLine,
            projectAllocation,
            storeReplenishment,
            total,
            itemId: match.boqLine.itemId,
            boqLineId: match.boqLine.id,
            quotationLineId: match.line.id,
            variationLineId: null,
            brandOfferingId: match.line.offeringId,
            itemCodeSnapshot: match.line.itemCodeSnapshot,
            itemNameSnapshot: match.line.itemNameSnapshot,
            specificationSnapshot: match.line.specificationSnapshot,
            unitId: match.boqLine.unitId,
            unitSymbolSnapshot: match.line.unitSymbolSnapshot,
            brandName: match.line.brandNameSnapshot ?? match.brandName ?? null,
            offeringModel: match.line.manufacturerModelSnapshot ?? match.offeringModel,
            offeringSku: match.line.manufacturerSkuSnapshot ?? match.offeringSku,
          });
        } else {
          if (!inputLine.variationLineId) {
            throw new AppError(
              "VALIDATION_ERROR",
              "Fulfillment line must reference a quotation line or approved variation line.",
              422,
            );
          }
          const [vMatch] = await tx
            .select({
              id: projectVariationLines.id,
              itemId: projectVariationLines.itemId,
              brandOfferingId: projectVariationLines.brandOfferingId,
              unitId: sql<string>`coalesce(${projectVariationLines.unitId}, ${items.unitId})`,
              itemCode: items.code,
              itemName: items.name,
              itemSpecification: items.specification,
              unitSymbol: units.symbol,
              brandName: brands.name,
              offeringModel: itemBrandOfferings.manufacturerModel,
              offeringSku: itemBrandOfferings.manufacturerSku,
            })
            .from(projectVariationLines)
            .innerJoin(
              projectVariations,
              eq(projectVariations.id, projectVariationLines.variationId),
            )
            .innerJoin(items, eq(items.id, projectVariationLines.itemId))
            .innerJoin(
              units,
              eq(units.id, sql`coalesce(${projectVariationLines.unitId}, ${items.unitId})`),
            )
            .leftJoin(
              itemBrandOfferings,
              eq(itemBrandOfferings.id, projectVariationLines.brandOfferingId),
            )
            .leftJoin(brands, eq(brands.id, itemBrandOfferings.brandId))
            .where(
              and(
                eq(projectVariations.companyId, principal.companyId),
                eq(projectVariations.projectId, parsed.projectId),
                eq(projectVariations.status, "customer_approved"),
                eq(projectVariationLines.id, inputLine.variationLineId),
              ),
            )
            .limit(1);
          if (!vMatch) {
            throw new AppError(
              "VALIDATION_ERROR",
              "Approved variation line not found on this project.",
              422,
            );
          }
          const vKey = boqScopeKey(vMatch.itemId, vMatch.brandOfferingId ?? null);
          const vApprovedQty = variationQtyByItemBrand.get(vKey) ?? new Decimal(0);
          const vScopeIds = variationIdsByItemBrand.get(vKey) ?? [vMatch.id];
          if (projectAllocation.gt(0)) {
            const openReqForVar = vScopeIds.reduce(
              (sum, vId) => sum.plus(openReqProjectByVLine.get(vId) ?? 0),
              new Decimal(0),
            );
            const lineMetrics = await this.computeQuotationLineMetrics(
              tx,
              principal.companyId,
              {
                id: null,
                variationLineIds: vScopeIds,
                quantity: vApprovedQty.toFixed(4),
                offeringId: vMatch.brandOfferingId,
                itemId: vMatch.itemId,
              },
              getReturnedQuantities(vMatch.itemId, vMatch.brandOfferingId),
              openReqForVar,
            );
            if (projectAllocation.gt(lineMetrics.remaining)) {
              throw new ConflictError(
                `Requested project allocation (${projectAllocation.toFixed(4)}) exceeds remaining un-ordered shortage (${lineMetrics.remaining.toFixed(4)}) for ${vMatch.itemCode} - ${vMatch.itemName}.`,
              );
            }
          }

          resolvedMatches.push({
            inputLine,
            projectAllocation,
            storeReplenishment,
            total,
            itemId: vMatch.itemId,
            boqLineId: null,
            quotationLineId: null,
            variationLineId: vMatch.id,
            brandOfferingId: vMatch.brandOfferingId,
            itemCodeSnapshot: vMatch.itemCode,
            itemNameSnapshot: vMatch.itemName,
            specificationSnapshot: vMatch.itemSpecification ?? vMatch.itemName,
            unitId: vMatch.unitId,
            unitSymbolSnapshot: vMatch.unitSymbol,
            brandName: vMatch.brandName ?? null,
            offeringModel: vMatch.offeringModel ?? null,
            offeringSku: vMatch.offeringSku ?? null,
          });
        }
      }

      const purchaseManagerUserId = await this.resolveDistinctPurchaseManager(
        tx,
        principal,
        parsed.purchaseManagerUserId,
        parsed.projectId,
      );

      const requisitionNumber = await createProcurementRepository(
        tx,
      ).allocateNumber(principal.companyId, "REQUISITION", "REQ", new Date());
      const [requisition] = await tx
        .insert(procurementRequisitions)
        .values({
          companyId: principal.companyId,
          requisitionNumber,
          projectId: parsed.projectId,
          quotationRevisionId: parsed.quotationRevisionId,
          title: parsed.title ?? `Fulfillment requisition ${requisitionNumber}`,
          buyerUserId: principal.userId,
          purchaseManagerUserId,
          requiredBy:
            parsed.requiredBy ??
            new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10),
          deliveryLocation:
            parsed.deliveryLocation ?? "Warehouse / Project fulfillment",
          notes: parsed.notes,
        })
        .returning();
      if (!requisition)
        throw new ConflictError("Failed to create fulfillment requisition.");

      for (let index = 0; index < resolvedMatches.length; index++) {
        const match = resolvedMatches[index]!;
        const modelSku =
          [match.offeringModel, match.offeringSku].filter(Boolean).join(" · ") ||
          null;

        await tx.insert(procurementRequisitionLines).values({
          companyId: principal.companyId,
          requisitionId: requisition.id,
          boqLineId: match.boqLineId,
          lineNumber: index + 1,
          itemId: match.itemId,
          brandOfferingId: match.brandOfferingId,
          quotationLineId: match.quotationLineId,
          variationLineId: match.variationLineId,
          brandNameSnapshot: match.brandName,
          modelSkuSnapshot: modelSku,
          itemCodeSnapshot: match.itemCodeSnapshot,
          itemNameSnapshot: match.itemNameSnapshot,
          specificationSnapshot: match.specificationSnapshot,
          unitId: match.unitId,
          unitSymbolSnapshot: match.unitSymbolSnapshot,
          quantity: match.total.toFixed(4),
          projectAllocationQty: match.projectAllocation.toFixed(4),
          storeReplenishmentQty: match.storeReplenishment.toFixed(4),
          destinationType: match.inputLine.destinationType,
        });
      }

      await createNotificationRepository(tx).create({
        companyId: principal.companyId,
        recipientUserId: purchaseManagerUserId,
        type: "procurement.requisition_created",
        severity: "info",
        title: "Fulfillment requisition assigned",
        message: `${requisition.requisitionNumber} was generated from an accepted quotation fulfillment plan.`,
        link: `/procurement/requisitions/${requisition.id}`,
        targetType: "procurement_requisition",
        targetId: requisition.id,
        dedupKey: `procurement-requisition:${requisition.id}`,
      });

      await createAuthRepository(tx).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: "procurement.fulfillment_requisition_created",
        targetType: "procurement_requisition",
        targetId: requisition.id,
        requestId,
        metadata: {
          quotationRevisionId: parsed.quotationRevisionId,
          projectId: parsed.projectId,
        },
      });
      return {
        requisitionId: requisition.id,
        requisitionNumber: requisition.requisitionNumber,
      };
    });
  }

  async createRequisitionFromSrr(
    principal: AuthenticatedPrincipal,
    input: unknown,
    requestId: string,
  ) {
    this.assert(principal, "procurement.requisition.create");
    const parsed = fromSrrSchema.parse(input);
    return this.database.transaction(async (tx) => {
      const srrRows = await tx
        .select({
          srr: storeReplenishmentRequests,
          itemCode: items.code,
          itemName: items.name,
          unitId: items.unitId,
          unitSymbol: units.symbol,
          warehouseName: warehouses.name,
          brandName: brands.name,
          offeringModel: itemBrandOfferings.manufacturerModel,
          offeringSku: itemBrandOfferings.manufacturerSku,
        })
        .from(storeReplenishmentRequests)
        .innerJoin(items, eq(items.id, storeReplenishmentRequests.itemId))
        .innerJoin(units, eq(units.id, items.unitId))
        .innerJoin(
          warehouses,
          eq(warehouses.id, storeReplenishmentRequests.warehouseId),
        )
        .leftJoin(
          itemBrandOfferings,
          eq(itemBrandOfferings.id, storeReplenishmentRequests.brandOfferingId),
        )
        .leftJoin(brands, eq(brands.id, itemBrandOfferings.brandId))
        .where(
          and(
            eq(storeReplenishmentRequests.companyId, principal.companyId),
            inArray(storeReplenishmentRequests.id, parsed.srrIds),
          ),
        );

      if (srrRows.length !== parsed.srrIds.length) {
        throw new NotFoundError(
          "One or more replenishment requests were not found.",
        );
      }
      if (srrRows.some((r) => r.srr.status !== "open")) {
        throw new ConflictError(
          "Only open replenishment requests can be converted to a requisition.",
        );
      }

      const purchaseManagerUserId = await this.resolveDistinctPurchaseManager(
        tx,
        principal,
        parsed.purchaseManagerUserId,
      );

      const requisitionNumber = await createProcurementRepository(
        tx,
      ).allocateNumber(principal.companyId, "REQUISITION", "REQ", new Date());
      const [requisition] = await tx
        .insert(procurementRequisitions)
        .values({
          companyId: principal.companyId,
          requisitionNumber,
          projectId: null,
          boqRevisionId: null,
          quotationRevisionId: null,
          title: parsed.title ?? `Store Replenishment ${requisitionNumber}`,
          buyerUserId: principal.userId,
          purchaseManagerUserId,
          requiredBy:
            parsed.requiredBy ??
            new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10),
          deliveryLocation:
            parsed.deliveryLocation ?? srrRows[0]!.warehouseName,
          notes: parsed.notes,
        })
        .returning();
      if (!requisition)
        throw new ConflictError("Failed to create replenishment requisition.");

      await tx.insert(procurementRequisitionLines).values(
        srrRows.map((row, idx) => ({
          companyId: principal.companyId,
          requisitionId: requisition.id,
          boqLineId: null,
          lineNumber: idx + 1,
          itemId: row.srr.itemId,
          brandOfferingId: row.srr.brandOfferingId,
          quotationLineId: null,
          srrId: row.srr.id,
          brandNameSnapshot: row.brandName ?? null,
          modelSkuSnapshot:
            [row.offeringModel, row.offeringSku].filter(Boolean).join(" · ") ||
            null,
          itemCodeSnapshot: row.itemCode,
          itemNameSnapshot: row.itemName,
          specificationSnapshot: row.brandName
            ? `Approved Make: ${row.brandName}`
            : "Standard Store Replenishment",
          unitId: row.unitId,
          unitSymbolSnapshot: row.unitSymbol,
          quantity: row.srr.requestedQty,
          projectAllocationQty: "0.0000",
          storeReplenishmentQty: row.srr.requestedQty,
          destinationType: "warehouse" as const,
        })),
      );

      await createAuthRepository(tx).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: "procurement.srr_requisition_created",
        targetType: "procurement_requisition",
        targetId: requisition.id,
        requestId,
        metadata: { srrIds: parsed.srrIds },
      });

      return {
        requisitionId: requisition.id,
        requisitionNumber: requisition.requisitionNumber,
      };
    });
  }

  async createRequisitionFromConsumableMir(
    principal: AuthenticatedPrincipal,
    input: unknown,
    requestId: string,
  ) {
    this.assert(principal, "procurement.requisition.create");
    const parsed = fromConsumableMirSchema.parse(input);
    return this.database.transaction(async (tx) => {
      const [mir] = await tx
        .select()
        .from(materialIssueRequests)
        .where(
          and(
            eq(materialIssueRequests.companyId, principal.companyId),
            eq(materialIssueRequests.id, parsed.mirId),
          ),
        )
        .for("update")
        .limit(1);
      if (!mir) {
        throw new NotFoundError("Material issue request not found.");
      }
      if (mir.requestCategory !== "site_consumable") {
        throw new ConflictError(
          "Only site_consumable MIRs can use the consumable shortage requisition converter.",
        );
      }
      if (
        mir.status !== "awaiting_stock" &&
        mir.status !== "partially_dispatched_awaiting_stock"
      ) {
        throw new ConflictError(
          `Only awaiting-stock consumable MIRs can be converted to a requisition (current status: ${mir.status}).`,
        );
      }

      const [projectRow] = await tx
        .select({
          id: projects.id,
          projectNumber: projects.projectNumber,
          status: projects.status,
        })
        .from(projects)
        .where(
          and(
            eq(projects.companyId, principal.companyId),
            eq(projects.id, mir.projectId),
          ),
        )
        .limit(1);
      if (!projectRow) {
        throw new NotFoundError("Project not found.");
      }
      assertProjectWritable(projectRow.status, "procurement_project_create");
      await acquireProjectBoqLock(tx, principal.companyId, mir.projectId);

      const [whRow] = await tx
        .select({ id: warehouses.id, name: warehouses.name })
        .from(warehouses)
        .where(
          and(
            eq(warehouses.companyId, principal.companyId),
            eq(warehouses.id, mir.warehouseId),
          ),
        )
        .limit(1);

      const mirLines = await tx
        .select({
          mirLine: materialIssueRequestLines,
          itemCode: items.code,
          itemName: items.name,
          specification: items.specification,
          unitId: items.unitId,
          unitSymbol: units.symbol,
          brandName: brands.name,
          offeringModel: itemBrandOfferings.manufacturerModel,
          offeringSku: itemBrandOfferings.manufacturerSku,
        })
        .from(materialIssueRequestLines)
        .innerJoin(items, eq(items.id, materialIssueRequestLines.itemId))
        .innerJoin(units, eq(units.id, items.unitId))
        .leftJoin(
          itemBrandOfferings,
          eq(itemBrandOfferings.id, materialIssueRequestLines.brandOfferingId),
        )
        .leftJoin(brands, eq(brands.id, itemBrandOfferings.brandId))
        .where(
          and(
            eq(materialIssueRequestLines.companyId, principal.companyId),
            eq(materialIssueRequestLines.mirId, mir.id),
            ...(parsed.lineIds
              ? [inArray(materialIssueRequestLines.id, parsed.lineIds)]
              : []),
          ),
        )
        .orderBy(asc(materialIssueRequestLines.lineNumber));

      if (mirLines.length === 0) {
        throw new NotFoundError("No matching MIR lines found to convert.");
      }

      const itemIds = Array.from(new Set(mirLines.map((l) => l.mirLine.itemId)));
      const openReqRows = await tx
        .select({
          reqLineId: procurementRequisitionLines.id,
          itemId: procurementRequisitionLines.itemId,
          brandOfferingId: procurementRequisitionLines.brandOfferingId,
          quantity: procurementRequisitionLines.quantity,
          poLineId: purchaseOrderLines.id,
          poStatus: purchaseOrders.status,
          poProjectAlloc: purchaseOrderLines.projectAllocationQty,
          poAllocRec: purchaseOrderLines.allocatedReceivedQty,
          poShortClosed: purchaseOrderLines.shortClosedQuantity,
        })
        .from(procurementRequisitionLines)
        .innerJoin(
          procurementRequisitions,
          eq(procurementRequisitions.id, procurementRequisitionLines.requisitionId),
        )
        .leftJoin(
          purchaseOrderLines,
          eq(purchaseOrderLines.requisitionLineId, procurementRequisitionLines.id),
        )
        .leftJoin(
          purchaseOrders,
          eq(purchaseOrders.id, purchaseOrderLines.purchaseOrderId),
        )
        .where(
          and(
            eq(procurementRequisitions.companyId, principal.companyId),
            eq(procurementRequisitions.projectId, mir.projectId),
            eq(procurementRequisitions.requestCategory, "site_consumable"),
            sql`${procurementRequisitions.status}::text in ('pending_approval', 'open', 'sourcing', 'selected')`,
            inArray(procurementRequisitionLines.itemId, itemIds),
          ),
        );

      const poolByKey = new Map<string, Decimal>();
      const seenReqLines = new Set<string>();
      for (const r of openReqRows) {
        if (seenReqLines.has(r.reqLineId)) continue;
        seenReqLines.add(r.reqLineId);
        let openQty: Decimal;
        if (!r.poLineId || r.poStatus === "cancelled") {
          openQty = new Decimal(r.quantity);
        } else if (r.poStatus === "delivered" || r.poStatus === "short_closed") {
          openQty = new Decimal(0);
        } else {
          openQty = Decimal.max(
            new Decimal(0),
            new Decimal(r.poProjectAlloc ?? "0")
              .minus(r.poAllocRec ?? "0")
              .minus(r.poShortClosed ?? "0"),
          );
        }
        if (openQty.gt(0)) {
          const key = `${r.itemId}:${r.brandOfferingId ?? ""}`;
          poolByKey.set(key, (poolByKey.get(key) ?? new Decimal(0)).plus(openQty));
        }
      }

      const linesToOrder: Array<{
        row: (typeof mirLines)[number];
        qtyToOrder: Decimal;
      }> = [];
      for (const row of mirLines) {
        const ml = row.mirLine;
        const covered = Decimal.max(
          new Decimal(ml.reservedQty),
          new Decimal(ml.dispatchedQty),
        ).plus(ml.directFulfilledQty ?? "0");
        const shortfall = Decimal.max(
          new Decimal(0),
          new Decimal(ml.requestedQty).minus(covered),
        );
        if (shortfall.lte(0)) continue;

        const key = `${ml.itemId}:${ml.brandOfferingId ?? ""}`;
        const existingOpen = poolByKey.get(key) ?? new Decimal(0);
        const alreadyCovered = Decimal.min(shortfall, existingOpen);
        poolByKey.set(key, Decimal.max(new Decimal(0), existingOpen.minus(alreadyCovered)));
        const netShortfall = shortfall.minus(alreadyCovered);
        if (netShortfall.gt(0)) {
          linesToOrder.push({ row, qtyToOrder: netShortfall });
        }
      }

      if (linesToOrder.length === 0) {
        throw new ConflictError(
          `Waiting consumable MIR ${mir.mirNumber} already has active purchase requisitions or open POs covering the shortfall.`,
        );
      }

      const purchaseManagerUserId = await this.resolveDistinctPurchaseManager(
        tx,
        principal,
        parsed.purchaseManagerUserId,
        mir.projectId,
      );
      const requisitionNumber = await createProcurementRepository(
        tx,
      ).allocateNumber(principal.companyId, "REQUISITION", "REQ", new Date());
      const reasonText =
        mir.reason?.trim() || `Approved site consumable shortage for ${mir.mirNumber}`;

      const [requisition] = await tx
        .insert(procurementRequisitions)
        .values({
          companyId: principal.companyId,
          requisitionNumber,
          projectId: mir.projectId,
          boqRevisionId: null,
          quotationRevisionId: null,
          requestCategory: "site_consumable",
          status: "open",
          reason: reasonText,
          nonConsumableExceptionBy: mir.nonConsumableExceptionBy,
          nonConsumableExceptionReason: mir.nonConsumableExceptionReason,
          approvedByUserId: mir.approvedByUserId,
          approvedAt: mir.approvedAt,
          title:
            parsed.title ??
            `Site Consumable Shortage · ${mir.mirNumber} (${projectRow.projectNumber})`,
          buyerUserId: principal.userId,
          purchaseManagerUserId,
          requiredBy:
            parsed.requiredBy ??
            new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10),
          deliveryLocation:
            parsed.deliveryLocation ??
            whRow?.name ??
            "Central Warehouse / Site Store",
          notes:
            parsed.notes ??
            `Converted from approved waiting consumable MIR ${mir.mirNumber}`,
        })
        .returning();
      if (!requisition) {
        throw new ConflictError("Failed to create consumable shortage requisition.");
      }

      await tx.insert(procurementRequisitionLines).values(
        linesToOrder.map(({ row, qtyToOrder }, idx) => ({
          companyId: principal.companyId,
          requisitionId: requisition.id,
          boqLineId: null,
          lineNumber: idx + 1,
          requestCategory: "site_consumable",
          itemId: row.mirLine.itemId,
          brandOfferingId: row.mirLine.brandOfferingId,
          quotationLineId: null,
          srrId: null,
          brandNameSnapshot: row.brandName ?? null,
          modelSkuSnapshot:
            [row.offeringModel, row.offeringSku].filter(Boolean).join(" · ") ||
            null,
          itemCodeSnapshot: row.itemCode,
          itemNameSnapshot: row.itemName,
          specificationSnapshot: row.specification ?? row.itemName,
          unitId: row.unitId,
          unitSymbolSnapshot: row.unitSymbol,
          quantity: qtyToOrder.toFixed(4),
          projectAllocationQty: qtyToOrder.toFixed(4),
          storeReplenishmentQty: "0.0000",
          destinationType: "warehouse" as const,
        })),
      );

      await createNotificationRepository(tx).create({
        companyId: principal.companyId,
        recipientUserId: purchaseManagerUserId,
        type: "procurement.requisition_created",
        severity: "info",
        title: "Consumable shortage requisition created",
        message: `${requisition.requisitionNumber} was created from approved waiting MIR ${mir.mirNumber}.`,
        link: `/procurement/requisitions/${requisition.id}`,
        targetType: "procurement_requisition",
        targetId: requisition.id,
        dedupKey: `procurement-requisition:${requisition.id}`,
      });

      await createAuthRepository(tx).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: "procurement.requisition_from_consumable_mir",
        targetType: "procurement_requisition",
        targetId: requisition.id,
        requestId,
        metadata: {
          mirId: mir.id,
          mirNumber: mir.mirNumber,
          projectId: mir.projectId,
          lineCount: linesToOrder.length,
        },
      });

      return {
        requisitionId: requisition.id,
        requisitionNumber: requisition.requisitionNumber,
      };
    });
  }
}

export const procurementService = new ProcurementService();
