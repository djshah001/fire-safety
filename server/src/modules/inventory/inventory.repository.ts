import { and, asc, desc, eq, ilike, inArray, isNull, or, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { NotFoundError } from "../../core/errors/appError.js";
import {
  warehouses,
  stockLocations,
  stockBalances,
  stockLedgerEntries,
  stockTransfers,
  stockTransferLines,
  stockReservations,
  stockDocuments,
  stockDocumentLines,
  warehouseItemThresholds,
  items,
  itemBrandOfferings,
  brands,
  units,
  users,
  projects,
  goodsReceipts,
  goodsReceiptLines,
  procurementRequisitions,
  purchaseOrderLines,
  purchaseOrders,
  documentCounters,
} from "../../infrastructure/database/schema/index.js";

export type TxOrDb = NodePgDatabase<Record<string, unknown>>;

export type StockLedgerSourceType =
  | "goods_receipt_line"
  | "opening_balance"
  | "transfer_dispatch"
  | "transfer_receipt"
  | "site_issue"
  | "site_return"
  | "adjustment"
  | "dc_dispatch_out"
  | "dc_dispatch_in"
  | "dc_pod_in"
  | "dc_discrepancy_return"
  | "dc_discrepancy_writeoff"
  | "dc_discrepancy_restock"
  | "dc_picking_error_restock"
  | "dc_damaged_return"
  | "site_return_out"
  | "site_return_in"
  | "site_consumption"
  | "site_consumption_reversal"
  | "amc_spare_issue"
  | "amc_spare_return";

export class InventoryRepository {
  constructor(private readonly db: NodePgDatabase<Record<string, unknown>>) {}

  getDb() {
    return this.db;
  }

  async withTransaction<T>(callback: (tx: TxOrDb) => Promise<T>): Promise<T> {
    return this.db.transaction(async (tx) => callback(tx as TxOrDb));
  }

  async allocateDocumentNumber(
    companyId: string,
    documentType: string,
    prefix: string,
    executor: TxOrDb = this.db,
  ): Promise<string> {
    const year = new Date().getFullYear();
    const periodKey = `${year}`;
    const now = new Date();

    const [existingCounter] = await executor
      .select({ nextValue: documentCounters.nextValue })
      .from(documentCounters)
      .where(
        and(
          eq(documentCounters.companyId, companyId),
          eq(documentCounters.documentType, documentType),
          eq(documentCounters.periodKey, periodKey),
        ),
      )
      .for("update");

    let initialMax = 0;
    if (!existingCounter) {
      const pattern = `^${prefix}-${year}-[0-9]+$`;
      const existingMaxQueryByType: Record<string, ReturnType<typeof sql>> = {
        STOCK_DOCUMENT: sql`select coalesce(max(substring(document_number from '[0-9]+$')::int), 0) as max_seq from stock_documents where company_id = ${companyId} and document_number ~ ${pattern}`,
        STOCK_LEDGER_ENTRY: sql`select coalesce(max(substring(entry_number from '[0-9]+$')::int), 0) as max_seq from stock_ledger_entries where company_id = ${companyId} and entry_number ~ ${pattern}`,
        STOCK_TRANSFER: sql`select coalesce(max(substring(transfer_number from '[0-9]+$')::int), 0) as max_seq from stock_transfers where company_id = ${companyId} and transfer_number ~ ${pattern}`,
        STOCK_RESERVATION: sql`select coalesce(max(substring(reservation_number from '[0-9]+$')::int), 0) as max_seq from stock_reservations where company_id = ${companyId} and reservation_number ~ ${pattern}`,
      };
      const query = existingMaxQueryByType[documentType];
      if (query && typeof (executor as { execute?: unknown }).execute === "function") {
        const res = await executor.execute(query);
        const maxSeq = Number((res.rows?.[0] as { max_seq?: unknown } | undefined)?.max_seq ?? 0);
        if (Number.isFinite(maxSeq) && maxSeq > 0) {
          initialMax = maxSeq;
        }
      }
    }

    const startNext = Math.max(2, initialMax + 2);
    const [counter] = await executor
      .insert(documentCounters)
      .values({
        companyId,
        documentType,
        periodKey,
        nextValue: startNext,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [
          documentCounters.companyId,
          documentCounters.documentType,
          documentCounters.periodKey,
        ],
        set: {
          nextValue: sql`${documentCounters.nextValue} + 1`,
          updatedAt: now,
        },
      })
      .returning({ allocated: sql<number>`${documentCounters.nextValue} - 1` });

    if (!counter) {
      throw new Error(`Failed to allocate document number for ${documentType}`);
    }

    const seq = String(counter.allocated).padStart(5, "0");
    return `${prefix}-${year}-${seq}`;
  }

  async allocateGrnNumber(
    companyId: string,
    executor: TxOrDb = this.db,
    now: Date = new Date(),
  ): Promise<string> {
    const periodKey = String(now.getUTCFullYear());
    const [counter] = await executor
      .insert(documentCounters)
      .values({
        companyId,
        documentType: "GRN",
        periodKey,
        nextValue: 2,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [
          documentCounters.companyId,
          documentCounters.documentType,
          documentCounters.periodKey,
        ],
        set: { nextValue: sql`${documentCounters.nextValue} + 1`, updatedAt: now },
      })
      .returning({ allocated: sql<number>`${documentCounters.nextValue} - 1` });

    if (!counter) {
      throw new Error("Failed to allocate GRN number");
    }
    return `GRN-${periodKey}-${String(counter.allocated).padStart(4, "0")}`;
  }

  async resolveProjectSiteWarehouseId(
    companyId: string,
    projectId: string,
    executor: TxOrDb = this.db,
  ): Promise<string> {
    const existingSiteWh = await executor
      .select({ warehouseId: stockLocations.warehouseId })
      .from(stockLocations)
      .innerJoin(warehouses, eq(warehouses.id, stockLocations.warehouseId))
      .where(
        and(
          eq(stockLocations.companyId, companyId),
          eq(stockLocations.locationType, "site"),
          eq(stockLocations.projectId, projectId),
          eq(stockLocations.isActive, 1),
          eq(warehouses.isActive, 1),
        ),
      )
      .orderBy(asc(warehouses.createdAt))
      .limit(1);
    if (existingSiteWh[0]?.warehouseId) {
      return existingSiteWh[0].warehouseId;
    }

    const activeWh = await executor
      .select({ id: warehouses.id, warehouseType: warehouses.warehouseType })
      .from(warehouses)
      .where(and(eq(warehouses.companyId, companyId), eq(warehouses.isActive, 1)))
      .orderBy(
        sql`case when ${warehouses.warehouseType} = 'central_warehouse' then 0 when ${warehouses.warehouseType} = 'regional_depot' then 1 else 2 end`,
        asc(warehouses.createdAt),
      )
      .limit(1);
    if (!activeWh[0]?.id) {
      throw new NotFoundError(
        "No active warehouse exists to anchor project SITE stock balance.",
      );
    }
    return activeWh[0].id;
  }

  async listWarehouses(
    companyId: string,
    params?: { includeInactive?: boolean },
  ) {
    const conditions = [eq(warehouses.companyId, companyId)];
    if (!params?.includeInactive) {
      conditions.push(eq(warehouses.isActive, 1));
    }

    return this.db
      .select({
        id: warehouses.id,
        code: warehouses.code,
        name: warehouses.name,
        warehouseType: warehouses.warehouseType,
        projectId: warehouses.projectId,
        projectTitle: projects.title,
        addressLine1: warehouses.addressLine1,
        city: warehouses.city,
        state: warehouses.state,
        postalCode: warehouses.postalCode,
        inChargeUserId: warehouses.inChargeUserId,
        inChargeUserName: users.name,
        isActive: warehouses.isActive,
        createdAt: warehouses.createdAt,
        updatedAt: warehouses.updatedAt,
      })
      .from(warehouses)
      .leftJoin(users, eq(warehouses.inChargeUserId, users.id))
      .leftJoin(projects, eq(warehouses.projectId, projects.id))
      .where(and(...conditions))
      .orderBy(warehouses.code);
  }

  async getWarehouseById(
    companyId: string,
    id: string,
    executor: TxOrDb = this.db,
  ) {
    const rows = await executor
      .select()
      .from(warehouses)
      .where(and(eq(warehouses.companyId, companyId), eq(warehouses.id, id)))
      .limit(1);
    return rows[0] || null;
  }

  async getWarehouseByCode(
    companyId: string,
    code: string,
    executor: TxOrDb = this.db,
  ) {
    const rows = await executor
      .select()
      .from(warehouses)
      .where(
        and(eq(warehouses.companyId, companyId), eq(warehouses.code, code)),
      )
      .limit(1);
    return rows[0] || null;
  }

  async createWarehouse(
    data: {
      companyId: string;
      code: string;
      name: string;
      warehouseType:
        | "central_warehouse"
        | "regional_depot"
        | "project_site_store";
      projectId?: string | null;
      addressLine1: string;
      city: string;
      state: string;
      postalCode?: string | null;
      inChargeUserId?: string | null;
    },
    executor: TxOrDb = this.db,
  ) {
    const [row] = await executor.insert(warehouses).values(data).returning();
    if (row) {
      await this.ensureWarehouseSystemLocations(
        data.companyId,
        row.id,
        executor,
      );
    }
    return row;
  }

  async ensureWarehouseSystemLocations(
    companyId: string,
    warehouseId: string,
    executor: TxOrDb = this.db,
  ) {
    await executor
      .insert(stockLocations)
      .values([
        {
          companyId,
          warehouseId,
          code: "MAIN",
          name: "Main Store",
          locationType: "main",
          projectId: null,
        },
        {
          companyId,
          warehouseId,
          code: "IN_TRANSIT",
          name: "In Transit",
          locationType: "in_transit",
          projectId: null,
        },
        {
          companyId,
          warehouseId,
          code: "IN_TRANSIT_RETURN",
          name: "In Transit Return",
          locationType: "in_transit_return",
          projectId: null,
        },
      ])
      .onConflictDoNothing({
        target: [stockLocations.warehouseId, stockLocations.code],
      });

    const rows = await executor
      .select()
      .from(stockLocations)
      .where(
        and(
          eq(stockLocations.warehouseId, warehouseId),
          inArray(stockLocations.code, ["MAIN", "IN_TRANSIT", "IN_TRANSIT_RETURN"]),
        ),
      );

    const mainLocation = rows.find((loc) => loc.code === "MAIN");
    const inTransitLocation = rows.find((loc) => loc.code === "IN_TRANSIT");
    const inTransitReturnLocation = rows.find((loc) => loc.code === "IN_TRANSIT_RETURN");
    if (!mainLocation || !inTransitLocation) {
      throw new Error(
        `Failed to ensure system locations for warehouse ${warehouseId}`,
      );
    }
    return { mainLocation, inTransitLocation, inTransitReturnLocation: inTransitReturnLocation ?? null };
  }

  async ensureQuarantineLocation(
    companyId: string,
    warehouseId: string,
    executor: TxOrDb = this.db,
  ) {
    const existing = await executor
      .select()
      .from(stockLocations)
      .where(
        and(
          eq(stockLocations.warehouseId, warehouseId),
          eq(stockLocations.locationType, "discrepancy_quarantine"),
        ),
      )
      .limit(1);
    if (existing[0]) {
      return existing[0];
    }

    await executor
      .insert(stockLocations)
      .values({
        companyId,
        warehouseId,
        code: "DISCREPANCY_QUARANTINE",
        name: "Discrepancy Quarantine",
        locationType: "discrepancy_quarantine",
        projectId: null,
      })
      .onConflictDoNothing({
        target: [stockLocations.warehouseId, stockLocations.code],
      });

    const [created] = await executor
      .select()
      .from(stockLocations)
      .where(
        and(
          eq(stockLocations.warehouseId, warehouseId),
          eq(stockLocations.locationType, "discrepancy_quarantine"),
        ),
      )
      .limit(1);
    if (!created) {
      throw new Error(`Failed to ensure discrepancy_quarantine location for warehouse ${warehouseId}`);
    }
    return created;
  }

  async ensureDamagedLocation(
    companyId: string,
    warehouseId: string,
    executor: TxOrDb = this.db,
  ) {
    const existing = await executor
      .select()
      .from(stockLocations)
      .where(
        and(
          eq(stockLocations.warehouseId, warehouseId),
          eq(stockLocations.locationType, "damaged"),
        ),
      )
      .limit(1);
    if (existing[0]) {
      return existing[0];
    }

    await executor
      .insert(stockLocations)
      .values({
        companyId,
        warehouseId,
        code: "DAMAGED",
        name: "Damaged / Quarantine Store",
        locationType: "damaged",
        projectId: null,
      })
      .onConflictDoNothing({
        target: [stockLocations.warehouseId, stockLocations.code],
      });

    const [created] = await executor
      .select()
      .from(stockLocations)
      .where(
        and(
          eq(stockLocations.warehouseId, warehouseId),
          eq(stockLocations.locationType, "damaged"),
        ),
      )
      .limit(1);
    if (!created) {
      throw new Error(`Failed to ensure damaged location for warehouse ${warehouseId}`);
    }
    return created;
  }

  async ensureProjectSiteLocation(
    companyId: string,
    warehouseId: string,
    projectId: string,
    executor: TxOrDb = this.db,
  ) {
    const existing = await executor
      .select()
      .from(stockLocations)
      .where(
        and(
          eq(stockLocations.warehouseId, warehouseId),
          eq(stockLocations.locationType, "site"),
          eq(stockLocations.projectId, projectId),
        ),
      )
      .limit(1);
    if (existing[0]) {
      return existing[0];
    }

    await executor
      .insert(stockLocations)
      .values({
        companyId,
        warehouseId,
        code: `SITE-${projectId}`,
        name: `Site (${projectId.slice(0, 8)})`,
        locationType: "site",
        projectId,
      })
      .onConflictDoNothing();

    const rows = await executor
      .select()
      .from(stockLocations)
      .where(
        and(
          eq(stockLocations.warehouseId, warehouseId),
          eq(stockLocations.locationType, "site"),
          eq(stockLocations.projectId, projectId),
        ),
      )
      .limit(1);

    if (!rows[0]) {
      throw new Error(
        `Failed to ensure site location for project ${projectId}`,
      );
    }
    return rows[0];
  }

  async updateWarehouse(
    companyId: string,
    id: string,
    data: Partial<{
      name: string;
      addressLine1: string;
      city: string;
      state: string;
      postalCode: string | null;
      inChargeUserId: string | null;
      isActive: number;
    }>,
    executor: TxOrDb = this.db,
  ) {
    const [row] = await executor
      .update(warehouses)
      .set({
        ...data,
        updatedAt: new Date(),
        rowVersion: sql`${warehouses.rowVersion} + 1`,
      })
      .where(and(eq(warehouses.companyId, companyId), eq(warehouses.id, id)))
      .returning();
    return row || null;
  }

  async listStockBalances(
    companyId: string,
    params?: {
      warehouseId?: string;
      locationId?: string;
      locationType?: "main" | "in_transit" | "site" | "staging";
      projectId?: string;
      brandOfferingId?: string | null;
      search?: string;
      categoryId?: string;
      limit?: number;
      offset?: number;
    },
  ) {
    const conditions = [eq(stockBalances.companyId, companyId)];
    if (params?.warehouseId) {
      conditions.push(eq(stockBalances.warehouseId, params.warehouseId));
    }
    if (params?.locationId) {
      conditions.push(eq(stockBalances.locationId, params.locationId));
    }
    if (params?.locationType) {
      conditions.push(eq(stockLocations.locationType, params.locationType));
    }
    if (params?.projectId) {
      conditions.push(eq(stockLocations.projectId, params.projectId));
    }
    if (params && "brandOfferingId" in params) {
      conditions.push(
        params.brandOfferingId
          ? eq(stockBalances.brandOfferingId, params.brandOfferingId)
          : isNull(stockBalances.brandOfferingId),
      );
    }
    if (params?.categoryId) {
      conditions.push(eq(items.categoryId, params.categoryId));
    }
    if (params?.search) {
      conditions.push(
        or(
          ilike(items.code, `%${params.search}%`),
          ilike(items.name, `%${params.search}%`),
          ilike(warehouses.name, `%${params.search}%`),
          ilike(brands.name, `%${params.search}%`),
        )!,
      );
    }

    const query = this.db
      .select({
        id: stockBalances.id,
        warehouseId: stockBalances.warehouseId,
        warehouseCode: warehouses.code,
        warehouseName: warehouses.name,
        warehouseType: warehouses.warehouseType,
        locationId: stockBalances.locationId,
        locationCode: stockLocations.code,
        locationName: stockLocations.name,
        locationType: stockLocations.locationType,
        projectId: stockLocations.projectId,
        itemId: stockBalances.itemId,
        itemCode: items.code,
        itemName: items.name,
        brandOfferingId: stockBalances.brandOfferingId,
        brandName: brands.name,
        manufacturerModel: itemBrandOfferings.manufacturerModel,
        unitId: items.unitId,
        unitSymbol: units.symbol,
        quantityOnHand: stockBalances.quantityOnHand,
        quantityReserved: stockBalances.quantityReserved,
        quantityAvailable: sql<string>`(${stockBalances.quantityOnHand} - ${stockBalances.quantityReserved})::numeric(18,4)`,
        minStock: sql<string | null>`${warehouseItemThresholds.minStock}`,
        maxStock: sql<string | null>`${warehouseItemThresholds.maxStock}`,
        lowStockAlertActive: sql<boolean>`coalesce(${warehouseItemThresholds.lowStockAlertActive}, false)`,
        inTransitQty: sql<string>`coalesce((
          select sum(sb_transit.quantity_on_hand)::numeric(18,4)
          from stock_balances sb_transit
          inner join stock_locations sl_transit on sl_transit.id = sb_transit.location_id
          where sb_transit.company_id = ${stockBalances.companyId}
            and sb_transit.warehouse_id = ${stockBalances.warehouseId}
            and sb_transit.item_id = ${stockBalances.itemId}
            and coalesce(sb_transit.brand_offering_id, '00000000-0000-0000-0000-000000000000') = coalesce(${stockBalances.brandOfferingId}, '00000000-0000-0000-0000-000000000000')
            and sl_transit.location_type = 'in_transit'
        ), 0)::numeric(18,4)`,
        lastMovementAt: stockBalances.lastMovementAt,
        updatedAt: stockBalances.updatedAt,
      })
      .from(stockBalances)
      .innerJoin(warehouses, eq(stockBalances.warehouseId, warehouses.id))
      .innerJoin(
        stockLocations,
        eq(stockBalances.locationId, stockLocations.id),
      )
      .innerJoin(items, eq(stockBalances.itemId, items.id))
      .innerJoin(units, eq(items.unitId, units.id))
      .leftJoin(
        itemBrandOfferings,
        eq(stockBalances.brandOfferingId, itemBrandOfferings.id),
      )
      .leftJoin(brands, eq(itemBrandOfferings.brandId, brands.id))
      .leftJoin(
        warehouseItemThresholds,
        and(
          eq(warehouseItemThresholds.companyId, stockBalances.companyId),
          eq(warehouseItemThresholds.warehouseId, stockBalances.warehouseId),
          eq(warehouseItemThresholds.itemId, stockBalances.itemId),
          sql`coalesce(${warehouseItemThresholds.brandOfferingId}, '00000000-0000-0000-0000-000000000000') = coalesce(${stockBalances.brandOfferingId}, '00000000-0000-0000-0000-000000000000')`,
        ),
      )
      .where(and(...conditions))
      .orderBy(warehouses.code, stockLocations.code, items.code);

    if (params?.limit) {
      query.limit(params.limit);
    }
    if (params?.offset) {
      query.offset(params.offset);
    }

    return query;
  }

  async getStockBalanceForUpdate(
    warehouseId: string,
    itemId: string,
    executor: TxOrDb = this.db,
    options?: { locationId?: string; brandOfferingId?: string | null },
  ) {
    let resolvedLocationId = options?.locationId;
    if (!resolvedLocationId) {
      const [mainLoc] = await executor
        .select({ id: stockLocations.id })
        .from(stockLocations)
        .where(
          and(
            eq(stockLocations.warehouseId, warehouseId),
            eq(stockLocations.locationType, "main"),
          ),
        )
        .limit(1);
      resolvedLocationId = mainLoc?.id;
    }

    if (!resolvedLocationId) {
      throw new NotFoundError(
        `MAIN stock location is missing for warehouse ${warehouseId}.`,
      );
    }

    const conditions = [
      eq(stockBalances.warehouseId, warehouseId),
      eq(stockBalances.locationId, resolvedLocationId),
      eq(stockBalances.itemId, itemId),
      options?.brandOfferingId
        ? eq(stockBalances.brandOfferingId, options.brandOfferingId)
        : isNull(stockBalances.brandOfferingId),
    ];

    const rows = await executor
      .select()
      .from(stockBalances)
      .where(and(...conditions))
      .for("update");
    return rows[0] || null;
  }

  async ensureStockBalance(
    companyId: string,
    warehouseId: string,
    itemId: string,
    executor: TxOrDb = this.db,
    options?: { locationId?: string; brandOfferingId?: string | null },
  ) {
    const locationId =
      options?.locationId ??
      (
        await this.ensureWarehouseSystemLocations(
          companyId,
          warehouseId,
          executor,
        )
      ).mainLocation.id;
    const brandOfferingId = options?.brandOfferingId ?? null;

    if (typeof (executor as { execute?: unknown }).execute === "function") {
      const upserted = await executor.execute(sql`
        insert into stock_balances (
          company_id, warehouse_id, location_id, item_id, brand_offering_id,
          quantity_on_hand, quantity_reserved, created_at, updated_at
        ) values (
          ${companyId}, ${warehouseId}, ${locationId}, ${itemId}, ${brandOfferingId},
          '0.0000', '0.0000', now(), now()
        )
        on conflict (
          company_id,
          warehouse_id,
          location_id,
          item_id,
          coalesce(brand_offering_id, '00000000-0000-0000-0000-000000000000')
        )
        do update set updated_at = stock_balances.updated_at
        returning
          id,
          company_id as "companyId",
          warehouse_id as "warehouseId",
          location_id as "locationId",
          item_id as "itemId",
          brand_offering_id as "brandOfferingId",
          quantity_on_hand as "quantityOnHand",
          quantity_reserved as "quantityReserved",
          last_movement_at as "lastMovementAt",
          row_version as "rowVersion",
          created_at as "createdAt",
          updated_at as "updatedAt"
      `);
      const row = upserted.rows?.[0] as typeof stockBalances.$inferSelect | undefined;
      if (row) return row;
    }

    const [row] = await executor
      .insert(stockBalances)
      .values({
        companyId,
        warehouseId,
        locationId,
        itemId,
        brandOfferingId,
        quantityOnHand: "0.0000",
        quantityReserved: "0.0000",
      })
      .onConflictDoNothing()
      .returning();

    if (row) return row;
    return this.getStockBalanceForUpdate(warehouseId, itemId, executor, {
      locationId,
      brandOfferingId,
    });
  }

  async updateStockBalanceQuantities(
    id: string,
    newQuantityOnHand: string,
    newQuantityReserved: string,
    executor: TxOrDb = this.db,
  ) {
    const [row] = await executor
      .update(stockBalances)
      .set({
        quantityOnHand: newQuantityOnHand,
        quantityReserved: newQuantityReserved,
        lastMovementAt: new Date(),
        updatedAt: new Date(),
        rowVersion: sql`${stockBalances.rowVersion} + 1`,
      })
      .where(eq(stockBalances.id, id))
      .returning();
    return row;
  }

  async createStockLedgerEntry(
    data: {
      companyId: string;
      entryNumber: string;
      postingDate: Date;
      sourceType: StockLedgerSourceType;
      sourceId: string;
      sourceReference: string;
      warehouseId: string;
      locationId: string;
      itemId: string;
      brandOfferingId?: string | null;
      direction: "in" | "out";
      quantity: string;
      balanceBefore: string;
      balanceAfter: string;
      unitCost?: string | null;
      notes?: string | null;
      postedByUserId: string;
    },
    executor: TxOrDb = this.db,
  ) {
    const [row] = await executor
      .insert(stockLedgerEntries)
      .values({
        ...data,
        brandOfferingId: data.brandOfferingId ?? null,
      })
      .returning();
    return row;
  }

  async findLedgerEntryBySource(
    companyId: string,
    sourceType: StockLedgerSourceType,
    sourceId: string,
    warehouseId: string,
    direction: "in" | "out",
    executor: TxOrDb = this.db,
    options?: {
      locationId?: string;
      itemId?: string;
      brandOfferingId?: string | null;
    },
  ) {
    const conditions = [
      eq(stockLedgerEntries.companyId, companyId),
      eq(stockLedgerEntries.sourceType, sourceType),
      eq(stockLedgerEntries.sourceId, sourceId),
      eq(stockLedgerEntries.warehouseId, warehouseId),
      eq(stockLedgerEntries.direction, direction),
    ];
    if (options?.locationId) {
      conditions.push(eq(stockLedgerEntries.locationId, options.locationId));
    }
    if (options?.itemId) {
      conditions.push(eq(stockLedgerEntries.itemId, options.itemId));
    }
    if (options && "brandOfferingId" in options) {
      conditions.push(
        options.brandOfferingId
          ? eq(stockLedgerEntries.brandOfferingId, options.brandOfferingId)
          : isNull(stockLedgerEntries.brandOfferingId),
      );
    }

    const rows = await executor
      .select()
      .from(stockLedgerEntries)
      .where(and(...conditions))
      .limit(1);
    return rows[0] || null;
  }

  async listStockLedger(
    companyId: string,
    params?: {
      warehouseId?: string;
      locationId?: string;
      itemId?: string;
      sourceType?: string;
      limit?: number;
      offset?: number;
    },
  ) {
    const conditions = [eq(stockLedgerEntries.companyId, companyId)];
    if (params?.warehouseId) {
      conditions.push(eq(stockLedgerEntries.warehouseId, params.warehouseId));
    }
    if (params?.locationId) {
      conditions.push(eq(stockLedgerEntries.locationId, params.locationId));
    }
    if (params?.itemId) {
      conditions.push(eq(stockLedgerEntries.itemId, params.itemId));
    }
    if (params?.sourceType) {
      conditions.push(
        eq(
          stockLedgerEntries.sourceType,
          params.sourceType as StockLedgerSourceType,
        ),
      );
    }

    const query = this.db
      .select({
        id: stockLedgerEntries.id,
        entryNumber: stockLedgerEntries.entryNumber,
        postingDate: stockLedgerEntries.postingDate,
        sourceType: stockLedgerEntries.sourceType,
        sourceId: stockLedgerEntries.sourceId,
        sourceReference: stockLedgerEntries.sourceReference,
        warehouseId: stockLedgerEntries.warehouseId,
        warehouseCode: warehouses.code,
        warehouseName: warehouses.name,
        locationId: stockLedgerEntries.locationId,
        locationCode: stockLocations.code,
        locationType: stockLocations.locationType,
        itemId: stockLedgerEntries.itemId,
        itemCode: items.code,
        itemName: items.name,
        brandOfferingId: stockLedgerEntries.brandOfferingId,
        brandName: brands.name,
        manufacturerModel: itemBrandOfferings.manufacturerModel,
        unitSymbol: units.symbol,
        direction: stockLedgerEntries.direction,
        quantity: stockLedgerEntries.quantity,
        balanceBefore: stockLedgerEntries.balanceBefore,
        balanceAfter: stockLedgerEntries.balanceAfter,
        unitCost: stockLedgerEntries.unitCost,
        notes: stockLedgerEntries.notes,
        postedByUserId: stockLedgerEntries.postedByUserId,
        postedByUserName: users.name,
        createdAt: stockLedgerEntries.createdAt,
      })
      .from(stockLedgerEntries)
      .innerJoin(warehouses, eq(stockLedgerEntries.warehouseId, warehouses.id))
      .innerJoin(
        stockLocations,
        eq(stockLedgerEntries.locationId, stockLocations.id),
      )
      .innerJoin(items, eq(stockLedgerEntries.itemId, items.id))
      .innerJoin(units, eq(items.unitId, units.id))
      .innerJoin(users, eq(stockLedgerEntries.postedByUserId, users.id))
      .leftJoin(
        itemBrandOfferings,
        eq(stockLedgerEntries.brandOfferingId, itemBrandOfferings.id),
      )
      .leftJoin(brands, eq(itemBrandOfferings.brandId, brands.id))
      .where(and(...conditions))
      .orderBy(
        desc(stockLedgerEntries.postingDate),
        desc(stockLedgerEntries.createdAt),
      );

    if (params?.limit) {
      query.limit(params.limit);
    }
    if (params?.offset) {
      query.offset(params.offset);
    }

    return query;
  }

  async getGoodsReceiptLineForPosting(
    companyId: string,
    goodsReceiptLineId: string,
    executor: TxOrDb = this.db,
  ) {
    const rows = await executor
      .select({
        lineId: goodsReceiptLines.id,
        goodsReceiptId: goodsReceipts.id,
        grnNumber: goodsReceipts.grnNumber,
        grnStatus: goodsReceipts.status,
        vendorChallanNumber: goodsReceipts.vendorChallanNumber,
        vendorChallanDate: goodsReceipts.vendorChallanDate,
        lineNumber: goodsReceiptLines.lineNumber,
        deliveredQuantity: goodsReceiptLines.deliveredQuantity,
        acceptedQuantity: goodsReceiptLines.acceptedQuantity,
        rejectedQuantity: goodsReceiptLines.rejectedQuantity,
        purchaseOrderId: purchaseOrders.id,
        poNumber: purchaseOrders.poNumber,
        poProjectId: purchaseOrders.projectId,
        poRequestCategory: procurementRequisitions.requestCategory,
        poLineId: purchaseOrderLines.id,
        poLineQuotationLineId: purchaseOrderLines.quotationLineId,
        itemId: purchaseOrderLines.itemId,
        brandOfferingId: purchaseOrderLines.brandOfferingId,
        projectAllocationQty: purchaseOrderLines.projectAllocationQty,
        storeReplenishmentQty: purchaseOrderLines.storeReplenishmentQty,
        allocatedReceivedQty: purchaseOrderLines.allocatedReceivedQty,
        storeReceivedQty: purchaseOrderLines.storeReceivedQty,
        destinationType: purchaseOrderLines.destinationType,
        itemCode: purchaseOrderLines.itemCodeSnapshot,
        itemName: purchaseOrderLines.itemNameSnapshot,
        unitRate: purchaseOrderLines.unitRate,
      })
      .from(goodsReceiptLines)
      .innerJoin(
        goodsReceipts,
        eq(goodsReceiptLines.goodsReceiptId, goodsReceipts.id),
      )
      .innerJoin(
        purchaseOrderLines,
        eq(goodsReceiptLines.purchaseOrderLineId, purchaseOrderLines.id),
      )
      .innerJoin(
        purchaseOrders,
        eq(purchaseOrderLines.purchaseOrderId, purchaseOrders.id),
      )
      .leftJoin(
        procurementRequisitions,
        eq(procurementRequisitions.id, purchaseOrders.requisitionId),
      )
      .where(
        and(
          eq(goodsReceiptLines.companyId, companyId),
          eq(goodsReceiptLines.id, goodsReceiptLineId),
        ),
      )
      .limit(1);

    return rows[0] || null;
  }

  async createStockTransfer(
    data: {
      companyId: string;
      transferNumber: string;
      sourceWarehouseId: string;
      destinationWarehouseId: string;
      projectId?: string | null;
      challanNumber?: string | null;
      vehicleNumber?: string | null;
      transporterName?: string | null;
      notes?: string | null;
    },
    executor: TxOrDb = this.db,
  ) {
    const [row] = await executor
      .insert(stockTransfers)
      .values(data)
      .returning();
    return row;
  }

  async createStockTransferLines(
    lines: Array<{
      companyId: string;
      transferId: string;
      lineNumber: number;
      itemId: string;
      brandOfferingId?: string | null;
      dispatchedQuantity: string;
      notes?: string | null;
    }>,
    executor: TxOrDb = this.db,
  ) {
    return executor
      .insert(stockTransferLines)
      .values(
        lines.map((l) => ({
          ...l,
          brandOfferingId: l.brandOfferingId ?? null,
        })),
      )
      .returning();
  }

  async getStockTransferById(
    companyId: string,
    id: string,
    executor: TxOrDb = this.db,
  ) {
    const rows = await executor
      .select({
        id: stockTransfers.id,
        transferNumber: stockTransfers.transferNumber,
        status: stockTransfers.status,
        sourceWarehouseId: stockTransfers.sourceWarehouseId,
        sourceWarehouseName: warehouses.name,
        destinationWarehouseId: stockTransfers.destinationWarehouseId,
        projectId: stockTransfers.projectId,
        challanNumber: stockTransfers.challanNumber,
        vehicleNumber: stockTransfers.vehicleNumber,
        transporterName: stockTransfers.transporterName,
        dispatchedAt: stockTransfers.dispatchedAt,
        dispatchedByUserId: stockTransfers.dispatchedByUserId,
        receivedAt: stockTransfers.receivedAt,
        receivedByUserId: stockTransfers.receivedByUserId,
        notes: stockTransfers.notes,
        rowVersion: stockTransfers.rowVersion,
        createdAt: stockTransfers.createdAt,
        updatedAt: stockTransfers.updatedAt,
      })
      .from(stockTransfers)
      .innerJoin(
        warehouses,
        eq(stockTransfers.sourceWarehouseId, warehouses.id),
      )
      .where(
        and(eq(stockTransfers.companyId, companyId), eq(stockTransfers.id, id)),
      )
      .limit(1);

    if (!rows[0]) return null;

    const dest = await executor
      .select({ name: warehouses.name })
      .from(warehouses)
      .where(eq(warehouses.id, rows[0].destinationWarehouseId))
      .limit(1);

    const lines = await executor
      .select({
        id: stockTransferLines.id,
        lineNumber: stockTransferLines.lineNumber,
        itemId: stockTransferLines.itemId,
        itemCode: items.code,
        itemName: items.name,
        brandOfferingId: stockTransferLines.brandOfferingId,
        brandName: brands.name,
        manufacturerModel: itemBrandOfferings.manufacturerModel,
        unitSymbol: units.symbol,
        dispatchedQuantity: stockTransferLines.dispatchedQuantity,
        receivedQuantity: stockTransferLines.receivedQuantity,
        notes: stockTransferLines.notes,
      })
      .from(stockTransferLines)
      .innerJoin(items, eq(stockTransferLines.itemId, items.id))
      .innerJoin(units, eq(items.unitId, units.id))
      .leftJoin(
        itemBrandOfferings,
        eq(stockTransferLines.brandOfferingId, itemBrandOfferings.id),
      )
      .leftJoin(brands, eq(itemBrandOfferings.brandId, brands.id))
      .where(eq(stockTransferLines.transferId, id))
      .orderBy(stockTransferLines.lineNumber);

    return {
      ...rows[0],
      destinationWarehouseName: dest[0]?.name || "Unknown",
      lines,
    };
  }

  async listStockTransfers(companyId: string, params?: { status?: string }) {
    const conditions = [eq(stockTransfers.companyId, companyId)];
    if (params?.status) {
      conditions.push(eq(stockTransfers.status, params.status as any));
    }

    const rows = await this.db
      .select({
        id: stockTransfers.id,
        transferNumber: stockTransfers.transferNumber,
        status: stockTransfers.status,
        sourceWarehouseId: stockTransfers.sourceWarehouseId,
        sourceWarehouseCode: warehouses.code,
        sourceWarehouseName: warehouses.name,
        destinationWarehouseId: stockTransfers.destinationWarehouseId,
        projectId: stockTransfers.projectId,
        projectTitle: projects.title,
        challanNumber: stockTransfers.challanNumber,
        vehicleNumber: stockTransfers.vehicleNumber,
        dispatchedAt: stockTransfers.dispatchedAt,
        receivedAt: stockTransfers.receivedAt,
        createdAt: stockTransfers.createdAt,
      })
      .from(stockTransfers)
      .innerJoin(
        warehouses,
        eq(stockTransfers.sourceWarehouseId, warehouses.id),
      )
      .leftJoin(projects, eq(stockTransfers.projectId, projects.id))
      .where(and(...conditions))
      .orderBy(desc(stockTransfers.createdAt));

    return Promise.all(
      rows.map(async (row) => {
        const [dest] = await this.db
          .select({ code: warehouses.code, name: warehouses.name })
          .from(warehouses)
          .where(eq(warehouses.id, row.destinationWarehouseId))
          .limit(1);
        return {
          ...row,
          destinationWarehouseCode: dest?.code || "",
          destinationWarehouseName: dest?.name || "Unknown",
        };
      }),
    );
  }

  async updateStockTransferStatus(
    id: string,
    data: Partial<{
      status: "draft" | "dispatched" | "received" | "cancelled";
      dispatchedAt: Date;
      dispatchedByUserId: string;
      receivedAt: Date;
      receivedByUserId: string;
    }>,
    executor: TxOrDb = this.db,
  ) {
    const [row] = await executor
      .update(stockTransfers)
      .set({
        ...data,
        updatedAt: new Date(),
        rowVersion: sql`${stockTransfers.rowVersion} + 1`,
      })
      .where(eq(stockTransfers.id, id))
      .returning();
    return row;
  }

  async updateStockTransferLineReceived(
    transferLineId: string,
    receivedQuantity: string,
    executor: TxOrDb = this.db,
  ) {
    const [row] = await executor
      .update(stockTransferLines)
      .set({ receivedQuantity })
      .where(eq(stockTransferLines.id, transferLineId))
      .returning();
    return row;
  }

  async createStockReservation(
    data: {
      companyId: string;
      reservationNumber: string;
      projectId: string;
      boqLineId?: string | null;
      warehouseId: string;
      itemId: string;
      brandOfferingId?: string | null;
      quantityReserved: string;
      reservedByUserId: string;
      notes?: string | null;
    },
    executor: TxOrDb = this.db,
  ) {
    const [row] = await executor
      .insert(stockReservations)
      .values({ ...data, brandOfferingId: data.brandOfferingId ?? null })
      .returning();
    return row;
  }

  async getStockReservationById(
    companyId: string,
    id: string,
    executor: TxOrDb = this.db,
  ) {
    const rows = await executor
      .select()
      .from(stockReservations)
      .where(
        and(
          eq(stockReservations.companyId, companyId),
          eq(stockReservations.id, id),
        ),
      )
      .limit(1);
    return rows[0] || null;
  }

  async updateStockReservationStatus(
    id: string,
    status: "active" | "fulfilled" | "released",
    executor: TxOrDb = this.db,
  ) {
    const [row] = await executor
      .update(stockReservations)
      .set({
        status,
        updatedAt: new Date(),
        rowVersion: sql`${stockReservations.rowVersion} + 1`,
      })
      .where(eq(stockReservations.id, id))
      .returning();
    return row;
  }

  async listStockReservations(
    companyId: string,
    params?: { projectId?: string; status?: string },
  ) {
    const conditions = [eq(stockReservations.companyId, companyId)];
    if (params?.projectId) {
      conditions.push(eq(stockReservations.projectId, params.projectId));
    }
    if (params?.status) {
      conditions.push(eq(stockReservations.status, params.status as any));
    }

    return this.db
      .select({
        id: stockReservations.id,
        reservationNumber: stockReservations.reservationNumber,
        projectId: stockReservations.projectId,
        projectTitle: projects.title,
        warehouseId: stockReservations.warehouseId,
        warehouseCode: warehouses.code,
        warehouseName: warehouses.name,
        itemId: stockReservations.itemId,
        itemCode: items.code,
        itemName: items.name,
        brandOfferingId: stockReservations.brandOfferingId,
        brandName: brands.name,
        manufacturerModel: itemBrandOfferings.manufacturerModel,
        unitSymbol: units.symbol,
        quantityReserved: stockReservations.quantityReserved,
        quantityIssued: stockReservations.quantityIssued,
        status: stockReservations.status,
        reservedByUserId: stockReservations.reservedByUserId,
        reservedByUserName: users.name,
        notes: stockReservations.notes,
        createdAt: stockReservations.createdAt,
      })
      .from(stockReservations)
      .innerJoin(projects, eq(stockReservations.projectId, projects.id))
      .innerJoin(warehouses, eq(stockReservations.warehouseId, warehouses.id))
      .innerJoin(items, eq(stockReservations.itemId, items.id))
      .innerJoin(units, eq(items.unitId, units.id))
      .innerJoin(users, eq(stockReservations.reservedByUserId, users.id))
      .leftJoin(
        itemBrandOfferings,
        eq(stockReservations.brandOfferingId, itemBrandOfferings.id),
      )
      .leftJoin(brands, eq(itemBrandOfferings.brandId, brands.id))
      .where(and(...conditions))
      .orderBy(desc(stockReservations.createdAt));
  }

  async findOpeningStockLedgerHistory(
    companyId: string,
    warehouseId: string,
    locationId: string,
    itemId: string,
    brandOfferingId: string | null,
    executor: TxOrDb = this.db,
  ) {
    return executor
      .select()
      .from(stockLedgerEntries)
      .where(
        and(
          eq(stockLedgerEntries.companyId, companyId),
          eq(stockLedgerEntries.warehouseId, warehouseId),
          eq(stockLedgerEntries.locationId, locationId),
          eq(stockLedgerEntries.itemId, itemId),
          brandOfferingId
            ? eq(stockLedgerEntries.brandOfferingId, brandOfferingId)
            : isNull(stockLedgerEntries.brandOfferingId),
          or(
            eq(stockLedgerEntries.sourceType, "opening_balance"),
            and(
              eq(stockLedgerEntries.sourceType, "adjustment"),
              ilike(stockLedgerEntries.sourceReference, "OPN-ADJ:%"),
            ),
          ),
        ),
      )
      .orderBy(stockLedgerEntries.createdAt);
  }

  async createStockDocument(
    doc: {
      companyId: string;
      documentNumber: string;
      documentType:
        | "opening_balance"
        | "site_issue"
        | "site_return"
        | "adjustment";
      sourceWarehouseId?: string | null;
      destinationWarehouseId?: string | null;
      projectId?: string | null;
      referenceNumber?: string | null;
      documentDate: string;
      notes: string;
      postedAt: Date;
      postedByUserId: string;
      status: "posted";
    },
    lines: Array<{
      companyId: string;
      lineNumber: number;
      itemId: string;
      brandOfferingId?: string | null;
      quantity: string;
      unitRate?: string | null;
      notes?: string | null;
    }>,
    executor: TxOrDb = this.db,
  ) {
    const [header] = await executor
      .insert(stockDocuments)
      .values(doc)
      .returning();
    if (!header) {
      throw new Error("Failed to create stock document");
    }
    const insertedLines = await executor
      .insert(stockDocumentLines)
      .values(lines.map((l) => ({ ...l, stockDocumentId: header.id })))
      .returning();

    return { header, lines: insertedLines };
  }

  async listStockDocuments(
    companyId: string,
    params?: { documentType?: string },
  ) {
    const conditions = [eq(stockDocuments.companyId, companyId)];
    if (params?.documentType) {
      conditions.push(
        eq(stockDocuments.documentType, params.documentType as any),
      );
    }

    return this.db
      .select({
        id: stockDocuments.id,
        documentNumber: stockDocuments.documentNumber,
        documentType: stockDocuments.documentType,
        status: stockDocuments.status,
        sourceWarehouseId: stockDocuments.sourceWarehouseId,
        destinationWarehouseId: stockDocuments.destinationWarehouseId,
        projectId: stockDocuments.projectId,
        projectTitle: projects.title,
        referenceNumber: stockDocuments.referenceNumber,
        documentDate: stockDocuments.documentDate,
        notes: stockDocuments.notes,
        postedAt: stockDocuments.postedAt,
        postedByUserId: stockDocuments.postedByUserId,
        postedByUserName: users.name,
        createdAt: stockDocuments.createdAt,
      })
      .from(stockDocuments)
      .leftJoin(projects, eq(stockDocuments.projectId, projects.id))
      .leftJoin(users, eq(stockDocuments.postedByUserId, users.id))
      .where(and(...conditions))
      .orderBy(desc(stockDocuments.createdAt));
  }
}
