import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertCircle,
  ArrowUpRight,
  Boxes,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Loader2,
  Lock,
  Plus,
  Search,
  Sparkles,
  Warehouse,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { Link, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { z } from "zod";
import type { CurrentUser } from "@/api/auth";
import { getApiErrorMessage } from "@/api/client";
import {
  createProcurementRequisition,
  procurementCreateOptionsQuery,
  type RequisitionOptionLine,
} from "@/api/procurement";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SearchableSelect } from "@/components/ui/searchable-select";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { COLLAPSIBLE_PANEL } from "@/lib/motion";
import { cn } from "@/lib/utils";

const headerSchema = z.object({
  title: z.string().trim().min(2, "Enter at least 2 characters.").max(200),
  purchaseManagerUserId: z.string().uuid("Select an eligible purchase manager."),
  requiredBy: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a valid date."),
  deliveryLocation: z.string().trim().min(3, "Enter delivery location.").max(500),
  notes: z.string().trim().max(2_000).optional(),
});

type HeaderFormValues = z.infer<typeof headerSchema>;

type SelectedLineState = {
  quantity: string;
  includeMaxReplenishment: boolean;
};

function fmtQty(value: string | number) {
  const num = Number(value);
  if (Number.isNaN(num)) return String(value);
  return num.toLocaleString("en-IN", { maximumFractionDigits: 4 });
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  user: CurrentUser;
}

