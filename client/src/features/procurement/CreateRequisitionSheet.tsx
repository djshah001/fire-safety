import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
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
  Truck,
  Warehouse,
  X,
} from "lucide-react";
import { Fragment, useEffect, useMemo, useState } from "react";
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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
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
import { cn } from "@/lib/utils";

const headerSchema = z.object({
  title: z.string().trim().min(2, "Enter at least 2 characters.").max(200),
  purchaseManagerUserId: z.string().uuid("Select an eligible purchase manager."),
  requiredBy: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a valid date."),
  deliveryLocation: z.string().trim().min(3, "Enter delivery location.").max(500),
  notes: z.string().trim().max(2_000).optional(),
});

type HeaderFormValues = z.infer<typeof headerSchema>;
type DeliveryMode = "direct_to_site" | "central_warehouse";
type LineFilterMode = "all" | "shortage" | "in_store" | "services";

type SelectedLineState = {
  quantity: string;
  includeMaxReplenishment: boolean;
  deliveryOverride?: DeliveryMode | null;
};

function fmtQty(value: string | number, allowFractional = true) {
  const num = Number(value);
  if (Number.isNaN(num)) return String(value);
  if (!allowFractional) {
    return Math.round(num).toLocaleString("en-IN", { maximumFractionDigits: 0 });
  }
  return num.toLocaleString("en-IN", { maximumFractionDigits: 4 });
}

