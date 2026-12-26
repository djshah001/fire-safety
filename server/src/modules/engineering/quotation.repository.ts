import { administratorScope } from '../../core/security/administrator.js';
import { and, asc, count, desc, eq, exists, gt, ilike, inArray, isNull, lte, max, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { DatabaseExecutor } from '../../infrastructure/database/db.js';
import {
  isCustomSpecificationOverride,
  loadFamilySpecsMetaMap,
  resolveFamilyScopeDescription,
} from './documentGroupingMeta.js';
import {
  formatCompanyPrefixedCode,
  resolveCompanyDocumentPrefix,
} from '../../infrastructure/documents/documentNumberPrefix.js';
import {
  boqLines,
  boqRevisions,
  brands,
  customers,
  companies,
  designJobs,
  designPackageRevisions,
  documentCounters,
  estimateCostLines,
  itemBrandOfferings,
  itemCategories,
  itemFamilies,
  itemRateVersions,
  items,
  leads,
  leadMembers,
  marketSectors,
  opportunities,
  opportunityMembers,
  outboxJobs,
  projects,
  quotationCustomerDecisions,
  quotationIssueDocuments,
  quotationLines,
  quotationReviewActions,
  quotationRevisionContributors,
  quotationRevisions,
  quotations,
  rolePermissions,
  roles,
  scopedGrants,
  userRoleAssignments,
  users,
} from '../../infrastructure/database/schema/index.js';

/** Single source of truth for quotation record scope (queue, detail, approvals inbox). */
export function quotationAccessFilter(executor: DatabaseExecutor, access: { companyId: string; userId: string }) {
  return or(
    administratorScope(access.companyId, access.userId),
    exists(executor.select({ value: sql`1` }).from(boqRevisions).where(and(eq(boqRevisions.designJobId, designJobs.id), eq(boqRevisions.companyId, access.companyId), or(eq(boqRevisions.costingUserId, access.userId), eq(boqRevisions.purchaseHeadUserId, access.userId))))),
    eq(designJobs.designerUserId, access.userId),
    eq(designJobs.designHeadUserId, access.userId),
    exists(executor.select({ value: sql`1` }).from(leadMembers).where(and(
      eq(leadMembers.leadId, designJobs.leadId), eq(leadMembers.companyId, access.companyId), eq(leadMembers.userId, access.userId),
    ))),
    exists(executor.select({ value: sql`1` }).from(opportunityMembers).where(and(
      eq(opportunityMembers.opportunityId, designJobs.opportunityId), eq(opportunityMembers.companyId, access.companyId), eq(opportunityMembers.userId, access.userId),
    ))),
  );
}

export function createQuotationRepository(executor: DatabaseExecutor) {
  return {
    async listQueue(
      access: { companyId: string; userId: string },
      input: {
        search?: string;
        status?: 'not_prepared' | typeof quotationRevisions.$inferSelect.status;
        commercialState?: typeof opportunities.$inferSelect.commercialState;
        sectorId?: string;
        assigneeUserId?: string;
        limit: number;
        offset: number;
        sort: 'quotationNumber' | 'title' | 'status' | 'commercialState' | 'revisionNumber' | 'updatedAt' | 'grandTotal';
        direction: 'asc' | 'desc';
      },
    ) {
      const latestNumbers = executor.select({
        quotationId: quotationRevisions.quotationId,
        revisionNumber: max(quotationRevisions.revisionNumber).as('latest_revision_number'),
      }).from(quotationRevisions).groupBy(quotationRevisions.quotationId).as('latest_quotation_numbers');
      const latest = alias(quotationRevisions, 'latest_quotation_revision');
      const accessFilter = quotationAccessFilter(executor, access);
      const baseAccessWhere = and(eq(designJobs.companyId, access.companyId), accessFilter!);
      const filters = [eq(designJobs.companyId, access.companyId), accessFilter!];
      if (input.status === 'not_prepared') {
        filters.push(isNull(latest.id));
      } else if (input.status) {
        filters.push(eq(latest.status, input.status));
      }
      if (input.commercialState) filters.push(eq(opportunities.commercialState, input.commercialState));
      if (input.sectorId) filters.push(eq(leads.sectorId, input.sectorId));
      if (input.assigneeUserId) {
        filters.push(or(eq(designJobs.designerUserId, input.assigneeUserId), eq(designJobs.designHeadUserId, input.assigneeUserId))!);
      }
      if (input.search) filters.push(or(
        ilike(designJobs.title, `%${input.search}%`), ilike(leads.leadNumber, `%${input.search}%`), ilike(quotations.quotationNumber, `%${input.search}%`), ilike(customers.displayName, `%${input.search}%`),
      )!);
      const where = and(...filters);
      const sortColumn = input.sort === 'quotationNumber' ? quotations.quotationNumber
        : input.sort === 'title' ? designJobs.title
          : input.sort === 'status' ? sql<string>`coalesce(${latest.status}::text, 'not_prepared')`
            : input.sort === 'commercialState' ? opportunities.commercialState
              : input.sort === 'revisionNumber' ? sql<number>`coalesce(${latest.revisionNumber}, 0)`
                : input.sort === 'grandTotal' ? latest.grandTotal
                  : sql`coalesce(${latest.updatedAt}, ${designJobs.updatedAt})`;
      const order = input.direction === 'asc' ? asc(sortColumn) : desc(sortColumn);
      const baseFields = {
        jobId: designJobs.id,
        jobTitle: designJobs.title,
        leadNumber: leads.leadNumber,
        customerName: customers.displayName,
        sectorId: leads.sectorId,
        sectorName: marketSectors.name,
        opportunityCommercialState: opportunities.commercialState,
        quotationId: quotations.id,
        quotationNumber: quotations.quotationNumber,
        revisionId: latest.id,
        revisionNumber: latest.revisionNumber,
        status: latest.status,
        quotationStatusBucket: sql<string>`coalesce(${latest.status}::text, 'not_prepared')`,
        currency: latest.currency,
        grandTotal: latest.grandTotal,
        validityDays: latest.validityDays,
        issuedAt: latest.issuedAt,
        updatedAt: latest.updatedAt,
        jobUpdatedAt: designJobs.updatedAt,
        revisionCount: sql<number>`case when ${quotations.id} is null then 0 else (select count(*)::int from quotation_revisions qr where qr.company_id = ${designJobs.companyId} and qr.quotation_id = ${quotations.id}) end`,
        lineCount: sql<number>`case when ${latest.id} is null then 0 else (select count(*)::int from quotation_lines ql where ql.company_id = ${designJobs.companyId} and ql.quotation_revision_id = ${latest.id}) end`,
        missingOfferingCount: sql<number>`case when ${latest.id} is null then 0 else (select count(*)::int from quotation_lines ql where ql.company_id = ${designJobs.companyId} and ql.quotation_revision_id = ${latest.id} and ql.offering_id is null) end`,
        zeroRateCount: sql<number>`case when ${latest.id} is null then 0 else (select count(*)::int from quotation_lines ql where ql.company_id = ${designJobs.companyId} and ql.quotation_revision_id = ${latest.id} and ql.quoted_unit_rate <= 0 and not (ql.line_visibility = 'internal_bundled' and exists (select 1 from quotation_lines qp where qp.id = ql.parent_line_id and qp.bundle_pricing_mode = 'lump_sum_parent'))) end`,
        approvedBoqRevisionNumber: sql<number | null>`(select max(br.revision_number)::int from boq_revisions br where br.company_id = ${designJobs.companyId} and br.design_job_id = ${designJobs.id} and br.status = 'approved')`,
      };
      const from = () => executor.select(baseFields).from(designJobs)
        .innerJoin(leads, eq(leads.id, designJobs.leadId))
        .innerJoin(marketSectors, eq(marketSectors.id, leads.sectorId))
        .innerJoin(opportunities, eq(opportunities.id, designJobs.opportunityId))
        .innerJoin(customers, eq(customers.id, opportunities.customerId))
        .leftJoin(quotations, eq(quotations.designJobId, designJobs.id))
        .leftJoin(latestNumbers, eq(latestNumbers.quotationId, quotations.id))
        .leftJoin(latest, and(eq(latest.quotationId, latestNumbers.quotationId), eq(latest.revisionNumber, latestNumbers.revisionNumber)));
      const [items, totals, summaryRows] = await Promise.all([
        from().where(where).orderBy(order, asc(designJobs.id)).limit(input.limit).offset(input.offset),
        executor.select({ value: count() }).from(designJobs)
          .innerJoin(leads, eq(leads.id, designJobs.leadId))
          .innerJoin(marketSectors, eq(marketSectors.id, leads.sectorId))
          .innerJoin(opportunities, eq(opportunities.id, designJobs.opportunityId))
          .innerJoin(customers, eq(customers.id, opportunities.customerId))
          .leftJoin(quotations, eq(quotations.designJobId, designJobs.id))
          .leftJoin(latestNumbers, eq(latestNumbers.quotationId, quotations.id))
          .leftJoin(latest, and(eq(latest.quotationId, latestNumbers.quotationId), eq(latest.revisionNumber, latestNumbers.revisionNumber)))
          .where(where),
        executor.select({
          bucket: sql<string>`coalesce(${latest.status}::text, 'not_prepared')`,
          hasApprovedBoq: sql<boolean>`exists (select 1 from boq_revisions br where br.company_id = ${designJobs.companyId} and br.design_job_id = ${designJobs.id} and br.status = 'approved')`,
          cnt: count(),
          sumTotal: sql<string>`coalesce(sum(${latest.grandTotal}), 0)::text`,
        }).from(designJobs)
          .leftJoin(quotations, eq(quotations.designJobId, designJobs.id))
          .leftJoin(latestNumbers, eq(latestNumbers.quotationId, quotations.id))
          .leftJoin(latest, and(eq(latest.quotationId, latestNumbers.quotationId), eq(latest.revisionNumber, latestNumbers.revisionNumber)))
          .where(baseAccessWhere)
          .groupBy(
            sql`coalesce(${latest.status}::text, 'not_prepared')`,
            sql`exists (select 1 from boq_revisions br where br.company_id = ${designJobs.companyId} and br.design_job_id = ${designJobs.id} and br.status = 'approved')`,
          ),
      ]);
      const quoteSummary = {
        notPrepared: 0,
        readyToQuote: 0,
        draft: 0,
        submitted: 0,
        returned: 0,
        approved: 0,
        issued: 0,
        accepted: 0,
        declined: 0,
        pipelineValue: '0.00',
      };
      let pipelineSum = 0;
      for (const row of summaryRows) {
        const c = Number(row.cnt ?? 0);
        const val = Number(row.sumTotal ?? 0);
        if (row.bucket === 'not_prepared') {
          quoteSummary.notPrepared += c;
          if (row.hasApprovedBoq) quoteSummary.readyToQuote += c;
        } else if (row.bucket === 'draft') {
          quoteSummary.draft += c;
        } else if (row.bucket === 'submitted') {
          quoteSummary.submitted += c;
          pipelineSum += val;
        } else if (row.bucket === 'returned') {
          quoteSummary.returned += c;
        } else if (row.bucket === 'approved') {
          quoteSummary.approved += c;
          pipelineSum += val;
        } else if (row.bucket === 'issued') {
          quoteSummary.issued += c;
          pipelineSum += val;
        } else if (row.bucket === 'accepted') {
          quoteSummary.accepted += c;
        } else if (row.bucket === 'declined') {
          quoteSummary.declined += c;
        }
      }
      quoteSummary.pipelineValue = pipelineSum.toFixed(2);
      const formattedItems = items.map((row) => {
        const issuedAtIso = row.issuedAt instanceof Date ? row.issuedAt.toISOString() : row.issuedAt ?? null;
        const validUntil =
          issuedAtIso && row.validityDays
            ? new Date(new Date(issuedAtIso).getTime() + row.validityDays * 86_400_000).toISOString().slice(0, 10)
            : null;
        return {
          ...row,
          issuedAt: issuedAtIso,
          validUntil,
          updatedAt: row.updatedAt instanceof Date ? row.updatedAt.toISOString() : row.updatedAt ?? null,
          jobUpdatedAt: row.jobUpdatedAt instanceof Date ? row.jobUpdatedAt.toISOString() : row.jobUpdatedAt ?? null,
        };
      });
      return { items: formattedItems, total: Number(totals[0]?.value ?? 0), quoteSummary };
    },

    async findContext(companyId: string, jobId: string) {
      const [row] = await executor.select({
        jobId: designJobs.id,
        jobTitle: designJobs.title,
        opportunityId: opportunities.id,
        opportunityCommercialState: opportunities.commercialState,
        siteId: opportunities.siteId,
        leadId: leads.id,
        leadNumber: leads.leadNumber,
        leadStage: leads.stage,
        customerId: customers.id,
        customerName: customers.displayName,
        companyName: companies.name,
      }).from(designJobs)
        .innerJoin(companies, eq(companies.id, designJobs.companyId))
        .innerJoin(opportunities, eq(opportunities.id, designJobs.opportunityId))
        .innerJoin(leads, eq(leads.id, designJobs.leadId))
        .innerJoin(customers, eq(customers.id, opportunities.customerId))
        .where(and(eq(designJobs.companyId, companyId), eq(designJobs.id, jobId))).limit(1);
      return row;
    },

    listApprovedBoqs(companyId: string, jobId: string) {
      return executor.select({
        id: boqRevisions.id,
        revisionNumber: boqRevisions.revisionNumber,
        title: boqRevisions.title,
        designRevisionId: boqRevisions.designRevisionId,
      }).from(boqRevisions).where(and(
        eq(boqRevisions.companyId, companyId),
        eq(boqRevisions.designJobId, jobId),
        eq(boqRevisions.status, 'approved'),
      )).orderBy(desc(boqRevisions.revisionNumber));
    },

    async findApprovedBoq(companyId: string, jobId: string, boqRevisionId: string) {
      const [row] = await executor.select().from(boqRevisions).where(and(
        eq(boqRevisions.companyId, companyId), eq(boqRevisions.designJobId, jobId),
        eq(boqRevisions.id, boqRevisionId), eq(boqRevisions.status, 'approved'),
      )).limit(1);
      return row;
    },

    listBoqLines(companyId: string, boqRevisionId: string) {
      return executor.select().from(boqLines).where(and(
        eq(boqLines.companyId, companyId), eq(boqLines.boqRevisionId, boqRevisionId),
      )).orderBy(asc(boqLines.sortOrder), asc(boqLines.id));
    },

    listApprovedBoqCostLines(companyId: string, boqRevisionId: string) {
      return executor.select({
        boqLineId: boqLines.id, lineNumber: boqLines.lineNumber, section: boqLines.section,
        itemCodeSnapshot: boqLines.itemCodeSnapshot, itemNameSnapshot: boqLines.itemNameSnapshot,
        specificationSnapshot: boqLines.specificationSnapshot, unitSymbolSnapshot: boqLines.unitSymbolSnapshot,
        quantity: boqLines.quantity, supplyRate: estimateCostLines.supplyRate, labourRate: estimateCostLines.labourRate,
        miscellaneousRate: estimateCostLines.miscellaneousRate, markupPercent: estimateCostLines.markupPercent,
        markupAmount: estimateCostLines.markupAmount, quotedUnitRate: estimateCostLines.quotedUnitRate,
        lineTotal: estimateCostLines.lineTotal, costOptionId: estimateCostLines.id,
        offeringId: estimateCostLines.offeringId, brandId: estimateCostLines.brandIdSnapshot,
        brandName: estimateCostLines.brandNameSnapshot, manufacturerModel: estimateCostLines.manufacturerModelSnapshot,
        manufacturerSku: estimateCostLines.manufacturerSkuSnapshot,
        isPreferred: estimateCostLines.isPreferredOfferingSnapshot,
      }).from(boqLines).innerJoin(estimateCostLines, and(
        eq(estimateCostLines.boqLineId, boqLines.id), eq(estimateCostLines.boqRevisionId, boqRevisionId),
      )).where(and(eq(boqLines.companyId, companyId), eq(boqLines.boqRevisionId, boqRevisionId)))
        .orderBy(asc(boqLines.sortOrder), asc(boqLines.id));
    },

    listCostOptionsForBoqLines(companyId: string, boqLineIds: string[]) {
      if (boqLineIds.length === 0) return Promise.resolve([]);
      return executor.select({
        id: estimateCostLines.id, boqLineId: estimateCostLines.boqLineId,
        offeringId: estimateCostLines.offeringId, brandId: estimateCostLines.brandIdSnapshot,
        brandName: estimateCostLines.brandNameSnapshot, manufacturerModel: estimateCostLines.manufacturerModelSnapshot,
        manufacturerSku: estimateCostLines.manufacturerSkuSnapshot,
        isPreferred: estimateCostLines.isPreferredOfferingSnapshot,
        rateVersionId: estimateCostLines.rateVersionId,
        supplyRate: estimateCostLines.supplyRate, labourRate: estimateCostLines.labourRate,
        miscellaneousRate: estimateCostLines.miscellaneousRate, markupPercent: estimateCostLines.markupPercent,
        markupAmount: estimateCostLines.markupAmount, quotedUnitRate: estimateCostLines.quotedUnitRate,
        lineTotal: estimateCostLines.lineTotal,
      }).from(estimateCostLines)
        .where(and(eq(estimateCostLines.companyId, companyId), inArray(estimateCostLines.boqLineId, boqLineIds)))
        .orderBy(desc(estimateCostLines.isPreferredOfferingSnapshot), asc(estimateCostLines.brandNameSnapshot), asc(estimateCostLines.manufacturerModelSnapshot));
    },

    async listMasterOfferingOptionsForBoqLines(
      companyId: string,
      boqLineIds: string[],
      currency: string,
      effectiveDate: string,
    ) {
      if (boqLineIds.length === 0) return [];
      const boqLineRows = await executor.select({
        boqLineId: boqLines.id,
        itemId: boqLines.itemId,
      }).from(boqLines).where(and(
        eq(boqLines.companyId, companyId),
        inArray(boqLines.id, boqLineIds),
      ));
      const itemIds = [...new Set(boqLineRows.map((row) => row.itemId))];
      if (itemIds.length === 0) return [];

      const offerings = await executor.select({
        offeringId: itemBrandOfferings.id,
        itemId: itemBrandOfferings.itemId,
        brandId: itemBrandOfferings.brandId,
        brandName: brands.name,
        manufacturerModel: itemBrandOfferings.manufacturerModel,
        manufacturerSku: itemBrandOfferings.manufacturerSku,
        isPreferred: itemBrandOfferings.isPreferred,
      }).from(itemBrandOfferings)
        .leftJoin(brands, eq(brands.id, itemBrandOfferings.brandId))
        .where(and(
          eq(itemBrandOfferings.companyId, companyId),
          inArray(itemBrandOfferings.itemId, itemIds),
          eq(itemBrandOfferings.status, 'active'),
        ))
        .orderBy(
          desc(itemBrandOfferings.isPreferred),
          asc(brands.name),
          asc(itemBrandOfferings.manufacturerModel),
        );

      const offeringIds = offerings.map((o) => o.offeringId);
      const rateRows = offeringIds.length === 0
        ? []
        : await executor.select({
            id: itemRateVersions.id,
            offeringId: itemRateVersions.offeringId,
            supplyRate: itemRateVersions.supplyRate,
            labourRate: itemRateVersions.labourRate,
            miscellaneousRate: itemRateVersions.miscellaneousRate,
            effectiveFrom: itemRateVersions.effectiveFrom,
            createdAt: itemRateVersions.createdAt,
          }).from(itemRateVersions)
            .where(and(
              eq(itemRateVersions.companyId, companyId),
              inArray(itemRateVersions.offeringId, offeringIds),
              eq(itemRateVersions.currency, currency),
              lte(itemRateVersions.effectiveFrom, effectiveDate),
            ))
            .orderBy(desc(itemRateVersions.effectiveFrom), desc(itemRateVersions.createdAt));

      const latestRateByOffering = new Map<string, typeof rateRows[number]>();
      for (const r of rateRows) {
        if (!latestRateByOffering.has(r.offeringId)) {
          latestRateByOffering.set(r.offeringId, r);
        }
      }

      const offeringsByItem = new Map<string, typeof offerings>();
      for (const o of offerings) {
        const list = offeringsByItem.get(o.itemId) ?? [];
        list.push(o);
        offeringsByItem.set(o.itemId, list);
      }

      const result: Array<{
        id: string;
        boqLineId: string;
        itemId: string;
        costOptionId: string | null;
        rateVersionId: string | null;
        brandId: string | null;
        brandName: string | null;
        manufacturerModel: string;
        manufacturerSku: string | null;
        isPreferred: boolean;
        supplyRate: string;
        labourRate: string;
        miscellaneousRate: string;
      }> = [];

      for (const line of boqLineRows) {
        const itemOfferings = offeringsByItem.get(line.itemId) ?? [];
        for (const o of itemOfferings) {
          const rate = latestRateByOffering.get(o.offeringId);
          result.push({
            id: o.offeringId,
            boqLineId: line.boqLineId,
            itemId: line.itemId,
            costOptionId: null,
            rateVersionId: rate?.id ?? null,
            brandId: o.brandId,
            brandName: o.brandName,
            manufacturerModel: o.manufacturerModel,
            manufacturerSku: o.manufacturerSku,
            isPreferred: o.isPreferred,
            supplyRate: rate?.supplyRate ?? '0.0000',
            labourRate: rate?.labourRate ?? '0.0000',
            miscellaneousRate: rate?.miscellaneousRate ?? '0.0000',
          });
        }
      }
      return result;
    },

    async findRevisionById(companyId: string, revisionId: string) {
      const [row] = await executor.select({ revision: quotationRevisions, quotation: quotations }).from(quotationRevisions)
        .innerJoin(quotations, eq(quotations.id, quotationRevisions.quotationId))
        .where(and(eq(quotationRevisions.companyId, companyId), eq(quotationRevisions.id, revisionId))).limit(1);
      return row;
    },

    async hasCustomerApprovedDesignRevision(companyId: string, jobId: string) {
      const [row] = await executor.select({ id: designPackageRevisions.id }).from(designPackageRevisions).where(and(
        eq(designPackageRevisions.companyId, companyId),
        eq(designPackageRevisions.designJobId, jobId),
        eq(designPackageRevisions.status, 'customer_approved'),
      )).limit(1);
      return Boolean(row);
    },

    async hasStartedProjectForOpportunity(companyId: string, opportunityId: string) {
      const [row] = await executor.select({ id: projects.id }).from(projects).where(and(
        eq(projects.companyId, companyId),
        eq(projects.opportunityId, opportunityId),
      )).limit(1);
      return Boolean(row);
    },

    async listPermittedApproverUserIds(companyId: string, now: Date = new Date()) {
      const [roleUsers, directUsers] = await Promise.all([
        executor.select({
          userId: users.id,
          permissionCode: rolePermissions.permissionCode,
          branchId: userRoleAssignments.branchId,
        }).from(users)
          .innerJoin(userRoleAssignments, and(
            eq(userRoleAssignments.userId, users.id),
            eq(userRoleAssignments.companyId, companyId),
          ))
          .innerJoin(roles, eq(roles.id, userRoleAssignments.roleId))
          .innerJoin(rolePermissions, eq(rolePermissions.roleId, userRoleAssignments.roleId))
          .where(and(
            eq(users.companyId, companyId),
            eq(users.status, 'active'),
            isNull(users.disabledAt),
            eq(roles.companyId, companyId),
            eq(roles.isActive, true),
            or(isNull(userRoleAssignments.validFrom), lte(userRoleAssignments.validFrom, now)),
            or(isNull(userRoleAssignments.validUntil), gt(userRoleAssignments.validUntil, now)),
            inArray(rolePermissions.permissionCode, ['engineering.quotation.approve', 'system.access.all']),
          )),
        executor.select({
          userId: users.id,
          permissionCode: scopedGrants.permissionCode,
          scopeKind: scopedGrants.scopeKind,
        }).from(users)
          .innerJoin(scopedGrants, and(
            eq(scopedGrants.userId, users.id),
            eq(scopedGrants.companyId, companyId),
          ))
          .where(and(
            eq(users.companyId, companyId),
            eq(users.status, 'active'),
            isNull(users.disabledAt),
            or(isNull(scopedGrants.validFrom), lte(scopedGrants.validFrom, now)),
            or(isNull(scopedGrants.validUntil), gt(scopedGrants.validUntil, now)),
            inArray(scopedGrants.permissionCode, ['engineering.quotation.approve', 'system.access.all']),
          )),
      ]);
      const combined = new Map<string, boolean>();
      for (const row of roleUsers) {
        if (row.permissionCode === 'system.access.all' && row.branchId !== null) continue;
        const prev = combined.get(row.userId) ?? false;
        combined.set(row.userId, prev || (row.permissionCode === 'system.access.all' && row.branchId === null));
      }
      for (const row of directUsers) {
        if (row.permissionCode === 'system.access.all' && row.scopeKind !== 'company') continue;
        const prev = combined.get(row.userId) ?? false;
        combined.set(row.userId, prev || (row.permissionCode === 'system.access.all' && row.scopeKind === 'company'));
      }
      return [...combined.entries()].map(([userId, isSystemAdmin]) => ({ userId, isSystemAdmin }));
    },

    listContributorIds(companyId: string, revisionId: string) {
      return executor.select({ userId: quotationRevisionContributors.userId })
        .from(quotationRevisionContributors)
        .where(and(
          eq(quotationRevisionContributors.companyId, companyId),
          eq(quotationRevisionContributors.quotationRevisionId, revisionId),
        ));
    },

    async allocateQuotationNumber(companyId: string, now: Date) {
      const periodKey = String(now.getUTCFullYear());
      const companyPrefix = await resolveCompanyDocumentPrefix(executor, companyId);
      const [counter] = await executor.insert(documentCounters).values({
        companyId, documentType: 'QUOTATION', periodKey, nextValue: 2, updatedAt: now,
      }).onConflictDoUpdate({
        target: [documentCounters.companyId, documentCounters.documentType, documentCounters.periodKey],
        set: { nextValue: sql`${documentCounters.nextValue} + 1`, updatedAt: now },
      }).returning({ allocated: sql<number>`${documentCounters.nextValue} - 1` });
      return `${formatCompanyPrefixedCode(companyPrefix, 'QUO')}-${periodKey}-${String(counter!.allocated).padStart(6, '0')}`;
    },

    async findQuotation(companyId: string, jobId: string) {
      const [row] = await executor.select().from(quotations).where(and(
        eq(quotations.companyId, companyId), eq(quotations.designJobId, jobId),
      )).limit(1);
      return row;
    },

    async createQuotation(input: typeof quotations.$inferInsert) {
      const [row] = await executor.insert(quotations).values(input).returning();
      return row!;
    },

    listRevisions(companyId: string, quotationId: string) {
      return executor.select().from(quotationRevisions).where(and(
        eq(quotationRevisions.companyId, companyId), eq(quotationRevisions.quotationId, quotationId),
      )).orderBy(desc(quotationRevisions.revisionNumber));
    },

    async nextRevisionNumber(companyId: string, quotationId: string) {
      const [row] = await executor.select({ value: max(quotationRevisions.revisionNumber) }).from(quotationRevisions).where(and(
        eq(quotationRevisions.companyId, companyId), eq(quotationRevisions.quotationId, quotationId),
      ));
      return Number(row?.value ?? 0) + 1;
    },

    async createRevision(input: typeof quotationRevisions.$inferInsert) {
      const [row] = await executor.insert(quotationRevisions).values(input).returning();
      return row!;
    },

    async findRevision(companyId: string, jobId: string, revisionId: string) {
      const [row] = await executor.select({ revision: quotationRevisions, quotation: quotations }).from(quotationRevisions)
        .innerJoin(quotations, eq(quotations.id, quotationRevisions.quotationId))
        .where(and(eq(quotationRevisions.companyId, companyId), eq(quotations.designJobId, jobId), eq(quotationRevisions.id, revisionId))).limit(1);
      return row;
    },

    async createLine(input: typeof quotationLines.$inferInsert) {
      const [row] = await executor.insert(quotationLines).values(input).returning();
      return row!;
    },

    listLines(companyId: string, revisionId: string) {
      return executor.select().from(quotationLines).where(and(
        eq(quotationLines.companyId, companyId), eq(quotationLines.quotationRevisionId, revisionId),
      )).orderBy(asc(quotationLines.sortOrder), asc(quotationLines.id));
    },

    async findLine(companyId: string, revisionId: string, lineId: string) {
      const [row] = await executor.select().from(quotationLines).where(and(
        eq(quotationLines.companyId, companyId), eq(quotationLines.quotationRevisionId, revisionId), eq(quotationLines.id, lineId),
      )).limit(1);
      return row;
    },

    async updateLine(companyId: string, revisionId: string, lineId: string, expectedVersion: number, values: Partial<typeof quotationLines.$inferInsert>) {
      const [row] = await executor.update(quotationLines).set({ ...values, rowVersion: sql`${quotationLines.rowVersion} + 1`, updatedAt: new Date() }).where(and(
        eq(quotationLines.companyId, companyId), eq(quotationLines.quotationRevisionId, revisionId),
        eq(quotationLines.id, lineId), eq(quotationLines.rowVersion, expectedVersion),
      )).returning();
      return row;
    },

    async updateAcceptedPaymentPlan(companyId: string, revisionId: string, expectedVersion: number, values: Pick<typeof quotationRevisions.$inferInsert, 'cashPercentage' | 'nonCashPercentage'>) {
      const [row] = await executor.update(quotationRevisions).set({ ...values, rowVersion: sql`${quotationRevisions.rowVersion} + 1`, updatedAt: new Date() }).where(and(
        eq(quotationRevisions.companyId, companyId), eq(quotationRevisions.id, revisionId),
        eq(quotationRevisions.rowVersion, expectedVersion), eq(quotationRevisions.status, 'accepted'),
      )).returning();
      return row;
    },

    async updateDraft(companyId: string, revisionId: string, expectedVersion: number, values: Partial<typeof quotationRevisions.$inferInsert>) {
      const [row] = await executor.update(quotationRevisions).set({ ...values, rowVersion: sql`${quotationRevisions.rowVersion} + 1`, updatedAt: new Date() }).where(and(
        eq(quotationRevisions.companyId, companyId), eq(quotationRevisions.id, revisionId),
        eq(quotationRevisions.rowVersion, expectedVersion), eq(quotationRevisions.status, 'draft'),
      )).returning();
      return row;
    },

    async listLinePresentationMeta(companyId: string, revisionId: string) {
      const rows = await executor
        .select({
          quotationLineId: quotationLines.id,
          lineSpecification: quotationLines.specificationSnapshot,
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
          itemId: items.id,
          catalogScope: items.catalogScope,
          tenderSectionPath: boqLines.tenderSectionPath,
          tenderItemCode: boqLines.tenderItemCode,
          tenderDescription: boqLines.tenderDescription,
          matchedVia: boqLines.matchedVia,
        })
        .from(quotationLines)
        .innerJoin(boqLines, eq(boqLines.id, quotationLines.boqLineId))
        .innerJoin(items, eq(items.id, boqLines.itemId))
        .innerJoin(itemCategories, eq(itemCategories.id, items.categoryId))
        .leftJoin(itemFamilies, eq(itemFamilies.id, items.familyId))
        .where(and(eq(quotationLines.companyId, companyId), eq(quotationLines.quotationRevisionId, revisionId)));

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

    async listCategoryDisplayOrders(companyId: string) {
      return executor
        .select({
          name: itemCategories.name,
          displayOrder: itemCategories.displayOrder,
        })
        .from(itemCategories)
        .where(eq(itemCategories.companyId, companyId))
        .orderBy(asc(itemCategories.displayOrder), asc(itemCategories.name));
    },

    async listUnresolvedDraftCustomLines(companyId: string, revisionId: string) {
      return executor
        .select({
          quotationLineId: quotationLines.id,
          boqLineId: quotationLines.boqLineId,
          lineNumber: quotationLines.lineNumber,
          section: quotationLines.sectionSnapshot,
          itemId: items.id,
          itemCode: items.code,
          itemName: items.name,
        })
        .from(quotationLines)
        .innerJoin(boqLines, eq(boqLines.id, quotationLines.boqLineId))
        .innerJoin(items, eq(items.id, boqLines.itemId))
        .where(
          and(
            eq(quotationLines.companyId, companyId),
            eq(quotationLines.quotationRevisionId, revisionId),
            eq(items.catalogScope, 'draft_custom'),
          ),
        )
        .orderBy(asc(quotationLines.sortOrder), asc(quotationLines.id));
    },

    async transition(companyId: string, revisionId: string, expectedVersion: number, from: typeof quotationRevisions.$inferSelect.status, values: Partial<typeof quotationRevisions.$inferInsert>) {
      const [row] = await executor.update(quotationRevisions).set({ ...values, rowVersion: sql`${quotationRevisions.rowVersion} + 1`, updatedAt: new Date() }).where(and(
        eq(quotationRevisions.companyId, companyId), eq(quotationRevisions.id, revisionId),
        eq(quotationRevisions.rowVersion, expectedVersion), eq(quotationRevisions.status, from),
      )).returning();
      return row;
    },

    async addContributor(companyId: string, revisionId: string, userId: string) {
      await executor.insert(quotationRevisionContributors).values({ companyId, quotationRevisionId: revisionId, userId }).onConflictDoNothing();
    },

    async hasContributor(companyId: string, revisionId: string, userId: string) {
      const [row] = await executor.select({ userId: quotationRevisionContributors.userId }).from(quotationRevisionContributors).where(and(
        eq(quotationRevisionContributors.companyId, companyId),
        eq(quotationRevisionContributors.quotationRevisionId, revisionId),
        eq(quotationRevisionContributors.userId, userId),
      )).limit(1);
      return Boolean(row);
    },

    async createReview(input: typeof quotationReviewActions.$inferInsert) {
      const [row] = await executor.insert(quotationReviewActions).values(input).returning();
      return row!;
    },

    async findReview(companyId: string, revisionId: string) {
      const [row] = await executor.select().from(quotationReviewActions).where(and(
        eq(quotationReviewActions.companyId, companyId), eq(quotationReviewActions.quotationRevisionId, revisionId),
      )).limit(1);
      return row;
    },

    async createIssueDocument(input: typeof quotationIssueDocuments.$inferInsert) {
      const [row] = await executor.insert(quotationIssueDocuments).values(input).returning();
      return row!;
    },

    async findIssueDocument(companyId: string, revisionId: string, documentId?: string) {
      const filters = [eq(quotationIssueDocuments.companyId, companyId), eq(quotationIssueDocuments.quotationRevisionId, revisionId)];
      if (documentId) filters.push(eq(quotationIssueDocuments.id, documentId));
      const [row] = await executor.select().from(quotationIssueDocuments).where(and(...filters)).limit(1);
      return row;
    },

    async createCustomerDecision(input: typeof quotationCustomerDecisions.$inferInsert) {
      const [row] = await executor.insert(quotationCustomerDecisions).values(input).returning();
      return row!;
    },

    async findCustomerDecision(companyId: string, revisionId: string) {
      const [row] = await executor.select().from(quotationCustomerDecisions).where(and(
        eq(quotationCustomerDecisions.companyId, companyId), eq(quotationCustomerDecisions.quotationRevisionId, revisionId),
      )).limit(1);
      return row;
    },

    async setCommercialState(
      companyId: string,
      opportunityId: string,
      state: 'quoted' | 'awarded' | 'lost' | 'on_hold',
      previousCommercialState: typeof opportunities.$inferSelect.commercialState | null = null,
    ) {
      const allowed = state === 'quoted'
        ? ['unawarded'] as const
        : state === 'awarded'
          ? ['unawarded', 'quoted', 'on_hold'] as const
          : ['unawarded', 'quoted', 'on_hold'] as const;
      const [row] = await executor.update(opportunities).set({
        commercialState: state,
        previousCommercialState,
        rowVersion: sql`${opportunities.rowVersion} + 1`,
        updatedAt: new Date(),
      }).where(and(
        eq(opportunities.companyId, companyId), eq(opportunities.id, opportunityId), inArray(opportunities.commercialState, allowed),
      )).returning();
      return row;
    },

    async setLeadStage(
      companyId: string,
      leadId: string,
      stage: 'commercial_negotiation' | 'won' | 'lost' | 'on_hold',
      options: {
        lostReason?: string | null;
        previousStage?: typeof leads.$inferSelect.stage | null;
        updatedByUserId?: string;
      } = {},
    ) {
      const allowed = stage === 'commercial_negotiation'
        ? ['qualified', 'design_authorized'] as const
        : ['qualified', 'design_authorized', 'commercial_negotiation', 'on_hold'] as const;
      const [row] = await executor.update(leads).set({
        stage,
        previousStage: options.previousStage ?? null,
        lostReason: options.lostReason ?? null,
        ...(options.updatedByUserId ? { updatedByUserId: options.updatedByUserId } : {}),
        rowVersion: sql`${leads.rowVersion} + 1`,
        updatedAt: new Date(),
      }).where(and(
        eq(leads.companyId, companyId), eq(leads.id, leadId), inArray(leads.stage, allowed),
      )).returning();
      return row;
    },

    async findDesignJobSnapshot(companyId: string, jobId: string) {
      const [job] = await executor.select({
        id: designJobs.id,
        title: designJobs.title,
        status: designJobs.status,
        designerUserId: designJobs.designerUserId,
        designHeadUserId: designJobs.designHeadUserId,
      }).from(designJobs).where(and(
        eq(designJobs.companyId, companyId), eq(designJobs.id, jobId),
      )).limit(1);
      return job;
    },

    async freezeDesignJobOnQuotationOutcome(
      companyId: string,
      jobId: string,
      outcome: 'mark_lost' | 'put_on_hold',
      currentStatus: string,
      reason: string,
      now: Date,
      updatedByUserId?: string,
    ) {
      if (['cancelled', 'abandoned'].includes(currentStatus)) return;
      if (outcome === 'mark_lost') {
        await executor.update(designJobs).set({
          status: 'cancelled',
          previousStatus: null,
          closedReason: reason,
          closedAt: now,
          ...(updatedByUserId ? { updatedByUserId } : {}),
          rowVersion: sql`${designJobs.rowVersion} + 1`,
          updatedAt: now,
        }).where(and(eq(designJobs.companyId, companyId), eq(designJobs.id, jobId)));
      } else if (currentStatus !== 'paused') {
        await executor.update(designJobs).set({
          status: 'paused',
          previousStatus: currentStatus,
          ...(updatedByUserId ? { updatedByUserId } : {}),
          rowVersion: sql`${designJobs.rowVersion} + 1`,
          updatedAt: now,
        }).where(and(eq(designJobs.companyId, companyId), eq(designJobs.id, jobId)));
      }
      await executor.update(outboxJobs).set({
        status: 'cancelled',
        updatedAt: now,
      }).where(and(
        eq(outboxJobs.companyId, companyId),
        eq(outboxJobs.type, 'engineering.design_deadline'),
        eq(outboxJobs.status, 'pending'),
        sql`${outboxJobs.payload}->>'jobId' = ${jobId}`,
      ));
    },

    async listSalesAndDesignRecipients(companyId: string, leadId: string, opportunityId: string) {
      const [leadRows, oppRows] = await Promise.all([
        executor.select({ userId: leadMembers.userId }).from(leadMembers).where(and(
          eq(leadMembers.companyId, companyId), eq(leadMembers.leadId, leadId),
        )),
        executor.select({ userId: opportunityMembers.userId }).from(opportunityMembers).where(and(
          eq(opportunityMembers.companyId, companyId), eq(opportunityMembers.opportunityId, opportunityId),
        )),
      ]);
      return [...new Set([...leadRows.map((r) => r.userId), ...oppRows.map((r) => r.userId)])];
    },
  };
}
