import { Decimal } from "decimal.js";
import { and, asc, desc, eq, gt, ilike, inArray, isNull, lte, or, sql } from "drizzle-orm";
import type { DatabaseExecutor } from "../../infrastructure/database/db.js";
import { getBusinessDayString } from "../platform/platform.businessDays.js";
import { isMasterCatalogItemCondition } from "../masters/catalogScope.js";
import {
  amcContracts,
  branches,
  brands,
  customerAddresses,
  customerContacts,
  customers,
  hrDepartments,
  hrDesignations,
  hrEmployees,
  hrShifts,
  itemBrandOfferings,
  itemCategories,
  itemFamilies,
  itemRateVersions,
  items,
  rolePermissions,
  roles,
  sites,
  stockBalances,
  stockLedgerEntries,
  stockLocations,
  units,
  userRoleAssignments,
  users,
  vendorBankAccounts,
  vendorContacts,
  vendors,
  warehouses,
} from "../../infrastructure/database/schema/index.js";
import { alias } from "drizzle-orm/pg-core";
import {
  customerAccessCondition,
  type CrmAccess,
} from "../crm/crm.repository.js";
import type { DataExchangeTransaction } from "./dataExchange.types.js";

export function createDataExchangeRepository(executor: DatabaseExecutor) {
  return {
    async acquireModuleImportLock(
      tx: DataExchangeTransaction,
      companyId: string,
      moduleKey: string,
    ): Promise<void> {
      const lockKey = `data-exchange:${companyId}:${moduleKey}`;
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`);
    },

    // ---- Items Lookups & Export ----
    async loadItemDropdownLookups(companyId: string) {
      const [categories, unitsList, families, brandsList] = await Promise.all([
        executor
          .select({
            id: itemCategories.id,
            code: itemCategories.code,
            name: itemCategories.name,
          })
          .from(itemCategories)
          .where(
            and(
              eq(itemCategories.companyId, companyId),
              eq(itemCategories.status, "active"),
            ),
          )
          .orderBy(asc(itemCategories.code)),
        executor
          .select({
            id: units.id,
            code: units.code,
            name: units.name,
            symbol: units.symbol,
          })
          .from(units)
          .where(
            and(eq(units.companyId, companyId), eq(units.status, "active")),
          )
          .orderBy(asc(units.code)),
        executor
          .select({
            id: itemFamilies.id,
            code: itemFamilies.code,
            name: itemFamilies.name,
            categoryId: itemFamilies.categoryId,
          })
          .from(itemFamilies)
          .where(
            and(
              eq(itemFamilies.companyId, companyId),
              eq(itemFamilies.status, "active"),
            ),
          )
          .orderBy(asc(itemFamilies.code)),
        executor
          .select({ id: brands.id, code: brands.code, name: brands.name })
          .from(brands)
          .where(
            and(eq(brands.companyId, companyId), eq(brands.status, "active")),
          )
          .orderBy(asc(brands.code)),
      ]);
      return { categories, units: unitsList, families, brands: brandsList };
    },

    async findItemsByCodes(companyId: string, codes: string[]) {
      if (codes.length === 0) return [];
      return executor
        .select({
          id: items.id,
          code: items.code,
          rowVersion: items.rowVersion,
          status: items.status,
          categoryId: items.categoryId,
          unitId: items.unitId,
          familyId: items.familyId,
        })
        .from(items)
        .where(and(eq(items.companyId, companyId), inArray(items.code, codes)));
    },

    async listItemsForExport(
      companyId: string,
      input: {
        status?: "active" | "inactive";
        search?: string;
        sort: "code" | "name" | "status" | "updatedAt";
        direction: "asc" | "desc";
      },
      includePricing: boolean,
      maxRows: number,
    ) {
      const where = and(
        eq(items.companyId, companyId),
        isMasterCatalogItemCondition(),
        input.status ? eq(items.status, input.status) : undefined,
        input.search
          ? or(
              ilike(items.code, `%${input.search}%`),
              ilike(items.name, `%${input.search}%`),
              ilike(items.specification, `%${input.search}%`),
            )
          : undefined,
      );
      const sortColumn =
        input.sort === "code"
          ? items.code
          : input.sort === "status"
            ? items.status
            : input.sort === "updatedAt"
              ? items.updatedAt
              : items.name;
      const dirFn = input.direction === "desc" ? desc : asc;

      const rows = await executor
        .select({
          id: items.id,
          code: items.code,
          name: items.name,
          categoryCode: itemCategories.code,
          unitCode: units.code,
          familyCode: itemFamilies.code,
          costingBrandCode: brands.code,
          model: items.model,
          specification: items.specification,
          itemType: items.itemType,
          defaultBoqVisibility: items.defaultBoqVisibility,
          status: items.status,
        })
        .from(items)
        .innerJoin(itemCategories, eq(itemCategories.id, items.categoryId))
        .innerJoin(units, eq(units.id, items.unitId))
        .leftJoin(itemFamilies, eq(itemFamilies.id, items.familyId))
        .leftJoin(brands, eq(brands.id, items.costingBrandId))
        .where(where)
        .orderBy(dirFn(sortColumn), asc(items.id))
        .limit(maxRows);

      if (!includePricing || rows.length === 0) {
        return rows.map((row) => ({ ...row }));
      }

      const itemIds = rows.map((r) => r.id);
      const offerings = await executor
        .select({
          id: itemBrandOfferings.id,
          itemId: itemBrandOfferings.itemId,
          isPreferred: itemBrandOfferings.isPreferred,
        })
        .from(itemBrandOfferings)
        .where(
          and(
            eq(itemBrandOfferings.companyId, companyId),
            inArray(itemBrandOfferings.itemId, itemIds),
            eq(itemBrandOfferings.status, "active"),
          ),
        )
        .orderBy(
          desc(itemBrandOfferings.isPreferred),
          asc(itemBrandOfferings.createdAt),
        );

      const preferredOfferingByItem = new Map<string, string>();
      for (const off of offerings) {
        if (!preferredOfferingByItem.has(off.itemId)) {
          preferredOfferingByItem.set(off.itemId, off.id);
        }
      }

      const offeringIds = [...preferredOfferingByItem.values()];
      const rates =
        offeringIds.length === 0
          ? []
          : await executor
              .select({
                offeringId: itemRateVersions.offeringId,
                currency: itemRateVersions.currency,
                effectiveFrom: itemRateVersions.effectiveFrom,
                supplyRate: itemRateVersions.supplyRate,
                labourRate: itemRateVersions.labourRate,
                miscellaneousRate: itemRateVersions.miscellaneousRate,
              })
              .from(itemRateVersions)
              .where(
                and(
                  eq(itemRateVersions.companyId, companyId),
                  inArray(itemRateVersions.offeringId, offeringIds),
                ),
              )
              .orderBy(
                desc(itemRateVersions.effectiveFrom),
                desc(itemRateVersions.createdAt),
              );

      const latestRateByOffering = new Map<string, (typeof rates)[number]>();
      for (const rate of rates) {
        if (!latestRateByOffering.has(rate.offeringId)) {
          latestRateByOffering.set(rate.offeringId, rate);
        }
      }

      return rows.map((row) => {
        const offId = preferredOfferingByItem.get(row.id);
        const rate = offId ? latestRateByOffering.get(offId) : undefined;
        return {
          ...row,
          supplyRate: rate?.supplyRate ?? "",
          labourRate: rate?.labourRate ?? "",
          miscellaneousRate: rate?.miscellaneousRate ?? "",
          rateCurrency: rate?.currency ?? "",
          rateEffectiveFrom: rate?.effectiveFrom ?? "",
        };
      });
    },

    // ---- Clients (Customers) Lookups & Export ----
    async findCustomersByGstins(companyId: string, gstins: string[]) {
      if (gstins.length === 0) return [];
      return executor
        .select({
          id: customers.id,
          code: customers.code,
          gstin: customers.gstin,
          rowVersion: customers.rowVersion,
        })
        .from(customers)
        .where(
          and(
            eq(customers.companyId, companyId),
            inArray(customers.gstin, gstins),
          ),
        );
    },

    async findCustomersByCodes(companyId: string, codes: string[]) {
      if (codes.length === 0) return [];
      return executor
        .select({
          id: customers.id,
          code: customers.code,
          gstin: customers.gstin,
          rowVersion: customers.rowVersion,
        })
        .from(customers)
        .where(
          and(
            eq(customers.companyId, companyId),
            inArray(customers.code, codes),
          ),
        );
    },

    async findAccessibleCustomerIds(access: CrmAccess, customerIds: string[]) {
      if (customerIds.length === 0) return new Set<string>();
      const rows = await executor
        .select({ id: customers.id })
        .from(customers)
        .where(
          and(
            eq(customers.companyId, access.companyId),
            inArray(customers.id, customerIds),
            customerAccessCondition(executor, access),
          ),
        );
      return new Set(rows.map((row) => row.id));
    },

    async listCustomersForExport(
      access: CrmAccess,
      input: {
        status?: "active" | "inactive";
        search?: string;
        sort: "name" | "status" | "updatedAt";
        direction: "asc" | "desc";
      },
      maxRows: number,
    ) {
      const scope = customerAccessCondition(executor, access);
      const search = input.search
        ? or(
            ilike(customers.code, `%${input.search.toUpperCase()}%`),
            ilike(customers.displayName, `%${input.search}%`),
            ilike(customers.legalName, `%${input.search}%`),
            ilike(customers.gstin, `%${input.search.toUpperCase()}%`),
            ilike(customers.pan, `%${input.search.toUpperCase()}%`),
          )
        : undefined;
      const where = and(
        eq(customers.companyId, access.companyId),
        input.status ? eq(customers.status, input.status) : undefined,
        search,
        scope,
      );
      const sortColumn = {
        name: customers.displayName,
        status: customers.status,
        updatedAt: customers.updatedAt,
      }[input.sort];
      const orderFn = input.direction === "asc" ? asc : desc;

      const customerRows = await executor
        .select({
          id: customers.id,
          code: customers.code,
          displayName: customers.displayName,
          legalName: customers.legalName,
          customerType: customers.customerType,
          gstin: customers.gstin,
          pan: customers.pan,
          status: customers.status,
        })
        .from(customers)
        .where(where)
        .orderBy(orderFn(sortColumn), orderFn(customers.id))
        .limit(maxRows);

      if (customerRows.length === 0) return [];
      const customerIds = customerRows.map((c) => c.id);

      const [contacts, addresses, siteRows] = await Promise.all([
        executor
          .select({
            customerId: customerContacts.customerId,
            name: customerContacts.name,
            jobTitle: customerContacts.jobTitle,
            phone: customerContacts.phone,
            email: customerContacts.email,
            isPrimary: customerContacts.isPrimary,
          })
          .from(customerContacts)
          .where(
            and(
              eq(customerContacts.companyId, access.companyId),
              inArray(customerContacts.customerId, customerIds),
              eq(customerContacts.status, "active"),
            ),
          )
          .orderBy(
            desc(customerContacts.isPrimary),
            asc(customerContacts.createdAt),
          ),
        executor
          .select({
            customerId: customerAddresses.customerId,
            label: customerAddresses.label,
            addressLine1: customerAddresses.addressLine1,
            addressLine2: customerAddresses.addressLine2,
            city: customerAddresses.city,
            state: customerAddresses.state,
            postalCode: customerAddresses.postalCode,
            country: customerAddresses.country,
          })
          .from(customerAddresses)
          .where(
            and(
              eq(customerAddresses.companyId, access.companyId),
              inArray(customerAddresses.customerId, customerIds),
              eq(customerAddresses.status, "active"),
            ),
          )
          .orderBy(asc(customerAddresses.createdAt)),
        executor
          .select({
            customerId: sites.customerId,
            name: sites.name,
            addressLine1: sites.addressLine1,
            city: sites.city,
            state: sites.state,
            postalCode: sites.postalCode,
            country: sites.country,
          })
          .from(sites)
          .where(
            and(
              eq(sites.companyId, access.companyId),
              inArray(sites.customerId, customerIds),
              eq(sites.status, "active"),
            ),
          )
          .orderBy(asc(sites.createdAt)),
      ]);

      const primaryContactMap = new Map<string, (typeof contacts)[number]>();
      for (const c of contacts) {
        if (!primaryContactMap.has(c.customerId))
          primaryContactMap.set(c.customerId, c);
      }
      const primaryAddrMap = new Map<string, (typeof addresses)[number]>();
      for (const a of addresses) {
        if (!primaryAddrMap.has(a.customerId))
          primaryAddrMap.set(a.customerId, a);
      }
      const primarySiteMap = new Map<string, (typeof siteRows)[number]>();
      for (const s of siteRows) {
        if (!primarySiteMap.has(s.customerId))
          primarySiteMap.set(s.customerId, s);
      }

      return customerRows.map((c) => {
        const contact = primaryContactMap.get(c.id);
        const addr = primaryAddrMap.get(c.id);
        const site = primarySiteMap.get(c.id);
        return {
          code: c.code ?? "",
          displayName: c.displayName,
          legalName: c.legalName ?? "",
          customerType: c.customerType,
          gstin: c.gstin ?? "",
          pan: c.pan ?? "",
          status: c.status,
          contactName: contact?.name ?? "",
          contactJobTitle: contact?.jobTitle ?? "",
          contactPhone: contact?.phone ?? "",
          contactEmail: contact?.email ?? "",
          billingLabel: addr?.label ?? "",
          billingAddressLine1: addr?.addressLine1 ?? "",
          billingAddressLine2: addr?.addressLine2 ?? "",
          billingCity: addr?.city ?? "",
          billingState: addr?.state ?? "",
          billingPostalCode: addr?.postalCode ?? "",
          billingCountry: addr?.country ?? "",
          siteName: site?.name ?? "",
          siteAddressLine1: site?.addressLine1 ?? "",
          siteCity: site?.city ?? "",
          siteState: site?.state ?? "",
          sitePostalCode: site?.postalCode ?? "",
          siteCountry: site?.country ?? "",
        };
      });
    },

    // ---- Vendors Lookups & Export ----
    async findVendorsByCodes(companyId: string, codes: string[]) {
      if (codes.length === 0) return [];
      return executor
        .select({
          id: vendors.id,
          code: vendors.code,
          gstin: vendors.gstin,
          rowVersion: vendors.rowVersion,
        })
        .from(vendors)
        .where(
          and(eq(vendors.companyId, companyId), inArray(vendors.code, codes)),
        );
    },

    async findVendorsByGstins(companyId: string, gstins: string[]) {
      if (gstins.length === 0) return [];
      return executor
        .select({
          id: vendors.id,
          code: vendors.code,
          gstin: vendors.gstin,
          rowVersion: vendors.rowVersion,
        })
        .from(vendors)
        .where(
          and(eq(vendors.companyId, companyId), inArray(vendors.gstin, gstins)),
        );
    },

    async listVendorsForExport(
      companyId: string,
      input: {
        status?: "active" | "inactive";
        approvalStatus?: string;
        isArchived?: boolean;
        vendorType?: string;
        search?: string;
        sort: "code" | "name" | "status" | "updatedAt";
        direction: "asc" | "desc";
      },
      includeBankDetails: boolean,
      maxRows: number,
    ) {
      const contactJoin = and(
        eq(vendorContacts.vendorId, vendors.id),
        eq(vendorContacts.isPrimary, true),
        eq(vendorContacts.status, "active"),
      );
      const where = and(
        eq(vendors.companyId, companyId),
        input.status ? eq(vendors.status, input.status) : undefined,
        input.approvalStatus
          ? eq(vendors.approvalStatus, input.approvalStatus)
          : undefined,
        input.isArchived !== undefined
          ? eq(vendors.isArchived, input.isArchived)
          : undefined,
        input.vendorType ? eq(vendors.vendorType, input.vendorType) : undefined,
        input.search
          ? or(
              ilike(vendors.code, `%${input.search}%`),
              ilike(vendors.displayName, `%${input.search}%`),
              ilike(vendors.legalName, `%${input.search}%`),
              ilike(vendors.gstin, `%${input.search}%`),
              ilike(vendorContacts.name, `%${input.search}%`),
              ilike(vendorContacts.phone, `%${input.search}%`),
            )
          : undefined,
      );
      const sortColumn =
        input.sort === "code"
          ? vendors.code
          : input.sort === "status"
            ? vendors.status
            : input.sort === "updatedAt"
              ? vendors.updatedAt
              : vendors.displayName;
      const dirFn = input.direction === "desc" ? desc : asc;

      const rows = await executor
        .select({
          id: vendors.id,
          code: vendors.code,
          displayName: vendors.displayName,
          tradeName: vendors.tradeName,
          legalName: vendors.legalName,
          vendorType: vendors.vendorType,
          supplierCategories: vendors.supplierCategories,
          gstStatus: vendors.gstStatus,
          gstin: vendors.gstin,
          pan: vendors.pan,
          addressLine1: vendors.addressLine1,
          addressLine2: vendors.addressLine2,
          city: vendors.city,
          state: vendors.state,
          postalCode: vendors.postalCode,
          country: vendors.country,
          paymentTerms: vendors.paymentTerms,
          creditPeriodDays: vendors.creditPeriodDays,
          creditLimit: vendors.creditLimit,
          preferredCurrency: vendors.preferredCurrency,
          typicalLeadTimeDays: vendors.typicalLeadTimeDays,
          minimumOrderValue: vendors.minimumOrderValue,
          status: vendors.status,
          contactName: vendorContacts.name,
          contactJobTitle: vendorContacts.jobTitle,
          contactPhone: vendorContacts.phone,
          contactEmail: vendorContacts.email,
        })
        .from(vendors)
        .leftJoin(vendorContacts, contactJoin)
        .where(where)
        .orderBy(dirFn(sortColumn), asc(vendors.id))
        .limit(maxRows);

      if (rows.length === 0) return [];

      const bankMap = new Map<
        string,
        {
          accountHolderName: string;
          accountNumber: string;
          ifscCode: string;
          bankName: string;
          branch: string | null;
          upiId: string | null;
        }
      >();

      if (includeBankDetails) {
        const bankRows = await executor
          .select({
            vendorId: vendorBankAccounts.vendorId,
            accountHolderName: vendorBankAccounts.accountHolderName,
            accountNumber: vendorBankAccounts.accountNumber,
            ifscCode: vendorBankAccounts.ifscCode,
            bankName: vendorBankAccounts.bankName,
            branch: vendorBankAccounts.branch,
            upiId: vendorBankAccounts.upiId,
          })
          .from(vendorBankAccounts)
          .where(
            and(
              eq(vendorBankAccounts.companyId, companyId),
              eq(vendorBankAccounts.verificationStatus, "verified"),
              inArray(
                vendorBankAccounts.vendorId,
                rows.map((r) => r.id),
              ),
            ),
          )
          .orderBy(
            desc(vendorBankAccounts.isDefault),
            asc(vendorBankAccounts.createdAt),
          );
        for (const b of bankRows) {
          if (!bankMap.has(b.vendorId)) bankMap.set(b.vendorId, b);
        }
      }

      return rows.map((row) => {
        const bank = bankMap.get(row.id);
        const categories = Array.isArray(row.supplierCategories)
          ? row.supplierCategories.join(", ")
          : "";
        const base = {
          code: row.code,
          displayName: row.displayName,
          tradeName: row.tradeName ?? "",
          legalName: row.legalName ?? "",
          vendorType: row.vendorType,
          supplierCategories: categories,
          gstStatus: row.gstStatus,
          gstin: row.gstin ?? "",
          pan: row.pan ?? "",
          contactName: row.contactName ?? "",
          contactJobTitle: row.contactJobTitle ?? "",
          contactPhone: row.contactPhone ?? "",
          contactEmail: row.contactEmail ?? "",
          addressLine1: row.addressLine1 ?? "",
          addressLine2: row.addressLine2 ?? "",
          city: row.city ?? "",
          state: row.state ?? "",
          postalCode: row.postalCode ?? "",
          country: row.country ?? "",
          paymentTerms: row.paymentTerms ?? "",
          creditPeriodDays: row.creditPeriodDays ?? "",
          creditLimit: row.creditLimit ?? "",
          preferredCurrency: row.preferredCurrency,
          typicalLeadTimeDays: row.typicalLeadTimeDays ?? "",
          minimumOrderValue: row.minimumOrderValue ?? "",
          status: row.status,
        };
        if (!includeBankDetails) {
          return base;
        }
        return {
          ...base,
          bankAccountHolderName: bank?.accountHolderName ?? "",
          bankAccountNumber: bank?.accountNumber ?? "",
          bankIfscCode: bank?.ifscCode ?? "",
          bankName: bank?.bankName ?? "",
          bankBranch: bank?.branch ?? "",
          upiId: bank?.upiId ?? "",
        };
      });
    },

    // ---- Opening Stock Lookups & Export ----
    async loadOpeningStockDropdownLookups(
      companyId: string,
      allowedWarehouseIds?: string[] | null,
    ) {
      if (
        allowedWarehouseIds !== undefined &&
        allowedWarehouseIds !== null &&
        allowedWarehouseIds.length === 0
      ) {
        const [itemRows, brandRows] = await Promise.all([
          executor
            .select({ id: items.id, code: items.code, name: items.name })
            .from(items)
            .where(
              and(eq(items.companyId, companyId), isMasterCatalogItemCondition(), eq(items.status, "active")),
            )
            .orderBy(asc(items.code)),
          executor
            .select({ id: brands.id, code: brands.code, name: brands.name })
            .from(brands)
            .where(
              and(eq(brands.companyId, companyId), eq(brands.status, "active")),
            )
            .orderBy(asc(brands.code)),
        ]);
        return { items: itemRows, warehouses: [], brands: brandRows };
      }

      const warehouseConditions = [
        eq(warehouses.companyId, companyId),
        eq(warehouses.isActive, 1),
      ];
      if (allowedWarehouseIds) {
        warehouseConditions.push(inArray(warehouses.id, allowedWarehouseIds));
      }

      const [itemRows, warehouseRows, brandRows] = await Promise.all([
        executor
          .select({ id: items.id, code: items.code, name: items.name })
          .from(items)
          .where(
            and(eq(items.companyId, companyId), eq(items.status, "active")),
          )
          .orderBy(asc(items.code)),
        executor
          .select({
            id: warehouses.id,
            code: warehouses.code,
            name: warehouses.name,
          })
          .from(warehouses)
          .where(and(...warehouseConditions))
          .orderBy(asc(warehouses.code)),
        executor
          .select({ id: brands.id, code: brands.code, name: brands.name })
          .from(brands)
          .where(
            and(eq(brands.companyId, companyId), eq(brands.status, "active")),
          )
          .orderBy(asc(brands.code)),
      ]);
      return { items: itemRows, warehouses: warehouseRows, brands: brandRows };
    },

    async loadOpeningStockValidationContext(
      companyId: string,
      itemCodes: string[],
      warehouseCodes: string[],
    ) {
      const [matchedItems, matchedWarehouses] = await Promise.all([
        itemCodes.length > 0
          ? executor
              .select({
                id: items.id,
                code: items.code,
                name: items.name,
                status: items.status,
              })
              .from(items)
              .where(
                and(
                  eq(items.companyId, companyId),
                  inArray(items.code, itemCodes),
                ),
              )
          : Promise.resolve([]),
        warehouseCodes.length > 0
          ? executor
              .select({
                id: warehouses.id,
                code: warehouses.code,
                name: warehouses.name,
                isActive: warehouses.isActive,
              })
              .from(warehouses)
              .where(
                and(
                  eq(warehouses.companyId, companyId),
                  inArray(warehouses.code, warehouseCodes),
                ),
              )
          : Promise.resolve([]),
      ]);

      const itemIds = matchedItems.map((i) => i.id);
      const warehouseIds = matchedWarehouses.map((w) => w.id);

      const [offerings, mainLocations] = await Promise.all([
        itemIds.length > 0
          ? executor
              .select({
                id: itemBrandOfferings.id,
                itemId: itemBrandOfferings.itemId,
                brandId: itemBrandOfferings.brandId,
                brandCode: brands.code,
                brandName: brands.name,
                offeringStatus: itemBrandOfferings.status,
                brandStatus: brands.status,
              })
              .from(itemBrandOfferings)
              .leftJoin(brands, eq(brands.id, itemBrandOfferings.brandId))
              .where(
                and(
                  eq(itemBrandOfferings.companyId, companyId),
                  inArray(itemBrandOfferings.itemId, itemIds),
                  eq(itemBrandOfferings.status, "active"),
                ),
              )
          : Promise.resolve([]),
        warehouseIds.length > 0
          ? executor
              .select({
                id: stockLocations.id,
                warehouseId: stockLocations.warehouseId,
              })
              .from(stockLocations)
              .where(
                and(
                  eq(stockLocations.companyId, companyId),
                  inArray(stockLocations.warehouseId, warehouseIds),
                  eq(stockLocations.locationType, "main"),
                ),
              )
          : Promise.resolve([]),
      ]);

      const mainLocationIds = mainLocations.map((l) => l.id);

      const [balances, ledgerHistory] =
        itemIds.length > 0 &&
        warehouseIds.length > 0 &&
        mainLocationIds.length > 0
          ? await Promise.all([
              executor
                .select({
                  warehouseId: stockBalances.warehouseId,
                  locationId: stockBalances.locationId,
                  itemId: stockBalances.itemId,
                  brandOfferingId: stockBalances.brandOfferingId,
                  quantityOnHand: stockBalances.quantityOnHand,
                  quantityReserved: stockBalances.quantityReserved,
                })
                .from(stockBalances)
                .where(
                  and(
                    eq(stockBalances.companyId, companyId),
                    inArray(stockBalances.warehouseId, warehouseIds),
                    inArray(stockBalances.locationId, mainLocationIds),
                    inArray(stockBalances.itemId, itemIds),
                  ),
                ),
              executor
                .select({
                  warehouseId: stockLedgerEntries.warehouseId,
                  locationId: stockLedgerEntries.locationId,
                  itemId: stockLedgerEntries.itemId,
                  brandOfferingId: stockLedgerEntries.brandOfferingId,
                  sourceType: stockLedgerEntries.sourceType,
                  sourceReference: stockLedgerEntries.sourceReference,
                  direction: stockLedgerEntries.direction,
                  quantity: stockLedgerEntries.quantity,
                  unitCost: stockLedgerEntries.unitCost,
                  entryNumber: stockLedgerEntries.entryNumber,
                  createdAt: stockLedgerEntries.createdAt,
                })
                .from(stockLedgerEntries)
                .where(
                  and(
                    eq(stockLedgerEntries.companyId, companyId),
                    inArray(stockLedgerEntries.warehouseId, warehouseIds),
                    inArray(stockLedgerEntries.locationId, mainLocationIds),
                    inArray(stockLedgerEntries.itemId, itemIds),
                    or(
                      eq(stockLedgerEntries.sourceType, "opening_balance"),
                      and(
                        eq(stockLedgerEntries.sourceType, "adjustment"),
                        ilike(stockLedgerEntries.sourceReference, "OPN-ADJ:%"),
                      ),
                    ),
                  ),
                )
                .orderBy(asc(stockLedgerEntries.createdAt)),
            ])
          : [[], []];

      return {
        matchedItems,
        matchedWarehouses,
        offerings,
        mainLocations,
        balances,
        ledgerHistory,
      };
    },

    async listOpeningStockForExport(
      companyId: string,
      input: {
        warehouseId?: string;
        locationType?: "main" | "in_transit" | "site" | "staging";
        categoryId?: string;
        search?: string;
        allowedWarehouseIds?: string[] | null;
      },
      includePricing: boolean,
      maxRows: number,
    ) {
      if (
        (input.allowedWarehouseIds !== undefined &&
          input.allowedWarehouseIds !== null &&
          input.allowedWarehouseIds.length === 0) ||
        (input.locationType && input.locationType !== "main")
      ) {
        return [];
      }

      const conditions = [
        eq(stockLedgerEntries.companyId, companyId),
        eq(stockLocations.locationType, "main"),
        or(
          eq(stockLedgerEntries.sourceType, "opening_balance"),
          and(
            eq(stockLedgerEntries.sourceType, "adjustment"),
            ilike(stockLedgerEntries.sourceReference, "OPN-ADJ:%"),
          ),
        )!,
      ];
      if (input.allowedWarehouseIds) {
        conditions.push(inArray(stockLedgerEntries.warehouseId, input.allowedWarehouseIds));
      }
      if (input.warehouseId) {
        conditions.push(eq(stockLedgerEntries.warehouseId, input.warehouseId));
      }
      if (input.categoryId) {
        conditions.push(eq(items.categoryId, input.categoryId));
      }
      if (input.search) {
        conditions.push(
          or(
            ilike(items.code, `%${input.search}%`),
            ilike(items.name, `%${input.search}%`),
            ilike(warehouses.name, `%${input.search}%`),
            ilike(brands.name, `%${input.search}%`),
          )!,
        );
      }

      const ledgerRows = await executor
        .select({
          warehouseId: stockLedgerEntries.warehouseId,
          warehouseCode: warehouses.code,
          itemId: stockLedgerEntries.itemId,
          itemCode: items.code,
          brandOfferingId: stockLedgerEntries.brandOfferingId,
          brandCode: brands.code,
          sourceType: stockLedgerEntries.sourceType,
          direction: stockLedgerEntries.direction,
          quantity: stockLedgerEntries.quantity,
          unitCost: stockLedgerEntries.unitCost,
          notes: stockLedgerEntries.notes,
          postingDate: stockLedgerEntries.postingDate,
          createdAt: stockLedgerEntries.createdAt,
        })
        .from(stockLedgerEntries)
        .innerJoin(warehouses, eq(stockLedgerEntries.warehouseId, warehouses.id))
        .innerJoin(stockLocations, eq(stockLedgerEntries.locationId, stockLocations.id))
        .innerJoin(items, eq(stockLedgerEntries.itemId, items.id))
        .leftJoin(itemBrandOfferings, eq(stockLedgerEntries.brandOfferingId, itemBrandOfferings.id))
        .leftJoin(brands, eq(itemBrandOfferings.brandId, brands.id))
        .where(and(...conditions))
        .orderBy(asc(stockLedgerEntries.createdAt), asc(stockLedgerEntries.id));

      if (ledgerRows.length === 0) return [];

      const aggregated = new Map<
        string,
        {
          warehouseCode: string;
          itemCode: string;
          brandCode: string | null;
          netQty: Decimal;
          hasOpening: boolean;
          unitCost: string | null;
          notes: string | null;
          latestDate: Date | null;
        }
      >();

      for (const entry of ledgerRows) {
        const tupleKey = `${entry.warehouseId}::${entry.itemId}::${entry.brandOfferingId ?? ""}`;
        let group = aggregated.get(tupleKey);
        if (!group) {
          group = {
            warehouseCode: entry.warehouseCode,
            itemCode: entry.itemCode,
            brandCode: entry.brandCode ?? null,
            netQty: new Decimal(0),
            hasOpening: false,
            unitCost: null,
            notes: null,
            latestDate: null,
          };
          aggregated.set(tupleKey, group);
        }

        const q = new Decimal(entry.quantity);
        group.netQty = entry.direction === "in" ? group.netQty.plus(q) : group.netQty.minus(q);
        if (entry.sourceType === "opening_balance") {
          if (!group.hasOpening) {
            group.unitCost = entry.unitCost ?? null;
          }
          group.hasOpening = true;
        }
        if (entry.notes) {
          group.notes = entry.notes;
        }
        const entryDate = entry.postingDate ?? entry.createdAt;
        if (entryDate && (!group.latestDate || entryDate > group.latestDate)) {
          group.latestDate = entryDate;
        }
      }

      return [...aggregated.values()]
        .filter((group) => group.hasOpening)
        .sort(
          (a, b) =>
            a.warehouseCode.localeCompare(b.warehouseCode) ||
            a.itemCode.localeCompare(b.itemCode) ||
            (a.brandCode ?? "").localeCompare(b.brandCode ?? ""),
        )
        .slice(0, maxRows)
        .map((group) => ({
          itemCode: group.itemCode,
          warehouseCode: group.warehouseCode,
          brandCode: group.brandCode ?? "",
          quantity: group.netQty.toFixed(4),
          ...(includePricing ? { unitCost: group.unitCost ?? "" } : {}),
          notes: group.notes ?? "",
          asOfDate: group.latestDate ? getBusinessDayString(new Date(group.latestDate)) : "",
        }));
    },

    // ---- Active AMCs Lookups & Export ----
    async loadActiveAmcDropdownLookups(companyId: string) {
      const [customerRows, userRows] = await Promise.all([
        executor
          .select({ code: customers.code, gstin: customers.gstin })
          .from(customers)
          .where(
            and(
              eq(customers.companyId, companyId),
              eq(customers.status, "active"),
            ),
          )
          .orderBy(asc(customers.displayName)),
        executor
          .select({ employeeCode: users.employeeCode, email: users.email })
          .from(users)
          .where(
            and(eq(users.companyId, companyId), eq(users.status, "active")),
          )
          .orderBy(asc(users.name)),
      ]);
      return {
        clientCodes: customerRows
          .map((c) => c.code)
          .filter((c): c is string => Boolean(c)),
        clientGstins: customerRows
          .map((c) => c.gstin)
          .filter((g): g is string => Boolean(g)),
        users: userRows.map((u) => u.employeeCode || u.email),
      };
    },

    async loadActiveAmcValidationContext(
      companyId: string,
      contractNumbers: string[],
      clientGstins: string[],
      clientCodes: string[],
    ) {
      const customerConditions = [];
      if (clientGstins.length > 0)
        customerConditions.push(inArray(customers.gstin, clientGstins));
      if (clientCodes.length > 0)
        customerConditions.push(inArray(customers.code, clientCodes));

      const [existingContracts, matchedCustomers, activeUsers] =
        await Promise.all([
          contractNumbers.length > 0
            ? executor
                .select({
                  id: amcContracts.id,
                  amcNumber: amcContracts.amcNumber,
                  status: amcContracts.status,
                  rowVersion: amcContracts.rowVersion,
                })
                .from(amcContracts)
                .where(
                  and(
                    eq(amcContracts.companyId, companyId),
                    inArray(amcContracts.amcNumber, contractNumbers),
                  ),
                )
            : Promise.resolve([]),
          customerConditions.length > 0
            ? executor
                .select({
                  id: customers.id,
                  code: customers.code,
                  gstin: customers.gstin,
                  displayName: customers.displayName,
                  status: customers.status,
                })
                .from(customers)
                .where(
                  and(
                    eq(customers.companyId, companyId),
                    or(...customerConditions)!,
                  ),
                )
            : Promise.resolve([]),
          executor
            .select({
              id: users.id,
              employeeCode: users.employeeCode,
              emailNormalized: users.emailNormalized,
              status: users.status,
            })
            .from(users)
            .where(
              and(eq(users.companyId, companyId), eq(users.status, "active")),
            ),
        ]);

      const customerIds = matchedCustomers.map((c) => c.id);
      const matchedSites =
        customerIds.length > 0
          ? await executor
              .select({
                id: sites.id,
                customerId: sites.customerId,
                name: sites.name,
                status: sites.status,
              })
              .from(sites)
              .where(
                and(
                  eq(sites.companyId, companyId),
                  inArray(sites.customerId, customerIds),
                ),
              )
          : [];

      return {
        existingContracts,
        matchedCustomers,
        matchedSites,
        activeUsers,
      };
    },

    async listActiveAmcsForExport(
      companyId: string,
      input: {
        status?: typeof amcContracts.$inferSelect.status;
        contractType?: typeof amcContracts.$inferSelect.contractType;
        customerId?: string;
        sourceProjectId?: string;
        search?: string;
        allowedContractIds?: string[] | null;
        sort: string;
        direction: "asc" | "desc";
      },
      includePricing: boolean,
      maxRows: number,
    ) {
      if (
        input.allowedContractIds !== undefined &&
        input.allowedContractIds !== null &&
        input.allowedContractIds.length === 0
      ) {
        return [];
      }
      const conditions = [eq(amcContracts.companyId, companyId)];
      if (input.status) conditions.push(eq(amcContracts.status, input.status));
      if (input.contractType)
        conditions.push(eq(amcContracts.contractType, input.contractType));
      if (input.customerId)
        conditions.push(eq(amcContracts.customerId, input.customerId));
      if (input.sourceProjectId)
        conditions.push(
          eq(amcContracts.sourceProjectId, input.sourceProjectId),
        );
      if (input.allowedContractIds)
        conditions.push(inArray(amcContracts.id, input.allowedContractIds));
      if (input.search) {
        conditions.push(
          or(
            ilike(amcContracts.amcNumber, `%${input.search}%`),
            ilike(customers.displayName, `%${input.search}%`),
            ilike(sites.name, `%${input.search}%`),
          )!,
        );
      }

      const sortColumn =
        input.sort === "amcNumber"
          ? amcContracts.amcNumber
          : input.sort === "endDate"
            ? amcContracts.endDate
            : input.sort === "startDate"
              ? amcContracts.startDate
              : input.sort === "contractValue"
                ? amcContracts.contractValue
                : input.sort === "status"
                  ? amcContracts.status
                  : amcContracts.createdAt;
      const dirFn = input.direction === "asc" ? asc : desc;

      const rows = await executor
        .select({
          amcNumber: amcContracts.amcNumber,
          clientGstin: customers.gstin,
          clientCode: customers.code,
          siteName: sites.name,
          contractType: amcContracts.contractType,
          startDate: amcContracts.startDate,
          endDate: amcContracts.endDate,
          visitFrequency: amcContracts.visitFrequency,
          billingFrequency: amcContracts.billingFrequency,
          contractValue: amcContracts.contractValue,
          currency: amcContracts.currency,
          assignedManagerUserId: amcContracts.assignedManagerUserId,
          defaultTechnicianUserId: amcContracts.defaultTechnicianUserId,
          termsNotes: amcContracts.termsNotes,
        })
        .from(amcContracts)
        .innerJoin(customers, eq(customers.id, amcContracts.customerId))
        .innerJoin(sites, eq(sites.id, amcContracts.siteId))
        .where(and(...conditions))
        .orderBy(dirFn(sortColumn), asc(amcContracts.id))
        .limit(maxRows);

      if (rows.length === 0) return [];

      const userIds = Array.from(
        new Set(
          rows.flatMap((r) =>
            r.defaultTechnicianUserId
              ? [r.assignedManagerUserId, r.defaultTechnicianUserId]
              : [r.assignedManagerUserId],
          ),
        ),
      );
      const userRows =
        userIds.length > 0
          ? await executor
              .select({
                id: users.id,
                employeeCode: users.employeeCode,
                email: users.email,
              })
              .from(users)
              .where(
                and(eq(users.companyId, companyId), inArray(users.id, userIds)),
              )
          : [];
      const userLabelById = new Map(
        userRows.map((u) => [u.id, u.employeeCode || u.email]),
      );

      return rows.map((row) => ({
        contractCode: row.amcNumber,
        clientGstin: row.clientGstin ?? "",
        clientCode: row.clientCode ?? "",
        siteName: row.siteName,
        contractType: row.contractType,
        startDate: row.startDate,
        endDate: row.endDate,
        visitFrequency: row.visitFrequency,
        billingFrequency: row.billingFrequency,
        ...(includePricing ? { contractValue: row.contractValue } : {}),
        currency: row.currency,
        managerCodeOrEmail: userLabelById.get(row.assignedManagerUserId) ?? "",
        technicianCodeOrEmail: row.defaultTechnicianUserId
          ? (userLabelById.get(row.defaultTechnicianUserId) ?? "")
          : "",
        termsNotes: row.termsNotes ?? "",
      }));
    },

    // ---- Employees Lookups & Export ----
    async loadEmployeeDropdownLookups(companyId: string) {
      const activeRoles = await executor
        .select({ id: roles.id, code: roles.code, name: roles.name })
        .from(roles)
        .where(and(eq(roles.companyId, companyId), eq(roles.isActive, true)))
        .orderBy(asc(roles.code));
      return {
        roles: activeRoles.map((r) => r.code),
        statuses: ["active", "disabled"],
      };
    },

    async loadEmployeeValidationContext(companyId: string) {
      const now = new Date();
      const [companyUsers, activeRoles, assignments, adminRoleLinks] = await Promise.all([
        executor
          .select({
            id: users.id,
            employeeCode: users.employeeCode,
            name: users.name,
            email: users.email,
            emailNormalized: users.emailNormalized,
            status: users.status,
            rowVersion: users.rowVersion,
          })
          .from(users)
          .where(eq(users.companyId, companyId)),
        executor
          .select({
            id: roles.id,
            code: roles.code,
            name: roles.name,
            isActive: roles.isActive,
          })
          .from(roles)
          .where(and(eq(roles.companyId, companyId), eq(roles.isActive, true))),
        executor
          .select({
            userId: userRoleAssignments.userId,
            roleId: userRoleAssignments.roleId,
          })
          .from(userRoleAssignments)
          .where(
            and(
              eq(userRoleAssignments.companyId, companyId),
              isNull(userRoleAssignments.branchId),
              lte(userRoleAssignments.validFrom, now),
              or(
                isNull(userRoleAssignments.validUntil),
                gt(userRoleAssignments.validUntil, now),
              ),
            ),
          ),
        executor
          .select({ roleId: rolePermissions.roleId })
          .from(rolePermissions)
          .innerJoin(roles, eq(roles.id, rolePermissions.roleId))
          .where(
            and(
              eq(roles.companyId, companyId),
              eq(roles.isActive, true),
              eq(rolePermissions.permissionCode, "system.access.all"),
            ),
          ),
      ]);

      return { companyUsers, activeRoles, assignments, adminRoleLinks };
    },

    async listEmployeesForExport(
      companyId: string,
      input: {
        status?: "active" | "disabled";
        search?: string;
        sort: "name" | "email" | "status" | "lastLoginAt";
        direction: "asc" | "desc";
      },
      maxRows: number,
    ) {
      const searchCondition = input.search
        ? or(
            ilike(users.name, `%${input.search}%`),
            ilike(users.email, `%${input.search}%`),
            ilike(users.employeeCode, `%${input.search}%`),
          )
        : undefined;

      const where = and(
        eq(users.companyId, companyId),
        input.status ? eq(users.status, input.status) : undefined,
        searchCondition,
      );

      const sortColumn = {
        name: users.name,
        email: users.email,
        status: users.status,
        lastLoginAt: users.lastLoginAt,
      }[input.sort];
      const order = input.direction === "asc" ? asc : desc;

      const rows = await executor
        .select({
          id: users.id,
          employeeCode: users.employeeCode,
          name: users.name,
          email: users.email,
          status: users.status,
        })
        .from(users)
        .where(where)
        .orderBy(order(sortColumn), asc(users.id))
        .limit(maxRows);

      if (rows.length === 0) return [];

      const now = new Date();
      const assignments = await executor
        .select({
          userId: userRoleAssignments.userId,
          roleCode: roles.code,
        })
        .from(userRoleAssignments)
        .innerJoin(roles, eq(roles.id, userRoleAssignments.roleId))
        .where(
          and(
            eq(userRoleAssignments.companyId, companyId),
            inArray(
              userRoleAssignments.userId,
              rows.map((r) => r.id),
            ),
            isNull(userRoleAssignments.branchId),
            eq(roles.isActive, true),
            lte(userRoleAssignments.validFrom, now),
            or(
              isNull(userRoleAssignments.validUntil),
              gt(userRoleAssignments.validUntil, now),
            ),
          ),
        )
        .orderBy(asc(roles.code));

      const roleCodesByUserId = new Map<string, string[]>();
      for (const a of assignments) {
        const arr = roleCodesByUserId.get(a.userId) ?? [];
        arr.push(a.roleCode);
        roleCodesByUserId.set(a.userId, arr);
      }

      return rows.map((row) => ({
        employeeCode: row.employeeCode ?? "",
        name: row.name,
        email: row.email,
        roleCodes: (roleCodesByUserId.get(row.id) ?? []).join(", "),
        status: row.status,
      }));
    },

    // ---- HR Employees Lookups & Export ----
    async loadHrEmployeeLookups(companyId: string) {
      const [branchRows, departmentRows, designationRows, shiftRows] = await Promise.all([
        executor
          .select({ id: branches.id, code: branches.code, name: branches.name })
          .from(branches)
          .where(and(eq(branches.companyId, companyId), eq(branches.isActive, true)))
          .orderBy(asc(branches.code)),
        executor
          .select({ id: hrDepartments.id, code: hrDepartments.code, name: hrDepartments.name })
          .from(hrDepartments)
          .where(and(eq(hrDepartments.companyId, companyId), eq(hrDepartments.isActive, true)))
          .orderBy(asc(hrDepartments.code)),
        executor
          .select({ id: hrDesignations.id, code: hrDesignations.code, name: hrDesignations.name })
          .from(hrDesignations)
          .where(and(eq(hrDesignations.companyId, companyId), eq(hrDesignations.isActive, true)))
          .orderBy(asc(hrDesignations.code)),
        executor
          .select({ id: hrShifts.id, code: hrShifts.code, name: hrShifts.name })
          .from(hrShifts)
          .where(and(eq(hrShifts.companyId, companyId), eq(hrShifts.isActive, true)))
          .orderBy(desc(hrShifts.isDefault), asc(hrShifts.code)),
      ]);
      return {
        branches: branchRows,
        departments: departmentRows,
        designations: designationRows,
        shifts: shiftRows,
      };
    },

    async loadHrEmployeeValidationContext(companyId: string) {
      const [lookups, existingEmployees, companyUsers] = await Promise.all([
        this.loadHrEmployeeLookups(companyId),
        executor
          .select({
            id: hrEmployees.id,
            employeeCode: hrEmployees.employeeCode,
            fullName: hrEmployees.fullName,
            userId: hrEmployees.userId,
            biometricUserId: hrEmployees.biometricUserId,
            reportingManagerEmployeeId: hrEmployees.reportingManagerEmployeeId,
            employmentStatus: hrEmployees.employmentStatus,
            joiningDate: hrEmployees.joiningDate,
            exitDate: hrEmployees.exitDate,
            rowVersion: hrEmployees.rowVersion,
          })
          .from(hrEmployees)
          .where(eq(hrEmployees.companyId, companyId)),
        executor
          .select({
            id: users.id,
            email: users.email,
            emailNormalized: users.emailNormalized,
            name: users.name,
            status: users.status,
          })
          .from(users)
          .where(eq(users.companyId, companyId)),
      ]);
      return {
        ...lookups,
        existingEmployees,
        companyUsers,
      };
    },

    async listHrEmployeesForExport(
      companyId: string,
      input: {
        employmentStatus?: string;
        employmentType?: string;
        departmentId?: string;
        designationId?: string;
        branchId?: string;
        search?: string;
        sort: "employeeCode" | "fullName" | "joiningDate" | "employmentStatus" | "updatedAt";
        direction: "asc" | "desc";
      },
      includeSensitive: boolean,
      maxRows: number,
    ) {
      const manager = alias(hrEmployees, "manager");
      const conditions = [eq(hrEmployees.companyId, companyId)];
      if (input.employmentStatus) {
        conditions.push(eq(hrEmployees.employmentStatus, input.employmentStatus));
      }
      if (input.employmentType) {
        conditions.push(eq(hrEmployees.employmentType, input.employmentType));
      }
      if (input.departmentId) {
        conditions.push(eq(hrEmployees.departmentId, input.departmentId));
      }
      if (input.designationId) {
        conditions.push(eq(hrEmployees.designationId, input.designationId));
      }
      if (input.branchId) {
        conditions.push(eq(hrEmployees.branchId, input.branchId));
      }
      if (input.search) {
        const pattern = `%${input.search}%`;
        conditions.push(
          or(
            ilike(hrEmployees.employeeCode, pattern),
            ilike(hrEmployees.fullName, pattern),
            ilike(hrEmployees.biometricUserId, pattern),
            ilike(hrEmployees.workEmail, pattern),
            ilike(hrEmployees.phone, pattern),
          )!,
        );
      }

      const sortColumn =
        input.sort === "employeeCode"
          ? hrEmployees.employeeCode
          : input.sort === "joiningDate"
            ? hrEmployees.joiningDate
            : input.sort === "employmentStatus"
              ? hrEmployees.employmentStatus
              : input.sort === "updatedAt"
                ? hrEmployees.updatedAt
                : hrEmployees.fullName;
      const orderFn = input.direction === "desc" ? desc : asc;

      const rows = await executor
        .select({
          employeeCode: hrEmployees.employeeCode,
          fullName: hrEmployees.fullName,
          employmentType: hrEmployees.employmentType,
          employmentStatus: hrEmployees.employmentStatus,
          joiningDate: hrEmployees.joiningDate,
          exitDate: hrEmployees.exitDate,
          biometricUserId: hrEmployees.biometricUserId,
          linkedUserEmail: users.email,
          branchCode: branches.code,
          departmentCode: hrDepartments.code,
          designationCode: hrDesignations.code,
          shiftCode: hrShifts.code,
          reportingManagerCode: manager.employeeCode,
          workEmail: hrEmployees.workEmail,
          phone: hrEmployees.phone,
          pan: hrEmployees.pan,
          aadhaarLast4: hrEmployees.aadhaarLast4,
          pfUan: hrEmployees.pfUan,
          esicNumber: hrEmployees.esicNumber,
          bankAccountHolderName: hrEmployees.bankAccountHolderName,
          bankName: hrEmployees.bankName,
          bankBranch: hrEmployees.bankBranch,
          bankAccountNumber: hrEmployees.bankAccountNumber,
          bankIfscCode: hrEmployees.bankIfscCode,
          upiId: hrEmployees.upiId,
        })
        .from(hrEmployees)
        .leftJoin(users, eq(users.id, hrEmployees.userId))
        .leftJoin(branches, eq(branches.id, hrEmployees.branchId))
        .leftJoin(hrDepartments, eq(hrDepartments.id, hrEmployees.departmentId))
        .leftJoin(hrDesignations, eq(hrDesignations.id, hrEmployees.designationId))
        .leftJoin(hrShifts, eq(hrShifts.id, hrEmployees.defaultShiftId))
        .leftJoin(manager, eq(manager.id, hrEmployees.reportingManagerEmployeeId))
        .where(and(...conditions))
        .orderBy(orderFn(sortColumn), asc(hrEmployees.id))
        .limit(maxRows);

      return rows.map((row) => {
        const base = {
          employeeCode: row.employeeCode,
          fullName: row.fullName,
          employmentType: row.employmentType,
          employmentStatus: row.employmentStatus,
          joiningDate: row.joiningDate ?? "",
          exitDate: row.exitDate ?? "",
          biometricUserId: row.biometricUserId ?? "",
          linkedUserEmail: row.linkedUserEmail ?? "",
          branchCode: row.branchCode ?? "",
          departmentCode: row.departmentCode ?? "",
          designationCode: row.designationCode ?? "",
          shiftCode: row.shiftCode ?? "",
          reportingManagerCode: row.reportingManagerCode ?? "",
          workEmail: row.workEmail ?? "",
          phone: row.phone ?? "",
        };
        if (!includeSensitive) {
          return base;
        }
        return {
          ...base,
          pan: row.pan ?? "",
          aadhaarLast4: row.aadhaarLast4 ?? "",
          pfUan: row.pfUan ?? "",
          esicNumber: row.esicNumber ?? "",
          bankAccountHolderName: row.bankAccountHolderName ?? "",
          bankName: row.bankName ?? "",
          bankBranch: row.bankBranch ?? "",
          bankAccountNumber: row.bankAccountNumber ?? "",
          bankIfscCode: row.bankIfscCode ?? "",
          upiId: row.upiId ?? "",
        };
      });
    },
  };
}
