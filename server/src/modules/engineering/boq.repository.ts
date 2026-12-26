import { and, asc, count, desc, eq, ilike, inArray, max, or, sql } from 'drizzle-orm';
import type { DatabaseExecutor } from '../../infrastructure/database/db.js';
import { isMasterCatalogItemCondition } from '../masters/catalogScope.js';
import {
  isCustomSpecificationOverride,
  loadFamilySpecsMetaMap,
  resolveFamilyScopeDescription,
} from './documentGroupingMeta.js';
import {
  boqLines,
  boqReviewActions,
  boqRevisionContributors,
  boqRevisions,
  boqTemplateItems,
  boqTemplates,
  designJobs,
  designPackageRevisions,
  estimateCostLines,
  itemCategories,
  itemDefaultAccessories,
  itemFamilies,
  itemFamilySpecifications,
  items,
  leadPurposes,
  leads,
  marketSectors,
  units,
  users,
} from '../../infrastructure/database/schema/index.js';

export function createBoqRepository(executor: DatabaseExecutor) {
  return {
    async listTemplates(
      companyId: string,
      filters?: {
        search?: string;
        sectorId?: string;
        purposeId?: string;
        status?: 'draft' | 'active' | 'inactive';
        limit?: number;
        offset?: number;
      },
    ) {
      const pattern = filters?.search ? `%${filters.search}%` : undefined;
      const where = and(
        eq(boqTemplates.companyId, companyId),
        filters?.sectorId ? eq(boqTemplates.sectorId, filters.sectorId) : undefined,
        filters?.purposeId ? eq(boqTemplates.purposeId, filters.purposeId) : undefined,
        filters?.status ? eq(boqTemplates.status, filters.status) : undefined,
        pattern
          ? or(
              ilike(boqTemplates.name, pattern),
              ilike(boqTemplates.code, pattern),
              ilike(boqTemplates.description, pattern),
              ilike(marketSectors.name, pattern),
              ilike(leadPurposes.name, pattern),
            )
          : undefined,
      );
      const [rows, totalRows] = await Promise.all([
        executor
          .select({
            id: boqTemplates.id,
            code: boqTemplates.code,
            sectorId: boqTemplates.sectorId,
            sectorName: marketSectors.name,
            purposeId: boqTemplates.purposeId,
            purposeName: leadPurposes.name,
            name: boqTemplates.name,
            description: boqTemplates.description,
            costingUserId: boqTemplates.costingUserId,
            costingUserName: sql<string | null>`(select ${users.name} from ${users} where ${users.id} = ${boqTemplates.costingUserId})`,
            purchaseHeadUserId: boqTemplates.purchaseHeadUserId,
            purchaseHeadUserName: sql<string | null>`(select ${users.name} from ${users} where ${users.id} = ${boqTemplates.purchaseHeadUserId})`,
            adminApproverUserId: boqTemplates.adminApproverUserId,
            adminApproverUserName: sql<string | null>`(select ${users.name} from ${users} where ${users.id} = ${boqTemplates.adminApproverUserId})`,
            status: boqTemplates.status,
            rowVersion: boqTemplates.rowVersion,
            updatedAt: boqTemplates.updatedAt,
          })
          .from(boqTemplates)
          .innerJoin(marketSectors, eq(marketSectors.id, boqTemplates.sectorId))
          .leftJoin(leadPurposes, eq(leadPurposes.id, boqTemplates.purposeId))
          .where(where)
          .orderBy(asc(marketSectors.name), asc(boqTemplates.name))
          .limit(filters?.limit ?? 100)
          .offset(filters?.offset ?? 0),
        executor
          .select({ count: count() })
          .from(boqTemplates)
          .innerJoin(marketSectors, eq(marketSectors.id, boqTemplates.sectorId))
          .leftJoin(leadPurposes, eq(leadPurposes.id, boqTemplates.purposeId))
          .where(where),
      ]);
      const counts =
        rows.length === 0
          ? []
          : await executor
              .select({
                templateId: boqTemplateItems.templateId,
                itemCount: sql<number>`count(*)::int`,
                sectionCount: sql<number>`count(distinct ${boqTemplateItems.section})::int`,
              })
              .from(boqTemplateItems)
              .where(
                and(
                  eq(boqTemplateItems.companyId, companyId),
                  inArray(
                    boqTemplateItems.templateId,
                    rows.map((r) => r.id),
                  ),
                ),
              )
              .groupBy(boqTemplateItems.templateId);
      const countMap = new Map(counts.map((c) => [c.templateId, c]));
      return {
        items: rows.map((row) => ({
          ...row,
          purposeName: row.purposeName ?? null,
          itemCount: Number(countMap.get(row.id)?.itemCount ?? 0),
          sectionCount: Number(countMap.get(row.id)?.sectionCount ?? 0),
        })),
        total: Number(totalRows[0]?.count ?? 0),
      };
    },

    async findTemplate(companyId: string, templateId: string) {
      const [row] = await executor.select().from(boqTemplates).where(and(
        eq(boqTemplates.companyId, companyId), eq(boqTemplates.id, templateId),
      )).limit(1);
      return row;
    },

    async findTemplateDetail(companyId: string, templateId: string) {
      const [row] = await executor
        .select({
          id: boqTemplates.id,
          code: boqTemplates.code,
          sectorId: boqTemplates.sectorId,
          sectorName: marketSectors.name,
          purposeId: boqTemplates.purposeId,
          purposeName: leadPurposes.name,
          name: boqTemplates.name,
          description: boqTemplates.description,
          sectionOrder: boqTemplates.sectionOrderJsonb,
          costingUserId: boqTemplates.costingUserId,
          costingUserName: sql<string | null>`(select ${users.name} from ${users} where ${users.id} = ${boqTemplates.costingUserId})`,
          purchaseHeadUserId: boqTemplates.purchaseHeadUserId,
          purchaseHeadUserName: sql<string | null>`(select ${users.name} from ${users} where ${users.id} = ${boqTemplates.purchaseHeadUserId})`,
          adminApproverUserId: boqTemplates.adminApproverUserId,
          adminApproverUserName: sql<string | null>`(select ${users.name} from ${users} where ${users.id} = ${boqTemplates.adminApproverUserId})`,
          status: boqTemplates.status,
          rowVersion: boqTemplates.rowVersion,
          updatedAt: boqTemplates.updatedAt,
        })
        .from(boqTemplates)
        .innerJoin(marketSectors, eq(marketSectors.id, boqTemplates.sectorId))
        .leftJoin(leadPurposes, eq(leadPurposes.id, boqTemplates.purposeId))
        .where(and(eq(boqTemplates.companyId, companyId), eq(boqTemplates.id, templateId)))
        .limit(1);
      return row ? { ...row, purposeName: row.purposeName ?? null, sectionOrder: row.sectionOrder ?? null } : undefined;
    },

    async findTemplateByCode(companyId: string, code: string) {
      const [row] = await executor
        .select()
        .from(boqTemplates)
        .where(and(eq(boqTemplates.companyId, companyId), eq(boqTemplates.code, code)))
        .limit(1);
      return row;
    },

    async findTemplateBySector(companyId: string, sectorId: string) {
      const [row] = await executor.select().from(boqTemplates).where(and(
        eq(boqTemplates.companyId, companyId), eq(boqTemplates.sectorId, sectorId),
      )).limit(1);
      return row;
    },

    async findActiveTemplateForJob(companyId: string, jobId: string) {
      const [row] = await executor.select({ template: boqTemplates, sectorName: marketSectors.name })
        .from(designJobs)
        .innerJoin(leads, eq(leads.id, designJobs.leadId))
        .innerJoin(marketSectors, eq(marketSectors.id, leads.sectorId))
        .innerJoin(boqTemplates, and(eq(boqTemplates.sectorId, leads.sectorId), eq(boqTemplates.status, 'active')))
        .where(and(eq(designJobs.companyId, companyId), eq(designJobs.id, jobId), eq(boqTemplates.companyId, companyId)))
        .orderBy(
          sql`case when ${boqTemplates.purposeId} = ${leads.purposeId} then 0 when ${boqTemplates.purposeId} is null then 1 else 2 end`,
          desc(boqTemplates.updatedAt),
        )
        .limit(1);
      return row;
    },

    listTemplateItems(companyId: string, templateId: string) {
      return executor.select({
        id: boqTemplateItems.id,
        parentLineId: boqTemplateItems.parentLineId,
        lineVisibility: boqTemplateItems.lineVisibility,
        itemId: boqTemplateItems.itemId,
        section: boqTemplateItems.section,
        sortOrder: boqTemplateItems.sortOrder,
        defaultQuantity: boqTemplateItems.defaultQuantity,
        notes: boqTemplateItems.notes,
        itemCode: items.code,
        itemName: items.name,
        specification: items.specification,
        itemStatus: items.status,
        itemType: items.itemType,
        defaultBoqVisibility: items.defaultBoqVisibility,
        variantLabel: items.variantLabel,
        categoryId: itemCategories.id,
        categoryName: itemCategories.name,
        categoryDisplayOrder: itemCategories.displayOrder,
        familyId: itemFamilies.id,
        familyName: itemFamilies.name,
        familyGroupVariantsInPdf: itemFamilies.groupVariantsInPdf,
        createdVia: items.createdVia,
        unitId: units.id,
        unitSymbol: units.symbol,
        unitStatus: units.status,
        allowFractional: units.allowFractional,
      }).from(boqTemplateItems)
        .innerJoin(items, eq(items.id, boqTemplateItems.itemId))
        .innerJoin(itemCategories, eq(itemCategories.id, items.categoryId))
        .leftJoin(itemFamilies, eq(itemFamilies.id, items.familyId))
        .innerJoin(units, eq(units.id, items.unitId))
        .where(and(eq(boqTemplateItems.companyId, companyId), eq(boqTemplateItems.templateId, templateId)))
        .orderBy(asc(boqTemplateItems.sortOrder));
    },

    async createTemplate(input: typeof boqTemplates.$inferInsert) {
      const [row] = await executor.insert(boqTemplates).values(input).returning();
      return row!;
    },

    async updateTemplate(companyId: string, templateId: string, expectedVersion: number, values: Partial<typeof boqTemplates.$inferInsert>) {
      const [row] = await executor.update(boqTemplates).set({
        ...values, rowVersion: sql`${boqTemplates.rowVersion} + 1`, updatedAt: new Date(),
      }).where(and(eq(boqTemplates.companyId, companyId), eq(boqTemplates.id, templateId),
        eq(boqTemplates.rowVersion, expectedVersion))).returning();
      return row;
    },

    async replaceTemplateItems(
      companyId: string,
      templateId: string,
      values: Array<{
        clientId?: string;
        parentClientId?: string | null;
        lineVisibility?: 'customer' | 'internal_bundled';
        itemId: string;
        section: string;
        defaultQuantity?: string;
        notes?: string | null;
      }>,
    ) {
      await executor.delete(boqTemplateItems).where(and(
        eq(boqTemplateItems.companyId, companyId), eq(boqTemplateItems.templateId, templateId),
      ));
      const clientToDbId = new Map<string, string>();
      const entries = values.map((value, index) => ({
        value,
        sortOrder: index + 1,
        visibility: value.lineVisibility ?? 'customer',
      }));
      for (const entry of entries) {
        if (entry.visibility !== 'customer') continue;
        const [inserted] = await executor.insert(boqTemplateItems).values({
          companyId,
          templateId,
          parentLineId: null,
          lineVisibility: 'customer',
          itemId: entry.value.itemId,
          section: entry.value.section,
          sortOrder: entry.sortOrder,
          defaultQuantity: entry.value.defaultQuantity ?? '1.0000',
          notes: entry.value.notes ?? null,
        }).returning({ id: boqTemplateItems.id });
        if (entry.value.clientId && inserted) {
          clientToDbId.set(entry.value.clientId, inserted.id);
        }
      }
      for (const entry of entries) {
        if (entry.visibility !== 'internal_bundled') continue;
        const parentDbId = entry.value.parentClientId ? clientToDbId.get(entry.value.parentClientId) ?? null : null;
        await executor.insert(boqTemplateItems).values({
          companyId,
          templateId,
          parentLineId: parentDbId,
          lineVisibility: 'internal_bundled',
          itemId: entry.value.itemId,
          section: entry.value.section,
          sortOrder: entry.sortOrder,
          defaultQuantity: entry.value.defaultQuantity ?? '1.0000',
          notes: entry.value.notes ?? null,
        });
      }
    },

    async bumpTemplateForSync(
      companyId: string,
      templateId: string,
      expectedVersion: number,
      sectionOrder?: string[] | null,
    ) {
      const [row] = await executor.update(boqTemplates).set({
        ...(sectionOrder !== undefined ? { sectionOrderJsonb: sectionOrder } : {}),
        rowVersion: sql`${boqTemplates.rowVersion} + 1`,
        updatedAt: new Date(),
      }).where(and(
        eq(boqTemplates.companyId, companyId),
        eq(boqTemplates.id, templateId),
        eq(boqTemplates.rowVersion, expectedVersion),
        inArray(boqTemplates.status, ['draft', 'active']),
      )).returning();
      return row;
    },

    async listTemplateItemIds(companyId: string, templateId: string) {
      const rows = await executor.select({ id: boqTemplateItems.id })
        .from(boqTemplateItems)
        .where(and(eq(boqTemplateItems.companyId, companyId), eq(boqTemplateItems.templateId, templateId)));
      return rows.map((r) => r.id);
    },

    async offsetTemplateItemSortOrders(companyId: string, templateId: string) {
      await executor.update(boqTemplateItems).set({
        sortOrder: sql`${boqTemplateItems.sortOrder} + 1000000`,
      }).where(and(eq(boqTemplateItems.companyId, companyId), eq(boqTemplateItems.templateId, templateId)));
    },

    async createTemplateItem(input: typeof boqTemplateItems.$inferInsert) {
      const [row] = await executor.insert(boqTemplateItems).values(input).returning();
      return row!;
    },

    async updateTemplateItem(
      companyId: string,
      templateId: string,
      id: string,
      values: Partial<typeof boqTemplateItems.$inferInsert>,
    ) {
      const [row] = await executor.update(boqTemplateItems).set(values).where(and(
        eq(boqTemplateItems.companyId, companyId),
        eq(boqTemplateItems.templateId, templateId),
        eq(boqTemplateItems.id, id),
      )).returning();
      return row!;
    },

    async deleteTemplateItemsNotIn(companyId: string, templateId: string, keepIds: string[]) {
      if (keepIds.length === 0) {
        await executor.delete(boqTemplateItems).where(and(
          eq(boqTemplateItems.companyId, companyId),
          eq(boqTemplateItems.templateId, templateId),
        ));
        return;
      }
      await executor.delete(boqTemplateItems).where(and(
        eq(boqTemplateItems.companyId, companyId),
        eq(boqTemplateItems.templateId, templateId),
        sql`${boqTemplateItems.id} not in (${sql.join(keepIds.map((id) => sql`${id}`), sql`, `)})`,
      ));
    },
    listEligibleDesignRevisions(companyId: string, jobId: string) {
      return executor.select({
        id: designPackageRevisions.id,
        revisionNumber: designPackageRevisions.revisionNumber,
        title: designPackageRevisions.title,
        status: designPackageRevisions.status,
      }).from(designPackageRevisions).where(and(
        eq(designPackageRevisions.companyId, companyId),
        eq(designPackageRevisions.designJobId, jobId),
        eq(designPackageRevisions.status, 'customer_approved'),
      )).orderBy(desc(designPackageRevisions.revisionNumber));
    },

    async listActiveTemplatesSummary(companyId: string) {
      const templates = await executor.select({
        id: boqTemplates.id,
        code: boqTemplates.code,
        sectorId: boqTemplates.sectorId,
        sectorName: marketSectors.name,
        name: boqTemplates.name,
      }).from(boqTemplates)
        .innerJoin(marketSectors, eq(marketSectors.id, boqTemplates.sectorId))
        .where(and(eq(boqTemplates.companyId, companyId), eq(boqTemplates.status, 'active')))
        .orderBy(asc(marketSectors.name), asc(boqTemplates.name));
      if (templates.length === 0) return [];
      const counts = await executor.select({
        templateId: boqTemplateItems.templateId,
        count: sql<number>`count(*)::int`,
      }).from(boqTemplateItems)
        .where(and(eq(boqTemplateItems.companyId, companyId), inArray(boqTemplateItems.templateId, templates.map((t) => t.id))))
        .groupBy(boqTemplateItems.templateId);
      const countMap = new Map(counts.map((c) => [c.templateId, Number(c.count)]));
      return templates.map((t) => ({ ...t, itemCount: countMap.get(t.id) ?? 0 }));
    },

    async listDefaultAccessoriesByParentIds(companyId: string, parentItemIds: string[]) {
      if (parentItemIds.length === 0) return [];
      return executor
        .select({
          parentItemId: itemDefaultAccessories.parentItemId,
          childItemId: itemDefaultAccessories.childItemId,
          childItemCode: items.code,
          childItemName: items.name,
          specification: items.specification,
          unitId: units.id,
          unitName: units.name,
          unitSymbol: units.symbol,
          allowFractional: units.allowFractional,
          defaultQtyPerUnit: itemDefaultAccessories.defaultQtyPerUnit,
          notes: itemDefaultAccessories.notes,
          sortOrder: itemDefaultAccessories.sortOrder,
        })
        .from(itemDefaultAccessories)
        .innerJoin(items, eq(items.id, itemDefaultAccessories.childItemId))
        .innerJoin(units, eq(units.id, items.unitId))
        .where(
          and(
            eq(itemDefaultAccessories.companyId, companyId),
            inArray(itemDefaultAccessories.parentItemId, parentItemIds),
            eq(items.status, 'active'),
            eq(units.status, 'active'),
          ),
        )
        .orderBy(asc(itemDefaultAccessories.sortOrder), asc(items.name));
    },

    async searchActiveItems(
      companyId: string,
      filters: { search?: string; categoryId?: string; familyId?: string; limit: number; offset: number },
    ) {
      const searchTokens = filters.search
        ? filters.search
            .toLowerCase()
            .replace(/\b(?:[a-z]\.){2,}[a-z]?\.?/g, (m) => m.replace(/\./g, ''))
            .replace(/[-/]+/g, ' ')
            .replace(/(\d)([a-z])/g, '$1 $2')
            .replace(/([a-z])(\d)/g, '$1 $2')
            .split(/\s+/)
            .filter(Boolean)
        : [];
      const tokenFilters = searchTokens.map((token) => {
        const pattern = `%${token}%`;
        return or(
          sql`replace(lower(${items.code}), '.', '') like ${pattern}`,
          sql`replace(lower(${items.name}), '.', '') like ${pattern}`,
          sql`replace(lower(coalesce(${items.specification}, '')), '.', '') like ${pattern}`,
          sql`replace(lower(${itemCategories.name}), '.', '') like ${pattern}`,
          sql`replace(lower(coalesce(${itemFamilies.name}, '')), '.', '') like ${pattern}`,
        )!;
      });
      const where = and(
        eq(items.companyId, companyId),
        isMasterCatalogItemCondition(),
        eq(items.status, 'active'),
        eq(units.status, 'active'),
        filters.categoryId ? eq(items.categoryId, filters.categoryId) : undefined,
        filters.familyId ? eq(items.familyId, filters.familyId) : undefined,
        ...tokenFilters,
      );
      const [rows, totalRows] = await Promise.all([
        executor
          .select({
            id: items.id,
            code: items.code,
            name: items.name,
            specification: items.specification,
            itemType: items.itemType,
            defaultBoqVisibility: items.defaultBoqVisibility,
            variantLabel: items.variantLabel,
            categoryId: itemCategories.id,
            categoryName: itemCategories.name,
            categoryDisplayOrder: itemCategories.displayOrder,
            familyId: itemFamilies.id,
            familyName: itemFamilies.name,
            familyGroupVariantsInPdf: itemFamilies.groupVariantsInPdf,
            unitId: units.id,
            unitName: units.name,
            unitSymbol: units.symbol,
            allowFractional: units.allowFractional,
          })
          .from(items)
          .innerJoin(units, eq(units.id, items.unitId))
          .innerJoin(itemCategories, eq(itemCategories.id, items.categoryId))
          .leftJoin(itemFamilies, eq(itemFamilies.id, items.familyId))
          .where(where)
          .orderBy(
            filters.search
              ? sql`case when ${items.createdVia} = 'manual' then 0 when ${items.createdVia} = 'inline_variant' then 1 else 2 end asc`
              : sql`1`,
            asc(items.name),
            asc(items.id),
          )
          .limit(filters.limit)
          .offset(filters.offset),
        executor
          .select({ count: count() })
          .from(items)
          .innerJoin(units, eq(units.id, items.unitId))
          .innerJoin(itemCategories, eq(itemCategories.id, items.categoryId))
          .leftJoin(itemFamilies, eq(itemFamilies.id, items.familyId))
          .where(where),
      ]);
      const accessories = await this.listDefaultAccessoriesByParentIds(
        companyId,
        rows.map((r) => r.id),
      );
      const accMap = new Map<string, typeof accessories>();
      for (const acc of accessories) {
        const list = accMap.get(acc.parentItemId) ?? [];
        list.push(acc);
        accMap.set(acc.parentItemId, list);
      }
      return {
        items: rows.map((row) => ({
          ...row,
          defaultAccessories: accMap.get(row.id) ?? [],
        })),
        total: Number(totalRows[0]?.count ?? 0),
      };
    },

    async listActiveCategoriesAndFamilies(companyId: string) {
      const [categories, families, familySpecs] = await Promise.all([
        executor
          .select({
            id: itemCategories.id,
            code: itemCategories.code,
            name: itemCategories.name,
            displayOrder: itemCategories.displayOrder,
          })
          .from(itemCategories)
          .where(and(eq(itemCategories.companyId, companyId), eq(itemCategories.status, 'active')))
          .orderBy(asc(itemCategories.displayOrder), asc(itemCategories.name)),
        executor
          .select({
            id: itemFamilies.id,
            code: itemFamilies.code,
            name: itemFamilies.name,
            categoryId: itemFamilies.categoryId,
            categoryName: itemCategories.name,
            defaultUnitId: itemFamilies.defaultUnitId,
            unitSymbol: units.symbol,
            allowFractional: units.allowFractional,
            groupVariantsInPdf: itemFamilies.groupVariantsInPdf,
            allowInlineVariantConfig: itemFamilies.allowInlineVariantConfig,
            variantCodePrefix: itemFamilies.variantCodePrefix,
            variantNameTemplate: itemFamilies.variantNameTemplate,
            variantLabelTemplate: itemFamilies.variantLabelTemplate,
          })
          .from(itemFamilies)
          .innerJoin(itemCategories, eq(itemCategories.id, itemFamilies.categoryId))
          .leftJoin(units, eq(units.id, itemFamilies.defaultUnitId))
          .where(and(eq(itemFamilies.companyId, companyId), eq(itemFamilies.status, 'active')))
          .orderBy(asc(itemFamilies.name)),
        executor
          .select({
            familyId: itemFamilySpecifications.familyId,
            key: itemFamilySpecifications.key,
            label: itemFamilySpecifications.label,
            valueType: itemFamilySpecifications.valueType,
            unitLabel: itemFamilySpecifications.unitLabel,
            unitOptionsJsonb: itemFamilySpecifications.unitOptionsJsonb,
            isRequired: itemFamilySpecifications.isRequired,
            sortOrder: itemFamilySpecifications.sortOrder,
          })
          .from(itemFamilySpecifications)
          .where(eq(itemFamilySpecifications.companyId, companyId))
          .orderBy(asc(itemFamilySpecifications.sortOrder), asc(itemFamilySpecifications.key)),
      ]);
      const specsByFamily = new Map<string, typeof familySpecs>();
      for (const spec of familySpecs) {
        const list = specsByFamily.get(spec.familyId) ?? [];
        list.push(spec);
        specsByFamily.set(spec.familyId, list);
      }
      return {
        categories,
        families: families.map((f) => ({
          ...f,
          specifications: specsByFamily.get(f.id) ?? [],
        })),
      };
    },

    async listActiveItems(companyId: string, search?: string) {
      const rows = await executor.select({
        id: items.id,
        code: items.code,
        name: items.name,
        specification: items.specification,
        variantLabel: items.variantLabel,
        itemType: items.itemType,
        defaultBoqVisibility: items.defaultBoqVisibility,
        categoryId: itemCategories.id,
        categoryName: itemCategories.name,
        categoryDisplayOrder: itemCategories.displayOrder,
        familyId: itemFamilies.id,
        familyCode: itemFamilies.code,
        familyName: itemFamilies.name,
        familyGroupVariantsInPdf: itemFamilies.groupVariantsInPdf,
        familyGroupVariantsInDocuments: itemFamilies.groupVariantsInDocuments,
        familyScopeDescription: itemFamilies.scopeDescription,
        sharedBoqDescription: itemFamilies.sharedBoqDescription,
        createdVia: items.createdVia,
        specificationValues: items.specificationValues,
        unitId: units.id,
        unitName: units.name,
        unitSymbol: units.symbol,
        allowFractional: units.allowFractional,
      }).from(items)
        .innerJoin(units, eq(units.id, items.unitId))
        .innerJoin(itemCategories, eq(itemCategories.id, items.categoryId))
        .leftJoin(itemFamilies, eq(itemFamilies.id, items.familyId))
        .where(and(
          eq(items.companyId, companyId), isMasterCatalogItemCondition(), eq(items.status, 'active'), eq(units.status, 'active'),
          search ? or(ilike(items.code, `%${search}%`), ilike(items.name, `%${search}%`), ilike(items.specification, `%${search}%`), ilike(itemCategories.name, `%${search}%`), ilike(itemFamilies.name, `%${search}%`)) : undefined,
        )).orderBy(
          search
            ? sql`case when ${items.createdVia} = 'manual' then 0 when ${items.createdVia} = 'inline_variant' then 1 else 2 end asc`
            : sql`1`,
          asc(items.name),
          asc(items.id),
        ).limit(search ? 500 : 2000);
      const [accessories, familySpecsMap] = await Promise.all([
        this.listDefaultAccessoriesByParentIds(
          companyId,
          rows.map((r) => r.id),
        ),
        loadFamilySpecsMetaMap(executor, companyId, rows.map((r) => r.familyId)),
      ]);
      const accMap = new Map<string, typeof accessories>();
      for (const acc of accessories) {
        const list = accMap.get(acc.parentItemId) ?? [];
        list.push(acc);
        accMap.set(acc.parentItemId, list);
      }
      return rows.map((row) => ({
        ...row,
        familyScopeDescription: resolveFamilyScopeDescription(
          row.sharedBoqDescription,
          row.familyScopeDescription,
        ),
        familyGroupVariantsInDocuments: row.familyId
          ? (row.familyGroupVariantsInDocuments ?? true)
          : false,
        specificationValues: (row.specificationValues as Record<string, string> | null) ?? null,
        familySpecsMeta: row.familyId ? (familySpecsMap.get(row.familyId) ?? []) : [],
        defaultAccessories: accMap.get(row.id) ?? [],
      }));
    },

    async findActiveItemsByIds(companyId: string, itemIds: string[]) {
      if (itemIds.length === 0) return [];
      return executor.select({
        id: items.id,
        code: items.code,
        name: items.name,
        specification: items.specification,
        itemType: items.itemType,
        defaultBoqVisibility: items.defaultBoqVisibility,
        categoryName: itemCategories.name,
        familyName: itemFamilies.name,
        unitId: units.id,
        unitName: units.name,
        unitSymbol: units.symbol,
        allowFractional: units.allowFractional,
      }).from(items)
        .innerJoin(units, eq(units.id, items.unitId))
        .innerJoin(itemCategories, eq(itemCategories.id, items.categoryId))
        .leftJoin(itemFamilies, eq(itemFamilies.id, items.familyId))
        .where(and(
          eq(items.companyId, companyId),
          inArray(items.id, itemIds),
          eq(items.status, 'active'),
          eq(units.status, 'active'),
        ));
    },

    async findActiveItem(companyId: string, itemId: string) {
      const [item] = await executor.select({
        id: items.id,
        code: items.code,
        name: items.name,
        specification: items.specification,
        categoryName: itemCategories.name,
        familyName: itemFamilies.name,
        unitId: units.id,
        unitName: units.name,
        unitSymbol: units.symbol,
        allowFractional: units.allowFractional,
      }).from(items)
        .innerJoin(units, eq(units.id, items.unitId))
        .innerJoin(itemCategories, eq(itemCategories.id, items.categoryId))
        .leftJoin(itemFamilies, eq(itemFamilies.id, items.familyId))
        .where(and(
          eq(items.companyId, companyId), isMasterCatalogItemCondition(), eq(items.id, itemId), eq(items.status, 'active'), eq(units.status, 'active'),
        )).limit(1);
      return item;
    },

    async findRevisionById(companyId: string, boqId: string) {
      const [revision] = await executor.select().from(boqRevisions).where(and(
        eq(boqRevisions.companyId, companyId), eq(boqRevisions.id, boqId),
      )).limit(1);
      return revision;
    },

    listRevisions(companyId: string, jobId: string) {
      return executor.select().from(boqRevisions).where(and(
        eq(boqRevisions.companyId, companyId), eq(boqRevisions.designJobId, jobId),
      )).orderBy(desc(boqRevisions.revisionNumber));
    },

    async findRevision(companyId: string, jobId: string, boqId: string) {
      const [revision] = await executor.select().from(boqRevisions).where(and(
        eq(boqRevisions.companyId, companyId), eq(boqRevisions.designJobId, jobId), eq(boqRevisions.id, boqId),
      )).limit(1);
      return revision;
    },

    async nextRevisionNumber(companyId: string, jobId: string) {
      const [row] = await executor.select({ value: max(boqRevisions.revisionNumber) }).from(boqRevisions).where(and(eq(boqRevisions.companyId, companyId), eq(boqRevisions.designJobId, jobId)));
      return Number(row?.value ?? 0) + 1;
    },

    async createRevision(input: typeof boqRevisions.$inferInsert) {
      const [row] = await executor.insert(boqRevisions).values(input).returning();
      return row!;
    },

    async addContributor(companyId: string, boqId: string, userId: string, contribution: 'quantity' | 'costing') {
      await executor.insert(boqRevisionContributors).values({
        companyId, boqRevisionId: boqId, userId, contribution,
      }).onConflictDoUpdate({
        target: [boqRevisionContributors.boqRevisionId, boqRevisionContributors.userId],
        set: { contribution },
      });
    },

    async hasContributor(companyId: string, boqId: string, userId: string) {
      const [row] = await executor.select({ userId: boqRevisionContributors.userId })
        .from(boqRevisionContributors).where(and(
          eq(boqRevisionContributors.companyId, companyId),
          eq(boqRevisionContributors.boqRevisionId, boqId),
          eq(boqRevisionContributors.userId, userId),
        )).limit(1);
      return Boolean(row);
    },

    listLines(companyId: string, boqId: string) {
      return executor.select().from(boqLines).where(and(eq(boqLines.companyId, companyId), eq(boqLines.boqRevisionId, boqId))).orderBy(asc(boqLines.sortOrder), asc(boqLines.id));
    },

    async listLineMeta(companyId: string, boqId: string) {
      const rows = await executor.select({
        lineId: boqLines.id,
        lineSpecification: boqLines.specificationSnapshot,
        itemSpecification: items.specification,
        specificationValues: items.specificationValues,
        categoryId: itemCategories.id,
        categoryName: itemCategories.name,
        categoryDisplayOrder: itemCategories.displayOrder,
        familyId: itemFamilies.id,
        familyCode: itemFamilies.code,
        familyName: itemFamilies.name,
        familyScopeDescription: itemFamilies.scopeDescription,
        groupVariantsInDocuments: itemFamilies.groupVariantsInDocuments,
        groupVariantsInPdf: itemFamilies.groupVariantsInPdf,
        sharedBoqDescription: itemFamilies.sharedBoqDescription,
        variantLabel: items.variantLabel,
        allowFractional: units.allowFractional,
        itemType: items.itemType,
        defaultBoqVisibility: items.defaultBoqVisibility,
        catalogScope: items.catalogScope,
      }).from(boqLines)
        .innerJoin(items, eq(items.id, boqLines.itemId))
        .innerJoin(itemCategories, eq(itemCategories.id, items.categoryId))
        .innerJoin(units, eq(units.id, boqLines.unitId))
        .leftJoin(itemFamilies, eq(itemFamilies.id, items.familyId))
        .where(and(eq(boqLines.companyId, companyId), eq(boqLines.boqRevisionId, boqId)));

      const familySpecsMap = await loadFamilySpecsMetaMap(
        executor,
        companyId,
        rows.map((row) => row.familyId),
      );

      return rows.map((row) => ({
        ...row,
        familyScopeDescription: resolveFamilyScopeDescription(
          row.sharedBoqDescription,
          row.familyScopeDescription,
        ),
        groupVariantsInDocuments: row.familyId
          ? (row.groupVariantsInDocuments ?? true)
          : false,
        groupVariantsInPdf: Boolean(row.groupVariantsInPdf),
        specificationValues: (row.specificationValues as Record<string, string> | null) ?? null,
        familySpecsMeta: row.familyId ? (familySpecsMap.get(row.familyId) ?? []) : [],
        hasCustomSpecificationOverride: isCustomSpecificationOverride(
          row.lineSpecification,
          row.itemSpecification,
        ),
      }));
    },

    async listUnitsByIds(companyId: string, unitIds: string[]) {
      if (unitIds.length === 0) return [];
      return executor.select().from(units).where(and(eq(units.companyId, companyId), inArray(units.id, unitIds)));
    },

    async findLine(companyId: string, boqId: string, lineId: string) {
      const [line] = await executor.select().from(boqLines).where(and(eq(boqLines.companyId, companyId), eq(boqLines.boqRevisionId, boqId), eq(boqLines.id, lineId))).limit(1);
      return line;
    },

    async nextLineNumber(companyId: string, boqId: string) {
      const [row] = await executor.select({
        lineNumber: max(boqLines.lineNumber),
        sortOrder: max(boqLines.sortOrder),
      }).from(boqLines).where(and(eq(boqLines.companyId, companyId), eq(boqLines.boqRevisionId, boqId)));
      return Math.max(Number(row?.lineNumber ?? 0), Number(row?.sortOrder ?? 0)) + 1;
    },

    async createLine(input: typeof boqLines.$inferInsert) {
      const [row] = await executor.insert(boqLines).values(input).returning();
      return row!;
    },

    async updateLine(companyId: string, boqId: string, lineId: string, expectedVersion: number, values: Partial<typeof boqLines.$inferInsert>) {
      const [row] = await executor.update(boqLines).set({ ...values, rowVersion: sql`${boqLines.rowVersion} + 1`, updatedAt: new Date() }).where(and(
        eq(boqLines.companyId, companyId), eq(boqLines.boqRevisionId, boqId), eq(boqLines.id, lineId), eq(boqLines.rowVersion, expectedVersion),
      )).returning();
      return row;
    },

    async updateLineUnchecked(companyId: string, boqId: string, lineId: string, values: Partial<typeof boqLines.$inferInsert>) {
      const [row] = await executor.update(boqLines).set({ ...values, rowVersion: sql`${boqLines.rowVersion} + 1`, updatedAt: new Date() }).where(and(
        eq(boqLines.companyId, companyId), eq(boqLines.boqRevisionId, boqId), eq(boqLines.id, lineId),
      )).returning();
      return row;
    },

    async deleteLine(companyId: string, boqId: string, lineId: string, expectedVersion: number) {
      const [row] = await executor.delete(boqLines).where(and(eq(boqLines.companyId, companyId), eq(boqLines.boqRevisionId, boqId), eq(boqLines.id, lineId), eq(boqLines.rowVersion, expectedVersion))).returning();
      return row;
    },

    async deleteLineById(companyId: string, boqId: string, lineId: string) {
      await executor.delete(estimateCostLines).where(and(
        eq(estimateCostLines.companyId, companyId),
        eq(estimateCostLines.boqRevisionId, boqId),
        eq(estimateCostLines.boqLineId, lineId),
      ));
      const [row] = await executor.delete(boqLines).where(and(eq(boqLines.companyId, companyId), eq(boqLines.boqRevisionId, boqId), eq(boqLines.id, lineId))).returning();
      return row;
    },

    async deleteLinesByIds(companyId: string, boqId: string, lineIds: string[]) {
      if (lineIds.length === 0) return [];
      await executor.delete(estimateCostLines).where(and(
        eq(estimateCostLines.companyId, companyId),
        eq(estimateCostLines.boqRevisionId, boqId),
        inArray(estimateCostLines.boqLineId, lineIds),
      ));
      return executor.delete(boqLines).where(and(eq(boqLines.companyId, companyId), eq(boqLines.boqRevisionId, boqId), inArray(boqLines.id, lineIds))).returning();
    },

    async deleteAllLines(companyId: string, boqId: string) {
      await executor.delete(estimateCostLines).where(and(
        eq(estimateCostLines.companyId, companyId),
        eq(estimateCostLines.boqRevisionId, boqId),
      ));
      await executor.delete(boqLines).where(and(eq(boqLines.companyId, companyId), eq(boqLines.boqRevisionId, boqId)));
    },

    async offsetBoqLineOrders(companyId: string, boqId: string) {
      await executor.update(boqLines).set({
        lineNumber: sql`${boqLines.lineNumber} + 1000000`,
        sortOrder: sql`${boqLines.sortOrder} + 1000000`,
      }).where(and(eq(boqLines.companyId, companyId), eq(boqLines.boqRevisionId, boqId)));
    },

    async deleteBoqLinesNotIn(companyId: string, boqId: string, keepIds: string[]) {
      if (keepIds.length === 0) {
        await executor.delete(estimateCostLines).where(and(
          eq(estimateCostLines.companyId, companyId),
          eq(estimateCostLines.boqRevisionId, boqId),
          sql`${estimateCostLines.boqLineId} is not null`,
        ));
        await executor.delete(boqLines).where(and(eq(boqLines.companyId, companyId), eq(boqLines.boqRevisionId, boqId)));
        return;
      }
      await executor.delete(estimateCostLines).where(and(
        eq(estimateCostLines.companyId, companyId),
        eq(estimateCostLines.boqRevisionId, boqId),
        sql`${estimateCostLines.boqLineId} is not null and ${estimateCostLines.boqLineId} not in (${sql.join(keepIds.map((id) => sql`${id}`), sql`, `)})`,
      ));
      await executor.delete(boqLines).where(and(
        eq(boqLines.companyId, companyId),
        eq(boqLines.boqRevisionId, boqId),
        sql`${boqLines.id} not in (${sql.join(keepIds.map((id) => sql`${id}`), sql`, `)})`,
      ));
    },

    async bumpRevisionForSync(
      companyId: string,
      boqId: string,
      expectedVersion: number,
      sectionOrder?: string[] | null,
    ) {
      const [row] = await executor.update(boqRevisions).set({
        ...(sectionOrder !== undefined ? { sectionOrderJsonb: sectionOrder } : {}),
        rowVersion: sql`${boqRevisions.rowVersion} + 1`,
        updatedAt: new Date(),
      }).where(and(
        eq(boqRevisions.companyId, companyId),
        eq(boqRevisions.id, boqId),
        eq(boqRevisions.rowVersion, expectedVersion),
        inArray(boqRevisions.status, ['draft', 'returned']),
      )).returning();
      return row;
    },

    async renumberLines(companyId: string, boqId: string, orderedIds?: string[]) {
      const current = await executor.select({ id: boqLines.id }).from(boqLines)
        .where(and(eq(boqLines.companyId, companyId), eq(boqLines.boqRevisionId, boqId)))
        .orderBy(asc(boqLines.sortOrder), asc(boqLines.id));
      const ids = orderedIds ?? current.map((row) => row.id);
      if (ids.length === 0) return;
      await executor.update(boqLines).set({
        lineNumber: sql`${boqLines.lineNumber} + 1000000`,
        sortOrder: sql`${boqLines.sortOrder} + 1000000`,
      }).where(and(eq(boqLines.companyId, companyId), eq(boqLines.boqRevisionId, boqId)));
      const now = new Date();
      for (const [index, id] of ids.entries()) {
        await executor.update(boqLines).set({
          lineNumber: index + 1,
          sortOrder: index + 1,
          rowVersion: sql`${boqLines.rowVersion} + 1`,
          updatedAt: now,
        }).where(and(eq(boqLines.companyId, companyId), eq(boqLines.boqRevisionId, boqId), eq(boqLines.id, id)));
      }
    },

    async listEstimateLines(companyId: string, boqId: string) {
      const rows = await executor.select({ line: estimateCostLines })
        .from(estimateCostLines)
        .leftJoin(boqLines, eq(boqLines.id, estimateCostLines.boqLineId))
        .where(and(eq(estimateCostLines.companyId, companyId), eq(estimateCostLines.boqRevisionId, boqId)))
        .orderBy(
          asc(sql`coalesce(${boqLines.sortOrder}, ${estimateCostLines.lineNumber})`),
          asc(estimateCostLines.lineNumber),
          desc(estimateCostLines.isPreferredOfferingSnapshot),
          asc(estimateCostLines.brandNameSnapshot),
          asc(estimateCostLines.manufacturerModelSnapshot),
        );
      return rows.map((row) => row.line);
    },

    async deleteEstimateLinesForRevision(companyId: string, boqId: string) {
      await executor.delete(estimateCostLines).where(and(eq(estimateCostLines.companyId, companyId), eq(estimateCostLines.boqRevisionId, boqId)));
    },

    async clearEstimateSnapshotsForBoqLines(companyId: string, boqId: string, boqLineIds: string[]) {
      if (boqLineIds.length === 0) return 0;
      const updated = await executor
        .update(estimateCostLines)
        .set({
          rateVersionId: null,
          offeringId: null,
          brandIdSnapshot: null,
          brandNameSnapshot: null,
          manufacturerModelSnapshot: null,
          manufacturerSkuSnapshot: null,
          isPreferredOfferingSnapshot: false,
          supplyRate: null,
          labourRate: null,
          miscellaneousRate: null,
          markupPercent: null,
          markupAmount: null,
          quotedUnitRate: null,
          unitRate: '0.00',
          lineTotal: '0.00',
          rowVersion: sql`${estimateCostLines.rowVersion} + 1`,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(estimateCostLines.companyId, companyId),
            eq(estimateCostLines.boqRevisionId, boqId),
            inArray(estimateCostLines.boqLineId, boqLineIds),
          ),
        )
        .returning({ id: estimateCostLines.id });
      return updated.length;
    },

    async deleteEstimateLinesForBoqLines(companyId: string, boqId: string, boqLineIds: string[]) {
      if (boqLineIds.length === 0) return;
      await executor.delete(estimateCostLines).where(
        and(
          eq(estimateCostLines.companyId, companyId),
          eq(estimateCostLines.boqRevisionId, boqId),
          inArray(estimateCostLines.boqLineId, boqLineIds),
        ),
      );
    },

    async deleteEstimateLinesForRemovedBoqLines(companyId: string, boqId: string, keepIds: string[]) {
      if (keepIds.length === 0) {
        await executor.delete(estimateCostLines).where(
          and(
            eq(estimateCostLines.companyId, companyId),
            eq(estimateCostLines.boqRevisionId, boqId),
            sql`${estimateCostLines.boqLineId} is not null`,
          ),
        );
        return;
      }
      await executor.delete(estimateCostLines).where(
        and(
          eq(estimateCostLines.companyId, companyId),
          eq(estimateCostLines.boqRevisionId, boqId),
          sql`${estimateCostLines.boqLineId} is not null and ${estimateCostLines.boqLineId} not in (${sql.join(keepIds.map((id) => sql`${id}`), sql`, `)})`,
        ),
      );
    },

    async updateRevisionMetadata(companyId: string, boqId: string, expectedVersion: number, status: 'draft' | 'costing', values: Partial<typeof boqRevisions.$inferInsert>) {
      const [row] = await executor.update(boqRevisions).set({ ...values, rowVersion: sql`${boqRevisions.rowVersion} + 1`, updatedAt: new Date() }).where(and(
        eq(boqRevisions.companyId, companyId), eq(boqRevisions.id, boqId), eq(boqRevisions.rowVersion, expectedVersion), eq(boqRevisions.status, status),
      )).returning();
      return row;
    },

    async updateRevisionChain(
      companyId: string,
      boqId: string,
      expectedVersion: number,
      values: Pick<typeof boqRevisions.$inferInsert, 'costingUserId' | 'purchaseHeadUserId' | 'adminApproverUserId'>,
    ) {
      const [row] = await executor.update(boqRevisions).set({
        ...values,
        rowVersion: sql`${boqRevisions.rowVersion} + 1`,
        updatedAt: new Date(),
      }).where(and(
        eq(boqRevisions.companyId, companyId),
        eq(boqRevisions.id, boqId),
        eq(boqRevisions.rowVersion, expectedVersion),
        sql`${boqRevisions.status} <> 'approved'`,
      )).returning();
      return row;
    },

    async findEstimateLine(companyId: string, boqId: string, lineId: string) {
      const [line] = await executor.select().from(estimateCostLines).where(and(eq(estimateCostLines.companyId, companyId), eq(estimateCostLines.boqRevisionId, boqId), eq(estimateCostLines.id, lineId))).limit(1);
      return line;
    },

    async hasEstimateForBoqLine(companyId: string, boqId: string, boqLineId: string) {
      const [line] = await executor.select({ id: estimateCostLines.id }).from(estimateCostLines).where(and(
        eq(estimateCostLines.companyId, companyId), eq(estimateCostLines.boqRevisionId, boqId), eq(estimateCostLines.boqLineId, boqLineId),
      )).limit(1);
      return Boolean(line);
    },

    async nextEstimateLineNumber(companyId: string, boqId: string) {
      const [row] = await executor.select({ value: max(estimateCostLines.lineNumber) }).from(estimateCostLines).where(and(eq(estimateCostLines.companyId, companyId), eq(estimateCostLines.boqRevisionId, boqId)));
      return Number(row?.value ?? 0) + 1;
    },

    async createEstimateLine(input: typeof estimateCostLines.$inferInsert) {
      const [row] = await executor.insert(estimateCostLines).values(input).returning();
      return row!;
    },

    async updateEstimateLine(companyId: string, boqId: string, lineId: string, expectedVersion: number, values: Partial<typeof estimateCostLines.$inferInsert>) {
      const [row] = await executor.update(estimateCostLines).set({ ...values, rowVersion: sql`${estimateCostLines.rowVersion} + 1`, updatedAt: new Date() }).where(and(
        eq(estimateCostLines.companyId, companyId), eq(estimateCostLines.boqRevisionId, boqId), eq(estimateCostLines.id, lineId), eq(estimateCostLines.rowVersion, expectedVersion),
      )).returning();
      return row;
    },

    async deleteEstimateLine(companyId: string, boqId: string, lineId: string, expectedVersion: number) {
      const [row] = await executor.delete(estimateCostLines).where(and(eq(estimateCostLines.companyId, companyId), eq(estimateCostLines.boqRevisionId, boqId), eq(estimateCostLines.id, lineId), eq(estimateCostLines.rowVersion, expectedVersion))).returning();
      return row;
    },

    async bumpRevision(companyId: string, boqId: string, expectedVersion: number, status: 'draft' | 'costing') {
      const [row] = await executor.update(boqRevisions).set({ rowVersion: sql`${boqRevisions.rowVersion} + 1`, updatedAt: new Date() }).where(and(
        eq(boqRevisions.companyId, companyId), eq(boqRevisions.id, boqId), eq(boqRevisions.rowVersion, expectedVersion), eq(boqRevisions.status, status),
      )).returning();
      return row;
    },

    async transitionRevision(companyId: string, boqId: string, expectedVersion: number, from: typeof boqRevisions.$inferSelect.status, values: Partial<typeof boqRevisions.$inferInsert>) {
      const [row] = await executor.update(boqRevisions).set({ ...values, rowVersion: sql`${boqRevisions.rowVersion} + 1`, updatedAt: new Date() }).where(and(
        eq(boqRevisions.companyId, companyId), eq(boqRevisions.id, boqId), eq(boqRevisions.rowVersion, expectedVersion), eq(boqRevisions.status, from),
      )).returning();
      return row;
    },

    async createReview(input: typeof boqReviewActions.$inferInsert) {
      const [row] = await executor.insert(boqReviewActions).values(input).returning();
      return row!;
    },

    listReviews(companyId: string, boqId: string) {
      return executor.select().from(boqReviewActions).where(and(
        eq(boqReviewActions.companyId, companyId), eq(boqReviewActions.boqRevisionId, boqId),
      )).orderBy(asc(boqReviewActions.actedAt));
    },
  };
}
