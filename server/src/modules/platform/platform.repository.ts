import { and, desc, eq, gte, ilike, inArray, isNull, lt, lte, notInArray, or, sql } from 'drizzle-orm';
import { alias, type AnyPgColumn } from 'drizzle-orm/pg-core';
import type { ModuleKey } from '../../config/profiles/index.js';
import { isModuleEnabled } from '../../core/http/moduleGate.js';
import { db, type DatabaseExecutor } from '../../infrastructure/database/db.js';
import {
  amcBillingSchedules,
  amcContracts,
  amcServiceTickets,
  amcVisits,
} from '../../infrastructure/database/schema/amc.js';
import {
  hrAttendanceRegularizations,
  hrEmployeeAdvances,
  hrEmployees,
  hrLeaveRequests,
  hrLeaveTypes,
  hrPayrollRuns,
} from '../../infrastructure/database/schema/hr.js';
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
  companyHolidays,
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
import { recordAuditEvent } from './auditWriter.js';
import { purchaseOrderRevisions } from '../../infrastructure/database/schema/index.js';
import {
  customerAccessCondition,
  leadAccessCondition,
  type CrmAccess,
} from '../crm/crm.repository.js';
import { designJobAccessCondition } from '../engineering/engineering.repository.js';
import { quotationAccessFilter } from '../engineering/quotation.repository.js';
import { financeProjectScopeCondition } from '../finance/financeScope.js';
import { storeProjectScopeCondition } from '../inventory/inventoryScope.js';
import { purchaseOrderAccess } from '../procurement/purchaseOrder.repository.js';
import { projectAccessCondition } from '../projects/project.repository.js';
import {
  ESCALATE_AFTER_BUSINESS_DAYS,
  REMINDER_AFTER_BUSINESS_DAYS,
  computeEscalationCycleKey,
  countBusinessDaysBetween,
} from './platform.businessDays.js';
import type { SearchEntityType } from './platform.schemas.js';

export {
  ESCALATE_AFTER_BUSINESS_DAYS,
  REMINDER_AFTER_BUSINESS_DAYS,
  countBusinessDaysBetween,
};

