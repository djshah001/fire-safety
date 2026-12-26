import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { Controller, useFieldArray, useForm, useWatch, type Control, type FieldArrayWithId, type FieldErrors } from "react-hook-form";
import { z } from "zod";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronDown,
  ChevronRight,
  Copy,
  CopyPlus,
  CornerDownRight,
  FolderPlus,
  GripVertical,
  Layers,
  Lock,
  MessageSquare,
  PackagePlus,
  Pencil,
  Plus,
  Save,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import type {
  BoqCatalogItem,
  BoqLineVisibility,
  BoqSyncLineInput,
  ConfigurableFamilyInfo,
} from "@/api/engineering";
import { CatalogItemCombobox } from "@/components/shared/CatalogItemCombobox";
import { InlineVariantConfigurator } from "@/components/shared/InlineVariantConfigurator";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

export const inlineBoqLineSchema = z
  .object({
    id: z.string().uuid().optional().nullable(),
    clientId: z.string().min(1),
    parentLineId: z.string().uuid().optional().nullable(),
    parentClientId: z.string().optional().nullable(),
    lineVisibility: z.enum(["customer", "internal_bundled"]),
    itemId: z.string().uuid("Select a catalog item."),
    itemCode: z.string(),
    itemName: z.string(),
    specification: z.string().nullable().optional(),
    categoryName: z.string().nullable().optional(),
    unitId: z.string().optional(),
    unitSymbol: z.string(),
    allowFractional: z.boolean(),
    itemType: z.enum(["standard", "consumable"]).optional(),
    familyId: z.string().nullable().optional(),
    familyCode: z.string().nullable().optional(),
    familyName: z.string().nullable().optional(),
    familyScopeDescription: z.string().nullable().optional(),
    familyGroupVariantsInDocuments: z.boolean().optional(),
    familyGroupVariantsInPdf: z.boolean().optional(),
    variantLabel: z.string().nullable().optional(),
    specificationValues: z.record(z.string(), z.string()).nullable().optional(),
    familySpecsMeta: z.array(z.object({
      key: z.string(),
      label: z.string(),
      unitLabel: z.string().nullable(),
      sortOrder: z.number(),
    })).optional(),
    hasCustomSpecificationOverride: z.boolean().optional(),
    categoryDisplayOrder: z.number().nullable().optional(),
    catalogScope: z.enum(["master", "draft_custom"]).optional(),
    isRateOnly: z.boolean().optional(),
    tenderSectionPath: z.string().nullable().optional(),
    tenderItemCode: z.string().nullable().optional(),
    tenderDescription: z.string().nullable().optional(),
    matchedVia: z.string().nullable().optional(),
    section: z.string().trim().min(1, "Section name is required.").max(120),
    quantity: z
      .string()
      .trim()
      .regex(/^\d{1,14}(?:\.\d{1,4})?$/, "Enter a valid quantity."),
    notes: z.string().max(1000).optional().nullable(),
  })
  .superRefine((line, ctx) => {
    if (!line.isRateOnly && Number(line.quantity) <= 0) {
      ctx.addIssue({
        code: "custom",
        path: ["quantity"],
        message: "Quantity must be greater than zero.",
      });
    }
    if (!line.isRateOnly && !line.allowFractional && !Number.isInteger(Number(line.quantity))) {
      ctx.addIssue({
        code: "custom",
        path: ["quantity"],
        message: `${line.unitSymbol} quantities must be whole numbers.`,
      });
    }
  });

export type InlineBoqLineValue = z.infer<typeof inlineBoqLineSchema>;

const inlineBoqFormSchema = z.object({
  lines: z.array(inlineBoqLineSchema),
});

type InlineBoqFormValues = z.infer<typeof inlineBoqFormSchema>;

