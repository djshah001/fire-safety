import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  inArray,
  lte,
  ne,
  or,
  sql,
} from 'drizzle-orm';
import { db, type DatabaseExecutor } from '../../infrastructure/database/db.js';
import { recordAuditEvent } from '../platform/auditWriter.js';
import { projectAccessCondition } from '../projects/project.repository.js';
import {
  applyCompanyDocumentPrefix,
  resolveCompanyDocumentPrefix,
} from '../../infrastructure/documents/documentNumberPrefix.js';
import {
  accountingExportRuns,
  amcBillingSchedules,
  amcContracts,
  amcSpareConsumptions,
  companies,
  creditNotes,
  customers,
  documentCounters,
  goodsReceiptLines,
  goodsReceipts,
  idempotencyRecords,
  invoiceLines,
  invoices,
  itemRateVersions,
  items,
  materialIssueRequestLines,
  materialIssueRequests,
  outboxJobs,
  procurementRequisitions,
  projectCommercialBaselines,
  projectExpenses,
  projectMilestones,
  projectPaymentMilestones,
  projects,
  projectVariations,
  purchaseOrderLines,
  purchaseOrders,
  quotationLines,
  quotationRevisions,
  receiptAllocations,
  receipts,
  sites,
  stockLedgerEntries,
  stockLocations,
  supplierReturns,
  units,
  users,
  vendorBillLines,
  vendorBills,
  vendorPayments,
  vendors,
} from '../../infrastructure/database/schema/index.js';

export type TxOrDb = DatabaseExecutor;

export class FinanceRepository {
  constructor(private readonly database: TxOrDb = db) {}

  async withTransaction<T>(fn: (tx: TxOrDb) => Promise<T>): Promise<T> {
    if (typeof (this.database as any).transaction === 'function') {
      return (this.database as any).transaction(async (tx: TxOrDb) => fn(tx));
    }
    return fn(this.database);
  }

  async allocateDocumentNumber(
    companyId: string,
    documentType: string,
    prefix: string,
    padDigits = 6,
    executor: TxOrDb = this.database,
  ): Promise<string> {
    const year = new Date().getFullYear();
    const periodKey = String(year);
    const now = new Date();
    const effectivePrefix = prefix.startsWith('FS-')
      ? applyCompanyDocumentPrefix(
          prefix,
          await resolveCompanyDocumentPrefix(executor, companyId),
        )
      : prefix;
    const [counter] = await executor
      .insert(documentCounters)
      .values({ companyId, documentType, periodKey, nextValue: 2, updatedAt: now })
      .onConflictDoUpdate({
        target: [documentCounters.companyId, documentCounters.documentType, documentCounters.periodKey],
        set: { nextValue: sql`${documentCounters.nextValue} + 1`, updatedAt: now },
      })
      .returning({ allocated: sql<number>`${documentCounters.nextValue} - 1` });

    const seq = Number(counter?.allocated ?? 1);
    return `${effectivePrefix}-${year}-${String(seq).padStart(padDigits, '0')}`;
  }

  async checkProjectMembership(
    companyId: string,
    userId: string,
    projectId: string,
    executor: TxOrDb = this.database,
  ): Promise<boolean> {
    const [row] = await executor
      .select({ projectId: projects.id })
      .from(projects)
      .where(
        and(
          eq(projects.companyId, companyId),
          eq(projects.id, projectId),
          projectAccessCondition(companyId, userId),
        ),
      )
      .limit(1);
    return Boolean(row);
  }

  async listMemberProjectIds(
    companyId: string,
    userId: string,
    executor: TxOrDb = this.database,
  ): Promise<string[]> {
    const rows = await executor
      .select({ projectId: projects.id })
      .from(projects)
      .where(and(eq(projects.companyId, companyId), projectAccessCondition(companyId, userId)));
    return rows.map((r) => r.projectId);
  }

  async findCompanyAndProjectContext(
    companyId: string,
    projectId: string,
    executor: TxOrDb = this.database,
  ) {
    const [row] = await executor
      .select({
        projectId: projects.id,
        projectNumber: projects.projectNumber,
        projectTitle: projects.title,
        projectStatus: projects.status,
        billingMode: projects.billingMode,
        customerId: projects.customerId,
        companyName: companies.name,
        customerDisplayName: customers.displayName,
        customerLegalName: customers.legalName,
        customerGstin: customers.gstin,
        customerBillingAddress: sql<string>`concat_ws(', ', ${sites.addressLine1}, ${sites.city}, ${sites.state})`,
        quotationRevisionId: projectCommercialBaselines.quotationRevisionId,
        originalContractValue: projectCommercialBaselines.originalContractValue,
        variationCostDelta: projectCommercialBaselines.variationCostDelta,
        revisedContractValue: projectCommercialBaselines.revisedContractValue,
        quotationGrandTotal: quotationRevisions.grandTotal,
        cashPercentage: quotationRevisions.cashPercentage,
        nonCashPercentage: quotationRevisions.nonCashPercentage,
      })
      .from(projects)
      .innerJoin(companies, eq(companies.id, projects.companyId))
      .innerJoin(customers, eq(customers.id, projects.customerId))
      .innerJoin(sites, eq(sites.id, projects.siteId))
      .leftJoin(projectCommercialBaselines, eq(projectCommercialBaselines.projectId, projects.id))
      .leftJoin(quotationRevisions, eq(quotationRevisions.id, projectCommercialBaselines.quotationRevisionId))
      .where(and(eq(projects.companyId, companyId), eq(projects.id, projectId)))
      .limit(1);
    return row ?? null;
  }

  async sumNonCancelledProjectInvoices(
    companyId: string,
    projectId: string,
    executor: TxOrDb = this.database,
  ) {
    const rows = await executor
      .select({
        subtotal: invoices.subtotal,
        discountAmount: invoices.discountAmount,
        grandTotal: invoices.grandTotal,
      })
      .from(invoices)
      .where(
        and(
          eq(invoices.companyId, companyId),
          eq(invoices.projectId, projectId),
          ne(invoices.status, 'cancelled'),
        ),
      );
    let netTotal = 0;
    let grossTotal = 0;
    for (const r of rows) {
      netTotal += Number(r.subtotal ?? 0) - Number(r.discountAmount ?? 0);
      grossTotal += Number(r.grandTotal ?? 0);
    }
    return {
      netTotal: netTotal.toFixed(2),
      grossTotal: grossTotal.toFixed(2),
    };
  }

  async findApprovedVariationAmountForMilestone(
    companyId: string,
    projectId: string,
    milestoneNumber: string,
    executor: TxOrDb = this.database,
  ): Promise<string | null> {
    if (!milestoneNumber.startsWith('MS-')) return null;
    const varNumber = milestoneNumber.slice(3);
    const [row] = await executor
      .select({
        costImpactAmount: projectVariations.costImpactAmount,
        status: projectVariations.status,
      })
      .from(projectVariations)
      .where(
        and(
          eq(projectVariations.companyId, companyId),
          eq(projectVariations.projectId, projectId),
          eq(projectVariations.variationNumber, varNumber),
          eq(projectVariations.status, 'customer_approved'),
        ),
      )
      .limit(1);
    return row?.costImpactAmount ?? null;
  }

  async findMilestoneForBilling(
    companyId: string,
    milestoneId: string,
    executor: TxOrDb = this.database,
  ) {
    const [row] = await executor
      .select()
      .from(projectMilestones)
      .where(and(eq(projectMilestones.companyId, companyId), eq(projectMilestones.id, milestoneId)))
      .limit(1);
    return row ?? null;
  }

  async markMilestoneInvoiced(
    companyId: string,
    milestoneId: string,
    executor: TxOrDb = this.database,
  ) {
    const [row] = await executor
      .update(projectMilestones)
      .set({
        billingStatus: 'invoiced',
        updatedAt: new Date(),
      })
      .where(and(eq(projectMilestones.companyId, companyId), eq(projectMilestones.id, milestoneId)))
      .returning();
    return row ?? null;
  }

  async lockPaymentMilestoneForBilling(
    companyId: string,
    projectId: string,
    rowId: string,
    executor: TxOrDb = this.database,
  ) {
    const query = executor
      .select()
      .from(projectPaymentMilestones)
      .where(
        and(
          eq(projectPaymentMilestones.companyId, companyId),
          eq(projectPaymentMilestones.projectId, projectId),
          eq(projectPaymentMilestones.id, rowId),
        ),
      )
      .limit(1);
    const [row] = await (typeof (query as any).for === 'function' ? (query as any).for('update') : query);
    return row ?? null;
  }

