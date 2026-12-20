export interface FamilySpecMetaItem {
  key: string;
  label: string;
  unitLabel: string | null;
  sortOrder: number;
}

export interface VariantGroupingInputLine {
  familyId?: string | null;
  familyCode?: string | null;
  familyName?: string | null;
  familyScopeDescription?: string | null;
  sharedBoqDescription?: string | null;
  groupVariantsInDocuments?: boolean | null;
  groupVariantsInPdf?: boolean | null;
  variantLabel?: string | null;
  specificationValues?: Record<string, string> | null;
  familySpecsMeta?: FamilySpecMetaItem[] | null;
  hasCustomSpecificationOverride?: boolean | null;
  itemName?: string;
  specification?: string;
  brandName: string | null;
  bundledChildren?: unknown[];
}

export interface GroupedParentRow {
  kind: 'group_parent';
  srNo: string;
  familyId: string;
  familyCode: string | null;
  title: string;
  description: string;
}

export interface GroupedChildRow<T extends VariantGroupingInputLine = VariantGroupingInputLine> {
  kind: 'group_child';
  srNo: string;
  description: string;
  makeDisplay: string;
  renderMakeCell: boolean;
  skipMakeCell: boolean;
  makeRowSpan: number;
  line: T;
}

export interface GroupedStandaloneRow<T extends VariantGroupingInputLine = VariantGroupingInputLine> {
  kind: 'standalone';
  srNo: string;
  line: T;
}

export type GroupedSectionRow<T extends VariantGroupingInputLine = VariantGroupingInputLine> =
  | GroupedParentRow
  | GroupedChildRow<T>
  | GroupedStandaloneRow<T>;