function formatInputQty(value: string | number, allowFractional = true): string {
  const num = Number(value);
  if (!Number.isFinite(num)) return "";
  if (!allowFractional) {
    return String(Math.round(num));
  }
  return String(Number(num.toFixed(4)));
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
  const [deliveryDestinationType, setDeliveryDestinationType] = useState<DeliveryMode>("direct_to_site");
  const [deliveryWarehouseId, setDeliveryWarehouseId] = useState("");
  const [showNotesInput, setShowNotesInput] = useState(false);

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
  const [stockSourceWarehouseId, setStockSourceWarehouseId] = useState("");
  const [lineSearch, setLineSearch] = useState("");
  const [lineFilter, setLineFilter] = useState<LineFilterMode>("all");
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
      warehouseId: stockSourceWarehouseId || undefined,
      enabled: open,
    }),
  );

  const projects = options.data?.projects ?? [];
  const allWarehouses = options.data?.warehouses ?? [];
  const centralWarehouses = useMemo(
    () => allWarehouses.filter((w) => w.warehouseType !== "project_site_store"),
    [allWarehouses],
  );
  const storeWarehouses =
    centralWarehouses.length > 0 ? centralWarehouses : allWarehouses;

  const activeStockWarehouseId =
    stockSourceWarehouseId ||
    options.data?.selectedWarehouseId ||
    storeWarehouses[0]?.id ||
    "";
  const activeDeliveryWarehouseId =
    deliveryWarehouseId || storeWarehouses[0]?.id || "";

  const selectedProject = projects.find((item) => item.id === projectId);
  const acceptedQuotation =
    options.data?.acceptedQuotation ?? selectedProject?.acceptedQuotation ?? null;
  const optionLines = options.data?.lines ?? [];

  // Default Central Store warehouse on load
  useEffect(() => {
    if (!open) return;
    if (!stockSourceWarehouseId && options.data?.selectedWarehouseId) {
      setStockSourceWarehouseId(options.data.selectedWarehouseId);
    }
    if (!deliveryWarehouseId && storeWarehouses[0]?.id) {
      setDeliveryWarehouseId(storeWarehouses[0].id);
    }
  }, [
    open,
    stockSourceWarehouseId,
    deliveryWarehouseId,
    options.data?.selectedWarehouseId,
    storeWarehouses,
  ]);

  // Auto-select ONLY non-service material lines with shortage > 0
  useEffect(() => {
    if (!open || !projectId || !options.data?.acceptedQuotation) return;
    if (options.data.selectedProjectId !== projectId) return;

    const next: Record<string, SelectedLineState> = {};
    for (const line of options.data.lines) {
      const remaining = Number(line.remainingNeedQty);
      const shortage = Number(line.suggestedShortageQty);
      const replenishment = Number(line.suggestedReplenishmentQty);
      const isService = line.itemType === "service";
      if (!isService && remaining > 0 && shortage > 0) {
        const allowFrac = line.allowFractional !== false;
        const targetQty = includeAllMaxReplenishment
          ? line.suggestedOrderQty
          : line.suggestedShortageQty;
        next[line.quotationLineId] = {
          quantity: formatInputQty(targetQty, allowFrac),
          includeMaxReplenishment:
            includeAllMaxReplenishment && replenishment > 0,
          deliveryOverride: null,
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
    setDeliveryDestinationType("direct_to_site");
    setDeliveryWarehouseId("");
    setShowNotesInput(false);
    setReason("");
    setNonConsumableExceptionReason("");
    setConsumableItemToAdd("");
    setConsumableLines([]);
    setStockSourceWarehouseId("");
    setLineSearch("");
    setLineFilter("all");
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
    setLineFilter("all");
    setSelectedLines({});
    const proj = projects.find((p) => p.id === nextProjectId);
    form.setValue("purchaseManagerUserId", "");
    if (proj) {
      if (!form.getValues("title")) {
        form.setValue("title", `${proj.projectNumber} · Material Requisition`);
      }
      if (deliveryDestinationType === "direct_to_site" && proj.defaultDeliveryLocation) {
        form.setValue("deliveryLocation", proj.defaultDeliveryLocation);
      }
    }
  };

  const handleDeliveryModeChange = (nextMode: DeliveryMode) => {
    setDeliveryDestinationType(nextMode);
    if (nextMode === "direct_to_site") {
      if (selectedProject?.defaultDeliveryLocation) {
        form.setValue("deliveryLocation", selectedProject.defaultDeliveryLocation, {
          shouldValidate: true,
        });
      }
    } else {
      const wh = storeWarehouses.find((w) => w.id === activeDeliveryWarehouseId);
      if (wh) {
        form.setValue("deliveryLocation", wh.name, { shouldValidate: true });
      }
    }
  };

  const lineCounts = useMemo(() => {
    let shortage = 0;
    let inStore = 0;
    let services = 0;
    for (const line of optionLines) {
      const remaining = Number(line.remainingNeedQty);
      const free = Number(
        line.centralStoreStock?.freeQty ?? line.storeFreeAvailableQty,
      );
      if (line.itemType === "service") services += 1;
      if (line.itemType !== "service" && remaining > 0 && Number(line.suggestedShortageQty) > 0) {
        shortage += 1;
      }
      if (remaining > 0 && free > 0) {
        inStore += 1;
      }
    }
    return {
      all: optionLines.length,
      shortage,
      inStore,
      services,
    };
  }, [optionLines]);

  const filteredLines = useMemo(() => {
    const q = lineSearch.trim().toLowerCase();
    return optionLines.filter((line) => {
      const remaining = Number(line.remainingNeedQty);
      const free = Number(
        line.centralStoreStock?.freeQty ?? line.storeFreeAvailableQty,
      );
      if (lineFilter === "shortage") {
        if (line.itemType === "service" || remaining <= 0 || Number(line.suggestedShortageQty) <= 0) {
          return false;
        }
      } else if (lineFilter === "in_store") {
        if (remaining <= 0 || free <= 0) return false;
      } else if (lineFilter === "services") {
        if (line.itemType !== "service") return false;
      }
      if (!q) return true;
      return `${line.itemName} ${line.sectionName ?? ""} ${line.brandName ?? ""} ${line.itemCode} ${line.specification}`
        .toLowerCase()
        .includes(q);
    });
  }, [optionLines, lineSearch, lineFilter]);

  const lineErrors = useMemo(() => {
    const errs = new Map<string, string>();
    for (const line of optionLines) {
      const sel = selectedLines[line.quotationLineId];
      if (!sel) continue;
      const raw = sel.quantity.trim();
      const num = Number(raw);
      if (!raw || !Number.isFinite(num) || num <= 0) {
        errs.set(line.quotationLineId, "Enter > 0");
        continue;
      }
      if (line.allowFractional === false && !Number.isInteger(num)) {
        errs.set(line.quotationLineId, `Whole ${line.unitSymbol} only`);
        continue;
      }
      const maxAllowed = sel.includeMaxReplenishment
        ? Math.max(Number(line.suggestedOrderQty), Number(line.quotedQty))
        : Number(line.quotedQty);
      if (num > maxAllowed && Number(line.quotedQty) > 0) {
        errs.set(line.quotationLineId, "Exceeds quoted qty");
      }
    }
    return errs;
  }, [optionLines, selectedLines]);

  const totalMaxReplenishmentBoost = useMemo(
    () =>
      optionLines.reduce(
        (sum, line) => sum + Number(line.suggestedReplenishmentQty),
        0,
      ),
    [optionLines],
  );

  const allVisibleSelected =
    filteredLines.length > 0 &&
    filteredLines.every((line) => line.quotationLineId in selectedLines);

  const selectShortageOnly = () => {
    const next: Record<string, SelectedLineState> = {};
    for (const line of optionLines) {
      const remaining = Number(line.remainingNeedQty);
      const shortage = Number(line.suggestedShortageQty);
      if (line.itemType !== "service" && remaining > 0 && shortage > 0) {
        const allowFrac = line.allowFractional !== false;
        const targetQty = includeAllMaxReplenishment
          ? line.suggestedOrderQty
          : line.suggestedShortageQty;
        next[line.quotationLineId] = {
          quantity: formatInputQty(targetQty, allowFrac),
          includeMaxReplenishment:
            includeAllMaxReplenishment &&
            Number(line.suggestedReplenishmentQty) > 0,
          deliveryOverride: selectedLines[line.quotationLineId]?.deliveryOverride ?? null,
        };
      }
    }
    setSelectedLines(next);
  };

  const selectAllMaterials = () => {
    const next: Record<string, SelectedLineState> = {};
    for (const line of optionLines) {
      if (line.itemType === "service") continue;
      const remaining = Number(line.remainingNeedQty);
      if (remaining <= 0) continue;
      const allowFrac = line.allowFractional !== false;
      const defaultQty =
        Number(line.suggestedShortageQty) > 0
          ? line.suggestedShortageQty
          : line.remainingNeedQty;
      next[line.quotationLineId] = {
        quantity: formatInputQty(defaultQty, allowFrac),
        includeMaxReplenishment: false,
        deliveryOverride: selectedLines[line.quotationLineId]?.deliveryOverride ?? null,
      };
    }
    setSelectedLines(next);
  };

  const applyDeliveryModeToSelected = (mode: DeliveryMode) => {
    setSelectedLines((prev) => {
      const next = { ...prev };
      for (const key of Object.keys(next)) {
        next[key] = {
          ...next[key]!,
          deliveryOverride: mode === deliveryDestinationType ? null : mode,
        };
      }
      return next;
    });
  };

  const toggleGlobalMaxReplenishment = () => {
    const nextFlag = !includeAllMaxReplenishment;
    setIncludeAllMaxReplenishment(nextFlag);
    setSelectedLines((prev) => {
      const next = { ...prev };
      for (const line of optionLines) {
        if (line.itemType === "service") continue;
        const allowFrac = line.allowFractional !== false;
        const rep = Number(line.suggestedReplenishmentQty);
        const shortage = Number(line.suggestedShortageQty);
        if (nextFlag) {
          if (line.quotationLineId in next && rep > 0) {
            next[line.quotationLineId] = {
              ...next[line.quotationLineId]!,
              quantity: formatInputQty(line.suggestedOrderQty, allowFrac),
              includeMaxReplenishment: true,
            };
          } else if (!(line.quotationLineId in next) && rep > 0 && Number(line.remainingNeedQty) > 0) {
            next[line.quotationLineId] = {
              quantity: formatInputQty(line.suggestedOrderQty, allowFrac),
              includeMaxReplenishment: true,
              deliveryOverride: null,
            };
          }
        } else if (line.quotationLineId in next) {
          if (shortage > 0) {
            next[line.quotationLineId] = {
              ...next[line.quotationLineId]!,
              quantity: formatInputQty(line.suggestedShortageQty, allowFrac),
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
    const allowFrac = line.allowFractional !== false;
    setSelectedLines((prev) => {
      const current = prev[line.quotationLineId];
      if (!current) {
        return {
          ...prev,
          [line.quotationLineId]: {
            quantity: formatInputQty(line.suggestedOrderQty, allowFrac),
            includeMaxReplenishment: true,
            deliveryOverride: null,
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
          ...current,
          quantity: formatInputQty(nextQty, allowFrac),
          includeMaxReplenishment: nextFlag,
        },
      };
    });
  };

  const isConsumableMode = requestCategory === "site_consumable";
  const hasNonConsumableSelected = consumableLines.some((l) => l.itemType !== "consumable");
  const activeCatalogItems = options.data?.activeCatalogItems ?? [];

  const createMutation = useMutation({
    mutationFn: async (values: HeaderFormValues) => {
      if (!projectId) {
        throw new Error("Choose a started project.");
      }
      if (deliveryDestinationType === "central_warehouse" && !activeDeliveryWarehouseId) {
        throw new Error("Choose a Central Warehouse.");
      }
      if (isConsumableMode) {
        if (consumableLines.length === 0) {
          throw new Error("Add at least one site consumable item.");
        }
        return createProcurementRequisition({
          projectId,
          requestCategory: "site_consumable",
          deliveryDestinationType,
          deliveryWarehouseId:
            deliveryDestinationType === "central_warehouse"
              ? activeDeliveryWarehouseId
              : null,
          warehouseId: activeStockWarehouseId || undefined,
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
            deliveryDestinationType,
            destinationType:
              deliveryDestinationType === "direct_to_site"
                ? "direct_to_site"
                : "warehouse",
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
            if (projQty > remainingNum && remainingNum > 0) {
              projQty = Math.min(projQty, quotedMax);
            }
          }

          const lineMode = state.deliveryOverride ?? deliveryDestinationType;

          return {
            quotationLineId,
            quantity: total.toFixed(4),
            projectAllocationQty: projQty.toFixed(4),
            storeReplenishmentQty: storeQty.toFixed(4),
            deliveryDestinationType: state.deliveryOverride ?? null,
            destinationType:
              lineMode === "direct_to_site"
                ? ("direct_to_site" as const)
                : ("warehouse" as const),
          };
        },
      );

      return createProcurementRequisition({
        projectId,
        requestCategory: "boq_scope",
        quotationRevisionId: acceptedQuotation.quotationRevisionId,
        deliveryDestinationType,
        deliveryWarehouseId:
          deliveryDestinationType === "central_warehouse"
            ? activeDeliveryWarehouseId
            : null,
        warehouseId: activeStockWarehouseId || undefined,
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
          : deliveryDestinationType === "direct_to_site"
            ? "Direct-to-Site procurement requisition created."
            : "Central Warehouse procurement requisition created.",
      );
      navigate(`/procurement/requisitions/${requisition.id}`);
    },
    onError: (error) => {
      toast.error(getApiErrorMessage(error));
    },
  });

  const selectedCount = isConsumableMode
    ? consumableLines.length
    : Object.keys(selectedLines).length;

  const purchaseManagerId = form.watch("purchaseManagerUserId");
  const deliveryLocVal = form.watch("deliveryLocation");
  const titleVal = form.watch("title");

  const disableReason = useMemo(() => {
    if (!projectId) return "Choose a started project";
    if (!isConsumableMode && !acceptedQuotation) return "No accepted quotation on project";
    if (!titleVal?.trim() || titleVal.trim().length < 2) return "Enter a requisition title";
    if (!purchaseManagerId) return "Choose a Purchase Manager";
    if (deliveryDestinationType === "central_warehouse" && !activeDeliveryWarehouseId) {
      return "Choose a Central Warehouse";
    }
    if (!deliveryLocVal?.trim() || deliveryLocVal.trim().length < 3) {
      return "Enter a delivery location";
    }
    if (selectedCount === 0) return "Select at least 1 line";
    if (isConsumableMode) {
      if (reason.trim().length < 5) return "Enter consumable reason (min 5 chars)";
      if (consumableLines.some((l) => !(Number(l.quantity) > 0))) return "Fix consumable quantity";
      if (hasNonConsumableSelected && nonConsumableExceptionReason.trim().length < 5) {
        return "Add non-consumable exception reason";
      }
    } else if (lineErrors.size > 0) {
      return `Fix ${lineErrors.size} invalid ${lineErrors.size === 1 ? "quantity" : "quantities"}`;
    }
    return null;
  }, [
    projectId,
    isConsumableMode,
    acceptedQuotation,
    titleVal,
    purchaseManagerId,
    deliveryDestinationType,
    activeDeliveryWarehouseId,
    deliveryLocVal,
    selectedCount,
    reason,
    consumableLines,
    hasNonConsumableSelected,
    nonConsumableExceptionReason,
    lineErrors.size,
  ]);

  const onSubmit = form.handleSubmit((values) => {
    if (disableReason) return;
    createMutation.mutate(values);
  });

  const mirUrl = acceptedQuotation
    ? `/procurement/fulfillment?quotationRevisionId=${acceptedQuotation.quotationRevisionId}${activeStockWarehouseId ? `&warehouseId=${activeStockWarehouseId}` : ""}`
    : "/procurement/fulfillment";

  const activeCentralWhName =
    storeWarehouses.find((w) => w.id === activeStockWarehouseId)?.name ??
    "Central Warehouse";

  return (
    <Sheet open={open} onOpenChange={handleClose}>
      <SheetContent
        side="right"
        className="flex h-[100dvh] w-[96vw] max-w-[1380px] sm:max-w-[1380px] flex-col gap-0 overflow-hidden p-0"
      >
        <TooltipProvider delayDuration={150}>
          {/* ZONE 1 — Compact Sticky Header */}
          <SheetHeader className="shrink-0 border-b bg-card px-6 py-3.5 pr-14">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <SheetTitle className="text-lg font-semibold tracking-tight">
                  New Project Requisition
                </SheetTitle>
                <SheetDescription className="mt-0.5 text-xs">
                  BOQ quantities &amp; customer-approved makes checked live against{" "}
                  <strong>{activeCentralWhName}</strong>.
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
            {/* ZONE 2 — Compact Pinned Controls Strip */}
            <div className="shrink-0 border-b bg-muted/15 px-6 py-3 space-y-2.5">
              {options.isError && (
                <Alert variant="destructive" className="py-2">
                  <AlertCircle className="size-4" />
                  <AlertDescription className="text-xs">
                    {getApiErrorMessage(options.error, "Creation options are unavailable.")}
                  </AlertDescription>
                </Alert>
              )}

              {/* Row A — Single Horizontal Compact Form Grid */}
              <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-12 items-end">
                <div className="space-y-1 lg:col-span-3">
                  <div className="flex items-center justify-between">
                    <Label className="text-[11px] font-semibold">
                      Project <span className="text-destructive">*</span>
                    </Label>
                    <div className="inline-flex rounded border bg-background p-0.5 text-[10px]">
                      <button
                        type="button"
                        onClick={() => setRequestCategory("boq_scope")}
                        className={cn(
                          "rounded px-1.5 py-0.5 font-medium transition-colors",
                          !isConsumableMode
                            ? "bg-primary text-primary-foreground"
                            : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        BOQ Scope
                      </button>
                      <button
                        type="button"
                        onClick={() => setRequestCategory("site_consumable")}
                        className={cn(
                          "rounded px-1.5 py-0.5 font-medium transition-colors",
                          isConsumableMode
                            ? "bg-primary text-primary-foreground"
                            : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        Consumable
                      </button>
                    </div>
                  </div>
                  <SearchableSelect
                    value={projectId}
                    onValueChange={handleProjectChange}
                    options={projects.map((item) => ({
                      value: item.id,
                      label: `${item.projectNumber} · ${item.title}`,
                    }))}
                    placeholder="Select started project…"
                    searchPlaceholder="Search project…"
                    triggerClassName="h-8 text-xs"
                  />
                </div>

                {/* Delivery Destination Segmented Toggle */}
                <div className="space-y-1 lg:col-span-4">
                  <div className="flex items-center justify-between">
                    <Label className="text-[11px] font-semibold">
                      Delivery Destination <span className="text-destructive">*</span>
                    </Label>
                    <span className="text-[10px] text-muted-foreground">
                      {deliveryDestinationType === "direct_to_site"
                        ? "Enables Site DC on PO"
                        : "Receives into Central Store"}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <div className="inline-flex shrink-0 rounded-md border bg-background p-0.5">
                      <button
                        type="button"
                        onClick={() => handleDeliveryModeChange("direct_to_site")}
                        className={cn(
                          "inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium transition-colors",
                          deliveryDestinationType === "direct_to_site"
                            ? "bg-amber-500/20 text-amber-300 border border-amber-500/40"
                            : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        <Truck className="size-3" />
                        Direct to Site
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeliveryModeChange("central_warehouse")}
                        className={cn(
                          "inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium transition-colors",
                          deliveryDestinationType === "central_warehouse"
                            ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40"
                            : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        <Warehouse className="size-3" />
                        Central Warehouse
                      </button>
                    </div>
                    {deliveryDestinationType === "central_warehouse" ? (
                      <Select
                        value={activeDeliveryWarehouseId}
                        onValueChange={(v) => {
                          setDeliveryWarehouseId(v);
                          const wh = storeWarehouses.find((w) => w.id === v);
                          if (wh) {
                            form.setValue("deliveryLocation", wh.name, {
                              shouldValidate: true,
                            });
                          }
                        }}
                      >
                        <SelectTrigger className="h-8 flex-1 text-xs">
                          <SelectValue placeholder="Choose warehouse…" />
                        </SelectTrigger>
                        <SelectContent>
                          {storeWarehouses.map((wh) => (
                            <SelectItem key={wh.id} value={wh.id} className="text-xs">
                              {wh.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    ) : (
                      <Input
                        id="req-delivery-location"
                        className="h-8 flex-1 text-xs"
                        placeholder={
                          selectedProject?.siteName
                            ? `${selectedProject.siteName} address`
                            : "Project Site Address *"
                        }
                        {...form.register("deliveryLocation")}
                      />
                    )}
                  </div>
                </div>

                <div className="space-y-1 lg:col-span-2">
                  <Label htmlFor="req-title" className="text-[11px] font-semibold">
                    Title <span className="text-destructive">*</span>
                  </Label>
                  <Input
                    id="req-title"
                    className="h-8 text-xs"
                    placeholder="Material Requisition"
                    {...form.register("title")}
                  />
                </div>

                <div className="space-y-1 lg:col-span-2">
                  <Label className="text-[11px] font-semibold">
                    Purchase Manager <span className="text-destructive">*</span>
                  </Label>
                  <SearchableSelect
                    value={purchaseManagerId}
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
                    placeholder="Select PM…"
                    searchPlaceholder="Search manager…"
                    triggerClassName="h-8 text-xs"
                  />
                </div>

                <div className="space-y-1 lg:col-span-1">
                  <Label htmlFor="req-required-by" className="text-[11px] font-semibold">
                    Req. By <span className="text-destructive">*</span>
                  </Label>
                  <Input
                    id="req-required-by"
                    type="date"
                    className="h-8 px-1.5 font-mono text-[11px] tabular-nums"
                    {...form.register("requiredBy")}
                  />
                </div>
              </div>

              {/* Compact Notes + Source Warehouse indicator */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowNotesInput((v) => !v)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:underline"
                  >
                    <Plus className="size-3" />
                    {showNotesInput ? "Hide Internal Notes" : "Add Internal Notes"}
                  </button>
                  {selectedProject?.siteName && deliveryDestinationType === "direct_to_site" && (
                    <span className="rounded border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[11px] text-amber-300">
                      Site: {selectedProject.siteName}
                    </span>
                  )}
                </div>

                {storeWarehouses.length > 1 && (
                  <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                    <Warehouse className="size-3" />
                    <span>Stock check source:</span>
                    <Select
                      value={activeStockWarehouseId}
                      onValueChange={setStockSourceWarehouseId}
                    >
                      <SelectTrigger className="h-6 w-48 text-[11px]">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {storeWarehouses.map((wh) => (
                          <SelectItem key={wh.id} value={wh.id} className="text-xs">
                            {wh.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}
              </div>

              {showNotesInput && (
                <Input
                  id="req-notes"
                  className="h-8 text-xs"
                  placeholder="Internal notes, delivery instructions, or inspection remarks…"
                  {...form.register("notes")}
                />
              )}

              {/* Row B — Line Filter & Bulk Action Toolbar */}
              {!isConsumableMode && projectId && acceptedQuotation && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-border/60">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <div className="relative w-60">
                      <Search className="pointer-events-none absolute left-2.5 top-2 size-3.5 text-muted-foreground" />
                      <Input
                        value={lineSearch}
                        onChange={(e) => setLineSearch(e.target.value)}
                        placeholder="Filter by item name, section, or make…"
                        className="h-7 pl-8 pr-7 text-xs"
                      />
                      {lineSearch && (
                        <button
                          type="button"
                          aria-label="Clear filter"
                          onClick={() => setLineSearch("")}
                          className="absolute right-2 top-1.5 text-muted-foreground hover:text-foreground"
                        >
                          <X className="size-3.5" />
                        </button>
                      )}
                    </div>
                    {(
                      [
                        ["all", `All (${lineCounts.all})`],
                        ["shortage", `Shortage (${lineCounts.shortage})`],
                        ["in_store", `In Store / MIR (${lineCounts.inStore})`],
                        ["services", `Services (${lineCounts.services})`],
                      ] as const
                    ).map(([id, label]) => (
                      <Button
                        key={id}
                        type="button"
                        size="sm"
                        variant={lineFilter === id ? "secondary" : "ghost"}
                        className="h-7 px-2 text-[11px]"
                        onClick={() => setLineFilter(id)}
                      >
                        {label}
                      </Button>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 px-2 text-[11px]"
                      onClick={selectShortageOnly}
                    >
                      Select Shortages
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 px-2 text-[11px]"
                      onClick={selectAllMaterials}
                    >
                      Select All Materials
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-[11px]"
                      onClick={() => setSelectedLines({})}
                    >
                      Clear
                    </Button>
                    {selectedCount > 0 && (
                      <Select
                        onValueChange={(v) =>
                          applyDeliveryModeToSelected(v as DeliveryMode)
                        }
                      >
                        <SelectTrigger className="h-7 w-44 text-[11px]">
                          <SelectValue placeholder="Apply Delivery to Selected ▾" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="direct_to_site" className="text-xs">
                            Direct to Site
                          </SelectItem>
                          <SelectItem value="central_warehouse" className="text-xs">
                            Central Warehouse
                          </SelectItem>
                        </SelectContent>
                      </Select>
                    )}
                    {totalMaxReplenishmentBoost > 0 && (
                      <Button
                        type="button"
                        size="sm"
                        variant={includeAllMaxReplenishment ? "default" : "outline"}
                        className="h-7 px-2 text-[11px]"
                        onClick={toggleGlobalMaxReplenishment}
                      >
                        <Sparkles className="mr-1 size-3" />
                        Max Replenish (+{fmtQty(totalMaxReplenishmentBoost)})
                      </Button>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* ZONE 3 — Single Scrollable Workspace (No Nested Scrollbar) */}
            <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4 space-y-4">
              {createMutation.isError && (
                <Alert variant="destructive">
                  <AlertCircle className="size-4" />
                  <AlertDescription className="text-xs">
                    {getApiErrorMessage(createMutation.error)}
                  </AlertDescription>
                </Alert>
              )}

              {!projectId && (
                <div className="rounded-lg border border-dashed p-10 text-center text-xs text-muted-foreground">
                  Select a started project above to load its Accepted Quotation lines and live Central Store stock.
                </div>
              )}

              {projectId && selectedProject?.managers.length === 0 && (
                <Alert variant="destructive">
                  <AlertCircle className="size-4" />
                  <AlertDescription className="text-xs">
                    No eligible purchase manager is assigned as a member of this project.
                  </AlertDescription>
                </Alert>
              )}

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
                      {selectedProject.projectNumber} has no formally Accepted Quotation revision.
                    </AlertDescription>
                  </Alert>
                )}

              {isConsumableMode && projectId && (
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
                            ? a.name.localeCompare(b.name)
                            : a.itemType === "consumable"
                              ? -1
                              : 1,
                        )
                        .filter((item) => !consumableLines.some((l) => l.itemId === item.id))
                        .map((item) => ({
                          value: item.id,
                          label: `${item.name} (${item.unitSymbol})`,
                          meta: `${item.code} · ${item.itemType === "consumable" ? "Consumable" : "Standard"}`,
                        }))}
                      placeholder="Choose item (consumables prioritized)…"
                      searchPlaceholder="Search item name or code…"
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
                              <span className="font-semibold text-foreground">{line.name}</span>
                              <Badge
                                variant={line.itemType === "consumable" ? "secondary" : "destructive"}
                                className="h-4 px-1 text-[9px]"
                              >
                                {line.itemType === "consumable" ? "Consumable" : "Standard"}
                              </Badge>
                            </div>
                            <p className="font-mono text-[11px] text-muted-foreground">{line.code}</p>
                          </div>
                          <div className="flex items-center gap-2">
                            <Input
                              type="text"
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
                          One or more selected items are Standard items. PM or Management justification is required.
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

              {!isConsumableMode && projectId && acceptedQuotation && (
                options.isFetching && optionLines.length === 0 ? (
                  <div className="space-y-2 rounded-lg border p-4">
                    <Skeleton className="h-8 w-full" />
                    <Skeleton className="h-12 w-full" />
                    <Skeleton className="h-12 w-full" />
                  </div>
                ) : (
                  <div className="rounded-lg border">
                    <Table>
                      <TableHeader className="sticky top-0 z-10 border-b bg-card/95 backdrop-blur-xs">
                        <TableRow className="hover:bg-transparent">
                          <TableHead className="w-10 px-3 py-2.5">
                            <Checkbox
                              checked={allVisibleSelected}
                              aria-label="Select all visible lines"
                              onCheckedChange={(value) =>
                                setSelectedLines((current) => {
                                  const next = { ...current };
                                  for (const line of filteredLines) {
                                    if (value === true) {
                                      if (!(line.quotationLineId in next)) {
                                        const allowFrac = line.allowFractional !== false;
                                        const defaultQty =
                                          Number(line.suggestedShortageQty) > 0
                                            ? line.suggestedShortageQty
                                            : Number(line.remainingNeedQty) > 0
                                              ? line.remainingNeedQty
                                              : line.quotedQty;
                                        next[line.quotationLineId] = {
                                          quantity: formatInputQty(defaultQty, allowFrac),
                                          includeMaxReplenishment: false,
                                          deliveryOverride: null,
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
                          <TableHead className="min-w-[300px] px-3 py-2.5 text-xs font-semibold">
                            Item &amp; Approved Make
                          </TableHead>
                          <TableHead className="w-28 whitespace-nowrap px-3 py-2.5 text-right text-xs font-semibold">
                            BOQ / Rem
                          </TableHead>
                          <TableHead className="w-40 whitespace-nowrap px-3 py-2.5 text-right text-xs font-semibold">
                            Central Store Stock
                          </TableHead>
                          <TableHead className="w-36 px-3 py-2.5 text-xs font-semibold">
                            Delivery
                          </TableHead>
                          <TableHead className="w-32 px-3 py-2.5 text-right text-xs font-semibold">
                            Req Qty
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {filteredLines.length === 0 ? (
                          <TableRow>
                            <TableCell
                              colSpan={6}
                              className="py-10 text-center text-xs text-muted-foreground"
                            >
                              {lineSearch || lineFilter !== "all"
                                ? "No quotation lines match the active filter."
                                : "No line items found on the accepted quotation."}
                            </TableCell>
                          </TableRow>
                        ) : (
                          filteredLines.map((line, index) => {
                            const sel = selectedLines[line.quotationLineId];
                            const checked = Boolean(sel);
                            const errMsg = lineErrors.get(line.quotationLineId);
                            const allowFrac = line.allowFractional !== false;
                            const isService = line.itemType === "service";
                            const remaining = Number(line.remainingNeedQty);
                            const free = Number(
                              line.centralStoreStock?.freeQty ??
                                line.storeFreeAvailableQty,
                            );
                            const onHand = Number(
                              line.centralStoreStock?.onHand ?? line.storeOnHandQty,
                            );
                            const reserved = Number(
                              line.centralStoreStock?.reserved ??
                                line.storeReservedQty,
                            );
                            const replenishment = Number(
                              line.suggestedReplenishmentQty,
                            );
                            const incoming = Number(line.incomingOpenPoQty);
                            const effectiveLineMode: DeliveryMode =
                              sel?.deliveryOverride ?? deliveryDestinationType;
                            const prevSection =
                              index > 0 ? filteredLines[index - 1]?.sectionName : null;
                            const showSectionRow =
                              Boolean(line.sectionName) &&
                              line.sectionName !== prevSection;

                            const stockBadgeTone =
                              remaining <= 0
                                ? "border-zinc-500/20 bg-zinc-500/10 text-zinc-600 dark:text-zinc-400"
                                : free >= remaining
                                  ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                                  : free > 0
                                    ? "border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-400"
                                    : "border-rose-500/25 bg-rose-500/10 text-rose-700 dark:text-rose-400";

                            return (
                              <Fragment key={line.quotationLineId}>
                                {showSectionRow && (
                                  <TableRow className="bg-muted/40 hover:bg-muted/40">
                                    <TableCell
                                      colSpan={6}
                                      className="px-4 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground"
                                    >
                                      {line.sectionName}
                                    </TableCell>
                                  </TableRow>
                                )}
                                <TableRow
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
                                              Number(line.suggestedShortageQty) > 0
                                                ? line.suggestedShortageQty
                                                : remaining > 0
                                                  ? line.remainingNeedQty
                                                  : line.quotedQty;
                                            next[line.quotationLineId] = {
                                              quantity: formatInputQty(
                                                defaultQty,
                                                allowFrac,
                                              ),
                                              includeMaxReplenishment: false,
                                              deliveryOverride: null,
                                            };
                                          } else {
                                            delete next[line.quotationLineId];
                                          }
                                          return next;
                                        })
                                      }
                                    />
                                  </TableCell>

                                  <TableCell className="max-w-[380px] px-3 py-2.5 align-top whitespace-normal">
                                    <div className="text-xs font-medium text-foreground">
                                      {line.itemName}
                                    </div>
                                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                                      <Badge
                                        variant="outline"
                                        className="h-5 gap-1 border-primary/25 bg-primary/5 px-1.5 text-[10px] font-medium text-primary"
                                      >
                                        <Lock className="size-2.5" />
                                        {line.brandName
                                          ? `Make: ${line.brandName}`
                                          : "Unbranded"}
                                      </Badge>
                                      <span className="font-mono text-[11px] text-muted-foreground">
                                        {line.itemCode}
                                      </span>
                                      {isService && (
                                        <Badge
                                          variant="outline"
                                          className="h-5 border-amber-500/40 bg-amber-500/10 px-1.5 text-[10px] text-amber-300"
                                        >
                                          Service · Excluded by default
                                        </Badge>
                                      )}
                                    </div>
                                    {line.specification && (
                                      <ExpandableSpec text={line.specification} />
                                    )}
                                  </TableCell>

                                  <TableCell className="whitespace-nowrap px-3 py-2.5 text-right align-top font-mono text-xs tabular-nums">
                                    <div className="font-medium text-foreground">
                                      {fmtQty(line.quotedQty, allowFrac)}{" "}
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
                                        {fmtQty(line.remainingNeedQty, allowFrac)}
                                      </span>
                                    </div>
                                  </TableCell>

                                  <TableCell className="whitespace-nowrap px-3 py-2.5 text-right align-top">
                                    {isService ? (
                                      <span className="text-[11px] text-muted-foreground">
                                        Non-stock service
                                      </span>
                                    ) : (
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
                                              Free: {fmtQty(free, allowFrac)}{" "}
                                              {line.unitSymbol}
                                            </Badge>
                                            <span className="font-mono text-[10px] tabular-nums text-muted-foreground">
                                              On-hand: {fmtQty(onHand, allowFrac)} · Res:{" "}
                                              {fmtQty(reserved, allowFrac)}
                                            </span>
                                            {incoming > 0 && (
                                              <span className="font-mono text-[10px] tabular-nums text-sky-600 dark:text-sky-400">
                                                In-PO: {fmtQty(incoming, allowFrac)}
                                              </span>
                                            )}
                                          </div>
                                        </TooltipTrigger>
                                        <TooltipContent
                                          side="left"
                                          className="space-y-1 font-mono text-[11px] tabular-nums"
                                        >
                                          <div>
                                            Central On-Hand: {fmtQty(onHand, allowFrac)}{" "}
                                            {line.unitSymbol}
                                          </div>
                                          <div>
                                            Central Reserved: {fmtQty(reserved, allowFrac)}{" "}
                                            {line.unitSymbol}
                                          </div>
                                          <div>
                                            Central Free: {fmtQty(free, allowFrac)}{" "}
                                            {line.unitSymbol}
                                          </div>
                                          {Number(line.siteStockOnHandQty ?? 0) > 0 && (
                                            <div>
                                              Site Store On-Hand:{" "}
                                              {fmtQty(line.siteStockOnHandQty!, allowFrac)}{" "}
                                              {line.unitSymbol}
                                            </div>
                                          )}
                                          <div>
                                            Incoming Open PO: {fmtQty(incoming, allowFrac)}{" "}
                                            {line.unitSymbol}
                                          </div>
                                        </TooltipContent>
                                      </Tooltip>
                                    )}
                                  </TableCell>

                                  <TableCell className="px-3 py-2.5 align-top">
                                    <button
                                      type="button"
                                      disabled={!checked}
                                      onClick={() =>
                                        setSelectedLines((prev) => {
                                          const cur = prev[line.quotationLineId];
                                          if (!cur) return prev;
                                          const nextMode: DeliveryMode =
                                            effectiveLineMode === "direct_to_site"
                                              ? "central_warehouse"
                                              : "direct_to_site";
                                          return {
                                            ...prev,
                                            [line.quotationLineId]: {
                                              ...cur,
                                              deliveryOverride:
                                                nextMode === deliveryDestinationType
                                                  ? null
                                                  : nextMode,
                                            },
                                          };
                                        })
                                      }
                                      className={cn(
                                        "inline-flex items-center gap-1 rounded border px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap",
                                        !checked && "opacity-45 cursor-not-allowed",
                                        effectiveLineMode === "direct_to_site"
                                          ? "border-amber-500/40 bg-amber-500/10 text-amber-300"
                                          : "border-emerald-500/40 bg-emerald-500/10 text-emerald-300",
                                      )}
                                      title="Click to toggle per-line delivery override"
                                    >
                                      {effectiveLineMode === "direct_to_site" ? (
                                        <>
                                          <Truck className="size-3" />
                                          Direct to Site
                                        </>
                                      ) : (
                                        <>
                                          <Warehouse className="size-3" />
                                          Central Store
                                        </>
                                      )}
                                    </button>
                                  </TableCell>

                                  <TableCell className="px-3 py-2 align-top">
                                    <div className="space-y-1">
                                      <Input
                                        aria-label={`Order quantity for ${line.itemName}`}
                                        disabled={!checked}
                                        type="text"
                                        inputMode="decimal"
                                        placeholder="0"
                                        className={cn(
                                          "h-8 text-right font-mono text-xs tabular-nums",
                                          errMsg &&
                                            "border-destructive focus-visible:ring-destructive",
                                        )}
                                        value={sel?.quantity ?? ""}
                                        onChange={(event) =>
                                          setSelectedLines((current) => {
                                            const prev = current[line.quotationLineId];
                                            if (!prev) return current;
                                            return {
                                              ...current,
                                              [line.quotationLineId]: {
                                                ...prev,
                                                quantity: event.target.value,
                                              },
                                            };
                                          })
                                        }
                                      />
                                      {replenishment > 0 && (
                                        <div className="flex items-center justify-end">
                                          <button
                                            type="button"
                                            onClick={() =>
                                              toggleLineMaxReplenishment(line)
                                            }
                                            className={cn(
                                              "inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 font-mono text-[10px] tabular-nums transition-colors",
                                              sel?.includeMaxReplenishment
                                                ? "bg-primary/15 font-semibold text-primary"
                                                : "bg-muted text-muted-foreground hover:bg-muted/80 hover:text-foreground",
                                            )}
                                          >
                                            <Plus className="size-2.5" />
                                            Max ({fmtQty(replenishment, allowFrac)})
                                          </button>
                                        </div>
                                      )}
                                      {errMsg && (
                                        <p className="text-right text-[10px] text-destructive">
                                          {errMsg}
                                        </p>
                                      )}
                                    </div>
                                  </TableCell>
                                </TableRow>
                              </Fragment>
                            );
                          })
                        )}
                      </TableBody>
                    </Table>
                  </div>
                )
              )}
            </div>

            {/* ZONE 4 — Sticky Footer */}
            <SheetFooter className="flex shrink-0 flex-col gap-3 border-t bg-card px-6 py-3.5 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                <span>
                  <strong className="font-mono tabular-nums text-foreground">
                    {selectedCount}
                  </strong>{" "}
                  {isConsumableMode ? "consumable" : "material"}{" "}
                  {selectedCount === 1 ? "line" : "lines"} selected ·{" "}
                  <strong className="text-foreground">
                    {deliveryDestinationType === "direct_to_site"
                      ? "Direct to Site"
                      : "Central Warehouse"}
                  </strong>
                </span>
                {acceptedQuotation && lineCounts.inStore > 0 && (
                  <>
                    <span className="text-border">•</span>
                    <span className="inline-flex items-center gap-1.5">
                      <Boxes className="size-3.5 text-emerald-600 dark:text-emerald-400" />
                      <span>
                        <strong className="font-mono tabular-nums text-foreground">
                          {lineCounts.inStore}
                        </strong>{" "}
                        {lineCounts.inStore === 1 ? "item" : "items"} available in
                        Central Store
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

              <div className="flex flex-wrap items-center justify-end gap-2.5">
                {disableReason && !createMutation.isPending && (
                  <span className="rounded border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-[11px] font-medium text-amber-300">
                    {disableReason}
                  </span>
                )}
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
                  disabled={createMutation.isPending || Boolean(disableReason)}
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
