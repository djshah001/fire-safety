import { describe, expect, it } from "vitest";
import type { BoqCatalogItem } from "../src/api/engineering";
import {
  mergeServiceOptions,
  toggleServiceSelection,
} from "../src/features/crm/serviceCategoryHelpers";
import {
  appendCatalogItemsToLines,
  boqTemplateBuilderSchema,
  countTemplateItemOccurrences,
  duplicateTemplateLine,
  filterTemplateLines,
  moveTemplateLine,
  summarizeTemplateSections,
  toBuilderLine,
} from "../src/features/engineering/boqTemplateBuilderHelpers";

describe("CRM multi-service helpers & BOQ Template Builder helpers", () => {
  const s1 = "10000000-0000-4000-8000-000000000001";
  const s2 = "10000000-0000-4000-8000-000000000002";
  const sInactive = "10000000-0000-4000-8000-000000000099";

  it("merges active services with previously attached inactive service and preserves order on toggle", () => {
    const merged = mergeServiceOptions(
      [
        { id: s1, code: "HYD", name: "Hydrant", status: "active", rowVersion: 1 },
        { id: s2, code: "SPR", name: "Sprinkler", status: "active", rowVersion: 1 },
      ],
      [
        { id: sInactive, code: "OLD", name: "Legacy CO2", isActive: false },
      ],
    );

    expect(merged).toHaveLength(3);
    expect(merged.find((entry) => entry.id === sInactive)?.isActive).toBe(false);

    let selected: string[] = [];
    selected = toggleServiceSelection(selected, s1);
    selected = toggleServiceSelection(selected, s2);
    selected = toggleServiceSelection(selected, sInactive);
    expect(selected).toEqual([s1, s2, sInactive]);

    selected = toggleServiceSelection(selected, s2);
    expect(selected).toEqual([s1, sInactive]);
  });

  const sectorId = "20000000-0000-4000-8000-000000000001";
  const unitNosItem: BoqCatalogItem = {
    id: "30000000-0000-4000-8000-000000000001",
    code: "PIPE-100",
    name: "MS Pipe 100mm",
    specification: "IS 1239 Heavy",
    categoryId: "40000000-0000-4000-8000-000000000001",
    categoryName: "Hydrant",
    familyId: null,
    familyName: null,
    unitId: "50000000-0000-4000-8000-000000000001",
    unitName: "Numbers",
    unitSymbol: "Nos",
    allowFractional: false,
  };
  const meterItem: BoqCatalogItem = {
    id: "30000000-0000-4000-8000-000000000002",
    code: "CBL-2C",
    name: "Armoured Cable 2C",
    specification: "FRLS",
    categoryId: "40000000-0000-4000-8000-000000000002",
    categoryName: "Detection",
    familyId: null,
    familyName: null,
    unitId: "50000000-0000-4000-8000-000000000002",
    unitName: "Meters",
    unitSymbol: "Mtr",
    allowFractional: true,
  };

  it("supports bulk add, section summary, duplicate line, reorder, occurrence counts, and in-template filter", () => {
    const initial = [toBuilderLine(unitNosItem, "Pump Room", "2", "With flange")];
    const bulkAdded = appendCatalogItemsToLines(initial, [unitNosItem, meterItem], "Hydrant System");
    expect(bulkAdded).toHaveLength(3);

    const duped = duplicateTemplateLine(bulkAdded, 0);
    expect(duped).toHaveLength(4);
    expect(duped[1]!.section).toBe("Pump Room");

    const reordered = moveTemplateLine(duped, 3, -1);
    expect(reordered[2]!.itemId).toBe(meterItem.id);

    const sections = summarizeTemplateSections(reordered);
    expect(sections).toEqual([
      { name: "Pump Room", count: 2 },
      { name: "Hydrant System", count: 2 },
    ]);

    const occ = countTemplateItemOccurrences(reordered);
    expect(occ.get(unitNosItem.id)).toBe(3);
    expect(occ.get(meterItem.id)).toBe(1);

    const filtered = filterTemplateLines(reordered, "flange", "Pump Room");
    expect(filtered).toHaveLength(2);
    expect(filtered.map((entry) => entry.index)).toEqual([0, 1]);
  });

  it("validates integer-only default quantities and non-empty items in boqTemplateBuilderSchema", () => {
    const emptyInvalid = boqTemplateBuilderSchema.safeParse({
      name: "Industrial Hydrant",
      code: "",
      sectorId,
      purposeId: "",
      description: "",
      status: "active",
      items: [],
    });
    expect(emptyInvalid.success).toBe(false);

    const fractionalInvalid = boqTemplateBuilderSchema.safeParse({
      name: "Industrial Hydrant",
      code: "TPL-IND-1",
      sectorId,
      purposeId: "",
      description: "",
      status: "active",
      items: [toBuilderLine(unitNosItem, "Pump Room", "2.5")],
    });
    expect(fractionalInvalid.success).toBe(false);

    const fractionalValid = boqTemplateBuilderSchema.safeParse({
      name: "Industrial Hydrant",
      code: "TPL-IND-1",
      sectorId,
      purposeId: "",
      description: "",
      status: "active",
      items: [toBuilderLine(meterItem, "Detection", "12.5")],
    });
    expect(fractionalValid.success).toBe(true);
  });
});
