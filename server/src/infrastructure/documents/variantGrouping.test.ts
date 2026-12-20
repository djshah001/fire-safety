import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { Decimal } from "decimal.js";
import {
  buildBoqPresentation,
  groupSectionLinesForDocuments,
  resolveVariantLabel,
  type FamilySpecMetaItem,
  type PresentationInputLine,
} from "@fire-safety/shared/pdf-templates";
import { renderCustomerBoqOrQuotationExcel } from "../../modules/engineering/customerExcel.js";
import { buildQuotationHtml } from "../../modules/engineering/quotation.template.js";

const PIPE_SPECS: FamilySpecMetaItem[] = [
  { key: "diameter", label: "Nominal Diameter", unitLabel: "mm", sortOrder: 0 },
];

const MS_C_SCOPE =
  "Supply, fabrication, erection, welding, testing and painting of MS 'C' Class heavy duty ERW black steel pipeline conforming to IS:1239 / IS:3589.";
const MS_C_UG_SCOPE =
  "Supply, laying in trench, welding, testing and anti-corrosive wrapping/coating of underground MS 'C' Class ERW black steel pipeline.";

function makeLine(
  overrides: Partial<PresentationInputLine> = {},
): PresentationInputLine {
  return {
    section: "Hydrant System",
    categoryName: "Pipes",
    categoryDisplayOrder: 1,
    lineNumber: 1,
    sortOrder: 1,
    lineVisibility: "customer",
    itemCode: "ITM-1",
    itemName: "Item 1",
    specification: "Default spec",
    brandName: "Jindal Star",
    quantity: "10",
    unitSymbol: "MTR",
    unitRate: "100.00",
    supplyRate: "80.00",
    labourRate: "20.00",
    miscellaneousRate: "0.00",
    markupPercent: "0.00",
    markupAmount: "0.00",
    quotedUnitRate: "100.00",
    discountAmount: "0.00",
    lineTotal: "1000.00",
    ...overrides,
  };
}

