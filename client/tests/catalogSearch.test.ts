import { describe, expect, it } from "vitest";
import {
  normalizeCatalogText,
  searchCatalogItems,
  splitHighlightSegments,
  tokenizeCatalogQuery,
  type CatalogSearchableItem,
} from "@/lib/catalogSearch";

const sampleCatalog: CatalogSearchableItem[] = [
  {
    id: "ext-1",
    code: "FE-ABC-6",
    name: "ABC Dry Powder Fire Extinguisher 6 kg",
    specification: "IS 15683 stored pressure extinguisher",
    categoryName: "Fire Extinguishers",
    familyName: "Portable Extinguishers",
  },
  {
    id: "tool-1",
    code: "TL-GRIND-1",
    name: "Pipe Grinding Machine & Stand",
    specification: "Workshop cutting tool for installation",
    categoryName: "Site Tools",
    familyName: "Power Tools",
  },
  {
    id: "gi-80",
    code: "PIPE-GI-80",
    name: "G.I. B-Class Pipe 80 mm",
    specification: "IS 1239 Heavy/Medium duty galvanized iron pipe",
    categoryName: "Hydrant Piping",
    familyName: "GI Pipes",
  },
  {
    id: "gi-150",
    code: "PIPE-GI-150",
    name: "G.I. B-Class Pipe 150 mm",
    specification: "IS 1239 Medium duty galvanized iron pipe DN150",
    categoryName: "Hydrant Piping",
    familyName: "GI Pipes",
  },
  {
    id: "ms-150",
    code: "PIPE-MS-150",
    name: "M.S. ERW Pipe 150mm",
    specification: "IS 1239 Heavy duty mild steel pipe",
    categoryName: "Hydrant Piping",
    familyName: "MS Pipes",
  },
  {
    id: "valve-150",
    code: "VLV-BF-150",
    name: "Butterfly Valve PN16 150 mm",
    specification: "CI body wafer type for GI 150 mm header",
    categoryName: "Valves",
    familyName: "Butterfly Valves",
  },
];

describe("catalogSearch deterministic normalization, strict AND filtering, and tiered ranking", () => {
  it("normalizes dotted abbreviations, hyphens/slashes, and number-unit spacing", () => {
    expect(normalizeCatalogText("G.I. B-Class Pipe 150mm")).toBe("gi b class pipe 150 mm");
    expect(normalizeCatalogText("M.S./C.I. Header DN150")).toBe("ms ci header dn 150");
    expect(tokenizeCatalogQuery("gi pipe 150mm")).toEqual(["gi", "pipe", "150", "mm"]);
  });

  it("ranks GI Pipes at the top for 'Gi Pipe' and excludes unrelated tools or extinguishers", () => {
    const res = searchCatalogItems(sampleCatalog, "Gi Pipe");
    const ids = res.items.map((item) => item.id);
    expect(ids).toEqual(["gi-150", "gi-80"]);
    expect(ids).not.toContain("ext-1");
    expect(ids).not.toContain("tool-1");
    expect(ids).not.toContain("ms-150");
  });

  it("matches '150mm' across spaced '150 mm' and '150mm' with strict multi-token AND matching", () => {
    const res = searchCatalogItems(sampleCatalog, "gi pipe 150mm");
    expect(res.items.map((i) => i.id)).toEqual(["gi-150"]);

    const all150 = searchCatalogItems(sampleCatalog, "150mm");
    expect(all150.items.map((i) => i.id)).toEqual([
      "ms-150",
      "gi-150",
      "valve-150",
    ]);
  });

  it("orders matches by tiered relevance (code/name prefix -> contiguous phrase -> name tokens -> spec -> category)", () => {
    const items: CatalogSearchableItem[] = [
      { id: "tier5", code: "A-5", name: "Anchor Bolt", specification: "SS304", categoryName: "Hydrant Valve Accessories" },
      { id: "tier4", code: "A-4", name: "Flange Gasket", specification: "Fits Hydrant Valve 100 mm", categoryName: "Fittings" },
      { id: "tier3", code: "A-3", name: "Valve for Outdoor Hydrant", specification: "Gunmetal", categoryName: "Hydrants" },
      { id: "tier2", code: "A-2", name: "Single Outlet Hydrant Valve", specification: "IS 5290", categoryName: "Hydrants" },
      { id: "tier1", code: "A-1", name: "Hydrant Valve Landing Type", specification: "IS 5290", categoryName: "Hydrants" },
    ];
    const res = searchCatalogItems(items, "hydrant valve");
    expect(res.items.map((i) => i.id)).toEqual(["tier1", "tier2", "tier3", "tier4", "tier5"]);
  });

  it("caps rendered results to 50 while preserving totalMatches count and splits highlight tokens safely", () => {
    const many: CatalogSearchableItem[] = Array.from({ length: 75 }, (_, i) => ({
      id: `p-${i}`,
      code: `GI-${i}`,
      name: `G.I. Pipe ${i} mm`,
      categoryName: "Piping",
    }));
    const res = searchCatalogItems(many, "gi pipe", 50);
    expect(res.items).toHaveLength(50);
    expect(res.totalMatches).toBe(75);

    const segments = splitHighlightSegments("G.I. B-Class Pipe 150 mm", ["gi", "150"]);
    expect(segments.filter((s) => s.matched).map((s) => s.text)).toEqual(["G.I.", "150"]);
  });
});
