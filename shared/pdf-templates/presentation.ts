import { Decimal } from 'decimal.js';
import {
  groupSectionLinesForDocuments,
  normalizeMakeForGrouping,
  toVariantAlphaLabel,
  type FamilySpecMetaItem,
} from './variantGrouping.js';

export { normalizeMakeForGrouping, toVariantAlphaLabel };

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
  familyCode?: string | null;
  familyName?: string | null;
  familyScopeDescription?: string | null;
  groupVariantsInDocuments?: boolean | null;
  groupVariantsInPdf?: boolean;
  sharedBoqDescription?: string | null;
  specificationValues?: Record<string, string> | null;
  familySpecsMeta?: FamilySpecMetaItem[] | null;
  hasCustomSpecificationOverride?: boolean | null;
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
  isRateOnly?: boolean;
  tenderSectionPath?: string | null;
  tenderItemCode?: string | null;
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
      familyCode: string | null;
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

    const grouped = groupSectionLinesForDocuments(sortedItems, { startSrNo: nextSrNo });
    const rows: PresentationRow<T>[] = [];
    let highestSrNo = nextSrNo - 1;
    let gIdx = 0;

    while (gIdx < grouped.length) {
      const entry = grouped[gIdx]!;
      if (entry.kind === 'group_parent') {
        const subRows: PresentationSubRow<T>[] = [];
        let childIdx = gIdx + 1;
        while (childIdx < grouped.length && grouped[childIdx]!.kind === 'group_child') {
          const child = grouped[childIdx]!;
          if (child.kind === 'group_child') {
            subRows.push({
              subLabel: child.srNo,
              description: child.description,
              makeDisplay: child.makeDisplay,
              renderMakeCell: child.renderMakeCell,
              makeRowSpan: child.makeRowSpan,
              line: child.line,
            });
          }
          childIdx += 1;
        }
        highestSrNo = Number(entry.srNo);
        rows.push({
          kind: 'variant_group',
          srNo: entry.srNo,
          familyId: entry.familyId,
          familyCode: entry.familyCode,
          familyName: entry.title,
          headerDescription: entry.description,
          commonFields: [],
          isLegacyHeuristic: false,
          subRows,
        });
        gIdx = childIdx;
      } else if (entry.kind === 'standalone') {
        highestSrNo = Number(entry.srNo);
        rows.push({
          kind: 'item',
          srNo: entry.srNo,
          line: entry.line,
        });
        gIdx += 1;
      } else {
        gIdx += 1;
      }
    }
    nextSrNo = highestSrNo + 1;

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
