import { Decimal } from "decimal.js";
import { describe, expect, it } from "vitest";
import {
  buildBoqPresentation,
  type PresentationInputLine,
} from "./boqPresentationBuilder.js";

function makeLine(
  overrides: Partial<PresentationInputLine> & { lineNumber: number },
): PresentationInputLine {
  return {
    section: "General",
    categoryName: "General",
    categoryDisplayOrder: 0,
    sortOrder: overrides.lineNumber,
    lineVisibility: "customer",
    itemCode: `ITM-${overrides.lineNumber}`,
    itemName: `Item ${overrides.lineNumber}`,
    specification: `Spec ${overrides.lineNumber}`,
    variantLabel: null,
    familyId: null,
    familyName: null,
    groupVariantsInPdf: false,
    sharedBoqDescription: null,
    brandName: "Audco",
    quantity: "1.00",
    unitSymbol: "NOS",
    unitRate: "100.00",
    supplyRate: "100.00",
    labourRate: "0.00",
    miscellaneousRate: "0.00",
    markupPercent: "0.00",
    markupAmount: "0.00",
    quotedUnitRate: "100.00",
    discountAmount: "0.00",
    lineTotal: "100.00",
    ...overrides,
  };
}

describe("boqPresentationBuilder", () => {
  it("merges split sections (General -> Pump -> General) and preserves sortOrder inside each bucket", () => {
    const lines = [
      makeLine({ lineNumber: 1, sortOrder: 1, section: "General", itemName: "Valve A", lineTotal: "150.00" }),
      makeLine({ lineNumber: 2, sortOrder: 2, section: "Pump Room", itemName: "Main Pump", lineTotal: "2500.50" }),
      makeLine({ lineNumber: 3, sortOrder: 3, section: "  general ", itemName: "Pipe B", lineTotal: "349.50" }),
    ];

    const result = buildBoqPresentation(lines);
    expect(result.sections).toHaveLength(2);
    expect(result.sections[0]!.sectionLetter).toBe("A");
    expect(result.sections[0]!.sectionName).toBe("General");
    expect(result.sections[0]!.rows).toHaveLength(2);
    expect(result.sections[0]!.rows.map((r) => (r.kind === "item" ? r.line.itemName : ""))).toEqual([
      "Valve A",
      "Pipe B",
    ]);
    expect(result.sections[0]!.sectionTotal).toBe("499.50");

    expect(result.sections[1]!.sectionLetter).toBe("B");
    expect(result.sections[1]!.sectionName).toBe("Pump Room");
    expect(result.sections[1]!.sectionTotal).toBe("2500.50");
    expect(result.sectionsTotal).toBe("3000.00");
  });

  it("orders sections using sectionOrder first, then categoryDisplayOrder, then first appearance", () => {
    const lines = [
      makeLine({ lineNumber: 1, section: "Alarm", categoryDisplayOrder: 30, lineTotal: "10.00" }),
      makeLine({ lineNumber: 2, section: "Hydrant", categoryDisplayOrder: 10, lineTotal: "20.00" }),
      makeLine({ lineNumber: 3, section: "Sprinkler", categoryDisplayOrder: 5, lineTotal: "30.00" }),
      makeLine({ lineNumber: 4, section: "General", categoryDisplayOrder: 10, lineTotal: "40.00" }),
    ];

    // Explicit sectionOrder puts Alarm first and overrides lower categoryDisplayOrder values.
    const result = buildBoqPresentation(lines, {
      sectionOrder: ["Alarm", "General"],
    });

    expect(result.sections.map((s) => `${s.sectionLetter}:${s.sectionName}`)).toEqual([
      "A:Alarm",
      "B:General",
      "C:Sprinkler", // categoryDisplayOrder 5 < 10
      "D:Hydrant", // categoryDisplayOrder 10 remaining
    ]);
  });

  it("groups >= 2 consecutive same-family variants in sortOrder when groupVariantsInPdf=true, keeps count=1 flat, and keeps groupVariantsInPdf=false separate", () => {
    const pipeFamily = "fam-pipe";
    const pumpFamily = "fam-pump";
    const loneFamily = "fam-lone";

    const lines = [
      makeLine({
        lineNumber: 1,
        sortOrder: 1,
        section: "Hydrant",
        familyId: pipeFamily,
        familyName: "GI Pipe",
        groupVariantsInPdf: true,
        sharedBoqDescription: "Supply and installation of G.I. 'B' Class heavy duty pipeline.",
        variantLabel: "150mm dia.",
        brandName: "Jindal",
        lineTotal: "1000.25",
      }),
      makeLine({
        lineNumber: 2,
        sortOrder: 2,
        section: "Hydrant",
        familyId: pipeFamily,
        familyName: "GI Pipe",
        groupVariantsInPdf: true,
        sharedBoqDescription: "Supply and installation of G.I. 'B' Class heavy duty pipeline.",
        variantLabel: "100mm dia.",
        brandName: "  jindal ",
        lineTotal: "750.50",
      }),
      makeLine({
        lineNumber: 3,
        sortOrder: 3,
        section: "Hydrant",
        familyId: pipeFamily,
        familyName: "GI Pipe",
        groupVariantsInPdf: true,
        sharedBoqDescription: "Supply and installation of G.I. 'B' Class heavy duty pipeline.",
        variantLabel: "80mm dia.",
        brandName: "Tata",
        lineTotal: "500.25",
      }),
      makeLine({
        lineNumber: 4,
        sortOrder: 4,
        section: "Hydrant",
        familyId: loneFamily,
        familyName: "Lone Valve",
        groupVariantsInPdf: true,
        sharedBoqDescription: "Should not appear as lone header",
        variantLabel: "65mm",
        itemName: "Lone Air Release Valve",
        lineTotal: "200.00",
      }),
      // Major equipment family has groupVariantsInPdf = false -> stays ungrouped flat rows
      makeLine({
        lineNumber: 5,
        sortOrder: 5,
        section: "Hydrant",
        familyId: pumpFamily,
        familyName: "Fire Pumps",
        groupVariantsInPdf: false,
        itemName: "Main Electric Pump",
        lineTotal: "3000.00",
      }),
      makeLine({
        lineNumber: 6,
        sortOrder: 6,
        section: "Hydrant",
        familyId: pumpFamily,
        familyName: "Fire Pumps",
        groupVariantsInPdf: false,
        itemName: "Jockey Pump",
        lineTotal: "1500.00",
      }),
    ];

    const result = buildBoqPresentation(lines);
    expect(result.sections).toHaveLength(1);
    const hydrant = result.sections[0]!;
    expect(hydrant.rows).toHaveLength(4);

    // Row 1: Pipe variant group at first appearance position in exact sortOrder 150mm, 100mm, 80mm
    const groupRow = hydrant.rows[0]!;
    expect(groupRow.kind).toBe("variant_group");
    if (groupRow.kind !== "variant_group") throw new Error("expected variant_group");
    expect(groupRow.srNo).toBe("1");
    expect(groupRow.headerDescription).toBe(
      "Supply and installation of G.I. 'B' Class heavy duty pipeline.",
    );
    expect(groupRow.subRows.map((s) => `${s.subLabel}:${s.description}`)).toEqual([
      "a:150mm dia.",
      "b:100mm dia.",
      "c:80mm dia.",
    ]);
    // Smart MAKE rowspan: a & b are contiguous "Jindal" (span 2), c is "Tata" (span 1)
    expect(groupRow.subRows.map((s) => ({ render: s.renderMakeCell, span: s.makeRowSpan }))).toEqual([
      { render: true, span: 2 },
      { render: false, span: 0 },
      { render: true, span: 1 },
    ]);

    // Row 2: count === 1 renders as normal flat numbered row (never header + lone 'a')
    expect(hydrant.rows[1]!.kind).toBe("item");
    expect(hydrant.rows[1]!.srNo).toBe("2");

    // Rows 3 & 4: groupVariantsInPdf=false stay separate numbered rows
    expect(hydrant.rows[2]!.kind).toBe("item");
    expect(hydrant.rows[2]!.srNo).toBe("3");
    expect(hydrant.rows[3]!.kind).toBe("item");
    expect(hydrant.rows[3]!.srNo).toBe("4");

    expect(hydrant.sectionTotal).toBe("6951.00");
  });

  it("maintains continuous Sr. No. across sections and exact Decimal parity with internal_bundled rollups", () => {
    const lines = [
      makeLine({
        lineNumber: 1,
        section: "Detection",
        itemName: "FACP",
        lineTotal: "1234.56",
        bundledChildren: [
          makeLine({ lineNumber: 2, lineVisibility: "internal_bundled", itemName: "Battery", lineTotal: "45.44" }),
        ],
      }),
      makeLine({
        lineNumber: 3,
        section: "Detection",
        itemName: "Hooter",
        lineTotal: "200.00",
      }),
      makeLine({
        lineNumber: 4,
        section: "Extinguishers",
        itemName: "ABC 6KG",
        lineTotal: "333.33",
      }),
    ];

    const result = buildBoqPresentation(lines);
    expect(result.sections.map((s) => s.sectionTotal)).toEqual(["1434.56", "333.33"]);
    const expectedSum = new Decimal("1434.56").plus("333.33").toFixed(2);
    expect(result.sectionsTotal).toBe(expectedSum);
    expect(result.sections[0]!.rows.map((r) => r.srNo)).toEqual(["1", "2"]);
    expect(result.sections[1]!.rows.map((r) => r.srNo)).toEqual(["3"]);
  });
});