export type ScopeContext = {
  companyId: string;
  userId: string;
  isAdmin: boolean;
  permissions: Set<string>;
  enabledModules?: Record<ModuleKey, boolean>;
  crm?: CrmAccess;
  companyFinanceVisibility?: boolean;
  companyStoreVisibility?: boolean;
  companyAmcVisibility?: boolean;
  allowedAmcContractIds?: string[] | null;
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
    | 'amc_visit'
    | 'hr_attendance_regularization'
    | 'hr_leave_request'
    | 'hr_payroll_run'
    | 'hr_employee_advance';
  module: 'engineering' | 'procurement' | 'execution' | 'finance' | 'amc' | 'hr';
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

export class PlatformRepository {
  private has(ctx: ScopeContext, code: string) {
    return ctx.isAdmin || ctx.permissions.has(code);
  }

  private hasAny(ctx: ScopeContext, ...codes: string[]) {
    return ctx.isAdmin || codes.some((c) => ctx.permissions.has(c));
  }

  private isMod(ctx: ScopeContext, mod: ModuleKey): boolean {
    return ctx.enabledModules ? Boolean(ctx.enabledModules[mod]) : isModuleEnabled(mod);
  }

  private crmScope(ctx: ScopeContext): CrmAccess {
    return (
      ctx.crm ?? {
        companyId: ctx.companyId,
        userId: ctx.userId,
        unrestrictedCustomers: ctx.isAdmin,
        unrestrictedLeads: ctx.isAdmin,
        unrestrictedOpportunities: ctx.isAdmin,
      }
    );
  }

  private hasCompanyFin(ctx: ScopeContext): boolean {
    if (ctx.isAdmin) return true;
    if (ctx.companyFinanceVisibility !== undefined) return ctx.companyFinanceVisibility;
    return this.hasAny(
      ctx,
      'finance.invoice.manage',
      'finance.invoice.approve',
      'finance.receipt.manage',
      'finance.receipt.verify',
      'finance.vendor_bill.manage',
      'finance.vendor_bill.approve',
      'finance.export.execute',
      'project.closure.execute',
    );
  }

  private hasCompanyStore(ctx: ScopeContext): boolean {
    if (ctx.isAdmin) return true;
    if (ctx.companyStoreVisibility !== undefined) return ctx.companyStoreVisibility;
    return this.hasAny(
      ctx,
      'inventory.dispatch.execute',
      'inventory.warehouse.manage',
      'inventory.receipt.post',
      'inventory.request.create',
    );
  }

  private hasCompanyAmc(ctx: ScopeContext): boolean {
    if (ctx.isAdmin) return true;
    if (ctx.companyAmcVisibility !== undefined) return ctx.companyAmcVisibility;
    return this.hasAny(
      ctx,
      'amc.contract.manage',
      'amc.visit.verify',
      'finance.invoice.manage',
      'finance.invoice.approve',
    );
  }

  private amcContractScope(ctx: ScopeContext, contractIdCol: AnyPgColumn = amcContracts.id) {
    if (this.hasCompanyAmc(ctx)) return sql`true`;
    if (ctx.allowedAmcContractIds !== undefined) {
      if (ctx.allowedAmcContractIds === null) return sql`true`;
      if (ctx.allowedAmcContractIds.length === 0) return sql`false`;
      return inArray(contractIdCol, ctx.allowedAmcContractIds);
    }
    return sql`(${amcContracts.assignedManagerUserId} = ${ctx.userId} or ${amcContracts.defaultTechnicianUserId} = ${ctx.userId} or ${amcContracts.createdByUserId} = ${ctx.userId} or exists (select 1 from amc_visits av where av.company_id = ${ctx.companyId} and av.amc_contract_id = ${contractIdCol} and av.assigned_technician_user_id = ${ctx.userId}) or exists (select 1 from amc_service_tickets ast where ast.company_id = ${ctx.companyId} and ast.amc_contract_id = ${contractIdCol} and ast.assigned_technician_user_id = ${ctx.userId}))`;
  }

  async listActiveHolidayDates(
    companyId: string,
    range?: { fromDate?: string; toDate?: string },
    executor: DatabaseExecutor = db,
  ): Promise<Set<string>> {
    const conditions = [
      eq(companyHolidays.companyId, companyId),
      eq(companyHolidays.isActive, true),
    ];
    if (range?.fromDate) {
      conditions.push(gte(companyHolidays.holidayDate, range.fromDate));
    }
    if (range?.toDate) {
      conditions.push(lte(companyHolidays.holidayDate, range.toDate));
    }
    const rows = await executor
      .select({ holidayDate: companyHolidays.holidayDate })
      .from(companyHolidays)
      .where(and(...conditions));
    return new Set(rows.map((r) => r.holidayDate));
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
    const crmAccessCtx = this.crmScope(ctx);

    const pushGroup = (entityType: SearchEntityType, label: string, items: GlobalSearchHit[]) => {
      if (items.length === 0 || remainingBudget <= 0) return;
      const sliced = items.slice(0, Math.min(5, remainingBudget));
      remainingBudget -= sliced.length;
      groups.push({ entityType, label, items: sliced });
    };

    if (this.isMod(ctx, 'crm') && typeSet.has('leads') && this.has(ctx, 'crm.lead.read') && remainingBudget > 0) {
      const leadScope = leadAccessCondition(db, crmAccessCtx) ?? sql`true`;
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

    if (this.isMod(ctx, 'crm') && typeSet.has('customers') && this.has(ctx, 'crm.customer.read') && remainingBudget > 0) {
      const custScope = customerAccessCondition(db, crmAccessCtx) ?? sql`true`;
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
      this.isMod(ctx, 'crm') &&
      typeSet.has('sites') &&
      this.hasAny(ctx, 'crm.customer.read', 'project.read', 'amc.contract.read') &&
      remainingBudget > 0
    ) {
      const siteBranches = [];
      if (this.has(ctx, 'crm.customer.read')) {
        const custCond = customerAccessCondition(db, crmAccessCtx);
        siteBranches.push(custCond ?? sql`true`);
      }
      if (this.isMod(ctx, 'projects') && this.has(ctx, 'project.read')) {
        siteBranches.push(
          ctx.isAdmin
            ? sql`true`
            : sql`exists (select 1 from projects p join project_members pm on pm.project_id = p.id where p.company_id = ${ctx.companyId} and pm.company_id = ${ctx.companyId} and p.site_id = ${sites.id} and pm.user_id = ${ctx.userId})`,
        );
      }
      if (this.isMod(ctx, 'amc') && this.has(ctx, 'amc.contract.read')) {
        const amcSiteCond = this.amcContractScope(ctx, amcContracts.id);
        siteBranches.push(
          sql`exists (select 1 from amc_contracts where amc_contracts.company_id = ${ctx.companyId} and amc_contracts.site_id = ${sites.id} and (${amcSiteCond}))`,
        );
      }
      const siteScope = siteBranches.length > 0 ? or(...siteBranches)! : sql`false`;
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
      this.isMod(ctx, 'engineering') &&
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
      const djScope =
        designJobAccessCondition(db, { companyId: ctx.companyId, userId: ctx.userId }) ??
        sql`false`;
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

    if (this.isMod(ctx, 'projects') && typeSet.has('projects') && this.has(ctx, 'project.read') && remainingBudget > 0) {
      const projScope = projectAccessCondition(ctx.companyId, ctx.userId) ?? sql`false`;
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

    if (this.isMod(ctx, 'masters') && typeSet.has('vendors') && this.has(ctx, 'procurement.vendor.read') && remainingBudget > 0) {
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

    if (this.isMod(ctx, 'procurement') && typeSet.has('purchase_orders') && this.has(ctx, 'procurement.purchase_order.read') && remainingBudget > 0) {
      const poScope = purchaseOrderAccess(ctx.companyId, ctx.userId);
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
      this.isMod(ctx, 'inventory') &&
      typeSet.has('delivery_challans') &&
      this.hasAny(ctx, 'inventory.stock.read', 'inventory.pod.verify', 'inventory.dispatch.execute', 'inventory.discrepancy.resolve', 'project.read') &&
      remainingBudget > 0
    ) {
      const dcScope = storeProjectScopeCondition(
        ctx.companyId,
        ctx.userId,
        this.hasCompanyStore(ctx),
        deliveryChallans.projectId,
      );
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

    if (this.isMod(ctx, 'finance') && typeSet.has('invoices') && this.has(ctx, 'finance.invoice.read') && remainingBudget > 0) {
      const invScope = financeProjectScopeCondition(
        ctx.companyId,
        ctx.userId,
        this.hasCompanyFin(ctx),
        invoices.projectId,
      );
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
            invScope,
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

    if (this.isMod(ctx, 'amc') && typeSet.has('amc_contracts') && this.has(ctx, 'amc.contract.read') && remainingBudget > 0) {
      const amcScope = this.amcContractScope(ctx, amcContracts.id);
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
    moduleFilter: 'all' | 'engineering' | 'procurement' | 'execution' | 'finance' | 'amc' | 'hr' = 'all',
    limit = 100,
    now = new Date(),
  ): Promise<{
    items: PendingApprovalItem[];
    countsByModule: Record<'engineering' | 'procurement' | 'execution' | 'finance' | 'amc' | 'hr', number>;
    total: number;
  }> {
    const items: PendingApprovalItem[] = [];
    const countsByModule: Record<'engineering' | 'procurement' | 'execution' | 'finance' | 'amc' | 'hr', number> = {
      engineering: 0,
      procurement: 0,
      execution: 0,
      finance: 0,
      amc: 0,
      hr: 0,
    };

    const holidayDates = await this.listActiveHolidayDates(ctx.companyId);
    const businessDayOpts = { holidayDates };

    const includeMod = (mod: PendingApprovalItem['module']) =>
      this.isMod(ctx, mod) && (moduleFilter === 'all' || moduleFilter === mod);

    // 1. Engineering: Design Packages, BOQ Reviews, Quotation Revisions
    if (includeMod('engineering')) {
      if (this.has(ctx, 'engineering.design.review')) {
        const dpSelfFilter = ctx.isAdmin
          ? sql`true`
          : sql`coalesce(${designPackageRevisions.createdByUserId}::text, '') <> ${ctx.userId} and coalesce(${designPackageRevisions.submittedByUserId}::text, '') <> ${ctx.userId}`;
        const dpWhere = and(
          eq(designPackageRevisions.companyId, ctx.companyId),
          eq(designPackageRevisions.status, 'submitted'),
          ctx.isAdmin
            ? sql`true`
            : or(
                eq(designJobs.designHeadUserId, ctx.userId),
                eq(designJobs.designerUserId, designJobs.designHeadUserId),
                eq(designPackageRevisions.submittedByUserId, designJobs.designHeadUserId),
                eq(designPackageRevisions.createdByUserId, designJobs.designHeadUserId),
              ),
          dpSelfFilter,
        );
        const [rows, [cnt]] = await Promise.all([
          db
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
            .where(dpWhere)
            .limit(50),
          db
            .select({ value: sql<number>`count(*)::int` })
            .from(designPackageRevisions)
            .innerJoin(designJobs, eq(designJobs.id, designPackageRevisions.designJobId))
            .where(dpWhere),
        ]);
        countsByModule.engineering += Number(cnt?.value ?? 0);

        for (const r of rows) {
          const isSelf = r.createdByUserId === ctx.userId || r.submittedByUserId === ctx.userId;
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
            ageBusinessDays: countBusinessDaysBetween(subAt, now, businessDayOpts),
            escalationState: 'normal',
            requiresAdminOverride: isSelf && ctx.isAdmin,
            amount: null,
            currency: null,
            href: `/engineering/design-jobs/${r.designJobId}`,
          });
        }
      }

      if (this.has(ctx, 'engineering.design.review')) {
        const boqDhSelfFilter = ctx.isAdmin
          ? sql`true`
          : sql`coalesce(${boqRevisions.createdByUserId}::text, '') <> ${ctx.userId} and coalesce(${boqRevisions.submittedByUserId}::text, '') <> ${ctx.userId}`;
        const boqDhWhere = and(
          eq(boqRevisions.companyId, ctx.companyId),
          eq(boqRevisions.status, 'design_head_review'),
          ctx.isAdmin
            ? sql`true`
            : or(
                eq(designJobs.designHeadUserId, ctx.userId),
                eq(designJobs.designerUserId, designJobs.designHeadUserId),
                eq(boqRevisions.submittedByUserId, designJobs.designHeadUserId),
                eq(boqRevisions.createdByUserId, designJobs.designHeadUserId),
              ),
          boqDhSelfFilter,
        );
        const [boqDhRows, [cnt]] = await Promise.all([
          db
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
            .where(boqDhWhere)
            .limit(50),
          db
            .select({ value: sql<number>`count(*)::int` })
            .from(boqRevisions)
            .innerJoin(designJobs, eq(designJobs.id, boqRevisions.designJobId))
            .where(boqDhWhere),
        ]);
        countsByModule.engineering += Number(cnt?.value ?? 0);

        for (const r of boqDhRows) {
          const isSelf = r.createdByUserId === ctx.userId || r.submittedByUserId === ctx.userId;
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
            ageBusinessDays: countBusinessDaysBetween(subAt, now, businessDayOpts),
            escalationState: 'normal',
            requiresAdminOverride: isSelf && ctx.isAdmin,
            amount: null,
            currency: null,
            href: `/engineering/design-jobs/${r.designJobId}/boq`,
          });
        }
      }

      if (this.has(ctx, 'engineering.boq.purchase_review')) {
        const boqPurSelfFilter = ctx.isAdmin
          ? sql`true`
          : sql`coalesce(${boqRevisions.createdByUserId}::text, '') <> ${ctx.userId} and coalesce(${boqRevisions.submittedByUserId}::text, '') <> ${ctx.userId} and coalesce(${boqRevisions.costingUserId}::text, '') <> ${ctx.userId}`;
        const boqPurWhere = and(
          eq(boqRevisions.companyId, ctx.companyId),
          eq(boqRevisions.status, 'purchase_review'),
          ctx.isAdmin ? sql`true` : eq(boqRevisions.purchaseHeadUserId, ctx.userId),
          boqPurSelfFilter,
        );
        const [rows, [cnt]] = await Promise.all([
          db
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
            .where(boqPurWhere)
            .limit(50),
          db
            .select({ value: sql<number>`count(*)::int` })
            .from(boqRevisions)
            .where(boqPurWhere),
        ]);
        countsByModule.engineering += Number(cnt?.value ?? 0);

        for (const r of rows) {
          const isSelf =
            r.createdByUserId === ctx.userId ||
            r.submittedByUserId === ctx.userId ||
            r.costingUserId === ctx.userId;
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
            ageBusinessDays: countBusinessDaysBetween(subAt, now, businessDayOpts),
            escalationState: 'normal',
            requiresAdminOverride: isSelf && ctx.isAdmin,
            amount: null,
            currency: null,
            href: `/engineering/design-jobs/${r.designJobId}/boq`,
          });
        }
      }

      if (this.has(ctx, 'engineering.boq.final_review')) {
        const boqAdmSelfFilter = ctx.isAdmin
          ? sql`true`
          : sql`coalesce(${boqRevisions.createdByUserId}::text, '') <> ${ctx.userId} and coalesce(${boqRevisions.submittedByUserId}::text, '') <> ${ctx.userId} and coalesce(${boqRevisions.costingUserId}::text, '') <> ${ctx.userId} and coalesce(${boqRevisions.purchaseHeadUserId}::text, '') <> ${ctx.userId}`;
        const boqAdmWhere = and(
          eq(boqRevisions.companyId, ctx.companyId),
          eq(boqRevisions.status, 'admin_review'),
          ctx.isAdmin ? sql`true` : eq(boqRevisions.adminApproverUserId, ctx.userId),
          boqAdmSelfFilter,
        );
        const [rows, [cnt]] = await Promise.all([
          db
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
            .where(boqAdmWhere)
            .limit(50),
          db
            .select({ value: sql<number>`count(*)::int` })
            .from(boqRevisions)
            .where(boqAdmWhere),
        ]);
        countsByModule.engineering += Number(cnt?.value ?? 0);

        for (const r of rows) {
          const isSelf =
            r.createdByUserId === ctx.userId ||
            r.submittedByUserId === ctx.userId ||
            r.costingUserId === ctx.userId ||
            r.purchaseHeadUserId === ctx.userId;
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
            ageBusinessDays: countBusinessDaysBetween(subAt, now, businessDayOpts),
            escalationState: 'normal',
            requiresAdminOverride: isSelf && ctx.isAdmin,
            amount: null,
            currency: null,
            href: `/engineering/design-jobs/${r.designJobId}/boq`,
          });
        }
      }

      if (this.has(ctx, 'engineering.quotation.approve')) {
        const quoteSelfFilter = ctx.isAdmin
          ? sql`true`
          : sql`coalesce(${quotationRevisions.createdByUserId}::text, '') <> ${ctx.userId} and coalesce(${quotationRevisions.submittedByUserId}::text, '') <> ${ctx.userId} and not exists (select 1 from quotation_revision_contributors qrc where qrc.company_id = ${ctx.companyId} and qrc.quotation_revision_id = ${quotationRevisions.id} and qrc.user_id = ${ctx.userId})`;
        const quoteWhere = and(
          eq(quotationRevisions.companyId, ctx.companyId),
          eq(quotationRevisions.status, 'submitted'),
          quotationAccessFilter(db, { companyId: ctx.companyId, userId: ctx.userId }),
          quoteSelfFilter,
        );
        const [rows, [cnt]] = await Promise.all([
          db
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
              isContributor: sql<boolean>`exists (select 1 from quotation_revision_contributors qrc where qrc.company_id = ${ctx.companyId} and qrc.quotation_revision_id = ${quotationRevisions.id} and qrc.user_id = ${ctx.userId})`,
            })
            .from(quotationRevisions)
            .innerJoin(quotations, eq(quotations.id, quotationRevisions.quotationId))
            .innerJoin(designJobs, eq(designJobs.id, quotations.designJobId))
            .leftJoin(users, eq(users.id, quotationRevisions.submittedByUserId))
            .where(quoteWhere)
            .limit(50),
          db
            .select({ value: sql<number>`count(*)::int` })
            .from(quotationRevisions)
            .innerJoin(quotations, eq(quotations.id, quotationRevisions.quotationId))
            .innerJoin(designJobs, eq(designJobs.id, quotations.designJobId))
            .where(quoteWhere),
        ]);
        countsByModule.engineering += Number(cnt?.value ?? 0);

        for (const r of rows) {
          const isSelf =
            Boolean(r.isContributor) ||
            r.createdByUserId === ctx.userId ||
            r.submittedByUserId === ctx.userId;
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
            ageBusinessDays: countBusinessDaysBetween(subAt, now, businessDayOpts),
            escalationState: 'normal',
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
      const poSelfFilter = ctx.isAdmin
        ? sql`true`
        : sql`coalesce(${purchaseOrders.createdByUserId}::text, '') <> ${ctx.userId} and coalesce(${purchaseOrderRevisions.preparedByUserId}::text, '') <> ${ctx.userId}`;
      const poWhere = and(
        eq(purchaseOrders.status, 'pending_approval'),
        purchaseOrderAccess(ctx.companyId, ctx.userId),
        poSelfFilter,
      );
      const [rows, [cnt]] = await Promise.all([
        db
          .select({
            id: purchaseOrders.id,
            poNumber: purchaseOrders.poNumber,
            title: purchaseOrders.title,
            grandTotal: purchaseOrders.grandTotal,
            currency: purchaseOrders.currency,
            createdByUserId: purchaseOrders.createdByUserId,
            preparedByUserId: purchaseOrderRevisions.preparedByUserId,
            updatedAt: purchaseOrders.updatedAt,
            vendorName: vendors.displayName,
            creatorName: users.name,
          })
          .from(purchaseOrders)
          .innerJoin(
            purchaseOrderRevisions,
            and(
              eq(purchaseOrderRevisions.purchaseOrderId, purchaseOrders.id),
              eq(purchaseOrderRevisions.status, 'submitted'),
            ),
          )
          .innerJoin(vendors, eq(vendors.id, purchaseOrders.vendorId))
          .leftJoin(users, eq(users.id, purchaseOrders.createdByUserId))
          .where(poWhere)
          .limit(50),
        db
          .select({ value: sql<number>`count(*)::int` })
          .from(purchaseOrders)
          .innerJoin(
            purchaseOrderRevisions,
            and(
              eq(purchaseOrderRevisions.purchaseOrderId, purchaseOrders.id),
              eq(purchaseOrderRevisions.status, 'submitted'),
            ),
          )
          .where(poWhere),
      ]);
      countsByModule.procurement += Number(cnt?.value ?? 0);

      for (const r of rows) {
        const isSelf = r.preparedByUserId === ctx.userId || r.createdByUserId === ctx.userId;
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
          ageBusinessDays: countBusinessDaysBetween(r.updatedAt, now, businessDayOpts),
          escalationState: 'normal',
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
        projectAccessCondition(ctx.companyId, ctx.userId, projectIdCol) ?? sql`false`;

      if (this.has(ctx, 'project.daily_report.review')) {
        const dprSelfFilter = ctx.isAdmin
          ? sql`true`
          : sql`coalesce(${dailyProgressReports.siteEngineerUserId}::text, '') <> ${ctx.userId}`;
        const dprWhere = and(
          eq(dailyProgressReports.companyId, ctx.companyId),
          eq(dailyProgressReports.status, 'submitted'),
          pmScope(dailyProgressReports.projectId),
          dprSelfFilter,
        );
        const [rows, [cnt]] = await Promise.all([
          db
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
            .where(dprWhere)
            .limit(50),
          db
            .select({ value: sql<number>`count(*)::int` })
            .from(dailyProgressReports)
            .where(dprWhere),
        ]);
        countsByModule.execution += Number(cnt?.value ?? 0);

        for (const r of rows) {
          const isSelf = r.siteEngineerUserId === ctx.userId;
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
            ageBusinessDays: countBusinessDaysBetween(subAt, now, businessDayOpts),
            escalationState: 'normal',
            requiresAdminOverride: isSelf && ctx.isAdmin,
            amount: null,
            currency: null,
            href: `/projects/${r.projectId}?tab=dpr`,
          });
        }
      }

      if (this.has(ctx, 'project.delay.review')) {
        const delaySelfFilter = ctx.isAdmin
          ? sql`true`
          : sql`coalesce(${projectDelays.reportedByUserId}::text, '') <> ${ctx.userId}`;
        const delayWhere = and(
          eq(projectDelays.companyId, ctx.companyId),
          inArray(projectDelays.status, ['reported', 'under_review']),
          pmScope(projectDelays.projectId),
          delaySelfFilter,
        );
        const [rows, [cnt]] = await Promise.all([
          db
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
            .where(delayWhere)
            .limit(50),
          db
            .select({ value: sql<number>`count(*)::int` })
            .from(projectDelays)
            .where(delayWhere),
        ]);
        countsByModule.execution += Number(cnt?.value ?? 0);

        for (const r of rows) {
          const isSelf = r.reportedByUserId === ctx.userId;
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
            ageBusinessDays: countBusinessDaysBetween(r.createdAt, now, businessDayOpts),
            escalationState: 'normal',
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
          const varSelfFilter = ctx.isAdmin
            ? sql`true`
            : sql`coalesce(${projectVariations.initiatorUserId}::text, '') <> ${ctx.userId}`;
          const varWhere = and(
            eq(projectVariations.companyId, ctx.companyId),
            inArray(projectVariations.status, statuses),
            pmScope(projectVariations.projectId),
            varSelfFilter,
          );
          const [rows, [cnt]] = await Promise.all([
            db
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
              .where(varWhere)
              .limit(50),
            db
              .select({ value: sql<number>`count(*)::int` })
              .from(projectVariations)
              .where(varWhere),
          ]);
          countsByModule.execution += Number(cnt?.value ?? 0);

          for (const r of rows) {
            const isSelf = r.initiatorUserId === ctx.userId;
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
              ageBusinessDays: countBusinessDaysBetween(r.createdAt, now, businessDayOpts),
              escalationState: 'normal',
              requiresAdminOverride: isSelf && ctx.isAdmin,
              amount: r.costImpactAmount,
              currency: 'INR',
              href: `/projects/${r.projectId}?tab=variations`,
            });
          }
        }
      }

      if (this.has(ctx, 'project.expense.review')) {
        const expSelfFilter = ctx.isAdmin
          ? sql`true`
          : sql`coalesce(${projectExpenses.submittedByUserId}::text, '') <> ${ctx.userId}`;
        const expWhere = and(
          eq(projectExpenses.companyId, ctx.companyId),
          eq(projectExpenses.status, 'submitted'),
          pmScope(projectExpenses.projectId),
          expSelfFilter,
        );
        const [rows, [cnt]] = await Promise.all([
          db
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
            .where(expWhere)
            .limit(50),
          db
            .select({ value: sql<number>`count(*)::int` })
            .from(projectExpenses)
            .where(expWhere),
        ]);
        countsByModule.execution += Number(cnt?.value ?? 0);

        for (const r of rows) {
          const isSelf = r.submittedByUserId === ctx.userId;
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
            ageBusinessDays: countBusinessDaysBetween(r.createdAt, now, businessDayOpts),
            escalationState: 'normal',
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
      const hasCompanyFin = this.hasCompanyFin(ctx);

      if (this.has(ctx, 'finance.invoice.approve')) {
        const invSelfFilter = ctx.isAdmin
          ? sql`true`
          : sql`coalesce(${invoices.createdByUserId}::text, '') <> ${ctx.userId}`;
        const invWhere = and(
          eq(invoices.companyId, ctx.companyId),
          eq(invoices.status, 'pending_approval'),
          financeProjectScopeCondition(ctx.companyId, ctx.userId, hasCompanyFin, invoices.projectId),
          invSelfFilter,
        );
        const [rows, [cnt]] = await Promise.all([
          db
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
            .where(invWhere)
            .limit(50),
          db
            .select({ value: sql<number>`count(*)::int` })
            .from(invoices)
            .where(invWhere),
        ]);
        countsByModule.finance += Number(cnt?.value ?? 0);

        for (const r of rows) {
          const isSelf = r.createdByUserId === ctx.userId;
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
            ageBusinessDays: countBusinessDaysBetween(r.updatedAt, now, businessDayOpts),
            escalationState: 'normal',
            requiresAdminOverride: isSelf && ctx.isAdmin,
            amount: r.grandTotal,
            currency: r.currency,
            href: `/finance/invoices?search=${encodeURIComponent(r.invoiceNumber)}`,
          });
        }
      }

      if (this.has(ctx, 'finance.vendor_bill.approve')) {
        const billSelfFilter = ctx.isAdmin
          ? sql`true`
          : sql`coalesce(${vendorBills.createdByUserId}::text, '') <> ${ctx.userId}`;
        const billWhere = and(
          eq(vendorBills.companyId, ctx.companyId),
          eq(vendorBills.status, 'pending_approval'),
          financeProjectScopeCondition(ctx.companyId, ctx.userId, hasCompanyFin, vendorBills.projectId),
          billSelfFilter,
        );
        const [rows, [cnt]] = await Promise.all([
          db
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
            .where(billWhere)
            .limit(50),
          db
            .select({ value: sql<number>`count(*)::int` })
            .from(vendorBills)
            .where(billWhere),
        ]);
        countsByModule.finance += Number(cnt?.value ?? 0);

        for (const r of rows) {
          const isSelf = r.createdByUserId === ctx.userId;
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
            ageBusinessDays: countBusinessDaysBetween(r.updatedAt, now, businessDayOpts),
            escalationState: 'normal',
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
      const amcSelfFilter = ctx.isAdmin
        ? sql`true`
        : sql`coalesce(${amcVisits.completedByUserId}::text, '') <> ${ctx.userId} and coalesce(${amcVisits.assignedTechnicianUserId}::text, '') <> ${ctx.userId}`;
      const amcVisitWhere = and(
        eq(amcVisits.companyId, ctx.companyId),
        eq(amcVisits.status, 'completed'),
        this.amcContractScope(ctx, amcVisits.amcContractId),
        amcSelfFilter,
      );
      const [rows, [cnt]] = await Promise.all([
        db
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
          .where(amcVisitWhere)
          .limit(50),
        db
          .select({ value: sql<number>`count(*)::int` })
          .from(amcVisits)
          .innerJoin(amcContracts, eq(amcContracts.id, amcVisits.amcContractId))
          .where(amcVisitWhere),
      ]);
      countsByModule.amc += Number(cnt?.value ?? 0);

      for (const r of rows) {
        const isSelf =
          r.completedByUserId === ctx.userId || r.assignedTechnicianUserId === ctx.userId;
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
          ageBusinessDays: countBusinessDaysBetween(subAt, now, businessDayOpts),
          escalationState: 'normal',
          requiresAdminOverride: isSelf && ctx.isAdmin,
          amount: null,
          currency: null,
          href: `/amc/contracts/${r.amcContractId}`,
        });
      }
    }

    // 6. HR: Attendance Regularizations (pending)
    if (includeMod('hr') && this.hasAny(ctx, 'hr.attendance.approve', 'hr.attendance.manage')) {
      const hasCompanyHrApprove = ctx.isAdmin || this.has(ctx, 'hr.attendance.manage');
      let callerEmpId: string | null = null;
      if (!hasCompanyHrApprove) {
        const [callerEmpRow] = await db
          .select({ id: hrEmployees.id })
          .from(hrEmployees)
          .where(and(eq(hrEmployees.companyId, ctx.companyId), eq(hrEmployees.userId, ctx.userId)))
          .limit(1);
        callerEmpId = callerEmpRow?.id ?? null;
      }

      if (hasCompanyHrApprove || callerEmpId) {
        const reqUsers = alias(users, 'hr_reg_req_user');
        const selfRegFilter = ctx.isAdmin
          ? sql`true`
          : sql`coalesce(${hrAttendanceRegularizations.requestedByUserId}::text, '') <> ${ctx.userId} and coalesce(${hrEmployees.userId}::text, '') <> ${ctx.userId}`;
        const regWhere = and(
          eq(hrAttendanceRegularizations.companyId, ctx.companyId),
          eq(hrAttendanceRegularizations.status, 'pending'),
          hasCompanyHrApprove
            ? sql`true`
            : eq(hrEmployees.reportingManagerEmployeeId, callerEmpId!),
          selfRegFilter,
        );

        const [rows, [cnt]] = await Promise.all([
          db
            .select({
              id: hrAttendanceRegularizations.id,
              requestNumber: hrAttendanceRegularizations.requestNumber,
              attendanceDate: hrAttendanceRegularizations.attendanceDate,
              requestType: hrAttendanceRegularizations.requestType,
              requestedByUserId: hrAttendanceRegularizations.requestedByUserId,
              createdAt: hrAttendanceRegularizations.createdAt,
              employeeCode: hrEmployees.employeeCode,
              employeeName: hrEmployees.fullName,
              employeeUserId: hrEmployees.userId,
              requesterName: reqUsers.name,
            })
            .from(hrAttendanceRegularizations)
            .innerJoin(hrEmployees, eq(hrEmployees.id, hrAttendanceRegularizations.employeeId))
            .leftJoin(reqUsers, eq(reqUsers.id, hrAttendanceRegularizations.requestedByUserId))
            .where(regWhere)
            .orderBy(hrAttendanceRegularizations.createdAt)
            .limit(limit),
          db
            .select({ value: sql<number>`count(*)::int` })
            .from(hrAttendanceRegularizations)
            .innerJoin(hrEmployees, eq(hrEmployees.id, hrAttendanceRegularizations.employeeId))
            .where(regWhere),
        ]);

        countsByModule.hr += Number(cnt?.value ?? 0);
        for (const r of rows) {
          const isSelf =
            r.requestedByUserId === ctx.userId ||
            (r.employeeUserId !== null && r.employeeUserId === ctx.userId);
          items.push({
            id: r.id,
            entityType: 'hr_attendance_regularization',
            module: 'hr',
            documentNumber: r.requestNumber,
            title: `${r.employeeCode} · ${r.employeeName}`,
            subtitle: `${r.requestType.replace(/_/g, ' ')} · Date ${r.attendanceDate}`,
            projectOrLeadRef: r.attendanceDate,
            status: 'pending',
            submittedByUserId: r.requestedByUserId,
            submittedByName: r.requesterName ?? null,
            submittedAt: r.createdAt.toISOString(),
            ageBusinessDays: countBusinessDaysBetween(r.createdAt, now, businessDayOpts),
            escalationState: 'normal',
            requiresAdminOverride: isSelf && ctx.isAdmin,
            amount: null,
            currency: null,
            href: '/hr/attendance/regularizations?status=pending',
          });
        }
      }
    }

    // 7. HR: Leave Requests (pending, privacy-safe summary without reason)
    if (includeMod('hr') && this.hasAny(ctx, 'hr.leave.approve', 'hr.leave.manage')) {
      const hasCompanyLeaveApprove = ctx.isAdmin || this.has(ctx, 'hr.leave.manage');
      let callerEmpId: string | null = null;
      if (!hasCompanyLeaveApprove) {
        const [callerEmpRow] = await db
          .select({ id: hrEmployees.id })
          .from(hrEmployees)
          .where(and(eq(hrEmployees.companyId, ctx.companyId), eq(hrEmployees.userId, ctx.userId)))
          .limit(1);
        callerEmpId = callerEmpRow?.id ?? null;
      }

      if (hasCompanyLeaveApprove || callerEmpId) {
        const reqUsers = alias(users, 'hr_leave_req_user');
        const selfLeaveFilter = ctx.isAdmin
          ? sql`true`
          : sql`coalesce(${hrLeaveRequests.requestedByUserId}::text, '') <> ${ctx.userId} and coalesce(${hrEmployees.userId}::text, '') <> ${ctx.userId}`;
        const leaveWhere = and(
          eq(hrLeaveRequests.companyId, ctx.companyId),
          eq(hrLeaveRequests.status, 'pending'),
          hasCompanyLeaveApprove
            ? sql`true`
            : eq(hrEmployees.reportingManagerEmployeeId, callerEmpId!),
          selfLeaveFilter,
        );

        const [rows, [cnt]] = await Promise.all([
          db
            .select({
              id: hrLeaveRequests.id,
              requestNumber: hrLeaveRequests.requestNumber,
              startDate: hrLeaveRequests.startDate,
              endDate: hrLeaveRequests.endDate,
              totalDays: hrLeaveRequests.totalDays,
              requestedByUserId: hrLeaveRequests.requestedByUserId,
              createdAt: hrLeaveRequests.createdAt,
              employeeCode: hrEmployees.employeeCode,
              employeeName: hrEmployees.fullName,
              employeeUserId: hrEmployees.userId,
              leaveTypeName: hrLeaveTypes.name,
              requesterName: reqUsers.name,
            })
            .from(hrLeaveRequests)
            .innerJoin(hrEmployees, eq(hrEmployees.id, hrLeaveRequests.employeeId))
            .innerJoin(hrLeaveTypes, eq(hrLeaveTypes.id, hrLeaveRequests.leaveTypeId))
            .leftJoin(reqUsers, eq(reqUsers.id, hrLeaveRequests.requestedByUserId))
            .where(leaveWhere)
            .orderBy(hrLeaveRequests.createdAt)
            .limit(limit),
          db
            .select({ value: sql<number>`count(*)::int` })
            .from(hrLeaveRequests)
            .innerJoin(hrEmployees, eq(hrEmployees.id, hrLeaveRequests.employeeId))
            .where(leaveWhere),
        ]);

        countsByModule.hr += Number(cnt?.value ?? 0);
        for (const r of rows) {
          const isSelf =
            r.requestedByUserId === ctx.userId ||
            (r.employeeUserId !== null && r.employeeUserId === ctx.userId);
          items.push({
            id: r.id,
            entityType: 'hr_leave_request',
            module: 'hr',
            documentNumber: r.requestNumber,
            title: `${r.employeeCode} · ${r.employeeName}`,
            subtitle: `${r.leaveTypeName} · ${r.startDate} to ${r.endDate} (${r.totalDays}d)`,
            projectOrLeadRef: r.startDate === r.endDate ? r.startDate : `${r.startDate}..${r.endDate}`,
            status: 'pending',
            submittedByUserId: r.requestedByUserId,
            submittedByName: r.requesterName ?? null,
            submittedAt: r.createdAt.toISOString(),
            ageBusinessDays: countBusinessDaysBetween(r.createdAt, now, businessDayOpts),
            escalationState: 'normal',
            requiresAdminOverride: isSelf && ctx.isAdmin,
            amount: null,
            currency: null,
            href: '/hr/leaves?status=pending',
          });
        }
      }
    }

    // 8. HR: Submitted Payroll Runs (summary only, no individual salaries/bank details)
    if (includeMod('hr') && this.has(ctx, 'hr.payroll.approve')) {
      const prepUsers = alias(users, 'hr_pay_prep_user');
      const subUsers = alias(users, 'hr_pay_sub_user');
      const selfPayrollFilter = ctx.isAdmin
        ? sql`true`
        : sql`coalesce(${hrPayrollRuns.preparedByUserId}::text, '') <> ${ctx.userId} and coalesce(${hrPayrollRuns.submittedByUserId}::text, '') <> ${ctx.userId}`;
      const payWhere = and(
        eq(hrPayrollRuns.companyId, ctx.companyId),
        eq(hrPayrollRuns.status, 'submitted'),
        selfPayrollFilter,
      );

      const [rows, [cnt]] = await Promise.all([
        db
          .select({
            id: hrPayrollRuns.id,
            runNumber: hrPayrollRuns.runNumber,
            year: hrPayrollRuns.year,
            month: hrPayrollRuns.month,
            runType: hrPayrollRuns.runType,
            employeeCount: hrPayrollRuns.employeeCount,
            preparedByUserId: hrPayrollRuns.preparedByUserId,
            submittedByUserId: hrPayrollRuns.submittedByUserId,
            submittedAt: hrPayrollRuns.submittedAt,
            createdAt: hrPayrollRuns.createdAt,
            submitterName: subUsers.name,
            preparerName: prepUsers.name,
          })
          .from(hrPayrollRuns)
          .leftJoin(prepUsers, eq(prepUsers.id, hrPayrollRuns.preparedByUserId))
          .leftJoin(subUsers, eq(subUsers.id, hrPayrollRuns.submittedByUserId))
          .where(payWhere)
          .orderBy(hrPayrollRuns.submittedAt, hrPayrollRuns.createdAt)
          .limit(limit),
        db
          .select({ value: sql<number>`count(*)::int` })
          .from(hrPayrollRuns)
          .where(payWhere),
      ]);

      countsByModule.hr += Number(cnt?.value ?? 0);
      for (const r of rows) {
        const subAt = r.submittedAt ?? r.createdAt;
        const ym = `${r.year}-${String(r.month).padStart(2, '0')}`;
        const isSelf =
          r.preparedByUserId === ctx.userId ||
          (r.submittedByUserId !== null && r.submittedByUserId === ctx.userId);
        items.push({
          id: r.id,
          entityType: 'hr_payroll_run',
          module: 'hr',
          documentNumber: r.runNumber,
          title: `Payroll ${ym} (Regular)`,
          subtitle: `${r.employeeCount} employee(s) · awaiting approval`,
          projectOrLeadRef: ym,
          status: 'submitted',
          submittedByUserId: r.submittedByUserId ?? r.preparedByUserId,
          submittedByName: r.submitterName ?? r.preparerName ?? null,
          submittedAt: subAt.toISOString(),
          ageBusinessDays: countBusinessDaysBetween(subAt, now, businessDayOpts),
          escalationState: 'normal',
          requiresAdminOverride: isSelf && ctx.isAdmin,
          amount: null,
          currency: null,
          href: `/hr/payroll/${r.id}`,
        });
      }
    }

    // 9. HR: Pending Employee Advances (privacy-safe summary without salary/bank details)
    if (includeMod('hr') && this.has(ctx, 'hr.advance.approve')) {
      const reqUsers = alias(users, 'hr_adv_req_user');
      const selfAdvFilter = ctx.isAdmin
        ? sql`true`
        : sql`coalesce(${hrEmployeeAdvances.requestedByUserId}::text, '') <> ${ctx.userId} and coalesce(${hrEmployees.userId}::text, '') <> ${ctx.userId}`;
      const advWhere = and(
        eq(hrEmployeeAdvances.companyId, ctx.companyId),
        eq(hrEmployeeAdvances.status, 'pending'),
        selfAdvFilter,
      );

      const [rows, [cnt]] = await Promise.all([
        db
          .select({
            id: hrEmployeeAdvances.id,
            advanceNumber: hrEmployeeAdvances.advanceNumber,
            recoveryStartMonth: hrEmployeeAdvances.recoveryStartMonth,
            requestedByUserId: hrEmployeeAdvances.requestedByUserId,
            createdAt: hrEmployeeAdvances.createdAt,
            employeeCode: hrEmployees.employeeCode,
            employeeName: hrEmployees.fullName,
            employeeUserId: hrEmployees.userId,
            requesterName: reqUsers.name,
          })
          .from(hrEmployeeAdvances)
          .innerJoin(hrEmployees, eq(hrEmployees.id, hrEmployeeAdvances.employeeId))
          .leftJoin(reqUsers, eq(reqUsers.id, hrEmployeeAdvances.requestedByUserId))
          .where(advWhere)
          .orderBy(hrEmployeeAdvances.createdAt)
          .limit(limit),
        db
          .select({ value: sql<number>`count(*)::int` })
          .from(hrEmployeeAdvances)
          .innerJoin(hrEmployees, eq(hrEmployees.id, hrEmployeeAdvances.employeeId))
          .where(advWhere),
      ]);

      countsByModule.hr += Number(cnt?.value ?? 0);
      for (const r of rows) {
        const isSelf =
          r.requestedByUserId === ctx.userId ||
          (r.employeeUserId !== null && r.employeeUserId === ctx.userId);
        items.push({
          id: r.id,
          entityType: 'hr_employee_advance',
          module: 'hr',
          documentNumber: r.advanceNumber,
          title: `${r.employeeCode} · ${r.employeeName}`,
          subtitle: `Salary advance · Recovery from ${r.recoveryStartMonth}`,
          projectOrLeadRef: r.recoveryStartMonth,
          status: 'pending',
          submittedByUserId: r.requestedByUserId,
          submittedByName: r.requesterName ?? null,
          submittedAt: r.createdAt.toISOString(),
          ageBusinessDays: countBusinessDaysBetween(r.createdAt, now, businessDayOpts),
          escalationState: 'normal',
          requiresAdminOverride: isSelf && ctx.isAdmin,
          amount: null,
          currency: null,
          href: '/hr/advances?status=pending',
        });
      }
    }

    items.sort((a, b) => new Date(a.submittedAt).getTime() - new Date(b.submittedAt).getTime());
    const slicedItems = items.slice(0, limit);

    if (slicedItems.length > 0) {
      const entityIds = Array.from(new Set(slicedItems.map((i) => i.id)));
      const escalationRows = await db
        .select({
          entityType: approvalEscalationLogs.entityType,
          entityId: approvalEscalationLogs.entityId,
          cycleKey: approvalEscalationLogs.cycleKey,
          reminderSentAt: approvalEscalationLogs.reminderSentAt,
          escalatedAt: approvalEscalationLogs.escalatedAt,
        })
        .from(approvalEscalationLogs)
        .where(
          and(
            eq(approvalEscalationLogs.companyId, ctx.companyId),
            inArray(approvalEscalationLogs.entityId, entityIds),
          ),
        );
      const escalationByCycle = new Map(
        escalationRows.map((e) => [`${e.entityType}:${e.entityId}:${e.cycleKey}`, e]),
      );
      const cycleCountByEntity = new Map<string, number>();
      for (const e of escalationRows) {
        const k = `${e.entityType}:${e.entityId}`;
        cycleCountByEntity.set(k, (cycleCountByEntity.get(k) ?? 0) + 1);
      }
      for (const item of slicedItems) {
        const cycleKey = computeEscalationCycleKey(item.submittedAt);
        const hit =
          escalationByCycle.get(`${item.entityType}:${item.id}:${cycleKey}`) ??
          (cycleCountByEntity.get(`${item.entityType}:${item.id}`) === 1
            ? escalationByCycle.get(`${item.entityType}:${item.id}:legacy`)
            : undefined);
        item.escalationState = hit?.escalatedAt
          ? 'escalated'
          : hit?.reminderSentAt
            ? 'reminder_sent'
            : 'normal';
      }
    }

    const total =
      countsByModule.engineering +
      countsByModule.procurement +
      countsByModule.execution +
      countsByModule.finance +
      countsByModule.amc +
      countsByModule.hr;

    return {
      items: slicedItems,
      countsByModule,
      total,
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
    const crmAccessCtx = this.crmScope(ctx);

    // Core CRM & Engineering counts
    let openLeadsCount = 0;
    let pendingRemindersCount = 0;
    if (this.isMod(ctx, 'crm') && this.has(ctx, 'crm.lead.read')) {
      const leadScope = leadAccessCondition(db, crmAccessCtx) ?? sql`true`;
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
            eq(reminderOccurrences.assigneeUserId, ctx.userId),
          ),
        );
      pendingRemindersCount = Number(remCountRow?.value ?? 0);
    }

    let activeDesignJobsCount = 0;
    if (
      this.isMod(ctx, 'engineering') &&
      this.hasAny(
        ctx,
        'engineering.design.write',
        'engineering.design.review',
        'engineering.estimate.read',
      )
    ) {
      const djScope =
        designJobAccessCondition(db, { companyId: ctx.companyId, userId: ctx.userId }) ??
        sql`false`;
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
    if (this.isMod(ctx, 'projects') && this.has(ctx, 'project.read')) {
      const pScope = projectAccessCondition(ctx.companyId, ctx.userId) ?? sql`false`;
      const [projRow] = await db
        .select({ value: sql<number>`count(*)::int` })
        .from(projects)
        .where(and(eq(projects.companyId, ctx.companyId), eq(projects.status, 'started'), pScope));
      activeProjectsCount = Number(projRow?.value ?? 0);
    }

    // Store & Logistics (P6)
    const storeAccess =
      this.isMod(ctx, 'inventory') &&
      this.hasAny(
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
      const canSeeAllStore = this.hasCompanyStore(ctx);
      const mirProjectFilter = storeProjectScopeCondition(
        ctx.companyId,
        ctx.userId,
        canSeeAllStore,
        materialIssueRequests.projectId,
      );
      const dcProjectFilter = storeProjectScopeCondition(
        ctx.companyId,
        ctx.userId,
        canSeeAllStore,
        deliveryChallans.projectId,
      );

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
          .where(
            and(
              eq(materialIssueRequests.companyId, ctx.companyId),
              inArray(materialIssueRequests.status, [
                'open',
                'ready_for_dispatch',
                'awaiting_stock',
                'partially_dispatched',
                'partially_dispatched_awaiting_stock',
              ]),
              mirProjectFilter,
            ),
          )
          .then((r) => Number(r[0]?.value ?? 0)),
        db
          .select({ value: sql<number>`count(*)::int` })
          .from(deliveryChallans)
          .where(
            and(
              eq(deliveryChallans.companyId, ctx.companyId),
              eq(deliveryChallans.status, 'dispatched'),
              dcProjectFilter,
            ),
          )
          .then((r) => Number(r[0]?.value ?? 0)),
        db
          .select({ value: sql<number>`count(*)::int` })
          .from(deliveryChallans)
          .where(
            and(
              eq(deliveryChallans.companyId, ctx.companyId),
              eq(deliveryChallans.status, 'discrepancy_pending'),
              dcProjectFilter,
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
    const executionEnabled = this.isMod(ctx, 'execution');
    const qualityEnabled = this.isMod(ctx, 'quality');
    const canSeeExecution = executionEnabled && this.hasAny(ctx, 'project.read', 'project.execution.read');
    const canSeeQuality = qualityEnabled && this.hasAny(ctx, 'project.read', 'project.quality.read', 'project.handover.manage');
    let executionQuality: {
      pendingDprCount: number;
      pendingDelayVariationCount: number;
      openCriticalMajorSnagsCount: number;
      projectsReadyForHandoverCount: number;
      expiringNocCount: number;
    } | null = null;

    if (canSeeExecution || canSeeQuality) {
      const pFilter = (projCol: AnyPgColumn) =>
        projectAccessCondition(ctx.companyId, ctx.userId, projCol) ?? sql`false`;

      const [dprCnt, delayCnt, varCnt, snagCnt, handoverCnt, nocCnt] = await Promise.all([
        canSeeExecution
          ? db
              .select({ value: sql<number>`count(*)::int` })
              .from(dailyProgressReports)
              .where(
                and(
                  eq(dailyProgressReports.companyId, ctx.companyId),
                  eq(dailyProgressReports.status, 'submitted'),
                  pFilter(dailyProgressReports.projectId),
                ),
              )
              .then((r) => Number(r[0]?.value ?? 0))
          : Promise.resolve(0),
        canSeeExecution
          ? db
              .select({ value: sql<number>`count(*)::int` })
              .from(projectDelays)
              .where(
                and(
                  eq(projectDelays.companyId, ctx.companyId),
                  inArray(projectDelays.status, ['reported', 'under_review']),
                  pFilter(projectDelays.projectId),
                ),
              )
              .then((r) => Number(r[0]?.value ?? 0))
          : Promise.resolve(0),
        canSeeExecution
          ? db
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
              .then((r) => Number(r[0]?.value ?? 0))
          : Promise.resolve(0),
        canSeeQuality
          ? db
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
              .then((r) => Number(r[0]?.value ?? 0))
          : Promise.resolve(0),
        canSeeQuality
          ? db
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
              .then((r) => Number(r[0]?.value ?? 0))
          : Promise.resolve(0),
        canSeeQuality
          ? db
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
              .then((r) => Number(r[0]?.value ?? 0))
          : Promise.resolve(0),
      ]);

      executionQuality = {
        pendingDprCount: dprCnt,
        pendingDelayVariationCount: delayCnt + varCnt,
        openCriticalMajorSnagsCount: snagCnt,
        projectsReadyForHandoverCount: handoverCnt,
        expiringNocCount: nocCnt,
      };
    }

    // Finance (P9) - strictly redacted & project-scoped via financeScope for non-finance users
    const financeAccess =
      this.isMod(ctx, 'finance') &&
      this.hasAny(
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
      const hasCompanyFin = this.hasCompanyFin(ctx);
      const [projMilestonesReady, amcMilestonesReady, invOverdue, billOverdue] = await Promise.all([
        this.isMod(ctx, 'execution') || this.isMod(ctx, 'projects')
          ? db
              .select({ value: sql<number>`count(*)::int` })
              .from(projectMilestones)
              .where(
                and(
                  eq(projectMilestones.companyId, ctx.companyId),
                  eq(projectMilestones.billingStatus, 'ready_for_invoicing'),
                  financeProjectScopeCondition(ctx.companyId, ctx.userId, hasCompanyFin, projectMilestones.projectId),
                ),
              )
              .then((r) => Number(r[0]?.value ?? 0))
          : Promise.resolve(0),
        this.isMod(ctx, 'amc') && hasCompanyFin
          ? db
              .select({ value: sql<number>`count(*)::int` })
              .from(amcBillingSchedules)
              .where(
                and(
                  eq(amcBillingSchedules.companyId, ctx.companyId),
                  eq(amcBillingSchedules.billingStatus, 'ready_for_invoicing'),
                ),
              )
              .then((r) => Number(r[0]?.value ?? 0))
          : Promise.resolve(0),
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
                  financeProjectScopeCondition(ctx.companyId, ctx.userId, hasCompanyFin, invoices.projectId),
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
                  financeProjectScopeCondition(ctx.companyId, ctx.userId, hasCompanyFin, vendorBills.projectId),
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

    // AMC (P10) - uses amcScope (hasCompanyAmcVisibility + listAllowedContractIds)
    const amcAccess =
      this.isMod(ctx, 'amc') &&
      this.hasAny(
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
      const [visitsCnt, ticketsCnt, expiringCnt] = await Promise.all([
        this.has(ctx, 'amc.visit.read')
          ? db
              .select({ value: sql<number>`count(*)::int` })
              .from(amcVisits)
              .where(
                and(
                  eq(amcVisits.companyId, ctx.companyId),
                  eq(amcVisits.status, 'scheduled'),
                  lte(amcVisits.scheduledDate, in14Days),
                  this.amcContractScope(ctx, amcVisits.amcContractId),
                ),
              )
              .then((r) => Number(r[0]?.value ?? 0))
          : Promise.resolve(0),
        this.has(ctx, 'amc.ticket.read')
          ? db
              .select({ value: sql<number>`count(*)::int` })
              .from(amcServiceTickets)
              .where(
                and(
                  eq(amcServiceTickets.companyId, ctx.companyId),
                  inArray(amcServiceTickets.status, ['open', 'assigned', 'in_progress']),
                  this.amcContractScope(ctx, amcServiceTickets.amcContractId),
                ),
              )
              .then((r) => Number(r[0]?.value ?? 0))
          : Promise.resolve(0),
        this.has(ctx, 'amc.contract.read')
          ? db
              .select({ value: sql<number>`count(*)::int` })
              .from(amcContracts)
              .where(
                and(
                  eq(amcContracts.companyId, ctx.companyId),
                  eq(amcContracts.status, 'active'),
                  lte(amcContracts.endDate, in60Days),
                  this.amcContractScope(ctx, amcContracts.id),
                ),
              )
              .then((r) => Number(r[0]?.value ?? 0))
          : Promise.resolve(0),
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
    executor: Pick<typeof db, 'transaction'> = db,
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

    // Never let a late/duplicate/spoofed event regress a terminal state.
    const blockedFrom: Array<'delivered' | 'failed'> =
      mappedStatus === 'delivered' ? ['delivered'] : ['delivered', 'failed'];
    const storedPayload =
      JSON.stringify(rawPayload).length > 8_000 ? { truncated: true } : rawPayload;
    const dispatchStatus: 'sent' | 'delivered' | 'failed' =
      mappedStatus === 'delivered' ? 'delivered' : mappedStatus === 'failed' ? 'failed' : 'sent';

    const { updatedDeliveries, updatedDispatches } = await executor.transaction(async (tx) => {
      const deliveries = await tx
        .update(notificationDeliveries)
        .set({
          status: mappedStatus,
          deliveredAt: deliveredTimestamp ?? undefined,
          errorMessage: errorMsg ?? undefined,
          providerWebhookPayloadJson: storedPayload,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(notificationDeliveries.providerMessageId, providerMsgId),
            or(eq(notificationDeliveries.provider, provider), isNull(notificationDeliveries.provider)),
            notInArray(notificationDeliveries.status, blockedFrom as never[]),
          ),
        )
        .returning({ id: notificationDeliveries.id });

      const dispatches = await tx
        .update(purchaseOrderDispatches)
        .set({
          status: dispatchStatus,
          deliveredAt: deliveredTimestamp ?? undefined,
          errorMessage: errorMsg ?? undefined,
          providerWebhookPayloadJson: storedPayload,
        })
        .where(
          and(
            eq(purchaseOrderDispatches.providerMessageId, providerMsgId),
            or(eq(purchaseOrderDispatches.provider, provider), isNull(purchaseOrderDispatches.provider)),
            notInArray(purchaseOrderDispatches.status, blockedFrom as never[]),
          ),
        )
        .returning({
          id: purchaseOrderDispatches.id,
          companyId: purchaseOrderDispatches.companyId,
          purchaseOrderId: purchaseOrderDispatches.purchaseOrderId,
        });

      for (const dispatch of dispatches) {
        await recordAuditEvent(tx, {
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
      return { updatedDeliveries: deliveries, updatedDispatches: dispatches };
    });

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
            updatedAt: companyCommercialSettings.updatedAt,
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