export function makeClientId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `row-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export function normalizeInlineBoqDisplayQty(value: string): string {
  const trimmed = value.trim();
  if (!trimmed || !/^\d+(\.\d+)?$/.test(trimmed)) return trimmed;
  if (!trimmed.includes(".")) return trimmed;
  const cleaned = trimmed.replace(/0+$/, "").replace(/\.$/, "");
  return cleaned || "0";
}

export function toSyncLinesPayload(lines: InlineBoqLineValue[]): BoqSyncLineInput[] {
  return lines.map((line, index) => ({
    ...(line.id ? { id: line.id } : {}),
    clientId: line.clientId,
    parentClientId: line.parentClientId ?? line.parentLineId ?? null,
    sectionName: line.section.trim() || "General",
    itemId: line.itemId,
    unitId: line.unitId || "",
    quantity: line.quantity.trim(),
    lineVisibility: line.lineVisibility,
    notes: line.notes?.trim() ? line.notes.trim() : null,
    sortOrder: index + 1,
  }));
}

export function multiplyAccessoryQty(defaultQtyPerUnit: string, parentQty: string, allowFractional: boolean): string {
  const p = Number(parentQty);
  const perUnit = Number(defaultQtyPerUnit);
  if (!Number.isFinite(p) || p <= 0 || !Number.isFinite(perUnit) || perUnit <= 0) {
    return allowFractional ? normalizeInlineBoqDisplayQty(defaultQtyPerUnit) : "1";
  }
  const raw = p * perUnit;
  if (!allowFractional) {
    return String(Math.max(1, Math.ceil(raw - 1e-9)));
  }
  return normalizeInlineBoqDisplayQty(raw.toFixed(4));
}

function resolveLineParentKey(line: InlineBoqLineValue): string | null {
  return line.parentClientId ?? line.parentLineId ?? null;
}

export function computeDisplayNumbers(lines: InlineBoqLineValue[]): string[] {
  let parentNum = 0;
  const parentNumByKey = new Map<string, number>();
  const childCountByParent = new Map<string, number>();
  for (const line of lines) {
    if (line.lineVisibility !== "internal_bundled") {
      parentNum += 1;
      parentNumByKey.set(line.clientId, parentNum);
      if (line.id) parentNumByKey.set(line.id, parentNum);
    }
  }
  return lines.map((line) => {
    const parentKey = resolveLineParentKey(line);
    if (line.lineVisibility === "internal_bundled" && parentKey) {
      const c = (childCountByParent.get(parentKey) ?? 0) + 1;
      childCountByParent.set(parentKey, c);
      const pLabel = parentNumByKey.get(parentKey) ?? "?";
      return `${pLabel}.${c}`;
    }
    return `${parentNumByKey.get(line.clientId) ?? 1}`;
  });
}

export function normalizeSectionKey(sectionName: string | null | undefined): string {
  return (sectionName ?? "").trim().toLowerCase();
}

export function toSectionLetter(index: number): string {
  let n = index;
  let out = "";
  while (n >= 0) {
    out = String.fromCharCode(65 + (n % 26)) + out;
    n = Math.floor(n / 26) - 1;
  }
  return out;
}

export function computeSectionOrderedList(
  lines: readonly Pick<InlineBoqLineValue, "section" | "categoryDisplayOrder">[],
  explicitOrder?: string[] | null,
  availableCategories?: ReadonlyArray<{ name: string; displayOrder?: number }>,
): string[] {
  const catOrderByKey = new Map<string, number>();
  if (availableCategories) {
    for (const c of availableCategories) {
      if (c.displayOrder !== undefined) {
        catOrderByKey.set(normalizeSectionKey(c.name), c.displayOrder);
      }
    }
  }
  for (const line of lines) {
    const key = normalizeSectionKey(line.section);
    if (key && line.categoryDisplayOrder !== undefined && line.categoryDisplayOrder !== null) {
      const prev = catOrderByKey.get(key);
      if (prev === undefined || line.categoryDisplayOrder < prev) {
        catOrderByKey.set(key, line.categoryDisplayOrder);
      }
    }
  }

  const out: string[] = [];
  const seen = new Set<string>();

  if (Array.isArray(explicitOrder)) {
    for (const raw of explicitOrder) {
      const trimmed = raw.trim();
      const key = normalizeSectionKey(trimmed);
      if (!trimmed || seen.has(key)) continue;
      seen.add(key);
      out.push(trimmed);
    }
  }

  const missing: Array<{ name: string; order: number; firstIdx: number }> = [];
  lines.forEach((line, idx) => {
    const trimmed = line.section?.trim() || "General";
    const key = normalizeSectionKey(trimmed);
    if (seen.has(key)) return;
    seen.add(key);
    missing.push({
      name: trimmed,
      order: catOrderByKey.get(key) ?? Number.MAX_SAFE_INTEGER,
      firstIdx: idx,
    });
  });

  missing.sort((a, b) => a.order - b.order || a.firstIdx - b.firstIdx);
  for (const entry of missing) {
    out.push(entry.name);
  }
  return out;
}

export function computeVariantGroupLabels(
  sectionLines: readonly InlineBoqLineValue[],
): Map<string, { subLabel: string; groupSize: number }> {
  const labels = new Map<string, { subLabel: string; groupSize: number }>();
  const byFamily = new Map<string, InlineBoqLineValue[]>();
  for (const line of sectionLines) {
    const canGroup = line.familyGroupVariantsInDocuments ?? line.familyGroupVariantsInPdf ?? false;
    if (line.lineVisibility === "customer" && line.familyId && canGroup) {
      const list = byFamily.get(line.familyId) ?? [];
      list.push(line);
      byFamily.set(line.familyId, list);
    }
  }
  for (const list of byFamily.values()) {
    if (list.length < 2) continue;
    list.forEach((line, idx) => {
      labels.set(line.clientId, {
        subLabel: String.fromCharCode(97 + (idx % 26)),
        groupSize: list.length,
      });
    });
  }
  return labels;
}

function computeGroupEndIndex(lines: InlineBoqLineValue[], parentIndex: number): number {
  const parent = lines[parentIndex];
  if (!parent) return parentIndex;
  const keys = new Set([parent.clientId, parent.id].filter(Boolean) as string[]);
  let end = parentIndex;
  for (let i = parentIndex + 1; i < lines.length; i++) {
    const pKey = resolveLineParentKey(lines[i]!);
    if (lines[i]!.lineVisibility === "internal_bundled" && pKey && keys.has(pKey)) {
      end = i;
    } else {
      break;
    }
  }
  return end;
}

type KitPromptState = {
  parentClientId: string;
  parentItemCode: string;
  parentItemName: string;
  parentSection: string;
  parentQty: string;
  accessories: NonNullable<BoqCatalogItem["defaultAccessories"]>;
};

export interface InlineBoqGridProps {
  lines: InlineBoqLineValue[];
  resetKey: string;
  catalogItems: BoqCatalogItem[];
  configurableFamilies?: readonly ConfigurableFamilyInfo[];
  boqStatus?: string;
  canReactivateInactive?: boolean;
  sections: string[];
  sectionOrder?: string[] | null;
  availableCategories?: ReadonlyArray<{ id: string; code: string; name: string; displayOrder?: number }>;
  defaultSection?: string;
  readOnly?: boolean;
  isSaving?: boolean;
  saveLabel?: string;
  showSaveButton?: boolean;
  emptyHint?: string;
  onSave?: (lines: InlineBoqLineValue[], sectionOrder: string[]) => Promise<void> | void;
  onLinesChange?: (lines: InlineBoqLineValue[], isDirty: boolean, sectionOrder: string[]) => void;
  onDirtyChange?: (isDirty: boolean) => void;
  onAddSection?: (sectionName: string) => void;
  onResolveDraftLine?: (line: InlineBoqLineValue) => void;
  saveTriggerNonce?: number;
  externalInsertRequest?: {
    nonce: number;
    items: BoqCatalogItem[];
    section?: string;
  } | null;
}

type ItemComboboxProps = {
  valueItemId: string;
  valueItemCode: string;
  valueItemName: string;
  valueUnitSymbol: string;
  catalogItems: BoqCatalogItem[];
  configurableFamilies?: readonly ConfigurableFamilyInfo[];
  disabled?: boolean;
  autoFocusTrigger?: boolean;
  onSelectItem: (item: BoqCatalogItem) => void;
  onSelectConfigurableFamily?: (family: ConfigurableFamilyInfo) => void;
};

const ItemComboboxCell = memo(function ItemComboboxCell({
  valueItemId,
  valueItemCode,
  valueItemName,
  valueUnitSymbol,
  catalogItems,
  configurableFamilies,
  disabled,
  autoFocusTrigger,
  onSelectItem,
  onSelectConfigurableFamily,
}: ItemComboboxProps) {
  return (
    <CatalogItemCombobox
      valueItemId={valueItemId}
      valueItemCode={valueItemCode}
      valueItemName={valueItemName}
      valueUnitSymbol={valueUnitSymbol}
      catalogItems={catalogItems}
      configurableFamilies={configurableFamilies}
      disabled={disabled}
      autoFocusTrigger={autoFocusTrigger}
      onSelectItem={onSelectItem}
      onSelectConfigurableFamily={onSelectConfigurableFamily}
    />
  );
});

type GridRowProps = {
  field: FieldArrayWithId<InlineBoqFormValues, "lines", "fieldKey">;
  index: number;
  displayNumber: string;
  pdfVariantBadge?: string;
  control: Control<InlineBoqFormValues>;
  rowData: InlineBoqLineValue;
  rowErrors?: FieldErrors<InlineBoqLineValue>;
  catalogItems: BoqCatalogItem[];
  configurableFamilies?: readonly ConfigurableFamilyInfo[];
  configurableFamily?: ConfigurableFamilyInfo;
  specsLocked: boolean;
  boqStatus?: string;
  isConfiguratorOpen: boolean;
  canReactivateInactive: boolean;
  readOnly: boolean;
  canDrag: boolean;
  isNoteOpen: boolean;
  isSelected?: boolean;
  shouldFocusCombobox: boolean;
  isLastInSection: boolean;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onDragStartRow: (index: number) => void;
  onDropRow: (index: number) => void;
  onToggleSelect?: (clientId: string, checked: boolean) => void;
  onDuplicateRow?: (index: number) => void;
  onSelectCatalogItem: (index: number, item: BoqCatalogItem) => void;
  onOpenConfigurator: (clientId: string, family: ConfigurableFamilyInfo) => void;
  onCloseConfigurator: () => void;
  onApplyConfiguredVariant: (index: number, item: BoqCatalogItem) => void;
  onMoveRow: (index: number, delta: -1 | 1) => void;
  onAddAccessory: (parentIndex: number) => void;
  onToggleNotes: (clientId: string) => void;
  onRemoveRow: (index: number) => void;
  onQtyEnter: (index: number, sectionName: string, isLastInSection: boolean) => void;
  onResolveDraftLine?: (line: InlineBoqLineValue) => void;
};

const InlineBoqGridRow = memo(function InlineBoqGridRow({
  field,
  index,
  displayNumber,
  pdfVariantBadge,
  control,
  rowData,
  rowErrors,
  catalogItems,
  configurableFamilies,
  configurableFamily,
  specsLocked,
  boqStatus,
  isConfiguratorOpen,
  canReactivateInactive,
  readOnly,
  canDrag,
  isNoteOpen,
  isSelected = false,
  shouldFocusCombobox,
  isLastInSection,
  canMoveUp,
  canMoveDown,
  onDragStartRow,
  onDropRow,
  onToggleSelect,
  onDuplicateRow,
  onSelectCatalogItem,
  onOpenConfigurator,
  onCloseConfigurator,
  onApplyConfiguredVariant,
  onMoveRow,
  onAddAccessory,
  onToggleNotes,
  onRemoveRow,
  onQtyEnter,
  onResolveDraftLine,
}: GridRowProps) {
  const isChild = rowData.lineVisibility === "internal_bundled";
  const numericQty = Number(rowData.quantity);
  const invalidQty = rowData.isRateOnly
    ? false
    : !rowData.quantity.trim() ||
      !Number.isFinite(numericQty) ||
      numericQty <= 0 ||
      (!rowData.allowFractional && !Number.isInteger(numericQty));
  const hasNotes = Boolean(rowData.notes && rowData.notes.trim().length > 0);
  const specText = rowData.specification?.trim() || "—";

  return (
    <>
      <TableRow
        key={field.fieldKey}
        draggable={!readOnly && canDrag}
        onDragStart={() => onDragStartRow(index)}
        onDragOver={(e) => {
          if (!readOnly && canDrag) e.preventDefault();
        }}
        onDrop={(e) => {
          e.preventDefault();
          if (!readOnly && canDrag) onDropRow(index);
        }}
        onKeyDown={(e) => {
          if (!readOnly && e.altKey && (e.key === "a" || e.key === "A")) {
            e.preventDefault();
            onAddAccessory(index);
          }
        }}
        className={cn(
          "align-middle transition-colors",
          rowData.catalogScope === "draft_custom" &&
            "border-l-4 border-l-amber-500 bg-amber-500/10 hover:bg-amber-500/15",
          isSelected
            ? "bg-primary/[0.06] hover:bg-primary/[0.09]"
            : isChild
              ? "bg-muted/30 hover:bg-muted/45"
              : "hover:bg-muted/25",
          (invalidQty || rowErrors?.itemId || rowErrors?.quantity) && !readOnly && "bg-destructive/[0.04]",
        )}
      >
        {!readOnly && (
          <TableCell className="w-9 px-2.5 text-center">
            <Checkbox
              checked={isSelected}
              aria-label={`Select ${rowData.itemName || `row ${displayNumber}`}`}
              onCheckedChange={(checked) => onToggleSelect?.(rowData.clientId, Boolean(checked))}
            />
          </TableCell>
        )}
        {/* Drag + Line Number */}
        <TableCell className="w-16 text-center font-mono text-xs text-muted-foreground whitespace-nowrap">
          <div className="inline-flex items-center justify-center gap-1">
            {!readOnly && canDrag && (
              <GripVertical className="h-3.5 w-3.5 cursor-grab text-muted-foreground/60" />
            )}
            <span className={cn(isChild && "text-[11px] font-medium")}>{displayNumber}</span>
          </div>
        </TableCell>

        {/* Visibility & PDF Grouping */}
        <TableCell className="w-32 whitespace-nowrap">
          <div className="flex flex-wrap items-center gap-1">
            {isChild ? (
              <Badge variant="secondary" className="h-5 gap-1 px-1.5 text-[10px] font-medium">
                <CornerDownRight className="h-3 w-3" />
                Bundled
              </Badge>
            ) : (
              <Badge variant="outline" className="h-5 px-1.5 text-[10px] font-normal">
                Customer
              </Badge>
            )}
            {pdfVariantBadge && (
              <Badge variant="secondary" className="h-5 px-1.5 text-[10px] font-mono">
                {pdfVariantBadge}
              </Badge>
            )}
          </div>
        </TableCell>

        {/* Item Combobox (indented when child) */}
        <TableCell className={cn("min-w-[240px]", isChild && "pl-6")}>
          <div className="flex items-center gap-1.5">
            {isChild && <CornerDownRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />}
            <div className="min-w-0 flex-1">
              <ItemComboboxCell
                valueItemId={rowData.itemId}
                valueItemCode={rowData.itemCode}
                valueItemName={rowData.itemName}
                valueUnitSymbol={rowData.unitSymbol}
                catalogItems={catalogItems}
                configurableFamilies={configurableFamilies}
                disabled={readOnly}
                autoFocusTrigger={shouldFocusCombobox}
                onSelectItem={(item) => onSelectCatalogItem(index, item)}
                onSelectConfigurableFamily={(family) => onOpenConfigurator(rowData.clientId, family)}
              />
            </div>
          </div>
          {rowErrors?.itemId?.message && (
            <p className="mt-1 text-[11px] text-destructive">{rowErrors.itemId.message}</p>
          )}
        </TableCell>

        {/* Spec & UoM */}
        <TableCell className="min-w-[160px] max-w-[240px]">
          <p className="line-clamp-2 text-[11px] text-muted-foreground" title={specText}>
            {specText}
          </p>
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
            {(() => {
              const hintText = rowData.tenderDescription ?? rowData.notes ?? "";
              const hint = hintText.match(/(?:make|brand)\s*[:-]\s*([^.;\n]{2,60})/i);
              return hint ? (
                <Badge
                  variant="outline"
                  className="h-4 border-amber-500/40 bg-amber-500/10 px-1.5 text-[10px] font-medium text-amber-800 dark:text-amber-300"
                >
                  Tender {hint[0]}
                </Badge>
              ) : null;
            })()}
            {rowData.unitSymbol && (
              <Badge variant="outline" className="h-4 px-1 text-[10px] font-normal">
                {rowData.unitSymbol}
              </Badge>
            )}
            {rowData.catalogScope === "draft_custom" && (
              <>
                <Badge
                  variant="outline"
                  className="h-4 border-amber-500/40 bg-amber-500/10 px-1.5 text-[10px] font-medium text-amber-800 dark:text-amber-300"
                >
                  Draft Custom
                </Badge>
                {onResolveDraftLine && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-4 px-1.5 text-[10px]"
                    onClick={() => onResolveDraftLine(rowData)}
                  >
                    Resolve
                  </Button>
                )}
              </>
            )}
            {rowData.isRateOnly && (
              <Badge
                variant="outline"
                className="h-4 border-sky-500/40 bg-sky-500/10 px-1.5 text-[10px] font-medium text-sky-800 dark:text-sky-300"
              >
                Rate Only
              </Badge>
            )}
            {!rowData.isRateOnly && !rowData.allowFractional && (
              <span className="text-[10px] text-muted-foreground">Whole units</span>
            )}
            {configurableFamily && (
              <Button
                type="button"
                size="sm"
                variant={isConfiguratorOpen ? "secondary" : "outline"}
                disabled={specsLocked}
                title={
                  specsLocked
                    ? `Specs locked (${boqStatus ? `BOQ is ${boqStatus}` : "read-only"})`
                    : `Configure ${configurableFamily.name} specifications`
                }
                className="h-5 gap-1 px-1.5 text-[10px]"
                onClick={() => {
                  if (isConfiguratorOpen) onCloseConfigurator();
                  else onOpenConfigurator(rowData.clientId, configurableFamily);
                }}
              >
                {specsLocked ? (
                  <Lock className="h-2.5 w-2.5" />
                ) : (
                  <SlidersHorizontal className="h-2.5 w-2.5" />
                )}
                Specs
              </Button>
            )}
          </div>
        </TableCell>

        {/* Quantity */}
        <TableCell className="w-32 text-right whitespace-nowrap">
          {rowData.isRateOnly ? (
            <Badge
              variant="outline"
              className="border-sky-500/40 bg-sky-500/10 text-[10px] font-medium text-sky-800 dark:text-sky-300"
            >
              Rate Only
            </Badge>
          ) : readOnly ? (
            <span className="font-mono text-xs tabular-nums font-medium">
              {normalizeInlineBoqDisplayQty(rowData.quantity)}
            </span>
          ) : (
            <div className="space-y-0.5">
              <Controller
                control={control}
                name={`lines.${index}.quantity`}
                render={({ field: qtyField }) => (
                  <Input
                    {...qtyField}
                    data-inline-boq-qty-index={index}
                    inputMode="decimal"
                    aria-label={`Quantity for ${rowData.itemName || `row ${displayNumber}`}`}
                    aria-invalid={invalidQty}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        onQtyEnter(index, rowData.section, isLastInSection);
                      }
                    }}
                    className={cn(
                      "h-8 w-28 ml-auto text-right font-mono tabular-nums text-xs",
                      invalidQty && "border-destructive focus-visible:ring-destructive",
                    )}
                  />
                )}
              />
              {rowErrors?.quantity?.message && (
                <p className="text-[10px] text-destructive text-right">{rowErrors.quantity.message}</p>
              )}
            </div>
          )}
        </TableCell>

        {/* Actions */}
        {!readOnly && (
          <TableCell className="w-40 text-right whitespace-nowrap">
            <div className="inline-flex items-center justify-end gap-0.5">
              <Button
                type="button"
                size="icon-sm"
                variant={isNoteOpen || hasNotes ? "secondary" : "ghost"}
                aria-label={`Notes for ${rowData.itemName || `row ${displayNumber}`}`}
                title="Toggle line notes"
                onClick={() => onToggleNotes(rowData.clientId)}
              >
                <MessageSquare className={cn("h-3.5 w-3.5", hasNotes && "text-primary")} />
              </Button>
              {!isChild && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 px-1.5 text-[11px]"
                  title="Add bundled accessory (Alt+A)"
                  onClick={() => onAddAccessory(index)}
                >
                  <CornerDownRight className="mr-1 h-3 w-3" />
                  +Accessory
                </Button>
              )}
              {onDuplicateRow && (
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  title="Duplicate line"
                  aria-label={`Duplicate ${rowData.itemName || displayNumber}`}
                  onClick={() => onDuplicateRow(index)}
                >
                  <Copy className="h-3.5 w-3.5" />
                </Button>
              )}
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                disabled={!canMoveUp}
                aria-label={`Move ${rowData.itemName || displayNumber} up`}
                onClick={() => onMoveRow(index, -1)}
              >
                <ArrowUp className="h-3.5 w-3.5" />
              </Button>
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                disabled={!canMoveDown}
                aria-label={`Move ${rowData.itemName || displayNumber} down`}
                onClick={() => onMoveRow(index, 1)}
              >
                <ArrowDown className="h-3.5 w-3.5" />
              </Button>
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                aria-label={`Remove ${rowData.itemName || displayNumber}`}
                onClick={() => onRemoveRow(index)}
              >
                <Trash2 className="h-3.5 w-3.5 text-destructive" />
              </Button>
            </div>
          </TableCell>
        )}
      </TableRow>

      {isConfiguratorOpen && configurableFamily && !specsLocked && (
        <TableRow className="bg-background hover:bg-background">
          <TableCell colSpan={readOnly ? 5 : 7} className="p-2.5">
            <InlineVariantConfigurator
              family={configurableFamily}
              initialSpecValues={rowData.specificationValues}
              canReactivateInactive={canReactivateInactive}
              onApplyItem={(resolvedItem) => onApplyConfiguredVariant(index, resolvedItem)}
              onCancel={onCloseConfigurator}
            />
          </TableCell>
        </TableRow>
      )}

      {(isNoteOpen || (readOnly && hasNotes)) && (
        <TableRow className="bg-muted/20 hover:bg-muted/20">
          <TableCell colSpan={readOnly ? 5 : 7} className={cn("py-2", isChild ? "pl-16" : "pl-10")}>
            {readOnly ? (
              <p className="text-[11px] text-muted-foreground">
                <span className="font-medium text-foreground">Notes:</span> {rowData.notes}
              </p>
            ) : (
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-medium text-muted-foreground shrink-0">Line Notes:</span>
                <Controller
                  control={control}
                  name={`lines.${index}.notes`}
                  render={({ field: noteField }) => (
                    <Textarea
                      {...noteField}
                      value={noteField.value ?? ""}
                      rows={1}
                      placeholder="Technical remarks, installation elevation, bundle kit note…"
                      className="min-h-8 h-8 flex-1 resize-y py-1 text-xs"
                    />
                  )}
                />
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-xs"
                  onClick={() => onToggleNotes(rowData.clientId)}
                >
                  Done
                </Button>
              </div>
            )}
          </TableCell>
        </TableRow>
      )}
    </>
  );
});

export function InlineBoqGrid({
  lines,
  resetKey,
  catalogItems,
  configurableFamilies = [],
  boqStatus,
  canReactivateInactive = false,
  sections,
  sectionOrder,
  availableCategories,
  defaultSection = "General",
  readOnly = false,
  isSaving = false,
  saveLabel = "Save BOQ Lines",
  showSaveButton = true,
  emptyHint = "Click + Add Section or + Add Item to build sections and BOQ lines.",
  onSave,
  onLinesChange,
  onDirtyChange,
  onAddSection,
  onResolveDraftLine,
  externalInsertRequest,
  saveTriggerNonce,
}: InlineBoqGridProps) {
  const form = useForm<InlineBoqFormValues>({
    resolver: zodResolver(inlineBoqFormSchema),
    mode: "onChange",
    defaultValues: { lines },
  });

  const { fields, replace } = useFieldArray({
    control: form.control,
    name: "lines",
    keyName: "fieldKey",
  });

  const watchedLines = useWatch({ control: form.control, name: "lines" }) ?? lines;
  const lastResetKeyRef = useRef<string>(resetKey);
  const lastExternalNonceRef = useRef<number>(externalInsertRequest?.nonce ?? 0);

  const [orderedSections, setOrderedSections] = useState<string[]>(() =>
    computeSectionOrderedList(lines, sectionOrder, availableCategories),
  );
  const [sectionOrderDirty, setSectionOrderDirty] = useState(false);

  useEffect(() => {
    if (lastResetKeyRef.current !== resetKey) {
      lastResetKeyRef.current = resetKey;
      form.reset({ lines });
      setOrderedSections(computeSectionOrderedList(lines, sectionOrder, availableCategories));
      setSectionOrderDirty(false);
    }
  }, [resetKey, lines, sectionOrder, availableCategories, form]);

  // Merge any orphan sections (e.g. if items came in dynamically) into orderedSections smoothly
  const displaySections = useMemo(() => {
    const out = [...orderedSections];
    const seen = new Set(out.map((s) => normalizeSectionKey(s)));
    for (const l of watchedLines) {
      const s = l.section?.trim() || "General";
      const key = normalizeSectionKey(s);
      if (!seen.has(key)) {
        seen.add(key);
        out.push(s);
      }
    }
    return out;
  }, [orderedSections, watchedLines]);

  const orderedSectionsRef = useRef(displaySections);
  orderedSectionsRef.current = displaySections;

  const isDirty = form.formState.isDirty || sectionOrderDirty;
  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);

  const pushExternalSync = useCallback(
    (nextLines: InlineBoqLineValue[], dirtyOverride = true, nextSections?: string[]) => {
      onLinesChange?.(nextLines, dirtyOverride, nextSections ?? orderedSectionsRef.current);
    },
    [onLinesChange],
  );

  // Sync field value changes up to parent when embedded inside Template Builder
  useEffect(() => {
    if (!onLinesChange) return;
    const subscription = form.watch((values) => {
      if (Array.isArray(values.lines)) {
        onLinesChange(
          values.lines as InlineBoqLineValue[],
          form.formState.isDirty || sectionOrderDirty,
          orderedSectionsRef.current,
        );
      }
    });
    return () => subscription.unsubscribe();
  }, [form, onLinesChange, sectionOrderDirty]);

  const [searchTerm, setSearchTerm] = useState("");
  const [sectionFilter, setSectionFilter] = useState("__all__");
  const [visibilityFilter, setVisibilityFilter] = useState<"all" | BoqLineVisibility>("all");
  const [onlyInvalidQty, setOnlyInvalidQty] = useState(false);
  const [selectedClientIds, setSelectedClientIds] = useState<Set<string>>(() => new Set());
  const [bulkMoveSection, setBulkMoveSection] = useState<string>("");
  const [bulkQtyInput, setBulkQtyInput] = useState<string>("");
  const [collapsedSections, setCollapsedSections] = useState<Set<string>>(() => new Set());
  const [addSectionOpen, setAddSectionOpen] = useState(false);
  const [newSectionInput, setNewSectionInput] = useState("");
  const [renamingSectionKey, setRenamingSectionKey] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [confirmDeleteSectionKey, setConfirmDeleteSectionKey] = useState<string | null>(null);
  const [expandedNotes, setExpandedNotes] = useState<Set<string>>(() => new Set());
  const [focusClientId, setFocusClientId] = useState<string | null>(null);
  const [kitPrompt, setKitPrompt] = useState<KitPromptState | null>(null);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dragSectionIdx, setDragSectionIdx] = useState<number | null>(null);
  const [activeVariantConfig, setActiveVariantConfig] = useState<{
    rowClientId: string;
    family: ConfigurableFamilyInfo;
  } | null>(null);
  const [resolvedVariantCache, setResolvedVariantCache] = useState<BoqCatalogItem[]>([]);

  useEffect(() => {
    setSelectedClientIds(new Set());
  }, [resetKey]);

  const effectiveCatalogItems = useMemo(() => {
    if (resolvedVariantCache.length === 0) return catalogItems;
    const seen = new Set(catalogItems.map((i) => i.id));
    const additions = resolvedVariantCache.filter((item) => !seen.has(item.id));
    return additions.length > 0 ? [...additions, ...catalogItems] : catalogItems;
  }, [catalogItems, resolvedVariantCache]);

  const configurableFamilyById = useMemo(() => {
    const map = new Map<string, ConfigurableFamilyInfo>();
    for (const fam of configurableFamilies) {
      if (fam.allowInlineVariantConfig) {
        map.set(fam.id, fam);
      }
    }
    return map;
  }, [configurableFamilies]);

  const specsLocked =
    readOnly ||
    (boqStatus !== undefined && boqStatus !== "draft" && boqStatus !== "returned");

  const catalogById = useMemo(
    () => new Map(effectiveCatalogItems.map((item) => [item.id, item])),
    [effectiveCatalogItems],
  );

  // Compute hierarchical numbers ordered by section card -> line order so # matches PDF Sr. No. flow
  const displayNumbers = useMemo(() => {
    const numByClientId = new Map<string, string>();
    let parentNo = 0;
    const childCounts = new Map<string, number>();

    for (const secName of displaySections) {
      const key = normalizeSectionKey(secName);
      const secLines = watchedLines.filter((l) => normalizeSectionKey(l.section || "General") === key);
      const parentKeyToNum = new Map<string, number>();
      for (const line of secLines) {
        if (line.lineVisibility !== "internal_bundled") {
          parentNo += 1;
          parentKeyToNum.set(line.clientId, parentNo);
          if (line.id) parentKeyToNum.set(line.id, parentNo);
          numByClientId.set(line.clientId, String(parentNo));
        }
      }
      for (const line of secLines) {
        if (line.lineVisibility === "internal_bundled") {
          const pKey = resolveLineParentKey(line);
          const count = (pKey ? childCounts.get(pKey) ?? 0 : 0) + 1;
          if (pKey) childCounts.set(pKey, count);
          const pLabel = pKey ? parentKeyToNum.get(pKey) ?? "?" : "?";
          numByClientId.set(line.clientId, `${pLabel}.${count}`);
        }
      }
    }
    return watchedLines.map((l, idx) => numByClientId.get(l.clientId) ?? String(idx + 1));
  }, [watchedLines, displaySections]);

  // Support programmatic bulk append from catalog explorer (Template Builder)
  useEffect(() => {
    if (!externalInsertRequest || externalInsertRequest.nonce === lastExternalNonceRef.current) return;
    lastExternalNonceRef.current = externalInsertRequest.nonce;
    if (externalInsertRequest.items.length === 0) return;

    const current = form.getValues("lines");
    const targetSec = externalInsertRequest.section?.trim() || orderedSectionsRef.current[0] || defaultSection || "General";
    const targetKey = normalizeSectionKey(targetSec);
    if (!orderedSectionsRef.current.some((s) => normalizeSectionKey(s) === targetKey)) {
      const updatedSecs = [...orderedSectionsRef.current, targetSec];
      setOrderedSections(updatedSecs);
      setSectionOrderDirty(true);
    }

    const added: InlineBoqLineValue[] = externalInsertRequest.items.map((item) => ({
      id: null,
      clientId: makeClientId(),
      parentLineId: null,
      parentClientId: null,
      lineVisibility: "customer",
      itemId: item.id,
      itemCode: item.code,
      itemName: item.name,
      specification: item.specification ?? null,
      categoryName: item.categoryName,
      categoryDisplayOrder: item.categoryDisplayOrder ?? null,
      familyId: item.familyId ?? null,
      familyCode: item.familyCode ?? null,
      familyName: item.familyName ?? null,
      familyScopeDescription: item.familyScopeDescription ?? null,
      familyGroupVariantsInDocuments: item.familyGroupVariantsInDocuments ?? false,
      familyGroupVariantsInPdf: item.familyGroupVariantsInPdf ?? false,
      variantLabel: item.variantLabel ?? null,
      specificationValues: item.specificationValues ?? null,
      familySpecsMeta: item.familySpecsMeta ?? [],
      hasCustomSpecificationOverride: false,
      unitId: item.unitId,
      unitSymbol: item.unitSymbol,
      allowFractional: item.allowFractional,
      itemType: item.itemType,
      section: targetSec,
      quantity: "1",
      notes: "",
    }));
    const next = [...current, ...added];
    replace(next);
    pushExternalSync(next, true);

    if (added.length === 1) {
      const firstItem = externalInsertRequest.items[0]!;
      if (firstItem.defaultAccessories && firstItem.defaultAccessories.length > 0) {
        setKitPrompt({
          parentClientId: added[0]!.clientId,
          parentItemCode: firstItem.code,
          parentItemName: firstItem.name,
          parentSection: targetSec,
          parentQty: added[0]!.quantity,
          accessories: firstItem.defaultAccessories,
        });
      }
    }
  }, [externalInsertRequest, form, defaultSection, replace, pushExternalSync]);

  const hasActiveFilter =
    searchTerm.trim().length > 0 ||
    sectionFilter !== "__all__" ||
    visibilityFilter !== "all" ||
    onlyInvalidQty;

  const invalidQtyCount = useMemo(() => {
    return watchedLines.filter((l) => {
      const q = Number(l.quantity);
      return (
        !l.itemId ||
        !l.quantity.trim() ||
        !Number.isFinite(q) ||
        q <= 0 ||
        (!l.allowFractional && !Number.isInteger(q))
      );
    }).length;
  }, [watchedLines]);

  const visibleIndicesSet = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    const hasSearch = q.length > 0;
    const hasSec = sectionFilter !== "__all__";
    const result = new Set<number>();

    watchedLines.forEach((line, idx) => {
      if (hasSec && normalizeSectionKey(line.section) !== normalizeSectionKey(sectionFilter)) return;
      if (visibilityFilter !== "all" && line.lineVisibility !== visibilityFilter) return;
      if (onlyInvalidQty) {
        const qtyNum = Number(line.quantity);
        const isBad =
          !line.itemId ||
          !line.quantity.trim() ||
          !Number.isFinite(qtyNum) ||
          qtyNum <= 0 ||
          (!line.allowFractional && !Number.isInteger(qtyNum));
        if (!isBad) return;
      }
      if (hasSearch) {
        const hay = `${line.itemCode} ${line.itemName} ${line.section} ${line.specification ?? ""} ${line.notes ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return;
      }
      result.add(idx);
    });
    return result;
  }, [watchedLines, searchTerm, sectionFilter, visibilityFilter, onlyInvalidQty]);

  const handleSave = useCallback(async () => {
    if (!onSave || readOnly) return;
    const valid = await form.trigger("lines");
    if (!valid) return;
    const rawValues = form.getValues("lines");
    const activeSectionOrder = [...orderedSectionsRef.current];

    // Emit lines grouped cleanly in Section Card order while preserving intra-section row + child order
    const bySecKey = new Map<string, InlineBoqLineValue[]>();
    for (const line of rawValues) {
      const key = normalizeSectionKey(line.section || "General");
      const list = bySecKey.get(key) ?? [];
      list.push(line);
      bySecKey.set(key, list);
    }
    const orderedLines: InlineBoqLineValue[] = [];
    for (const sec of activeSectionOrder) {
      const list = bySecKey.get(normalizeSectionKey(sec));
      if (list) {
        orderedLines.push(...list);
        bySecKey.delete(normalizeSectionKey(sec));
      }
    }
    for (const leftover of bySecKey.values()) {
      orderedLines.push(...leftover);
    }

    await onSave(orderedLines, activeSectionOrder);
    setSectionOrderDirty(false);
  }, [onSave, readOnly, form]);

  // Ctrl+S shortcut inside grid
  const lastSaveNonceRef = useRef<number>(saveTriggerNonce ?? 0);
  useEffect(() => {
    if (
      typeof saveTriggerNonce === "number" &&
      saveTriggerNonce > 0 &&
      saveTriggerNonce !== lastSaveNonceRef.current
    ) {
      lastSaveNonceRef.current = saveTriggerNonce;
      void handleSave();
    }
  }, [saveTriggerNonce, handleSave]);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const handleContainerKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if ((e.ctrlKey || e.metaKey) && (e.key === "s" || e.key === "S")) {
        if (onSave && !readOnly) {
          e.preventDefault();
          void handleSave();
        }
      }
    },
    [onSave, readOnly, handleSave],
  );

  const handleAddSection = useCallback(
    (rawName: string) => {
      if (readOnly) return;
      const trimmed = rawName.trim();
      if (!trimmed) return;
      const key = normalizeSectionKey(trimmed);
      if (displaySections.some((s) => normalizeSectionKey(s) === key)) {
        setAddSectionOpen(false);
        setNewSectionInput("");
        return;
      }
      const nextSections = [...displaySections, trimmed];
      setOrderedSections(nextSections);
      setSectionOrderDirty(true);
      onAddSection?.(trimmed);
      pushExternalSync(form.getValues("lines"), true, nextSections);
      setAddSectionOpen(false);
      setNewSectionInput("");
    },
    [readOnly, displaySections, onAddSection, pushExternalSync, form],
  );

  const handleMoveSection = useCallback(
    (idx: number, delta: -1 | 1) => {
      if (readOnly || hasActiveFilter) return;
      const dest = idx + delta;
      if (dest < 0 || dest >= displaySections.length) return;
      const next = [...displaySections];
      [next[idx], next[dest]] = [next[dest]!, next[idx]!];
      setOrderedSections(next);
      setSectionOrderDirty(true);
      pushExternalSync(form.getValues("lines"), true, next);
    },
    [readOnly, hasActiveFilter, displaySections, pushExternalSync, form],
  );

  const handleDropSection = useCallback(
    (dropIdx: number) => {
      if (dragSectionIdx === null || dragSectionIdx === dropIdx || readOnly || hasActiveFilter) {
        setDragSectionIdx(null);
        return;
      }
      const next = [...displaySections];
      const [moved] = next.splice(dragSectionIdx, 1);
      next.splice(dropIdx, 0, moved!);
      setOrderedSections(next);
      setSectionOrderDirty(true);
      pushExternalSync(form.getValues("lines"), true, next);
      setDragSectionIdx(null);
    },
    [dragSectionIdx, displaySections, readOnly, hasActiveFilter, pushExternalSync, form],
  );

  const handleRenameSection = useCallback(
    (oldName: string, newRawName: string) => {
      if (readOnly) return;
      const trimmed = newRawName.trim();
      setRenamingSectionKey(null);
      if (!trimmed || trimmed === oldName) return;
      const oldKey = normalizeSectionKey(oldName);
      const newKey = normalizeSectionKey(trimmed);

      const nextSections = displaySections.reduce<string[]>((acc, sec) => {
        const key = normalizeSectionKey(sec);
        if (key === oldKey) {
          if (!acc.some((s) => normalizeSectionKey(s) === newKey)) acc.push(trimmed);
        } else if (!acc.some((s) => normalizeSectionKey(s) === key)) {
          acc.push(sec);
        }
        return acc;
      }, []);

      const currentLines = form.getValues("lines");
      const nextLines = currentLines.map((line) =>
        normalizeSectionKey(line.section) === oldKey ? { ...line, section: trimmed } : line,
      );
      replace(nextLines);
      setOrderedSections(nextSections);
      setSectionOrderDirty(true);
      pushExternalSync(nextLines, true, nextSections);
    },
    [readOnly, displaySections, form, replace, pushExternalSync],
  );

  const handleDeleteSection = useCallback(
    (sectionName: string) => {
      if (readOnly) return;
      const key = normalizeSectionKey(sectionName);
      const nextSections = displaySections.filter((s) => normalizeSectionKey(s) !== key);
      const currentLines = form.getValues("lines");
      const nextLines = currentLines.filter((l) => normalizeSectionKey(l.section) !== key);
      replace(nextLines);
      setOrderedSections(nextSections);
      setSectionOrderDirty(true);
      setConfirmDeleteSectionKey(null);
      pushExternalSync(nextLines, true, nextSections);
    },
    [readOnly, displaySections, form, replace, pushExternalSync],
  );

  const handleAddBlankParentRow = useCallback(
    (preferredSection?: string) => {
      if (readOnly) return;
      const current = form.getValues("lines");
      const sec =
        preferredSection?.trim() ||
        displaySections[displaySections.length - 1] ||
        defaultSection ||
        "General";
      const secKey = normalizeSectionKey(sec);
      let nextSections = displaySections;
      if (!displaySections.some((s) => normalizeSectionKey(s) === secKey)) {
        nextSections = [...displaySections, sec];
        setOrderedSections(nextSections);
        setSectionOrderDirty(true);
      }

      const cid = makeClientId();
      const blankRow: InlineBoqLineValue = {
        id: null,
        clientId: cid,
        parentLineId: null,
        parentClientId: null,
        lineVisibility: "customer",
        itemId: "",
        itemCode: "",
        itemName: "",
        specification: null,
        categoryName: null,
        unitId: "",
        unitSymbol: "",
        allowFractional: true,
        section: sec,
        quantity: "1",
        notes: "",
      };
      // Append right after the last row of this section (preserving section block contiguity)
      let insertAt = current.length;
      for (let i = current.length - 1; i >= 0; i--) {
        if (normalizeSectionKey(current[i]!.section) === secKey) {
          insertAt = i + 1;
          break;
        }
      }
      const next = [...current];
      next.splice(insertAt, 0, blankRow);
      replace(next);
      setFocusClientId(cid);
      pushExternalSync(next, true, nextSections);
    },
    [readOnly, form, displaySections, defaultSection, replace, pushExternalSync],
  );

  const handleAddAccessory = useCallback(
    (rowIndex: number) => {
      if (readOnly) return;
      const current = form.getValues("lines");
      const target = current[rowIndex];
      if (!target) return;
      const resolvedParentIndex =
        target.lineVisibility === "internal_bundled"
          ? current.findIndex(
              (p) =>
                p.clientId === resolveLineParentKey(target) ||
                (p.id && p.id === resolveLineParentKey(target)),
            )
          : rowIndex;
      if (resolvedParentIndex < 0) return;
      const parent = current[resolvedParentIndex]!;
      const groupEnd = computeGroupEndIndex(current, resolvedParentIndex);
      const cid = makeClientId();
      const childRow: InlineBoqLineValue = {
        id: null,
        clientId: cid,
        parentLineId: parent.id ?? null,
        parentClientId: parent.clientId,
        lineVisibility: "internal_bundled",
        itemId: "",
        itemCode: "",
        itemName: "",
        specification: null,
        categoryName: null,
        unitId: "",
        unitSymbol: "",
        allowFractional: true,
        section: parent.section,
        quantity: "1",
        notes: "",
      };
      const next = [...current];
      next.splice(groupEnd + 1, 0, childRow);
      replace(next);
      setFocusClientId(cid);
      pushExternalSync(next, true);
    },
    [readOnly, form, replace, pushExternalSync],
  );

  const handleSelectCatalogItem = useCallback(
    (index: number, item: BoqCatalogItem) => {
      const current = form.getValues("lines");
      const row = current[index];
      if (!row) return;
      const updatedRow: InlineBoqLineValue = {
        ...row,
        itemId: item.id,
        itemCode: item.code,
        itemName: item.name,
        specification: item.specification ?? null,
        categoryName: item.categoryName,
        categoryDisplayOrder: item.categoryDisplayOrder ?? null,
        familyId: item.familyId ?? null,
        familyCode: item.familyCode ?? null,
        familyName: item.familyName ?? null,
        familyScopeDescription: item.familyScopeDescription ?? null,
        familyGroupVariantsInDocuments: item.familyGroupVariantsInDocuments ?? false,
        familyGroupVariantsInPdf: item.familyGroupVariantsInPdf ?? false,
        variantLabel: item.variantLabel ?? null,
        specificationValues: item.specificationValues ?? null,
        familySpecsMeta: item.familySpecsMeta ?? [],
        hasCustomSpecificationOverride: false,
        unitId: item.unitId,
        unitSymbol: item.unitSymbol,
        allowFractional: item.allowFractional,
        itemType: item.itemType,
      };
      if (!item.allowFractional && !Number.isInteger(Number(updatedRow.quantity))) {
        updatedRow.quantity = String(Math.max(1, Math.ceil(Number(updatedRow.quantity) || 1)));
      }
      const next = [...current];
      next[index] = updatedRow;
      replace(next);
      pushExternalSync(next, true);

      if (
        updatedRow.lineVisibility === "customer" &&
        item.defaultAccessories &&
        item.defaultAccessories.length > 0
      ) {
        setKitPrompt({
          parentClientId: updatedRow.clientId,
          parentItemCode: item.code,
          parentItemName: item.name,
          parentSection: updatedRow.section,
          parentQty: updatedRow.quantity,
          accessories: item.defaultAccessories,
        });
      }
    },
    [form, replace, pushExternalSync],
  );

  const handleApplyKitAccessories = useCallback(() => {
    if (!kitPrompt) return;
    const current = form.getValues("lines");
    const parentIdx = current.findIndex((l) => l.clientId === kitPrompt.parentClientId);
    if (parentIdx < 0) {
      setKitPrompt(null);
      return;
    }
    const parent = current[parentIdx]!;
    const groupEnd = computeGroupEndIndex(current, parentIdx);
    const childRows: InlineBoqLineValue[] = kitPrompt.accessories.map((acc) => {
      const cat = catalogById.get(acc.childItemId);
      return {
        id: null,
        clientId: makeClientId(),
        parentLineId: parent.id ?? null,
        parentClientId: parent.clientId,
        lineVisibility: "internal_bundled",
        itemId: acc.childItemId,
        itemCode: acc.childItemCode,
        itemName: acc.childItemName,
        specification: cat?.specification ?? null,
        categoryName: cat?.categoryName ?? null,
        unitId: acc.childUnitId,
        unitSymbol: acc.childUnitSymbol,
        allowFractional: acc.childAllowFractional,
        section: parent.section,
        quantity: multiplyAccessoryQty(acc.defaultQtyPerUnit, parent.quantity, acc.childAllowFractional),
        notes: acc.notes ?? "",
      };
    });
    const next = [...current];
    next.splice(groupEnd + 1, 0, ...childRows);
    replace(next);
    pushExternalSync(next, true);
    setKitPrompt(null);
  }, [kitPrompt, form, catalogById, replace, pushExternalSync]);

  const handleRemoveRow = useCallback(
    (index: number) => {
      if (readOnly) return;
      const current = form.getValues("lines");
      const target = current[index];
      if (!target) return;

      if (target.lineVisibility === "customer") {
        const groupEnd = computeGroupEndIndex(current, index);
        const next = [...current];
        next.splice(index, groupEnd - index + 1);
        replace(next);
        pushExternalSync(next, true);
      } else {
        const next = [...current];
        next.splice(index, 1);
        replace(next);
        pushExternalSync(next, true);
      }
    },
    [readOnly, form, replace, pushExternalSync],
  );

  const handleMoveRow = useCallback(
    (index: number, delta: -1 | 1) => {
      if (readOnly || hasActiveFilter) return;
      const current = form.getValues("lines");
      const target = current[index];
      if (!target) return;
      const secKey = normalizeSectionKey(target.section);

      if (target.lineVisibility === "internal_bundled") {
        const parentKey = resolveLineParentKey(target);
        const destIndex = index + delta;
        const destRow = current[destIndex];
        if (!destRow || destRow.lineVisibility !== "internal_bundled" || resolveLineParentKey(destRow) !== parentKey) {
          return;
        }
        const next = [...current];
        const [moved] = next.splice(index, 1);
        next.splice(destIndex, 0, moved!);
        replace(next);
        pushExternalSync(next, true);
        return;
      }

      // Move customer parent + its child bundle within the SAME section cleanly
      const start = index;
      const end = computeGroupEndIndex(current, index);
      const block = current.slice(start, end + 1);

      if (delta === -1) {
        let prevParentIdx = -1;
        for (let i = start - 1; i >= 0; i--) {
          if (normalizeSectionKey(current[i]!.section) === secKey && current[i]!.lineVisibility === "customer") {
            prevParentIdx = i;
            break;
          }
        }
        if (prevParentIdx < 0) return;
        const remaining = [...current];
        remaining.splice(start, block.length);
        remaining.splice(prevParentIdx, 0, ...block);
        replace(remaining);
        pushExternalSync(remaining, true);
      } else {
        let nextParentStart = -1;
        for (let i = end + 1; i < current.length; i++) {
          if (normalizeSectionKey(current[i]!.section) === secKey && current[i]!.lineVisibility === "customer") {
            nextParentStart = i;
            break;
          }
        }
        if (nextParentStart < 0) return;
        const nextBlockEnd = computeGroupEndIndex(current, nextParentStart);
        const remaining = [...current];
        remaining.splice(start, block.length);
        const shiftedInsertAt = nextBlockEnd + 1 - block.length;
        remaining.splice(shiftedInsertAt, 0, ...block);
        replace(remaining);
        pushExternalSync(remaining, true);
      }
    },
    [readOnly, hasActiveFilter, form, replace, pushExternalSync],
  );

  const handleDropRow = useCallback(
    (dropTargetIndex: number) => {
      if (dragIndex === null || dragIndex === dropTargetIndex || readOnly || hasActiveFilter) {
        setDragIndex(null);
        return;
      }
      const current = form.getValues("lines");
      if (
        normalizeSectionKey(current[dragIndex]?.section) !==
        normalizeSectionKey(current[dropTargetIndex]?.section)
      ) {
        setDragIndex(null);
        return;
      }
      const next = [...current];
      const [moved] = next.splice(dragIndex, 1);
      if (!moved) {
        setDragIndex(null);
        return;
      }
      next.splice(dropTargetIndex, 0, moved);
      const normalized = next.map((line, index) => ({ ...line, sortOrder: index + 1 }));
      replace(normalized);
      pushExternalSync(normalized, true);
      setDragIndex(null);
    },
    [dragIndex, readOnly, hasActiveFilter, form, replace, pushExternalSync],
  );

  const handleToggleNotes = useCallback((clientId: string) => {
    setExpandedNotes((prev) => {
      const next = new Set(prev);
      if (next.has(clientId)) next.delete(clientId);
      else next.add(clientId);
      return next;
    });
  }, []);

  const handleQtyEnter = useCallback(
    (index: number, sectionName: string, isLastInSection: boolean) => {
      const secKey = normalizeSectionKey(sectionName);
      if (!isLastInSection) {
        for (let i = index + 1; i < watchedLines.length; i++) {
          if (normalizeSectionKey(watchedLines[i]!.section) === secKey && visibleIndicesSet.has(i)) {
            const nextEl = document.querySelector<HTMLInputElement>(
              `input[data-inline-boq-qty-index="${i}"]`,
            );
            nextEl?.focus();
            nextEl?.select();
            return;
          }
        }
      }
      handleAddBlankParentRow(sectionName);
    },
    [watchedLines, visibleIndicesSet, handleAddBlankParentRow],
  );

  const handleToggleSelectRow = useCallback((clientId: string, checked: boolean) => {
    setSelectedClientIds((prev) => {
      const next = new Set(prev);
      if (checked) next.add(clientId);
      else next.delete(clientId);
      return next;
    });
  }, []);

  const handleToggleSelectSection = useCallback((clientIds: string[], checked: boolean) => {
    setSelectedClientIds((prev) => {
      const next = new Set(prev);
      for (const id of clientIds) {
        if (checked) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }, []);

  const cloneBlock = useCallback((lines: InlineBoqLineValue[], parentIndex: number): InlineBoqLineValue[] => {
    const parent = lines[parentIndex]!;
    const groupEnd = computeGroupEndIndex(lines, parentIndex);
    const newParentCid = makeClientId();
    const clonedParent: InlineBoqLineValue = {
      ...parent,
      id: null,
      clientId: newParentCid,
      parentLineId: null,
      parentClientId: null,
    };
    const clonedChildren: InlineBoqLineValue[] = [];
    for (let i = parentIndex + 1; i <= groupEnd; i++) {
      clonedChildren.push({
        ...lines[i]!,
        id: null,
        clientId: makeClientId(),
        parentLineId: null,
        parentClientId: newParentCid,
      });
    }
    return [clonedParent, ...clonedChildren];
  }, []);

  const handleDuplicateRow = useCallback(
    (rowIndex: number) => {
      if (readOnly) return;
      const current = form.getValues("lines");
      const target = current[rowIndex];
      if (!target) return;
      const next = [...current];
      if (target.lineVisibility === "customer") {
        const groupEnd = computeGroupEndIndex(current, rowIndex);
        const cloned = cloneBlock(current, rowIndex);
        next.splice(groupEnd + 1, 0, ...cloned);
      } else {
        const clonedChild: InlineBoqLineValue = {
          ...target,
          id: null,
          clientId: makeClientId(),
        };
        next.splice(rowIndex + 1, 0, clonedChild);
      }
      replace(next);
      pushExternalSync(next, true);
    },
    [readOnly, form, cloneBlock, replace, pushExternalSync],
  );

  const handleBulkDuplicate = useCallback(() => {
    if (readOnly || selectedClientIds.size === 0) return;
    const current = form.getValues("lines");
    const next: InlineBoqLineValue[] = [];
    for (let i = 0; i < current.length; i++) {
      const line = current[i]!;
      next.push(line);
      if (line.lineVisibility === "customer" && selectedClientIds.has(line.clientId)) {
        const end = computeGroupEndIndex(current, i);
        for (let j = i + 1; j <= end; j++) {
          next.push(current[j]!);
        }
        next.push(...cloneBlock(current, i));
        i = end;
      } else if (
        line.lineVisibility === "internal_bundled" &&
        selectedClientIds.has(line.clientId) &&
        !selectedClientIds.has(resolveLineParentKey(line) ?? "")
      ) {
        next.push({ ...line, id: null, clientId: makeClientId() });
      }
    }
    replace(next);
    setSelectedClientIds(new Set());
    pushExternalSync(next, true);
  }, [readOnly, selectedClientIds, form, cloneBlock, replace, pushExternalSync]);

  const handleBulkDelete = useCallback(() => {
    if (readOnly || selectedClientIds.size === 0) return;
    const current = form.getValues("lines");
    const deletedParentIds = new Set<string>();
    for (const l of current) {
      if (l.lineVisibility === "customer" && selectedClientIds.has(l.clientId)) {
        deletedParentIds.add(l.clientId);
        if (l.id) deletedParentIds.add(l.id);
      }
    }
    const next = current.filter((l) => {
      if (selectedClientIds.has(l.clientId)) return false;
      if (l.lineVisibility === "internal_bundled") {
        const pKey = resolveLineParentKey(l);
        if (pKey && deletedParentIds.has(pKey)) return false;
      }
      return true;
    });
    replace(next);
    setSelectedClientIds(new Set());
    pushExternalSync(next, true);
  }, [readOnly, selectedClientIds, form, replace, pushExternalSync]);

  const handleBulkMoveSection = useCallback(
    (targetSec: string) => {
      if (readOnly || !targetSec.trim() || selectedClientIds.size === 0) return;
      const trimmed = targetSec.trim();
      const targetKey = normalizeSectionKey(trimmed);
      let nextSections = displaySections;
      if (!displaySections.some((s) => normalizeSectionKey(s) === targetKey)) {
        nextSections = [...displaySections, trimmed];
        setOrderedSections(nextSections);
        setSectionOrderDirty(true);
      }
      const current = form.getValues("lines");
      const movedParentKeys = new Set<string>();
      for (const l of current) {
        if (l.lineVisibility === "customer" && selectedClientIds.has(l.clientId)) {
          movedParentKeys.add(l.clientId);
          if (l.id) movedParentKeys.add(l.id);
        }
      }
      const next = current.map((l) => {
        const pKey = resolveLineParentKey(l);
        const matches =
          selectedClientIds.has(l.clientId) ||
          (l.lineVisibility === "internal_bundled" && pKey && movedParentKeys.has(pKey));
        return matches ? { ...l, section: trimmed } : l;
      });
      replace(next);
      setSelectedClientIds(new Set());
      setBulkMoveSection("");
      pushExternalSync(next, true, nextSections);
    },
    [readOnly, selectedClientIds, displaySections, form, replace, pushExternalSync],
  );

  const handleBulkSetQuantity = useCallback(() => {
    if (readOnly || selectedClientIds.size === 0) return;
    const raw = bulkQtyInput.trim();
    const num = Number(raw);
    if (!/^\d{1,14}(?:\.\d{1,4})?$/.test(raw) || !Number.isFinite(num) || num <= 0) return;
    const current = form.getValues("lines");
    const next = current.map((l) => {
      if (!selectedClientIds.has(l.clientId)) return l;
      const q = !l.allowFractional && !Number.isInteger(num) ? String(Math.max(1, Math.ceil(num))) : raw;
      return { ...l, quantity: q };
    });
    replace(next);
    setBulkQtyInput("");
    setSelectedClientIds(new Set());
    pushExternalSync(next, true);
  }, [readOnly, selectedClientIds, bulkQtyInput, form, replace, pushExternalSync]);

  const handleSortSectionRows = useCallback(
    (sectionName: string, mode: "code" | "name") => {
      if (readOnly || hasActiveFilter) return;
      const secKey = normalizeSectionKey(sectionName);
      const current = form.getValues("lines");
      const before: InlineBoqLineValue[] = [];
      const inSecBlocks: Array<{ parent: InlineBoqLineValue; block: InlineBoqLineValue[] }> = [];
      const after: InlineBoqLineValue[] = [];
      let seenSec = false;

      for (let i = 0; i < current.length; i++) {
        const line = current[i]!;
        if (normalizeSectionKey(line.section || "General") === secKey) {
          seenSec = true;
          if (line.lineVisibility === "customer") {
            const end = computeGroupEndIndex(current, i);
            inSecBlocks.push({ parent: line, block: current.slice(i, end + 1) });
            i = end;
          } else {
            inSecBlocks.push({ parent: line, block: [line] });
          }
        } else if (!seenSec) {
          before.push(line);
        } else {
          after.push(line);
        }
      }

      inSecBlocks.sort((a, b) =>
        mode === "code"
          ? a.parent.itemCode.localeCompare(b.parent.itemCode)
          : a.parent.itemName.localeCompare(b.parent.itemName),
      );
      const next = [...before, ...inSecBlocks.flatMap((b) => b.block), ...after];
      replace(next);
      pushExternalSync(next, true);
    },
    [readOnly, hasActiveFilter, form, replace, pushExternalSync],
  );

  const parentCount = useMemo(
    () => watchedLines.filter((l) => l.lineVisibility !== "internal_bundled").length,
    [watchedLines],
  );
  const bundledCount = watchedLines.length - parentCount;

  const categorySuggestions = useMemo(() => {
    const existingKeys = new Set(displaySections.map((s) => normalizeSectionKey(s)));
    const catNames = (availableCategories ?? []).map((c) => c.name);
    const merged = [...catNames, ...sections];
    const seen = new Set<string>();
    return merged.filter((name) => {
      const key = normalizeSectionKey(name);
      if (!key || existingKeys.has(key) || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [availableCategories, sections, displaySections]);

  return (
    <div ref={containerRef} onKeyDown={handleContainerKeyDown} className="space-y-3">
      {/* Toolbar & Filters */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/30 p-2.5">
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[260px]">
          <div className="relative min-w-[190px] flex-1 max-w-xs">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
            <Input
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Filter rows by code, name, spec, note…"
              className="h-8 pl-8 pr-7 text-xs bg-background"
            />
            {searchTerm && (
              <button
                type="button"
                aria-label="Clear row search"
                onClick={() => setSearchTerm("")}
                className="absolute right-2 top-2 text-muted-foreground hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <Select value={sectionFilter} onValueChange={setSectionFilter}>
            <SelectTrigger className="h-8 w-[160px] text-xs bg-background">
              <SelectValue placeholder="All sections" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__all__">All sections ({displaySections.length})</SelectItem>
              {displaySections.map((sec, idx) => (
                <SelectItem key={sec} value={sec}>
                  {toSectionLetter(idx)}. {sec}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select
            value={visibilityFilter}
            onValueChange={(v) => setVisibilityFilter(v as "all" | BoqLineVisibility)}
          >
            <SelectTrigger className="h-8 w-[150px] text-xs bg-background">
              <SelectValue placeholder="Scope visibility" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All rows ({watchedLines.length})</SelectItem>
              <SelectItem value="customer">Customer Scope ({parentCount})</SelectItem>
              <SelectItem value="internal_bundled">Bundled ({bundledCount})</SelectItem>
            </SelectContent>
          </Select>

          {displaySections.length > 1 && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-8 text-xs"
              onClick={() => {
                if (collapsedSections.size >= displaySections.length) {
                  setCollapsedSections(new Set());
                } else {
                  setCollapsedSections(new Set(displaySections.map((s) => normalizeSectionKey(s))));
                }
              }}
            >
              {collapsedSections.size >= displaySections.length ? "Expand All" : "Collapse All"}
            </Button>
          )}

          {!readOnly && (invalidQtyCount > 0 || onlyInvalidQty) && (
            <Button
              type="button"
              size="sm"
              variant={onlyInvalidQty ? "destructive" : "outline"}
              className="h-8 text-xs"
              onClick={() => setOnlyInvalidQty((prev) => !prev)}
            >
              {onlyInvalidQty ? "Show All" : `${invalidQtyCount} Qty Issue${invalidQtyCount === 1 ? "" : "s"}`}
            </Button>
          )}
        </div>

        {!readOnly && (
          <div className="flex flex-wrap items-center gap-1.5">
            <Popover open={addSectionOpen} onOpenChange={setAddSectionOpen}>
              <PopoverTrigger asChild>
                <Button type="button" size="sm" variant="outline" className="h-8 text-xs">
                  <FolderPlus className="mr-1.5 h-3.5 w-3.5" />
                  + Add Section
                </Button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-72 p-3 space-y-2.5">
                <div className="space-y-1">
                  <p className="text-xs font-medium">Add Section Card</p>
                  <p className="text-[11px] text-muted-foreground">
                    Pick a master category or enter a custom section title.
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <Input
                    value={newSectionInput}
                    onChange={(e) => setNewSectionInput(e.target.value)}
                    placeholder="Custom section name…"
                    className="h-8 text-xs flex-1"
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && newSectionInput.trim()) {
                        e.preventDefault();
                        handleAddSection(newSectionInput);
                      }
                    }}
                  />
                  <Button
                    type="button"
                    size="sm"
                    className="h-8 px-2.5 text-xs"
                    disabled={!newSectionInput.trim()}
                    onClick={() => handleAddSection(newSectionInput)}
                  >
                    Add
                  </Button>
                </div>
                {categorySuggestions.length > 0 && (
                  <div className="space-y-1 pt-1 border-t">
                    <p className="text-[11px] font-medium text-muted-foreground">Available Categories</p>
                    <div className="max-h-40 overflow-y-auto space-y-1">
                      {categorySuggestions.map((catName) => (
                        <button
                          key={catName}
                          type="button"
                          onClick={() => handleAddSection(catName)}
                          className="w-full rounded px-2 py-1 text-left text-xs hover:bg-muted flex items-center justify-between"
                        >
                          <span className="truncate">{catName}</span>
                          <Plus className="h-3 w-3 text-muted-foreground shrink-0" />
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </PopoverContent>
            </Popover>

            {showSaveButton && onSave && (
              <Button
                type="button"
                size="sm"
                className="h-8 text-xs"
                disabled={isSaving || !isDirty || watchedLines.length === 0}
                onClick={() => void handleSave()}
              >
                <Save className="mr-1.5 h-3.5 w-3.5" />
                {isSaving ? "Saving…" : saveLabel}
              </Button>
            )}
          </div>
        )}
      </div>

      {/* Inline Copy-on-Add Kit Banner */}
      {!readOnly && kitPrompt && (
        <Alert className="border-primary/40 bg-primary/[0.04]">
          <Sparkles className="h-4 w-4 text-primary" />
          <AlertDescription className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span>
              <strong>{kitPrompt.parentItemCode}</strong> ({kitPrompt.parentItemName}) has{" "}
              <strong>{kitPrompt.accessories.length}</strong> default bundled{" "}
              {kitPrompt.accessories.length === 1 ? "accessory" : "accessories"} configured. Add them under this line?
            </span>
            <div className="flex items-center gap-1.5">
              <Button type="button" size="sm" className="h-7 text-xs" onClick={handleApplyKitAccessories}>
                <PackagePlus className="mr-1 h-3.5 w-3.5" />
                Add Accessories
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 text-xs"
                onClick={() => setKitPrompt(null)}
              >
                Skip
              </Button>
            </div>
          </AlertDescription>
        </Alert>
      )}

      {/* Bulk Selection Action Bar */}
      {!readOnly && selectedClientIds.size > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary/40 bg-primary/5 px-3 py-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <Badge className="font-mono text-xs">{selectedClientIds.size} selected</Badge>
            <div className="flex items-center gap-1.5">
              <Select
                value={bulkMoveSection}
                onValueChange={(sec) => handleBulkMoveSection(sec)}
              >
                <SelectTrigger className="h-7 w-40 bg-background text-xs">
                  <SelectValue placeholder="Move to section…" />
                </SelectTrigger>
                <SelectContent>
                  {displaySections.map((sec) => (
                    <SelectItem key={sec} value={sec}>
                      {sec}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-center gap-1">
              <Input
                value={bulkQtyInput}
                inputMode="decimal"
                placeholder="Set qty"
                onChange={(e) => setBulkQtyInput(e.target.value)}
                className="h-7 w-20 bg-background text-right font-mono text-xs"
              />
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 px-2 text-xs"
                disabled={!bulkQtyInput.trim() || Number(bulkQtyInput) <= 0}
                onClick={handleBulkSetQuantity}
              >
                Apply Qty
              </Button>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 gap-1 px-2 text-xs"
              onClick={handleBulkDuplicate}
            >
              <CopyPlus className="h-3.5 w-3.5" />
              Duplicate
            </Button>
            <Button
              type="button"
              size="sm"
              variant="destructive"
              className="h-7 gap-1 px-2 text-xs"
              onClick={handleBulkDelete}
            >
              <Trash2 className="h-3.5 w-3.5" />
              Delete Selected
            </Button>
          </div>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 px-2 text-xs text-muted-foreground"
            onClick={() => setSelectedClientIds(new Set())}
          >
            Clear Selection
          </Button>
        </div>
      )}

      {/* Reorderable Section Cards */}
      {displaySections.length === 0 ? (
        <div className="rounded-lg border border-dashed bg-card p-8 text-center space-y-3">
          <p className="text-xs text-muted-foreground">{emptyHint}</p>
          {!readOnly && (
            <div className="flex justify-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => handleAddBlankParentRow(defaultSection || "General")}
              >
                <Plus className="mr-1 h-3.5 w-3.5" />
                + Add Item in {defaultSection || "General"}
              </Button>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {displaySections.map((secName, secIdx) => {
            const secKey = normalizeSectionKey(secName);
            if (sectionFilter !== "__all__" && normalizeSectionKey(sectionFilter) !== secKey) {
              return null;
            }
            const secLetter = toSectionLetter(secIdx);
            const allIndicesInSection: number[] = [];
            watchedLines.forEach((l, idx) => {
              if (normalizeSectionKey(l.section || "General") === secKey) {
                allIndicesInSection.push(idx);
              }
            });
            const visibleIndicesInSection = allIndicesInSection.filter((idx) =>
              visibleIndicesSet.has(idx),
            );
            const sectionCustomerLines = allIndicesInSection
              .map((idx) => watchedLines[idx]!)
              .filter((l) => l.lineVisibility !== "internal_bundled");
            const variantLabels = computeVariantGroupLabels(sectionCustomerLines);
            const groupedFamilyCount = new Set(
              sectionCustomerLines
                .filter((l) => variantLabels.has(l.clientId))
                .map((l) => l.familyId),
            ).size;
            const isRenaming = renamingSectionKey === secKey;
            const isConfirmingDelete = confirmDeleteSectionKey === secKey;
            const isCollapsed = collapsedSections.has(secKey) && !hasActiveFilter;
            const visibleClientIdsInSec = visibleIndicesInSection
              .map((idx) => watchedLines[idx]?.clientId)
              .filter((cid): cid is string => Boolean(cid));
            const allSectionSelected =
              visibleClientIdsInSec.length > 0 &&
              visibleClientIdsInSec.every((cid) => selectedClientIds.has(cid));

            return (
              <div
                key={secKey || secIdx}
                draggable={!readOnly && !hasActiveFilter && !isRenaming}
                onDragStart={() => setDragSectionIdx(secIdx)}
                onDragOver={(e) => {
                  if (!readOnly && !hasActiveFilter && dragSectionIdx !== null) e.preventDefault();
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  if (!readOnly && !hasActiveFilter && dragSectionIdx !== null) {
                    handleDropSection(secIdx);
                  }
                }}
                className="rounded-lg border bg-card overflow-hidden shadow-xs"
              >
                {/* Section Card Header */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/45 px-3 py-2">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    {!readOnly && !hasActiveFilter && (
                      <GripVertical className="h-4 w-4 shrink-0 cursor-grab text-muted-foreground/70" />
                    )}
                    <button
                      type="button"
                      aria-label={`${isCollapsed ? "Expand" : "Collapse"} section ${secName}`}
                      className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                      onClick={() => {
                        setCollapsedSections((prev) => {
                          const next = new Set(prev);
                          if (next.has(secKey)) next.delete(secKey);
                          else next.add(secKey);
                          return next;
                        });
                      }}
                    >
                      {isCollapsed ? (
                        <ChevronRight className="h-4 w-4" />
                      ) : (
                        <ChevronDown className="h-4 w-4" />
                      )}
                    </button>
                    <Badge className="font-mono text-xs px-2 py-0.5">{secLetter}</Badge>
                    {isRenaming ? (
                      <div className="flex items-center gap-1.5">
                        <Input
                          value={renameValue}
                          autoFocus
                          onChange={(e) => setRenameValue(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              handleRenameSection(secName, renameValue);
                            } else if (e.key === "Escape") {
                              setRenamingSectionKey(null);
                            }
                          }}
                          className="h-7 w-48 text-xs bg-background"
                        />
                        <Button
                          type="button"
                          size="sm"
                          className="h-7 px-2 text-xs"
                          onClick={() => handleRenameSection(secName, renameValue)}
                        >
                          Save
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2 text-xs"
                          onClick={() => setRenamingSectionKey(null)}
                        >
                          Cancel
                        </Button>
                      </div>
                    ) : (
                      <span className="font-semibold text-sm truncate">{secName}</span>
                    )}
                    <Badge variant="outline" className="text-[11px] font-normal">
                      {sectionCustomerLines.length} item{sectionCustomerLines.length === 1 ? "" : "s"}
                    </Badge>
                    {groupedFamilyCount > 0 && (
                      <Badge variant="secondary" className="h-5 gap-1 px-1.5 text-[10px]">
                        <Layers className="h-3 w-3" />
                        {groupedFamilyCount} PDF variant group{groupedFamilyCount === 1 ? "" : "s"}
                      </Badge>
                    )}
                  </div>

                  {!readOnly && (
                    <div className="flex items-center gap-1">
                      {!hasActiveFilter && sectionCustomerLines.length > 1 && (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-7 px-1.5 text-[11px] text-muted-foreground"
                          title={`Sort items in ${secName} by item name`}
                          onClick={() => handleSortSectionRows(secName, "name")}
                        >
                          <ArrowUpDown className="mr-1 h-3 w-3" />
                          A–Z
                        </Button>
                      )}
                      {!isRenaming && (
                        <Button
                          type="button"
                          size="icon-sm"
                          variant="ghost"
                          title="Rename section"
                          aria-label={`Rename section ${secName}`}
                          onClick={() => {
                            setRenamingSectionKey(secKey);
                            setRenameValue(secName);
                          }}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                      )}
                      <Button
                        type="button"
                        size="icon-sm"
                        variant="ghost"
                        disabled={hasActiveFilter || secIdx === 0}
                        title="Move section up"
                        aria-label={`Move section ${secName} up`}
                        onClick={() => handleMoveSection(secIdx, -1)}
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        type="button"
                        size="icon-sm"
                        variant="ghost"
                        disabled={hasActiveFilter || secIdx === displaySections.length - 1}
                        title="Move section down"
                        aria-label={`Move section ${secName} down`}
                        onClick={() => handleMoveSection(secIdx, 1)}
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </Button>
                      {isConfirmingDelete ? (
                        <div className="flex items-center gap-1 rounded border bg-background px-1.5 py-0.5">
                          <span className="text-[11px] text-destructive">Delete {allIndicesInSection.length} row(s)?</span>
                          <Button
                            type="button"
                            size="sm"
                            variant="destructive"
                            className="h-6 px-2 text-[11px]"
                            onClick={() => handleDeleteSection(secName)}
                          >
                            Confirm
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="h-6 px-1.5 text-[11px]"
                            onClick={() => setConfirmDeleteSectionKey(null)}
                          >
                            No
                          </Button>
                        </div>
                      ) : (
                        <Button
                          type="button"
                          size="icon-sm"
                          variant="ghost"
                          title="Delete section"
                          aria-label={`Delete section ${secName}`}
                          onClick={() => {
                            if (allIndicesInSection.length === 0) {
                              handleDeleteSection(secName);
                            } else {
                              setConfirmDeleteSectionKey(secKey);
                            }
                          }}
                        >
                          <Trash2 className="h-3.5 w-3.5 text-destructive" />
                        </Button>
                      )}
                    </div>
                  )}
                </div>

                {/* Section Card Body (Rows inside this section) */}
                {!isCollapsed && (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader className="bg-muted/20 border-b">
                      <TableRow className="hover:bg-transparent">
                        {!readOnly && (
                          <TableHead className="w-9 px-2.5 text-center">
                            <Checkbox
                              checked={allSectionSelected}
                              disabled={visibleClientIdsInSec.length === 0}
                              aria-label={`Select all rows in ${secName}`}
                              onCheckedChange={(checked) =>
                                handleToggleSelectSection(visibleClientIdsInSec, Boolean(checked))
                              }
                            />
                          </TableHead>
                        )}
                        <TableHead className="w-16 text-center text-xs font-semibold">#</TableHead>
                        <TableHead className="w-32 text-xs font-semibold">Visibility</TableHead>
                        <TableHead className="min-w-[240px] text-xs font-semibold">Catalog Item</TableHead>
                        <TableHead className="min-w-[160px] text-xs font-semibold">Spec / UoM</TableHead>
                        <TableHead className="w-32 text-right text-xs font-semibold">Quantity</TableHead>
                        {!readOnly && <TableHead className="w-44 text-right text-xs font-semibold">Actions</TableHead>}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {visibleIndicesInSection.length === 0 ? (
                        <TableRow>
                          <TableCell colSpan={readOnly ? 5 : 7} className="h-16 text-center text-xs text-muted-foreground">
                            {allIndicesInSection.length === 0
                              ? `No items in "${secName}" yet. Click + Add Item below.`
                              : "No rows in this section match the current filter."}
                          </TableCell>
                        </TableRow>
                      ) : (
                        visibleIndicesInSection.map((rowIdx, posInSec) => {
                          const field = fields[rowIdx];
                          const rowData = watchedLines[rowIdx];
                          if (!field || !rowData) return null;
                          const isChild = rowData.lineVisibility === "internal_bundled";
                          const firstCustomerInSec = allIndicesInSection.find(
                            (i) => watchedLines[i]?.lineVisibility === "customer",
                          );
                          const lastCustomerInSec = [...allIndicesInSection]
                            .reverse()
                            .find((i) => watchedLines[i]?.lineVisibility === "customer");

                          const canMoveUp =
                            !hasActiveFilter &&
                            (isChild
                              ? rowIdx > 0 &&
                                watchedLines[rowIdx - 1]?.lineVisibility === "internal_bundled" &&
                                resolveLineParentKey(watchedLines[rowIdx - 1]!) === resolveLineParentKey(rowData)
                              : firstCustomerInSec !== undefined && rowIdx > firstCustomerInSec);

                          const canMoveDown =
                            !hasActiveFilter &&
                            (isChild
                              ? rowIdx < watchedLines.length - 1 &&
                                watchedLines[rowIdx + 1]?.lineVisibility === "internal_bundled" &&
                                resolveLineParentKey(watchedLines[rowIdx + 1]!) === resolveLineParentKey(rowData)
                              : lastCustomerInSec !== undefined && rowIdx < lastCustomerInSec);

      const variantInfo = variantLabels.get(rowData.clientId);
                          const pdfVariantBadge = variantInfo ? `PDF: ${variantInfo.subLabel}` : undefined;
                          const matchedCatItem = rowData.itemId ? catalogById.get(rowData.itemId) : undefined;
                          const effectiveFamilyId = rowData.familyId ?? matchedCatItem?.familyId ?? null;
                          const rowConfigFamily =
                            activeVariantConfig?.rowClientId === rowData.clientId
                              ? activeVariantConfig.family
                              : effectiveFamilyId
                                ? configurableFamilyById.get(effectiveFamilyId)
                                : undefined;
                          const isConfiguratorOpen =
                            activeVariantConfig?.rowClientId === rowData.clientId;

                          return (
                            <InlineBoqGridRow
                              key={field.fieldKey}
                              field={field}
                              index={rowIdx}
                              displayNumber={displayNumbers[rowIdx] ?? String(rowIdx + 1)}
                              pdfVariantBadge={pdfVariantBadge}
                              control={form.control}
                              rowData={rowData}
                              rowErrors={form.formState.errors.lines?.[rowIdx]}
                              catalogItems={effectiveCatalogItems}
                              configurableFamilies={configurableFamilies}
                              configurableFamily={rowConfigFamily}
                              specsLocked={specsLocked}
                              boqStatus={boqStatus}
                              isConfiguratorOpen={isConfiguratorOpen}
                              canReactivateInactive={canReactivateInactive}
                              readOnly={readOnly}
                              canDrag={!hasActiveFilter}
                              isNoteOpen={expandedNotes.has(rowData.clientId)}
                              isSelected={selectedClientIds.has(rowData.clientId)}
                              shouldFocusCombobox={focusClientId === rowData.clientId}
                              isLastInSection={posInSec === visibleIndicesInSection.length - 1}
                              canMoveUp={canMoveUp}
                              canMoveDown={canMoveDown}
                              onDragStartRow={setDragIndex}
                              onDropRow={handleDropRow}
                              onToggleSelect={handleToggleSelectRow}
                              onDuplicateRow={handleDuplicateRow}
                              onSelectCatalogItem={handleSelectCatalogItem}
                              onOpenConfigurator={(clientId, fam) =>
                                setActiveVariantConfig({ rowClientId: clientId, family: fam })
                              }
                              onCloseConfigurator={() => setActiveVariantConfig(null)}
                              onApplyConfiguredVariant={(idx, resolvedItem) => {
                                setResolvedVariantCache((prev) =>
                                  prev.some((x) => x.id === resolvedItem.id) ? prev : [resolvedItem, ...prev],
                                );
                                handleSelectCatalogItem(idx, resolvedItem);
                                setActiveVariantConfig(null);
                              }}
                              onMoveRow={handleMoveRow}
                              onAddAccessory={handleAddAccessory}
                              onToggleNotes={handleToggleNotes}
                              onRemoveRow={handleRemoveRow}
                              onQtyEnter={handleQtyEnter}
                              onResolveDraftLine={onResolveDraftLine}
                            />
                          );
                        })
                      )}
                    </TableBody>
                  </Table>
                </div>
                )}

                {/* Section Card Footer */}
                {!readOnly && (
                  <div className="border-t bg-muted/15 px-3 py-2 flex items-center justify-between gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 text-xs"
                      onClick={() => handleAddBlankParentRow(secName)}
                    >
                      <Plus className="mr-1 h-3.5 w-3.5" />
                      Add Item to {secLetter}
                    </Button>
                    {groupedFamilyCount > 0 && (
                      <span className="text-[11px] text-muted-foreground">
                        Items marked <span className="font-mono">PDF: a, b</span> will render as a single grouped specification in PDF.
                      </span>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {!readOnly && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
          <div className="flex flex-wrap items-center gap-3">
            <span>{displaySections.length} section(s)</span>
            <span>{parentCount} customer item(s)</span>
            <span>{bundledCount} bundled accessory line(s)</span>
            <span>
              Shortcuts: <kbd className="rounded border px-1 py-0.5 font-mono text-[10px]">Enter</kbd> next/new row ·{" "}
              <kbd className="rounded border px-1 py-0.5 font-mono text-[10px]">Alt+A</kbd> add accessory
              {onSave ? (
                <>
                  {" "}
                  · <kbd className="rounded border px-1 py-0.5 font-mono text-[10px]">Ctrl+S</kbd> save
                </>
              ) : null}
            </span>
          </div>
          {isDirty && <span className="font-medium text-amber-600">Unsaved inline edits</span>}
        </div>
      )}
    </div>
  );
}
