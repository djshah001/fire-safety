import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import type { DatabaseExecutor } from '../../../infrastructure/database/db.js';
import {
  boqExcelImports,
  boqLines,
  companyUnitAliases,
  designJobs,
  itemCategories,
  items,
  opportunities,
  projects,
  quotationCustomerDecisions,
  quotationLines,
  quotationRevisions,
  units,
  customers,
} from '../../../infrastructure/database/schema/index.js';
import { isMasterCatalogItemCondition } from '../../masters/catalogScope.js';

export function createBoqImportRepository(executor: DatabaseExecutor) {
  return {
    async findJobContext(companyId: string, jobId: string) {
      const [row] = await executor
        .select({
          jobId: designJobs.id,
          opportunityId: designJobs.opportunityId,
          customerName: customers.displayName,
        })
        .from(designJobs)
        .innerJoin(opportunities, eq(opportunities.id, designJobs.opportunityId))
        .innerJoin(customers, eq(customers.id, opportunities.customerId))
        .where(and(eq(designJobs.companyId, companyId), eq(designJobs.id, jobId)))
        .limit(1);
      return row ?? null;
    },

    async findImportSession(companyId: string, jobId: string, boqId: string, importId: string) {
      const [row] = await executor
        .select()
        .from(boqExcelImports)
        .where(
          and(
            eq(boqExcelImports.companyId, companyId),
            eq(boqExcelImports.designJobId, jobId),
            eq(boqExcelImports.boqRevisionId, boqId),
            eq(boqExcelImports.id, importId),
          ),
        )
        .limit(1);
      return row ?? null;
    },

    async createImportSession(input: typeof boqExcelImports.$inferInsert) {
      const [row] = await executor.insert(boqExcelImports).values(input).returning();
      return row!;
    },

    async updateImportSession(
      companyId: string,
      importId: string,
      values: Partial<typeof boqExcelImports.$inferInsert>,
    ) {
      const [row] = await executor
        .update(boqExcelImports)
        .set({ ...values, updatedAt: new Date() })
        .where(and(eq(boqExcelImports.companyId, companyId), eq(boqExcelImports.id, importId)))
        .returning();
      return row ?? null;
    },

    /** Checks committed imports ONLY (ignores staged/cancelled/expired/failed). */
    async findCommittedImportsBySha256(companyId: string, fileSha256: string) {
      return executor
        .select({
          id: boqExcelImports.id,
          designJobId: boqExcelImports.designJobId,
          boqRevisionId: boqExcelImports.boqRevisionId,
          originalFilename: boqExcelImports.originalFilename,
          committedAt: boqExcelImports.committedAt,
          committedByUserId: boqExcelImports.committedByUserId,
        })
        .from(boqExcelImports)
        .where(
          and(
            eq(boqExcelImports.companyId, companyId),
            eq(boqExcelImports.fileSha256, fileSha256),
            eq(boqExcelImports.status, 'committed'),
          ),
        )
        .orderBy(desc(boqExcelImports.committedAt), desc(boqExcelImports.createdAt))
        .limit(20);
    },

    async loadMatchingContext(companyId: string) {
      const [masterItems, companyUnits, aliases, categories] = await Promise.all([
        executor
          .select({
            id: items.id,
            code: items.code,
            name: items.name,
            specification: items.specification,
            categoryId: itemCategories.id,
            categoryName: itemCategories.name,
            unitId: units.id,
            unitSymbol: units.symbol,
          })
          .from(items)
          .innerJoin(units, eq(units.id, items.unitId))
          .innerJoin(itemCategories, eq(itemCategories.id, items.categoryId))
          .where(
            and(
              eq(items.companyId, companyId),
              isMasterCatalogItemCondition(),
              eq(items.status, 'active'),
              eq(units.status, 'active'),
            ),
          )
          .orderBy(asc(items.code)),
        executor
          .select({
            id: units.id,
            code: units.code,
            name: units.name,
            nameNormalized: units.nameNormalized,
            symbol: units.symbol,
            allowFractional: units.allowFractional,
          })
          .from(units)
          .where(and(eq(units.companyId, companyId), eq(units.status, 'active')))
          .orderBy(asc(units.name)),
        executor
          .select({
            aliasNormalized: companyUnitAliases.aliasNormalized,
            unitId: companyUnitAliases.unitId,
          })
          .from(companyUnitAliases)
          .where(eq(companyUnitAliases.companyId, companyId)),
        executor
          .select({
            id: itemCategories.id,
            code: itemCategories.code,
            name: itemCategories.name,
          })
          .from(itemCategories)
          .where(and(eq(itemCategories.companyId, companyId), eq(itemCategories.status, 'active')))
          .orderBy(asc(itemCategories.displayOrder), asc(itemCategories.name)),
      ]);

      return { masterItems, companyUnits, aliases, categories };
    },

    async saveCompanyUnitAliasesNoOverwrite(
      companyId: string,
      entries: Array<{ aliasNormalized: string; unitId: string; createdByUserId: string }>,
    ) {
      if (entries.length === 0) return;
      const deduped = new Map<string, { aliasNormalized: string; unitId: string; createdByUserId: string }>();
      for (const e of entries) {
        if (!deduped.has(e.aliasNormalized)) deduped.set(e.aliasNormalized, e);
      }
      await executor
        .insert(companyUnitAliases)
        .values(
          [...deduped.values()].map((e) => ({
            companyId,
            aliasNormalized: e.aliasNormalized,
            unitId: e.unitId,
            createdByUserId: e.createdByUserId,
          })),
        )
        .onConflictDoNothing({
          target: [companyUnitAliases.companyId, companyUnitAliases.aliasNormalized],
        });
    },

    async findMasterItemsByIds(companyId: string, ids: string[]) {
      if (ids.length === 0) return [];
      return executor
        .select({
          id: items.id,
          code: items.code,
          name: items.name,
          specification: items.specification,
          unitId: units.id,
          unitName: units.name,
          unitSymbol: units.symbol,
          allowFractional: units.allowFractional,
          categoryName: itemCategories.name,
        })
        .from(items)
        .innerJoin(units, eq(units.id, items.unitId))
        .innerJoin(itemCategories, eq(itemCategories.id, items.categoryId))
        .where(
          and(
            eq(items.companyId, companyId),
            isMasterCatalogItemCondition(),
            inArray(items.id, ids),
            eq(items.status, 'active'),
            eq(units.status, 'active'),
          ),
        );
    },

    async hasQuotationReferencesForBoq(companyId: string, boqId: string) {
      const [row] = await executor
        .select({ id: quotationRevisions.id })
        .from(quotationRevisions)
        .where(and(eq(quotationRevisions.companyId, companyId), eq(quotationRevisions.boqRevisionId, boqId)))
        .limit(1);
      return Boolean(row);
    },

    async insertDraftCustomItem(input: {
      companyId: string;
      code: string;
      name: string;
      nameNormalized: string;
      specification: string | null;
      categoryId: string;
      unitId: string;
      createdByUserId: string;
    }) {
      const [row] = await executor
        .insert(items)
        .values({
          companyId: input.companyId,
          code: input.code,
          name: input.name,
          nameNormalized: input.nameNormalized,
          specification: input.specification,
          categoryId: input.categoryId,
          unitId: input.unitId,
          itemType: 'standard',
          defaultBoqVisibility: 'customer',
          status: 'active',
          createdVia: 'boq_import',
          catalogScope: 'draft_custom',
          createdByUserId: input.createdByUserId,
        })
        .returning();
      return row!;
    },

    async findBoqLineWithItem(companyId: string, boqId: string, lineId: string) {
      const [row] = await executor
        .select({
          line: boqLines,
          item: items,
          unit: units,
        })
        .from(boqLines)
        .innerJoin(items, eq(items.id, boqLines.itemId))
        .innerJoin(units, eq(units.id, boqLines.unitId))
        .where(
          and(
            eq(boqLines.companyId, companyId),
            eq(boqLines.boqRevisionId, boqId),
            eq(boqLines.id, lineId),
          ),
        )
        .limit(1);
      return row ?? null;
    },

    async hasAcceptedQuotationOrStartedProjectForBoq(companyId: string, boqId: string, opportunityId: string) {
      const [acceptedRev] = await executor
        .select({ id: quotationCustomerDecisions.id })
        .from(quotationCustomerDecisions)
        .innerJoin(quotationRevisions, eq(quotationRevisions.id, quotationCustomerDecisions.quotationRevisionId))
        .where(
          and(
            eq(quotationCustomerDecisions.companyId, companyId),
            eq(quotationRevisions.boqRevisionId, boqId),
            eq(quotationCustomerDecisions.decision, 'accepted'),
          ),
        )
        .limit(1);
      if (acceptedRev) return true;

      const [startedProj] = await executor
        .select({ id: projects.id })
        .from(projects)
        .where(and(eq(projects.companyId, companyId), eq(projects.opportunityId, opportunityId)))
        .limit(1);
      return Boolean(startedProj);
    },

    async findItemByCodeAnyScope(companyId: string, code: string) {
      const [row] = await executor
        .select({ id: items.id, code: items.code })
        .from(items)
        .where(and(eq(items.companyId, companyId), eq(items.code, code)))
        .limit(1);
      return row ?? null;
    },

    async promoteDraftCustomItemToMaster(
      companyId: string,
      itemId: string,
      input: {
        code: string;
        name: string;
        nameNormalized: string;
        categoryId: string;
        unitId: string;
        specification: string | null;
        familyId: string | null;
      },
    ) {
      const [row] = await executor
        .update(items)
        .set({
          code: input.code,
          name: input.name,
          nameNormalized: input.nameNormalized,
          categoryId: input.categoryId,
          unitId: input.unitId,
          specification: input.specification,
          familyId: input.familyId,
          catalogScope: 'master',
          status: 'active',
          rowVersion: sql`${items.rowVersion} + 1`,
          updatedAt: new Date(),
        })
        .where(and(eq(items.companyId, companyId), eq(items.id, itemId)))
        .returning();
      return row ?? null;
    },

    async syncOpenQuotationSnapshotsForBoqLines(
      companyId: string,
      boqLineIds: string[],
      snapshot: {
        itemCodeSnapshot: string;
        itemNameSnapshot: string;
        specificationSnapshot: string;
        unitSymbolSnapshot: string;
      },
    ) {
      if (boqLineIds.length === 0) return;
      const openStatuses = ['draft', 'submitted', 'returned', 'approved', 'issued'] as const;
      const openRevIds = await executor
        .select({ id: quotationRevisions.id })
        .from(quotationRevisions)
        .where(
          and(
            eq(quotationRevisions.companyId, companyId),
            inArray(quotationRevisions.status, [...openStatuses]),
          ),
        );
      if (openRevIds.length === 0) return;

      await executor
        .update(quotationLines)
        .set({
          itemCodeSnapshot: snapshot.itemCodeSnapshot,
          itemNameSnapshot: snapshot.itemNameSnapshot,
          specificationSnapshot: snapshot.specificationSnapshot,
          unitSymbolSnapshot: snapshot.unitSymbolSnapshot,
          rowVersion: sql`${quotationLines.rowVersion} + 1`,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(quotationLines.companyId, companyId),
            inArray(quotationLines.quotationRevisionId, openRevIds.map((r) => r.id)),
            inArray(quotationLines.boqLineId, boqLineIds),
          ),
        );
    },

    async deactivateOrphanDraftCustomItemIfUnused(companyId: string, draftItemId: string) {
      const [usedInBoq] = await executor
        .select({ id: boqLines.id })
        .from(boqLines)
        .where(and(eq(boqLines.companyId, companyId), eq(boqLines.itemId, draftItemId)))
        .limit(1);
      if (usedInBoq) return;

      await executor
        .update(items)
        .set({ status: 'inactive', rowVersion: sql`${items.rowVersion} + 1`, updatedAt: new Date() })
        .where(
          and(
            eq(items.companyId, companyId),
            eq(items.id, draftItemId),
            eq(items.catalogScope, 'draft_custom'),
          ),
        );
    },
  };
}
