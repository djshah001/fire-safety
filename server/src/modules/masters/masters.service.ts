import { randomBytes } from 'node:crypto';
import { Decimal } from 'decimal.js';
import { AppError, ConflictError, ForbiddenError, NotFoundError } from '../../core/errors/appError.js';
import { normalizeEmail, normalizeName, normalizePhone } from '../../core/text/normalize.js';
import { db, type Database } from '../../infrastructure/database/db.js';
import { resolveCompanyCommercialBranding } from '../../infrastructure/documents/commercialBranding.js';
import { msg91WhatsAppService } from '../../infrastructure/notifications/msg91.js';
import { computeFileSha256 } from '../../infrastructure/storage/fileSignature.js';
import {
  commitStagedFileToFlat,
  removePrivateFile,
} from '../../infrastructure/storage/localFileStorage.js';
import { hasPermission } from '../auth/auth.middleware.js';
import { createAuthRepository } from '../auth/auth.repository.js';
import type { AuthenticatedPrincipal } from '../auth/auth.types.js';
import { createMastersRepository } from './masters.repository.js';
import type {
  BrandCreateInput,
  BrandUpdateInput,
  CreateVendorInvitationInput,
  ItemCategoryCreateInput,
  ItemCategoryUpdateInput,
  ItemCreateInput,
  ItemDefaultAccessoriesPutInput,
  ItemFamilyCreateInput,
  ItemFamilyUpdateInput,
  ItemOfferingCreateInput,
  ItemOfferingUpdateInput,
  ItemRateCreateInput,
  ItemUpdateInput,
  MasterListQuery,
  UnitCreateInput,
  UnitUpdateInput,
  VendorCreateInput,
  VendorDuplicateCheckInput,
  VendorPriceListCreateInput,
  VendorPriceListUpdateInput,
  VendorUpdateInput,
} from './masters.schemas.js';
import {
  buildVariantItemCopy,
  computeCanonicalVariantSpec,
  nextSequentialVariantCode,
  normalizeSpecUnit,
  parseScalarAndUnitFromStoredValue,
  resolveUnitOptionsForSpec,
  type FamilySpecDefinition,
  type VariantSpecsInputMap,
} from './variantSpec.js';

function validationError(message: string) {
  return new AppError('VALIDATION_ERROR', message, 422);
}

type SpecificationDefinition = {
  key: string;
  label: string;
  valueType: string;
  unitLabel?: string | null;
  unitOptionsJsonb?: Array<{ unit: string; toBaseFactor: number }> | null;
  isRequired: boolean;
  sortOrder?: number;
};

export function normalizeSpecificationValues(
  definitions: SpecificationDefinition[],
  values: Record<string, string | number | boolean>,
) {
  const byKey = new Map(definitions.map((definition) => [definition.key, definition]));
  const unknown = Object.keys(values).filter((key) => !byKey.has(key));
  if (unknown.length > 0) throw validationError(`Unknown family specification keys: ${unknown.join(', ')}.`);

  const normalized: Record<string, string | number | boolean> = {};
  for (const definition of definitions) {
    const value = values[definition.key];
    if (value === undefined || (typeof value === 'string' && value.trim() === '')) {
      if (definition.isRequired) throw validationError(`${definition.label} is required.`);
      continue;
    }
    if (definition.valueType === 'text') {
      // HTML forms and imports may infer numeric-looking values. Text specifications
      // such as extinguisher capacity still preserve their exact scalar as text.
      normalized[definition.key] = String(value).trim();
      continue;
    }
    if (definition.valueType === 'number') {
      const unitOptions = resolveUnitOptionsForSpec({
        unitLabel: definition.unitLabel ?? null,
        unitOptionsJsonb: definition.unitOptionsJsonb,
      });
      if (typeof value === 'string') {
        const parsed = parseScalarAndUnitFromStoredValue(value);
        if (parsed) {
          if (parsed.unit && unitOptions.length > 0) {
            const okUnit = unitOptions.some(
              (opt) => opt.unit.toLowerCase() === parsed.unit!.toLowerCase(),
            );
            if (!okUnit) {
              throw validationError(
                `${definition.label}: unsupported unit "${parsed.unit}".`,
              );
            }
          }
          if (unitOptions.length > 1) {
            const unit = normalizeSpecUnit(parsed.unit ?? definition.unitLabel) ?? unitOptions[0]!.unit;
            normalized[definition.key] = `${parsed.scalar} ${unit}`;
          } else {
            normalized[definition.key] = parsed.scalar;
          }
          continue;
        }
      }
      const number = typeof value === 'number' ? value : Number(String(value).trim());
      if (!Number.isFinite(number)) throw validationError(`${definition.label} must be a finite number.`);
      if (unitOptions.length > 1 && definition.unitLabel) {
        normalized[definition.key] = `${number} ${normalizeSpecUnit(definition.unitLabel) ?? definition.unitLabel}`;
      } else {
        normalized[definition.key] = number;
      }
      continue;
    }
    if (definition.valueType === 'boolean') {
      if (typeof value === 'boolean') normalized[definition.key] = value;
      else if (value === 'true' || value === 'false') normalized[definition.key] = value === 'true';
      else throw validationError(`${definition.label} must be a boolean value.`);
      continue;
    }
    throw validationError(`${definition.label} has an unsupported specification type.`);
  }
  return normalized;
}

function contactValues(input: {
  name: string;
  jobTitle?: string;
  phone?: string;
  alternatePhone?: string;
  email?: string;
  isPrimary?: boolean;
}) {
  const phoneNormalized = input.phone ? normalizePhone(input.phone) : undefined;
  const emailNormalized = input.email ? normalizeEmail(input.email) : undefined;
  if (!phoneNormalized && !emailNormalized) {
    throw new AppError('VALIDATION_ERROR', 'Provide a valid contact phone number or email address.', 422);
  }
  return {
    name: input.name,
    jobTitle: input.jobTitle,
    phone: input.phone,
    phoneNormalized,
    alternatePhone: input.alternatePhone,
    email: input.email,
    emailNormalized,
    isPrimary: input.isPrimary ?? false,
    status: 'active' as const,
  };
}

function page<T>(result: { items: T[]; total: number }, input: MasterListQuery) {
  return { ...result, page: input.page, pageSize: input.pageSize };
}

export class MastersService {
  constructor(private readonly database: Database = db) {}

  async listUnits(principal: AuthenticatedPrincipal, input: MasterListQuery) {
    return page(await createMastersRepository(this.database).listUnits(principal.companyId, input), input);
  }
  async listItemCategories(principal: AuthenticatedPrincipal, input: MasterListQuery) {
    return page(await createMastersRepository(this.database).listItemCategories(principal.companyId, input), input);
  }
  async listBrands(principal: AuthenticatedPrincipal, input: MasterListQuery) {
    return page(await createMastersRepository(this.database).listBrands(principal.companyId, input), input);
  }
  async listItemFamilies(principal: AuthenticatedPrincipal, input: MasterListQuery) {
    return page(await createMastersRepository(this.database).listItemFamilies(principal.companyId, input), input);
  }
  async listItems(principal: AuthenticatedPrincipal, input: MasterListQuery) {
    return page(await createMastersRepository(this.database).listItems(principal.companyId, input), input);
  }
  async listVendors(principal: AuthenticatedPrincipal, input: MasterListQuery) {
    return page(await createMastersRepository(this.database).listVendors(principal.companyId, input), input);
  }

  async createUnit(principal: AuthenticatedPrincipal, input: UnitCreateInput, requestId: string) {
    return this.database.transaction(async (transaction) => {
      const unit = await createMastersRepository(transaction).createUnit({
        companyId: principal.companyId,
        code: input.code,
        name: input.name,
        nameNormalized: normalizeName(input.name),
        symbol: input.symbol,
        allowFractional: input.allowFractional,
        createdByUserId: principal.userId,
      });
      await this.audit(transaction, principal, requestId, 'master.unit_created', 'unit', unit!.id);
      return unit!;
    });
  }

  async updateUnit(principal: AuthenticatedPrincipal, id: string, input: UnitUpdateInput, requestId: string) {
    return this.database.transaction(async (transaction) => {
      const unit = await createMastersRepository(transaction).updateUnit(principal.companyId, id, input.expectedVersion, {
        code: input.code,
        name: input.name,
        nameNormalized: normalizeName(input.name),
        symbol: input.symbol,
        allowFractional: input.allowFractional,
      }, new Date());
      if (!unit) throw new ConflictError('The unit changed before this update. Refresh and try again.');
      await this.audit(transaction, principal, requestId, 'master.unit_updated', 'unit', id);
      return unit;
    });
  }

  async deactivateUnit(principal: AuthenticatedPrincipal, id: string, expectedVersion: number, reason: string, requestId: string) {
    return this.database.transaction(async (transaction) => {
      const repository = createMastersRepository(transaction);
      if (await repository.hasActiveItemsForUnit(principal.companyId, id)) {
        throw new ConflictError('Deactivate or reassign active items that use this unit first.');
      }
      const unit = await repository.deactivateUnit(principal.companyId, id, expectedVersion, new Date());
      if (!unit) throw new ConflictError('The unit changed or is already inactive. Refresh and try again.');
      await this.audit(transaction, principal, requestId, 'master.unit_deactivated', 'unit', id, { reason });
      return unit;
    });
  }

