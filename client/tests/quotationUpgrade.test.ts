import { type AxiosAdapter, type AxiosResponse } from "axios";
import { afterEach, describe, expect, it } from "vitest";
import { apiClient, resetRuntimeCsrfForTests, setRuntimeCsrfCookieName } from "@/api/client";
import {
  applyPreferredQuotationOfferings,
  quotationQueueExcelUrl,
  quotationQueueQuery,
} from "@/api/quotations";

describe("Upgraded Quotation Queue Status, Excel Export & Preferred Offerings Contract", () => {
  const originalAdapter = apiClient.defaults.adapter;

  afterEach(() => {
    apiClient.defaults.adapter = originalAdapter;
    resetRuntimeCsrfForTests();
  });

  it("sends not_prepared status and commercialState sort to /engineering/quotations", async () => {
    const calls: Array<{ url?: string; params?: unknown }> = [];
    const adapter: AxiosAdapter = async (config) => {
      calls.push({ url: config.url, params: config.params });
      return {
        status: 200,
        statusText: "OK",
        headers: {},
        config,
        data: { data: { items: [], total: 0, page: 1, pageSize: 20 } },
      } as AxiosResponse;
    };
    apiClient.defaults.adapter = adapter;

    const opts = quotationQueueQuery({
      status: "not_prepared",
      commercialState: "quoted",
      page: 1,
      pageSize: 20,
      sort: "commercialState",
      direction: "asc",
    });
    await opts.queryFn!({ signal: new AbortController().signal } as never);

    expect(calls[0]!.url).toBe("/engineering/quotations");
    expect(calls[0]!.params).toEqual({
      status: "not_prepared",
      commercialState: "quoted",
      page: 1,
      pageSize: 20,
      sort: "commercialState",
      direction: "asc",
    });
  });

  it("builds filtered queue export URL and calls apply-preferred endpoint cleanly", async () => {
    const url = quotationQueueExcelUrl({
      status: "issued",
      search: "Apex",
      sort: "grandTotal",
      direction: "desc",
    });
    expect(url).toContain("/engineering/quotations/export.xlsx");
    expect(url).toContain("status=issued");
    expect(url).toContain("search=Apex");
    expect(url).toContain("sort=grandTotal");

    const calls: Array<{ method?: string; url?: string; data?: unknown }> = [];
    setRuntimeCsrfCookieName("fs_csrf");
    apiClient.defaults.adapter = async (config) => {
      calls.push({
        method: config.method?.toUpperCase(),
        url: config.url,
        data: config.data ? JSON.parse(String(config.data)) : undefined,
      });
      return {
        status: 200,
        statusText: "OK",
        headers: {},
        config,
        data: { data: { appliedCount: 3, revision: {}, lines: [] } },
      } as AxiosResponse;
    };

    const res = await applyPreferredQuotationOfferings("job-1", "rev-2", {
      expectedVersion: 4,
      lineIds: ["qline-1", "qline-2", "qline-3"],
    });
    expect(res.appliedCount).toBe(3);
    expect(calls[0]).toEqual({
      method: "POST",
      url: "/engineering/design-jobs/job-1/quotations/rev-2/lines/apply-preferred",
      data: {
        expectedVersion: 4,
        lineIds: ["qline-1", "qline-2", "qline-3"],
      },
    });
  });
});