export interface GroupSectionLinesOptions {
  startSrNo?: number;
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

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isNominalDiameterFamily(
  line: Pick<VariantGroupingInputLine, 'familyCode' | 'familyName'>,
  specLabel: string,
): boolean {
  const haystack = `${line.familyCode ?? ''} ${line.familyName ?? ''}`.trim();
  if (/(pipe|valve|strainer|bellow)/i.test(haystack)) {
    return true;
  }
  return /nominal\s*diameter/i.test(specLabel);
}

function formatSpecPart(
  line: Pick<VariantGroupingInputLine, 'familyCode' | 'familyName'>,
  meta: FamilySpecMetaItem,
  rawValue: string,
): string {
  const val = rawValue.trim();
  const unit = meta.unitLabel?.trim() || null;

  if (meta.key === 'diameter' && unit?.toLowerCase() === 'mm' && isNominalDiameterFamily(line, meta.label)) {
    if (/nominal\s*dia\.?/i.test(val)) {
      return val;
    }
    const stripped = val.replace(/\s*mm\.?$/i, '').trim();
    return `${stripped} mm nominal dia.`;
  }

  if (unit) {
    const unitPattern = new RegExp(`(?:^|\\s|\\d)${escapeRegExp(unit)}\\.?$`, 'i');
    if (unitPattern.test(val)) {
      return val;
    }
    return `${val} ${unit}`;
  }

  return val;
}

/**
 * Deterministically resolves the concise variant sub-row label from structured
 * catalogue specifications (or an explicit admin `variantLabel` override).
 * Returns `null` when no structured variant attributes exist (e.g. only `{ item }`).
 */
export function resolveVariantLabel(
  line: Pick<
    VariantGroupingInputLine,
    'variantLabel' | 'specificationValues' | 'familySpecsMeta' | 'familyCode' | 'familyName'
  >,
  familySpecsMeta?: readonly FamilySpecMetaItem[] | null,
): string | null {
  const explicitOverride = line.variantLabel?.trim();
  if (explicitOverride) {
    return explicitOverride;
  }

  const specValues = line.specificationValues;
  if (!specValues || typeof specValues !== 'object') {
    return null;
  }

  const effectiveMeta = familySpecsMeta ?? line.familySpecsMeta ?? [];
  const sortedMeta = [...effectiveMeta].sort((a, b) => a.sortOrder - b.sortOrder);

  if (sortedMeta.length > 0) {
    const realMeta = sortedMeta.filter((m) => m.key !== 'item');
    if (realMeta.length === 0) {
      return null;
    }
    const parts: string[] = [];
    for (const meta of realMeta) {
      const raw = specValues[meta.key];
      if (typeof raw !== 'string' || raw.trim().length === 0) {
        continue;
      }
      parts.push(formatSpecPart(line, meta, raw));
    }
    return parts.length > 0 ? parts.join(' · ') : null;
  }

  const realKeys = Object.keys(specValues).filter(
    (key) => key !== 'item' && typeof specValues[key] === 'string' && specValues[key].trim().length > 0,
  );
  if (realKeys.length === 0) {
    return null;
  }
  return realKeys.map((key) => specValues[key]!.trim()).join(' · ');
}

function isGroupingEnabledForLine(line: VariantGroupingInputLine): boolean {
  if (typeof line.groupVariantsInDocuments === 'boolean') {
    return line.groupVariantsInDocuments;
  }
  if (typeof line.groupVariantsInPdf === 'boolean') {
    return line.groupVariantsInPdf;
  }
  return false;
}

function resolvedScopeDescription(line: VariantGroupingInputLine): string {
  return (line.familyScopeDescription ?? line.sharedBoqDescription ?? '').trim();
}

function isEligibleForGrouping(
  line: VariantGroupingInputLine,
): { familyId: string; scopeDescription: string; variantLabel: string } | null {
  const familyId = line.familyId?.trim();
  if (!familyId) return null;
  if (!isGroupingEnabledForLine(line)) return null;
  if (line.hasCustomSpecificationOverride === true) return null;

  const scopeDescription = resolvedScopeDescription(line);
  if (!scopeDescription) return null;

  const variantLabel = resolveVariantLabel(line, line.familySpecsMeta);
  if (!variantLabel) return null;

  return { familyId, scopeDescription, variantLabel };
}

export function assignMakeRowSpans<T extends VariantGroupingInputLine>(
  entries: Array<{ subLabel: string; description: string; line: T }>,
): GroupedChildRow<T>[] {
  const result: GroupedChildRow<T>[] = entries.map((entry) => ({
    kind: 'group_child',
    srNo: entry.subLabel,
    description: entry.description,
    makeDisplay: entry.line.brandName ?? 'Unbranded',
    renderMakeCell: true,
    skipMakeCell: false,
    makeRowSpan: 1,
    line: entry.line,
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
    result[runStart]!.skipMakeCell = false;
    for (let i = runStart + 1; i <= runEnd; i++) {
      result[i]!.makeRowSpan = 0;
      result[i]!.renderMakeCell = false;
      result[i]!.skipMakeCell = true;
    }
    runStart = runEnd + 1;
  }

  return result;
}

/**
 * Deterministic consecutive-run variant grouping within a single ordered section.
 * Never guesses titles with regex, never merges non-consecutive runs separated by
 * other items, and never wraps a single item in a 1-child group.
 */
export function groupSectionLinesForDocuments<T extends VariantGroupingInputLine>(
  lines: readonly T[],
  options: GroupSectionLinesOptions = {},
): GroupedSectionRow<T>[] {
  const rows: GroupedSectionRow<T>[] = [];
  let nextSrNo = options.startSrNo ?? 1;
  let idx = 0;

  while (idx < lines.length) {
    const first = lines[idx]!;
    const firstMeta = isEligibleForGrouping(first);

    if (firstMeta) {
      const run: Array<{ line: T; variantLabel: string }> = [
        { line: first, variantLabel: firstMeta.variantLabel },
      ];
      let lookahead = idx + 1;

      while (lookahead < lines.length) {
        const candidate = lines[lookahead]!;
        const candidateMeta = isEligibleForGrouping(candidate);
        if (!candidateMeta || candidateMeta.familyId !== firstMeta.familyId) {
          break;
        }
        run.push({ line: candidate, variantLabel: candidateMeta.variantLabel });
        lookahead += 1;
      }

      const distinctLabels = new Set(run.map((entry) => entry.variantLabel.trim().toLowerCase()));
      if (run.length >= 2 && distinctLabels.size > 1) {
        const srNo = String(nextSrNo++);
        const title = first.familyName?.trim() || first.itemName?.trim() || 'Item Group';
        rows.push({
          kind: 'group_parent',
          srNo,
          familyId: firstMeta.familyId,
          familyCode: first.familyCode ?? null,
          title,
          description: firstMeta.scopeDescription,
        });

        const children = assignMakeRowSpans(
          run.map((entry, subIdx) => ({
            subLabel: toVariantAlphaLabel(subIdx),
            description: entry.variantLabel,
            line: entry.line,
          })),
        );
        rows.push(...children);
        idx = lookahead;
        continue;
      }
    }

    rows.push({
      kind: 'standalone',
      srNo: String(nextSrNo++),
      line: first,
    });
    idx += 1;
  }

  return rows;
}
