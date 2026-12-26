export type VendorMatchSummary = {
  score: number;
  matchedCategories: Array<{ id: string; name: string }>;
  matchedBrands: Array<{ id: string; name: string }>;
  label: string | null;
};

export function computeVendorMatch(
  vendor: {
    categories?: Array<{ id: string; code?: string; name: string }>;
    brands?: Array<{ id: string; code?: string; name: string }>;
  },
  targetCategoryIds: Set<string>,
  targetBrandIds: Set<string>,
  targetBrandNames: Set<string>,
): VendorMatchSummary {
  const matchedCategories = (vendor.categories ?? []).filter((c) =>
    targetCategoryIds.has(c.id),
  );
  const matchedBrands = (vendor.brands ?? []).filter(
    (b) =>
      targetBrandIds.has(b.id) ||
      targetBrandNames.has(b.name.trim().toLowerCase()),
  );
  const score = matchedCategories.length * 2 + matchedBrands.length * 3;
  const parts = [
    matchedCategories.map((c) => c.name).join(", "),
    matchedBrands.map((b) => b.name).join(", "),
  ].filter(Boolean);
  return {
    score,
    matchedCategories,
    matchedBrands,
    label: parts.length > 0 ? `Matches: ${parts.join(" · ")}` : null,
  };
}
