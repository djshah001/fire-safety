export interface CatalogSearchableItem {
  id: string;
  code: string;
  name: string;
  createdVia?: 'manual' | 'inline_variant' | 'boq_import';
  specification?: string | null;
  categoryName?: string | null;
  familyName?: string | null;
  subCategory?: string | null;
}

export interface CatalogSearchResult<T extends CatalogSearchableItem> {
  items: T[];
  totalMatches: number;
  tokens: string[];
  normalizedQuery: string;
}

/**
 * Normalizes catalog strings and queries deterministically:
 * - lowercases
 * - collapses dotted abbreviations (g.i. -> gi, m.s. -> ms, c.i. -> ci, etc.)
 * - normalizes hyphens and slashes to spaces
 * - normalizes number-unit spacing (150mm <-> 150 mm, dn150 <-> dn 150)
 */
export function normalizeCatalogText(input: string | null | undefined): string {
  if (!input) return "";
  return input
    .toLowerCase()
    .replace(/\b(?:[a-z]\.){2,}[a-z]?\.?/g, (match) => match.replace(/\./g, ""))
    .replace(/[-/]+/g, " ")
    .replace(/(\d)([a-z])/g, "$1 $2")
    .replace(/([a-z])(\d)/g, "$1 $2")
    .replace(/\s+/g, " ")
    .trim();
}

export function tokenizeCatalogQuery(query: string): string[] {
  const normalized = normalizeCatalogText(query);
  if (!normalized) return [];
  return Array.from(new Set(normalized.split(" ").filter(Boolean)));
}

function containsAllTokens(haystack: string, tokens: string[]): boolean {
  for (const token of tokens) {
    if (!haystack.includes(token)) return false;
  }
  return true;
}

type IndexedEntry<T extends CatalogSearchableItem> = {
  item: T;
  normCode: string;
  normName: string;
  normSpec: string;
  normCategory: string;
  normNameCodeSpec: string;
  normAll: string;
};

function indexItem<T extends CatalogSearchableItem>(item: T): IndexedEntry<T> {
  const normCode = normalizeCatalogText(item.code);
  const normName = normalizeCatalogText(item.name);
  const normSpec = normalizeCatalogText(item.specification);
  const normCategory = normalizeCatalogText(
    [item.categoryName, item.familyName, item.subCategory].filter(Boolean).join(" "),
  );
  const normNameCodeSpec = `${normName} ${normCode} ${normSpec}`.trim();
  const normAll = `${normNameCodeSpec} ${normCategory}`.trim();
  return {
    item,
    normCode,
    normName,
    normSpec,
    normCategory,
    normNameCodeSpec,
    normAll,
  };
}

function scoreEntry<T extends CatalogSearchableItem>(
  entry: IndexedEntry<T>,
  normalizedQuery: string,
  tokens: string[],
): { tier: number; subRank: number } {
  // Tier 1: Exact or starts-with match on code or name
  if (entry.normCode === normalizedQuery || entry.normName === normalizedQuery) {
    return { tier: 1, subRank: 0 };
  }
  if (
    entry.normCode.startsWith(normalizedQuery) ||
    entry.normName.startsWith(normalizedQuery)
  ) {
    return { tier: 1, subRank: 1 };
  }

  // Tier 2: Contiguous phrase match inside name (or code)
  const namePhraseIdx = entry.normName.indexOf(normalizedQuery);
  if (namePhraseIdx >= 0) {
    return { tier: 2, subRank: namePhraseIdx };
  }
  const codePhraseIdx = entry.normCode.indexOf(normalizedQuery);
  if (codePhraseIdx >= 0) {
    return { tier: 2, subRank: codePhraseIdx };
  }

  // Tier 3: All tokens present inside name (any order)
  if (containsAllTokens(entry.normName, tokens)) {
    const firstPos = Math.min(...tokens.map((t) => entry.normName.indexOf(t)));
    return { tier: 3, subRank: firstPos };
  }

  // Tier 4: Tokens spread across name + code + spec
  if (containsAllTokens(entry.normNameCodeSpec, tokens)) {
    const nameHits = tokens.filter((t) => entry.normName.includes(t)).length;
    return { tier: 4, subRank: tokens.length - nameHits };
  }

  // Tier 5: Match relies on category / subCategory
  return { tier: 5, subRank: 0 };
}

