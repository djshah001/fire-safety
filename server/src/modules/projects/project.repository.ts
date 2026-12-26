import { administratorScope } from '../../core/security/administrator.js';
import { and, asc, count, desc, eq, ilike, or, sql } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import type { DatabaseExecutor } from '../../infrastructure/database/db.js';
import {
  formatCompanyPrefixedCode,
  resolveCompanyDocumentPrefix,
} from '../../infrastructure/documents/documentNumberPrefix.js';
import {
  boqLines,
  boqRevisions,
  companies,
  companyCommercialSettings,
  customers,
  items,
  dailyProgressReports,
  dailyReportMaterialConsumption,
  dailyReportRevisions,
  deliveryChallanLines,
  deliveryChallans,
  designCustomerDecisions,
  designJobs,
  designPackageRevisions,
  documentCounters,
  idempotencyRecords,
  invoices,
  materialIssueRequests,
  opportunities,
  projectCommercialBaselines,
  projectDesignBaselines,
  projectMembers,
  projectPunchItems,
  projects,
  purchaseOrders,
  qualityInspections,
  qualityTestReports,
  quotationCustomerDecisions,
  quotationRevisions,
  siteReturnLines,
  siteReturns,
  sites,
  stockBalances,
  stockLocations,
  users,
  type DlpRemediationSnapshot,
} from '../../infrastructure/database/schema/index.js';
import { inArray, gte, ne } from 'drizzle-orm';

const listFields = {
  id: projects.id, projectNumber: projects.projectNumber, title: projects.title, status: projects.status,
  billingMode: projects.billingMode,
  startDate: projects.startDate, targetCompletionDate: projects.targetCompletionDate, rowVersion: projects.rowVersion,
  commercialState: opportunities.commercialState, customerName: customers.displayName, siteName: sites.name,
  createdAt: projects.createdAt, updatedAt: projects.updatedAt,
};

/** Single source of truth for project membership scope (list, find, search, dashboard, execution/quality). */
export function projectAccessCondition(
  companyId: string,
  userId: string,
  projectIdColumn: AnyPgColumn = projects.id,
  requiredPermission = 'project.read',
) {
  return or(
    administratorScope(companyId, userId),
    sql`(
      exists (
        select 1 from users u
        where u.id = ${userId} and u.company_id = ${companyId} and u.status = 'active'
      )
      and (
        (
          (
            exists (
              select 1 from project_members pm
              where pm.company_id = ${companyId} and pm.project_id = ${projectIdColumn} and pm.user_id = ${userId}
            )
            or exists (
              select 1 from project_review_delegates prd
              where prd.company_id = ${companyId}
                and prd.delegate_user_id = ${userId}
                and prd.is_active = true
                and prd.valid_from <= now()
                and prd.valid_to > now()
                and (prd.project_id is null or prd.project_id = ${projectIdColumn})
            )
          )
          and (
            exists (
              select 1 from user_role_assignments ura
              join roles r on r.id = ura.role_id
              join role_permissions rp on rp.role_id = r.id
              where ura.company_id = ${companyId}
                and ura.user_id = ${userId}
                and r.company_id = ${companyId}
                and r.is_active = true
                and ura.valid_from <= now()
                and (ura.valid_until is null or ura.valid_until > now())
                and rp.permission_code = ${requiredPermission}
            )
            or exists (
              select 1 from scoped_grants sg
              where sg.company_id = ${companyId}
                and sg.user_id = ${userId}
                and sg.permission_code = ${requiredPermission}
                and sg.valid_from <= now()
                and (sg.valid_until is null or sg.valid_until > now())
            )
          )
        )
        or (
          ${requiredPermission} = 'project.read'
          and (
            exists (
              select 1 from user_role_assignments ura
              join roles r on r.id = ura.role_id
              join role_permissions rp on rp.role_id = r.id
              where ura.company_id = ${companyId}
                and ura.user_id = ${userId}
                and r.company_id = ${companyId}
                and r.is_active = true
                and ura.valid_from <= now()
                and (ura.valid_until is null or ura.valid_until > now())
                and rp.permission_code in ('finance.invoice.read', 'finance.invoice.approve', 'finance.receipt.read', 'finance.vendor_bill.read')
            )
            or (
              exists (
                select 1 from user_role_assignments ura
                join roles r on r.id = ura.role_id
                join role_permissions rp on rp.role_id = r.id
                where ura.company_id = ${companyId}
                  and ura.user_id = ${userId}
                  and r.company_id = ${companyId}
                  and r.is_active = true
                  and ura.valid_from <= now()
                  and (ura.valid_until is null or ura.valid_until > now())
                  and rp.permission_code in ('inventory.dispatch.execute', 'inventory.warehouse.manage', 'inventory.receipt.post', 'inventory.reservation.manage')
              )
              and (
                exists (select 1 from material_issue_requests mir where mir.company_id = ${companyId} and mir.project_id = ${projectIdColumn})
                or exists (select 1 from delivery_challans dc where dc.company_id = ${companyId} and dc.project_id = ${projectIdColumn})
                or exists (select 1 from stock_reservations sr where sr.company_id = ${companyId} and sr.project_id = ${projectIdColumn})
                or exists (select 1 from site_returns srtn where srtn.company_id = ${companyId} and srtn.project_id = ${projectIdColumn})
              )
            )
          )
        )
      )
    )`,
  );
}

