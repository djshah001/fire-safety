import { Decimal } from 'decimal.js';
import { z } from 'zod';
import { hasPermission } from '../../../modules/auth/auth.middleware.js';
import { masterListQuerySchema } from '../../../modules/masters/masters.schemas.js';
import { mastersService } from '../../../modules/masters/masters.service.js';
import { getBusinessDayString } from '../../../modules/platform/platform.businessDays.js';
import {
  CODE_REGEX,
  CURRENCY_REGEX,
  DECIMAL_4_REGEX,
  ISO_DATE_REGEX,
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

export const itemExchangeSchema = z
  .object({
    code: z
      .string()
      .trim()
      .min(1, 'Item code is required.')
      .max(50)
      .regex(CODE_REGEX, 'Use letters, numbers, hyphens, or underscores only.')
      .transform((v) => v.toUpperCase()),
    name: z.string().trim().min(2, 'Item name must be 2–160 characters.').max(160),
    categoryCode: z
      .string()
      .trim()
      .min(1, 'Category code is required.')
      .max(40)
      .transform((v) => v.toUpperCase()),
    unitCode: z
      .string()
      .trim()
      .min(1, 'Unit code is required.')
      .max(30)
      .transform((v) => v.toUpperCase()),
    familyCode: optionalUppercaseText(50),
    costingBrandCode: optionalUppercaseText(40),
    model: optionalTrimmedText(120),
    specification: optionalTrimmedText(2000),
    itemType: z
      .string()
      .trim()
      .nullish()
      .transform((v) => (v ? v.toLowerCase() : 'standard'))
      .pipe(z.enum(['standard', 'consumable'])),
    defaultBoqVisibility: z
      .string()
      .trim()
      .nullish()
      .transform((v) => (v ? v.toLowerCase() : 'customer'))
      .pipe(z.enum(['customer', 'internal_bundled'])),
    status: z
      .string()
      .trim()
      .nullish()
      .transform((v) => (v ? v.toLowerCase() : 'active'))
      .pipe(z.enum(['active', 'inactive'])),
    supplyRate: optionalTrimmedText(20).refine(
      (v) => !v || DECIMAL_4_REGEX.test(v),
      'Supply rate must be a non-negative decimal (up to 4 decimals).',
    ),
    labourRate: optionalTrimmedText(20).refine(
      (v) => !v || DECIMAL_4_REGEX.test(v),
      'Labour rate must be a non-negative decimal (up to 4 decimals).',
    ),
    miscellaneousRate: optionalTrimmedText(20).refine(
      (v) => !v || DECIMAL_4_REGEX.test(v),
      'Miscellaneous rate must be a non-negative decimal (up to 4 decimals).',
    ),
    rateCurrency: optionalUppercaseText(3).refine(
      (v) => !v || CURRENCY_REGEX.test(v),
      'Rate currency must be a 3-letter ISO code (e.g. INR).',
    ),
    rateEffectiveFrom: optionalTrimmedText(10).refine(
      (v) => !v || ISO_DATE_REGEX.test(v),
      'Rate effective date must use YYYY-MM-DD format.',
    ),
  });

export type ItemExchangeInput = z.infer<typeof itemExchangeSchema>;

const itemColumns: ReadonlyArray<ColumnDef<Extract<keyof ItemExchangeInput, string>>> = [
  {
    field: 'code',
    header: 'Code',
    width: 22,
    required: true,
    textFormat: true,
    exampleValue: 'FA-PANEL-001',
    description: 'Unique item code (text format).',
  },
  {
    field: 'name',
    header: 'Name',
    width: 36,
    required: true,
    exampleValue: 'Addressable Fire Alarm Panel 2-Loop',
  },
  {
    field: 'categoryCode',
    header: 'Category Code',
    width: 20,
    required: true,
    textFormat: true,
    dropdownKey: 'categories',
    exampleValue: 'PANELS',
  },
  {
    field: 'unitCode',
    header: 'Unit Code',
    width: 16,
    required: true,
    textFormat: true,
    dropdownKey: 'units',
    exampleValue: 'NOS',
  },
  {
    field: 'familyCode',
    header: 'Family Code',
    width: 20,
    textFormat: true,
    dropdownKey: 'families',
    exampleValue: 'ALARM_PANELS',
  },
  {
    field: 'costingBrandCode',
    header: 'Costing Brand Code',
    width: 22,
    textFormat: true,
    dropdownKey: 'brands',
    exampleValue: 'HONEYWELL',
  },
  {
    field: 'model',
    header: 'Model',
    width: 20,
    textFormat: true,
    exampleValue: 'TX-3002',
  },
  {
    field: 'specification',
    header: 'Specification',
    width: 40,
    exampleValue: '2-loop addressable panel with battery backup',
  },
  {
    field: 'status',
    header: 'Status',
    width: 14,
    dropdownKey: 'statuses',
    exampleValue: 'active',
  },
  {
    field: 'supplyRate',
    header: 'Supply Rate',
    width: 18,
    pricingSensitive: true,
    numericBounds: { kind: 'decimal', min: 0 },
    exportType: 'number',
    exampleValue: '25000.0000',
  },
  {
    field: 'labourRate',
    header: 'Labour Rate',
    width: 18,
    pricingSensitive: true,
    numericBounds: { kind: 'decimal', min: 0 },
    exportType: 'number',
    exampleValue: '1500.0000',
  },
  {
    field: 'miscellaneousRate',
    header: 'Misc Rate',
    width: 16,
    pricingSensitive: true,
    numericBounds: { kind: 'decimal', min: 0 },
    exportType: 'number',
    exampleValue: '0.0000',
  },
  {
    field: 'rateCurrency',
    header: 'Rate Currency',
    width: 16,
    pricingSensitive: true,
    textFormat: true,
    exampleValue: 'INR',
  },
  {
    field: 'rateEffectiveFrom',
    header: 'Rate Effective From',
    width: 20,
    pricingSensitive: true,
    dateFormat: true,
    exportType: 'date',
    exampleValue: '2026-12-01',
  },
  {
    field: 'itemType',
    header: 'Item Type',
    width: 16,
    dropdownKey: 'itemTypes',
    exampleValue: 'standard',
  },
  {
    field: 'defaultBoqVisibility',
    header: 'Default BOQ Visibility',
    width: 22,
    dropdownKey: 'boqVisibilities',
    exampleValue: 'customer',
  },
];

const columnByField = new Map(itemColumns.map((c) => [c.field, c]));

export const itemsExportFilterSchema = masterListQuerySchema.pick({
  status: true,
  search: true,
  sort: true,
  direction: true,
});

export const itemsDataExchangeModule: DataExchangeModuleDefinition<
  typeof itemExchangeSchema,
  typeof itemsExportFilterSchema
> = {
  moduleKey: 'items',
  moduleGate: 'masters',
  displayName: 'Catalogue Items',
  sheetName: 'Items',
  fileNamePrefix: 'items',
  uniqueKeyLabel: 'Code',
  exportPermission: 'masters.item.export',
  importPermission: 'masters.item.import',
  importPricingPermission: 'procurement.item_rate.manage',
  hasPricingGrant: (principal) =>
    hasPermission(principal, 'engineering.estimate.read') ||
    hasPermission(principal, 'procurement.item_rate.manage'),
  importSchema: itemExchangeSchema,
  exportFilterSchema: itemsExportFilterSchema,
  columns: itemColumns,

  async loadLookups(executor, companyId) {
    const repo = createDataExchangeRepository(executor);
    const data = await repo.loadItemDropdownLookups(companyId);
    return {
      categories: data.categories.map((c) => c.code),
      units: data.units.map((u) => u.code),
      families: data.families.map((f) => f.code),
      brands: data.brands.map((b) => b.code),
      itemTypes: ['standard', 'consumable'],
      boqVisibilities: ['customer', 'internal_bundled'],
      statuses: ['active', 'inactive'],
    };
  },

  async validateBatch(executor, principal, rows, options) {
    const repo = createDataExchangeRepository(executor);
    const lookups = await repo.loadItemDropdownLookups(principal.companyId);

    const categoryMap = new Map(lookups.categories.map((c) => [c.code.toUpperCase(), c]));
    const unitMap = new Map<string, (typeof lookups.units)[number]>();
    for (const u of lookups.units) {
      unitMap.set(u.code.toUpperCase(), u);
      unitMap.set(u.symbol.toUpperCase(), u);
    }
    const familyMap = new Map(lookups.families.map((f) => [f.code.toUpperCase(), f]));
    const brandMap = new Map(lookups.brands.map((b) => [b.code.toUpperCase(), b]));

    const errors: ValidationErrorEntry[] = [];
    const parsedOk: Array<{ rowNumber: number; parsed: ItemExchangeInput; rawValues: Record<string, string | null> }> = [];
    const rowsByCode = new Map<string, number[]>();

    for (const row of rows) {
      const result = itemExchangeSchema.safeParse(row.rawValues);
      if (!result.success) {
        for (const issue of result.error.issues) {
          const field = String(issue.path[0] ?? 'code');
          const colDef = columnByField.get(field as keyof ItemExchangeInput);
          errors.push({
            rowNumber: row.rowNumber,
            column: colDef?.header ?? field,
            field,
            value: row.rawValues[field] ?? null,
            message: issue.message,
          });
        }
        continue;
      }

      const data = result.data;
      const list = rowsByCode.get(data.code) ?? [];
      list.push(row.rowNumber);
      rowsByCode.set(data.code, list);
      parsedOk.push({ rowNumber: row.rowNumber, parsed: data, rawValues: row.rawValues });
    }

    // Duplicate unique key detection (flag ALL conflicting rows)
    const duplicateCodes = new Set<string>();
    for (const [code, rowNumbers] of rowsByCode.entries()) {
      if (rowNumbers.length > 1) {
        duplicateCodes.add(code);
        for (const rowNum of rowNumbers) {
          errors.push({
            rowNumber: rowNum,
            column: 'Code',
            field: 'code',
            value: code,
            message: `Duplicate item code "${code}" appears in multiple rows (${rowNumbers.join(', ')}).`,
          });
        }
      }
    }

    const uniqueCodes = [...new Set(parsedOk.map((p) => p.parsed.code))];
    const existingItems = await repo.findItemsByCodes(principal.companyId, uniqueCodes);
    const existingByCode = new Map(existingItems.map((i) => [i.code.toUpperCase(), i]));

    const canManageRates = hasPermission(principal, 'procurement.item_rate.manage');
    const prepared: Array<PreparedImportAction<ItemExchangeInput>> = [];

    for (const entry of parsedOk) {
      if (duplicateCodes.has(entry.parsed.code)) continue;
      const d = entry.parsed;
      let rowHasError = false;

      const category = categoryMap.get(d.categoryCode);
      if (!category) {
        rowHasError = true;
        errors.push({
          rowNumber: entry.rowNumber,
          column: 'Category Code',
          field: 'categoryCode',
          value: d.categoryCode,
          message: `Active item category "${d.categoryCode}" does not exist.`,
        });
      }

      const unit = unitMap.get(d.unitCode);
      if (!unit) {
        rowHasError = true;
        errors.push({
          rowNumber: entry.rowNumber,
          column: 'Unit Code',
          field: 'unitCode',
          value: d.unitCode,
          message: `Active unit "${d.unitCode}" does not exist.`,
        });
      }

      const family = d.familyCode ? familyMap.get(d.familyCode) : undefined;
      if (d.familyCode && !family) {
        rowHasError = true;
        errors.push({
          rowNumber: entry.rowNumber,
          column: 'Family Code',
          field: 'familyCode',
          value: d.familyCode,
          message: `Active item family "${d.familyCode}" does not exist.`,
        });
      }
      if (family && category && family.categoryId !== category.id) {
        rowHasError = true;
        errors.push({
          rowNumber: entry.rowNumber,
          column: 'Category Code',
          field: 'categoryCode',
          value: d.categoryCode,
          message: `Category "${d.categoryCode}" does not match family "${d.familyCode}"'s assigned category.`,
        });
      }

      const brand = d.costingBrandCode ? brandMap.get(d.costingBrandCode) : undefined;
      if (d.costingBrandCode && !brand) {
        rowHasError = true;
        errors.push({
          rowNumber: entry.rowNumber,
          column: 'Costing Brand Code',
          field: 'costingBrandCode',
          value: d.costingBrandCode,
          message: `Active brand "${d.costingBrandCode}" does not exist.`,
        });
      }

      const hasRateValues = Boolean(d.supplyRate || d.labourRate || d.miscellaneousRate);
      if (hasRateValues && (!options.includePricing || !canManageRates)) {
        rowHasError = true;
        errors.push({
          rowNumber: entry.rowNumber,
          column: 'Supply Rate',
          field: 'supplyRate',
          value: d.supplyRate ?? null,
          message: 'You lack permission (procurement.item_rate.manage) to import item pricing.',
        });
      }

      if (rowHasError) continue;

      const existing = existingByCode.get(d.code);
      prepared.push({
        rowNumber: entry.rowNumber,
        action: existing ? 'update' : 'create',
        key: d.code,
        summary: `${d.code} · ${d.name} (${d.categoryCode}/${d.unitCode})`,
        parsed: d,
        existingId: existing?.id,
        existingVersion: existing?.rowVersion,
        rawValues: entry.rawValues,
      });
    }

    return { errors, prepared };
  },

  async commitRow(tx, principal, item, requestId) {
    const repo = createDataExchangeRepository(tx);
    const lookups = await repo.loadItemDropdownLookups(principal.companyId);
    const d = item.parsed;
    const category = lookups.categories.find((c) => c.code.toUpperCase() === d.categoryCode)!;
    const unit = lookups.units.find(
      (u) => u.code.toUpperCase() === d.unitCode || u.symbol.toUpperCase() === d.unitCode,
    )!;
    const family = d.familyCode
      ? lookups.families.find((f) => f.code.toUpperCase() === d.familyCode)
      : undefined;
    const brand = d.costingBrandCode
      ? lookups.brands.find((b) => b.code.toUpperCase() === d.costingBrandCode)
      : undefined;

    const payload = {
      code: d.code,
      name: d.name,
      categoryId: category.id,
      unitId: unit.id,
      familyId: family?.id ?? null,
      costingBrandId: brand?.id ?? null,
      model: d.model,
      specification: d.specification,
      specificationValues: {},
      itemType: d.itemType,
      defaultBoqVisibility: d.defaultBoqVisibility,
      brandIds: brand ? [brand.id] : [],
      status: d.status,
    };

    let savedItem: { id: string; status: 'active' | 'inactive' };
    let outcome: 'created' | 'updated';

    if (item.action === 'update' && item.existingId && item.existingVersion) {
      savedItem = await mastersService.updateItemInTx(
        tx,
        principal,
        item.existingId,
        {
          ...payload,
          expectedVersion: item.existingVersion,
        },
        requestId,
        'data_exchange.item_updated',
      );
      outcome = 'updated';
    } else {
      savedItem = await mastersService.createItemInTx(
        tx,
        principal,
        payload,
        requestId,
        'data_exchange.item_created',
      );
      outcome = 'created';
    }

    if (hasPermission(principal, 'procurement.item_rate.manage') && (d.supplyRate || d.labourRate || d.miscellaneousRate)) {
      await mastersService.upsertItemRateInTx(
        tx,
        principal,
        savedItem,
        {
          brandId: brand?.id ?? null,
          manufacturerModel: d.model ?? 'Standard',
          currency: d.rateCurrency ?? 'INR',
          effectiveFrom: d.rateEffectiveFrom ?? getBusinessDayString(new Date()),
          supplyRate: new Decimal(d.supplyRate ?? '0').toFixed(4),
          labourRate: new Decimal(d.labourRate ?? '0').toFixed(4),
          miscellaneousRate: new Decimal(d.miscellaneousRate ?? '0').toFixed(4),
          miscellaneousNote: 'Imported via Data Exchange',
        },
        requestId,
      );
    }

    return outcome;
  },

  async exportRows(executor, principal, filters, includePricing, maxRows) {
    const repo = createDataExchangeRepository(executor);
    return repo.listItemsForExport(
      principal.companyId,
      {
        status: filters.status,
        search: filters.search,
        sort: filters.sort && filters.sort !== 'displayOrder' ? filters.sort : 'name',
        direction: filters.direction ?? 'asc',
      },
      includePricing,
      maxRows,
    );
  },
};
