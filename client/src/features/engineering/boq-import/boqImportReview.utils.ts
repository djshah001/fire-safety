import {
  isForbiddenUnitToken,
  type BoqImportParsedRow,
  type BoqImportUnitOption,
} from '@/api/boqImport';
import type { BoqCatalogItem } from '@/api/engineering';

export type RowEditState = {
  skip?: boolean;
  itemId?: string | null;
  unitId?: string | null;
  rememberAlias?: boolean;
  isRateOnly?: boolean;
  quantity?: string;
};

export type ReviewFilter =
  | 'all'
  | 'blockers'
  | 'fuzzy'
  | 'exact'
  | 'unmatched'
  | 'rate_only'
  | 'skipped';

export type RowEvaluation = {
  skipped: boolean;
  effectiveItemId: string | null;
  effectiveUnitId: string | null;
  resolvedUnit: BoqImportUnitOption | null;
  matchedItem: BoqCatalogItem | null;
  effectiveIsRo: boolean;
  effectiveQty: string;
  matchStatus: 'skipped' | 'exact_code' | 'fuzzy' | 'manual' | 'unmatched';
  blockerReasons: string[];
  hasBlocker: boolean;
  isBlankOrZeroQty: boolean;
  unitNeedsAttention: boolean;
};

export type ReviewReadinessSummary = {
  all: number;
  blockers: number;
  fuzzy: number;
  exact: number;
  unmatched: number;
  rateOnly: number;
  skipped: number;
  blankQty: number;
  readyLines: number;
  draftCustomLines: number;
  firstBlockerRowIndex: number | null;
};

export type UnknownUnitBucket = {
  rawToken: string;
  normalizedToken: string;
  rowIndices: number[];
  count: number;
  isForbiddenAlias: boolean;
};

export type DisplayReviewEntry =
  | {
      kind: 'section';
      sectionPath: string;
      title: string;
      sourceRowIndex: number;
      lineRowIndices: number[];
      visibleLineCount: number;
    }
  | {
      kind: 'line';
      row: BoqImportParsedRow;
      evalState: RowEvaluation;
    };

export function sanitizeDecimalQtyInput(raw: string): string {
  const cleaned = raw.replace(/[^0-9.]/g, '');
  const dotIdx = cleaned.indexOf('.');
  if (dotIdx < 0) return cleaned;
  const intPart = cleaned.slice(0, dotIdx + 1);
  const fracPart = cleaned.slice(dotIdx + 1).replace(/\./g, '').slice(0, 4);
  return `${intPart}${fracPart}`;
}

