import { Decimal } from 'decimal.js';
import { describeQuotationLine } from './layout.js';

export interface PresentationInputLine {
  section?: string;
  categoryName?: string | null;
  categoryDisplayOrder?: number | null;
  lineNumber: number;
  sortOrder?: number;
  lineVisibility?: 'customer' | 'internal_bundled';
  itemCode: string;
  itemName: string;
  specification: string;
  variantLabel?: string | null;
  familyId?: string | null;
  familyName?: string | null;
  groupVariantsInPdf?: boolean;
  sharedBoqDescription?: string | null;
  brandName: string | null;
  quantity: string;
  unitSymbol: string;
  unitRate: string;
  supplyRate: string;
  labourRate: string;
  miscellaneousRate: string;
  markupPercent: string;
  markupAmount: string;
  quotedUnitRate: string;
  discountAmount: string;
  lineTotal: string;
  bundledChildren?: PresentationInputLine[];
}

export interface BuildBoqPresentationOptions {
  sectionOrder?: string[] | null;
  categoryDisplayOrderMap?: ReadonlyMap<string, number>;
}

export interface PresentationSubRow<T extends PresentationInputLine = PresentationInputLine> {
  subLabel: string;
  description: string;
  makeDisplay: string;
  renderMakeCell: boolean;
  makeRowSpan: number;
  line: T;
}

export type PresentationRow<T extends PresentationInputLine = PresentationInputLine> =
  | {
      kind: 'item';
      srNo: string;
      line: T;
    }
  | {
      kind: 'variant_group';
      srNo: string;
      familyId: string | null;
      familyName: string;
      headerDescription: string;
      commonFields: string[];
      isLegacyHeuristic?: boolean;
      subRows: PresentationSubRow<T>[];
    };

export interface PresentationSection<T extends PresentationInputLine = PresentationInputLine> {
  sectionLetter: string;
  sectionName: string;
  sectionTotal: string;
  rows: PresentationRow<T>[];
}

export interface BoqPresentationResult<T extends PresentationInputLine = PresentationInputLine> {
  sections: PresentationSection<T>[];
  sectionsTotal: string;
  totalCustomerLines: number;
}

export function canonicalSectionKey(name: string | null | undefined): string {
  return (name ?? '').trim().toLowerCase();
}

export function toSectionLetter(index: number): string {
  let n = index;
  let result = '';
  while (n >= 0) {
    result = String.fromCharCode(65 + (n % 26)) + result;
    n = Math.floor(n / 26) - 1;
  }
  return result;
}

export function toVariantAlphaLabel(index: number): string {
  let n = index;
  let result = '';
  while (n >= 0) {
    result = String.fromCharCode(97 + (n % 26)) + result;
    n = Math.floor(n / 26) - 1;
  }
  return result;
}

export function normalizeMakeForGrouping(brandName: string | null | undefined): string {
  return (brandName ?? 'Unbranded').trim().toLowerCase().replace(/\s+/g, ' ');
}

function assignSmartMakeSpans<T extends PresentationInputLine>(
  entries: Array<{ subLabel: string; description: string; line: T }>,
): PresentationSubRow<T>[] {
  const result: PresentationSubRow<T>[] = entries.map((entry) => ({
    ...entry,
    makeDisplay: entry.line.brandName ?? 'Unbranded',
    renderMakeCell: true,
    makeRowSpan: 1,
  }));

  let runStart = 0;
  while (runStart < result.length) {
    const startHasChildren = (result[runStart]!.line.bundledChildren?.length ?? 0) > 0;
    const key = normalizeMakeForGrouping(result[runStart]!.line.brandName);
    let runEnd = runStart;
    while (
      !startHasChildren &&
      runEnd + 1 < result.length &&
      (result[runEnd + 1]!.line.bundledChildren?.length ?? 0) === 0 &&
      normalizeMakeForGrouping(result[runEnd + 1]!.line.brandName) === key
    ) {
      runEnd += 1;
    }
    const span = runEnd - runStart + 1;
    result[runStart]!.makeRowSpan = span;
    result[runStart]!.renderMakeCell = true;
    for (let i = runStart + 1; i <= runEnd; i++) {
      result[i]!.makeRowSpan = 0;
      result[i]!.renderMakeCell = false;
    }
    runStart = runEnd + 1;
  }

  return result;
}

