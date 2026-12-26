import { administratorScope } from '../../core/security/administrator.js';
import { and, asc, count, desc, eq, ilike, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import type { DatabaseExecutor } from '../../infrastructure/database/db.js';
import {
  formatCompanyPrefixedCode,
  resolveCompanyDocumentPrefix,
} from '../../infrastructure/documents/documentNumberPrefix.js';
import {
  brands,
  designJobs,
  documentCounters,
  itemBrandOfferings,
  itemBrands,
  itemCategories,
  items,
  procurementRequisitionLines,
  procurementRequisitions,
  procurementRfqs,
  procurementRfqLines,
  procurementRfqVendors,
  procurementSelectionDecisions,
  procurementSelectionLineAwards,
  procurementSubstitutionReviews,
  projectCommercialBaselines,
  projectDesignBaselines,
  projectMembers,
  projects,
  purchaseComparisons,
  purchaseOrders,
  quotationRevisions,
  quotations,
  sites,
  users,
  vendorBrands,
  vendorItemCategories,
  vendorOfferLines,
  vendorOffers,
  vendors,
  warehouses,
} from '../../infrastructure/database/schema/index.js';

const access = (companyId: string, userId: string) => and(
  eq(procurementRequisitions.companyId, companyId),
  or(administratorScope(companyId, userId), eq(procurementRequisitions.buyerUserId, userId), eq(procurementRequisitions.purchaseManagerUserId, userId)),
);

const listFields = {
  id: procurementRequisitions.id,
  requisitionNumber: procurementRequisitions.requisitionNumber,
  title: procurementRequisitions.title,
  status: procurementRequisitions.status,
  requestCategory: procurementRequisitions.requestCategory,
  reason: procurementRequisitions.reason,
  nonConsumableExceptionBy: procurementRequisitions.nonConsumableExceptionBy,
  nonConsumableExceptionReason: procurementRequisitions.nonConsumableExceptionReason,
  approvedByUserId: procurementRequisitions.approvedByUserId,
  approvedAt: procurementRequisitions.approvedAt,
  projectId: procurementRequisitions.projectId,
  projectNumber: projects.projectNumber,
  projectTitle: projects.title,
  quotationRevisionId: procurementRequisitions.quotationRevisionId,
  quotationNumber: quotations.quotationNumber,
  quotationRevisionNumber: quotationRevisions.revisionNumber,
  buyerUserId: procurementRequisitions.buyerUserId,
  purchaseManagerUserId: procurementRequisitions.purchaseManagerUserId,
  requiredBy: procurementRequisitions.requiredBy,
  deliveryLocation: procurementRequisitions.deliveryLocation,
  deliveryDestinationType: procurementRequisitions.deliveryDestinationType,
  deliveryWarehouseId: procurementRequisitions.deliveryWarehouseId,
  deliveryWarehouseName: warehouses.name,
  rowVersion: procurementRequisitions.rowVersion,
  updatedAt: procurementRequisitions.updatedAt,
  rfqId: procurementRfqs.id,
  rfqNumber: procurementRfqs.rfqNumber,
  rfqStatus: procurementRfqs.status,
  offerCount: sql<number>`(select count(*)::int from vendor_offers offer where offer.rfq_id = ${procurementRfqs.id})`,
};

export function createProcurementRepository(executor: DatabaseExecutor) {
  return {
    async list(companyId: string, userId: string, input: { search?: string; status?: string; limit: number; offset: number; sort: 'requisitionNumber' | 'title' | 'status' | 'requiredBy' | 'updatedAt'; direction: 'asc' | 'desc' }) {
      const filters = [access(companyId, userId)];
      if (input.status) filters.push(eq(procurementRequisitions.status, input.status as never));
      if (input.search) filters.push(or(
        ilike(procurementRequisitions.requisitionNumber, `%${input.search}%`),
        ilike(procurementRequisitions.title, `%${input.search}%`),
        ilike(projects.projectNumber, `%${input.search}%`),
        ilike(projects.title, `%${input.search}%`),
      )!);
      const sortColumn = input.sort === 'requisitionNumber' ? procurementRequisitions.requisitionNumber
        : input.sort === 'title' ? procurementRequisitions.title
          : input.sort === 'status' ? procurementRequisitions.status
            : input.sort === 'requiredBy' ? procurementRequisitions.requiredBy : procurementRequisitions.updatedAt;
      const order = input.direction === 'asc' ? asc(sortColumn) : desc(sortColumn);
      const where = and(...filters);
      const base = () => executor.select(listFields).from(procurementRequisitions)
        .leftJoin(projects, eq(projects.id, procurementRequisitions.projectId))
        .leftJoin(warehouses, eq(warehouses.id, procurementRequisitions.deliveryWarehouseId))
        .leftJoin(quotationRevisions, eq(quotationRevisions.id, procurementRequisitions.quotationRevisionId))
        .leftJoin(quotations, eq(quotations.id, quotationRevisions.quotationId))
        .leftJoin(procurementRfqs, eq(procurementRfqs.requisitionId, procurementRequisitions.id));
      const [items, totals] = await Promise.all([
        base().where(where).orderBy(order, asc(procurementRequisitions.id)).limit(input.limit).offset(input.offset),
        executor.select({ value: count() }).from(procurementRequisitions)
          .leftJoin(projects, eq(projects.id, procurementRequisitions.projectId))
          .leftJoin(procurementRfqs, eq(procurementRfqs.requisitionId, procurementRequisitions.id))
          .where(where),
      ]);
      return { items, total: Number(totals[0]?.value ?? 0) };
    },

    async find(companyId: string, userId: string, requisitionId: string) {
      const [row] = await executor.select({
        ...listFields,
        boqRevisionId: procurementRequisitions.boqRevisionId,
        notes: procurementRequisitions.notes,
        createdAt: procurementRequisitions.createdAt,
        buyerName: sql<string>`buyer.name`,
        purchaseManagerName: sql<string>`purchase_manager.name`,
        approvedByName: sql<string | null>`approver.name`,
      }).from(procurementRequisitions)
        .leftJoin(projects, eq(projects.id, procurementRequisitions.projectId))
        .leftJoin(warehouses, eq(warehouses.id, procurementRequisitions.deliveryWarehouseId))
        .leftJoin(quotationRevisions, eq(quotationRevisions.id, procurementRequisitions.quotationRevisionId))
        .leftJoin(quotations, eq(quotations.id, quotationRevisions.quotationId))
        .leftJoin(procurementRfqs, eq(procurementRfqs.requisitionId, procurementRequisitions.id))
        .innerJoin(sql`${users} buyer`, sql`buyer.id = ${procurementRequisitions.buyerUserId}`)
        .innerJoin(sql`${users} purchase_manager`, sql`purchase_manager.id = ${procurementRequisitions.purchaseManagerUserId}`)
        .leftJoin(sql`${users} approver`, sql`approver.id = ${procurementRequisitions.approvedByUserId}`)
        .where(and(access(companyId, userId), eq(procurementRequisitions.id, requisitionId))).limit(1);
      return row;
    },

    listStartedProjectsWithAcceptedQuotations(companyId: string, userId: string) {
      return executor.select({
        projectId: projects.id,
        projectNumber: projects.projectNumber,
        projectTitle: projects.title,
        opportunityId: projects.opportunityId,
        siteName: sites.name,
        siteAddressLine1: sites.addressLine1,
        siteCity: sites.city,
        quotationRevisionId: quotationRevisions.id,
        quotationId: quotations.id,
        quotationNumber: quotations.quotationNumber,
        revisionNumber: quotationRevisions.revisionNumber,
        quotationTitle: quotationRevisions.title,
        acceptedAt: projectCommercialBaselines.acceptedAt,
        grandTotal: quotationRevisions.grandTotal,
        currency: quotationRevisions.currency,
      }).from(projects)
        .leftJoin(projectMembers, and(eq(projectMembers.projectId, projects.id), eq(projectMembers.userId, userId), eq(projectMembers.companyId, companyId)))
        .leftJoin(sites, eq(sites.id, projects.siteId))
        .leftJoin(projectCommercialBaselines, and(eq(projectCommercialBaselines.projectId, projects.id), eq(projectCommercialBaselines.companyId, companyId)))
        .leftJoin(quotationRevisions, and(
          eq(quotationRevisions.id, projectCommercialBaselines.quotationRevisionId),
          eq(quotationRevisions.status, 'accepted'),
        ))
        .leftJoin(quotations, eq(quotations.id, quotationRevisions.quotationId))
        .where(and(eq(projects.companyId, companyId), eq(projects.status, 'started'), or(eq(projectMembers.userId, userId), administratorScope(companyId, userId))))
        .orderBy(asc(projects.projectNumber));
    },

    async findStartedProject(companyId: string, userId: string, projectId: string) {
      const [row] = await executor.select({
        projectId: projects.id,
        projectNumber: projects.projectNumber,
        projectTitle: projects.title,
        opportunityId: projects.opportunityId,
        siteName: sites.name,
        siteAddressLine1: sites.addressLine1,
        siteCity: sites.city,
      }).from(projects)
        .leftJoin(sites, eq(sites.id, projects.siteId))
        .leftJoin(projectMembers, and(eq(projectMembers.projectId, projects.id), eq(projectMembers.userId, userId), eq(projectMembers.companyId, companyId)))
        .where(and(
          eq(projects.companyId, companyId),
          eq(projects.id, projectId),
          eq(projects.status, 'started'),
          or(eq(projectMembers.userId, userId), administratorScope(companyId, userId)),
        )).limit(1);
      return row;
    },

    listActiveWarehouses(companyId: string) {
      return executor.select({
        id: warehouses.id,
        code: warehouses.code,
        name: warehouses.name,
        warehouseType: warehouses.warehouseType,
      }).from(warehouses)
        .where(and(eq(warehouses.companyId, companyId), eq(warehouses.isActive, 1)))
        .orderBy(sql`case when ${warehouses.warehouseType} = 'central_warehouse' then 0 else 1 end`, asc(warehouses.name));
    },

    async findProjectQuotationRevision(companyId: string, projectId: string, opportunityId: string, quotationRevisionId: string) {
      const [row] = await executor.select({
        id: quotationRevisions.id,
        boqRevisionId: quotationRevisions.boqRevisionId,
        quotationId: quotations.id,
        quotationNumber: quotations.quotationNumber,
        revisionNumber: quotationRevisions.revisionNumber,
        title: quotationRevisions.title,
        status: quotationRevisions.status,
      }).from(quotationRevisions)
        .innerJoin(quotations, eq(quotations.id, quotationRevisions.quotationId))
        .leftJoin(projectCommercialBaselines, and(
          eq(projectCommercialBaselines.companyId, companyId),
          eq(projectCommercialBaselines.projectId, projectId),
          eq(projectCommercialBaselines.quotationRevisionId, quotationRevisions.id),
        ))
        .where(and(
          eq(quotationRevisions.companyId, companyId),
          eq(quotationRevisions.id, quotationRevisionId),
          or(
            sql`${projectCommercialBaselines.id} is not null`,
            eq(quotations.opportunityId, opportunityId),
          ),
        )).limit(1);
      return row;
    },

    listProjectMemberIds(companyId: string, projectId: string) {
      return executor.select({ userId: projectMembers.userId }).from(projectMembers).where(and(
        eq(projectMembers.companyId, companyId), eq(projectMembers.projectId, projectId),
      ));
    },

    async findEngineeringReviewer(companyId: string, requisitionId: string) {
      const [row] = await executor.select({ userId: designJobs.designHeadUserId }).from(procurementRequisitions)
        .innerJoin(projectDesignBaselines, and(eq(projectDesignBaselines.projectId, procurementRequisitions.projectId), eq(projectDesignBaselines.companyId, companyId)))
        .innerJoin(designJobs, eq(designJobs.id, projectDesignBaselines.designJobId))
        .innerJoin(projectMembers, and(
          eq(projectMembers.projectId, procurementRequisitions.projectId),
          eq(projectMembers.companyId, companyId),
          eq(projectMembers.userId, designJobs.designHeadUserId),
        ))
        .where(and(eq(procurementRequisitions.companyId, companyId), eq(procurementRequisitions.id, requisitionId))).limit(1);
      return row;
    },

    async allocateNumber(companyId: string, type: 'REQUISITION' | 'RFQ', prefix: 'REQ' | 'RFQ', now: Date) {
      const periodKey = String(now.getUTCFullYear());
      const companyPrefix = await resolveCompanyDocumentPrefix(executor, companyId);
      const [counter] = await executor.insert(documentCounters).values({ companyId, documentType: type, periodKey, nextValue: 2, updatedAt: now })
        .onConflictDoUpdate({ target: [documentCounters.companyId, documentCounters.documentType, documentCounters.periodKey], set: { nextValue: sql`${documentCounters.nextValue} + 1`, updatedAt: now } })
        .returning({ allocated: sql<number>`${documentCounters.nextValue} - 1` });
      return `${formatCompanyPrefixedCode(companyPrefix, prefix)}-${periodKey}-${String(counter!.allocated).padStart(6, '0')}`;
    },

    async createRequisition(input: typeof procurementRequisitions.$inferInsert) {
      const [row] = await executor.insert(procurementRequisitions).values(input).returning();
      return row!;
    },
    createRequisitionLines(inputs: Array<typeof procurementRequisitionLines.$inferInsert>) {
      return executor.insert(procurementRequisitionLines).values(inputs).returning();
    },
    async listRequisitionLines(companyId: string, requisitionId: string) {
      const rows = await executor
        .select({
          line: procurementRequisitionLines,
          categoryId: itemCategories.id,
          categoryName: itemCategories.name,
        })
        .from(procurementRequisitionLines)
        .leftJoin(items, eq(items.id, procurementRequisitionLines.itemId))
        .leftJoin(itemCategories, eq(itemCategories.id, items.categoryId))
        .where(
          and(
            eq(procurementRequisitionLines.companyId, companyId),
            eq(procurementRequisitionLines.requisitionId, requisitionId),
          ),
        )
        .orderBy(asc(procurementRequisitionLines.lineNumber));
      return rows.map((r) => ({
        ...r.line,
        categoryId: r.categoryId ?? null,
        categoryName: r.categoryName ?? null,
      }));
    },

    async listActiveVendors(companyId: string) {
      const vendorRows = await executor
        .select({ id: vendors.id, code: vendors.code, name: vendors.displayName })
        .from(vendors)
        .where(and(eq(vendors.companyId, companyId), eq(vendors.status, 'active')))
        .orderBy(asc(vendors.displayName));
      const vendorIds = vendorRows.map((v) => v.id);
      if (vendorIds.length === 0) return [];
      const [catRows, brandRows] = await Promise.all([
        executor
          .select({
            vendorId: vendorItemCategories.vendorId,
            id: itemCategories.id,
            code: itemCategories.code,
            name: itemCategories.name,
          })
          .from(vendorItemCategories)
          .innerJoin(itemCategories, eq(itemCategories.id, vendorItemCategories.categoryId))
          .where(
            and(
              eq(vendorItemCategories.companyId, companyId),
              inArray(vendorItemCategories.vendorId, vendorIds),
            ),
          )
          .orderBy(asc(itemCategories.displayOrder), asc(itemCategories.name)),
        executor
          .select({
            vendorId: vendorBrands.vendorId,
            id: brands.id,
            code: brands.code,
            name: brands.name,
          })
          .from(vendorBrands)
          .innerJoin(brands, eq(brands.id, vendorBrands.brandId))
          .where(
            and(
              eq(vendorBrands.companyId, companyId),
              inArray(vendorBrands.vendorId, vendorIds),
            ),
          )
          .orderBy(asc(brands.name)),
      ]);
      const catsByVendor = new Map<string, Array<{ id: string; code: string; name: string }>>();
      for (const c of catRows) {
        const list = catsByVendor.get(c.vendorId) ?? [];
        list.push({ id: c.id, code: c.code, name: c.name });
        catsByVendor.set(c.vendorId, list);
      }
      const brandsByVendor = new Map<string, Array<{ id: string; code: string; name: string }>>();
      for (const b of brandRows) {
        const list = brandsByVendor.get(b.vendorId) ?? [];
        list.push({ id: b.id, code: b.code, name: b.name });
        brandsByVendor.set(b.vendorId, list);
      }
      return vendorRows.map((v) => ({
        ...v,
        categories: catsByVendor.get(v.id) ?? [],
        brands: brandsByVendor.get(v.id) ?? [],
      }));
    },
    findActiveVendors(companyId: string, vendorIds: string[]) {
      return executor.select({ id: vendors.id }).from(vendors).where(and(
        eq(vendors.companyId, companyId), eq(vendors.status, 'active'), inArray(vendors.id, vendorIds),
      ));
    },
    async findRfq(companyId: string, requisitionId: string) {
      const [row] = await executor.select().from(procurementRfqs).where(and(
        eq(procurementRfqs.companyId, companyId), eq(procurementRfqs.requisitionId, requisitionId),
      )).limit(1);
      return row;
    },
    async findRfqById(companyId: string, rfqId: string) {
      const [row] = await executor.select().from(procurementRfqs).where(and(
        eq(procurementRfqs.companyId, companyId), eq(procurementRfqs.id, rfqId),
      )).limit(1);
      return row;
    },
    async createRfq(input: typeof procurementRfqs.$inferInsert) {
      const [row] = await executor.insert(procurementRfqs).values(input).onConflictDoNothing().returning();
      return row;
    },
    createRfqVendors(inputs: Array<typeof procurementRfqVendors.$inferInsert>) { return executor.insert(procurementRfqVendors).values(inputs).onConflictDoNothing().returning(); },
    async incrementRfqVersion(companyId: string, rfqId: string, expectedVersion?: number) {
      const conditions = [
        eq(procurementRfqs.companyId, companyId),
        eq(procurementRfqs.id, rfqId),
        eq(procurementRfqs.status, 'open'),
      ];
      if (expectedVersion !== undefined) {
        conditions.push(eq(procurementRfqs.rowVersion, expectedVersion));
      }
      const [row] = await executor
        .update(procurementRfqs)
        .set({
          rowVersion: sql`${procurementRfqs.rowVersion} + 1`,
          updatedAt: new Date(),
        })
        .where(and(...conditions))
        .returning();
      return row;
    },
    createRfqLines(inputs: Array<typeof procurementRfqLines.$inferInsert>) { return executor.insert(procurementRfqLines).values(inputs).returning(); },
    async createComparison(input: typeof purchaseComparisons.$inferInsert) { const [row] = await executor.insert(purchaseComparisons).values(input).returning(); return row!; },
    async transitionRequisition(companyId: string, requisitionId: string, expectedVersion: number, from: 'pending_approval' | 'open' | 'sourcing', to: 'open' | 'sourcing' | 'selected') {
      const [row] = await executor.update(procurementRequisitions).set({ status: to, rowVersion: sql`${procurementRequisitions.rowVersion} + 1`, updatedAt: new Date() }).where(and(
        eq(procurementRequisitions.companyId, companyId), eq(procurementRequisitions.id, requisitionId), eq(procurementRequisitions.status, from), eq(procurementRequisitions.rowVersion, expectedVersion),
      )).returning();
      return row;
    },
    async approvePendingRequisition(companyId: string, requisitionId: string, approverUserId: string) {
      const now = new Date();
      const [row] = await executor
        .update(procurementRequisitions)
        .set({
          status: 'open',
          approvedByUserId: approverUserId,
          approvedAt: now,
          rowVersion: sql`${procurementRequisitions.rowVersion} + 1`,
          updatedAt: now,
        })
        .where(
          and(
            eq(procurementRequisitions.companyId, companyId),
            eq(procurementRequisitions.id, requisitionId),
            eq(procurementRequisitions.status, 'pending_approval'),
          ),
        )
        .returning();
      return row;
    },

    listRfqLines(companyId: string, rfqId: string) {
      return executor.select().from(procurementRfqLines).where(and(eq(procurementRfqLines.companyId, companyId), eq(procurementRfqLines.rfqId, rfqId))).orderBy(asc(procurementRfqLines.lineNumber));
    },
    async listBrandsForItems(companyId: string, itemIds: string[]) {
      if (itemIds.length === 0) return [];
      const brandRows = await executor
        .select({
          itemId: itemBrands.itemId,
          id: brands.id,
          name: brands.name,
          code: brands.code,
        })
        .from(itemBrands)
        .innerJoin(brands, eq(brands.id, itemBrands.brandId))
        .where(
          and(
            eq(brands.companyId, companyId),
            inArray(itemBrands.itemId, itemIds),
            eq(brands.status, 'active'),
          ),
        )
        .orderBy(asc(brands.name));

      const offerings = await executor
        .select({
          itemId: itemBrandOfferings.itemId,
          brandId: itemBrandOfferings.brandId,
          manufacturerModel: itemBrandOfferings.manufacturerModel,
          manufacturerSku: itemBrandOfferings.manufacturerSku,
          isPreferred: itemBrandOfferings.isPreferred,
        })
        .from(itemBrandOfferings)
        .where(
          and(
            eq(itemBrandOfferings.companyId, companyId),
            inArray(itemBrandOfferings.itemId, itemIds),
            eq(itemBrandOfferings.status, 'active'),
          ),
        );

      return brandRows.map((b) => {
        const offering = offerings.find(
          (o) => o.itemId === b.itemId && o.brandId === b.id,
        );
        return {
          itemId: b.itemId,
          id: b.id,
          name: b.name,
          code: b.code,
          model: offering?.manufacturerModel ?? null,
          sku: offering?.manufacturerSku ?? null,
          isPreferred: offering?.isPreferred ?? false,
        };
      });
    },
    listRfqVendors(companyId: string, rfqId: string) {
      return executor.select({ id: vendors.id, code: vendors.code, name: vendors.displayName })
        .from(procurementRfqVendors).innerJoin(vendors, eq(vendors.id, procurementRfqVendors.vendorId))
        .where(and(eq(procurementRfqVendors.companyId, companyId), eq(procurementRfqVendors.rfqId, rfqId))).orderBy(asc(vendors.displayName));
    },
    async isInvitedVendor(companyId: string, rfqId: string, vendorId: string) {
      const [row] = await executor.select({ vendorId: procurementRfqVendors.vendorId }).from(procurementRfqVendors).where(and(
        eq(procurementRfqVendors.companyId, companyId), eq(procurementRfqVendors.rfqId, rfqId), eq(procurementRfqVendors.vendorId, vendorId),
      )).limit(1);
      return Boolean(row);
    },
    async createOffer(input: typeof vendorOffers.$inferInsert) {
      const [row] = await executor.insert(vendorOffers).values(input).onConflictDoNothing().returning();
      return row;
    },
    createOfferLines(inputs: Array<typeof vendorOfferLines.$inferInsert>) { return executor.insert(vendorOfferLines).values(inputs).returning(); },
    listOffers(companyId: string, rfqId: string) {
      return executor.select({
        id: vendorOffers.id, vendorId: vendorOffers.vendorId, vendorName: vendors.displayName, vendorCode: vendors.code,
        vendorReference: vendorOffers.vendorReference, currency: vendorOffers.currency, taxBasis: vendorOffers.taxBasis,
        freightAmount: vendorOffers.freightAmount, leadTimeDays: vendorOffers.leadTimeDays,
        paymentTerms: vendorOffers.paymentTerms, warranty: vendorOffers.warranty, validUntil: vendorOffers.validUntil,
        subtotal: vendorOffers.subtotal, total: vendorOffers.total, status: vendorOffers.status,
        recordedByUserId: vendorOffers.recordedByUserId, sourcePriceInquiryResponseId: vendorOffers.sourcePriceInquiryResponseId, submittedAt: vendorOffers.submittedAt,
      }).from(vendorOffers).innerJoin(vendors, eq(vendors.id, vendorOffers.vendorId))
        .where(and(eq(vendorOffers.companyId, companyId), eq(vendorOffers.rfqId, rfqId))).orderBy(asc(vendors.displayName));
    },
    listOfferLines(companyId: string, offerIds: string[]) {
      if (offerIds.length === 0) return Promise.resolve([]);
      return executor.select().from(vendorOfferLines).where(and(eq(vendorOfferLines.companyId, companyId), inArray(vendorOfferLines.vendorOfferId, offerIds))).orderBy(asc(vendorOfferLines.lineNumber));
    },
    async findComparison(companyId: string, rfqId: string) {
      const [row] = await executor.select().from(purchaseComparisons).where(and(eq(purchaseComparisons.companyId, companyId), eq(purchaseComparisons.rfqId, rfqId))).limit(1);
      return row;
    },
    async lockComparison(companyId: string, comparisonId: string) {
      const [row] = await executor.select().from(purchaseComparisons).where(and(eq(purchaseComparisons.companyId, companyId), eq(purchaseComparisons.id, comparisonId))).for('update');
      return row;
    },
    async transitionComparison(companyId: string, comparisonId: string, expectedVersion: number) {
      const [row] = await executor.update(purchaseComparisons).set({ status: 'selected', rowVersion: sql`${purchaseComparisons.rowVersion} + 1`, updatedAt: new Date() }).where(and(
        eq(purchaseComparisons.companyId, companyId), eq(purchaseComparisons.id, comparisonId), eq(purchaseComparisons.status, 'open'), eq(purchaseComparisons.rowVersion, expectedVersion),
      )).returning();
      return row;
    },
    async transitionRfq(companyId: string, rfqId: string, expectedVersion: number) {
      const [row] = await executor.update(procurementRfqs).set({ status: 'selected', rowVersion: sql`${procurementRfqs.rowVersion} + 1`, updatedAt: new Date() }).where(and(
        eq(procurementRfqs.companyId, companyId), eq(procurementRfqs.id, rfqId), eq(procurementRfqs.status, 'open'), eq(procurementRfqs.rowVersion, expectedVersion),
      )).returning();
      return row;
    },
    async createSelection(input: typeof procurementSelectionDecisions.$inferInsert) { const [row] = await executor.insert(procurementSelectionDecisions).values(input).returning(); return row!; },
    async findSelection(companyId: string, comparisonId: string) {
      const [row] = await executor.select().from(procurementSelectionDecisions).where(and(eq(procurementSelectionDecisions.companyId, companyId), eq(procurementSelectionDecisions.comparisonId, comparisonId))).limit(1);
      return row;
    },
    async createSelectionLineAwards(inputs: Array<typeof procurementSelectionLineAwards.$inferInsert>) {
      if (inputs.length === 0) return [];
      return executor.insert(procurementSelectionLineAwards).values(inputs).returning();
    },
    listSelectionLineAwards(companyId: string, selectionDecisionId: string) {
      return executor.select({
        id: procurementSelectionLineAwards.id,
        selectionDecisionId: procurementSelectionLineAwards.selectionDecisionId,
        rfqLineId: procurementSelectionLineAwards.rfqLineId,
        winningVendorId: procurementSelectionLineAwards.winningVendorId,
        winningOfferId: procurementSelectionLineAwards.winningOfferId,
        winningOfferLineId: procurementSelectionLineAwards.winningOfferLineId,
        awardedQuantity: procurementSelectionLineAwards.awardedQuantity,
        selectionReason: procurementSelectionLineAwards.selectionReason,
        generatedPoId: procurementSelectionLineAwards.generatedPoId,
        vendorName: vendors.displayName,
        vendorCode: vendors.code,
        poNumber: purchaseOrders.poNumber,
        createdAt: procurementSelectionLineAwards.createdAt,
      }).from(procurementSelectionLineAwards)
        .innerJoin(vendors, eq(vendors.id, procurementSelectionLineAwards.winningVendorId))
        .leftJoin(purchaseOrders, eq(purchaseOrders.id, procurementSelectionLineAwards.generatedPoId))
        .where(and(
          eq(procurementSelectionLineAwards.companyId, companyId),
          eq(procurementSelectionLineAwards.selectionDecisionId, selectionDecisionId),
        ))
        .orderBy(asc(procurementSelectionLineAwards.createdAt), asc(procurementSelectionLineAwards.id));
    },
    async markAwardsOrdered(companyId: string, awardIds: string[], purchaseOrderId: string) {
      if (awardIds.length === 0) return [];
      return executor.update(procurementSelectionLineAwards)
        .set({ generatedPoId: purchaseOrderId })
        .where(and(
          eq(procurementSelectionLineAwards.companyId, companyId),
          inArray(procurementSelectionLineAwards.id, awardIds),
          isNull(procurementSelectionLineAwards.generatedPoId),
        ))
        .returning({ id: procurementSelectionLineAwards.id });
    },

    async listSubstitutionReviewQueue(companyId: string, userId: string, input: { search?: string; status?: 'pending' | 'approved' | 'rejected'; limit: number; offset: number; sort: 'requisitionNumber' | 'vendorName' | 'itemName' | 'status' | 'updatedAt'; direction: 'asc' | 'desc' }) {
      const filters = [
        eq(procurementRequisitions.companyId, companyId),
        or(eq(designJobs.designHeadUserId, userId), administratorScope(companyId, userId))!,
        or(eq(projectMembers.userId, userId), administratorScope(companyId, userId))!,
        ne(vendorOfferLines.equivalence, 'equivalent'),
      ];
      if (input.status === 'pending') filters.push(isNull(procurementSubstitutionReviews.id));
      if (input.status === 'approved') filters.push(eq(procurementSubstitutionReviews.decision, 'approved'));
      if (input.status === 'rejected') filters.push(eq(procurementSubstitutionReviews.decision, 'rejected'));
      if (input.search) filters.push(or(
        ilike(procurementRequisitions.requisitionNumber, `%${input.search}%`),
        ilike(projects.projectNumber, `%${input.search}%`),
        ilike(vendors.displayName, `%${input.search}%`),
        ilike(procurementRfqLines.itemNameSnapshot, `%${input.search}%`),
        ilike(vendorOfferLines.brandOffered, `%${input.search}%`),
      )!);
      const status = sql<string>`case when ${procurementSubstitutionReviews.id} is null then 'pending' else ${procurementSubstitutionReviews.decision}::text end`;
      const updatedAt = sql<Date>`coalesce(${procurementSubstitutionReviews.reviewedAt}, ${vendorOffers.submittedAt})`;
      const sortColumn = input.sort === 'requisitionNumber' ? procurementRequisitions.requisitionNumber
        : input.sort === 'vendorName' ? vendors.displayName
          : input.sort === 'itemName' ? procurementRfqLines.itemNameSnapshot
            : input.sort === 'status' ? status : updatedAt;
      const order = input.direction === 'asc' ? asc(sortColumn) : desc(sortColumn);
      const fields = {
        id: vendorOfferLines.id,
        requisitionId: procurementRequisitions.id,
        requisitionNumber: procurementRequisitions.requisitionNumber,
        projectNumber: projects.projectNumber,
        projectTitle: projects.title,
        vendorName: vendors.displayName,
        itemName: procurementRfqLines.itemNameSnapshot,
        itemCode: procurementRfqLines.itemCodeSnapshot,
        offeredBrand: vendorOfferLines.brandOffered,
        equivalence: vendorOfferLines.equivalence,
        status,
        updatedAt,
      };
      const where = and(...filters);
      const [items, totals] = await Promise.all([
        executor.select(fields).from(procurementRequisitions)
          .innerJoin(projects, eq(projects.id, procurementRequisitions.projectId))
          .leftJoin(projectMembers, and(eq(projectMembers.projectId, projects.id), eq(projectMembers.companyId, companyId), eq(projectMembers.userId, userId)))
          .innerJoin(projectDesignBaselines, eq(projectDesignBaselines.projectId, projects.id))
          .innerJoin(designJobs, eq(designJobs.id, projectDesignBaselines.designJobId))
          .innerJoin(procurementRfqs, eq(procurementRfqs.requisitionId, procurementRequisitions.id))
          .innerJoin(vendorOffers, eq(vendorOffers.rfqId, procurementRfqs.id))
          .innerJoin(vendors, eq(vendors.id, vendorOffers.vendorId))
          .innerJoin(vendorOfferLines, eq(vendorOfferLines.vendorOfferId, vendorOffers.id))
          .innerJoin(procurementRfqLines, eq(procurementRfqLines.id, vendorOfferLines.rfqLineId))
          .leftJoin(procurementSubstitutionReviews, eq(procurementSubstitutionReviews.vendorOfferLineId, vendorOfferLines.id))
          .where(where).orderBy(order, asc(vendorOfferLines.id)).limit(input.limit).offset(input.offset),
        executor.select({ value: count() }).from(procurementRequisitions)
          .innerJoin(projects, eq(projects.id, procurementRequisitions.projectId))
          .leftJoin(projectMembers, and(eq(projectMembers.projectId, projects.id), eq(projectMembers.companyId, companyId), eq(projectMembers.userId, userId)))
          .innerJoin(projectDesignBaselines, eq(projectDesignBaselines.projectId, projects.id))
          .innerJoin(designJobs, eq(designJobs.id, projectDesignBaselines.designJobId))
          .innerJoin(procurementRfqs, eq(procurementRfqs.requisitionId, procurementRequisitions.id))
          .innerJoin(vendorOffers, eq(vendorOffers.rfqId, procurementRfqs.id))
          .innerJoin(vendors, eq(vendors.id, vendorOffers.vendorId))
          .innerJoin(vendorOfferLines, eq(vendorOfferLines.vendorOfferId, vendorOffers.id))
          .innerJoin(procurementRfqLines, eq(procurementRfqLines.id, vendorOfferLines.rfqLineId))
          .leftJoin(procurementSubstitutionReviews, eq(procurementSubstitutionReviews.vendorOfferLineId, vendorOfferLines.id))
          .where(where),
      ]);
      return { items, total: Number(totals[0]?.value ?? 0) };
    },

    async findTechnicalReviewContext(companyId: string, userId: string, requisitionId: string) {
      const [row] = await executor.select({
        requisitionId: procurementRequisitions.id,
        requisitionNumber: procurementRequisitions.requisitionNumber,
        requisitionTitle: procurementRequisitions.title,
        requisitionStatus: procurementRequisitions.status,
        projectId: projects.id,
        projectNumber: projects.projectNumber,
        projectTitle: projects.title,
        designJobId: designJobs.id,
        designTitle: designJobs.title,
        buyerUserId: procurementRequisitions.buyerUserId,
        purchaseManagerUserId: procurementRequisitions.purchaseManagerUserId,
      }).from(procurementRequisitions)
        .innerJoin(projects, eq(projects.id, procurementRequisitions.projectId))
        .leftJoin(projectMembers, and(eq(projectMembers.projectId, projects.id), eq(projectMembers.companyId, companyId), eq(projectMembers.userId, userId)))
        .innerJoin(projectDesignBaselines, eq(projectDesignBaselines.projectId, projects.id))
        .innerJoin(designJobs, and(eq(designJobs.id, projectDesignBaselines.designJobId), or(eq(designJobs.designHeadUserId, userId), administratorScope(companyId, userId))!))
        .where(and(eq(procurementRequisitions.companyId, companyId), eq(procurementRequisitions.id, requisitionId), or(eq(projectMembers.userId, userId), administratorScope(companyId, userId)))).limit(1);
      return row;
    },

    listTechnicalReviewItems(companyId: string, requisitionId: string) {
      return executor.select({
        offerLineId: vendorOfferLines.id,
        offerId: vendorOffers.id,
        vendorName: vendors.displayName,
        vendorCode: vendors.code,
        vendorReference: vendorOffers.vendorReference,
        lineNumber: vendorOfferLines.lineNumber,
        itemCode: procurementRfqLines.itemCodeSnapshot,
        itemName: procurementRfqLines.itemNameSnapshot,
        approvedSpecification: procurementRfqLines.specificationSnapshot,
        offeredBrand: vendorOfferLines.brandOffered,
        offeredSpecification: vendorOfferLines.specificationOffered,
        equivalence: vendorOfferLines.equivalence,
        deviationNotes: vendorOfferLines.deviationNotes,
        recordedByUserId: vendorOffers.recordedByUserId,
        decision: procurementSubstitutionReviews.decision,
        reviewReason: procurementSubstitutionReviews.reason,
        reviewedByUserId: procurementSubstitutionReviews.reviewedByUserId,
        reviewedByName: sql<string | null>`reviewer.name`,
        reviewedAt: procurementSubstitutionReviews.reviewedAt,
      }).from(procurementRequisitions)
        .innerJoin(procurementRfqs, eq(procurementRfqs.requisitionId, procurementRequisitions.id))
        .innerJoin(vendorOffers, eq(vendorOffers.rfqId, procurementRfqs.id))
        .innerJoin(vendors, eq(vendors.id, vendorOffers.vendorId))
        .innerJoin(vendorOfferLines, eq(vendorOfferLines.vendorOfferId, vendorOffers.id))
        .innerJoin(procurementRfqLines, eq(procurementRfqLines.id, vendorOfferLines.rfqLineId))
        .leftJoin(procurementSubstitutionReviews, eq(procurementSubstitutionReviews.vendorOfferLineId, vendorOfferLines.id))
        .leftJoin(sql`${users} reviewer`, sql`reviewer.id = ${procurementSubstitutionReviews.reviewedByUserId}`)
        .where(and(
          eq(procurementRequisitions.companyId, companyId), eq(procurementRequisitions.id, requisitionId),
          ne(vendorOfferLines.equivalence, 'equivalent'),
        )).orderBy(asc(vendors.displayName), asc(vendorOfferLines.lineNumber));
    },

    async findOfferLineForReview(companyId: string, requisitionId: string, offerLineId: string) {
      const [row] = await executor.select({
        offerLineId: vendorOfferLines.id,
        equivalence: vendorOfferLines.equivalence,
        recordedByUserId: vendorOffers.recordedByUserId,
        vendorName: vendors.displayName,
        itemName: procurementRfqLines.itemNameSnapshot,
      }).from(procurementRequisitions)
        .innerJoin(procurementRfqs, eq(procurementRfqs.requisitionId, procurementRequisitions.id))
        .innerJoin(vendorOffers, eq(vendorOffers.rfqId, procurementRfqs.id))
        .innerJoin(vendors, eq(vendors.id, vendorOffers.vendorId))
        .innerJoin(vendorOfferLines, eq(vendorOfferLines.vendorOfferId, vendorOffers.id))
        .innerJoin(procurementRfqLines, eq(procurementRfqLines.id, vendorOfferLines.rfqLineId))
        .where(and(eq(procurementRequisitions.companyId, companyId), eq(procurementRequisitions.id, requisitionId), eq(vendorOfferLines.id, offerLineId))).limit(1);
      return row;
    },

    listSubstitutionReviews(companyId: string, offerLineIds: string[]) {
      if (offerLineIds.length === 0) return Promise.resolve([]);
      return executor.select({
        id: procurementSubstitutionReviews.id,
        vendorOfferLineId: procurementSubstitutionReviews.vendorOfferLineId,
        decision: procurementSubstitutionReviews.decision,
        reason: procurementSubstitutionReviews.reason,
        reviewedByUserId: procurementSubstitutionReviews.reviewedByUserId,
        reviewedByName: users.name,
        reviewedAt: procurementSubstitutionReviews.reviewedAt,
      }).from(procurementSubstitutionReviews)
        .innerJoin(users, eq(users.id, procurementSubstitutionReviews.reviewedByUserId))
        .where(and(eq(procurementSubstitutionReviews.companyId, companyId), inArray(procurementSubstitutionReviews.vendorOfferLineId, offerLineIds)));
    },

    async createSubstitutionReview(input: typeof procurementSubstitutionReviews.$inferInsert) {
      const [row] = await executor.insert(procurementSubstitutionReviews).values(input).onConflictDoNothing().returning();
      return row;
    },
  };
}