  async createItemCategory(principal: AuthenticatedPrincipal, input: ItemCategoryCreateInput, requestId: string) {
    return this.database.transaction(async (transaction) => {
      const category = await createMastersRepository(transaction).createItemCategory({
        companyId: principal.companyId,
        code: input.code,
        name: input.name,
        nameNormalized: normalizeName(input.name),
        displayOrder: input.displayOrder,
        createdByUserId: principal.userId,
      });
      await this.audit(transaction, principal, requestId, 'master.item_category_created', 'item_category', category!.id);
      return category!;
    });
  }

  async updateItemCategory(principal: AuthenticatedPrincipal, id: string, input: ItemCategoryUpdateInput, requestId: string) {
    return this.database.transaction(async (transaction) => {
      const category = await createMastersRepository(transaction).updateItemCategory(principal.companyId, id, input.expectedVersion, {
        code: input.code,
        name: input.name,
        nameNormalized: normalizeName(input.name),
        displayOrder: input.displayOrder,
      }, new Date());
      if (!category) throw new ConflictError('The category changed before this update. Refresh and try again.');
      await this.audit(transaction, principal, requestId, 'master.item_category_updated', 'item_category', id);
      return category;
    });
  }

  async reorderItemCategories(principal: AuthenticatedPrincipal, orderedIds: string[], requestId: string) {
    return this.database.transaction(async (transaction) => {
      const reordered = await createMastersRepository(transaction).reorderItemCategories(
        principal.companyId,
        orderedIds,
        new Date(),
      );
      if (!reordered) {
        throw new NotFoundError('One or more item categories were not found.');
      }
      await this.audit(transaction, principal, requestId, 'master.item_categories_reordered', 'item_category', orderedIds[0]!, {
        orderedIds,
      });
      return { items: reordered };
    });
  }

  async deactivateItemCategory(principal: AuthenticatedPrincipal, id: string, expectedVersion: number, reason: string, requestId: string) {
    return this.database.transaction(async (transaction) => {
      const repository = createMastersRepository(transaction);
      if (await repository.hasActiveItemsForCategory(principal.companyId, id)) {
        throw new ConflictError('Deactivate or reassign active items in this category first.');
      }
      const category = await repository.deactivateItemCategory(principal.companyId, id, expectedVersion, new Date());
      if (!category) throw new ConflictError('The category changed or is already inactive. Refresh and try again.');
      await this.audit(transaction, principal, requestId, 'master.item_category_deactivated', 'item_category', id, { reason });
      return category;
    });
  }

  async createBrand(principal: AuthenticatedPrincipal, input: BrandCreateInput, requestId: string) {
    return this.database.transaction(async (transaction) => {
      const brand = await createMastersRepository(transaction).createBrand({ companyId: principal.companyId, code: input.code, name: input.name, nameNormalized: normalizeName(input.name), createdByUserId: principal.userId });
      await this.audit(transaction, principal, requestId, 'master.brand_created', 'brand', brand!.id);
      return brand!;
    });
  }

  async updateBrand(principal: AuthenticatedPrincipal, id: string, input: BrandUpdateInput, requestId: string) {
    return this.database.transaction(async (transaction) => {
      const brand = await createMastersRepository(transaction).updateBrand(principal.companyId, id, input.expectedVersion, { code: input.code, name: input.name, nameNormalized: normalizeName(input.name) }, new Date());
      if (!brand) throw new ConflictError('The brand/make changed before this update. Refresh and try again.');
      await this.audit(transaction, principal, requestId, 'master.brand_updated', 'brand', id);
      return brand;
    });
  }

  async deactivateBrand(principal: AuthenticatedPrincipal, id: string, expectedVersion: number, reason: string, requestId: string) {
    return this.database.transaction(async (transaction) => {
      const brand = await createMastersRepository(transaction).deactivateBrand(principal.companyId, id, expectedVersion, new Date());
      if (!brand) throw new ConflictError('The brand/make changed or is already inactive. Refresh and try again.');
      await this.audit(transaction, principal, requestId, 'master.brand_deactivated', 'brand', id, { reason });
      return brand;
    });
  }

  async createItemFamily(principal: AuthenticatedPrincipal, input: ItemFamilyCreateInput, requestId: string) {
    return this.database.transaction(async (transaction) => {
      const repository = createMastersRepository(transaction);
      const [category, defaultUnit] = await Promise.all([
        repository.findItemCategory(principal.companyId, input.categoryId),
        input.defaultUnitId ? repository.findUnit(principal.companyId, input.defaultUnitId) : undefined,
      ]);
      if (!category || category.status !== 'active') throw new NotFoundError('Active item category not found.');
      if (input.defaultUnitId && (!defaultUnit || defaultUnit.status !== 'active')) throw new NotFoundError('Active default unit not found.');
      const groupVariants = input.groupVariantsInDocuments ?? input.groupVariantsInPdf ?? true;
      const family = await repository.createItemFamily({
        companyId: principal.companyId, categoryId: input.categoryId, code: input.code,
        name: input.name, nameNormalized: normalizeName(input.name), scopeDescription: input.scopeDescription,
        defaultUnitId: input.defaultUnitId,
        groupVariantsInDocuments: groupVariants,
        groupVariantsInPdf: groupVariants,
        sharedBoqDescription: input.sharedBoqDescription ?? null,
        allowInlineVariantConfig: input.allowInlineVariantConfig ?? false,
        variantCodePrefix: input.variantCodePrefix ?? null,
        variantNameTemplate: input.variantNameTemplate ?? null,
        variantLabelTemplate: input.variantLabelTemplate ?? null,
        createdByUserId: principal.userId,
      });
      await repository.replaceItemFamilySpecifications(principal.companyId, family!.id, input.specifications);
      await this.audit(transaction, principal, requestId, 'master.item_family_created', 'item_family', family!.id);
      return family!;
    });
  }

  async updateItemFamily(principal: AuthenticatedPrincipal, id: string, input: ItemFamilyUpdateInput, requestId: string) {
    return this.database.transaction(async (transaction) => {
      const repository = createMastersRepository(transaction);
      const [category, defaultUnit] = await Promise.all([
        repository.findItemCategory(principal.companyId, input.categoryId),
        input.defaultUnitId ? repository.findUnit(principal.companyId, input.defaultUnitId) : undefined,
      ]);
      if (!category || category.status !== 'active') throw new NotFoundError('Active item category not found.');
      if (input.defaultUnitId && (!defaultUnit || defaultUnit.status !== 'active')) throw new NotFoundError('Active default unit not found.');
      const groupVariants = input.groupVariantsInDocuments ?? input.groupVariantsInPdf ?? true;
      const family = await repository.updateItemFamily(principal.companyId, id, input.expectedVersion, {
        code: input.code, name: input.name, nameNormalized: normalizeName(input.name),
        scopeDescription: input.scopeDescription, categoryId: input.categoryId, defaultUnitId: input.defaultUnitId,
        groupVariantsInDocuments: groupVariants,
        groupVariantsInPdf: groupVariants,
        sharedBoqDescription: input.sharedBoqDescription ?? null,
        allowInlineVariantConfig: input.allowInlineVariantConfig ?? false,
        variantCodePrefix: input.variantCodePrefix ?? null,
        variantNameTemplate: input.variantNameTemplate ?? null,
        variantLabelTemplate: input.variantLabelTemplate ?? null,
      }, new Date());
      if (!family) throw new ConflictError('The item family changed before this update. Refresh and try again.');
      await repository.replaceItemFamilySpecifications(principal.companyId, id, input.specifications);
      await this.audit(transaction, principal, requestId, 'master.item_family_updated', 'item_family', id);
      return family;
    });
  }

  async deactivateItemFamily(principal: AuthenticatedPrincipal, id: string, expectedVersion: number, reason: string, requestId: string) {
    return this.database.transaction(async (transaction) => {
      const family = await createMastersRepository(transaction).deactivateItemFamily(principal.companyId, id, expectedVersion, new Date());
      if (!family) throw new ConflictError('The item family changed or is already inactive. Refresh and try again.');
      await this.audit(transaction, principal, requestId, 'master.item_family_deactivated', 'item_family', id, { reason });
      return family;
    });
  }

  private async assertActiveItemReferences(repository: ReturnType<typeof createMastersRepository>, companyId: string, unitId: string, familyId: string) {
    const [unit, family] = await Promise.all([
      repository.findUnit(companyId, unitId),
      repository.findItemFamily(companyId, familyId),
    ]);
    if (!unit || unit.status !== 'active') throw new NotFoundError('Active unit not found.');
    if (!family || family.status !== 'active') throw new NotFoundError('Choose an active item family.');
    return family;
  }

  private async normalizeSpecificationValues(repository: ReturnType<typeof createMastersRepository>, companyId: string, familyId: string, values: Record<string, string | number | boolean>) {
    const definitions = await repository.listItemFamilySpecifications(companyId, familyId);
    return normalizeSpecificationValues(definitions, values);
  }

  private async assertActiveBrands(repository: ReturnType<typeof createMastersRepository>, companyId: string, brandIds: string[]) {
    const selected = await repository.findBrands(companyId, brandIds);
    if (selected.length !== brandIds.length || selected.some((brand) => brand.status !== 'active')) {
      throw new NotFoundError('One or more active brands/makes were not found.');
    }
  }

