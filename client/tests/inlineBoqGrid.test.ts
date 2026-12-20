import { describe, expect, it } from "vitest";
import {
  computeDisplayNumbers,
  computeSectionOrderedList,
  computeVariantGroupLabels,
  inlineBoqLineSchema,
  multiplyAccessoryQty,
  normalizeInlineBoqDisplayQty,
  toSectionLetter,
  toSyncLinesPayload,
  type InlineBoqLineValue,
} from "@/features/engineering/components/InlineBoqGrid";

describe("InlineBoqGrid helpers & schemas", () => {
  it("validates whole-number vs fractional quantities per unit setting", () => {
    const base: InlineBoqLineValue = {
      id: null,
      clientId: "c-parent",
      parentLineId: null,
      parentClientId: null,
      lineVisibility: "customer",
      itemId: "00000000-0000-4000-8000-000000000001",
      itemCode: "ITM-1",
      itemName: "Valve",
      unitId: "00000000-0000-4000-8000-000000000010",
      unitSymbol: "NOS",
      allowFractional: false,
      section: "Hydrant",
      quantity: "2.5",
      notes: null,
    };

    const intFail = inlineBoqLineSchema.safeParse(base);
    expect(intFail.success).toBe(false);

    const intPass = inlineBoqLineSchema.safeParse({ ...base, quantity: "3" });
    expect(intPass.success).toBe(true);

    const fracPass = inlineBoqLineSchema.safeParse({
      ...base,
      unitSymbol: "MTR",
      allowFractional: true,
      quantity: "12.5",
    });
    expect(fracPass.success).toBe(true);
  });

  it("serializes atomic sync payload preserving sectionName, clientId, parentClientId, and sortOrder", () => {
    const lines: InlineBoqLineValue[] = [
      {
        id: "00000000-0000-4000-8000-000000000101",
        clientId: "p-1",
        parentLineId: null,
        parentClientId: null,
        lineVisibility: "customer",
        itemId: "00000000-0000-4000-8000-000000000001",
        itemCode: "PNL-1",
        itemName: "Panel",
        unitId: "00000000-0000-4000-8000-000000000010",
        unitSymbol: "NOS",
        allowFractional: false,
        section: " Alarm ",
        quantity: "2",
        notes: "  Main lobby  ",
      },
      {
        id: null,
        clientId: "child-1",
        parentLineId: null,
        parentClientId: "p-1",
        lineVisibility: "internal_bundled",
        itemId: "00000000-0000-4000-8000-000000000002",
        itemCode: "BRK-1",
        itemName: "Bracket",
        unitId: "00000000-0000-4000-8000-000000000010",
        unitSymbol: "NOS",
        allowFractional: false,
        section: "Alarm",
        quantity: "4",
        notes: " ",
      },
    ];

    const payload = toSyncLinesPayload(lines);
    expect(payload).toEqual([
      {
        id: "00000000-0000-4000-8000-000000000101",
        clientId: "p-1",
        parentClientId: null,
        sectionName: "Alarm",
        itemId: "00000000-0000-4000-8000-000000000001",
        unitId: "00000000-0000-4000-8000-000000000010",
        quantity: "2",
        lineVisibility: "customer",
        notes: "Main lobby",
        sortOrder: 1,
      },
      {
        clientId: "child-1",
        parentClientId: "p-1",
        sectionName: "Alarm",
        itemId: "00000000-0000-4000-8000-000000000002",
        unitId: "00000000-0000-4000-8000-000000000010",
        quantity: "4",
        lineVisibility: "internal_bundled",
        notes: null,
        sortOrder: 2,
      },
    ]);
  });

  it("computes hierarchical row numbers (1, 1.1, 1.2, 2) and accessory kit quantities", () => {
    const mk = (overrides: Partial<InlineBoqLineValue>): InlineBoqLineValue => ({
      id: null,
      clientId: "c1",
      parentLineId: null,
      parentClientId: null,
      lineVisibility: "customer",
      itemId: "00000000-0000-4000-8000-000000000001",
      itemCode: "ITM",
      itemName: "Item",
      unitId: "u1",
      unitSymbol: "NOS",
      allowFractional: false,
      section: "General",
      quantity: "1",
      notes: null,
      ...overrides,
    });

    const nums = computeDisplayNumbers([
      mk({ clientId: "p1", lineVisibility: "customer" }),
      mk({ clientId: "c1a", parentClientId: "p1", lineVisibility: "internal_bundled" }),
      mk({ clientId: "c1b", parentClientId: "p1", lineVisibility: "internal_bundled" }),
      mk({ clientId: "p2", lineVisibility: "customer" }),
    ]);
    expect(nums).toEqual(["1", "1.1", "1.2", "2"]);

    expect(multiplyAccessoryQty("2.0000", "3", false)).toBe("6");
    expect(multiplyAccessoryQty("1.5000", "3", false)).toBe("5");
    expect(multiplyAccessoryQty("1.5000", "3", true)).toBe("4.5");
    expect(normalizeInlineBoqDisplayQty("12.3400")).toBe("12.34");
  });

  it("merges split sections cleanly with explicit sectionOrder override and computes variant grouping badges", () => {
    const mk = (overrides: Partial<InlineBoqLineValue>): InlineBoqLineValue => ({
      id: null,
      clientId: "c1",
      parentLineId: null,
      parentClientId: null,
      lineVisibility: "customer",
      itemId: "00000000-0000-4000-8000-000000000001",
      itemCode: "ITM",
      itemName: "Item",
      unitId: "u1",
      unitSymbol: "NOS",
      allowFractional: false,
      section: "General",
      quantity: "1",
      notes: null,
      ...overrides,
    });

    expect(toSectionLetter(0)).toBe("A");
    expect(toSectionLetter(25)).toBe("Z");
    expect(toSectionLetter(26)).toBe("AA");

    const splitLines = [
      mk({ clientId: "1", section: "General", categoryDisplayOrder: 3 }),
      mk({ clientId: "2", section: "Pump Room", categoryDisplayOrder: 1 }),
      mk({ clientId: "3", section: " general ", categoryDisplayOrder: 3 }),
      mk({ clientId: "4", section: "Hydrant", categoryDisplayOrder: 2 }),
    ];

    expect(
      computeSectionOrderedList(splitLines, ["General"], [
        { name: "Pump Room", displayOrder: 1 },
        { name: "Hydrant", displayOrder: 2 },
        { name: "General", displayOrder: 3 },
      ]),
    ).toEqual(["General", "Pump Room", "Hydrant"]);

    const labels = computeVariantGroupLabels([
      mk({ clientId: "p150", familyId: "fam-pipe", familyGroupVariantsInPdf: true }),
      mk({ clientId: "lone", familyId: "fam-lone", familyGroupVariantsInPdf: true }),
      mk({ clientId: "p100", familyId: "fam-pipe", familyGroupVariantsInPdf: true }),
      mk({ clientId: "b1", parentClientId: "p150", lineVisibility: "internal_bundled", familyId: "fam-pipe", familyGroupVariantsInPdf: true }),
      mk({ clientId: "nongrp1", familyId: "fam-pump", familyGroupVariantsInPdf: false }),
      mk({ clientId: "nongrp2", familyId: "fam-pump", familyGroupVariantsInPdf: false }),
    ]);

    expect(labels.get("p150")?.subLabel).toBe("a");
    expect(labels.get("p100")?.subLabel).toBe("b");
    expect(labels.has("lone")).toBe(false);
    expect(labels.has("b1")).toBe(false);
    expect(labels.has("nongrp1")).toBe(false);
  });
});
