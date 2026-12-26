import { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FileSpreadsheet,
  Loader2,
  RefreshCw,
  SlidersHorizontal,
} from 'lucide-react';
import type { BoqImportColumnMapping, BoqImportPreviewResponse } from '@/api/boqImport';
import { FileDropzone } from '@/components/FileDropzone';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { cn } from '@/lib/utils';
import { colIndexToLetters } from './boqImportReview.utils';

const EXCEL_ALLOWED_EXTENSIONS = new Set(['.xlsx']);

export function BoqImportStepUploadAndMap({
  preview,
  uploading,
  remapping,
  mappingSheetName,
  mappingHeaderRow,
  mappingCols,
  onUploadFile,
  onChangeSheetName,
  onChangeHeaderRow,
  onChangeCols,
  onApplyMapping,
  onContinueToReview,
}: {
  preview: BoqImportPreviewResponse | null;
  uploading: boolean;
  remapping: boolean;
  mappingSheetName: string;
  mappingHeaderRow: number;
  mappingCols: BoqImportColumnMapping;
  onUploadFile: (file: File) => void;
  onChangeSheetName: (sheetName: string) => void;
  onChangeHeaderRow: (row: number) => void;
  onChangeCols: (updater: (prev: BoqImportColumnMapping) => BoqImportColumnMapping) => void;
  onApplyMapping: () => void;
  onContinueToReview: () => void;
}) {
  const autoDetectionLooksHealthy = Boolean(
    preview &&
      mappingCols.descriptionCol >= 0 &&
      (mappingCols.unitCol !== null || mappingCols.quantityCol !== null),
  );

  const [overrideOpen, setOverrideOpen] = useState(!autoDetectionLooksHealthy && Boolean(preview));

  const activeSheet = useMemo(
    () => preview?.sheets.find((s) => s.name === mappingSheetName) ?? preview?.sheets[0],
    [preview, mappingSheetName],
  );

  const colCount = Math.max(activeSheet?.columnCount ?? 1, 6);
  const colChoices = useMemo(
    () =>
      Array.from({ length: Math.min(colCount, 40) }, (_, idx) => {
        const headerRow = activeSheet?.previewRows.find((r) => r.rowIndex === mappingHeaderRow);
        const label = headerRow?.cells[idx]?.trim();
        return {
          idx,
          label: `Col ${colIndexToLetters(idx)}${label ? `: ${label.slice(0, 28)}` : ''}`,
        };
      }),
    [activeSheet, colCount, mappingHeaderRow],
  );

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <div className="rounded-xl border border-border bg-card p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-foreground">
              {preview ? 'Replace Workbook (.xlsx)' : 'Upload Tender BOQ Workbook (.xlsx)'}
            </h3>
            <p className="text-xs text-muted-foreground mt-0.5">
              Drag &amp; drop a client or consultant Excel sheet (.xlsx, up to 10 MiB, 5,000 rows).
              Macro workbooks (.xlsm), VBA, and external links are rejected; formula results use cached values.
            </p>
          </div>
          {preview && (
            <Badge variant="outline" className="font-mono text-xs gap-1.5">
              <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-500" />
              {preview.originalFilename}
            </Badge>
          )}
        </div>

        <FileDropzone
          label="Drop tender .xlsx workbook here, or click to browse"
          hint="Only standard .xlsx files up to 10 MiB · Parsed safely inside an isolated worker"
          accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          allowedExtensions={EXCEL_ALLOWED_EXTENSIONS}
          maxFileBytes={10 * 1024 * 1024}
          multiple={false}
          uploading={uploading}
          compact={Boolean(preview)}
          showPreviews={false}
          onFilesSelected={(selected) => {
            const first = selected[0];
            if (first) onUploadFile(first);
          }}
        />
      </div>

      {preview && (
        <div className="rounded-xl border border-border bg-card p-5 space-y-4">
          {preview.sheets.length > 1 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 text-xs font-semibold text-muted-foreground">Worksheet</span>
              {preview.sheets.map((sheet) => (
                <Button
                  key={sheet.name}
                  type="button"
                  size="sm"
                  variant={mappingSheetName === sheet.name ? 'default' : 'outline'}
                  disabled={sheet.hidden}
                  onClick={() => onChangeSheetName(sheet.name)}
                  className="h-7 px-2.5 text-xs"
                >
                  {sheet.name} <span className="font-mono opacity-70">({sheet.rowCount})</span>
                </Button>
              ))}
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-emerald-500 shrink-0" />
                <span className="text-sm font-semibold text-foreground">
                  Worksheet &amp; Header Auto-Detection
                </span>
                <Badge className="bg-emerald-600/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30 text-[11px]">
                  {preview.summary.lineItemCount} items · {preview.summary.sectionCount} sections
                </Badge>
              </div>
              <p className="text-xs text-muted-foreground">
                Sheet <span className="font-medium text-foreground">{mappingSheetName}</span> · Header row{' '}
                <span className="font-mono text-foreground">#{mappingHeaderRow}</span> · Desc{' '}
                <span className="font-mono text-foreground">Col {colIndexToLetters(mappingCols.descriptionCol)}</span>
                {mappingCols.unitCol !== null && mappingCols.unitCol !== undefined && (
                  <>
                    {' '}
                    · Unit <span className="font-mono text-foreground">Col {colIndexToLetters(mappingCols.unitCol)}</span>
                  </>
                )}
                {mappingCols.quantityCol !== null && mappingCols.quantityCol !== undefined && (
                  <>
                    {' '}
                    · Qty <span className="font-mono text-foreground">Col {colIndexToLetters(mappingCols.quantityCol)}</span>
                  </>
                )}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {preview.sheets.length > 1 && (
                <Select
                  value={mappingSheetName}
                  onValueChange={(name) => {
                    onChangeSheetName(name);
                    setOverrideOpen(true);
                  }}
                >
                  <SelectTrigger className="h-8 w-52 text-xs">
                    <SelectValue placeholder="Choose sheet" />
                  </SelectTrigger>
                  <SelectContent>
                    {preview.sheets.map((s) => (
                      <SelectItem key={s.name} value={s.name}>
                        {s.name} ({s.rowCount} rows){s.hidden ? ' [Hidden]' : ''}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}

              <Button type="button" size="sm" onClick={onContinueToReview}>
                Go to Review Workbench
              </Button>
            </div>
          </div>

          <Collapsible open={overrideOpen} onOpenChange={setOverrideOpen}>
            <CollapsibleTrigger asChild>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 gap-1.5 text-xs"
              >
                {overrideOpen ? (
                  <ChevronDown className="h-3.5 w-3.5" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5" />
                )}
                <SlidersHorizontal className="h-3.5 w-3.5" />
                Column Mapping Override
              </Button>
            </CollapsibleTrigger>

            <CollapsibleContent className="pt-4 space-y-4">
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div className="space-y-1">
                  <Label className="text-xs">Worksheet</Label>
                  <Select value={mappingSheetName} onValueChange={onChangeSheetName}>
                    <SelectTrigger className="h-8 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {preview.sheets.map((s) => (
                        <SelectItem key={s.name} value={s.name}>
                          {s.name} ({s.rowCount} rows){s.hidden ? ' [Hidden]' : ''}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1">
                  <Label className="text-xs">Header Row #</Label>
                  <Input
                    type="text"
                    inputMode="numeric"
                    className="h-8 text-xs font-mono"
                    value={String(mappingHeaderRow)}
                    onChange={(e) => {
                      const digits = e.target.value.replace(/[^0-9]/g, '');
                      onChangeHeaderRow(Math.max(1, Math.min(500, Number(digits) || 1)));
                    }}
                  />
                </div>

                <div className="space-y-1">
                  <Label className="text-xs">Description Column *</Label>
                  <Select
                    value={String(mappingCols.descriptionCol)}
                    onValueChange={(v) =>
                      onChangeCols((p) => ({ ...p, descriptionCol: Number(v) }))
                    }
                  >
                    <SelectTrigger className="h-8 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {colChoices.map((c) => (
                        <SelectItem key={c.idx} value={String(c.idx)}>
                          {c.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1">
                  <Label className="text-xs">Tender Item Code Column</Label>
                  <Select
                    value={
                      mappingCols.codeCol !== null && mappingCols.codeCol !== undefined
                        ? String(mappingCols.codeCol)
                        : '__none__'
                    }
                    onValueChange={(v) =>
                      onChangeCols((p) => ({
                        ...p,
                        codeCol: v === '__none__' ? null : Number(v),
                      }))
                    }
                  >
                    <SelectTrigger className="h-8 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__none__">(None)</SelectItem>
                      {colChoices.map((c) => (
                        <SelectItem key={c.idx} value={String(c.idx)}>
                          {c.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1">
                  <Label className="text-xs">Unit Column</Label>
                  <Select
                    value={
                      mappingCols.unitCol !== null && mappingCols.unitCol !== undefined
                        ? String(mappingCols.unitCol)
                        : '__none__'
                    }
                    onValueChange={(v) =>
                      onChangeCols((p) => ({
                        ...p,
                        unitCol: v === '__none__' ? null : Number(v),
                      }))
                    }
                  >
                    <SelectTrigger className="h-8 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__none__">(None)</SelectItem>
                      {colChoices.map((c) => (
                        <SelectItem key={c.idx} value={String(c.idx)}>
                          {c.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1">
                  <Label className="text-xs">Quantity Column</Label>
                  <Select
                    value={
                      mappingCols.quantityCol !== null && mappingCols.quantityCol !== undefined
                        ? String(mappingCols.quantityCol)
                        : '__none__'
                    }
                    onValueChange={(v) =>
                      onChangeCols((p) => ({
                        ...p,
                        quantityCol: v === '__none__' ? null : Number(v),
                      }))
                    }
                  >
                    <SelectTrigger className="h-8 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__none__">(None)</SelectItem>
                      {colChoices.map((c) => (
                        <SelectItem key={c.idx} value={String(c.idx)}>
                          {c.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1">
                  <Label className="text-xs">Section Column</Label>
                  <Select
                    value={
                      mappingCols.sectionCol !== null && mappingCols.sectionCol !== undefined
                        ? String(mappingCols.sectionCol)
                        : '__none__'
                    }
                    onValueChange={(v) =>
                      onChangeCols((p) => ({
                        ...p,
                        sectionCol: v === '__none__' ? null : Number(v),
                      }))
                    }
                  >
                    <SelectTrigger className="h-8 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__none__">(Auto-detect headings)</SelectItem>
                      {colChoices.map((c) => (
                        <SelectItem key={c.idx} value={String(c.idx)}>
                          {c.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1">
                  <Label className="text-xs">Notes / Remarks Column</Label>
                  <Select
                    value={
                      mappingCols.notesCol !== null && mappingCols.notesCol !== undefined
                        ? String(mappingCols.notesCol)
                        : '__none__'
                    }
                    onValueChange={(v) =>
                      onChangeCols((p) => ({
                        ...p,
                        notesCol: v === '__none__' ? null : Number(v),
                      }))
                    }
                  >
                    <SelectTrigger className="h-8 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__none__">(None)</SelectItem>
                      {colChoices.map((c) => (
                        <SelectItem key={c.idx} value={String(c.idx)}>
                          {c.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="flex justify-end">
                <Button
                  type="button"
                  size="sm"
                  disabled={remapping}
                  onClick={onApplyMapping}
                >
                  {remapping ? (
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                  )}
                  Apply Mapping &amp; Re-Match
                </Button>
              </div>

              {activeSheet && activeSheet.previewRows.length > 0 && (
                <div className="rounded-lg border overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-14 text-xs">Row</TableHead>
                        {Array.from({
                          length: Math.min(activeSheet.previewRows[0]?.cells.length ?? 6, 12),
                        }).map((_, i) => (
                          <TableHead key={i} className="text-xs font-mono">
                            {colIndexToLetters(i)}
                          </TableHead>
                        ))}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {activeSheet.previewRows.slice(0, 15).map((pr) => (
                        <TableRow
                          key={pr.rowIndex}
                          className={cn(
                            pr.rowIndex === mappingHeaderRow && 'bg-primary/10 font-semibold',
                          )}
                        >
                          <TableCell className="font-mono text-xs">{pr.rowIndex}</TableCell>
                          {pr.cells.slice(0, 12).map((val, idx) => (
                            <TableCell key={idx} className="max-w-[180px] truncate text-xs">
                              {val || '—'}
                            </TableCell>
                          ))}
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CollapsibleContent>
          </Collapsible>
        </div>
      )}
    </div>
  );
}