export function searchCatalogItems<T extends CatalogSearchableItem>(
  items: readonly T[],
  query: string,
  limit = 50,
): CatalogSearchResult<T> {
  const normalizedQuery = normalizeCatalogText(query);
  const tokens = tokenizeCatalogQuery(query);

  if (tokens.length === 0) {
    return {
      items: items.slice(0, limit),
      totalMatches: items.length,
      tokens: [],
      normalizedQuery: "",
    };
  }

  const scored: Array<{
    item: T;
    tier: number;
    subRank: number;
  }> = [];

  for (const item of items) {
    const indexed = indexItem(item);
    if (!containsAllTokens(indexed.normAll, tokens)) {
      continue;
    }
    const { tier, subRank } = scoreEntry(indexed, normalizedQuery, tokens);
    scored.push({ item, tier, subRank });
  }

  scored.sort((a, b) => {
    if (a.tier !== b.tier) return a.tier - b.tier;
    if (a.subRank !== b.subRank) return a.subRank - b.subRank;
    const sourceRank = (item: T) =>
      item.createdVia === 'manual' ? 0 : item.createdVia === 'inline_variant' ? 1 : item.createdVia === 'boq_import' ? 2 : 1;
    const sourceCmp = sourceRank(a.item) - sourceRank(b.item);
    if (sourceCmp !== 0) return sourceCmp;
    const nameCmp = a.item.name.localeCompare(b.item.name);
    if (nameCmp !== 0) return nameCmp;
    return a.item.code.localeCompare(b.item.code);
  });

  return {
    items: scored.slice(0, limit).map((s) => s.item),
    totalMatches: scored.length,
    tokens,
    normalizedQuery,
  };
}

export function filterConfigurableFamilies<
  T extends {
    id: string;
    code: string;
    name: string;
    categoryName?: string;
    variantCodePrefix?: string | null;
    allowInlineVariantConfig?: boolean;
    specifications?: ReadonlyArray<{ label: string; key: string; unitLabel: string | null }>;
  },
>(families: readonly T[], query: string): T[] {
  const configurable = families.filter((f) => Boolean(f.allowInlineVariantConfig));
  if (configurable.length === 0) return [];
  const tokens = tokenizeCatalogQuery(query);
  if (tokens.length === 0) return configurable;
  return configurable.filter((family) => {
    const specText = (family.specifications ?? [])
      .map((s) => `${s.label} ${s.key} ${s.unitLabel ?? ''}`)
      .join(' ');
    const hay = normalizeCatalogText(
      `${family.name} ${family.code} ${family.categoryName ?? ''} ${family.variantCodePrefix ?? ''} ${specText} configure inline variant pump`,
    );
    return containsAllTokens(hay, tokens);
  });
}

export type HighlightSegment = {
  text: string;
  matched: boolean;
};

/**
 * Splits a display string into matched/unmatched segments for clean token highlighting,
 * allowing optional dots between characters in abbreviations (e.g. token `gi` matches `G.I.`).
 */
export function splitHighlightSegments(
  text: string,
  tokens: readonly string[],
): HighlightSegment[] {
  if (!text || tokens.length === 0) {
    return [{ text, matched: false }];
  }
  const escapedPatterns = tokens
    .filter((t) => t.length > 0)
    .sort((a, b) => b.length - a.length)
    .map((token) => {
      // Allow optional dots inside pure-letter abbreviations (e.g., "gi" -> "g\\.?i\\.?")
      if (/^[a-z]{2,4}$/.test(token)) {
        return token
          .split("")
          .map((ch) => `${ch}\\.?`)
          .join("");
      }
      return token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    });

  if (escapedPatterns.length === 0) {
    return [{ text, matched: false }];
  }

  const regex = new RegExp(`(${escapedPatterns.join("|")})`, "gi");
  const segments: HighlightSegment[] = [];
  let lastIdx = 0;
  for (const match of text.matchAll(regex)) {
    const idx = match.index ?? -1;
    if (idx < 0 || !match[0]) continue;
    if (idx > lastIdx) {
      segments.push({ text: text.slice(lastIdx, idx), matched: false });
    }
    segments.push({ text: match[0], matched: true });
    lastIdx = idx + match[0].length;
  }
  if (lastIdx < text.length) {
    segments.push({ text: text.slice(lastIdx), matched: false });
  }
  return segments.length > 0 ? segments : [{ text, matched: false }];
}
