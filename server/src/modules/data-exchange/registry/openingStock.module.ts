import { Decimal } from 'decimal.js';
import { z } from 'zod';
import { hasPermission } from '../../../modules/auth/auth.middleware.js';
import { InventoryRepository, type TxOrDb } from '../../../modules/inventory/inventory.repository.js';
import { InventoryService } from '../../../modules/inventory/inventory.service.js';
import { resolveAllowedWarehouseIds } from '../../../modules/inventory/inventoryScope.js';
import { createAuthRepository } from '../../../modules/auth/auth.repository.js';
import {
  CODE_REGEX,
  DECIMAL_2_REGEX,
  DECIMAL_4_REGEX,
  optionalTrimmedText,
  optionalUppercaseText,
} from '../dataExchange.schema.js';
import { createDataExchangeRepository } from '../dataExchange.repository.js';
import type {
  ColumnDef,
  DataExchangeModuleDefinition,
  PreparedImportAction,
  ValidationErrorEntry,
} from '../dataExchange.types.js';

export const OPENING_UNIT_COST_LOCKED_MESSAGE =
  "Opening unit cost can't be changed by import; use the stock adjustment or revaluation workflow once the valuation policy is confirmed.";

export const openingStockExchangeSchema = z.object({
  itemCode: z
    .string()
    .trim()
    .min(1, 'SKU / Item Code is required.')
    .max(50)
    .regex(CODE_REGEX, 'Use letters, numbers, hyphens, or underscores only.')
    .transform((v) => v.toUpperCase()),
  warehouseCode: z
    .string()
    .trim()
    .min(1, 'Store / Warehouse Code is required.')
    .max(30)
    .regex(CODE_REGEX, 'Use letters, numbers, hyphens, or underscores only.')
    .transform((v) => v.toUpperCase()),
  brandCode: optionalUppercaseText(40).refine(
    (v) => !v || CODE_REGEX.test(v),
    'Brand code must use letters, numbers, hyphens, or underscores only.',
  ),
  quantity: z
    .string()
    .trim()
    .min(1, 'Opening Quantity is required.')
    .regex(DECIMAL_4_REGEX, 'Opening quantity must be a non-negative number (up to 4 decimals).'),
  unitCost: optionalTrimmedText(20).refine(
    (v) => !v || DECIMAL_2_REGEX.test(v),
    'Unit cost must be a non-negative decimal (up to 2 decimals).',
  ),
  notes: optionalTrimmedText(500),
});

export type OpeningStockExchangeInput = z.infer<typeof openingStockExchangeSchema>;

const openingStockColumns: ReadonlyArray<
  ColumnDef<Extract<keyof OpeningStockExchangeInput, string>>
> = [
  {
    field: 'itemCode',
    header: 'SKU / Item Code',
    width: 24,
    required: true,
    textFormat: true,
    dropdownKey: 'items',
    exampleValue: 'FA-PANEL-001',
    description: 'Active item code from Item Master (text format).',
  },
  {
    field: 'warehouseCode',
    header: 'Store / Warehouse Code',
    width: 22,
    required: true,
    textFormat: true,
    dropdownKey: 'warehouses',
    exampleValue: 'WH-MAIN',
    description: 'Active warehouse or store code (text format).',
  },
  {
    field: 'brandCode',
    header: 'Brand Code',
    width: 20,
    textFormat: true,
    dropdownKey: 'brands',
    exampleValue: 'HONEYWELL',
    description: 'Required when item has brand offerings; leave empty otherwise.',
  },
  {
    field: 'quantity',
    header: 'Opening Quantity',
    width: 18,
    required: true,
    numericBounds: { kind: 'decimal', min: 0 },
    exportType: 'number',
    exampleValue: '10.0000',
    description: 'Must be > 0 on first import; >= 0 on re-import reconciliation.',
  },
  {
    field: 'unitCost',
    header: 'Unit Cost',
    width: 16,
    pricingSensitive: true,
    numericBounds: { kind: 'decimal', min: 0 },
    exportType: 'number',
    exampleValue: '25000.00',
    description: 'Accepted only on first opening entry for SKU + Store + Brand.',
  },
  {
    field: 'notes',
    header: 'Notes',
    width: 34,
    exampleValue: 'Physical stock count baseline',
  },
];

