import { Decimal } from "decimal.js";
import { and, eq, gt, inArray, ne, sql } from "drizzle-orm";
import { AppError } from "../../core/errors/appError.js";
import {
  deliveryChallans,
  discrepancyReports,
  items,
  materialIssueRequestLines,
  materialIssueRequests,
  purchaseOrderLines,
  purchaseOrders,
  siteReturns,
  stockBalances,
  stockLocations,
  stockReservations,
  units,
} from "../../infrastructure/database/schema/index.js";
import { createAuthRepository } from "../auth/auth.repository.js";
import {
  ACTIVE_BOQ_MIR_STATUSES,
  acquireProjectBoqLock,
} from "./boqBalance.service.js";
import type { TxOrDb } from "./inventory.repository.js";

export type ProjectClosureMode = "completed" | "cancelled";

export type LeftoverSiteStockItem = {
  itemId: string;
  itemCode: string;
  itemName: string;
  brandOfferingId: string | null;
  unitSymbol: string;
  quantityOnHand: string;
};

export type OpenProjectPoSummary = {
  poId: string;
  poNumber: string;
  status: string;
  openAllocatedQty: string;
};

export type ProjectMaterialsCleanupSummary = {
  cancelledMirsCount: number;
  shortClosedMirsCount: number;
  releasedReservationsCount: number;
  releasedQty: string;
  leftoverSiteQty: string;
  leftoverSiteItems: LeftoverSiteStockItem[];
  openProjectPos: OpenProjectPoSummary[];
};

/**
 * Validates pre-closure material invariants (unverified DCs, pending POD discrepancies,
 * pending site returns, and leftover SITE stock) under the project BOQ advisory lock,
 * then atomically cancels/short-closes waiting MIRs and releases active MAIN stock
 * reservations when the project transitions to `completed` or `cancelled`.
 */