  async createItemInTx(
    transaction: Parameters<Parameters<Database['transaction']>[0]>[0],
    principal: AuthenticatedPrincipal,
    input: Omit<ItemCreateInput, 'familyId' | 'itemType' | 'defaultBoqVisibility' | 'variantLabel'> & {
      familyId?: string | null;
      status?: 'active' | 'inactive';
      costingBrandId?: string | null;
      variantLabel?: string | null;
      itemType?: 'standard' | 'consumable';
      defaultBoqVisibility?: 'customer' | 'internal_bundled';
    },
    requestId: string,
    auditAction = 'master.item_created',
  ) {
    const repository = createMastersRepository(transaction);
    const unit = await repository.findUnit(principal.companyId, input.unitId);
    if (!unit || unit.status !== 'active') throw new NotFoundError('Active unit not found.');
    let categoryId = input.categoryId;
    let specificationValues: Record<string, string | number | boolean> = input.specificationValues ?? {};
    let variantSpecKey: string | null = null;
    if (input.familyId) {
      const family = await repository.findItemFamily(principal.companyId, input.familyId);
      if (!family || family.status !== 'active') throw new NotFoundError('Choose an active item family.');
      categoryId = family.categoryId;
      const definitions = await repository.listItemFamilySpecifications(principal.companyId, input.familyId);
      specificationValues = normalizeSpecificationValues(definitions, specificationValues);
      if (family.allowInlineVariantConfig) {
        const computed = computeCanonicalVariantSpec(
          definitions as FamilySpecDefinition[],
          specificationValues as VariantSpecsInputMap,
        );
        if (computed.ok) {
          variantSpecKey = computed.result.canonicalSpecKey;
        }
      }
    } else if (categoryId) {
      const category = await repository.findItemCategory(principal.companyId, categoryId);
      if (!category || category.status !== 'active') throw new NotFoundError('Active item category not found.');
    } else {
      throw validationError('Category or item family is required.');
    }
    await this.assertActiveBrands(repository, principal.companyId, input.brandIds);
    const item = await repository.createItem({
      companyId: principal.companyId,
      code: input.code,
      name: input.name,
      nameNormalized: normalizeName(input.name),
      specification: input.specification,
      variantLabel: input.variantLabel ?? null,
      familyId: input.familyId ?? null,
      costingBrandId: input.costingBrandId ?? null,
      model: input.model,
      specificationValues,
      variantSpecKey,
      categoryId,
      unitId: input.unitId,
      itemType: input.itemType ?? 'standard',
      defaultBoqVisibility: input.defaultBoqVisibility ?? 'customer',
      status: input.status ?? 'active',
      createdByUserId: principal.userId,
    });
    await repository.replaceItemBrands(principal.companyId, item!.id, input.brandIds, principal.userId);
    await this.audit(transaction, principal, requestId, auditAction, 'item', item!.id, { code: item!.code });
    return item!;
  }

  async updateItemInTx(
    transaction: Parameters<Parameters<Database['transaction']>[0]>[0],
    principal: AuthenticatedPrincipal,
    id: string,
    input: Omit<ItemUpdateInput, 'familyId' | 'itemType' | 'defaultBoqVisibility' | 'variantLabel'> & {
      familyId?: string | null;
      status?: 'active' | 'inactive';
      costingBrandId?: string | null;
      variantLabel?: string | null;
      itemType?: 'standard' | 'consumable';
      defaultBoqVisibility?: 'customer' | 'internal_bundled';
    },
    requestId: string,
    auditAction = 'master.item_updated',
  ) {
    const repository = createMastersRepository(transaction);
    const unit = await repository.findUnit(principal.companyId, input.unitId);
    if (!unit || unit.status !== 'active') throw new NotFoundError('Active unit not found.');
    let categoryId = input.categoryId;
    let specificationValues: Record<string, string | number | boolean> = input.specificationValues ?? {};
    let variantSpecKey: string | null | undefined;
    if (input.familyId) {
      const family = await repository.findItemFamily(principal.companyId, input.familyId);
      if (!family || family.status !== 'active') throw new NotFoundError('Choose an active item family.');
      categoryId = family.categoryId;
      const definitions = await repository.listItemFamilySpecifications(principal.companyId, input.familyId);
      specificationValues = normalizeSpecificationValues(definitions, specificationValues);
      if (family.allowInlineVariantConfig) {
        const computed = computeCanonicalVariantSpec(
          definitions as FamilySpecDefinition[],
          specificationValues as VariantSpecsInputMap,
        );
        if (computed.ok) {
          variantSpecKey = computed.result.canonicalSpecKey;
        }
      } else {
        variantSpecKey = null;
      }
    } else if (categoryId) {
      const category = await repository.findItemCategory(principal.companyId, categoryId);
      if (!category || category.status !== 'active') throw new NotFoundError('Active item category not found.');
      variantSpecKey = null;
    } else {
      throw validationError('Category or item family is required.');
    }
    await this.assertActiveBrands(repository, principal.companyId, input.brandIds);
    const item = await repository.updateItem(principal.companyId, id, input.expectedVersion, {
      code: input.code,
      name: input.name,
      nameNormalized: normalizeName(input.name),
      specification: input.specification,
      ...(input.variantLabel !== undefined ? { variantLabel: input.variantLabel } : {}),
      familyId: input.familyId ?? null,
      costingBrandId: input.costingBrandId ?? null,
      model: input.model,
      specificationValues,
      ...(variantSpecKey !== undefined ? { variantSpecKey } : {}),
      categoryId,
      unitId: input.unitId,
      ...(input.itemType !== undefined ? { itemType: input.itemType } : {}),
      ...(input.defaultBoqVisibility !== undefined ? { defaultBoqVisibility: input.defaultBoqVisibility } : {}),
      ...(input.status !== undefined ? { status: input.status } : {}),
    }, new Date());
    if (!item) throw new ConflictError('The item changed before this update. Refresh and try again.');
    await repository.replaceItemBrands(principal.companyId, id, input.brandIds, principal.userId);
    await this.audit(transaction, principal, requestId, auditAction, 'item', id, { code: item.code });
    return item;
  }

  async upsertItemRateInTx(
    transaction: Parameters<Parameters<Database['transaction']>[0]>[0],
    principal: AuthenticatedPrincipal,
    item: { id: string; status: 'active' | 'inactive' },
    input: {
      brandId?: string | null;
      manufacturerModel?: string | null;
      currency: string;
      effectiveFrom: string;
      supplyRate: string;
      labourRate: string;
      miscellaneousRate: string;
      miscellaneousNote?: string;
    },
    requestId: string,
  ) {
    const repository = createMastersRepository(transaction);
    const existingOfferings = await repository.listItemOfferings(principal.companyId, item.id);
    const preferred = existingOfferings.find((o) => o.isPreferred && o.status === 'active')
      ?? existingOfferings.find((o) => o.status === 'active');

    let offering: { id: string } | undefined = preferred;
    if (!offering) {
      if (input.brandId) await this.assertActiveBrands(repository, principal.companyId, [input.brandId]);
      offering = await repository.createItemOffering({
        companyId: principal.companyId,
        itemId: item.id,
        brandId: input.brandId ?? null,
        manufacturerModel: input.manufacturerModel?.trim() || 'Standard',
        isPreferred: true,
        status: 'active',
        createdByUserId: principal.userId,
      });
      if (input.brandId) {
        await repository.addItemBrand(principal.companyId, item.id, input.brandId, principal.userId);
      }
      await this.audit(transaction, principal, requestId, 'master.item_offering_created', 'item_brand_offering', offering!.id, {
        itemId: item.id,
        brandId: input.brandId ?? null,
        isPreferred: true,
      });
    }

    const existingRate = await repository.findItemRateExact(
      principal.companyId,
      item.id,
      offering!.id,
      input.currency,
      input.effectiveFrom,
    );
    if (existingRate) {
      const sameRates =
        Number(existingRate.supplyRate) === Number(input.supplyRate) &&
        Number(existingRate.labourRate) === Number(input.labourRate) &&
        Number(existingRate.miscellaneousRate) === Number(input.miscellaneousRate);
      if (sameRates) return existingRate;
      throw new ConflictError(
        `An immutable rate version already exists for ${input.currency} on ${input.effectiveFrom}. Use a newer effectiveFrom date.`,
      );
    }

    const rate = await repository.createItemRate({
      companyId: principal.companyId,
      itemId: item.id,
      offeringId: offering!.id,
      currency: input.currency,
      effectiveFrom: input.effectiveFrom,
      supplyRate: input.supplyRate,
      labourRate: input.labourRate,
      miscellaneousRate: input.miscellaneousRate,
      miscellaneousNote: input.miscellaneousNote,
      createdByUserId: principal.userId,
    });
    await this.audit(transaction, principal, requestId, 'master.item_rate_created', 'item_rate_version', rate!.id, {
      itemId: item.id,
      offeringId: offering!.id,
      effectiveFrom: input.effectiveFrom,
      currency: input.currency,
    });
    return rate!;
  }

  async createItem(principal: AuthenticatedPrincipal, input: ItemCreateInput, requestId: string) {
    return this.database.transaction(async (transaction) => {
      const repository = createMastersRepository(transaction);
      await this.assertActiveItemReferences(repository, principal.companyId, input.unitId, input.familyId);
      return this.createItemInTx(transaction, principal, input, requestId);
    });
  }

