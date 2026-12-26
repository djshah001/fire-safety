import { useMemo, useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  AlertTriangle,
  ArrowDownCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  FileSpreadsheet,
  Search,
  Sparkles,
  X,
  Loader2,
} from 'lucide-react';
import { getApiErrorMessage } from '@/api/client';
import type { BoqCatalogItem, BoqRevision } from '@/api/engineering';
import {
  commitBoqExcelImport,
  isForbiddenUnitToken,
  previewBoqExcelImport,
  remapBoqExcelImport,
  type BoqImportColumnMapping,
  type BoqImportPreviewResponse,
  type BoqImportRowOverride,
} from '@/api/boqImport';
import { CatalogItemCombobox } from '@/components/shared/CatalogItemCombobox';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Input } from '@/components/ui/input';
import { SearchableSelect, type SearchableSelectOption } from '@/components/ui/searchable-select';
import { cn } from '@/lib/utils';
import { BoqImportStepUploadAndMap } from './BoqImportStepUploadAndMap';
import {
  buildDisplayReviewEntries,
  colIndexToLetters,
  computeReadinessSummary,
  groupUnknownUnitBuckets,
  sanitizeDecimalQtyInput,
  type ReviewFilter,
  type RowEditState,
} from './boqImportReview.utils';

type WorkbenchStep = 'upload' | 'review' | 'commit';

