import { type AxiosAdapter, type AxiosResponse } from "axios";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { apiClient, resetRuntimeCsrfForTests, setRuntimeCsrfCookieName } from "@/api/client";
import {
  boqTechnicalExcelUrl,
  boqTemplateExcelUrl,
  designJobsQuery,
  duplicateBoqLines,
} from "@/api/engineering";
import { projectBoqStatusExcelUrl } from "@/api/projects";
import { InlineBoqGrid, type InlineBoqLineValue } from "@/features/engineering/components/InlineBoqGrid";

describe("Upgraded BOQ Tables, Status Queue & API Helpers", () => {
  const originalAdapter = apiClient.defaults.adapter;

  afterEach(() => {
    apiClient.defaults.adapter = originalAdapter;
    resetRuntimeCsrfForTests();
  });

  it("passes boqStatus filter & boqStatus sorting to /engineering/design-jobs", async () => {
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

    const opts = designJobsQuery({
      boqStatus: "returned",
      page: 1,
      pageSize: 20,
      sort: "boqStatus",
      direction: "asc",
    });
    await opts.queryFn!({ signal: new AbortController().signal } as never);

    expect(calls[0]!.url).toBe("/engineering/design-jobs");
    expect(calls[0]!.params).toEqual({
      boqStatus: "returned",
      page: 1,
      pageSize: 20,
      sort: "boqStatus",
      direction: "asc",
    });
  });

  it("builds filtered BOQ status Excel URL & technical/template Excel URLs and invokes duplicate API", async () => {
    const url = projectBoqStatusExcelUrl("proj-123", {
      section: "Pump House",
      status: "partial",
      hideComplete: true,
      sort: "shortage",
      direction: "desc",
    });
    expect(url).toContain("/projects/proj-123/boq-status/export.xlsx?");
    expect(url).toContain("section=Pump+House");
    expect(url).toContain("status=partial");
    expect(url).toContain("hideComplete=true");
    expect(url).toContain("sort=shortage");
    expect(url).toContain("direction=desc");

    expect(boqTechnicalExcelUrl("job-1", "boq-1")).toContain(
      "/engineering/design-jobs/job-1/boqs/boq-1/export/technical-excel",
    );
    expect(boqTemplateExcelUrl("tpl-1")).toContain(
      "/engineering/boq-templates/tpl-1/export/excel",
    );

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
        data: { data: { rowVersion: 3, technicalLines: [] } },
      } as AxiosResponse;
    };

    const dup = await duplicateBoqLines("job-1", "boq-1", {
      expectedVersion: 2,
      lineIds: ["line-1"],
    });
    expect(dup.rowVersion).toBe(3);
    expect(calls[0]).toEqual({
      method: "POST",
      url: "/engineering/design-jobs/job-1/boqs/boq-1/lines/duplicate",
      data: { expectedVersion: 2, lineIds: ["line-1"] },
    });
  });

  it("renders multi-select checkboxes, collapse controls, and duplicate row actions inside InlineBoqGrid", () => {
    const sampleLines: InlineBoqLineValue[] = [
      {
        id: "line-1",
        clientId: "cid-1",
        parentLineId: null,
        parentClientId: null,
        lineVisibility: "customer",
        itemId: "00000000-0000-4000-8000-000000000001",
        itemCode: "PMP-ELCX-031",
        itemName: "Electric Pump",
        specification: "2280 LPM",
        unitId: "unit-1",
        unitSymbol: "Nos",
        allowFractional: false,
        section: "Pump House",
        quantity: "1",
        notes: "",
      },
      {
        id: "line-2",
        clientId: "cid-2",
        parentLineId: null,
        parentClientId: null,
        lineVisibility: "customer",
        itemId: "00000000-0000-4000-8000-000000000002",
        itemCode: "PIP-GI-050",
        itemName: "GI Pipe",
        specification: "50mm",
        unitId: "unit-2",
        unitSymbol: "Mtr",
        allowFractional: true,
        section: "Hydrant",
        quantity: "100",
        notes: "",
      },
    ];

    const html = renderToStaticMarkup(
      createElement(InlineBoqGrid, {
        lines: sampleLines,
        resetKey: "test:1",
        catalogItems: [],
        sections: ["Pump House", "Hydrant"],
        readOnly: false,
      }),
    );

    expect(html).toContain("Collapse All");
    expect(html).toContain('aria-label="Select all rows in Pump House"');
    expect(html).toContain('aria-label="Select Electric Pump"');
    expect(html).toContain('aria-label="Duplicate Electric Pump"');
  });
});
