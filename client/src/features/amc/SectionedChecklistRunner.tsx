import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
} from 'lucide-react';
import type {
  AmcChecklistTemplateItem,
  AmcVisitChecklistResult,
} from '@/api/amc';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { cn } from '@/lib/utils';

export function buildDefaultChecklistFromTemplate(
  items: AmcChecklistTemplateItem[],
): AmcVisitChecklistResult[] {
  return items.map((it) => ({
    itemKey: it.itemKey,
    sectionKey: it.sectionKey ?? null,
    sectionTitle: it.sectionTitle ?? 'General Inspection Checks',
    itemType: it.itemType ?? 'boolean_status',
    title: it.title,
    status: 'pass',
    numericValue: null,
    unit: it.unit ?? null,
    minValue: it.minValue ?? null,
    maxValue: it.maxValue ?? null,
    selectedOption: it.options?.[0] ?? null,
    outOfRange: false,
    isMandatory: Boolean(it.isMandatory),
    requirePhotoOnFail: Boolean(it.requirePhotoOnFail),
    remarks: '',
  }));
}

export const STANDARD_FALLBACK_CHECKLIST: AmcVisitChecklistResult[] = [
  {
    itemKey: 'general_safety_check',
    sectionKey: 'general',
    sectionTitle: 'General Inspection Checks',
    itemType: 'boolean_status',
    title: 'Visual System Readiness & Pressure Gauge Check',
    status: 'pass',
    isMandatory: false,
    requirePhotoOnFail: false,
    remarks: '',
  },
];

