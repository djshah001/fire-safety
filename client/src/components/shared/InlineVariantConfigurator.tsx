import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  X,
} from "lucide-react";
import { toast } from "sonner";

import { getApiErrorMessage } from "@/api/client";
import type {
  BoqCatalogItem,
  ConfigurableFamilyInfo,
  ConfigurableFamilySpecification,
} from "@/api/engineering";
import {
  matchFamilyVariant,
  reactivateMasterItem,
  resolveFamilyVariant,
  type ResolvedVariantItem,
  type VariantMatchResult,
  type VariantSpecInputValue,
} from "@/api/masters";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

/**
 * Accepts empty strings, integers, or partial decimals (`"80."`, `".5"`) during typing
 * so users never hit cursor jumps, spinner buttons, or scroll-wheel changes.
 */
export function sanitizeDecimalInput(raw: string): string | null {
  if (raw === "") return "";
  if (/^\d*(?:\.\d*)?$/.test(raw)) return raw;
  return null;
}

export function isValidPositiveSpecDecimal(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || !/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(trimmed)) return false;
  const n = Number(trimmed);
  return Number.isFinite(n) && n > 0;
}

export function parseInitialSpecEntry(
  raw: unknown,
  spec: ConfigurableFamilySpecification,
): { valueText: string; unit: string } {
  const unitOpts =
    spec.unitOptionsJsonb && spec.unitOptionsJsonb.length > 0
      ? spec.unitOptionsJsonb.map((o) => o.unit)
      : spec.unitLabel
        ? [spec.unitLabel]
        : [];
  const defaultUnit = spec.unitLabel || unitOpts[0] || "";

  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
    return { valueText: String(raw), unit: defaultUnit };
  }
  if (typeof raw === "string" && raw.trim()) {
    const match = raw.trim().match(/^(\d+(?:\.\d+)?)\s*(.*)$/);
    if (match) {
      const valueText = match[1]!;
      const rawUnit = match[2]?.trim() || "";
      const matchedOpt = rawUnit
        ? unitOpts.find(
            (u) =>
              u.toLowerCase() === rawUnit.toLowerCase() ||
              u.toLowerCase() === rawUnit.toLowerCase().replace(/³/g, "3"),
          )
        : undefined;
      return { valueText, unit: matchedOpt ?? defaultUnit };
    }
  }
  return { valueText: "", unit: defaultUnit };
}

export function buildVariantSpecsPayload(
  numericSpecs: readonly ConfigurableFamilySpecification[],
  drafts: Record<string, { valueText: string; unit: string }>,
): { valid: boolean; specs: Record<string, VariantSpecInputValue> } {
  const specs: Record<string, VariantSpecInputValue> = {};
  let valid = numericSpecs.length > 0;

  for (const spec of numericSpecs) {
    const entry = drafts[spec.key];
    const valueText = entry?.valueText ?? "";
    const unit = entry?.unit || spec.unitLabel || undefined;
    if (!isValidPositiveSpecDecimal(valueText)) {
      if (spec.isRequired) valid = false;
      continue;
    }
    specs[spec.key] = {
      value: Number(valueText),
      ...(unit ? { unit } : {}),
    };
  }
  return { valid, specs };
}

function formatUnitDisplayLabel(unit: string): string {
  return unit === "m3/hr" ? "m³/hr" : unit;
}

function toBoqCatalogItem(
  item: ResolvedVariantItem,
  family: ConfigurableFamilyInfo,
): BoqCatalogItem {
  return {
    id: item.id,
    code: item.code,
    name: item.name,
    specification: item.specification,
    variantLabel: item.variantLabel,
    itemType: item.itemType,
    defaultBoqVisibility: item.defaultBoqVisibility,
    defaultAccessories: [],
    categoryId: item.categoryId,
    categoryName: item.categoryName,
    familyId: item.familyId ?? family.id,
    familyCode: item.familyCode ?? family.code,
    familyName: item.familyName ?? family.name,
    familyGroupVariantsInDocuments: false,
    familyGroupVariantsInPdf: family.groupVariantsInPdf ?? false,
    specificationValues: Object.fromEntries(
      Object.entries(item.specificationValues ?? {}).map(([k, v]) => [k, String(v)]),
    ),
    familySpecsMeta: (family.specifications ?? []).map((s) => ({
      key: s.key,
      label: s.label,
      unitLabel: s.unitLabel,
      sortOrder: s.sortOrder,
    })),
    unitId: item.unitId,
    unitName: item.unitName,
    unitSymbol: item.unitSymbol,
    allowFractional: item.allowFractional,
  };
}