  async updateItem(principal: AuthenticatedPrincipal, id: string, input: ItemUpdateInput, requestId: string) {
    return this.database.transaction(async (transaction) => {
      const repository = createMastersRepository(transaction);
      await this.assertActiveItemReferences(repository, principal.companyId, input.unitId, input.familyId);
      return this.updateItemInTx(transaction, principal, id, input, requestId);
    });
  }

  async deactivateItem(principal: AuthenticatedPrincipal, id: string, expectedVersion: number, reason: string, requestId: string) {
    return this.database.transaction(async (transaction) => {
      const item = await createMastersRepository(transaction).deactivateItem(principal.companyId, id, expectedVersion, new Date());
      if (!item) throw new ConflictError('The item changed or is already inactive. Refresh and try again.');
      await this.audit(transaction, principal, requestId, 'master.item_deactivated', 'item', id, { reason });
      return item;
    });
  }

  async reactivateItem(principal: AuthenticatedPrincipal, id: string, expectedVersion: number, requestId: string) {
    return this.database.transaction(async (transaction) => {
      const item = await createMastersRepository(transaction).reactivateItem(principal.companyId, id, expectedVersion, new Date());
      if (!item) throw new ConflictError('The item changed or is already active. Refresh and try again.');
      await this.audit(transaction, principal, requestId, 'master.item_reactivated', 'item', id, { code: item.code });
      return item;
    });
  }

  async matchFamilyVariant(
    principal: AuthenticatedPrincipal,
    familyId: string,
    specsInput: VariantSpecsInputMap,
  ) {
    const repository = createMastersRepository(this.database);
    const family = await repository.findItemFamily(principal.companyId, familyId);
    if (!family || family.status !== 'active') {
      throw new NotFoundError('Active item family not found.');
    }
    if (!family.allowInlineVariantConfig) {
      throw new AppError(
        'INLINE_VARIANT_NOT_ENABLED',
        'Inline variant configuration is not enabled for this item family.',
        422,
      );
    }

    const definitions = await repository.listItemFamilySpecifications(principal.companyId, familyId);
    const computed = computeCanonicalVariantSpec(
      definitions as FamilySpecDefinition[],
      specsInput,
    );
    if (!computed.ok) {
      throw validationError(computed.message);
    }

    const { canonicalSpecKey } = computed.result;
    const preview = buildVariantItemCopy(
      family,
      definitions as FamilySpecDefinition[],
      computed.result,
    );
    const existing = await repository.findItemByFamilyVariantKey(
      principal.companyId,
      familyId,
      canonicalSpecKey,
    );

    if (existing) {
      const rateSummary = await repository.getItemRateSummary(principal.companyId, existing.id);
      return {
        status: existing.status === 'active' ? ('exact_match' as const) : ('inactive_match' as const),
        item: {
          ...existing,
          ...rateSummary,
        },
        previewCode: existing.code,
        previewName: existing.name,
        previewVariantLabel: existing.variantLabel ?? preview.variantLabel,
        canonicalSpecKey,
      };
    }

    const prefix = (family.variantCodePrefix?.trim() || family.code).toUpperCase();
    const existingCodes = await repository.listItemCodesByPrefix(principal.companyId, prefix);
    const previewCode = nextSequentialVariantCode(prefix, existingCodes);

    return {
      status: 'new_variant' as const,
      previewCode,
      previewName: preview.name,
      previewVariantLabel: preview.variantLabel,
      canonicalSpecKey,
    };
  }

  async resolveFamilyVariant(
    principal: AuthenticatedPrincipal,
    familyId: string,
    specsInput: VariantSpecsInputMap,
    requestId: string,
  ) {
    const preRepo = createMastersRepository(this.database);
    const family = await preRepo.findItemFamily(principal.companyId, familyId);
    if (!family || family.status !== 'active') {
      throw new NotFoundError('Active item family not found.');
    }
    if (!family.allowInlineVariantConfig) {
      throw new AppError(
        'INLINE_VARIANT_NOT_ENABLED',
        'Inline variant configuration is not enabled for this item family.',
        422,
      );
    }

    const definitions = await preRepo.listItemFamilySpecifications(principal.companyId, familyId);
    const computed = computeCanonicalVariantSpec(
      definitions as FamilySpecDefinition[],
      specsInput,
    );
    if (!computed.ok) {
      throw validationError(computed.message);
    }

    const { canonicalSpecKey, specificationValues } = computed.result;
    const preview = buildVariantItemCopy(
      family,
      definitions as FamilySpecDefinition[],
      computed.result,
    );

    const resolvedUnit =
      (family.defaultUnitId ? await preRepo.findUnit(principal.companyId, family.defaultUnitId) : undefined) ??
      (await preRepo.findUnitByCode(principal.companyId, 'NOS'));
    if (!resolvedUnit || resolvedUnit.status !== 'active') {
      throw validationError('Configure an active default unit on this pump family before creating variants.');
    }
    const category = await preRepo.findItemCategory(principal.companyId, family.categoryId);
    if (!category || category.status !== 'active') {
      throw validationError('Item family category must be active before creating variants.');
    }

    return this.database.transaction(async (transaction) => {
      const txRepo = createMastersRepository(transaction);
      const existing = await txRepo.findItemByFamilyVariantKey(
        principal.companyId,
        familyId,
        canonicalSpecKey,
      );
      if (existing) {
        const rateSummary = await txRepo.getItemRateSummary(principal.companyId, existing.id);
        const enriched = { ...existing, ...rateSummary };
        if (existing.status !== 'active') {
          throw new AppError(
            'VARIANT_INACTIVE',
            `Matching variant ${existing.code} exists but is inactive. Reactivate it instead of creating a duplicate.`,
            409,
            { item: enriched, canonicalSpecKey },
          );
        }
        return {
          created: false,
          canonicalSpecKey,
          item: enriched,
        };
      }

      const prefix = (family.variantCodePrefix?.trim() || family.code).toUpperCase().replace(/-+$/, '');

      for (let attempt = 0; attempt < 6; attempt += 1) {
        const existingCodes = await txRepo.listItemCodesByPrefix(principal.companyId, prefix);
        const baseCode = nextSequentialVariantCode(prefix, existingCodes);
        const numMatch = baseCode.match(/-(\d+)$/);
        const candidateCode =
          attempt === 0 || !numMatch
            ? baseCode
            : `${prefix}-${String(Number(numMatch[1]) + attempt).padStart(3, '0')}`;

        try {
          const createdRow = await transaction.transaction(async (sp) => {
            return createMastersRepository(sp).createItem({
              companyId: principal.companyId,
              code: candidateCode,
              name: preview.name,
              nameNormalized: normalizeName(preview.name),
              specification: preview.specification,
              variantLabel: preview.variantLabel,
              familyId: family.id,
              costingBrandId: null,
              model: candidateCode,
              specificationValues,
              variantSpecKey: canonicalSpecKey,
              createdVia: 'inline_variant',
              categoryId: family.categoryId,
              unitId: resolvedUnit.id,
              itemType: 'standard',
              defaultBoqVisibility: 'customer',
              status: 'active',
              createdByUserId: principal.userId,
            });
          });

          const createdFull = await txRepo.findItemByFamilyVariantKey(
            principal.companyId,
            familyId,
            canonicalSpecKey,
          );
          const itemDto = createdFull
            ? { ...createdFull, activeOfferingCount: 0, rateCount: 0, hasRates: false }
            : {
                id: createdRow!.id,
                companyId: createdRow!.companyId,
                code: createdRow!.code,
                name: createdRow!.name,
                specification: createdRow!.specification,
                variantLabel: createdRow!.variantLabel,
                familyId: createdRow!.familyId,
                familyName: family.name,
                familyCode: family.code,
                categoryId: createdRow!.categoryId,
                categoryName: category.name,
                unitId: resolvedUnit.id,
                unitName: resolvedUnit.name,
                unitSymbol: resolvedUnit.symbol,
                allowFractional: resolvedUnit.allowFractional,
                itemType: createdRow!.itemType,
                defaultBoqVisibility: createdRow!.defaultBoqVisibility,
                specificationValues: createdRow!.specificationValues,
                variantSpecKey: createdRow!.variantSpecKey,
                createdVia: createdRow!.createdVia,
                status: createdRow!.status,
                rowVersion: createdRow!.rowVersion,
                activeOfferingCount: 0,
                rateCount: 0,
                hasRates: false,
              };

          await this.audit(
            transaction,
            principal,
            requestId,
            'master.variant_resolved_created',
            'item',
            itemDto.id,
            {
              familyId: family.id,
              familyCode: family.code,
              code: itemDto.code,
              canonicalSpecKey,
              specificationValues,
              createdVia: 'inline_variant',
            },
          );

          return {
            created: true,
            canonicalSpecKey,
            item: itemDto,
          };
        } catch (error) {
          const pgErr = (error as { cause?: { code?: string; constraint?: string }; code?: string; constraint?: string });
          const pgCode = pgErr?.cause?.code ?? pgErr?.code;
          if (pgCode !== '23505') {
            throw error;
          }

          const concurrent = await txRepo.findItemByFamilyVariantKey(
            principal.companyId,
            familyId,
            canonicalSpecKey,
          );
          if (concurrent) {
            const rateSummary = await txRepo.getItemRateSummary(principal.companyId, concurrent.id);
            const enriched = { ...concurrent, ...rateSummary };
            if (concurrent.status !== 'active') {
              throw new AppError(
                'VARIANT_INACTIVE',
                `Matching variant ${concurrent.code} exists but is inactive. Reactivate it instead of creating a duplicate.`,
                409,
                { item: enriched, canonicalSpecKey },
              );
            }
            return {
              created: false,
              canonicalSpecKey,
              item: enriched,
            };
          }
          // Otherwise code collision happened first; retry with next sequence number on next loop turn
        }
      }

      throw new ConflictError('Could not allocate a unique item code for this variant. Retry in a moment.');
    });
  }

