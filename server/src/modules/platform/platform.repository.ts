import { and, desc, eq, ilike, inArray, lt, lte, or, sql } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { db } from '../../infrastructure/database/db.js';
import {
  amcBillingSchedules,
  amcContracts,
  amcServiceTickets,
  amcVisits,
} from '../../infrastructure/database/schema/amc.js';
import {
  customers,
  leads,
  reminderOccurrences,
  sites,
} from '../../infrastructure/database/schema/crm.js';
import {
  boqRevisions,
  designJobs,
  designPackageRevisions,
  quotationRevisions,
  quotations,
} from '../../infrastructure/database/schema/engineering.js';
import {
  dailyProgressReports,
  projectDelays,
  projectExpenses,
  projectMilestones,
  projectVariations,
} from '../../infrastructure/database/schema/execution.js';
import { invoices, vendorBills } from '../../infrastructure/database/schema/finance.js';
import { users } from '../../infrastructure/database/schema/identity.js';
import {
  deliveryChallans,
  materialIssueRequests,
  warehouseItemThresholds,
} from '../../infrastructure/database/schema/inventory.js';
import { vendors } from '../../infrastructure/database/schema/masters.js';
import { companies } from '../../infrastructure/database/schema/organizations.js';
import {
  approvalEscalationLogs,
  companyCommercialSettings,
  notificationDeliveries,
} from '../../infrastructure/database/schema/platform.js';
import {
  purchaseOrderDispatches,
  purchaseOrders,
} from '../../infrastructure/database/schema/procurement.js';
import { projects } from '../../infrastructure/database/schema/projects.js';
import {
  projectHandoverRecords,
  projectPunchItems,
} from '../../infrastructure/database/schema/quality.js';
import { auditEvents } from '../../infrastructure/database/schema/shared.js';
import type { SearchEntityType } from './platform.schemas.js';

export type ScopeContext = {
  companyId: string;
  userId: string;
  isAdmin: boolean;
  permissions: Set<string>;
};

export type GlobalSearchHit = {
  entityType: SearchEntityType;
  id: string;
  title: string;
  subtitle: string;
  badge?: string;
  href: string;
  metadata?: Record<string, string | null>;
};

export type GlobalSearchGroup = {
  entityType: SearchEntityType;
  label: string;
  items: GlobalSearchHit[];
};

export type PendingApprovalItem = {
  id: string;
  entityType:
    | 'design_package'
    | 'boq_design_head_review'
    | 'boq_purchase_review'
    | 'boq_admin_review'
    | 'quotation_revision'
    | 'purchase_order'
    | 'daily_progress_report'
    | 'project_delay'
    | 'project_variation'
    | 'project_expense'
    | 'customer_invoice'
    | 'vendor_bill'
    | 'amc_visit';
  module: 'engineering' | 'procurement' | 'execution' | 'finance' | 'amc';
  documentNumber: string;
  title: string;
  subtitle: string;
  projectOrLeadRef: string | null;
  status: string;
  submittedByUserId: string | null;
  submittedByName: string | null;
  submittedAt: string;
  ageBusinessDays: number;
  escalationState: 'normal' | 'reminder_sent' | 'escalated';
  requiresAdminOverride: boolean;
  amount: string | null;
  currency: string | null;
  href: string;
};

function escapeLike(raw: string): string {
  return raw.replace(/[\\%_]/g, (m) => `\\${m}`);
}

export function countBusinessDaysBetween(start: Date, end: Date): number {
  const startMs = start.getTime();
  const endMs = end.getTime();
  if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) return 0;

  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const startDay = fmt.format(start);
  const endDay = fmt.format(end);
  if (startDay === endDay) {
    // Only count if >= 24h elapsed on same calendar day (cannot happen, endDay would advance)
    return 0;
  }

  let cursor = new Date(startMs + 24 * 60 * 60 * 1000);
  let count = 0;
  // Cap iteration safely at 400 days
  for (let i = 0; i < 400; i++) {
    const dayStr = fmt.format(cursor);
    const weekday = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Kolkata',
      weekday: 'short',
    }).format(cursor);
    if (weekday !== 'Sat' && weekday !== 'Sun') {
      count++;
    }
    if (dayStr >= endDay) break;
    cursor = new Date(cursor.getTime() + 24 * 60 * 60 * 1000);
  }
  return count;
}

export class PlatformRepository {
  private has(ctx: ScopeContext, code: string) {
    return ctx.isAdmin || ctx.permissions.has(code);
  }

  private hasAny(ctx: ScopeContext, ...codes: string[]) {
    return ctx.isAdmin || codes.some((c) => ctx.permissions.has(c));
  }

