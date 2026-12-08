import {
  and,
  asc,
  count,
  desc,
  eq,
  inArray,
  isNull,
  lte,
  or,
  sql,
} from 'drizzle-orm';
import { db, type DatabaseExecutor } from '../../infrastructure/database/db.js';
import { isModuleEnabled } from '../../core/http/moduleGate.js';
import { recordAuditEvent } from '../platform/auditWriter.js';
import { getBusinessDayString } from '../platform/platform.businessDays.js';
import {
  amcBillingSchedules,
  amcContracts,
  amcInstalledAssets,
  amcServiceTickets,
  amcSpareConsumptions,
  amcVisits,
  boqLines,
  brands,
  companies,
  customerContacts,
  customers,
  documentCounters,
  itemBrandOfferings,
  itemCategories,
  itemFamilies,
  itemRateVersions,
  items,
  leadPurposes,
  marketSectors,
  notifications,
  outboxJobs,
  projectCommercialBaselines,
  projectHandoverRecords,
  projects,
  qualityChecklistTemplates,
  quotationLines,
  serviceCategories,
  sites,
  stockBalances,
  stockLedgerEntries,
  stockLocations,
  units,
  users,
  warehouses,
} from '../../infrastructure/database/schema/index.js';

export type TxOrDb = DatabaseExecutor;

