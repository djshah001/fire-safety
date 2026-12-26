import { describe, expect, it } from 'vitest';
import type { BoqImportParsedRow, BoqImportUnitOption } from '@/api/boqImport';
import type { BoqCatalogItem } from '@/api/engineering';
import {
  buildDisplayReviewEntries,
  computeReadinessSummary,
  groupUnknownUnitBuckets,
  sanitizeDecimalQtyInput,
  type RowEditState,
} from './boqImportReview.utils';

const UNITS: BoqImportUnitOption[] = [
  { id: 'u-nos', code: 'NOS', name: 'Number', symbol: 'Nos', allowFractional: false },
  { id: 'u-mtr', code: 'MTR', name: 'Meter', symbol: 'm', allowFractional: true },
  { id: 'u-mtn', code: 'MTN', name: 'Metric Ton', symbol: 'MT', allowFractional: true },
];

const CATALOG: BoqCatalogItem[] = [
  {
    id: 'item-valve',
    code: 'VLV-BF-50',
    name: 'CI Butterfly Valve 50mm PN1.6',
    specification: 'BS 5155',
    categoryId: 'cat-1',
    categoryName: 'Valves',
    familyId: null,
    familyName: null,
    unitId: 'u-nos',
    unitName: 'Number',
    unitSymbol: 'Nos',
    allowFractional: false,
  },
];

const unitsById = new Map(UNITS.map((u) => [u.id, u]));
const catalogById = new Map(CATALOG.map((c) => [c.id, c]));

const SAMPLE_ROWS: BoqImportParsedRow[] = [
  {
    sourceRowIndex: 15,
    rowKind: 'section_header',
    tenderSectionPath: 'PART A > Hydrant Valves',
    tenderItemCode: null,
    tenderDescription: 'PART A - Hydrant Valves',
    rawUnit: null,
    normalizedUnitToken: null,
    rawQuantity: null,
    quantity: '0.0000',
    isRateOnly: false,
    notes: null,
    resolvedUnitId: null,
    resolvedUnitSymbol: null,
    unitResolutionStatus: 'not_required',
    matchedVia: null,
    matchTier: 'section_header',
    matchedItemId: null,
    matchedItemCode: null,
    matchedItemName: null,
    matchedSpecification: null,
    fuzzyScore: null,
    candidates: [],
  },
  {
    sourceRowIndex: 16,
    rowKind: 'line_item',
    tenderSectionPath: 'PART A > Hydrant Valves',
    tenderItemCode: 'VLV-BF-50',
    tenderDescription: 'Butterfly Valve 50mm',
    rawUnit: 'Nos',
    normalizedUnitToken: 'nos',
    rawQuantity: '4',
    quantity: '4.0000',
    isRateOnly: false,
    notes: null,
    resolvedUnitId: 'u-nos',
    resolvedUnitSymbol: 'Nos',
    unitResolutionStatus: 'matched',
    matchedVia: 'exact_code',
    matchTier: 'exact_code',
    matchedItemId: 'item-valve',
    matchedItemCode: 'VLV-BF-50',
    matchedItemName: 'CI Butterfly Valve 50mm PN1.6',
    matchedSpecification: 'BS 5155',
    fuzzyScore: 1,
    candidates: [],
  },
  {
    sourceRowIndex: 17,
    rowKind: 'line_item',
    tenderSectionPath: 'PART A > Hydrant Valves',
    tenderItemCode: null,
    tenderDescription: 'Structural MS Steel Bracket',
    rawUnit: 'MT',
    normalizedUnitToken: 'mt',
    rawQuantity: null,
    quantity: '0.0000',
    isRateOnly: false,
    notes: null,
    resolvedUnitId: null,
    resolvedUnitSymbol: null,
    unitResolutionStatus: 'ambiguous',
    matchedVia: null,
    matchTier: 'unmatched',
    matchedItemId: null,
    matchedItemCode: null,
    matchedItemName: null,
    matchedSpecification: null,
    fuzzyScore: null,
    candidates: [],
  },
  {
    sourceRowIndex: 18,
    rowKind: 'line_item',
    tenderSectionPath: 'PART B > Piping',
    tenderItemCode: null,
    tenderDescription: 'GI Pipe 150mm Class B',
    rawUnit: 'rmt',
    normalizedUnitToken: 'rmt',
    rawQuantity: '25.5',
    quantity: '25.5000',
    isRateOnly: false,
    notes: null,
    resolvedUnitId: 'u-mtr',
    resolvedUnitSymbol: 'm',
    unitResolutionStatus: 'alias_matched',
    matchedVia: 'fuzzy',
    matchTier: 'fuzzy',
    matchedItemId: 'item-valve',
    matchedItemCode: 'VLV-BF-50',
    matchedItemName: 'CI Butterfly Valve 50mm PN1.6',
    matchedSpecification: null,
    fuzzyScore: 0.78,
    candidates: [],
  },
];