export interface InlineVariantConfiguratorProps {
  family: ConfigurableFamilyInfo;
  initialSpecValues?: Record<string, string | number | boolean> | null;
  canReactivateInactive?: boolean;
  onApplyItem: (item: BoqCatalogItem) => void;
  onCancel: () => void;
}

export function InlineVariantConfigurator({
  family,
  initialSpecValues,
  canReactivateInactive = false,
  onApplyItem,
  onCancel,
}: InlineVariantConfiguratorProps) {
  const queryClient = useQueryClient();
  const numericSpecs = useMemo(
    () =>
      (family.specifications ?? [])
        .filter((s) => s.valueType === "number")
        .slice()
        .sort((a, b) => a.sortOrder - b.sortOrder),
    [family.specifications],
  );

  const [drafts, setDrafts] = useState<Record<string, { valueText: string; unit: string }>>(() => {
    const out: Record<string, { valueText: string; unit: string }> = {};
    for (const spec of numericSpecs) {
      out[spec.key] = parseInitialSpecEntry(initialSpecValues?.[spec.key], spec);
    }
    return out;
  });

  useEffect(() => {
    const next: Record<string, { valueText: string; unit: string }> = {};
    for (const spec of numericSpecs) {
      next[spec.key] = parseInitialSpecEntry(initialSpecValues?.[spec.key], spec);
    }
    setDrafts(next);
  }, [family.id, initialSpecValues, numericSpecs]);

  const payloadState = useMemo(
    () => buildVariantSpecsPayload(numericSpecs, drafts),
    [numericSpecs, drafts],
  );

  const [matchResult, setMatchResult] = useState<VariantMatchResult | null>(null);
  const [matchLoading, setMatchLoading] = useState(false);
  const [matchError, setMatchError] = useState<string | null>(null);
  const [inactiveOverrideItem, setInactiveOverrideItem] = useState<ResolvedVariantItem | null>(
    null,
  );
  const matchSeqRef = useRef(0);

  useEffect(() => {
    setInactiveOverrideItem(null);
    if (!payloadState.valid) {
      setMatchResult(null);
      setMatchError(null);
      setMatchLoading(false);
      return;
    }

    const seq = ++matchSeqRef.current;
    const controller = new AbortController();
    setMatchLoading(true);
    setMatchError(null);

    const timer = window.setTimeout(() => {
      void matchFamilyVariant(family.id, payloadState.specs, controller.signal)
        .then((res) => {
          if (matchSeqRef.current !== seq) return;
          setMatchResult(res);
          setMatchLoading(false);
        })
        .catch((err) => {
          if (controller.signal.aborted || matchSeqRef.current !== seq) return;
          setMatchError(getApiErrorMessage(err));
          setMatchResult(null);
          setMatchLoading(false);
        });
    }, 250);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [family.id, payloadState]);

  const resolveMutation = useMutation({
    mutationFn: async () => {
      if (!payloadState.valid) {
        throw new Error("Enter positive values for all required specifications.");
      }
      return resolveFamilyVariant(family.id, payloadState.specs);
    },
    async onSuccess(res) {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["engineering"] }),
        queryClient.invalidateQueries({ queryKey: ["masters", "items"] }),
      ]);
      const catalogItem = toBoqCatalogItem(res.item, family);
      onApplyItem(catalogItem);
      toast.success(
        res.created
          ? `Created & bound ${res.item.code} (Rate needed in Costing).`
          : `Bound existing variant ${res.item.code}.`,
      );
    },
    onError(error: unknown) {
      const responseData = (
        error as {
          response?: {
            status?: number;
            data?: { error?: { code?: string; details?: { item?: ResolvedVariantItem } } };
          };
        }
      )?.response;
      if (
        responseData?.status === 409 &&
        responseData.data?.error?.code === "VARIANT_INACTIVE" &&
        responseData.data.error.details?.item
      ) {
        setInactiveOverrideItem(responseData.data.error.details.item);
      }
      toast.error(getApiErrorMessage(error));
    },
  });

  const reactivateMutation = useMutation({
    mutationFn: async (inactiveItem: ResolvedVariantItem) => {
      await reactivateMasterItem(inactiveItem.id, inactiveItem.rowVersion);
      return resolveFamilyVariant(family.id, payloadState.specs);
    },
    async onSuccess(res) {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["engineering"] }),
        queryClient.invalidateQueries({ queryKey: ["masters", "items"] }),
      ]);
      onApplyItem(toBoqCatalogItem(res.item, family));
      toast.success(`Reactivated & bound ${res.item.code}.`);
    },
    onError(error) {
      toast.error(getApiErrorMessage(error));
    },
  });

  const inactiveItem =
    inactiveOverrideItem ??
    (matchResult?.status === "inactive_match" ? (matchResult.item ?? null) : null);

  return (
    <div
      className="rounded-lg border border-primary/30 bg-primary/[0.03] p-3 space-y-2.5"
      data-testid="inline-variant-configurator"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <SlidersHorizontal className="h-3.5 w-3.5 text-primary" />
          <span className="text-xs font-semibold text-foreground">
            Configure {family.name}
          </span>
          {family.variantCodePrefix && (
            <Badge variant="outline" className="h-4 px-1.5 font-mono text-[10px]">
              {family.variantCodePrefix}-*
            </Badge>
          )}
        </div>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-6 px-2 text-xs"
          onClick={onCancel}
        >
          <X className="mr-1 h-3 w-3" />
          Close
        </Button>
      </div>

      {/* Numeric Spec Inputs — strictly type="text" + inputMode="decimal" (no number spinners) */}
      <div className="grid gap-2.5 sm:grid-cols-3">
        {numericSpecs.map((spec) => {
          const entry = drafts[spec.key] ?? {
            valueText: "",
            unit: spec.unitLabel || "",
          };
          const unitOptions =
            spec.unitOptionsJsonb && spec.unitOptionsJsonb.length > 0
              ? spec.unitOptionsJsonb.map((o) => o.unit)
              : spec.unitLabel
                ? [spec.unitLabel]
                : [];
          const hasInput = entry.valueText.trim().length > 0;
          const isValid = isValidPositiveSpecDecimal(entry.valueText);

          return (
            <div key={spec.key} className="space-y-1">
              <div className="flex items-center justify-between gap-1">
                <Label
                  htmlFor={`var-spec-${family.id}-${spec.key}`}
                  className="text-[11px] font-medium"
                >
                  {spec.label}
                  {spec.isRequired && <span className="text-destructive ml-0.5">*</span>}
                </Label>
                {unitOptions.length > 1 && (
                  <div className="inline-flex rounded-md border bg-background p-0.5">
                    {unitOptions.map((u) => {
                      const active = entry.unit.toLowerCase() === u.toLowerCase();
                      return (
                        <button
                          key={u}
                          type="button"
                          onClick={() =>
                            setDrafts((prev) => ({
                              ...prev,
                              [spec.key]: {
                                valueText: entry.valueText,
                                unit: u,
                              },
                            }))
                          }
                          className={cn(
                            "rounded px-1.5 py-0.5 text-[10px] font-medium transition-colors",
                            active
                              ? "bg-primary text-primary-foreground"
                              : "text-muted-foreground hover:text-foreground",
                          )}
                        >
                          {formatUnitDisplayLabel(u)}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
              <div className="relative flex items-center">
                <Input
                  id={`var-spec-${family.id}-${spec.key}`}
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  placeholder={`Enter ${spec.label.toLowerCase()}`}
                  value={entry.valueText}
                  onChange={(e) => {
                    const sanitized = sanitizeDecimalInput(e.target.value);
                    if (sanitized === null) return;
                    setDrafts((prev) => ({
                      ...prev,
                      [spec.key]: {
                        valueText: sanitized,
                        unit: entry.unit,
                      },
                    }));
                  }}
                  className={cn(
                    "h-8 bg-background pr-14 font-mono text-xs tabular-nums",
                    hasInput && !isValid && "border-destructive focus-visible:ring-destructive",
                  )}
                />
                {entry.unit && (
                  <span className="pointer-events-none absolute right-2.5 text-[10px] font-medium text-muted-foreground">
                    {formatUnitDisplayLabel(entry.unit)}
                  </span>
                )}
              </div>
              {hasInput && !isValid && (
                <p className="text-[10px] text-destructive">Must be greater than 0.</p>
              )}
            </div>
          );
        })}
      </div>

      {/* Live Preview & Action Banner */}
      {!payloadState.valid ? (
        <p className="text-[11px] text-muted-foreground">
          Enter positive values for {numericSpecs.map((s) => s.label).join(", ")} to check catalogue matches.
        </p>
      ) : matchLoading ? (
        <div className="flex items-center gap-2 rounded-md border bg-background px-3 py-2 text-xs text-muted-foreground">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
          <span>Checking existing catalogue SKUs…</span>
        </div>
      ) : matchError ? (
        <div className="flex items-center justify-between gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive">
          <span>{matchError}</span>
        </div>
      ) : inactiveItem ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs">
          <div className="flex items-start gap-2 min-w-0">
            <AlertTriangle className="h-4 w-4 shrink-0 text-destructive mt-0.5" />
            <div className="min-w-0">
              <p className="font-semibold text-destructive">
                Inactive match: {inactiveItem.code} — {inactiveItem.name}
              </p>
              <p className="text-[11px] text-destructive/90">
                {canReactivateInactive
                  ? "Duplicate creation is blocked while this SKU is inactive. Reactivate it to bind."
                  : `Contact an Item Master Admin to reactivate ${inactiveItem.code}.`}
              </p>
            </div>
          </div>
          {canReactivateInactive && (
            <Button
              type="button"
              size="sm"
              variant="destructive"
              className="h-7 text-xs shrink-0"
              disabled={reactivateMutation.isPending}
              onClick={() => reactivateMutation.mutate(inactiveItem)}
            >
              {reactivateMutation.isPending ? (
                <Loader2 className="mr-1 h-3 w-3 animate-spin" />
              ) : (
                <RefreshCw className="mr-1 h-3 w-3" />
              )}
              Reactivate &amp; Bind
            </Button>
          )}
        </div>
      ) : matchResult?.status === "exact_match" && matchResult.item ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs">
          <div className="flex items-start gap-2 min-w-0">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700 dark:text-emerald-400 mt-0.5" />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-semibold text-emerald-800 dark:text-emerald-300">
                  Matches {matchResult.item.code}
                </span>
                <Badge
                  variant="outline"
                  className={cn(
                    "h-4 px-1.5 text-[10px]",
                    matchResult.item.hasRates
                      ? "border-emerald-500/40 text-emerald-700 dark:text-emerald-300"
                      : "border-amber-500/40 text-amber-700 dark:text-amber-300",
                  )}
                >
                  {matchResult.item.hasRates
                    ? `Rates configured (${matchResult.item.rateCount})`
                    : "Rate needed in Costing"}
                </Badge>
              </div>
              <p className="truncate text-[11px] text-emerald-900/80 dark:text-emerald-200/80">
                {matchResult.item.name}
              </p>
            </div>
          </div>
          <Button
            type="button"
            size="sm"
            className="h-7 bg-emerald-600 hover:bg-emerald-700 text-white text-xs shrink-0"
            onClick={() => onApplyItem(toBoqCatalogItem(matchResult.item!, family))}
          >
            Use Existing SKU
          </Button>
        </div>
      ) : matchResult?.status === "new_variant" ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs">
          <div className="flex items-start gap-2 min-w-0">
            <Sparkles className="h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400 mt-0.5" />
            <div className="min-w-0">
              <p className="font-semibold text-amber-900 dark:text-amber-200">
                New variant: {matchResult.previewCode} · Rate needed in Costing
              </p>
              <p className="truncate text-[11px] text-amber-900/80 dark:text-amber-200/80">
                {matchResult.previewName}
              </p>
            </div>
          </div>
          <Button
            type="button"
            size="sm"
            className="h-7 text-xs shrink-0"
            disabled={resolveMutation.isPending}
            onClick={() => resolveMutation.mutate()}
          >
            {resolveMutation.isPending && (
              <Loader2 className="mr-1 h-3 w-3 animate-spin" />
            )}
            Create &amp; Bind Variant
          </Button>
        </div>
      ) : null}
    </div>
  );
}