export function BoqExcelImportSheet({
  open,
  onOpenChange,
  jobId,
  revision,
  catalogItems,
  onCommitted,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  jobId: string;
  revision: BoqRevision;
  catalogItems: BoqCatalogItem[];
  onCommitted: () => Promise<void> | void;
}) {
  const [step, setStep] = useState<WorkbenchStep>('upload');
  const [preview, setPreview] = useState<BoqImportPreviewResponse | null>(null);
  const [mappingSheetName, setMappingSheetName] = useState('');
  const [mappingHeaderRow, setMappingHeaderRow] = useState(1);
  const [mappingCols, setMappingCols] = useState<BoqImportColumnMapping>({ descriptionCol: 0 });

  const [rowEdits, setRowEdits] = useState<Record<number, RowEditState>>({});
  const [selectedRows, setSelectedRows] = useState<Set<number>>(() => new Set());
  const [expandedDescs, setExpandedDescs] = useState<Set<number>>(() => new Set());
  const [bulkUnitDrafts, setBulkUnitDrafts] = useState<
    Record<string, { unitId: string; rememberAlias: boolean }>
  >({});
  const [confirmBlankAction, setConfirmBlankAction] = useState<'set_one' | 'mark_ro' | null>(null);
  const [unitResolverOpen, setUnitResolverOpen] = useState(false);
  const [highlightedRow, setHighlightedRow] = useState<number | null>(null);

  const [filter, setFilter] = useState<ReviewFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [commitMode, setCommitMode] = useState<'append' | 'replace'>(
    revision.technicalLines.length === 0 ? 'replace' : 'append',
  );
  const [createDraftCustomForUnmatched, setCreateDraftCustomForUnmatched] = useState(true);
  const [fallbackCategoryId, setFallbackCategoryId] = useState<string>('');
  const [acknowledgeDuplicate, setAcknowledgeDuplicate] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const bodyRef = useRef<HTMLDivElement | null>(null);

  const resetState = () => {
    setStep('upload');
    setPreview(null);
    setRowEdits({});
    setSelectedRows(new Set());
    setExpandedDescs(new Set());
    setBulkUnitDrafts({});
    setConfirmBlankAction(null);
    setUnitResolverOpen(false);
    setHighlightedRow(null);
    setFilter('all');
    setSearchQuery('');
    setAcknowledgeDuplicate(false);
    setErrorBanner(null);
  };

  const applyPreviewPayload = (data: BoqImportPreviewResponse) => {
    setPreview(data);
    setMappingSheetName(data.selectedSheetName);
    setMappingHeaderRow(data.headerRowIndex);
    setMappingCols(data.columnMapping);
    setRowEdits({});
    setSelectedRows(new Set());
    setExpandedDescs(new Set());
    setBulkUnitDrafts({});
    setConfirmBlankAction(null);
    setFilter('all');
    setSearchQuery('');
    setAcknowledgeDuplicate(false);
    setErrorBanner(null);
    if (!fallbackCategoryId && data.availableCategories?.length) {
      const hardware = data.availableCategories.find((c) => c.code === 'HARDWARE');
      setFallbackCategoryId(hardware?.id ?? data.availableCategories[0]!.id);
    }
    setStep('review');
  };

  const uploadMutation = useMutation({
    mutationFn: (file: File) => previewBoqExcelImport(jobId, revision.id, file),
    onSuccess: (data) => applyPreviewPayload(data),
    onError: (err) => setErrorBanner(getApiErrorMessage(err)),
  });

  const remapMutation = useMutation({
    mutationFn: (override?: {
      sheetName: string;
      headerRowIndex: number;
      columnMapping: BoqImportColumnMapping;
    }) => {
      if (!preview) throw new Error('No preview loaded.');
      return remapBoqExcelImport(jobId, revision.id, preview.importId, {
        sheetName: override?.sheetName ?? mappingSheetName,
        headerRowIndex: override?.headerRowIndex ?? mappingHeaderRow,
        columnMapping: override?.columnMapping ?? mappingCols,
      });
    },
    onSuccess: (data) => {
      setPreview((prev) => ({
        ...data,
        availableUnits: data.availableUnits ?? prev?.availableUnits,
        availableCategories: data.availableCategories ?? prev?.availableCategories,
      }));
      setRowEdits({});
      setSelectedRows(new Set());
      setExpandedDescs(new Set());
      setBulkUnitDrafts({});
      setErrorBanner(null);
      setStep('review');
      toast.success(`Remapped "${data.selectedSheetName}" (${data.summary.lineItemCount} items).`);
    },
    onError: (err) => setErrorBanner(getApiErrorMessage(err)),
  });

  const commitMutation = useMutation({
    mutationFn: async () => {
      if (!preview) throw new Error('No import session loaded.');
      const overrides: BoqImportRowOverride[] = [];
      for (const [rowIdxStr, edit] of Object.entries(rowEdits)) {
        const sourceRowIndex = Number(rowIdxStr);
        overrides.push({
          sourceRowIndex,
          ...(edit.skip !== undefined ? { skip: edit.skip } : {}),
          ...('itemId' in edit ? { itemId: edit.itemId ?? null } : {}),
          ...('unitId' in edit ? { unitId: edit.unitId ?? null } : {}),
          ...(edit.rememberAlias !== undefined ? { rememberAlias: edit.rememberAlias } : {}),
          ...(edit.isRateOnly !== undefined ? { isRateOnly: edit.isRateOnly } : {}),
          ...(edit.quantity !== undefined ? { quantity: edit.quantity } : {}),
        });
      }
      return commitBoqExcelImport(jobId, revision.id, preview.importId, {
        expectedVersion: revision.rowVersion,
        mode: commitMode,
        createDraftCustomForUnmatched,
        acknowledgeDuplicate,
        fallbackCategoryId: fallbackCategoryId || undefined,
        rowOverrides: overrides,
      });
    },
    onSuccess: async (res) => {
      toast.success(
        `Imported ${res.insertedCount} BOQ line(s)` +
          (res.createdDraftCustomCount > 0 ? ` (${res.createdDraftCustomCount} Draft Custom)` : '') +
          (res.rateOnlyLinesCount > 0 ? `, ${res.rateOnlyLinesCount} Rate Only` : ''),
      );
      await onCommitted();
      resetState();
      onOpenChange(false);
    },
    onError: (err) => setErrorBanner(getApiErrorMessage(err)),
  });

  const unitsById = useMemo(
    () => new Map((preview?.availableUnits ?? []).map((u) => [u.id, u])),
    [preview?.availableUnits],
  );
  const catalogById = useMemo(
    () => new Map(catalogItems.map((item) => [item.id, item])),
    [catalogItems],
  );

  const unitOptions: SearchableSelectOption[] = useMemo(
    () =>
      (preview?.availableUnits ?? []).map((u) => ({
        value: u.id,
        label: `${u.symbol} — ${u.name}`,
        meta: u.code,
        keywords: [u.code, u.name, u.symbol],
      })),
    [preview?.availableUnits],
  );

  const categoryOptions: SearchableSelectOption[] = useMemo(
    () =>
      (preview?.availableCategories ?? []).map((c) => ({
        value: c.id,
        label: c.name,
        meta: c.code,
      })),
    [preview?.availableCategories],
  );

  const lineItems = useMemo(
    () => (preview?.rows ?? []).filter((r) => r.rowKind === 'line_item'),
    [preview?.rows],
  );

  const { summary: readiness, evaluations } = useMemo(
    () =>
      computeReadinessSummary(lineItems, rowEdits, {
        createDraftCustomForUnmatched,
        unitsById,
        catalogById,
      }),
    [lineItems, rowEdits, createDraftCustomForUnmatched, unitsById, catalogById],
  );

  const unknownUnitBuckets = useMemo(
    () => groupUnknownUnitBuckets(lineItems, evaluations),
    [lineItems, evaluations],
  );

  const displayEntries = useMemo(
    () =>
      buildDisplayReviewEntries(preview?.rows ?? [], evaluations, {
        filter,
        searchQuery,
      }),
    [preview?.rows, evaluations, filter, searchQuery],
  );

  const updateRowEdit = (rowIndex: number, patch: Partial<RowEditState>) => {
    setRowEdits((prev) => ({
      ...prev,
      [rowIndex]: { ...prev[rowIndex], ...patch },
    }));
  };

  const applyBulkEdit = (rowIndices: number[], buildPatch: (idx: number) => Partial<RowEditState>) => {
    setRowEdits((prev) => {
      const next = { ...prev };
      for (const idx of rowIndices) {
        next[idx] = { ...next[idx], ...buildPatch(idx) };
      }
      return next;
    });
  };

  const handleBulkBlankQty = (mode: 'set_one' | 'mark_ro') => {
    const targetIndices: number[] = [];
    for (const row of lineItems) {
      const evalState = evaluations.get(row.sourceRowIndex);
      if (evalState && !evalState.skipped && evalState.isBlankOrZeroQty) {
        targetIndices.push(row.sourceRowIndex);
      }
    }
    if (targetIndices.length === 0) {
      setConfirmBlankAction(null);
      return;
    }
    if (mode === 'set_one') {
      applyBulkEdit(targetIndices, () => ({ isRateOnly: false, quantity: '1' }));
      toast.success(`Set quantity = 1 on ${targetIndices.length} blank row(s).`);
    } else {
      applyBulkEdit(targetIndices, () => ({ isRateOnly: true }));
      toast.success(`Marked ${targetIndices.length} blank row(s) as Rate Only (R/O).`);
    }
    setConfirmBlankAction(null);
  };

  const jumpToNextBlocker = () => {
    if (readiness.firstBlockerRowIndex === null) return;
    setSearchQuery('');
    setFilter('blockers');
    const targetRow = readiness.firstBlockerRowIndex;
    setHighlightedRow(targetRow);
    requestAnimationFrame(() => {
      const el = bodyRef.current?.querySelector(`[data-boq-import-row="${targetRow}"]`);
      if (el instanceof HTMLElement) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    });
    window.setTimeout(() => {
      setHighlightedRow((cur) => (cur === targetRow ? null : cur));
    }, 2200);
  };

  const handleSheetSelectionChange = (name: string) => {
    setMappingSheetName(name);
    const target = preview?.sheets.find((s) => s.name === name);
    if (target) {
      setMappingHeaderRow(target.detectedHeaderRowIndex);
      setMappingCols({
        descriptionCol: target.detectedMapping.descriptionCol ?? 0,
        ...target.detectedMapping,
      });
      remapMutation.mutate({
        sheetName: name,
        headerRowIndex: target.detectedHeaderRowIndex,
        columnMapping: {
          descriptionCol: target.detectedMapping.descriptionCol ?? 0,
          ...target.detectedMapping,
        },
      });
    }
  };

  const needsDuplicateAck = Boolean(preview?.duplicateInfo.isDuplicate && !acknowledgeDuplicate);
  const canCommit =
    Boolean(preview) &&
    readiness.readyLines > 0 &&
    readiness.blockers === 0 &&
    !needsDuplicateAck &&
    !commitMutation.isPending;

  const filterPills: Array<{
    key: ReviewFilter;
    label: string;
    count: number;
    tone?: 'red' | 'amber' | 'emerald' | 'zinc' | 'neutral';
  }> = [
    { key: 'all', label: 'All', count: readiness.all, tone: 'neutral' },
    { key: 'blockers', label: 'Needs Attention', count: readiness.blockers, tone: 'red' },
    { key: 'fuzzy', label: 'Fuzzy Matches', count: readiness.fuzzy, tone: 'amber' },
    { key: 'exact', label: 'Exact Matches', count: readiness.exact, tone: 'emerald' },
    { key: 'unmatched', label: 'Unmatched', count: readiness.unmatched, tone: 'amber' },
    { key: 'rate_only', label: 'Rate Only', count: readiness.rateOnly, tone: 'neutral' },
    { key: 'skipped', label: 'Skipped', count: readiness.skipped, tone: 'zinc' },
  ];

  const visibleLineIndices = useMemo(
    () =>
      displayEntries
        .filter((e): e is Extract<typeof e, { kind: 'line' }> => e.kind === 'line')
        .map((e) => e.row.sourceRowIndex),
    [displayEntries],
  );
  const allVisibleSelected =
    visibleLineIndices.length > 0 && visibleLineIndices.every((idx) => selectedRows.has(idx));

  return (
    <Sheet
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) resetState();
        onOpenChange(nextOpen);
      }}
    >
      <SheetContent
        side="right"
        showCloseButton
        className="inset-y-[4vh] right-[2vw] h-[92vh] w-[96vw] max-w-[1600px] sm:max-w-[min(96vw,1600px)] p-0 gap-0 rounded-lg"
      >
        {/* Fixed Header + 3-Step Stepper */}
        <SheetHeader className="h-14 shrink-0 flex-row items-center justify-between gap-4 border-b border-border bg-card px-5 py-0 pr-12">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <SheetTitle className="flex items-center gap-2 text-base font-semibold">
                  <FileSpreadsheet className="h-4.5 w-4.5 text-primary shrink-0" />
                  External BOQ Excel Import
                </SheetTitle>
                <Badge variant="outline" className="font-mono text-[11px]">
                  BOQ R{revision.revisionNumber}
                </Badge>
                {preview && (
                  <Badge variant="secondary" className="text-[11px] font-normal max-w-[280px] truncate">
                    {preview.originalFilename} · Header #{preview.headerRowIndex}
                  </Badge>
                )}
                {preview && preview.sheets.length > 1 && (
                  <div className="flex items-center gap-1">
                    {preview.sheets.map((sheet) => (
                      <Button
                        key={sheet.name}
                        type="button"
                        size="sm"
                        variant={mappingSheetName === sheet.name ? 'default' : 'outline'}
                        disabled={sheet.hidden || remapMutation.isPending}
                        onClick={() => handleSheetSelectionChange(sheet.name)}
                        className="h-7 px-2 text-[11px]"
                      >
                        {sheet.name} ({sheet.rowCount})
                      </Button>
                    ))}
                  </div>
                )}
              </div>
              <SheetDescription className="text-xs mt-0.5">
                Fix blockers, resolve units in bulk, confirm matches, and commit cleanly to this draft BOQ.
              </SheetDescription>
            </div>

            {/* 3-Step Stepper */}
            <nav aria-label="Import steps" className="flex items-center gap-1.5">
              {(
                [
                  { id: 'upload', num: 1, label: 'Upload & Sheet', disabled: false },
                  { id: 'review', num: 2, label: `Review & Map${preview ? ` (${lineItems.length})` : ''}`, disabled: !preview },
                  { id: 'commit', num: 3, label: 'Commit Summary', disabled: !preview },
                ] as const
              ).map((item, idx) => {
                const active = step === item.id;
                const completed =
                  (item.id === 'upload' && Boolean(preview) && step !== 'upload') ||
                  (item.id === 'review' && step === 'commit' && readiness.blockers === 0);
                return (
                  <div key={item.id} className="flex items-center gap-1.5">
                    {idx > 0 && <span className="text-muted-foreground/50 text-xs">/</span>}
                    <Button
                      type="button"
                      size="sm"
                      variant={active ? 'default' : 'outline'}
                      disabled={item.disabled}
                      onClick={() => setStep(item.id)}
                      className={cn(
                        'h-7 gap-1.5 px-2.5 text-xs',
                        completed && !active && 'border-emerald-500/40 text-emerald-600 dark:text-emerald-400',
                      )}
                    >
                      <span
                        className={cn(
                          'inline-flex h-4 w-4 items-center justify-center rounded-full text-[10px] font-semibold',
                          active
                            ? 'bg-primary-foreground text-primary'
                            : completed
                              ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-300'
                              : 'bg-muted text-muted-foreground',
                        )}
                      >
                        {completed ? <Check className="h-2.5 w-2.5" /> : item.num}
                      </span>
                      <span>{item.label}</span>
                    </Button>
                  </div>
                );
              })}
            </nav>
          </div>
        </SheetHeader>

        {/* Scrollable Workbench Body */}
        <SheetBody
          ref={bodyRef}
          className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-5 py-4 space-y-3"
        >
          {errorBanner && (
            <Alert variant="destructive">
              <AlertTriangle className="h-4 w-4" />
              <AlertTitle className="text-xs font-semibold">Import validation failed</AlertTitle>
              <AlertDescription className="text-xs mt-0.5">{errorBanner}</AlertDescription>
            </Alert>
          )}

          {preview?.duplicateInfo.isDuplicate && step !== 'upload' && (
            <Alert className="border-amber-500/40 bg-amber-500/10 py-2.5">
              <AlertTriangle className="h-4 w-4 text-amber-500" />
              <AlertTitle className="text-xs font-semibold">
                Duplicate workbook detected (SHA-256 match)
              </AlertTitle>
              <AlertDescription className="text-xs mt-1 flex flex-wrap items-center justify-between gap-3">
                <span>
                  Previously committed{' '}
                  {preview.duplicateInfo.priorImports[0]?.sameBoqRevision
                    ? 'on this BOQ revision'
                    : preview.duplicateInfo.priorImports[0]?.sameDesignJob
                      ? 'on another revision of this design job'
                      : 'on another design job'}{' '}
                  ({preview.duplicateInfo.priorImports[0]?.originalFilename}
                  {preview.duplicateInfo.priorImports[0]?.committedAt
                    ? ` · ${new Date(preview.duplicateInfo.priorImports[0].committedAt).toLocaleString('en-IN')}`
                    : ''}
                  ).
                </span>
                <label className="flex items-center gap-2 font-medium text-foreground cursor-pointer">
                  <Checkbox
                    checked={acknowledgeDuplicate}
                    onCheckedChange={(v) => setAcknowledgeDuplicate(Boolean(v))}
                  />
                  Acknowledge duplicate import
                </label>
              </AlertDescription>
            </Alert>
          )}

          {step === 'upload' && (
            <BoqImportStepUploadAndMap
              preview={preview}
              uploading={uploadMutation.isPending}
              remapping={remapMutation.isPending}
              mappingSheetName={mappingSheetName}
              mappingHeaderRow={mappingHeaderRow}
              mappingCols={mappingCols}
              onUploadFile={(file) => uploadMutation.mutate(file)}
              onChangeSheetName={handleSheetSelectionChange}
              onChangeHeaderRow={setMappingHeaderRow}
              onChangeCols={setMappingCols}
              onApplyMapping={() => remapMutation.mutate()}
              onContinueToReview={() => setStep('review')}
            />
          )}

          {preview && step === 'review' && (
            <div className="space-y-3">
              {/* Fix Blockers First Filter Bar + Fast Search */}
              <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-border bg-card/60 px-3 py-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {filterPills.map((pill) => {
                    const active = filter === pill.key;
                    return (
                      <Button
                        key={pill.key}
                        type="button"
                        size="sm"
                        variant={active ? 'default' : 'outline'}
                        onClick={() => setFilter(pill.key)}
                        className={cn(
                          'h-7 px-2.5 text-xs gap-1.5',
                          !active &&
                            pill.tone === 'red' &&
                            pill.count > 0 &&
                            'border-destructive/50 text-destructive hover:bg-destructive/10',
                          !active &&
                            pill.tone === 'amber' &&
                            pill.count > 0 &&
                            'border-amber-500/40 text-amber-700 dark:text-amber-300',
                          !active &&
                            pill.tone === 'emerald' &&
                            pill.count > 0 &&
                            'border-emerald-500/40 text-emerald-700 dark:text-emerald-300',
                        )}
                      >
                        <span>{pill.label}</span>
                        <span
                          className={cn(
                            'rounded px-1 font-mono text-[10px]',
                            active ? 'bg-primary-foreground/20' : 'bg-muted text-muted-foreground',
                          )}
                        >
                          {pill.count}
                        </span>
                      </Button>
                    );
                  })}
                </div>

                <div className="relative w-full sm:w-72">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filter description, section, SKU…"
                    className="h-7 pl-8 pr-7 text-xs"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      aria-label="Clear search"
                      onClick={() => setSearchQuery('')}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* Bulk Actions Toolbar */}
              <div className="rounded-lg border border-border bg-muted/25 px-3 py-2 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-3 text-xs">
                    <label className="flex items-center gap-2 font-medium cursor-pointer">
                      <Checkbox
                        checked={createDraftCustomForUnmatched}
                        onCheckedChange={(v) => setCreateDraftCustomForUnmatched(Boolean(v))}
                      />
                      <span>Create Draft Custom for all Unmatched ({readiness.unmatched})</span>
                    </label>

                    {createDraftCustomForUnmatched && categoryOptions.length > 0 && (
                      <div className="flex items-center gap-1.5">
                        <span className="text-[11px] text-muted-foreground">Default Category:</span>
                        <div className="w-44">
                          <SearchableSelect
                            value={fallbackCategoryId}
                            onValueChange={setFallbackCategoryId}
                            options={categoryOptions}
                            placeholder="Fallback category…"
                            triggerClassName="h-7 text-xs"
                          />
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Blank Qty Bulk Helpers */}
                  {readiness.blankQty > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {confirmBlankAction === null ? (
                        <>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-7 text-xs"
                            onClick={() => setConfirmBlankAction('set_one')}
                          >
                            Set 0 / Blank to 1 ({readiness.blankQty})
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-7 text-xs border-amber-500/40 text-amber-700 dark:text-amber-300"
                            onClick={() => setConfirmBlankAction('mark_ro')}
                          >
                            0 / Blank → Rate Only ({readiness.blankQty})
                          </Button>
                        </>
                      ) : (
                        <div className="flex items-center gap-1.5 rounded-md border border-amber-500/50 bg-amber-500/10 px-2 py-0.5 text-xs">
                          <span className="font-medium text-foreground">
                            {confirmBlankAction === 'set_one'
                              ? `Set qty = 1 for ${readiness.blankQty} blank rows?`
                              : `Mark ${readiness.blankQty} blank rows as Rate Only?`}
                          </span>
                          <Button
                            type="button"
                            size="sm"
                            className="h-6 px-2 text-[11px]"
                            onClick={() => handleBulkBlankQty(confirmBlankAction)}
                          >
                            Confirm
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="h-6 px-2 text-[11px]"
                            onClick={() => setConfirmBlankAction(null)}
                          >
                            Cancel
                          </Button>
                        </div>
                      )}
                      {unknownUnitBuckets.length > 0 && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => setUnitResolverOpen((open) => !open)}
                          className="h-7 border-destructive/40 text-destructive text-xs"
                        >
                          Resolve {unknownUnitBuckets.length} Unit{unknownUnitBuckets.length === 1 ? '' : 's'} ▾
                        </Button>
                      )}
                    </div>
                  )}
                </div>

                {/* Multi-row Selection Bar */}
                {selectedRows.size > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-primary/30 bg-primary/10 px-2.5 py-1.5 text-xs">
                    <span className="font-medium text-foreground">
                      {selectedRows.size} row(s) selected
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-6 px-2 text-[11px]"
                        onClick={() => {
                          applyBulkEdit([...selectedRows], () => ({ skip: true }));
                          setSelectedRows(new Set());
                        }}
                      >
                        Skip Selected
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-6 px-2 text-[11px]"
                        onClick={() => {
                          applyBulkEdit([...selectedRows], () => ({ skip: false }));
                          setSelectedRows(new Set());
                        }}
                      >
                        Unskip Selected
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-6 px-2 text-[11px]"
                        onClick={() => {
                          applyBulkEdit([...selectedRows], () => ({ isRateOnly: true }));
                          setSelectedRows(new Set());
                        }}
                      >
                        Mark Rate Only
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-6 px-2 text-[11px]"
                        onClick={() => setSelectedRows(new Set())}
                      >
                        Clear Selection
                      </Button>
                    </div>
                  </div>
                )}

                {/* Bulk Unit Resolver Strip (Grouped by Raw Token) */}
                {unknownUnitBuckets.length > 0 && unitResolverOpen && (
                  <div className="max-h-48 overflow-y-auto border-t border-border/70 pt-2 px-5 py-3 bg-muted/20">
                    <div className="flex items-center gap-1.5 text-[11px] font-semibold text-destructive">
                      <AlertTriangle className="h-3.5 w-3.5" />
                      Resolve Units in Bulk ({unknownUnitBuckets.length} unresolved token
                      {unknownUnitBuckets.length > 1 ? 's' : ''})
                    </div>
                    <div className="grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3">
                      {unknownUnitBuckets.map((bucket) => {
                        const draft = bulkUnitDrafts[bucket.normalizedToken] ?? {
                          unitId: '',
                          rememberAlias: false,
                        };
                        return (
                          <div
                            key={bucket.normalizedToken}
                            className="flex flex-wrap items-center gap-1.5 rounded-md border border-destructive/30 bg-card px-2 py-1 text-xs"
                          >
                            <Badge variant="destructive" className="h-5 font-mono text-[10px]">
                              {bucket.rawToken} ({bucket.count})
                            </Badge>
                            <div className="w-36">
                              <SearchableSelect
                                value={draft.unitId}
                                onValueChange={(v) =>
                                  setBulkUnitDrafts((prev) => ({
                                    ...prev,
                                    [bucket.normalizedToken]: {
                                      ...draft,
                                      unitId: v,
                                    },
                                  }))
                                }
                                options={unitOptions}
                                placeholder="Pick unit…"
                                triggerClassName="h-6 text-[11px]"
                              />
                            </div>
                            {!bucket.isForbiddenAlias ? (
                              <label
                                className="flex items-center gap-1 text-[10px] text-muted-foreground cursor-pointer"
                                title="Save persistent company alias for this raw token"
                              >
                                <Checkbox
                                  checked={draft.rememberAlias}
                                  onCheckedChange={(v) =>
                                    setBulkUnitDrafts((prev) => ({
                                      ...prev,
                                      [bucket.normalizedToken]: {
                                        ...draft,
                                        rememberAlias: Boolean(v),
                                      },
                                    }))
                                  }
                                />
                                Remember
                              </label>
                            ) : (
                              <span
                                className="text-[10px] text-muted-foreground"
                                title="Reserved/ambiguous tokens cannot be saved as persistent aliases"
                              >
                                Ambiguous
                              </span>
                            )}
                            <Button
                              type="button"
                              size="sm"
                              disabled={!draft.unitId}
                              className="h-6 px-2 text-[11px]"
                              onClick={() => {
                                applyBulkEdit(bucket.rowIndices, () => ({
                                  unitId: draft.unitId,
                                  rememberAlias: !bucket.isForbiddenAlias && draft.rememberAlias,
                                }));
                                toast.success(
                                  `Applied unit to ${bucket.count} row(s) with "${bucket.rawToken}".`,
                                );
                                if (unknownUnitBuckets.length <= 1) setUnitResolverOpen(false);
                              }}
                            >
                              Apply to {bucket.count}
                            </Button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* High-Density 5-Column Zero-Horizontal-Scroll Review Table */}
              <div className="rounded-lg border border-border overflow-hidden">
                <table className="w-full table-fixed border-collapse text-xs">
                  <thead className="sticky top-0 z-10 border-b border-border bg-muted text-muted-foreground">
                    <tr>
                      <th className="w-[64px] px-1.5 py-2 text-left font-medium">
                        <div className="flex items-center gap-1.5">
                          <Checkbox
                            aria-label="Select all visible rows"
                            checked={allVisibleSelected}
                            onCheckedChange={(v) => {
                              if (v) {
                                setSelectedRows((prev) => {
                                  const next = new Set(prev);
                                  visibleLineIndices.forEach((idx) => next.add(idx));
                                  return next;
                                });
                              } else {
                                setSelectedRows((prev) => {
                                  const next = new Set(prev);
                                  visibleLineIndices.forEach((idx) => next.delete(idx));
                                  return next;
                                });
                              }
                            }}
                          />
                          <span>Row</span>
                        </div>
                      </th>
                      <th className="w-[34%] max-w-[440px] px-2.5 py-2 text-left font-medium">
                        Tender Description
                      </th>
                      <th className="w-[128px] px-2.5 py-2 text-right font-medium">
                        Qty &amp; R/O
                      </th>
                      <th className="w-[160px] px-2.5 py-2 text-left font-medium">Unit</th>
                      <th className="px-2.5 py-2 text-left font-medium">
                        Catalog Match / Draft Custom
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/70">
                    {displayEntries.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-10 text-center text-xs text-muted-foreground">
                          No rows match the active filter or search query.
                        </td>
                      </tr>
                    ) : (
                      displayEntries.map((entry) => {
                        if (entry.kind === 'section') {
                          const allSecSelected =
                            entry.lineRowIndices.length > 0 &&
                            entry.lineRowIndices.every((idx) => selectedRows.has(idx));
                          return (
                            <tr
                              key={`sec-${entry.sourceRowIndex}-${entry.sectionPath}`}
                              className="bg-muted/60 font-semibold"
                            >
                              <td colSpan={5} className="px-3 py-1.5">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="flex items-center gap-2 min-w-0">
                                    <Badge variant="outline" className="h-4 px-1 font-mono text-[10px]">
                                      Sec #{entry.sourceRowIndex}
                                    </Badge>
                                    <span className="truncate text-xs text-foreground">
                                      {entry.title}
                                    </span>
                                    <Badge variant="secondary" className="h-4 px-1.5 text-[10px] font-normal">
                                      {entry.visibleLineCount} item{entry.visibleLineCount === 1 ? '' : 's'}
                                    </Badge>
                                  </div>
                                  <div className="flex items-center gap-2 text-[11px] font-normal">
                                    <button
                                      type="button"
                                      className="text-muted-foreground hover:text-foreground underline-offset-2 hover:underline"
                                      onClick={() => {
                                        setSelectedRows((prev) => {
                                          const next = new Set(prev);
                                          if (allSecSelected) {
                                            entry.lineRowIndices.forEach((id) => next.delete(id));
                                          } else {
                                            entry.lineRowIndices.forEach((id) => next.add(id));
                                          }
                                          return next;
                                        });
                                      }}
                                    >
                                      {allSecSelected ? 'Unselect section' : 'Select section'}
                                    </button>
                                    <button
                                      type="button"
                                      className="text-muted-foreground hover:text-foreground underline-offset-2 hover:underline"
                                      onClick={() => {
                                        const allSkipped = entry.lineRowIndices.every(
                                          (id) => rowEdits[id]?.skip,
                                        );
                                        applyBulkEdit(entry.lineRowIndices, () => ({
                                          skip: !allSkipped,
                                        }));
                                      }}
                                    >
                                      {entry.lineRowIndices.every((id) => rowEdits[id]?.skip)
                                        ? 'Restore section'
                                        : 'Skip section'}
                                    </button>
                                  </div>
                                </div>
                              </td>
                            </tr>
                          );
                        }

                        const { row, evalState } = entry;
                        const edit = rowEdits[row.sourceRowIndex] ?? {};
                        const isSelected = selectedRows.has(row.sourceRowIndex);
                        const isExpanded = expandedDescs.has(row.sourceRowIndex);
                        const isLongDesc =
                          row.tenderDescription.length > 130 ||
                          row.tenderDescription.includes('\n');
                        const isHighlighted = highlightedRow === row.sourceRowIndex;

                        const canRememberAlias =
                          Boolean(row.rawUnit) &&
                          !isForbiddenUnitToken(row.normalizedUnitToken ?? row.rawUnit) &&
                          Boolean(edit.unitId) &&
                          row.unitResolutionStatus === 'unknown';

                        const matchedCode =
                          evalState.matchedItem?.code ?? row.matchedItemCode ?? undefined;
                        const matchedName =
                          evalState.matchedItem?.name ?? row.matchedItemName ?? undefined;
                        const matchedUnitSymbol =
                          evalState.matchedItem?.unitSymbol ?? evalState.resolvedUnit?.symbol;

                        return (
                          <tr
                            key={`line-${row.sourceRowIndex}`}
                            data-boq-import-row={row.sourceRowIndex}
                            className={cn(
                              'align-top transition-colors',
                              evalState.skipped && 'opacity-45 bg-muted/20',
                              !evalState.skipped &&
                                evalState.hasBlocker &&
                                'bg-destructive/[0.04]',
                              isHighlighted && 'ring-2 ring-inset ring-primary bg-primary/10',
                            )}
                          >
                            {/* Col 1: Row # / Skip */}
                            <td className="px-1.5 py-2">
                            <div className="flex items-center gap-1">
                                <Checkbox
                                  aria-label={`Select row ${row.sourceRowIndex}`}
                                  checked={isSelected}
                                  onCheckedChange={(v) => {
                                    setSelectedRows((prev) => {
                                      const next = new Set(prev);
                                      if (v) next.add(row.sourceRowIndex);
                                      else next.delete(row.sourceRowIndex);
                                      return next;
                                    });
                                  }}
                                />
                                <span className="font-mono text-[11px] text-muted-foreground">
                                  {row.sourceRowIndex}
                                </span>
                                <button
                                  type="button"
                                  title={evalState.skipped ? 'Restore row' : 'Skip row'}
                                  aria-label={evalState.skipped ? 'Restore row' : 'Skip row'}
                                  onClick={() =>
                                    updateRowEdit(row.sourceRowIndex, { skip: !evalState.skipped })
                                  }
                                  className={cn(
                                    'ml-auto rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground',
                                    evalState.skipped && 'text-amber-500',
                                  )}
                                >
                                  {evalState.skipped ? (
                                    <EyeOff className="h-3.5 w-3.5" />
                                  ) : (
                                    <Eye className="h-3.5 w-3.5" />
                                  )}
                                </button>
                              </div>
                            </td>

                            {/* Col 2: Tender Description (2-line clamp + expand toggle) */}
                            <td className="px-2.5 py-2 space-y-1">
                              <div className="flex flex-wrap items-center gap-1">
                                {row.tenderItemCode && (
                                  <Badge variant="outline" className="h-4 px-1 font-mono text-[10px]">
                                    {row.tenderItemCode}
                                  </Badge>
                                )}
                                {evalState.hasBlocker && (
                                  <Badge variant="destructive" className="h-4 px-1.5 text-[10px]">
                                    {evalState.blockerReasons[0]}
                                  </Badge>
                                )}
                              </div>
                              <p
                                className={cn(
                                  'text-xs leading-snug text-foreground break-words whitespace-pre-wrap',
                                  isExpanded && 'max-h-40 overflow-y-auto',
                                  !isExpanded && 'line-clamp-2',
                                )}
                              >
                                {row.tenderDescription}
                              </p>
                              {isLongDesc && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedDescs((prev) => {
                                      const next = new Set(prev);
                                      if (next.has(row.sourceRowIndex)) {
                                        next.delete(row.sourceRowIndex);
                                      } else {
                                        next.add(row.sourceRowIndex);
                                      }
                                      return next;
                                    })
                                  }
                                  className="inline-flex items-center gap-0.5 text-[11px] font-medium text-primary hover:underline"
                                >
                                  {isExpanded ? (
                                    <>
                                      <ChevronUp className="h-3 w-3" />
                                      Collapse
                                    </>
                                  ) : (
                                    <>
                                      <ChevronDown className="h-3 w-3" />
                                      Expand
                                    </>
                                  )}
                                </button>
                              )}
                              {row.notes?.includes('Missing cached formula value in Excel quantity cell') && (
                                <Badge
                                  variant="outline"
                                  title="Excel did not contain a cached result for this quantity formula. Verify or enter the quantity manually."
                                  className="h-4 border-amber-500/40 bg-amber-500/10 px-1.5 text-[10px] text-amber-700 dark:text-amber-300"
                                >
                                  <AlertTriangle className="mr-1 h-3 w-3" />
                                  Verify formula qty
                                </Badge>
                              )}
                            </td>

                            {/* Col 3: Qty & Inline R/O Pill Toggle */}
                            <td className="px-2.5 py-2">
                              <div className="flex items-center justify-end gap-1.5">
                                {evalState.effectiveIsRo ? (
                                  <div className="flex h-7 flex-1 items-center justify-end rounded-md border border-amber-500/35 bg-amber-500/10 px-2 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                                    Rate Only
                                  </div>
                                ) : (
                                  <Input
                                    type="text"
                                    inputMode="decimal"
                                    aria-label={`Quantity for row ${row.sourceRowIndex}`}
                                    value={evalState.effectiveQty}
                                    disabled={evalState.skipped}
                                    placeholder="0"
                                    onChange={(e) =>
                                      updateRowEdit(row.sourceRowIndex, {
                                        quantity: sanitizeDecimalQtyInput(e.target.value),
                                      })
                                    }
                                    className={cn(
                                      'h-7 w-[82px] text-right font-mono text-xs px-2',
                                      !evalState.skipped &&
                                        evalState.isBlankOrZeroQty &&
                                        'border-destructive focus-visible:ring-destructive',
                                    )}
                                  />
                                )}
                                <Button
                                  type="button"
                                  size="sm"
                                  variant={evalState.effectiveIsRo ? 'default' : 'outline'}
                                  disabled={evalState.skipped}
                                  onClick={() =>
                                    updateRowEdit(row.sourceRowIndex, {
                                      isRateOnly: !evalState.effectiveIsRo,
                                    })
                                  }
                                  className={cn(
                                    'h-7 px-2 text-[10px] font-semibold shrink-0',
                                    evalState.effectiveIsRo
                                      ? 'bg-amber-600 hover:bg-amber-600/90 text-white'
                                      : 'text-muted-foreground',
                                  )}
                                  title="Toggle Rate Only (R/O)"
                                >
                                  R/O
                                </Button>
                              </div>
                            </td>

                            {/* Col 4: Unit */}
                            <td className="px-2.5 py-2 space-y-1">
                              <div className="flex flex-wrap items-center gap-1">
                                {row.rawUnit ? (
                                  <span className="font-mono text-[10px] text-muted-foreground truncate">
                                    "{row.rawUnit}"
                                  </span>
                                ) : (
                                  <Badge variant="destructive" className="h-4 px-1 text-[10px]">
                                    Missing
                                  </Badge>
                                )}
                                {evalState.resolvedUnit && !evalState.unitNeedsAttention ? (
                                  <Badge
                                    variant="outline"
                                    className="h-4 px-1 text-[10px] border-emerald-500/35 text-emerald-700 dark:text-emerald-300"
                                  >
                                    → {evalState.resolvedUnit.symbol}
                                  </Badge>
                                ) : (
                                  <Badge variant="destructive" className="h-4 px-1 text-[10px]">
                                    {row.unitResolutionStatus === 'ambiguous'
                                      ? 'Ambiguous'
                                      : row.unitResolutionStatus === 'unknown'
                                        ? 'Missing'
                                        : 'Pick UOM'}
                                  </Badge>
                                )}
                              </div>

                              <SearchableSelect
                                value={evalState.effectiveUnitId ?? ''}
                                onValueChange={(v) =>
                                  updateRowEdit(row.sourceRowIndex, { unitId: v || null })
                                }
                                options={unitOptions}
                                placeholder="Unit…"
                                searchPlaceholder="Search UOM…"
                                disabled={evalState.skipped}
                                triggerClassName={cn(
                                  'h-7 text-xs w-full',
                                  !evalState.skipped &&
                                    evalState.unitNeedsAttention &&
                                    'border-destructive ring-1 ring-destructive/40',
                                )}
                              />

                              {canRememberAlias && (
                                <label className="flex items-center gap-1 text-[10px] text-muted-foreground cursor-pointer">
                                  <Checkbox
                                    checked={Boolean(edit.rememberAlias)}
                                    disabled={evalState.skipped}
                                    onCheckedChange={(v) =>
                                      updateRowEdit(row.sourceRowIndex, {
                                        rememberAlias: Boolean(v),
                                      })
                                    }
                                  />
                                  <span className="truncate">
                                    Save alias &ldquo;{row.normalizedUnitToken}&rdquo;
                                  </span>
                                </label>
                              )}
                            </td>

                            {/* Col 5: Catalog Match + 1-Click Candidate Chips */}
                            <td className="px-2.5 py-2 space-y-1.5">
                              <div className="flex flex-wrap items-center justify-between gap-1">
                                <div className="flex flex-wrap items-center gap-1">
                                  {evalState.matchStatus === 'exact_code' && (
                                    <Badge className="h-4 px-1.5 bg-emerald-600/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/35 text-[10px]">
                                      Exact
                                    </Badge>
                                  )}
                                  {evalState.matchStatus === 'fuzzy' && (
                                    <Badge className="h-4 px-1.5 bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/35 text-[10px]">
                                      Fuzzy {row.fuzzyScore ? `${Math.round(row.fuzzyScore * 100)}%` : ''}
                                    </Badge>
                                  )}
                                  {evalState.matchStatus === 'manual' && (
                                    <Badge className="h-4 px-1.5 bg-primary/15 text-primary border-primary/30 text-[10px]">
                                      Mapped
                                    </Badge>
                                  )}
                                  {evalState.matchStatus === 'unmatched' && (
                                    <Badge
                                      variant={createDraftCustomForUnmatched ? 'outline' : 'destructive'}
                                      className={cn(
                                        'h-4 px-1.5 text-[10px]',
                                        createDraftCustomForUnmatched &&
                                          'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300',
                                      )}
                                    >
                                      {createDraftCustomForUnmatched
                                        ? 'Draft Custom'
                                        : 'Unmatched (Blocker)'}
                                    </Badge>
                                  )}
                                </div>

                                {evalState.effectiveItemId && (
                                  <button
                                    type="button"
                                    disabled={evalState.skipped}
                                    onClick={() =>
                                      updateRowEdit(row.sourceRowIndex, { itemId: null })
                                    }
                                    className="text-[10px] text-muted-foreground hover:text-foreground underline-offset-2 hover:underline"
                                  >
                                    Use Draft Custom
                                  </button>
                                )}
                              </div>

                              <CatalogItemCombobox
                                valueItemId={evalState.effectiveItemId ?? undefined}
                                valueItemCode={matchedCode}
                                valueItemName={matchedName}
                                valueUnitSymbol={matchedUnitSymbol}
                                catalogItems={catalogItems}
                                disabled={evalState.skipped}
                                popoverAlign="end"
                                placeholder={
                                  createDraftCustomForUnmatched
                                    ? 'Draft Custom (click to pick Master SKU)…'
                                    : 'Pick Master Item…'
                                }
                                triggerClassName={cn(
                                  'min-h-7 py-1 text-xs',
                                  !evalState.skipped &&
                                    !evalState.effectiveItemId &&
                                    !createDraftCustomForUnmatched &&
                                    'border-destructive',
                                )}
                                onSelectItem={(item) =>
                                  updateRowEdit(row.sourceRowIndex, {
                                    itemId: item.id,
                                    ...(!evalState.effectiveUnitId ? { unitId: item.unitId } : {}),
                                  })
                                }
                              />

                              {/* Top 1-click candidate chips for fuzzy or unmatched rows */}
                              {!evalState.skipped && row.candidates.length > 0 && (
                                <div className="flex flex-wrap items-center gap-1">
                                  <Sparkles className="h-3 w-3 text-amber-500 shrink-0" />
                                  {row.candidates.filter((cand) => cand.score >= 0.35).slice(0, 3).map((cand) => {
                                    const activeCand = evalState.effectiveItemId === cand.itemId;
                                    return (
                                      <button
                                        key={cand.itemId}
                                        type="button"
                                        onClick={() =>
                                          updateRowEdit(row.sourceRowIndex, {
                                            itemId: cand.itemId,
                                            ...(!evalState.effectiveUnitId
                                              ? { unitId: cand.unitId }
                                              : {}),
                                          })
                                        }
                                        title={`${cand.itemCode} · ${cand.itemName} (${Math.round(cand.score * 100)}%)`}
                                        className={cn(
                                          'inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] transition-colors max-w-[200px] truncate',
                                          activeCand
                                            ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-medium'
                                            : 'border-border bg-muted/40 text-muted-foreground hover:border-primary/50 hover:text-foreground',
                                        )}
                                      >
                                        <span className="truncate">{cand.itemName}</span>
                                        <span className="sr-only font-mono">{cand.itemCode}</span>
                                        <span className="font-mono shrink-0 opacity-75">
                                          {Math.round(cand.score * 100)}%
                                        </span>
                                      </button>
                                    );
                                  })}
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {preview && step === 'commit' && (
            <div className="mx-auto max-w-3xl space-y-4">
              <div className="rounded-xl border border-border bg-card p-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold">Ready-to-Commit Summary</h3>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      Workbook <span className="font-medium text-foreground">{preview.originalFilename}</span> ·{' '}
                      {preview.selectedSheetName} (header #{preview.headerRowIndex}, cols Desc=
                      {colIndexToLetters(preview.columnMapping.descriptionCol)})
                    </p>
                  </div>
                  <Button type="button" size="sm" variant="outline" onClick={() => setStep('review')}>
                    Back to Review Grid
                  </Button>
                </div>

                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="rounded-lg border border-border bg-muted/20 p-3">
                    <p className="text-[11px] text-muted-foreground">Lines to Import</p>
                    <p className="mt-1 text-xl font-semibold font-mono">{readiness.readyLines}</p>
                    <p className="text-[11px] text-muted-foreground">{readiness.skipped} skipped</p>
                  </div>
                  <div className="rounded-lg border border-border bg-muted/20 p-3">
                    <p className="text-[11px] text-muted-foreground">Catalog Breakdown</p>
                    <p className="mt-1 text-sm font-medium">
                      {readiness.exact} exact · {readiness.fuzzy} fuzzy · {readiness.draftCustomLines} Draft Custom
                    </p>
                    <p className="text-[11px] text-muted-foreground">{readiness.rateOnly} Rate Only</p>
                  </div>
                  <div
                    className={cn(
                      'rounded-lg border p-3',
                      readiness.blockers > 0
                        ? 'border-destructive/50 bg-destructive/10'
                        : 'border-emerald-500/40 bg-emerald-500/10',
                    )}
                  >
                    <p className="text-[11px] text-muted-foreground">Validation Status</p>
                    <p className="mt-1 text-sm font-semibold">
                      {readiness.blockers > 0
                        ? `${readiness.blockers} blocker(s) remaining`
                        : 'All rows valid'}
                    </p>
                    {readiness.blockers > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setStep('review');
                          requestAnimationFrame(jumpToNextBlocker);
                        }}
                        className="mt-1 text-xs font-medium text-destructive underline"
                      >
                        Jump to first blocker
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </SheetBody>

        {/* Sticky Bottom Action Bar */}
        <SheetFooter className="mt-0 shrink-0 border-t border-border bg-card px-5 py-3 flex flex-wrap items-center justify-between gap-3 sm:justify-between">
          {preview ? (
            <>
              <div className="flex flex-wrap items-center gap-2.5 text-xs">
                {needsDuplicateAck ? (
                  <span className="inline-flex items-center gap-1.5 font-medium text-amber-600 dark:text-amber-300">
                    <AlertTriangle className="h-4 w-4" />
                    Acknowledge duplicate workbook above before committing
                  </span>
                ) : readiness.blockers > 0 ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 font-medium text-destructive">
                      <AlertTriangle className="h-4 w-4 shrink-0" />
                      {readiness.blockers} blocker{readiness.blockers === 1 ? '' : 's'} remaining before commit
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        if (step !== 'review') setStep('review');
                        requestAnimationFrame(jumpToNextBlocker);
                      }}
                      className="h-7 gap-1 border-destructive/40 text-destructive hover:bg-destructive/10 text-xs"
                    >
                      <ArrowDownCircle className="h-3.5 w-3.5" />
                      Jump to Next Blocker
                    </Button>
                  </div>
                ) : (
                  <span className="inline-flex items-center gap-1.5 font-medium text-emerald-600 dark:text-emerald-400">
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                    {readiness.readyLines} items · {readiness.blockers} blockers · {readiness.exact + readiness.fuzzy} matched · {readiness.draftCustomLines} Draft Custom
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {/* Append / Replace Segmented Toggle */}
                <div className="inline-flex rounded-md border border-border bg-muted/40 p-0.5">
                  <button
                    type="button"
                    onClick={() => setCommitMode('append')}
                    className={cn(
                      'rounded px-2.5 py-1 text-xs font-medium transition-colors',
                      commitMode === 'append'
                        ? 'bg-background text-foreground shadow-xs'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    Append
                  </button>
                  <button
                    type="button"
                    onClick={() => setCommitMode('replace')}
                    className={cn(
                      'rounded px-2.5 py-1 text-xs font-medium transition-colors',
                      commitMode === 'replace'
                        ? 'bg-background text-foreground shadow-xs'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    Replace Draft
                  </button>
                </div>

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    if (step === 'commit') setStep('review');
                    else if (step === 'review') setStep('upload');
                  }}
                  className="h-8 gap-1 text-xs"
                >
                  Back
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => onOpenChange(false)}
                  className="h-8 text-xs"
                >
                  Cancel
                </Button>

                <Button
                  type="button"
                  size="sm"
                  disabled={step === 'review' ? readiness.readyLines === 0 : !canCommit}
                  onClick={() => {
                    if (step === 'review') setStep('commit');
                    else commitMutation.mutate();
                  }}
                  className="h-8 text-xs"
                >
                  {commitMutation.isPending ? (
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <CheckCircle2 className="mr-1.5 h-3.5 w-3.5" />
                  )}
                  {step === 'review' ? 'Continue to Commit Summary →' : 'Commit to Draft BOQ'}
                </Button>
              </div>
            </>
          ) : (
            <div className="flex w-full justify-end">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onOpenChange(false)}
              >
                Close
              </Button>
            </div>
          )}
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
