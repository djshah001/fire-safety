import { createHash, randomUUID } from "node:crypto";
import { access, writeFile } from "node:fs/promises";
import { Decimal } from "decimal.js";
import {
  AppError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from "../../core/errors/appError.js";
import type { AuthenticatedPrincipal } from "../auth/auth.types.js";
import { hasPermission } from "../auth/auth.middleware.js";
import { isMasterCatalogItemCondition } from "../masters/catalogScope.js";
import { validateProjectLocationInTx } from "../projects/projectLocations.service.js";
import { getBusinessDayString } from "../platform/platform.businessDays.js";
import {
  onPodVerifiedInTx,
  onSiteReturnStatusChangedInTx,
} from "../execution/systemHooks.service.js";
import {
  assertStoreProjectAccess as assertStoreProjectScope,
  hasCompanyStoreVisibility,
  resolveAllowedWarehouseIds,
  storeProjectScopeCondition,
} from "./inventoryScope.js";
import {
  InventoryRepository,
  type StockLedgerSourceType,
  type TxOrDb,
} from "./inventory.repository.js";
import {
  acquireProjectBoqLock,
  boqScopeKey,
  getProjectBoqBalances,
} from "./boqBalance.service.js";
import {
  createWarehouseSchema,
  updateWarehouseSchema,
  postGrnToStockSchema,
  createStockTransferSchema,
  receiveStockTransferSchema,
  createStockReservationSchema,
  createStockDocumentSchema,
  upsertThresholdSchema,
  createReplenishmentRequestSchema,
  createMirSchema,
  approveMirSchema,
  dispatchMirSchema,
  verifyPodSchema,
  resolveDeliveryDiscrepancySchema,
  createSiteReturnSchema,
  rejectSiteReturnSchema,
  cancelMirSchema,
  createPoDirectDcSchema,
  backfillPoDirectDcSchema,
  cancelPoDirectDcSchema,
} from "./inventory.schemas.js";
import { and, asc, desc, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import {
  warehouseItemThresholds,
  storeReplenishmentRequests,
  materialIssueRequests,
  materialIssueRequestLines,
  deliveryChallans,
  deliveryChallanLines,
  discrepancyReports,
  siteReturns,
  siteReturnLines,
  outboxJobs,
  stockBalances,
  stockLedgerEntries,
  stockLocations,
  stockReservations,
  dprStockReservations,
  projectPrivateFiles,
  items,
  itemBrandOfferings,
  brands,
  units,
  warehouses,
  projects,
  sites,
  companies,
  projectMembers,
  users,
  userRoleAssignments,
  roles,
  purchaseOrders,
  purchaseOrderRevisions,
  purchaseOrderLines,
  goodsReceipts,
  goodsReceiptLines,
  procurementRequisitions,
  procurementRequisitionLines,
  quotations,
  quotationRevisions,
  quotationLines,
  boqLines,
  projectVariations,
  projectVariationLines,
} from "../../infrastructure/database/schema/index.js";
import { createNotificationRepository } from "../notifications/notification.repository.js";
import { createAuthRepository } from "../auth/auth.repository.js";
import { isAdministrator } from "../../core/security/administrator.js";
import { executeWithIdempotency, hashIdempotencyPayload } from "../platform/idempotency.js";
import { assertProjectWritable, type ProjectWriteAction } from "../projects/projectWriteLock.js";
import { activeCompanyProfile } from "../../config/profiles/index.js";
import { getPdfTemplates } from "../../infrastructure/documents/templates/registry.js";
import {
  relocateUploadedFileIfPresent,
  resolvePrivateDocumentPath,
} from "../../infrastructure/storage/folderResolver.js";
import {
  removePrivateFile,
  resolvePrivateFile,
} from "../../infrastructure/storage/localFileStorage.js";

function isQueryableTx(tx: unknown): tx is TxOrDb {
  return Boolean(
    tx && typeof (tx as { select?: unknown }).select === "function",
  );
}

export class InventoryService {
  constructor(private readonly repo: InventoryRepository) {}

  private assertPermission(
    principal: AuthenticatedPrincipal,
    permission: string,
  ) {
    if (
      hasPermission(principal, "system.access.all") ||
      hasPermission(principal, permission)
    ) {
      return;
    }
    throw new ForbiddenError(
      `Forbidden: missing required permission ${permission}`,
    );
  }

  private async assertStoreProjectAccess(
    tx: TxOrDb,
    principal: AuthenticatedPrincipal,
    projectId: string,
  ) {
    return assertStoreProjectScope(tx as never, principal, projectId);
  }

  private async assertProjectWritableInTx(
    tx: TxOrDb,
    companyId: string,
    projectId: string,
    action: ProjectWriteAction,
    context?: { isWarrantyCost?: boolean },
  ) {
    const [projectRow] = await tx
      .select({ status: projects.status })
      .from(projects)
      .where(and(eq(projects.companyId, companyId), eq(projects.id, projectId)))
      .limit(1);
    if (projectRow?.status) {
      assertProjectWritable(projectRow.status, action, context);
    }
  }

  private async ensureInTransitReturnLocation(
    tx: TxOrDb,
    companyId: string,
    warehouseId: string,
  ) {
    if (typeof this.repo.ensureWarehouseSystemLocations === "function") {
      const locs = await this.repo.ensureWarehouseSystemLocations(companyId, warehouseId, tx) as {
        mainLocation: { id: string };
        inTransitLocation: { id: string };
        inTransitReturnLocation?: { id: string } | null;
      };
      if (locs.inTransitReturnLocation) {
        return locs.inTransitReturnLocation;
      }
    }
    await tx
      .insert(stockLocations)
      .values({
        companyId,
        warehouseId,
        code: "IN_TRANSIT_RETURN",
        name: "In Transit Return",
        locationType: "in_transit_return",
        projectId: null,
      })
      .onConflictDoNothing({
        target: [stockLocations.warehouseId, stockLocations.code],
      });
    const [row] = await tx
      .select()
      .from(stockLocations)
      .where(
        and(
          eq(stockLocations.warehouseId, warehouseId),
          eq(stockLocations.code, "IN_TRANSIT_RETURN"),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  private async resolveMainLocationId(
    companyId: string,
    warehouseId: string,
    tx: TxOrDb,
  ): Promise<string> {
    if (typeof this.repo.ensureWarehouseSystemLocations !== "function") {
      return warehouseId;
    }
    const { mainLocation } = await this.repo.ensureWarehouseSystemLocations(
      companyId,
      warehouseId,
      tx,
    );
    return mainLocation.id;
  }

  async listWarehouses(
    principal: AuthenticatedPrincipal,
    params?: { includeInactive?: boolean },
  ) {
    this.assertPermission(principal, "inventory.warehouse.read");
    return this.repo.listWarehouses(principal.companyId, params);
  }

  async createWarehouse(principal: AuthenticatedPrincipal, payload: unknown) {
    this.assertPermission(principal, "inventory.warehouse.manage");
    const parsed = createWarehouseSchema.parse(payload);

    return this.repo.withTransaction(async (tx) => {
      const existing = await this.repo.getWarehouseByCode(
        principal.companyId,
        parsed.code,
        tx,
      );
      if (existing) {
        throw new ConflictError(
          `Warehouse with code "${parsed.code}" already exists.`,
        );
      }

      return this.repo.createWarehouse(
        {
          companyId: principal.companyId,
          code: parsed.code,
          name: parsed.name,
          warehouseType: parsed.warehouseType,
          projectId: parsed.projectId,
          addressLine1: parsed.addressLine1,
          city: parsed.city,
          state: parsed.state,
          postalCode: parsed.postalCode,
          inChargeUserId: parsed.inChargeUserId,
        },
        tx,
      );
    });
  }

  async updateWarehouse(
    principal: AuthenticatedPrincipal,
    id: string,
    payload: unknown,
  ) {
    this.assertPermission(principal, "inventory.warehouse.manage");
    const parsed = updateWarehouseSchema.parse(payload);

    const existing = await this.repo.getWarehouseById(principal.companyId, id);
    if (!existing) {
      throw new NotFoundError("Warehouse not found.");
    }

    return this.repo.updateWarehouse(principal.companyId, id, parsed);
  }

  async listStockBalances(
    principal: AuthenticatedPrincipal,
    params?: {
      warehouseId?: string;
      locationType?: "main" | "in_transit" | "site" | "staging";
      projectId?: string;
      search?: string;
      categoryId?: string;
      limit?: number;
      offset?: number;
    },
  ) {
    this.assertPermission(principal, "inventory.stock.read");
    return this.repo.listStockBalances(principal.companyId, params);
  }

  async listStockLedger(
    principal: AuthenticatedPrincipal,
    params?: {
      warehouseId?: string;
      itemId?: string;
      sourceType?: string;
      limit?: number;
      offset?: number;
    },
  ) {
    this.assertPermission(principal, "inventory.stock.read");
    return this.repo.listStockLedger(principal.companyId, params);
  }

  async postGoodsReceiptToInventory(
    principal: AuthenticatedPrincipal,
    payload: unknown,
    requestId = "inventory",
  ) {
    this.assertPermission(principal, "inventory.receipt.post");
    const parsed = postGrnToStockSchema.parse(payload);

    return this.repo.withTransaction(async (tx) =>
      this.postGoodsReceiptLineInTx(tx, principal, parsed, requestId),
    );
  }

  async postGoodsReceiptLineInTx(
    tx: TxOrDb,
    principal: AuthenticatedPrincipal,
    parsed: { goodsReceiptLineId: string; warehouseId: string; notes?: string },
    requestId = "inventory",
  ) {
    const grnLine = await this.repo.getGoodsReceiptLineForPosting(
      principal.companyId,
      parsed.goodsReceiptLineId,
      tx,
    );

      if (!grnLine) {
        throw new NotFoundError("Goods receipt line not found.");
      }

      if (grnLine.poProjectId) {
        await acquireProjectBoqLock(tx, principal.companyId, grnLine.poProjectId);
      }

      const acceptedQty = new Decimal(grnLine.acceptedQuantity);
      if (acceptedQty.lte(0)) {
        throw new AppError(
          "VALIDATION_ERROR",
          `Cannot post GRN line #${grnLine.lineNumber} with 0 accepted quantity. Inspected accepted quantity is ${grnLine.acceptedQuantity}.`,
          400,
        );
      }

      const brandOfferingId = grnLine.brandOfferingId ?? null;

      // Check unique posting key (companyId, sourceType, sourceId, warehouseId, itemId, brandOfferingId, direction)
      const existingEntry = await this.repo.findLedgerEntryBySource(
        principal.companyId,
        "goods_receipt_line",
        grnLine.lineId,
        parsed.warehouseId,
        "in",
        tx,
        { itemId: grnLine.itemId, brandOfferingId },
      );

      if (existingEntry) {
        throw new ConflictError(
          `GRN line #${grnLine.lineNumber} has already been posted to inventory in entry ${existingEntry.entryNumber}.`,
        );
      }

      const warehouse = await this.repo.getWarehouseById(
        principal.companyId,
        parsed.warehouseId,
        tx,
      );
      if (!warehouse) {
        throw new NotFoundError("Destination warehouse not found.");
      }

      const isDirectToSite =
        grnLine.destinationType === "direct_to_site" &&
        Boolean(grnLine.poProjectId);
      const targetLocationId = isDirectToSite
        ? (
            await this.repo.ensureProjectSiteLocation(
              principal.companyId,
              parsed.warehouseId,
              grnLine.poProjectId!,
              tx,
            )
          ).id
        : await this.resolveMainLocationId(
            principal.companyId,
            parsed.warehouseId,
            tx,
          );

      // Lock current balance row
      await this.repo.ensureStockBalance(
        principal.companyId,
        parsed.warehouseId,
        grnLine.itemId,
        tx,
        {
          locationId: targetLocationId,
          brandOfferingId,
        },
      );
      const balance = await this.repo.getStockBalanceForUpdate(
        parsed.warehouseId,
        grnLine.itemId,
        tx,
        {
          locationId: targetLocationId,
          brandOfferingId,
        },
      );
      if (!balance) {
        throw new Error("Failed to lock stock balance row.");
      }

      const currentOnHand = new Decimal(balance.quantityOnHand);
      const newOnHand = currentOnHand.plus(acceptedQty);

      const entryNumber = await this.repo.allocateDocumentNumber(
        principal.companyId,
        "STOCK_LEDGER_ENTRY",
        "SLE",
        tx,
      );

      const ledgerEntry = await this.repo.createStockLedgerEntry(
        {
          companyId: principal.companyId,
          entryNumber,
          postingDate: new Date(),
          sourceType: "goods_receipt_line",
          sourceId: grnLine.lineId,
          sourceReference: `GRN ${grnLine.grnNumber} (Line #${grnLine.lineNumber})`,
          warehouseId: parsed.warehouseId,
          locationId: targetLocationId,
          itemId: grnLine.itemId,
          brandOfferingId,
          direction: "in",
          quantity: acceptedQty.toFixed(4),
          balanceBefore: currentOnHand.toFixed(4),
          balanceAfter: newOnHand.toFixed(4),
          unitCost: grnLine.unitRate || null,
          notes: parsed.notes || `Challan: ${grnLine.vendorChallanNumber}`,
          postedByUserId: principal.userId,
        },
        tx,
      );

      let nextReserved = new Decimal(balance.quantityReserved);

      if (isQueryableTx(tx) && grnLine.poLineId) {
        const projAllocTotal = new Decimal(grnLine.projectAllocationQty ?? "0");
        const allocReceivedSoFar = new Decimal(
          grnLine.allocatedReceivedQty ?? "0",
        );
        const storeReplenTotal = new Decimal(
          grnLine.storeReplenishmentQty ?? "0",
        );
        const storeReceivedSoFar = new Decimal(grnLine.storeReceivedQty ?? "0");

        const remainingAlloc = Decimal.max(
          0,
          projAllocTotal.minus(allocReceivedSoFar),
        );
        const allocDelta = Decimal.min(acceptedQty, remainingAlloc);
        const storeDelta = Decimal.min(
          acceptedQty.minus(allocDelta),
          Decimal.max(0, storeReplenTotal.minus(storeReceivedSoFar)),
        );

        await tx
          .update(purchaseOrderLines)
          .set({
            allocatedReceivedQty: allocReceivedSoFar
              .plus(allocDelta)
              .toFixed(4),
            storeReceivedQty: storeReceivedSoFar.plus(storeDelta).toFixed(4),
          })
          .where(eq(purchaseOrderLines.id, grnLine.poLineId));

        const isBoqScopePo =
          Boolean(grnLine.poProjectId) &&
          (!grnLine.poRequestCategory || grnLine.poRequestCategory === "boq_scope");
        const targetMirCategory = isBoqScopePo ? "boq_scope" : "site_consumable";
        const scopePredicate =
          isBoqScopePo && grnLine.poLineQuotationLineId
            ? or(
                eq(
                  materialIssueRequestLines.quotationLineId,
                  grnLine.poLineQuotationLineId,
                ),
                and(
                  eq(materialIssueRequestLines.itemId, grnLine.itemId),
                  brandOfferingId
                    ? eq(materialIssueRequestLines.brandOfferingId, brandOfferingId)
                    : isNull(materialIssueRequestLines.brandOfferingId),
                ),
              )
            : and(
                eq(materialIssueRequestLines.itemId, grnLine.itemId),
                brandOfferingId
                  ? eq(materialIssueRequestLines.brandOfferingId, brandOfferingId)
                  : isNull(materialIssueRequestLines.brandOfferingId),
              );
        const waitingMirStatusesSql = sql.join(
          ["awaiting_stock", "partially_dispatched_awaiting_stock"].map(
            (s) => sql`${s}`,
          ),
          sql`, `,
        );

        if (!isDirectToSite && allocDelta.gt(0) && grnLine.poProjectId) {
          let poolRemaining = allocDelta;
          const touchedMirIds = new Set<string>();

          const waitingLines = await tx
            .select({
              lineId: materialIssueRequestLines.id,
              mirId: materialIssueRequestLines.mirId,
              mirNumber: materialIssueRequests.mirNumber,
              requestedQty: materialIssueRequestLines.requestedQty,
              reservedQty: materialIssueRequestLines.reservedQty,
              dispatchedQty: materialIssueRequestLines.dispatchedQty,
              directFulfilledQty: materialIssueRequestLines.directFulfilledQty,
              reservationId: materialIssueRequestLines.reservationId,
            })
            .from(materialIssueRequestLines)
            .innerJoin(
              materialIssueRequests,
              eq(materialIssueRequests.id, materialIssueRequestLines.mirId),
            )
            .where(
              and(
                eq(materialIssueRequests.companyId, principal.companyId),
                eq(materialIssueRequests.projectId, grnLine.poProjectId),
                eq(materialIssueRequests.requestCategory, targetMirCategory),
                sql`${materialIssueRequests.status}::text in (${waitingMirStatusesSql})`,
                scopePredicate,
              ),
            )
            .orderBy(
              asc(materialIssueRequests.createdAt),
              asc(materialIssueRequests.id),
              asc(materialIssueRequestLines.lineNumber),
            )
            .for("update");

          for (const wLine of waitingLines) {
            if (poolRemaining.lte(0)) break;
            const effectiveFulfilled = new Decimal(wLine.dispatchedQty).plus(
              wLine.directFulfilledQty ?? "0",
            );
            const reservedRem = Decimal.max(
              new Decimal(0),
              new Decimal(wLine.reservedQty).minus(wLine.dispatchedQty),
            );
            const need = Decimal.max(
              new Decimal(0),
              new Decimal(wLine.requestedQty)
                .minus(effectiveFulfilled)
                .minus(reservedRem),
            );
            const allocate = Decimal.min(poolRemaining, need);
            if (allocate.lte(0)) continue;

            poolRemaining = poolRemaining.minus(allocate);
            let reservationId = wLine.reservationId;
            if (reservationId) {
              const [existingRes] = await tx
                .select()
                .from(stockReservations)
                .where(
                  and(
                    eq(stockReservations.companyId, principal.companyId),
                    eq(stockReservations.id, reservationId),
                  ),
                )
                .for("update")
                .limit(1);
              if (existingRes && existingRes.status === "active") {
                await tx
                  .update(stockReservations)
                  .set({
                    quantityReserved: new Decimal(existingRes.quantityReserved)
                      .plus(allocate)
                      .toFixed(4),
                    rowVersion: existingRes.rowVersion + 1,
                    updatedAt: new Date(),
                  })
                  .where(eq(stockReservations.id, existingRes.id));
              } else {
                reservationId = null;
              }
            }

            if (!reservationId) {
              const reservationNumber = await this.repo.allocateDocumentNumber(
                principal.companyId,
                "STOCK_RESERVATION",
                "RES",
                tx,
              );
              const createdRes = await this.repo.createStockReservation(
                {
                  companyId: principal.companyId,
                  reservationNumber,
                  projectId: grnLine.poProjectId,
                  warehouseId: parsed.warehouseId,
                  itemId: grnLine.itemId,
                  brandOfferingId,
                  quantityReserved: allocate.toFixed(4),
                  reservedByUserId: principal.userId,
                  notes: `Auto-reserved from ${grnLine.grnNumber} (${grnLine.poNumber ?? "PO"}) for MIR ${wLine.mirNumber}`,
                },
                tx,
              );
              reservationId = createdRes?.id ?? null;
            }

            await tx
              .update(materialIssueRequestLines)
              .set({
                reservedQty: new Decimal(wLine.reservedQty)
                  .plus(allocate)
                  .toFixed(4),
                reservationId,
                updatedAt: new Date(),
              })
              .where(eq(materialIssueRequestLines.id, wLine.lineId));

            touchedMirIds.add(wLine.mirId);
          }

          if (poolRemaining.gt(0)) {
            const reservationNumber = await this.repo.allocateDocumentNumber(
              principal.companyId,
              "STOCK_RESERVATION",
              "RES",
              tx,
            );
            await this.repo.createStockReservation(
              {
                companyId: principal.companyId,
                reservationNumber,
                projectId: grnLine.poProjectId,
                warehouseId: parsed.warehouseId,
                itemId: grnLine.itemId,
                brandOfferingId,
                quantityReserved: poolRemaining.toFixed(4),
                reservedByUserId: principal.userId,
                notes: `Auto-reserved from ${grnLine.grnNumber} (${grnLine.poNumber ?? "PO"})`,
              },
              tx,
            );
          }

          nextReserved = nextReserved.plus(allocDelta);

          for (const touchedMirId of touchedMirIds) {
            const [mirHeader] = await tx
              .select()
              .from(materialIssueRequests)
              .where(eq(materialIssueRequests.id, touchedMirId))
              .limit(1);
            if (!mirHeader) continue;
            const mirLines = await tx
              .select()
              .from(materialIssueRequestLines)
              .where(eq(materialIssueRequestLines.mirId, touchedMirId));
            const hasDispatchable = mirLines.some((l) =>
              new Decimal(l.reservedQty).gt(new Decimal(l.dispatchedQty)),
            );
            if (hasDispatchable) {
              await tx
                .update(materialIssueRequests)
                .set({
                  status: "ready_for_dispatch",
                  rowVersion: mirHeader.rowVersion + 1,
                  updatedAt: new Date(),
                })
                .where(eq(materialIssueRequests.id, touchedMirId));

              await createAuthRepository(tx).appendAuditEvent({
                companyId: principal.companyId,
                actorUserId: principal.userId,
                action: "inventory.mir_unlocked_by_grn",
                targetType: "material_issue_request",
                targetId: touchedMirId,
                requestId,
                metadata: {
                  mirNumber: mirHeader.mirNumber,
                  grnNumber: grnLine.grnNumber,
                  poNumber: grnLine.poNumber ?? null,
                },
              });
            }
          }
        } else if (isDirectToSite && grnLine.poProjectId) {
          let directPool = allocDelta.gt(0) ? allocDelta : acceptedQty;
          const touchedMirIds = new Set<string>();
          if (directPool.gt(0)) {
            const waitingLines = await tx
              .select({
                lineId: materialIssueRequestLines.id,
                mirId: materialIssueRequestLines.mirId,
                mirNumber: materialIssueRequests.mirNumber,
                mirWarehouseId: materialIssueRequests.warehouseId,
                requestedQty: materialIssueRequestLines.requestedQty,
                reservedQty: materialIssueRequestLines.reservedQty,
                dispatchedQty: materialIssueRequestLines.dispatchedQty,
                directFulfilledQty: materialIssueRequestLines.directFulfilledQty,
                reservationId: materialIssueRequestLines.reservationId,
              })
              .from(materialIssueRequestLines)
              .innerJoin(
                materialIssueRequests,
                eq(materialIssueRequests.id, materialIssueRequestLines.mirId),
              )
              .where(
                and(
                  eq(materialIssueRequests.companyId, principal.companyId),
                  eq(materialIssueRequests.projectId, grnLine.poProjectId),
                  eq(materialIssueRequests.requestCategory, targetMirCategory),
                  sql`${materialIssueRequests.status}::text in (${waitingMirStatusesSql})`,
                  scopePredicate,
                ),
              )
              .orderBy(
                asc(materialIssueRequests.createdAt),
                asc(materialIssueRequests.id),
                asc(materialIssueRequestLines.lineNumber),
              )
              .for("update");

            for (const wLine of waitingLines) {
              if (directPool.lte(0)) break;
              const unfulfilledTotal = Decimal.max(
                new Decimal(0),
                new Decimal(wLine.requestedQty)
                  .minus(wLine.dispatchedQty)
                  .minus(wLine.directFulfilledQty ?? "0"),
              );
              const directTake = Decimal.min(directPool, unfulfilledTotal);
              if (directTake.lte(0)) continue;

              directPool = directPool.minus(directTake);
              const nextDirectFulfilled = new Decimal(
                wLine.directFulfilledQty ?? "0",
              ).plus(directTake);
              const maxAllowedReserved = Decimal.max(
                new Decimal(wLine.dispatchedQty),
                new Decimal(wLine.requestedQty).minus(nextDirectFulfilled),
              );
              const currentReserved = new Decimal(wLine.reservedQty);
              const releaseExcess = Decimal.max(
                new Decimal(0),
                currentReserved.minus(maxAllowedReserved),
              );
              const nextLineReserved = currentReserved.minus(releaseExcess);

              if (releaseExcess.gt(0)) {
                const mirLocations = await this.repo.ensureWarehouseSystemLocations(
                  principal.companyId,
                  wLine.mirWarehouseId,
                  tx,
                );
                const mainBal = await this.repo.getStockBalanceForUpdate(
                  wLine.mirWarehouseId,
                  grnLine.itemId,
                  tx,
                  {
                    locationId: mirLocations.mainLocation.id,
                    brandOfferingId,
                  },
                );
                if (mainBal) {
                  await this.repo.updateStockBalanceQuantities(
                    mainBal.id,
                    mainBal.quantityOnHand,
                    Decimal.max(
                      new Decimal(0),
                      new Decimal(mainBal.quantityReserved).minus(releaseExcess),
                    ).toFixed(4),
                    tx,
                  );
                }
                if (wLine.reservationId) {
                  const [resRow] = await tx
                    .select()
                    .from(stockReservations)
                    .where(eq(stockReservations.id, wLine.reservationId))
                    .for("update")
                    .limit(1);
                  if (resRow) {
                    const nextResQty = Decimal.max(
                      new Decimal(0),
                      new Decimal(resRow.quantityReserved).minus(releaseExcess),
                    );
                    await tx
                      .update(stockReservations)
                      .set({
                        quantityReserved: nextResQty.toFixed(4),
                        status: nextResQty.lte(new Decimal(resRow.quantityIssued))
                          ? "released"
                          : resRow.status,
                        rowVersion: resRow.rowVersion + 1,
                        updatedAt: new Date(),
                      })
                      .where(eq(stockReservations.id, resRow.id));
                  }
                }
              }

              await tx
                .update(materialIssueRequestLines)
                .set({
                  directFulfilledQty: nextDirectFulfilled.toFixed(4),
                  reservedQty: nextLineReserved.toFixed(4),
                  updatedAt: new Date(),
                })
                .where(eq(materialIssueRequestLines.id, wLine.lineId));

              touchedMirIds.add(wLine.mirId);
            }

            for (const touchedMirId of touchedMirIds) {
              const [mirHeader] = await tx
                .select()
                .from(materialIssueRequests)
                .where(eq(materialIssueRequests.id, touchedMirId))
                .limit(1);
              if (!mirHeader) continue;
              const mirLines = await tx
                .select()
                .from(materialIssueRequestLines)
                .where(eq(materialIssueRequestLines.mirId, touchedMirId));
              const allSatisfied = mirLines.every((l) =>
                new Decimal(l.dispatchedQty)
                  .plus(l.directFulfilledQty)
                  .gte(new Decimal(l.requestedQty)),
              );
              const hasDispatchable = mirLines.some((l) =>
                new Decimal(l.reservedQty).gt(new Decimal(l.dispatchedQty)),
              );
              const nextStatus = allSatisfied
                ? "fulfilled_direct"
                : hasDispatchable
                  ? "ready_for_dispatch"
                  : "partially_dispatched_awaiting_stock";

              await tx
                .update(materialIssueRequests)
                .set({
                  status: nextStatus,
                  rowVersion: mirHeader.rowVersion + 1,
                  updatedAt: new Date(),
                })
                .where(eq(materialIssueRequests.id, touchedMirId));

              await createAuthRepository(tx).appendAuditEvent({
                companyId: principal.companyId,
                actorUserId: principal.userId,
                action: allSatisfied
                  ? "inventory.mir_fulfilled_direct"
                  : "inventory.mir_partially_fulfilled_direct",
                targetType: "material_issue_request",
                targetId: touchedMirId,
                requestId,
                metadata: {
                  mirNumber: mirHeader.mirNumber,
                  grnNumber: grnLine.grnNumber,
                  poNumber: grnLine.poNumber ?? null,
                  nextStatus,
                },
              });
            }
          }
        }
      }

      const updatedBalance = await this.repo.updateStockBalanceQuantities(
        balance.id,
        newOnHand.toFixed(4),
        nextReserved.toFixed(4),
        tx,
      );

      if (isQueryableTx(tx)) {
        await this.evaluateLowStockThresholds(
          tx,
          principal.companyId,
          parsed.warehouseId,
          [{ itemId: grnLine.itemId, brandOfferingId }],
        );
      }

      return {
        success: true,
        ledgerEntry,
        updatedBalance,
      };
  }

  async createStockTransfer(
    principal: AuthenticatedPrincipal,
    payload: unknown,
  ) {
    this.assertPermission(principal, "inventory.transfer.create");
    const parsed = createStockTransferSchema.parse(payload);

    if (parsed.sourceWarehouseId === parsed.destinationWarehouseId) {
      throw new AppError(
        "VALIDATION_ERROR",
        "Source and destination warehouses must be different.",
        400,
      );
    }

    return this.repo.withTransaction(async (tx) => {
      const sourceWh = await this.repo.getWarehouseById(
        principal.companyId,
        parsed.sourceWarehouseId,
        tx,
      );
      const destWh = await this.repo.getWarehouseById(
        principal.companyId,
        parsed.destinationWarehouseId,
        tx,
      );

      if (!sourceWh || !destWh) {
        throw new NotFoundError("Invalid source or destination warehouse.");
      }

      const transferNumber = await this.repo.allocateDocumentNumber(
        principal.companyId,
        "STOCK_TRANSFER",
        "TRF",
        tx,
      );

      const transfer = await this.repo.createStockTransfer(
        {
          companyId: principal.companyId,
          transferNumber,
          sourceWarehouseId: parsed.sourceWarehouseId,
          destinationWarehouseId: parsed.destinationWarehouseId,
          projectId: parsed.projectId,
          challanNumber: parsed.challanNumber,
          vehicleNumber: parsed.vehicleNumber,
          transporterName: parsed.transporterName,
          notes: parsed.notes,
        },
        tx,
      );

      if (!transfer) {
        throw new ConflictError("Failed to create stock transfer.");
      }

      const lines = parsed.lines.map((l, index) => ({
        companyId: principal.companyId,
        transferId: transfer.id,
        lineNumber: index + 1,
        itemId: l.itemId,
        brandOfferingId: l.brandOfferingId ?? null,
        dispatchedQuantity: new Decimal(l.dispatchedQuantity).toFixed(4),
        notes: l.notes || null,
      }));

      await this.repo.createStockTransferLines(lines, tx);

      return this.repo.getStockTransferById(
        principal.companyId,
        transfer.id,
        tx,
      );
    });
  }

  async dispatchStockTransfer(
    principal: AuthenticatedPrincipal,
    transferId: string,
  ) {
    this.assertPermission(principal, "inventory.transfer.dispatch");

    return this.repo.withTransaction(async (tx) => {
      const transfer = await this.repo.getStockTransferById(
        principal.companyId,
        transferId,
        tx,
      );
      if (!transfer) {
        throw new NotFoundError("Stock transfer not found.");
      }

      if (!hasCompanyStoreVisibility(principal)) {
        const destWh = await this.repo.getWarehouseById(
          principal.companyId,
          transfer.destinationWarehouseId,
          tx,
        );
        if (destWh?.projectId) {
          await this.assertStoreProjectAccess(tx, principal, destWh.projectId);
        }
      }

      if (transfer.status !== "draft") {
        throw new ConflictError(
          `Cannot dispatch transfer with status "${transfer.status}". Must be draft.`,
        );
      }

      const sourceMainLocationId = await this.resolveMainLocationId(
        principal.companyId,
        transfer.sourceWarehouseId,
        tx,
      );

      // Check stock availability and deduct from source warehouse
      for (const line of transfer.lines) {
        const brandOfferingId = line.brandOfferingId ?? null;
        await this.repo.ensureStockBalance(
          principal.companyId,
          transfer.sourceWarehouseId,
          line.itemId,
          tx,
          {
            locationId: sourceMainLocationId,
            brandOfferingId,
          },
        );
        const balance = await this.repo.getStockBalanceForUpdate(
          transfer.sourceWarehouseId,
          line.itemId,
          tx,
          {
            locationId: sourceMainLocationId,
            brandOfferingId,
          },
        );
        if (!balance) {
          throw new Error(
            `Failed to lock source balance for item ${line.itemCode}`,
          );
        }

        const onHand = new Decimal(balance.quantityOnHand);
        const reserved = new Decimal(balance.quantityReserved);
        const available = onHand.minus(reserved);
        const dispatchQty = new Decimal(line.dispatchedQuantity);

        if (available.lt(dispatchQty)) {
          throw new ConflictError(
            `Insufficient unreserved stock for item "${line.itemName}" (${line.itemCode}) at source warehouse. Available: ${available.toFixed(4)}, Required: ${dispatchQty.toFixed(4)}`,
          );
        }

        const newOnHand = onHand.minus(dispatchQty);

        const entryNumber = await this.repo.allocateDocumentNumber(
          principal.companyId,
          "STOCK_LEDGER_ENTRY",
          "SLE",
          tx,
        );

        await this.repo.createStockLedgerEntry(
          {
            companyId: principal.companyId,
            entryNumber,
            postingDate: new Date(),
            sourceType: "transfer_dispatch",
            sourceId: transfer.id,
            sourceReference: `Transfer ${transfer.transferNumber} (Challan: ${transfer.challanNumber || "N/A"})`,
            warehouseId: transfer.sourceWarehouseId,
            locationId: sourceMainLocationId,
            itemId: line.itemId,
            brandOfferingId,
            direction: "out",
            quantity: dispatchQty.toFixed(4),
            balanceBefore: onHand.toFixed(4),
            balanceAfter: newOnHand.toFixed(4),
            notes:
              line.notes ||
              `Dispatched to ${transfer.destinationWarehouseName}`,
            postedByUserId: principal.userId,
          },
          tx,
        );

        await this.repo.updateStockBalanceQuantities(
          balance.id,
          newOnHand.toFixed(4),
          balance.quantityReserved,
          tx,
        );
      }

      await this.repo.updateStockTransferStatus(
        transfer.id,
        {
          status: "dispatched",
          dispatchedAt: new Date(),
          dispatchedByUserId: principal.userId,
        },
        tx,
      );

      if (isQueryableTx(tx)) {
        await this.evaluateLowStockThresholds(
          tx,
          principal.companyId,
          transfer.sourceWarehouseId,
          transfer.lines.map((l) => ({
            itemId: l.itemId,
            brandOfferingId: l.brandOfferingId ?? null,
          })),
        );
      }

      return this.repo.getStockTransferById(
        principal.companyId,
        transfer.id,
        tx,
      );
    });
  }

  async receiveStockTransfer(
    principal: AuthenticatedPrincipal,
    transferId: string,
    payload: unknown,
  ) {
    this.assertPermission(principal, "inventory.transfer.receive");
    const parsed = receiveStockTransferSchema.parse(payload);

    return this.repo.withTransaction(async (tx) => {
      const transfer = await this.repo.getStockTransferById(
        principal.companyId,
        transferId,
        tx,
      );
      if (!transfer) {
        throw new NotFoundError("Stock transfer not found.");
      }

      if (!hasCompanyStoreVisibility(principal)) {
        const destWh = await this.repo.getWarehouseById(
          principal.companyId,
          transfer.destinationWarehouseId,
          tx,
        );
        if (destWh?.projectId) {
          await this.assertStoreProjectAccess(tx, principal, destWh.projectId);
        }
      }

      if (transfer.status !== "dispatched") {
        throw new ConflictError(
          `Cannot receive transfer with status "${transfer.status}". Must be dispatched.`,
        );
      }

      const destMainLocationId = await this.resolveMainLocationId(
        principal.companyId,
        transfer.destinationWarehouseId,
        tx,
      );

      for (const lineInput of parsed.lines) {
        const line = transfer.lines.find(
          (l) => l.id === lineInput.transferLineId,
        );
        if (!line) {
          throw new NotFoundError(
            `Transfer line ${lineInput.transferLineId} not found on this transfer.`,
          );
        }

        const recvQty = new Decimal(lineInput.receivedQuantity);
        const dispQty = new Decimal(line.dispatchedQuantity);

        if (recvQty.gt(dispQty)) {
          throw new AppError(
            "VALIDATION_ERROR",
            `Received quantity (${recvQty.toFixed(4)}) cannot exceed dispatched quantity (${dispQty.toFixed(4)}) for item ${line.itemCode}.`,
            400,
          );
        }

        await this.repo.updateStockTransferLineReceived(
          line.id,
          recvQty.toFixed(4),
          tx,
        );

        if (recvQty.gt(0)) {
          const brandOfferingId = line.brandOfferingId ?? null;
          await this.repo.ensureStockBalance(
            principal.companyId,
            transfer.destinationWarehouseId,
            line.itemId,
            tx,
            {
              locationId: destMainLocationId,
              brandOfferingId,
            },
          );
          const balance = await this.repo.getStockBalanceForUpdate(
            transfer.destinationWarehouseId,
            line.itemId,
            tx,
            {
              locationId: destMainLocationId,
              brandOfferingId,
            },
          );
          if (!balance) {
            throw new Error(
              `Failed to lock destination balance for item ${line.itemCode}`,
            );
          }

          const currentOnHand = new Decimal(balance.quantityOnHand);
          const newOnHand = currentOnHand.plus(recvQty);

          const entryNumber = await this.repo.allocateDocumentNumber(
            principal.companyId,
            "STOCK_LEDGER_ENTRY",
            "SLE",
            tx,
          );

          await this.repo.createStockLedgerEntry(
            {
              companyId: principal.companyId,
              entryNumber,
              postingDate: new Date(),
              sourceType: "transfer_receipt",
              sourceId: transfer.id,
              sourceReference: `Transfer ${transfer.transferNumber} received`,
              warehouseId: transfer.destinationWarehouseId,
              locationId: destMainLocationId,
              itemId: line.itemId,
              brandOfferingId,
              direction: "in",
              quantity: recvQty.toFixed(4),
              balanceBefore: currentOnHand.toFixed(4),
              balanceAfter: newOnHand.toFixed(4),
              notes:
                parsed.notes || `Received from ${transfer.sourceWarehouseName}`,
              postedByUserId: principal.userId,
            },
            tx,
          );

          await this.repo.updateStockBalanceQuantities(
            balance.id,
            newOnHand.toFixed(4),
            balance.quantityReserved,
            tx,
          );
        }
      }

      await this.repo.updateStockTransferStatus(
        transfer.id,
        {
          status: "received",
          receivedAt: new Date(),
          receivedByUserId: principal.userId,
        },
        tx,
      );

      if (isQueryableTx(tx)) {
        await this.evaluateLowStockThresholds(
          tx,
          principal.companyId,
          transfer.destinationWarehouseId,
          transfer.lines.map((l) => ({
            itemId: l.itemId,
            brandOfferingId: l.brandOfferingId ?? null,
          })),
        );
      }

      return this.repo.getStockTransferById(
        principal.companyId,
        transfer.id,
        tx,
      );
    });
  }

  async listStockTransfers(
    principal: AuthenticatedPrincipal,
    params?: { status?: string },
  ) {
    this.assertPermission(principal, "inventory.stock.read");
    return this.repo.listStockTransfers(principal.companyId, params);
  }

  async getStockTransfer(principal: AuthenticatedPrincipal, id: string) {
    this.assertPermission(principal, "inventory.stock.read");
    const transfer = await this.repo.getStockTransferById(
      principal.companyId,
      id,
    );
    if (!transfer) {
      throw new NotFoundError("Stock transfer not found.");
    }
    return transfer;
  }

  async createStockReservation(
    principal: AuthenticatedPrincipal,
    payload: unknown,
  ) {
    this.assertPermission(principal, "inventory.reservation.manage");
    const parsed = createStockReservationSchema.parse(payload);

    return this.repo.withTransaction(async (tx) => {
      if (parsed.projectId) {
        await this.assertStoreProjectAccess(tx, principal, parsed.projectId);
      }

      const mainLocationId = await this.resolveMainLocationId(
        principal.companyId,
        parsed.warehouseId,
        tx,
      );
      const brandOfferingId = parsed.brandOfferingId ?? null;

      await this.repo.ensureStockBalance(
        principal.companyId,
        parsed.warehouseId,
        parsed.itemId,
        tx,
        {
          locationId: mainLocationId,
          brandOfferingId,
        },
      );
      const balance = await this.repo.getStockBalanceForUpdate(
        parsed.warehouseId,
        parsed.itemId,
        tx,
        {
          locationId: mainLocationId,
          brandOfferingId,
        },
      );
      if (!balance) {
        throw new Error("Failed to lock stock balance row.");
      }

      const onHand = new Decimal(balance.quantityOnHand);
      const currentReserved = new Decimal(balance.quantityReserved);
      const available = onHand.minus(currentReserved);
      const requestedQty = new Decimal(parsed.quantityReserved);

      if (available.lt(requestedQty)) {
        throw new ConflictError(
          `Insufficient available stock to reserve. Available: ${available.toFixed(4)}, Requested: ${requestedQty.toFixed(4)}`,
        );
      }

      const newReserved = currentReserved.plus(requestedQty);
      await this.repo.updateStockBalanceQuantities(
        balance.id,
        balance.quantityOnHand,
        newReserved.toFixed(4),
        tx,
      );

      const reservationNumber = await this.repo.allocateDocumentNumber(
        principal.companyId,
        "STOCK_RESERVATION",
        "RES",
        tx,
      );

      const reservation = await this.repo.createStockReservation(
        {
          companyId: principal.companyId,
          reservationNumber,
          projectId: parsed.projectId,
          boqLineId: parsed.boqLineId,
          warehouseId: parsed.warehouseId,
          itemId: parsed.itemId,
          brandOfferingId,
          quantityReserved: requestedQty.toFixed(4),
          reservedByUserId: principal.userId,
          notes: parsed.notes,
        },
        tx,
      );

      if (!reservation)
        throw new ConflictError("Failed to create stock reservation.");

      if (isQueryableTx(tx)) {
        await this.evaluateLowStockThresholds(
          tx,
          principal.companyId,
          parsed.warehouseId,
          [{ itemId: parsed.itemId, brandOfferingId }],
        );
      }

      return reservation;
    });
  }

  async releaseStockReservation(principal: AuthenticatedPrincipal, id: string) {
    this.assertPermission(principal, "inventory.reservation.manage");

    return this.repo.withTransaction(async (tx) => {
      const reservation = await this.repo.getStockReservationById(
        principal.companyId,
        id,
        tx,
      );
      if (!reservation) {
        throw new NotFoundError("Reservation not found");
      }

      if (reservation.projectId) {
        await this.assertStoreProjectAccess(tx, principal, reservation.projectId);
      }

      if (reservation.status !== "active") {
        throw new ConflictError(
          `Cannot release reservation with status "${reservation.status}". Must be active.`,
        );
      }

      const mainLocationId = await this.resolveMainLocationId(
        principal.companyId,
        reservation.warehouseId,
        tx,
      );
      const balance = await this.repo.getStockBalanceForUpdate(
        reservation.warehouseId,
        reservation.itemId,
        tx,
        {
          locationId: mainLocationId,
          brandOfferingId: reservation.brandOfferingId ?? null,
        },
      );
      if (balance) {
        const currentReserved = new Decimal(balance.quantityReserved);
        const qtyToRelease = new Decimal(reservation.quantityReserved).minus(
          new Decimal(reservation.quantityIssued),
        );
        const newReserved = qtyToRelease.gt(currentReserved)
          ? new Decimal(0)
          : currentReserved.minus(qtyToRelease);

        await this.repo.updateStockBalanceQuantities(
          balance.id,
          balance.quantityOnHand,
          newReserved.toFixed(4),
          tx,
        );
      }

      const released = await this.repo.updateStockReservationStatus(
        reservation.id,
        "released",
        tx,
      );
      if (isQueryableTx(tx)) {
        await this.evaluateLowStockThresholds(
          tx,
          principal.companyId,
          reservation.warehouseId,
          [
            {
              itemId: reservation.itemId,
              brandOfferingId: reservation.brandOfferingId ?? null,
            },
          ],
        );
      }
      return released;
    });
  }

  async listStockReservations(
    principal: AuthenticatedPrincipal,
    params?: { projectId?: string; status?: string },
  ) {
    this.assertPermission(principal, "inventory.stock.read");
    return this.repo.listStockReservations(principal.companyId, params);
  }

  async createAndPostStockDocument(
    principal: AuthenticatedPrincipal,
    payload: unknown,
    requestId = "inventory",
  ) {
    const parsed = createStockDocumentSchema.parse(payload);

    if (parsed.documentType === "site_issue") {
      if (!isAdministrator(principal)) {
        throw new AppError(
          "SITE_ISSUE_ADMIN_ONLY",
          "Direct site issue is restricted to System Administrators for emergency/migration corrections. Use MIR -> DC -> POD for project dispatches.",
          403,
        );
      }
      if (!parsed.projectId) {
        throw new AppError(
          "VALIDATION_ERROR",
          "Project is required for direct site issue.",
          422,
        );
      }
      if ((parsed.reason ?? "").trim().length < 10) {
        throw new AppError(
          "VALIDATION_ERROR",
          "Provide a clear emergency/migration reason (at least 10 characters) for direct site issue.",
          422,
        );
      }
    } else if (
      parsed.documentType === "opening_balance" ||
      parsed.documentType === "adjustment"
    ) {
      this.assertPermission(principal, "inventory.adjustment.manage");
    } else if (parsed.documentType === "site_return") {
      this.assertPermission(principal, "inventory.site_return.create");
    }

    const effectiveNotes =
      (parsed.reason ?? "").trim() || (parsed.notes ?? "").trim();

    return this.repo.withTransaction(async (tx) => {
      const targetWarehouseId =
        parsed.documentType === "site_issue"
          ? parsed.sourceWarehouseId
          : parsed.destinationWarehouseId;

      if (!targetWarehouseId) {
        throw new AppError(
          "VALIDATION_ERROR",
          `Warehouse is required for ${parsed.documentType}.`,
          400,
        );
      }

      const warehouse = await this.repo.getWarehouseById(
        principal.companyId,
        targetWarehouseId,
        tx,
      );
      if (!warehouse) {
        throw new NotFoundError("Selected warehouse was not found.");
      }

      if (parsed.projectId) {
        const [project] = await tx
          .select({ id: projects.id })
          .from(projects)
          .where(
            and(
              eq(projects.companyId, principal.companyId),
              eq(projects.id, parsed.projectId),
            ),
          )
          .limit(1);
        if (!project) {
          throw new NotFoundError("Selected project was not found.");
        }
      }

      const mainLocationId = await this.resolveMainLocationId(
        principal.companyId,
        targetWarehouseId,
        tx,
      );
      const siteLocation =
        parsed.documentType === "site_issue" && parsed.projectId
          ? await this.repo.ensureProjectSiteLocation(
              principal.companyId,
              targetWarehouseId,
              parsed.projectId,
              tx,
            )
          : null;

      // Sort canonically by (itemId, brandOfferingId) for deadlock-free FOR UPDATE acquisition.
      const linesToInsert = [...parsed.lines]
        .sort((a, b) =>
          `${a.itemId}:${a.brandOfferingId ?? ""}`.localeCompare(
            `${b.itemId}:${b.brandOfferingId ?? ""}`,
          ),
        )
        .map((l, idx) => ({
          companyId: principal.companyId,
          lineNumber: idx + 1,
          itemId: l.itemId,
          brandOfferingId: l.brandOfferingId ?? null,
          quantity: new Decimal(l.quantity).toFixed(4),
          unitRate: l.unitRate ? new Decimal(l.unitRate).toFixed(2) : null,
          notes: l.notes ?? null,
        }));

      const preparedLines: Array<{
        line: (typeof linesToInsert)[number];
        mainBalanceId: string;
        mainOnHandBefore: Decimal;
        mainOnHandAfter: Decimal;
        siteBalanceId: string | null;
        siteOnHandBefore: Decimal | null;
        siteOnHandAfter: Decimal | null;
        direction: "in" | "out";
      }> = [];

      for (const line of linesToInsert) {
        const [itemRow] = await tx
          .select({ id: items.id })
          .from(items)
          .where(
            and(
              eq(items.companyId, principal.companyId),
              eq(items.id, line.itemId),
            ),
          )
          .limit(1);
        if (!itemRow) {
          throw new NotFoundError(`Item ${line.itemId} was not found.`);
        }
        if (line.brandOfferingId) {
          const [offeringRow] = await tx
            .select({ id: itemBrandOfferings.id })
            .from(itemBrandOfferings)
            .where(
              and(
                eq(itemBrandOfferings.companyId, principal.companyId),
                eq(itemBrandOfferings.id, line.brandOfferingId),
                eq(itemBrandOfferings.itemId, line.itemId),
              ),
            )
            .limit(1);
          if (!offeringRow) {
            throw new NotFoundError(
              "Selected brand offering does not belong to this item.",
            );
          }
        }

        await this.repo.ensureStockBalance(
          principal.companyId,
          targetWarehouseId,
          line.itemId,
          tx,
          {
            locationId: mainLocationId,
            brandOfferingId: line.brandOfferingId,
          },
        );
        const mainBalance = await this.repo.getStockBalanceForUpdate(
          targetWarehouseId,
          line.itemId,
          tx,
          {
            locationId: mainLocationId,
            brandOfferingId: line.brandOfferingId,
          },
        );
        if (!mainBalance) throw new Error("Failed to lock stock balance row.");

        if (parsed.documentType === "opening_balance") {
          const history = await this.repo.findOpeningStockLedgerHistory(
            principal.companyId,
            targetWarehouseId,
            mainLocationId,
            line.itemId,
            line.brandOfferingId,
            tx,
          );
          const existingOpening = history.filter(
            (e) => e.sourceType === "opening_balance",
          );
          if (existingOpening.length > 0) {
            throw new AppError(
              "OPENING_BALANCE_ALREADY_EXISTS",
              "Opening balance already exists for this item and brand in this warehouse. Use a Stock Adjustment instead.",
              409,
            );
          }
        }

        const currentMainOnHand = new Decimal(mainBalance.quantityOnHand);
        const lineQty = new Decimal(line.quantity);

        if (parsed.documentType === "site_issue") {
          const reserved = new Decimal(mainBalance.quantityReserved);
          const available = currentMainOnHand.minus(reserved);
          if (available.lt(lineQty)) {
            throw new ConflictError(
              `Insufficient stock to issue. Available: ${available.toFixed(4)}, Required: ${lineQty.toFixed(4)}`,
            );
          }
          await this.repo.ensureStockBalance(
            principal.companyId,
            targetWarehouseId,
            line.itemId,
            tx,
            {
              locationId: siteLocation!.id,
              brandOfferingId: line.brandOfferingId,
            },
          );
          const siteBalance = await this.repo.getStockBalanceForUpdate(
            targetWarehouseId,
            line.itemId,
            tx,
            {
              locationId: siteLocation!.id,
              brandOfferingId: line.brandOfferingId,
            },
          );
          if (!siteBalance) {
            throw new Error("Failed to lock destination SITE balance row.");
          }
          const siteBefore = new Decimal(siteBalance.quantityOnHand);
          preparedLines.push({
            line,
            mainBalanceId: mainBalance.id,
            mainOnHandBefore: currentMainOnHand,
            mainOnHandAfter: currentMainOnHand.minus(lineQty),
            siteBalanceId: siteBalance.id,
            siteOnHandBefore: siteBefore,
            siteOnHandAfter: siteBefore.plus(lineQty),
            direction: "out",
          });
        } else {
          preparedLines.push({
            line,
            mainBalanceId: mainBalance.id,
            mainOnHandBefore: currentMainOnHand,
            mainOnHandAfter: currentMainOnHand.plus(lineQty),
            siteBalanceId: null,
            siteOnHandBefore: null,
            siteOnHandAfter: null,
            direction: "in",
          });
        }
      }

      const docNumber = await this.repo.allocateDocumentNumber(
        principal.companyId,
        "STOCK_DOCUMENT",
        "STK-DOC",
        tx,
      );

      const { header } = await this.repo.createStockDocument(
        {
          companyId: principal.companyId,
          documentNumber: docNumber,
          documentType: parsed.documentType,
          sourceWarehouseId: parsed.sourceWarehouseId,
          destinationWarehouseId: parsed.destinationWarehouseId,
          projectId: parsed.projectId,
          referenceNumber: parsed.referenceNumber,
          documentDate: parsed.documentDate,
          notes: effectiveNotes,
          postedAt: new Date(),
          postedByUserId: principal.userId,
          status: "posted",
        },
        linesToInsert,
        tx,
      );

      for (const item of preparedLines) {
        const entryNumber = await this.repo.allocateDocumentNumber(
          principal.companyId,
          "STOCK_LEDGER_ENTRY",
          "SLE",
          tx,
        );

        await this.repo.createStockLedgerEntry(
          {
            companyId: principal.companyId,
            entryNumber,
            postingDate: new Date(),
            sourceType: parsed.documentType as
              | "opening_balance"
              | "site_issue"
              | "site_return"
              | "adjustment",
            sourceId: header.id,
            sourceReference: `${docNumber} (${parsed.documentType})`,
            warehouseId: targetWarehouseId,
            locationId: mainLocationId,
            itemId: item.line.itemId,
            brandOfferingId: item.line.brandOfferingId,
            direction: item.direction,
            quantity: item.line.quantity,
            balanceBefore: item.mainOnHandBefore.toFixed(4),
            balanceAfter: item.mainOnHandAfter.toFixed(4),
            unitCost: item.line.unitRate || null,
            notes: item.line.notes || effectiveNotes,
            postedByUserId: principal.userId,
          },
          tx,
        );

        const currentMainBalance = await this.repo.getStockBalanceForUpdate(
          targetWarehouseId,
          item.line.itemId,
          tx,
          {
            locationId: mainLocationId,
            brandOfferingId: item.line.brandOfferingId,
          },
        );
        await this.repo.updateStockBalanceQuantities(
          item.mainBalanceId,
          item.mainOnHandAfter.toFixed(4),
          currentMainBalance?.quantityReserved ?? "0.0000",
          tx,
        );

        if (
          parsed.documentType === "site_issue" &&
          siteLocation &&
          item.siteBalanceId &&
          item.siteOnHandBefore !== null &&
          item.siteOnHandAfter !== null
        ) {
          const siteInEntryNumber = await this.repo.allocateDocumentNumber(
            principal.companyId,
            "STOCK_LEDGER_ENTRY",
            "SLE",
            tx,
          );
          await this.repo.createStockLedgerEntry(
            {
              companyId: principal.companyId,
              entryNumber: siteInEntryNumber,
              postingDate: new Date(),
              sourceType: "site_issue",
              sourceId: header.id,
              sourceReference: `${docNumber} (site_issue -> SITE)`,
              warehouseId: targetWarehouseId,
              locationId: siteLocation.id,
              itemId: item.line.itemId,
              brandOfferingId: item.line.brandOfferingId,
              direction: "in",
              quantity: item.line.quantity,
              balanceBefore: item.siteOnHandBefore.toFixed(4),
              balanceAfter: item.siteOnHandAfter.toFixed(4),
              unitCost: item.line.unitRate || null,
              notes: item.line.notes || effectiveNotes,
              postedByUserId: principal.userId,
            },
            tx,
          );
          const currentSiteBalance = await this.repo.getStockBalanceForUpdate(
            targetWarehouseId,
            item.line.itemId,
            tx,
            {
              locationId: siteLocation.id,
              brandOfferingId: item.line.brandOfferingId,
            },
          );
          await this.repo.updateStockBalanceQuantities(
            item.siteBalanceId,
            item.siteOnHandAfter.toFixed(4),
            currentSiteBalance?.quantityReserved ?? "0.0000",
            tx,
          );
        }
      }

      if (parsed.documentType === "site_issue") {
        await createAuthRepository(tx).appendAuditEvent({
          companyId: principal.companyId,
          actorUserId: principal.userId,
          action: "inventory.stock_document_site_issue_override",
          targetType: "stock_document",
          targetId: header.id,
          requestId,
          metadata: {
            administratorOverride: true,
            reason: effectiveNotes,
            documentNumber: docNumber,
            projectId: parsed.projectId,
            sourceWarehouseId: targetWarehouseId,
            siteLocationId: siteLocation?.id ?? null,
            lineCount: linesToInsert.length,
          },
        });
      } else {
        await createAuthRepository(tx).appendAuditEvent({
          companyId: principal.companyId,
          actorUserId: principal.userId,
          action: "inventory.stock_document_posted",
          targetType: "stock_document",
          targetId: header.id,
          requestId,
          metadata: {
            documentNumber: docNumber,
            documentType: parsed.documentType,
            warehouseId: targetWarehouseId,
            lineCount: linesToInsert.length,
          },
        });
      }

      if (isQueryableTx(tx)) {
        await this.evaluateLowStockThresholds(
          tx,
          principal.companyId,
          targetWarehouseId,
          linesToInsert.map((l) => ({
            itemId: l.itemId,
            brandOfferingId: l.brandOfferingId,
          })),
        );
      }

      return header;
    });
  }

  async applyOpeningStockImportLineInTx(
    tx: TxOrDb,
    principal: AuthenticatedPrincipal,
    input: {
      warehouseId: string;
      itemId: string;
      brandOfferingId: string | null;
      targetQuantity: string;
      unitCost: string | null;
      includePricing: boolean;
      notes?: string | null;
      documentDate?: string;
    },
    _requestId = "data-exchange-opening-stock",
  ): Promise<"created" | "updated"> {
    this.assertPermission(principal, "inventory.opening_stock.import");
    const allowedWarehouseIds = await resolveAllowedWarehouseIds(tx, principal);
    if (
      allowedWarehouseIds !== null &&
      !allowedWarehouseIds.includes(input.warehouseId)
    ) {
      throw new ForbiddenError("You are not assigned to this warehouse.");
    }

    const targetQty = new Decimal(input.targetQuantity);
    if (targetQty.isNaN() || targetQty.lt(0)) {
      throw new AppError(
        "VALIDATION_ERROR",
        "Opening quantity must be a non-negative number.",
        422,
      );
    }

    const mainLocationId = await this.resolveMainLocationId(
      principal.companyId,
      input.warehouseId,
      tx,
    );

    await this.repo.ensureStockBalance(
      principal.companyId,
      input.warehouseId,
      input.itemId,
      tx,
      {
        locationId: mainLocationId,
        brandOfferingId: input.brandOfferingId,
      },
    );

    const balance = await this.repo.getStockBalanceForUpdate(
      input.warehouseId,
      input.itemId,
      tx,
      {
        locationId: mainLocationId,
        brandOfferingId: input.brandOfferingId,
      },
    );
    if (!balance) {
      throw new Error("Failed to lock stock balance row.");
    }

    const history = await this.repo.findOpeningStockLedgerHistory(
      principal.companyId,
      input.warehouseId,
      mainLocationId,
      input.itemId,
      input.brandOfferingId,
      tx,
    );

    const openingEntries = history.filter((e) => e.sourceType === "opening_balance");
    const currentOnHand = new Decimal(balance.quantityOnHand);
    const currentReserved = new Decimal(balance.quantityReserved);
    const docDate = input.documentDate ?? getBusinessDayString(new Date());

    if (openingEntries.length === 0) {
      if (targetQty.lte(0)) {
        throw new AppError(
          "VALIDATION_ERROR",
          "Initial opening stock quantity must be greater than 0.",
          422,
        );
      }
      if (!input.includePricing) {
        throw new ForbiddenError(
          "Creating a new opening stock balance requires pricing visibility to supply Unit Cost.",
        );
      }

      const unitCost =
        input.unitCost !== null
          ? new Decimal(input.unitCost).toFixed(2)
          : null;

      const docNumber = await this.repo.allocateDocumentNumber(
        principal.companyId,
        "STOCK_DOCUMENT",
        "STK-DOC",
        tx,
      );

      const { header } = await this.repo.createStockDocument(
        {
          companyId: principal.companyId,
          documentNumber: docNumber,
          documentType: "opening_balance",
          sourceWarehouseId: null,
          destinationWarehouseId: input.warehouseId,
          projectId: null,
          referenceNumber: "OPN-IMP",
          documentDate: docDate,
          notes: input.notes ?? "Opening stock imported via Excel Data Exchange",
          postedAt: new Date(),
          postedByUserId: principal.userId,
          status: "posted",
        },
        [
          {
            companyId: principal.companyId,
            lineNumber: 1,
            itemId: input.itemId,
            brandOfferingId: input.brandOfferingId,
            quantity: targetQty.toFixed(4),
            unitRate: unitCost,
            notes: input.notes ?? null,
          },
        ],
        tx,
      );

      const entryNumber = await this.repo.allocateDocumentNumber(
        principal.companyId,
        "STOCK_LEDGER_ENTRY",
        "SLE",
        tx,
      );
      const newOnHand = currentOnHand.plus(targetQty);

      await this.repo.createStockLedgerEntry(
        {
          companyId: principal.companyId,
          entryNumber,
          postingDate: new Date(),
          sourceType: "opening_balance",
          sourceId: header.id,
          sourceReference: `${docNumber} (opening_balance)`,
          warehouseId: input.warehouseId,
          locationId: mainLocationId,
          itemId: input.itemId,
          brandOfferingId: input.brandOfferingId,
          direction: "in",
          quantity: targetQty.toFixed(4),
          balanceBefore: currentOnHand.toFixed(4),
          balanceAfter: newOnHand.toFixed(4),
          unitCost,
          notes: input.notes ?? "Opening stock imported via Excel Data Exchange",
          postedByUserId: principal.userId,
        },
        tx,
      );

      await this.repo.updateStockBalanceQuantities(
        balance.id,
        newOnHand.toFixed(4),
        balance.quantityReserved,
        tx,
      );

      if (isQueryableTx(tx)) {
        await this.evaluateLowStockThresholds(
          tx,
          principal.companyId,
          input.warehouseId,
          [{ itemId: input.itemId, brandOfferingId: input.brandOfferingId }],
        );
      }

      return "created";
    }

    const firstOpening = openingEntries[0]!;
    const originalUnitCost = firstOpening.unitCost ?? null;

    if (input.includePricing && input.unitCost !== null) {
      const normalizedIncomingCost = new Decimal(input.unitCost);
      const costChanged =
        originalUnitCost === null ||
        !normalizedIncomingCost.eq(new Decimal(originalUnitCost));
      if (costChanged) {
        throw new AppError(
          "VALIDATION_ERROR",
          "Opening unit cost can't be changed by import; use the stock adjustment or revaluation workflow once the valuation policy is confirmed.",
          422,
        );
      }
    }

    const recordedOpeningQty = history.reduce((sum, entry) => {
      const q = new Decimal(entry.quantity);
      return entry.direction === "in" ? sum.plus(q) : sum.minus(q);
    }, new Decimal(0));

    const diff = targetQty.minus(recordedOpeningQty);
    if (diff.isZero()) {
      return "updated";
    }

    const direction: "in" | "out" = diff.gt(0) ? "in" : "out";
    const deltaQty = diff.abs();
    const newOnHand =
      direction === "in"
        ? currentOnHand.plus(deltaQty)
        : currentOnHand.minus(deltaQty);

    if (newOnHand.lt(0) || newOnHand.lt(currentReserved)) {
      throw new ConflictError(
        `Opening stock adjustment would reduce on-hand stock (${newOnHand.toFixed(4)}) below zero or reserved quantity (${currentReserved.toFixed(4)}).`,
      );
    }

    const docNumber = await this.repo.allocateDocumentNumber(
      principal.companyId,
      "STOCK_DOCUMENT",
      "STK-DOC",
      tx,
    );
    const linkedRef = `OPN-ADJ:${firstOpening.entryNumber}`;

    const { header } = await this.repo.createStockDocument(
      {
        companyId: principal.companyId,
        documentNumber: docNumber,
        documentType: "adjustment",
        sourceWarehouseId: direction === "out" ? input.warehouseId : null,
        destinationWarehouseId: direction === "in" ? input.warehouseId : null,
        projectId: null,
        referenceNumber: firstOpening.entryNumber,
        documentDate: docDate,
        notes:
          input.notes ??
          `Opening stock reconciliation against ${firstOpening.entryNumber}`,
        postedAt: new Date(),
        postedByUserId: principal.userId,
        status: "posted",
      },
      [
        {
          companyId: principal.companyId,
          lineNumber: 1,
          itemId: input.itemId,
          brandOfferingId: input.brandOfferingId,
          quantity: deltaQty.toFixed(4),
          unitRate: originalUnitCost,
          notes: input.notes ?? null,
        },
      ],
      tx,
    );

    const entryNumber = await this.repo.allocateDocumentNumber(
      principal.companyId,
      "STOCK_LEDGER_ENTRY",
      "SLE",
      tx,
    );

    await this.repo.createStockLedgerEntry(
      {
        companyId: principal.companyId,
        entryNumber,
        postingDate: new Date(),
        sourceType: "adjustment",
        sourceId: header.id,
        sourceReference: linkedRef,
        warehouseId: input.warehouseId,
        locationId: mainLocationId,
        itemId: input.itemId,
        brandOfferingId: input.brandOfferingId,
        direction,
        quantity: deltaQty.toFixed(4),
        balanceBefore: currentOnHand.toFixed(4),
        balanceAfter: newOnHand.toFixed(4),
        unitCost: originalUnitCost,
        notes:
          input.notes ??
          `Opening stock reconciliation against ${firstOpening.entryNumber}`,
        postedByUserId: principal.userId,
      },
      tx,
    );

    await this.repo.updateStockBalanceQuantities(
      balance.id,
      newOnHand.toFixed(4),
      balance.quantityReserved,
      tx,
    );

    if (isQueryableTx(tx)) {
      await this.evaluateLowStockThresholds(
        tx,
        principal.companyId,
        input.warehouseId,
        [{ itemId: input.itemId, brandOfferingId: input.brandOfferingId }],
      );
    }

    return "updated";
  }

  async listStockDocuments(
    principal: AuthenticatedPrincipal,
    params?: { documentType?: string },
  ) {
    this.assertPermission(principal, "inventory.stock.read");
    return this.repo.listStockDocuments(principal.companyId, params);
  }

  async listThresholds(
    principal: AuthenticatedPrincipal,
    warehouseId?: string,
  ) {
    this.assertPermission(principal, "inventory.stock.read");
    const conditions = [
      eq(warehouseItemThresholds.companyId, principal.companyId),
    ];
    if (warehouseId)
      conditions.push(eq(warehouseItemThresholds.warehouseId, warehouseId));
    return this.repo.withTransaction(async (tx) =>
      tx
        .select({
          id: warehouseItemThresholds.id,
          warehouseId: warehouseItemThresholds.warehouseId,
          warehouseCode: warehouses.code,
          warehouseName: warehouses.name,
          itemId: warehouseItemThresholds.itemId,
          itemCode: items.code,
          itemName: items.name,
          brandOfferingId: warehouseItemThresholds.brandOfferingId,
          brandName: brands.name,
          manufacturerModel: itemBrandOfferings.manufacturerModel,
          unitSymbol: units.symbol,
          minStock: warehouseItemThresholds.minStock,
          maxStock: warehouseItemThresholds.maxStock,
          lowStockAlertActive: warehouseItemThresholds.lowStockAlertActive,
          lowStockAlertSentAt: warehouseItemThresholds.lowStockAlertSentAt,
          updatedByUserId: warehouseItemThresholds.updatedByUserId,
          updatedByUserName: users.name,
          rowVersion: warehouseItemThresholds.rowVersion,
          updatedAt: warehouseItemThresholds.updatedAt,
        })
        .from(warehouseItemThresholds)
        .innerJoin(
          warehouses,
          eq(warehouses.id, warehouseItemThresholds.warehouseId),
        )
        .innerJoin(items, eq(items.id, warehouseItemThresholds.itemId))
        .innerJoin(units, eq(units.id, items.unitId))
        .leftJoin(
          itemBrandOfferings,
          eq(itemBrandOfferings.id, warehouseItemThresholds.brandOfferingId),
        )
        .leftJoin(brands, eq(brands.id, itemBrandOfferings.brandId))
        .leftJoin(users, eq(users.id, warehouseItemThresholds.updatedByUserId))
        .where(and(...conditions))
        .orderBy(
          desc(warehouseItemThresholds.lowStockAlertActive),
          warehouseItemThresholds.updatedAt,
        ),
    );
  }

  async upsertThreshold(
    principal: AuthenticatedPrincipal,
    payload: unknown,
    requestId = "inventory",
  ) {
    this.assertPermission(principal, "inventory.threshold.manage");
    const parsed = upsertThresholdSchema.parse(payload);
    const minStock = new Decimal(parsed.minStock).toFixed(4);
    const maxStock = new Decimal(parsed.maxStock).toFixed(4);
    return this.repo.withTransaction(async (tx) => {
      await tx.execute(
        sql`SELECT id FROM warehouses WHERE company_id = ${principal.companyId} AND id = ${parsed.warehouseId} FOR UPDATE`,
      );
      const existing = await tx
        .select()
        .from(warehouseItemThresholds)
        .where(
          and(
            eq(warehouseItemThresholds.companyId, principal.companyId),
            eq(warehouseItemThresholds.warehouseId, parsed.warehouseId),
            eq(warehouseItemThresholds.itemId, parsed.itemId),
            parsed.brandOfferingId
              ? eq(
                  warehouseItemThresholds.brandOfferingId,
                  parsed.brandOfferingId,
                )
              : isNull(warehouseItemThresholds.brandOfferingId),
          ),
        )
        .limit(1);

      let row;
      if (existing[0]) {
        const [updated] = await tx
          .update(warehouseItemThresholds)
          .set({
            minStock,
            maxStock,
            updatedByUserId: principal.userId,
            rowVersion: sql`${warehouseItemThresholds.rowVersion} + 1`,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(warehouseItemThresholds.id, existing[0].id),
              eq(warehouseItemThresholds.rowVersion, existing[0].rowVersion),
            ),
          )
          .returning();
        if (!updated)
          throw new ConflictError(
            "Threshold changed concurrently. Please reload.",
          );
        row = updated;
      } else {
        const [inserted] = await tx
          .insert(warehouseItemThresholds)
          .values({
            companyId: principal.companyId,
            warehouseId: parsed.warehouseId,
            itemId: parsed.itemId,
            brandOfferingId: parsed.brandOfferingId ?? null,
            minStock,
            maxStock,
            updatedByUserId: principal.userId,
          })
          .returning();
        row = inserted!;
      }

      await this.evaluateLowStockThresholds(
        tx,
        principal.companyId,
        parsed.warehouseId,
        [
          {
            itemId: parsed.itemId,
            brandOfferingId: parsed.brandOfferingId ?? null,
          },
        ],
      );
      await createAuthRepository(tx).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: "inventory.threshold_upserted",
        targetType: "warehouse_item_threshold",
        targetId: row.id,
        requestId,
        metadata: {
          warehouseId: parsed.warehouseId,
          itemId: parsed.itemId,
          brandOfferingId: parsed.brandOfferingId ?? null,
          minStock,
          maxStock,
        },
      });
      return row;
    });
  }

  async listReplenishmentRequests(
    principal: AuthenticatedPrincipal,
    params?: { warehouseId?: string; status?: string },
  ) {
    this.assertPermission(principal, "inventory.stock.read");
    const conditions = [
      eq(storeReplenishmentRequests.companyId, principal.companyId),
    ];
    if (params?.warehouseId)
      conditions.push(
        eq(storeReplenishmentRequests.warehouseId, params.warehouseId),
      );
    if (params?.status)
      conditions.push(
        eq(
          storeReplenishmentRequests.status,
          params.status as "open" | "ordered" | "dismissed",
        ),
      );

    return this.repo.withTransaction(async (tx) =>
      tx
        .select({
          id: storeReplenishmentRequests.id,
          srrNumber: storeReplenishmentRequests.srrNumber,
          warehouseId: storeReplenishmentRequests.warehouseId,
          warehouseName: warehouses.name,
          itemId: storeReplenishmentRequests.itemId,
          itemCode: items.code,
          itemName: items.name,
          brandOfferingId: storeReplenishmentRequests.brandOfferingId,
          brandName: brands.name,
          unitId: items.unitId,
          unitSymbol: units.symbol,
          requestedQty: storeReplenishmentRequests.requestedQty,
          currentFreeQty: storeReplenishmentRequests.currentFreeQty,
          minStock: storeReplenishmentRequests.minStock,
          maxStock: storeReplenishmentRequests.maxStock,
          status: storeReplenishmentRequests.status,
          linkedPoId: storeReplenishmentRequests.linkedPoId,
          requestedByUserId: storeReplenishmentRequests.requestedByUserId,
          requestedByUserName: users.name,
          notes: storeReplenishmentRequests.notes,
          rowVersion: storeReplenishmentRequests.rowVersion,
          createdAt: storeReplenishmentRequests.createdAt,
        })
        .from(storeReplenishmentRequests)
        .innerJoin(
          warehouses,
          eq(warehouses.id, storeReplenishmentRequests.warehouseId),
        )
        .innerJoin(items, eq(items.id, storeReplenishmentRequests.itemId))
        .innerJoin(units, eq(units.id, items.unitId))
        .innerJoin(
          users,
          eq(users.id, storeReplenishmentRequests.requestedByUserId),
        )
        .leftJoin(
          itemBrandOfferings,
          eq(itemBrandOfferings.id, storeReplenishmentRequests.brandOfferingId),
        )
        .leftJoin(brands, eq(brands.id, itemBrandOfferings.brandId))
        .where(and(...conditions))
        .orderBy(desc(storeReplenishmentRequests.createdAt)),
    );
  }

  async createReplenishmentRequest(
    principal: AuthenticatedPrincipal,
    payload: unknown,
    requestId = "inventory",
  ) {
    this.assertPermission(principal, "inventory.replenishment.request");
    const parsed = createReplenishmentRequestSchema.parse(payload);
    return this.repo.withTransaction(async (tx) => {
      const thresholdRows = await tx
        .select()
        .from(warehouseItemThresholds)
        .where(
          and(
            eq(warehouseItemThresholds.companyId, principal.companyId),
            eq(warehouseItemThresholds.warehouseId, parsed.warehouseId),
            eq(warehouseItemThresholds.itemId, parsed.itemId),
            parsed.brandOfferingId
              ? eq(
                  warehouseItemThresholds.brandOfferingId,
                  parsed.brandOfferingId,
                )
              : isNull(warehouseItemThresholds.brandOfferingId),
          ),
        )
        .limit(1);
      const threshold = thresholdRows[0];
      if (!threshold)
        throw new AppError(
          "VALIDATION_ERROR",
          "Configure min/max stock before creating a replenishment request.",
          422,
        );

      const locations = await this.repo.ensureWarehouseSystemLocations(
        principal.companyId,
        parsed.warehouseId,
        tx,
      );
      await this.repo.ensureStockBalance(
        principal.companyId,
        parsed.warehouseId,
        parsed.itemId,
        tx,
        {
          locationId: locations.mainLocation.id,
          brandOfferingId: parsed.brandOfferingId ?? null,
        },
      );
      const balance = await this.repo.getStockBalanceForUpdate(
        parsed.warehouseId,
        parsed.itemId,
        tx,
        {
          locationId: locations.mainLocation.id,
          brandOfferingId: parsed.brandOfferingId ?? null,
        },
      );
      const rawFree = new Decimal(balance?.quantityOnHand ?? "0").minus(
        new Decimal(balance?.quantityReserved ?? "0"),
      );
      const free = rawFree.gte(0) ? rawFree : new Decimal(0);
      const number = await this.repo.allocateDocumentNumber(
        principal.companyId,
        "STORE_REPLENISHMENT_REQUEST",
        "SRR",
        tx,
      );
      const [row] = await tx
        .insert(storeReplenishmentRequests)
        .values({
          companyId: principal.companyId,
          srrNumber: number,
          warehouseId: parsed.warehouseId,
          itemId: parsed.itemId,
          brandOfferingId: parsed.brandOfferingId ?? null,
          requestedQty: new Decimal(parsed.requestedQty).toFixed(4),
          currentFreeQty: free.toFixed(4),
          minStock: threshold.minStock,
          maxStock: threshold.maxStock,
          requestedByUserId: principal.userId,
          notes: parsed.notes ?? null,
        })
        .returning();

      const purchaseUsers = await tx
        .selectDistinct({ id: users.id })
        .from(users)
        .innerJoin(
          userRoleAssignments,
          eq(userRoleAssignments.userId, users.id),
        )
        .innerJoin(roles, eq(roles.id, userRoleAssignments.roleId))
        .where(
          and(
            eq(users.companyId, principal.companyId),
            eq(users.status, "active"),
            inArray(roles.code, ["purchase_executive", "purchase_manager"]),
          ),
        );
      if (purchaseUsers.length > 0) {
        await createNotificationRepository(tx).createMany(
          purchaseUsers.map((u) => ({
            companyId: principal.companyId,
            recipientUserId: u.id,
            type: "inventory.replenishment_requested",
            severity: "warning",
            title: "Store replenishment requested",
            message: `${number} was submitted for store replenishment (${new Decimal(parsed.requestedQty).toFixed(2)} units).`,
            link: "/procurement/requisitions?tab=replenishment",
            targetType: "store_replenishment_request",
            targetId: row!.id,
            dedupKey: `srr-created:${row!.id}:${u.id}`,
          })),
        );
      }

      await createAuthRepository(tx).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: "inventory.replenishment_requested",
        targetType: "store_replenishment_request",
        targetId: row!.id,
        requestId,
        metadata: {
          srrNumber: number,
          warehouseId: parsed.warehouseId,
          itemId: parsed.itemId,
          requestedQty: parsed.requestedQty,
        },
      });
      return row;
    });
  }

  async evaluateLowStockThresholds(
    tx: TxOrDb,
    companyId: string,
    warehouseId: string,
    pairs: Array<{ itemId: string; brandOfferingId: string | null }>,
  ) {
    const seen = new Set<string>();
    for (const pair of pairs) {
      const key = `${pair.itemId}:${pair.brandOfferingId ?? ""}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const thresholdRows = await tx
        .select()
        .from(warehouseItemThresholds)
        .where(
          and(
            eq(warehouseItemThresholds.companyId, companyId),
            eq(warehouseItemThresholds.warehouseId, warehouseId),
            eq(warehouseItemThresholds.itemId, pair.itemId),
            pair.brandOfferingId
              ? eq(
                  warehouseItemThresholds.brandOfferingId,
                  pair.brandOfferingId,
                )
              : isNull(warehouseItemThresholds.brandOfferingId),
          ),
        )
        .for("update")
        .limit(1);
      const threshold = thresholdRows[0];
      if (!threshold) continue;

      const locations = await this.repo.ensureWarehouseSystemLocations(
        companyId,
        warehouseId,
        tx,
      );
      await this.repo.ensureStockBalance(
        companyId,
        warehouseId,
        pair.itemId,
        tx,
        {
          locationId: locations.mainLocation.id,
          brandOfferingId: pair.brandOfferingId,
        },
      );
      const balance = await this.repo.getStockBalanceForUpdate(
        warehouseId,
        pair.itemId,
        tx,
        {
          locationId: locations.mainLocation.id,
          brandOfferingId: pair.brandOfferingId,
        },
      );
      const rawFree = new Decimal(balance?.quantityOnHand ?? "0").minus(
        new Decimal(balance?.quantityReserved ?? "0"),
      );
      const free = rawFree.gte(0) ? rawFree : new Decimal(0);

      // Low-stock threshold evaluates strictly MainFree = max(0, MainOnHand - MainReserved)
      // on the warehouse's MAIN location. Do not include outbound IN_TRANSIT, project SITE,
      // or unreceived open PO stock here (getFulfillmentPlan accounts for IncomingOpenPO separately).
      const effective = free;
      const min = new Decimal(threshold.minStock);
      const now = new Date();
      if (effective.lt(min) && !threshold.lowStockAlertActive) {
        const nextRowVersion = threshold.rowVersion + 1;
        await tx
          .update(warehouseItemThresholds)
          .set({
            lowStockAlertActive: true,
            lowStockAlertSentAt: now,
            updatedAt: now,
            rowVersion: nextRowVersion,
          })
          .where(eq(warehouseItemThresholds.id, threshold.id));

        const [itemInfo] = await tx
          .select({ code: items.code, name: items.name })
          .from(items)
          .where(eq(items.id, pair.itemId))
          .limit(1);
        const [whInfo] = await tx
          .select({ name: warehouses.name })
          .from(warehouses)
          .where(eq(warehouses.id, warehouseId))
          .limit(1);

        const recipients = await tx
          .selectDistinct({ id: users.id })
          .from(users)
          .innerJoin(
            userRoleAssignments,
            eq(userRoleAssignments.userId, users.id),
          )
          .innerJoin(roles, eq(roles.id, userRoleAssignments.roleId))
          .where(
            and(
              eq(users.companyId, companyId),
              eq(users.status, "active"),
              inArray(roles.code, [
                "storekeeper",
                "purchase_executive",
                "purchase_manager",
              ]),
            ),
          );

        const label = itemInfo
          ? `${itemInfo.code} (${itemInfo.name})`
          : pair.itemId;
        const whLabel = whInfo?.name ?? warehouseId;
        const episodeKey = `inventory-low-stock:${warehouseId}:${pair.itemId}:${pair.brandOfferingId ?? "generic"}:v${nextRowVersion}`;

        if (recipients.length > 0) {
          await createNotificationRepository(tx).createMany(
            recipients.map((recipient) => ({
              companyId,
              recipientUserId: recipient.id,
              type: "inventory.low_stock_alert",
              severity: "warning",
              title: "Low stock alert",
              message: `${label} at ${whLabel} dropped below Min (${effective.toFixed(2)} < ${min.toFixed(2)}).`,
              link: "/inventory",
              targetType: "warehouse",
              targetId: warehouseId,
              dedupKey: `${episodeKey}:${recipient.id}`,
            })),
          );
        }

        await tx
          .insert(outboxJobs)
          .values({
            companyId,
            type: "inventory.low_stock_alert",
            payload: {
              warehouseId,
              itemId: pair.itemId,
              brandOfferingId: pair.brandOfferingId,
              effectiveStock: effective.toFixed(4),
              minStock: min.toFixed(4),
              maxStock: threshold.maxStock,
            },
            dedupKey: episodeKey,
          })
          .onConflictDoNothing();
      } else if (effective.gte(min) && threshold.lowStockAlertActive) {
        await tx
          .update(warehouseItemThresholds)
          .set({
            lowStockAlertActive: false,
            lowStockAlertSentAt: null,
            updatedAt: now,
            rowVersion: threshold.rowVersion + 1,
          })
          .where(eq(warehouseItemThresholds.id, threshold.id));
      }
    }
  }

  async listMirRequests(
    principal: AuthenticatedPrincipal,
    params: { warehouseId?: string; projectId?: string; status?: string },
  ) {
    this.assertPermission(principal, "inventory.stock.read");
    const conditions = [
      eq(materialIssueRequests.companyId, principal.companyId),
      storeProjectScopeCondition(
        principal.companyId,
        principal.userId,
        hasCompanyStoreVisibility(principal),
        materialIssueRequests.projectId,
      ),
    ];
    if (params.warehouseId)
      conditions.push(
        eq(materialIssueRequests.warehouseId, params.warehouseId),
      );
    if (params.projectId)
      conditions.push(eq(materialIssueRequests.projectId, params.projectId));
    if (params.status)
      conditions.push(
        eq(
          materialIssueRequests.status,
          params.status as
            | "pending_approval"
            | "open"
            | "partially_dispatched"
            | "dispatched"
            | "completed"
            | "short_closed"
            | "cancelled",
        ),
      );

    return this.repo.withTransaction(async (tx) => {
      const headers = await tx
        .select({
          id: materialIssueRequests.id,
          mirNumber: materialIssueRequests.mirNumber,
          projectId: materialIssueRequests.projectId,
          projectNumber: projects.projectNumber,
          projectTitle: projects.title,
          quotationRevisionId: materialIssueRequests.quotationRevisionId,
          warehouseId: materialIssueRequests.warehouseId,
          warehouseCode: warehouses.code,
          warehouseName: warehouses.name,
          status: materialIssueRequests.status,
          requestCategory: materialIssueRequests.requestCategory,
          reason: materialIssueRequests.reason,
          nonConsumableExceptionBy: materialIssueRequests.nonConsumableExceptionBy,
          nonConsumableExceptionReason: materialIssueRequests.nonConsumableExceptionReason,
          approvedByUserId: materialIssueRequests.approvedByUserId,
          approvedAt: materialIssueRequests.approvedAt,
          requestedByUserId: materialIssueRequests.requestedByUserId,
          requestedByUserName: users.name,
          notes: materialIssueRequests.notes,
          rowVersion: materialIssueRequests.rowVersion,
          createdAt: materialIssueRequests.createdAt,
        })
        .from(materialIssueRequests)
        .innerJoin(projects, eq(projects.id, materialIssueRequests.projectId))
        .innerJoin(
          warehouses,
          eq(warehouses.id, materialIssueRequests.warehouseId),
        )
        .innerJoin(users, eq(users.id, materialIssueRequests.requestedByUserId))
        .where(and(...conditions))
        .orderBy(desc(materialIssueRequests.createdAt));

      const approverIds = Array.from(
        new Set(headers.map((h) => h.approvedByUserId).filter((id): id is string => Boolean(id))),
      );
      const approverRows = approverIds.length > 0
        ? await tx.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, approverIds))
        : [];
      const approverNameMap = new Map(approverRows.map((u) => [u.id, u.name]));

      return Promise.all(
        headers.map(async (header) => {
          const lines = await tx
            .select({
              id: materialIssueRequestLines.id,
              lineNumber: materialIssueRequestLines.lineNumber,
              quotationLineId: materialIssueRequestLines.quotationLineId,
              itemId: materialIssueRequestLines.itemId,
              itemCode: items.code,
              itemName: items.name,
              itemType: items.itemType,
              brandOfferingId: materialIssueRequestLines.brandOfferingId,
              brandName: brands.name,
              manufacturerModel: itemBrandOfferings.manufacturerModel,
              unitId: materialIssueRequestLines.unitId,
              unitSymbol: units.symbol,
              requestedQty: materialIssueRequestLines.requestedQty,
              reservedQty: materialIssueRequestLines.reservedQty,
              dispatchedQty: materialIssueRequestLines.dispatchedQty,
              directFulfilledQty: materialIssueRequestLines.directFulfilledQty,
              verifiedReceivedQty:
                materialIssueRequestLines.verifiedReceivedQty,
              damagedOrShortQty: materialIssueRequestLines.damagedOrShortQty,
              reservationId: materialIssueRequestLines.reservationId,
            })
            .from(materialIssueRequestLines)
            .innerJoin(items, eq(items.id, materialIssueRequestLines.itemId))
            .innerJoin(units, eq(units.id, materialIssueRequestLines.unitId))
            .leftJoin(
              itemBrandOfferings,
              eq(
                itemBrandOfferings.id,
                materialIssueRequestLines.brandOfferingId,
              ),
            )
            .leftJoin(brands, eq(brands.id, itemBrandOfferings.brandId))
            .where(eq(materialIssueRequestLines.mirId, header.id))
            .orderBy(materialIssueRequestLines.lineNumber);
          return {
            ...header,
            approvedByUserName: header.approvedByUserId ? (approverNameMap.get(header.approvedByUserId) ?? null) : null,
            lines,
          };
        }),
      );
    });
  }

  async listConsumableCatalog(principal: AuthenticatedPrincipal) {
    if (
      !hasPermission(principal, "inventory.stock.read") &&
      !hasPermission(principal, "inventory.request.create") &&
      !isAdministrator(principal)
    ) {
      throw new ForbiddenError("Forbidden: missing permission to read consumable catalog.");
    }
    const catalogItems = await this.repo.withTransaction(async (tx) =>
      tx
        .select({
          id: items.id,
          code: items.code,
          name: items.name,
          itemType: items.itemType,
          unitId: items.unitId,
          unitSymbol: units.symbol,
          allowFractional: units.allowFractional,
        })
        .from(items)
        .innerJoin(units, eq(units.id, items.unitId))
        .where(and(eq(items.companyId, principal.companyId), isMasterCatalogItemCondition(), eq(items.status, "active")))
        .orderBy(items.name),
    );
    return { catalogItems };
  }

  async listSiteConsumableShortages(principal: AuthenticatedPrincipal) {
    if (
      !hasPermission(principal, "procurement.sourcing.read") &&
      !hasPermission(principal, "procurement.requisition.create") &&
      !isAdministrator(principal)
    ) {
      throw new ForbiddenError("Forbidden: procurement permission required.");
    }
    return this.repo.withTransaction(async (tx) => {
      const waitingStatusSql = sql.join(
        ["awaiting_stock", "partially_dispatched_awaiting_stock"].map(
          (s) => sql`${s}`,
        ),
        sql`, `,
      );
      const mirRows = await tx
        .select({
          mirId: materialIssueRequests.id,
          mirNumber: materialIssueRequests.mirNumber,
          projectId: materialIssueRequests.projectId,
          projectNumber: projects.projectNumber,
          projectTitle: projects.title,
          warehouseId: materialIssueRequests.warehouseId,
          warehouseCode: warehouses.code,
          warehouseName: warehouses.name,
          status: materialIssueRequests.status,
          reason: materialIssueRequests.reason,
          nonConsumableExceptionReason:
            materialIssueRequests.nonConsumableExceptionReason,
          requestedByUserName: users.name,
          approvedAt: materialIssueRequests.approvedAt,
          createdAt: materialIssueRequests.createdAt,
          mirLineId: materialIssueRequestLines.id,
          lineNumber: materialIssueRequestLines.lineNumber,
          itemId: materialIssueRequestLines.itemId,
          itemCode: items.code,
          itemName: items.name,
          itemType: items.itemType,
          brandOfferingId: materialIssueRequestLines.brandOfferingId,
          brandName: brands.name,
          unitId: materialIssueRequestLines.unitId,
          unitSymbol: units.symbol,
          requestedQty: materialIssueRequestLines.requestedQty,
          reservedQty: materialIssueRequestLines.reservedQty,
          dispatchedQty: materialIssueRequestLines.dispatchedQty,
          directFulfilledQty: materialIssueRequestLines.directFulfilledQty,
        })
        .from(materialIssueRequestLines)
        .innerJoin(
          materialIssueRequests,
          eq(materialIssueRequests.id, materialIssueRequestLines.mirId),
        )
        .innerJoin(projects, eq(projects.id, materialIssueRequests.projectId))
        .innerJoin(warehouses, eq(warehouses.id, materialIssueRequests.warehouseId))
        .innerJoin(users, eq(users.id, materialIssueRequests.requestedByUserId))
        .innerJoin(items, eq(items.id, materialIssueRequestLines.itemId))
        .innerJoin(units, eq(units.id, materialIssueRequestLines.unitId))
        .leftJoin(
          itemBrandOfferings,
          eq(itemBrandOfferings.id, materialIssueRequestLines.brandOfferingId),
        )
        .leftJoin(brands, eq(brands.id, itemBrandOfferings.brandId))
        .where(
          and(
            eq(materialIssueRequests.companyId, principal.companyId),
            eq(materialIssueRequests.requestCategory, "site_consumable"),
            sql`${materialIssueRequests.status}::text in (${waitingStatusSql})`,
          ),
        )
        .orderBy(
          asc(materialIssueRequests.createdAt),
          asc(materialIssueRequests.id),
          asc(materialIssueRequestLines.lineNumber),
        );

      if (mirRows.length === 0) {
        return [];
      }

      const projectIds = Array.from(new Set(mirRows.map((r) => r.projectId)));
      const itemIds = Array.from(new Set(mirRows.map((r) => r.itemId)));
      const openReqRows = await tx
        .select({
          reqLineId: procurementRequisitionLines.id,
          projectId: procurementRequisitions.projectId,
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
            eq(procurementRequisitions.requestCategory, "site_consumable"),
            sql`${procurementRequisitions.status}::text in ('pending_approval', 'open', 'sourcing', 'selected')`,
            inArray(procurementRequisitions.projectId, projectIds),
            inArray(procurementRequisitionLines.itemId, itemIds),
          ),
        );

      const poolByKey = new Map<string, Decimal>();
      const seenReqLines = new Set<string>();
      for (const r of openReqRows) {
        if (!r.projectId || seenReqLines.has(r.reqLineId)) continue;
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
          const key = `${r.projectId}:${r.itemId}:${r.brandOfferingId ?? ""}`;
          poolByKey.set(key, (poolByKey.get(key) ?? new Decimal(0)).plus(openQty));
        }
      }

      const grouped = new Map<
        string,
        {
          mirId: string;
          mirNumber: string;
          projectId: string;
          projectNumber: string;
          projectTitle: string;
          warehouseId: string;
          warehouseCode: string;
          warehouseName: string;
          status: string;
          reason: string | null;
          nonConsumableExceptionReason: string | null;
          requestedByUserName: string;
          approvedAt: string | null;
          createdAt: string;
          lines: Array<{
            mirLineId: string;
            lineNumber: number;
            itemId: string;
            itemCode: string;
            itemName: string;
            itemType: string;
            brandOfferingId: string | null;
            brandName: string | null;
            unitId: string;
            unitSymbol: string;
            requestedQty: string;
            reservedQty: string;
            dispatchedQty: string;
            directFulfilledQty: string;
            shortfallQty: string;
            alreadyRequisitionedQty: string;
            netShortfallToOrder: string;
          }>;
        }
      >();

      for (const r of mirRows) {
        const covered = Decimal.max(
          new Decimal(r.reservedQty),
          new Decimal(r.dispatchedQty),
        ).plus(r.directFulfilledQty ?? "0");
        const shortfall = Decimal.max(
          new Decimal(0),
          new Decimal(r.requestedQty).minus(covered),
        );
        if (shortfall.lte(0)) continue;

        const key = `${r.projectId}:${r.itemId}:${r.brandOfferingId ?? ""}`;
        const availablePool = poolByKey.get(key) ?? new Decimal(0);
        const alreadyRequisitioned = Decimal.min(shortfall, availablePool);
        poolByKey.set(
          key,
          Decimal.max(new Decimal(0), availablePool.minus(alreadyRequisitioned)),
        );
        const netToOrder = shortfall.minus(alreadyRequisitioned);

        let group = grouped.get(r.mirId);
        if (!group) {
          group = {
            mirId: r.mirId,
            mirNumber: r.mirNumber,
            projectId: r.projectId,
            projectNumber: r.projectNumber,
            projectTitle: r.projectTitle,
            warehouseId: r.warehouseId,
            warehouseCode: r.warehouseCode,
            warehouseName: r.warehouseName,
            status: r.status,
            reason: r.reason,
            nonConsumableExceptionReason: r.nonConsumableExceptionReason,
            requestedByUserName: r.requestedByUserName,
            approvedAt: r.approvedAt ? r.approvedAt.toISOString() : null,
            createdAt: r.createdAt.toISOString(),
            lines: [],
          };
          grouped.set(r.mirId, group);
        }
        group.lines.push({
          mirLineId: r.mirLineId,
          lineNumber: r.lineNumber,
          itemId: r.itemId,
          itemCode: r.itemCode,
          itemName: r.itemName,
          itemType: r.itemType,
          brandOfferingId: r.brandOfferingId,
          brandName: r.brandName,
          unitId: r.unitId,
          unitSymbol: r.unitSymbol,
          requestedQty: r.requestedQty,
          reservedQty: r.reservedQty,
          dispatchedQty: r.dispatchedQty,
          directFulfilledQty: r.directFulfilledQty,
          shortfallQty: shortfall.toFixed(4),
          alreadyRequisitionedQty: alreadyRequisitioned.toFixed(4),
          netShortfallToOrder: netToOrder.toFixed(4),
        });
      }

      return Array.from(grouped.values()).filter((g) => g.lines.length > 0);
    });
  }

  async createMir(
    principal: AuthenticatedPrincipal,
    payload: unknown,
    requestId = "inventory",
  ) {
    this.assertPermission(principal, "inventory.request.create");
    const parsed = createMirSchema.parse(payload);
    return this.repo.withTransaction(async (tx) => {
      const [projectRow] = await tx
        .select({ id: projects.id, status: projects.status })
        .from(projects)
        .where(
          and(
            eq(projects.companyId, principal.companyId),
            eq(projects.id, parsed.projectId),
          ),
        )
        .limit(1);
      if (!projectRow) {
        throw new NotFoundError("Project not found.");
      }
      assertProjectWritable(
        projectRow.status,
        parsed.isWarrantyCost ? "mir_warranty_create" : "mir_create",
        { isWarrantyCost: parsed.isWarrantyCost },
      );
      await this.assertStoreProjectAccess(tx, principal, parsed.projectId);

      const isSiteConsumable = parsed.requestCategory === "site_consumable";
      let hasNonConsumableItem = false;
      let mirroredLines: Array<{
        originalIndex: number;
        input: {
          quotationLineId: string | null;
          variationLineId?: string | null;
          itemId: string;
          brandOfferingId?: string | null;
          unitId: string;
          systemPackCode?: string | null;
          requestedQty: string;
        };
      }> = [];

      if (!isSiteConsumable) {
        await acquireProjectBoqLock(tx, principal.companyId, parsed.projectId);

        const [revisionRow] = await tx
          .select({ revision: quotationRevisions, quotation: quotations })
          .from(quotationRevisions)
          .innerJoin(
            quotations,
            eq(quotations.id, quotationRevisions.quotationId),
          )
          .where(
            and(
              eq(quotationRevisions.companyId, principal.companyId),
              eq(quotationRevisions.id, parsed.quotationRevisionId!),
              eq(quotationRevisions.status, "accepted"),
            ),
          )
          .limit(1);
        if (!revisionRow)
          throw new ConflictError(
            "Only an Accepted quotation revision can create a material issue request.",
          );

        mirroredLines = await Promise.all(
          parsed.lines.map(async (input, originalIndex) => {
            if (input.quotationLineId) {
              const [match] = await tx
                .select({ quotationLine: quotationLines, boqLine: boqLines })
                .from(quotationLines)
                .innerJoin(boqLines, eq(boqLines.id, quotationLines.boqLineId))
                .where(
                  and(
                    eq(quotationLines.companyId, principal.companyId),
                    eq(
                      quotationLines.quotationRevisionId,
                      parsed.quotationRevisionId!,
                    ),
                    eq(quotationLines.id, input.quotationLineId),
                  ),
                )
                .limit(1);
              if (!match)
                throw new AppError(
                  "VALIDATION_ERROR",
                  "MIR line must match the exact accepted quotation line.",
                  422,
                );
              if (match.boqLine.itemId !== input.itemId)
                throw new ConflictError(
                  "Quotation item does not match the MIR line.",
                );
              if (
                (match.quotationLine.offeringId ?? null) !==
                (input.brandOfferingId ?? null)
              )
                throw new ConflictError(
                  "Quotation brand/offering does not match the MIR line.",
                );
              if (match.boqLine.unitId !== input.unitId)
                throw new ConflictError(
                  "Quotation unit does not match the MIR line.",
                );
              return {
                originalIndex,
                input: {
                  ...input,
                  quotationLineId: input.quotationLineId,
                  variationLineId: input.variationLineId ?? null,
                  itemId: match.boqLine.itemId,
                },
              };
            }

            if (!input.variationLineId) {
              throw new AppError(
                "VALIDATION_ERROR",
                "MIR line must reference an accepted quotation line or an approved variation line.",
                422,
              );
            }

            const [varMatch] = await tx
              .select({
                id: projectVariationLines.id,
                itemId: projectVariationLines.itemId,
                brandOfferingId: projectVariationLines.brandOfferingId,
                unitId: sql<string>`coalesce(${projectVariationLines.unitId}, ${items.unitId})`,
              })
              .from(projectVariationLines)
              .innerJoin(
                projectVariations,
                eq(projectVariations.id, projectVariationLines.variationId),
              )
              .innerJoin(items, eq(items.id, projectVariationLines.itemId))
              .where(
                and(
                  eq(projectVariations.companyId, principal.companyId),
                  eq(projectVariations.projectId, parsed.projectId),
                  eq(projectVariations.status, "customer_approved"),
                  eq(projectVariationLines.id, input.variationLineId),
                ),
              )
              .limit(1);
            if (!varMatch) {
              throw new AppError(
                "VALIDATION_ERROR",
                "MIR variation line must belong to a customer-approved variation on this project.",
                422,
              );
            }
            if (varMatch.itemId !== input.itemId)
              throw new ConflictError("Variation item does not match the MIR line.");
            if ((varMatch.brandOfferingId ?? null) !== (input.brandOfferingId ?? null))
              throw new ConflictError("Variation brand/offering does not match the MIR line.");
            if (varMatch.unitId !== input.unitId)
              throw new ConflictError("Variation unit does not match the MIR line.");
            return {
              originalIndex,
              input: {
                ...input,
                quotationLineId: null,
                variationLineId: varMatch.id,
                itemId: varMatch.itemId,
              },
            };
          }),
        );

        const boqBalances = await getProjectBoqBalances(
          tx,
          principal.companyId,
          parsed.projectId,
        );
        if (
          boqBalances.length === 0 ||
          boqBalances[0]!.quotationRevisionId !== parsed.quotationRevisionId
        ) {
          throw new ConflictError(
            "Accepted quotation revision does not match the project's commercial baseline.",
          );
        }
        const balanceByScope = new Map(
          boqBalances.map((balance) => [
            boqScopeKey(balance.itemId, balance.brandOfferingId),
            balance,
          ]),
        );
        const requestedByScope = new Map<string, Decimal>();
        for (const { input } of mirroredLines) {
          const scopeKey = boqScopeKey(input.itemId, input.brandOfferingId ?? null);
          const prev = requestedByScope.get(scopeKey) ?? new Decimal(0);
          requestedByScope.set(scopeKey, prev.plus(input.requestedQty));
        }
        for (const [scopeKey, requestedTotal] of requestedByScope.entries()) {
          const bal = balanceByScope.get(scopeKey);
          if (!bal) {
            throw new AppError(
              "BOQ_QUANTITY_EXCEEDED",
              "Requested item or brand is not part of this project's accepted BOQ.",
              409,
              {
                approved: "0.0000",
                delivered: "0.0000",
                grossDelivered: "0.0000",
                returned: "0.0000",
                pending: "0.0000",
                requestable: "0.0000",
                requested: requestedTotal.toFixed(4),
              },
            );
          }
          if (requestedTotal.gt(new Decimal(bal.requestable))) {
            throw new AppError(
              "BOQ_QUANTITY_EXCEEDED",
              `Requested quantity (${requestedTotal.toFixed(4)}) exceeds remaining BOQ requestable balance (${bal.requestable}) for ${bal.itemCode} - ${bal.itemName}.`,
              409,
              {
                itemId: bal.itemId,
                brandOfferingId: bal.brandOfferingId,
                approved: bal.approved,
                delivered: bal.netDelivered,
                grossDelivered: bal.grossDelivered,
                returned: bal.returned,
                pending: bal.pending,
                requestable: bal.requestable,
                requested: requestedTotal.toFixed(4),
              },
            );
          }
        }
      } else {
        const itemIds = Array.from(new Set(parsed.lines.map((l) => l.itemId)));
        const unitIds = Array.from(new Set(parsed.lines.map((l) => l.unitId)));
        const [itemRows, unitRows] = await Promise.all([
          tx
            .select({
              id: items.id,
              code: items.code,
              name: items.name,
              itemType: items.itemType,
              status: items.status,
              unitId: items.unitId,
            })
            .from(items)
            .where(and(eq(items.companyId, principal.companyId), inArray(items.id, itemIds))),
          tx
            .select({
              id: units.id,
              allowFractional: units.allowFractional,
            })
            .from(units)
            .where(inArray(units.id, unitIds)),
        ]);
        const itemMap = new Map(itemRows.map((i) => [i.id, i]));
        const unitMap = new Map(unitRows.map((u) => [u.id, u]));

        const canGrantException =
          isAdministrator(principal) ||
          hasPermission(principal, "project.variation.approve") ||
          hasPermission(principal, "project.expense.review");

        for (const [originalIndex, input] of parsed.lines.entries()) {
          const item = itemMap.get(input.itemId);
          if (!item || item.status !== "active") {
            throw new AppError("VALIDATION_ERROR", "Selected site consumable item must be active.", 422);
          }
          const unit = unitMap.get(input.unitId);
          if (!unit) {
            throw new AppError("VALIDATION_ERROR", "Selected unit is invalid.", 422);
          }
          if (!unit.allowFractional && !new Decimal(input.requestedQty).isInteger()) {
            throw new AppError("VALIDATION_ERROR", `Whole-unit quantity is required for ${item.name}.`, 422);
          }
          if (item.itemType !== "consumable") {
            hasNonConsumableItem = true;
          }
          mirroredLines.push({
            originalIndex,
            input: {
              ...input,
              quotationLineId: null,
            },
          });
        }

        if (hasNonConsumableItem && !parsed.isWarrantyCost) {
          const trimmedException = parsed.nonConsumableExceptionReason?.trim() ?? "";
          if (!canGrantException || trimmedException.length < 5) {
            throw new AppError(
              "NON_CONSUMABLE_REQUIRES_EXCEPTION",
              "Standard or equipment items cannot be requested under Site Consumables without Project Manager / Management override and an exception reason (at least 5 characters).",
              422,
            );
          }
        }
      }

      const locations = await this.repo.ensureWarehouseSystemLocations(
        principal.companyId,
        parsed.warehouseId,
        tx,
      );
      const sortedForLock = [...mirroredLines].sort((a, b) => {
        const ka = `${parsed.warehouseId}:${locations.mainLocation.id}:${a.input.itemId}:${a.input.brandOfferingId ?? ""}`;
        const kb = `${parsed.warehouseId}:${locations.mainLocation.id}:${b.input.itemId}:${b.input.brandOfferingId ?? ""}`;
        return ka.localeCompare(kb);
      });

      for (const { input } of sortedForLock) {
        await this.repo.ensureStockBalance(
          principal.companyId,
          parsed.warehouseId,
          input.itemId,
          tx,
          {
            locationId: locations.mainLocation.id,
            brandOfferingId: input.brandOfferingId ?? null,
          },
        );
      }

      const lockedStockStates: Array<{
        originalIndex: number;
        input: (typeof sortedForLock)[number]["input"];
        balance: NonNullable<
          Awaited<ReturnType<InventoryRepository["getStockBalanceForUpdate"]>>
        >;
        requested: Decimal;
        toReserve: Decimal;
      }> = [];
      const freeRemainingMap = new Map<string, Decimal>();

      for (const { originalIndex, input } of sortedForLock) {
        const balance = await this.repo.getStockBalanceForUpdate(
          parsed.warehouseId,
          input.itemId,
          tx,
          {
            locationId: locations.mainLocation.id,
            brandOfferingId: input.brandOfferingId ?? null,
          },
        );
        const key = boqScopeKey(input.itemId, input.brandOfferingId ?? null);
        if (!freeRemainingMap.has(key)) {
          const freeAtMain = Decimal.max(
            new Decimal(0),
            new Decimal(balance?.quantityOnHand ?? "0").minus(
              new Decimal(balance?.quantityReserved ?? "0"),
            ),
          );
          freeRemainingMap.set(key, freeAtMain);
        }
        const free = freeRemainingMap.get(key)!;
        const requested = new Decimal(input.requestedQty);
        const toReserve = Decimal.min(requested, free);
        freeRemainingMap.set(key, Decimal.max(new Decimal(0), free.minus(toReserve)));
        lockedStockStates.push({
          originalIndex,
          input,
          balance: balance!,
          requested,
          toReserve,
        });
      }

      const initialMirStatus = isSiteConsumable
        ? "pending_approval"
        : lockedStockStates.every((l) => l.toReserve.lte(0))
          ? "awaiting_stock"
          : "ready_for_dispatch";

      const number = await this.repo.allocateDocumentNumber(
        principal.companyId,
        "MATERIAL_ISSUE_REQUEST",
        "MIR",
        tx,
      );
      const resolvedMirLoc =
        parsed.projectStructureId || parsed.projectFloorId
          ? await validateProjectLocationInTx(
              tx as never,
              principal.companyId,
              parsed.projectId,
              {
                projectStructureId: parsed.projectStructureId,
                projectFloorId: parsed.projectFloorId,
              },
            )
          : { projectStructureId: null, projectFloorId: null };

      const [mir] = await tx
        .insert(materialIssueRequests)
        .values({
          companyId: principal.companyId,
          mirNumber: number,
          projectId: parsed.projectId,
          projectStructureId: resolvedMirLoc.projectStructureId,
          projectFloorId: resolvedMirLoc.projectFloorId,
          quotationRevisionId: isSiteConsumable ? null : (parsed.quotationRevisionId ?? null),
          warehouseId: parsed.warehouseId,
          status: initialMirStatus,
          isWarrantyCost: Boolean(parsed.isWarrantyCost),
          requestCategory: parsed.requestCategory,
          reason: isSiteConsumable ? (parsed.reason?.trim() ?? null) : null,
          nonConsumableExceptionBy:
            isSiteConsumable && hasNonConsumableItem ? principal.userId : null,
          nonConsumableExceptionReason:
            isSiteConsumable && hasNonConsumableItem
              ? (parsed.nonConsumableExceptionReason?.trim() ?? null)
              : null,
          requestedByUserId: principal.userId,
          notes: parsed.notes ?? null,
        })
        .returning();

      if (!mir)
        throw new ConflictError("Failed to create material issue request.");

      for (const {
        originalIndex,
        input,
        balance,
        requested,
        toReserve,
      } of lockedStockStates) {
        let reservationId: string | null = null;
        if (toReserve.gt(0)) {
          const reservationNumber = await this.repo.allocateDocumentNumber(
            principal.companyId,
            "STOCK_RESERVATION",
            "RES",
            tx,
          );
          const [reservation] = await tx
            .insert(stockReservations)
            .values({
              companyId: principal.companyId,
              reservationNumber,
              projectId: parsed.projectId,
              warehouseId: parsed.warehouseId,
              itemId: input.itemId,
              brandOfferingId: input.brandOfferingId ?? null,
              quantityReserved: toReserve.toFixed(4),
              reservedByUserId: principal.userId,
              notes: `MIR ${number} · ${parsed.notes ?? "Stock requested for quotation fulfillment"}`,
            })
            .returning();
          if (!reservation)
            throw new ConflictError("Failed to create stock reservation.");
          reservationId = reservation.id;
          await this.repo.updateStockBalanceQuantities(
            balance.id,
            balance.quantityOnHand,
            new Decimal(balance.quantityReserved).plus(toReserve).toFixed(4),
            tx,
          );
        }

        await tx.insert(materialIssueRequestLines).values({
          companyId: principal.companyId,
          mirId: mir.id,
          lineNumber: originalIndex + 1,
          requestCategory: parsed.requestCategory,
          quotationLineId: input.quotationLineId,
          variationLineId: input.variationLineId ?? null,
          itemId: input.itemId,
          brandOfferingId: input.brandOfferingId ?? null,
          unitId: input.unitId,
          requestedQty: requested.toFixed(4),
          reservedQty: toReserve.toFixed(4),
          systemPackCode: input.systemPackCode ?? null,
          reservationId,
        });
      }

      await this.evaluateLowStockThresholds(
        tx,
        principal.companyId,
        parsed.warehouseId,
        parsed.lines.map((line) => ({
          itemId: line.itemId,
          brandOfferingId: line.brandOfferingId ?? null,
        })),
      );

      if (isSiteConsumable) {
        const approvers = await tx
          .selectDistinct({ id: users.id })
          .from(users)
          .innerJoin(
            userRoleAssignments,
            eq(userRoleAssignments.userId, users.id),
          )
          .innerJoin(roles, eq(roles.id, userRoleAssignments.roleId))
          .where(
            and(
              eq(users.companyId, principal.companyId),
              eq(users.status, "active"),
              inArray(roles.code, ["project_manager", "management", "storekeeper"]),
            ),
          );
        const recipients = approvers.filter((u) => u.id !== principal.userId);
        if (recipients.length > 0) {
          await createNotificationRepository(tx).createMany(
            recipients.map((rec) => ({
              companyId: principal.companyId,
              recipientUserId: rec.id,
              type: "inventory.mir_pending_approval",
              severity: "info",
              title: "Site Consumable MIR Awaiting Approval",
              message: `${number} requests site consumables (${parsed.reason?.trim() ?? ""}). Approve before store dispatch.`,
              link: "/inventory",
              targetType: "material_issue_request",
              targetId: mir.id,
              dedupKey: `mir-pending:${mir.id}:${rec.id}`,
            })),
          );
        }
      } else {
        const storekeepers = await tx
          .selectDistinct({ id: users.id })
          .from(users)
          .innerJoin(
            userRoleAssignments,
            eq(userRoleAssignments.userId, users.id),
          )
          .innerJoin(roles, eq(roles.id, userRoleAssignments.roleId))
          .where(
            and(
              eq(users.companyId, principal.companyId),
              eq(users.status, "active"),
              inArray(roles.code, ["storekeeper"]),
            ),
          );
        if (storekeepers.length > 0) {
          await createNotificationRepository(tx).createMany(
            storekeepers.map((sk) => ({
              companyId: principal.companyId,
              recipientUserId: sk.id,
              type: "inventory.mir_created",
              severity: "info",
              title: "New Material Issue Request",
              message:
                initialMirStatus === "awaiting_stock"
                  ? `${number} was created for project scope (${parsed.lines.length} line(s)). Awaiting stock.`
                  : `${number} was created for project issue (${parsed.lines.length} line(s)). Ready for dispatch.`,
              link: "/inventory",
              targetType: "material_issue_request",
              targetId: mir.id,
              dedupKey: `mir-created:${mir.id}:${sk.id}`,
            })),
          );
        }
      }

      const authRepo = createAuthRepository(tx);
      if (isSiteConsumable && hasNonConsumableItem) {
        await authRepo.appendAuditEvent({
          companyId: principal.companyId,
          actorUserId: principal.userId,
          action: "inventory.non_consumable_exception",
          targetType: "material_issue_request",
          targetId: mir.id,
          requestId,
          metadata: {
            mirNumber: number,
            projectId: parsed.projectId,
            nonConsumableExceptionReason: parsed.nonConsumableExceptionReason?.trim(),
          },
        });
      }

      await authRepo.appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: "inventory.mir_created",
        targetType: "material_issue_request",
        targetId: mir.id,
        requestId,
        metadata: {
          mirNumber: number,
          projectId: parsed.projectId,
          warehouseId: parsed.warehouseId,
          requestCategory: parsed.requestCategory,
          reason: isSiteConsumable ? (parsed.reason?.trim() ?? null) : null,
          nonConsumableExceptionBy: isSiteConsumable && hasNonConsumableItem ? principal.userId : null,
          lineCount: parsed.lines.length,
        },
      });

      return {
        ...mir,
        lines: await tx
          .select()
          .from(materialIssueRequestLines)
          .where(eq(materialIssueRequestLines.mirId, mir.id))
          .orderBy(materialIssueRequestLines.lineNumber),
      };
    });
  }

  async approveMir(
    principal: AuthenticatedPrincipal,
    mirId: string,
    payload: unknown,
    requestId = "inventory",
  ) {
    const canApprove =
      isAdministrator(principal) ||
      hasPermission(principal, "inventory.reservation.manage") ||
      hasPermission(principal, "inventory.discrepancy.resolve") ||
      hasPermission(principal, "project.variation.approve") ||
      hasPermission(principal, "project.expense.review");
    if (!canApprove) {
      throw new ForbiddenError("Forbidden: missing permission to approve material issue requests.");
    }
    const parsed = approveMirSchema.parse(payload ?? {});

    return this.repo.withTransaction(async (tx) => {
      const [mir] = await tx
        .select()
        .from(materialIssueRequests)
        .where(
          and(
            eq(materialIssueRequests.companyId, principal.companyId),
            eq(materialIssueRequests.id, mirId),
          ),
        )
        .for("update")
        .limit(1);
      if (!mir) throw new NotFoundError("Material issue request not found.");
      await this.assertStoreProjectAccess(tx, principal, mir.projectId);
      if (mir.status !== "pending_approval") {
        throw new ConflictError(`Only pending-approval MIRs can be approved (current status: ${mir.status}).`);
      }
      if (!isAdministrator(principal) && mir.requestedByUserId === principal.userId) {
        throw new ForbiddenError("You cannot approve a material issue request that you created (B-09).");
      }

      const now = new Date();
      if (parsed.decision === "rejected") {
        const lines = await tx
          .select()
          .from(materialIssueRequestLines)
          .where(
            and(
              eq(materialIssueRequestLines.companyId, principal.companyId),
              eq(materialIssueRequestLines.mirId, mir.id),
            ),
          );
        const locations = await this.repo.ensureWarehouseSystemLocations(
          principal.companyId,
          mir.warehouseId,
          tx,
        );
        const sorted = [...lines].sort((a, b) =>
          `${a.itemId}:${a.brandOfferingId ?? ""}`.localeCompare(`${b.itemId}:${b.brandOfferingId ?? ""}`),
        );
        for (const line of sorted) {
          if (line.reservationId) {
            await tx
              .update(stockReservations)
              .set({ status: "released", updatedAt: now })
              .where(
                and(
                  eq(stockReservations.companyId, principal.companyId),
                  eq(stockReservations.id, line.reservationId),
                ),
              );
          }
          const bal = await this.repo.getStockBalanceForUpdate(
            mir.warehouseId,
            line.itemId,
            tx,
            { locationId: locations.mainLocation.id, brandOfferingId: line.brandOfferingId },
          );
          if (bal) {
            const nextReserved = Decimal.max(
              new Decimal(0),
              new Decimal(bal.quantityReserved).minus(line.reservedQty),
            );
            await this.repo.updateStockBalanceQuantities(
              bal.id,
              bal.quantityOnHand,
              nextReserved.toFixed(4),
              tx,
            );
          }
        }
        const [updated] = await tx
          .update(materialIssueRequests)
          .set({
            status: "cancelled",
            approvedByUserId: principal.userId,
            approvedAt: now,
            rowVersion: mir.rowVersion + 1,
            updatedAt: now,
          })
          .where(eq(materialIssueRequests.id, mir.id))
          .returning();
        await createAuthRepository(tx).appendAuditEvent({
          companyId: principal.companyId,
          actorUserId: principal.userId,
          action: "inventory.mir_rejected",
          targetType: "material_issue_request",
          targetId: mir.id,
          requestId,
          metadata: { mirNumber: mir.mirNumber, reason: parsed.reason },
        });
        return updated;
      }

      const lines = await tx
        .select()
        .from(materialIssueRequestLines)
        .where(
          and(
            eq(materialIssueRequestLines.companyId, principal.companyId),
            eq(materialIssueRequestLines.mirId, mir.id),
          ),
        )
        .orderBy(materialIssueRequestLines.lineNumber);
      const locations = await this.repo.ensureWarehouseSystemLocations(
        principal.companyId,
        mir.warehouseId,
        tx,
      );
      const sortedForLock = [...lines].sort((a, b) =>
        `${mir.warehouseId}:${locations.mainLocation.id}:${a.itemId}:${a.brandOfferingId ?? ""}`.localeCompare(
          `${mir.warehouseId}:${locations.mainLocation.id}:${b.itemId}:${b.brandOfferingId ?? ""}`,
        ),
      );
      for (const line of sortedForLock) {
        await this.repo.ensureStockBalance(
          principal.companyId,
          mir.warehouseId,
          line.itemId,
          tx,
          { locationId: locations.mainLocation.id, brandOfferingId: line.brandOfferingId },
        );
      }

      const freeRemainingMap = new Map<string, Decimal>();
      let hasAnyReservedStock = false;
      for (const line of sortedForLock) {
        const balance = await this.repo.getStockBalanceForUpdate(
          mir.warehouseId,
          line.itemId,
          tx,
          { locationId: locations.mainLocation.id, brandOfferingId: line.brandOfferingId },
        );
        const key = boqScopeKey(line.itemId, line.brandOfferingId);
        if (!freeRemainingMap.has(key)) {
          freeRemainingMap.set(
            key,
            Decimal.max(
              new Decimal(0),
              new Decimal(balance?.quantityOnHand ?? "0").minus(
                balance?.quantityReserved ?? "0",
              ),
            ),
          );
        }
        const free = freeRemainingMap.get(key)!;
        const alreadyReserved = new Decimal(line.reservedQty);
        const remainingToReserve = Decimal.max(
          new Decimal(0),
          new Decimal(line.requestedQty).minus(alreadyReserved),
        );
        const extraReserve = Decimal.min(remainingToReserve, free);
        const finalReserved = alreadyReserved.plus(extraReserve);

        if (extraReserve.gt(0) && balance) {
          freeRemainingMap.set(key, Decimal.max(new Decimal(0), free.minus(extraReserve)));
          let reservationId = line.reservationId;
          if (reservationId) {
            const [existingRes] = await tx
              .select()
              .from(stockReservations)
              .where(
                and(
                  eq(stockReservations.companyId, principal.companyId),
                  eq(stockReservations.id, reservationId),
                ),
              )
              .for("update")
              .limit(1);
            if (existingRes && existingRes.status === "active") {
              await tx
                .update(stockReservations)
                .set({
                  quantityReserved: new Decimal(existingRes.quantityReserved)
                    .plus(extraReserve)
                    .toFixed(4),
                  rowVersion: existingRes.rowVersion + 1,
                  updatedAt: now,
                })
                .where(eq(stockReservations.id, existingRes.id));
            } else {
              reservationId = null;
            }
          }
          if (!reservationId) {
            const reservationNumber = await this.repo.allocateDocumentNumber(
              principal.companyId,
              "STOCK_RESERVATION",
              "RES",
              tx,
            );
            const [createdRes] = await tx
              .insert(stockReservations)
              .values({
                companyId: principal.companyId,
                reservationNumber,
                projectId: mir.projectId,
                warehouseId: mir.warehouseId,
                itemId: line.itemId,
                brandOfferingId: line.brandOfferingId,
                quantityReserved: finalReserved.toFixed(4),
                reservedByUserId: principal.userId,
                notes: `Reserved on approval of ${mir.mirNumber}`,
              })
              .returning();
            reservationId = createdRes?.id ?? null;
          }
          await this.repo.updateStockBalanceQuantities(
            balance.id,
            balance.quantityOnHand,
            new Decimal(balance.quantityReserved).plus(extraReserve).toFixed(4),
            tx,
          );
          await tx
            .update(materialIssueRequestLines)
            .set({
              reservedQty: finalReserved.toFixed(4),
              reservationId,
              updatedAt: now,
            })
            .where(eq(materialIssueRequestLines.id, line.id));
        }

        if (finalReserved.gt(0)) {
          hasAnyReservedStock = true;
        }
      }

      const nextApprovedStatus = hasAnyReservedStock
        ? "ready_for_dispatch"
        : "awaiting_stock";

      const [updated] = await tx
        .update(materialIssueRequests)
        .set({
          status: nextApprovedStatus,
          approvedByUserId: principal.userId,
          approvedAt: now,
          rowVersion: mir.rowVersion + 1,
          updatedAt: now,
        })
        .where(eq(materialIssueRequests.id, mir.id))
        .returning();

      if (hasAnyReservedStock) {
        const storekeepers = await tx
          .selectDistinct({ id: users.id })
          .from(users)
          .innerJoin(userRoleAssignments, eq(userRoleAssignments.userId, users.id))
          .innerJoin(roles, eq(roles.id, userRoleAssignments.roleId))
          .where(
            and(
              eq(users.companyId, principal.companyId),
              eq(users.status, "active"),
              inArray(roles.code, ["storekeeper"]),
            ),
          );
        if (storekeepers.length > 0) {
          await createNotificationRepository(tx).createMany(
            storekeepers.map((sk) => ({
              companyId: principal.companyId,
              recipientUserId: sk.id,
              type: "inventory.mir_approved",
              severity: "info",
              title: "Site Consumable MIR Ready for Dispatch",
              message: `${mir.mirNumber} was approved and is ready for dispatch.`,
              link: "/inventory",
              targetType: "material_issue_request",
              targetId: mir.id,
              dedupKey: `mir-approved:${mir.id}:${sk.id}`,
            })),
          );
        }
      } else {
        const buyers = await tx
          .selectDistinct({ id: users.id })
          .from(users)
          .innerJoin(userRoleAssignments, eq(userRoleAssignments.userId, users.id))
          .innerJoin(roles, eq(roles.id, userRoleAssignments.roleId))
          .where(
            and(
              eq(users.companyId, principal.companyId),
              eq(users.status, "active"),
              inArray(roles.code, ["purchase_executive", "purchase_manager"]),
            ),
          );
        if (buyers.length > 0) {
          await createNotificationRepository(tx).createMany(
            buyers.map((b) => ({
              companyId: principal.companyId,
              recipientUserId: b.id,
              type: "inventory.mir_awaiting_stock",
              severity: "warning",
              title: "Approved Site Consumable MIR Awaiting Stock",
              message: `${mir.mirNumber} was approved with insufficient store stock and requires procurement.`,
              link: "/procurement/requisitions",
              targetType: "material_issue_request",
              targetId: mir.id,
              dedupKey: `mir-awaiting-stock:${mir.id}:${b.id}`,
            })),
          );
        }
      }

      await createAuthRepository(tx).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: "inventory.mir_approved",
        targetType: "material_issue_request",
        targetId: mir.id,
        requestId,
        metadata: {
          mirNumber: mir.mirNumber,
          projectId: mir.projectId,
          requestCategory: mir.requestCategory,
          nextStatus: nextApprovedStatus,
          reason: parsed.reason ?? null,
        },
      });
      return updated;
    });
  }

  async cancelMir(
    principal: AuthenticatedPrincipal,
    mirId: string,
    payload: unknown,
    requestId = "inventory",
  ) {
    const canCancel =
      isAdministrator(principal) ||
      hasPermission(principal, "inventory.request.create") ||
      hasPermission(principal, "inventory.dispatch.execute") ||
      hasPermission(principal, "procurement.purchase_order.amend") ||
      hasPermission(principal, "procurement.purchase_order.approve");
    if (!canCancel) {
      throw new ForbiddenError(
        "Forbidden: missing permission to cancel material issue requests.",
      );
    }
    const parsed = cancelMirSchema.parse(payload ?? {});

    return this.repo.withTransaction(async (tx) => {
      const [mirPeek] = await tx
        .select({ id: materialIssueRequests.id, projectId: materialIssueRequests.projectId })
        .from(materialIssueRequests)
        .where(
          and(
            eq(materialIssueRequests.companyId, principal.companyId),
            eq(materialIssueRequests.id, mirId),
          ),
        )
        .limit(1);
      if (!mirPeek) throw new NotFoundError("Material issue request not found.");

      await acquireProjectBoqLock(tx, principal.companyId, mirPeek.projectId);

      const [mir] = await tx
        .select()
        .from(materialIssueRequests)
        .where(
          and(
            eq(materialIssueRequests.companyId, principal.companyId),
            eq(materialIssueRequests.id, mirId),
          ),
        )
        .for("update")
        .limit(1);
      if (!mir) throw new NotFoundError("Material issue request not found.");

      await this.assertStoreProjectAccess(tx, principal, mir.projectId);
      await this.assertProjectWritableInTx(
        tx,
        principal.companyId,
        mir.projectId,
        mir.isWarrantyCost ? "mir_warranty_create" : "mir_create",
        { isWarrantyCost: Boolean(mir.isWarrantyCost) },
      );

      if (
        [
          "dispatched",
          "fulfilled_direct",
          "completed",
          "short_closed",
          "cancelled",
        ].includes(mir.status)
      ) {
        throw new ConflictError(
          `Cannot cancel MIR ${mir.mirNumber} because it is already ${mir.status}.`,
        );
      }

      const mirLines = await tx
        .select()
        .from(materialIssueRequestLines)
        .where(
          and(
            eq(materialIssueRequestLines.companyId, principal.companyId),
            eq(materialIssueRequestLines.mirId, mir.id),
          ),
        )
        .orderBy(asc(materialIssueRequestLines.lineNumber))
        .for("update");

      if (
        mirLines.some((l) =>
          new Decimal(l.directInTransitQty ?? "0").gt(0),
        )
      ) {
        throw new ConflictError(
          `Cannot cancel MIR ${mir.mirNumber} while a Direct-to-Site Delivery Challan is currently in transit for it.`,
        );
      }

      if (mir.requestCategory === "boq_scope") {
        const qLineIds = Array.from(
          new Set(
            mirLines
              .map((l) => l.quotationLineId)
              .filter((id): id is string => Boolean(id)),
          ),
        );

        if (qLineIds.length > 0) {
          const activePoLineRows = await tx
            .select({
              poId: purchaseOrders.id,
              poNumber: purchaseOrders.poNumber,
              poStatus: purchaseOrders.status,
              poRowVersion: purchaseOrders.rowVersion,
              poLineId: purchaseOrderLines.id,
              quotationLineId: purchaseOrderLines.quotationLineId,
              quantity: purchaseOrderLines.quantity,
              projectAllocationQty: purchaseOrderLines.projectAllocationQty,
              storeReplenishmentQty: purchaseOrderLines.storeReplenishmentQty,
              allocatedReceivedQty: purchaseOrderLines.allocatedReceivedQty,
              acceptedQuantity: purchaseOrderLines.acceptedQuantity,
              shortClosedQuantity: purchaseOrderLines.shortClosedQuantity,
            })
            .from(purchaseOrderLines)
            .innerJoin(
              purchaseOrders,
              eq(purchaseOrders.id, purchaseOrderLines.purchaseOrderId),
            )
            .where(
              and(
                eq(purchaseOrders.companyId, principal.companyId),
                eq(purchaseOrders.projectId, mir.projectId),
                inArray(purchaseOrders.status, [
                  "draft",
                  "pending_approval",
                  "approved",
                  "issued",
                  "partially_delivered",
                ]),
                inArray(purchaseOrderLines.quotationLineId, qLineIds),
                sql`not exists (
                  select 1 from procurement_requisitions pr
                  where pr.id = ${purchaseOrders.requisitionId}
                    and pr.request_category = 'site_consumable'
                )`,
              ),
            )
            .for("update");

          const openLinkedPoLines = activePoLineRows.filter((row) =>
            new Decimal(row.projectAllocationQty)
              .minus(row.allocatedReceivedQty)
              .minus(row.shortClosedQuantity)
              .gt(0),
          );

          const openReqRows = await tx
            .select({
              reqId: procurementRequisitions.id,
              reqNumber: procurementRequisitions.requisitionNumber,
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
                eq(procurementRequisitions.companyId, principal.companyId),
                eq(procurementRequisitions.projectId, mir.projectId),
                eq(procurementRequisitions.requestCategory, "boq_scope"),
                inArray(procurementRequisitions.status, [
                  "pending_approval",
                  "open",
                  "sourcing",
                ]),
                inArray(procurementRequisitionLines.quotationLineId, qLineIds),
              ),
            );

          if (openLinkedPoLines.length > 0 || openReqRows.length > 0) {
            const linkedPoNumbers = Array.from(
              new Set(openLinkedPoLines.map((p) => p.poNumber)),
            );
            const linkedRequisitionNumbers = Array.from(
              new Set(openReqRows.map((r) => r.reqNumber)),
            );

            const isPurchaseManager =
              isAdministrator(principal) ||
              hasPermission(principal, "procurement.purchase_order.amend") ||
              hasPermission(principal, "procurement.purchase_order.approve");

            if (!isPurchaseManager) {
              throw new AppError(
                "MIR_LINKED_TO_ACTIVE_PO",
                "Cannot cancel MIR while active Purchase Orders or Requisitions cover the same items. A Purchase Manager must reallocate PO quantities to Store or amend/short-close the PO first.",
                409,
                {
                  mirNumber: mir.mirNumber,
                  linkedPoNumbers,
                  linkedRequisitionNumbers,
                },
              );
            }

            if (openLinkedPoLines.length > 0) {
              if (!parsed.resolutionAction) {
                throw new AppError(
                  "MIR_PO_RESOLUTION_REQUIRED",
                  "Purchase Manager cancellation requires an explicit PO resolution action ('reallocate_to_store' or 'amend_or_short_close_po').",
                  409,
                  {
                    mirNumber: mir.mirNumber,
                    linkedPoNumbers,
                    linkedRequisitionNumbers,
                  },
                );
              }

              const targetPoLines = parsed.purchaseOrderId
                ? openLinkedPoLines.filter(
                    (l) => l.poId === parsed.purchaseOrderId,
                  )
                : openLinkedPoLines;

              if (parsed.resolutionAction === "reallocate_to_store") {
                for (const poLine of targetPoLines) {
                  const movable = Decimal.max(
                    new Decimal(0),
                    new Decimal(poLine.projectAllocationQty)
                      .minus(poLine.allocatedReceivedQty)
                      .minus(poLine.shortClosedQuantity),
                  );
                  if (movable.lte(0)) continue;
                  await tx
                    .update(purchaseOrderLines)
                    .set({
                      projectAllocationQty: new Decimal(
                        poLine.projectAllocationQty,
                      )
                        .minus(movable)
                        .toFixed(4),
                      storeReplenishmentQty: new Decimal(
                        poLine.storeReplenishmentQty,
                      )
                        .plus(movable)
                        .toFixed(4),
                    })
                    .where(eq(purchaseOrderLines.id, poLine.poLineId));
                }
              } else if (
                parsed.resolutionAction === "amend_or_short_close_po"
              ) {
                const now = new Date();
                const targetPoIds = Array.from(
                  new Set(targetPoLines.map((l) => l.poId)),
                );
                for (const poLine of targetPoLines) {
                  const nextShortClosed = Decimal.max(
                    new Decimal(poLine.shortClosedQuantity),
                    new Decimal(poLine.quantity).minus(poLine.acceptedQuantity),
                  );
                  await tx
                    .update(purchaseOrderLines)
                    .set({
                      shortClosedQuantity: nextShortClosed.toFixed(4),
                    })
                    .where(eq(purchaseOrderLines.id, poLine.poLineId));
                }
                for (const poId of targetPoIds) {
                  const [poRow] = await tx
                    .select()
                    .from(purchaseOrders)
                    .where(eq(purchaseOrders.id, poId))
                    .for("update")
                    .limit(1);
                  if (!poRow) continue;
                  if (
                    poRow.status === "draft" ||
                    poRow.status === "pending_approval"
                  ) {
                    await tx
                      .update(purchaseOrders)
                      .set({
                        status: "cancelled",
                        rowVersion: poRow.rowVersion + 1,
                        updatedAt: now,
                      })
                      .where(eq(purchaseOrders.id, poId));
                  } else {
                    const allPoLines = await tx
                      .select()
                      .from(purchaseOrderLines)
                      .where(eq(purchaseOrderLines.purchaseOrderId, poId));
                    const allClosed = allPoLines.every((pl) =>
                      new Decimal(pl.acceptedQuantity)
                        .plus(pl.shortClosedQuantity)
                        .gte(new Decimal(pl.quantity)),
                    );
                    if (allClosed) {
                      await tx
                        .update(purchaseOrders)
                        .set({
                          status: "short_closed",
                          shortClosedAt: now,
                          shortClosedByUserId: principal.userId,
                          shortCloseReason:
                            parsed.reason ??
                            `Short-closed on cancellation of MIR ${mir.mirNumber}`,
                          rowVersion: poRow.rowVersion + 1,
                          updatedAt: now,
                        })
                        .where(eq(purchaseOrders.id, poId));
                    }
                  }
                }
              }
            }
          }
        }
      }

      const now = new Date();
      const locations = await this.repo.ensureWarehouseSystemLocations(
        principal.companyId,
        mir.warehouseId,
        tx,
      );
      const sortedLines = [...mirLines].sort((a, b) =>
        `${a.itemId}:${a.brandOfferingId ?? ""}`.localeCompare(
          `${b.itemId}:${b.brandOfferingId ?? ""}`,
        ),
      );
      for (const line of sortedLines) {
        const unDispatchedReserved = Decimal.max(
          new Decimal(0),
          new Decimal(line.reservedQty).minus(line.dispatchedQty),
        );
        if (line.reservationId) {
          const [resRow] = await tx
            .select()
            .from(stockReservations)
            .where(
              and(
                eq(stockReservations.companyId, principal.companyId),
                eq(stockReservations.id, line.reservationId),
              ),
            )
            .for("update")
            .limit(1);
          if (resRow && resRow.status === "active") {
            const nextQtyReserved = Decimal.max(
              new Decimal(resRow.quantityIssued),
              new Decimal(resRow.quantityReserved).minus(unDispatchedReserved),
            );
            await tx
              .update(stockReservations)
              .set({
                quantityReserved: nextQtyReserved.toFixed(4),
                status: nextQtyReserved.lte(new Decimal(resRow.quantityIssued))
                  ? "released"
                  : resRow.status,
                rowVersion: resRow.rowVersion + 1,
                updatedAt: now,
              })
              .where(eq(stockReservations.id, resRow.id));
          }
        }
        if (unDispatchedReserved.gt(0)) {
          const bal = await this.repo.getStockBalanceForUpdate(
            mir.warehouseId,
            line.itemId,
            tx,
            {
              locationId: locations.mainLocation.id,
              brandOfferingId: line.brandOfferingId,
            },
          );
          if (bal) {
            const nextReserved = Decimal.max(
              new Decimal(0),
              new Decimal(bal.quantityReserved).minus(unDispatchedReserved),
            );
            await this.repo.updateStockBalanceQuantities(
              bal.id,
              bal.quantityOnHand,
              nextReserved.toFixed(4),
              tx,
            );
          }
        }
      }

      const [updatedMir] = await tx
        .update(materialIssueRequests)
        .set({
          status: "cancelled",
          notes: parsed.reason
            ? `${mir.notes ? `${mir.notes} · ` : ""}Cancelled: ${parsed.reason}`
            : mir.notes,
          rowVersion: mir.rowVersion + 1,
          updatedAt: now,
        })
        .where(eq(materialIssueRequests.id, mir.id))
        .returning();

      await createAuthRepository(tx).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: "inventory.mir_cancelled",
        targetType: "material_issue_request",
        targetId: mir.id,
        requestId,
        metadata: {
          mirNumber: mir.mirNumber,
          projectId: mir.projectId,
          previousStatus: mir.status,
          resolutionAction: parsed.resolutionAction ?? null,
          reason: parsed.reason ?? null,
        },
      });

      return updatedMir;
    });
  }

  async dispatchMir(
    principal: AuthenticatedPrincipal,
    mirId: string,
    payload: unknown,
    requestId = "inventory",
  ) {
    this.assertPermission(principal, "inventory.dispatch.execute");
    const parsed = dispatchMirSchema.parse(payload);

    const txResult = await this.repo.withTransaction(async (tx) => {
      const [mir] = await tx
        .select()
        .from(materialIssueRequests)
        .where(
          and(
            eq(materialIssueRequests.companyId, principal.companyId),
            eq(materialIssueRequests.id, mirId),
          ),
        )
        .for("update")
        .limit(1);
      if (!mir) throw new NotFoundError("Material issue request not found.");
      await this.assertProjectWritableInTx(
        tx,
        principal.companyId,
        mir.projectId,
        mir.isWarrantyCost ? "dc_warranty_dispatch" : "dc_dispatch",
        { isWarrantyCost: Boolean(mir.isWarrantyCost) },
      );
      if (mir.requestCategory === "site_consumable" && !mir.approvedByUserId) {
        throw new ConflictError("Site consumable MIR must be approved before dispatch.");
      }
      if (
        ![
          "open",
          "ready_for_dispatch",
          "partially_dispatched",
          "partially_dispatched_awaiting_stock",
        ].includes(mir.status)
      )
        throw new ConflictError(`MIR is already ${mir.status}.`);

      const dcNumber = await this.repo.allocateDocumentNumber(
        principal.companyId,
        "DELIVERY_CHALLAN",
        "DC",
        tx,
      );
      const locations = await this.repo.ensureWarehouseSystemLocations(
        principal.companyId,
        mir.warehouseId,
        tx,
      );
      const siteLocation = await this.repo.ensureProjectSiteLocation(
        principal.companyId,
        mir.warehouseId,
        mir.projectId,
        tx,
      );
      const [dc] = await tx
        .insert(deliveryChallans)
        .values({
          companyId: principal.companyId,
          dcNumber,
          mirId: mir.id,
          projectId: mir.projectId,
          warehouseId: mir.warehouseId,
          siteLocationId: siteLocation.id,
          isWarrantyCost: Boolean(mir.isWarrantyCost),
          dispatchedByUserId: principal.userId,
          transporterName: parsed.transporterName ?? null,
          vehicleNumber: parsed.vehicleNumber ?? null,
          receiverName: parsed.receiverName ?? null,
        })
        .returning();

      if (!dc) throw new ConflictError("Failed to create delivery challan.");

      const lockedLines = await Promise.all(
        parsed.lines.map(async (input, originalIndex) => {
          const [line] = await tx
            .select()
            .from(materialIssueRequestLines)
            .where(
              and(
                eq(materialIssueRequestLines.companyId, principal.companyId),
                eq(materialIssueRequestLines.mirId, mir.id),
                eq(materialIssueRequestLines.id, input.mirLineId),
              ),
            )
            .for("update")
            .limit(1);
          if (!line)
            throw new AppError(
              "VALIDATION_ERROR",
              "Dispatch line does not belong to this MIR.",
              422,
            );
          return { originalIndex, input, line };
        }),
      );

      const sortedDispatch = [...lockedLines].sort((a, b) => {
        const ka = `${mir.warehouseId}:${locations.mainLocation.id}:${a.line.itemId}:${a.line.brandOfferingId ?? ""}`;
        const kb = `${mir.warehouseId}:${locations.mainLocation.id}:${b.line.itemId}:${b.line.brandOfferingId ?? ""}`;
        return ka.localeCompare(kb);
      });

      const pdfLines: Array<{
        lineNumber: number;
        itemCode: string;
        itemName: string;
        brandName: string | null;
        manufacturerModel: string | null;
        unitSymbol: string;
        dispatchedQty: string;
      }> = [];

      for (const { originalIndex, input, line } of sortedDispatch) {
        const remaining = Decimal.max(
          new Decimal(0),
          new Decimal(line.requestedQty)
            .minus(new Decimal(line.dispatchedQty))
            .minus(new Decimal(line.directFulfilledQty ?? "0")),
        );
        const reservedRemaining = Decimal.max(
          new Decimal(0),
          new Decimal(line.reservedQty ?? line.requestedQty).minus(
            new Decimal(line.dispatchedQty),
          ),
        );
        const dispatchQty = new Decimal(input.dispatchedQty);
        if (dispatchQty.lte(0) || dispatchQty.gt(remaining)) {
          throw new ConflictError(
            `Dispatch quantity exceeds remaining MIR quantity (${remaining.toFixed(4)}).`,
          );
        }
        if (dispatchQty.gt(reservedRemaining)) {
          throw new ConflictError(
            `Dispatch quantity (${dispatchQty.toFixed(4)}) exceeds currently reserved Store stock (${reservedRemaining.toFixed(4)}). Remaining balance awaits GRN stock.`,
          );
        }

        await this.repo.ensureStockBalance(
          principal.companyId,
          mir.warehouseId,
          line.itemId,
          tx,
          {
            locationId: locations.mainLocation.id,
            brandOfferingId: line.brandOfferingId,
          },
        );
        const mainBalance = await this.repo.getStockBalanceForUpdate(
          mir.warehouseId,
          line.itemId,
          tx,
          {
            locationId: locations.mainLocation.id,
            brandOfferingId: line.brandOfferingId,
          },
        );
        const mainBefore = new Decimal(mainBalance!.quantityOnHand);
        const mainReservedBefore = new Decimal(mainBalance!.quantityReserved);
        if (mainBefore.lt(dispatchQty)) {
          throw new ConflictError(
            `Insufficient physical stock at MAIN for dispatch. On-hand ${mainBefore.toFixed(4)}.`,
          );
        }
        if (mainReservedBefore.lt(dispatchQty)) {
          throw new ConflictError(
            "MIR reservation is no longer available for dispatch.",
          );
        }

        const [dcLine] = await tx
          .insert(deliveryChallanLines)
          .values({
            companyId: principal.companyId,
            dcId: dc.id,
            mirLineId: line.id,
            lineNumber: originalIndex + 1,
            itemId: line.itemId,
            brandOfferingId: line.brandOfferingId,
            systemPackCode: input.systemPackCode ?? line.systemPackCode ?? null,
            dispatchedQty: dispatchQty.toFixed(4),
          })
          .returning();

        const mainAfter = mainBefore.minus(dispatchQty);
        const mainReservedAfter = mainReservedBefore.minus(dispatchQty);
        await this.repo.updateStockBalanceQuantities(
          mainBalance!.id,
          mainAfter.toFixed(4),
          mainReservedAfter.toFixed(4),
          tx,
        );

        if (line.reservationId) {
          const [resRow] = await tx
            .select()
            .from(stockReservations)
            .where(
              and(
                eq(stockReservations.companyId, principal.companyId),
                eq(stockReservations.id, line.reservationId),
              ),
            )
            .for("update")
            .limit(1);
          if (resRow) {
            const nextIssued = new Decimal(resRow.quantityIssued).plus(
              dispatchQty,
            );
            const nextStatus = nextIssued.gte(
              new Decimal(resRow.quantityReserved),
            )
              ? "fulfilled"
              : resRow.status;
            await tx
              .update(stockReservations)
              .set({
                quantityIssued: nextIssued.toFixed(4),
                status: nextStatus,
                updatedAt: new Date(),
                rowVersion: resRow.rowVersion + 1,
              })
              .where(eq(stockReservations.id, resRow.id));
          }
        }

        const outEntryNumber = await this.repo.allocateDocumentNumber(
          principal.companyId,
          "STOCK_LEDGER_ENTRY",
          "SLE",
          tx,
        );
        await this.repo.createStockLedgerEntry(
          {
            companyId: principal.companyId,
            entryNumber: outEntryNumber,
            postingDate: new Date(),
            sourceType: "dc_dispatch_out",
            sourceId: dcLine!.id,
            sourceReference: dcNumber,
            warehouseId: mir.warehouseId,
            locationId: locations.mainLocation.id,
            itemId: line.itemId,
            brandOfferingId: line.brandOfferingId,
            direction: "out",
            quantity: dispatchQty.toFixed(4),
            balanceBefore: mainBefore.toFixed(4),
            balanceAfter: mainAfter.toFixed(4),
            postedByUserId: principal.userId,
          },
          tx,
        );

        await this.repo.ensureStockBalance(
          principal.companyId,
          mir.warehouseId,
          line.itemId,
          tx,
          {
            locationId: locations.inTransitLocation.id,
            brandOfferingId: line.brandOfferingId,
          },
        );
        const transit = await this.repo.getStockBalanceForUpdate(
          mir.warehouseId,
          line.itemId,
          tx,
          {
            locationId: locations.inTransitLocation.id,
            brandOfferingId: line.brandOfferingId,
          },
        );
        const transitBefore = new Decimal(transit!.quantityOnHand);
        const transitAfter = transitBefore.plus(dispatchQty);
        await this.repo.updateStockBalanceQuantities(
          transit!.id,
          transitAfter.toFixed(4),
          transit!.quantityReserved,
          tx,
        );

        const inEntryNumber = await this.repo.allocateDocumentNumber(
          principal.companyId,
          "STOCK_LEDGER_ENTRY",
          "SLE",
          tx,
        );
        await this.repo.createStockLedgerEntry(
          {
            companyId: principal.companyId,
            entryNumber: inEntryNumber,
            postingDate: new Date(),
            sourceType: "dc_dispatch_in",
            sourceId: dcLine!.id,
            sourceReference: dcNumber,
            warehouseId: mir.warehouseId,
            locationId: locations.inTransitLocation.id,
            itemId: line.itemId,
            brandOfferingId: line.brandOfferingId,
            direction: "in",
            quantity: dispatchQty.toFixed(4),
            balanceBefore: transitBefore.toFixed(4),
            balanceAfter: transitAfter.toFixed(4),
            postedByUserId: principal.userId,
          },
          tx,
        );

        const nextDispatched = new Decimal(line.dispatchedQty).plus(
          dispatchQty,
        );
        await tx
          .update(materialIssueRequestLines)
          .set({
            dispatchedQty: nextDispatched.toFixed(4),
            updatedAt: new Date(),
          })
          .where(eq(materialIssueRequestLines.id, line.id));

        const [itemMeta] = await tx
          .select({
            itemCode: items.code,
            itemName: items.name,
            unitSymbol: units.symbol,
          })
          .from(items)
          .innerJoin(units, eq(units.id, items.unitId))
          .where(eq(items.id, line.itemId))
          .limit(1);
        let brandName: string | null = null;
        let manufacturerModel: string | null = null;
        if (line.brandOfferingId) {
          const [brandMeta] = await tx
            .select({
              brandName: brands.name,
              manufacturerModel: itemBrandOfferings.manufacturerModel,
            })
            .from(itemBrandOfferings)
            .innerJoin(brands, eq(brands.id, itemBrandOfferings.brandId))
            .where(eq(itemBrandOfferings.id, line.brandOfferingId))
            .limit(1);
          brandName = brandMeta?.brandName ?? null;
          manufacturerModel = brandMeta?.manufacturerModel ?? null;
        }
        pdfLines.push({
          lineNumber: originalIndex + 1,
          itemCode: itemMeta?.itemCode ?? "",
          itemName: itemMeta?.itemName ?? "",
          brandName,
          manufacturerModel,
          unitSymbol: itemMeta?.unitSymbol ?? "",
          dispatchedQty: dispatchQty.toFixed(4),
        });
      }

      const remainingLines = await tx
        .select()
        .from(materialIssueRequestLines)
        .where(eq(materialIssueRequestLines.mirId, mir.id));
      const fullyDispatched = remainingLines.every((line) =>
        new Decimal(line.dispatchedQty)
          .plus(line.directFulfilledQty ?? "0")
          .gte(new Decimal(line.requestedQty)),
      );
      const hasUnreservedShortage = remainingLines.some((line) => {
        const unfulfilled = Decimal.max(
          new Decimal(0),
          new Decimal(line.requestedQty)
            .minus(line.dispatchedQty)
            .minus(line.directFulfilledQty ?? "0"),
        );
        const reservedRem = Decimal.max(
          new Decimal(0),
          new Decimal(line.reservedQty ?? line.requestedQty).minus(
            line.dispatchedQty,
          ),
        );
        return unfulfilled.gt(reservedRem);
      });
      await tx
        .update(materialIssueRequests)
        .set({
          status: fullyDispatched
            ? "dispatched"
            : hasUnreservedShortage
              ? "partially_dispatched_awaiting_stock"
              : "partially_dispatched",
          rowVersion: mir.rowVersion + 1,
          updatedAt: new Date(),
        })
        .where(eq(materialIssueRequests.id, mir.id));

      await this.evaluateLowStockThresholds(
        tx,
        principal.companyId,
        mir.warehouseId,
        remainingLines.map((line) => ({
          itemId: line.itemId,
          brandOfferingId: line.brandOfferingId,
        })),
      );

      const siteTeam = await tx
        .select({ userId: projectMembers.userId })
        .from(projectMembers)
        .where(
          and(
            eq(projectMembers.companyId, principal.companyId),
            eq(projectMembers.projectId, mir.projectId),
            inArray(projectMembers.role, ["site_engineer", "project_manager"]),
          ),
        );
      if (siteTeam.length > 0) {
        await createNotificationRepository(tx).createMany(
          siteTeam.map((m) => ({
            companyId: principal.companyId,
            recipientUserId: m.userId,
            type: "inventory.dc_dispatched",
            severity: "info",
            title: "Material dispatched to site",
            message: `Delivery Challan ${dcNumber} was dispatched from store and is ready for Site POD verification.`,
            link: `/projects/${mir.projectId}?tab=materials`,
            targetType: "delivery_challan",
            targetId: dc.id,
            dedupKey: `dc-dispatched:${dc.id}:${m.userId}`,
          })),
        );
      }

      await createAuthRepository(tx).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: "inventory.dc_dispatched",
        targetType: "delivery_challan",
        targetId: dc.id,
        requestId,
        metadata: {
          dcNumber,
          mirId: mir.id,
          mirNumber: mir.mirNumber,
          projectId: mir.projectId,
        },
      });

      const [companyRow] = await tx
        .select({ name: companies.name })
        .from(companies)
        .where(eq(companies.id, principal.companyId))
        .limit(1);
      const [projectRow] = await tx
        .select({
          projectNumber: projects.projectNumber,
          title: projects.title,
          siteName: sites.name,
          addressLine1: sites.addressLine1,
          city: sites.city,
          state: sites.state,
        })
        .from(projects)
        .innerJoin(sites, eq(sites.id, projects.siteId))
        .where(eq(projects.id, mir.projectId))
        .limit(1);
      const [whRow] = await tx
        .select({
          code: warehouses.code,
          name: warehouses.name,
          addressLine1: warehouses.addressLine1,
          city: warehouses.city,
          state: warehouses.state,
        })
        .from(warehouses)
        .where(eq(warehouses.id, mir.warehouseId))
        .limit(1);

      return {
        dc,
        pdfData: {
          dcNumber,
          mirNumber: mir.mirNumber,
          dispatchedAt: dc.dispatchedAt.toISOString(),
          companyName:
            companyRow?.name ?? activeCompanyProfile.defaults.defaultOperationsName,
          project: {
            number: projectRow?.projectNumber ?? "",
            title: projectRow?.title ?? "",
            siteName: projectRow?.siteName ?? "",
            siteAddress: [
              projectRow?.addressLine1,
              projectRow?.city,
              projectRow?.state,
            ]
              .filter(Boolean)
              .join(", "),
          },
          warehouse: {
            code: whRow?.code ?? "",
            name: whRow?.name ?? "",
            address: [whRow?.addressLine1, whRow?.city, whRow?.state]
              .filter(Boolean)
              .join(", "),
          },
          dispatchedByName: principal.name,
          transporterName: dc.transporterName,
          vehicleNumber: dc.vehicleNumber,
          receiverName: dc.receiverName,
          notes: mir.notes,
          lines: [...pdfLines].sort((a, b) => a.lineNumber - b.lineNumber),
        },
      };
    });

    // Generate immutable Delivery Challan PDF outside DB locks
    await this.renderAndStoreDcPdf(
      principal.companyId,
      txResult.dc.id,
      txResult.pdfData,
    );

    const [enriched] = await this.listDeliveryChallans(principal, {
      id: txResult.dc.id,
    });
    return enriched ?? this.sanitizeDeliveryChallan(txResult.dc, []);
  }

  private assertPoDirectDcAccess(principal: AuthenticatedPrincipal) {
    if (isAdministrator(principal)) return;
    if (
      hasPermission(principal, "procurement.purchase_order.read") &&
      (hasPermission(principal, "inventory.dispatch.execute") ||
        hasPermission(principal, "procurement.purchase_order.issue") ||
        hasPermission(principal, "procurement.goods_receipt.manage"))
    ) {
      return;
    }
    throw new ForbiddenError(
      "Forbidden: requires PO read plus inventory dispatch, PO issue, or goods receipt management permission.",
    );
  }

  private async renderAndStoreDcPdf(
    companyId: string,
    dcId: string,
    pdfData: Parameters<ReturnType<typeof getPdfTemplates>["deliveryChallanPdf"]>[0],
  ) {
    const pdfBytes = await getPdfTemplates().deliveryChallanPdf(
      pdfData,
      companyId,
    );
    const { storageName, absolutePath } = await resolvePrivateDocumentPath({
      entityName:
        pdfData.project.title || pdfData.project.number || "Store_Challans",
      subfolder: "store_challans",
      generatedFilename: `${randomUUID()}.pdf`,
    });
    await writeFile(absolutePath, pdfBytes);
    const checksumSha256 = createHash("sha256").update(pdfBytes).digest("hex");

    try {
      await this.repo.withTransaction(async (tx) => {
        await tx
          .update(deliveryChallans)
          .set({
            pdfStorageName: storageName,
            pdfChecksumSha256: checksumSha256,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(deliveryChallans.companyId, companyId),
              eq(deliveryChallans.id, dcId),
            ),
          );
      });
    } catch (error) {
      await removePrivateFile(storageName);
      throw error;
    }
    return storageName;
  }

  private async releaseDirectInTransitForDcLineInTx(
    tx: TxOrDb,
    companyId: string,
    dcProjectId: string,
    dcLine: {
      itemId: string;
      brandOfferingId: string | null;
      dispatchedQty: string;
      purchaseOrderLineId: string | null;
      directMirAllocationsJsonb: Array<{
        mirLineId: string;
        quantity: string;
      }> | null;
    },
  ) {
    const allocations = Array.isArray(dcLine.directMirAllocationsJsonb)
      ? dcLine.directMirAllocationsJsonb
      : [];
    let releasedFromExplicit = new Decimal(0);

    if (allocations.length > 0) {
      for (const alloc of allocations) {
        const take = new Decimal(alloc.quantity);
        if (take.lte(0)) continue;
        const [mirLine] = await tx
          .select()
          .from(materialIssueRequestLines)
          .where(
            and(
              eq(materialIssueRequestLines.companyId, companyId),
              eq(materialIssueRequestLines.id, alloc.mirLineId),
            ),
          )
          .for("update")
          .limit(1);
        if (!mirLine) continue;
        const currentInTransit = new Decimal(mirLine.directInTransitQty ?? "0");
        const dec = Decimal.min(currentInTransit, take);
        if (dec.gt(0)) {
          await tx
            .update(materialIssueRequestLines)
            .set({
              directInTransitQty: currentInTransit.minus(dec).toFixed(4),
              updatedAt: new Date(),
            })
            .where(eq(materialIssueRequestLines.id, mirLine.id));
          releasedFromExplicit = releasedFromExplicit.plus(dec);
        }
      }
      return;
    }

    let remaining = new Decimal(dcLine.dispatchedQty);
    if (remaining.lte(0)) return;
    const waitingLines = await tx
      .select({
        id: materialIssueRequestLines.id,
        directInTransitQty: materialIssueRequestLines.directInTransitQty,
      })
      .from(materialIssueRequestLines)
      .innerJoin(
        materialIssueRequests,
        eq(materialIssueRequests.id, materialIssueRequestLines.mirId),
      )
      .where(
        and(
          eq(materialIssueRequests.companyId, companyId),
          eq(materialIssueRequests.projectId, dcProjectId),
          eq(materialIssueRequestLines.itemId, dcLine.itemId),
          dcLine.brandOfferingId
            ? eq(materialIssueRequestLines.brandOfferingId, dcLine.brandOfferingId)
            : isNull(materialIssueRequestLines.brandOfferingId),
          sql`${materialIssueRequestLines.directInTransitQty} > 0`,
        ),
      )
      .orderBy(
        asc(materialIssueRequests.createdAt),
        asc(materialIssueRequestLines.lineNumber),
      )
      .for("update");

    for (const wLine of waitingLines) {
      if (remaining.lte(0)) break;
      const cur = new Decimal(wLine.directInTransitQty ?? "0");
      const dec = Decimal.min(cur, remaining);
      if (dec.lte(0)) continue;
      remaining = remaining.minus(dec);
      await tx
        .update(materialIssueRequestLines)
        .set({
          directInTransitQty: cur.minus(dec).toFixed(4),
          updatedAt: new Date(),
        })
        .where(eq(materialIssueRequestLines.id, wLine.id));
    }
  }

  async createPoDirectDc(
    principal: AuthenticatedPrincipal,
    payload: unknown,
    requestId = "inventory",
  ) {
    this.assertPoDirectDcAccess(principal);
    const parsed = createPoDirectDcSchema.parse(payload);
    const uniquePoLineIds = Array.from(
      new Set(parsed.lines.map((l) => l.purchaseOrderLineId)),
    );
    if (uniquePoLineIds.length !== parsed.lines.length) {
      throw new AppError(
        "VALIDATION_ERROR",
        "Each Purchase Order line can appear only once per Delivery Challan.",
        422,
      );
    }

    const txResult = await this.repo.withTransaction(async (tx) => {
      const [poPeek] = await tx
        .select({
          id: purchaseOrders.id,
          projectId: purchaseOrders.projectId,
        })
        .from(purchaseOrders)
        .where(
          and(
            eq(purchaseOrders.companyId, principal.companyId),
            eq(purchaseOrders.id, parsed.purchaseOrderId),
          ),
        )
        .limit(1);
      if (!poPeek) throw new NotFoundError("Purchase order not found.");
      if (!poPeek.projectId) {
        throw new AppError(
          "VALIDATION_ERROR",
          "Direct-to-Site Delivery Challans can only be generated for project-linked Purchase Orders.",
          422,
        );
      }

      await acquireProjectBoqLock(tx, principal.companyId, poPeek.projectId);

      const [po] = await tx
        .select()
        .from(purchaseOrders)
        .where(
          and(
            eq(purchaseOrders.companyId, principal.companyId),
            eq(purchaseOrders.id, parsed.purchaseOrderId),
          ),
        )
        .for("update")
        .limit(1);
      if (!po || !po.projectId) {
        throw new NotFoundError("Purchase order not found.");
      }

      await this.assertStoreProjectAccess(tx, principal, po.projectId);
      await this.assertProjectWritableInTx(
        tx,
        principal.companyId,
        po.projectId,
        "dc_dispatch",
      );

      if (!["issued", "partially_delivered"].includes(po.status)) {
        throw new ConflictError(
          `Direct-to-Site Delivery Challans require an issued PO (current status: ${po.status}).`,
        );
      }

      const [currentRev] = await tx
        .select({ id: purchaseOrderRevisions.id })
        .from(purchaseOrderRevisions)
        .where(
          and(
            eq(purchaseOrderRevisions.companyId, principal.companyId),
            eq(purchaseOrderRevisions.purchaseOrderId, po.id),
          ),
        )
        .orderBy(desc(purchaseOrderRevisions.revisionNumber))
        .limit(1);
      if (!currentRev) {
        throw new NotFoundError("Purchase order revision not found.");
      }

      const poLines = await tx
        .select()
        .from(purchaseOrderLines)
        .where(
          and(
            eq(purchaseOrderLines.companyId, principal.companyId),
            eq(purchaseOrderLines.purchaseOrderId, po.id),
            eq(purchaseOrderLines.revisionId, currentRev.id),
            inArray(purchaseOrderLines.id, uniquePoLineIds),
          ),
        )
        .orderBy(asc(purchaseOrderLines.lineNumber))
        .for("update");

      if (poLines.length !== uniquePoLineIds.length) {
        throw new AppError(
          "VALIDATION_ERROR",
          "One or more Purchase Order lines were not found on the current PO revision.",
          422,
        );
      }

      for (const poLine of poLines) {
        if (poLine.destinationType !== "direct_to_site") {
          throw new AppError(
            "VALIDATION_ERROR",
            `PO line #${poLine.lineNumber} (${poLine.itemCodeSnapshot}) has destination "${poLine.destinationType}" — only direct_to_site lines can use Direct Delivery Challans.`,
            422,
          );
        }
      }

      const openDirectDcLines = await tx
        .select({
          purchaseOrderLineId: deliveryChallanLines.purchaseOrderLineId,
          dispatchedQty: deliveryChallanLines.dispatchedQty,
        })
        .from(deliveryChallanLines)
        .innerJoin(
          deliveryChallans,
          eq(deliveryChallans.id, deliveryChallanLines.dcId),
        )
        .where(
          and(
            eq(deliveryChallans.companyId, principal.companyId),
            eq(deliveryChallans.sourceType, "po_direct"),
            eq(deliveryChallans.status, "dispatched"),
            inArray(deliveryChallanLines.purchaseOrderLineId, uniquePoLineIds),
          ),
        );

      const inTransitByPoLine = new Map<string, Decimal>();
      for (const row of openDirectDcLines) {
        if (!row.purchaseOrderLineId) continue;
        inTransitByPoLine.set(
          row.purchaseOrderLineId,
          (inTransitByPoLine.get(row.purchaseOrderLineId) ?? new Decimal(0)).plus(
            row.dispatchedQty,
          ),
        );
      }

      let poRequestCategory: "boq_scope" | "site_consumable" = "boq_scope";
      if (po.requisitionId) {
        const [reqRow] = await tx
          .select({ requestCategory: procurementRequisitions.requestCategory })
          .from(procurementRequisitions)
          .where(eq(procurementRequisitions.id, po.requisitionId))
          .limit(1);
        if (reqRow?.requestCategory === "site_consumable") {
          poRequestCategory = "site_consumable";
        }
      }

      const dcNumber = await this.repo.allocateDocumentNumber(
        principal.companyId,
        "DELIVERY_CHALLAN",
        "DC",
        tx,
      );
      const now = new Date();
      const [dc] = await tx
        .insert(deliveryChallans)
        .values({
          companyId: principal.companyId,
          dcNumber,
          sourceType: "po_direct",
          mirId: null,
          purchaseOrderId: po.id,
          goodsReceiptId: null,
          vendorChallanNumber: parsed.vendorChallanNumber ?? null,
          projectId: po.projectId,
          warehouseId: null,
          siteLocationId: null,
          status: "dispatched",
          dispatchedByUserId: principal.userId,
          dispatchedAt: now,
          transporterName: parsed.transporterName ?? null,
          vehicleNumber: parsed.vehicleNumber ?? null,
          receiverName: parsed.receiverName ?? null,
        })
        .returning();
      if (!dc) throw new ConflictError("Failed to create Direct-to-Site Delivery Challan.");

      const waitingMirStatusesSql = sql.join(
        ["awaiting_stock", "partially_dispatched_awaiting_stock"].map(
          (s) => sql`${s}`,
        ),
        sql`, `,
      );
      const lineInputMap = new Map(
        parsed.lines.map((l) => [l.purchaseOrderLineId, l]),
      );
      const pdfLines: Array<{
        lineNumber: number;
        itemCode: string;
        itemName: string;
        brandName?: string | null;
        manufacturerModel?: string | null;
        unitSymbol: string;
        dispatchedQty: string;
      }> = [];

      for (const [idx, poLine] of poLines.entries()) {
        const input = lineInputMap.get(poLine.id)!;
        const dispatchQty = new Decimal(input.dispatchedQty);
        const alreadyInTransit =
          inTransitByPoLine.get(poLine.id) ?? new Decimal(0);
        const remaining = Decimal.max(
          new Decimal(0),
          new Decimal(poLine.quantity)
            .minus(poLine.acceptedQuantity)
            .minus(poLine.shortClosedQuantity)
            .minus(alreadyInTransit),
        );
        if (dispatchQty.gt(remaining)) {
          throw new AppError(
            "EXCEEDS_REMAINING_PO_QTY",
            `Dispatch quantity (${dispatchQty.toFixed(4)}) exceeds remaining undispatched PO balance (${remaining.toFixed(4)}) for ${poLine.itemNameSnapshot}.`,
            422,
          );
        }

        const scopePredicate =
          poRequestCategory === "boq_scope" && poLine.quotationLineId
            ? or(
                eq(materialIssueRequestLines.quotationLineId, poLine.quotationLineId),
                and(
                  eq(materialIssueRequestLines.itemId, poLine.itemId),
                  poLine.brandOfferingId
                    ? eq(materialIssueRequestLines.brandOfferingId, poLine.brandOfferingId)
                    : isNull(materialIssueRequestLines.brandOfferingId),
                ),
              )
            : and(
                eq(materialIssueRequestLines.itemId, poLine.itemId),
                poLine.brandOfferingId
                  ? eq(materialIssueRequestLines.brandOfferingId, poLine.brandOfferingId)
                  : isNull(materialIssueRequestLines.brandOfferingId),
              );

        const waitingMirLines = await tx
          .select({
            lineId: materialIssueRequestLines.id,
            requestedQty: materialIssueRequestLines.requestedQty,
            reservedQty: materialIssueRequestLines.reservedQty,
            dispatchedQty: materialIssueRequestLines.dispatchedQty,
            directInTransitQty: materialIssueRequestLines.directInTransitQty,
            directFulfilledQty: materialIssueRequestLines.directFulfilledQty,
          })
          .from(materialIssueRequestLines)
          .innerJoin(
            materialIssueRequests,
            eq(materialIssueRequests.id, materialIssueRequestLines.mirId),
          )
          .where(
            and(
              eq(materialIssueRequests.companyId, principal.companyId),
              eq(materialIssueRequests.projectId, po.projectId),
              eq(materialIssueRequests.requestCategory, poRequestCategory),
              sql`${materialIssueRequests.status}::text in (${waitingMirStatusesSql})`,
              scopePredicate,
            ),
          )
          .orderBy(
            asc(materialIssueRequests.createdAt),
            asc(materialIssueRequests.id),
            asc(materialIssueRequestLines.lineNumber),
          )
          .for("update");

        let pool = dispatchQty;
        const allocations: Array<{ mirLineId: string; quantity: string }> = [];
        for (const wLine of waitingMirLines) {
          if (pool.lte(0)) break;
          const covered = Decimal.max(
            new Decimal(wLine.reservedQty),
            new Decimal(wLine.dispatchedQty),
          )
            .plus(wLine.directFulfilledQty ?? "0")
            .plus(wLine.directInTransitQty ?? "0");
          const need = Decimal.max(
            new Decimal(0),
            new Decimal(wLine.requestedQty).minus(covered),
          );
          const take = Decimal.min(pool, need);
          if (take.lte(0)) continue;

          pool = pool.minus(take);
          await tx
            .update(materialIssueRequestLines)
            .set({
              directInTransitQty: new Decimal(wLine.directInTransitQty ?? "0")
                .plus(take)
                .toFixed(4),
              updatedAt: now,
            })
            .where(eq(materialIssueRequestLines.id, wLine.lineId));
          allocations.push({
            mirLineId: wLine.lineId,
            quantity: take.toFixed(4),
          });
        }

        await tx.insert(deliveryChallanLines).values({
          companyId: principal.companyId,
          dcId: dc.id,
          mirLineId: null,
          purchaseOrderLineId: poLine.id,
          directMirAllocationsJsonb: allocations.length > 0 ? allocations : null,
          lineNumber: idx + 1,
          itemId: poLine.itemId,
          brandOfferingId: poLine.brandOfferingId ?? null,
          dispatchedQty: dispatchQty.toFixed(4),
        });

        pdfLines.push({
          lineNumber: idx + 1,
          itemCode: poLine.itemCodeSnapshot,
          itemName: poLine.itemNameSnapshot,
          brandName: poLine.brandNameSnapshot ?? poLine.brandOffered ?? null,
          manufacturerModel: poLine.modelSkuSnapshot ?? poLine.modelSnapshot ?? null,
          unitSymbol: poLine.unitSymbolSnapshot,
          dispatchedQty: dispatchQty.toFixed(4),
        });
      }

      const siteTeam = await tx
        .select({ userId: projectMembers.userId })
        .from(projectMembers)
        .where(
          and(
            eq(projectMembers.companyId, principal.companyId),
            eq(projectMembers.projectId, po.projectId),
            inArray(projectMembers.role, ["site_engineer", "project_manager"]),
          ),
        );
      if (siteTeam.length > 0) {
        await createNotificationRepository(tx).createMany(
          siteTeam.map((m) => ({
            companyId: principal.companyId,
            recipientUserId: m.userId,
            type: "inventory.dc_dispatched",
            severity: "info",
            title: "Direct site delivery dispatched",
            message: `Delivery Challan ${dcNumber} for direct-to-site delivery is on the way and ready for Site POD verification.`,
            link: `/projects/${po.projectId}?tab=materials&materialsView=deliveries`,
            targetType: "delivery_challan",
            targetId: dc.id,
            dedupKey: `dc-dispatched:${dc.id}:${m.userId}`,
          })),
        );
      }

      await createAuthRepository(tx).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: "inventory.po_direct_dc_dispatched",
        targetType: "delivery_challan",
        targetId: dc.id,
        requestId,
        metadata: {
          dcNumber,
          purchaseOrderId: po.id,
          poNumber: po.poNumber,
          projectId: po.projectId,
          vendorChallanNumber: parsed.vendorChallanNumber ?? null,
        },
      });

      const [companyRow] = await tx
        .select({ name: companies.name })
        .from(companies)
        .where(eq(companies.id, principal.companyId))
        .limit(1);
      const [projectRow] = await tx
        .select({
          projectNumber: projects.projectNumber,
          title: projects.title,
          siteName: sites.name,
          addressLine1: sites.addressLine1,
          city: sites.city,
          state: sites.state,
        })
        .from(projects)
        .innerJoin(sites, eq(sites.id, projects.siteId))
        .where(eq(projects.id, po.projectId))
        .limit(1);

      return {
        dc,
        pdfData: {
          dcNumber,
          sourceType: "po_direct" as const,
          mirNumber: null,
          poNumber: po.poNumber,
          dispatchedAt: dc.dispatchedAt.toISOString(),
          companyName:
            companyRow?.name ?? activeCompanyProfile.defaults.defaultOperationsName,
          project: {
            number: projectRow?.projectNumber ?? "",
            title: projectRow?.title ?? "",
            siteName: projectRow?.siteName ?? "",
            siteAddress: [
              projectRow?.addressLine1,
              projectRow?.city,
              projectRow?.state,
            ]
              .filter(Boolean)
              .join(", "),
          },
          warehouse: null,
          dispatchedByName: principal.name,
          transporterName: dc.transporterName,
          vehicleNumber: dc.vehicleNumber,
          receiverName: dc.receiverName,
          notes: parsed.notes ?? null,
          lines: pdfLines,
        },
      };
    });

    await this.renderAndStoreDcPdf(
      principal.companyId,
      txResult.dc.id,
      txResult.pdfData,
    );

    const [enriched] = await this.listDeliveryChallans(principal, {
      id: txResult.dc.id,
    });
    return enriched ?? this.sanitizeDeliveryChallan(txResult.dc, []);
  }

  async backfillPoDirectDcFromGrn(
    principal: AuthenticatedPrincipal,
    grnId: string,
    payload: unknown,
    requestId = "inventory",
  ) {
    this.assertPoDirectDcAccess(principal);
    const parsed = backfillPoDirectDcSchema.parse(payload ?? {});

    const txResult = await this.repo.withTransaction(async (tx) => {
      const [grn] = await tx
        .select()
        .from(goodsReceipts)
        .where(
          and(
            eq(goodsReceipts.companyId, principal.companyId),
            eq(goodsReceipts.id, grnId),
          ),
        )
        .for("update")
        .limit(1);
      if (!grn) throw new NotFoundError("Goods receipt not found.");

      const [po] = await tx
        .select()
        .from(purchaseOrders)
        .where(
          and(
            eq(purchaseOrders.companyId, principal.companyId),
            eq(purchaseOrders.id, grn.purchaseOrderId),
          ),
        )
        .limit(1);
      if (!po || !po.projectId) {
        throw new AppError(
          "VALIDATION_ERROR",
          "Only project-linked Purchase Order GRNs can be backfilled to a Site Delivery Challan.",
          422,
        );
      }

      await acquireProjectBoqLock(tx, principal.companyId, po.projectId);
      await this.assertStoreProjectAccess(tx, principal, po.projectId);

      if (!["accepted", "partially_rejected"].includes(grn.status)) {
        throw new ConflictError(
          `Only accepted or partially rejected GRNs can be backfilled (current status: ${grn.status}).`,
        );
      }

      const [existingDc] = await tx
        .select({ id: deliveryChallans.id, dcNumber: deliveryChallans.dcNumber })
        .from(deliveryChallans)
        .where(
          and(
            eq(deliveryChallans.companyId, principal.companyId),
            eq(deliveryChallans.goodsReceiptId, grn.id),
            ne(deliveryChallans.status, "cancelled"),
          ),
        )
        .limit(1);
      if (existingDc) {
        throw new ConflictError(
          `Company Delivery Challan ${existingDc.dcNumber} is already linked to ${grn.grnNumber}.`,
        );
      }

      const grnLineRows = await tx
        .select({
          grnLineId: goodsReceiptLines.id,
          acceptedQuantity: goodsReceiptLines.acceptedQuantity,
          poLineId: purchaseOrderLines.id,
          destinationType: purchaseOrderLines.destinationType,
          itemId: purchaseOrderLines.itemId,
          brandOfferingId: purchaseOrderLines.brandOfferingId,
          itemCode: purchaseOrderLines.itemCodeSnapshot,
          itemName: purchaseOrderLines.itemNameSnapshot,
          brandNameSnapshot: purchaseOrderLines.brandNameSnapshot,
          brandOffered: purchaseOrderLines.brandOffered,
          modelSkuSnapshot: purchaseOrderLines.modelSkuSnapshot,
          modelSnapshot: purchaseOrderLines.modelSnapshot,
          unitSymbol: purchaseOrderLines.unitSymbolSnapshot,
        })
        .from(goodsReceiptLines)
        .innerJoin(
          purchaseOrderLines,
          eq(purchaseOrderLines.id, goodsReceiptLines.purchaseOrderLineId),
        )
        .where(
          and(
            eq(goodsReceiptLines.companyId, principal.companyId),
            eq(goodsReceiptLines.goodsReceiptId, grn.id),
          ),
        )
        .orderBy(asc(goodsReceiptLines.lineNumber));

      const eligibleLines = grnLineRows.filter(
        (row) =>
          row.destinationType === "direct_to_site" &&
          new Decimal(row.acceptedQuantity).gt(0),
      );
      if (eligibleLines.length === 0) {
        throw new AppError(
          "VALIDATION_ERROR",
          "No direct_to_site accepted lines found on this Goods Receipt.",
          422,
        );
      }

      const eligibleGrnLineIds = eligibleLines.map((l) => l.grnLineId);
      const postedEntry = await tx
        .select({ id: stockLedgerEntries.id })
        .from(stockLedgerEntries)
        .where(
          and(
            eq(stockLedgerEntries.companyId, principal.companyId),
            eq(stockLedgerEntries.sourceType, "goods_receipt_line"),
            inArray(stockLedgerEntries.sourceId, eligibleGrnLineIds),
          ),
        )
        .limit(1);
      if (!postedEntry[0]) {
        throw new AppError(
          "GRN_NOT_POSTED",
          `Goods Receipt ${grn.grnNumber} must be posted to inventory before generating a backfill Company Delivery Challan.`,
          409,
        );
      }

      const dcNumber = await this.repo.allocateDocumentNumber(
        principal.companyId,
        "DELIVERY_CHALLAN",
        "DC",
        tx,
      );
      const now = new Date();
      const [dc] = await tx
        .insert(deliveryChallans)
        .values({
          companyId: principal.companyId,
          dcNumber,
          sourceType: "po_direct",
          mirId: null,
          purchaseOrderId: po.id,
          goodsReceiptId: grn.id,
          vendorChallanNumber: grn.vendorChallanNumber,
          projectId: po.projectId,
          warehouseId: null,
          siteLocationId: null,
          status: "verified",
          dispatchedByUserId: principal.userId,
          dispatchedAt: grn.receivedAt,
          transporterName: grn.transporterName,
          vehicleNumber: grn.vehicleNumber,
          receiverName: parsed.receiverName ?? null,
          verifiedByUserId: grn.receivedByUserId,
          verifiedAt: grn.receivedAt,
          verificationNotes: `Backfilled from posted direct-to-site GRN ${grn.grnNumber}`,
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      if (!dc) throw new ConflictError("Failed to create backfill Delivery Challan.");

      const pdfLines = [];
      for (const [idx, row] of eligibleLines.entries()) {
        await tx.insert(deliveryChallanLines).values({
          companyId: principal.companyId,
          dcId: dc.id,
          mirLineId: null,
          purchaseOrderLineId: row.poLineId,
          lineNumber: idx + 1,
          itemId: row.itemId,
          brandOfferingId: row.brandOfferingId ?? null,
          dispatchedQty: row.acceptedQuantity,
          verifiedReceivedQty: row.acceptedQuantity,
          damagedOrShortQty: "0.0000",
        });
        pdfLines.push({
          lineNumber: idx + 1,
          itemCode: row.itemCode,
          itemName: row.itemName,
          brandName: row.brandNameSnapshot ?? row.brandOffered ?? null,
          manufacturerModel: row.modelSkuSnapshot ?? row.modelSnapshot ?? null,
          unitSymbol: row.unitSymbol,
          dispatchedQty: row.acceptedQuantity,
        });
      }

      await createAuthRepository(tx).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: "inventory.po_direct_dc_backfilled",
        targetType: "delivery_challan",
        targetId: dc.id,
        requestId,
        metadata: {
          dcNumber,
          purchaseOrderId: po.id,
          poNumber: po.poNumber,
          goodsReceiptId: grn.id,
          grnNumber: grn.grnNumber,
        },
      });

      const [companyRow] = await tx
        .select({ name: companies.name })
        .from(companies)
        .where(eq(companies.id, principal.companyId))
        .limit(1);
      const [projectRow] = await tx
        .select({
          projectNumber: projects.projectNumber,
          title: projects.title,
          siteName: sites.name,
          addressLine1: sites.addressLine1,
          city: sites.city,
          state: sites.state,
        })
        .from(projects)
        .innerJoin(sites, eq(sites.id, projects.siteId))
        .where(eq(projects.id, po.projectId))
        .limit(1);

      return {
        dc,
        pdfData: {
          dcNumber,
          sourceType: "po_direct" as const,
          mirNumber: null,
          poNumber: po.poNumber,
          dispatchedAt: dc.dispatchedAt.toISOString(),
          companyName:
            companyRow?.name ?? activeCompanyProfile.defaults.defaultOperationsName,
          project: {
            number: projectRow?.projectNumber ?? "",
            title: projectRow?.title ?? "",
            siteName: projectRow?.siteName ?? "",
            siteAddress: [
              projectRow?.addressLine1,
              projectRow?.city,
              projectRow?.state,
            ]
              .filter(Boolean)
              .join(", "),
          },
          warehouse: null,
          dispatchedByName: principal.name,
          transporterName: dc.transporterName,
          vehicleNumber: dc.vehicleNumber,
          receiverName: dc.receiverName,
          notes: parsed.notes ?? null,
          lines: pdfLines,
        },
      };
    });

    await this.renderAndStoreDcPdf(
      principal.companyId,
      txResult.dc.id,
      txResult.pdfData,
    );

    const [enriched] = await this.listDeliveryChallans(principal, {
      id: txResult.dc.id,
    });
    return enriched ?? this.sanitizeDeliveryChallan(txResult.dc, []);
  }

  async cancelPoDirectDc(
    principal: AuthenticatedPrincipal,
    dcId: string,
    payload: unknown,
    requestId = "inventory",
  ) {
    this.assertPoDirectDcAccess(principal);
    const parsed = cancelPoDirectDcSchema.parse(payload);

    const updatedId = await this.repo.withTransaction(async (tx) => {
      const [dcPeek] = await tx
        .select({
          id: deliveryChallans.id,
          projectId: deliveryChallans.projectId,
          sourceType: deliveryChallans.sourceType,
        })
        .from(deliveryChallans)
        .where(
          and(
            eq(deliveryChallans.companyId, principal.companyId),
            eq(deliveryChallans.id, dcId),
          ),
        )
        .limit(1);
      if (!dcPeek) throw new NotFoundError("Delivery challan not found.");
      if (dcPeek.sourceType !== "po_direct") {
        throw new AppError(
          "VALIDATION_ERROR",
          "Only direct-to-site (po_direct) Delivery Challans can be cancelled via this endpoint.",
          422,
        );
      }

      await acquireProjectBoqLock(tx, principal.companyId, dcPeek.projectId);

      const [dc] = await tx
        .select()
        .from(deliveryChallans)
        .where(
          and(
            eq(deliveryChallans.companyId, principal.companyId),
            eq(deliveryChallans.id, dcId),
          ),
        )
        .for("update")
        .limit(1);
      if (!dc) throw new NotFoundError("Delivery challan not found.");

      await this.assertStoreProjectAccess(tx, principal, dc.projectId);
      await this.assertProjectWritableInTx(
        tx,
        principal.companyId,
        dc.projectId,
        "dc_dispatch",
      );

      if (dc.status !== "dispatched") {
        throw new ConflictError(
          `Delivery challan ${dc.dcNumber} cannot be cancelled in status "${dc.status}".`,
        );
      }
      if (parsed.rowVersion !== undefined && dc.rowVersion !== parsed.rowVersion) {
        throw new ConflictError(
          "The delivery challan changed concurrently. Reload and retry.",
        );
      }

      const dcLines = await tx
        .select()
        .from(deliveryChallanLines)
        .where(eq(deliveryChallanLines.dcId, dc.id))
        .for("update");

      for (const dcLine of dcLines) {
        await this.releaseDirectInTransitForDcLineInTx(
          tx,
          principal.companyId,
          dc.projectId,
          dcLine,
        );
      }

      await tx
        .update(deliveryChallans)
        .set({
          status: "cancelled",
          verificationNotes: `Cancelled: ${parsed.reason}`,
          rowVersion: dc.rowVersion + 1,
          updatedAt: new Date(),
        })
        .where(eq(deliveryChallans.id, dc.id));

      await createAuthRepository(tx).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: "inventory.po_direct_dc_cancelled",
        targetType: "delivery_challan",
        targetId: dc.id,
        requestId,
        metadata: {
          dcNumber: dc.dcNumber,
          purchaseOrderId: dc.purchaseOrderId,
          projectId: dc.projectId,
          reason: parsed.reason,
        },
      });

      return dc.id;
    });

    const [enriched] = await this.listDeliveryChallans(principal, { id: updatedId });
    return enriched ?? { id: updatedId };
  }

  async assertCanVerifyPod(principal: AuthenticatedPrincipal, dcId: string) {
    this.assertPermission(principal, "inventory.pod.verify");
    await this.repo.withTransaction(async (tx) => {
      const [dc] = await tx
        .select({
          id: deliveryChallans.id,
          projectId: deliveryChallans.projectId,
          status: deliveryChallans.status,
          dispatchedByUserId: deliveryChallans.dispatchedByUserId,
        })
        .from(deliveryChallans)
        .where(
          and(
            eq(deliveryChallans.companyId, principal.companyId),
            eq(deliveryChallans.id, dcId),
          ),
        )
        .limit(1);
      if (!dc) throw new NotFoundError("Delivery challan not found.");
      await this.assertStoreProjectAccess(tx, principal, dc.projectId);
      await this.assertProjectWritableInTx(
        tx,
        principal.companyId,
        dc.projectId,
        "dc_pod_verify",
      );
      if (dc.status !== "dispatched") {
        throw new AppError("DC_ALREADY_VERIFIED", `Delivery challan is already ${dc.status}.`, 409);
      }
      if (dc.dispatchedByUserId === principal.userId && !isAdministrator(principal)) {
        throw new ForbiddenError(
          "The dispatching storekeeper cannot verify their own delivery challan.",
        );
      }
    });
  }

  async verifyPod(
    principal: AuthenticatedPrincipal,
    dcId: string,
    payload: unknown,
    uploadedPhoto?: {
      storageName: string;
      checksumSha256: string;
      originalName?: string;
      mimeType?: string;
      sizeBytes?: number;
    },
    requestId = "inventory",
  ) {
    this.assertPermission(principal, "inventory.pod.verify");
    if (!uploadedPhoto) {
      throw new AppError(
        "VALIDATION_ERROR",
        "Signed physical Delivery Challan photo (POD) is required.",
        422,
      );
    }
    const parsed = verifyPodSchema.parse(payload);
    const payloadHash = hashIdempotencyPayload({
      dcId,
      rowVersion: parsed.rowVersion,
      verificationNotes: parsed.verificationNotes ?? null,
      lines: parsed.lines,
    });

    const txOutcome = await this.repo.withTransaction(async (tx) => {
      return executeWithIdempotency({
        tx: tx as never,
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: "inventory.dc.verify_pod",
        idempotencyKey: parsed.idempotencyKey,
        payloadHash,
        statusCode: 200,
        run: async () => {
          const [dc] = await tx
            .select()
            .from(deliveryChallans)
            .where(
              and(
                eq(deliveryChallans.companyId, principal.companyId),
                eq(deliveryChallans.id, dcId),
              ),
            )
            .for("update")
            .limit(1);
          if (!dc) throw new NotFoundError("Delivery challan not found.");
          await this.assertStoreProjectAccess(tx, principal, dc.projectId);
          await this.assertProjectWritableInTx(
            tx,
            principal.companyId,
            dc.projectId,
            "dc_pod_verify",
          );
          if (dc.status !== "dispatched") {
            throw new AppError(
              "DC_ALREADY_VERIFIED",
              `Delivery challan ${dc.dcNumber} is already ${dc.status} and cannot be verified again.`,
              409,
            );
          }
          const isOverride =
            dc.dispatchedByUserId === principal.userId &&
            isAdministrator(principal);
          if (
            dc.dispatchedByUserId === principal.userId &&
            !isAdministrator(principal)
          ) {
            throw new ForbiddenError(
              "The dispatching storekeeper cannot verify their own delivery challan.",
            );
          }
          if (dc.rowVersion !== parsed.rowVersion)
            throw new ConflictError(
              "The delivery challan changed concurrently. Reload and retry.",
            );

          if (dc.sourceType === "po_direct") {
            return this.verifyPoDirectPodInTx(
              tx,
              principal,
              dc,
              parsed,
              uploadedPhoto,
              isOverride,
              requestId,
            );
          }

          if (!dc.warehouseId) {
            throw new ConflictError(
              "Store Delivery Challan is missing warehouse reference.",
            );
          }

          const dcLines = await tx
            .select()
            .from(deliveryChallanLines)
            .where(eq(deliveryChallanLines.dcId, dc.id))
            .for("update")
            .orderBy(deliveryChallanLines.lineNumber);
          const submittedIds = parsed.lines.map((line) => line.dcLineId);
          if (
            new Set(submittedIds).size !== submittedIds.length ||
            submittedIds.length !== dcLines.length ||
            dcLines.some((line) => !submittedIds.includes(line.id))
          ) {
            throw new AppError(
              "VALIDATION_ERROR",
              "Submit each delivery challan line exactly once.",
              422,
            );
          }

          const [transitLocation] = await tx
            .select()
            .from(stockLocations)
            .where(
              and(
                eq(stockLocations.warehouseId, dc.warehouseId),
                eq(stockLocations.locationType, "in_transit"),
              ),
            )
            .limit(1);
          if (!transitLocation)
            throw new Error("IN_TRANSIT stock location is missing.");

          const sortedDcLines = [...dcLines].sort((a, b) => {
            const ka = `${dc.warehouseId}:${transitLocation.id}:${a.itemId}:${a.brandOfferingId ?? ""}`;
            const kb = `${dc.warehouseId}:${transitLocation.id}:${b.itemId}:${b.brandOfferingId ?? ""}`;
            return ka.localeCompare(kb);
          });

          let anyDamage = false;
          for (const dcLine of sortedDcLines) {
            const input = parsed.lines.find((l) => l.dcLineId === dcLine.id)!;
            const verified = new Decimal(input.verifiedReceivedQty);
            const damaged = new Decimal(input.damagedOrShortQty);
            if (!verified.plus(damaged).eq(new Decimal(dcLine.dispatchedQty))) {
              throw new AppError(
                "VALIDATION_ERROR",
                "Verified received quantity plus damaged/short quantity must equal dispatched quantity.",
                422,
              );
            }
            if (damaged.gt(0)) anyDamage = true;

            await tx
              .update(deliveryChallanLines)
              .set({
                verifiedReceivedQty: verified.toFixed(4),
                damagedOrShortQty: damaged.toFixed(4),
                lineRemarks: input.lineRemarks ?? null,
              })
              .where(eq(deliveryChallanLines.id, dcLine.id));

            if (verified.gt(0)) {
              const transit = await this.repo.getStockBalanceForUpdate(
                dc.warehouseId,
                dcLine.itemId,
                tx,
                {
                  locationId: transitLocation.id,
                  brandOfferingId: dcLine.brandOfferingId,
                },
              );
              if (!transit) throw new Error("In-transit balance row is missing.");
              const transitBefore = new Decimal(transit.quantityOnHand);
              if (transitBefore.lt(verified))
                throw new ConflictError(
                  "Verified quantity exceeds in-transit stock.",
                );
              const transitAfter = transitBefore.minus(verified);
              await this.repo.updateStockBalanceQuantities(
                transit.id,
                transitAfter.toFixed(4),
                transit.quantityReserved,
                tx,
              );
              const outEntryNumber = await this.repo.allocateDocumentNumber(
                principal.companyId,
                "STOCK_LEDGER_ENTRY",
                "SLE",
                tx,
              );
              await this.repo.createStockLedgerEntry(
                {
                  companyId: principal.companyId,
                  entryNumber: outEntryNumber,
                  postingDate: new Date(),
                  sourceType: "dc_pod_in",
                  sourceId: dcLine.id,
                  sourceReference: dc.dcNumber,
                  warehouseId: dc.warehouseId,
                  locationId: transitLocation.id,
                  itemId: dcLine.itemId,
                  brandOfferingId: dcLine.brandOfferingId,
                  direction: "out",
                  quantity: verified.toFixed(4),
                  balanceBefore: transitBefore.toFixed(4),
                  balanceAfter: transitAfter.toFixed(4),
                  postedByUserId: principal.userId,
                },
                tx,
              );

              const siteLocationId =
                dc.siteLocationId ??
                (
                  await this.repo.ensureProjectSiteLocation(
                    principal.companyId,
                    dc.warehouseId,
                    dc.projectId,
                    tx,
                  )
                ).id;
              await this.repo.ensureStockBalance(
                principal.companyId,
                dc.warehouseId,
                dcLine.itemId,
                tx,
                {
                  locationId: siteLocationId,
                  brandOfferingId: dcLine.brandOfferingId,
                },
              );
              const siteBalance = await this.repo.getStockBalanceForUpdate(
                dc.warehouseId,
                dcLine.itemId,
                tx,
                {
                  locationId: siteLocationId,
                  brandOfferingId: dcLine.brandOfferingId,
                },
              );
              if (!siteBalance)
                throw new Error("Project site stock balance row is missing.");
              const siteBefore = new Decimal(siteBalance.quantityOnHand);
              const siteAfter = siteBefore.plus(verified);
              await this.repo.updateStockBalanceQuantities(
                siteBalance.id,
                siteAfter.toFixed(4),
                siteBalance.quantityReserved,
                tx,
              );
              const inEntryNumber = await this.repo.allocateDocumentNumber(
                principal.companyId,
                "STOCK_LEDGER_ENTRY",
                "SLE",
                tx,
              );
              await this.repo.createStockLedgerEntry(
                {
                  companyId: principal.companyId,
                  entryNumber: inEntryNumber,
                  postingDate: new Date(),
                  sourceType: "dc_pod_in",
                  sourceId: dcLine.id,
                  sourceReference: dc.dcNumber,
                  warehouseId: dc.warehouseId,
                  locationId: siteLocationId,
                  itemId: dcLine.itemId,
                  brandOfferingId: dcLine.brandOfferingId,
                  direction: "in",
                  quantity: verified.toFixed(4),
                  balanceBefore: siteBefore.toFixed(4),
                  balanceAfter: siteAfter.toFixed(4),
                  postedByUserId: principal.userId,
                },
                tx,
              );
            }

            if (damaged.gt(0)) {
              const transitForDamage = await this.repo.getStockBalanceForUpdate(
                dc.warehouseId,
                dcLine.itemId,
                tx,
                {
                  locationId: transitLocation.id,
                  brandOfferingId: dcLine.brandOfferingId,
                },
              );
              if (!transitForDamage || new Decimal(transitForDamage.quantityOnHand).lt(damaged)) {
                throw new ConflictError("Damaged/short quantity exceeds remaining in-transit stock.");
              }
              const tBefore = new Decimal(transitForDamage.quantityOnHand);
              const tAfter = tBefore.minus(damaged);
              await this.repo.updateStockBalanceQuantities(
                transitForDamage.id,
                tAfter.toFixed(4),
                transitForDamage.quantityReserved,
                tx,
              );
              const qOutEntry = await this.repo.allocateDocumentNumber(
                principal.companyId,
                "STOCK_LEDGER_ENTRY",
                "SLE",
                tx,
              );
              await this.repo.createStockLedgerEntry(
                {
                  companyId: principal.companyId,
                  entryNumber: qOutEntry,
                  postingDate: new Date(),
                  sourceType: "dc_discrepancy_return",
                  sourceId: dcLine.id,
                  sourceReference: `${dc.dcNumber} (Quarantine)`,
                  warehouseId: dc.warehouseId,
                  locationId: transitLocation.id,
                  itemId: dcLine.itemId,
                  brandOfferingId: dcLine.brandOfferingId,
                  direction: "out",
                  quantity: damaged.toFixed(4),
                  balanceBefore: tBefore.toFixed(4),
                  balanceAfter: tAfter.toFixed(4),
                  postedByUserId: principal.userId,
                },
                tx,
              );

              const quarantineLocation = await this.repo.ensureQuarantineLocation(
                principal.companyId,
                dc.warehouseId,
                tx,
              );
              await this.repo.ensureStockBalance(
                principal.companyId,
                dc.warehouseId,
                dcLine.itemId,
                tx,
                {
                  locationId: quarantineLocation.id,
                  brandOfferingId: dcLine.brandOfferingId,
                },
              );
              const quarantineBalance = await this.repo.getStockBalanceForUpdate(
                dc.warehouseId,
                dcLine.itemId,
                tx,
                {
                  locationId: quarantineLocation.id,
                  brandOfferingId: dcLine.brandOfferingId,
                },
              );
              if (!quarantineBalance) {
                throw new Error("Discrepancy quarantine balance row is missing.");
              }
              const qBefore = new Decimal(quarantineBalance.quantityOnHand);
              const qAfter = qBefore.plus(damaged);
              await this.repo.updateStockBalanceQuantities(
                quarantineBalance.id,
                qAfter.toFixed(4),
                quarantineBalance.quantityReserved,
                tx,
              );
              const qInEntry = await this.repo.allocateDocumentNumber(
                principal.companyId,
                "STOCK_LEDGER_ENTRY",
                "SLE",
                tx,
              );
              await this.repo.createStockLedgerEntry(
                {
                  companyId: principal.companyId,
                  entryNumber: qInEntry,
                  postingDate: new Date(),
                  sourceType: "dc_discrepancy_return",
                  sourceId: dcLine.id,
                  sourceReference: `${dc.dcNumber} (Quarantine)`,
                  warehouseId: dc.warehouseId,
                  locationId: quarantineLocation.id,
                  itemId: dcLine.itemId,
                  brandOfferingId: dcLine.brandOfferingId,
                  direction: "in",
                  quantity: damaged.toFixed(4),
                  balanceBefore: qBefore.toFixed(4),
                  balanceAfter: qAfter.toFixed(4),
                  postedByUserId: principal.userId,
                },
                tx,
              );
            }

            if (dcLine.mirLineId) {
              await tx
                .update(materialIssueRequestLines)
                .set({
                  verifiedReceivedQty: sql`${materialIssueRequestLines.verifiedReceivedQty} + ${verified.toFixed(4)}`,
                  damagedOrShortQty: sql`${materialIssueRequestLines.damagedOrShortQty} + ${damaged.toFixed(4)}`,
                  updatedAt: new Date(),
                })
                .where(eq(materialIssueRequestLines.id, dcLine.mirLineId));
            }
          }

          let podStorageName = uploadedPhoto.storageName;
          let podPhotoFileId: string | null = null;
          if (dc.projectId) {
            const [projRow] = await tx
              .select({ id: projects.id, title: projects.title })
              .from(projects)
              .where(eq(projects.id, dc.projectId))
              .limit(1);
            podStorageName = await relocateUploadedFileIfPresent(uploadedPhoto.storageName, {
              entityName: projRow?.title || "Store_Challans",
              subfolder: "store_challans",
            });
            if (projRow && uploadedPhoto.originalName && uploadedPhoto.mimeType && uploadedPhoto.sizeBytes) {
              const [pf] = await tx
                .insert(projectPrivateFiles)
                .values({
                  companyId: principal.companyId,
                  projectId: dc.projectId,
                  category: "pod_photo",
                  originalName: uploadedPhoto.originalName,
                  storageName: podStorageName,
                  mimeType: uploadedPhoto.mimeType,
                  sizeBytes: uploadedPhoto.sizeBytes,
                  checksumSha256: uploadedPhoto.checksumSha256,
                  uploadedByUserId: principal.userId,
                })
                .returning({ id: projectPrivateFiles.id });
              podPhotoFileId = pf?.id ?? null;
            }
          }
          const nextDcStatus = anyDamage ? "discrepancy_pending" : "verified";
          const ownerUserId = anyDamage ? dc.dispatchedByUserId || principal.userId : null;
          await tx
            .update(deliveryChallans)
            .set({
              status: nextDcStatus,
              ...(ownerUserId ? { ownerUserId } : {}),
              verifiedByUserId: principal.userId,
              verifiedAt: new Date(),
              podPhotoStorageName: podStorageName,
              podPhotoFileId,
              podPhotoChecksumSha256: uploadedPhoto.checksumSha256,
              verificationNotes: parsed.verificationNotes ?? null,
              rowVersion: dc.rowVersion + 1,
              updatedAt: new Date(),
            })
            .where(eq(deliveryChallans.id, dc.id));

          if (anyDamage && ownerUserId) {
            const discrepantItemsJsonb = sortedDcLines
              .map((line) => {
                const inp = parsed.lines.find((l) => l.dcLineId === line.id)!;
                return {
                  dcLineId: line.id,
                  itemId: line.itemId,
                  brandOfferingId: line.brandOfferingId ?? null,
                  damagedOrShortQty: new Decimal(inp.damagedOrShortQty).toFixed(4),
                };
              })
              .filter((x) => new Decimal(x.damagedOrShortQty).gt(0));

            await tx
              .insert(discrepancyReports)
              .values({
                companyId: principal.companyId,
                dcId: dc.id,
                projectId: dc.projectId,
                warehouseId: dc.warehouseId,
                ownerUserId,
                status: "open",
                discrepantItemsJsonb,
              })
              .onConflictDoNothing({ target: [discrepancyReports.dcId] });
          }

          const mirLines = dc.mirId
            ? await tx
                .select()
                .from(materialIssueRequestLines)
                .where(eq(materialIssueRequestLines.mirId, dc.mirId))
            : [];
          if (dc.mirId) {
            const allReceived = mirLines.every((line) =>
              new Decimal(line.verifiedReceivedQty).gte(
                new Decimal(line.requestedQty),
              ),
            );
            const allDispatched = mirLines.every((line) =>
              new Decimal(line.dispatchedQty).gte(new Decimal(line.requestedQty)),
            );
            await tx
              .update(materialIssueRequests)
              .set({
                status: allReceived
                  ? "completed"
                  : allDispatched
                    ? "dispatched"
                    : "partially_dispatched",
                rowVersion: sql`${materialIssueRequests.rowVersion} + 1`,
                updatedAt: new Date(),
              })
              .where(eq(materialIssueRequests.id, dc.mirId));
          }

          await this.evaluateLowStockThresholds(
            tx,
            principal.companyId,
            dc.warehouseId,
            dcLines.map((line) => ({
              itemId: line.itemId,
              brandOfferingId: line.brandOfferingId,
            })),
          );

          if (anyDamage) {
            const managerRoles = await tx
              .selectDistinct({ id: users.id })
              .from(users)
              .innerJoin(
                userRoleAssignments,
                eq(userRoleAssignments.userId, users.id),
              )
              .innerJoin(roles, eq(roles.id, userRoleAssignments.roleId))
              .where(
                and(
                  eq(users.companyId, principal.companyId),
                  eq(users.status, "active"),
                  inArray(roles.code, [
                    "storekeeper",
                    "purchase_manager",
                    "project_manager",
                  ]),
                ),
              );
            if (managerRoles.length > 0) {
          await createNotificationRepository(tx).createMany(
            managerRoles.map((m) => ({
              companyId: principal.companyId,
              recipientUserId: m.id,
              type: "inventory.dc_discrepancy",
              severity: "warning",
              title: "Delivery discrepancy reported",
              message: `${dc.dcNumber} reported damaged or short quantity on site POD verification (stock moved to DISCREPANCY_QUARANTINE).`,
              link: "/inventory",
              targetType: "delivery_challan",
              targetId: dc.id,
              dedupKey: `dc-discrepancy:${dc.id}:${m.id}`,
            })),
          );
        }
        const assignedOwner = dc.dispatchedByUserId || principal.userId;
        await createNotificationRepository(tx).createMany([
          {
            companyId: principal.companyId,
            recipientUserId: assignedOwner,
            type: "inventory.dc_discrepancy_assigned",
            severity: "warning",
            title: "Discrepancy report assigned to you",
            message: `${dc.dcNumber} has damaged/short items quarantined for resolution.`,
            link: "/inventory",
            targetType: "delivery_challan",
            targetId: dc.id,
            dedupKey: `dc-discrepancy-owner:${dc.id}:${assignedOwner}`,
          },
        ]);
          }

          await createAuthRepository(tx).appendAuditEvent({
            companyId: principal.companyId,
            actorUserId: principal.userId,
            action: "inventory.dc_pod_verified",
            targetType: "delivery_challan",
            targetId: dc.id,
            requestId,
            metadata: {
              dcNumber: dc.dcNumber,
              status: nextDcStatus,
              anyDamage,
              administratorOverride: isOverride,
            },
          });

          await onPodVerifiedInTx(tx, {
            companyId: principal.companyId,
            projectId: dc.projectId,
            actorUserId: principal.userId,
            requestId,
          });

          return { dcId: dc.id };
        },
      });
    });

    if (txOutcome.replayed && uploadedPhoto?.storageName) {
      await removePrivateFile(uploadedPhoto.storageName).catch(() => undefined);
    }

    const updatedDcId = String(txOutcome.body.dcId ?? dcId);
    const [enriched] = await this.listDeliveryChallans(principal, {
      id: updatedDcId,
    });
    return enriched ?? { id: updatedDcId };
  }

  private async verifyPoDirectPodInTx(
    tx: TxOrDb,
    principal: AuthenticatedPrincipal,
    dc: typeof deliveryChallans.$inferSelect,
    parsed: {
      rowVersion: number;
      verificationNotes?: string;
      lines: Array<{
        dcLineId: string;
        verifiedReceivedQty: string;
        damagedOrShortQty: string;
        lineRemarks?: string;
      }>;
    },
    uploadedPhoto: {
      storageName: string;
      checksumSha256: string;
      originalName?: string;
      mimeType?: string;
      sizeBytes?: number;
    },
    isOverride: boolean,
    requestId: string,
  ) {
    if (!dc.purchaseOrderId) {
      throw new ConflictError("Direct-to-Site Delivery Challan is missing its Purchase Order link.");
    }

    await acquireProjectBoqLock(tx, principal.companyId, dc.projectId);

    const dcLines = await tx
      .select()
      .from(deliveryChallanLines)
      .where(eq(deliveryChallanLines.dcId, dc.id))
      .for("update")
      .orderBy(deliveryChallanLines.lineNumber);

    const submittedIds = parsed.lines.map((line) => line.dcLineId);
    if (
      new Set(submittedIds).size !== submittedIds.length ||
      submittedIds.length !== dcLines.length ||
      dcLines.some((line) => !submittedIds.includes(line.id))
    ) {
      throw new AppError(
        "VALIDATION_ERROR",
        "Submit each delivery challan line exactly once.",
        422,
      );
    }

    const [po] = await tx
      .select()
      .from(purchaseOrders)
      .where(
        and(
          eq(purchaseOrders.companyId, principal.companyId),
          eq(purchaseOrders.id, dc.purchaseOrderId),
        ),
      )
      .for("update")
      .limit(1);
    if (!po) throw new NotFoundError("Linked purchase order not found.");

    const poLineIds = dcLines
      .map((l) => l.purchaseOrderLineId)
      .filter((id): id is string => Boolean(id));
    if (poLineIds.length !== dcLines.length) {
      throw new ConflictError("Direct-to-Site DC line is missing purchaseOrderLineId.");
    }

    const lockedPoLines = await tx
      .select()
      .from(purchaseOrderLines)
      .where(
        and(
          eq(purchaseOrderLines.companyId, principal.companyId),
          inArray(purchaseOrderLines.id, poLineIds),
        ),
      )
      .for("update");
    const poLineMap = new Map(lockedPoLines.map((pl) => [pl.id, pl]));

    const siteWarehouseId = await this.repo.resolveProjectSiteWarehouseId(
      principal.companyId,
      dc.projectId,
      tx,
    );
    const siteLocation = await this.repo.ensureProjectSiteLocation(
      principal.companyId,
      siteWarehouseId,
      dc.projectId,
      tx,
    );

    const [projSite] = await tx
      .select({
        title: projects.title,
        siteName: sites.name,
        addressLine1: sites.addressLine1,
        city: sites.city,
        state: sites.state,
      })
      .from(projects)
      .leftJoin(sites, eq(sites.id, projects.siteId))
      .where(eq(projects.id, dc.projectId))
      .limit(1);
    const siteDeliveryAddress =
      [
        projSite?.siteName,
        projSite?.addressLine1,
        projSite?.city,
        projSite?.state,
      ]
        .filter(Boolean)
        .join(", ") || po.deliveryLocation;

    const now = new Date();
    let anyDamage = false;
    let totalAccepted = new Decimal(0);
    const grnLineSpecs: Array<{
      dcLine: (typeof dcLines)[number];
      poLine: (typeof lockedPoLines)[number];
      dispatched: Decimal;
      verified: Decimal;
      damaged: Decimal;
      lineRemarks: string | null;
    }> = [];

    const sortedDcLines = [...dcLines].sort((a, b) =>
      `${a.itemId}:${a.brandOfferingId ?? ""}`.localeCompare(
        `${b.itemId}:${b.brandOfferingId ?? ""}`,
      ),
    );

    for (const dcLine of sortedDcLines) {
      const input = parsed.lines.find((l) => l.dcLineId === dcLine.id)!;
      const verified = new Decimal(input.verifiedReceivedQty);
      const damaged = new Decimal(input.damagedOrShortQty);
      const dispatched = new Decimal(dcLine.dispatchedQty);
      if (!verified.plus(damaged).eq(dispatched)) {
        throw new AppError(
          "VALIDATION_ERROR",
          "Verified received quantity plus damaged/short quantity must equal dispatched quantity.",
          422,
        );
      }
      if (damaged.gt(0)) anyDamage = true;
      totalAccepted = totalAccepted.plus(verified);

      const poLine = poLineMap.get(dcLine.purchaseOrderLineId!);
      if (!poLine) throw new NotFoundError("Linked purchase order line not found.");

      await tx
        .update(deliveryChallanLines)
        .set({
          verifiedReceivedQty: verified.toFixed(4),
          damagedOrShortQty: damaged.toFixed(4),
          lineRemarks: input.lineRemarks ?? null,
        })
        .where(eq(deliveryChallanLines.id, dcLine.id));

      // Release in-transit hold BEFORE posting GRN so waiting MIRs transition cleanly into direct_fulfilled_qty
      await this.releaseDirectInTransitForDcLineInTx(
        tx,
        principal.companyId,
        dc.projectId,
        dcLine,
      );

      grnLineSpecs.push({
        dcLine,
        poLine,
        dispatched,
        verified,
        damaged,
        lineRemarks: input.lineRemarks ?? null,
      });
    }

    const grnNumber = await this.repo.allocateGrnNumber(
      principal.companyId,
      tx,
      now,
    );
    const grnStatus = !anyDamage
      ? "accepted"
      : totalAccepted.gt(0)
        ? "partially_rejected"
        : "inspected";

    const [createdGrn] = await tx
      .insert(goodsReceipts)
      .values({
        companyId: principal.companyId,
        purchaseOrderId: po.id,
        grnNumber,
        vendorChallanNumber: dc.vendorChallanNumber?.trim() || dc.dcNumber,
        vendorChallanDate: getBusinessDayString(dc.dispatchedAt),
        receivedAt: now,
        receivedByUserId: principal.userId,
        status: grnStatus,
        deliveryLocation: siteDeliveryAddress,
        vehicleNumber: dc.vehicleNumber ?? null,
        transporterName: dc.transporterName ?? null,
        notes: parsed.verificationNotes ?? `Site POD verified on ${dc.dcNumber}`,
      })
      .returning();
    if (!createdGrn) throw new ConflictError("Failed to create linked GRN.");

    for (const [idx, spec] of grnLineSpecs.entries()) {
      const [createdGrnLine] = await tx
        .insert(goodsReceiptLines)
        .values({
          companyId: principal.companyId,
          goodsReceiptId: createdGrn.id,
          purchaseOrderLineId: spec.poLine.id,
          lineNumber: idx + 1,
          deliveredQuantity: spec.dispatched.toFixed(4),
          acceptedQuantity: spec.verified.toFixed(4),
          rejectedQuantity: spec.damaged.toFixed(4),
          rejectionReason: spec.damaged.gt(0)
            ? spec.lineRemarks?.trim() ||
              `Damaged/short reported on Site POD (${dc.dcNumber})`
            : null,
          inspectionNotes: spec.lineRemarks,
          inspectedByUserId: principal.userId,
          inspectedAt: now,
        })
        .returning();

      const nextReceived = new Decimal(spec.poLine.receivedQuantity).plus(
        spec.dispatched,
      );
      const nextAccepted = new Decimal(spec.poLine.acceptedQuantity).plus(
        spec.verified,
      );
      const nextRejected = new Decimal(spec.poLine.rejectedQuantity).plus(
        spec.damaged,
      );
      await tx
        .update(purchaseOrderLines)
        .set({
          receivedQuantity: nextReceived.toFixed(4),
          acceptedQuantity: nextAccepted.toFixed(4),
          rejectedQuantity: nextRejected.toFixed(4),
        })
        .where(eq(purchaseOrderLines.id, spec.poLine.id));

      if (spec.verified.gt(0) && createdGrnLine) {
        await this.postGoodsReceiptLineInTx(
          tx,
          principal,
          {
            goodsReceiptLineId: createdGrnLine.id,
            warehouseId: siteWarehouseId,
            notes: `Site POD ${dc.dcNumber} -> ${grnNumber}`,
          },
          requestId,
        );
      }
    }

    const updatedPoLines = await tx
      .select()
      .from(purchaseOrderLines)
      .where(
        and(
          eq(purchaseOrderLines.companyId, principal.companyId),
          eq(purchaseOrderLines.purchaseOrderId, po.id),
        ),
      );
    const allFullyAccepted = updatedPoLines.every((pl) =>
      new Decimal(pl.acceptedQuantity).gte(new Decimal(pl.quantity)),
    );
    const nextPoStatus = allFullyAccepted ? "delivered" : "partially_delivered";
    if (po.status !== nextPoStatus) {
      await tx
        .update(purchaseOrders)
        .set({
          status: nextPoStatus,
          rowVersion: po.rowVersion + 1,
          updatedAt: now,
        })
        .where(eq(purchaseOrders.id, po.id));
    }

    let podStorageName = uploadedPhoto.storageName;
    let podPhotoFileId: string | null = null;
    podStorageName = await relocateUploadedFileIfPresent(uploadedPhoto.storageName, {
      entityName: projSite?.title || "Store_Challans",
      subfolder: "store_challans",
    });
    if (
      projSite &&
      uploadedPhoto.originalName &&
      uploadedPhoto.mimeType &&
      uploadedPhoto.sizeBytes
    ) {
      const [pf] = await tx
        .insert(projectPrivateFiles)
        .values({
          companyId: principal.companyId,
          projectId: dc.projectId,
          category: "pod_photo",
          originalName: uploadedPhoto.originalName,
          storageName: podStorageName,
          mimeType: uploadedPhoto.mimeType,
          sizeBytes: uploadedPhoto.sizeBytes,
          checksumSha256: uploadedPhoto.checksumSha256,
          uploadedByUserId: principal.userId,
        })
        .returning({ id: projectPrivateFiles.id });
      podPhotoFileId = pf?.id ?? null;
    }

    const nextDcStatus = anyDamage ? "discrepancy_pending" : "verified";
    const ownerUserId = anyDamage ? dc.dispatchedByUserId || principal.userId : null;
    await tx
      .update(deliveryChallans)
      .set({
        status: nextDcStatus,
        goodsReceiptId: createdGrn.id,
        siteLocationId: siteLocation.id,
        ...(ownerUserId ? { ownerUserId } : {}),
        verifiedByUserId: principal.userId,
        verifiedAt: now,
        podPhotoStorageName: podStorageName,
        podPhotoFileId,
        podPhotoChecksumSha256: uploadedPhoto.checksumSha256,
        verificationNotes: parsed.verificationNotes ?? null,
        rowVersion: dc.rowVersion + 1,
        updatedAt: now,
      })
      .where(eq(deliveryChallans.id, dc.id));

    if (anyDamage && ownerUserId) {
      const discrepantItemsJsonb = grnLineSpecs
        .filter((s) => s.damaged.gt(0))
        .map((s) => ({
          dcLineId: s.dcLine.id,
          itemId: s.dcLine.itemId,
          brandOfferingId: s.dcLine.brandOfferingId ?? null,
          damagedOrShortQty: s.damaged.toFixed(4),
        }));

      await tx
        .insert(discrepancyReports)
        .values({
          companyId: principal.companyId,
          dcId: dc.id,
          projectId: dc.projectId,
          warehouseId: null,
          ownerUserId,
          status: "open",
          discrepantItemsJsonb,
        })
        .onConflictDoNothing({ target: [discrepancyReports.dcId] });

      const managerRoles = await tx
        .selectDistinct({ id: users.id })
        .from(users)
        .innerJoin(userRoleAssignments, eq(userRoleAssignments.userId, users.id))
        .innerJoin(roles, eq(roles.id, userRoleAssignments.roleId))
        .where(
          and(
            eq(users.companyId, principal.companyId),
            eq(users.status, "active"),
            inArray(roles.code, ["storekeeper", "purchase_manager", "project_manager"]),
          ),
        );
      if (managerRoles.length > 0) {
        await createNotificationRepository(tx).createMany(
          managerRoles.map((m) => ({
            companyId: principal.companyId,
            recipientUserId: m.id,
            type: "inventory.dc_discrepancy",
            severity: "warning",
            title: "Direct delivery discrepancy reported",
            message: `${dc.dcNumber} reported damaged/short qty on Site POD verification (recorded as rejected on GRN ${grnNumber} for vendor claim / RTV).`,
            link: `/procurement/purchase-orders/${po.id}`,
            targetType: "delivery_challan",
            targetId: dc.id,
            dedupKey: `dc-discrepancy:${dc.id}:${m.id}`,
          })),
        );
      }
    }

    await createAuthRepository(tx).appendAuditEvent({
      companyId: principal.companyId,
      actorUserId: principal.userId,
      action: "procurement.goods_receipt_created",
      targetType: "goods_receipt",
      targetId: createdGrn.id,
      requestId,
      metadata: {
        poId: po.id,
        poNumber: po.poNumber,
        grnNumber,
        viaDeliveryChallanId: dc.id,
        viaDcNumber: dc.dcNumber,
        nextPoStatus,
      },
    });
    await createAuthRepository(tx).appendAuditEvent({
      companyId: principal.companyId,
      actorUserId: principal.userId,
      action: "inventory.dc_pod_verified",
      targetType: "delivery_challan",
      targetId: dc.id,
      requestId,
      metadata: {
        dcNumber: dc.dcNumber,
        sourceType: "po_direct",
        goodsReceiptId: createdGrn.id,
        grnNumber,
        status: nextDcStatus,
        anyDamage,
        administratorOverride: isOverride,
      },
    });

    await onPodVerifiedInTx(tx, {
      companyId: principal.companyId,
      projectId: dc.projectId,
      actorUserId: principal.userId,
      requestId,
    });

    return { dcId: dc.id };
  }

  async resolveDeliveryDiscrepancy(
    principal: AuthenticatedPrincipal,
    dcOrReportId: string,
    payload: unknown,
    requestId = "inventory",
  ) {
    this.assertPermission(principal, "inventory.discrepancy.resolve");
    const parsed = resolveDeliveryDiscrepancySchema.parse(payload);

    const txResult = await this.repo.withTransaction(async (tx) => {
      const [directDc] = await tx
        .select()
        .from(deliveryChallans)
        .where(
          and(
            eq(deliveryChallans.companyId, principal.companyId),
            eq(deliveryChallans.id, dcOrReportId),
          ),
        )
        .for("update")
        .limit(1);

      let dc = directDc ?? null;
      let existingReport:
        | (typeof discrepancyReports.$inferSelect)
        | null = null;

      if (dc) {
        const [repByDc] = await tx
          .select()
          .from(discrepancyReports)
          .where(
            and(
              eq(discrepancyReports.companyId, principal.companyId),
              eq(discrepancyReports.dcId, dc.id),
            ),
          )
          .for("update")
          .limit(1);
        existingReport = repByDc ?? null;
      } else {
        const [rep] = await tx
          .select()
          .from(discrepancyReports)
          .where(
            and(
              eq(discrepancyReports.companyId, principal.companyId),
              eq(discrepancyReports.id, dcOrReportId),
            ),
          )
          .for("update")
          .limit(1);
        if (rep) {
          existingReport = rep;
          const [repDc] = await tx
            .select()
            .from(deliveryChallans)
            .where(
              and(
                eq(deliveryChallans.companyId, principal.companyId),
                eq(deliveryChallans.id, rep.dcId),
              ),
            )
            .for("update")
            .limit(1);
          dc = repDc ?? null;
        }
      }

      if (!dc) {
        throw new NotFoundError("Delivery challan discrepancy not found.");
      }

      await this.assertStoreProjectAccess(tx, principal, dc.projectId);
      await this.assertProjectWritableInTx(
        tx,
        principal.companyId,
        dc.projectId,
        "dc_discrepancy_resolve",
      );

      if (dc.status !== "discrepancy_pending") {
        throw new ConflictError(
          `Delivery challan status is "${dc.status}" and cannot be resolved.`,
        );
      }
      if (parsed.rowVersion !== undefined && dc.rowVersion !== parsed.rowVersion) {
        throw new ConflictError(
          "The delivery challan changed concurrently. Reload and retry.",
        );
      }

      const isDirectDc = dc.sourceType === "po_direct";
      if (
        isDirectDc &&
        (parsed.resolutionType === "picking_error" ||
          parsed.resolutionType === "return_damaged_to_store")
      ) {
        throw new AppError(
          "VALIDATION_ERROR",
          "Store picking-error restock and damaged-return to store apply only to Store DCs. For Direct-to-Site vendor deliveries, use vendor_claim_rtv, write_off, or replacement_dc.",
          422,
        );
      }

      const origMir = dc.mirId
        ? (
            await tx
              .select()
              .from(materialIssueRequests)
              .where(
                and(
                  eq(materialIssueRequests.companyId, principal.companyId),
                  eq(materialIssueRequests.id, dc.mirId),
                ),
              )
              .for("update")
              .limit(1)
          )[0] ?? null
        : null;

      let poReqCategory: "boq_scope" | "site_consumable" | null = null;
      if (!origMir && dc.purchaseOrderId) {
        const [poRow] = await tx
          .select({ reqCat: procurementRequisitions.requestCategory })
          .from(purchaseOrders)
          .leftJoin(
            procurementRequisitions,
            eq(procurementRequisitions.id, purchaseOrders.requisitionId),
          )
          .where(eq(purchaseOrders.id, dc.purchaseOrderId))
          .limit(1);
        if (poRow?.reqCat === "site_consumable") poReqCategory = "site_consumable";
      }

      const isBoqScope =
        (origMir?.requestCategory ?? poReqCategory ?? "boq_scope") === "boq_scope";
      if (isBoqScope) {
        await acquireProjectBoqLock(tx, principal.companyId, dc.projectId);
      }

      const dcLines = await tx
        .select()
        .from(deliveryChallanLines)
        .where(eq(deliveryChallanLines.dcId, dc.id))
        .for("update")
        .orderBy(deliveryChallanLines.lineNumber);

      const storeWarehouseId =
        dc.warehouseId ??
        (parsed.resolutionType === "replacement_dc"
          ? await this.repo.resolveProjectSiteWarehouseId(
              principal.companyId,
              dc.projectId,
              tx,
            )
          : null);

      const locations = storeWarehouseId
        ? await this.repo.ensureWarehouseSystemLocations(
            principal.companyId,
            storeWarehouseId,
            tx,
          )
        : null;

      const damagedLines = dcLines
        .filter((l) => new Decimal(l.damagedOrShortQty).gt(0))
        .sort((a, b) =>
          `${storeWarehouseId ?? ""}:${a.itemId}:${a.brandOfferingId ?? ""}`.localeCompare(
            `${storeWarehouseId ?? ""}:${b.itemId}:${b.brandOfferingId ?? ""}`,
          ),
        );

      if (!isDirectDc && dc.warehouseId && locations) {
        const quarantineLocation = await this.repo.ensureQuarantineLocation(
          principal.companyId,
          dc.warehouseId,
          tx,
        );
        const damagedLocation =
          parsed.resolutionType === "return_damaged_to_store"
            ? await this.repo.ensureDamagedLocation(
                principal.companyId,
                dc.warehouseId,
                tx,
              )
            : null;

        const sourceType: StockLedgerSourceType =
          parsed.resolutionType === "picking_error"
            ? "dc_picking_error_restock"
            : parsed.resolutionType === "return_damaged_to_store"
              ? "dc_damaged_return"
              : "dc_discrepancy_writeoff";

        for (const dcLine of damagedLines) {
          const damagedQty = new Decimal(dcLine.damagedOrShortQty);
          const quarantineBal = await this.repo.getStockBalanceForUpdate(
            dc.warehouseId,
            dcLine.itemId,
            tx,
            {
              locationId: quarantineLocation.id,
              brandOfferingId: dcLine.brandOfferingId,
            },
          );
          const useQuarantine =
            quarantineBal && new Decimal(quarantineBal.quantityOnHand).gte(damagedQty);
          const sourceLocationId = useQuarantine
            ? quarantineLocation.id
            : locations.inTransitLocation.id;
          const sourceBalance = useQuarantine
            ? quarantineBal
            : await this.repo.getStockBalanceForUpdate(
                dc.warehouseId,
                dcLine.itemId,
                tx,
                {
                  locationId: locations.inTransitLocation.id,
                  brandOfferingId: dcLine.brandOfferingId,
                },
              );
          if (!sourceBalance || new Decimal(sourceBalance.quantityOnHand).lt(damagedQty)) {
            throw new ConflictError(
              "Discrepancy quantity is no longer available in DISCREPANCY_QUARANTINE or IN_TRANSIT.",
            );
          }

          const sourceBefore = new Decimal(sourceBalance.quantityOnHand);
          const sourceAfter = sourceBefore.minus(damagedQty);
          await this.repo.updateStockBalanceQuantities(
            sourceBalance.id,
            sourceAfter.toFixed(4),
            sourceBalance.quantityReserved,
            tx,
          );
          const outEntry = await this.repo.allocateDocumentNumber(
            principal.companyId,
            "STOCK_LEDGER_ENTRY",
            "SLE",
            tx,
          );
          await this.repo.createStockLedgerEntry(
            {
              companyId: principal.companyId,
              entryNumber: outEntry,
              postingDate: new Date(),
              sourceType,
              sourceId: dcLine.id,
              sourceReference: `${dc.dcNumber} (${parsed.resolutionType})`,
              warehouseId: dc.warehouseId,
              locationId: sourceLocationId,
              itemId: dcLine.itemId,
              brandOfferingId: dcLine.brandOfferingId,
              direction: "out",
              quantity: damagedQty.toFixed(4),
              balanceBefore: sourceBefore.toFixed(4),
              balanceAfter: sourceAfter.toFixed(4),
              notes: parsed.resolutionNotes,
              postedByUserId: principal.userId,
            },
            tx,
          );

          const targetLocationId =
            parsed.resolutionType === "picking_error"
              ? locations.mainLocation.id
              : parsed.resolutionType === "return_damaged_to_store"
                ? damagedLocation!.id
                : null;

          if (targetLocationId) {
            await this.repo.ensureStockBalance(
              principal.companyId,
              dc.warehouseId,
              dcLine.itemId,
              tx,
              {
                locationId: targetLocationId,
                brandOfferingId: dcLine.brandOfferingId,
              },
            );
            const targetBal = await this.repo.getStockBalanceForUpdate(
              dc.warehouseId,
              dcLine.itemId,
              tx,
              {
                locationId: targetLocationId,
                brandOfferingId: dcLine.brandOfferingId,
              },
            );
            const targetBefore = new Decimal(targetBal!.quantityOnHand);
            const targetAfter = targetBefore.plus(damagedQty);
            await this.repo.updateStockBalanceQuantities(
              targetBal!.id,
              targetAfter.toFixed(4),
              targetBal!.quantityReserved,
              tx,
            );
            const inEntry = await this.repo.allocateDocumentNumber(
              principal.companyId,
              "STOCK_LEDGER_ENTRY",
              "SLE",
              tx,
            );
            await this.repo.createStockLedgerEntry(
              {
                companyId: principal.companyId,
                entryNumber: inEntry,
                postingDate: new Date(),
                sourceType,
                sourceId: dcLine.id,
                sourceReference: `${dc.dcNumber} (${parsed.resolutionType})`,
                warehouseId: dc.warehouseId,
                locationId: targetLocationId,
                itemId: dcLine.itemId,
                brandOfferingId: dcLine.brandOfferingId,
                direction: "in",
                quantity: damagedQty.toFixed(4),
                balanceBefore: targetBefore.toFixed(4),
                balanceAfter: targetAfter.toFixed(4),
                notes: parsed.resolutionNotes,
                postedByUserId: principal.userId,
              },
              tx,
            );
          }
        }
      }

      const now = new Date();

      // Mark original DC + report resolved FIRST so BOQ pending balance is freed before replacement MIR creation
      const [updatedDc] = await tx
        .update(deliveryChallans)
        .set({
          status: "resolved",
          resolutionType: parsed.resolutionType,
          replacementDcId: null,
          discrepancyResolutionNotes: parsed.resolutionNotes,
          resolvedByUserId: principal.userId,
          resolvedAt: now,
          rowVersion: dc.rowVersion + 1,
          updatedAt: now,
        })
        .where(eq(deliveryChallans.id, dc.id))
        .returning();

      let updatedReport:
        | (typeof discrepancyReports.$inferSelect)
        | null = null;
      if (existingReport && existingReport.status === "open") {
        const [repRow] = await tx
          .update(discrepancyReports)
          .set({
            status: "resolved",
            resolutionType: parsed.resolutionType,
            replacementDcId: null,
            resolutionNotes: parsed.resolutionNotes,
            resolvedByUserId: principal.userId,
            resolvedAt: now,
            updatedAt: now,
          })
          .where(eq(discrepancyReports.id, existingReport.id))
          .returning();
        updatedReport = repRow ?? null;
      }

      let replacementMir:
        | (typeof materialIssueRequests.$inferSelect)
        | null = null;
      let replacementDc:
        | (typeof deliveryChallans.$inferSelect)
        | null = null;

      if (
        parsed.resolutionType === "replacement_dc" &&
        damagedLines.length > 0 &&
        storeWarehouseId &&
        locations
      ) {
        const origMirLineIds = Array.from(
          new Set(
            damagedLines
              .map((l) => l.mirLineId)
              .filter((id): id is string => Boolean(id)),
          ),
        );
        const origMirLines =
          origMirLineIds.length > 0
            ? await tx
                .select()
                .from(materialIssueRequestLines)
                .where(inArray(materialIssueRequestLines.id, origMirLineIds))
            : [];
        const origMirLineMap = new Map(origMirLines.map((l) => [l.id, l]));

        const origPoLineIds = Array.from(
          new Set(
            damagedLines
              .map((l) => l.purchaseOrderLineId)
              .filter((id): id is string => Boolean(id)),
          ),
        );
        const origPoLines =
          origPoLineIds.length > 0
            ? await tx
                .select({
                  id: purchaseOrderLines.id,
                  quotationLineId: purchaseOrderLines.quotationLineId,
                  unitId: purchaseOrderLines.unitId,
                })
                .from(purchaseOrderLines)
                .where(inArray(purchaseOrderLines.id, origPoLineIds))
            : [];
        const origPoLineMap = new Map(origPoLines.map((l) => [l.id, l]));

        if (isBoqScope) {
          const boqBalances = await getProjectBoqBalances(
            tx,
            principal.companyId,
            dc.projectId,
          );
          const boqMap = new Map(
            boqBalances.map((b) => [boqScopeKey(b.itemId, b.brandOfferingId), b]),
          );
          const requestedByScope = new Map<string, Decimal>();
          for (const dLine of damagedLines) {
            const key = boqScopeKey(dLine.itemId, dLine.brandOfferingId);
            requestedByScope.set(
              key,
              (requestedByScope.get(key) ?? new Decimal(0)).plus(
                dLine.damagedOrShortQty,
              ),
            );
          }
          for (const [key, reqQty] of requestedByScope.entries()) {
            const bal = boqMap.get(key);
            if (!bal || new Decimal(bal.requestable).lt(reqQty)) {
              throw new AppError(
                "BOQ_QUANTITY_EXCEEDED",
                `Replacement quantity exceeds BOQ requestable balance for ${bal?.itemName ?? key}.`,
                409,
              );
            }
          }
        }

        const mirNumber = await this.repo.allocateDocumentNumber(
          principal.companyId,
          "MATERIAL_ISSUE_REQUEST",
          "MIR",
          tx,
        );
          const storeLocations = await this.repo.ensureWarehouseSystemLocations(
            principal.companyId,
            storeWarehouseId,
            tx,
          );
          const storeSiteLocation =
            dc.siteLocationId ??
            (
              await this.repo.ensureProjectSiteLocation(
                principal.companyId,
                storeWarehouseId,
                dc.projectId,
                tx,
              )
            ).id;

          const [createdRepMir] = await tx
          .insert(materialIssueRequests)
          .values({
            companyId: principal.companyId,
            mirNumber,
            projectId: dc.projectId,
            requestCategory: origMir?.requestCategory ?? poReqCategory ?? "boq_scope",
            isWarrantyCost: Boolean(dc.isWarrantyCost),
            quotationRevisionId: origMir?.quotationRevisionId ?? null,
            warehouseId: storeWarehouseId,
            reason:
              origMir?.reason ??
              `Replacement for discrepant DC ${dc.dcNumber}`,
            nonConsumableExceptionBy: origMir?.nonConsumableExceptionBy ?? null,
            nonConsumableExceptionReason:
              origMir?.nonConsumableExceptionReason ?? null,
            approvedByUserId: principal.userId,
            approvedAt: now,
            requestedByUserId: principal.userId,
            status: "open",
            notes: `Replacement for discrepant DC ${dc.dcNumber}: ${parsed.resolutionNotes}`,
          })
          .returning();
        replacementMir = createdRepMir!;

        const itemRows = await tx
          .select({ id: items.id, unitId: items.unitId })
          .from(items)
          .where(
            inArray(
              items.id,
              Array.from(new Set(damagedLines.map((l) => l.itemId))),
            ),
          );
        const itemUnitMap = new Map(itemRows.map((i) => [i.id, i.unitId]));

        for (const dLine of damagedLines) {
          await this.repo.ensureStockBalance(
            principal.companyId,
            storeWarehouseId,
            dLine.itemId,
            tx,
            {
              locationId: storeLocations.mainLocation.id,
              brandOfferingId: dLine.brandOfferingId,
            },
          );
        }

        const freeRemainingMap = new Map<string, Decimal>();
        const plannedLines: Array<{
          dcLine: (typeof damagedLines)[number];
          origMirLine: (typeof origMirLines)[number] | undefined;
          origPoLine: (typeof origPoLines)[number] | undefined;
          unitId: string;
          requested: Decimal;
          toReserve: Decimal;
          mainBalanceId: string;
          mainOnHand: Decimal;
          mainReserved: Decimal;
        }> = [];

        for (const dLine of damagedLines) {
          const origMirLine = dLine.mirLineId
            ? origMirLineMap.get(dLine.mirLineId)
            : undefined;
          const origPoLine = dLine.purchaseOrderLineId
            ? origPoLineMap.get(dLine.purchaseOrderLineId)
            : undefined;
          const resolvedUnitId =
            origMirLine?.unitId ??
            origPoLine?.unitId ??
            itemUnitMap.get(dLine.itemId);
          if (!resolvedUnitId) {
            throw new ConflictError("Missing unit for replacement MIR line.");
          }
          const mainBal = await this.repo.getStockBalanceForUpdate(
            storeWarehouseId,
            dLine.itemId,
            tx,
            {
              locationId: storeLocations.mainLocation.id,
              brandOfferingId: dLine.brandOfferingId,
            },
          );
          const scopeKey = boqScopeKey(dLine.itemId, dLine.brandOfferingId);
          const mainOnHand = new Decimal(mainBal?.quantityOnHand ?? "0");
          const mainReserved = new Decimal(mainBal?.quantityReserved ?? "0");
          if (!freeRemainingMap.has(scopeKey)) {
            freeRemainingMap.set(
              scopeKey,
              Decimal.max(new Decimal(0), mainOnHand.minus(mainReserved)),
            );
          }
          const free = freeRemainingMap.get(scopeKey)!;
          const requested = new Decimal(dLine.damagedOrShortQty);
          const toReserve = Decimal.min(requested, free);
          freeRemainingMap.set(scopeKey, free.minus(toReserve));

          plannedLines.push({
            dcLine: dLine,
            origMirLine,
            origPoLine,
            unitId: resolvedUnitId,
            requested,
            toReserve,
            mainBalanceId: mainBal!.id,
            mainOnHand,
            mainReserved,
          });
        }

        const allCovered = plannedLines.every((p) =>
          p.toReserve.gte(p.requested),
        );
        const anyReserved = plannedLines.some((p) => p.toReserve.gt(0));
        const canImmediateDispatch = parsed.dispatchImmediately && allCovered;

        const createdRepMirLines: Array<{
          mirLineId: string;
          plan: (typeof plannedLines)[number];
        }> = [];

        for (const [idx, plan] of plannedLines.entries()) {
          let reservationId: string | null = null;
          if (!canImmediateDispatch && plan.toReserve.gt(0)) {
            const reservationNumber = await this.repo.allocateDocumentNumber(
              principal.companyId,
              "STOCK_RESERVATION",
              "RES",
              tx,
            );
            const [resRow] = await tx
              .insert(stockReservations)
              .values({
                companyId: principal.companyId,
                reservationNumber,
                projectId: dc.projectId,
                warehouseId: storeWarehouseId,
                itemId: plan.dcLine.itemId,
                brandOfferingId: plan.dcLine.brandOfferingId,
                quantityReserved: plan.toReserve.toFixed(4),
                reservedByUserId: principal.userId,
                notes: `Replacement reservation for ${dc.dcNumber}`,
              })
              .returning();
            reservationId = resRow?.id ?? null;

            const freshMain = await this.repo.getStockBalanceForUpdate(
              storeWarehouseId,
              plan.dcLine.itemId,
              tx,
              {
                locationId: storeLocations.mainLocation.id,
                brandOfferingId: plan.dcLine.brandOfferingId,
              },
            );
            await this.repo.updateStockBalanceQuantities(
              freshMain!.id,
              freshMain!.quantityOnHand,
              new Decimal(freshMain!.quantityReserved)
                .plus(plan.toReserve)
                .toFixed(4),
              tx,
            );
          }

          const [repMirLine] = await tx
            .insert(materialIssueRequestLines)
            .values({
              companyId: principal.companyId,
              mirId: replacementMir.id,
              lineNumber: idx + 1,
              requestCategory:
                origMir?.requestCategory ?? poReqCategory ?? "boq_scope",
              quotationLineId:
                plan.origMirLine?.quotationLineId ??
                plan.origPoLine?.quotationLineId ??
                null,
              systemPackCode: plan.origMirLine?.systemPackCode ?? null,
              itemId: plan.dcLine.itemId,
              brandOfferingId: plan.dcLine.brandOfferingId,
              unitId: plan.unitId,
              requestedQty: plan.requested.toFixed(4),
              reservedQty: canImmediateDispatch
                ? plan.requested.toFixed(4)
                : plan.toReserve.toFixed(4),
              dispatchedQty: canImmediateDispatch
                ? plan.requested.toFixed(4)
                : "0.0000",
              reservationId,
            })
            .returning();
          createdRepMirLines.push({ mirLineId: repMirLine!.id, plan });
        }

        if (canImmediateDispatch) {
          const repDcNumber = await this.repo.allocateDocumentNumber(
            principal.companyId,
            "DELIVERY_CHALLAN",
            "DC",
            tx,
          );
          const [createdRepDc] = await tx
            .insert(deliveryChallans)
            .values({
              companyId: principal.companyId,
              dcNumber: repDcNumber,
              sourceType: "discrepancy_replacement",
              mirId: replacementMir.id,
              projectId: dc.projectId,
              warehouseId: storeWarehouseId,
              siteLocationId: storeSiteLocation,
              isWarrantyCost: Boolean(dc.isWarrantyCost),
              status: "dispatched",
              dispatchedByUserId: principal.userId,
              dispatchedAt: now,
              verificationNotes: `Replacement DC for ${dc.dcNumber}`,
            })
            .returning();
          replacementDc = createdRepDc!;

          for (const [idx, item] of createdRepMirLines.entries()) {
            const freshMain = await this.repo.getStockBalanceForUpdate(
              storeWarehouseId,
              item.plan.dcLine.itemId,
              tx,
              {
                locationId: storeLocations.mainLocation.id,
                brandOfferingId: item.plan.dcLine.brandOfferingId,
              },
            );
            const mainBefore = new Decimal(freshMain!.quantityOnHand);
            const mainAfter = mainBefore.minus(item.plan.requested);
            await this.repo.updateStockBalanceQuantities(
              freshMain!.id,
              mainAfter.toFixed(4),
              freshMain!.quantityReserved,
              tx,
            );
            const mainOutSle = await this.repo.allocateDocumentNumber(
              principal.companyId,
              "STOCK_LEDGER_ENTRY",
              "SLE",
              tx,
            );
            await this.repo.createStockLedgerEntry(
              {
                companyId: principal.companyId,
                entryNumber: mainOutSle,
                postingDate: now,
                sourceType: "dc_dispatch_out",
                sourceId: replacementDc.id,
                sourceReference: repDcNumber,
                warehouseId: storeWarehouseId,
                locationId: storeLocations.mainLocation.id,
                itemId: item.plan.dcLine.itemId,
                brandOfferingId: item.plan.dcLine.brandOfferingId,
                direction: "out",
                quantity: item.plan.requested.toFixed(4),
                balanceBefore: mainBefore.toFixed(4),
                balanceAfter: mainAfter.toFixed(4),
                postedByUserId: principal.userId,
              },
              tx,
            );

            await this.repo.ensureStockBalance(
              principal.companyId,
              storeWarehouseId,
              item.plan.dcLine.itemId,
              tx,
              {
                locationId: storeLocations.inTransitLocation.id,
                brandOfferingId: item.plan.dcLine.brandOfferingId,
              },
            );
            const transitBal = await this.repo.getStockBalanceForUpdate(
              storeWarehouseId,
              item.plan.dcLine.itemId,
              tx,
              {
                locationId: storeLocations.inTransitLocation.id,
                brandOfferingId: item.plan.dcLine.brandOfferingId,
              },
            );
            const transitBefore = new Decimal(transitBal!.quantityOnHand);
            const transitAfter = transitBefore.plus(item.plan.requested);
            await this.repo.updateStockBalanceQuantities(
              transitBal!.id,
              transitAfter.toFixed(4),
              transitBal!.quantityReserved,
              tx,
            );
            const transitInSle = await this.repo.allocateDocumentNumber(
              principal.companyId,
              "STOCK_LEDGER_ENTRY",
              "SLE",
              tx,
            );
            await this.repo.createStockLedgerEntry(
              {
                companyId: principal.companyId,
                entryNumber: transitInSle,
                postingDate: now,
                sourceType: "dc_dispatch_in",
                sourceId: replacementDc.id,
                sourceReference: repDcNumber,
                warehouseId: storeWarehouseId,
                locationId: storeLocations.inTransitLocation.id,
                itemId: item.plan.dcLine.itemId,
                brandOfferingId: item.plan.dcLine.brandOfferingId,
                direction: "in",
                quantity: item.plan.requested.toFixed(4),
                balanceBefore: transitBefore.toFixed(4),
                balanceAfter: transitAfter.toFixed(4),
                postedByUserId: principal.userId,
              },
              tx,
            );

            await tx.insert(deliveryChallanLines).values({
              companyId: principal.companyId,
              dcId: replacementDc.id,
              mirLineId: item.mirLineId,
              lineNumber: idx + 1,
              systemPackCode: item.plan.origMirLine?.systemPackCode ?? null,
              itemId: item.plan.dcLine.itemId,
              brandOfferingId: item.plan.dcLine.brandOfferingId,
              dispatchedQty: item.plan.requested.toFixed(4),
            });
          }

          const [dispatchedMir] = await tx
            .update(materialIssueRequests)
            .set({ status: "dispatched", updatedAt: now })
            .where(eq(materialIssueRequests.id, replacementMir.id))
            .returning();
          replacementMir = dispatchedMir ?? replacementMir;

          await tx
            .update(deliveryChallans)
            .set({ replacementDcId: replacementDc.id, updatedAt: now })
            .where(eq(deliveryChallans.id, dc.id));
          if (updatedReport) {
            const [linkedRep] = await tx
              .update(discrepancyReports)
              .set({ replacementDcId: replacementDc.id, updatedAt: now })
              .where(eq(discrepancyReports.id, updatedReport.id))
              .returning();
            updatedReport = linkedRep ?? updatedReport;
          }
        } else {
          const repMirStatus = anyReserved
            ? "ready_for_dispatch"
            : "awaiting_stock";
          const [updatedRepMir] = await tx
            .update(materialIssueRequests)
            .set({ status: repMirStatus, updatedAt: now })
            .where(eq(materialIssueRequests.id, replacementMir.id))
            .returning();
          replacementMir = updatedRepMir ?? replacementMir;

          if (repMirStatus === "ready_for_dispatch") {
            const storekeepers = await tx
              .selectDistinct({ id: users.id })
              .from(users)
              .innerJoin(
                userRoleAssignments,
                eq(userRoleAssignments.userId, users.id),
              )
              .innerJoin(roles, eq(roles.id, userRoleAssignments.roleId))
              .where(
                and(
                  eq(users.companyId, principal.companyId),
                  eq(users.status, "active"),
                  inArray(roles.code, ["storekeeper"]),
                ),
              );
            if (storekeepers.length > 0) {
              await createNotificationRepository(tx).createMany(
                storekeepers.map((sk) => ({
                  companyId: principal.companyId,
                  recipientUserId: sk.id,
                  type: "inventory.mir_created",
                  severity: "info",
                  title: "Replacement MIR Ready for Dispatch",
                  message: `${replacementMir!.mirNumber} (replacement for ${dc.dcNumber}) has stock reserved and is ready for dispatch.`,
                  link: "/inventory",
                  targetType: "material_issue_request",
                  targetId: replacementMir!.id,
                  dedupKey: `mir-replacement-ready:${replacementMir!.id}:${sk.id}`,
                })),
              );
            }
          } else {
            const buyers = await tx
              .selectDistinct({ id: users.id })
              .from(users)
              .innerJoin(
                userRoleAssignments,
                eq(userRoleAssignments.userId, users.id),
              )
              .innerJoin(roles, eq(roles.id, userRoleAssignments.roleId))
              .where(
                and(
                  eq(users.companyId, principal.companyId),
                  eq(users.status, "active"),
                  inArray(roles.code, ["purchase_executive", "purchase_manager"]),
                ),
              );
            if (buyers.length > 0) {
              await createNotificationRepository(tx).createMany(
                buyers.map((buyer) => ({
                  companyId: principal.companyId,
                  recipientUserId: buyer.id,
                  type: "inventory.mir_awaiting_stock",
                  severity: "warning",
                  title: "Replacement MIR Awaiting Stock",
                  message: `${replacementMir!.mirNumber} (replacement for ${dc.dcNumber}) has insufficient MAIN stock and requires procurement.`,
                  link:
                    replacementMir!.requestCategory === "site_consumable"
                      ? "/procurement/requisitions?tab=consumable-shortages"
                      : "/procurement/fulfillment",
                  targetType: "material_issue_request",
                  targetId: replacementMir!.id,
                  dedupKey: `mir-replacement-awaiting:${replacementMir!.id}:${buyer.id}`,
                })),
              );
            }
          }
        }
      }

      if (storeWarehouseId) {
        await this.evaluateLowStockThresholds(
          tx,
          principal.companyId,
          storeWarehouseId,
          damagedLines.map((l) => ({
            itemId: l.itemId,
            brandOfferingId: l.brandOfferingId,
          })),
        );
      }

      await createAuthRepository(tx).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: "inventory.discrepancy.resolved",
        targetType: "delivery_challan",
        targetId: dc.id,
        requestId,
        metadata: {
          dcId: dc.id,
          dcNumber: dc.dcNumber,
          discrepancyReportId: updatedReport?.id ?? null,
          resolutionType: parsed.resolutionType,
          replacementMirId: replacementMir?.id ?? null,
          replacementDcId: replacementDc?.id ?? null,
          dispatchImmediately: parsed.dispatchImmediately,
          resolutionNotes: parsed.resolutionNotes,
        },
      });

      return {
        dc: { ...updatedDc!, replacementDcId: replacementDc?.id ?? null },
        discrepancy: updatedReport,
        replacementMir,
        replacementDc,
      };
    });

    const [enriched] = await this.listDeliveryChallans(principal, {
      id: txResult.dc.id,
    });
    return {
      challan: enriched ?? this.sanitizeDeliveryChallan(txResult.dc, []),
      discrepancy: txResult.discrepancy,
      replacementMir: txResult.replacementMir,
      replacementDc: txResult.replacementDc,
    };
  }

  async listDiscrepancies(
    principal: AuthenticatedPrincipal,
    filters?: { projectId?: string; status?: string },
  ) {
    this.assertPermission(principal, "inventory.stock.read");
    const hasCompanyStore = hasCompanyStoreVisibility(principal);
    const projectScope = storeProjectScopeCondition(
      principal.companyId,
      principal.userId,
      hasCompanyStore,
      discrepancyReports.projectId,
    );

    const rows = await this.repo
      .getDb()
      .select({
        id: discrepancyReports.id,
        dcId: discrepancyReports.dcId,
        dcNumber: deliveryChallans.dcNumber,
        projectId: discrepancyReports.projectId,
        projectNumber: projects.projectNumber,
        projectTitle: projects.title,
        warehouseId: discrepancyReports.warehouseId,
        warehouseName: warehouses.name,
        ownerUserId: discrepancyReports.ownerUserId,
        ownerName: users.name,
        status: discrepancyReports.status,
        resolutionType: discrepancyReports.resolutionType,
        replacementDcId: discrepancyReports.replacementDcId,
        discrepantItemsJsonb: discrepancyReports.discrepantItemsJsonb,
        resolutionNotes: discrepancyReports.resolutionNotes,
        resolvedByUserId: discrepancyReports.resolvedByUserId,
        resolvedAt: discrepancyReports.resolvedAt,
        createdAt: discrepancyReports.createdAt,
      })
      .from(discrepancyReports)
      .innerJoin(deliveryChallans, eq(deliveryChallans.id, discrepancyReports.dcId))
      .innerJoin(projects, eq(projects.id, discrepancyReports.projectId))
      .leftJoin(warehouses, eq(warehouses.id, discrepancyReports.warehouseId))
      .innerJoin(users, eq(users.id, discrepancyReports.ownerUserId))
      .where(
        and(
          eq(discrepancyReports.companyId, principal.companyId),
          or(projectScope, eq(warehouses.inChargeUserId, principal.userId)),
          ...(filters?.projectId ? [eq(discrepancyReports.projectId, filters.projectId)] : []),
          ...(filters?.status ? [eq(discrepancyReports.status, filters.status)] : []),
        ),
      )
      .orderBy(desc(discrepancyReports.createdAt));

    return rows;
  }

  async listSiteReturns(
    principal: AuthenticatedPrincipal,
    params?: { projectId?: string; status?: string },
  ) {
    this.assertPermission(principal, "inventory.stock.read");
    const conditions = [
      eq(siteReturns.companyId, principal.companyId),
      storeProjectScopeCondition(
        principal.companyId,
        principal.userId,
        hasCompanyStoreVisibility(principal),
        siteReturns.projectId,
      ),
    ];
    if (params?.projectId)
      conditions.push(eq(siteReturns.projectId, params.projectId));
    if (params?.status)
      conditions.push(
        eq(
          siteReturns.status,
          params.status as "submitted" | "accepted" | "rejected" | "cancelled",
        ),
      );

    return this.repo.withTransaction(async (tx) => {
      const headers = await tx
        .select({
          id: siteReturns.id,
          returnNumber: siteReturns.returnNumber,
          projectId: siteReturns.projectId,
          projectTitle: projects.title,
          warehouseId: siteReturns.warehouseId,
          warehouseName: warehouses.name,
          status: siteReturns.status,
          submittedByUserId: siteReturns.submittedByUserId,
          submittedByUserName: users.name,
          submittedAt: siteReturns.submittedAt,
          acceptedAt: siteReturns.acceptedAt,
          rejectedByUserId: siteReturns.rejectedByUserId,
          rejectedAt: siteReturns.rejectedAt,
          rejectionReason: siteReturns.rejectionReason,
          reason: siteReturns.reason,
          notes: siteReturns.notes,
          rowVersion: siteReturns.rowVersion,
        })
        .from(siteReturns)
        .innerJoin(projects, eq(projects.id, siteReturns.projectId))
        .innerJoin(warehouses, eq(warehouses.id, siteReturns.warehouseId))
        .innerJoin(users, eq(users.id, siteReturns.submittedByUserId))
        .where(and(...conditions))
        .orderBy(desc(siteReturns.createdAt));

      return Promise.all(
        headers.map(async (header) => ({
          ...header,
          lines: await tx
            .select({
              id: siteReturnLines.id,
              lineNumber: siteReturnLines.lineNumber,
              itemId: siteReturnLines.itemId,
              itemCode: items.code,
              itemName: items.name,
              brandOfferingId: siteReturnLines.brandOfferingId,
              brandName: brands.name,
              unitSymbol: units.symbol,
              quantity: siteReturnLines.quantity,
              returnCondition: siteReturnLines.returnCondition,
              damageNotes: siteReturnLines.damageNotes,
              conditionNotes: siteReturnLines.conditionNotes,
            })
            .from(siteReturnLines)
            .innerJoin(items, eq(items.id, siteReturnLines.itemId))
            .innerJoin(units, eq(units.id, items.unitId))
            .leftJoin(
              itemBrandOfferings,
              eq(itemBrandOfferings.id, siteReturnLines.brandOfferingId),
            )
            .leftJoin(brands, eq(brands.id, itemBrandOfferings.brandId))
            .where(eq(siteReturnLines.siteReturnId, header.id))
            .orderBy(siteReturnLines.lineNumber),
        })),
      );
    });
  }

  async createSiteReturn(
    principal: AuthenticatedPrincipal,
    payload: unknown,
    requestId = "inventory",
  ) {
    if (
      !hasPermission(principal, "inventory.site_return.create") &&
      !hasPermission(principal, "inventory.pod.verify") &&
      !isAdministrator(principal)
    ) {
      throw new ForbiddenError(
        "Forbidden: missing required permission inventory.site_return.create",
      );
    }
    const parsed = createSiteReturnSchema.parse(payload);
    const payloadHash = hashIdempotencyPayload({
      projectId: parsed.projectId,
      warehouseId: parsed.warehouseId,
      reason: parsed.reason,
      notes: parsed.notes ?? null,
      lines: parsed.lines,
    });

    const outcome = await this.repo.withTransaction(async (tx) => {
      return executeWithIdempotency({
        tx: tx as never,
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: "inventory.site_return.create",
        idempotencyKey: parsed.idempotencyKey,
        payloadHash,
        statusCode: 201,
        run: async () => {
          await this.assertStoreProjectAccess(tx, principal, parsed.projectId);
          await this.assertProjectWritableInTx(
            tx,
            principal.companyId,
            parsed.projectId,
            "site_return_create",
          );

          const siteLocation = await this.repo.ensureProjectSiteLocation(
            principal.companyId,
            parsed.warehouseId,
            parsed.projectId,
            tx,
          );
          const inTransitReturnLocation = await this.ensureInTransitReturnLocation(
            tx,
            principal.companyId,
            parsed.warehouseId,
          );
          if (!inTransitReturnLocation) {
            throw new Error("IN_TRANSIT_RETURN stock location is missing.");
          }

          const sortedLines = [...parsed.lines].sort((a, b) =>
            `${parsed.warehouseId}:${siteLocation.id}:${a.itemId}:${a.brandOfferingId ?? ""}`.localeCompare(
              `${parsed.warehouseId}:${siteLocation.id}:${b.itemId}:${b.brandOfferingId ?? ""}`,
            ),
          );

          const itemIds = Array.from(new Set(sortedLines.map((l) => l.itemId)));
          const activeDprRows = await tx
            .select({
              itemId: dprStockReservations.itemId,
              brandOfferingId: dprStockReservations.brandOfferingId,
              quantity: dprStockReservations.quantity,
            })
            .from(dprStockReservations)
            .where(
              and(
                eq(dprStockReservations.companyId, principal.companyId),
                eq(dprStockReservations.projectId, parsed.projectId),
                eq(dprStockReservations.status, "active"),
                inArray(dprStockReservations.itemId, itemIds),
              ),
            );
          const dprReservedByKey = new Map<string, Decimal>();
          for (const r of activeDprRows) {
            const k = `${r.itemId}::${r.brandOfferingId ?? "none"}`;
            dprReservedByKey.set(k, (dprReservedByKey.get(k) ?? new Decimal(0)).plus(r.quantity));
          }

          const number = await this.repo.allocateDocumentNumber(
            principal.companyId,
            "SITE_RETURN",
            "SRT",
            tx,
          );
          const [siteReturn] = await tx
            .insert(siteReturns)
            .values({
              companyId: principal.companyId,
              returnNumber: number,
              projectId: parsed.projectId,
              warehouseId: parsed.warehouseId,
              siteLocationId: siteLocation.id,
              submittedByUserId: principal.userId,
              reason: parsed.reason,
              notes: parsed.notes ?? null,
            })
            .returning();

          const insertedLines: Array<{
            id: string;
            itemId: string;
            brandOfferingId: string | null;
            quantity: string;
          }> = [];
          for (let index = 0; index < parsed.lines.length; index++) {
            const input = parsed.lines[index]!;
            const [insertedLine] = await tx
              .insert(siteReturnLines)
              .values({
                companyId: principal.companyId,
                siteReturnId: siteReturn!.id,
                lineNumber: index + 1,
                itemId: input.itemId,
                brandOfferingId: input.brandOfferingId ?? null,
                quantity: new Decimal(input.quantity).toFixed(4),
                returnCondition: input.returnCondition ?? "usable",
                damageNotes: input.damageNotes ?? null,
                conditionNotes: input.conditionNotes ?? null,
              })
              .returning();
            insertedLines.push(insertedLine!);
          }

          // Immediately move stock SITE -> IN_TRANSIT_RETURN on submit
          for (const input of sortedLines) {
            const brandId = input.brandOfferingId ?? null;
            const siteBalance = await this.repo.getStockBalanceForUpdate(
              parsed.warehouseId,
              input.itemId,
              tx,
              {
                locationId: siteLocation.id,
                brandOfferingId: brandId,
              },
            );
            const onHand = new Decimal(siteBalance?.quantityOnHand ?? "0");
            const dprReserved = dprReservedByKey.get(`${input.itemId}::${brandId ?? "none"}`) ?? new Decimal(0);
            const returnable = onHand.minus(dprReserved);
            const reqQty = new Decimal(input.quantity);
            if (returnable.lt(reqQty)) {
              throw new AppError(
                "INSUFFICIENT_RETURNABLE_SITE_STOCK",
                `Returnable site stock is ${Decimal.max(0, returnable).toFixed(4)} (${onHand.toFixed(4)} on hand - ${dprReserved.toFixed(4)} pending DPR reserved); requested ${reqQty.toFixed(4)}.`,
                422,
              );
            }

            const matchingLine = insertedLines.find(
              (l) => l.itemId === input.itemId && (l.brandOfferingId ?? null) === brandId,
            )!;
            const siteAfter = onHand.minus(reqQty);
            await this.repo.updateStockBalanceQuantities(
              siteBalance!.id,
              siteAfter.toFixed(4),
              siteBalance!.quantityReserved,
              tx,
            );
            const outEntry = await this.repo.allocateDocumentNumber(
              principal.companyId,
              "STOCK_LEDGER_ENTRY",
              "SLE",
              tx,
            );
            await this.repo.createStockLedgerEntry(
              {
                companyId: principal.companyId,
                entryNumber: outEntry,
                postingDate: new Date(),
                sourceType: "site_return_out",
                sourceId: matchingLine.id,
                sourceReference: number,
                warehouseId: parsed.warehouseId,
                locationId: siteLocation.id,
                itemId: input.itemId,
                brandOfferingId: brandId,
                direction: "out",
                quantity: reqQty.toFixed(4),
                balanceBefore: onHand.toFixed(4),
                balanceAfter: siteAfter.toFixed(4),
                notes: `Moved to IN_TRANSIT_RETURN: ${parsed.reason}`,
                postedByUserId: principal.userId,
              },
              tx,
            );

            await this.repo.ensureStockBalance(
              principal.companyId,
              parsed.warehouseId,
              input.itemId,
              tx,
              {
                locationId: inTransitReturnLocation.id,
                brandOfferingId: brandId,
              },
            );
            const transitRetBal = await this.repo.getStockBalanceForUpdate(
              parsed.warehouseId,
              input.itemId,
              tx,
              {
                locationId: inTransitReturnLocation.id,
                brandOfferingId: brandId,
              },
            );
            const trBefore = new Decimal(transitRetBal!.quantityOnHand);
            const trAfter = trBefore.plus(reqQty);
            await this.repo.updateStockBalanceQuantities(
              transitRetBal!.id,
              trAfter.toFixed(4),
              transitRetBal!.quantityReserved,
              tx,
            );
            const inEntry = await this.repo.allocateDocumentNumber(
              principal.companyId,
              "STOCK_LEDGER_ENTRY",
              "SLE",
              tx,
            );
            await this.repo.createStockLedgerEntry(
              {
                companyId: principal.companyId,
                entryNumber: inEntry,
                postingDate: new Date(),
                sourceType: "site_return_in",
                sourceId: matchingLine.id,
                sourceReference: number,
                warehouseId: parsed.warehouseId,
                locationId: inTransitReturnLocation.id,
                itemId: input.itemId,
                brandOfferingId: brandId,
                direction: "in",
                quantity: reqQty.toFixed(4),
                balanceBefore: trBefore.toFixed(4),
                balanceAfter: trAfter.toFixed(4),
                notes: `In transit return to store: ${parsed.reason}`,
                postedByUserId: principal.userId,
              },
              tx,
            );
          }

          const storekeepers = await tx
            .selectDistinct({ id: users.id })
            .from(users)
            .innerJoin(
              userRoleAssignments,
              eq(userRoleAssignments.userId, users.id),
            )
            .innerJoin(roles, eq(roles.id, userRoleAssignments.roleId))
            .where(
              and(
                eq(users.companyId, principal.companyId),
                eq(users.status, "active"),
                inArray(roles.code, ["storekeeper"]),
              ),
            );
          if (storekeepers.length > 0) {
            await createNotificationRepository(tx).createMany(
              storekeepers.map((sk) => ({
                companyId: principal.companyId,
                recipientUserId: sk.id,
                type: "inventory.site_return_submitted",
                severity: "info",
                title: "Site stock return submitted",
                message: `${number} was submitted for return to store.`,
                link: "/inventory",
                targetType: "site_return",
                targetId: siteReturn!.id,
                dedupKey: `site-return:${siteReturn!.id}:${sk.id}`,
              })),
            );
          }

          await createAuthRepository(tx).appendAuditEvent({
            companyId: principal.companyId,
            actorUserId: principal.userId,
            action: "inventory.site_return_submitted",
            targetType: "site_return",
            targetId: siteReturn!.id,
            requestId,
            metadata: {
              returnNumber: number,
              projectId: parsed.projectId,
              warehouseId: parsed.warehouseId,
            },
          });
          return { siteReturn: siteReturn! };
        },
      });
    });

    return outcome.body.siteReturn;
  }

  async acceptSiteReturn(
    principal: AuthenticatedPrincipal,
    returnId: string,
    requestId = "inventory",
  ) {
    this.assertPermission(principal, "inventory.dispatch.execute");
    return this.repo.withTransaction(async (tx) => {
      const [siteReturn] = await tx
        .select()
        .from(siteReturns)
        .where(
          and(
            eq(siteReturns.companyId, principal.companyId),
            eq(siteReturns.id, returnId),
          ),
        )
        .for("update")
        .limit(1);
      if (!siteReturn) throw new NotFoundError("Site return not found.");
      await this.assertProjectWritableInTx(
        tx,
        principal.companyId,
        siteReturn.projectId,
        "site_return_accept",
      );
      if (siteReturn.status !== "submitted")
        throw new ConflictError(`Site return is already ${siteReturn.status}.`);
      const lines = await tx
        .select()
        .from(siteReturnLines)
        .where(eq(siteReturnLines.siteReturnId, siteReturn.id))
        .for("update");
      const locations = await this.repo.ensureWarehouseSystemLocations(
        principal.companyId,
        siteReturn.warehouseId,
        tx,
      );
      const inTransitReturnLocation = await this.ensureInTransitReturnLocation(
        tx,
        principal.companyId,
        siteReturn.warehouseId,
      );
      if (!inTransitReturnLocation) {
        throw new Error("IN_TRANSIT_RETURN stock location is missing.");
      }

      const sortedLines = [...lines].sort((a, b) =>
        `${siteReturn.warehouseId}:${inTransitReturnLocation.id}:${a.itemId}:${a.brandOfferingId ?? ""}`.localeCompare(
          `${siteReturn.warehouseId}:${inTransitReturnLocation.id}:${b.itemId}:${b.brandOfferingId ?? ""}`,
        ),
      );

      // Accept moves stock IN_TRANSIT_RETURN -> MAIN ('usable') or DAMAGED ('damaged')
      let damagedLocation: { id: string } | null = null;
      let usableLineCount = 0;
      let damagedLineCount = 0;
      const usableItemsForThreshold: Array<{ itemId: string; brandOfferingId: string | null }> = [];

      for (const line of sortedLines) {
        const qty = new Decimal(line.quantity);
        const isDamaged = line.returnCondition === "damaged";
        if (isDamaged) damagedLineCount++;
        else usableLineCount++;

        const transitRetBal = await this.repo.getStockBalanceForUpdate(
          siteReturn.warehouseId,
          line.itemId,
          tx,
          {
            locationId: inTransitReturnLocation.id,
            brandOfferingId: line.brandOfferingId,
          },
        );
        if (!transitRetBal || new Decimal(transitRetBal.quantityOnHand).lt(qty)) {
          throw new ConflictError(
            "Returned quantity exceeds IN_TRANSIT_RETURN balance.",
          );
        }
        const trBefore = new Decimal(transitRetBal.quantityOnHand);
        const trAfter = trBefore.minus(qty);
        await this.repo.updateStockBalanceQuantities(
          transitRetBal.id,
          trAfter.toFixed(4),
          transitRetBal.quantityReserved,
          tx,
        );
        const outEntry = await this.repo.allocateDocumentNumber(
          principal.companyId,
          "STOCK_LEDGER_ENTRY",
          "SLE",
          tx,
        );
        await this.repo.createStockLedgerEntry(
          {
            companyId: principal.companyId,
            entryNumber: outEntry,
            postingDate: new Date(),
            sourceType: "site_return_out",
            sourceId: line.id,
            sourceReference: siteReturn.returnNumber,
            warehouseId: siteReturn.warehouseId,
            locationId: inTransitReturnLocation.id,
            itemId: line.itemId,
            brandOfferingId: line.brandOfferingId,
            direction: "out",
            quantity: qty.toFixed(4),
            balanceBefore: trBefore.toFixed(4),
            balanceAfter: trAfter.toFixed(4),
            notes: siteReturn.reason,
            postedByUserId: principal.userId,
          },
          tx,
        );

        const targetLocation = isDamaged
          ? (damagedLocation ??= await this.repo.ensureDamagedLocation(
              principal.companyId,
              siteReturn.warehouseId,
              tx,
            ))
          : locations.mainLocation;
        if (!isDamaged) {
          usableItemsForThreshold.push({
            itemId: line.itemId,
            brandOfferingId: line.brandOfferingId,
          });
        }

        await this.repo.ensureStockBalance(
          principal.companyId,
          siteReturn.warehouseId,
          line.itemId,
          tx,
          {
            locationId: targetLocation.id,
            brandOfferingId: line.brandOfferingId,
          },
        );
        const destBal = await this.repo.getStockBalanceForUpdate(
          siteReturn.warehouseId,
          line.itemId,
          tx,
          {
            locationId: targetLocation.id,
            brandOfferingId: line.brandOfferingId,
          },
        );
        const destBefore = new Decimal(destBal!.quantityOnHand);
        const destAfter = destBefore.plus(qty);
        await this.repo.updateStockBalanceQuantities(
          destBal!.id,
          destAfter.toFixed(4),
          destBal!.quantityReserved,
          tx,
        );
        const inEntry = await this.repo.allocateDocumentNumber(
          principal.companyId,
          "STOCK_LEDGER_ENTRY",
          "SLE",
          tx,
        );
        await this.repo.createStockLedgerEntry(
          {
            companyId: principal.companyId,
            entryNumber: inEntry,
            postingDate: new Date(),
            sourceType: "site_return_in",
            sourceId: line.id,
            sourceReference: siteReturn.returnNumber,
            warehouseId: siteReturn.warehouseId,
            locationId: targetLocation.id,
            itemId: line.itemId,
            brandOfferingId: line.brandOfferingId,
            direction: "in",
            quantity: qty.toFixed(4),
            balanceBefore: destBefore.toFixed(4),
            balanceAfter: destAfter.toFixed(4),
            notes: isDamaged
              ? `${siteReturn.reason} [DAMAGED QUARANTINE]${line.damageNotes ? `: ${line.damageNotes}` : ""}`
              : siteReturn.reason,
            postedByUserId: principal.userId,
          },
          tx,
        );
      }

      const [updated] = await tx
        .update(siteReturns)
        .set({
          status: "accepted",
          acceptedByUserId: principal.userId,
          acceptedAt: new Date(),
          rowVersion: siteReturn.rowVersion + 1,
          updatedAt: new Date(),
        })
        .where(eq(siteReturns.id, siteReturn.id))
        .returning();
      if (usableItemsForThreshold.length > 0) {
        await this.evaluateLowStockThresholds(
          tx,
          principal.companyId,
          siteReturn.warehouseId,
          usableItemsForThreshold,
        );
      }
      await createAuthRepository(tx).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: "inventory.site_return_accepted",
        targetType: "site_return",
        targetId: siteReturn.id,
        requestId,
        metadata: {
          returnNumber: siteReturn.returnNumber,
          projectId: siteReturn.projectId,
          usableLineCount,
          damagedLineCount,
        },
      });
      await onSiteReturnStatusChangedInTx(tx, {
        companyId: principal.companyId,
        projectId: siteReturn.projectId,
        isAccepted: true,
        actorUserId: principal.userId,
        requestId,
      });
      return updated ?? siteReturn;
    });
  }

  async rejectSiteReturn(
    principal: AuthenticatedPrincipal,
    returnId: string,
    payload: unknown,
    requestId = "inventory",
  ) {
    this.assertPermission(principal, "inventory.dispatch.execute");
    const parsed = rejectSiteReturnSchema.parse(payload);
    return this.repo.withTransaction(async (tx) => {
      const [siteReturn] = await tx
        .select()
        .from(siteReturns)
        .where(
          and(
            eq(siteReturns.companyId, principal.companyId),
            eq(siteReturns.id, returnId),
          ),
        )
        .for("update")
        .limit(1);
      if (!siteReturn) throw new NotFoundError("Site return not found.");
      await this.assertProjectWritableInTx(
        tx,
        principal.companyId,
        siteReturn.projectId,
        "site_return_reject",
      );
      if (parsed.rowVersion !== undefined && siteReturn.rowVersion !== parsed.rowVersion) {
        throw new AppError("STALE_VERSION", "Site return changed concurrently. Reload and retry.", 409);
      }
      if (siteReturn.status !== "submitted") {
        throw new ConflictError(`Site return is already ${siteReturn.status}.`);
      }

      const lines = await tx
        .select()
        .from(siteReturnLines)
        .where(eq(siteReturnLines.siteReturnId, siteReturn.id))
        .for("update");
      const inTransitReturnLocation = await this.ensureInTransitReturnLocation(
        tx,
        principal.companyId,
        siteReturn.warehouseId,
      );
      if (!inTransitReturnLocation) {
        throw new Error("IN_TRANSIT_RETURN stock location is missing.");
      }

      const sortedLines = [...lines].sort((a, b) =>
        `${siteReturn.warehouseId}:${inTransitReturnLocation.id}:${a.itemId}:${a.brandOfferingId ?? ""}`.localeCompare(
          `${siteReturn.warehouseId}:${inTransitReturnLocation.id}:${b.itemId}:${b.brandOfferingId ?? ""}`,
        ),
      );

      // Reject reverses stock IN_TRANSIT_RETURN -> SITE
      for (const line of sortedLines) {
        const qty = new Decimal(line.quantity);
        const transitRetBal = await this.repo.getStockBalanceForUpdate(
          siteReturn.warehouseId,
          line.itemId,
          tx,
          {
            locationId: inTransitReturnLocation.id,
            brandOfferingId: line.brandOfferingId,
          },
        );
        if (!transitRetBal || new Decimal(transitRetBal.quantityOnHand).lt(qty)) {
          throw new ConflictError("Returned quantity exceeds IN_TRANSIT_RETURN balance.");
        }
        const trBefore = new Decimal(transitRetBal.quantityOnHand);
        const trAfter = trBefore.minus(qty);
        await this.repo.updateStockBalanceQuantities(
          transitRetBal.id,
          trAfter.toFixed(4),
          transitRetBal.quantityReserved,
          tx,
        );
        const outEntry = await this.repo.allocateDocumentNumber(
          principal.companyId,
          "STOCK_LEDGER_ENTRY",
          "SLE",
          tx,
        );
        await this.repo.createStockLedgerEntry(
          {
            companyId: principal.companyId,
            entryNumber: outEntry,
            postingDate: new Date(),
            sourceType: "site_return_out",
            sourceId: line.id,
            sourceReference: siteReturn.returnNumber,
            warehouseId: siteReturn.warehouseId,
            locationId: inTransitReturnLocation.id,
            itemId: line.itemId,
            brandOfferingId: line.brandOfferingId,
            direction: "out",
            quantity: qty.toFixed(4),
            balanceBefore: trBefore.toFixed(4),
            balanceAfter: trAfter.toFixed(4),
            notes: `Rejected by store: ${parsed.reason}`,
            postedByUserId: principal.userId,
          },
          tx,
        );

        await this.repo.ensureStockBalance(
          principal.companyId,
          siteReturn.warehouseId,
          line.itemId,
          tx,
          {
            locationId: siteReturn.siteLocationId,
            brandOfferingId: line.brandOfferingId,
          },
        );
        const siteBal = await this.repo.getStockBalanceForUpdate(
          siteReturn.warehouseId,
          line.itemId,
          tx,
          {
            locationId: siteReturn.siteLocationId,
            brandOfferingId: line.brandOfferingId,
          },
        );
        const siteBefore = new Decimal(siteBal!.quantityOnHand);
        const siteAfter = siteBefore.plus(qty);
        await this.repo.updateStockBalanceQuantities(
          siteBal!.id,
          siteAfter.toFixed(4),
          siteBal!.quantityReserved,
          tx,
        );
        const inEntry = await this.repo.allocateDocumentNumber(
          principal.companyId,
          "STOCK_LEDGER_ENTRY",
          "SLE",
          tx,
        );
        await this.repo.createStockLedgerEntry(
          {
            companyId: principal.companyId,
            entryNumber: inEntry,
            postingDate: new Date(),
            sourceType: "site_return_in",
            sourceId: line.id,
            sourceReference: siteReturn.returnNumber,
            warehouseId: siteReturn.warehouseId,
            locationId: siteReturn.siteLocationId,
            itemId: line.itemId,
            brandOfferingId: line.brandOfferingId,
            direction: "in",
            quantity: qty.toFixed(4),
            balanceBefore: siteBefore.toFixed(4),
            balanceAfter: siteAfter.toFixed(4),
            notes: `Restored to site on rejection: ${parsed.reason}`,
            postedByUserId: principal.userId,
          },
          tx,
        );
      }

      const [updated] = await tx
        .update(siteReturns)
        .set({
          status: "rejected",
          rejectedByUserId: principal.userId,
          rejectedAt: new Date(),
          rejectionReason: parsed.reason,
          rowVersion: siteReturn.rowVersion + 1,
          updatedAt: new Date(),
        })
        .where(eq(siteReturns.id, siteReturn.id))
        .returning();

      await createNotificationRepository(tx).createMany([
        {
          companyId: principal.companyId,
          recipientUserId: siteReturn.submittedByUserId,
          type: "inventory.site_return_rejected",
          severity: "warning",
          title: "Site return rejected",
          message: `${siteReturn.returnNumber} was rejected by Store: ${parsed.reason}`,
          link: `/projects/${siteReturn.projectId}?tab=materials`,
          targetType: "site_return",
          targetId: siteReturn.id,
          dedupKey: `site-return-rejected:${siteReturn.id}`,
        },
      ]);

      await createAuthRepository(tx).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: "inventory.site_return_rejected",
        targetType: "site_return",
        targetId: siteReturn.id,
        requestId,
        metadata: {
          returnNumber: siteReturn.returnNumber,
          projectId: siteReturn.projectId,
          reason: parsed.reason,
        },
      });

      await onSiteReturnStatusChangedInTx(tx, {
        companyId: principal.companyId,
        projectId: siteReturn.projectId,
        isAccepted: false,
        actorUserId: principal.userId,
        requestId,
      });

      return updated ?? siteReturn;
    });
  }

  async getProjectSiteBalances(
    principal: AuthenticatedPrincipal,
    projectId: string,
  ) {
    this.assertPermission(principal, "inventory.stock.read");
    return this.repo.withTransaction(async (tx) => {
      await this.assertStoreProjectAccess(tx, principal, projectId);
      const [siteBalRows, dprResRows, inTransitReturnRows] = await Promise.all([
        tx
          .select({
            warehouseId: stockBalances.warehouseId,
            warehouseName: warehouses.name,
            itemId: stockBalances.itemId,
            itemCode: items.code,
            itemName: items.name,
            brandOfferingId: stockBalances.brandOfferingId,
            brandName: brands.name,
            unitSymbol: units.symbol,
            quantityOnHand: stockBalances.quantityOnHand,
          })
          .from(stockBalances)
          .innerJoin(stockLocations, eq(stockLocations.id, stockBalances.locationId))
          .innerJoin(warehouses, eq(warehouses.id, stockBalances.warehouseId))
          .innerJoin(items, eq(items.id, stockBalances.itemId))
          .innerJoin(units, eq(units.id, items.unitId))
          .leftJoin(itemBrandOfferings, eq(itemBrandOfferings.id, stockBalances.brandOfferingId))
          .leftJoin(brands, eq(brands.id, itemBrandOfferings.brandId))
          .where(
            and(
              eq(stockBalances.companyId, principal.companyId),
              eq(stockLocations.projectId, projectId),
              eq(stockLocations.locationType, "site"),
            ),
          ),
        tx
          .select({
            itemId: dprStockReservations.itemId,
            brandOfferingId: dprStockReservations.brandOfferingId,
            quantity: dprStockReservations.quantity,
          })
          .from(dprStockReservations)
          .where(
            and(
              eq(dprStockReservations.companyId, principal.companyId),
              eq(dprStockReservations.projectId, projectId),
              eq(dprStockReservations.status, "active"),
            ),
          ),
        tx
          .select({
            warehouseId: siteReturns.warehouseId,
            itemId: siteReturnLines.itemId,
            brandOfferingId: siteReturnLines.brandOfferingId,
            quantity: siteReturnLines.quantity,
          })
          .from(siteReturnLines)
          .innerJoin(siteReturns, eq(siteReturns.id, siteReturnLines.siteReturnId))
          .where(
            and(
              eq(siteReturns.companyId, principal.companyId),
              eq(siteReturns.projectId, projectId),
              eq(siteReturns.status, "submitted"),
            ),
          ),
      ]);

      const dprMap = new Map<string, Decimal>();
      for (const r of dprResRows) {
        const k = `${r.itemId}::${r.brandOfferingId ?? "none"}`;
        dprMap.set(k, (dprMap.get(k) ?? new Decimal(0)).plus(r.quantity));
      }
      const trMap = new Map<string, Decimal>();
      for (const r of inTransitReturnRows) {
        const k = `${r.warehouseId}::${r.itemId}::${r.brandOfferingId ?? "none"}`;
        trMap.set(k, (trMap.get(k) ?? new Decimal(0)).plus(r.quantity));
      }

      return siteBalRows.map((b) => {
        const dprRes = dprMap.get(`${b.itemId}::${b.brandOfferingId ?? "none"}`) ?? new Decimal(0);
        const onHand = new Decimal(b.quantityOnHand);
        const returnable = Decimal.max(0, onHand.minus(dprRes));
        const inTransitReturn = trMap.get(`${b.warehouseId}::${b.itemId}::${b.brandOfferingId ?? "none"}`) ?? new Decimal(0);
        return {
          warehouseId: b.warehouseId,
          warehouseName: b.warehouseName,
          itemId: b.itemId,
          itemCode: b.itemCode,
          itemName: b.itemName,
          brandOfferingId: b.brandOfferingId,
          brandName: b.brandName,
          unitSymbol: b.unitSymbol,
          siteOnHand: onHand.toFixed(4),
          pendingDprReserved: dprRes.toFixed(4),
          returnableQty: returnable.toFixed(4),
          inTransitReturnQty: inTransitReturn.toFixed(4),
        };
      });
    });
  }

  private sanitizeDeliveryChallan(
    header: typeof deliveryChallans.$inferSelect,
    lines: unknown[],
  ) {
    return {
      id: header.id,
      dcNumber: header.dcNumber,
      sourceType: header.sourceType,
      mirId: header.mirId,
      purchaseOrderId: header.purchaseOrderId ?? null,
      goodsReceiptId: header.goodsReceiptId ?? null,
      projectId: header.projectId,
      warehouseId: header.warehouseId,
      siteLocationId: header.siteLocationId,
      status: header.status,
      dispatchedByUserId: header.dispatchedByUserId,
      dispatchedAt: header.dispatchedAt,
      transporterName: header.transporterName,
      vehicleNumber: header.vehicleNumber,
      receiverName: header.receiverName,
      hasPdf: Boolean(header.pdfStorageName),
      verifiedByUserId: header.verifiedByUserId,
      verifiedAt: header.verifiedAt,
      hasPodPhoto: Boolean(header.podPhotoStorageName),
      verificationNotes: header.verificationNotes,
      resolutionType: header.resolutionType ?? null,
      replacementDcId: header.replacementDcId ?? null,
      discrepancyResolutionNotes: header.discrepancyResolutionNotes,
      resolvedByUserId: header.resolvedByUserId,
      resolvedAt: header.resolvedAt,
      rowVersion: header.rowVersion,
      createdAt: header.createdAt,
      lines,
    };
  }

  async listDeliveryChallans(
    principal: AuthenticatedPrincipal,
    params: { id?: string; projectId?: string; status?: string },
  ) {
    if (
      !hasPermission(principal, "inventory.stock.read") &&
      !hasPermission(principal, "inventory.pod.verify") &&
      !hasPermission(principal, "inventory.discrepancy.resolve") &&
      !isAdministrator(principal)
    ) {
      throw new ForbiddenError(
        "Forbidden: missing required permission inventory.stock.read",
      );
    }
    const canViewVendorChallan =
      isAdministrator(principal) ||
      hasPermission(principal, "procurement.purchase_order.read") ||
      hasPermission(principal, "inventory.receipt.post");
    const conditions = [
      eq(deliveryChallans.companyId, principal.companyId),
      storeProjectScopeCondition(
        principal.companyId,
        principal.userId,
        hasCompanyStoreVisibility(principal),
        deliveryChallans.projectId,
      ),
    ];
    if (params.id) conditions.push(eq(deliveryChallans.id, params.id));
    if (params.projectId)
      conditions.push(eq(deliveryChallans.projectId, params.projectId));
    if (params.status)
      conditions.push(
        eq(
          deliveryChallans.status,
          params.status as
            | "dispatched"
            | "verified"
            | "discrepancy_pending"
            | "resolved"
            | "cancelled",
        ),
      );

    return this.repo.withTransaction(async (tx) => {
      const headers = await tx
        .select({
          id: deliveryChallans.id,
          dcNumber: deliveryChallans.dcNumber,
          sourceType: deliveryChallans.sourceType,
          mirId: deliveryChallans.mirId,
          mirNumber: materialIssueRequests.mirNumber,
          purchaseOrderId: deliveryChallans.purchaseOrderId,
          poNumber: purchaseOrders.poNumber,
          goodsReceiptId: deliveryChallans.goodsReceiptId,
          vendorChallanNumber: deliveryChallans.vendorChallanNumber,
          projectId: deliveryChallans.projectId,
          projectNumber: projects.projectNumber,
          projectTitle: projects.title,
          warehouseId: deliveryChallans.warehouseId,
          warehouseName: warehouses.name,
          status: deliveryChallans.status,
          dispatchedByUserId: deliveryChallans.dispatchedByUserId,
          dispatchedAt: deliveryChallans.dispatchedAt,
          transporterName: deliveryChallans.transporterName,
          vehicleNumber: deliveryChallans.vehicleNumber,
          receiverName: deliveryChallans.receiverName,
          pdfStorageName: deliveryChallans.pdfStorageName,
          verifiedByUserId: deliveryChallans.verifiedByUserId,
          verifiedAt: deliveryChallans.verifiedAt,
          podPhotoStorageName: deliveryChallans.podPhotoStorageName,
          verificationNotes: deliveryChallans.verificationNotes,
          resolutionType: deliveryChallans.resolutionType,
          replacementDcId: deliveryChallans.replacementDcId,
          discrepancyResolutionNotes:
            deliveryChallans.discrepancyResolutionNotes,
          resolvedByUserId: deliveryChallans.resolvedByUserId,
          resolvedAt: deliveryChallans.resolvedAt,
          rowVersion: deliveryChallans.rowVersion,
          createdAt: deliveryChallans.createdAt,
        })
        .from(deliveryChallans)
        .leftJoin(
          materialIssueRequests,
          eq(materialIssueRequests.id, deliveryChallans.mirId),
        )
        .leftJoin(
          purchaseOrders,
          eq(purchaseOrders.id, deliveryChallans.purchaseOrderId),
        )
        .innerJoin(projects, eq(projects.id, deliveryChallans.projectId))
        .leftJoin(warehouses, eq(warehouses.id, deliveryChallans.warehouseId))
        .where(and(...conditions))
        .orderBy(desc(deliveryChallans.createdAt));

      const userIds = Array.from(
        new Set(
          headers.flatMap(
            (h) =>
              [
                h.dispatchedByUserId,
                h.verifiedByUserId,
                h.resolvedByUserId,
              ].filter(Boolean) as string[],
          ),
        ),
      );
      const userMap = new Map<string, string>();
      if (userIds.length > 0) {
        const userRows = await tx
          .select({ id: users.id, name: users.name })
          .from(users)
          .where(inArray(users.id, userIds));
        userRows.forEach((u) => userMap.set(u.id, u.name));
      }

      return Promise.all(
        headers.map(async (header) => {
          const lines = await tx
            .select({
              id: deliveryChallanLines.id,
              lineNumber: deliveryChallanLines.lineNumber,
              mirLineId: deliveryChallanLines.mirLineId,
              purchaseOrderLineId: deliveryChallanLines.purchaseOrderLineId,
              itemId: deliveryChallanLines.itemId,
              itemCode: items.code,
              itemName: items.name,
              brandOfferingId: deliveryChallanLines.brandOfferingId,
              brandName: brands.name,
              unitSymbol: units.symbol,
              dispatchedQty: deliveryChallanLines.dispatchedQty,
              verifiedReceivedQty: deliveryChallanLines.verifiedReceivedQty,
              damagedOrShortQty: deliveryChallanLines.damagedOrShortQty,
              lineRemarks: deliveryChallanLines.lineRemarks,
            })
            .from(deliveryChallanLines)
            .innerJoin(items, eq(items.id, deliveryChallanLines.itemId))
            .innerJoin(units, eq(units.id, items.unitId))
            .leftJoin(
              itemBrandOfferings,
              eq(itemBrandOfferings.id, deliveryChallanLines.brandOfferingId),
            )
            .leftJoin(brands, eq(brands.id, itemBrandOfferings.brandId))
            .where(eq(deliveryChallanLines.dcId, header.id))
            .orderBy(deliveryChallanLines.lineNumber);

          return {
            id: header.id,
            dcNumber: header.dcNumber,
            sourceType: header.sourceType,
            mirId: header.mirId ?? null,
            mirNumber: header.mirNumber ?? null,
            purchaseOrderId: header.purchaseOrderId ?? null,
            poNumber: header.poNumber ?? null,
            goodsReceiptId: header.goodsReceiptId ?? null,
            ...(canViewVendorChallan
              ? { vendorChallanNumber: header.vendorChallanNumber ?? null }
              : {}),
            projectId: header.projectId,
            projectNumber: header.projectNumber,
            projectTitle: header.projectTitle,
            warehouseId: header.warehouseId ?? null,
            warehouseName: header.warehouseName ?? null,
            status: header.status,
            dispatchedByUserId: header.dispatchedByUserId,
            dispatchedByUserName: userMap.get(header.dispatchedByUserId) ?? "",
            dispatchedAt: header.dispatchedAt,
            transporterName: header.transporterName,
            vehicleNumber: header.vehicleNumber,
            receiverName: header.receiverName,
            hasPdf: Boolean(header.pdfStorageName),
            verifiedByUserName: header.verifiedByUserId
              ? (userMap.get(header.verifiedByUserId) ?? null)
              : null,
            verifiedAt: header.verifiedAt,
            hasPodPhoto: Boolean(header.podPhotoStorageName),
            verificationNotes: header.verificationNotes,
            resolvedByUserName: header.resolvedByUserId
              ? (userMap.get(header.resolvedByUserId) ?? null)
              : null,
            resolvedAt: header.resolvedAt,
            resolutionType: header.resolutionType ?? null,
            replacementDcId: header.replacementDcId ?? null,
            discrepancyResolutionNotes: header.discrepancyResolutionNotes,
            rowVersion: header.rowVersion,
            createdAt: header.createdAt,
            lines,
          };
        }),
      );
    });
  }

  async getDeliveryChallanPdfFile(
    principal: AuthenticatedPrincipal,
    dcId: string,
  ) {
    if (
      !hasPermission(principal, "inventory.stock.read") &&
      !hasPermission(principal, "inventory.pod.verify") &&
      !hasPermission(principal, "inventory.discrepancy.resolve") &&
      !isAdministrator(principal)
    ) {
      throw new ForbiddenError();
    }
    const [dc] = await this.repo.withTransaction(async (tx) =>
      tx
        .select({
          id: deliveryChallans.id,
          dcNumber: deliveryChallans.dcNumber,
          sourceType: deliveryChallans.sourceType,
          mirId: deliveryChallans.mirId,
          purchaseOrderId: deliveryChallans.purchaseOrderId,
          projectId: deliveryChallans.projectId,
          warehouseId: deliveryChallans.warehouseId,
          dispatchedByUserId: deliveryChallans.dispatchedByUserId,
          dispatchedAt: deliveryChallans.dispatchedAt,
          transporterName: deliveryChallans.transporterName,
          vehicleNumber: deliveryChallans.vehicleNumber,
          receiverName: deliveryChallans.receiverName,
          pdfStorageName: deliveryChallans.pdfStorageName,
        })
        .from(deliveryChallans)
        .where(
          and(
            eq(deliveryChallans.companyId, principal.companyId),
            eq(deliveryChallans.id, dcId),
            storeProjectScopeCondition(
              principal.companyId,
              principal.userId,
              hasCompanyStoreVisibility(principal),
              deliveryChallans.projectId,
            ),
          ),
        )
        .limit(1),
    );
    if (!dc) {
      throw new NotFoundError("Delivery Challan not found.");
    }

    if (dc.pdfStorageName) {
      const existingPath = resolvePrivateFile(dc.pdfStorageName);
      const exists = await access(existingPath).then(
        () => true,
        () => false,
      );
      if (exists) {
        return {
          filePath: existingPath,
          filename: `${dc.dcNumber}.pdf`,
          mimeType: "application/pdf",
        };
      }
    }

    const pdfData = await this.repo.withTransaction(async (tx) => {
      const [companyRow] = await tx
        .select({ name: companies.name })
        .from(companies)
        .where(eq(companies.id, principal.companyId))
        .limit(1);

      const [projectRow] = await tx
        .select({
          projectNumber: projects.projectNumber,
          title: projects.title,
          siteName: sites.name,
          addressLine1: sites.addressLine1,
          city: sites.city,
          state: sites.state,
        })
        .from(projects)
        .innerJoin(sites, eq(sites.id, projects.siteId))
        .where(eq(projects.id, dc.projectId))
        .limit(1);

      const whRow = dc.warehouseId
        ? (
            await tx
              .select({
                code: warehouses.code,
                name: warehouses.name,
                addressLine1: warehouses.addressLine1,
                city: warehouses.city,
                state: warehouses.state,
              })
              .from(warehouses)
              .where(eq(warehouses.id, dc.warehouseId))
              .limit(1)
          )[0] ?? null
        : null;

      const mirRow = dc.mirId
        ? (
            await tx
              .select({
                mirNumber: materialIssueRequests.mirNumber,
                notes: materialIssueRequests.notes,
              })
              .from(materialIssueRequests)
              .where(eq(materialIssueRequests.id, dc.mirId))
              .limit(1)
          )[0] ?? null
        : null;

      const poRow = dc.purchaseOrderId
        ? (
            await tx
              .select({ poNumber: purchaseOrders.poNumber })
              .from(purchaseOrders)
              .where(eq(purchaseOrders.id, dc.purchaseOrderId))
              .limit(1)
          )[0] ?? null
        : null;

      const [dispatcherRow] = await tx
        .select({ name: users.name })
        .from(users)
        .where(eq(users.id, dc.dispatchedByUserId))
        .limit(1);

      const lineRows = await tx
        .select({
          lineNumber: deliveryChallanLines.lineNumber,
          itemCode: items.code,
          itemName: items.name,
          brandName: brands.name,
          manufacturerModel: itemBrandOfferings.manufacturerModel,
          unitSymbol: units.symbol,
          dispatchedQty: deliveryChallanLines.dispatchedQty,
        })
        .from(deliveryChallanLines)
        .innerJoin(items, eq(items.id, deliveryChallanLines.itemId))
        .innerJoin(units, eq(units.id, items.unitId))
        .leftJoin(
          itemBrandOfferings,
          eq(itemBrandOfferings.id, deliveryChallanLines.brandOfferingId),
        )
        .leftJoin(brands, eq(brands.id, itemBrandOfferings.brandId))
        .where(
          and(
            eq(deliveryChallanLines.companyId, principal.companyId),
            eq(deliveryChallanLines.dcId, dc.id),
          ),
        )
        .orderBy(asc(deliveryChallanLines.lineNumber));

      return {
        dcNumber: dc.dcNumber,
        sourceType:
          dc.sourceType === "po_direct" ||
          dc.sourceType === "discrepancy_replacement"
            ? dc.sourceType
            : ("store_mir" as const),
        mirNumber: mirRow?.mirNumber ?? null,
        poNumber: poRow?.poNumber ?? null,
        dispatchedAt: dc.dispatchedAt.toISOString(),
        companyName:
          companyRow?.name ??
          activeCompanyProfile.defaults.defaultOperationsName,
        project: {
          number: projectRow?.projectNumber ?? "",
          title: projectRow?.title ?? "",
          siteName: projectRow?.siteName ?? "",
          siteAddress: [
            projectRow?.addressLine1,
            projectRow?.city,
            projectRow?.state,
          ]
            .filter(Boolean)
            .join(", "),
        },
        warehouse: whRow
          ? {
              code: whRow.code,
              name: whRow.name,
              address: [whRow.addressLine1, whRow.city, whRow.state]
                .filter(Boolean)
                .join(", "),
            }
          : null,
        dispatchedByName: dispatcherRow?.name ?? principal.name,
        transporterName: dc.transporterName,
        vehicleNumber: dc.vehicleNumber,
        receiverName: dc.receiverName,
        notes: mirRow?.notes ?? null,
        lines: lineRows.map((l) => ({
          lineNumber: l.lineNumber,
          itemCode: l.itemCode,
          itemName: l.itemName,
          brandName: l.brandName ?? null,
          manufacturerModel: l.manufacturerModel ?? null,
          unitSymbol: l.unitSymbol,
          dispatchedQty: l.dispatchedQty,
        })),
      };
    });

    const storageName = await this.renderAndStoreDcPdf(
      principal.companyId,
      dc.id,
      pdfData,
    );
    return {
      filePath: resolvePrivateFile(storageName),
      filename: `${dc.dcNumber}.pdf`,
      mimeType: "application/pdf",
    };
  }

  async getDeliveryChallanPodPhotoFile(
    principal: AuthenticatedPrincipal,
    dcId: string,
  ) {
    if (
      !hasPermission(principal, "inventory.stock.read") &&
      !hasPermission(principal, "inventory.pod.verify") &&
      !hasPermission(principal, "inventory.discrepancy.resolve") &&
      !isAdministrator(principal)
    ) {
      throw new ForbiddenError();
    }
    const [dc] = await this.repo.withTransaction(async (tx) =>
      tx
        .select({
          id: deliveryChallans.id,
          dcNumber: deliveryChallans.dcNumber,
          podPhotoStorageName: deliveryChallans.podPhotoStorageName,
        })
        .from(deliveryChallans)
        .where(
          and(
            eq(deliveryChallans.companyId, principal.companyId),
            eq(deliveryChallans.id, dcId),
            storeProjectScopeCondition(
              principal.companyId,
              principal.userId,
              hasCompanyStoreVisibility(principal),
              deliveryChallans.projectId,
            ),
          ),
        )
        .limit(1),
    );
    if (!dc || !dc.podPhotoStorageName) {
      throw new NotFoundError("Delivery Challan POD photo not found.");
    }
    const ext = dc.podPhotoStorageName.split(".").pop()?.toLowerCase();
    const mimeType =
      ext === "pdf"
        ? "application/pdf"
        : ext === "png"
          ? "image/png"
          : "image/jpeg";
    return {
      filePath: resolvePrivateFile(dc.podPhotoStorageName),
      filename: `${dc.dcNumber}-POD.${ext || "jpg"}`,
      mimeType,
    };
  }
}