  async globalSearch(
    ctx: ScopeContext,
    rawQuery: string,
    requestedTypes: SearchEntityType[],
  ): Promise<{ groups: GlobalSearchGroup[]; total: number }> {
    const pattern = `%${escapeLike(rawQuery)}%`;
    const typeSet = new Set(requestedTypes);
    const groups: GlobalSearchGroup[] = [];
    let remainingBudget = 30;

    const pushGroup = (entityType: SearchEntityType, label: string, items: GlobalSearchHit[]) => {
      if (items.length === 0 || remainingBudget <= 0) return;
      const sliced = items.slice(0, Math.min(5, remainingBudget));
      remainingBudget -= sliced.length;
      groups.push({ entityType, label, items: sliced });
    };

    if (typeSet.has('leads') && this.has(ctx, 'crm.lead.read') && remainingBudget > 0) {
      const leadScope = ctx.isAdmin
        ? sql`true`
        : sql`(${leads.ownerUserId} = ${ctx.userId} or exists (select 1 from lead_members lm where lm.lead_id = ${leads.id} and lm.user_id = ${ctx.userId}))`;
      const rows = await db
        .select({
          id: leads.id,
          leadNumber: leads.leadNumber,
          inquiryName: leads.inquiryName,
          contactName: leads.contactName,
          stage: leads.stage,
        })
        .from(leads)
        .where(
          and(
            eq(leads.companyId, ctx.companyId),
            leadScope,
            or(
              ilike(leads.leadNumber, pattern),
              ilike(leads.inquiryName, pattern),
              ilike(leads.contactName, pattern),
              ilike(leads.phone, pattern),
              ilike(leads.email, pattern),
            ),
          ),
        )
        .orderBy(desc(leads.updatedAt))
        .limit(5);
      pushGroup(
        'leads',
        'Leads',
        rows.map((r) => ({
          entityType: 'leads',
          id: r.id,
          title: `${r.leadNumber} — ${r.inquiryName}`,
          subtitle: r.contactName,
          badge: r.stage.replace(/_/g, ' '),
          href: `/crm/leads?search=${encodeURIComponent(r.leadNumber)}`,
        })),
      );
    }

    if (typeSet.has('customers') && this.has(ctx, 'crm.customer.read') && remainingBudget > 0) {
      const custScope = ctx.isAdmin
        ? sql`true`
        : sql`(
            exists (select 1 from customer_members cm where cm.customer_id = ${customers.id} and cm.user_id = ${ctx.userId})
            or exists (select 1 from leads l where l.customer_id = ${customers.id} and l.owner_user_id = ${ctx.userId})
            or exists (select 1 from projects p join project_members pm on pm.project_id = p.id where p.customer_id = ${customers.id} and pm.user_id = ${ctx.userId})
          )`;
      const rows = await db
        .select({
          id: customers.id,
          displayName: customers.displayName,
          legalName: customers.legalName,
          status: customers.status,
          mergedIntoCustomerId: customers.mergedIntoCustomerId,
        })
        .from(customers)
        .where(
          and(
            eq(customers.companyId, ctx.companyId),
            custScope,
            or(
              ilike(customers.displayName, pattern),
              ilike(customers.legalName, pattern),
              ilike(customers.gstin, pattern),
            ),
          ),
        )
        .orderBy(desc(customers.updatedAt))
        .limit(5);
      pushGroup(
        'customers',
        'Customers',
        rows.map((r) => ({
          entityType: 'customers',
          id: r.mergedIntoCustomerId ?? r.id,
          title: r.displayName,
          subtitle: r.legalName ?? (r.mergedIntoCustomerId ? 'Merged customer record' : 'Customer account'),
          badge: r.mergedIntoCustomerId ? 'merged' : r.status,
          href: `/crm/customers/${r.mergedIntoCustomerId ?? r.id}`,
        })),
      );
    }

    if (
      typeSet.has('sites') &&
      this.hasAny(ctx, 'crm.customer.read', 'project.read', 'amc.contract.read') &&
      remainingBudget > 0
    ) {
      const siteScope = ctx.isAdmin
        ? sql`true`
        : sql`(
            exists (select 1 from customer_members cm where cm.customer_id = ${sites.customerId} and cm.user_id = ${ctx.userId})
            or exists (select 1 from projects p join project_members pm on pm.project_id = p.id where p.site_id = ${sites.id} and pm.user_id = ${ctx.userId})
            or exists (select 1 from amc_contracts a where a.site_id = ${sites.id} and (a.assigned_manager_user_id = ${ctx.userId} or a.default_technician_user_id = ${ctx.userId}))
          )`;
      const rows = await db
        .select({
          id: sites.id,
          customerId: sites.customerId,
          name: sites.name,
          city: sites.city,
          customerName: customers.displayName,
        })
        .from(sites)
        .innerJoin(customers, eq(customers.id, sites.customerId))
        .where(
          and(
            eq(sites.companyId, ctx.companyId),
            siteScope,
            or(ilike(sites.name, pattern), ilike(sites.city, pattern), ilike(sites.addressLine1, pattern)),
          ),
        )
        .orderBy(desc(sites.updatedAt))
        .limit(5);
      pushGroup(
        'sites',
        'Sites',
        rows.map((r) => ({
          entityType: 'sites',
          id: r.id,
          title: r.name,
          subtitle: `${r.customerName} · ${r.city}`,
          href: `/crm/customers/${r.customerId}`,
        })),
      );
    }

    if (
      typeSet.has('design_jobs') &&
      this.hasAny(
        ctx,
        'engineering.design.write',
        'engineering.design.review',
        'engineering.estimate.read',
        'engineering.quotation.read',
        'crm.lead.read',
      ) &&
      remainingBudget > 0
    ) {
      const djScope = ctx.isAdmin
        ? sql`true`
        : sql`(
            ${designJobs.designerUserId} = ${ctx.userId}
            or ${designJobs.designHeadUserId} = ${ctx.userId}
            or ${leads.ownerUserId} = ${ctx.userId}
            or exists (select 1 from lead_members lm where lm.lead_id = ${designJobs.leadId} and lm.user_id = ${ctx.userId})
          )`;
      const rows = await db
        .select({
          id: designJobs.id,
          title: designJobs.title,
          status: designJobs.status,
          leadNumber: leads.leadNumber,
          inquiryName: leads.inquiryName,
        })
        .from(designJobs)
        .innerJoin(leads, eq(leads.id, designJobs.leadId))
        .where(
          and(
            eq(designJobs.companyId, ctx.companyId),
            djScope,
            or(ilike(designJobs.title, pattern), ilike(leads.leadNumber, pattern), ilike(leads.inquiryName, pattern)),
          ),
        )
        .orderBy(desc(designJobs.updatedAt))
        .limit(5);
      pushGroup(
        'design_jobs',
        'Design Jobs',
        rows.map((r) => ({
          entityType: 'design_jobs',
          id: r.id,
          title: `${r.leadNumber} — ${r.title}`,
          subtitle: r.inquiryName,
          badge: r.status.replace(/_/g, ' '),
          href: `/engineering/design-jobs/${r.id}`,
        })),
      );
    }

    if (typeSet.has('projects') && this.has(ctx, 'project.read') && remainingBudget > 0) {
      const projScope = ctx.isAdmin
        ? sql`true`
        : sql`(${projects.startedByUserId} = ${ctx.userId} or exists (select 1 from project_members pm where pm.project_id = ${projects.id} and pm.user_id = ${ctx.userId}))`;
      const rows = await db
        .select({
          id: projects.id,
          projectNumber: projects.projectNumber,
          title: projects.title,
          status: projects.status,
          customerName: customers.displayName,
        })
        .from(projects)
        .innerJoin(customers, eq(customers.id, projects.customerId))
        .where(
          and(
            eq(projects.companyId, ctx.companyId),
            projScope,
            or(
              ilike(projects.projectNumber, pattern),
              ilike(projects.title, pattern),
              ilike(customers.displayName, pattern),
            ),
          ),
        )
        .orderBy(desc(projects.updatedAt))
        .limit(5);
      pushGroup(
        'projects',
        'Projects',
        rows.map((r) => ({
          entityType: 'projects',
          id: r.id,
          title: `${r.projectNumber} — ${r.title}`,
          subtitle: r.customerName,
          badge: r.status.replace(/_/g, ' '),
          href: `/projects/${r.id}`,
        })),
      );
    }

    if (typeSet.has('vendors') && this.has(ctx, 'procurement.vendor.read') && remainingBudget > 0) {
      const rows = await db
        .select({
          id: vendors.id,
          code: vendors.code,
          displayName: vendors.displayName,
          city: vendors.city,
          status: vendors.status,
        })
        .from(vendors)
        .where(
          and(
            eq(vendors.companyId, ctx.companyId),
            eq(vendors.isArchived, false),
            or(
              ilike(vendors.code, pattern),
              ilike(vendors.displayName, pattern),
              ilike(vendors.tradeName, pattern),
              ilike(vendors.gstin, pattern),
            ),
          ),
        )
        .orderBy(desc(vendors.updatedAt))
        .limit(5);
      pushGroup(
        'vendors',
        'Vendors',
        rows.map((r) => ({
          entityType: 'vendors',
          id: r.id,
          title: `${r.code} — ${r.displayName}`,
          subtitle: r.city ?? 'Vendor partner',
          badge: r.status,
          href: `/masters/vendors?search=${encodeURIComponent(r.code)}`,
        })),
      );
    }

    if (typeSet.has('purchase_orders') && this.has(ctx, 'procurement.purchase_order.read') && remainingBudget > 0) {
      const canSeePoCompanyWide = this.hasAny(
        ctx,
        'procurement.purchase_order.approve',
        'procurement.purchase_order.issue',
        'procurement.purchase_order.amend',
        'finance.vendor_bill.read',
      );
      const poScope = canSeePoCompanyWide
        ? sql`true`
        : sql`(${purchaseOrders.createdByUserId} = ${ctx.userId} or exists (select 1 from project_members pm where pm.project_id = ${purchaseOrders.projectId} and pm.user_id = ${ctx.userId}))`;
      const canViewCommercial = this.hasAny(
        ctx,
        'procurement.purchase_order.approve',
        'procurement.purchase_order.issue',
        'procurement.purchase_order.create',
        'finance.vendor_bill.read',
        'engineering.estimate.read',
      );
      const rows = await db
        .select({
          id: purchaseOrders.id,
          poNumber: purchaseOrders.poNumber,
          title: purchaseOrders.title,
          status: purchaseOrders.status,
          currency: purchaseOrders.currency,
          grandTotal: purchaseOrders.grandTotal,
          vendorName: vendors.displayName,
        })
        .from(purchaseOrders)
        .innerJoin(vendors, eq(vendors.id, purchaseOrders.vendorId))
        .where(
          and(
            eq(purchaseOrders.companyId, ctx.companyId),
            poScope,
            or(
              ilike(purchaseOrders.poNumber, pattern),
              ilike(purchaseOrders.title, pattern),
              ilike(vendors.displayName, pattern),
            ),
          ),
        )
        .orderBy(desc(purchaseOrders.updatedAt))
        .limit(5);
      pushGroup(
        'purchase_orders',
        'Purchase Orders',
        rows.map((r) => ({
          entityType: 'purchase_orders',
          id: r.id,
          title: `${r.poNumber} — ${r.title}`,
          subtitle: canViewCommercial
            ? `${r.vendorName} · ${r.currency} ${r.grandTotal}`
            : r.vendorName,
          badge: r.status.replace(/_/g, ' '),
          href: `/procurement/purchase-orders/${r.id}`,
          metadata: canViewCommercial ? { grandTotal: r.grandTotal, currency: r.currency } : undefined,
        })),
      );
    }

    if (
      typeSet.has('delivery_challans') &&
      this.hasAny(ctx, 'inventory.stock.read', 'inventory.pod.verify', 'inventory.dispatch.execute', 'project.read') &&
      remainingBudget > 0
    ) {
      const dcScope =
        ctx.isAdmin || this.hasAny(ctx, 'inventory.stock.read', 'inventory.dispatch.execute')
          ? sql`true`
          : sql`exists (select 1 from project_members pm where pm.project_id = ${deliveryChallans.projectId} and pm.user_id = ${ctx.userId})`;
      const rows = await db
        .select({
          id: deliveryChallans.id,
          dcNumber: deliveryChallans.dcNumber,
          projectId: deliveryChallans.projectId,
          status: deliveryChallans.status,
          vehicleNumber: deliveryChallans.vehicleNumber,
          projectNumber: projects.projectNumber,
        })
        .from(deliveryChallans)
        .innerJoin(projects, eq(projects.id, deliveryChallans.projectId))
        .where(
          and(
            eq(deliveryChallans.companyId, ctx.companyId),
            dcScope,
            or(
              ilike(deliveryChallans.dcNumber, pattern),
              ilike(deliveryChallans.vehicleNumber, pattern),
              ilike(projects.projectNumber, pattern),
            ),
          ),
        )
        .orderBy(desc(deliveryChallans.updatedAt))
        .limit(5);
      pushGroup(
        'delivery_challans',
        'Delivery Challans',
        rows.map((r) => ({
          entityType: 'delivery_challans',
          id: r.id,
          title: r.dcNumber,
          subtitle: `Project ${r.projectNumber}${r.vehicleNumber ? ` · Vehicle ${r.vehicleNumber}` : ''}`,
          badge: r.status.replace(/_/g, ' '),
          href: `/projects/${r.projectId}?tab=materials`,
        })),
      );
    }

    if (typeSet.has('invoices') && this.has(ctx, 'finance.invoice.read') && remainingBudget > 0) {
      const rows = await db
        .select({
          id: invoices.id,
          invoiceNumber: invoices.invoiceNumber,
          status: invoices.status,
          currency: invoices.currency,
          grandTotal: invoices.grandTotal,
          customerName: customers.displayName,
        })
        .from(invoices)
        .innerJoin(customers, eq(customers.id, invoices.customerId))
        .where(
          and(
            eq(invoices.companyId, ctx.companyId),
            or(ilike(invoices.invoiceNumber, pattern), ilike(customers.displayName, pattern)),
          ),
        )
        .orderBy(desc(invoices.updatedAt))
        .limit(5);
      pushGroup(
        'invoices',
        'Customer Invoices',
        rows.map((r) => ({
          entityType: 'invoices',
          id: r.id,
          title: r.invoiceNumber,
          subtitle: `${r.customerName} · ${r.currency} ${r.grandTotal}`,
          badge: r.status.replace(/_/g, ' '),
          href: `/finance/invoices?search=${encodeURIComponent(r.invoiceNumber)}`,
          metadata: { grandTotal: r.grandTotal, currency: r.currency },
        })),
      );
    }

    if (typeSet.has('amc_contracts') && this.has(ctx, 'amc.contract.read') && remainingBudget > 0) {
      const amcScope =
        ctx.isAdmin || this.has(ctx, 'amc.contract.manage')
          ? sql`true`
          : sql`(${amcContracts.assignedManagerUserId} = ${ctx.userId} or ${amcContracts.defaultTechnicianUserId} = ${ctx.userId})`;
      const canSeeAmcValue = this.hasAny(ctx, 'finance.invoice.read', 'finance.pnl.read', 'amc.contract.manage');
      const rows = await db
        .select({
          id: amcContracts.id,
          amcNumber: amcContracts.amcNumber,
          status: amcContracts.status,
          contractType: amcContracts.contractType,
          contractValue: amcContracts.contractValue,
          currency: amcContracts.currency,
          customerName: customers.displayName,
          siteName: sites.name,
        })
        .from(amcContracts)
        .innerJoin(customers, eq(customers.id, amcContracts.customerId))
        .innerJoin(sites, eq(sites.id, amcContracts.siteId))
        .where(
          and(
            eq(amcContracts.companyId, ctx.companyId),
            amcScope,
            or(
              ilike(amcContracts.amcNumber, pattern),
              ilike(customers.displayName, pattern),
              ilike(sites.name, pattern),
            ),
          ),
        )
        .orderBy(desc(amcContracts.updatedAt))
        .limit(5);
      pushGroup(
        'amc_contracts',
        'AMC Contracts',
        rows.map((r) => ({
          entityType: 'amc_contracts',
          id: r.id,
          title: `${r.amcNumber} — ${r.customerName}`,
          subtitle: canSeeAmcValue ? `${r.siteName} · ${r.currency} ${r.contractValue}` : r.siteName,
          badge: `${r.contractType === 'comprehensive' ? 'Comp.' : 'Non-Comp.'} · ${r.status}`,
          href: `/amc/contracts/${r.id}`,
        })),
      );
    }

    return {
      groups,
      total: groups.reduce((acc, g) => acc + g.items.length, 0),
    };
  }