  async sumActivePaymentScheduleNonCash(
    companyId: string,
    projectId: string,
    executor: TxOrDb = this.database,
  ) {
    const invRows = await executor
      .select({
        subtotal: invoices.subtotal,
        discountAmount: invoices.discountAmount,
        grandTotal: invoices.grandTotal,
        creditNoteTotal: invoices.creditNoteTotal,
      })
      .from(invoices)
      .where(
        and(
          eq(invoices.companyId, companyId),
          eq(invoices.projectId, projectId),
          ne(invoices.status, 'cancelled'),
        ),
      );
    let activePreGstBilled = 0;
    for (const inv of invRows) {
      const grand = Number(inv.grandTotal ?? 0);
      const cn = Number(inv.creditNoteTotal ?? 0);
      if (grand > 0 && cn >= grand - 0.0001) continue;
      activePreGstBilled += Number(inv.subtotal ?? 0) - Number(inv.discountAmount ?? 0);
    }

    const varRows = await executor
      .select({
        rowType: projectPaymentMilestones.rowType,
        nonCashAmount: projectPaymentMilestones.nonCashAmount,
        billingStatus: projectPaymentMilestones.billingStatus,
      })
      .from(projectPaymentMilestones)
      .where(
        and(
          eq(projectPaymentMilestones.companyId, companyId),
          eq(projectPaymentMilestones.projectId, projectId),
          inArray(projectPaymentMilestones.rowType, ['variation_addition', 'variation_credit']),
        ),
      );
    let variationNonCashDelta = 0;
    for (const vr of varRows) {
      variationNonCashDelta += Number(vr.nonCashAmount ?? 0);
    }

    return {
      activePreGstBilled: activePreGstBilled.toFixed(2),
      variationNonCashDelta: variationNonCashDelta.toFixed(2),
    };
  }

  async markPaymentMilestoneInvoiced(
    companyId: string,
    rowId: string,
    invoiceId: string,
    executor: TxOrDb = this.database,
  ) {
    const [row] = await executor
      .update(projectPaymentMilestones)
      .set({
        billingStatus: 'invoiced',
        invoiceId,
        updatedAt: new Date(),
        rowVersion: sql`${projectPaymentMilestones.rowVersion} + 1`,
      })
      .where(
        and(
          eq(projectPaymentMilestones.companyId, companyId),
          eq(projectPaymentMilestones.id, rowId),
        ),
      )
      .returning();
    return row ?? null;
  }

  async reopenPaymentMilestoneOnFullCreditNote(
    companyId: string,
    rowId: string,
    supersededInvoiceId: string,
    executor: TxOrDb = this.database,
  ) {
    const query = executor
      .select()
      .from(projectPaymentMilestones)
      .where(
        and(
          eq(projectPaymentMilestones.companyId, companyId),
          eq(projectPaymentMilestones.id, rowId),
        ),
      )
      .limit(1);
    const [existing] = await (typeof (query as any).for === 'function' ? (query as any).for('update') : query);
    if (!existing) return null;

    const currentSuperseded = Array.isArray(existing.supersededInvoiceIds)
      ? existing.supersededInvoiceIds
      : [];
    const nextSuperseded = currentSuperseded.includes(supersededInvoiceId)
      ? currentSuperseded
      : [...currentSuperseded, supersededInvoiceId];

    const [updated] = await executor
      .update(projectPaymentMilestones)
      .set({
        supersededInvoiceIds: nextSuperseded,
        invoiceId: null,
        billingStatus: 'ready_for_invoicing',
        updatedAt: new Date(),
        rowVersion: sql`${projectPaymentMilestones.rowVersion} + 1`,
      })
      .where(eq(projectPaymentMilestones.id, rowId))
      .returning();
    return updated ?? null;
  }

  async findAmcScheduleForBilling(
    companyId: string,
    scheduleId: string,
    executor: TxOrDb = this.database,
    lock = false,
  ) {
    const query = executor
      .select({
        schedule: amcBillingSchedules,
        amcNumber: amcContracts.amcNumber,
        contractType: amcContracts.contractType,
        contractStatus: amcContracts.status,
        customerId: amcContracts.customerId,
        siteId: amcContracts.siteId,
        sourceProjectId: amcContracts.sourceProjectId,
        currency: amcContracts.currency,
        companyName: companies.name,
        customerDisplayName: customers.displayName,
        customerLegalName: customers.legalName,
        customerGstin: customers.gstin,
        customerBillingAddress: sql<string>`concat_ws(', ', ${sites.addressLine1}, ${sites.city}, ${sites.state})`,
      })
      .from(amcBillingSchedules)
      .innerJoin(amcContracts, eq(amcContracts.id, amcBillingSchedules.amcContractId))
      .innerJoin(companies, eq(companies.id, amcContracts.companyId))
      .innerJoin(customers, eq(customers.id, amcContracts.customerId))
      .innerJoin(sites, eq(sites.id, amcContracts.siteId))
      .where(
        and(
          eq(amcBillingSchedules.companyId, companyId),
          eq(amcBillingSchedules.id, scheduleId),
        ),
      )
      .limit(1);
    const [row] = await (lock && typeof (query as any).for === 'function'
      ? (query as any).for('update', { of: amcBillingSchedules })
      : query);
    return row ?? null;
  }