  async listItemOfferings(principal: AuthenticatedPrincipal, itemId: string) {
    const repository = createMastersRepository(this.database);
    if (!await repository.findItem(principal.companyId, itemId)) throw new NotFoundError('Catalogue variant not found.');
    return repository.listItemOfferings(principal.companyId, itemId);
  }

  async listItemDefaultAccessories(principal: AuthenticatedPrincipal, itemId: string) {
    const repository = createMastersRepository(this.database);
    if (!await repository.findItem(principal.companyId, itemId)) throw new NotFoundError('Catalogue item not found.');
    return repository.listItemDefaultAccessories(principal.companyId, itemId);
  }

  async putItemDefaultAccessories(
    principal: AuthenticatedPrincipal,
    itemId: string,
    input: ItemDefaultAccessoriesPutInput,
    requestId: string,
  ) {
    return this.database.transaction(async (transaction) => {
      const repository = createMastersRepository(transaction);
      const parentItem = await repository.findItem(principal.companyId, itemId);
      if (!parentItem) throw new NotFoundError('Catalogue item not found.');
      if (input.accessories.some((entry) => entry.childItemId === itemId)) {
        throw validationError('An item cannot reference itself as a default accessory.');
      }
      const childIds = input.accessories.map((entry) => entry.childItemId);
      const activeChildren = await repository.findActiveItemsWithUnits(principal.companyId, childIds);
      const childMap = new Map(activeChildren.map((child) => [child.id, child]));
      const normalizedEntries = input.accessories.map((entry, index) => {
        const child = childMap.get(entry.childItemId);
        if (!child) {
          throw validationError('Every default accessory must be an active catalogue item with an active unit.');
        }
        const qty = new Decimal(entry.defaultQtyPerUnit);
        if (!child.allowFractional && !qty.isInteger()) {
          throw validationError(`${child.name}: ${child.unitName} quantities per unit must be whole numbers.`);
        }
        return {
          childItemId: entry.childItemId,
          defaultQtyPerUnit: qty.toFixed(4),
          notes: entry.notes ?? null,
          sortOrder: entry.sortOrder ?? index,
        };
      });
      await repository.replaceItemDefaultAccessories(principal.companyId, itemId, normalizedEntries);
      const accessories = await repository.listItemDefaultAccessories(principal.companyId, itemId);
      await this.audit(transaction, principal, requestId, 'master.item_default_accessories_updated', 'item', itemId, {
        accessoryCount: accessories.length,
      });
      return accessories;
    });
  }

  async createItemOffering(principal: AuthenticatedPrincipal, itemId: string, input: ItemOfferingCreateInput, requestId: string) {
    return this.database.transaction(async (transaction) => {
      const repository = createMastersRepository(transaction);
      const item = await repository.findItem(principal.companyId, itemId);
      if (!item || item.status !== 'active') throw new NotFoundError('Active catalogue variant not found.');
      if (input.brandId) await this.assertActiveBrands(repository, principal.companyId, [input.brandId]);
      const existing = await repository.listItemOfferings(principal.companyId, itemId);
      const isPreferred = input.isPreferred || existing.every((offering) => offering.status !== 'active');
      if (isPreferred) await repository.clearPreferredOffering(principal.companyId, itemId);
      const offering = await repository.createItemOffering({
        companyId: principal.companyId, itemId, brandId: input.brandId,
        manufacturerModel: input.manufacturerModel, manufacturerSku: input.manufacturerSku,
        isPreferred, createdByUserId: principal.userId,
      });
      if (input.brandId) await repository.addItemBrand(principal.companyId, itemId, input.brandId, principal.userId);
      await this.audit(transaction, principal, requestId, 'master.item_offering_created', 'item_brand_offering', offering!.id, { itemId, brandId: input.brandId, isPreferred });
      return offering!;
    });
  }

  async updateItemOffering(principal: AuthenticatedPrincipal, itemId: string, offeringId: string, input: ItemOfferingUpdateInput, requestId: string) {
    return this.database.transaction(async (transaction) => {
      const repository = createMastersRepository(transaction);
      const current = await repository.findItemOffering(principal.companyId, itemId, offeringId);
      if (!current) throw new NotFoundError('Brand offering not found.');
      if (input.brandId) await this.assertActiveBrands(repository, principal.companyId, [input.brandId]);
      if (current.isPreferred && !input.isPreferred) {
        throw validationError('Choose another offering as preferred instead of leaving this item without a preferred costing option.');
      }
      if (input.isPreferred) await repository.clearPreferredOffering(principal.companyId, itemId);
      const offering = await repository.updateItemOffering(principal.companyId, itemId, offeringId, input.expectedVersion, {
        brandId: input.brandId, manufacturerModel: input.manufacturerModel,
        manufacturerSku: input.manufacturerSku, isPreferred: input.isPreferred,
      });
      if (!offering) throw new ConflictError('The brand offering changed. Refresh and try again.');
      if (input.brandId) await repository.addItemBrand(principal.companyId, itemId, input.brandId, principal.userId);
      await this.audit(transaction, principal, requestId, 'master.item_offering_updated', 'item_brand_offering', offeringId, { itemId, brandId: input.brandId });
      return offering;
    });
  }

  async deactivateItemOffering(principal: AuthenticatedPrincipal, itemId: string, offeringId: string, expectedVersion: number, reason: string, requestId: string) {
    return this.database.transaction(async (transaction) => {
      const repository = createMastersRepository(transaction);
      const current = await repository.findItemOffering(principal.companyId, itemId, offeringId);
      if (!current) throw new NotFoundError('Brand offering not found.');
      if (current.isPreferred && (await repository.listItemOfferings(principal.companyId, itemId)).some((entry) => entry.id !== offeringId && entry.status === 'active')) {
        throw validationError('Choose another active offering as preferred before deactivating this one.');
      }
      const offering = await repository.deactivateItemOffering(principal.companyId, itemId, offeringId, expectedVersion);
      if (!offering) throw new ConflictError('The brand offering changed or is already inactive. Refresh and try again.');
      await this.audit(transaction, principal, requestId, 'master.item_offering_deactivated', 'item_brand_offering', offeringId, { itemId, reason });
      return offering;
    });
  }

  async listItemRates(principal: AuthenticatedPrincipal, itemId: string, offeringId: string) {
    const repository = createMastersRepository(this.database);
    if (!await repository.findItemOffering(principal.companyId, itemId, offeringId)) throw new NotFoundError('Brand offering not found.');
    return repository.listItemRates(principal.companyId, itemId, offeringId);
  }

  async createItemRate(principal: AuthenticatedPrincipal, itemId: string, offeringId: string, input: ItemRateCreateInput, requestId: string) {
    return this.database.transaction(async (transaction) => {
      const repository = createMastersRepository(transaction);
      const item = await repository.findItem(principal.companyId, itemId);
      const offering = await repository.findItemOffering(principal.companyId, itemId, offeringId);
      if (!item || item.status !== 'active' || !offering || offering.status !== 'active') throw new NotFoundError('Active catalogue brand offering not found.');
      const rate = await repository.createItemRate({
        companyId: principal.companyId, itemId, offeringId, currency: input.currency, effectiveFrom: input.effectiveFrom,
        supplyRate: input.supplyRate, labourRate: input.labourRate, miscellaneousRate: input.miscellaneousRate,
        miscellaneousNote: input.miscellaneousNote, createdByUserId: principal.userId,
      });
      await this.audit(transaction, principal, requestId, 'master.item_rate_created', 'item_rate_version', rate!.id, { itemId, offeringId, effectiveFrom: input.effectiveFrom, currency: input.currency });
      return rate!;
    });
  }

  async getVendor(principal: AuthenticatedPrincipal, id: string) {
    const detail = await createMastersRepository(this.database).getVendorDetail(principal.companyId, id);
    if (!detail) throw new NotFoundError('Vendor not found.');
    return detail;
  }

  async checkVendorDuplicates(principal: AuthenticatedPrincipal, input: VendorDuplicateCheckInput) {
    const repository = createMastersRepository(this.database);
    const result = await repository.findVendorDuplicates(
      principal.companyId,
      input.gstin,
      input.displayName ? normalizeName(input.displayName) : undefined,
      input.phone ? (normalizePhone(input.phone) ?? undefined) : undefined,
      input.excludeVendorId,
    );
    const hasWarnings = Boolean(result.nameMatches.length || result.phoneMatches.length);
    const hasBlockingDuplicate = Boolean(result.gstinMatch);
    return {
      ...result,
      hasWarnings,
      hasBlockingDuplicate,
    };
  }