  async listPendingApprovals(
    ctx: ScopeContext,
    moduleFilter: 'all' | 'engineering' | 'procurement' | 'execution' | 'finance' | 'amc' = 'all',
    limit = 100,
    now = new Date(),
  ): Promise<{
    items: PendingApprovalItem[];
    countsByModule: Record<'engineering' | 'procurement' | 'execution' | 'finance' | 'amc', number>;
    total: number;
  }> {
    const items: PendingApprovalItem[] = [];
    const escalationRows = await db
      .select({
        entityType: approvalEscalationLogs.entityType,
        entityId: approvalEscalationLogs.entityId,
        reminderSentAt: approvalEscalationLogs.reminderSentAt,
        escalatedAt: approvalEscalationLogs.escalatedAt,
      })
      .from(approvalEscalationLogs)
      .where(eq(approvalEscalationLogs.companyId, ctx.companyId));
    const escalationMap = new Map(
      escalationRows.map((e) => [`${e.entityType}:${e.entityId}`, e]),
    );
    const getEscState = (entityType: string, entityId: string): 'normal' | 'reminder_sent' | 'escalated' => {
      const hit = escalationMap.get(`${entityType}:${entityId}`);
      if (hit?.escalatedAt) return 'escalated';
      if (hit?.reminderSentAt) return 'reminder_sent';
      return 'normal';
    };

    const includeMod = (mod: PendingApprovalItem['module']) =>
      moduleFilter === 'all' || moduleFilter === mod;

    // 1. Engineering: Design Packages, BOQ Purchase Review, BOQ Admin Review, Quotation Revisions
    if (includeMod('engineering')) {
      if (this.has(ctx, 'engineering.design.review')) {
        const rows = await db
          .select({
            id: designPackageRevisions.id,
            designJobId: designPackageRevisions.designJobId,
            revisionNumber: designPackageRevisions.revisionNumber,
            title: designPackageRevisions.title,
            createdByUserId: designPackageRevisions.createdByUserId,
            submittedByUserId: designPackageRevisions.submittedByUserId,
            submittedAt: designPackageRevisions.submittedAt,
            createdAt: designPackageRevisions.createdAt,
            designHeadUserId: designJobs.designHeadUserId,
            leadNumber: leads.leadNumber,
            inquiryName: leads.inquiryName,
            submitterName: users.name,
          })
          .from(designPackageRevisions)
          .innerJoin(designJobs, eq(designJobs.id, designPackageRevisions.designJobId))
          .innerJoin(leads, eq(leads.id, designJobs.leadId))
          .leftJoin(users, eq(users.id, designPackageRevisions.submittedByUserId))
          .where(
            and(
              eq(designPackageRevisions.companyId, ctx.companyId),
              eq(designPackageRevisions.status, 'submitted'),
              ctx.isAdmin ? sql`true` : eq(designJobs.designHeadUserId, ctx.userId),
            ),
          )
          .limit(50);

        for (const r of rows) {
          const isSelf = r.createdByUserId === ctx.userId || r.submittedByUserId === ctx.userId;
          if (isSelf && !ctx.isAdmin) continue;
          const subAt = r.submittedAt ?? r.createdAt;
          items.push({
            id: r.id,
            entityType: 'design_package',
            module: 'engineering',
            documentNumber: `${r.leadNumber} · Rev ${r.revisionNumber}`,
            title: r.title,
            subtitle: r.inquiryName,
            projectOrLeadRef: r.leadNumber,
            status: 'submitted',
            submittedByUserId: r.submittedByUserId ?? r.createdByUserId,
            submittedByName: r.submitterName ?? null,
            submittedAt: subAt.toISOString(),
            ageBusinessDays: countBusinessDaysBetween(subAt, now),
            escalationState: getEscState('design_package', r.id),
            requiresAdminOverride: isSelf && ctx.isAdmin,
            amount: null,
            currency: null,
            href: `/engineering/design-jobs/${r.designJobId}`,
          });
        }
      }

      if (this.has(ctx, 'engineering.design.review')) {
        const boqDhRows = await db
          .select({
            id: boqRevisions.id,
            designJobId: boqRevisions.designJobId,
            revisionNumber: boqRevisions.revisionNumber,
            title: boqRevisions.title,
            createdByUserId: boqRevisions.createdByUserId,
            submittedByUserId: boqRevisions.submittedByUserId,
            submittedAt: boqRevisions.submittedAt,
            createdAt: boqRevisions.createdAt,
            leadNumber: leads.leadNumber,
            inquiryName: leads.inquiryName,
            submitterName: users.name,
          })
          .from(boqRevisions)
          .innerJoin(designJobs, eq(designJobs.id, boqRevisions.designJobId))
          .innerJoin(leads, eq(leads.id, designJobs.leadId))
          .leftJoin(users, eq(users.id, boqRevisions.submittedByUserId))
          .where(
            and(
              eq(boqRevisions.companyId, ctx.companyId),
              eq(boqRevisions.status, 'design_head_review'),
              ctx.isAdmin ? sql`true` : eq(designJobs.designHeadUserId, ctx.userId),
            ),
          )
          .limit(50);

        for (const r of boqDhRows) {
          const isSelf =
            r.createdByUserId === ctx.userId ||
            r.submittedByUserId === ctx.userId;
          if (isSelf && !ctx.isAdmin) continue;
          const subAt = r.submittedAt ?? r.createdAt;
          items.push({
            id: r.id,
            entityType: 'boq_design_head_review',
            module: 'engineering',
            documentNumber: `${r.leadNumber} · BOQ Rev ${r.revisionNumber}`,
            title: r.title,
            subtitle: `${r.inquiryName} · Design Head Review`,
            projectOrLeadRef: r.leadNumber,
            status: 'design_head_review',
            submittedByUserId: r.submittedByUserId ?? r.createdByUserId,
            submittedByName: r.submitterName ?? null,
            submittedAt: subAt.toISOString(),
            ageBusinessDays: countBusinessDaysBetween(subAt, now),
            escalationState: getEscState('boq_design_head_review', r.id),
            requiresAdminOverride: isSelf && ctx.isAdmin,
            amount: null,
            currency: null,
            href: `/engineering/design-jobs/${r.designJobId}/boq`,
          });
        }
      }

      if (this.has(ctx, 'engineering.boq.purchase_review')) {
        const rows = await db
          .select({
            id: boqRevisions.id,
            designJobId: boqRevisions.designJobId,
            revisionNumber: boqRevisions.revisionNumber,
            title: boqRevisions.title,
            createdByUserId: boqRevisions.createdByUserId,
            submittedByUserId: boqRevisions.submittedByUserId,
            costingUserId: boqRevisions.costingUserId,
            purchaseHeadUserId: boqRevisions.purchaseHeadUserId,
            submittedAt: boqRevisions.submittedAt,
            createdAt: boqRevisions.createdAt,
            leadNumber: leads.leadNumber,
            inquiryName: leads.inquiryName,
            submitterName: users.name,
          })
          .from(boqRevisions)
          .innerJoin(designJobs, eq(designJobs.id, boqRevisions.designJobId))
          .innerJoin(leads, eq(leads.id, designJobs.leadId))
          .leftJoin(users, eq(users.id, boqRevisions.submittedByUserId))
          .where(
            and(
              eq(boqRevisions.companyId, ctx.companyId),
              eq(boqRevisions.status, 'purchase_review'),
              ctx.isAdmin ? sql`true` : eq(boqRevisions.purchaseHeadUserId, ctx.userId),
            ),
          )
          .limit(50);

        for (const r of rows) {
          const isSelf =
            r.createdByUserId === ctx.userId ||
            r.submittedByUserId === ctx.userId ||
            r.costingUserId === ctx.userId;
          if (isSelf && !ctx.isAdmin) continue;
          const subAt = r.submittedAt ?? r.createdAt;
          items.push({
            id: r.id,
            entityType: 'boq_purchase_review',
            module: 'engineering',
            documentNumber: `${r.leadNumber} · BOQ Rev ${r.revisionNumber}`,
            title: r.title,
            subtitle: `${r.inquiryName} · Purchase Head Review`,
            projectOrLeadRef: r.leadNumber,
            status: 'purchase_review',
            submittedByUserId: r.submittedByUserId ?? r.createdByUserId,
            submittedByName: r.submitterName ?? null,
            submittedAt: subAt.toISOString(),
            ageBusinessDays: countBusinessDaysBetween(subAt, now),
            escalationState: getEscState('boq_purchase_review', r.id),
            requiresAdminOverride: isSelf && ctx.isAdmin,
            amount: null,
            currency: null,
            href: `/engineering/design-jobs/${r.designJobId}/boq`,
          });
        }
      }

      if (this.has(ctx, 'engineering.boq.final_review')) {
        const rows = await db
          .select({
            id: boqRevisions.id,
            designJobId: boqRevisions.designJobId,
            revisionNumber: boqRevisions.revisionNumber,
            title: boqRevisions.title,
            createdByUserId: boqRevisions.createdByUserId,
            submittedByUserId: boqRevisions.submittedByUserId,
            costingUserId: boqRevisions.costingUserId,
            purchaseHeadUserId: boqRevisions.purchaseHeadUserId,
            submittedAt: boqRevisions.submittedAt,
            createdAt: boqRevisions.createdAt,
            leadNumber: leads.leadNumber,
            inquiryName: leads.inquiryName,
            submitterName: users.name,
          })
          .from(boqRevisions)
          .innerJoin(designJobs, eq(designJobs.id, boqRevisions.designJobId))
          .innerJoin(leads, eq(leads.id, designJobs.leadId))
          .leftJoin(users, eq(users.id, boqRevisions.submittedByUserId))
          .where(
            and(
              eq(boqRevisions.companyId, ctx.companyId),
              eq(boqRevisions.status, 'admin_review'),
              ctx.isAdmin ? sql`true` : eq(boqRevisions.adminApproverUserId, ctx.userId),
            ),
          )
          .limit(50);

        for (const r of rows) {
          const isSelf =
            r.createdByUserId === ctx.userId ||
            r.submittedByUserId === ctx.userId ||
            r.costingUserId === ctx.userId ||
            r.purchaseHeadUserId === ctx.userId;
          if (isSelf && !ctx.isAdmin) continue;
          const subAt = r.submittedAt ?? r.createdAt;
          items.push({
            id: r.id,
            entityType: 'boq_admin_review',
            module: 'engineering',
            documentNumber: `${r.leadNumber} · BOQ Rev ${r.revisionNumber}`,
            title: r.title,
            subtitle: `${r.inquiryName} · Final Admin Approval`,
            projectOrLeadRef: r.leadNumber,
            status: 'admin_review',
            submittedByUserId: r.submittedByUserId ?? r.createdByUserId,
            submittedByName: r.submitterName ?? null,
            submittedAt: subAt.toISOString(),
            ageBusinessDays: countBusinessDaysBetween(subAt, now),
            escalationState: getEscState('boq_admin_review', r.id),
            requiresAdminOverride: isSelf && ctx.isAdmin,
            amount: null,
            currency: null,
            href: `/engineering/design-jobs/${r.designJobId}/boq`,
          });
        }
      }

      if (this.has(ctx, 'engineering.quotation.approve')) {
        const rows = await db
          .select({
            id: quotationRevisions.id,
            designJobId: quotations.designJobId,
            quotationNumber: quotations.quotationNumber,
            revisionNumber: quotationRevisions.revisionNumber,
            title: quotationRevisions.title,
            customerNameSnapshot: quotationRevisions.customerNameSnapshot,
            grandTotal: quotationRevisions.grandTotal,
            currency: quotationRevisions.currency,
            createdByUserId: quotationRevisions.createdByUserId,
            submittedByUserId: quotationRevisions.submittedByUserId,
            submittedAt: quotationRevisions.submittedAt,
            createdAt: quotationRevisions.createdAt,
            submitterName: users.name,
          })
          .from(quotationRevisions)
          .innerJoin(quotations, eq(quotations.id, quotationRevisions.quotationId))
          .leftJoin(users, eq(users.id, quotationRevisions.submittedByUserId))
          .where(
            and(
              eq(quotationRevisions.companyId, ctx.companyId),
              eq(quotationRevisions.status, 'submitted'),
            ),
          )
          .limit(50);

        for (const r of rows) {
          const isSelf = r.createdByUserId === ctx.userId || r.submittedByUserId === ctx.userId;
          if (isSelf && !ctx.isAdmin) continue;
          const subAt = r.submittedAt ?? r.createdAt;
          items.push({
            id: r.id,
            entityType: 'quotation_revision',
            module: 'engineering',
            documentNumber: `${r.quotationNumber} · Rev ${r.revisionNumber}`,
            title: r.title,
            subtitle: r.customerNameSnapshot,
            projectOrLeadRef: r.quotationNumber,
            status: 'submitted',
            submittedByUserId: r.submittedByUserId ?? r.createdByUserId,
            submittedByName: r.submitterName ?? null,
            submittedAt: subAt.toISOString(),
            ageBusinessDays: countBusinessDaysBetween(subAt, now),
            escalationState: getEscState('quotation_revision', r.id),
            requiresAdminOverride: isSelf && ctx.isAdmin,
            amount: r.grandTotal,
            currency: r.currency,
            href: `/engineering/design-jobs/${r.designJobId}/quotations`,
          });
        }
      }
    }

    // 2. Procurement: Purchase Orders (pending_approval)
    if (includeMod('procurement') && this.has(ctx, 'procurement.purchase_order.approve')) {
      const rows = await db
        .select({
          id: purchaseOrders.id,
          poNumber: purchaseOrders.poNumber,
          title: purchaseOrders.title,
          grandTotal: purchaseOrders.grandTotal,
          currency: purchaseOrders.currency,
          createdByUserId: purchaseOrders.createdByUserId,
          updatedAt: purchaseOrders.updatedAt,
          vendorName: vendors.displayName,
          creatorName: users.name,
        })
        .from(purchaseOrders)
        .innerJoin(vendors, eq(vendors.id, purchaseOrders.vendorId))
        .leftJoin(users, eq(users.id, purchaseOrders.createdByUserId))
        .where(
          and(
            eq(purchaseOrders.companyId, ctx.companyId),
            eq(purchaseOrders.status, 'pending_approval'),
          ),
        )
        .limit(50);

      for (const r of rows) {
        const isSelf = r.createdByUserId === ctx.userId;
        if (isSelf && !ctx.isAdmin) continue;
        items.push({
          id: r.id,
          entityType: 'purchase_order',
          module: 'procurement',
          documentNumber: r.poNumber,
          title: r.title,
          subtitle: `Vendor: ${r.vendorName}`,
          projectOrLeadRef: r.poNumber,
          status: 'pending_approval',
          submittedByUserId: r.createdByUserId,
          submittedByName: r.creatorName ?? null,
          submittedAt: r.updatedAt.toISOString(),
          ageBusinessDays: countBusinessDaysBetween(r.updatedAt, now),
          escalationState: getEscState('purchase_order', r.id),
          requiresAdminOverride: isSelf && ctx.isAdmin,
          amount: r.grandTotal,
          currency: r.currency,
          href: `/procurement/purchase-orders/${r.id}`,
        });
      }
    }

    // 3. Execution: DPRs, Delays, Variations, Petty Expenses
    if (includeMod('execution')) {
      const pmScope = (projectIdCol: AnyPgColumn) =>
        ctx.isAdmin
          ? sql`true`
          : sql`exists (select 1 from project_members pm where pm.project_id = ${projectIdCol} and pm.user_id = ${ctx.userId})`;

      if (this.has(ctx, 'project.daily_report.review')) {
        const rows = await db
          .select({
            id: dailyProgressReports.id,
            projectId: dailyProgressReports.projectId,
            reportNumber: dailyProgressReports.reportNumber,
            reportDate: dailyProgressReports.reportDate,
            siteEngineerUserId: dailyProgressReports.siteEngineerUserId,
            submittedAt: dailyProgressReports.submittedAt,
            createdAt: dailyProgressReports.createdAt,
            projectNumber: projects.projectNumber,
            projectTitle: projects.title,
            engineerName: users.name,
          })
          .from(dailyProgressReports)
          .innerJoin(projects, eq(projects.id, dailyProgressReports.projectId))
          .leftJoin(users, eq(users.id, dailyProgressReports.siteEngineerUserId))
          .where(
            and(
              eq(dailyProgressReports.companyId, ctx.companyId),
              eq(dailyProgressReports.status, 'submitted'),
              pmScope(dailyProgressReports.projectId),
            ),
          )
          .limit(50);

        for (const r of rows) {
          const isSelf = r.siteEngineerUserId === ctx.userId;
          if (isSelf && !ctx.isAdmin) continue;
          const subAt = r.submittedAt ?? r.createdAt;
          items.push({
            id: r.id,
            entityType: 'daily_progress_report',
            module: 'execution',
            documentNumber: r.reportNumber,
            title: `DPR (${r.reportDate})`,
            subtitle: `${r.projectNumber} — ${r.projectTitle}`,
            projectOrLeadRef: r.projectNumber,
            status: 'submitted',
            submittedByUserId: r.siteEngineerUserId,
            submittedByName: r.engineerName ?? null,
            submittedAt: subAt.toISOString(),
            ageBusinessDays: countBusinessDaysBetween(subAt, now),
            escalationState: getEscState('daily_progress_report', r.id),
            requiresAdminOverride: isSelf && ctx.isAdmin,
            amount: null,
            currency: null,
            href: `/projects/${r.projectId}?tab=dpr`,
          });
        }
      }

      if (this.has(ctx, 'project.delay.review')) {
        const rows = await db
          .select({
            id: projectDelays.id,
            projectId: projectDelays.projectId,
            delayNumber: projectDelays.delayNumber,
            reasonCategory: projectDelays.reasonCategory,
            delayDays: projectDelays.delayDays,
            status: projectDelays.status,
            reportedByUserId: projectDelays.reportedByUserId,
            createdAt: projectDelays.createdAt,
            projectNumber: projects.projectNumber,
            projectTitle: projects.title,
            reporterName: users.name,
          })
          .from(projectDelays)
          .innerJoin(projects, eq(projects.id, projectDelays.projectId))
          .leftJoin(users, eq(users.id, projectDelays.reportedByUserId))
          .where(
            and(
              eq(projectDelays.companyId, ctx.companyId),
              inArray(projectDelays.status, ['reported', 'under_review']),
              pmScope(projectDelays.projectId),
            ),
          )
          .limit(50);

        for (const r of rows) {
          const isSelf = r.reportedByUserId === ctx.userId;
          if (isSelf && !ctx.isAdmin) continue;
          items.push({
            id: r.id,
            entityType: 'project_delay',
            module: 'execution',
            documentNumber: r.delayNumber,
            title: `Delay (+${r.delayDays}d · ${r.reasonCategory.replace(/_/g, ' ')})`,
            subtitle: `${r.projectNumber} — ${r.projectTitle}`,
            projectOrLeadRef: r.projectNumber,
            status: r.status,
            submittedByUserId: r.reportedByUserId,
            submittedByName: r.reporterName ?? null,
            submittedAt: r.createdAt.toISOString(),
            ageBusinessDays: countBusinessDaysBetween(r.createdAt, now),
            escalationState: getEscState('project_delay', r.id),
            requiresAdminOverride: isSelf && ctx.isAdmin,
            amount: null,
            currency: null,
            href: `/projects/${r.projectId}?tab=delays`,
          });
        }
      }

      if (this.hasAny(ctx, 'project.variation.review', 'project.variation.approve')) {
        const statuses: string[] = [];
        if (this.has(ctx, 'project.variation.review')) statuses.push('under_review');
        if (this.has(ctx, 'project.variation.approve')) {
          statuses.push('approved_internal', 'submitted_to_customer');
        }
        if (statuses.length > 0) {
          const rows = await db
            .select({
              id: projectVariations.id,
              projectId: projectVariations.projectId,
              variationNumber: projectVariations.variationNumber,
              title: projectVariations.title,
              status: projectVariations.status,
              costImpactAmount: projectVariations.costImpactAmount,
              initiatorUserId: projectVariations.initiatorUserId,
              createdAt: projectVariations.createdAt,
              projectNumber: projects.projectNumber,
              projectTitle: projects.title,
              initiatorName: users.name,
            })
            .from(projectVariations)
            .innerJoin(projects, eq(projects.id, projectVariations.projectId))
            .leftJoin(users, eq(users.id, projectVariations.initiatorUserId))
            .where(
              and(
                eq(projectVariations.companyId, ctx.companyId),
                inArray(projectVariations.status, statuses),
                pmScope(projectVariations.projectId),
              ),
            )
            .limit(50);

          for (const r of rows) {
            const isSelf = r.initiatorUserId === ctx.userId;
            if (isSelf && !ctx.isAdmin) continue;
            items.push({
              id: r.id,
              entityType: 'project_variation',
              module: 'execution',
              documentNumber: r.variationNumber,
              title: r.title,
              subtitle: `${r.projectNumber} — ${r.projectTitle}`,
              projectOrLeadRef: r.projectNumber,
              status: r.status,
              submittedByUserId: r.initiatorUserId,
              submittedByName: r.initiatorName ?? null,
              submittedAt: r.createdAt.toISOString(),
              ageBusinessDays: countBusinessDaysBetween(r.createdAt, now),
              escalationState: getEscState('project_variation', r.id),
              requiresAdminOverride: isSelf && ctx.isAdmin,
              amount: r.costImpactAmount,
              currency: 'INR',
              href: `/projects/${r.projectId}?tab=variations`,
            });
          }
        }
      }

      if (this.has(ctx, 'project.expense.review')) {
        const rows = await db
          .select({
            id: projectExpenses.id,
            projectId: projectExpenses.projectId,
            expenseNumber: projectExpenses.expenseNumber,
            category: projectExpenses.category,
            amount: projectExpenses.amount,
            submittedByUserId: projectExpenses.submittedByUserId,
            createdAt: projectExpenses.createdAt,
            projectNumber: projects.projectNumber,
            projectTitle: projects.title,
            submitterName: users.name,
          })
          .from(projectExpenses)
          .innerJoin(projects, eq(projects.id, projectExpenses.projectId))
          .leftJoin(users, eq(users.id, projectExpenses.submittedByUserId))
          .where(
            and(
              eq(projectExpenses.companyId, ctx.companyId),
              eq(projectExpenses.status, 'submitted'),
              pmScope(projectExpenses.projectId),
            ),
          )
          .limit(50);

        for (const r of rows) {
          const isSelf = r.submittedByUserId === ctx.userId;
          if (isSelf && !ctx.isAdmin) continue;
          items.push({
            id: r.id,
            entityType: 'project_expense',
            module: 'execution',
            documentNumber: r.expenseNumber,
            title: `Petty Expense (${r.category.replace(/_/g, ' ')})`,
            subtitle: `${r.projectNumber} — ${r.projectTitle}`,
            projectOrLeadRef: r.projectNumber,
            status: 'submitted',
            submittedByUserId: r.submittedByUserId,
            submittedByName: r.submitterName ?? null,
            submittedAt: r.createdAt.toISOString(),
            ageBusinessDays: countBusinessDaysBetween(r.createdAt, now),
            escalationState: getEscState('project_expense', r.id),
            requiresAdminOverride: isSelf && ctx.isAdmin,
            amount: r.amount,
            currency: 'INR',
            href: `/projects/${r.projectId}?tab=expenses`,
          });
        }
      }
    }

    // 4. Finance: Customer Invoices & Vendor Bills (pending_approval)
    if (includeMod('finance')) {
      if (this.has(ctx, 'finance.invoice.approve')) {
        const rows = await db
          .select({
            id: invoices.id,
            invoiceNumber: invoices.invoiceNumber,
            grandTotal: invoices.grandTotal,
            currency: invoices.currency,
            createdByUserId: invoices.createdByUserId,
            updatedAt: invoices.updatedAt,
            customerName: customers.displayName,
            creatorName: users.name,
          })
          .from(invoices)
          .innerJoin(customers, eq(customers.id, invoices.customerId))
          .leftJoin(users, eq(users.id, invoices.createdByUserId))
          .where(
            and(
              eq(invoices.companyId, ctx.companyId),
              eq(invoices.status, 'pending_approval'),
            ),
          )
          .limit(50);

        for (const r of rows) {
          const isSelf = r.createdByUserId === ctx.userId;
          if (isSelf && !ctx.isAdmin) continue;
          items.push({
            id: r.id,
            entityType: 'customer_invoice',
            module: 'finance',
            documentNumber: r.invoiceNumber,
            title: `Customer Invoice · ${r.customerName}`,
            subtitle: `Awaiting issue approval`,
            projectOrLeadRef: r.invoiceNumber,
            status: 'pending_approval',
            submittedByUserId: r.createdByUserId,
            submittedByName: r.creatorName ?? null,
            submittedAt: r.updatedAt.toISOString(),
            ageBusinessDays: countBusinessDaysBetween(r.updatedAt, now),
            escalationState: getEscState('customer_invoice', r.id),
            requiresAdminOverride: isSelf && ctx.isAdmin,
            amount: r.grandTotal,
            currency: r.currency,
            href: `/finance/invoices?search=${encodeURIComponent(r.invoiceNumber)}`,
          });
        }
      }

      if (this.has(ctx, 'finance.vendor_bill.approve')) {
        const rows = await db
          .select({
            id: vendorBills.id,
            billEntryNumber: vendorBills.billEntryNumber,
            vendorInvoiceNumber: vendorBills.vendorInvoiceNumber,
            grandTotal: vendorBills.grandTotal,
            matchStatus: vendorBills.matchStatus,
            createdByUserId: vendorBills.createdByUserId,
            updatedAt: vendorBills.updatedAt,
            vendorName: vendors.displayName,
            creatorName: users.name,
          })
          .from(vendorBills)
          .innerJoin(vendors, eq(vendors.id, vendorBills.vendorId))
          .leftJoin(users, eq(users.id, vendorBills.createdByUserId))
          .where(
            and(
              eq(vendorBills.companyId, ctx.companyId),
              eq(vendorBills.status, 'pending_approval'),
            ),
          )
          .limit(50);

        for (const r of rows) {
          const isSelf = r.createdByUserId === ctx.userId;
          if (isSelf && !ctx.isAdmin) continue;
          items.push({
            id: r.id,
            entityType: 'vendor_bill',
            module: 'finance',
            documentNumber: r.billEntryNumber,
            title: `Vendor Bill · ${r.vendorName}`,
            subtitle: `Inv ${r.vendorInvoiceNumber} · ${r.matchStatus === 'variance_flagged' ? 'Variance flagged' : '3-way matched'}`,
            projectOrLeadRef: r.billEntryNumber,
            status: 'pending_approval',
            submittedByUserId: r.createdByUserId,
            submittedByName: r.creatorName ?? null,
            submittedAt: r.updatedAt.toISOString(),
            ageBusinessDays: countBusinessDaysBetween(r.updatedAt, now),
            escalationState: getEscState('vendor_bill', r.id),
            requiresAdminOverride: isSelf && ctx.isAdmin,
            amount: r.grandTotal,
            currency: 'INR',
            href: `/finance/vendor-bills?search=${encodeURIComponent(r.billEntryNumber)}`,
          });
        }
      }
    }

    // 5. AMC: Completed PM Visits awaiting independent verification
    if (includeMod('amc') && this.has(ctx, 'amc.visit.verify')) {
      const rows = await db
        .select({
          id: amcVisits.id,
          amcContractId: amcVisits.amcContractId,
          visitNumber: amcVisits.visitNumber,
          scheduledDate: amcVisits.scheduledDate,
          completedByUserId: amcVisits.completedByUserId,
          assignedTechnicianUserId: amcVisits.assignedTechnicianUserId,
          completedAt: amcVisits.completedAt,
          updatedAt: amcVisits.updatedAt,
          amcNumber: amcContracts.amcNumber,
          customerName: customers.displayName,
          techName: users.name,
        })
        .from(amcVisits)
        .innerJoin(amcContracts, eq(amcContracts.id, amcVisits.amcContractId))
        .innerJoin(customers, eq(customers.id, amcContracts.customerId))
        .leftJoin(users, eq(users.id, amcVisits.completedByUserId))
        .where(
          and(
            eq(amcVisits.companyId, ctx.companyId),
            eq(amcVisits.status, 'completed'),
          ),
        )
        .limit(50);

      for (const r of rows) {
        const isSelf =
          r.completedByUserId === ctx.userId || r.assignedTechnicianUserId === ctx.userId;
        if (isSelf && !ctx.isAdmin) continue;
        const subAt = r.completedAt ?? r.updatedAt;
        items.push({
          id: r.id,
          entityType: 'amc_visit',
          module: 'amc',
          documentNumber: r.visitNumber,
          title: `PM Visit · ${r.customerName}`,
          subtitle: `${r.amcNumber} · Scheduled ${r.scheduledDate}`,
          projectOrLeadRef: r.amcNumber,
          status: 'completed',
          submittedByUserId: r.completedByUserId ?? r.assignedTechnicianUserId,
          submittedByName: r.techName ?? null,
          submittedAt: subAt.toISOString(),
          ageBusinessDays: countBusinessDaysBetween(subAt, now),
          escalationState: getEscState('amc_visit', r.id),
          requiresAdminOverride: isSelf && ctx.isAdmin,
          amount: null,
          currency: null,
          href: `/amc/contracts/${r.amcContractId}`,
        });
      }
    }

    items.sort((a, b) => new Date(a.submittedAt).getTime() - new Date(b.submittedAt).getTime());

    const countsByModule: Record<'engineering' | 'procurement' | 'execution' | 'finance' | 'amc', number> = {
      engineering: 0,
      procurement: 0,
      execution: 0,
      finance: 0,
      amc: 0,
    };
    for (const item of items) {
      countsByModule[item.module]++;
    }

    return {
      items: items.slice(0, limit),
      countsByModule,
      total: items.length,
    };
  }