const columnByField = new Map(openingStockColumns.map((c) => [c.field, c]));

export const openingStockExportFilterSchema = z.object({
  warehouseId: z.string().uuid().optional(),
  locationType: z.enum(['main', 'in_transit', 'site', 'staging']).optional(),
  categoryId: z.string().uuid().optional(),
  search: z.string().trim().max(120).optional(),
});

type ResolvedOpeningStockMeta = {
  warehouseId: string;
  itemId: string;
  brandOfferingId: string | null;
  includePricing: boolean;
  isNoOp: boolean;
};

const resolvedMetaSymbol = Symbol('openingStockMeta');

type PreparedOpeningStock = PreparedImportAction<OpeningStockExchangeInput> & {
  [resolvedMetaSymbol]?: ResolvedOpeningStockMeta;
};

export const openingStockDataExchangeModule: DataExchangeModuleDefinition<
  typeof openingStockExchangeSchema,
  typeof openingStockExportFilterSchema
> = {
  moduleKey: 'opening-stock',
  moduleGate: 'inventory',
  displayName: 'Opening Stock Balances',
  sheetName: 'Opening Stock',
  fileNamePrefix: 'opening-stock',
  uniqueKeyLabel: 'SKU + Store + Brand',
  exportPermission: 'inventory.opening_stock.export',
  importPermission: 'inventory.opening_stock.import',
  importPricingPermission: 'inventory.adjustment.manage',
  hasPricingGrant: (principal) =>
    hasPermission(principal, 'inventory.adjustment.manage') ||
    hasPermission(principal, 'procurement.item_rate.manage') ||
    hasPermission(principal, 'finance.pnl.read') ||
    hasPermission(principal, 'finance.export.execute'),
  importSchema: openingStockExchangeSchema,
  exportFilterSchema: openingStockExportFilterSchema,
  columns: openingStockColumns,

  async loadLookups(executor, companyId, principal) {
    const repo = createDataExchangeRepository(executor);
    const allowedWarehouseIds = principal
      ? await resolveAllowedWarehouseIds(executor, principal)
      : null;
    const data = await repo.loadOpeningStockDropdownLookups(companyId, allowedWarehouseIds);
    return {
      items: data.items.map((i) => i.code),
      warehouses: data.warehouses.map((w) => w.code),
      brands: data.brands.map((b) => b.code),
    };
  },

  async validateBatch(executor, principal, rows, options) {
    const errors: ValidationErrorEntry[] = [];
    const schemaValid: Array<{ rowNumber: number; parsed: OpeningStockExchangeInput; rawValues: Record<string, string | null> }> = [];

    const pushErr = (
      rowNumber: number,
      field: Extract<keyof OpeningStockExchangeInput, string>,
      value: string | null,
      message: string,
    ) => {
      errors.push({
        rowNumber,
        column: columnByField.get(field)?.header ?? field,
        field,
        value,
        message,
      });
    };

    for (const row of rows) {
      const parsed = openingStockExchangeSchema.safeParse(row.rawValues);
      if (!parsed.success) {
        for (const issue of parsed.error.issues) {
          const field = String(issue.path[0] ?? 'itemCode') as Extract<
            keyof OpeningStockExchangeInput,
            string
          >;
          pushErr(row.rowNumber, field, row.rawValues[field] ?? null, issue.message);
        }
        continue;
      }
      schemaValid.push({ rowNumber: row.rowNumber, parsed: parsed.data, rawValues: row.rawValues });
    }

    const keyOccurrences = new Map<string, number[]>();
    for (const item of schemaValid) {
      const compositeKey = `${item.parsed.itemCode}::${item.parsed.warehouseCode}::${item.parsed.brandCode ?? ''}`;
      const list = keyOccurrences.get(compositeKey) ?? [];
      list.push(item.rowNumber);
      keyOccurrences.set(compositeKey, list);
    }

    const duplicateRows = new Set<number>();
    for (const [compositeKey, rowNumbers] of keyOccurrences.entries()) {
      if (rowNumbers.length > 1) {
        for (const rowNum of rowNumbers) {
          duplicateRows.add(rowNum);
          pushErr(
            rowNum,
            'itemCode',
            compositeKey,
            `Duplicate SKU + Store + Brand (${compositeKey}) in rows ${rowNumbers.join(', ')}.`,
          );
        }
      }
    }

    const nonDuplicateRows = schemaValid.filter((r) => !duplicateRows.has(r.rowNumber));
    if (nonDuplicateRows.length === 0) {
      return { errors, prepared: [] };
    }

    const repo = createDataExchangeRepository(executor);
    const allowedWarehouseIds = await resolveAllowedWarehouseIds(executor, principal);
    const itemCodes = Array.from(new Set(nonDuplicateRows.map((r) => r.parsed.itemCode)));
    const warehouseCodes = Array.from(new Set(nonDuplicateRows.map((r) => r.parsed.warehouseCode)));

    const context = await repo.loadOpeningStockValidationContext(
      principal.companyId,
      itemCodes,
      warehouseCodes,
    );

    const itemByCode = new Map(context.matchedItems.map((i) => [i.code.toUpperCase(), i]));
    const warehouseByCode = new Map(context.matchedWarehouses.map((w) => [w.code.toUpperCase(), w]));
    const mainLocationByWarehouseId = new Map(
      context.mainLocations.map((l) => [l.warehouseId, l.id]),
    );

    const offeringsByItemId = new Map<
      string,
      Array<{ id: string; brandCode: string; brandName: string | null }>
    >();
    for (const o of context.offerings) {
      if (o.brandId && o.brandCode && o.brandStatus === 'active') {
        const arr = offeringsByItemId.get(o.itemId) ?? [];
        arr.push({ id: o.id, brandCode: o.brandCode.toUpperCase(), brandName: o.brandName });
        offeringsByItemId.set(o.itemId, arr);
      }
    }

    const balanceByTuple = new Map(
      context.balances.map((b) => [
        `${b.warehouseId}::${b.itemId}::${b.brandOfferingId ?? ''}`,
        b,
      ]),
    );

    const ledgerByTuple = new Map<
      string,
      Array<(typeof context.ledgerHistory)[number]>
    >();
    for (const entry of context.ledgerHistory) {
      const tupleKey = `${entry.warehouseId}::${entry.itemId}::${entry.brandOfferingId ?? ''}`;
      const list = ledgerByTuple.get(tupleKey) ?? [];
      list.push(entry);
      ledgerByTuple.set(tupleKey, list);
    }

    const prepared: PreparedOpeningStock[] = [];

    for (const row of nonDuplicateRows) {
      const d = row.parsed;
      let hasErr = false;

      const matchedItem = itemByCode.get(d.itemCode);
      if (!matchedItem) {
        pushErr(row.rowNumber, 'itemCode', d.itemCode, `Item SKU '${d.itemCode}' does not exist.`);
        hasErr = true;
      } else if (matchedItem.status !== 'active') {
        pushErr(row.rowNumber, 'itemCode', d.itemCode, `Item SKU '${d.itemCode}' is inactive.`);
        hasErr = true;
      }

      const matchedWarehouse = warehouseByCode.get(d.warehouseCode);
      if (!matchedWarehouse) {
        pushErr(
          row.rowNumber,
          'warehouseCode',
          d.warehouseCode,
          `Warehouse / Store '${d.warehouseCode}' does not exist.`,
        );
        hasErr = true;
      } else if (matchedWarehouse.isActive !== 1) {
        pushErr(
          row.rowNumber,
          'warehouseCode',
          d.warehouseCode,
          `Warehouse / Store '${d.warehouseCode}' is inactive.`,
        );
        hasErr = true;
      } else if (
        allowedWarehouseIds !== null &&
        !allowedWarehouseIds.includes(matchedWarehouse.id)
      ) {
        pushErr(
          row.rowNumber,
          'warehouseCode',
          d.warehouseCode,
          `You are not assigned to warehouse '${d.warehouseCode}'.`,
        );
        hasErr = true;
      }

      let resolvedBrandOfferingId: string | null = null;
      if (matchedItem && matchedItem.status === 'active') {
        const itemOfferings = offeringsByItemId.get(matchedItem.id) ?? [];
        if (itemOfferings.length > 0) {
          if (!d.brandCode) {
            pushErr(
              row.rowNumber,
              'brandCode',
              null,
              `Brand Code is required because item '${d.itemCode}' has configured brand offerings.`,
            );
            hasErr = true;
          } else {
            const matchedOffering = itemOfferings.find((o) => o.brandCode === d.brandCode);
            if (!matchedOffering) {
              pushErr(
                row.rowNumber,
                'brandCode',
                d.brandCode,
                `Brand '${d.brandCode}' is not an active brand offering for item '${d.itemCode}'.`,
              );
              hasErr = true;
            } else {
              resolvedBrandOfferingId = matchedOffering.id;
            }
          }
        } else if (d.brandCode) {
          pushErr(
            row.rowNumber,
            'brandCode',
            d.brandCode,
            `Item '${d.itemCode}' has no brand offerings; Brand Code must be empty.`,
          );
          hasErr = true;
        }
      }

      if (hasErr || !matchedItem || !matchedWarehouse) {
        continue;
      }

      const mainLocId = mainLocationByWarehouseId.get(matchedWarehouse.id);
      const tupleKey = `${matchedWarehouse.id}::${matchedItem.id}::${resolvedBrandOfferingId ?? ''}`;
      const history = mainLocId ? (ledgerByTuple.get(tupleKey) ?? []) : [];
      const openingEntries = history.filter((e) => e.sourceType === 'opening_balance');
      const targetQty = new Decimal(d.quantity);

      if (openingEntries.length === 0) {
        if (!options.includePricing) {
          pushErr(
            row.rowNumber,
            'unitCost',
            null,
            'Creating a new opening stock balance requires pricing visibility (e.g. inventory.adjustment.manage) to supply Unit Cost.',
          );
          continue;
        }
        if (targetQty.lte(0)) {
          pushErr(
            row.rowNumber,
            'quantity',
            d.quantity,
            'Initial opening stock quantity must be greater than 0.',
          );
          continue;
        }

        const displayKey = `${d.itemCode} @ ${d.warehouseCode}${d.brandCode ? ` (${d.brandCode})` : ''}`;
        const preparedItem: PreparedOpeningStock = {
          rowNumber: row.rowNumber,
          action: 'create',
          key: displayKey,
          summary: `Create opening stock ${targetQty.toFixed(4)} for ${displayKey}`,
          parsed: d,
          rawValues: row.rawValues,
          [resolvedMetaSymbol]: {
            warehouseId: matchedWarehouse.id,
            itemId: matchedItem.id,
            brandOfferingId: resolvedBrandOfferingId,
            includePricing: options.includePricing,
            isNoOp: false,
          },
        };
        prepared.push(preparedItem);
        continue;
      }

      const firstOpening = openingEntries[0]!;
      const originalUnitCost = firstOpening.unitCost ?? null;

      if (options.includePricing && d.unitCost !== undefined) {
        const incomingCost = new Decimal(d.unitCost);
        const costChanged =
          originalUnitCost === null ||
          !incomingCost.eq(new Decimal(originalUnitCost));
        if (costChanged) {
          pushErr(row.rowNumber, 'unitCost', d.unitCost, OPENING_UNIT_COST_LOCKED_MESSAGE);
          continue;
        }
      }

      const recordedOpeningQty = history.reduce((sum, entry) => {
        const q = new Decimal(entry.quantity);
        return entry.direction === 'in' ? sum.plus(q) : sum.minus(q);
      }, new Decimal(0));

      const diff = targetQty.minus(recordedOpeningQty);
      const balance = mainLocId ? balanceByTuple.get(tupleKey) : undefined;
      const currentOnHand = new Decimal(balance?.quantityOnHand ?? '0');
      const currentReserved = new Decimal(balance?.quantityReserved ?? '0');

      if (diff.lt(0)) {
        const newOnHand = currentOnHand.minus(diff.abs());
        if (newOnHand.lt(0) || newOnHand.lt(currentReserved)) {
          pushErr(
            row.rowNumber,
            'quantity',
            d.quantity,
            `Opening stock adjustment would reduce on-hand stock (${newOnHand.toFixed(4)}) below zero or reserved quantity (${currentReserved.toFixed(4)}).`,
          );
          continue;
        }
      }

      const displayKey = `${d.itemCode} @ ${d.warehouseCode}${d.brandCode ? ` (${d.brandCode})` : ''}`;
      const diffLabel = diff.isZero()
        ? 'No change (reconciled)'
        : `Reconcile by ${diff.gt(0) ? '+' : ''}${diff.toFixed(4)}`;

      const preparedItem: PreparedOpeningStock = {
        rowNumber: row.rowNumber,
        action: 'update',
        key: displayKey,
        summary: `${diffLabel} for ${displayKey}`,
        parsed: d,
        rawValues: row.rawValues,
        [resolvedMetaSymbol]: {
          warehouseId: matchedWarehouse.id,
          itemId: matchedItem.id,
          brandOfferingId: resolvedBrandOfferingId,
          includePricing: options.includePricing,
          isNoOp: diff.isZero(),
        },
      };
      prepared.push(preparedItem);
    }

    return { errors, prepared };
  },

  async commitRow(tx, principal, item, requestId) {
    const d = item.parsed;
    const meta = (item as PreparedOpeningStock)[resolvedMetaSymbol];
    if (!meta) {
      throw new Error('Missing resolved opening-stock metadata during commit.');
    }

    const invRepo = new InventoryRepository(tx as unknown as ConstructorParameters<typeof InventoryRepository>[0]);
    const invService = new InventoryService(invRepo);

    const outcome = await invService.applyOpeningStockImportLineInTx(
      tx as unknown as TxOrDb,
      principal,
      {
        warehouseId: meta.warehouseId,
        itemId: meta.itemId,
        brandOfferingId: meta.brandOfferingId,
        targetQuantity: d.quantity,
        unitCost: d.unitCost ?? null,
        includePricing: meta.includePricing,
        notes: d.notes ?? null,
      },
      requestId,
    );

    if (!meta.isNoOp) {
      await createAuthRepository(tx).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action:
          outcome === 'created'
            ? 'data_exchange.opening_stock_created'
            : 'data_exchange.opening_stock_adjusted',
        targetType: 'stock_balance',
        targetId: null,
        requestId,
        metadata: {
          itemCode: d.itemCode,
          warehouseCode: d.warehouseCode,
          brandCode: d.brandCode ?? null,
          targetQuantity: new Decimal(d.quantity).toFixed(4),
        },
      });
    }

    return outcome;
  },

  async exportRows(executor, principal, filters, includePricing, maxRows) {
    const allowedWarehouseIds = await resolveAllowedWarehouseIds(executor, principal);
    if (allowedWarehouseIds !== null && allowedWarehouseIds.length === 0) {
      return [];
    }
    const repo = createDataExchangeRepository(executor);
    return repo.listOpeningStockForExport(
      principal.companyId,
      {
        warehouseId: filters.warehouseId,
        locationType: filters.locationType,
        categoryId: filters.categoryId,
        search: filters.search,
        allowedWarehouseIds,
      },
      includePricing,
      maxRows,
    );
  },
};