  async createVendorInTx(
    transaction: Parameters<Parameters<Database['transaction']>[0]>[0],
    principal: AuthenticatedPrincipal,
    input: VendorCreateInput & { status?: 'active' | 'inactive' },
    requestId: string,
    auditAction = 'master.vendor_created',
  ) {
    const repository = createMastersRepository(transaction);
    const {
      primaryContact,
      additionalContacts = [],
      additionalAddresses = [],
      bankAccounts = [],
      categoryIds,
      brandIds,
      code: inputCode,
      status = 'active',
      ...vendorInput
    } = input;

    const code = inputCode || await repository.getNextVendorCode(principal.companyId);

    if (input.gstStatus === 'registered' && input.gstin) {
      const existingGstin = await repository.findVendorByGstin(principal.companyId, input.gstin);
      if (existingGstin) {
        throw new ConflictError(`A vendor with GSTIN ${input.gstin} already exists: ${existingGstin.displayName} (${existingGstin.code})`);
      }
    }

    const vendor = await repository.createVendor({
      ...vendorInput,
      code,
      status,
      companyId: principal.companyId,
      displayNameNormalized: normalizeName(input.displayName),
      createdByUserId: principal.userId,
    });

    await repository.createVendorContact({
      ...contactValues({ ...primaryContact, isPrimary: true }),
      companyId: principal.companyId,
      vendorId: vendor!.id,
      createdByUserId: principal.userId,
    });

    for (const contact of additionalContacts) {
      await repository.createVendorContact({
        ...contactValues({ ...contact, isPrimary: false }),
        companyId: principal.companyId,
        vendorId: vendor!.id,
        createdByUserId: principal.userId,
      });
    }

    await repository.createVendorAddress({
      companyId: principal.companyId,
      vendorId: vendor!.id,
      addressType: 'registered',
      addressLine1: input.addressLine1,
      addressLine2: input.addressLine2,
      city: input.city,
      state: input.state,
      postalCode: input.postalCode,
      country: input.country || 'India',
      isDefault: true,
    });

    for (const addr of additionalAddresses) {
      await repository.createVendorAddress({
        companyId: principal.companyId,
        vendorId: vendor!.id,
        addressType: addr.addressType || 'office',
        addressLine1: addr.addressLine1,
        addressLine2: addr.addressLine2,
        city: addr.city,
        state: addr.state,
        postalCode: addr.postalCode,
        country: addr.country || 'India',
        isDefault: addr.isDefault || false,
      });
    }

    const verifiedAt = new Date();
    for (const bank of bankAccounts) {
      await repository.createVendorBankAccount({
        companyId: principal.companyId,
        vendorId: vendor!.id,
        accountHolderName: bank.accountHolderName,
        accountNumber: bank.accountNumber,
        ifscCode: bank.ifscCode.toUpperCase(),
        bankName: bank.bankName,
        branch: bank.branch,
        upiId: bank.upiId,
        verificationStatus: 'verified',
        verifiedByUserId: principal.userId,
        verifiedAt,
        isDefault: bank.isDefault ?? true,
      });
    }

    await this.syncVendorMatrix(repository, principal.companyId, vendor!.id, categoryIds, brandIds);

    await this.audit(transaction, principal, requestId, auditAction, 'vendor', vendor!.id, { code: vendor!.code });
    return vendor!;
  }

  private async syncVendorMatrix(
    repository: ReturnType<typeof createMastersRepository>,
    companyId: string,
    vendorId: string,
    categoryIds?: string[],
    brandIds?: string[],
  ) {
    if (categoryIds !== undefined) {
      const uniqueCatIds = Array.from(new Set(categoryIds));
      if (uniqueCatIds.length > 0) {
        const found = await repository.findActiveItemCategoriesByIds(companyId, uniqueCatIds);
        if (found.length !== uniqueCatIds.length) {
          throw new AppError(
            'VALIDATION_ERROR',
            'One or more selected categories are invalid, inactive, or belong to another company.',
            422,
          );
        }
      }
      await repository.replaceVendorCategories(companyId, vendorId, uniqueCatIds);
    }

    if (brandIds !== undefined) {
      const uniqueBrandIds = Array.from(new Set(brandIds));
      if (uniqueBrandIds.length > 0) {
        const found = await repository.findActiveBrandsByIds(companyId, uniqueBrandIds);
        if (found.length !== uniqueBrandIds.length) {
          throw new AppError(
            'VALIDATION_ERROR',
            'One or more selected brands are invalid, inactive, or belong to another company.',
            422,
          );
        }
      }
      await repository.replaceVendorBrands(companyId, vendorId, uniqueBrandIds);
    }
  }

  async updateVendorInTx(
    transaction: Parameters<Parameters<Database['transaction']>[0]>[0],
    principal: AuthenticatedPrincipal,
    id: string,
    input: VendorUpdateInput & { status?: 'active' | 'inactive' },
    requestId: string,
    auditAction = 'master.vendor_updated',
  ) {
    const repository = createMastersRepository(transaction);
    const {
      primaryContact,
      additionalContacts,
      additionalAddresses,
      bankAccounts,
      categoryIds,
      brandIds,
      expectedVersion,
      code: _code,
      status,
      ...vendorInput
    } = input;

    if (input.gstStatus === 'registered' && input.gstin) {
      const existingGstin = await repository.findVendorByGstin(principal.companyId, input.gstin, id);
      if (existingGstin) {
        throw new ConflictError(`A vendor with GSTIN ${input.gstin} already exists: ${existingGstin.displayName} (${existingGstin.code})`);
      }
    }

    const now = new Date();
    const vendor = await repository.updateVendor(principal.companyId, id, expectedVersion, {
      ...vendorInput,
      ...(status !== undefined ? { status } : {}),
      displayNameNormalized: normalizeName(input.displayName),
    }, now);
    if (!vendor) throw new ConflictError('The vendor changed before this update. Refresh and try again.');

    const contact = await repository.updatePrimaryVendorContact(principal.companyId, id, contactValues({ ...primaryContact, isPrimary: true }), now);
    if (!contact) {
      await repository.createVendorContact({
        ...contactValues({ ...primaryContact, isPrimary: true }),
        companyId: principal.companyId,
        vendorId: id,
        createdByUserId: principal.userId,
      });
    }

    if (additionalContacts !== undefined) {
      await repository.deleteVendorContacts(id);
      await repository.createVendorContact({
        ...contactValues({ ...primaryContact, isPrimary: true }),
        companyId: principal.companyId,
        vendorId: id,
        createdByUserId: principal.userId,
      });
      for (const c of additionalContacts) {
        await repository.createVendorContact({
          ...contactValues({ ...c, isPrimary: false }),
          companyId: principal.companyId,
          vendorId: id,
          createdByUserId: principal.userId,
        });
      }
    }

    if (additionalAddresses !== undefined || input.addressLine1) {
      await repository.deleteVendorAddresses(id);
      await repository.createVendorAddress({
        companyId: principal.companyId,
        vendorId: id,
        addressType: 'registered',
        addressLine1: input.addressLine1,
        addressLine2: input.addressLine2,
        city: input.city,
        state: input.state,
        postalCode: input.postalCode,
        country: input.country || 'India',
        isDefault: true,
      });
      if (additionalAddresses) {
        for (const addr of additionalAddresses) {
          await repository.createVendorAddress({
            companyId: principal.companyId,
            vendorId: id,
            addressType: addr.addressType || 'office',
            addressLine1: addr.addressLine1,
            addressLine2: addr.addressLine2,
            city: addr.city,
            state: addr.state,
            postalCode: addr.postalCode,
            country: addr.country || 'India',
            isDefault: addr.isDefault || false,
          });
        }
      }
    }

    if (bankAccounts !== undefined) {
      await repository.deleteVendorBankAccounts(id);
      for (const bank of bankAccounts) {
        await repository.createVendorBankAccount({
          companyId: principal.companyId,
          vendorId: id,
          accountHolderName: bank.accountHolderName,
          accountNumber: bank.accountNumber,
          ifscCode: bank.ifscCode.toUpperCase(),
          bankName: bank.bankName,
          branch: bank.branch,
          upiId: bank.upiId,
          verificationStatus: 'verified',
          verifiedByUserId: principal.userId,
          verifiedAt: now,
          isDefault: bank.isDefault ?? true,
        });
      }
    }

    await this.syncVendorMatrix(repository, principal.companyId, id, categoryIds, brandIds);

    await this.audit(transaction, principal, requestId, auditAction, 'vendor', id, { code: vendor.code });
    return vendor;
  }

  async createVendor(principal: AuthenticatedPrincipal, input: VendorCreateInput, requestId: string) {
    return this.database.transaction((transaction) => this.createVendorInTx(transaction, principal, input, requestId));
  }

  async updateVendor(principal: AuthenticatedPrincipal, id: string, input: VendorUpdateInput, requestId: string) {
    return this.database.transaction((transaction) => this.updateVendorInTx(transaction, principal, id, input, requestId));
  }

  async deactivateVendor(principal: AuthenticatedPrincipal, id: string, expectedVersion: number, reason: string, requestId: string) {
    return this.database.transaction(async (transaction) => {
      const vendor = await createMastersRepository(transaction).deactivateVendor(principal.companyId, id, expectedVersion, new Date());
      if (!vendor) throw new ConflictError('The vendor changed or is already inactive. Refresh and try again.');
      await this.audit(transaction, principal, requestId, 'master.vendor_deactivated', 'vendor', id, { reason });
      return vendor;
    });
  }

  async archiveVendor(principal: AuthenticatedPrincipal, id: string, expectedVersion: number, reason: string | undefined, requestId: string) {
    return this.database.transaction(async (transaction) => {
      const vendor = await createMastersRepository(transaction).archiveVendor(principal.companyId, id, expectedVersion, new Date());
      if (!vendor) throw new ConflictError('The vendor changed or is already archived. Refresh and try again.');
      await this.audit(transaction, principal, requestId, 'master.vendor_archived', 'vendor', id, { reason });
      return vendor;
    });
  }