describe('boqImportReview.utils', () => {
  it('computes blocker counts, firstBlockerRowIndex, and clears qty blocker when marked R/O or unit resolved', () => {
    const lineItems = SAMPLE_ROWS.filter((r) => r.rowKind === 'line_item');
    const initial = computeReadinessSummary(lineItems, {}, {
      createDraftCustomForUnmatched: true,
      unitsById,
      catalogById,
    });

    expect(initial.summary).toMatchObject({
      all: 3,
      blockers: 1,
      exact: 1,
      fuzzy: 1,
      unmatched: 1,
      blankQty: 1,
      readyLines: 3,
      draftCustomLines: 1,
      firstBlockerRowIndex: 17,
    });

    // Resolve MT + mark R/O -> 0 blockers remaining
    const edits: Record<number, RowEditState> = {
      17: { unitId: 'u-mtn', isRateOnly: true },
    };
    const resolved = computeReadinessSummary(lineItems, edits, {
      createDraftCustomForUnmatched: true,
      unitsById,
      catalogById,
    });
    expect(resolved.summary.blockers).toBe(0);
    expect(resolved.summary.rateOnly).toBe(1);
    expect(resolved.summary.firstBlockerRowIndex).toBeNull();

    // Whole-number check flags fractional qty on integer-only "Nos"
    const fractionalEdits: Record<number, RowEditState> = {
      16: { quantity: '2.5' },
      17: { skip: true },
    };
    const fractionalCheck = computeReadinessSummary(lineItems, fractionalEdits, {
      createDraftCustomForUnmatched: true,
      unitsById,
      catalogById,
    });
    expect(fractionalCheck.summary.blockers).toBe(1);
    expect(fractionalCheck.evaluations.get(16)?.blockerReasons[0]).toContain('whole numbers');
  });

  it('groups unresolved units cleanly and keeps reserved tokens (MT) blocked from alias saving', () => {
    const lineItems = SAMPLE_ROWS.filter((r) => r.rowKind === 'line_item');
    const { evaluations } = computeReadinessSummary(lineItems, {}, {
      createDraftCustomForUnmatched: true,
      unitsById,
      catalogById,
    });
    const buckets = groupUnknownUnitBuckets(lineItems, evaluations);
    expect(buckets).toHaveLength(1);
    expect(buckets[0]).toMatchObject({
      rawToken: 'MT',
      normalizedToken: 'mt',
      rowIndices: [17],
      count: 1,
      isForbiddenAlias: true,
    });
  });

  it('keeps unknown tender units blocked even when a matched catalog item supplies a fallback unit', () => {
    const matchedRow: BoqImportParsedRow = {
      ...SAMPLE_ROWS[1]!,
      sourceRowIndex: 19,
      rawUnit: 'MT',
      normalizedUnitToken: 'mt',
      resolvedUnitId: null,
      resolvedUnitSymbol: null,
      unitResolutionStatus: 'ambiguous',
    };
    const { summary, evaluations } = computeReadinessSummary([matchedRow], {}, {
      createDraftCustomForUnmatched: true,
      unitsById,
      catalogById,
    });

    expect(summary.blockers).toBe(1);
    expect(evaluations.get(19)?.effectiveUnitId).toBe('u-nos');
    expect(evaluations.get(19)?.unitNeedsAttention).toBe(true);
    expect(groupUnknownUnitBuckets([matchedRow], evaluations)).toMatchObject([
      { rawToken: 'MT', count: 1, isForbiddenAlias: true, rowIndices: [19] },
    ]);

    const resolved = computeReadinessSummary([matchedRow], { 19: { unitId: 'u-mtn' } }, {
      createDraftCustomForUnmatched: true,
      unitsById,
      catalogById,
    });
    expect(resolved.summary.blockers).toBe(0);
    expect(resolved.evaluations.get(19)?.unitNeedsAttention).toBe(false);
  });

  it('preserves only matching section headers during blocker/search filtering and sanitizes decimal input', () => {
    const lineItems = SAMPLE_ROWS.filter((r) => r.rowKind === 'line_item');
    const { evaluations } = computeReadinessSummary(lineItems, {}, {
      createDraftCustomForUnmatched: true,
      unitsById,
      catalogById,
    });

    const blockerEntries = buildDisplayReviewEntries(SAMPLE_ROWS, evaluations, {
      filter: 'blockers',
      searchQuery: '',
    });
    expect(blockerEntries.map((e) => e.kind)).toEqual(['section', 'line']);
    expect(blockerEntries[0]?.kind === 'section' ? blockerEntries[0].sectionPath : '').toBe(
      'PART A > Hydrant Valves',
    );

    expect(sanitizeDecimalQtyInput('12a.34.56789')).toBe('12.3456');
    expect(sanitizeDecimalQtyInput('-0')).toBe('0');
  });
});