  async getDashboardSummary(ctx: ScopeContext) {
    const todayStr = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
    const in14Days = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(Date.now() + 14 * 24 * 60 * 60 * 1000));
    const in60Days = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(Date.now() + 60 * 24 * 60 * 60 * 1000));

    const approvals = await this.listPendingApprovals(ctx, 'all', 200);

    // Core CRM & Engineering counts
    let openLeadsCount = 0;
    let pendingRemindersCount = 0;
    if (this.has(ctx, 'crm.lead.read')) {
      const leadScope = ctx.isAdmin
        ? sql`true`
        : sql`(${leads.ownerUserId} = ${ctx.userId} or exists (select 1 from lead_members lm where lm.lead_id = ${leads.id} and lm.user_id = ${ctx.userId}))`;
      const [leadCountRow] = await db
        .select({ value: sql<number>`count(*)::int` })
        .from(leads)
        .where(
          and(
            eq(leads.companyId, ctx.companyId),
            leadScope,
            sql`${leads.stage} not in ('won', 'lost')`,
          ),
        );
      openLeadsCount = Number(leadCountRow?.value ?? 0);

      const [remCountRow] = await db
        .select({ value: sql<number>`count(*)::int` })
        .from(reminderOccurrences)
        .where(
          and(
            eq(reminderOccurrences.companyId, ctx.companyId),
            eq(reminderOccurrences.status, 'pending'),
            ctx.isAdmin ? sql`true` : eq(reminderOccurrences.assigneeUserId, ctx.userId),
          ),
        );
      pendingRemindersCount = Number(remCountRow?.value ?? 0);
    }

    let activeDesignJobsCount = 0;
    if (
      this.hasAny(
        ctx,
        'engineering.design.write',
        'engineering.design.review',
        'engineering.estimate.read',
      )
    ) {
      const djScope = ctx.isAdmin
        ? sql`true`
        : sql`(${designJobs.designerUserId} = ${ctx.userId} or ${designJobs.designHeadUserId} = ${ctx.userId})`;
      const [djCountRow] = await db
        .select({ value: sql<number>`count(*)::int` })
        .from(designJobs)
        .where(
          and(
            eq(designJobs.companyId, ctx.companyId),
            djScope,
            sql`${designJobs.status} not in ('customer_approved', 'cancelled', 'abandoned')`,
          ),
        );
      activeDesignJobsCount = Number(djCountRow?.value ?? 0);
    }

    let activeProjectsCount = 0;
    if (this.has(ctx, 'project.read')) {
      const pScope = ctx.isAdmin
        ? sql`true`
        : sql`(${projects.startedByUserId} = ${ctx.userId} or exists (select 1 from project_members pm where pm.project_id = ${projects.id} and pm.user_id = ${ctx.userId}))`;
      const [projRow] = await db
        .select({ value: sql<number>`count(*)::int` })
        .from(projects)
        .where(and(eq(projects.companyId, ctx.companyId), eq(projects.status, 'started'), pScope));
      activeProjectsCount = Number(projRow?.value ?? 0);
    }

    // Store & Logistics (P6)
    const storeAccess = this.hasAny(
      ctx,
      'inventory.stock.read',
      'inventory.dispatch.execute',
      'inventory.pod.verify',
      'inventory.discrepancy.resolve',
      'project.read',
    );
    let store: {
      lowStockItemsCount: number;
      openMirCount: number;
      pendingPodChallansCount: number;
      discrepancyChallansCount: number;
    } | null = null;

    if (storeAccess) {
      const canSeeAllStore =
        ctx.isAdmin || this.hasAny(ctx, 'inventory.stock.read', 'inventory.dispatch.execute');
      const projectMembershipFilter = canSeeAllStore
        ? sql`true`
        : sql`exists (select 1 from project_members pm where pm.project_id = ${projects.id} and pm.user_id = ${ctx.userId})`;

      const [lowStockRow, openMirRow, podRow, discrepancyRow] = await Promise.all([
        canSeeAllStore
          ? db
              .select({ value: sql<number>`count(*)::int` })
              .from(warehouseItemThresholds)
              .where(
                and(
                  eq(warehouseItemThresholds.companyId, ctx.companyId),
                  eq(warehouseItemThresholds.lowStockAlertActive, true),
                ),
              )
              .then((r) => Number(r[0]?.value ?? 0))
          : Promise.resolve(0),
        db
          .select({ value: sql<number>`count(*)::int` })
          .from(materialIssueRequests)
          .innerJoin(projects, eq(projects.id, materialIssueRequests.projectId))
          .where(
            and(
              eq(materialIssueRequests.companyId, ctx.companyId),
              inArray(materialIssueRequests.status, ['open', 'partially_dispatched']),
              projectMembershipFilter,
            ),
          )
          .then((r) => Number(r[0]?.value ?? 0)),
        db
          .select({ value: sql<number>`count(*)::int` })
          .from(deliveryChallans)
          .innerJoin(projects, eq(projects.id, deliveryChallans.projectId))
          .where(
            and(
              eq(deliveryChallans.companyId, ctx.companyId),
              eq(deliveryChallans.status, 'dispatched'),
              projectMembershipFilter,
            ),
          )
          .then((r) => Number(r[0]?.value ?? 0)),
        db
          .select({ value: sql<number>`count(*)::int` })
          .from(deliveryChallans)
          .innerJoin(projects, eq(projects.id, deliveryChallans.projectId))
          .where(
            and(
              eq(deliveryChallans.companyId, ctx.companyId),
              eq(deliveryChallans.status, 'discrepancy_pending'),
              projectMembershipFilter,
            ),
          )
          .then((r) => Number(r[0]?.value ?? 0)),
      ]);

      store = {
        lowStockItemsCount: lowStockRow,
        openMirCount: openMirRow,
        pendingPodChallansCount: podRow,
        discrepancyChallansCount: discrepancyRow,
      };
    }

    // Execution & Quality (P7-P8)
    const executionAccess = this.hasAny(
      ctx,
      'project.read',
      'project.execution.read',
      'project.quality.read',
      'project.handover.manage',
    );
    let executionQuality: {
      pendingDprCount: number;
      pendingDelayVariationCount: number;
      openCriticalMajorSnagsCount: number;
      projectsReadyForHandoverCount: number;
      expiringNocCount: number;
    } | null = null;

    if (executionAccess) {
      const pFilter = (projCol: AnyPgColumn) =>
        ctx.isAdmin
          ? sql`true`
          : sql`exists (select 1 from project_members pm where pm.project_id = ${projCol} and pm.user_id = ${ctx.userId})`;

      const [dprCnt, delayCnt, varCnt, snagCnt, handoverCnt, nocCnt] = await Promise.all([
        db
          .select({ value: sql<number>`count(*)::int` })
          .from(dailyProgressReports)
          .where(
            and(
              eq(dailyProgressReports.companyId, ctx.companyId),
              eq(dailyProgressReports.status, 'submitted'),
              pFilter(dailyProgressReports.projectId),
            ),
          )
          .then((r) => Number(r[0]?.value ?? 0)),
        db
          .select({ value: sql<number>`count(*)::int` })
          .from(projectDelays)
          .where(
            and(
              eq(projectDelays.companyId, ctx.companyId),
              inArray(projectDelays.status, ['reported', 'under_review']),
              pFilter(projectDelays.projectId),
            ),
          )
          .then((r) => Number(r[0]?.value ?? 0)),
        db
          .select({ value: sql<number>`count(*)::int` })
          .from(projectVariations)
          .where(
            and(
              eq(projectVariations.companyId, ctx.companyId),
              inArray(projectVariations.status, [
                'under_review',
                'approved_internal',
                'submitted_to_customer',
              ]),
              pFilter(projectVariations.projectId),
            ),
          )
          .then((r) => Number(r[0]?.value ?? 0)),
        db
          .select({ value: sql<number>`count(*)::int` })
          .from(projectPunchItems)
          .where(
            and(
              eq(projectPunchItems.companyId, ctx.companyId),
              inArray(projectPunchItems.status, ['open', 'assigned', 'rectified']),
              inArray(projectPunchItems.severity, ['critical', 'major']),
              pFilter(projectPunchItems.projectId),
            ),
          )
          .then((r) => Number(r[0]?.value ?? 0)),
        db
          .select({ value: sql<number>`count(*)::int` })
          .from(projectHandoverRecords)
          .where(
            and(
              eq(projectHandoverRecords.companyId, ctx.companyId),
              inArray(projectHandoverRecords.status, [
                'ready_for_inspection',
                'documents_submitted',
              ]),
              pFilter(projectHandoverRecords.projectId),
            ),
          )
          .then((r) => Number(r[0]?.value ?? 0)),
        db
          .select({ value: sql<number>`count(*)::int` })
          .from(projectHandoverRecords)
          .where(
            and(
              eq(projectHandoverRecords.companyId, ctx.companyId),
              eq(projectHandoverRecords.nocStatus, 'accepted'),
              sql`${projectHandoverRecords.nocExpiryDate} is not null and ${projectHandoverRecords.nocExpiryDate} <= ${in60Days}`,
              pFilter(projectHandoverRecords.projectId),
            ),
          )
          .then((r) => Number(r[0]?.value ?? 0)),
      ]);

      executionQuality = {
        pendingDprCount: dprCnt,
        pendingDelayVariationCount: delayCnt + varCnt,
        openCriticalMajorSnagsCount: snagCnt,
        projectsReadyForHandoverCount: handoverCnt,
        expiringNocCount: nocCnt,
      };
    }

    // Finance (P9) - strictly redacted for non-finance users
    const financeAccess = this.hasAny(
      ctx,
      'finance.invoice.read',
      'finance.receipt.read',
      'finance.vendor_bill.read',
      'finance.pnl.read',
    );
    let finance: {
      billableMilestonesCount: number;
      overdueInvoicesCount: number;
      overdueInvoicesAmount: string;
      overdueVendorBillsCount: number;
      overdueVendorBillsAmount: string;
    } | null = null;

    if (financeAccess) {
      const [projMilestonesReady, amcMilestonesReady, invOverdue, billOverdue] = await Promise.all([
        db
          .select({ value: sql<number>`count(*)::int` })
          .from(projectMilestones)
          .where(
            and(
              eq(projectMilestones.companyId, ctx.companyId),
              eq(projectMilestones.billingStatus, 'ready_for_invoicing'),
            ),
          )
          .then((r) => Number(r[0]?.value ?? 0)),
        db
          .select({ value: sql<number>`count(*)::int` })
          .from(amcBillingSchedules)
          .where(
            and(
              eq(amcBillingSchedules.companyId, ctx.companyId),
              eq(amcBillingSchedules.billingStatus, 'ready_for_invoicing'),
            ),
          )
          .then((r) => Number(r[0]?.value ?? 0)),
        this.has(ctx, 'finance.invoice.read')
          ? db
              .select({
                cnt: sql<number>`count(*)::int`,
                total: sql<string>`coalesce(sum(${invoices.balanceDue}), 0)::numeric(18,2)::text`,
              })
              .from(invoices)
              .where(
                and(
                  eq(invoices.companyId, ctx.companyId),
                  inArray(invoices.status, ['issued', 'partially_paid']),
                  lt(invoices.dueDate, todayStr),
                  sql`${invoices.balanceDue} > 0`,
                ),
              )
              .then((r) => ({ cnt: Number(r[0]?.cnt ?? 0), total: r[0]?.total ?? '0.00' }))
          : Promise.resolve({ cnt: 0, total: '0.00' }),
        this.has(ctx, 'finance.vendor_bill.read')
          ? db
              .select({
                cnt: sql<number>`count(*)::int`,
                total: sql<string>`coalesce(sum(${vendorBills.balanceDue}), 0)::numeric(18,2)::text`,
              })
              .from(vendorBills)
              .where(
                and(
                  eq(vendorBills.companyId, ctx.companyId),
                  inArray(vendorBills.status, ['approved', 'partially_paid']),
                  lt(vendorBills.dueDate, todayStr),
                  sql`${vendorBills.balanceDue} > 0`,
                ),
              )
              .then((r) => ({ cnt: Number(r[0]?.cnt ?? 0), total: r[0]?.total ?? '0.00' }))
          : Promise.resolve({ cnt: 0, total: '0.00' }),
      ]);

      finance = {
        billableMilestonesCount: projMilestonesReady + amcMilestonesReady,
        overdueInvoicesCount: invOverdue.cnt,
        overdueInvoicesAmount: invOverdue.total,
        overdueVendorBillsCount: billOverdue.cnt,
        overdueVendorBillsAmount: billOverdue.total,
      };
    }

    // AMC (P10)
    const amcAccess = this.hasAny(
      ctx,
      'amc.contract.read',
      'amc.visit.read',
      'amc.ticket.read',
    );
    let amc: {
      upcomingAmcVisitsCount: number;
      openBreakdownTicketsCount: number;
      expiringAmcContractsCount: number;
    } | null = null;

    if (amcAccess) {
      const canAllAmc = ctx.isAdmin || this.has(ctx, 'amc.contract.manage');
      const [visitsCnt, ticketsCnt, expiringCnt] = await Promise.all([
        db
          .select({ value: sql<number>`count(*)::int` })
          .from(amcVisits)
          .where(
            and(
              eq(amcVisits.companyId, ctx.companyId),
              eq(amcVisits.status, 'scheduled'),
              lte(amcVisits.scheduledDate, in14Days),
              canAllAmc ? sql`true` : eq(amcVisits.assignedTechnicianUserId, ctx.userId),
            ),
          )
          .then((r) => Number(r[0]?.value ?? 0)),
        db
          .select({ value: sql<number>`count(*)::int` })
          .from(amcServiceTickets)
          .where(
            and(
              eq(amcServiceTickets.companyId, ctx.companyId),
              inArray(amcServiceTickets.status, ['open', 'assigned', 'in_progress']),
              canAllAmc ? sql`true` : eq(amcServiceTickets.assignedTechnicianUserId, ctx.userId),
            ),
          )
          .then((r) => Number(r[0]?.value ?? 0)),
        db
          .select({ value: sql<number>`count(*)::int` })
          .from(amcContracts)
          .where(
            and(
              eq(amcContracts.companyId, ctx.companyId),
              eq(amcContracts.status, 'active'),
              lte(amcContracts.endDate, in60Days),
              canAllAmc
                ? sql`true`
                : or(
                    eq(amcContracts.assignedManagerUserId, ctx.userId),
                    eq(amcContracts.defaultTechnicianUserId, ctx.userId),
                  ),
            ),
          )
          .then((r) => Number(r[0]?.value ?? 0)),
      ]);

      amc = {
        upcomingAmcVisitsCount: visitsCnt,
        openBreakdownTicketsCount: ticketsCnt,
        expiringAmcContractsCount: expiringCnt,
      };
    }

    return {
      core: {
        openLeadsCount,
        pendingRemindersCount,
        activeDesignJobsCount,
        activeProjectsCount,
        pendingApprovalsCount: approvals.total,
        escalatedApprovalsCount: approvals.items.filter((i) => i.escalationState === 'escalated')
          .length,
      },
      approvalsCountsByModule: approvals.countsByModule,
      store,
      executionQuality,
      finance,
      amc,
    };
  }

  async recordMessagingWebhook(
    provider: string,
    payload: {
      providerMessageId?: string;
      messageId?: string;
      requestId?: string;
      request_id?: string;
      status?: string;
      event?: string;
      reason?: string;
      error?: string;
      errorMessage?: string;
      deliveredAt?: string;
    },
    rawPayload: Record<string, unknown>,
  ) {
    const providerMsgId =
      payload.providerMessageId ?? payload.messageId ?? payload.requestId ?? payload.request_id;
    const rawEvent = (payload.status ?? payload.event ?? '').toLowerCase();
    const mappedStatus =
      rawEvent.includes('deliver') || rawEvent === 'read' || rawEvent === 'seen'
        ? 'delivered'
        : rawEvent.includes('fail') || rawEvent.includes('bounce') || rawEvent.includes('undeliver')
          ? 'failed'
          : rawEvent.includes('sent') || rawEvent.includes('submit')
            ? 'sent'
            : null;

    if (!providerMsgId || !mappedStatus) {
      return { matched: false, updatedDeliveries: 0, updatedDispatches: 0 };
    }

    const deliveredTimestamp =
      mappedStatus === 'delivered'
        ? payload.deliveredAt
          ? new Date(payload.deliveredAt)
          : new Date()
        : null;
    const errorMsg =
      mappedStatus === 'failed'
        ? (payload.errorMessage ?? payload.error ?? payload.reason ?? `${provider} delivery failed`).slice(
            0,
            1_000,
          )
        : null;

    const updatedDeliveries = await db
      .update(notificationDeliveries)
      .set({
        status: mappedStatus,
        deliveredAt: deliveredTimestamp ?? undefined,
        errorMessage: errorMsg ?? undefined,
        providerWebhookPayloadJson: rawPayload,
        updatedAt: new Date(),
      })
      .where(eq(notificationDeliveries.providerMessageId, providerMsgId))
      .returning({ id: notificationDeliveries.id });

    const dispatchStatus: 'sent' | 'delivered' | 'failed' =
      mappedStatus === 'delivered' ? 'delivered' : mappedStatus === 'failed' ? 'failed' : 'sent';

    const updatedDispatches = await db
      .update(purchaseOrderDispatches)
      .set({
        status: dispatchStatus,
        deliveredAt: deliveredTimestamp ?? undefined,
        errorMessage: errorMsg ?? undefined,
        providerWebhookPayloadJson: rawPayload,
      })
      .where(eq(purchaseOrderDispatches.providerMessageId, providerMsgId))
      .returning({
        id: purchaseOrderDispatches.id,
        companyId: purchaseOrderDispatches.companyId,
        purchaseOrderId: purchaseOrderDispatches.purchaseOrderId,
      });

    for (const dispatch of updatedDispatches) {
      await db.insert(auditEvents).values({
        companyId: dispatch.companyId,
        actorUserId: null,
        action: `procurement.po_dispatch.${dispatchStatus}`,
        targetType: 'purchase_order_dispatch',
        targetId: dispatch.id,
        requestId: `webhook:${provider}`,
        metadata: {
          provider,
          providerMessageId: providerMsgId,
          purchaseOrderId: dispatch.purchaseOrderId,
          status: dispatchStatus,
          errorMessage: errorMsg,
        },
      });
    }

    return {
      matched: updatedDeliveries.length > 0 || updatedDispatches.length > 0,
      updatedDeliveries: updatedDeliveries.length,
      updatedDispatches: updatedDispatches.length,
    };
  }

  async getBootstrapBranding(companyId?: string) {
    const baseCompanyQuery = db
      .select({ id: companies.id, name: companies.name })
      .from(companies);
    const [company] = companyId
      ? await baseCompanyQuery.where(eq(companies.id, companyId)).limit(1)
      : await baseCompanyQuery.limit(1);

    const settingsCompanyId = companyId ?? company?.id;
    const [settings] = settingsCompanyId
      ? await db
          .select({
            legalName: companyCommercialSettings.legalName,
            tradeName: companyCommercialSettings.tradeName,
            tagline: companyCommercialSettings.tagline,
            logoStorageName: companyCommercialSettings.logoStorageName,
            isProductionCommercialEnabled: companyCommercialSettings.isProductionCommercialEnabled,
          })
          .from(companyCommercialSettings)
          .where(eq(companyCommercialSettings.companyId, settingsCompanyId))
          .limit(1)
      : [undefined];

    return { company, settings };
  }
}

export const platformRepository = new PlatformRepository();