export function buildBoqPresentation<T extends PresentationInputLine>(
  rawLines: readonly T[],
  options: BuildBoqPresentationOptions = {},
): BoqPresentationResult<T> {
  const customerLines = rawLines.filter(
    (line) => (line.lineVisibility ?? 'customer') !== 'internal_bundled',
  );

  const explicitOrderMap = new Map<string, { order: number; displayName: string }>();
  if (Array.isArray(options.sectionOrder)) {
    options.sectionOrder.forEach((rawName, idx) => {
      const trimmed = rawName.trim();
      if (!trimmed) return;
      const key = canonicalSectionKey(trimmed);
      if (!explicitOrderMap.has(key)) {
        explicitOrderMap.set(key, { order: idx, displayName: trimmed });
      }
    });
  }

  const categoryOrderMap = new Map<string, number>();
  if (options.categoryDisplayOrderMap) {
    for (const [k, order] of options.categoryDisplayOrderMap.entries()) {
      categoryOrderMap.set(canonicalSectionKey(k), order);
    }
  }

  type Bucket = {
    canonicalKey: string;
    displayName: string;
    firstAppearance: number;
    minCategoryOrder: number | null;
    items: Array<{ line: T; sortOrder: number; originalIndex: number }>;
  };
  const buckets = new Map<string, Bucket>();

  customerLines.forEach((line, originalIndex) => {
    const rawSection = line.section?.trim() || line.categoryName?.trim() || 'General';
    const key = canonicalSectionKey(rawSection);
    const sortOrder = line.sortOrder ?? line.lineNumber ?? originalIndex + 1;
    const lineCatOrder =
      line.categoryDisplayOrder !== undefined && line.categoryDisplayOrder !== null
        ? line.categoryDisplayOrder
        : (categoryOrderMap.get(key) ?? null);

    const existing = buckets.get(key);
    if (existing) {
      existing.items.push({ line, sortOrder, originalIndex });
      if (
        lineCatOrder !== null &&
        (existing.minCategoryOrder === null || lineCatOrder < existing.minCategoryOrder)
      ) {
        existing.minCategoryOrder = lineCatOrder;
      }
    } else {
      buckets.set(key, {
        canonicalKey: key,
        displayName: explicitOrderMap.get(key)?.displayName ?? rawSection,
        firstAppearance: originalIndex,
        minCategoryOrder: lineCatOrder,
        items: [{ line, sortOrder, originalIndex }],
      });
    }
  });

  const orderedBuckets = [...buckets.values()].sort((a, b) => {
    const aExplicit = explicitOrderMap.get(a.canonicalKey)?.order;
    const bExplicit = explicitOrderMap.get(b.canonicalKey)?.order;
    if (aExplicit !== undefined && bExplicit !== undefined) {
      return aExplicit - bExplicit;
    }
    if (aExplicit !== undefined) return -1;
    if (bExplicit !== undefined) return 1;

    const aCat = a.minCategoryOrder ?? Number.MAX_SAFE_INTEGER;
    const bCat = b.minCategoryOrder ?? Number.MAX_SAFE_INTEGER;
    if (aCat !== bCat) return aCat - bCat;

    return a.firstAppearance - b.firstAppearance;
  });

  let nextSrNo = 1;
  let sectionsTotalDecimal = new Decimal(0);

  const sections: PresentationSection<T>[] = orderedBuckets.map((bucket, sectionIdx) => {
    const sortedItems = bucket.items
      .sort((a, b) => a.sortOrder - b.sortOrder || a.originalIndex - b.originalIndex)
      .map((entry) => entry.line);

    const groupableFamilyCounts = new Map<string, number>();
    const linesByGroupableFamily = new Map<string, T[]>();
    for (const line of sortedItems) {
      if (line.familyId && line.groupVariantsInPdf === true) {
        groupableFamilyCounts.set(
          line.familyId,
          (groupableFamilyCounts.get(line.familyId) ?? 0) + 1,
        );
        const list = linesByGroupableFamily.get(line.familyId) ?? [];
        list.push(line);
        linesByGroupableFamily.set(line.familyId, list);
      }
    }

    const rows: PresentationRow<T>[] = [];
    const emittedFamilies = new Set<string>();
    let idx = 0;

    while (idx < sortedItems.length) {
      const line = sortedItems[idx]!;
      const explicitFamilyCount =
        line.familyId && line.groupVariantsInPdf === true
          ? (groupableFamilyCounts.get(line.familyId) ?? 0)
          : 0;

      if (explicitFamilyCount >= 2 && line.familyId) {
        if (emittedFamilies.has(line.familyId)) {
          idx += 1;
          continue;
        }
        emittedFamilies.add(line.familyId);
        const familyLines = linesByGroupableFamily.get(line.familyId)!;
        const firstLine = familyLines[0]!;
        const headerDescription =
          familyLines.find((l) => l.sharedBoqDescription?.trim())?.sharedBoqDescription?.trim() ||
          describeQuotationLine(firstLine).scope ||
          firstLine.specification?.trim() ||
          firstLine.itemName;

        const subEntries = familyLines.map((entry, subIdx) => {
          const fallbackSpec =
            entry.specification?.trim() && entry.specification.trim() !== headerDescription
              ? entry.specification.trim()
              : entry.itemName;
          return {
            subLabel: toVariantAlphaLabel(subIdx),
            description: entry.variantLabel?.trim() || fallbackSpec,
            line: entry,
          };
        });

        rows.push({
          kind: 'variant_group',
          srNo: String(nextSrNo++),
          familyId: line.familyId,
          familyName: firstLine.familyName?.trim() || firstLine.itemName,
          headerDescription,
          commonFields: [],
          isLegacyHeuristic: false,
          subRows: assignSmartMakeSpans(subEntries),
        });
        idx += 1;
        continue;
      }

      if (line.familyId === undefined && line.groupVariantsInPdf === undefined) {
        const desc = describeQuotationLine(line);
        if (desc.scope.length > 50) {
          const heuristicGroup: T[] = [line];
          let lookahead = idx + 1;
          while (lookahead < sortedItems.length) {
            const candidate = sortedItems[lookahead]!;
            if (candidate.familyId !== undefined || candidate.groupVariantsInPdf !== undefined) break;
            const candidateDesc = describeQuotationLine(candidate);
            if (candidateDesc.scope === desc.scope && candidateDesc.family === desc.family) {
              heuristicGroup.push(candidate);
              lookahead += 1;
            } else {
              break;
            }
          }
          if (heuristicGroup.length >= 2) {
            const commonFields = describeQuotationLine(heuristicGroup[0]!).fields.filter((field) =>
              heuristicGroup.every((entry) => describeQuotationLine(entry).fields.includes(field)),
            );
            const subEntries = heuristicGroup.map((entry, subIdx) => ({
              subLabel: toVariantAlphaLabel(subIdx),
              description: entry.variantLabel?.trim() || entry.itemName,
              line: entry,
            }));
            rows.push({
              kind: 'variant_group',
              srNo: String(nextSrNo++),
              familyId: null,
              familyName: desc.family,
              headerDescription: desc.scope,
              commonFields,
              isLegacyHeuristic: true,
              subRows: assignSmartMakeSpans(subEntries),
            });
            idx = lookahead;
            continue;
          }
        }
      }

      rows.push({
        kind: 'item',
        srNo: String(nextSrNo++),
        line,
      });
      idx += 1;
    }

    const sectionTotalDecimal = sortedItems
      .reduce((sum, entry) => sum.plus(entry.lineTotal || '0'), new Decimal(0))
      .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    sectionsTotalDecimal = sectionsTotalDecimal.plus(sectionTotalDecimal);

    return {
      sectionLetter: toSectionLetter(sectionIdx),
      sectionName: bucket.displayName,
      sectionTotal: sectionTotalDecimal.toFixed(2),
      rows,
    };
  });

  return {
    sections,
    sectionsTotal: sectionsTotalDecimal.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2),
    totalCustomerLines: customerLines.length,
  };
}