  async approveVendor(principal: AuthenticatedPrincipal, id: string, expectedVersion: number, requestId: string) {
    return this.database.transaction(async (transaction) => {
      const vendor = await createMastersRepository(transaction).approveVendor(principal.companyId, id, expectedVersion, principal.userId, new Date());
      if (!vendor) throw new ConflictError('The vendor changed before approval. Refresh and try again.');
      await this.audit(transaction, principal, requestId, 'master.vendor_approved', 'vendor', id);
      return vendor;
    });
  }

  async listVendorPriceList(principal: AuthenticatedPrincipal, vendorId: string) {
    return createMastersRepository(this.database).listVendorPriceList(principal.companyId, vendorId);
  }

  async createVendorPriceListItem(principal: AuthenticatedPrincipal, vendorId: string, input: VendorPriceListCreateInput, requestId: string) {
    return this.database.transaction(async (transaction) => {
      const repository = createMastersRepository(transaction);
      const vendor = await repository.findVendor(principal.companyId, vendorId);
      if (!vendor) throw new NotFoundError('Vendor not found.');

      const item = await repository.createVendorPriceListItem({
        companyId: principal.companyId,
        vendorId,
        itemId: input.itemId,
        vendorProductCode: input.vendorProductCode,
        vendorProductName: input.vendorProductName,
        description: input.description,
        unitRate: input.unitRate,
        currency: input.currency,
        leadTimeDays: input.leadTimeDays,
        minimumOrderQuantity: input.minimumOrderQuantity,
        effectiveFrom: input.effectiveFrom,
      });

      await this.audit(transaction, principal, requestId, 'master.vendor_price_list_created', 'vendor_price_list', item!.id, { vendorId, productName: input.vendorProductName });
      return item!;
    });
  }

  async updateVendorPriceListItem(principal: AuthenticatedPrincipal, vendorId: string, priceListId: string, input: VendorPriceListUpdateInput, requestId: string) {
    return this.database.transaction(async (transaction) => {
      const repository = createMastersRepository(transaction);
      const item = await repository.updateVendorPriceListItem(principal.companyId, vendorId, priceListId, {
        itemId: input.itemId,
        vendorProductCode: input.vendorProductCode,
        vendorProductName: input.vendorProductName,
        description: input.description,
        unitRate: input.unitRate,
        currency: input.currency,
        leadTimeDays: input.leadTimeDays,
        minimumOrderQuantity: input.minimumOrderQuantity,
        effectiveFrom: input.effectiveFrom,
      }, new Date());
      if (!item) throw new NotFoundError('Price list item not found.');
      await this.audit(transaction, principal, requestId, 'master.vendor_price_list_updated', 'vendor_price_list', priceListId, { vendorId });
      return item;
    });
  }

  async deleteVendorPriceListItem(principal: AuthenticatedPrincipal, vendorId: string, priceListId: string, requestId: string) {
    return this.database.transaction(async (transaction) => {
      const repository = createMastersRepository(transaction);
      const item = await repository.deleteVendorPriceListItem(principal.companyId, vendorId, priceListId);
      if (!item) throw new NotFoundError('Price list item not found.');
      await this.audit(transaction, principal, requestId, 'master.vendor_price_list_deleted', 'vendor_price_list', priceListId, { vendorId });
      return item;
    });
  }

  async assertVendorUploadTargetExists(principal: AuthenticatedPrincipal, vendorId: string) {
    const repository = createMastersRepository(this.database);
    const vendor = await repository.findVendor(principal.companyId, vendorId);
    if (!vendor) throw new NotFoundError('Vendor not found.');
    return vendor;
  }

  async uploadVendorDocument(principal: AuthenticatedPrincipal, vendorId: string, documentType: string, file: Express.Multer.File, requestId: string) {
    try {
      const checksumSha256 = await computeFileSha256(file.path);
      return await this.database.transaction(async (transaction) => {
        const repository = createMastersRepository(transaction);
        const vendor = await repository.findVendor(principal.companyId, vendorId);
        if (!vendor) throw new NotFoundError('Vendor not found.');

        const existingDocs = await repository.listVendorDocuments(principal.companyId, vendorId);
        if (existingDocs.some((d) => d.checksumSha256 === checksumSha256)) {
          throw new AppError(
            'DUPLICATE_UPLOAD',
            'This exact document has already been uploaded for this vendor.',
            409,
          );
        }

        const committedName = await commitStagedFileToFlat(file.filename);
        const doc = await repository.createVendorDocument({
          companyId: principal.companyId,
          vendorId,
          documentType,
          originalFileName: file.originalname,
          fileSize: file.size,
          mimeType: file.mimetype,
          storageName: committedName,
          checksumSha256,
        });

        await this.audit(transaction, principal, requestId, 'master.vendor_document_uploaded', 'vendor', vendorId, { documentId: doc!.id, documentType });
        return doc!;
      });
    } catch (error) {
      await removePrivateFile(file.filename).catch(() => undefined);
      throw error;
    }
  }

  async getVendorDocument(principal: AuthenticatedPrincipal, vendorId: string, documentId: string) {
    const repository = createMastersRepository(this.database);
    const doc = await repository.findVendorDocument(principal.companyId, vendorId, documentId);
    if (!doc) throw new NotFoundError('Vendor document not found.');
    return doc;
  }

  async deleteVendorDocument(principal: AuthenticatedPrincipal, vendorId: string, documentId: string, requestId: string) {
    return this.database.transaction(async (transaction) => {
      const repository = createMastersRepository(transaction);
      const doc = await repository.deleteVendorDocument(principal.companyId, documentId);
      if (!doc) throw new NotFoundError('Document not found.');
      try {
        await removePrivateFile(doc.storageName);
      } catch {
        // file might already be removed
      }
      await this.audit(transaction, principal, requestId, 'master.vendor_document_deleted', 'vendor', vendorId, { documentId });
      return doc;
    });
  }

  async createOnboardingInvitation(principal: AuthenticatedPrincipal, input: CreateVendorInvitationInput, requestId: string) {
    return this.database.transaction(async (transaction) => {
      const repository = createMastersRepository(transaction);
      const token = randomBytes(24).toString('hex');
      const phoneNormalized = normalizePhone(input.whatsappNumber);
      if (!phoneNormalized) throw new AppError('VALIDATION_ERROR', 'Provide a valid WhatsApp mobile number.', 422);

      const expiresAt = new Date(Date.now() + (input.validDays || 14) * 24 * 60 * 60 * 1000);

      const invitation = await repository.createVendorOnboardingInvitation({
        companyId: principal.companyId,
        token,
        whatsappNumber: input.whatsappNumber,
        whatsappNumberNormalized: phoneNormalized,
        contactName: input.contactName,
        companyName: input.companyName,
        status: 'pending',
        expiresAt,
        invitedByUserId: principal.userId,
      });

      const appOrigin = process.env.APP_ORIGIN || 'http://localhost:5173';
      const registrationUrl = `${appOrigin}/vendor-registration/${token}`;
      const branding = await resolveCompanyCommercialBranding(principal.companyId);
      const cleanPhoneForWa = phoneNormalized.replace(/\D/g, '');
      const messageText = `Hello ${input.contactName}, please complete your vendor registration for ${branding.companyName} by opening this link: ${registrationUrl}\nThank you!`;
      const whatsappUrl = `https://wa.me/${cleanPhoneForWa}?text=${encodeURIComponent(messageText)}`;

      let msg91Delivery: { success: boolean; status: string; messageId?: string; error?: string } | undefined;
      if (input.sendViaMsg91 || msg91WhatsAppService.isConfigured()) {
        msg91Delivery = await msg91WhatsAppService.sendVendorInvitation({
          to: phoneNormalized,
          contactName: input.contactName,
          companyName: input.companyName,
          registrationUrl,
        });
      }

      await this.audit(transaction, principal, requestId, 'master.vendor_invitation_created', 'vendor_onboarding_invitation', invitation!.id, {
        whatsappNumber: input.whatsappNumber,
        msg91Status: msg91Delivery?.status,
        msg91MessageId: msg91Delivery?.messageId,
      });

      return {
        ...invitation!,
        registrationUrl,
        whatsappUrl,
        messageText,
        msg91Delivery,
      };
    });
  }

  async sendVendorInvitationViaMsg91(principal: AuthenticatedPrincipal, invitationId: string, requestId: string) {
    const repository = createMastersRepository(this.database);
    const invitation = await repository.findVendorOnboardingInvitationById(principal.companyId, invitationId);
    if (!invitation) throw new NotFoundError('Invitation not found.');
    if (new Date() > new Date(invitation.expiresAt)) throw new AppError('EXPIRED_INVITATION', 'This registration link has expired.', 410);

    const appOrigin = process.env.APP_ORIGIN || 'http://localhost:5173';
    const registrationUrl = `${appOrigin}/vendor-registration/${invitation.token}`;

    const result = await msg91WhatsAppService.sendVendorInvitation({
      to: invitation.whatsappNumberNormalized,
      contactName: invitation.contactName,
      companyName: invitation.companyName,
      registrationUrl,
    });

    await this.database.transaction(async (transaction) => {
      await this.audit(transaction, principal, requestId, 'master.vendor_invitation_msg91_sent', 'vendor_onboarding_invitation', invitation.id, {
        status: result.status,
        messageId: result.messageId,
        error: result.error,
      });
    });

    return result;
  }