/**
 * Verifies in live DB that a caller still holds active account status, project membership,
 * and active role permission/grant (or active system_admin role), preventing stale member drift.
 */
export async function assertActiveProjectMemberAccess(
  executor: DatabaseExecutor,
  companyId: string,
  userId: string,
  projectId: string,
  requiredPermission = 'project.read',
) {
  const [row] = await executor
    .select({ id: projects.id, status: projects.status })
    .from(projects)
    .where(
      and(
        eq(projects.companyId, companyId),
        eq(projects.id, projectId),
        projectAccessCondition(companyId, userId, projects.id, requiredPermission),
      ),
    )
    .limit(1);
  return row ?? null;
}

export function createProjectRepository(executor: DatabaseExecutor) {
  return {
    async list(companyId: string, userId: string, input: { search?: string; status?: string; commercialState?: string; limit: number; offset: number; sort: 'projectNumber' | 'title' | 'status' | 'startDate' | 'targetCompletionDate' | 'createdAt'; direction: 'asc' | 'desc' }) {
      const filters = [eq(projects.companyId, companyId), projectAccessCondition(companyId, userId)!];
      if (input.status) filters.push(eq(projects.status, input.status));
      if (input.commercialState) filters.push(eq(opportunities.commercialState, input.commercialState as never));
      if (input.search) {
        const pattern = `%${input.search}%`;
        filters.push(
          or(
            ilike(projects.projectNumber, pattern),
            ilike(projects.title, pattern),
            ilike(customers.displayName, pattern),
            ilike(customers.legalName, pattern),
            ilike(sites.name, pattern),
          )!,
        );
      }
      const where = and(...filters);
      const sortColumn =
        input.sort === 'projectNumber'
          ? projects.projectNumber
          : input.sort === 'title'
            ? projects.title
            : input.sort === 'status'
              ? projects.status
              : input.sort === 'targetCompletionDate'
                ? projects.targetCompletionDate
                : input.sort === 'createdAt'
                  ? projects.createdAt
                  : projects.startDate;
      const order = input.direction === 'asc' ? asc(sortColumn) : desc(sortColumn);
      const tiebreaker = input.direction === 'asc' ? asc(projects.id) : desc(projects.id);
      const base = () => executor.select(listFields).from(projects)
        .leftJoin(projectMembers, and(eq(projectMembers.projectId, projects.id), eq(projectMembers.companyId, companyId), eq(projectMembers.userId, userId)))
        .innerJoin(opportunities, eq(opportunities.id, projects.opportunityId))
        .innerJoin(customers, eq(customers.id, projects.customerId)).innerJoin(sites, eq(sites.id, projects.siteId));
      const [items, totals] = await Promise.all([
        base().where(where).orderBy(order, tiebreaker).limit(input.limit).offset(input.offset),
        executor.select({ value: count() }).from(projects)
          .leftJoin(projectMembers, and(eq(projectMembers.projectId, projects.id), eq(projectMembers.companyId, companyId), eq(projectMembers.userId, userId)))
          .innerJoin(opportunities, eq(opportunities.id, projects.opportunityId))
          .innerJoin(customers, eq(customers.id, projects.customerId)).innerJoin(sites, eq(sites.id, projects.siteId)).where(where),
      ]);
      return { items, total: Number(totals[0]?.value ?? 0) };
    },

    async find(companyId: string, userId: string, projectId: string) {
      const [row] = await executor.select({
        ...listFields,
        opportunityId: projects.opportunityId,
        customerId: projects.customerId,
        siteId: projects.siteId,
        startReason: projects.startReason,
        startedByUserId: projects.startedByUserId,
        manualFulfillmentPlan: projects.manualFulfillmentPlan,
        dlpRemediationSnapshotsJsonb: projects.dlpRemediationSnapshotsJsonb,
        createdAt: projects.createdAt,
      })
        .from(projects).leftJoin(projectMembers, and(eq(projectMembers.projectId, projects.id), eq(projectMembers.userId, userId)))
        .innerJoin(opportunities, eq(opportunities.id, projects.opportunityId)).innerJoin(customers, eq(customers.id, projects.customerId)).innerJoin(sites, eq(sites.id, projects.siteId))
        .where(and(eq(projects.companyId, companyId), eq(projects.id, projectId), projectAccessCondition(companyId, userId))).limit(1);
      return row;
    },

    async lockProjectForUpdate(companyId: string, projectId: string) {
      const [row] = await executor
        .select()
        .from(projects)
        .where(and(eq(projects.companyId, companyId), eq(projects.id, projectId)))
        .for('update')
        .limit(1);
      return row ?? null;
    },

    async updateProjectStatus(
      companyId: string,
      projectId: string,
      expectedVersion: number,
      patch: {
        status: string;
        dlpRemediationSnapshotsJsonb?: DlpRemediationSnapshot[];
      },
    ) {
      const [updated] = await executor
        .update(projects)
        .set({
          status: patch.status,
          ...(patch.dlpRemediationSnapshotsJsonb !== undefined
            ? { dlpRemediationSnapshotsJsonb: patch.dlpRemediationSnapshotsJsonb }
            : {}),
          rowVersion: sql`${projects.rowVersion} + 1`,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(projects.companyId, companyId),
            eq(projects.id, projectId),
            eq(projects.rowVersion, expectedVersion),
          ),
        )
        .returning();
      return updated ?? null;
    },

    async hasExecutionOrCommercialActivity(companyId: string, projectId: string) {
      const [dpr, inv, mir, po, insp, testRep] = await Promise.all([
        executor.select({ value: count() }).from(dailyProgressReports).where(and(eq(dailyProgressReports.companyId, companyId), eq(dailyProgressReports.projectId, projectId))),
        executor.select({ value: count() }).from(invoices).where(and(eq(invoices.companyId, companyId), eq(invoices.projectId, projectId), ne(invoices.status, 'cancelled'))),
        executor.select({ value: count() }).from(materialIssueRequests).where(and(eq(materialIssueRequests.companyId, companyId), eq(materialIssueRequests.projectId, projectId), ne(materialIssueRequests.status, 'cancelled'))),
        executor.select({ value: count() }).from(purchaseOrders).where(and(eq(purchaseOrders.companyId, companyId), eq(purchaseOrders.projectId, projectId), ne(purchaseOrders.status, 'cancelled'))),
        executor.select({ value: count() }).from(qualityInspections).where(and(eq(qualityInspections.companyId, companyId), eq(qualityInspections.projectId, projectId))),
        executor.select({ value: count() }).from(qualityTestReports).where(and(eq(qualityTestReports.companyId, companyId), eq(qualityTestReports.projectId, projectId))),
      ]);
      return (
        Number(dpr[0]?.value ?? 0) > 0 ||
        Number(inv[0]?.value ?? 0) > 0 ||
        Number(mir[0]?.value ?? 0) > 0 ||
        Number(po[0]?.value ?? 0) > 0 ||
        Number(insp[0]?.value ?? 0) > 0 ||
        Number(testRep[0]?.value ?? 0) > 0
      );
    },

    async findOpenDlpBlockers(companyId: string, projectId: string, reopenedAtIso: string | null) {
      const [openPunchRows, unverifiedWarrantyDcs, warrantyMirs] = await Promise.all([
        executor
          .select({ id: projectPunchItems.id, itemNumber: projectPunchItems.itemNumber, status: projectPunchItems.status })
          .from(projectPunchItems)
          .where(
            and(
              eq(projectPunchItems.companyId, companyId),
              eq(projectPunchItems.projectId, projectId),
              eq(projectPunchItems.isDlpItem, true),
              sql`${projectPunchItems.status} not in ('verified_closed', 'cancelled')`,
            ),
          ),
        executor
          .select({ id: deliveryChallans.id, dcNumber: deliveryChallans.dcNumber, status: deliveryChallans.status })
          .from(deliveryChallans)
          .where(
            and(
              eq(deliveryChallans.companyId, companyId),
              eq(deliveryChallans.projectId, projectId),
              eq(deliveryChallans.isWarrantyCost, true),
              sql`${deliveryChallans.status} in ('dispatched', 'discrepancy_pending')`,
            ),
          ),
        executor
          .select({ id: materialIssueRequests.id })
          .from(materialIssueRequests)
          .where(
            and(
              eq(materialIssueRequests.companyId, companyId),
              eq(materialIssueRequests.projectId, projectId),
              eq(materialIssueRequests.isWarrantyCost, true),
            ),
          ),
      ]);

      const reopenedAtDate = reopenedAtIso ? new Date(reopenedAtIso) : null;
      const warrantyDcLines = await executor
        .select({
          dcId: deliveryChallanLines.dcId,
          itemId: deliveryChallanLines.itemId,
          brandOfferingId: deliveryChallanLines.brandOfferingId,
          verifiedReceivedQty: deliveryChallanLines.verifiedReceivedQty,
        })
        .from(deliveryChallanLines)
        .innerJoin(deliveryChallans, eq(deliveryChallans.id, deliveryChallanLines.dcId))
        .where(
          and(
            eq(deliveryChallans.companyId, companyId),
            eq(deliveryChallans.projectId, projectId),
            eq(deliveryChallans.isWarrantyCost, true),
            ...(reopenedAtDate ? [gte(deliveryChallans.createdAt, reopenedAtDate)] : []),
          ),
        );

      const excessWarrantyItems: Array<{ itemId: string; brandOfferingId: string | null; remainingQty: string }> = [];
      if (warrantyDcLines.length > 0) {
        const [siteBalances, consumedRows, returnedRows] = await Promise.all([
          executor
            .select({
              itemId: stockBalances.itemId,
              brandOfferingId: stockBalances.brandOfferingId,
              quantityOnHand: stockBalances.quantityOnHand,
            })
            .from(stockBalances)
            .innerJoin(stockLocations, eq(stockLocations.id, stockBalances.locationId))
            .where(
              and(
                eq(stockBalances.companyId, companyId),
                eq(stockLocations.projectId, projectId),
                eq(stockLocations.locationType, 'site'),
              ),
            ),
          executor
            .select({
              itemId: dailyReportMaterialConsumption.itemId,
              brandOfferingId: dailyReportMaterialConsumption.brandOfferingId,
              quantityConsumed: dailyReportMaterialConsumption.quantityConsumed,
            })
            .from(dailyReportMaterialConsumption)
            .innerJoin(dailyReportRevisions, eq(dailyReportRevisions.id, dailyReportMaterialConsumption.dailyReportRevisionId))
            .innerJoin(dailyProgressReports, eq(dailyProgressReports.id, dailyReportRevisions.dailyReportId))
            .where(
              and(
                eq(dailyReportMaterialConsumption.companyId, companyId),
                eq(dailyReportMaterialConsumption.projectId, projectId),
                eq(dailyReportMaterialConsumption.isReversed, false),
                eq(dailyProgressReports.status, 'approved'),
                ...(reopenedAtDate ? [gte(dailyReportMaterialConsumption.createdAt, reopenedAtDate)] : []),
              ),
            ),
          executor
            .select({
              itemId: siteReturnLines.itemId,
              brandOfferingId: siteReturnLines.brandOfferingId,
              quantity: siteReturnLines.quantity,
            })
            .from(siteReturnLines)
            .innerJoin(siteReturns, eq(siteReturns.id, siteReturnLines.siteReturnId))
            .where(
              and(
                eq(siteReturns.companyId, companyId),
                eq(siteReturns.projectId, projectId),
                inArray(siteReturns.status, ['submitted', 'accepted']),
                ...(reopenedAtDate ? [gte(siteReturns.submittedAt, reopenedAtDate)] : []),
              ),
            ),
        ]);

        const keyOf = (itemId: string, brandOfferingId: string | null) => `${itemId}::${brandOfferingId ?? 'none'}`;
        const receivedMap = new Map<string, number>();
        for (const line of warrantyDcLines) {
          const k = keyOf(line.itemId, line.brandOfferingId);
          receivedMap.set(k, (receivedMap.get(k) ?? 0) + Number(line.verifiedReceivedQty));
        }
        const consumedMap = new Map<string, number>();
        for (const c of consumedRows) {
          const k = keyOf(c.itemId, c.brandOfferingId);
          consumedMap.set(k, (consumedMap.get(k) ?? 0) + Number(c.quantityConsumed));
        }
        const returnedMap = new Map<string, number>();
        for (const r of returnedRows) {
          const k = keyOf(r.itemId, r.brandOfferingId);
          returnedMap.set(k, (returnedMap.get(k) ?? 0) + Number(r.quantity));
        }
        const siteOnHandMap = new Map<string, number>();
        for (const b of siteBalances) {
          const k = keyOf(b.itemId, b.brandOfferingId);
          siteOnHandMap.set(k, (siteOnHandMap.get(k) ?? 0) + Number(b.quantityOnHand));
        }

        for (const [k, received] of receivedMap.entries()) {
          const [itemId, brandPart] = k.split('::');
          const unaccounted = received - (consumedMap.get(k) ?? 0) - (returnedMap.get(k) ?? 0);
          const onHand = siteOnHandMap.get(k) ?? 0;
          const remaining = Math.min(onHand, unaccounted);
          if (remaining > 0.0001) {
            excessWarrantyItems.push({
              itemId: itemId!,
              brandOfferingId: brandPart === 'none' ? null : brandPart!,
              remainingQty: remaining.toFixed(4),
            });
          }
        }
      }

      const closedPunchRows = await executor
        .select({ id: projectPunchItems.id })
        .from(projectPunchItems)
        .where(
          and(
            eq(projectPunchItems.companyId, companyId),
            eq(projectPunchItems.projectId, projectId),
            eq(projectPunchItems.isDlpItem, true),
          ),
        );

      return {
        openPunchItems: openPunchRows,
        unverifiedWarrantyDcs,
        excessWarrantyItems,
        allDlpPunchItemIds: closedPunchRows.map((p) => p.id),
        warrantyMirIds: warrantyMirs.map((m) => m.id),
        warrantyDcIds: [...new Set(warrantyDcLines.map((l) => l.dcId))],
      };
    },

    async getProjectStartBackdateLimitDays(companyId: string) {
      const [row] = await executor
        .select({ projectStartBackdateLimitDays: companyCommercialSettings.projectStartBackdateLimitDays })
        .from(companyCommercialSettings)
        .where(eq(companyCommercialSettings.companyId, companyId))
        .limit(1);
      return row?.projectStartBackdateLimitDays ?? 30;
    },

    async detailParts(companyId: string, projectId: string) {
      const [members, baseline, commercial] = await Promise.all([
        executor.select({ userId: projectMembers.userId, role: projectMembers.role, name: users.name, email: users.email, createdAt: projectMembers.createdAt })
          .from(projectMembers).innerJoin(users, eq(users.id, projectMembers.userId)).where(and(eq(projectMembers.companyId, companyId), eq(projectMembers.projectId, projectId))).orderBy(asc(users.name)),
        executor.select({ id: projectDesignBaselines.id, designJobId: projectDesignBaselines.designJobId, designRevisionId: projectDesignBaselines.designRevisionId, designRevisionNumber: designPackageRevisions.revisionNumber, designTitle: designPackageRevisions.title, boqRevisionId: projectDesignBaselines.boqRevisionId, customerEvidence: projectDesignBaselines.customerEvidenceSnapshot, createdAt: projectDesignBaselines.createdAt })
          .from(projectDesignBaselines).innerJoin(designPackageRevisions, eq(designPackageRevisions.id, projectDesignBaselines.designRevisionId)).where(and(eq(projectDesignBaselines.companyId, companyId), eq(projectDesignBaselines.projectId, projectId))).limit(1),
        executor.select({
          id: projectCommercialBaselines.id,
          quotationRevisionId: projectCommercialBaselines.quotationRevisionId,
          quotationRevisionNumber: quotationRevisions.revisionNumber,
          customerEvidence: projectCommercialBaselines.customerEvidenceSnapshot,
          customerOrderReference: projectCommercialBaselines.customerOrderReference,
          originalContractValue: projectCommercialBaselines.originalContractValue,
          variationCostDelta: projectCommercialBaselines.variationCostDelta,
          revisedContractValue: projectCommercialBaselines.revisedContractValue,
          contractualCompletionDate: projectCommercialBaselines.contractualCompletionDate,
          ldEnabled: projectCommercialBaselines.ldEnabled,
          ldRatePercentPerWeek: projectCommercialBaselines.ldRatePercentPerWeek,
          ldCapPercent: projectCommercialBaselines.ldCapPercent,
          retentionPercent: projectCommercialBaselines.retentionPercent,
          quotationGrandTotal: quotationRevisions.grandTotal,
          acceptedAt: projectCommercialBaselines.acceptedAt,
        })
          .from(projectCommercialBaselines).innerJoin(quotationRevisions, eq(quotationRevisions.id, projectCommercialBaselines.quotationRevisionId)).where(and(eq(projectCommercialBaselines.companyId, companyId), eq(projectCommercialBaselines.projectId, projectId))).limit(1),
      ]);
      return { members, designBaseline: baseline[0] ?? null, commercialBaseline: commercial[0] ?? null };
    },

    async startContext(companyId: string, designJobId: string) {
      const [context] = await executor.select({ designJobId: designJobs.id, opportunityId: opportunities.id, customerId: opportunities.customerId, siteId: opportunities.siteId, siteCustomerId: sites.customerId, siteName: sites.name, siteStatus: sites.status, customerName: customers.displayName, title: designJobs.title, commercialState: opportunities.commercialState, timezone: companies.timezone })
        .from(designJobs).innerJoin(companies, eq(companies.id, designJobs.companyId)).innerJoin(opportunities, eq(opportunities.id, designJobs.opportunityId)).innerJoin(customers, eq(customers.id, opportunities.customerId)).leftJoin(sites, eq(sites.id, opportunities.siteId))
        .where(and(eq(designJobs.companyId, companyId), eq(designJobs.id, designJobId))).limit(1);
      return context;
    },

    listApprovedDesigns(companyId: string, designJobId: string) {
      return executor.select({ id: designPackageRevisions.id, revisionNumber: designPackageRevisions.revisionNumber, title: designPackageRevisions.title, decisionId: designCustomerDecisions.id, evidenceReference: designCustomerDecisions.evidenceReference })
        .from(designPackageRevisions).innerJoin(designCustomerDecisions, and(eq(designCustomerDecisions.revisionId, designPackageRevisions.id), eq(designCustomerDecisions.decision, 'approved')))
        .where(and(eq(designPackageRevisions.companyId, companyId), eq(designPackageRevisions.designJobId, designJobId), eq(designPackageRevisions.status, 'customer_approved'))).orderBy(desc(designPackageRevisions.revisionNumber));
    },

    listApprovedBoqs(companyId: string, designJobId: string) {
      return executor.select({ id: boqRevisions.id, revisionNumber: boqRevisions.revisionNumber, title: boqRevisions.title, designRevisionId: boqRevisions.designRevisionId })
        .from(boqRevisions).where(and(eq(boqRevisions.companyId, companyId), eq(boqRevisions.designJobId, designJobId), eq(boqRevisions.status, 'approved'))).orderBy(desc(boqRevisions.revisionNumber));
    },

    async allocateNumber(companyId: string, now: Date) {
      const periodKey = String(now.getUTCFullYear());
      const companyPrefix = await resolveCompanyDocumentPrefix(executor, companyId);
      const [counter] = await executor.insert(documentCounters).values({ companyId, documentType: 'PROJECT', periodKey, nextValue: 2, updatedAt: now }).onConflictDoUpdate({ target: [documentCounters.companyId, documentCounters.documentType, documentCounters.periodKey], set: { nextValue: sql`${documentCounters.nextValue} + 1`, updatedAt: now } }).returning({ allocated: sql<number>`${documentCounters.nextValue} - 1` });
      return `${formatCompanyPrefixedCode(companyPrefix, 'PRJ')}-${periodKey}-${String(counter!.allocated).padStart(6, '0')}`;
    },

    async create(input: typeof projects.$inferInsert) { const [row] = await executor.insert(projects).values(input).returning(); return row!; },
    createMembers(inputs: Array<typeof projectMembers.$inferInsert>) { return executor.insert(projectMembers).values(inputs).returning(); },
    async addMember(input: typeof projectMembers.$inferInsert) {
      const [row] = await executor.insert(projectMembers).values(input).onConflictDoUpdate({
        target: [projectMembers.projectId, projectMembers.userId],
        set: { role: input.role, assignedByUserId: input.assignedByUserId },
      }).returning();
      return row!;
    },
    async removeMember(companyId: string, projectId: string, userId: string) {
      const [row] = await executor.delete(projectMembers)
        .where(and(eq(projectMembers.companyId, companyId), eq(projectMembers.projectId, projectId), eq(projectMembers.userId, userId)))
        .returning();
      return row ?? null;
    },
    async findMember(companyId: string, projectId: string, userId: string) {
      const [row] = await executor.select().from(projectMembers)
        .where(and(eq(projectMembers.companyId, companyId), eq(projectMembers.projectId, projectId), eq(projectMembers.userId, userId)))
        .limit(1);
      return row ?? null;
    },
    async countProjectManagers(companyId: string, projectId: string) {
      const [result] = await executor.select({ value: count() }).from(projectMembers)
        .where(and(eq(projectMembers.companyId, companyId), eq(projectMembers.projectId, projectId), eq(projectMembers.role, 'project_manager')));
      return Number(result?.value ?? 0);
    },
    async createDesignBaseline(input: typeof projectDesignBaselines.$inferInsert) { const [row] = await executor.insert(projectDesignBaselines).values(input).returning(); return row!; },
    async findByOpportunity(companyId: string, opportunityId: string) { const [row] = await executor.select().from(projects).where(and(eq(projects.companyId, companyId), eq(projects.opportunityId, opportunityId))).limit(1); return row; },
    async findByOpportunityUnscoped(companyId: string, opportunityId: string) { const [row] = await executor.select().from(projects).where(and(eq(projects.companyId, companyId), eq(projects.opportunityId, opportunityId))).limit(1); return row; },
    listMemberIds(companyId: string, projectId: string) { return executor.select({ userId: projectMembers.userId }).from(projectMembers).where(and(eq(projectMembers.companyId, companyId), eq(projectMembers.projectId, projectId))); },

    async reserveIdempotency(input: typeof idempotencyRecords.$inferInsert) { const [row] = await executor.insert(idempotencyRecords).values(input).onConflictDoNothing().returning(); return row; },
    async findIdempotency(companyId: string, _actorUserId: string, key: string) { const [row] = await executor.select().from(idempotencyRecords).where(and(eq(idempotencyRecords.companyId, companyId), eq(idempotencyRecords.action, 'project.start'), eq(idempotencyRecords.idempotencyKey, key))).limit(1); return row; },
    async clearExpiredIdempotency(id: string) { await executor.delete(idempotencyRecords).where(eq(idempotencyRecords.id, id)); },
    async completeIdempotency(id: string, projectId: string) { await executor.update(idempotencyRecords).set({ responseStatus: 201, responseBody: { projectId } }).where(eq(idempotencyRecords.id, id)); },

    async attachCommercialBaseline(input: typeof projectCommercialBaselines.$inferInsert) { const [row] = await executor.insert(projectCommercialBaselines).values(input).onConflictDoNothing().returning(); return row; },
    async acceptedQuotation(companyId: string, opportunityId: string) {
      const [row] = await executor.select({
        revisionId: quotationRevisions.id,
        revisionNumber: quotationRevisions.revisionNumber,
        title: quotationRevisions.title,
        currency: quotationRevisions.currency,
        grandTotal: quotationRevisions.grandTotal,
        cashPercentage: quotationRevisions.cashPercentage,
        nonCashPercentage: quotationRevisions.nonCashPercentage,
        paymentTerms: quotationRevisions.paymentTerms,
        boqRevisionId: quotationRevisions.boqRevisionId,
        designRevisionId: boqRevisions.designRevisionId,
        decisionId: quotationCustomerDecisions.id,
        evidenceReference: quotationCustomerDecisions.evidenceReference,
        customerOrderReference: quotationCustomerDecisions.customerOrderReference,
        recordedAt: quotationCustomerDecisions.recordedAt,
        recordedByUserId: quotationCustomerDecisions.recordedByUserId,
      })
        .from(quotationRevisions).innerJoin(quotationCustomerDecisions, and(eq(quotationCustomerDecisions.quotationRevisionId, quotationRevisions.id), eq(quotationCustomerDecisions.decision, 'accepted')))
        .innerJoin(boqRevisions, eq(boqRevisions.id, quotationRevisions.boqRevisionId)).innerJoin(designJobs, eq(designJobs.id, boqRevisions.designJobId))
        .where(and(eq(quotationRevisions.companyId, companyId), eq(designJobs.opportunityId, opportunityId))).orderBy(desc(quotationCustomerDecisions.recordedAt)).limit(1);
      return row;
    },

    async listUnresolvedDraftCustomItemsForBoq(companyId: string, boqRevisionId: string) {
      return executor
        .select({
          boqLineId: boqLines.id,
          lineNumber: boqLines.lineNumber,
          itemId: items.id,
          itemCode: items.code,
          itemName: items.name,
        })
        .from(boqLines)
        .innerJoin(items, eq(items.id, boqLines.itemId))
        .where(
          and(
            eq(boqLines.companyId, companyId),
            eq(boqLines.boqRevisionId, boqRevisionId),
            eq(items.catalogScope, 'draft_custom'),
          ),
        );
    },
  };
}
