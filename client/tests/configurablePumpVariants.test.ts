import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { type AxiosAdapter, type AxiosResponse } from "axios";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { apiClient, resetRuntimeCsrfForTests, setRuntimeCsrfCookieName } from "@/api/client";
import type { ConfigurableFamilyInfo } from "@/api/engineering";
import {
  matchFamilyVariant,
  reactivateMasterItem,
  resolveFamilyVariant,
} from "@/api/masters";
import {
  buildVariantSpecsPayload,
  InlineVariantConfigurator,
  isValidPositiveSpecDecimal,
  parseInitialSpecEntry,
  sanitizeDecimalInput,
} from "@/components/shared/InlineVariantConfigurator";
import { InlineBoqGrid, type InlineBoqLineValue } from "@/features/engineering/components/InlineBoqGrid";
import { filterConfigurableFamilies } from "@/lib/catalogSearch";

const electricPumpFamily: ConfigurableFamilyInfo = {
  id: "fam-elec-1",
  code: "ELECTRIC_PUMP",
  name: "Main Electric Fire Pump",
  categoryId: "cat-pump-1",
  categoryName: "Fire Pumps & Diesel Engines",
  defaultUnitId: "unit-nos",
  unitSymbol: "Nos",
  allowFractional: false,
  groupVariantsInPdf: false,
  allowInlineVariantConfig: true,
  variantCodePrefix: "PMP-ELCX",
  variantNameTemplate: "ELECTRIC DRIVEN MAIN PUMP {flow} {head}M HEAD {power} HP",
  variantLabelTemplate: "{flow} · {head}m · {power} HP",
  specifications: [
    {
      key: "flow",
      label: "Flow",
      valueType: "number",
      unitLabel: "LPM",
      unitOptionsJsonb: [
        { unit: "LPM", toBaseFactor: 1 },
        { unit: "m3/hr", toBaseFactor: 16.666667 },
      ],
      isRequired: true,
      sortOrder: 1,
    },
    {
      key: "head",
      label: "Head",
      valueType: "number",
      unitLabel: "m",
      unitOptionsJsonb: [{ unit: "m", toBaseFactor: 1 }],
      isRequired: true,
      sortOrder: 2,
    },
    {
      key: "power",
      label: "Power",
      valueType: "number",
      unitLabel: "HP",
      unitOptionsJsonb: [{ unit: "HP", toBaseFactor: 1 }],
      isRequired: true,
      sortOrder: 3,
    },
  ],
};

