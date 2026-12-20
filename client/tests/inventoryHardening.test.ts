import { type AxiosAdapter, type AxiosResponse } from "axios";
import { afterEach, describe, expect, it } from "vitest";
import { apiClient, resetRuntimeCsrfForTests, setRuntimeCsrfCookieName } from "@/api/client";
import { createStockDocument } from "@/api/inventory";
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
});