  async findAmcContractForSpareInvoicing(
    companyId: string,
    amcContractId: string,
    executor: TxOrDb = this.database,
  ) {
    const [row] = await executor
      .select({
        id: amcContracts.id,
        amcNumber: amcContracts.amcNumber,
        contractType: amcContracts.contractType,
        contractStatus: amcContracts.status,
        customerId: amcContracts.customerId,
        siteId: amcContracts.siteId,
        sourceProjectId: amcContracts.sourceProjectId,
        currency: amcContracts.currency,
        companyName: companies.name,
        customerDisplayName: customers.displayName,
        customerLegalName: customers.legalName,
        customerGstin: customers.gstin,
        customerBillingAddress: sql<string>`concat_ws(', ', ${sites.addressLine1}, ${sites.city}, ${sites.state})`,
      })
      .from(amcContracts)
      .innerJoin(companies, eq(companies.id, amcContracts.companyId))
      .innerJoin(customers, eq(customers.id, amcContracts.customerId))
      .innerJoin(sites, eq(sites.id, amcContracts.siteId))
      .where(
        and(
          eq(amcContracts.companyId, companyId),
          eq(amcContracts.id, amcContractId),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  async listUnbilledAmcSparesForInvoice(
    companyId: string,
    amcContractId: string,
    spareIds?: string[],
    executor: TxOrDb = this.database,
    lock = false,
  ): Promise<
    Array<{
      id: string;
      itemCode: string;
      itemName: string;
      unitSymbol: string;
      quantity: string;
      unitRate: string;
    }>
  > {
    const filters: any[] = [
      eq(amcSpareConsumptions.companyId, companyId),
      eq(amcSpareConsumptions.amcContractId, amcContractId),
      eq(amcSpareConsumptions.isBillable, true),
      eq(amcSpareConsumptions.billingStatus, 'ready_for_invoicing'),
      sql`${amcSpareConsumptions.linkedInvoiceId} is null`,
      sql`${amcSpareConsumptions.returnedAt} is null`,
    ];
    if (spareIds && spareIds.length > 0) {
      filters.push(inArray(amcSpareConsumptions.id, spareIds));
    }
    const query = executor
      .select({
        id: amcSpareConsumptions.id,
        itemCode: items.code,
        itemName: items.name,
        unitSymbol: units.symbol,
        quantity: amcSpareConsumptions.quantity,
        unitRate: amcSpareConsumptions.unitRate,
      })
      .from(amcSpareConsumptions)
      .innerJoin(items, eq(items.id, amcSpareConsumptions.itemId))
      .innerJoin(units, eq(units.id, items.unitId))
      .where(and(...filters))
      .orderBy(asc(amcSpareConsumptions.createdAt));
    return (await (lock && typeof (query as any).for === 'function'
      ? (query as any).for('update', { of: amcSpareConsumptions })
      : query)) as Array<{
      id: string;
      itemCode: string;
      itemName: string;
      unitSymbol: string;
      quantity: string;
      unitRate: string;
    }>;
  }

  async linkAmcBillingDraftToInvoice(
    companyId: string,
    scheduleId: string | null,
    spareIds: string[],
    invoiceId: string,
    executor: TxOrDb = this.database,
  ) {
    if (scheduleId) {
      await executor
        .update(amcBillingSchedules)
        .set({ linkedInvoiceId: invoiceId, updatedAt: new Date() })
        .where(
          and(
            eq(amcBillingSchedules.companyId, companyId),
            eq(amcBillingSchedules.id, scheduleId),
          ),
        );
    }
    if (spareIds.length > 0) {
      await executor
        .update(amcSpareConsumptions)
        .set({ linkedInvoiceId: invoiceId })
        .where(
          and(
            eq(amcSpareConsumptions.companyId, companyId),
            inArray(amcSpareConsumptions.id, spareIds),
          ),
        );
    }
  }

  async reopenAmcBillingOnInvoiceCancelOrCreditNote(
    companyId: string,
    invoiceId: string,
    executor: TxOrDb = this.database,
  ) {
    const [reopenedSchedules, reopenedSpares] = await Promise.all([
      executor
        .update(amcBillingSchedules)
        .set({
          linkedInvoiceId: null,
          billingStatus: 'ready_for_invoicing',
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(amcBillingSchedules.companyId, companyId),
            eq(amcBillingSchedules.linkedInvoiceId, invoiceId),
          ),
        )
        .returning({ id: amcBillingSchedules.id }),
      executor
        .update(amcSpareConsumptions)
        .set({
          linkedInvoiceId: null,
          billingStatus: 'ready_for_invoicing',
        })
        .where(
          and(
            eq(amcSpareConsumptions.companyId, companyId),
            eq(amcSpareConsumptions.linkedInvoiceId, invoiceId),
            sql`${amcSpareConsumptions.returnedAt} is null`,
          ),
        )
        .returning({ id: amcSpareConsumptions.id }),
    ]);
    return {
      reopenedScheduleIds: reopenedSchedules.map((r) => r.id),
      reopenedSpareIds: reopenedSpares.map((r) => r.id),
    };
  }

  async markAmcBillingInvoiced(
    companyId: string,
    invoiceId: string,
    executor: TxOrDb = this.database,
  ) {
    await Promise.all([
      executor
        .update(amcBillingSchedules)
        .set({ billingStatus: 'invoiced', updatedAt: new Date() })
        .where(
          and(
            eq(amcBillingSchedules.companyId, companyId),
            eq(amcBillingSchedules.linkedInvoiceId, invoiceId),
          ),
        ),
      executor
        .update(amcSpareConsumptions)
        .set({ billingStatus: 'invoiced' })
        .where(
          and(
            eq(amcSpareConsumptions.companyId, companyId),
            eq(amcSpareConsumptions.linkedInvoiceId, invoiceId),
          ),
        ),
    ]);
  }

  // --- Invoices & Credit Notes ---

  async listInvoices(
    companyId: string,
    input: {
      projectId?: string;
      status?: typeof invoices.$inferSelect.status;
      search?: string;
      allowedProjectIds?: string[] | null;
      limit: number;
      offset: number;
      sort: string;
      direction: 'asc' | 'desc';
    },
    executor: TxOrDb = this.database,
  ) {
    const filters: any[] = [eq(invoices.companyId, companyId)];
    if (input.projectId) filters.push(eq(invoices.projectId, input.projectId));
    if (input.status) filters.push(eq(invoices.status, input.status));
    if (input.allowedProjectIds !== undefined && input.allowedProjectIds !== null) {
      if (input.allowedProjectIds.length === 0) return { items: [], total: 0 };
      filters.push(inArray(invoices.projectId, input.allowedProjectIds));
    }
    if (input.search) {
      filters.push(
        or(
          sql`${invoices.invoiceNumber} ilike ${`%${input.search}%`}`,
          sql`${projects.projectNumber} ilike ${`%${input.search}%`}`,
          sql`${customers.displayName} ilike ${`%${input.search}%`}`,
        )!,
      );
    }

    const where = and(...filters);
    const sortCol =
      input.sort === 'invoiceNumber'
        ? invoices.invoiceNumber
        : input.sort === 'invoiceDate'
          ? invoices.invoiceDate
          : input.sort === 'dueDate'
            ? invoices.dueDate
            : input.sort === 'grandTotal'
              ? invoices.grandTotal
              : input.sort === 'balanceDue'
                ? invoices.balanceDue
                : input.sort === 'status'
                  ? invoices.status
                  : invoices.createdAt;
    const order = input.direction === 'asc' ? asc(sortCol) : desc(sortCol);

    const baseQuery = () =>
      executor
        .select({
          id: invoices.id,
          invoiceNumber: invoices.invoiceNumber,
          projectId: invoices.projectId,
          projectNumber: sql<string>`coalesce(${projects.projectNumber}, ${amcContracts.amcNumber}, 'AMC')`,
          projectTitle: sql<string>`coalesce(${projects.title}, concat('AMC · ', ${amcContracts.amcNumber}))`,
          customerId: invoices.customerId,
          customerName: customers.displayName,
          milestoneId: invoices.milestoneId,
          milestoneName: projectMilestones.name,
          status: invoices.status,
          invoiceDate: invoices.invoiceDate,
          dueDate: invoices.dueDate,
          currency: invoices.currency,
          subtotal: invoices.subtotal,
          discountAmount: invoices.discountAmount,
          taxAmount: invoices.taxAmount,
          retentionAmount: invoices.retentionAmount,
          roundingAdjustment: invoices.roundingAdjustment,
          grandTotal: invoices.grandTotal,
          creditNoteTotal: invoices.creditNoteTotal,
          amountPaid: invoices.amountPaid,
          balanceDue: invoices.balanceDue,
          hasPdf: sql<boolean>`${invoices.pdfStorageName} is not null`,
          createdByUserId: invoices.createdByUserId,
          approvedByUserId: invoices.approvedByUserId,
          issuedAt: invoices.issuedAt,
          rowVersion: invoices.rowVersion,
          createdAt: invoices.createdAt,
        })
        .from(invoices)
        .leftJoin(projects, eq(projects.id, invoices.projectId))
        .leftJoin(amcContracts, eq(amcContracts.id, invoices.amcContractId))
        .innerJoin(customers, eq(customers.id, invoices.customerId))
        .leftJoin(projectMilestones, eq(projectMilestones.id, invoices.milestoneId));

    const [itemsList, totals] = await Promise.all([
      baseQuery().where(where).orderBy(order, asc(invoices.id)).limit(input.limit).offset(input.offset),
      executor
        .select({ value: count() })
        .from(invoices)
        .leftJoin(projects, eq(projects.id, invoices.projectId))
        .leftJoin(amcContracts, eq(amcContracts.id, invoices.amcContractId))
        .innerJoin(customers, eq(customers.id, invoices.customerId))
        .where(where),
    ]);

    return { items: itemsList, total: Number(totals[0]?.value ?? 0) };
  }

  async findInvoiceById(
    companyId: string,
    invoiceId: string,
    executor: TxOrDb = this.database,
    lock = false,
  ) {
    const query = executor
      .select()
      .from(invoices)
      .where(and(eq(invoices.companyId, companyId), eq(invoices.id, invoiceId)))
      .limit(1);
    const [row] = await (lock && typeof (query as any).for === 'function' ? (query as any).for('update') : query);
    return row ?? null;
  }

  async findInvoiceDetail(companyId: string, invoiceId: string, executor: TxOrDb = this.database) {
    const [header] = await executor
      .select({
        invoice: invoices,
        projectNumber: sql<string>`coalesce(${projects.projectNumber}, ${amcContracts.amcNumber}, 'AMC')`,
        projectTitle: sql<string>`coalesce(${projects.title}, concat('AMC · ', ${amcContracts.amcNumber}))`,
        customerDisplayName: customers.displayName,
        customerLegalName: customers.legalName,
        customerGstin: customers.gstin,
        customerBillingAddress: sql<string>`concat_ws(', ', ${sites.addressLine1}, ${sites.city}, ${sites.state})`,
        companyName: companies.name,
        milestoneNumber: projectMilestones.milestoneNumber,
        milestoneName: projectMilestones.name,
        createdByName: users.name,
      })
      .from(invoices)
      .leftJoin(projects, eq(projects.id, invoices.projectId))
      .leftJoin(amcContracts, eq(amcContracts.id, invoices.amcContractId))
      .innerJoin(customers, eq(customers.id, invoices.customerId))
      .leftJoin(sites, eq(sites.id, sql`coalesce(${projects.siteId}, ${amcContracts.siteId})`))
      .innerJoin(companies, eq(companies.id, invoices.companyId))
      .innerJoin(users, eq(users.id, invoices.createdByUserId))
      .leftJoin(projectMilestones, eq(projectMilestones.id, invoices.milestoneId))
      .where(and(eq(invoices.companyId, companyId), eq(invoices.id, invoiceId)))
      .limit(1);
    if (!header) return null;

    const [lines, relatedCreditNotes, allocations] = await Promise.all([
      executor
        .select()
        .from(invoiceLines)
        .where(and(eq(invoiceLines.companyId, companyId), eq(invoiceLines.invoiceId, invoiceId)))
        .orderBy(asc(invoiceLines.lineNumber)),
      executor
        .select()
        .from(creditNotes)
        .where(and(eq(creditNotes.companyId, companyId), eq(creditNotes.invoiceId, invoiceId)))
        .orderBy(desc(creditNotes.createdAt)),
      executor
        .select({
          id: receiptAllocations.id,
          receiptId: receiptAllocations.receiptId,
          receiptNumber: receipts.receiptNumber,
          paymentMethod: receipts.paymentMethod,
          paymentBucket: receipts.paymentBucket,
          receiptDate: receipts.receiptDate,
          allocatedAmount: receiptAllocations.allocatedAmount,
          createdAt: receiptAllocations.createdAt,
        })
        .from(receiptAllocations)
        .innerJoin(receipts, eq(receipts.id, receiptAllocations.receiptId))
        .where(and(eq(receiptAllocations.companyId, companyId), eq(receiptAllocations.invoiceId, invoiceId)))
        .orderBy(desc(receiptAllocations.createdAt)),
    ]);

    return { ...header, lines, creditNotes: relatedCreditNotes, allocations };
  }

  async createInvoice(
    header: typeof invoices.$inferInsert,
    lines: Array<Omit<typeof invoiceLines.$inferInsert, 'invoiceId'>>,
    executor: TxOrDb = this.database,
  ) {
    const [created] = await executor.insert(invoices).values(header).returning();
    const insertedLines = await executor
      .insert(invoiceLines)
      .values(lines.map((line) => ({ ...line, invoiceId: created!.id })))
      .returning();
    return { invoice: created!, lines: insertedLines };
  }

  async updateInvoice(
    companyId: string,
    invoiceId: string,
    values: Partial<typeof invoices.$inferInsert>,
    expectedVersion?: number,
    executor: TxOrDb = this.database,
  ) {
    const conditions = [eq(invoices.companyId, companyId), eq(invoices.id, invoiceId)];
    if (expectedVersion !== undefined) conditions.push(eq(invoices.rowVersion, expectedVersion));
    const [row] = await executor
      .update(invoices)
      .set({ ...values, rowVersion: sql`${invoices.rowVersion} + 1`, updatedAt: new Date() })
      .where(and(...conditions))
      .returning();
    return row ?? null;
  }

  async findCreditNoteById(
    companyId: string,
    creditNoteId: string,
    executor: TxOrDb = this.database,
    lock = false,
  ) {
    const query = executor
      .select()
      .from(creditNotes)
      .where(and(eq(creditNotes.companyId, companyId), eq(creditNotes.id, creditNoteId)))
      .limit(1);
    const [row] = await (lock && typeof (query as any).for === 'function' ? (query as any).for('update') : query);
    return row ?? null;
  }

  async listCreditNotesForProject(
    companyId: string,
    projectId: string,
    executor: TxOrDb = this.database,
  ) {
    return executor
      .select({
        id: creditNotes.id,
        creditNoteNumber: creditNotes.creditNoteNumber,
        invoiceId: creditNotes.invoiceId,
        invoiceNumber: invoices.invoiceNumber,
        status: creditNotes.status,
        creditDate: creditNotes.creditDate,
        reason: creditNotes.reason,
        subtotal: creditNotes.subtotal,
        taxAmount: creditNotes.taxAmount,
        totalAmount: creditNotes.totalAmount,
        hasPdf: sql<boolean>`${creditNotes.pdfStorageName} is not null`,
        createdByUserId: creditNotes.createdByUserId,
        approvedByUserId: creditNotes.approvedByUserId,
        issuedAt: creditNotes.issuedAt,
        rowVersion: creditNotes.rowVersion,
      })
      .from(creditNotes)
      .innerJoin(invoices, eq(invoices.id, creditNotes.invoiceId))
      .where(and(eq(creditNotes.companyId, companyId), eq(creditNotes.projectId, projectId)))
      .orderBy(desc(creditNotes.createdAt));
  }

  async createCreditNote(
    values: typeof creditNotes.$inferInsert,
    executor: TxOrDb = this.database,
  ) {
    const [row] = await executor.insert(creditNotes).values(values).returning();
    return row!;
  }

  async updateCreditNote(
    companyId: string,
    creditNoteId: string,
    values: Partial<typeof creditNotes.$inferInsert>,
    expectedVersion?: number,
    executor: TxOrDb = this.database,
  ) {
    const conditions = [eq(creditNotes.companyId, companyId), eq(creditNotes.id, creditNoteId)];
    if (expectedVersion !== undefined) conditions.push(eq(creditNotes.rowVersion, expectedVersion));
    const [row] = await executor
      .update(creditNotes)
      .set({ ...values, rowVersion: sql`${creditNotes.rowVersion} + 1`, updatedAt: new Date() })
      .where(and(...conditions))
      .returning();
    return row ?? null;
  }

  // --- Receipts & Allocations ---

  async listReceipts(
    companyId: string,
    input: {
      projectId?: string;
      paymentBucket?: 'cash' | 'non_cash';
      status?: typeof receipts.$inferSelect.status;
      search?: string;
      allowedProjectIds?: string[] | null;
      limit: number;
      offset: number;
      sort: string;
      direction: 'asc' | 'desc';
    },
    executor: TxOrDb = this.database,
  ) {
    const filters: any[] = [eq(receipts.companyId, companyId)];
    if (input.projectId) filters.push(eq(receipts.projectId, input.projectId));
    if (input.paymentBucket) filters.push(eq(receipts.paymentBucket, input.paymentBucket));
    if (input.status) filters.push(eq(receipts.status, input.status));
    if (input.allowedProjectIds !== undefined && input.allowedProjectIds !== null) {
      if (input.allowedProjectIds.length === 0) return { items: [], total: 0 };
      filters.push(inArray(receipts.projectId, input.allowedProjectIds));
    }
    if (input.search) {
      filters.push(
        or(
          sql`${receipts.receiptNumber} ilike ${`%${input.search}%`}`,
          sql`${receipts.referenceNumber} ilike ${`%${input.search}%`}`,
          sql`${projects.projectNumber} ilike ${`%${input.search}%`}`,
          sql`${customers.displayName} ilike ${`%${input.search}%`}`,
        )!,
      );
    }

    const where = and(...filters);
    const sortCol =
      input.sort === 'receiptNumber'
        ? receipts.receiptNumber
        : input.sort === 'receiptDate'
          ? receipts.receiptDate
          : input.sort === 'amount'
            ? receipts.amount
            : input.sort === 'unallocatedAmount'
              ? receipts.unallocatedAmount
              : input.sort === 'status'
                ? receipts.status
                : receipts.createdAt;
    const order = input.direction === 'asc' ? asc(sortCol) : desc(sortCol);

    const baseQuery = () =>
      executor
        .select({
          id: receipts.id,
          receiptNumber: receipts.receiptNumber,
          projectId: receipts.projectId,
          projectNumber: sql<string>`coalesce(${projects.projectNumber}, ${amcContracts.amcNumber}, 'AMC')`,
          projectTitle: sql<string>`coalesce(${projects.title}, concat('AMC · ', ${amcContracts.amcNumber}))`,
          customerId: receipts.customerId,
          customerName: customers.displayName,
          paymentMethod: receipts.paymentMethod,
          paymentBucket: receipts.paymentBucket,
          receiptDate: receipts.receiptDate,
          amount: receipts.amount,
          allocatedAmount: receipts.allocatedAmount,
          unallocatedAmount: receipts.unallocatedAmount,
          referenceNumber: receipts.referenceNumber,
          hasEvidence: sql<boolean>`${receipts.evidenceStorageName} is not null`,
          evidenceOriginalName: receipts.evidenceOriginalName,
          status: receipts.status,
          recordedByUserId: receipts.recordedByUserId,
          verifiedByUserId: receipts.verifiedByUserId,
          verifiedAt: receipts.verifiedAt,
          notes: receipts.notes,
          rowVersion: receipts.rowVersion,
          createdAt: receipts.createdAt,
        })
        .from(receipts)
        .leftJoin(projects, eq(projects.id, receipts.projectId))
        .leftJoin(amcContracts, eq(amcContracts.id, receipts.amcContractId))
        .innerJoin(customers, eq(customers.id, receipts.customerId));

    const [itemsList, totals] = await Promise.all([
      baseQuery().where(where).orderBy(order, asc(receipts.id)).limit(input.limit).offset(input.offset),
      executor
        .select({ value: count() })
        .from(receipts)
        .leftJoin(projects, eq(projects.id, receipts.projectId))
        .leftJoin(amcContracts, eq(amcContracts.id, receipts.amcContractId))
        .innerJoin(customers, eq(customers.id, receipts.customerId))
        .where(where),
    ]);

    return { items: itemsList, total: Number(totals[0]?.value ?? 0) };
  }

  async findReceiptById(
    companyId: string,
    receiptId: string,
    executor: TxOrDb = this.database,
    lock = false,
  ) {
    const query = executor
      .select()
      .from(receipts)
      .where(and(eq(receipts.companyId, companyId), eq(receipts.id, receiptId)))
      .limit(1);
    const [row] = await (lock && typeof (query as any).for === 'function' ? (query as any).for('update') : query);
    return row ?? null;
  }

  async createReceipt(values: typeof receipts.$inferInsert, executor: TxOrDb = this.database) {
    const [row] = await executor.insert(receipts).values(values).returning();
    return row!;
  }

  async updateReceipt(
    companyId: string,
    receiptId: string,
    values: Partial<typeof receipts.$inferInsert>,
    expectedVersion?: number,
    executor: TxOrDb = this.database,
  ) {
    const conditions = [eq(receipts.companyId, companyId), eq(receipts.id, receiptId)];
    if (expectedVersion !== undefined) conditions.push(eq(receipts.rowVersion, expectedVersion));
    const [row] = await executor
      .update(receipts)
      .set({ ...values, rowVersion: sql`${receipts.rowVersion} + 1`, updatedAt: new Date() })
      .where(and(...conditions))
      .returning();
    return row ?? null;
  }

  async createReceiptAllocation(
    values: typeof receiptAllocations.$inferInsert,
    executor: TxOrDb = this.database,
  ) {
    const [row] = await executor.insert(receiptAllocations).values(values).returning();
    return row!;
  }

  async listReceiptAllocationsForReceipt(
    companyId: string,
    receiptId: string,
    executor: TxOrDb = this.database,
  ) {
    return executor
      .select({
        id: receiptAllocations.id,
        invoiceId: receiptAllocations.invoiceId,
        invoiceNumber: invoices.invoiceNumber,
        allocatedAmount: receiptAllocations.allocatedAmount,
        createdAt: receiptAllocations.createdAt,
      })
      .from(receiptAllocations)
      .innerJoin(invoices, eq(invoices.id, receiptAllocations.invoiceId))
      .where(and(eq(receiptAllocations.companyId, companyId), eq(receiptAllocations.receiptId, receiptId)));
  }

  async deleteReceiptAllocations(
    companyId: string,
    receiptId: string,
    executor: TxOrDb = this.database,
  ) {
    return executor
      .delete(receiptAllocations)
      .where(and(eq(receiptAllocations.companyId, companyId), eq(receiptAllocations.receiptId, receiptId)))
      .returning();
  }

  async findIdempotency(
    companyId: string,
    _actorUserId: string,
    action: string,
    idempotencyKey: string,
    executor: TxOrDb = this.database,
  ) {
    const [row] = await executor
      .select()
      .from(idempotencyRecords)
      .where(
        and(
          eq(idempotencyRecords.companyId, companyId),
          eq(idempotencyRecords.action, action),
          eq(idempotencyRecords.idempotencyKey, idempotencyKey),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  async saveIdempotency(
    values: typeof idempotencyRecords.$inferInsert,
    executor: TxOrDb = this.database,
  ) {
    await executor.insert(idempotencyRecords).values(values).onConflictDoNothing();
  }

  // --- Vendor Bills & Payments (3-Way Match) ---

  async listVendorBills(
    companyId: string,
    input: {
      projectId?: string;
      vendorId?: string;
      purchaseOrderId?: string;
      status?: typeof vendorBills.$inferSelect.status;
      matchStatus?: 'matched' | 'variance_flagged';
      search?: string;
      allowedProjectIds?: string[] | null;
      limit: number;
      offset: number;
      sort: string;
      direction: 'asc' | 'desc';
    },
    executor: TxOrDb = this.database,
  ) {
    const filters: any[] = [eq(vendorBills.companyId, companyId)];
    if (input.projectId) filters.push(eq(vendorBills.projectId, input.projectId));
    if (input.vendorId) filters.push(eq(vendorBills.vendorId, input.vendorId));
    if (input.purchaseOrderId) filters.push(eq(vendorBills.purchaseOrderId, input.purchaseOrderId));
    if (input.status) filters.push(eq(vendorBills.status, input.status));
    if (input.matchStatus) filters.push(eq(vendorBills.matchStatus, input.matchStatus));
    if (input.allowedProjectIds !== undefined && input.allowedProjectIds !== null) {
      if (input.allowedProjectIds.length === 0) return { items: [], total: 0 };
      filters.push(inArray(vendorBills.projectId, input.allowedProjectIds));
    }
    if (input.search) {
      filters.push(
        or(
          sql`${vendorBills.billEntryNumber} ilike ${`%${input.search}%`}`,
          sql`${vendorBills.vendorInvoiceNumber} ilike ${`%${input.search}%`}`,
          sql`${purchaseOrders.poNumber} ilike ${`%${input.search}%`}`,
          sql`${vendors.displayName} ilike ${`%${input.search}%`}`,
        )!,
      );
    }

    const where = and(...filters);
    const sortCol =
      input.sort === 'billEntryNumber'
        ? vendorBills.billEntryNumber
        : input.sort === 'billDate'
          ? vendorBills.billDate
          : input.sort === 'dueDate'
            ? vendorBills.dueDate
            : input.sort === 'grandTotal'
              ? vendorBills.grandTotal
              : input.sort === 'balanceDue'
                ? vendorBills.balanceDue
                : input.sort === 'status'
                  ? vendorBills.status
                  : vendorBills.createdAt;
    const order = input.direction === 'asc' ? asc(sortCol) : desc(sortCol);

    const baseQuery = () =>
      executor
        .select({
          id: vendorBills.id,
          billEntryNumber: vendorBills.billEntryNumber,
          projectId: vendorBills.projectId,
          projectNumber: projects.projectNumber,
          vendorId: vendorBills.vendorId,
          vendorName: vendors.displayName,
          purchaseOrderId: vendorBills.purchaseOrderId,
          poNumber: purchaseOrders.poNumber,
          vendorInvoiceNumber: vendorBills.vendorInvoiceNumber,
          billDate: vendorBills.billDate,
          dueDate: vendorBills.dueDate,
          status: vendorBills.status,
          subtotal: vendorBills.subtotal,
          taxAmount: vendorBills.taxAmount,
          deductionAmount: vendorBills.deductionAmount,
          grandTotal: vendorBills.grandTotal,
          amountPaid: vendorBills.amountPaid,
          balanceDue: vendorBills.balanceDue,
          matchStatus: vendorBills.matchStatus,
          varianceNotes: vendorBills.varianceNotes,
          hasAttachment: sql<boolean>`${vendorBills.attachmentStorageName} is not null`,
          attachmentOriginalName: vendorBills.attachmentOriginalName,
          createdByUserId: vendorBills.createdByUserId,
          approvedByUserId: vendorBills.approvedByUserId,
          approvedAt: vendorBills.approvedAt,
          rowVersion: vendorBills.rowVersion,
          createdAt: vendorBills.createdAt,
        })
        .from(vendorBills)
        .innerJoin(vendors, eq(vendors.id, vendorBills.vendorId))
        .innerJoin(purchaseOrders, eq(purchaseOrders.id, vendorBills.purchaseOrderId))
        .leftJoin(projects, eq(projects.id, vendorBills.projectId));

    const [itemsList, totals] = await Promise.all([
      baseQuery().where(where).orderBy(order, asc(vendorBills.id)).limit(input.limit).offset(input.offset),
      executor
        .select({ value: count() })
        .from(vendorBills)
        .innerJoin(vendors, eq(vendors.id, vendorBills.vendorId))
        .innerJoin(purchaseOrders, eq(purchaseOrders.id, vendorBills.purchaseOrderId))
        .where(where),
    ]);

    return { items: itemsList, total: Number(totals[0]?.value ?? 0) };
  }

  async findPurchaseOrderWithLinesForMatch(
    companyId: string,
    purchaseOrderId: string,
    executor: TxOrDb = this.database,
  ) {
    const [po] = await executor
      .select()
      .from(purchaseOrders)
      .where(and(eq(purchaseOrders.companyId, companyId), eq(purchaseOrders.id, purchaseOrderId)))
      .limit(1);
    if (!po) return null;

    const poLines = await executor
      .select({
        id: purchaseOrderLines.id,
        revisionId: purchaseOrderLines.revisionId,
        lineNumber: purchaseOrderLines.lineNumber,
        itemId: purchaseOrderLines.itemId,
        itemCodeSnapshot: purchaseOrderLines.itemCodeSnapshot,
        itemNameSnapshot: purchaseOrderLines.itemNameSnapshot,
        unitSymbolSnapshot: purchaseOrderLines.unitSymbolSnapshot,
        quantity: purchaseOrderLines.quantity,
        unitRate: purchaseOrderLines.unitRate,
        taxPercent: purchaseOrderLines.taxPercent,
        acceptedQuantity: purchaseOrderLines.acceptedQuantity,
      })
      .from(purchaseOrderLines)
      .where(and(eq(purchaseOrderLines.companyId, companyId), eq(purchaseOrderLines.purchaseOrderId, purchaseOrderId)))
      .orderBy(desc(purchaseOrderLines.createdAt), asc(purchaseOrderLines.lineNumber));

    const grnRows = await executor
      .select({
        grnLineId: goodsReceiptLines.id,
        purchaseOrderLineId: goodsReceiptLines.purchaseOrderLineId,
        acceptedQuantity: goodsReceiptLines.acceptedQuantity,
        grnStatus: goodsReceipts.status,
      })
      .from(goodsReceiptLines)
      .innerJoin(goodsReceipts, eq(goodsReceipts.id, goodsReceiptLines.goodsReceiptId))
      .where(
        and(
          eq(goodsReceiptLines.companyId, companyId),
          eq(goodsReceipts.purchaseOrderId, purchaseOrderId),
          inArray(goodsReceipts.status, ['inspected', 'accepted', 'partially_rejected']),
        ),
      );

    const priorBilledRows = await executor
      .select({
        purchaseOrderLineId: vendorBillLines.purchaseOrderLineId,
        billedQuantity: vendorBillLines.billedQuantity,
      })
      .from(vendorBillLines)
      .innerJoin(vendorBills, eq(vendorBills.id, vendorBillLines.vendorBillId))
      .where(
        and(
          eq(vendorBillLines.companyId, companyId),
          eq(vendorBills.purchaseOrderId, purchaseOrderId),
          sql`${vendorBills.status} <> 'cancelled'`,
        ),
      );

    return { po, poLines, grnRows, priorBilledRows };
  }

  async createVendorBill(
    header: typeof vendorBills.$inferInsert,
    lines: Array<Omit<typeof vendorBillLines.$inferInsert, 'vendorBillId'>>,
    executor: TxOrDb = this.database,
  ) {
    const [created] = await executor.insert(vendorBills).values(header).returning();
    const insertedLines = await executor
      .insert(vendorBillLines)
      .values(lines.map((line) => ({ ...line, vendorBillId: created!.id })))
      .returning();
    return { bill: created!, lines: insertedLines };
  }

  async findVendorBillById(
    companyId: string,
    vendorBillId: string,
    executor: TxOrDb = this.database,
    lock = false,
  ) {
    const query = executor
      .select()
      .from(vendorBills)
      .where(and(eq(vendorBills.companyId, companyId), eq(vendorBills.id, vendorBillId)))
      .limit(1);
    const [row] = await (lock && typeof (query as any).for === 'function' ? (query as any).for('update') : query);
    return row ?? null;
  }

  async findVendorBillDetail(companyId: string, vendorBillId: string, executor: TxOrDb = this.database) {
    const [header] = await executor
      .select({
        bill: vendorBills,
        vendorName: vendors.displayName,
        vendorCode: vendors.code,
        poNumber: purchaseOrders.poNumber,
        projectNumber: projects.projectNumber,
        projectTitle: projects.title,
      })
      .from(vendorBills)
      .innerJoin(vendors, eq(vendors.id, vendorBills.vendorId))
      .innerJoin(purchaseOrders, eq(purchaseOrders.id, vendorBills.purchaseOrderId))
      .leftJoin(projects, eq(projects.id, vendorBills.projectId))
      .where(and(eq(vendorBills.companyId, companyId), eq(vendorBills.id, vendorBillId)))
      .limit(1);
    if (!header) return null;

    const [lines, payments] = await Promise.all([
      executor
        .select()
        .from(vendorBillLines)
        .where(and(eq(vendorBillLines.companyId, companyId), eq(vendorBillLines.vendorBillId, vendorBillId)))
        .orderBy(asc(vendorBillLines.createdAt)),
      executor
        .select()
        .from(vendorPayments)
        .where(and(eq(vendorPayments.companyId, companyId), eq(vendorPayments.vendorBillId, vendorBillId)))
        .orderBy(desc(vendorPayments.paymentDate), desc(vendorPayments.createdAt)),
    ]);

    return { ...header, lines, payments };
  }

  async updateVendorBill(
    companyId: string,
    vendorBillId: string,
    values: Partial<typeof vendorBills.$inferInsert>,
    expectedVersion?: number,
    executor: TxOrDb = this.database,
  ) {
    const conditions = [eq(vendorBills.companyId, companyId), eq(vendorBills.id, vendorBillId)];
    if (expectedVersion !== undefined) conditions.push(eq(vendorBills.rowVersion, expectedVersion));
    const [row] = await executor
      .update(vendorBills)
      .set({ ...values, rowVersion: sql`${vendorBills.rowVersion} + 1`, updatedAt: new Date() })
      .where(and(...conditions))
      .returning();
    return row ?? null;
  }

  async createVendorPayment(
    values: typeof vendorPayments.$inferInsert,
    executor: TxOrDb = this.database,
  ) {
    const [row] = await executor.insert(vendorPayments).values(values).returning();
    return row!;
  }

  async findVendorPaymentById(
    companyId: string,
    paymentId: string,
    executor: TxOrDb = this.database,
    lock = false,
  ) {
    const query = executor
      .select()
      .from(vendorPayments)
      .where(and(eq(vendorPayments.companyId, companyId), eq(vendorPayments.id, paymentId)))
      .limit(1);
    const [row] = await (lock && typeof (query as any).for === 'function' ? (query as any).for('update') : query);
    return row ?? null;
  }

  async updateVendorPayment(
    companyId: string,
    paymentId: string,
    values: Partial<typeof vendorPayments.$inferInsert>,
    expectedVersion?: number,
    executor: TxOrDb = this.database,
  ) {
    const conditions = [eq(vendorPayments.companyId, companyId), eq(vendorPayments.id, paymentId)];
    if (expectedVersion !== undefined) conditions.push(eq(vendorPayments.rowVersion, expectedVersion));
    const [row] = await executor
      .update(vendorPayments)
      .set({ ...values, rowVersion: sql`${vendorPayments.rowVersion} + 1`, updatedAt: new Date() })
      .where(and(...conditions))
      .returning();
    return row ?? null;
  }

  // --- Project P&L & Payment Plan Data ---

  async getProjectPnlInputs(companyId: string, projectId: string, executor: TxOrDb = this.database) {
    const [
      projectInvoices,
      projectCreditNotes,
      projectReceipts,
      projectPos,
      projectVendorBills,
      projectPettyExpenses,
      siteConsumptionEntries,
      billableMilestones,
      settledRtvs,
      acceptedBaselines,
      projectPoLines,
      projectMirLines,
    ] = await Promise.all([
      executor
        .select()
        .from(invoices)
        .where(and(eq(invoices.companyId, companyId), eq(invoices.projectId, projectId))),
      executor
        .select()
        .from(creditNotes)
        .where(
          and(
            eq(creditNotes.companyId, companyId),
            eq(creditNotes.projectId, projectId),
            eq(creditNotes.status, 'issued'),
          ),
        ),
      executor
        .select()
        .from(receipts)
        .where(and(eq(receipts.companyId, companyId), eq(receipts.projectId, projectId))),
      executor
        .select({
          id: purchaseOrders.id,
          poNumber: purchaseOrders.poNumber,
          status: purchaseOrders.status,
          grandTotal: purchaseOrders.grandTotal,
          requestCategory: procurementRequisitions.requestCategory,
        })
        .from(purchaseOrders)
        .leftJoin(
          procurementRequisitions,
          and(
            eq(procurementRequisitions.id, purchaseOrders.requisitionId),
            eq(procurementRequisitions.companyId, companyId),
          ),
        )
        .where(and(eq(purchaseOrders.companyId, companyId), eq(purchaseOrders.projectId, projectId))),
      executor
        .select()
        .from(vendorBills)
        .where(and(eq(vendorBills.companyId, companyId), eq(vendorBills.projectId, projectId))),
      executor
        .select({
          id: projectExpenses.id,
          status: projectExpenses.status,
          amount: projectExpenses.amount,
        })
        .from(projectExpenses)
        .where(and(eq(projectExpenses.companyId, companyId), eq(projectExpenses.projectId, projectId))),
      executor
        .select({
          sourceType: stockLedgerEntries.sourceType,
          quantity: stockLedgerEntries.quantity,
          unitCost: stockLedgerEntries.unitCost,
          itemId: stockLedgerEntries.itemId,
          brandOfferingId: stockLedgerEntries.brandOfferingId,
        })
        .from(stockLedgerEntries)
        .innerJoin(stockLocations, eq(stockLocations.id, stockLedgerEntries.locationId))
        .where(
          and(
            eq(stockLedgerEntries.companyId, companyId),
            eq(stockLocations.projectId, projectId),
            eq(stockLocations.locationType, 'site'),
            inArray(stockLedgerEntries.sourceType, ['site_consumption', 'site_consumption_reversal']),
          ),
        ),
      executor
        .select()
        .from(projectMilestones)
        .where(and(eq(projectMilestones.companyId, companyId), eq(projectMilestones.projectId, projectId)))
        .orderBy(asc(projectMilestones.orderIndex)),
      executor
        .select()
        .from(supplierReturns)
        .where(and(eq(supplierReturns.companyId, companyId), eq(supplierReturns.projectId, projectId))),
      executor
        .select({ quotationRevisionId: projectCommercialBaselines.quotationRevisionId })
        .from(projectCommercialBaselines)
        .innerJoin(
          quotationRevisions,
          and(
            eq(quotationRevisions.id, projectCommercialBaselines.quotationRevisionId),
            eq(quotationRevisions.companyId, companyId),
            eq(quotationRevisions.status, 'accepted'),
          ),
        )
        .where(
          and(
            eq(projectCommercialBaselines.companyId, companyId),
            eq(projectCommercialBaselines.projectId, projectId),
          ),
        )
        .limit(1),
      executor
        .select({
          poId: purchaseOrders.id,
          poStatus: purchaseOrders.status,
          quotationLineId: purchaseOrderLines.quotationLineId,
          lineTotal: purchaseOrderLines.lineTotal,
          requestCategory: procurementRequisitions.requestCategory,
        })
        .from(purchaseOrderLines)
        .innerJoin(purchaseOrders, eq(purchaseOrders.id, purchaseOrderLines.purchaseOrderId))
        .leftJoin(
          procurementRequisitions,
          and(
            eq(procurementRequisitions.id, purchaseOrders.requisitionId),
            eq(procurementRequisitions.companyId, companyId),
          ),
        )
        .where(and(eq(purchaseOrderLines.companyId, companyId), eq(purchaseOrders.projectId, projectId))),
      executor
        .select({
          mirId: materialIssueRequests.id,
          mirStatus: materialIssueRequests.status,
          warehouseId: materialIssueRequests.warehouseId,
          requestCategory: materialIssueRequests.requestCategory,
          quotationLineId: materialIssueRequestLines.quotationLineId,
          itemId: materialIssueRequestLines.itemId,
          brandOfferingId: materialIssueRequestLines.brandOfferingId,
          requestedQty: materialIssueRequestLines.requestedQty,
        })
        .from(materialIssueRequestLines)
        .innerJoin(materialIssueRequests, eq(materialIssueRequests.id, materialIssueRequestLines.mirId))
        .where(and(eq(materialIssueRequestLines.companyId, companyId), eq(materialIssueRequests.projectId, projectId))),
    ]);

    const acceptedQuotationRevisionId = acceptedBaselines[0]?.quotationRevisionId ?? null;
    const acceptedQuotationLines = acceptedQuotationRevisionId
      ? await executor
          .select({
            id: quotationLines.id,
            parentLineId: quotationLines.parentLineId,
            lineVisibility: quotationLines.lineVisibility,
            bundlePricingMode: quotationLines.bundlePricingMode,
            lineNumber: quotationLines.lineNumber,
            itemCodeSnapshot: quotationLines.itemCodeSnapshot,
            itemNameSnapshot: quotationLines.itemNameSnapshot,
            quantity: quotationLines.quantity,
            miscellaneousRate: quotationLines.miscellaneousRate,
            lineTotal: quotationLines.lineTotal,
          })
          .from(quotationLines)
          .where(
            and(
              eq(quotationLines.companyId, companyId),
              eq(quotationLines.quotationRevisionId, acceptedQuotationRevisionId),
            ),
          )
          .orderBy(asc(quotationLines.sortOrder), asc(quotationLines.id))
      : [];

    const mirItemIds = projectMirLines.map((l) => l.itemId);
    const mirLedgerCosts =
      mirItemIds.length > 0
        ? await executor
            .select({
              warehouseId: stockLedgerEntries.warehouseId,
              itemId: stockLedgerEntries.itemId,
              brandOfferingId: stockLedgerEntries.brandOfferingId,
              unitCost: stockLedgerEntries.unitCost,
            })
            .from(stockLedgerEntries)
            .where(
              and(
                eq(stockLedgerEntries.companyId, companyId),
                inArray(stockLedgerEntries.itemId, Array.from(new Set(mirItemIds))),
                sql`${stockLedgerEntries.unitCost} is not null`,
              ),
            )
            .orderBy(desc(stockLedgerEntries.postingDate), desc(stockLedgerEntries.createdAt))
        : [];

    // Fallback item unit costs from active itemRateVersions if stockLedgerEntries.unitCost is null
    const itemIdsNeedingRate = [
      ...new Set([
        ...siteConsumptionEntries.filter((e) => !e.unitCost).map((e) => e.itemId),
        ...mirItemIds,
      ]),
    ];
    const fallbackRates =
      itemIdsNeedingRate.length > 0
        ? await executor
            .select({
              itemId: items.id,
              supplyRate: itemRateVersions.supplyRate,
              labourRate: itemRateVersions.labourRate,
              miscellaneousRate: itemRateVersions.miscellaneousRate,
            })
            .from(items)
            .innerJoin(itemRateVersions, eq(itemRateVersions.itemId, items.id))
            .where(
              and(
                eq(items.companyId, companyId),
                inArray(items.id, itemIdsNeedingRate),
              ),
            )
            .orderBy(desc(itemRateVersions.effectiveFrom))
        : [];

    return {
      projectInvoices,
      projectCreditNotes,
      projectReceipts,
      projectPos,
      projectVendorBills,
      projectPettyExpenses,
      siteConsumptionEntries,
      fallbackRates,
      billableMilestones,
      settledRtvs,
      acceptedQuotationLines,
      projectPoLines,
      projectMirLines,
      mirLedgerCosts,
    };
  }

  // --- Tally Export ---

  async collectRecordsForTallyExport(
    companyId: string,
    dateFrom: string,
    dateTo: string,
    executor: TxOrDb = this.database,
  ) {
    const [invRows, cnRows, rcpRows, vbRows, vpRows] = await Promise.all([
      executor
        .select({
          invoiceNumber: invoices.invoiceNumber,
          invoiceDate: invoices.invoiceDate,
          dueDate: invoices.dueDate,
          projectNumber: sql<string>`coalesce(${projects.projectNumber}, ${amcContracts.amcNumber}, 'AMC')`,
          customerName: customers.displayName,
          customerLegalName: customers.legalName,
          customerGstin: customers.gstin,
          currency: invoices.currency,
          subtotal: invoices.subtotal,
          discountAmount: invoices.discountAmount,
          taxAmount: invoices.taxAmount,
          retentionAmount: invoices.retentionAmount,
          roundingAdjustment: invoices.roundingAdjustment,
          grandTotal: invoices.grandTotal,
          status: invoices.status,
        })
        .from(invoices)
        .leftJoin(projects, eq(projects.id, invoices.projectId))
        .leftJoin(amcContracts, eq(amcContracts.id, invoices.amcContractId))
        .innerJoin(customers, eq(customers.id, invoices.customerId))
        .where(
          and(
            eq(invoices.companyId, companyId),
            inArray(invoices.status, ['issued', 'partially_paid', 'paid']),
            gte(invoices.invoiceDate, dateFrom),
            lte(invoices.invoiceDate, dateTo),
          ),
        )
        .orderBy(asc(invoices.invoiceDate), asc(invoices.invoiceNumber)),
      executor
        .select({
          creditNoteNumber: creditNotes.creditNoteNumber,
          creditDate: creditNotes.creditDate,
          invoiceNumber: invoices.invoiceNumber,
          projectNumber: sql<string>`coalesce(${projects.projectNumber}, ${amcContracts.amcNumber}, 'AMC')`,
          customerName: customers.displayName,
          reason: creditNotes.reason,
          subtotal: creditNotes.subtotal,
          taxAmount: creditNotes.taxAmount,
          totalAmount: creditNotes.totalAmount,
        })
        .from(creditNotes)
        .innerJoin(invoices, eq(invoices.id, creditNotes.invoiceId))
        .leftJoin(projects, eq(projects.id, creditNotes.projectId))
        .leftJoin(amcContracts, eq(amcContracts.id, creditNotes.amcContractId))
        .innerJoin(customers, eq(customers.id, creditNotes.customerId))
        .where(
          and(
            eq(creditNotes.companyId, companyId),
            eq(creditNotes.status, 'issued'),
            gte(creditNotes.creditDate, dateFrom),
            lte(creditNotes.creditDate, dateTo),
          ),
        )
        .orderBy(asc(creditNotes.creditDate), asc(creditNotes.creditNoteNumber)),
      executor
        .select({
          receiptNumber: receipts.receiptNumber,
          receiptDate: receipts.receiptDate,
          projectNumber: sql<string>`coalesce(${projects.projectNumber}, ${amcContracts.amcNumber}, 'AMC')`,
          customerName: customers.displayName,
          paymentMethod: receipts.paymentMethod,
          paymentBucket: receipts.paymentBucket,
          amount: receipts.amount,
          allocatedAmount: receipts.allocatedAmount,
          unallocatedAmount: receipts.unallocatedAmount,
          referenceNumber: receipts.referenceNumber,
        })
        .from(receipts)
        .leftJoin(projects, eq(projects.id, receipts.projectId))
        .leftJoin(amcContracts, eq(amcContracts.id, receipts.amcContractId))
        .innerJoin(customers, eq(customers.id, receipts.customerId))
        .where(
          and(
            eq(receipts.companyId, companyId),
            eq(receipts.status, 'verified'),
            gte(receipts.receiptDate, dateFrom),
            lte(receipts.receiptDate, dateTo),
          ),
        )
        .orderBy(asc(receipts.receiptDate), asc(receipts.receiptNumber)),
      executor
        .select({
          billEntryNumber: vendorBills.billEntryNumber,
          vendorInvoiceNumber: vendorBills.vendorInvoiceNumber,
          billDate: vendorBills.billDate,
          dueDate: vendorBills.dueDate,
          vendorName: vendors.displayName,
          vendorGstin: vendors.gstin,
          poNumber: purchaseOrders.poNumber,
          projectNumber: projects.projectNumber,
          subtotal: vendorBills.subtotal,
          taxAmount: vendorBills.taxAmount,
          deductionAmount: vendorBills.deductionAmount,
          grandTotal: vendorBills.grandTotal,
          matchStatus: vendorBills.matchStatus,
        })
        .from(vendorBills)
        .innerJoin(vendors, eq(vendors.id, vendorBills.vendorId))
        .innerJoin(purchaseOrders, eq(purchaseOrders.id, vendorBills.purchaseOrderId))
        .leftJoin(projects, eq(projects.id, vendorBills.projectId))
        .where(
          and(
            eq(vendorBills.companyId, companyId),
            inArray(vendorBills.status, ['approved', 'partially_paid', 'paid']),
            gte(vendorBills.billDate, dateFrom),
            lte(vendorBills.billDate, dateTo),
          ),
        )
        .orderBy(asc(vendorBills.billDate), asc(vendorBills.billEntryNumber)),
      executor
        .select({
          paymentNumber: vendorPayments.paymentNumber,
          paymentDate: vendorPayments.paymentDate,
          billEntryNumber: vendorBills.billEntryNumber,
          vendorInvoiceNumber: vendorBills.vendorInvoiceNumber,
          vendorName: vendors.displayName,
          paymentMethod: vendorPayments.paymentMethod,
          amount: vendorPayments.amount,
          referenceNumber: vendorPayments.referenceNumber,
        })
        .from(vendorPayments)
        .innerJoin(vendorBills, eq(vendorBills.id, vendorPayments.vendorBillId))
        .innerJoin(vendors, eq(vendors.id, vendorPayments.vendorId))
        .where(
          and(
            eq(vendorPayments.companyId, companyId),
            eq(vendorPayments.status, 'verified'),
            gte(vendorPayments.paymentDate, dateFrom),
            lte(vendorPayments.paymentDate, dateTo),
          ),
        )
        .orderBy(asc(vendorPayments.paymentDate), asc(vendorPayments.paymentNumber)),
    ]);

    return {
      invoices: invRows,
      creditNotes: cnRows,
      receipts: rcpRows,
      vendorBills: vbRows,
      vendorPayments: vpRows,
    };
  }

  async createExportRun(
    values: typeof accountingExportRuns.$inferInsert,
    executor: TxOrDb = this.database,
  ) {
    const [row] = await executor.insert(accountingExportRuns).values(values).returning();
    return row!;
  }

  async listExportRuns(
    companyId: string,
    limit: number,
    offset: number,
    executor: TxOrDb = this.database,
  ) {
    const [itemsList, totals] = await Promise.all([
      executor
        .select({
          id: accountingExportRuns.id,
          exportNumber: accountingExportRuns.exportNumber,
          dateFrom: accountingExportRuns.dateFrom,
          dateTo: accountingExportRuns.dateTo,
          exportFormat: accountingExportRuns.exportFormat,
          recordCountsJson: accountingExportRuns.recordCountsJson,
          fileChecksumSha256: accountingExportRuns.fileChecksumSha256,
          generatedByUserId: accountingExportRuns.generatedByUserId,
          generatedByName: users.name,
          createdAt: accountingExportRuns.createdAt,
        })
        .from(accountingExportRuns)
        .innerJoin(users, eq(users.id, accountingExportRuns.generatedByUserId))
        .where(eq(accountingExportRuns.companyId, companyId))
        .orderBy(desc(accountingExportRuns.createdAt))
        .limit(limit)
        .offset(offset),
      executor
        .select({ value: count() })
        .from(accountingExportRuns)
        .where(eq(accountingExportRuns.companyId, companyId)),
    ]);
    return { items: itemsList, total: Number(totals[0]?.value ?? 0) };
  }

  async findExportRunById(
    companyId: string,
    exportId: string,
    executor: TxOrDb = this.database,
  ) {
    const [row] = await executor
      .select()
      .from(accountingExportRuns)
      .where(and(eq(accountingExportRuns.companyId, companyId), eq(accountingExportRuns.id, exportId)))
      .limit(1);
    return row ?? null;
  }

  async appendAuditEvent(
    data: {
      companyId: string;
      actorUserId: string;
      action: string;
      targetType: string;
      targetId: string;
      requestId: string;
      metadata: Record<string, unknown>;
    },
    executor: TxOrDb = this.database,
  ) {
    await recordAuditEvent(executor, data);
  }

  async enqueueOutboxEvent(
    data: {
      companyId: string;
      type: string;
      dedupKey: string;
      payload: Record<string, unknown>;
    },
    executor: TxOrDb = this.database,
  ) {
    await executor
      .insert(outboxJobs)
      .values({
        companyId: data.companyId,
        type: data.type,
        dedupKey: data.dedupKey,
        payload: data.payload,
        status: 'pending',
      })
      .onConflictDoNothing();
  }
}