describe("Configurable Pump Variants UI, Numeric Input UX & API Contract", () => {
  const originalAdapter = apiClient.defaults.adapter;

  afterEach(() => {
    apiClient.defaults.adapter = originalAdapter;
    resetRuntimeCsrfForTests();
  });

  it("pins only allowInlineVariantConfig families and filters cleanly by query tokens", () => {
    const families: ConfigurableFamilyInfo[] = [
      electricPumpFamily,
      {
        id: "fam-pipe-1",
        code: "GI_B_PIPE",
        name: "GI B Class Pipe",
        categoryId: "cat-pipe-1",
        allowInlineVariantConfig: false,
      },
    ];

    expect(filterConfigurableFamilies(families, "")).toEqual([electricPumpFamily]);
    expect(filterConfigurableFamilies(families, "electric pump")).toEqual([
      electricPumpFamily,
    ]);
    expect(filterConfigurableFamilies(families, "diesel")).toEqual([
      electricPumpFamily,
    ]);
    expect(filterConfigurableFamilies(families, "jockey")).toEqual([]);
  });

  it("enforces clean text/decimal input sanitization (empty backspace, partial decimal, positive checks)", () => {
    expect(sanitizeDecimalInput("")).toBe("");
    expect(sanitizeDecimalInput("8")).toBe("8");
    expect(sanitizeDecimalInput("80.")).toBe("80.");
    expect(sanitizeDecimalInput("7.5")).toBe("7.5");
    expect(sanitizeDecimalInput("80..")).toBeNull();
    expect(sanitizeDecimalInput("-5")).toBeNull();
    expect(sanitizeDecimalInput("60HP")).toBeNull();

    expect(isValidPositiveSpecDecimal("")).toBe(false);
    expect(isValidPositiveSpecDecimal("0")).toBe(false);
    expect(isValidPositiveSpecDecimal("80.")).toBe(false);
    expect(isValidPositiveSpecDecimal("80")).toBe(true);
    expect(isValidPositiveSpecDecimal("7.5")).toBe(true);

    const parsed = parseInitialSpecEntry("273 m3/hr", electricPumpFamily.specifications![0]!);
    expect(parsed).toEqual({ valueText: "273", unit: "m3/hr" });

    const payload = buildVariantSpecsPayload(electricPumpFamily.specifications!, {
      flow: { valueText: "273", unit: "m3/hr" },
      head: { valueText: "105", unit: "m" },
      power: { valueText: "170", unit: "HP" },
    });
    expect(payload.valid).toBe(true);
    expect(payload.specs).toEqual({
      flow: { value: 273, unit: "m3/hr" },
      head: { value: 105, unit: "m" },
      power: { value: 170, unit: "HP" },
    });
  });

  it("renders InlineVariantConfigurator strictly with type='text' inputMode='decimal' and locks Specs outside draft/returned", () => {
    const queryClient = new QueryClient();
    const html = renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(InlineVariantConfigurator, {
          family: electricPumpFamily,
          initialSpecValues: { flow: "273 m3/hr", head: 105, power: 170 },
          canReactivateInactive: true,
          onApplyItem: () => {},
          onCancel: () => {},
        }),
      ),
    );
    expect(html).toContain('inputMode="decimal"');
    expect(html).toContain('type="text"');
    expect(html).not.toContain('type="number"');
    expect(html).toContain("m³/hr");
    expect(html).toContain("PMP-ELCX-*");

    const sampleLine: InlineBoqLineValue = {
      id: "10000000-0000-4000-8000-000000000001",
      clientId: "c1",
      parentLineId: null,
      parentClientId: null,
      lineVisibility: "customer",
      itemId: "20000000-0000-4000-8000-000000000001",
      itemCode: "PMP-ELCX-031",
      itemName: "ELECTRIC DRIVEN MAIN PUMP 2280 LPM 80M HEAD 60 HP",
      familyId: electricPumpFamily.id,
      unitId: "unit-nos",
      unitSymbol: "Nos",
      allowFractional: false,
      section: "Pump House",
      quantity: "1",
      notes: null,
    };

    const lockedGridHtml = renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(InlineBoqGrid, {
          lines: [sampleLine],
          resetKey: "r1",
          catalogItems: [],
          configurableFamilies: [electricPumpFamily],
          boqStatus: "design_head_review",
          sections: ["Pump House"],
          readOnly: false,
        }),
      ),
    );
    expect(lockedGridHtml).toContain("Specs locked");
    expect(lockedGridHtml).toMatch(/<button[^>]*disabled[^>]*>[\s\S]*?Specs<\/button>/);
  });

  it("calls match-variant, resolve-variant, and reactivate endpoints cleanly", async () => {
    const calls: Array<{ method?: string; url?: string; params?: unknown; data?: unknown }> = [];
    const adapter: AxiosAdapter = async (config) => {
      calls.push({
        method: config.method?.toUpperCase(),
        url: config.url,
        params: config.params,
        data: config.data ? JSON.parse(String(config.data)) : undefined,
      });
      return {
        status: 200,
        statusText: "OK",
        headers: {},
        config,
        data: {
          data: {
            status: "exact_match",
            previewCode: "PMP-ELCX-031",
            previewName: "ELECTRIC DRIVEN MAIN PUMP 2280 LPM 80M HEAD 60 HP",
            previewVariantLabel: "2280 LPM · 80m · 60 HP",
            canonicalSpecKey: "flow=2280LPM|head=80M|power=60HP",
            created: false,
            item: { id: "item-31", code: "PMP-ELCX-031" },
          },
        },
      } as AxiosResponse;
    };
    setRuntimeCsrfCookieName("fs_csrf");
    apiClient.defaults.adapter = adapter;

    await matchFamilyVariant("fam-elec-1", {
      flow: { value: 2280, unit: "LPM" },
      head: { value: 80, unit: "m" },
      power: { value: 60, unit: "HP" },
    });
    await resolveFamilyVariant("fam-elec-1", {
      flow: { value: 2280, unit: "LPM" },
      head: { value: 80, unit: "m" },
      power: { value: 75, unit: "HP" },
    });
    await reactivateMasterItem("item-30", 1);

    expect(calls[0]!.method).toBe("GET");
    expect(calls[0]!.url).toBe("/masters/item-families/fam-elec-1/match-variant");
    expect(calls[1]!.method).toBe("POST");
    expect(calls[1]!.url).toBe("/masters/item-families/fam-elec-1/resolve-variant");
    expect(calls[2]!.method).toBe("POST");
    expect(calls[2]!.url).toBe("/masters/items/item-30/reactivate");
  });
});