function addDaysIsoUtc(dateStr: string, days: number) {
  const dt = new Date(`${dateStr}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

export class AmcRepository {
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
    padDigits = 5,
    executor: TxOrDb = this.database,
  ): Promise<string> {
    const year = new Date().getFullYear();
    const periodKey = String(year);
    const now = new Date();
    const [counter] = await executor
      .insert(documentCounters)
      .values({ companyId, documentType, periodKey, nextValue: 2, updatedAt: now })
      .onConflictDoUpdate({
        target: [
          documentCounters.companyId,
          documentCounters.documentType,
          documentCounters.periodKey,
        ],
        set: {
          nextValue: sql`${documentCounters.nextValue} + 1`,
          updatedAt: now,
        },
      })
      .returning({
        allocated: sql<number>`${documentCounters.nextValue} - 1`,
      });

    const seq = Number(counter?.allocated ?? 1);
    return `${prefix}-${year}-${String(seq).padStart(padDigits, '0')}`;
  }

  async checkUserContractAccess(
    companyId: string,
    userId: string,
    contractId: string,
    executor: TxOrDb = this.database,
  ): Promise<boolean> {
    const [direct] = await executor
      .select({ id: amcContracts.id })
      .from(amcContracts)
      .where(
        and(
          eq(amcContracts.companyId, companyId),
          eq(amcContracts.id, contractId),
          or(
            eq(amcContracts.assignedManagerUserId, userId),
            eq(amcContracts.defaultTechnicianUserId, userId),
            eq(amcContracts.createdByUserId, userId),
          ),
        ),
      )
      .limit(1);
    if (direct) return true;

    const [visitMatch] = await executor
      .select({ id: amcVisits.id })
      .from(amcVisits)
      .where(
        and(
          eq(amcVisits.companyId, companyId),
          eq(amcVisits.amcContractId, contractId),
          eq(amcVisits.assignedTechnicianUserId, userId),
        ),
      )
      .limit(1);
    if (visitMatch) return true;

    const [ticketMatch] = await executor
      .select({ id: amcServiceTickets.id })
      .from(amcServiceTickets)
      .where(
        and(
          eq(amcServiceTickets.companyId, companyId),
          eq(amcServiceTickets.amcContractId, contractId),
          eq(amcServiceTickets.assignedTechnicianUserId, userId),
        ),
      )
      .limit(1);
    return Boolean(ticketMatch);
  }

  async listAllowedContractIds(
    companyId: string,
    userId: string,
    executor: TxOrDb = this.database,
  ): Promise<string[]> {
    const [directRows, visitRows, ticketRows] = await Promise.all([
      executor
        .select({ id: amcContracts.id })
        .from(amcContracts)
        .where(
          and(
            eq(amcContracts.companyId, companyId),
            or(
              eq(amcContracts.assignedManagerUserId, userId),
              eq(amcContracts.defaultTechnicianUserId, userId),
              eq(amcContracts.createdByUserId, userId),
            ),
          ),
        ),
      executor
        .select({ id: amcVisits.amcContractId })
        .from(amcVisits)
        .where(
          and(
            eq(amcVisits.companyId, companyId),
            eq(amcVisits.assignedTechnicianUserId, userId),
          ),
        ),
      executor
        .select({ id: amcServiceTickets.amcContractId })
        .from(amcServiceTickets)
        .where(
          and(
            eq(amcServiceTickets.companyId, companyId),
            eq(amcServiceTickets.assignedTechnicianUserId, userId),
          ),
        ),
    ]);
    return Array.from(
      new Set([
        ...directRows.map((r) => r.id),
        ...visitRows.map((r) => r.id),
        ...ticketRows.map((r) => r.id),
      ]),
    );
  }

  async listLookups(companyId: string, executor: TxOrDb = this.database) {
    const [
      customerList,
      siteList,
      warehouseList,
      itemList,
      offeringList,
      templateList,
      userList,
      completedProjects,
    ] = await Promise.all([
      executor
        .select({
          id: customers.id,
          displayName: customers.displayName,
          legalName: customers.legalName,
          gstin: customers.gstin,
        })
        .from(customers)
        .where(and(eq(customers.companyId, companyId), eq(customers.status, 'active')))
        .orderBy(asc(customers.displayName)),
      executor
        .select({
          id: sites.id,
          customerId: sites.customerId,
          name: sites.name,
          address: sql<string>`concat_ws(', ', ${sites.addressLine1}, ${sites.city}, ${sites.state})`,
        })
        .from(sites)
        .where(and(eq(sites.companyId, companyId), eq(sites.status, 'active')))
        .orderBy(asc(sites.name)),
      executor
        .select({
          id: warehouses.id,
          code: warehouses.code,
          name: warehouses.name,
          warehouseType: warehouses.warehouseType,
        })
        .from(warehouses)
        .where(and(eq(warehouses.companyId, companyId), eq(warehouses.isActive, 1)))
        .orderBy(asc(warehouses.name)),
      executor
        .select({
          id: items.id,
          code: items.code,
          name: items.name,
          unitSymbol: units.symbol,
          categoryName: itemCategories.name,
          categoryCode: itemCategories.code,
        })
        .from(items)
        .innerJoin(units, eq(units.id, items.unitId))
        .innerJoin(itemFamilies, eq(itemFamilies.id, items.familyId))
        .innerJoin(itemCategories, eq(itemCategories.id, itemFamilies.categoryId))
        .where(and(eq(items.companyId, companyId), eq(items.status, 'active')))
        .orderBy(asc(items.code)),
      executor
        .select({
          id: itemBrandOfferings.id,
          itemId: itemBrandOfferings.itemId,
          make: brands.name,
          modelLabel: itemBrandOfferings.manufacturerModel,
          isDefault: itemBrandOfferings.isPreferred,
        })
        .from(itemBrandOfferings)
        .leftJoin(brands, eq(brands.id, itemBrandOfferings.brandId))
        .where(
          and(
            eq(itemBrandOfferings.companyId, companyId),
            eq(itemBrandOfferings.status, 'active'),
          ),
        )
        .orderBy(desc(itemBrandOfferings.isPreferred), asc(itemBrandOfferings.manufacturerModel)),
      executor
        .select({
          id: qualityChecklistTemplates.id,
          code: qualityChecklistTemplates.code,
          title: qualityChecklistTemplates.title,
          category: qualityChecklistTemplates.category,
          items: qualityChecklistTemplates.items,
        })
        .from(qualityChecklistTemplates)
        .where(
          and(
            eq(qualityChecklistTemplates.companyId, companyId),
            eq(qualityChecklistTemplates.isActive, true),
          ),
        )
        .orderBy(asc(qualityChecklistTemplates.code)),
      executor
        .select({
          id: users.id,
          name: users.name,
          email: users.email,
          employeeCode: users.employeeCode,
        })
        .from(users)
        .where(and(eq(users.companyId, companyId), eq(users.status, 'active')))
        .orderBy(asc(users.name)),
      executor
        .select({
          id: projects.id,
          projectNumber: projects.projectNumber,
          title: projects.title,
          customerId: projects.customerId,
          siteId: projects.siteId,
          handoverStatus: projectHandoverRecords.status,
          operationalCompletedAt: projectHandoverRecords.operationalCompletionDate,
        })
        .from(projects)
        .innerJoin(
          projectHandoverRecords,
          eq(projectHandoverRecords.projectId, projects.id),
        )
        .where(
          and(
            eq(projects.companyId, companyId),
            or(
              inArray(projectHandoverRecords.status, [
                'operationally_complete',
                'closed',
              ]),
              sql`${projectHandoverRecords.operationalCompletionDate} is not null`,
            ),
          ),
        )
        .orderBy(desc(projects.createdAt)),
    ]);

    return {
      customers: customerList,
      sites: siteList,
      warehouses: warehouseList,
      items: itemList,
      brandOfferings: offeringList,
      checklistTemplates: templateList,
      users: userList,
      completedProjects,
    };
  }

  async findCustomerAndSite(
    companyId: string,
    customerId: string,
    siteId: string,
    executor: TxOrDb = this.database,
  ) {
    const [row] = await executor
      .select({
        customerId: customers.id,
        customerDisplayName: customers.displayName,
        customerStatus: customers.status,
        siteId: sites.id,
        siteName: sites.name,
        siteStatus: sites.status,
        siteAddress: sql<string>`concat_ws(', ', ${sites.addressLine1}, ${sites.city}, ${sites.state})`,
      })
      .from(customers)
      .innerJoin(sites, eq(sites.customerId, customers.id))
      .where(
        and(
          eq(customers.companyId, companyId),
          eq(customers.id, customerId),
          eq(sites.companyId, companyId),
          eq(sites.id, siteId),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  async findProjectHandoverImportSource(
    companyId: string,
    projectId: string,
    executor: TxOrDb = this.database,
  ) {
    const [project] = await executor
      .select({
        id: projects.id,
        projectNumber: projects.projectNumber,
        title: projects.title,
        customerId: projects.customerId,
        siteId: projects.siteId,
        handoverStatus: projectHandoverRecords.status,
        operationalCompletedAt: projectHandoverRecords.operationalCompletionDate,
        quotationRevisionId: projectCommercialBaselines.quotationRevisionId,
      })
      .from(projects)
      .leftJoin(
        projectHandoverRecords,
        eq(projectHandoverRecords.projectId, projects.id),
      )
      .leftJoin(
        projectCommercialBaselines,
        eq(projectCommercialBaselines.projectId, projects.id),
      )
      .where(and(eq(projects.companyId, companyId), eq(projects.id, projectId)))
      .limit(1);
    if (!project) return null;

    const quoteLines = project.quotationRevisionId
      ? await executor
          .select({
            itemId: boqLines.itemId,
            itemName: quotationLines.itemNameSnapshot,
            makeSnapshot: quotationLines.brandNameSnapshot,
            modelSnapshot: quotationLines.manufacturerModelSnapshot,
            quantity: quotationLines.quantity,
            categoryCode: itemCategories.code,
            categoryName: itemCategories.name,
          })
          .from(quotationLines)
          .innerJoin(boqLines, eq(boqLines.id, quotationLines.boqLineId))
          .leftJoin(items, eq(items.id, boqLines.itemId))
          .leftJoin(itemFamilies, eq(itemFamilies.id, items.familyId))
          .leftJoin(itemCategories, eq(itemCategories.id, itemFamilies.categoryId))
          .where(
            and(
              eq(quotationLines.companyId, companyId),
              eq(quotationLines.quotationRevisionId, project.quotationRevisionId),
            ),
          )
          .orderBy(asc(quotationLines.lineNumber))
      : [];

    return { project, quoteLines };
  }

  async findActiveUser(
    companyId: string,
    userId: string,
    executor: TxOrDb = this.database,
  ) {
    const [row] = await executor
      .select({ id: users.id, name: users.name, email: users.email })
      .from(users)
      .where(
        and(
          eq(users.companyId, companyId),
          eq(users.id, userId),
          eq(users.status, 'active'),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  async listContracts(
    companyId: string,
    input: {
      status?: typeof amcContracts.$inferSelect.status;
      contractType?: typeof amcContracts.$inferSelect.contractType;
      customerId?: string;
      sourceProjectId?: string;
      search?: string;
      allowedContractIds?: string[] | null;
      limit: number;
      offset: number;
      sort: string;
      direction: 'asc' | 'desc';
    },
    executor: TxOrDb = this.database,
  ) {
    const filters: any[] = [eq(amcContracts.companyId, companyId)];
    if (input.status) filters.push(eq(amcContracts.status, input.status));
    if (input.contractType) {
      filters.push(eq(amcContracts.contractType, input.contractType));
    }
    if (input.customerId) {
      filters.push(eq(amcContracts.customerId, input.customerId));
    }
    if (input.sourceProjectId) {
      filters.push(eq(amcContracts.sourceProjectId, input.sourceProjectId));
    }
    if (input.allowedContractIds !== undefined && input.allowedContractIds !== null) {
      if (input.allowedContractIds.length === 0) return { items: [], total: 0 };
      filters.push(inArray(amcContracts.id, input.allowedContractIds));
    }
    if (input.search) {
      filters.push(
        or(
          sql`${amcContracts.amcNumber} ilike ${`%${input.search}%`}`,
          sql`${customers.displayName} ilike ${`%${input.search}%`}`,
          sql`${sites.name} ilike ${`%${input.search}%`}`,
        )!,
      );
    }

    const where = and(...filters);
    const sortCol =
      input.sort === 'amcNumber'
        ? amcContracts.amcNumber
        : input.sort === 'endDate'
          ? amcContracts.endDate
          : input.sort === 'startDate'
            ? amcContracts.startDate
            : input.sort === 'contractValue'
              ? amcContracts.contractValue
              : input.sort === 'status'
                ? amcContracts.status
                : amcContracts.createdAt;
    const order = input.direction === 'asc' ? asc(sortCol) : desc(sortCol);

    const baseQuery = () =>
      executor
        .select({
          id: amcContracts.id,
          amcNumber: amcContracts.amcNumber,
          customerId: amcContracts.customerId,
          customerName: customers.displayName,
          siteId: amcContracts.siteId,
          siteName: sites.name,
          sourceProjectId: amcContracts.sourceProjectId,
          sourceProjectNumber: projects.projectNumber,
          renewedFromAmcId: amcContracts.renewedFromAmcId,
          contractType: amcContracts.contractType,
          status: amcContracts.status,
          startDate: amcContracts.startDate,
          endDate: amcContracts.endDate,
          visitFrequency: amcContracts.visitFrequency,
          billingFrequency: amcContracts.billingFrequency,
          contractValue: amcContracts.contractValue,
          currency: amcContracts.currency,
          assignedManagerUserId: amcContracts.assignedManagerUserId,
          defaultTechnicianUserId: amcContracts.defaultTechnicianUserId,
          rowVersion: amcContracts.rowVersion,
          createdAt: amcContracts.createdAt,
        })
        .from(amcContracts)
        .innerJoin(customers, eq(customers.id, amcContracts.customerId))
        .innerJoin(sites, eq(sites.id, amcContracts.siteId))
        .leftJoin(projects, eq(projects.id, amcContracts.sourceProjectId));

    const [itemsList, totals] = await Promise.all([
      baseQuery()
        .where(where)
        .orderBy(order, asc(amcContracts.id))
        .limit(input.limit)
        .offset(input.offset),
      executor
        .select({ value: count() })
        .from(amcContracts)
        .innerJoin(customers, eq(customers.id, amcContracts.customerId))
        .innerJoin(sites, eq(sites.id, amcContracts.siteId))
        .where(where),
    ]);
    return { items: itemsList, total: Number(totals[0]?.value ?? 0) };
  }

  async findContractById(
    companyId: string,
    contractId: string,
    executor: TxOrDb = this.database,
    lock = false,
  ) {
    const query = executor
      .select()
      .from(amcContracts)
      .where(
        and(eq(amcContracts.companyId, companyId), eq(amcContracts.id, contractId)),
      )
      .limit(1);
    const [row] = await (lock && typeof (query as any).for === 'function'
      ? (query as any).for('update')
      : query);
    return row ?? null;
  }

  async findContractByNumber(
    companyId: string,
    amcNumber: string,
    executor: TxOrDb = this.database,
    lock = false,
  ) {
    const query = executor
      .select()
      .from(amcContracts)
      .where(
        and(eq(amcContracts.companyId, companyId), eq(amcContracts.amcNumber, amcNumber)),
      )
      .limit(1);
    const [row] = await (lock && typeof (query as any).for === 'function'
      ? (query as any).for('update')
      : query);
    return row ?? null;
  }

  async findContractDetail(
    companyId: string,
    contractId: string,
    executor: TxOrDb = this.database,
  ) {
    const [header] = await executor
      .select({
        contract: amcContracts,
        customerDisplayName: customers.displayName,
        customerLegalName: customers.legalName,
        customerGstin: customers.gstin,
        siteName: sites.name,
        siteAddress: sql<string>`concat_ws(', ', ${sites.addressLine1}, ${sites.city}, ${sites.state})`,
        sourceProjectNumber: projects.projectNumber,
        sourceProjectTitle: projects.title,
        companyName: companies.name,
        managerName: users.name,
      })
      .from(amcContracts)
      .innerJoin(customers, eq(customers.id, amcContracts.customerId))
      .innerJoin(sites, eq(sites.id, amcContracts.siteId))
      .innerJoin(companies, eq(companies.id, amcContracts.companyId))
      .innerJoin(users, eq(users.id, amcContracts.assignedManagerUserId))
      .leftJoin(projects, eq(projects.id, amcContracts.sourceProjectId))
      .where(
        and(eq(amcContracts.companyId, companyId), eq(amcContracts.id, contractId)),
      )
      .limit(1);
    if (!header) return null;

    const techRow = header.contract.defaultTechnicianUserId
      ? (
          await executor
            .select({ name: users.name })
            .from(users)
            .where(eq(users.id, header.contract.defaultTechnicianUserId))
            .limit(1)
        )[0]
      : null;

    const [assets, schedules, visits, tickets, spares] = await Promise.all([
      executor
        .select({
          asset: amcInstalledAssets,
          itemCode: items.code,
          itemName: items.name,
        })
        .from(amcInstalledAssets)
        .leftJoin(items, eq(items.id, amcInstalledAssets.itemId))
        .where(
          and(
            eq(amcInstalledAssets.companyId, companyId),
            eq(amcInstalledAssets.amcContractId, contractId),
          ),
        )
        .orderBy(asc(amcInstalledAssets.createdAt)),
      executor
        .select()
        .from(amcBillingSchedules)
        .where(
          and(
            eq(amcBillingSchedules.companyId, companyId),
            eq(amcBillingSchedules.amcContractId, contractId),
          ),
        )
        .orderBy(asc(amcBillingSchedules.installmentNumber)),
      executor
        .select({
          visit: amcVisits,
          technicianName: users.name,
        })
        .from(amcVisits)
        .leftJoin(users, eq(users.id, amcVisits.assignedTechnicianUserId))
        .where(
          and(
            eq(amcVisits.companyId, companyId),
            eq(amcVisits.amcContractId, contractId),
          ),
        )
        .orderBy(asc(amcVisits.scheduledDate), asc(amcVisits.visitNumber)),
      executor
        .select({
          ticket: amcServiceTickets,
          assetName: amcInstalledAssets.assetName,
          technicianName: users.name,
        })
        .from(amcServiceTickets)
        .leftJoin(
          amcInstalledAssets,
          eq(amcInstalledAssets.id, amcServiceTickets.assetId),
        )
        .leftJoin(users, eq(users.id, amcServiceTickets.assignedTechnicianUserId))
        .where(
          and(
            eq(amcServiceTickets.companyId, companyId),
            eq(amcServiceTickets.amcContractId, contractId),
          ),
        )
        .orderBy(desc(amcServiceTickets.reportedAt)),
      executor
        .select({
          spare: amcSpareConsumptions,
          itemCode: items.code,
          itemName: items.name,
          unitSymbol: units.symbol,
          warehouseName: warehouses.name,
        })
        .from(amcSpareConsumptions)
        .innerJoin(items, eq(items.id, amcSpareConsumptions.itemId))
        .innerJoin(units, eq(units.id, items.unitId))
        .innerJoin(warehouses, eq(warehouses.id, amcSpareConsumptions.warehouseId))
        .where(
          and(
            eq(amcSpareConsumptions.companyId, companyId),
            eq(amcSpareConsumptions.amcContractId, contractId),
          ),
        )
        .orderBy(desc(amcSpareConsumptions.createdAt)),
    ]);

    return {
      ...header.contract,
      customerDisplayName: header.customerDisplayName,
      customerLegalName: header.customerLegalName,
      customerGstin: header.customerGstin,
      siteName: header.siteName,
      siteAddress: header.siteAddress,
      sourceProjectNumber: header.sourceProjectNumber,
      sourceProjectTitle: header.sourceProjectTitle,
      companyName: header.companyName,
      managerName: header.managerName,
      defaultTechnicianName: techRow?.name ?? null,
      assets: assets.map((a) => ({
        ...a.asset,
        itemCode: a.itemCode,
        itemName: a.itemName,
      })),
      billingSchedules: schedules,
      visits: visits.map(({ visit, technicianName }) => {
        const { photoStorageNamesJson, reportPdfStorageName, ...safe } = visit;
        return {
          ...safe,
          technicianName,
          hasPdf: Boolean(reportPdfStorageName),
          photos: (photoStorageNamesJson ?? []).map((p, idx) => ({
            index: idx,
            originalName: p.originalName,
            mimeType: p.mimeType,
            sizeBytes: p.sizeBytes,
          })),
        };
      }),
      tickets: tickets.map((t) => ({
        ...t.ticket,
        assetName: t.assetName,
        technicianName: t.technicianName,
      })),
      spares: spares.map((s) => ({
        ...s.spare,
        itemCode: s.itemCode,
        itemName: s.itemName,
        unitSymbol: s.unitSymbol,
        warehouseName: s.warehouseName,
      })),
    };
  }

  async createContract(
    data: typeof amcContracts.$inferInsert,
    executor: TxOrDb = this.database,
  ) {
    const [row] = await executor.insert(amcContracts).values(data).returning();
    return row!;
  }

  async updateContract(
    companyId: string,
    contractId: string,
    patch: Partial<typeof amcContracts.$inferInsert>,
    expectedVersion?: number,
    executor: TxOrDb = this.database,
  ) {
    const filters: any[] = [
      eq(amcContracts.companyId, companyId),
      eq(amcContracts.id, contractId),
    ];
    if (expectedVersion !== undefined) {
      filters.push(eq(amcContracts.rowVersion, expectedVersion));
    }
    const [row] = await executor
      .update(amcContracts)
      .set({
        ...patch,
        rowVersion: sql`${amcContracts.rowVersion} + 1`,
        updatedAt: new Date(),
      })
      .where(and(...filters))
      .returning();
    return row ?? null;
  }

  async listAssets(
    companyId: string,
    contractId: string,
    executor: TxOrDb = this.database,
  ) {
    return executor
      .select()
      .from(amcInstalledAssets)
      .where(
        and(
          eq(amcInstalledAssets.companyId, companyId),
          eq(amcInstalledAssets.amcContractId, contractId),
        ),
      )
      .orderBy(asc(amcInstalledAssets.createdAt));
  }

  async createAssets(
    rows: Array<typeof amcInstalledAssets.$inferInsert>,
    executor: TxOrDb = this.database,
  ) {
    if (rows.length === 0) return [];
    return executor.insert(amcInstalledAssets).values(rows).returning();
  }

  async updateAsset(
    companyId: string,
    contractId: string,
    assetId: string,
    patch: Partial<typeof amcInstalledAssets.$inferInsert>,
    executor: TxOrDb = this.database,
  ) {
    const [row] = await executor
      .update(amcInstalledAssets)
      .set({ ...patch, updatedAt: new Date() })
      .where(
        and(
          eq(amcInstalledAssets.companyId, companyId),
          eq(amcInstalledAssets.amcContractId, contractId),
          eq(amcInstalledAssets.id, assetId),
        ),
      )
      .returning();
    return row ?? null;
  }

  async insertBillingSchedules(
    rows: Array<typeof amcBillingSchedules.$inferInsert>,
    executor: TxOrDb = this.database,
  ) {
    if (rows.length === 0) return [];
    return executor.insert(amcBillingSchedules).values(rows).returning();
  }

  async insertVisits(
    rows: Array<typeof amcVisits.$inferInsert>,
    executor: TxOrDb = this.database,
  ) {
    if (rows.length === 0) return [];
    return executor.insert(amcVisits).values(rows).returning();
  }

  async listVisits(
    companyId: string,
    input: {
      amcContractId?: string;
      status?: typeof amcVisits.$inferSelect.status;
      technicianUserId?: string;
      search?: string;
      allowedContractIds?: string[] | null;
      limit: number;
      offset: number;
      sort: string;
      direction: 'asc' | 'desc';
    },
    executor: TxOrDb = this.database,
  ) {
    const filters: any[] = [eq(amcVisits.companyId, companyId)];
    if (input.amcContractId) {
      filters.push(eq(amcVisits.amcContractId, input.amcContractId));
    }
    if (input.status) filters.push(eq(amcVisits.status, input.status));
    if (input.technicianUserId) {
      filters.push(eq(amcVisits.assignedTechnicianUserId, input.technicianUserId));
    }
    if (input.allowedContractIds !== undefined && input.allowedContractIds !== null) {
      if (input.allowedContractIds.length === 0) return { items: [], total: 0 };
      filters.push(inArray(amcVisits.amcContractId, input.allowedContractIds));
    }
    if (input.search) {
      filters.push(
        or(
          sql`${amcVisits.visitNumber} ilike ${`%${input.search}%`}`,
          sql`${amcContracts.amcNumber} ilike ${`%${input.search}%`}`,
          sql`${customers.displayName} ilike ${`%${input.search}%`}`,
        )!,
      );
    }

    const where = and(...filters);
    const sortCol =
      input.sort === 'visitNumber'
        ? amcVisits.visitNumber
        : input.sort === 'status'
          ? amcVisits.status
          : amcVisits.scheduledDate;
    const order = input.direction === 'asc' ? asc(sortCol) : desc(sortCol);

    const baseQuery = () =>
      executor
        .select({
          id: amcVisits.id,
          visitNumber: amcVisits.visitNumber,
          amcContractId: amcVisits.amcContractId,
          amcNumber: amcContracts.amcNumber,
          contractType: amcContracts.contractType,
          customerName: customers.displayName,
          siteName: sites.name,
          scheduledDate: amcVisits.scheduledDate,
          actualVisitDate: amcVisits.actualVisitDate,
          assignedTechnicianUserId: amcVisits.assignedTechnicianUserId,
          technicianName: users.name,
          status: amcVisits.status,
          hasPdf: sql<boolean>`${amcVisits.reportPdfStorageName} is not null`,
          rowVersion: amcVisits.rowVersion,
          createdAt: amcVisits.createdAt,
        })
        .from(amcVisits)
        .innerJoin(amcContracts, eq(amcContracts.id, amcVisits.amcContractId))
        .innerJoin(customers, eq(customers.id, amcContracts.customerId))
        .innerJoin(sites, eq(sites.id, amcContracts.siteId))
        .leftJoin(users, eq(users.id, amcVisits.assignedTechnicianUserId));

    const [itemsList, totals] = await Promise.all([
      baseQuery()
        .where(where)
        .orderBy(order, asc(amcVisits.id))
        .limit(input.limit)
        .offset(input.offset),
      executor
        .select({ value: count() })
        .from(amcVisits)
        .innerJoin(amcContracts, eq(amcContracts.id, amcVisits.amcContractId))
        .innerJoin(customers, eq(customers.id, amcContracts.customerId))
        .where(where),
    ]);
    return { items: itemsList, total: Number(totals[0]?.value ?? 0) };
  }

  async findVisitById(
    companyId: string,
    visitId: string,
    executor: TxOrDb = this.database,
    lock = false,
  ) {
    const query = executor
      .select()
      .from(amcVisits)
      .where(and(eq(amcVisits.companyId, companyId), eq(amcVisits.id, visitId)))
      .limit(1);
    const [row] = await (lock && typeof (query as any).for === 'function'
      ? (query as any).for('update')
      : query);
    return row ?? null;
  }

  async findVisitForReport(
    companyId: string,
    visitId: string,
    executor: TxOrDb = this.database,
  ) {
    const [row] = await executor
      .select({
        visit: amcVisits,
        amcNumber: amcContracts.amcNumber,
        contractType: amcContracts.contractType,
        companyName: companies.name,
        customerDisplayName: customers.displayName,
        customerLegalName: customers.legalName,
        customerGstin: customers.gstin,
        siteName: sites.name,
        siteAddress: sql<string>`concat_ws(', ', ${sites.addressLine1}, ${sites.city}, ${sites.state})`,
        technicianName: users.name,
      })
      .from(amcVisits)
      .innerJoin(amcContracts, eq(amcContracts.id, amcVisits.amcContractId))
      .innerJoin(companies, eq(companies.id, amcVisits.companyId))
      .innerJoin(customers, eq(customers.id, amcContracts.customerId))
      .innerJoin(sites, eq(sites.id, amcContracts.siteId))
      .leftJoin(users, eq(users.id, amcVisits.assignedTechnicianUserId))
      .where(and(eq(amcVisits.companyId, companyId), eq(amcVisits.id, visitId)))
      .limit(1);
    if (!row) return null;

    const spares = await executor
      .select({
        itemCode: items.code,
        itemName: items.name,
        quantity: amcSpareConsumptions.quantity,
        unitSymbol: units.symbol,
        unitRate: amcSpareConsumptions.unitRate,
        isBillable: amcSpareConsumptions.isBillable,
      })
      .from(amcSpareConsumptions)
      .innerJoin(items, eq(items.id, amcSpareConsumptions.itemId))
      .innerJoin(units, eq(units.id, items.unitId))
      .where(
        and(
          eq(amcSpareConsumptions.companyId, companyId),
          eq(amcSpareConsumptions.visitId, visitId),
        ),
      )
      .orderBy(asc(amcSpareConsumptions.createdAt));

    return { ...row, spares };
  }

  async updateVisit(
    companyId: string,
    visitId: string,
    patch: Partial<typeof amcVisits.$inferInsert>,
    expectedVersion?: number,
    executor: TxOrDb = this.database,
  ) {
    const filters: any[] = [
      eq(amcVisits.companyId, companyId),
      eq(amcVisits.id, visitId),
    ];
    if (expectedVersion !== undefined) {
      filters.push(eq(amcVisits.rowVersion, expectedVersion));
    }
    const [row] = await executor
      .update(amcVisits)
      .set({
        ...patch,
        rowVersion: sql`${amcVisits.rowVersion} + 1`,
        updatedAt: new Date(),
      })
      .where(and(...filters))
      .returning();
    return row ?? null;
  }

  async listTickets(
    companyId: string,
    input: {
      amcContractId?: string;
      status?: typeof amcServiceTickets.$inferSelect.status;
      priority?: typeof amcServiceTickets.$inferSelect.priority;
      search?: string;
      allowedContractIds?: string[] | null;
      limit: number;
      offset: number;
      sort: string;
      direction: 'asc' | 'desc';
    },
    executor: TxOrDb = this.database,
  ) {
    const filters: any[] = [eq(amcServiceTickets.companyId, companyId)];
    if (input.amcContractId) {
      filters.push(eq(amcServiceTickets.amcContractId, input.amcContractId));
    }
    if (input.status) filters.push(eq(amcServiceTickets.status, input.status));
    if (input.priority) {
      filters.push(eq(amcServiceTickets.priority, input.priority));
    }
    if (input.allowedContractIds !== undefined && input.allowedContractIds !== null) {
      if (input.allowedContractIds.length === 0) return { items: [], total: 0 };
      filters.push(
        inArray(amcServiceTickets.amcContractId, input.allowedContractIds),
      );
    }
    if (input.search) {
      filters.push(
        or(
          sql`${amcServiceTickets.ticketNumber} ilike ${`%${input.search}%`}`,
          sql`${amcServiceTickets.issueDescription} ilike ${`%${input.search}%`}`,
          sql`${amcContracts.amcNumber} ilike ${`%${input.search}%`}`,
          sql`${customers.displayName} ilike ${`%${input.search}%`}`,
        )!,
      );
    }

    const where = and(...filters);
    const sortCol =
      input.sort === 'ticketNumber'
        ? amcServiceTickets.ticketNumber
        : input.sort === 'priority'
          ? amcServiceTickets.priority
          : input.sort === 'status'
            ? amcServiceTickets.status
            : amcServiceTickets.reportedAt;
    const order = input.direction === 'asc' ? asc(sortCol) : desc(sortCol);

    const baseQuery = () =>
      executor
        .select({
          id: amcServiceTickets.id,
          ticketNumber: amcServiceTickets.ticketNumber,
          amcContractId: amcServiceTickets.amcContractId,
          amcNumber: amcContracts.amcNumber,
          customerName: customers.displayName,
          siteName: sites.name,
          assetId: amcServiceTickets.assetId,
          assetName: amcInstalledAssets.assetName,
          priority: amcServiceTickets.priority,
          reportedByName: amcServiceTickets.reportedByName,
          reportedAt: amcServiceTickets.reportedAt,
          issueDescription: amcServiceTickets.issueDescription,
          assignedTechnicianUserId: amcServiceTickets.assignedTechnicianUserId,
          technicianName: users.name,
          status: amcServiceTickets.status,
          resolvedAt: amcServiceTickets.resolvedAt,
          closedAt: amcServiceTickets.closedAt,
          rowVersion: amcServiceTickets.rowVersion,
        })
        .from(amcServiceTickets)
        .innerJoin(
          amcContracts,
          eq(amcContracts.id, amcServiceTickets.amcContractId),
        )
        .innerJoin(customers, eq(customers.id, amcContracts.customerId))
        .innerJoin(sites, eq(sites.id, amcContracts.siteId))
        .leftJoin(
          amcInstalledAssets,
          eq(amcInstalledAssets.id, amcServiceTickets.assetId),
        )
        .leftJoin(
          users,
          eq(users.id, amcServiceTickets.assignedTechnicianUserId),
        );

    const [itemsList, totals] = await Promise.all([
      baseQuery()
        .where(where)
        .orderBy(order, asc(amcServiceTickets.id))
        .limit(input.limit)
        .offset(input.offset),
      executor
        .select({ value: count() })
        .from(amcServiceTickets)
        .innerJoin(
          amcContracts,
          eq(amcContracts.id, amcServiceTickets.amcContractId),
        )
        .innerJoin(customers, eq(customers.id, amcContracts.customerId))
        .where(where),
    ]);
    return { items: itemsList, total: Number(totals[0]?.value ?? 0) };
  }

  async findTicketById(
    companyId: string,
    ticketId: string,
    executor: TxOrDb = this.database,
    lock = false,
  ) {
    const query = executor
      .select()
      .from(amcServiceTickets)
      .where(
        and(
          eq(amcServiceTickets.companyId, companyId),
          eq(amcServiceTickets.id, ticketId),
        ),
      )
      .limit(1);
    const [row] = await (lock && typeof (query as any).for === 'function'
      ? (query as any).for('update')
      : query);
    return row ?? null;
  }

  async createTicket(
    data: typeof amcServiceTickets.$inferInsert,
    executor: TxOrDb = this.database,
  ) {
    const [row] = await executor
      .insert(amcServiceTickets)
      .values(data)
      .returning();
    return row!;
  }

  async updateTicket(
    companyId: string,
    ticketId: string,
    patch: Partial<typeof amcServiceTickets.$inferInsert>,
    expectedVersion?: number,
    executor: TxOrDb = this.database,
  ) {
    const filters: any[] = [
      eq(amcServiceTickets.companyId, companyId),
      eq(amcServiceTickets.id, ticketId),
    ];
    if (expectedVersion !== undefined) {
      filters.push(eq(amcServiceTickets.rowVersion, expectedVersion));
    }
    const [row] = await executor
      .update(amcServiceTickets)
      .set({
        ...patch,
        rowVersion: sql`${amcServiceTickets.rowVersion} + 1`,
        updatedAt: new Date(),
      })
      .where(and(...filters))
      .returning();
    return row ?? null;
  }

  async findWarehouseAndMainLocation(
    companyId: string,
    warehouseId: string,
    executor: TxOrDb = this.database,
  ) {
    const [wh] = await executor
      .select()
      .from(warehouses)
      .where(
        and(
          eq(warehouses.companyId, companyId),
          eq(warehouses.id, warehouseId),
          eq(warehouses.isActive, 1),
        ),
      )
      .limit(1);
    if (!wh) return null;

    let [mainLoc] = await executor
      .select()
      .from(stockLocations)
      .where(
        and(
          eq(stockLocations.companyId, companyId),
          eq(stockLocations.warehouseId, warehouseId),
          eq(stockLocations.locationType, 'main'),
        ),
      )
      .limit(1);
    if (!mainLoc) {
      [mainLoc] = await executor
        .insert(stockLocations)
        .values({
          companyId,
          warehouseId,
          code: 'MAIN',
          name: 'Main Store',
          locationType: 'main',
          isActive: 1,
        })
        .onConflictDoNothing()
        .returning();
      if (!mainLoc) {
        [mainLoc] = await executor
          .select()
          .from(stockLocations)
          .where(
            and(
              eq(stockLocations.warehouseId, warehouseId),
              eq(stockLocations.code, 'MAIN'),
            ),
          )
          .limit(1);
      }
    }
    return { warehouse: wh, mainLocation: mainLoc! };
  }

  async findActiveItemAndRate(
    companyId: string,
    itemId: string,
    brandOfferingId: string | null,
    executor: TxOrDb = this.database,
  ) {
    const [item] = await executor
      .select({ id: items.id, code: items.code, name: items.name })
      .from(items)
      .where(
        and(
          eq(items.companyId, companyId),
          eq(items.id, itemId),
          eq(items.status, 'active'),
        ),
      )
      .limit(1);
    if (!item) return null;

    let resolvedOfferingId = brandOfferingId;
    if (!resolvedOfferingId) {
      const [defaultOffering] = await executor
        .select({ id: itemBrandOfferings.id })
        .from(itemBrandOfferings)
        .where(
          and(
            eq(itemBrandOfferings.companyId, companyId),
            eq(itemBrandOfferings.itemId, itemId),
            eq(itemBrandOfferings.status, 'active'),
          ),
        )
        .orderBy(desc(itemBrandOfferings.isPreferred))
        .limit(1);
      resolvedOfferingId = defaultOffering?.id ?? null;
    }

    let rate = '0.00';
    if (resolvedOfferingId) {
      const [rateRow] = await executor
        .select({ supplyRate: itemRateVersions.supplyRate })
        .from(itemRateVersions)
        .where(
          and(
            eq(itemRateVersions.companyId, companyId),
            eq(itemRateVersions.offeringId, resolvedOfferingId),
          ),
        )
        .orderBy(desc(itemRateVersions.effectiveFrom))
        .limit(1);
      if (rateRow) rate = rateRow.supplyRate;
    }
    return { item, resolvedOfferingId, defaultRate: rate };
  }

  async lockMainStockBalance(
    companyId: string,
    warehouseId: string,
    locationId: string,
    itemId: string,
    brandOfferingId: string | null,
    executor: TxOrDb = this.database,
  ) {
    const query = executor
      .select()
      .from(stockBalances)
      .where(
        and(
          eq(stockBalances.companyId, companyId),
          eq(stockBalances.warehouseId, warehouseId),
          eq(stockBalances.locationId, locationId),
          eq(stockBalances.itemId, itemId),
          brandOfferingId
            ? eq(stockBalances.brandOfferingId, brandOfferingId)
            : isNull(stockBalances.brandOfferingId),
        ),
      )
      .limit(1);
    const [row] = await (typeof (query as any).for === 'function'
      ? (query as any).for('update')
      : query);
    return row ?? null;
  }

  async updateStockBalanceOnHand(
    balanceId: string,
    newQtyOnHand: string,
    executor: TxOrDb = this.database,
  ) {
    const [row] = await executor
      .update(stockBalances)
      .set({
        quantityOnHand: newQtyOnHand,
        lastMovementAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(stockBalances.id, balanceId))
      .returning();
    return row!;
  }

  async insertStockLedgerEntry(
    data: typeof stockLedgerEntries.$inferInsert,
    executor: TxOrDb = this.database,
  ) {
    const [row] = await executor
      .insert(stockLedgerEntries)
      .values(data)
      .returning();
    return row!;
  }

  async insertSpareConsumption(
    data: typeof amcSpareConsumptions.$inferInsert,
    executor: TxOrDb = this.database,
  ) {
    const [row] = await executor
      .insert(amcSpareConsumptions)
      .values(data)
      .returning();
    return row!;
  }

  async findRenewalLeadDefaults(
    companyId: string,
    customerId: string,
    siteId: string,
    executor: TxOrDb = this.database,
  ) {
    const [[customer], [site], [contact], categories, purposes, sectors] =
      await Promise.all([
        executor
          .select()
          .from(customers)
          .where(
            and(eq(customers.companyId, companyId), eq(customers.id, customerId)),
          )
          .limit(1),
        executor
          .select()
          .from(sites)
          .where(and(eq(sites.companyId, companyId), eq(sites.id, siteId)))
          .limit(1),
        executor
          .select()
          .from(customerContacts)
          .where(
            and(
              eq(customerContacts.companyId, companyId),
              eq(customerContacts.customerId, customerId),
              eq(customerContacts.status, 'active'),
            ),
          )
          .orderBy(desc(customerContacts.isPrimary))
          .limit(1),
        executor
          .select()
          .from(serviceCategories)
          .where(
            and(
              eq(serviceCategories.companyId, companyId),
              eq(serviceCategories.status, 'active'),
            ),
          )
          .orderBy(asc(serviceCategories.name)),
        executor
          .select()
          .from(leadPurposes)
          .where(
            and(
              eq(leadPurposes.companyId, companyId),
              eq(leadPurposes.status, 'active'),
            ),
          ),
        executor
          .select()
          .from(marketSectors)
          .where(
            and(
              eq(marketSectors.companyId, companyId),
              eq(marketSectors.status, 'active'),
            ),
          )
          .orderBy(asc(marketSectors.name)),
      ]);
    const renewalPurpose =
      purposes.find((p) => p.code === 'RENEWAL') ?? purposes[0] ?? null;
    const defaultCategory =
      categories.find((c) => c.code.includes('MAINT') || c.code.includes('AMC')) ??
      categories[0] ??
      null;
    const defaultSector = sectors[0] ?? null;
    return {
      customer: customer ?? null,
      site: site ?? null,
      contact: contact ?? null,
      defaultCategory,
      renewalPurpose,
      defaultSector,
    };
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

  async insertNotification(
    data: typeof notifications.$inferInsert,
    executor: TxOrDb = this.database,
  ) {
    await executor.insert(notifications).values(data).onConflictDoNothing();
  }
}

async function executeClaimUpdate(
  query: unknown,
  returningColumn: unknown,
  fallbackId: string,
): Promise<Array<{ id: string }>> {
  const returningFn = (query as { returning?: (cols: unknown) => Promise<Array<{ id: string }>> })
    .returning;
  if (typeof returningFn === 'function') {
    return returningFn.call(query, { id: returningColumn });
  }
  await (query as Promise<unknown>);
  return [{ id: fallbackId }];
}

/**
 * Daily AMC Scheduled Worker Checks:
 * 1) Move pending `amc_billing_schedules` with `due_date <= today` to `ready_for_invoicing` & notify Finance/Managers.
 * 2) Emit deduplicated 60d and 30d expiry alerts on active `amc_contracts`.
 * 3) Emit deduplicated 30d refill/hydro-test due alerts on active `amc_installed_assets`.
 */
export async function processAmcScheduledAlerts(
  executor: TxOrDb,
  now: Date = new Date(),
): Promise<{ billingReadyCount: number; expiryAlerts: number; refillAlerts: number }> {
  if (!isModuleEnabled('amc')) {
    return { billingReadyCount: 0, expiryAlerts: 0, refillAlerts: 0 };
  }
  const todayStr = getBusinessDayString(now);
  const in30DaysStr = addDaysIsoUtc(todayStr, 30);
  const in60DaysStr = addDaysIsoUtc(todayStr, 60);

  let billingReadyCount = 0;
  let expiryAlerts = 0;
  let refillAlerts = 0;

  // 1. Mark due billing installments ready for invoicing (claim BEFORE notifying)
  const dueSchedules = await executor
    .select({
      schedule: amcBillingSchedules,
      amcNumber: amcContracts.amcNumber,
      managerId: amcContracts.assignedManagerUserId,
    })
    .from(amcBillingSchedules)
    .innerJoin(amcContracts, eq(amcContracts.id, amcBillingSchedules.amcContractId))
    .where(
      and(
        eq(amcContracts.status, 'active'),
        eq(amcBillingSchedules.billingStatus, 'pending'),
        lte(amcBillingSchedules.dueDate, todayStr),
      ),
    );

  for (const row of dueSchedules) {
    const claimed = await executeClaimUpdate(
      executor
        .update(amcBillingSchedules)
        .set({ billingStatus: 'ready_for_invoicing', updatedAt: now })
        .where(
          and(
            eq(amcBillingSchedules.id, row.schedule.id),
            eq(amcBillingSchedules.billingStatus, 'pending'),
          ),
        ),
      amcBillingSchedules.id,
      row.schedule.id,
    );
    if (claimed.length === 0) continue;
    billingReadyCount++;

    await executor
      .insert(notifications)
      .values({
        companyId: row.schedule.companyId,
        recipientUserId: row.managerId,
        type: 'amc.billing_due',
        severity: 'info',
        title: `AMC Installment Ready for Invoicing (${row.amcNumber})`,
        message: `Installment #${row.schedule.installmentNumber} (INR ${row.schedule.amount}) due ${row.schedule.dueDate} is ready for Finance invoicing.`,
        link: `/amc/contracts/${row.schedule.amcContractId}`,
        targetType: 'amc_billing_schedule',
        targetId: row.schedule.id,
        dedupKey: `amc-billing-due:${row.schedule.id}`,
      })
      .onConflictDoNothing();

    await executor
      .insert(outboxJobs)
      .values({
        companyId: row.schedule.companyId,
        type: 'amc.billing_due',
        dedupKey: `amc-billing-due:${row.schedule.id}`,
        payload: {
          amcContractId: row.schedule.amcContractId,
          amcNumber: row.amcNumber,
          scheduleId: row.schedule.id,
          installmentNumber: row.schedule.installmentNumber,
          amount: row.schedule.amount,
          dueDate: row.schedule.dueDate,
        },
        status: 'pending',
      })
      .onConflictDoNothing();
  }

  // 2. Contract expiry 60d & 30d alerts (claim BEFORE notifying)
  const expiringContracts = await executor
    .select({
      contract: amcContracts,
      customerName: customers.displayName,
    })
    .from(amcContracts)
    .innerJoin(customers, eq(customers.id, amcContracts.customerId))
    .where(
      and(
        eq(amcContracts.status, 'active'),
        lte(amcContracts.endDate, in60DaysStr),
      ),
    );

  for (const row of expiringContracts) {
    const c = row.contract;
    const isWithin30 = c.endDate <= in30DaysStr;
    const needs30Alert = isWithin30 && !c.expiryAlert30dSentAt;
    const needs60Alert = !isWithin30 && !c.expiryAlert60dSentAt;

    if (!needs30Alert && !needs60Alert) continue;

    const claimed = await executeClaimUpdate(
      executor
        .update(amcContracts)
        .set(
          needs30Alert
            ? {
                expiryAlert30dSentAt: now,
                expiryAlert60dSentAt: c.expiryAlert60dSentAt ?? now,
                updatedAt: now,
              }
            : { expiryAlert60dSentAt: now, updatedAt: now },
        )
        .where(
          and(
            eq(amcContracts.id, c.id),
            needs30Alert
              ? isNull(amcContracts.expiryAlert30dSentAt)
              : isNull(amcContracts.expiryAlert60dSentAt),
          ),
        ),
      amcContracts.id,
      c.id,
    );
    if (claimed.length === 0) continue;

    const windowLabel = needs30Alert ? '30d' : '60d';
    const recipientIds = Array.from(
      new Set([c.assignedManagerUserId, c.createdByUserId]),
    );
    for (const userId of recipientIds) {
      await executor
        .insert(notifications)
        .values({
          companyId: c.companyId,
          recipientUserId: userId,
          type: 'amc.expiry_alert',
          severity: needs30Alert ? 'warning' : 'info',
          title: `AMC Expiring (${windowLabel}): ${c.amcNumber}`,
          message: `AMC ${c.amcNumber} for ${row.customerName} expires on ${c.endDate}. Renew contract or create a CRM renewal lead.`,
          link: `/amc/contracts/${c.id}`,
          targetType: 'amc_contract',
          targetId: c.id,
          dedupKey: `amc-expiry:${c.id}:${windowLabel}`,
        })
        .onConflictDoNothing();
    }

    await executor
      .insert(outboxJobs)
      .values({
        companyId: c.companyId,
        type: 'amc.expiry_alert',
        dedupKey: `amc-expiry:${c.id}:${windowLabel}`,
        payload: {
          amcContractId: c.id,
          amcNumber: c.amcNumber,
          customerName: row.customerName,
          endDate: c.endDate,
          window: windowLabel,
        },
        status: 'pending',
      })
      .onConflictDoNothing();
    expiryAlerts++;
  }

  // 3. Asset refill / hydro-test due alerts (30 days; claim BEFORE notifying)
  const dueAssets = await executor
    .select({
      asset: amcInstalledAssets,
      amcNumber: amcContracts.amcNumber,
      managerId: amcContracts.assignedManagerUserId,
      technicianId: amcContracts.defaultTechnicianUserId,
    })
    .from(amcInstalledAssets)
    .innerJoin(amcContracts, eq(amcContracts.id, amcInstalledAssets.amcContractId))
    .where(
      and(
        eq(amcContracts.status, 'active'),
        eq(amcInstalledAssets.status, 'active'),
        isNull(amcInstalledAssets.refillAlertSentAt),
        lte(amcInstalledAssets.nextRefillOrHydrotestDate, in30DaysStr),
      ),
    );

  for (const row of dueAssets) {
    const a = row.asset;
    const claimed = await executeClaimUpdate(
      executor
        .update(amcInstalledAssets)
        .set({ refillAlertSentAt: now, updatedAt: now })
        .where(
          and(
            eq(amcInstalledAssets.id, a.id),
            isNull(amcInstalledAssets.refillAlertSentAt),
          ),
        ),
      amcInstalledAssets.id,
      a.id,
    );
    if (claimed.length === 0) continue;

    const recipientIds = Array.from(
      new Set([row.managerId, row.technicianId].filter(Boolean) as string[]),
    );
    for (const userId of recipientIds) {
      await executor
        .insert(notifications)
        .values({
          companyId: a.companyId,
          recipientUserId: userId,
          type: 'amc.refill_due_alert',
          severity: 'warning',
          title: `Refill / Hydro-Test Due: ${a.assetName}`,
          message: `Asset "${a.assetName}" (${row.amcNumber}) is due for refill/hydro-test on ${a.nextRefillOrHydrotestDate}.`,
          link: `/amc/contracts/${a.amcContractId}`,
          targetType: 'amc_installed_asset',
          targetId: a.id,
          dedupKey: `amc-refill:${a.id}:${a.nextRefillOrHydrotestDate}`,
        })
        .onConflictDoNothing();
    }

    await executor
      .insert(outboxJobs)
      .values({
        companyId: a.companyId,
        type: 'amc.refill_due_alert',
        dedupKey: `amc-refill:${a.id}:${a.nextRefillOrHydrotestDate}`,
        payload: {
          amcContractId: a.amcContractId,
          amcNumber: row.amcNumber,
          assetId: a.id,
          assetName: a.assetName,
          dueDate: a.nextRefillOrHydrotestDate,
        },
        status: 'pending',
      })
      .onConflictDoNothing();
    refillAlerts++;
  }

  return { billingReadyCount, expiryAlerts, refillAlerts };
}