export async function validateAndCleanupProjectMaterials(
  tx: TxOrDb,
  companyId: string,
  projectId: string,
  actorUserId: string,
  options: {
    mode: ProjectClosureMode;
    reason?: string;
    requestId?: string;
    confirmLeftoverSiteStock?: boolean;
  },
): Promise<ProjectMaterialsCleanupSummary> {
  await acquireProjectBoqLock(tx, companyId, projectId);

  const [unverifiedDcs, openDiscrepancyReports, pendingSiteReturns, rawSiteBalances] =
    await Promise.all([
      tx
        .select({
          id: deliveryChallans.id,
          dcNumber: deliveryChallans.dcNumber,
          status: deliveryChallans.status,
          sourceType: deliveryChallans.sourceType,
        })
        .from(deliveryChallans)
        .where(
          and(
            eq(deliveryChallans.companyId, companyId),
            eq(deliveryChallans.projectId, projectId),
            inArray(deliveryChallans.status, ["dispatched", "discrepancy_pending"]),
          ),
        ),
      tx
        .select({
          id: discrepancyReports.id,
          dcId: discrepancyReports.dcId,
        })
        .from(discrepancyReports)
        .where(
          and(
            eq(discrepancyReports.companyId, companyId),
            eq(discrepancyReports.projectId, projectId),
            eq(discrepancyReports.status, "open"),
          ),
        ),
      tx
        .select({
          id: siteReturns.id,
          returnNumber: siteReturns.returnNumber,
        })
        .from(siteReturns)
        .where(
          and(
            eq(siteReturns.companyId, companyId),
            eq(siteReturns.projectId, projectId),
            eq(siteReturns.status, "submitted"),
          ),
        ),
      tx
        .select({
          itemId: stockBalances.itemId,
          itemCode: items.code,
          itemName: items.name,
          brandOfferingId: stockBalances.brandOfferingId,
          unitSymbol: units.symbol,
          quantityOnHand: stockBalances.quantityOnHand,
        })
        .from(stockBalances)
        .innerJoin(stockLocations, eq(stockLocations.id, stockBalances.locationId))
        .innerJoin(items, eq(items.id, stockBalances.itemId))
        .innerJoin(units, eq(units.id, items.unitId))
        .where(
          and(
            eq(stockBalances.companyId, companyId),
            eq(stockLocations.locationType, "site"),
            eq(stockLocations.projectId, projectId),
            gt(stockBalances.quantityOnHand, "0.0001"),
          ),
        ),
    ]);

  const dispatchedDcsCount = unverifiedDcs.filter(
    (d) => d.status === "dispatched",
  ).length;
  const discrepancyPendingCount = unverifiedDcs.filter(
    (d) => d.status === "discrepancy_pending",
  ).length;

  if (
    unverifiedDcs.length > 0 ||
    openDiscrepancyReports.length > 0 ||
    pendingSiteReturns.length > 0
  ) {
    const parts: string[] = [];
    if (dispatchedDcsCount > 0) {
      parts.push(`${dispatchedDcsCount} unverified in-transit Delivery Challan(s)`);
    }
    if (discrepancyPendingCount > 0 || openDiscrepancyReports.length > 0) {
      parts.push(
        `${Math.max(discrepancyPendingCount, openDiscrepancyReports.length)} unresolved POD discrepancy(ies)`,
      );
    }
    if (pendingSiteReturns.length > 0) {
      parts.push(`${pendingSiteReturns.length} pending Site Return(s) awaiting Store receipt`);
    }
    throw new AppError(
      "PROJECT_CLOSURE_BLOCKED",
      `Cannot mark project ${options.mode}: resolve ${parts.join(", ")} first.`,
      409,
      {
        mode: options.mode,
        unverifiedDcsCount: unverifiedDcs.length,
        dispatchedDcsCount,
        discrepancyPendingCount,
        openDiscrepancyReportsCount: openDiscrepancyReports.length,
        pendingSiteReturnsCount: pendingSiteReturns.length,
        dcNumbers: unverifiedDcs.map((d) => d.dcNumber),
        siteReturnNumbers: pendingSiteReturns.map((r) => r.returnNumber),
      },
    );
  }

  const leftoverSiteItems: LeftoverSiteStockItem[] = rawSiteBalances.map((row) => ({
    itemId: row.itemId,
    itemCode: row.itemCode,
    itemName: row.itemName,
    brandOfferingId: row.brandOfferingId ?? null,
    unitSymbol: row.unitSymbol,
    quantityOnHand: new Decimal(row.quantityOnHand).toFixed(4),
  }));
  const leftoverSiteQtyDec = leftoverSiteItems.reduce(
    (acc, item) => acc.plus(item.quantityOnHand),
    new Decimal(0),
  );

  if (leftoverSiteQtyDec.gt("0.0001")) {
    if (options.mode === "cancelled") {
      throw new AppError(
        "SITE_STOCK_RETURN_REQUIRED",
        "All remaining SITE stock must be returned to Main Store via accepted Site Return (RTN) before project cancellation.",
        409,
        {
          leftoverSiteQty: leftoverSiteQtyDec.toFixed(4),
          leftoverSiteItems,
        },
      );
    }
    if (options.mode === "completed" && !options.confirmLeftoverSiteStock) {
      throw new AppError(
        "LEFTOVER_SITE_STOCK_CONFIRMATION_REQUIRED",
        `Site still holds ${leftoverSiteQtyDec.toFixed(2)} units across ${leftoverSiteItems.length} item(s). Submit Site Returns (RTN) / DPR consumption or confirm post-handover demobilization to proceed.`,
        409,
        {
          leftoverSiteQty: leftoverSiteQtyDec.toFixed(4),
          leftoverSiteItems,
        },
      );
    }
  }

  const now = new Date();
  const activeStatusesSql = sql.join(
    ACTIVE_BOQ_MIR_STATUSES.map((status) => sql`${status}`),
    sql`, `,
  );
  const openMirs = await tx
    .select({
      id: materialIssueRequests.id,
      mirNumber: materialIssueRequests.mirNumber,
      notes: materialIssueRequests.notes,
      rowVersion: materialIssueRequests.rowVersion,
    })
    .from(materialIssueRequests)
    .where(
      and(
        eq(materialIssueRequests.companyId, companyId),
        eq(materialIssueRequests.projectId, projectId),
        sql`${materialIssueRequests.status}::text in (${activeStatusesSql})`,
      ),
    );

  const cleanupNote = options.reason
    ? `Auto-closed on project ${options.mode}: ${options.reason}`
    : `Auto-closed on project ${options.mode}.`;

  let cancelledMirsCount = 0;
  let shortClosedMirsCount = 0;
  for (const mir of openMirs) {
    const mirLines = await tx
      .select({
        dispatchedQty: materialIssueRequestLines.dispatchedQty,
        directFulfilledQty: materialIssueRequestLines.directFulfilledQty,
        directInTransitQty: materialIssueRequestLines.directInTransitQty,
      })
      .from(materialIssueRequestLines)
      .where(eq(materialIssueRequestLines.mirId, mir.id));

    const anyDelivered = mirLines.some((l) =>
      new Decimal(l.dispatchedQty)
        .plus(l.directFulfilledQty)
        .plus(l.directInTransitQty)
        .gt(0),
    );
    const nextStatus = anyDelivered ? "short_closed" : "cancelled";
    if (anyDelivered) shortClosedMirsCount++;
    else cancelledMirsCount++;

    const combinedNote = mir.notes
      ? `${mir.notes} | ${cleanupNote}`.slice(0, 2000)
      : cleanupNote.slice(0, 2000);

    await tx
      .update(materialIssueRequests)
      .set({
        status: nextStatus,
        notes: combinedNote,
        updatedAt: now,
        rowVersion: mir.rowVersion + 1,
      })
      .where(eq(materialIssueRequests.id, mir.id));
  }

  // Release all remaining active project reservations back to MAIN free stock
  const activeReservations = await tx
    .select()
    .from(stockReservations)
    .where(
      and(
        eq(stockReservations.companyId, companyId),
        eq(stockReservations.projectId, projectId),
        eq(stockReservations.status, "active"),
      ),
    );

  let releasedQtyDec = new Decimal(0);
  for (const res of activeReservations) {
    const remainingQty = Decimal.max(
      0,
      new Decimal(res.quantityReserved).minus(new Decimal(res.quantityIssued)),
    );
    releasedQtyDec = releasedQtyDec.plus(remainingQty);
    await tx
      .update(stockReservations)
      .set({ status: "released", updatedAt: now })
      .where(eq(stockReservations.id, res.id));

    if (remainingQty.gt(0)) {
      const [mainLoc] = await tx
        .select({ id: stockLocations.id })
        .from(stockLocations)
        .where(
          and(
            eq(stockLocations.companyId, companyId),
            eq(stockLocations.warehouseId, res.warehouseId),
            eq(stockLocations.locationType, "main"),
          ),
        )
        .limit(1);
      if (mainLoc) {
        await tx
          .update(stockBalances)
          .set({
            quantityReserved: sql`GREATEST(0, ${stockBalances.quantityReserved} - ${remainingQty.toFixed(4)})`,
            updatedAt: now,
          })
          .where(
            and(
              eq(stockBalances.companyId, companyId),
              eq(stockBalances.warehouseId, res.warehouseId),
              eq(stockBalances.locationId, mainLoc.id),
              eq(stockBalances.itemId, res.itemId),
              res.brandOfferingId
                ? eq(stockBalances.brandOfferingId, res.brandOfferingId)
                : sql`${stockBalances.brandOfferingId} is null`,
            ),
          );
      }
    }
  }

  // Report any open POs carrying unreceived project allocations (short-closed separately on cancellation)
  const openPoRows = await tx
    .select({
      poId: purchaseOrders.id,
      poNumber: purchaseOrders.poNumber,
      status: purchaseOrders.status,
      projectAllocationQty: purchaseOrderLines.projectAllocationQty,
      allocatedReceivedQty: purchaseOrderLines.allocatedReceivedQty,
      shortClosedQuantity: purchaseOrderLines.shortClosedQuantity,
    })
    .from(purchaseOrderLines)
    .innerJoin(purchaseOrders, eq(purchaseOrders.id, purchaseOrderLines.purchaseOrderId))
    .where(
      and(
        eq(purchaseOrders.companyId, companyId),
        eq(purchaseOrders.projectId, projectId),
        inArray(purchaseOrders.status, [
          "draft",
          "pending_approval",
          "approved",
          "issued",
          "partially_delivered",
        ]),
        ne(purchaseOrders.status, "cancelled"),
      ),
    );

  const poOpenMap = new Map<string, { poId: string; poNumber: string; status: string; qty: Decimal }>();
  for (const r of openPoRows) {
    const rem = Decimal.max(
      0,
      new Decimal(r.projectAllocationQty)
        .minus(r.allocatedReceivedQty)
        .minus(r.shortClosedQuantity),
    );
    if (rem.lte("0.0001")) continue;
    const prev = poOpenMap.get(r.poId);
    if (prev) prev.qty = prev.qty.plus(rem);
    else poOpenMap.set(r.poId, { poId: r.poId, poNumber: r.poNumber, status: r.status, qty: rem });
  }
  const openProjectPos: OpenProjectPoSummary[] = Array.from(poOpenMap.values()).map((p) => ({
    poId: p.poId,
    poNumber: p.poNumber,
    status: p.status,
    openAllocatedQty: p.qty.toFixed(4),
  }));

  if (
    cancelledMirsCount > 0 ||
    shortClosedMirsCount > 0 ||
    activeReservations.length > 0
  ) {
    await createAuthRepository(tx).appendAuditEvent({
      companyId,
      actorUserId,
      action: "project.materials.cleanup_executed",
      targetType: "project",
      targetId: projectId,
      requestId: options.requestId ?? `project-cleanup-${projectId}`,
      metadata: {
        mode: options.mode,
        cancelledMirsCount,
        shortClosedMirsCount,
        releasedReservationsCount: activeReservations.length,
        releasedQty: releasedQtyDec.toFixed(4),
        openProjectPoCount: openProjectPos.length,
        leftoverSiteQty: leftoverSiteQtyDec.toFixed(4),
      },
    });
  }

  return {
    cancelledMirsCount,
    shortClosedMirsCount,
    releasedReservationsCount: activeReservations.length,
    releasedQty: releasedQtyDec.toFixed(4),
    leftoverSiteQty: leftoverSiteQtyDec.toFixed(4),
    leftoverSiteItems,
    openProjectPos,
  };
}