describe("Structured Family Variant Grouping Engine", () => {
  it("pipes_merge_cleanly: merges consecutive PIP-MSC-009, 007, 006, 004, 001 into 1 parent + a-e", () => {
    const lines = [
      { code: "PIP-MSC-009", dia: "150", qty: "50", rate: "1200.00", total: "60000.00" },
      { code: "PIP-MSC-007", dia: "100", qty: "80", rate: "900.00", total: "72000.00" },
      { code: "PIP-MSC-006", dia: "80", qty: "60", rate: "700.00", total: "42000.00" },
      { code: "PIP-MSC-004", dia: "50", qty: "40", rate: "500.00", total: "20000.00" },
      { code: "PIP-MSC-001", dia: "25", qty: "20", rate: "300.00", total: "6000.00" },
    ].map((item, idx) =>
      makeLine({
        lineNumber: 47 + idx,
        sortOrder: 47 + idx,
        itemCode: item.code,
        itemName: `MS Pipe C Class ${item.dia} mm`,
        specification: `${MS_C_SCOPE}\nNominal Diameter: ${item.dia} mm`,
        familyId: "fam-ms-c-pipe",
        familyCode: "MS_C_PIPE",
        familyName: "MS 'C' Class Black Steel Pipe (IS 1239 / IS 3589)",
        familyScopeDescription: MS_C_SCOPE,
        groupVariantsInDocuments: true,
        specificationValues: { diameter: item.dia },
        familySpecsMeta: PIPE_SPECS,
        quantity: item.qty,
        quotedUnitRate: item.rate,
        lineTotal: item.total,
      }),
    );

    const grouped = groupSectionLinesForDocuments(lines);
    expect(grouped).toHaveLength(6);

    const parent = grouped[0]!;
    expect(parent.kind).toBe("group_parent");
    if (parent.kind !== "group_parent") throw new Error("Expected group_parent");
    expect(parent.srNo).toBe("1");
    expect(parent.title).toBe("MS 'C' Class Black Steel Pipe (IS 1239 / IS 3589)");
    expect(parent.description).toBe(MS_C_SCOPE);

    const children = grouped.slice(1);
    expect(children.map((row) => row.kind)).toEqual([
      "group_child",
      "group_child",
      "group_child",
      "group_child",
      "group_child",
    ]);
    expect(children.map((row) => row.srNo)).toEqual(["a", "b", "c", "d", "e"]);
    expect(
      children.map((row) => (row.kind === "group_child" ? row.description : "")),
    ).toEqual([
      "150 mm nominal dia.",
      "100 mm nominal dia.",
      "80 mm nominal dia.",
      "50 mm nominal dia.",
      "25 mm nominal dia.",
    ]);
  });

  it("aboveground_and_underground_do_not_cross_merge: splits MS_C_PIPE and MS_C_PIPE_UG", () => {
    const lines = [
      makeLine({
        lineNumber: 1,
        sortOrder: 1,
        itemCode: "PIP-MSC-004",
        itemName: "MS Pipe C Class 50 mm",
        familyId: "fam-ms-c-pipe",
        familyCode: "MS_C_PIPE",
        familyName: "MS 'C' Class Aboveground Pipe",
        familyScopeDescription: MS_C_SCOPE,
        groupVariantsInDocuments: true,
        specificationValues: { diameter: "50" },
        familySpecsMeta: PIPE_SPECS,
      }),
      makeLine({
        lineNumber: 2,
        sortOrder: 2,
        itemCode: "PIP-MSC-001",
        itemName: "MS Pipe C Class 25 mm",
        familyId: "fam-ms-c-pipe",
        familyCode: "MS_C_PIPE",
        familyName: "MS 'C' Class Aboveground Pipe",
        familyScopeDescription: MS_C_SCOPE,
        groupVariantsInDocuments: true,
        specificationValues: { diameter: "25" },
        familySpecsMeta: PIPE_SPECS,
      }),
      makeLine({
        lineNumber: 3,
        sortOrder: 3,
        itemCode: "PIP-MSU-001",
        itemName: "Underground MS Pipe 150 mm",
        familyId: "fam-ms-c-pipe-ug",
        familyCode: "MS_C_PIPE_UG",
        familyName: "MS 'C' Class Underground Pipe",
        familyScopeDescription: MS_C_UG_SCOPE,
        groupVariantsInDocuments: true,
        specificationValues: { diameter: "150" },
        familySpecsMeta: PIPE_SPECS,
      }),
      makeLine({
        lineNumber: 4,
        sortOrder: 4,
        itemCode: "PIP-MSU-002",
        itemName: "Underground MS Pipe 100 mm",
        familyId: "fam-ms-c-pipe-ug",
        familyCode: "MS_C_PIPE_UG",
        familyName: "MS 'C' Class Underground Pipe",
        familyScopeDescription: MS_C_UG_SCOPE,
        groupVariantsInDocuments: true,
        specificationValues: { diameter: "100" },
        familySpecsMeta: PIPE_SPECS,
      }),
      makeLine({
        lineNumber: 5,
        sortOrder: 5,
        itemCode: "PIP-MSU-003",
        itemName: "Underground MS Pipe 80 mm",
        familyId: "fam-ms-c-pipe-ug",
        familyCode: "MS_C_PIPE_UG",
        familyName: "MS 'C' Class Underground Pipe",
        familyScopeDescription: MS_C_UG_SCOPE,
        groupVariantsInDocuments: true,
        specificationValues: { diameter: "80" },
        familySpecsMeta: PIPE_SPECS,
      }),
    ];

    const grouped = groupSectionLinesForDocuments(lines);
    const parents = grouped.filter((row) => row.kind === "group_parent");
    expect(parents).toHaveLength(2);
    expect(parents.map((p) => (p.kind === "group_parent" ? `${p.srNo}:${p.familyCode}` : ""))).toEqual([
      "1:MS_C_PIPE",
      "2:MS_C_PIPE_UG",
    ]);
  });

  it("non_grouping_family_stays_standalone: PASSIVE_FIRE_BARRIER with groupVariantsInDocuments=false keeps 4 standalone rows", () => {
    const lines = [1, 2, 3, 4].map((idx) =>
      makeLine({
        lineNumber: idx,
        sortOrder: idx,
        itemCode: `PFB-00${idx}`,
        itemName: `Firestop Barrier Type ${idx}`,
        specification: `Individual fire barrier specification #${idx}`,
        familyId: "fam-pfb",
        familyCode: "PASSIVE_FIRE_BARRIER",
        familyName: "Passive Fire Barriers",
        familyScopeDescription: "Firestop sealing systems.",
        groupVariantsInDocuments: false,
        specificationValues: { type: `Type ${idx}` },
        familySpecsMeta: [{ key: "type", label: "Barrier Type", unitLabel: null, sortOrder: 0 }],
      }),
    );

    const grouped = groupSectionLinesForDocuments(lines);
    expect(grouped).toHaveLength(4);
    expect(grouped.every((row) => row.kind === "standalone")).toBe(true);
    expect(grouped.map((row) => row.srNo)).toEqual(["1", "2", "3", "4"]);
  });

  it("standalone_single_item_not_wrapped: single pipe in a section renders standalone, never header + a", () => {
    const grouped = groupSectionLinesForDocuments([
      makeLine({
        itemCode: "PIP-MSC-009",
        itemName: "MS Pipe C Class 150 mm",
        familyId: "fam-ms-c-pipe",
        familyCode: "MS_C_PIPE",
        familyName: "MS 'C' Class Black Steel Pipe",
        familyScopeDescription: MS_C_SCOPE,
        groupVariantsInDocuments: true,
        specificationValues: { diameter: "150" },
        familySpecsMeta: PIPE_SPECS,
      }),
    ]);

    expect(grouped).toHaveLength(1);
    expect(grouped[0]!.kind).toBe("standalone");
    expect(grouped[0]!.srNo).toBe("1");
  });

  it("make_rowspan_split_and_merge: merges identical contiguous brands (3) and splits when middle brand differs (1,1,1)", () => {
    const baseLines = ["150", "100", "80"].map((dia, idx) =>
      makeLine({
        lineNumber: idx + 1,
        sortOrder: idx + 1,
        familyId: "fam-ms-c-pipe",
        familyCode: "MS_C_PIPE",
        familyName: "MS 'C' Class Black Steel Pipe",
        familyScopeDescription: MS_C_SCOPE,
        groupVariantsInDocuments: true,
        specificationValues: { diameter: dia },
        familySpecsMeta: PIPE_SPECS,
        brandName: "Jindal Star",
      }),
    );

    const merged = groupSectionLinesForDocuments(baseLines);
    const mergedChildren = merged.filter((r) => r.kind === "group_child");
    expect(mergedChildren.map((c) => (c.kind === "group_child" ? c.makeRowSpan : -1))).toEqual([3, 0, 0]);
    expect(mergedChildren.map((c) => (c.kind === "group_child" ? c.skipMakeCell : null))).toEqual([
      false,
      true,
      true,
    ]);

    const splitLines = baseLines.map((line, idx) =>
      idx === 1 ? { ...line, brandName: "APL Apollo" } : line,
    );
    const split = groupSectionLinesForDocuments(splitLines);
    const splitChildren = split.filter((r) => r.kind === "group_child");
    expect(splitChildren.map((c) => (c.kind === "group_child" ? c.makeRowSpan : -1))).toEqual([1, 1, 1]);
    expect(splitChildren.map((c) => (c.kind === "group_child" ? c.skipMakeCell : null))).toEqual([
      false,
      false,
      false,
    ]);
  });

  it("custom_spec_override_breaks_group: line with edited specification stays standalone", () => {
    const lines = [
      makeLine({
        lineNumber: 1,
        sortOrder: 1,
        familyId: "fam-ms-c-pipe",
        familyCode: "MS_C_PIPE",
        familyName: "MS 'C' Class Pipe",
        familyScopeDescription: MS_C_SCOPE,
        groupVariantsInDocuments: true,
        specificationValues: { diameter: "150" },
        familySpecsMeta: PIPE_SPECS,
      }),
      makeLine({
        lineNumber: 2,
        sortOrder: 2,
        familyId: "fam-ms-c-pipe",
        familyCode: "MS_C_PIPE",
        familyName: "MS 'C' Class Pipe",
        familyScopeDescription: MS_C_SCOPE,
        groupVariantsInDocuments: true,
        specificationValues: { diameter: "100" },
        familySpecsMeta: PIPE_SPECS,
      }),
      makeLine({
        lineNumber: 3,
        sortOrder: 3,
        familyId: "fam-ms-c-pipe",
        familyCode: "MS_C_PIPE",
        familyName: "MS 'C' Class Pipe",
        familyScopeDescription: MS_C_SCOPE,
        groupVariantsInDocuments: true,
        specificationValues: { diameter: "80" },
        familySpecsMeta: PIPE_SPECS,
        specification: "Special galvanized epoxy coated custom header pipe requirement",
        hasCustomSpecificationOverride: true,
      }),
    ];

    const grouped = groupSectionLinesForDocuments(lines);
    expect(grouped.map((r) => r.kind)).toEqual([
      "group_parent",
      "group_child",
      "group_child",
      "standalone",
    ]);
    expect(grouped[3]!.srNo).toBe("2");
  });

  it("ignores fallback { item } spec when real structured keys absent -> returns null", () => {
    expect(
      resolveVariantLabel({
        variantLabel: null,
        specificationValues: { item: "Some item name" },
        familySpecsMeta: [{ key: "item", label: "Item", unitLabel: null, sortOrder: 0 }],
      }),
    ).toBeNull();
    expect(
      resolveVariantLabel({
        variantLabel: null,
        specificationValues: { diameter: "150 mm", item: "Ignore me" },
        familyCode: "MS_C_PIPE",
        familySpecsMeta: [
          { key: "item", label: "Item", unitLabel: null, sortOrder: 0 },
          { key: "diameter", label: "Nominal Diameter", unitLabel: "mm", sortOrder: 1 },
        ],
      }),
    ).toBe("150 mm nominal dia.");
  });

  it("customer_excel_and_totals_match: Excel BOQ sheet renders parent + a-e and matches PDF/API section totals", async () => {
    const lines = [
      { code: "PIP-MSC-009", dia: "150", qty: "10", rate: "1000.00", total: "10000.00" },
      { code: "PIP-MSC-007", dia: "100", qty: "10", rate: "800.00", total: "8000.00" },
      { code: "PIP-MSC-006", dia: "80", qty: "10", rate: "600.00", total: "6000.00" },
      { code: "PIP-MSC-004", dia: "50", qty: "10", rate: "400.00", total: "4000.00" },
      { code: "PIP-MSC-001", dia: "25", qty: "10", rate: "200.00", total: "2000.00" },
    ].map((item, idx) =>
      makeLine({
        lineNumber: idx + 1,
        sortOrder: idx + 1,
        itemCode: item.code,
        itemName: `MS Pipe ${item.dia} mm`,
        familyId: "fam-ms-c-pipe",
        familyCode: "MS_C_PIPE",
        familyName: "MS 'C' Class Black Steel Pipe",
        familyScopeDescription: MS_C_SCOPE,
        groupVariantsInDocuments: true,
        specificationValues: { diameter: item.dia },
        familySpecsMeta: PIPE_SPECS,
        brandName: "Jindal Star",
        quantity: item.qty,
        quotedUnitRate: item.rate,
        lineTotal: item.total,
      }),
    );

    const expectedTotal = lines
      .reduce((sum, l) => sum.plus(l.lineTotal), new Decimal(0))
      .toFixed(2);
    expect(expectedTotal).toBe("30000.00");

    const presentation = buildBoqPresentation(lines);
    expect(presentation.sectionsTotal).toBe("30000.00");

    const doc = {
      quotationNumber: "QTN-001",
      revisionNumber: 1,
      customerName: "Acme Industrial",
      title: "Hydrant Pipeline Package",
      currency: "INR",
      validityDays: 7,
      exclusions: "None",
      deliveryTerms: "Ex-works",
      paymentTerms: "Standard",
      subtotal: expectedTotal,
      lineDiscountTotal: "0.00",
      additionalDiscount: "0.00",
      taxLabel: "GST 18%",
      taxAmount: "5400.00",
      roundingAdjustment: "0.00",
      grandTotal: "35400.00",
      lines,
    };

    const html = buildQuotationHtml(doc);
    expect(html).toContain("30,000.00");
    expect(html).toContain("MS &#x27;C&#x27; Class Black Steel Pipe");
    expect(html).toContain("150 mm nominal dia.");
    expect(html).toContain("25 mm nominal dia.");

    const buf = await renderCustomerBoqOrQuotationExcel({ mode: "quotation", doc });
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buf as never);
    const boqSheet = workbook.getWorksheet("BOQ")!;
    expect(boqSheet).toBeDefined();

    const rowValues: Array<{ sr: unknown; desc: string; qty: unknown; amt: unknown }> = [];
    boqSheet.eachRow((r) => {
      rowValues.push({
        sr: r.getCell(1).value,
        desc: String(r.getCell(2).value ?? ""),
        qty: r.getCell(5).value,
        amt: r.getCell(7).value,
      });
    });

    const parentRow = rowValues.find((r) => r.sr === "1");
    expect(parentRow?.desc).toContain("MS 'C' Class Black Steel Pipe");
    expect(parentRow?.desc).toContain(MS_C_SCOPE);
    expect(parentRow?.qty).toBeNull();
    expect(parentRow?.amt).toBeNull();

    const alphaLabels = rowValues
      .filter((r) => typeof r.sr === "string" && ["a", "b", "c", "d", "e"].includes(r.sr))
      .map((r) => `${r.sr}:${r.desc.trim()}`);
    expect(alphaLabels).toEqual([
      "a:150 mm nominal dia.",
      "b:100 mm nominal dia.",
      "c:80 mm nominal dia.",
      "d:50 mm nominal dia.",
      "e:25 mm nominal dia.",
    ]);

    const subRow = rowValues.find(
      (r) => typeof r.sr === "string" && r.sr.includes("TOTAL AMOUNT - A"),
    );
    expect((subRow?.amt as { result?: number } | undefined)?.result).toBe(30000);
  });
});