export function SectionedChecklistRunner({
  results,
  templateItems,
  onChange,
}: {
  results: AmcVisitChecklistResult[];
  templateItems: AmcChecklistTemplateItem[];
  onChange: (next: AmcVisitChecklistResult[]) => void;
}) {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [onlyFailed, setOnlyFailed] = useState(false);

  const templateMap = useMemo(
    () => new Map(templateItems.map((it) => [it.itemKey, it])),
    [templateItems],
  );

  const grouped = useMemo(() => {
    const sections: Array<{
      title: string;
      items: Array<{ row: AmcVisitChecklistResult; index: number }>;
    }> = [];
    const byTitle = new Map<
      string,
      Array<{ row: AmcVisitChecklistResult; index: number }>
    >();
    results.forEach((row, index) => {
      if (onlyFailed && row.status !== 'fail') return;
      const title = (row.sectionTitle || 'General Inspection Checks').trim();
      let bucket = byTitle.get(title);
      if (!bucket) {
        bucket = [];
        byTitle.set(title, bucket);
        sections.push({ title, items: bucket });
      }
      bucket.push({ row, index });
    });
    return sections;
  }, [results, onlyFailed]);

  const passCount = results.filter((r) => r.status === 'pass').length;
  const failCount = results.filter((r) => r.status === 'fail').length;
  const scoredTotal = passCount + failCount;
  const healthPct =
    scoredTotal > 0 ? Math.round((passCount / scoredTotal) * 1000) / 10 : 100;

  const missingMandatoryCount = useMemo(() => {
    let missing = 0;
    for (const row of results) {
      const def = templateMap.get(row.itemKey);
      const isMandatory = def?.isMandatory ?? row.isMandatory;
      const itemType = def?.itemType ?? row.itemType ?? 'boolean_status';
      if (!isMandatory || row.status === 'na') continue;
      if (
        itemType === 'numeric_reading' &&
        (row.numericValue === null || row.numericValue === undefined)
      ) {
        missing++;
      }
      if (itemType === 'select' && !row.selectedOption?.trim()) {
        missing++;
      }
    }
    return missing;
  }, [results, templateMap]);

  const allCollapsed =
    grouped.length > 0 && grouped.every((sec) => Boolean(collapsed[sec.title]));

  const toggleAllSections = () => {
    if (allCollapsed) {
      setCollapsed({});
    } else {
      const next: Record<string, boolean> = {};
      for (const sec of grouped) next[sec.title] = true;
      setCollapsed(next);
    }
  };

  const updateRow = (index: number, patch: Partial<AmcVisitChecklistResult>) => {
    const next = [...results];
    next[index] = { ...next[index]!, ...patch };
    onChange(next);
  };

  return (
    <div className="space-y-3">
      <div className="space-y-2 rounded-xl border bg-muted/25 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-semibold">Live Health Score:</span>
            <span
              className={cn(
                'font-mono text-sm font-bold tabular-nums',
                healthPct >= 90
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : healthPct >= 70
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-rose-600 dark:text-rose-400',
              )}
            >
              {healthPct.toFixed(1)}%
            </span>
            {missingMandatoryCount > 0 && (
              <Badge
                variant="outline"
                className="border-amber-500/40 bg-amber-500/10 text-xs text-amber-700 dark:text-amber-300"
              >
                {missingMandatoryCount} mandatory input pending
              </Badge>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <Badge
              variant="outline"
              className="border-emerald-500/40 bg-emerald-500/10 text-xs text-emerald-700 dark:text-emerald-300"
            >
              {passCount} OK
            </Badge>
            <Badge
              variant="outline"
              className="border-rose-500/40 bg-rose-500/10 text-xs text-rose-700 dark:text-rose-300"
            >
              {failCount} Not OK
            </Badge>
            <Badge variant="outline" className="text-xs">
              {results.length - scoredTotal} N/A
            </Badge>
            {failCount > 0 && (
              <Button
                type="button"
                size="sm"
                variant={onlyFailed ? 'secondary' : 'ghost'}
                className="h-6 px-2 text-xs"
                onClick={() => setOnlyFailed((v) => !v)}
              >
                {onlyFailed ? 'Show All' : 'Failed Only'}
              </Button>
            )}
            {grouped.length > 1 && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-6 gap-1 px-2 text-xs"
                onClick={toggleAllSections}
              >
                {allCollapsed ? (
                  <>
                    <ChevronsUpDown className="size-3" />
                    Expand
                  </>
                ) : (
                  <>
                    <ChevronsDownUp className="size-3" />
                    Collapse
                  </>
                )}
              </Button>
            )}
          </div>
        </div>

        <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
          <div
            className={cn(
              'h-full rounded-full transition-all duration-300',
              healthPct >= 90
                ? 'bg-emerald-500'
                : healthPct >= 70
                  ? 'bg-amber-500'
                  : 'bg-rose-500',
            )}
            style={{ width: `${Math.min(100, Math.max(0, healthPct))}%` }}
          />
        </div>
      </div>

      {grouped.map((section) => {
        const isClosed = Boolean(collapsed[section.title]);
        const sectionFails = section.items.filter(
          (i) => i.row.status === 'fail',
        ).length;
        return (
          <div
            key={section.title}
            className="overflow-hidden rounded-lg border bg-card"
          >
            <button
              type="button"
              className="flex w-full items-center justify-between bg-muted/40 px-3.5 py-2.5 text-left text-xs font-semibold transition-colors hover:bg-muted/60"
              onClick={() =>
                setCollapsed((prev) => ({
                  ...prev,
                  [section.title]: !prev[section.title],
                }))
              }
            >
              <span className="flex items-center gap-2">
                {isClosed ? (
                  <ChevronRight className="size-4 text-muted-foreground" />
                ) : (
                  <ChevronDown className="size-4 text-muted-foreground" />
                )}
                {section.title}
                <Badge variant="secondary" className="text-xs font-normal">
                  {section.items.length} checks
                </Badge>
              </span>
              {sectionFails > 0 && (
                <Badge
                  variant="outline"
                  className="border-rose-500/40 bg-rose-500/10 text-xs text-rose-700 dark:text-rose-300"
                >
                  {sectionFails} Not OK
                </Badge>
              )}
            </button>

            {!isClosed && (
              <div className="divide-y">
                {section.items.map(({ row, index }) => {
                  const def = templateMap.get(row.itemKey);
                  const itemType =
                    def?.itemType ?? row.itemType ?? 'boolean_status';
                  const minVal = def?.minValue ?? row.minValue ?? null;
                  const maxVal = def?.maxValue ?? row.maxValue ?? null;
                  const unit = def?.unit ?? row.unit ?? null;
                  const options = def?.options ?? [];
                  const isMandatory = def?.isMandatory ?? row.isMandatory;
                  const requirePhotoOnFail =
                    def?.requirePhotoOnFail ?? row.requirePhotoOnFail;

                  return (
                    <div
                      key={row.itemKey}
                      className={cn(
                        'space-y-2 p-3 text-xs',
                        row.status === 'fail' && 'bg-rose-500/5',
                      )}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-48 flex-1 space-y-0.5">
                          <p className="font-medium leading-snug">
                            {row.title}
                            {isMandatory && (
                              <span
                                className="ml-1 text-rose-600 dark:text-rose-400"
                                title="Mandatory check"
                              >
                                *
                              </span>
                            )}
                          </p>
                          {def?.acceptanceCriteria && (
                            <p className="text-xs text-muted-foreground">
                              {def.acceptanceCriteria}
                            </p>
                          )}
                          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                            {requirePhotoOnFail && row.status === 'fail' && (
                              <Badge
                                variant="outline"
                                className="gap-1 border-amber-500/40 bg-amber-500/10 text-xs text-amber-700 dark:text-amber-300"
                              >
                                <Camera className="size-3" />
                                Photo required
                              </Badge>
                            )}
                            {row.outOfRange && (
                              <Badge
                                variant="outline"
                                className="gap-1 border-rose-500/40 bg-rose-500/10 text-xs text-rose-700 dark:text-rose-300"
                              >
                                <AlertTriangle className="size-3" />
                                Out of range
                              </Badge>
                            )}
                          </div>
                        </div>

                        <div
                          className="inline-flex rounded-md border bg-muted/30 p-0.5"
                          role="group"
                          aria-label={`Result for ${row.title}`}
                        >
                          {(
                            [
                              { value: 'pass', label: 'OK' },
                              { value: 'fail', label: 'Not OK' },
                              { value: 'na', label: 'N/A' },
                            ] as const
                          ).map((opt) => (
                            <Button
                              key={opt.value}
                              type="button"
                              size="sm"
                              variant="ghost"
                              className={cn(
                                'h-7 px-2.5 text-xs',
                                row.status === opt.value &&
                                  opt.value === 'pass' &&
                                  'bg-emerald-600 text-white hover:bg-emerald-600 hover:text-white',
                                row.status === opt.value &&
                                  opt.value === 'fail' &&
                                  'bg-rose-600 text-white hover:bg-rose-600 hover:text-white',
                                row.status === opt.value &&
                                  opt.value === 'na' &&
                                  'bg-slate-600 text-white hover:bg-slate-600 hover:text-white',
                              )}
                              onClick={() =>
                                updateRow(index, {
                                  status: opt.value,
                                  ...(opt.value !== 'fail'
                                    ? { outOfRange: false }
                                    : {}),
                                })
                              }
                            >
                              {opt.label}
                            </Button>
                          ))}
                        </div>
                      </div>

                      <div className="grid gap-2 sm:grid-cols-2">
                        {itemType === 'numeric_reading' && (
                          <div className="space-y-1">
                            <Label className="text-xs text-muted-foreground">
                              Reading{unit ? ` (${unit})` : ''}
                              {minVal !== null || maxVal !== null
                                ? ` · Range ${minVal ?? '—'}–${maxVal ?? '—'}`
                                : ''}
                            </Label>
                            <Input
                              type="number"
                              step="any"
                              className={cn(
                                'h-8 font-mono text-xs tabular-nums',
                                row.outOfRange &&
                                  'border-rose-500 focus-visible:ring-rose-500',
                              )}
                              placeholder="Enter reading..."
                              value={
                                row.numericValue === null ||
                                row.numericValue === undefined
                                  ? ''
                                  : String(row.numericValue)
                              }
                              onChange={(e) => {
                                const raw = e.target.value;
                                if (raw.trim() === '') {
                                  updateRow(index, {
                                    numericValue: null,
                                    outOfRange: false,
                                  });
                                  return;
                                }
                                const num = Number(raw);
                                if (Number.isNaN(num)) return;
                                const below = minVal !== null && num < minVal;
                                const above = maxVal !== null && num > maxVal;
                                const oor = below || above;
                                updateRow(index, {
                                  numericValue: num,
                                  outOfRange: oor,
                                  ...(oor
                                    ? { status: 'fail' }
                                    : row.outOfRange
                                      ? { status: 'pass' }
                                      : {}),
                                });
                              }}
                            />
                          </div>
                        )}

                        {itemType === 'select' && options.length > 0 && (
                          <div className="space-y-1">
                            <Label className="text-xs text-muted-foreground">
                              Observed Level / Option
                            </Label>
                            <Select
                              value={row.selectedOption ?? ''}
                              onValueChange={(val) =>
                                updateRow(index, { selectedOption: val })
                              }
                            >
                              <SelectTrigger className="h-8 text-xs">
                                <SelectValue placeholder="Select..." />
                              </SelectTrigger>
                              <SelectContent>
                                {options.map((opt) => (
                                  <SelectItem
                                    key={opt}
                                    value={opt}
                                    className="text-xs"
                                  >
                                    {opt}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>
                        )}

                        <div
                          className={cn(
                            'space-y-1',
                            itemType !== 'numeric_reading' &&
                              itemType !== 'select' &&
                              'sm:col-span-2',
                          )}
                        >
                          <Label className="text-xs text-muted-foreground">
                            Remarks (optional)
                          </Label>
                          <Input
                            className="h-8 text-xs"
                            placeholder="Technician observation..."
                            value={row.remarks ?? ''}
                            onChange={(e) =>
                              updateRow(index, { remarks: e.target.value })
                            }
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