export function CreateRequisitionSheet({ open, onOpenChange, user }: Props) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [projectId, setProjectId] = useState("");
  const [requestCategory, setRequestCategory] = useState<"boq_scope" | "site_consumable">("boq_scope");
  const [reason, setReason] = useState("");
  const [nonConsumableExceptionReason, setNonConsumableExceptionReason] = useState("");
  const [consumableItemToAdd, setConsumableItemToAdd] = useState("");
  const [consumableLines, setConsumableLines] = useState<
    Array<{
      itemId: string;
      code: string;
      name: string;
      itemType: "standard" | "consumable";
      unitId: string;
      unitSymbol: string;
      allowFractional: boolean;
      quantity: string;
    }>
  >([]);
  const [warehouseId, setWarehouseId] = useState("");
  const [lineSearch, setLineSearch] = useState("");
  const [selectedLines, setSelectedLines] = useState<
    Record<string, SelectedLineState>
  >({});
  const [includeAllMaxReplenishment, setIncludeAllMaxReplenishment] =
    useState(false);

  const form = useForm<HeaderFormValues>({
    resolver: zodResolver(headerSchema),
    defaultValues: {
      title: "",
      purchaseManagerUserId: "",
      requiredBy: new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10),
      deliveryLocation: "",
      notes: "",
    },
  });

  const options = useQuery(
    procurementCreateOptionsQuery({
      projectId: projectId || undefined,
      warehouseId: warehouseId || undefined,
      enabled: open,
    }),
  );

  const projects = options.data?.projects ?? [];
  const warehouses = options.data?.warehouses ?? [];
  const activeWarehouseId = warehouseId || options.data?.selectedWarehouseId || "";
  const selectedProject = projects.find((item) => item.id === projectId);
  const acceptedQuotation =
    options.data?.acceptedQuotation ?? selectedProject?.acceptedQuotation ?? null;
  const optionLines = options.data?.lines ?? [];

  // Default warehouse selection on first load
  useEffect(() => {
    if (open && !warehouseId && options.data?.selectedWarehouseId) {
      setWarehouseId(options.data.selectedWarehouseId);
    }
  }, [open, warehouseId, options.data?.selectedWarehouseId]);

  // Pre-fill default project lines whenever project or warehouse options load
  useEffect(() => {
    if (!open || !projectId || !options.data?.acceptedQuotation) return;
    if (options.data.selectedProjectId !== projectId) return;

    const next: Record<string, SelectedLineState> = {};
    for (const line of options.data.lines) {
      const remaining = Number(line.remainingNeedQty);
      const shortage = Number(line.suggestedShortageQty);
      const replenishment = Number(line.suggestedReplenishmentQty);
      // Auto-select only lines with actual purchase shortage; skip fully Store-covered or completed lines
      if (remaining > 0 && shortage > 0) {
        next[line.quotationLineId] = {
          quantity: includeAllMaxReplenishment
            ? line.suggestedOrderQty
            : line.suggestedShortageQty,
          includeMaxReplenishment:
            includeAllMaxReplenishment && replenishment > 0,
        };
      }
    }
    setSelectedLines(next);
  }, [
    open,
    projectId,
    options.data?.selectedProjectId,
    options.data?.selectedWarehouseId,
    options.data?.acceptedQuotation,
    options.data?.lines,
    includeAllMaxReplenishment,
  ]);

  const resetAll = () => {
    setProjectId("");
    setRequestCategory("boq_scope");
    setReason("");
    setNonConsumableExceptionReason("");
    setConsumableItemToAdd("");
    setConsumableLines([]);
    setWarehouseId("");
    setLineSearch("");
    setSelectedLines({});
    setIncludeAllMaxReplenishment(false);
    form.reset({
      title: "",
      purchaseManagerUserId: "",
      requiredBy: new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10),
      deliveryLocation: "",
      notes: "",
    });
  };

  const handleClose = (nextOpen: boolean) => {
    if (!nextOpen) {
      resetAll();
    }
    onOpenChange(nextOpen);
  };

  const handleProjectChange = (nextProjectId: string) => {
    setProjectId(nextProjectId);
    setLineSearch("");
    setSelectedLines({});
    const proj = projects.find((p) => p.id === nextProjectId);
    form.setValue("purchaseManagerUserId", "");
    if (proj) {
      if (!form.getValues("title")) {
        form.setValue("title", `${proj.projectNumber} · Material Requisition`);
      }
      if (proj.defaultDeliveryLocation) {
        form.setValue("deliveryLocation", proj.defaultDeliveryLocation);
      }
    }
  };

  const filteredLines = useMemo(() => {
    const q = lineSearch.trim().toLowerCase();
    if (!q) return optionLines;
    return optionLines.filter((line) =>
      `${line.itemCode} ${line.itemName} ${line.brandName ?? ""} ${line.modelSku ?? ""} ${line.specification}`
        .toLowerCase()
        .includes(q),
    );
  }, [optionLines, lineSearch]);

  const invalidLineIds = useMemo(() => {
    const invalid = new Set<string>();
    for (const line of optionLines) {
      const sel = selectedLines[line.quotationLineId];
      if (!sel) continue;
      const raw = sel.quantity.trim();
      const num = Number(raw);
      if (!raw || !Number.isFinite(num) || num <= 0) {
        invalid.add(line.quotationLineId);
      }
    }
    return invalid;
  }, [optionLines, selectedLines]);

  const totalMaxReplenishmentBoost = useMemo(() => {
    return optionLines.reduce(
      (sum, line) => sum + Number(line.suggestedReplenishmentQty),
      0,
    );
  }, [optionLines]);

  const storeAvailableCount = useMemo(() => {
    return optionLines.filter(
      (line) =>
        Number(line.remainingNeedQty) > 0 &&
        Number(line.storeFreeAvailableQty) > 0,
    ).length;
  }, [optionLines]);

  const allVisibleSelected =
    filteredLines.length > 0 &&
    filteredLines.every((line) => line.quotationLineId in selectedLines);

  const selectShortageOnly = () => {
    const next: Record<string, SelectedLineState> = {};
    for (const line of optionLines) {
      const remaining = Number(line.remainingNeedQty);
      const shortage = Number(line.suggestedShortageQty);
      if (remaining > 0 && shortage > 0) {
        next[line.quotationLineId] = {
          quantity: includeAllMaxReplenishment
            ? line.suggestedOrderQty
            : line.suggestedShortageQty,
          includeMaxReplenishment:
            includeAllMaxReplenishment &&
            Number(line.suggestedReplenishmentQty) > 0,
        };
      }
    }
    setSelectedLines(next);
  };

  const toggleGlobalMaxReplenishment = () => {
    const nextFlag = !includeAllMaxReplenishment;
    setIncludeAllMaxReplenishment(nextFlag);
    setSelectedLines((prev) => {
      const next = { ...prev };
      for (const line of optionLines) {
        const rep = Number(line.suggestedReplenishmentQty);
        const shortage = Number(line.suggestedShortageQty);
        if (nextFlag) {
          if (line.quotationLineId in next && rep > 0) {
            next[line.quotationLineId] = {
              quantity: line.suggestedOrderQty,
              includeMaxReplenishment: true,
            };
          } else if (!(line.quotationLineId in next) && rep > 0 && Number(line.remainingNeedQty) > 0) {
            // Keep existing selection or allow quick-adding replenishment lines with positive need
            next[line.quotationLineId] = {
              quantity: line.suggestedOrderQty,
              includeMaxReplenishment: true,
            };
          }
        } else if (line.quotationLineId in next) {
          if (shortage > 0) {
            next[line.quotationLineId] = {
              quantity: line.suggestedShortageQty,
              includeMaxReplenishment: false,
            };
          } else {
            delete next[line.quotationLineId];
          }
        }
      }
      return next;
    });
  };

  const toggleLineMaxReplenishment = (line: RequisitionOptionLine) => {
    setSelectedLines((prev) => {
      const current = prev[line.quotationLineId];
      if (!current) {
        return {
          ...prev,
          [line.quotationLineId]: {
            quantity: line.suggestedOrderQty,
            includeMaxReplenishment: true,
          },
        };
      }
      const nextFlag = !current.includeMaxReplenishment;
      const nextQty = nextFlag
        ? line.suggestedOrderQty
        : Number(line.suggestedShortageQty) > 0
          ? line.suggestedShortageQty
          : line.remainingNeedQty;
      return {
        ...prev,
        [line.quotationLineId]: {
          quantity: nextQty,
          includeMaxReplenishment: nextFlag,
        },
      };
    });
  };

  const isConsumableMode = requestCategory === "site_consumable";
  const hasNonConsumableSelected = consumableLines.some((l) => l.itemType !== "consumable");
  const consumablesBudgetSummary = options.data?.consumablesBudgetSummary ?? null;
  const activeCatalogItems = options.data?.activeCatalogItems ?? [];

  const createMutation = useMutation({
    mutationFn: async (values: HeaderFormValues) => {
      if (!projectId) {
        throw new Error("Choose a started project.");
      }
      if (isConsumableMode) {
        if (consumableLines.length === 0) {
          throw new Error("Add at least one site consumable item.");
        }
        return createProcurementRequisition({
          projectId,
          requestCategory: "site_consumable",
          warehouseId: activeWarehouseId || undefined,
          title: values.title,
          purchaseManagerUserId: values.purchaseManagerUserId,
          requiredBy: values.requiredBy,
          deliveryLocation: values.deliveryLocation,
          reason: reason.trim(),
          nonConsumableExceptionReason: hasNonConsumableSelected
            ? nonConsumableExceptionReason.trim() || undefined
            : undefined,
          notes: values.notes?.trim() || undefined,
          lines: consumableLines.map((line) => ({
            itemId: line.itemId,
            unitId: line.unitId,
            quantity: Number(line.quantity).toFixed(4),
          })),
        });
      }
      if (!acceptedQuotation) {
        throw new Error("Project has no accepted quotation.");
      }

      const lineById = new Map(
        optionLines.map((line) => [line.quotationLineId, line]),
      );

      const payloadLines = Object.entries(selectedLines).map(
        ([quotationLineId, state]) => {
          const opt = lineById.get(quotationLineId);
          const total = Number(state.quantity);
          const quotedMax = Number(opt?.quotedQty ?? state.quantity);
          const shortageNum = Number(opt?.suggestedShortageQty ?? "0");
          const remainingNum = Number(opt?.remainingNeedQty ?? quotedMax);

          let projQty = total;
          let storeQty = 0;

          if (state.includeMaxReplenishment) {
            projQty = Math.min(total, Math.max(shortageNum, 0));
            storeQty = Math.max(0, total - projQty);
          } else {
            projQty = Math.min(total, quotedMax);
            storeQty = Math.max(0, total - projQty);
            // If user intentionally ordered above remaining need (e.g. buffer stock), excess goes to store replenishment
            if (projQty > remainingNum && remainingNum > 0) {
              projQty = Math.min(projQty, quotedMax);
            }
          }

          return {
            quotationLineId,
            quantity: total.toFixed(4),
            projectAllocationQty: projQty.toFixed(4),
            storeReplenishmentQty: storeQty.toFixed(4),
          };
        },
      );

      return createProcurementRequisition({
        projectId,
        requestCategory: "boq_scope",
        quotationRevisionId: acceptedQuotation.quotationRevisionId,
        warehouseId: activeWarehouseId || undefined,
        title: values.title,
        purchaseManagerUserId: values.purchaseManagerUserId,
        requiredBy: values.requiredBy,
        deliveryLocation: values.deliveryLocation,
        notes: values.notes?.trim() || undefined,
        lines: payloadLines,
      });
    },
    onSuccess: async (requisition) => {
      await queryClient.invalidateQueries({
        queryKey: ["procurement", "requisitions"],
      });
      handleClose(false);
      toast.success(
        isConsumableMode
          ? "Site consumable requisition submitted for approval."
          : "Procurement requisition created from Accepted Quotation.",
      );
      navigate(`/procurement/requisitions/${requisition.id}`);
    },
    onError: (error) => {
      toast.error(getApiErrorMessage(error));
    },
  });

  const onSubmit = form.handleSubmit((values) => {
    if (isConsumableMode) {
      if (
        !projectId ||
        reason.trim().length < 5 ||
        consumableLines.length === 0 ||
        consumableLines.some((l) => !(Number(l.quantity) > 0))
      ) {
        return;
      }
      createMutation.mutate(values);
      return;
    }
    if (
      !acceptedQuotation ||
      Object.keys(selectedLines).length === 0 ||
      invalidLineIds.size > 0
    ) {
      return;
    }
    createMutation.mutate(values);
  });

  const selectedCount = isConsumableMode
    ? consumableLines.length
    : Object.keys(selectedLines).length;
  const mirUrl = acceptedQuotation
    ? `/procurement/fulfillment?quotationRevisionId=${acceptedQuotation.quotationRevisionId}${activeWarehouseId ? `&warehouseId=${activeWarehouseId}` : ""}`
    : "/procurement/fulfillment";

  return (
    <Sheet open={open} onOpenChange={handleClose}>
      <SheetContent
        side="right"
        className="flex h-full w-full flex-col gap-0 p-0 sm:max-w-5xl"
      >
        <TooltipProvider delayDuration={150}>
          <SheetHeader className="shrink-0 border-b bg-card px-6 py-4 pr-14">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <SheetTitle className="text-lg font-semibold tracking-tight">
                  New Project Requisition
                </SheetTitle>
                <SheetDescription className="mt-0.5 text-xs">
                  Lines inherit customer-approved makes &amp; quantities from
                  the project&apos;s Accepted Quotation with live brand-exact
                  Store stock.
                </SheetDescription>
              </div>
              {acceptedQuotation && (
                <Badge
                  variant="outline"
                  className="border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 font-mono text-xs text-emerald-700 dark:text-emerald-400"
                >
                  <CheckCircle2 className="mr-1.5 size-3.5" />
                  Accepted Quotation: {acceptedQuotation.quotationNumber} · Rev{" "}
                  {acceptedQuotation.revisionNumber}
                </Badge>
              )}
            </div>
          </SheetHeader>

          <form
            id="create-quotation-requisition-form"
            onSubmit={onSubmit}
            className="flex min-h-0 flex-1 flex-col overflow-hidden"
          >
            <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
              {options.isError && (
                <Alert variant="destructive">
                  <AlertCircle className="size-4" />
                  <AlertTitle className="text-xs font-semibold">
                    Unable to load requisition options
                  </AlertTitle>
                  <AlertDescription className="text-xs">
                    {getApiErrorMessage(
                      options.error,
                      "Creation options are unavailable.",
                    )}
                  </AlertDescription>
                </Alert>
              )}

              {/* Request Category Lane Toggle */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/30 p-3">
                <div>
                  <p className="text-xs font-semibold">Requisition Lane</p>
                  <p className="text-[11px] text-muted-foreground">
                    Choose BOQ Scope for quotation-bound items or Site Consumable for ad-hoc field consumables.
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant={!isConsumableMode ? "default" : "outline"}
                    className="h-8 text-xs"
                    onClick={() => setRequestCategory("boq_scope")}
                  >
                    BOQ Scope
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant={isConsumableMode ? "default" : "outline"}
                    className="h-8 text-xs"
                    onClick={() => setRequestCategory("site_consumable")}
                  >
                    Site Consumable
                  </Button>
                </div>
              </div>

              {/* Project + Warehouse Controls */}
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold">
                    Project <span className="text-destructive">*</span>
                  </Label>
                  <SearchableSelect
                    value={projectId}
                    onValueChange={handleProjectChange}
                    options={projects.map((item) => ({
                      value: item.id,
                      label: `${item.projectNumber} · ${item.title}`,
                    }))}
                    placeholder="Select started project…"
                    searchPlaceholder="Search project number or title…"
                    triggerClassName="h-9 text-xs"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label className="flex items-center gap-1.5 text-xs font-semibold">
                    <Warehouse className="size-3.5 text-muted-foreground" />
                    Store Warehouse (Live Stock Check)
                  </Label>
                  <SearchableSelect
                    value={activeWarehouseId}
                    onValueChange={(value) => setWarehouseId(value)}
                    disabled={warehouses.length === 0}
                    options={warehouses.map((wh) => ({
                      value: wh.id,
                      label: `${wh.name} (${wh.code})`,
                    }))}
                    placeholder="Select warehouse…"
                    searchPlaceholder="Search warehouses…"
                    triggerClassName="h-9 text-xs"
                  />
                </div>
              </div>

              {/* No Accepted Quotation Alert (BOQ Scope only) */}
              {!isConsumableMode &&
                projectId &&
                selectedProject &&
                !selectedProject.acceptedQuotation && (
                  <Alert variant="destructive">
                    <AlertCircle className="size-4" />
                    <AlertTitle className="text-xs font-semibold">
                      No Accepted Quotation Found
                    </AlertTitle>
                    <AlertDescription className="text-xs">
                      {selectedProject.projectNumber} has no formally Accepted
                      Quotation revision. Switch to Site Consumable or record
                      customer quotation acceptance first.
                    </AlertDescription>
                  </Alert>
                )}

              {isConsumableMode && projectId && consumablesBudgetSummary && (
                <Alert
                  variant={
                    consumablesBudgetSummary.willExceedAllowance
                      ? "destructive"
                      : "default"
                  }
                >
                  <AlertCircle className="size-4" />
                  <AlertTitle className="text-xs font-semibold">
                    Consumables Spent: INR {Number(consumablesBudgetSummary.spentSoFar).toLocaleString("en-IN", { minimumFractionDigits: 2 })} vs. Project Misc Allowance: INR {Number(consumablesBudgetSummary.allowance).toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                  </AlertTitle>
                  <AlertDescription className="text-xs">
                    {consumablesBudgetSummary.willExceedAllowance
                      ? "Warning: site consumables spend already exceeds this project's quoted miscellaneous allowance. Approval is required before RFQ."
                      : "Site consumable requisitions start in pending approval before RFQ can be raised."}
                  </AlertDescription>
                </Alert>
              )}

              {/* Header Details */}
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div className="space-y-1.5 sm:col-span-2">
                  <Label
                    htmlFor="req-title"
                    className="text-xs font-semibold"
                  >
                    Requisition Title{" "}
                    <span className="text-destructive">*</span>
                  </Label>
                  <Input
                    id="req-title"
                    className="h-9 text-sm"
                    placeholder="e.g. Sprinkler Heads & Valve Supply"
                    {...form.register("title")}
                  />
                  {form.formState.errors.title && (
                    <p className="text-[11px] text-destructive">
                      {form.formState.errors.title.message}
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold">Buyer</Label>
                  <div className="flex h-9 items-center rounded-md border bg-muted/40 px-3 text-xs font-medium text-foreground">
                    <span className="truncate">{user.name}</span>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold">
                    Purchase Manager{" "}
                    <span className="text-destructive">*</span>
                  </Label>
                  <SearchableSelect
                    value={form.watch("purchaseManagerUserId")}
                    onValueChange={(value) =>
                      form.setValue("purchaseManagerUserId", value, {
                        shouldValidate: true,
                      })
                    }
                    disabled={!projectId}
                    options={(selectedProject?.managers ?? []).map((item) => ({
                      value: item.id,
                      label: item.name,
                      meta: item.email,
                    }))}
                    placeholder="Select manager…"
                    searchPlaceholder="Search manager…"
                    triggerClassName="h-9 text-xs"
                  />
                  {form.formState.errors.purchaseManagerUserId && (
                    <p className="text-[11px] text-destructive">
                      {form.formState.errors.purchaseManagerUserId.message}
                    </p>
                  )}
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <Label
                    htmlFor="req-required-by"
                    className="text-xs font-semibold"
                  >
                    Required By <span className="text-destructive">*</span>
                  </Label>
                  <Input
                    id="req-required-by"
                    type="date"
                    className="h-9 font-mono text-xs tabular-nums"
                    {...form.register("requiredBy")}
                  />
                  {form.formState.errors.requiredBy && (
                    <p className="text-[11px] text-destructive">
                      {form.formState.errors.requiredBy.message}
                    </p>
                  )}
                </div>

                <div className="space-y-1.5 sm:col-span-2">
                  <Label
                    htmlFor="req-delivery-location"
                    className="text-xs font-semibold"
                  >
                    Delivery Location{" "}
                    <span className="text-destructive">*</span>
                  </Label>
                  <Input
                    id="req-delivery-location"
                    className="h-9 text-sm"
                    placeholder="Site address or Central Warehouse"
                    {...form.register("deliveryLocation")}
                  />
                  {form.formState.errors.deliveryLocation && (
                    <p className="text-[11px] text-destructive">
                      {form.formState.errors.deliveryLocation.message}
                    </p>
                  )}
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="req-notes" className="text-xs font-semibold">
                  Internal Notes (optional)
                </Label>
                <Textarea
                  id="req-notes"
                  rows={2}
                  className="text-xs"
                  placeholder="Special instructions, delivery schedule constraints, or inspection notes…"
                  {...form.register("notes")}
                />
              </div>

              {isConsumableMode && (
                <div className="space-y-4 rounded-lg border bg-card p-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="req-consumable-reason" className="text-xs font-semibold">
                      Site Consumable Reason <span className="text-destructive">*</span>
                    </Label>
                    <Textarea
                      id="req-consumable-reason"
                      rows={2}
                      className="text-xs"
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      placeholder="Explain why these site consumables are needed outside the quoted BOQ lines (min 5 chars)…"
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <SearchableSelect
                      value={consumableItemToAdd}
                      onValueChange={setConsumableItemToAdd}
                      options={[...activeCatalogItems]
                        .sort((a, b) =>
                          a.itemType === b.itemType
                            ? a.code.localeCompare(b.code)
                            : a.itemType === "consumable"
                              ? -1
                              : 1,
                        )
                        .filter((item) => !consumableLines.some((l) => l.itemId === item.id))
                        .map((item) => ({
                          value: item.id,
                          label: `${item.code} · ${item.name} (${item.unitSymbol})`,
                          meta:
                            item.itemType === "consumable"
                              ? "Consumable"
                              : "Standard",
                        }))}
                      placeholder="Choose item (consumables prioritized)…"
                      searchPlaceholder="Search item code or name…"
                      triggerClassName="h-9 flex-1 min-w-[240px] text-xs"
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-9 text-xs"
                      disabled={!consumableItemToAdd}
                      onClick={() => {
                        const found = activeCatalogItems.find((i) => i.id === consumableItemToAdd);
                        if (!found) return;
                        setConsumableLines((prev) => [
                          ...prev,
                          {
                            itemId: found.id,
                            code: found.code,
                            name: found.name,
                            itemType: found.itemType,
                            unitId: found.unitId,
                            unitSymbol: found.unitSymbol,
                            allowFractional: found.allowFractional,
                            quantity: "1",
                          },
                        ]);
                        setConsumableItemToAdd("");
                      }}
                    >
                      <Plus className="mr-1 size-3.5" />
                      Add Item
                    </Button>
                  </div>

                  {consumableLines.length > 0 && (
                    <div className="space-y-2">
                      {consumableLines.map((line, idx) => (
                        <div
                          key={line.itemId}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className="font-mono font-semibold">{line.code}</span>
                              <Badge
                                variant={line.itemType === "consumable" ? "secondary" : "destructive"}
                                className="h-4 px-1 text-[9px]"
                              >
                                {line.itemType === "consumable" ? "Consumable" : "Standard"}
                              </Badge>
                            </div>
                            <p className="truncate text-muted-foreground">{line.name}</p>
                          </div>
                          <div className="flex items-center gap-2">
                            <Input
                              inputMode="decimal"
                              className="h-8 w-24 text-right font-mono text-xs"
                              value={line.quantity}
                              onChange={(e) => {
                                const val = e.target.value;
                                setConsumableLines((prev) =>
                                  prev.map((l, i) => (i === idx ? { ...l, quantity: val } : l)),
                                );
                              }}
                            />
                            <span className="w-10 text-muted-foreground">{line.unitSymbol}</span>
                            <Button
                              type="button"
                              size="icon-sm"
                              variant="ghost"
                              onClick={() =>
                                setConsumableLines((prev) => prev.filter((_, i) => i !== idx))
                              }
                            >
                              ×
                            </Button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {hasNonConsumableSelected && (
                    <Alert variant="destructive">
                      <AlertCircle className="size-4" />
                      <AlertTitle className="text-xs font-semibold">
                        Non-Consumable Exception Required
                      </AlertTitle>
                      <AlertDescription className="mt-1 space-y-2 text-xs">
                        <p>
                          One or more selected items are classified as Standard/Equipment rather than Site Consumables.
                          Only Project Managers or Management may authorize this exception with a written reason.
                        </p>
                        <Textarea
                          rows={2}
                          className="bg-background text-xs"
                          value={nonConsumableExceptionReason}
                          onChange={(e) => setNonConsumableExceptionReason(e.target.value)}
                          placeholder="PM / Management exception justification (min 5 chars)…"
                        />
                      </AlertDescription>
                    </Alert>
                  )}
                </div>
              )}

              {/* Quotation Lines + Live Store Stock Table */}
              <AnimatePresence initial={false}>
                {!isConsumableMode && projectId && acceptedQuotation && (
                  <motion.div
                    key={acceptedQuotation.quotationRevisionId}
                    {...COLLAPSIBLE_PANEL}
                    className="overflow-hidden"
                  >
                    <div className="space-y-3 pt-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <Label className="text-xs font-semibold">
                              Accepted Quotation Lines &amp; Store Availability
                            </Label>
                            <Badge
                              variant="secondary"
                              className="h-5 px-1.5 font-mono text-[10px] tabular-nums"
                            >
                              {selectedCount} / {optionLines.length} selected
                            </Badge>
                            {invalidLineIds.size > 0 && (
                              <Badge
                                variant="outline"
                                className="h-5 border-rose-500/30 bg-rose-500/10 px-1.5 text-[10px] text-rose-600 dark:text-rose-400"
                              >
                                {invalidLineIds.size} invalid qty
                              </Badge>
                            )}
                          </div>
                          <p className="text-xs text-muted-foreground">
                            Stock matches exact Quotation Item + Make/Brand in{" "}
                            <span className="font-medium text-foreground">
                              {warehouses.find((w) => w.id === activeWarehouseId)
                                ?.name ?? "selected warehouse"}
                            </span>
                            . Lines fully covered in Store are auto-unchecked.
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-8 text-xs"
                            onClick={selectShortageOnly}
                            disabled={optionLines.length === 0}
                          >
                            Select Shortage Lines Only
                          </Button>
                          {totalMaxReplenishmentBoost > 0 && (
                            <Button
                              type="button"
                              size="sm"
                              variant={
                                includeAllMaxReplenishment
                                  ? "default"
                                  : "outline"
                              }
                              className="h-8 text-xs"
                              onClick={toggleGlobalMaxReplenishment}
                            >
                              <Sparkles className="mr-1.5 size-3.5" />
                              {includeAllMaxReplenishment
                                ? "Including Store Max Replenishment"
                                : `Include Store Max Replenishment (+${fmtQty(totalMaxReplenishmentBoost)})`}
                            </Button>
                          )}
                          {optionLines.length > 5 && (
                            <div className="relative w-full sm:w-56">
                              <Search className="pointer-events-none absolute left-2.5 top-2 size-3.5 text-muted-foreground" />
                              <Input
                                value={lineSearch}
                                onChange={(e) => setLineSearch(e.target.value)}
                                placeholder="Filter quotation lines…"
                                className="h-8 pl-8 pr-7 text-xs"
                              />
                              {lineSearch && (
                                <button
                                  type="button"
                                  aria-label="Clear quotation line filter"
                                  onClick={() => setLineSearch("")}
                                  className="absolute right-2 top-2 text-muted-foreground hover:text-foreground"
                                >
                                  <X className="size-3.5" />
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      </div>

                      {options.isFetching && optionLines.length === 0 ? (
                        <div className="space-y-2 rounded-lg border p-4">
                          <Skeleton className="h-8 w-full" />
                          <Skeleton className="h-12 w-full" />
                          <Skeleton className="h-12 w-full" />
                        </div>
                      ) : (
                        <div className="max-h-96 overflow-auto rounded-lg border">
                          <Table>
                            <TableHeader className="sticky top-0 z-10 border-b bg-background/95 backdrop-blur-xs">
                              <TableRow className="hover:bg-transparent">
                                <TableHead className="w-10 px-3 py-2">
                                  <Checkbox
                                    checked={allVisibleSelected}
                                    aria-label="Select all visible quotation lines"
                                    onCheckedChange={(value) =>
                                      setSelectedLines((current) => {
                                        const next = { ...current };
                                        for (const line of filteredLines) {
                                          if (value === true) {
                                            if (!(line.quotationLineId in next)) {
                                              const defaultQty =
                                                Number(
                                                  line.suggestedShortageQty,
                                                ) > 0
                                                  ? line.suggestedShortageQty
                                                  : Number(
                                                        line.remainingNeedQty,
                                                      ) > 0
                                                    ? line.remainingNeedQty
                                                    : line.quotedQty;
                                              next[line.quotationLineId] = {
                                                quantity: defaultQty,
                                                includeMaxReplenishment: false,
                                              };
                                            }
                                          } else {
                                            delete next[line.quotationLineId];
                                          }
                                        }
                                        return next;
                                      })
                                    }
                                  />
                                </TableHead>
                                <TableHead className="min-w-64 px-3 py-2 text-xs font-semibold">
                                  Item &amp; Approved Make / Brand
                                </TableHead>
                                <TableHead className="whitespace-nowrap px-3 py-2 text-right text-xs font-semibold">
                                  Quoted / Remaining
                                </TableHead>
                                <TableHead className="min-w-44 whitespace-nowrap px-3 py-2 text-right text-xs font-semibold">
                                  Store Stock (Live)
                                </TableHead>
                                <TableHead className="w-40 px-3 py-2 text-right text-xs font-semibold">
                                  Order Qty
                                </TableHead>
                              </TableRow>
                            </TableHeader>
                            <TableBody>
                              {filteredLines.length === 0 ? (
                                <TableRow>
                                  <TableCell
                                    colSpan={5}
                                    className="py-8 text-center text-xs text-muted-foreground"
                                  >
                                    {lineSearch
                                      ? `No quotation lines match "${lineSearch}".`
                                      : "No line items found on the accepted quotation."}
                                  </TableCell>
                                </TableRow>
                              ) : (
                                filteredLines.map((line) => {
                                  const sel = selectedLines[line.quotationLineId];
                                  const checked = Boolean(sel);
                                  const isInvalid = invalidLineIds.has(
                                    line.quotationLineId,
                                  );
                                  const remaining = Number(line.remainingNeedQty);
                                  const free = Number(line.storeFreeAvailableQty);
                                  const replenishment = Number(
                                    line.suggestedReplenishmentQty,
                                  );
                                  const incoming = Number(line.incomingOpenPoQty);
                                  const mirRequested = Number(
                                    line.alreadyMirRequestedQty,
                                  );
                                  const alreadyOrdered = Number(
                                    line.alreadyRequisitionedOrOrderedQty,
                                  );

                                  const stockBadgeTone =
                                    remaining <= 0
                                      ? "border-zinc-500/20 bg-zinc-500/10 text-zinc-600 dark:text-zinc-400"
                                      : free >= remaining
                                        ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                                        : free > 0
                                          ? "border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-400"
                                          : "border-rose-500/25 bg-rose-500/10 text-rose-700 dark:text-rose-400";

                                  return (
                                    <TableRow
                                      key={line.quotationLineId}
                                      className={cn(
                                        "align-top transition-colors duration-150",
                                        checked
                                          ? "bg-primary/[0.04] hover:bg-primary/[0.06]"
                                          : "hover:bg-muted/40",
                                      )}
                                    >
                                      <TableCell className="px-3 py-2.5 align-top">
                                        <Checkbox
                                          checked={checked}
                                          aria-label={`Select ${line.itemName}`}
                                          onCheckedChange={(value) =>
                                            setSelectedLines((current) => {
                                              const next = { ...current };
                                              if (value === true) {
                                                const defaultQty =
                                                  Number(
                                                    line.suggestedShortageQty,
                                                  ) > 0
                                                    ? line.suggestedShortageQty
                                                    : remaining > 0
                                                      ? line.remainingNeedQty
                                                      : line.quotedQty;
                                                next[line.quotationLineId] = {
                                                  quantity: defaultQty,
                                                  includeMaxReplenishment: false,
                                                };
                                              } else {
                                                delete next[line.quotationLineId];
                                              }
                                              return next;
                                            })
                                          }
                                        />
                                      </TableCell>

                                      <TableCell className="max-w-[340px] px-3 py-2.5 align-top whitespace-normal">
                                        <div className="flex flex-wrap items-center gap-1.5">
                                          <span className="font-mono text-[11px] font-semibold text-foreground/80">
                                            {line.itemCode}
                                          </span>
                                          <span className="text-xs font-medium text-foreground">
                                            {line.itemName}
                                          </span>
                                        </div>
                                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                                          <Badge
                                            variant="outline"
                                            className="h-5 gap-1 border-primary/25 bg-primary/5 px-1.5 text-[10px] font-medium text-primary"
                                          >
                                            <Lock className="size-2.5" />
                                            {line.brandName || "Unbranded"}
                                            {line.modelSku
                                              ? ` · ${line.modelSku}`
                                              : ""}
                                          </Badge>
                                        </div>
                                        {line.specification && (
                                          <ExpandableSpec
                                            text={line.specification}
                                          />
                                        )}
                                      </TableCell>

                                      <TableCell className="whitespace-nowrap px-3 py-2.5 text-right align-top font-mono text-xs tabular-nums">
                                        <div className="font-medium text-foreground">
                                          {fmtQty(line.quotedQty)}{" "}
                                          <span className="text-[10px] text-muted-foreground">
                                            {line.unitSymbol}
                                          </span>
                                        </div>
                                        <div className="mt-0.5 text-[11px] text-muted-foreground">
                                          Rem:{" "}
                                          <span
                                            className={cn(
                                              "font-semibold",
                                              remaining > 0
                                                ? "text-foreground"
                                                : "text-emerald-600 dark:text-emerald-400",
                                            )}
                                          >
                                            {fmtQty(line.remainingNeedQty)}
                                          </span>
                                        </div>
                                        {(mirRequested > 0 ||
                                          alreadyOrdered > 0) && (
                                          <div className="mt-0.5 text-[10px] text-muted-foreground">
                                            {mirRequested > 0 &&
                                              `MIR: ${fmtQty(mirRequested)} `}
                                            {alreadyOrdered > 0 &&
                                              `Ord: ${fmtQty(alreadyOrdered)}`}
                                          </div>
                                        )}
                                      </TableCell>

                                      <TableCell className="whitespace-nowrap px-3 py-2.5 text-right align-top">
                                        <Tooltip>
                                          <TooltipTrigger asChild>
                                            <div className="inline-flex cursor-help flex-col items-end gap-0.5">
                                              <Badge
                                                variant="outline"
                                                className={cn(
                                                  "font-mono text-[11px] tabular-nums",
                                                  stockBadgeTone,
                                                )}
                                              >
                                                Free:{" "}
                                                {fmtQty(
                                                  line.storeFreeAvailableQty,
                                                )}{" "}
                                                {line.unitSymbol}
                                              </Badge>
                                              <span className="font-mono text-[10px] tabular-nums text-muted-foreground">
                                                On-hand:{" "}
                                                {fmtQty(line.storeOnHandQty)} ·
                                                Res:{" "}
                                                {fmtQty(line.storeReservedQty)}
                                              </span>
                                              {incoming > 0 && (
                                                <span className="font-mono text-[10px] tabular-nums text-sky-600 dark:text-sky-400">
                                                  In-PO: {fmtQty(incoming)}
                                                </span>
                                              )}
                                            </div>
                                          </TooltipTrigger>
                                          <TooltipContent
                                            side="left"
                                            className="space-y-1 font-mono text-[11px] tabular-nums"
                                          >
                                            <div>
                                              On-Hand:{" "}
                                              {fmtQty(line.storeOnHandQty)}{" "}
                                              {line.unitSymbol}
                                            </div>
                                            <div>
                                              Reserved:{" "}
                                              {fmtQty(line.storeReservedQty)}{" "}
                                              {line.unitSymbol}
                                            </div>
                                            <div>
                                              Free Available:{" "}
                                              {fmtQty(
                                                line.storeFreeAvailableQty,
                                              )}{" "}
                                              {line.unitSymbol}
                                            </div>
                                            <div>
                                              Incoming Open PO:{" "}
                                              {fmtQty(line.incomingOpenPoQty)}{" "}
                                              {line.unitSymbol}
                                            </div>
                                            <div>
                                              Min / Max: {fmtQty(line.minStock)}{" "}
                                              / {fmtQty(line.maxStock)}
                                            </div>
                                          </TooltipContent>
                                        </Tooltip>
                                      </TableCell>

                                      <TableCell className="px-3 py-2 align-top">
                                        <div className="space-y-1">
                                          <Input
                                            aria-label={`Order quantity for ${line.itemName}`}
                                            disabled={!checked}
                                            inputMode="decimal"
                                            placeholder="0"
                                            className={cn(
                                              "h-8 text-right font-mono text-xs tabular-nums",
                                              isInvalid &&
                                                "border-destructive focus-visible:ring-destructive",
                                            )}
                                            value={sel?.quantity ?? ""}
                                            onChange={(event) =>
                                              setSelectedLines((current) => {
                                                const prev =
                                                  current[line.quotationLineId];
                                                if (!prev) return current;
                                                return {
                                                  ...current,
                                                  [line.quotationLineId]: {
                                                    ...prev,
                                                    quantity:
                                                      event.target.value,
                                                  },
                                                };
                                              })
                                            }
                                          />
                                          <div className="flex items-center justify-end gap-1">
                                            {replenishment > 0 && (
                                              <button
                                                type="button"
                                                onClick={() =>
                                                  toggleLineMaxReplenishment(
                                                    line,
                                                  )
                                                }
                                                className={cn(
                                                  "inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 font-mono text-[10px] tabular-nums transition-colors",
                                                  sel?.includeMaxReplenishment
                                                    ? "bg-primary/15 font-semibold text-primary"
                                                    : "bg-muted text-muted-foreground hover:bg-muted/80 hover:text-foreground",
                                                )}
                                              >
                                                <Plus className="size-2.5" />
                                                Max ({fmtQty(replenishment)})
                                              </button>
                                            )}
                                          </div>
                                          {isInvalid && (
                                            <p className="text-right text-[10px] text-destructive">
                                              Enter &gt; 0
                                            </p>
                                          )}
                                        </div>
                                      </TableCell>
                                    </TableRow>
                                  );
                                })
                              )}
                            </TableBody>
                          </Table>
                        </div>
                      )}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>

              {projectId && selectedProject?.managers.length === 0 && (
                <Alert variant="destructive">
                  <AlertCircle className="size-4" />
                  <AlertDescription className="text-xs">
                    No eligible purchase manager is assigned as a member of this
                    project. Add an eligible purchase manager to the project
                    first.
                  </AlertDescription>
                </Alert>
              )}

              {createMutation.isError && (
                <Alert variant="destructive">
                  <AlertCircle className="size-4" />
                  <AlertDescription className="text-xs">
                    {getApiErrorMessage(createMutation.error)}
                  </AlertDescription>
                </Alert>
              )}
            </div>

            <SheetFooter className="flex shrink-0 flex-col gap-3 border-t bg-card px-6 py-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                <span>
                  <strong className="font-mono tabular-nums text-foreground">
                    {selectedCount}
                  </strong>{" "}
                  {selectedCount === 1 ? "line" : "lines"} selected
                </span>
                {acceptedQuotation && storeAvailableCount > 0 && (
                  <>
                    <span className="text-border">•</span>
                    <span className="inline-flex items-center gap-1.5">
                      <Boxes className="size-3.5 text-emerald-600 dark:text-emerald-400" />
                      <span>
                        <strong className="font-mono tabular-nums text-foreground">
                          {storeAvailableCount}
                        </strong>{" "}
                        {storeAvailableCount === 1 ? "item" : "items"} available
                        in Store (can be requested via MIR)
                      </span>
                      <Link
                        to={mirUrl}
                        onClick={() => handleClose(false)}
                        className="inline-flex items-center gap-0.5 font-medium text-primary hover:underline"
                      >
                        Request MIR
                        <ArrowUpRight className="size-3" />
                      </Link>
                    </span>
                  </>
                )}
              </div>

              <div className="flex items-center justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-9 text-xs"
                  onClick={() => handleClose(false)}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  className="h-9 text-xs"
                  disabled={
                    createMutation.isPending ||
                    !projectId ||
                    !form.watch("purchaseManagerUserId") ||
                    selectedCount === 0 ||
                    (isConsumableMode
                      ? reason.trim().length < 5 ||
                        consumableLines.some((l) => !(Number(l.quantity) > 0)) ||
                        (hasNonConsumableSelected && nonConsumableExceptionReason.trim().length < 5)
                      : !acceptedQuotation || invalidLineIds.size > 0)
                  }
                >
                  {createMutation.isPending && (
                    <Loader2 className="mr-1.5 size-3.5 animate-spin" />
                  )}
                  Create Requisition
                </Button>
              </div>
            </SheetFooter>
          </form>
        </TooltipProvider>
      </SheetContent>
    </Sheet>
  );
}

function ExpandableSpec({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false);
  const isLong = text.length > 90;

  return (
    <div className="mt-1 min-w-0">
      <p
        className={cn(
          "break-words whitespace-normal text-[11px] leading-relaxed text-muted-foreground",
          !expanded && isLong && "line-clamp-2",
        )}
      >
        {text}
      </p>
      {isLong && (
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          className="mt-0.5 inline-flex items-center gap-0.5 text-[10px] font-medium text-primary hover:underline"
        >
          {expanded ? (
            <>
              Show less <ChevronUp className="size-3" />
            </>
          ) : (
            <>
              Show more <ChevronDown className="size-3" />
            </>
          )}
        </button>
      )}
    </div>
  );
}