export function colIndexToLetters(colIdx: number): string {
  let n = colIdx + 1;
  let s = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

export function normalizeUnitKey(raw: string | null | undefined): string {
  return (raw ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function parsePositiveDecimal(qtyStr: string): { valid: boolean; value: number; isInteger: boolean } {
  const trimmed = qtyStr.trim();
  if (!trimmed || !/^\d+(?:\.\d+)?$/.test(trimmed)) {
    return { valid: false, value: 0, isInteger: false };
  }
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num <= 0) {
    return { valid: false, value: 0, isInteger: false };
  }
  // Treat trailing .0000 as integer for whole-number unit checks (e.g. "2.0000" -> integer)
  const frac = trimmed.split('.')[1] ?? '';
  const isInteger = frac.length === 0 || /^0+$/.test(frac);
  return { valid: true, value: num, isInteger };
}

export function formatEditableQty(rawQty: string): string {
  const trimmed = rawQty.trim();
  if (!trimmed) return '';
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num === 0) return '';
  return Number.isInteger(num) ? String(num) : trimmed.replace(/(\.\d*?[1-9])0+$/, '$1').replace(/\.0+$/, '');
}

export function evaluateReviewRow(
  row: BoqImportParsedRow,
  edit: RowEditState | undefined,
  opts: {
    createDraftCustomForUnmatched: boolean;
    unitsById: ReadonlyMap<string, BoqImportUnitOption>;
    catalogById: ReadonlyMap<string, BoqCatalogItem>;
  },
): RowEvaluation {
  const skipped = Boolean(edit?.skip);
  const effectiveItemId =
    edit && 'itemId' in edit ? (edit.itemId ?? null) : (row.matchedItemId ?? null);
  const matchedItem = effectiveItemId ? (opts.catalogById.get(effectiveItemId) ?? null) : null;
  const effectiveUnitId =
    edit && 'unitId' in edit
      ? (edit.unitId ?? null)
      : (row.resolvedUnitId ?? matchedItem?.unitId ?? null);
  const resolvedUnit = effectiveUnitId ? (opts.unitsById.get(effectiveUnitId) ?? null) : null;

  const effectiveIsRo = edit?.isRateOnly ?? row.isRateOnly;
  const effectiveQty = edit?.quantity !== undefined ? edit.quantity : formatEditableQty(row.quantity);

  let matchStatus: RowEvaluation['matchStatus'] = 'unmatched';
  if (skipped) {
    matchStatus = 'skipped';
  } else if (edit && 'itemId' in edit && edit.itemId) {
    matchStatus = 'manual';
  } else if (effectiveItemId && row.matchTier === 'exact_code') {
    matchStatus = 'exact_code';
  } else if (effectiveItemId && row.matchTier === 'fuzzy') {
    matchStatus = 'fuzzy';
  } else if (effectiveItemId) {
    matchStatus = 'manual';
  }

  const parsedQty = parsePositiveDecimal(effectiveQty);
  const isBlankOrZeroQty = !effectiveIsRo && !parsedQty.valid;
  const unitNeedsAttention =
    !skipped &&
    (!effectiveUnitId ||
      ((row.unitResolutionStatus === 'ambiguous' || row.unitResolutionStatus === 'unknown') &&
        !(edit && 'unitId' in edit && Boolean(edit.unitId))));

  const blockerReasons: string[] = [];
  if (!skipped) {
    if (!effectiveUnitId || unitNeedsAttention) {
      blockerReasons.push(
        row.unitResolutionStatus === 'ambiguous'
          ? `Ambiguous unit "${row.rawUnit ?? ''}" — pick exact UOM`
          : row.unitResolutionStatus === 'unknown'
            ? `Unknown unit "${row.rawUnit ?? ''}" — pick exact UOM`
            : `Missing unit${row.rawUnit ? ` ("${row.rawUnit}")` : ''}`,
      );
    }
    if (!effectiveIsRo) {
      if (!parsedQty.valid) {
        blockerReasons.push('Enter qty > 0 or toggle R/O');
      } else if (resolvedUnit && !resolvedUnit.allowFractional && !parsedQty.isInteger) {
        blockerReasons.push(`Unit "${resolvedUnit.symbol}" requires whole numbers`);
      }
    }
    if (!effectiveItemId && !opts.createDraftCustomForUnmatched) {
      blockerReasons.push('Unmatched item (pick SKU or enable Draft Custom)');
    }
  }

  return {
    skipped,
    effectiveItemId,
    effectiveUnitId,
    resolvedUnit,
    matchedItem,
    effectiveIsRo,
    effectiveQty,
    matchStatus,
    blockerReasons,
    hasBlocker: !skipped && blockerReasons.length > 0,
    isBlankOrZeroQty,
    unitNeedsAttention,
  };
}

export function computeReadinessSummary(
  lineItems: readonly BoqImportParsedRow[],
  rowEdits: Record<number, RowEditState>,
  opts: {
    createDraftCustomForUnmatched: boolean;
    unitsById: ReadonlyMap<string, BoqImportUnitOption>;
    catalogById: ReadonlyMap<string, BoqCatalogItem>;
  },
): {
  summary: ReviewReadinessSummary;
  evaluations: Map<number, RowEvaluation>;
} {
  const evaluations = new Map<number, RowEvaluation>();
  const summary: ReviewReadinessSummary = {
    all: lineItems.length,
    blockers: 0,
    fuzzy: 0,
    exact: 0,
    unmatched: 0,
    rateOnly: 0,
    skipped: 0,
    blankQty: 0,
    readyLines: 0,
    draftCustomLines: 0,
    firstBlockerRowIndex: null,
  };

  for (const row of lineItems) {
    const evalState = evaluateReviewRow(row, rowEdits[row.sourceRowIndex], opts);
    evaluations.set(row.sourceRowIndex, evalState);

    if (evalState.skipped) {
      summary.skipped += 1;
      continue;
    }

    summary.readyLines += 1;
    if (evalState.hasBlocker) {
      summary.blockers += 1;
      if (summary.firstBlockerRowIndex === null) {
        summary.firstBlockerRowIndex = row.sourceRowIndex;
      }
    }
    if (evalState.matchStatus === 'exact_code') summary.exact += 1;
    else if (evalState.matchStatus === 'fuzzy') summary.fuzzy += 1;
    else if (evalState.matchStatus === 'unmatched') {
      summary.unmatched += 1;
      if (opts.createDraftCustomForUnmatched) {
        summary.draftCustomLines += 1;
      }
    }
    if (evalState.effectiveIsRo) summary.rateOnly += 1;
    if (evalState.isBlankOrZeroQty) summary.blankQty += 1;
  }

  return { summary, evaluations };
}

export function groupUnknownUnitBuckets(
  lineItems: readonly BoqImportParsedRow[],
  evaluations: ReadonlyMap<number, RowEvaluation>,
): UnknownUnitBucket[] {
  const buckets = new Map<string, UnknownUnitBucket>();

  for (const row of lineItems) {
    const evalState = evaluations.get(row.sourceRowIndex);
    if (!evalState || evalState.skipped) continue;
    if (!evalState.unitNeedsAttention) continue;

    const rawTrimmed = (row.rawUnit ?? '').trim() || '(blank unit)';
    const normKey = normalizeUnitKey(row.rawUnit) || '__blank__';
    const existing = buckets.get(normKey);
    if (existing) {
      existing.rowIndices.push(row.sourceRowIndex);
      existing.count += 1;
    } else {
      buckets.set(normKey, {
        rawToken: rawTrimmed,
        normalizedToken: normKey,
        rowIndices: [row.sourceRowIndex],
        count: 1,
        isForbiddenAlias: normKey === '__blank__' || isForbiddenUnitToken(row.normalizedUnitToken ?? rawTrimmed),
      });
    }
  }

  return [...buckets.values()].sort((a, b) => b.count - a.count);
}

export function matchesReviewFilter(
  evalState: RowEvaluation,
  filter: ReviewFilter,
): boolean {
  switch (filter) {
    case 'all':
      return true;
    case 'blockers':
      return evalState.hasBlocker;
    case 'fuzzy':
      return !evalState.skipped && evalState.matchStatus === 'fuzzy';
    case 'exact':
      return !evalState.skipped && evalState.matchStatus === 'exact_code';
    case 'unmatched':
      return !evalState.skipped && evalState.matchStatus === 'unmatched';
    case 'rate_only':
      return !evalState.skipped && evalState.effectiveIsRo;
    case 'skipped':
      return evalState.skipped;
  }
}

export function buildDisplayReviewEntries(
  allRows: readonly BoqImportParsedRow[],
  evaluations: ReadonlyMap<number, RowEvaluation>,
  opts: {
    filter: ReviewFilter;
    searchQuery: string;
  },
): DisplayReviewEntry[] {
  const qTerms = opts.searchQuery
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);

  // Group lines under their contiguous or named tenderSectionPath in order of appearance
  const sectionGroups: Array<{
    sectionPath: string;
    title: string;
    sourceRowIndex: number;
    allLineIndices: number[];
    visibleLines: Array<{ row: BoqImportParsedRow; evalState: RowEvaluation }>;
  }> = [];

  const sectionIndexByPath = new Map<string, number>();

  const ensureGroup = (sectionPath: string, title: string, sourceRowIndex: number) => {
    const key = sectionPath || 'General';
    const existingIdx = sectionIndexByPath.get(key);
    if (existingIdx !== undefined) return sectionGroups[existingIdx]!;
    const created = {
      sectionPath: key,
      title: title || key,
      sourceRowIndex,
      allLineIndices: [],
      visibleLines: [],
    };
    sectionIndexByPath.set(key, sectionGroups.length);
    sectionGroups.push(created);
    return created;
  };

  for (const row of allRows) {
    if (row.rowKind === 'section_header') {
      ensureGroup(row.tenderSectionPath, row.tenderDescription, row.sourceRowIndex);
      continue;
    }

    const evalState = evaluations.get(row.sourceRowIndex);
    if (!evalState) continue;

    const group = ensureGroup(row.tenderSectionPath, row.tenderSectionPath, row.sourceRowIndex);
    group.allLineIndices.push(row.sourceRowIndex);

    if (!matchesReviewFilter(evalState, opts.filter)) continue;

    if (qTerms.length > 0) {
      const haystack = [
        row.tenderDescription,
        row.tenderSectionPath,
        row.tenderItemCode ?? '',
        row.rawUnit ?? '',
        evalState.matchedItem?.code ?? row.matchedItemCode ?? '',
        evalState.matchedItem?.name ?? row.matchedItemName ?? '',
        String(row.sourceRowIndex),
      ]
        .join(' ')
        .toLowerCase();
      if (!qTerms.every((t) => haystack.includes(t))) continue;
    }

    group.visibleLines.push({ row, evalState });
  }

  const out: DisplayReviewEntry[] = [];
  for (const group of sectionGroups) {
    if (group.visibleLines.length === 0) continue;
    out.push({
      kind: 'section',
      sectionPath: group.sectionPath,
      title: group.title,
      sourceRowIndex: group.sourceRowIndex,
      lineRowIndices: group.allLineIndices,
      visibleLineCount: group.visibleLines.length,
    });
    for (const item of group.visibleLines) {
      out.push({
        kind: 'line',
        row: item.row,
        evalState: item.evalState,
      });
    }
  }

  return out;
}