  async getPublicOnboardingInvitation(token: string) {
    const invitation = await createMastersRepository(this.database).findVendorOnboardingInvitationByToken(token);
    if (!invitation) throw new NotFoundError('Registration link not found or invalid.');
    if (invitation.status === 'submitted') {
      return {
        status: 'submitted',
        invitation: {
          contactName: invitation.contactName,
          companyName: invitation.companyName,
          whatsappNumber: invitation.whatsappNumber,
        },
      };
    }
    if (new Date() > new Date(invitation.expiresAt)) {
      return {
        status: 'expired',
        invitation: {
          contactName: invitation.contactName,
          companyName: invitation.companyName,
          whatsappNumber: invitation.whatsappNumber,
        },
      };
    }
    return {
      status: 'pending',
      invitation: {
        contactName: invitation.contactName,
        companyName: invitation.companyName,
        whatsappNumber: invitation.whatsappNumber,
      },
    };
  }

  async submitPublicOnboarding(token: string, input: VendorCreateInput, _requestId: string) {
    return this.database.transaction(async (transaction) => {
      const repository = createMastersRepository(transaction);
      const invitation = await repository.findVendorOnboardingInvitationByToken(token);
      if (!invitation) throw new NotFoundError('Invalid registration link.');
      if (invitation.status === 'submitted') throw new ConflictError('This registration has already been submitted.');
      if (new Date() > new Date(invitation.expiresAt)) throw new AppError('EXPIRED_INVITATION', 'This registration link has expired.', 410);

      if (input.gstStatus === 'registered' && input.gstin) {
        const existingGstin = await repository.findVendorByGstin(invitation.companyId, input.gstin);
        if (existingGstin) {
          throw new ConflictError(`A vendor with GSTIN ${input.gstin} already exists in the system.`);
        }
      }

      const code = input.code || await repository.getNextVendorCode(invitation.companyId);
      const {
        primaryContact,
        additionalContacts = [],
        additionalAddresses = [],
        bankAccounts = [],
        code: _c,
        ...vendorFields
      } = input;

      const vendor = await repository.createVendor({
        ...vendorFields,
        code,
        companyId: invitation.companyId,
        displayNameNormalized: normalizeName(input.displayName),
        approvalStatus: 'pending_approval',
        status: 'inactive',
        createdByUserId: invitation.invitedByUserId!,
      });

      await repository.createVendorContact({
        ...contactValues({ ...primaryContact, isPrimary: true }),
        companyId: invitation.companyId,
        vendorId: vendor!.id,
        createdByUserId: vendor!.createdByUserId,
      });

      for (const contact of additionalContacts) {
        await repository.createVendorContact({
          ...contactValues({ ...contact, isPrimary: false }),
          companyId: invitation.companyId,
          vendorId: vendor!.id,
          createdByUserId: vendor!.createdByUserId,
        });
      }

      await repository.createVendorAddress({
        companyId: invitation.companyId,
        vendorId: vendor!.id,
        addressType: 'registered',
        addressLine1: input.addressLine1,
        addressLine2: input.addressLine2,
        city: input.city,
        state: input.state,
        postalCode: input.postalCode,
        country: input.country || 'India',
        isDefault: true,
      });

      for (const addr of additionalAddresses) {
        await repository.createVendorAddress({
          companyId: invitation.companyId,
          vendorId: vendor!.id,
          addressType: addr.addressType || 'office',
          addressLine1: addr.addressLine1,
          addressLine2: addr.addressLine2,
          city: addr.city,
          state: addr.state,
          postalCode: addr.postalCode,
          country: addr.country || 'India',
          isDefault: addr.isDefault || false,
        });
      }

      for (const bank of bankAccounts) {
        await repository.createVendorBankAccount({
          companyId: invitation.companyId,
          vendorId: vendor!.id,
          accountHolderName: bank.accountHolderName,
          accountNumber: bank.accountNumber,
          ifscCode: bank.ifscCode.toUpperCase(),
          bankName: bank.bankName,
          branch: bank.branch,
          upiId: bank.upiId,
          verificationStatus: 'pending_verification',
          verifiedByUserId: null,
          verifiedAt: null,
          isDefault: false,
        });
      }

      const updatedInvitation = await repository.updateVendorOnboardingInvitation(token, {
        status: 'submitted',
        vendorId: vendor!.id,
        submittedAt: new Date(),
      }, new Date());
      if (!updatedInvitation) {
        throw new ConflictError('This registration has already been submitted.');
      }

      return {
        success: true,
        vendorId: vendor!.id,
        code: vendor!.code,
        displayName: vendor!.displayName,
      };
    });
  }

  async assertPublicOnboardingUploadAllowed(token: string) {
    const repository = createMastersRepository(this.database);
    const invitation = await repository.findVendorOnboardingInvitationByToken(token);
    if (!invitation) throw new NotFoundError('Invalid registration link.');
    if (new Date() > new Date(invitation.expiresAt)) {
      throw new AppError('EXPIRED_INVITATION', 'This registration link has expired.', 410);
    }
    if (!invitation.vendorId) {
      throw new AppError('PRECONDITION_FAILED', 'Submit the vendor form before uploading documents.', 400);
    }
    const existingDocs = await repository.listVendorDocuments(invitation.companyId, invitation.vendorId);
    if (existingDocs.length >= 10) {
      throw new AppError('UPLOAD_QUOTA_EXCEEDED', 'Maximum 10 documents allowed per onboarding submission.', 429);
    }
    return { invitation, existingDocs };
  }

  async uploadPublicOnboardingDocument(token: string, documentType: string, file: Express.Multer.File) {
    try {
      const checksumSha256 = await computeFileSha256(file.path);
      return await this.database.transaction(async (transaction) => {
        const repository = createMastersRepository(transaction);
        const invitation = await repository.findVendorOnboardingInvitationByToken(token);
        if (!invitation) throw new NotFoundError('Invalid registration link.');
        if (new Date() > new Date(invitation.expiresAt)) {
          throw new AppError('EXPIRED_INVITATION', 'This registration link has expired.', 410);
        }
        if (!invitation.vendorId) {
          throw new AppError('PRECONDITION_FAILED', 'Submit the vendor form before uploading documents.', 400);
        }

        const existingDocs = await repository.listVendorDocuments(invitation.companyId, invitation.vendorId);
        if (existingDocs.length >= 10) {
          throw new AppError('UPLOAD_QUOTA_EXCEEDED', 'Maximum 10 documents allowed per onboarding submission.', 429);
        }
        const existingBytes = existingDocs.reduce((sum, item) => sum + (item.fileSize ?? 0), 0);
        if (existingBytes + file.size > 50 * 1024 * 1024) {
          throw new AppError('UPLOAD_QUOTA_EXCEEDED', 'Total uploaded document size exceeds the 50 MB limit.', 429);
        }
        if (existingDocs.some((d) => d.checksumSha256 === checksumSha256)) {
          throw new AppError(
            'DUPLICATE_UPLOAD',
            'This exact document has already been uploaded.',
            409,
          );
        }

        const committedName = await commitStagedFileToFlat(file.filename);
        const doc = await repository.createVendorDocument({
          companyId: invitation.companyId,
          vendorId: invitation.vendorId,
          documentType,
          originalFileName: file.originalname,
          fileSize: file.size,
          mimeType: file.mimetype,
          storageName: committedName,
          checksumSha256,
        });

        return doc!;
      });
    } catch (error) {
      await removePrivateFile(file.filename).catch(() => undefined);
      throw error;
    }
  }

  async verifyVendorBankAccount(
    principal: AuthenticatedPrincipal,
    vendorId: string,
    bankAccountId: string,
    makeDefault: boolean,
    requestId: string,
  ) {
    if (!hasPermission(principal, 'procurement.vendor.manage')) {
      throw new ForbiddenError('Missing permission to manage vendor bank accounts.');
    }
    return this.database.transaction(async (transaction) => {
      const repository = createMastersRepository(transaction);
      const vendor = await repository.findVendor(principal.companyId, vendorId);
      if (!vendor) throw new NotFoundError('Vendor not found.');
      const existing = await repository.findVendorBankAccountById(principal.companyId, vendorId, bankAccountId);
      if (!existing) throw new NotFoundError('Vendor bank account not found.');

      const now = new Date();
      const verified = await repository.verifyVendorBankAccount(
        principal.companyId,
        vendorId,
        bankAccountId,
        principal.userId,
        makeDefault,
        now,
      );
      if (!verified) throw new NotFoundError('Vendor bank account not found.');

      await this.audit(transaction, principal, requestId, 'master.vendor_bank_account_verified', 'vendor', vendorId, {
        bankAccountId,
        makeDefault,
      });
      return verified;
    });
  }

  private audit(
    transaction: Parameters<Parameters<Database['transaction']>[0]>[0],
    principal: AuthenticatedPrincipal,
    requestId: string,
    action: string,
    targetType: string,
    targetId: string,
    metadata: Record<string, unknown> = {},
  ) {
    return createAuthRepository(transaction).appendAuditEvent({
      companyId: principal.companyId,
      actorUserId: principal.userId,
      action,
      targetType,
      targetId,
      requestId,
      metadata,
    });
  }
}

export const mastersService = new MastersService();
