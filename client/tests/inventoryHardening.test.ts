import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { type AxiosAdapter, type AxiosResponse } from "axios";
import { afterEach, describe, expect, it } from "vitest";
import { apiClient, resetRuntimeCsrfForTests, setRuntimeCsrfCookieName } from "@/api/client";
import {
  backfillPoDirectDcFromGrn,
  cancelPoDirectDc,
  createPoDirectDc,
  createRequisitionFromConsumableMir,
  createStockDocument,
  resolveDeliveryDiscrepancy,
} from "@/api/inventory";
import {
  filterSearchableSelectOptions,
  type SearchableSelectOption,
} from "@/components/ui/searchable-select";

describe("SearchableSelect filtering & Inventory hardening API client", () => {
  const originalAdapter = apiClient.defaults.adapter;

  afterEach(() => {
    apiClient.defaults.adapter = originalAdapter;
    resetRuntimeCsrfForTests();
  });

  it("filters SearchableSelect options across label, meta, and keywords with multi-term queries", () => {
    const options: SearchableSelectOption[] = [
      {
        value: "itm-1",
        label: "HYD-001 · Gunmetal Landing Valve 63mm",
        meta: "Newage · IS 5290 Type A",
        keywords: ["hydrant", "valve", "brass"],
      },
      {
        value: "itm-2",
        label: "SPR-014 · Pendent Sprinkler 68°C",
        meta: "HD Fire · K80 Brass",
        keywords: ["sprinkler", "ceiling"],
      },
      {
        value: "itm-3",
        label: "PIP-150 · G.I. Pipe C Class 150mm",
        meta: "Tata · IS 1239",
        keywords: ["pipe", "ms"],
      },
    ];

    expect(filterSearchableSelectOptions(options, "")).toHaveLength(3);
    expect(filterSearchableSelectOptions(options, "newage 63mm").map((o) => o.value)).toEqual([
      "itm-1",
    ]);
    expect(filterSearchableSelectOptions(options, "k80 pendent").map((o) => o.value)).toEqual([
      "itm-2",
    ]);
    expect(filterSearchableSelectOptions(options, "hydrant brass").map((o) => o.value)).toEqual([
      "itm-1",
    ]);
    expect(filterSearchableSelectOptions(options, "nonexistent-sku")).toEqual([]);
  });

  it("sends reason and per-line brandOfferingId when posting opening_balance and site_issue documents", async () => {
    setRuntimeCsrfCookieName("fs_csrf");
    const calls: Array<{ url?: string; body?: unknown }> = [];
    apiClient.defaults.adapter = (async (config) => {
      if (config.url === "/platform/bootstrap") {
        return {
          status: 200,
          statusText: "OK",
          headers: {},
          config,
          data: { data: { csrfCookieName: "fs_csrf" }, requestId: "req-csrf" },
        } as AxiosResponse;
      }
      const parsedBody =
        typeof config.data === "string" ? JSON.parse(config.data) : config.data;
      calls.push({ url: config.url, body: parsedBody });
      return {
        status: 201,
        statusText: "Created",
        headers: {},
        config,
        data: {
          data: {
            document: {
              id: "doc-1",
              documentNumber: "STK-DOC-2026-00010",
              documentType: parsedBody.documentType,
              status: "posted",
              sourceWarehouseId: parsedBody.sourceWarehouseId ?? null,
              sourceWarehouseName: null,
              destinationWarehouseId: parsedBody.destinationWarehouseId ?? null,
              destinationWarehouseName: null,
              projectId: parsedBody.projectId ?? null,
              projectTitle: null,
              referenceNumber: parsedBody.referenceNumber ?? null,
              documentDate: parsedBody.documentDate,
              notes: parsedBody.notes ?? "",
              postedAt: "2026-12-18T10:00:00.000Z",
              postedByUserId: "u-1",
              postedByUserName: "Admin",
              createdAt: "2026-12-18T10:00:00.000Z",
            },
          },
          requestId: "req-1",
        },
      } as AxiosResponse;
    }) satisfies AxiosAdapter;

    const opening = await createStockDocument({
      documentType: "opening_balance",
      destinationWarehouseId: "wh-1",
      documentDate: "2026-12-18",
      notes: "Initial stock count from signed sheet",
      lines: [
        {
          itemId: "itm-1",
          brandOfferingId: "off-1",
          quantity: "12.0000",
          unitRate: "4500.0000",
        },
      ],
    });
    expect(opening.documentType).toBe("opening_balance");

    const siteIssue = await createStockDocument({
      documentType: "site_issue",
      sourceWarehouseId: "wh-1",
      projectId: "proj-1",
      documentDate: "2026-12-18",
      reason: "Emergency replacement after pressure test leak",
      notes: "Signed by site engineer",
      lines: [
        {
          itemId: "itm-1",
          brandOfferingId: "off-1",
          quantity: "2.0000",
          unitRate: "4500.0000",
        },
      ],
    });
    expect(siteIssue.documentType).toBe("site_issue");

    expect(calls).toHaveLength(2);
    expect(calls[0]).toEqual({
      url: "/inventory/documents",
      body: {
        documentType: "opening_balance",
        destinationWarehouseId: "wh-1",
        documentDate: "2026-12-18",
        notes: "Initial stock count from signed sheet",
        lines: [
          {
            itemId: "itm-1",
            brandOfferingId: "off-1",
            quantity: "12.0000",
            unitRate: "4500.0000",
          },
        ],
      },
    });
    expect(calls[1]).toEqual({
      url: "/inventory/documents",
      body: {
        documentType: "site_issue",
        sourceWarehouseId: "wh-1",
        projectId: "proj-1",
        documentDate: "2026-12-18",
        reason: "Emergency replacement after pressure test leak",
        notes: "Signed by site engineer",
        lines: [
          {
            itemId: "itm-1",
            brandOfferingId: "off-1",
            quantity: "2.0000",
            unitRate: "4500.0000",
          },
        ],
      },
    });
  });

  it("calls from-consumable-mir API and maintains Session 2 UI & rupee-redaction contracts", async () => {
    setRuntimeCsrfCookieName("fs_csrf");
    const calls: Array<{ url?: string; body?: unknown }> = [];
    apiClient.defaults.adapter = (async (config) => {
      if (config.url === "/platform/bootstrap") {
        return {
          status: 200,
          statusText: "OK",
          headers: {},
          config,
          data: { data: { csrfCookieName: "fs_csrf" }, requestId: "req-csrf" },
        } as AxiosResponse;
      }
      const parsedBody =
        typeof config.data === "string" ? JSON.parse(config.data) : config.data;
      calls.push({ url: config.url, body: parsedBody });
      return {
        status: 201,
        statusText: "Created",
        headers: {},
        config,
        data: {
          data: {
            requisitionId: "req-cons-1",
            requisitionNumber: "REQ-2026-00042",
          },
          requestId: "req-2",
        },
      } as AxiosResponse;
    }) satisfies AxiosAdapter;

    const req = await createRequisitionFromConsumableMir({ mirId: "mir-cons-9" });
    expect(req).toEqual({
      requisitionId: "req-cons-1",
      requisitionNumber: "REQ-2026-00042",
    });
    expect(calls[0]).toEqual({
      url: "/procurement/requisitions/from-consumable-mir",
      body: { mirId: "mir-cons-9" },
    });

    const projectPageSrc = readFileSync(
      resolve(__dirname, "../src/features/projects/ProjectPage.tsx"),
      "utf8",
    );
    const boqStatusSrc = readFileSync(
      resolve(__dirname, "../src/features/projects/components/ProjectBoqStatusSection.tsx"),
      "utf8",
    );
    const consumablesTabSrc = readFileSync(
      resolve(__dirname, "../src/features/projects/components/ProjectConsumablesTab.tsx"),
      "utf8",
    );
    const fulfillmentSrc = readFileSync(
      resolve(__dirname, "../src/features/procurement/QuotationFulfillmentPage.tsx"),
      "utf8",
    );
    const variationsSrc = readFileSync(
      resolve(__dirname, "../src/features/projects/execution/VariationsTab.tsx"),
      "utf8",
    );
    const requisitionsSrc = readFileSync(
      resolve(__dirname, "../src/features/procurement/RequisitionsPage.tsx"),
      "utf8",
    );

    expect(projectPageSrc).toContain("BOQ Materials");
    expect(projectPageSrc).toContain("Consumables &amp; Non-BOQ");
    expect(projectPageSrc).toContain("Deliveries &amp; Returns");
    expect(projectPageSrc).not.toMatch(/consumablesBudget/i);
    expect(consumablesTabSrc).not.toMatch(/consumablesBudget|₹|INR/i);
    expect(boqStatusSrc).toContain("Request BOQ Materials");
    expect(boqStatusSrc).toContain("Awaiting Stock → Purchase");
    expect(boqStatusSrc).toContain("Store Dispatch");
    expect(fulfillmentSrc).toContain("{canCreateRequisition && (");
    expect(requisitionsSrc).toContain("Site Consumable Shortages");
    expect(variationsSrc).toContain("hasCommercialData");
    expect(variationsSrc).toContain('size="xl"');
  });

  it("calls unified resolveDeliveryDiscrepancy API and enforces shared dialog & RBAC/status gating", async () => {
    setRuntimeCsrfCookieName("fs_csrf");
    const calls: Array<{ url?: string; body?: unknown }> = [];
    apiClient.defaults.adapter = (async (config) => {
      if (config.url === "/platform/bootstrap") {
        return {
          status: 200,
          statusText: "OK",
          headers: {},
          config,
          data: { data: { csrfCookieName: "fs_csrf" }, requestId: "req-csrf" },
        } as AxiosResponse;
      }
      const parsedBody =
        typeof config.data === "string" ? JSON.parse(config.data) : config.data;
      calls.push({ url: config.url, body: parsedBody });
      return {
        status: 200,
        statusText: "OK",
        headers: {},
        config,
        data: {
          data: {
            challan: {
              id: "dc-1",
              dcNumber: "DC-2026-00010",
              status: "resolved",
              resolutionType: "replacement_dc",
              replacementDcId: "dc-2",
            },
            discrepancy: {
              id: "disc-1",
              dcId: "dc-1",
              status: "resolved",
              resolutionType: "replacement_dc",
            },
            replacementMir: {
              id: "mir-rep-1",
              mirNumber: "MIR-2026-00021",
              status: "dispatched",
            },
            replacementDc: {
              id: "dc-2",
              dcNumber: "DC-2026-00011",
              status: "dispatched",
            },
          },
          requestId: "req-resolve",
        },
      } as AxiosResponse;
    }) satisfies AxiosAdapter;

    const result = await resolveDeliveryDiscrepancy("dc-1", {
      rowVersion: 3,
      resolutionType: "replacement_dc",
      resolutionNotes: "Resend 2 damaged valves immediately",
      dispatchImmediately: true,
    });

    expect(result.replacementMir?.mirNumber).toBe("MIR-2026-00021");
    expect(result.replacementDc?.dcNumber).toBe("DC-2026-00011");
    expect(calls[0]).toEqual({
      url: "/inventory/delivery-challans/dc-1/resolve-discrepancy",
      body: {
        rowVersion: 3,
        resolutionType: "replacement_dc",
        resolutionNotes: "Resend 2 damaged valves immediately",
        dispatchImmediately: true,
      },
    });

    const dialogSrc = readFileSync(
      resolve(__dirname, "../src/features/inventory/components/ResolveDiscrepancyDialog.tsx"),
      "utf8",
    );
    const projectPageSrc = readFileSync(
      resolve(__dirname, "../src/features/projects/ProjectPage.tsx"),
      "utf8",
    );
    const stockPageSrc = readFileSync(
      resolve(__dirname, "../src/features/inventory/InventoryStockPage.tsx"),
      "utf8",
    );

    expect(dialogSrc).toContain('"picking_error"');
    expect(dialogSrc).toContain('"replacement_dc"');
    expect(dialogSrc).toContain('"write_off"');
    expect(dialogSrc).toContain('"return_damaged_to_store"');
    expect(dialogSrc).toContain("Dispatch replacement DC now if in stock");
    expect(dialogSrc).toContain("resolveDeliveryDiscrepancy");

    expect(projectPageSrc).toContain("<ResolveDiscrepancyDialog");
    expect(projectPageSrc).toContain("canResolveDiscrepancy &&");
    expect(projectPageSrc).toContain('dc.status === "discrepancy_pending"');
    expect(projectPageSrc).not.toContain("resolveDiscrepancyReport");

    expect(stockPageSrc).toContain("<ResolveDiscrepancyDialog");
    expect(stockPageSrc).toContain("canResolveDiscrepancy &&");
    expect(stockPageSrc).toContain('dc.status === "discrepancy_pending"');
    expect(stockPageSrc).not.toContain("return_to_store");
    expect(stockPageSrc).not.toContain("write_off_transit_loss");
    expect(stockPageSrc).not.toContain("picking_error_restock");
  });

  it("calls po_direct DC APIs (from-po, from-grn, cancel) and maintains PO/Project UI contracts", async () => {
    setRuntimeCsrfCookieName("fs_csrf");
    const calls: Array<{ url?: string; body?: unknown }> = [];
    apiClient.defaults.adapter = (async (config) => {
      if (config.url === "/platform/bootstrap") {
        return {
          status: 200,
          statusText: "OK",
          headers: {},
          config,
          data: { data: { csrfCookieName: "fs_csrf" }, requestId: "req-csrf" },
        } as AxiosResponse;
      }
      const parsedBody =
        typeof config.data === "string" ? JSON.parse(config.data) : config.data;
      calls.push({ url: config.url, body: parsedBody });
      return {
        status: 200,
        statusText: "OK",
        headers: {},
        config,
        data: {
          data: {
            challan: {
              id: "dc-direct-1",
              dcNumber: "DC-2026-00050",
              sourceType: "po_direct",
              status: "dispatched",
            },
          },
          requestId: "req-direct",
        },
      } as AxiosResponse;
    }) satisfies AxiosAdapter;

    const created = await createPoDirectDc({
      purchaseOrderId: "po-1",
      vendorChallanNumber: "VCH-101",
      transporterName: "SafeHaul",
      vehicleNumber: "GJ-01-XX-9001",
      lines: [{ purchaseOrderLineId: "pol-1", dispatchedQty: "6.0000" }],
    });
    expect(created.dcNumber).toBe("DC-2026-00050");

    await backfillPoDirectDcFromGrn("grn-1", { receiverName: "Site Eng" });
    await cancelPoDirectDc("dc-direct-1", {
      rowVersion: 1,
      reason: "Rescheduled truck",
    });

    expect(calls).toEqual([
      {
        url: "/inventory/delivery-challans/from-po",
        body: {
          purchaseOrderId: "po-1",
          vendorChallanNumber: "VCH-101",
          transporterName: "SafeHaul",
          vehicleNumber: "GJ-01-XX-9001",
          lines: [{ purchaseOrderLineId: "pol-1", dispatchedQty: "6.0000" }],
        },
      },
      {
        url: "/inventory/delivery-challans/from-grn/grn-1",
        body: { receiverName: "Site Eng" },
      },
      {
        url: "/inventory/delivery-challans/dc-direct-1/cancel",
        body: { rowVersion: 1, reason: "Rescheduled truck" },
      },
    ]);

    const poWorkspaceSrc = readFileSync(
      resolve(__dirname, "../src/features/procurement/PurchaseOrderWorkspacePage.tsx"),
      "utf8",
    );
    const projectPageSrc = readFileSync(
      resolve(__dirname, "../src/features/projects/ProjectPage.tsx"),
      "utf8",
    );
    const stockPageSrc = readFileSync(
      resolve(__dirname, "../src/features/inventory/InventoryStockPage.tsx"),
      "utf8",
    );

    expect(poWorkspaceSrc).toContain("Generate Site DC");
    expect(poWorkspaceSrc).toContain("Generate Company DC (PDF)");
    expect(poWorkspaceSrc).toContain("Site DCs");
    expect(poWorkspaceSrc).toContain("Cancel DC");
    expect(projectPageSrc).toContain("Direct Delivery");
    expect(projectPageSrc).not.toContain("dc.vendorChallanNumber");
    expect(stockPageSrc).toContain("Direct Delivery");
  });
});
