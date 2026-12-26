import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { ProjectLocationPicker } from "@/components/site-layout/ProjectLocationPicker";
import { useSearchParams } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowDownLeft,
  ArrowRight,
  ArrowRightLeft,
  ArrowUp,
  ArrowUpDown,
  ArrowUpRight,
  BookmarkCheck,
  Boxes,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  Copy,
  Download,
  Eye,
  FileText,
  History,
  Image as ImageIcon,
  Info,
  Layers,
  Loader2,
  MoreHorizontal,
  Package,
  PackageCheck,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  ShieldAlert,
  SlidersHorizontal,
  Trash2,
  Truck,
  Warehouse as WarehouseIcon,
  X,
} from "lucide-react";

import {
  acceptSiteReturn,
  approveMir,
  cancelMir,
  consumableCatalogQuery,
  createMir,
  createReplenishmentRequest,
  createStockDocument,
  createStockTransfer,
  createWarehouse,
  deliveryChallanPdfUrl,
  deliveryChallanPodPhotoUrl,
  deliveryChallansQuery,
  dispatchMir,
  dispatchStockTransfer,
  inventoryQueryKeys,
  mirQuery,
  postGrnToStock,
  receiveStockTransfer,
  releaseStockReservation,
  replenishmentRequestsQuery,
  siteReturnsQuery,
  stockBalancesQuery,
  stockLedgerQuery,
  stockReservationsQuery,
  stockTransfersQuery,
  thresholdsQuery,
  upsertThreshold,
  warehousesQuery,
  type DeliveryChallan,
  type MaterialIssueRequest,
  type StockTransfer,
  type Warehouse,
} from "@/api/inventory";
import { projectsQuery } from "@/api/projects";
import { currentUserQuery } from "@/api/auth";
import { getApiErrorMessage } from "@/api/client";
import { itemOfferingsQuery, masterListQuery, type Item } from "@/api/masters";
import { DataExchangeToolbar } from "@/components/data-exchange/DataExchangeToolbar";
import {
  ResolveDiscrepancyDialog,
  type ResolveDiscrepancyTarget,
} from "./components/ResolveDiscrepancyDialog";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  SearchableSelect,
  type SearchableSelectOption,
} from "@/components/ui/searchable-select";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

// ─── Shared Constants & Types ──────────────────────────────────────────────

const STATUS_BADGE_BASE = "text-[10px] font-medium capitalize border";
const SELECT_TRIGGER_CLASS = "w-full min-w-0 h-9 text-xs [&>span]:truncate";

const VALID_TABS = [
  "balances",
  "thresholds",
  "mir",
  "challans",
  "returns",
  "ledger",
  "transfers",
  "reservations",
  "warehouses",
] as const;

type TabValue = (typeof VALID_TABS)[number];
type BalanceHealthFilter =
  | "all"
  | "available"
  | "low_stock"
  | "reserved"
  | "out_of_stock"
  | "in_transit";
type BalanceSortKey = "itemName" | "onHand" | "available" | "reserved";

type ThresholdTarget = {
  warehouseId: string;
  itemId: string;
  itemCode: string;
  itemName: string;
  brandOfferingId: string | null;
  brandName: string | null;
  unitSymbol: string;
  minStock: string;
  maxStock: string;
};

type CatalogItemOption = {
  itemId: string;
  itemCode: string;
  itemName: string;
  brandName: string | null;
  unitSymbol: string;
  availableByWarehouse: Record<string, number>;
  totalAvailable: number;
};

const DOC_TYPE_META: Record<
  "opening_balance" | "site_issue" | "site_return" | "adjustment",
  {
    label: string;
    shortDesc: string;
    hint: string;
    direction: "in" | "out";
    needsSource: boolean;
    needsDest: boolean;
  }
> = {
  opening_balance: {
    label: "Opening Balance",
    shortDesc: "Initial physical stock",
    hint: "Credits initial physical stock into the Destination Warehouse (MAIN).",
    direction: "in",
    needsSource: false,
    needsDest: true,
  },
  site_return: {
    label: "Site Return",
    shortDesc: "Unused material return",
    hint: "Credits unused site material back into the Destination Warehouse (MAIN).",
    direction: "in",
    needsSource: false,
    needsDest: true,
  },
  adjustment: {
    label: "Audited Adjustment",
    shortDesc: "Positive stock variance",
    hint: "Credits audited physical count surplus into the Destination Warehouse (MAIN).",
    direction: "in",
    needsSource: false,
    needsDest: true,
  },
  site_issue: {
    label: "Site Issue (Admin Override)",
    shortDesc: "Emergency / migration MAIN -> SITE",
    hint: "System Administrator emergency override only. Moves stock MAIN -> SITE directly with mandatory Project + Reason audit. All normal dispatches must use MIR -> DC -> POD.",
    direction: "out",
    needsSource: true,
    needsDest: false,
  },
};

function StockLineBrandOfferingPicker({
  itemId,
  value,
  onChange,
  fallbackLabel,
}: {
  itemId: string;
  value: string;
  onChange: (offeringId: string) => void;
  fallbackLabel?: string | null;
}) {
  const offeringsQuery = useQuery({
    ...itemOfferingsQuery(itemId),
    enabled: Boolean(itemId),
  });

  const options = useMemo<SearchableSelectOption[]>(() => {
    const base: SearchableSelectOption[] = [
      {
        value: "__generic__",
        label: "Generic / Unbranded",
        meta: "No specific brand offering",
      },
    ];
    for (const off of offeringsQuery.data ?? []) {
      if (off.status !== "active") continue;
      base.push({
        value: off.id,
        label: `${off.brandName ?? "Generic"} · ${off.manufacturerModel}`,
        meta: off.manufacturerSku || undefined,
        keywords: [off.brandName ?? "", off.manufacturerModel, off.manufacturerSku ?? ""],
      });
    }
    if (value && value !== "__generic__" && !base.some((o) => o.value === value) && fallbackLabel) {
      base.push({ value, label: fallbackLabel });
    }
    return base;
  }, [offeringsQuery.data, value, fallbackLabel]);

  return (
    <SearchableSelect
      value={value || "__generic__"}
      onValueChange={(next) => onChange(next === "__generic__" ? "" : next)}
      options={options}
      disabled={!itemId}
      placeholder={itemId ? "Generic / Choose brand…" : "Pick item first"}
      searchPlaceholder="Search brand or model…"
      emptyText="No active brand offerings."
    />
  );
}

function escapeCsvCell(value: unknown): string {
  let str = String(value ?? "");
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function downloadCsv(
  filename: string,
  headers: string[],
  rows: Array<Array<unknown>>,
) {
  const csv = [
    headers.map(escapeCsvCell).join(","),
    ...rows.map((row) => row.map(escapeCsvCell).join(",")),
  ].join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

// ─── Semantic Status Badges ────────────────────────────────────────────────

function MirStatusBadge({ status }: { status: string }) {
  const map: Record<string, string> = {
    pending_approval:
      "bg-amber-500/10 text-amber-700 border-amber-500/30 dark:text-amber-300",
    open: "bg-blue-500/10 text-blue-600 border-blue-500/20 dark:text-blue-400",
    ready_for_dispatch:
      "bg-blue-500/10 text-blue-600 border-blue-500/20 dark:text-blue-400",
    awaiting_stock:
      "bg-amber-500/10 text-amber-700 border-amber-500/30 dark:text-amber-300",
    partially_dispatched:
      "bg-amber-500/10 text-amber-600 border-amber-500/20 dark:text-amber-400",
    partially_dispatched_awaiting_stock:
      "bg-amber-500/10 text-amber-700 border-amber-500/30 dark:text-amber-300",
    dispatched:
      "bg-indigo-500/10 text-indigo-600 border-indigo-500/20 dark:text-indigo-400",
    fulfilled_direct:
      "bg-emerald-500/10 text-emerald-700 border-emerald-500/30 dark:text-emerald-300",
    completed:
      "bg-emerald-500/10 text-emerald-600 border-emerald-500/20 dark:text-emerald-400",
    short_closed:
      "bg-zinc-500/10 text-zinc-600 border-zinc-500/20 dark:text-zinc-400",
    cancelled:
      "bg-rose-500/10 text-rose-600 border-rose-500/20 dark:text-rose-400",
  };
  const labelMap: Record<string, string> = {
    partially_dispatched_awaiting_stock: "Partial · Wait Stock",
  };
  const label = labelMap[status] ?? status.replace(/_/g, " ");
  return (
    <Badge
      variant="outline"
      title={status.replace(/_/g, " ")}
      className={cn(STATUS_BADGE_BASE, "whitespace-nowrap", map[status] ?? "")}
    >
      {label}
    </Badge>
  );
}

function DcStatusBadge({ status }: { status: string }) {
  const map: Record<string, string> = {
    dispatched:
      "bg-blue-500/10 text-blue-600 border-blue-500/20 dark:text-blue-400",
    verified:
      "bg-emerald-500/10 text-emerald-600 border-emerald-500/20 dark:text-emerald-400",
    discrepancy_pending:
      "bg-rose-500/10 text-rose-600 border-rose-500/20 dark:text-rose-400",
    resolved:
      "bg-zinc-500/10 text-zinc-600 border-zinc-500/20 dark:text-zinc-400",
    cancelled:
      "bg-zinc-500/10 text-zinc-600 border-zinc-500/20 dark:text-zinc-400",
  };
  const labelMap: Record<string, string> = {
    partially_dispatched_awaiting_stock: "Partial · Wait Stock",
  };
  const label = labelMap[status] ?? status.replace(/_/g, " ");
  return (
    <Badge
      variant="outline"
      title={status.replace(/_/g, " ")}
      className={cn(STATUS_BADGE_BASE, "whitespace-nowrap", map[status] ?? "")}
    >
      {label}
    </Badge>
  );
}

function TransferStatusBadge({ status }: { status: string }) {
  const map: Record<string, string> = {
    draft: "bg-zinc-500/10 text-zinc-600 border-zinc-500/25 dark:text-zinc-300",
    dispatched:
      "bg-blue-500/10 text-blue-600 border-blue-500/20 dark:text-blue-400",
    received:
      "bg-emerald-500/10 text-emerald-600 border-emerald-500/20 dark:text-emerald-400",
    cancelled:
      "bg-rose-500/10 text-rose-600 border-rose-500/20 dark:text-rose-400",
  };
  const labelMap: Record<string, string> = {
    partially_dispatched_awaiting_stock: "Partial · Wait Stock",
  };
  const label = labelMap[status] ?? status.replace(/_/g, " ");
  return (
    <Badge
      variant="outline"
      title={status.replace(/_/g, " ")}
      className={cn(STATUS_BADGE_BASE, "whitespace-nowrap", map[status] ?? "")}
    >
      {label}
    </Badge>
  );
}

function ReturnStatusBadge({ status }: { status: string }) {
  const map: Record<string, string> = {
    submitted:
      "bg-amber-500/10 text-amber-600 border-amber-500/20 dark:text-amber-400",
    accepted:
      "bg-emerald-500/10 text-emerald-600 border-emerald-500/20 dark:text-emerald-400",
    rejected:
      "bg-rose-500/10 text-rose-600 border-rose-500/20 dark:text-rose-400",
  };
  const labelMap: Record<string, string> = {
    partially_dispatched_awaiting_stock: "Partial · Wait Stock",
  };
  const label = labelMap[status] ?? status.replace(/_/g, " ");
  return (
    <Badge
      variant="outline"
      title={status.replace(/_/g, " ")}
      className={cn(STATUS_BADGE_BASE, "whitespace-nowrap", map[status] ?? "")}
    >
      {label}
    </Badge>
  );
}

// ─── Smart Searchable Inventory Item Picker (with Manual UUID Fallback) ────

function masterItemToCatalogOption(item: Item): CatalogItemOption {
  return {
    itemId: item.id,
    itemCode: item.code,
    itemName: item.name,
    brandName:
      item.brands.length === 1 ? (item.brands[0]?.name ?? null) : null,
    unitSymbol: item.unitSymbol,
    availableByWarehouse: {},
    totalAvailable: 0,
  };
}

function InventoryItemPicker({
  value,
  onChange,
  items,
  warehouseId,
  placeholder = "Search item code or name…",
  enableMasterSearch = false,
}: {
  value: string;
  onChange: (itemId: string) => void;
  items: CatalogItemOption[];
  warehouseId?: string;
  placeholder?: string;
  enableMasterSearch?: boolean;
}) {
  const [manualMode, setManualMode] = useState(false);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [pickedOption, setPickedOption] = useState<CatalogItemOption | null>(
    null,
  );

  const trimmedQuery = query.trim();
  const { data: searchedMasterPage, isFetching: isSearchingMaster } = useQuery({
    ...masterListQuery<Item>("items", {
      status: "active",
      search: trimmedQuery,
      page: 1,
      pageSize: 40,
      sort: "code",
      direction: "asc",
    }),
    enabled: enableMasterSearch && open && trimmedQuery.length >= 2,
  });

  const mergedItems = useMemo(() => {
    const extra = searchedMasterPage?.items ?? [];
    if (extra.length === 0) return items;
    const seen = new Set(items.map((item) => item.itemId));
    const additions = extra
      .filter((item) => !seen.has(item.id))
      .map(masterItemToCatalogOption);
    return additions.length > 0 ? [...items, ...additions] : items;
  }, [items, searchedMasterPage]);

  const selectedItem = useMemo(
    () =>
      mergedItems.find((i) => i.itemId === value) ??
      (pickedOption?.itemId === value ? pickedOption : undefined),
    [mergedItems, pickedOption, value],
  );

  const filteredItems = useMemo(() => {
    const q = trimmedQuery.toLowerCase();
    const list = q
      ? mergedItems.filter(
          (item) =>
            item.itemCode.toLowerCase().includes(q) ||
            item.itemName.toLowerCase().includes(q) ||
            (item.brandName ?? "").toLowerCase().includes(q) ||
            item.itemId.toLowerCase().includes(q),
        )
      : mergedItems;
    return list.slice(0, 40);
  }, [mergedItems, trimmedQuery]);

  if (manualMode || (items.length === 0 && !enableMasterSearch)) {
    return (
      <div className="space-y-1">
        <div className="flex items-center gap-1.5">
          <Input
            className="h-9 font-mono text-xs flex-1 min-w-0"
            placeholder="UUID of inventory item"
            value={value}
            onChange={(e) => onChange(e.target.value)}
          />
          {items.length > 0 && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-9 px-2 text-[11px] shrink-0"
              onClick={() => setManualMode(false)}
            >
              Pick List
            </Button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-1.5 min-w-0">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            className={cn(
              "flex h-9 w-full min-w-0 items-center justify-between gap-2 rounded-md border border-input bg-background px-3 text-left text-xs shadow-2xs transition-colors hover:bg-muted/30 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
              !selectedItem && !value && "text-muted-foreground",
            )}
          >
            <span className="truncate">
              {selectedItem ? (
                <span>
                  <span className="font-mono font-semibold text-foreground">
                    {selectedItem.itemCode}
                  </span>{" "}
                  · {selectedItem.itemName}
                </span>
              ) : value ? (
                <span className="font-mono">{value}</span>
              ) : (
                placeholder
              )}
            </span>
            <ChevronDown className="size-3.5 shrink-0 opacity-60" />
          </button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          className="w-[var(--radix-popover-trigger-width)] min-w-[300px] p-0 overflow-hidden"
        >
          <div className="flex items-center border-b px-2.5 py-2 gap-1.5 bg-muted/20">
            <Search className="size-3.5 text-muted-foreground shrink-0" />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter by code, name, or make…"
              className="w-full bg-transparent text-xs outline-none placeholder:text-muted-foreground"
            />
            {isSearchingMaster && (
              <Loader2 className="size-3 animate-spin text-muted-foreground shrink-0" />
            )}
            {query && (
              <button
                type="button"
                onClick={() => setQuery("")}
                className="text-muted-foreground hover:text-foreground"
              >
                <X className="size-3" />
              </button>
            )}
          </div>
          <div
            className="max-h-56 overflow-y-auto p-1"
            onWheel={(e) => e.stopPropagation()}
          >
            {filteredItems.length === 0 ? (
              <div className="px-3 py-4 text-center text-xs text-muted-foreground space-y-2">
                <p>
                  {query
                    ? `No active item matches "${query}".`
                    : "No active items available."}
                </p>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 text-[11px]"
                  onClick={() => {
                    setOpen(false);
                    setManualMode(true);
                  }}
                >
                  Switch to Manual UUID
                </Button>
              </div>
            ) : (
              filteredItems.map((item) => {
                const avail = warehouseId
                  ? (item.availableByWarehouse[warehouseId] ?? 0)
                  : item.totalAvailable;
                const isSelected = item.itemId === value;
                return (
                  <button
                    key={item.itemId}
                    type="button"
                    onClick={() => {
                      setPickedOption(item);
                      onChange(item.itemId);
                      setOpen(false);
                    }}
                    className={cn(
                      "flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-2 text-left text-xs transition-colors hover:bg-accent",
                      isSelected && "bg-accent/70",
                    )}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono font-semibold text-foreground shrink-0">
                          {item.itemCode}
                        </span>
                        {item.brandName && (
                          <span className="truncate text-[10px] text-muted-foreground">
                            ({item.brandName})
                          </span>
                        )}
                      </div>
                      <p className="truncate text-[11px] text-muted-foreground">
                        {item.itemName}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span
                        className={cn(
                          "font-mono text-[11px] font-medium",
                          avail > 0
                            ? "text-emerald-600 dark:text-emerald-400"
                            : "text-muted-foreground",
                        )}
                      >
                        {avail > 0
                          ? `${avail.toLocaleString("en-IN", { maximumFractionDigits: 2 })} ${item.unitSymbol}`
                          : `0 ${item.unitSymbol}`}
                      </span>
                      {isSelected && (
                        <Check className="size-3.5 text-primary" />
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </PopoverContent>
      </Popover>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        title="Enter raw UUID manually"
        className="h-9 px-2 text-[11px] text-muted-foreground shrink-0"
        onClick={() => {
          setOpen(false);
          setManualMode(true);
        }}
      >
        UUID
      </Button>
    </div>
  );
}

// ─── Set Min/Max Dialog ────────────────────────────────────────────────────

function SetThresholdDialog({
  threshold,
  open,
  onOpenChange,
}: {
  threshold?: ThresholdTarget;
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState({
    minStock: threshold?.minStock ?? "0",
    maxStock: threshold?.maxStock ?? "0",
  });

  useEffect(() => {
    if (threshold && open) {
      setForm({
        minStock: threshold.minStock ?? "0",
        maxStock: threshold.maxStock ?? "0",
      });
    }
  }, [threshold, open]);

  const mutation = useMutation({
    mutationFn: upsertThreshold,
    onSuccess: () => {
      toast.success("Min/Max thresholds saved.");
      onOpenChange(false);
      queryClient.invalidateQueries({ queryKey: ["inventory", "thresholds"] });
      queryClient.invalidateQueries({ queryKey: ["inventory", "balances"] });
    },
    onError: (err) =>
      toast.error(getApiErrorMessage(err, "Failed to save thresholds")),
  });

  if (!threshold) return null;

  const isInvalidRange =
    Number(form.maxStock) > 0 && Number(form.minStock) > Number(form.maxStock);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md p-0 overflow-hidden gap-0">
        <DialogHeader className="border-b bg-muted/20 px-6 py-4">
          <DialogTitle className="text-base">Set Min/Max Stock</DialogTitle>
          <DialogDescription className="text-xs">
            <span className="font-mono font-medium text-foreground">
              {threshold.itemCode}
            </span>{" "}
            · {threshold.itemName}
            {threshold.brandName && <> · {threshold.brandName}</>}
          </DialogDescription>
        </DialogHeader>
        <div className="px-6 py-5 space-y-4">
          <div className="grid grid-cols-2 gap-3.5">
            <div className="min-w-0 space-y-1.5">
              <Label className="text-xs font-semibold">
                Min Stock ({threshold.unitSymbol})
              </Label>
              <Input
                type="number"
                min="0"
                step="0.0001"
                className="h-9 text-sm font-mono"
                value={form.minStock}
                onChange={(e) =>
                  setForm((p) => ({ ...p, minStock: e.target.value }))
                }
              />
            </div>
            <div className="min-w-0 space-y-1.5">
              <Label className="text-xs font-semibold">
                Max Stock ({threshold.unitSymbol})
              </Label>
              <Input
                type="number"
                min="0"
                step="0.0001"
                className="h-9 text-sm font-mono"
                value={form.maxStock}
                onChange={(e) =>
                  setForm((p) => ({ ...p, maxStock: e.target.value }))
                }
              />
            </div>
          </div>
          {isInvalidRange && (
            <Alert variant="destructive" className="py-2">
              <AlertDescription className="text-xs">
                Min stock should not exceed Max stock.
              </AlertDescription>
            </Alert>
          )}
        </div>
        <DialogFooter className="border-t bg-muted/20 px-6 py-3">
          <Button
            variant="outline"
            size="sm"
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button
            size="sm"
            disabled={mutation.isPending || isInvalidRange}
            onClick={() =>
              mutation.mutate({
                warehouseId: threshold.warehouseId,
                itemId: threshold.itemId,
                brandOfferingId: threshold.brandOfferingId,
                minStock: form.minStock,
                maxStock: form.maxStock,
              })
            }
          >
            {mutation.isPending && (
              <Loader2 className="size-3.5 animate-spin mr-1.5" />
            )}
            Save Thresholds
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ─── Dispatch MIR Sheet ────────────────────────────────────────────────────

function DispatchMirSheet({
  mir,
  open,
  onOpenChange,
}: {
  mir: MaterialIssueRequest | null;
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState({
    transporterName: "",
    vehicleNumber: "",
    receiverName: "",
    lines: [] as Array<{ mirLineId: string; dispatchedQty: string }>,
  });

  useEffect(() => {
    if (mir && open) {
      setForm({
        transporterName: "",
        vehicleNumber: "",
        receiverName: "",
        lines: mir.lines.map((l) => {
          const remaining = Math.max(
            0,
            Math.min(
              Number(l.requestedQty) -
                Number(l.dispatchedQty) -
                Number(l.directFulfilledQty ?? 0),
              Number(l.reservedQty) - Number(l.dispatchedQty),
            ),
          );
          return {
            mirLineId: l.id,
            dispatchedQty: String(remaining),
          };
        }),
      });
    }
  }, [mir, open]);

  const mutation = useMutation({
    mutationFn: () =>
      dispatchMir(mir!.id, {
        lines: form.lines.filter((l) => Number(l.dispatchedQty) > 0),
        transporterName: form.transporterName || undefined,
        vehicleNumber: form.vehicleNumber || undefined,
        receiverName: form.receiverName || undefined,
      }),
    onSuccess: (dc) => {
      toast.success(
        `Delivery Challan ${dc.dcNumber} generated and material dispatched.`,
      );
      onOpenChange(false);
      queryClient.invalidateQueries({
        queryKey: ["inventory", "material-issue-requests"],
      });
      queryClient.invalidateQueries({
        queryKey: ["inventory", "delivery-challans"],
      });
      queryClient.invalidateQueries({ queryKey: ["inventory", "balances"] });
      queryClient.invalidateQueries({ queryKey: ["inventory", "thresholds"] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err, "Dispatch failed")),
  });

  if (!mir) return null;

  const totalDispatchNow = form.lines.reduce(
    (sum, l) => sum + Math.max(0, Number(l.dispatchedQty) || 0),
    0,
  );
  const hasInvalidMirLine = mir.lines.some((line, idx) => {
    const remaining = Math.max(
      0,
      Math.min(
        Number(line.requestedQty) -
          Number(line.dispatchedQty) -
          Number(line.directFulfilledQty ?? 0),
        Number(line.reservedQty) - Number(line.dispatchedQty),
      ),
    );
    const val = Number(form.lines[idx]?.dispatchedQty ?? 0);
    return Number.isNaN(val) || val < 0 || val > remaining;
  });

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="w-full p-0 sm:max-w-2xl flex flex-col gap-0"
      >
        <SheetHeader className="border-b bg-card/60 px-6 py-4">
          <div className="flex items-center gap-2">
            <SheetTitle className="text-base">
              Dispatch MIR — <span className="font-mono">{mir.mirNumber}</span>
            </SheetTitle>
            <MirStatusBadge status={mir.status} />
          </div>
          <SheetDescription className="text-xs">
            {mir.projectTitle} · From {mir.warehouseName}
          </SheetDescription>
        </SheetHeader>

        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="min-w-0 space-y-1.5">
              <Label className="text-xs font-semibold">Transporter Name</Label>
              <Input
                placeholder="Optional"
                className="h-9 text-sm"
                value={form.transporterName}
                onChange={(e) =>
                  setForm((p) => ({ ...p, transporterName: e.target.value }))
                }
              />
            </div>
            <div className="min-w-0 space-y-1.5">
              <Label className="text-xs font-semibold">Vehicle Number</Label>
              <Input
                placeholder="e.g. GJ-06-XX-1234"
                className="h-9 text-sm font-mono"
                value={form.vehicleNumber}
                onChange={(e) =>
                  setForm((p) => ({ ...p, vehicleNumber: e.target.value }))
                }
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs font-semibold">
              Receiver Name at Site
            </Label>
            <Input
              placeholder="Site engineer / store receiver"
              className="h-9 text-sm"
              value={form.receiverName}
              onChange={(e) =>
                setForm((p) => ({ ...p, receiverName: e.target.value }))
              }
            />
          </div>

          <Separator />

          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Dispatch Quantities ({mir.lines.length} line
                {mir.lines.length === 1 ? "" : "s"})
              </p>
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-6 text-[11px] px-2"
                  onClick={() =>
                    setForm((prev) => ({
                      ...prev,
                      lines: mir.lines.map((l) => ({
                        mirLineId: l.id,
                        dispatchedQty: String(
                          Math.max(
                            0,
                            Math.min(
                              Number(l.requestedQty) -
                                Number(l.dispatchedQty) -
                                Number(l.directFulfilledQty ?? 0),
                              Number(l.reservedQty) - Number(l.dispatchedQty),
                            ),
                          ),
                        ),
                      })),
                    }))
                  }
                >
                  Fill Remaining
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-6 text-[11px] px-2 text-muted-foreground"
                  onClick={() =>
                    setForm((prev) => ({
                      ...prev,
                      lines: mir.lines.map((l) => ({
                        mirLineId: l.id,
                        dispatchedQty: "0",
                      })),
                    }))
                  }
                >
                  Zero All
                </Button>
              </div>
            </div>

            {mir.lines.map((line, idx) => {
              const remaining = Math.max(
                0,
                Math.min(
                  Number(line.requestedQty) -
                    Number(line.dispatchedQty) -
                    Number(line.directFulfilledQty ?? 0),
                  Number(line.reservedQty) - Number(line.dispatchedQty),
                ),
              );
              const pct =
                Number(line.requestedQty) > 0
                  ? Math.min(
                      100,
                      (Number(line.dispatchedQty) / Number(line.requestedQty)) *
                        100,
                    )
                  : 0;
              return (
                <div
                  key={line.id}
                  className="rounded-lg border bg-muted/20 p-3.5 space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-mono text-xs font-semibold text-foreground">
                        {line.itemCode}
                      </p>
                      <p className="text-xs text-foreground">{line.itemName}</p>
                      {line.brandName && (
                        <p className="text-[11px] text-muted-foreground">
                          {line.brandName}
                        </p>
                      )}
                    </div>
                    <div className="text-right text-[11px] font-mono text-muted-foreground shrink-0">
                      <p>
                        Req: {Number(line.requestedQty).toFixed(2)}{" "}
                        {line.unitSymbol}
                      </p>
                      <p>Sent: {Number(line.dispatchedQty).toFixed(2)}</p>
                    </div>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
                    <div
                      className="h-full bg-emerald-500 transition-all"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <Label className="text-xs whitespace-nowrap">
                      Dispatch Now
                    </Label>
                    <Input
                      type="number"
                      min="0"
                      max={remaining}
                      step="0.0001"
                      className="h-8 text-xs font-mono"
                      value={
                        form.lines[idx]?.dispatchedQty ?? String(remaining)
                      }
                      onChange={(e) =>
                        setForm((prev) => {
                          const lines = [...prev.lines];
                          lines[idx] = {
                            mirLineId: line.id,
                            dispatchedQty: e.target.value,
                          };
                          return { ...prev, lines };
                        })
                      }
                    />
                    <span className="text-xs font-mono text-muted-foreground shrink-0">
                      / {remaining.toFixed(2)} {line.unitSymbol}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <SheetFooter className="border-t bg-card px-6 py-3 shrink-0 flex-row items-center justify-between sm:justify-between">
          <span className="text-xs font-mono text-muted-foreground">
            Total Dispatch:{" "}
            <strong className="text-foreground">
              {totalDispatchNow.toLocaleString("en-IN", {
                maximumFractionDigits: 2,
              })}
            </strong>
          </span>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              disabled={
                mutation.isPending || totalDispatchNow <= 0 || hasInvalidMirLine
              }
              onClick={() => mutation.mutate()}
            >
              {mutation.isPending && (
                <Loader2 className="size-3.5 animate-spin mr-1.5" />
              )}
              Generate Delivery Challan
            </Button>
          </div>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}

// ─── Main Page ─────────────────────────────────────────────────────────────

export function InventoryStockPage() {
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const searchInputRef = useRef<HTMLInputElement>(null);
  const { data: user } = useQuery(currentUserQuery);
  const p = user?.permissions ?? [];
  const isAdmin = p.includes("system.access.all");
  const canReadMasterItems = isAdmin || p.includes("procurement.item.read");

  // URL-synced filters & tab state
  const rawTab = params.get("tab") ?? "balances";
  const activeTab = (
    VALID_TABS.includes(rawTab as TabValue) ? rawTab : "balances"
  ) as TabValue;
  const selectedWarehouseId = params.get("warehouseId") || "all";
  const searchQuery = params.get("search") ?? "";
  const lowStockOnly = params.get("lowStockOnly") === "true";
  const dcStatusFilter = params.get("dcStatus") || "all";

  // Client-side UI refinement states
  const [balanceHealth, setBalanceHealth] =
    useState<BalanceHealthFilter>("all");
  const [balanceSort, setBalanceSort] = useState<{
    key: BalanceSortKey;
    dir: "asc" | "desc";
  }>({ key: "itemName", dir: "asc" });
  const [ledgerDirection, setLedgerDirection] = useState<"all" | "in" | "out">(
    "all",
  );
  const [ledgerSourceFilter, setLedgerSourceFilter] = useState<string>("all");
  const [mirStatusFilter, setMirStatusFilter] = useState<string>("all");
  const [expandedMirId, setExpandedMirId] = useState<string | null>(null);
  const [transferStatusFilter, setTransferStatusFilter] =
    useState<string>("all");
  const [returnStatusFilter, setReturnStatusFilter] = useState<string>("all");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Stock Item Detail Drawer state
  const [selectedBalanceId, setSelectedBalanceId] = useState<string | null>(
    null,
  );

  const updateParams = (updates: Record<string, string | undefined>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(updates)) {
      if (!v || v === "all" || v === "false") next.delete(k);
      else next.set(k, v);
    }
    setParams(next, { replace: true });
  };

  // Focus search on "/" key
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (
        e.key === "/" &&
        !(
          e.target instanceof HTMLInputElement ||
          e.target instanceof HTMLTextAreaElement ||
          e.target instanceof HTMLSelectElement
        )
      ) {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Dialog / Sheet states
  const [isWarehouseDialogOpen, setIsWarehouseDialogOpen] = useState(false);
  const [isPostGrnDialogOpen, setIsPostGrnDialogOpen] = useState(false);
  const [isTransferDialogOpen, setIsTransferDialogOpen] = useState(false);
  const [isReceiveDialogOpen, setIsReceiveDialogOpen] = useState(false);
  const [isDocumentDialogOpen, setIsDocumentDialogOpen] = useState(false);
  const [selectedTransfer, setSelectedTransfer] =
    useState<StockTransfer | null>(null);
  const [thresholdTarget, setThresholdTarget] = useState<
    ThresholdTarget | undefined
  >();
  const [isThresholdDialogOpen, setIsThresholdDialogOpen] = useState(false);
  const [dispatchMirTarget, setDispatchMirTarget] =
    useState<MaterialIssueRequest | null>(null);
  const [isDispatchSheetOpen, setIsDispatchSheetOpen] = useState(false);
  const [isConsumableMirOpen, setIsConsumableMirOpen] = useState(false);
  const [replenishTarget, setReplenishTarget] = useState<
    ThresholdTarget | undefined
  >();
  const [isReplenishDialogOpen, setIsReplenishDialogOpen] = useState(false);
  const [replenishQty, setReplenishQty] = useState("");
  const [replenishNotes, setReplenishNotes] = useState("");
  const [resolveDiscrepancyTarget, setResolveDiscrepancyTarget] =
    useState<ResolveDiscrepancyTarget | null>(null);
  const [viewDcTarget, setViewDcTarget] = useState<DeliveryChallan | null>(
    null,
  );
  const [releaseReservationId, setReleaseReservationId] = useState<
    string | null
  >(null);
  const [cancelMirTarget, setCancelMirTarget] =
    useState<MaterialIssueRequest | null>(null);
  const [cancelMirReason, setCancelMirReason] = useState("");
  const [cancelResolutionAction, setCancelResolutionAction] = useState<
    "" | "reallocate_to_store" | "amend_or_short_close_po"
  >("");

  // Form states
  const [warehouseForm, setWarehouseForm] = useState({
    code: "",
    name: "",
    warehouseType: "central_warehouse" as
      | "central_warehouse"
      | "regional_depot"
      | "project_site_store",
    addressLine1: "",
    city: "",
    state: "",
    postalCode: "",
  });

  const [grnForm, setGrnForm] = useState({
    warehouseId: "",
    goodsReceiptLineId: "",
    notes: "",
  });

  const [transferForm, setTransferForm] = useState({
    sourceWarehouseId: "",
    destinationWarehouseId: "",
    challanNumber: "",
    vehicleNumber: "",
    transporterName: "",
    notes: "",
    lines: [{ itemId: "", dispatchedQuantity: "1", notes: "" }],
  });

  const [receiveForm, setReceiveForm] = useState<{
    lines: Array<{ transferLineId: string; receivedQuantity: string }>;
    notes: string;
  }>({ lines: [], notes: "" });

  const [documentForm, setDocumentForm] = useState({
    documentType: "opening_balance" as
      | "opening_balance"
      | "site_issue"
      | "site_return"
      | "adjustment",
    sourceWarehouseId: "",
    destinationWarehouseId: "",
    projectId: "",
    documentDate: new Date().toISOString().slice(0, 10),
    referenceNumber: "",
    reason: "",
    notes: "",
    lines: [{ itemId: "", brandOfferingId: "", quantity: "1", unitRate: "", notes: "" }],
  });

  // Queries
  const filterWhId =
    selectedWarehouseId === "all" ? undefined : selectedWarehouseId;

  const { data: warehouses = [], isFetching: isFetchingWarehouses } = useQuery(
    warehousesQuery(true),
  );
  const {
    data: balances = [],
    isLoading: isLoadingBalances,
    isFetching: isFetchingBalances,
  } = useQuery(
    stockBalancesQuery({
      warehouseId: filterWhId,
      search: searchQuery || undefined,
    }),
  );
  // Also keep an unfiltered balances snapshot for cross-warehouse comparison & item picker
  const { data: allBalances = [] } = useQuery(
    stockBalancesQuery({
      warehouseId: undefined,
      search: undefined,
    }),
  );
  const { data: projectsPage } = useQuery({
    ...projectsQuery({
      page: 1,
      pageSize: 200,
      sort: "projectNumber",
      direction: "asc",
    }),
    enabled: isAdmin,
  });
  const activeProjects = useMemo(
    () => (projectsPage?.items ?? []).filter((proj) => proj.status !== "cancelled"),
    [projectsPage?.items],
  );
  const warehouseOptions = useMemo<SearchableSelectOption[]>(
    () =>
      warehouses.map((wh) => ({
        value: wh.id,
        label: `${wh.code} · ${wh.name}`,
        meta: wh.city ? `${wh.warehouseType.replace(/_/g, " ")} · ${wh.city}` : wh.warehouseType.replace(/_/g, " "),
        keywords: [wh.code, wh.name, wh.city ?? ""],
      })),
    [warehouses],
  );
  const projectOptions = useMemo<SearchableSelectOption[]>(
    () =>
      activeProjects.map((proj) => ({
        value: proj.id,
        label: `${proj.projectNumber} · ${proj.title}`,
        meta: proj.siteName || proj.customerName,
        keywords: [proj.projectNumber, proj.title, proj.customerName, proj.siteName],
      })),
    [activeProjects],
  );
  const { data: thresholds = [], isLoading: isLoadingThresholds } = useQuery(
    thresholdsQuery(filterWhId),
  );
  const { data: masterItemsPage } = useQuery({
    ...masterListQuery<Item>("items", {
      status: "active",
      page: 1,
      pageSize: 500,
      sort: "code",
      direction: "asc",
    }),
    enabled: canReadMasterItems,
  });
  const hasMoreMasterItems =
    canReadMasterItems &&
    (masterItemsPage?.total ?? 0) > (masterItemsPage?.items.length ?? 0);
  const { data: replenishmentRequests = [] } = useQuery({
    ...replenishmentRequestsQuery({ warehouseId: filterWhId }),
    enabled: activeTab === "thresholds",
  });
  const { data: mirRequests = [], isLoading: isLoadingMir } = useQuery({
    ...mirQuery({ warehouseId: filterWhId }),
    enabled: activeTab === "mir",
  });
  const { data: deliveryChallans = [], isLoading: isLoadingChallans } =
    useQuery({
      ...deliveryChallansQuery({
        status: dcStatusFilter !== "all" ? dcStatusFilter : undefined,
      }),
      enabled: activeTab === "challans",
    });
  const { data: siteReturns = [], isLoading: isLoadingSiteReturns } = useQuery({
    ...siteReturnsQuery(),
    enabled: activeTab === "returns",
  });
  const { data: ledger = [], isLoading: isLoadingLedger } = useQuery({
    ...stockLedgerQuery({ warehouseId: filterWhId }),
    enabled: activeTab === "ledger",
  });
  const { data: transfers = [], isLoading: isLoadingTransfers } = useQuery({
    ...stockTransfersQuery(),
    enabled: activeTab === "transfers",
  });
  const { data: reservations = [], isLoading: isLoadingReservations } =
    useQuery({
      ...stockReservationsQuery(),
      enabled: activeTab === "reservations",
    });

  // Deduplicated item catalog for searchable pickers
  const catalogItems = useMemo<CatalogItemOption[]>(() => {
    const map = new Map<string, CatalogItemOption>();
    for (const row of allBalances) {
      const existing = map.get(row.itemId);
      const avail = Number(row.quantityAvailable) || 0;
      if (!existing) {
        map.set(row.itemId, {
          itemId: row.itemId,
          itemCode: row.itemCode,
          itemName: row.itemName,
          brandName: row.brandName,
          unitSymbol: row.unitSymbol,
          availableByWarehouse: { [row.warehouseId]: avail },
          totalAvailable: avail,
        });
      } else {
        existing.availableByWarehouse[row.warehouseId] =
          (existing.availableByWarehouse[row.warehouseId] ?? 0) + avail;
        existing.totalAvailable += avail;
      }
    }
    for (const t of thresholds) {
      if (!map.has(t.itemId)) {
        map.set(t.itemId, {
          itemId: t.itemId,
          itemCode: t.itemCode,
          itemName: t.itemName,
          brandName: t.brandName,
          unitSymbol: t.unitSymbol,
          availableByWarehouse: {},
          totalAvailable: 0,
        });
      }
    }
    for (const item of masterItemsPage?.items ?? []) {
      if (!map.has(item.id)) {
        map.set(item.id, masterItemToCatalogOption(item));
      }
    }
    return [...map.values()].sort((a, b) =>
      a.itemCode.localeCompare(b.itemCode),
    );
  }, [allBalances, thresholds, masterItemsPage]);

  // Derived data & filters
  const lowStockAlerts = useMemo(
    () => thresholds.filter((t) => t.lowStockAlertActive),
    [thresholds],
  );
  const pendingReturnsCount = useMemo(
    () => siteReturns.filter((r) => r.status === "submitted").length,
    [siteReturns],
  );
  const pendingDiscrepanciesCount = useMemo(
    () =>
      deliveryChallans.filter((dc) => dc.status === "discrepancy_pending")
        .length,
    [deliveryChallans],
  );

  // Balances health counts + filtered + sorted rows
  const balanceHealthCounts = useMemo(() => {
    let available = 0;
    let lowStock = 0;
    let reserved = 0;
    let outOfStock = 0;
    let inTransit = 0;
    for (const row of balances) {
      const onHand = Number(row.quantityOnHand);
      const avail = Number(row.quantityAvailable);
      const transit = Number(row.inTransitQty ?? 0);
      if (onHand === 0) outOfStock++;
      else if (avail <= 0) reserved++;
      else available++;
      if (row.locationType === "main" && row.lowStockAlertActive) lowStock++;
      if (transit > 0) inTransit++;
    }
    return {
      all: balances.length,
      available,
      low_stock: lowStock,
      reserved,
      out_of_stock: outOfStock,
      in_transit: inTransit,
    };
  }, [balances]);

  const filteredBalances = useMemo(() => {
    const filtered = balances.filter((row) => {
      const onHand = Number(row.quantityOnHand);
      const avail = Number(row.quantityAvailable);
      const transit = Number(row.inTransitQty ?? 0);
      switch (balanceHealth) {
        case "available":
          return onHand > 0 && avail > 0;
        case "low_stock":
          return (
            row.locationType === "main" && Boolean(row.lowStockAlertActive)
          );
        case "reserved":
          return onHand > 0 && avail <= 0;
        case "out_of_stock":
          return onHand === 0;
        case "in_transit":
          return transit > 0;
        default:
          return true;
      }
    });

    const dir = balanceSort.dir === "asc" ? 1 : -1;
    return [...filtered].sort((a, b) => {
      switch (balanceSort.key) {
        case "onHand":
          return (Number(a.quantityOnHand) - Number(b.quantityOnHand)) * dir;
        case "available":
          return (
            (Number(a.quantityAvailable) - Number(b.quantityAvailable)) * dir
          );
        case "reserved":
          return (
            (Number(a.quantityReserved) - Number(b.quantityReserved)) * dir
          );
        default:
          return a.itemName.localeCompare(b.itemName) * dir;
      }
    });
  }, [balances, balanceHealth, balanceSort]);

  // Selected balance row for Detail Drawer + cross-warehouse matches
  const selectedBalance = useMemo(
    () =>
      selectedBalanceId
        ? (balances.find((b) => b.id === selectedBalanceId) ??
          allBalances.find((b) => b.id === selectedBalanceId) ??
          null)
        : null,
    [selectedBalanceId, balances, allBalances],
  );

  const crossWarehouseBalances = useMemo(() => {
    if (!selectedBalance) return [];
    return allBalances.filter((b) => b.itemId === selectedBalance.itemId);
  }, [selectedBalance, allBalances]);

  // Filtered Ledger + Movement Totals
  const ledgerSourceTypes = useMemo(() => {
    const set = new Set<string>();
    for (const entry of ledger) set.add(entry.sourceType);
    return [...set].sort();
  }, [ledger]);

  const filteredLedger = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return ledger.filter((entry) => {
      if (ledgerDirection !== "all" && entry.direction !== ledgerDirection)
        return false;
      if (
        ledgerSourceFilter !== "all" &&
        entry.sourceType !== ledgerSourceFilter
      )
        return false;
      if (q) {
        const hay =
          `${entry.entryNumber} ${entry.itemCode} ${entry.itemName} ${entry.sourceReference} ${entry.warehouseName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [ledger, ledgerDirection, ledgerSourceFilter, searchQuery]);

  const ledgerSummary = useMemo(() => {
    let totalIn = 0;
    let totalOut = 0;
    for (const entry of filteredLedger) {
      const qty = Number(entry.quantity) || 0;
      if (entry.direction === "in") totalIn += qty;
      else totalOut += qty;
    }
    return { totalIn, totalOut, net: totalIn - totalOut };
  }, [filteredLedger]);

  // Filtered MIR, Transfers, Returns
  const filteredMirRequests = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return mirRequests.filter((m) => {
      if (mirStatusFilter !== "all" && m.status !== mirStatusFilter)
        return false;
      if (q) {
        const hay =
          `${m.mirNumber} ${m.projectTitle} ${m.warehouseName} ${m.requestedByUserName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [mirRequests, mirStatusFilter, searchQuery]);

  const filteredTransfers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return transfers.filter((t) => {
      if (transferStatusFilter !== "all" && t.status !== transferStatusFilter)
        return false;
      if (q) {
        const hay =
          `${t.transferNumber} ${t.sourceWarehouseName} ${t.destinationWarehouseName} ${t.challanNumber ?? ""} ${t.vehicleNumber ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [transfers, transferStatusFilter, searchQuery]);

  const filteredSiteReturns = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return siteReturns.filter((sr) => {
      if (returnStatusFilter !== "all" && sr.status !== returnStatusFilter)
        return false;
      if (q) {
        const hay =
          `${sr.returnNumber} ${sr.projectTitle} ${sr.warehouseName} ${sr.reason}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [siteReturns, returnStatusFilter, searchQuery]);

  const filteredReservations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return reservations.filter((res) => {
      if (selectedWarehouseId !== "all" && res.warehouseId !== selectedWarehouseId)
        return false;
      if (q) {
        const hay =
          `${res.reservationNumber} ${res.projectTitle} ${res.warehouseName} ${res.itemCode} ${res.itemName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [reservations, selectedWarehouseId, searchQuery]);

  const filteredWarehouses = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return warehouses;
    return warehouses.filter((wh) => {
      const hay =
        `${wh.code} ${wh.name} ${wh.warehouseType} ${wh.city} ${wh.state} ${wh.projectTitle ?? ""} ${wh.inChargeUserName ?? ""}`.toLowerCase();
      return hay.includes(q);
    });
  }, [warehouses, searchQuery]);

  // Mutations
  const createWarehouseMutation = useMutation({
    mutationFn: createWarehouse,
    onSuccess: () => {
      toast.success("Warehouse created.");
      setIsWarehouseDialogOpen(false);
      setWarehouseForm({
        code: "",
        name: "",
        warehouseType: "central_warehouse",
        addressLine1: "",
        city: "",
        state: "",
        postalCode: "",
      });
      queryClient.invalidateQueries({ queryKey: ["inventory", "warehouses"] });
    },
    onError: (err) =>
      toast.error(getApiErrorMessage(err, "Failed to create warehouse")),
  });

  const postGrnMutation = useMutation({
    mutationFn: postGrnToStock,
    onSuccess: (data) => {
      toast.success(
        `GRN posted to stock. Entry ${data.ledgerEntry.entryNumber} recorded.`,
      );
      setIsPostGrnDialogOpen(false);
      setGrnForm({ warehouseId: "", goodsReceiptLineId: "", notes: "" });
      queryClient.invalidateQueries({ queryKey: ["inventory"] });
    },
    onError: (err) =>
      toast.error(getApiErrorMessage(err, "Failed to post GRN to inventory")),
  });

  const createTransferMutation = useMutation({
    mutationFn: createStockTransfer,
    onSuccess: () => {
      toast.success("Stock transfer challan created.");
      setIsTransferDialogOpen(false);
      setTransferForm({
        sourceWarehouseId: "",
        destinationWarehouseId: "",
        challanNumber: "",
        vehicleNumber: "",
        transporterName: "",
        notes: "",
        lines: [{ itemId: "", dispatchedQuantity: "1", notes: "" }],
      });
      queryClient.invalidateQueries({ queryKey: ["inventory", "transfers"] });
    },
    onError: (err) =>
      toast.error(getApiErrorMessage(err, "Failed to create transfer")),
  });

  const dispatchTransferMutation = useMutation({
    mutationFn: dispatchStockTransfer,
    onSuccess: () => {
      toast.success(
        "Transfer dispatched and material deducted from source warehouse.",
      );
      queryClient.invalidateQueries({ queryKey: ["inventory"] });
    },
    onError: (err) =>
      toast.error(getApiErrorMessage(err, "Failed to dispatch transfer")),
  });

  const receiveTransferMutation = useMutation({
    mutationFn: ({
      transferId,
      payload,
    }: {
      transferId: string;
      payload: {
        lines: Array<{ transferLineId: string; receivedQuantity: string }>;
        notes: string;
      };
    }) => receiveStockTransfer(transferId, payload),
    onSuccess: () => {
      toast.success(
        "Material received and destination warehouse balance credited.",
      );
      setIsReceiveDialogOpen(false);
      queryClient.invalidateQueries({ queryKey: ["inventory"] });
    },
    onError: (err) =>
      toast.error(getApiErrorMessage(err, "Failed to receive transfer")),
  });

  const releaseReservationMutation = useMutation({
    mutationFn: releaseStockReservation,
    onSuccess: () => {
      toast.success("Stock reservation released back to available balance.");
      setReleaseReservationId(null);
      queryClient.invalidateQueries({ queryKey: ["inventory"] });
    },
    onError: (err) =>
      toast.error(getApiErrorMessage(err, "Failed to release reservation")),
  });

  const createDocumentMutation = useMutation({
    mutationFn: createStockDocument,
    onSuccess: () => {
      toast.success("Stock movement document posted to ledger.");
      setIsDocumentDialogOpen(false);
      setDocumentForm({
        documentType: "opening_balance",
        sourceWarehouseId: "",
        destinationWarehouseId: "",
        projectId: "",
        documentDate: new Date().toISOString().slice(0, 10),
        referenceNumber: "",
        reason: "",
        notes: "",
        lines: [{ itemId: "", brandOfferingId: "", quantity: "1", unitRate: "", notes: "" }],
      });
      queryClient.invalidateQueries({ queryKey: ["inventory"] });
    },
    onError: (err) =>
      toast.error(getApiErrorMessage(err, "Failed to post stock document")),
  });

  const replenishmentMutation = useMutation({
    mutationFn: createReplenishmentRequest,
    onSuccess: () => {
      toast.success("Replenishment request submitted to Purchase.");
      setIsReplenishDialogOpen(false);
      setReplenishQty("");
      setReplenishNotes("");
      queryClient.invalidateQueries({
        queryKey: inventoryQueryKeys.replenishmentRequests(),
      });
    },
    onError: (err) =>
      toast.error(getApiErrorMessage(err, "Failed to submit request")),
  });

  const acceptReturnMutation = useMutation({
    mutationFn: acceptSiteReturn,
    onSuccess: (ret) => {
      const hasDamaged = ret.lines.some((l) => l.returnCondition === "damaged");
      const hasUsable = ret.lines.some((l) => l.returnCondition !== "damaged");
      const summary =
        hasDamaged && hasUsable
          ? "Site return accepted: usable items added to MAIN stock and damaged items moved to DAMAGED quarantine."
          : hasDamaged
            ? "Site return accepted: damaged items moved to DAMAGED quarantine."
            : "Site return accepted into warehouse MAIN stock.";
      toast.success(summary);
      queryClient.invalidateQueries({ queryKey: ["inventory"] });
    },
    onError: (err) =>
      toast.error(getApiErrorMessage(err, "Failed to accept site return")),
  });

  const approveMirMutation = useMutation({
    mutationFn: (mirId: string) => approveMir(mirId, { decision: "approved" }),
    onSuccess: async (updated) => {
      toast.success(`MIR ${updated.mirNumber} approved for dispatch.`);
      await queryClient.invalidateQueries({ queryKey: ["inventory"] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err, "Failed to approve MIR")),
  });

  const cancelMirMutation = useMutation({
    mutationFn: () =>
      cancelMir(cancelMirTarget!.id, {
        reason: cancelMirReason.trim() || undefined,
        resolutionAction: cancelResolutionAction || undefined,
      }),
    onSuccess: async (updated) => {
      toast.success(`MIR ${updated.mirNumber} cancelled.`);
      setCancelMirTarget(null);
      setCancelMirReason("");
      setCancelResolutionAction("");
      await queryClient.invalidateQueries({ queryKey: ["inventory"] });
      await queryClient.invalidateQueries({ queryKey: ["procurement"] });
      await queryClient.invalidateQueries({ queryKey: ["projects", "boq-status"] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err, "Failed to cancel MIR")),
  });

  // Permissions
  const canManageWarehouse =
    isAdmin || p.includes("inventory.warehouse.manage");
  const canPostReceipt = isAdmin || p.includes("inventory.receipt.post");
  const canTransfer = isAdmin || p.includes("inventory.transfer.create");
  const canAdjust = isAdmin || p.includes("inventory.adjustment.manage");
  // Direct site_issue is restricted strictly to system_admin (all normal dispatches use MIR -> DC -> POD)
  const canSiteIssue = isAdmin;
  const canSiteReturn = isAdmin || p.includes("inventory.site_return.create");
  const canAnyMovement = canAdjust || canSiteIssue || canSiteReturn;
  const canManageThreshold =
    isAdmin || p.includes("inventory.threshold.manage");
  const canRequestReplenishment =
    isAdmin || p.includes("inventory.replenishment.request");
  const canRequestMir = isAdmin || p.includes("inventory.request.create");
  const canApproveMir =
    isAdmin ||
    p.includes("inventory.reservation.manage") ||
    p.includes("inventory.discrepancy.resolve") ||
    p.includes("project.variation.approve") ||
    p.includes("project.expense.review");
  const canDispatch = isAdmin || p.includes("inventory.dispatch.execute");
  const canResolveDiscrepancy =
    isAdmin || p.includes("inventory.discrepancy.resolve");

  const hasStockActions = canPostReceipt || canTransfer || canAnyMovement;
  const allowedDocTypes = useMemo(() => {
    const list: Array<"opening_balance" | "site_return" | "adjustment" | "site_issue"> = [];
    if (canAdjust) list.push("opening_balance");
    if (canSiteReturn) list.push("site_return");
    if (canAdjust) list.push("adjustment");
    if (canSiteIssue) list.push("site_issue");
    return list;
  }, [canAdjust, canSiteIssue, canSiteReturn]);

  // Summary Metrics
  const totalOnHand = balances.reduce(
    (sum, b) => sum + Number(b.quantityOnHand),
    0,
  );
  const totalReserved = balances.reduce(
    (sum, b) => sum + Number(b.quantityReserved),
    0,
  );
  const totalInTransit = balances.reduce(
    (sum, b) => sum + Number(b.inTransitQty ?? 0),
    0,
  );
  const totalAvailable = totalOnHand - totalReserved;
  const reservedRatio =
    totalOnHand > 0 ? Math.round((totalReserved / totalOnHand) * 100) : 0;
  const activeWarehouses = warehouses.filter((w) => w.isActive === 1);
  const activeWarehousesCount = activeWarehouses.length;
  const openMirCount = mirRequests.filter((m) =>
    [
      "open",
      "ready_for_dispatch",
      "awaiting_stock",
      "partially_dispatched",
      "partially_dispatched_awaiting_stock",
    ].includes(m.status),
  ).length;
  const activeTransfersCount = transfers.filter(
    (t) => t.status === "draft" || t.status === "dispatched",
  ).length;
  const activeReservationsCount = reservations.filter(
    (r) => r.status === "active",
  ).length;

  // Helpers
  async function copyText(key: string, text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      toast.success(`${label} copied`);
      window.setTimeout(() => {
        setCopiedKey((current) => (current === key ? null : current));
      }, 1400);
    } catch {
      toast.error("Unable to copy to clipboard");
    }
  }

  function toggleBalanceSort(key: BalanceSortKey) {
    setBalanceSort((prev) =>
      prev.key === key
        ? { key, dir: prev.dir === "asc" ? "desc" : "asc" }
        : { key, dir: key === "itemName" ? "asc" : "desc" },
    );
  }

  function renderBalanceSortIcon(key: BalanceSortKey) {
    if (balanceSort.key !== key) {
      return <ArrowUpDown className="size-3 opacity-50" />;
    }
    return balanceSort.dir === "asc" ? (
      <ArrowUp className="size-3 text-primary" />
    ) : (
      <ArrowDown className="size-3 text-primary" />
    );
  }

  function openPrefilledTransfer(sourceWhId: string, itemId: string) {
    setTransferForm({
      sourceWarehouseId: sourceWhId,
      destinationWarehouseId: "",
      challanNumber: "",
      vehicleNumber: "",
      transporterName: "",
      notes: "",
      lines: [{ itemId, dispatchedQuantity: "1", notes: "" }],
    });
    setIsTransferDialogOpen(true);
  }

  function openMovementDialog(
    docType?:
      | "opening_balance"
      | "site_issue"
      | "site_return"
      | "adjustment",
  ) {
    const resolvedType = docType === "site_issue" && !canSiteIssue
      ? (allowedDocTypes[0] ?? "opening_balance")
      : (docType ?? allowedDocTypes[0] ?? "opening_balance");
    const defaultWh =
      selectedWarehouseId !== "all"
        ? selectedWarehouseId
        : activeWarehouses.length === 1
          ? (activeWarehouses[0]?.id ?? "")
          : "";
    setDocumentForm({
      documentType: resolvedType,
      sourceWarehouseId: resolvedType === "site_issue" ? defaultWh : "",
      destinationWarehouseId: resolvedType === "site_issue" ? "" : defaultWh,
      projectId: "",
      documentDate: new Date().toISOString().slice(0, 10),
      referenceNumber: "",
      reason: "",
      notes: "",
      lines: [{ itemId: "", brandOfferingId: "", quantity: "1", unitRate: "", notes: "" }],
    });
    setIsDocumentDialogOpen(true);
  }

  function openPrefilledMovement(
    warehouseId: string,
    itemId: string,
    docType:
      | "opening_balance"
      | "site_issue"
      | "site_return"
      | "adjustment" = "adjustment",
  ) {
    const resolvedType = docType === "site_issue" && !canSiteIssue ? "adjustment" : docType;
    setDocumentForm({
      documentType: resolvedType,
      sourceWarehouseId: resolvedType === "site_issue" ? warehouseId : "",
      destinationWarehouseId: resolvedType === "site_issue" ? "" : warehouseId,
      projectId: "",
      documentDate: new Date().toISOString().slice(0, 10),
      referenceNumber: "",
      reason: "",
      notes: "",
      lines: [{ itemId, brandOfferingId: "", quantity: "1", unitRate: "", notes: "" }],
    });
    setIsDocumentDialogOpen(true);
  }

  function handleExportActiveTabCsv() {
    const stamp = new Date().toISOString().slice(0, 10);
    switch (activeTab) {
      case "balances":
        downloadCsv(
          `stock-balances-${stamp}.csv`,
          [
            "Item Code",
            "Item Name",
            "Brand",
            "Warehouse",
            "Location",
            "On Hand",
            "Reserved",
            "Available",
            "In Transit",
            "Unit",
            "Min Stock",
            "Max Stock",
            "Low Stock Alert",
          ],
          filteredBalances.map((r) => [
            r.itemCode,
            r.itemName,
            r.brandName ?? "Generic",
            `${r.warehouseCode} - ${r.warehouseName}`,
            r.locationCode,
            r.quantityOnHand,
            r.quantityReserved,
            r.quantityAvailable,
            r.inTransitQty ?? 0,
            r.unitSymbol,
            r.minStock ?? "",
            r.maxStock ?? "",
            r.lowStockAlertActive ? "YES" : "NO",
          ]),
        );
        break;
      case "thresholds":
        downloadCsv(
          `stock-thresholds-${stamp}.csv`,
          [
            "Warehouse",
            "Item Code",
            "Item Name",
            "Brand",
            "Min Stock",
            "Max Stock",
            "Unit",
            "Low Stock Alert",
            "Updated At",
          ],
          (lowStockOnly ? lowStockAlerts : thresholds).map((t) => [
            t.warehouseName,
            t.itemCode,
            t.itemName,
            t.brandName ?? "",
            t.minStock,
            t.maxStock,
            t.unitSymbol,
            t.lowStockAlertActive ? "LOW" : "OK",
            t.updatedAt,
          ]),
        );
        break;
      case "ledger":
        downloadCsv(
          `stock-ledger-${stamp}.csv`,
          [
            "Entry #",
            "Date",
            "Source Type",
            "Reference",
            "Warehouse",
            "Item Code",
            "Item Name",
            "Direction",
            "Qty",
            "Unit",
            "Balance Before",
            "Balance After",
          ],
          filteredLedger.map((e) => [
            e.entryNumber,
            e.postingDate,
            e.sourceType,
            e.sourceReference,
            e.warehouseName,
            e.itemCode,
            e.itemName,
            e.direction.toUpperCase(),
            e.quantity,
            e.unitSymbol,
            e.balanceBefore,
            e.balanceAfter,
          ]),
        );
        break;
      case "mir":
        downloadCsv(
          `mir-queue-${stamp}.csv`,
          [
            "MIR #",
            "Project",
            "Warehouse",
            "Status",
            "Lines",
            "Requested By",
            "Created At",
          ],
          filteredMirRequests.map((m) => [
            m.mirNumber,
            m.projectTitle,
            m.warehouseName,
            m.status,
            m.lines.length,
            m.requestedByUserName,
            m.createdAt,
          ]),
        );
        break;
      case "challans":
        downloadCsv(
          `delivery-challans-${stamp}.csv`,
          [
            "DC #",
            "MIR #",
            "Project",
            "Warehouse",
            "Status",
            "Dispatched At",
            "Dispatched By",
            "Verified At",
          ],
          deliveryChallans.map((dc) => [
            dc.dcNumber,
            dc.mirNumber,
            dc.projectTitle,
            dc.warehouseName,
            dc.status,
            dc.dispatchedAt,
            dc.dispatchedByUserName,
            dc.verifiedAt ?? "",
          ]),
        );
        break;
      case "transfers":
        downloadCsv(
          `stock-transfers-${stamp}.csv`,
          [
            "Transfer #",
            "Status",
            "Source",
            "Destination",
            "Challan",
            "Vehicle",
            "Dispatched At",
            "Received At",
          ],
          filteredTransfers.map((t) => [
            t.transferNumber,
            t.status,
            t.sourceWarehouseName,
            t.destinationWarehouseName,
            t.challanNumber ?? "",
            t.vehicleNumber ?? "",
            t.dispatchedAt ?? "",
            t.receivedAt ?? "",
          ]),
        );
        break;
      case "reservations":
        downloadCsv(
          `stock-reservations-${stamp}.csv`,
          [
            "Reservation #",
            "Project",
            "Warehouse",
            "Item Code",
            "Item Name",
            "Reserved Qty",
            "Unit",
            "Status",
          ],
          reservations.map((r) => [
            r.reservationNumber,
            r.projectTitle,
            r.warehouseName,
            r.itemCode,
            r.itemName,
            r.quantityReserved,
            r.unitSymbol,
            r.status,
          ]),
        );
        break;
      case "returns":
        downloadCsv(
          `site-returns-${stamp}.csv`,
          [
            "Return #",
            "Project",
            "Warehouse",
            "Reason",
            "Status",
            "Submitted By",
          ],
          filteredSiteReturns.map((sr) => [
            sr.returnNumber,
            sr.projectTitle,
            sr.warehouseName,
            sr.reason,
            sr.status,
            sr.submittedByUserName,
          ]),
        );
        break;
      case "warehouses":
        downloadCsv(
          `warehouses-${stamp}.csv`,
          [
            "Code",
            "Name",
            "Type",
            "Project",
            "Address",
            "City",
            "State",
            "In-Charge",
            "Active",
          ],
          warehouses.map((w) => [
            w.code,
            w.name,
            w.warehouseType,
            w.projectTitle ?? "",
            w.addressLine1,
            w.city,
            w.state,
            w.inChargeUserName ?? "",
            w.isActive === 1 ? "Active" : "Inactive",
          ]),
        );
        break;
    }
    toast.success(`Exported ${activeTab} CSV.`);
  }

  const sameTransferWarehouse =
    Boolean(transferForm.sourceWarehouseId) &&
    transferForm.sourceWarehouseId === transferForm.destinationWarehouseId;

  const transferValidLines = transferForm.lines.every(
    (l) => l.itemId.trim().length > 0 && Number(l.dispatchedQuantity) > 0,
  );

  const documentValidLines = documentForm.lines.every(
    (l) =>
      l.itemId.trim().length > 0 &&
      /^\d+(\.\d{1,4})?$/.test(l.quantity.trim()) &&
      Number(l.quantity) > 0 &&
      (!l.unitRate.trim() || /^\d+(\.\d{1,2})?$/.test(l.unitRate.trim())),
  );
  const documentHasDuplicateLines = (() => {
    const seen = new Set<string>();
    for (const l of documentForm.lines) {
      if (!l.itemId) continue;
      const key = `${l.itemId}:${l.brandOfferingId || "generic"}`;
      if (seen.has(key)) return true;
      seen.add(key);
    }
    return false;
  })();
  const documentSiteIssueValid =
    documentForm.documentType !== "site_issue" ||
    (Boolean(documentForm.projectId) && documentForm.reason.trim().length >= 10);
  const documentNotesValid =
    documentForm.documentType === "site_issue"
      ? documentForm.reason.trim().length >= 10
      : documentForm.notes.trim().length >= 3;

  const activeDocMeta = DOC_TYPE_META[documentForm.documentType];
  const documentTargetWarehouseId =
    documentForm.documentType === "site_issue"
      ? documentForm.sourceWarehouseId
      : documentForm.destinationWarehouseId;
  const documentHasTargetWarehouse = Boolean(documentTargetWarehouseId);
  const documentTotalValue = documentForm.lines.reduce(
    (sum, l) => sum + (Number(l.quantity) || 0) * (Number(l.unitRate) || 0),
    0,
  );
  const isWarehouseFormValid =
    warehouseForm.code.trim().length >= 2 &&
    warehouseForm.name.trim().length >= 2 &&
    warehouseForm.addressLine1.trim().length >= 3 &&
    warehouseForm.city.trim().length >= 2 &&
    warehouseForm.state.trim().length >= 2;
  const isReceiveFormValid =
    receiveForm.lines.length > 0 &&
    receiveForm.lines.every(
      (l) => l.receivedQuantity.trim() !== "" && Number(l.receivedQuantity) >= 0,
    );

  return (
    <main className="mx-auto w-full max-w-[1800px] space-y-5 px-4 py-4 sm:px-6 sm:py-6 lg:px-8">
      {/* Compact Actionable Low-Stock Banner */}
      {lowStockAlerts.length > 0 && (
        <Alert className="border-rose-500/30 bg-rose-500/5 py-2.5">
          <AlertTriangle className="size-4 text-rose-600 dark:text-rose-400" />
          <AlertDescription className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-foreground">
              <strong className="font-semibold text-rose-600 dark:text-rose-400">
                {lowStockAlerts.length} item
                {lowStockAlerts.length === 1 ? "" : "s"}
              </strong>{" "}
              currently below minimum stock threshold.
            </span>
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-xs border-rose-500/30 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10"
              onClick={() =>
                updateParams({ tab: "thresholds", lowStockOnly: "true" })
              }
            >
              View Alerts
              <ArrowRight className="size-3 ml-1" />
            </Button>
          </AlertDescription>
        </Alert>
      )}

      {/* Page Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <p className="text-xs font-semibold uppercase tracking-wider text-primary">
              Inventory & Store
            </p>
            <span className="hidden sm:inline-flex items-center rounded-md border bg-muted/40 px-1.5 py-0.5 text-[10px] font-mono text-muted-foreground">
              / Search
            </span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-foreground">
            Warehouse Ledger
          </h1>
          <p className="text-sm text-muted-foreground">
            Perpetual stock balances, MIR dispatch, delivery challans,
            inter-depot transfers, and BOQ reservations.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            className="h-8 text-xs"
            disabled={isFetchingBalances || isFetchingWarehouses}
            onClick={() =>
              queryClient.invalidateQueries({ queryKey: ["inventory"] })
            }
          >
            <RefreshCw
              className={cn(
                "size-3.5 mr-1.5",
                (isFetchingBalances || isFetchingWarehouses) && "animate-spin",
              )}
            />
            Refresh
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="h-8 text-xs"
            onClick={handleExportActiveTabCsv}
          >
            <Download className="size-3.5 mr-1.5" />
            Export CSV
          </Button>
          <DataExchangeToolbar
            module="opening-stock"
            currentFilters={{
              warehouseId:
                selectedWarehouseId === "all" ? undefined : selectedWarehouseId,
              search: searchQuery || undefined,
            }}
            queryKeysToInvalidate={[
              ["inventory"],
              ["platform", "dashboard"],
              ["procurement", "requisitions", "options"],
            ]}
          />
          {canAdjust && (
            <Button
              size="sm"
              className="h-8 text-xs shadow-xs"
              onClick={() => openMovementDialog("opening_balance")}
            >
              <Plus className="size-3.5 mr-1.5" />
              Add Opening Stock
            </Button>
          )}
          {hasStockActions && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm" className="h-8 text-xs">
                  <ArrowRightLeft className="size-3.5 mr-1.5" />
                  Stock Actions
                  <ChevronDown className="size-3 ml-1 opacity-60" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                {canPostReceipt && (
                  <DropdownMenuItem
                    onClick={() => setIsPostGrnDialogOpen(true)}
                  >
                    <PackageCheck className="size-3.5 mr-2 text-emerald-600" />
                    Post GRN to Stock
                  </DropdownMenuItem>
                )}
                {canTransfer && (
                  <DropdownMenuItem
                    onClick={() => setIsTransferDialogOpen(true)}
                  >
                    <ArrowRightLeft className="size-3.5 mr-2 text-blue-600" />
                    New Transfer Challan
                  </DropdownMenuItem>
                )}
                {canAnyMovement && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      onClick={() => openMovementDialog()}
                    >
                      <Plus className="size-3.5 mr-2 text-amber-600" />
                      Stock Movement / Issue
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {canManageWarehouse && (
            <Button
              variant="outline"
              size="sm"
              className="h-8 text-xs"
              onClick={() => setIsWarehouseDialogOpen(true)}
            >
              <WarehouseIcon className="size-3.5 mr-1.5" />
              Add Warehouse
            </Button>
          )}
        </div>
      </div>

      {/* 5-Card Interactive KPI Strip */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Card
          role="button"
          tabIndex={0}
          onClick={() => updateParams({ tab: "warehouses" })}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ")
              updateParams({ tab: "warehouses" });
          }}
          className={cn(
            "py-0 gap-0 shadow-2xs border-border/70 bg-card/80 cursor-pointer transition-all hover:border-primary/40",
            activeTab === "warehouses" && "ring-2 ring-primary/25 border-primary/40",
          )}
        >
          <CardHeader className="flex flex-row items-center justify-between space-y-0 p-3.5 pb-1.5">
            <CardDescription className="text-[11px] uppercase font-semibold tracking-wider">
              Warehouses
            </CardDescription>
            <div className="flex size-7 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <WarehouseIcon className="size-3.5" />
            </div>
          </CardHeader>
          <CardContent className="px-3.5 pb-3.5">
            <div className="text-2xl font-semibold tabular-nums">
              {warehouses.length}
            </div>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              {activeWarehousesCount} active storage locations
            </p>
          </CardContent>
        </Card>

        <Card
          role="button"
          tabIndex={0}
          onClick={() => {
            setBalanceHealth("all");
            updateParams({ tab: "balances" });
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              setBalanceHealth("all");
              updateParams({ tab: "balances" });
            }
          }}
          className={cn(
            "py-0 gap-0 shadow-2xs border-border/70 bg-card/80 cursor-pointer transition-all hover:border-emerald-500/40",
            activeTab === "balances" &&
              balanceHealth === "all" &&
              "ring-2 ring-emerald-500/25 border-emerald-500/40",
          )}
        >
          <CardHeader className="flex flex-row items-center justify-between space-y-0 p-3.5 pb-1.5">
            <CardDescription className="text-[11px] uppercase font-semibold tracking-wider">
              Stock On Hand
            </CardDescription>
            <div className="flex size-7 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
              <Boxes className="size-3.5" />
            </div>
          </CardHeader>
          <CardContent className="px-3.5 pb-3.5">
            <div className="text-2xl font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
              {totalOnHand.toLocaleString("en-IN", {
                maximumFractionDigits: 2,
              })}
            </div>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              Across {balances.length} stock balance row
              {balances.length === 1 ? "" : "s"}
            </p>
          </CardContent>
        </Card>

        <Card
          role="button"
          tabIndex={0}
          onClick={() => updateParams({ tab: "reservations" })}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ")
              updateParams({ tab: "reservations" });
          }}
          className={cn(
            "py-0 gap-0 shadow-2xs border-border/70 bg-card/80 cursor-pointer transition-all hover:border-amber-500/40",
            activeTab === "reservations" &&
              "ring-2 ring-amber-500/25 border-amber-500/40",
          )}
        >
          <CardHeader className="flex flex-row items-center justify-between space-y-0 p-3.5 pb-1.5">
            <CardDescription className="text-[11px] uppercase font-semibold tracking-wider">
              BOQ Reserved
            </CardDescription>
            <div className="flex size-7 items-center justify-center rounded-lg bg-amber-500/10 text-amber-600 dark:text-amber-400">
              <BookmarkCheck className="size-3.5" />
            </div>
          </CardHeader>
          <CardContent className="px-3.5 pb-3.5">
            <div className="text-2xl font-semibold tabular-nums text-amber-600 dark:text-amber-400">
              {totalReserved.toLocaleString("en-IN", {
                maximumFractionDigits: 2,
              })}
            </div>
            <div className="mt-1.5 flex items-center gap-2">
              <div className="h-1 flex-1 rounded-full bg-muted overflow-hidden">
                <div
                  className="h-full rounded-full bg-amber-500 transition-all"
                  style={{ width: `${Math.min(100, reservedRatio)}%` }}
                />
              </div>
              <span className="text-[11px] font-mono text-muted-foreground shrink-0">
                {reservedRatio}%
              </span>
            </div>
          </CardContent>
        </Card>

        <Card
          role="button"
          tabIndex={0}
          onClick={() => {
            setBalanceHealth("available");
            updateParams({ tab: "balances" });
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              setBalanceHealth("available");
              updateParams({ tab: "balances" });
            }
          }}
          className={cn(
            "py-0 gap-0 shadow-2xs border-border/70 bg-card/80 cursor-pointer transition-all hover:border-blue-500/40",
            activeTab === "balances" &&
              balanceHealth === "available" &&
              "ring-2 ring-blue-500/25 border-blue-500/40",
          )}
        >
          <CardHeader className="flex flex-row items-center justify-between space-y-0 p-3.5 pb-1.5">
            <CardDescription className="text-[11px] uppercase font-semibold tracking-wider">
              Available to Issue
            </CardDescription>
            <div className="flex size-7 items-center justify-center rounded-lg bg-blue-500/10 text-blue-600 dark:text-blue-400">
              <Package className="size-3.5" />
            </div>
          </CardHeader>
          <CardContent className="px-3.5 pb-3.5">
            <div className="text-2xl font-semibold tabular-nums text-blue-600 dark:text-blue-400">
              {totalAvailable.toLocaleString("en-IN", {
                maximumFractionDigits: 2,
              })}
            </div>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              {totalInTransit > 0
                ? `+ ${totalInTransit.toLocaleString("en-IN", { maximumFractionDigits: 2 })} in transit`
                : "Free unrestricted stock"}
            </p>
          </CardContent>
        </Card>

        <Card
          role="button"
          tabIndex={0}
          onClick={() =>
            updateParams({ tab: "thresholds", lowStockOnly: "true" })
          }
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ")
              updateParams({ tab: "thresholds", lowStockOnly: "true" });
          }}
          className={cn(
            "py-0 gap-0 shadow-2xs cursor-pointer transition-all",
            lowStockAlerts.length > 0
              ? "border-rose-500/35 bg-rose-500/5 hover:border-rose-500/60"
              : "border-border/70 bg-card/80 hover:border-emerald-500/40",
            activeTab === "thresholds" &&
              lowStockOnly &&
              "ring-2 ring-rose-500/30",
          )}
        >
          <CardHeader className="flex flex-row items-center justify-between space-y-0 p-3.5 pb-1.5">
            <CardDescription className="text-[11px] uppercase font-semibold tracking-wider">
              Low Stock Alerts
            </CardDescription>
            <div
              className={cn(
                "flex size-7 items-center justify-center rounded-lg",
                lowStockAlerts.length > 0
                  ? "bg-rose-500/15 text-rose-600 dark:text-rose-400"
                  : "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
              )}
            >
              {lowStockAlerts.length > 0 ? (
                <AlertTriangle className="size-3.5" />
              ) : (
                <CheckCircle2 className="size-3.5" />
              )}
            </div>
          </CardHeader>
          <CardContent className="px-3.5 pb-3.5">
            <div
              className={cn(
                "text-2xl font-semibold tabular-nums",
                lowStockAlerts.length > 0
                  ? "text-rose-600 dark:text-rose-400"
                  : "text-emerald-600 dark:text-emerald-400",
              )}
            >
              {lowStockAlerts.length}
            </div>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              {lowStockAlerts.length > 0
                ? "Click to review & replenish"
                : "All monitored SKUs healthy"}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Global Search & Warehouse Filter */}
      <div className="flex flex-wrap items-center gap-3 rounded-xl border bg-card/60 p-3">
        <div className="relative flex-1 min-w-[220px] max-w-md">
          <Search className="absolute left-2.5 top-2.5 size-3.5 text-muted-foreground" />
          <Input
            ref={searchInputRef}
            placeholder="Search item code, name, reference, or challan…"
            value={searchQuery}
            onChange={(e) => updateParams({ search: e.target.value })}
            className="h-9 pl-8 pr-8 text-xs"
          />
          {searchQuery && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => updateParams({ search: undefined })}
              className="absolute right-2.5 top-2.5 text-muted-foreground hover:text-foreground"
            >
              <X className="size-3.5" />
            </button>
          )}
        </div>
        <div className="w-full sm:w-72 min-w-0">
          <SearchableSelect
            value={selectedWarehouseId}
            onValueChange={(v) => updateParams({ warehouseId: v || "all" })}
            options={[
              { value: "all", label: "All Warehouses & Sites" },
              ...warehouseOptions,
            ]}
            placeholder="All Warehouses & Sites"
            searchPlaceholder="Search warehouses…"
          />
        </div>
        {(searchQuery || selectedWarehouseId !== "all") && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-8 text-xs text-muted-foreground"
            onClick={() =>
              updateParams({ search: undefined, warehouseId: undefined })
            }
          >
            Reset Scope
          </Button>
        )}
        <p className="ml-auto hidden xl:flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <Info className="size-3.5 text-primary shrink-0" />
          Standard project dispatches must flow through <strong>MIR → DC → Photo POD</strong>.
        </p>
      </div>

      {/* Single-Row Scrollable Underline Tabs */}
      <Tabs
        value={activeTab}
        onValueChange={(v) => updateParams({ tab: v })}
        className="space-y-4"
      >
        <div className="border-b overflow-x-auto">
          <TabsList className="h-10 w-max justify-start gap-1 bg-transparent p-0">
            <TabsTrigger
              value="balances"
              className="rounded-none border-b-2 border-transparent px-3 pb-2.5 pt-2 text-xs data-[state=active]:border-primary data-[state=active]:bg-transparent gap-1.5"
            >
              <Boxes className="size-3.5" />
              Balances
              <Badge variant="secondary" className="h-4 px-1 text-[10px]">
                {balances.length}
              </Badge>
            </TabsTrigger>
            <TabsTrigger
              value="thresholds"
              className="rounded-none border-b-2 border-transparent px-3 pb-2.5 pt-2 text-xs data-[state=active]:border-primary data-[state=active]:bg-transparent gap-1.5"
            >
              <SlidersHorizontal className="size-3.5" />
              Min/Max & Alerts
              {lowStockAlerts.length > 0 && (
                <Badge
                  variant="destructive"
                  className="h-4 px-1.5 text-[10px] rounded-full"
                >
                  {lowStockAlerts.length}
                </Badge>
              )}
            </TabsTrigger>
            <TabsTrigger
              value="mir"
              className="rounded-none border-b-2 border-transparent px-3 pb-2.5 pt-2 text-xs data-[state=active]:border-primary data-[state=active]:bg-transparent gap-1.5"
            >
              <ClipboardList className="size-3.5" />
              MIR Queue
              {openMirCount > 0 && (
                <Badge variant="secondary" className="h-4 px-1 text-[10px]">
                  {openMirCount}
                </Badge>
              )}
            </TabsTrigger>
            <TabsTrigger
              value="challans"
              className="rounded-none border-b-2 border-transparent px-3 pb-2.5 pt-2 text-xs data-[state=active]:border-primary data-[state=active]:bg-transparent gap-1.5"
            >
              <Truck className="size-3.5" />
              Delivery Challans
              {deliveryChallans.length > 0 && (
                <Badge
                  variant="secondary"
                  className="h-4 px-1.5 text-[10px] rounded-full"
                >
                  {deliveryChallans.length}
                </Badge>
              )}
            </TabsTrigger>
            <TabsTrigger
              value="returns"
              className="rounded-none border-b-2 border-transparent px-3 pb-2.5 pt-2 text-xs data-[state=active]:border-primary data-[state=active]:bg-transparent gap-1.5"
            >
              <RotateCcw className="size-3.5" />
              Site Returns
              {pendingReturnsCount > 0 && (
                <Badge
                  variant="secondary"
                  className="h-4 px-1.5 text-[10px] rounded-full"
                >
                  {pendingReturnsCount}
                </Badge>
              )}
            </TabsTrigger>
            <TabsTrigger
              value="ledger"
              className="rounded-none border-b-2 border-transparent px-3 pb-2.5 pt-2 text-xs data-[state=active]:border-primary data-[state=active]:bg-transparent gap-1.5"
            >
              <History className="size-3.5" />
              Ledger
            </TabsTrigger>
            <TabsTrigger
              value="transfers"
              className="rounded-none border-b-2 border-transparent px-3 pb-2.5 pt-2 text-xs data-[state=active]:border-primary data-[state=active]:bg-transparent gap-1.5"
            >
              <ArrowRightLeft className="size-3.5" />
              Transfers
              {activeTransfersCount > 0 && (
                <Badge variant="secondary" className="h-4 px-1 text-[10px]">
                  {activeTransfersCount}
                </Badge>
              )}
            </TabsTrigger>
            <TabsTrigger
              value="reservations"
              className="rounded-none border-b-2 border-transparent px-3 pb-2.5 pt-2 text-xs data-[state=active]:border-primary data-[state=active]:bg-transparent gap-1.5"
            >
              <BookmarkCheck className="size-3.5" />
              Reservations
              {activeReservationsCount > 0 && (
                <Badge variant="secondary" className="h-4 px-1 text-[10px]">
                  {activeReservationsCount}
                </Badge>
              )}
            </TabsTrigger>
            <TabsTrigger
              value="warehouses"
              className="rounded-none border-b-2 border-transparent px-3 pb-2.5 pt-2 text-xs data-[state=active]:border-primary data-[state=active]:bg-transparent gap-1.5"
            >
              <WarehouseIcon className="size-3.5" />
              Warehouses
              <Badge variant="secondary" className="h-4 px-1 text-[10px]">
                {warehouses.length}
              </Badge>
            </TabsTrigger>
          </TabsList>
        </div>

        {/* TAB 1: STOCK BALANCES */}
        <TabsContent value="balances" className="mt-0 space-y-3">
          {/* Stock Health Quick Filters */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: "all", label: "All Items" },
                  { id: "available", label: "Available" },
                  { id: "low_stock", label: "Low Stock" },
                  { id: "reserved", label: "Fully Reserved" },
                  { id: "out_of_stock", label: "Out of Stock" },
                  { id: "in_transit", label: "In Transit" },
                ] as const
              ).map((pill) => {
                const count = balanceHealthCounts[pill.id];
                const isActive = balanceHealth === pill.id;
                return (
                  <Button
                    key={pill.id}
                    type="button"
                    size="sm"
                    variant={isActive ? "secondary" : "ghost"}
                    className={cn(
                      "h-7 px-2.5 text-[11px] gap-1.5",
                      pill.id === "low_stock" &&
                        count > 0 &&
                        !isActive &&
                        "text-rose-600 dark:text-rose-400",
                    )}
                    onClick={() => setBalanceHealth(pill.id)}
                  >
                    <span>{pill.label}</span>
                    <span className="font-mono text-[10px] opacity-70">
                      {count}
                    </span>
                  </Button>
                );
              })}
            </div>
            <p className="text-[11px] text-muted-foreground">
              Click any item row to inspect cross-warehouse availability & quick
              actions
            </p>
          </div>

          <Card className="shadow-xs overflow-hidden border-border/80">
            <CardContent className="p-0 overflow-x-auto">
              <Table>
                <TableHeader className="bg-muted/40">
                  <TableRow>
                    <TableHead className="text-xs">
                      <button
                        type="button"
                        onClick={() => toggleBalanceSort("itemName")}
                        className="inline-flex items-center gap-1 font-medium hover:text-foreground"
                      >
                        Item & Make
                        {renderBalanceSortIcon("itemName")}
                      </button>
                    </TableHead>
                    <TableHead className="text-xs">Warehouse & Loc</TableHead>
                    <TableHead className="text-right text-xs">
                      <button
                        type="button"
                        onClick={() => toggleBalanceSort("onHand")}
                        className="inline-flex items-center gap-1 font-medium hover:text-foreground ml-auto"
                      >
                        On Hand / Reserved
                        {renderBalanceSortIcon("onHand")}
                      </button>
                    </TableHead>
                    <TableHead className="text-right text-xs">
                      <button
                        type="button"
                        onClick={() => toggleBalanceSort("available")}
                        className="inline-flex items-center gap-1 font-medium hover:text-foreground ml-auto"
                      >
                        Available / Transit
                        {renderBalanceSortIcon("available")}
                      </button>
                    </TableHead>
                    <TableHead className="text-right text-xs">
                      Min / Max Health
                    </TableHead>
                    <TableHead className="text-xs">Status</TableHead>
                    <TableHead className="text-right text-xs w-12">
                      Actions
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {isLoadingBalances ? (
                    <TableRow>
                      <TableCell
                        colSpan={7}
                        className="text-center py-10 text-xs text-muted-foreground"
                      >
                        <Loader2 className="size-4 animate-spin mx-auto mb-1.5" />
                        Loading stock balances…
                      </TableCell>
                    </TableRow>
                  ) : filteredBalances.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={7} className="py-12 text-center">
                        <div className="mx-auto max-w-sm space-y-2.5">
                          <div className="mx-auto flex size-10 items-center justify-center rounded-full bg-muted/60 text-muted-foreground">
                            <Boxes className="size-5" />
                          </div>
                          {balances.length === 0 ? (
                            <>
                              <p className="text-sm font-medium text-foreground">
                                No inventory balances recorded yet
                              </p>
                              <p className="text-xs text-muted-foreground">
                                Post an opening balance from Item Master or
                                import stock via Excel to initialize warehouse
                                quantities.
                              </p>
                              {canAdjust && (
                                <div className="pt-1">
                                  <Button
                                    size="sm"
                                    className="h-8 text-xs"
                                    onClick={() =>
                                      openMovementDialog("opening_balance")
                                    }
                                  >
                                    <Plus className="size-3.5 mr-1.5" />
                                    Add Opening Stock
                                  </Button>
                                </div>
                              )}
                            </>
                          ) : (
                            <>
                              <p className="text-sm font-medium text-foreground">
                                No balances match your current filters
                              </p>
                              <p className="text-xs text-muted-foreground">
                                Try clearing the search query, warehouse scope,
                                or stock health pill.
                              </p>
                              <div className="pt-1">
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="h-8 text-xs"
                                  onClick={() => {
                                    setBalanceHealth("all");
                                    updateParams({
                                      search: undefined,
                                      warehouseId: undefined,
                                    });
                                  }}
                                >
                                  Clear Filters
                                </Button>
                              </div>
                            </>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  ) : (
                    filteredBalances.map((row) => {
                      const onHand = Number(row.quantityOnHand);
                      const reserved = Number(row.quantityReserved);
                      const avail = Number(row.quantityAvailable);
                      const inTransit = Number(row.inTransitQty ?? 0);
                      const isMain = row.locationType === "main";
                      const isLow = Boolean(row.lowStockAlertActive);
                      const minVal =
                        row.minStock !== null ? Number(row.minStock) : null;
                      const maxVal =
                        row.maxStock !== null ? Number(row.maxStock) : null;
                      const gaugePct =
                        maxVal && maxVal > 0
                          ? Math.min(100, Math.max(4, (avail / maxVal) * 100))
                          : null;

                      return (
                        <TableRow
                          key={row.id}
                          onClick={() => setSelectedBalanceId(row.id)}
                          className="cursor-pointer transition-colors hover:bg-muted/35"
                        >
                          <TableCell className="py-2.5 max-w-[290px]">
                            <p className="text-xs font-medium text-foreground truncate">
                              {row.itemName}
                            </p>
                            <div className="flex items-center gap-1.5 mt-0.5 text-[11px] text-muted-foreground">
                              <span className="font-mono font-medium text-foreground/85">
                                {row.itemCode}
                              </span>
                              <span>·</span>
                              <Badge
                                variant="outline"
                                className="text-[10px] px-1.5 py-0 h-4 font-normal"
                              >
                                {row.brandName ?? "Generic"}
                              </Badge>
                            </div>
                          </TableCell>

                          <TableCell className="py-2.5">
                            <p className="text-xs font-medium text-foreground">
                              {row.warehouseName}
                            </p>
                            <p className="font-mono text-[11px] text-muted-foreground">
                              {row.warehouseCode} · {row.locationCode}
                            </p>
                          </TableCell>

                          <TableCell className="py-2.5 text-right tabular-nums">
                            <p className="font-mono text-xs font-semibold text-foreground">
                              {onHand.toLocaleString("en-IN", {
                                minimumFractionDigits: 2,
                              })}{" "}
                              <span className="text-[10px] font-normal text-muted-foreground">
                                {row.unitSymbol}
                              </span>
                            </p>
                            <p className="font-mono text-[11px] text-muted-foreground">
                              Res:{" "}
                              {reserved.toLocaleString("en-IN", {
                                minimumFractionDigits: 2,
                              })}
                            </p>
                          </TableCell>

                          <TableCell className="py-2.5 text-right tabular-nums">
                            <p
                              className={cn(
                                "font-mono text-xs font-bold",
                                avail > 0
                                  ? "text-emerald-600 dark:text-emerald-400"
                                  : "text-muted-foreground",
                              )}
                            >
                              {avail.toLocaleString("en-IN", {
                                minimumFractionDigits: 2,
                              })}{" "}
                              <span className="text-[10px] font-normal text-muted-foreground">
                                {row.unitSymbol}
                              </span>
                            </p>
                            {inTransit > 0 && (
                              <p className="font-mono text-[11px] text-blue-600 dark:text-blue-400">
                                Transit:{" "}
                                {inTransit.toLocaleString("en-IN", {
                                  minimumFractionDigits: 2,
                                })}
                              </p>
                            )}
                          </TableCell>

                          <TableCell className="py-2.5 text-right tabular-nums">
                            {minVal !== null ? (
                              <div className="inline-flex flex-col items-end gap-1 min-w-[78px]">
                                <span className="font-mono text-xs text-muted-foreground">
                                  {minVal.toFixed(0)} /{" "}
                                  {(maxVal ?? 0).toFixed(0)}
                                </span>
                                {gaugePct !== null && (
                                  <div className="h-1.5 w-20 rounded-full bg-muted overflow-hidden">
                                    <div
                                      className={cn(
                                        "h-full rounded-full transition-all",
                                        isLow
                                          ? "bg-rose-500"
                                          : avail > (maxVal ?? Infinity)
                                            ? "bg-blue-500"
                                            : "bg-emerald-500",
                                      )}
                                      style={{ width: `${gaugePct}%` }}
                                    />
                                  </div>
                                )}
                              </div>
                            ) : (
                              <span className="font-mono text-xs text-muted-foreground">
                                —
                              </span>
                            )}
                          </TableCell>

                          <TableCell className="py-2.5">
                            <div className="flex flex-col gap-1 items-start">
                              {onHand === 0 ? (
                                <Badge
                                  variant="outline"
                                  className="text-[10px] bg-rose-500/10 text-rose-600 border-rose-500/20 dark:text-rose-400"
                                >
                                  Out of Stock
                                </Badge>
                              ) : avail <= 0 ? (
                                <Badge
                                  variant="outline"
                                  className="text-[10px] bg-amber-500/10 text-amber-600 border-amber-500/20 dark:text-amber-400"
                                >
                                  Fully Reserved
                                </Badge>
                              ) : (
                                <Badge
                                  variant="outline"
                                  className="text-[10px] bg-emerald-500/10 text-emerald-600 border-emerald-500/20 dark:text-emerald-400"
                                >
                                  Available
                                </Badge>
                              )}
                              {isMain && isLow && (
                                <Badge
                                  variant="outline"
                                  className="text-[10px] gap-1 bg-rose-500/10 text-rose-600 border-rose-500/20 dark:text-rose-400"
                                >
                                  <AlertCircle className="size-2.5" />
                                  Low Stock
                                </Badge>
                              )}
                            </div>
                          </TableCell>

                          <TableCell
                            className="py-2.5 text-right"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild>
                                <Button
                                  variant="ghost"
                                  size="icon-sm"
                                  className="size-7"
                                  aria-label={`Actions for ${row.itemCode}`}
                                >
                                  <MoreHorizontal className="size-4" />
                                </Button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end" className="w-52">
                                <DropdownMenuItem
                                  onClick={() => setSelectedBalanceId(row.id)}
                                >
                                  <Layers className="size-3.5 mr-2" />
                                  Inspect Stock Details
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                  onClick={() =>
                                    updateParams({
                                      tab: "ledger",
                                      warehouseId: row.warehouseId,
                                      search: row.itemCode,
                                    })
                                  }
                                >
                                  <History className="size-3.5 mr-2" />
                                  View Item Ledger
                                </DropdownMenuItem>
                                {canTransfer && avail > 0 && (
                                  <DropdownMenuItem
                                    onClick={() =>
                                      openPrefilledTransfer(
                                        row.warehouseId,
                                        row.itemId,
                                      )
                                    }
                                  >
                                    <ArrowRightLeft className="size-3.5 mr-2 text-blue-600" />
                                    Transfer From Here
                                  </DropdownMenuItem>
                                )}
                                {canAdjust && (
                                  <DropdownMenuItem
                                    onClick={() =>
                                      openPrefilledMovement(
                                        row.warehouseId,
                                        row.itemId,
                                        "adjustment",
                                      )
                                    }
                                  >
                                    <Plus className="size-3.5 mr-2 text-amber-600" />
                                    Post Movement / Adjust
                                  </DropdownMenuItem>
                                )}
                                {isMain && canManageThreshold && (
                                  <>
                                    <DropdownMenuSeparator />
                                    <DropdownMenuItem
                                      onClick={() => {
                                        setThresholdTarget({
                                          warehouseId: row.warehouseId,
                                          itemId: row.itemId,
                                          itemCode: row.itemCode,
                                          itemName: row.itemName,
                                          brandOfferingId: row.brandOfferingId,
                                          brandName: row.brandName,
                                          unitSymbol: row.unitSymbol,
                                          minStock: row.minStock ?? "0",
                                          maxStock: row.maxStock ?? "0",
                                        });
                                        setIsThresholdDialogOpen(true);
                                      }}
                                    >
                                      <SlidersHorizontal className="size-3.5 mr-2" />
                                      Set Min/Max
                                    </DropdownMenuItem>
                                  </>
                                )}
                                {isMain && canRequestReplenishment && isLow && (
                                  <DropdownMenuItem
                                    onClick={() => {
                                      const suggested = Math.max(
                                        1,
                                        Number(row.maxStock ?? 0) - avail,
                                      );
                                      setReplenishTarget({
                                        warehouseId: row.warehouseId,
                                        itemId: row.itemId,
                                        itemCode: row.itemCode,
                                        itemName: row.itemName,
                                        brandOfferingId: row.brandOfferingId,
                                        brandName: row.brandName,
                                        unitSymbol: row.unitSymbol,
                                        minStock: row.minStock ?? "0",
                                        maxStock: row.maxStock ?? "0",
                                      });
                                      setReplenishQty(String(suggested));
                                      setIsReplenishDialogOpen(true);
                                    }}
                                  >
                                    <RefreshCw className="size-3.5 mr-2 text-amber-600" />
                                    Request Replenishment
                                  </DropdownMenuItem>
                                )}
                                <DropdownMenuSeparator />
                                <DropdownMenuItem
                                  onClick={() =>
                                    void copyText(
                                      `uuid-${row.id}`,
                                      row.itemId,
                                      "Item UUID",
                                    )
                                  }
                                >
                                  <Copy className="size-3.5 mr-2" />
                                  Copy Item UUID
                                </DropdownMenuItem>
                              </DropdownMenuContent>
                            </DropdownMenu>
                          </TableCell>
                        </TableRow>
                      );
                    })
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        {/* TAB 2: MIN/MAX & LOW-STOCK ALERTS */}
        <TabsContent value="thresholds" className="mt-0 space-y-4">
          <Card className="shadow-xs overflow-hidden">
            <CardHeader className="border-b bg-card/60 p-4 pb-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle className="text-sm font-semibold flex items-center gap-2">
                    <SlidersHorizontal className="size-4 text-primary" />
                    Min/Max Stock Thresholds & Alerts
                  </CardTitle>
                  <CardDescription className="text-xs mt-0.5">
                    Alerts trigger strictly when MAIN Free Available (On Hand −
                    Reserved) &lt; Min Stock.
                  </CardDescription>
                </div>
                <Button
                  size="sm"
                  variant={lowStockOnly ? "destructive" : "outline"}
                  onClick={() =>
                    updateParams({
                      lowStockOnly: lowStockOnly ? undefined : "true",
                    })
                  }
                  className="h-8 gap-1.5 text-xs"
                >
                  <AlertTriangle className="size-3.5" />
                  {lowStockOnly
                    ? "Showing Low Stock Only"
                    : `Low Stock (${lowStockAlerts.length})`}
                </Button>
              </div>
            </CardHeader>
            <CardContent className="p-0 overflow-x-auto">
              <Table>
                <TableHeader className="bg-muted/40">
                  <TableRow>
                    <TableHead className="text-xs">Warehouse</TableHead>
                    <TableHead className="text-xs">Item & Make</TableHead>
                    <TableHead className="text-right text-xs">
                      Min / Max
                    </TableHead>
                    <TableHead className="text-xs">Alert</TableHead>
                    <TableHead className="text-xs">Updated</TableHead>
                    <TableHead className="text-right text-xs">
                      Actions
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {isLoadingThresholds ? (
                    <TableRow>
                      <TableCell
                        colSpan={6}
                        className="text-center py-8 text-xs text-muted-foreground"
                      >
                        <Loader2 className="size-4 animate-spin mx-auto mb-1" />
                        Loading thresholds…
                      </TableCell>
                    </TableRow>
                  ) : (lowStockOnly ? lowStockAlerts : thresholds).length ===
                    0 ? (
                    <TableRow>
                      <TableCell
                        colSpan={6}
                        className="text-center py-8 text-xs text-muted-foreground"
                      >
                        {lowStockOnly
                          ? "No active low-stock alerts."
                          : "No thresholds configured yet."}
                      </TableCell>
                    </TableRow>
                  ) : (
                    (lowStockOnly ? lowStockAlerts : thresholds).map((t) => (
                      <TableRow
                        key={t.id}
                        className={
                          t.lowStockAlertActive
                            ? "bg-rose-500/5"
                            : "hover:bg-muted/30"
                        }
                      >
                        <TableCell className="py-2.5 text-xs font-medium">
                          {t.warehouseName}
                        </TableCell>
                        <TableCell className="py-2.5">
                          <span className="font-mono text-xs font-semibold block">
                            {t.itemCode}
                          </span>
                          <span className="text-xs text-muted-foreground">
                            {t.itemName}
                            {t.brandName ? ` · ${t.brandName}` : ""}
                          </span>
                        </TableCell>
                        <TableCell className="py-2.5 text-right font-mono text-xs tabular-nums">
                          {Number(t.minStock).toFixed(2)} /{" "}
                          {Number(t.maxStock).toFixed(2)} {t.unitSymbol}
                        </TableCell>
                        <TableCell className="py-2.5">
                          {t.lowStockAlertActive ? (
                            <Badge
                              variant="outline"
                              className="text-[10px] gap-1 bg-rose-500/10 text-rose-600 border-rose-500/20 dark:text-rose-400"
                            >
                              <AlertCircle className="size-2.5" />
                              Low Stock
                            </Badge>
                          ) : (
                            <Badge
                              variant="outline"
                              className="text-[10px] gap-1 bg-emerald-500/10 text-emerald-600 border-emerald-500/20 dark:text-emerald-400"
                            >
                              <CheckCircle2 className="size-2.5" />
                              OK
                            </Badge>
                          )}
                        </TableCell>
                        <TableCell className="py-2.5 font-mono text-xs text-muted-foreground">
                          {new Date(t.updatedAt).toLocaleDateString("en-IN")}
                        </TableCell>
                        <TableCell className="py-2.5 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            {canManageThreshold && (
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-7 text-xs"
                                onClick={() => {
                                  setThresholdTarget(t);
                                  setIsThresholdDialogOpen(true);
                                }}
                              >
                                Edit
                              </Button>
                            )}
                            {canRequestReplenishment &&
                              t.lowStockAlertActive && (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="h-7 text-xs text-amber-600 border-amber-500/30"
                                  onClick={() => {
                                    setReplenishTarget(t);
                                    setReplenishQty(
                                      String(
                                        Math.max(
                                          1,
                                          Number(t.maxStock) -
                                            Number(t.minStock),
                                        ),
                                      ),
                                    );
                                    setIsReplenishDialogOpen(true);
                                  }}
                                >
                                  Replenish
                                </Button>
                              )}
                          </div>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          {replenishmentRequests.length > 0 && (
            <Card className="shadow-xs overflow-hidden">
              <CardHeader className="border-b bg-card/60 p-4 pb-3">
                <CardTitle className="text-sm font-semibold">
                  Recent Replenishment Requests
                </CardTitle>
              </CardHeader>
              <CardContent className="p-0 overflow-x-auto">
                <Table>
                  <TableHeader className="bg-muted/40">
                    <TableRow>
                      <TableHead className="text-xs">SRR #</TableHead>
                      <TableHead className="text-xs">Item</TableHead>
                      <TableHead className="text-right text-xs">
                        Requested / Free
                      </TableHead>
                      <TableHead className="text-xs">Status</TableHead>
                      <TableHead className="text-xs">Requested By</TableHead>
                      <TableHead className="text-xs">Date</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {replenishmentRequests.map((r) => (
                      <TableRow key={r.id}>
                        <TableCell className="py-2.5 font-mono text-xs font-semibold">
                          {r.srrNumber}
                        </TableCell>
                        <TableCell className="py-2.5 text-xs">
                          <span className="font-mono font-medium block">
                            {r.itemCode}
                          </span>
                          <span className="text-muted-foreground">
                            {r.itemName}
                          </span>
                        </TableCell>
                        <TableCell className="py-2.5 text-right font-mono text-xs tabular-nums">
                          <span className="font-semibold">
                            {Number(r.requestedQty).toFixed(2)}
                          </span>{" "}
                          / {Number(r.currentFreeQty).toFixed(2)} {r.unitSymbol}
                        </TableCell>
                        <TableCell className="py-2.5">
                          <Badge
                            variant="outline"
                            className="text-[10px] capitalize"
                          >
                            {r.status}
                          </Badge>
                        </TableCell>
                        <TableCell className="py-2.5 text-xs text-muted-foreground">
                          {r.requestedByUserName}
                        </TableCell>
                        <TableCell className="py-2.5 font-mono text-xs text-muted-foreground">
                          {new Date(r.createdAt).toLocaleDateString("en-IN")}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          )}
        </TabsContent>

        {/* TAB 3: MIR QUEUE (with Status Filter & Expandable Line Preview) */}
        <TabsContent value="mir" className="mt-0 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {[
                { id: "all", label: "All MIRs" },
                { id: "pending_approval", label: "Pending Approval" },
                { id: "ready_for_dispatch", label: "Ready for Dispatch" },
                { id: "awaiting_stock", label: "Awaiting Stock" },
                { id: "open", label: "Open" },
                { id: "partially_dispatched", label: "Partially Dispatched" },
                {
                  id: "partially_dispatched_awaiting_stock",
                  label: "Partial (Wait Stock)",
                },
                { id: "dispatched", label: "Dispatched" },
                { id: "fulfilled_direct", label: "Fulfilled Direct" },
                { id: "completed", label: "Completed" },
                { id: "cancelled", label: "Cancelled" },
              ].map((st) => (
                <Button
                  key={st.id}
                  type="button"
                  size="sm"
                  variant={mirStatusFilter === st.id ? "secondary" : "ghost"}
                  className="h-7 px-2.5 text-[11px]"
                  onClick={() => setMirStatusFilter(st.id)}
                >
                  {st.label}
                </Button>
              ))}
            </div>

            {canRequestMir && (
              <Button
                type="button"
                size="sm"
                className="h-8 text-xs gap-1.5"
                onClick={() => setIsConsumableMirOpen(true)}
              >
                <Plus className="size-3.5" />
                Request Site Consumables MIR
              </Button>
            )}
          </div>

          <Card className="shadow-xs overflow-hidden">
            <CardHeader className="border-b bg-card/60 p-4 pb-3">
              <CardTitle className="text-sm font-semibold">
                Material Issue Request Queue
              </CardTitle>
              <CardDescription className="text-xs">
                Expand any MIR row to preview requested line items before
                dispatching a delivery challan.
              </CardDescription>
            </CardHeader>
            <CardContent className="p-0 overflow-x-auto">
              <Table>
                <TableHeader className="bg-muted/40">
                  <TableRow>
                    <TableHead className="w-7 px-2" />
                    <TableHead className="px-2.5 text-xs whitespace-nowrap">MIR #</TableHead>
                    <TableHead className="px-2.5 text-xs">Project</TableHead>
                    <TableHead className="px-2.5 text-xs">Warehouse</TableHead>
                    <TableHead className="px-2.5 text-xs whitespace-nowrap">Progress</TableHead>
                    <TableHead className="px-2.5 text-xs whitespace-nowrap">Status</TableHead>
                    <TableHead className="px-2.5 text-xs whitespace-nowrap">Requested By</TableHead>
                    <TableHead className="px-2.5 text-right text-xs whitespace-nowrap">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {isLoadingMir ? (
                    <TableRow>
                      <TableCell
                        colSpan={8}
                        className="text-center py-8 text-xs text-muted-foreground"
                      >
                        <Loader2 className="size-4 animate-spin mx-auto mb-1" />
                        Loading MIR queue…
                      </TableCell>
                    </TableRow>
                  ) : filteredMirRequests.length === 0 ? (
                    <TableRow>
                      <TableCell
                        colSpan={8}
                        className="text-center py-8 text-xs text-muted-foreground"
                      >
                        No material issue requests found.
                      </TableCell>
                    </TableRow>
                  ) : (
                    filteredMirRequests.map((mir) => {
                      const totalReq = mir.lines.reduce(
                        (s, l) => s + Number(l.requestedQty),
                        0,
                      );
                      const totalSent = mir.lines.reduce(
                        (s, l) => s + Number(l.dispatchedQty),
                        0,
                      );
                      const pct =
                        mir.status === "fulfilled_direct"
                          ? 100
                          : totalReq > 0
                            ? Math.min(
                                100,
                                Math.round((totalSent / totalReq) * 100),
                              )
                            : 0;
                      const isExpanded = expandedMirId === mir.id;

                      return (
                        <Fragment key={mir.id}>
                          <TableRow
                            className="hover:bg-muted/30 cursor-pointer"
                            onClick={() =>
                              setExpandedMirId(isExpanded ? null : mir.id)
                            }
                          >
                            <TableCell className="py-2.5 pl-2.5 pr-0">
                              <ChevronRight
                                className={cn(
                                  "size-3.5 text-muted-foreground transition-transform",
                                  isExpanded && "rotate-90 text-foreground",
                                )}
                              />
                            </TableCell>
                            <TableCell className="px-2.5 py-2.5 whitespace-nowrap">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-mono text-xs font-semibold">
                                  {mir.mirNumber}
                                </span>
                                {mir.requestCategory === "site_consumable" && (
                                  <Badge
                                    variant="secondary"
                                    className="h-4 px-1 text-[9px]"
                                  >
                                    Site Consumable
                                  </Badge>
                                )}
                              </div>
                              <span className="text-[10px] text-muted-foreground font-mono block">
                                {new Date(mir.createdAt).toLocaleDateString(
                                  "en-IN",
                                )}
                              </span>
                            </TableCell>
                            <TableCell className="px-2.5 py-2.5 text-xs font-medium max-w-[170px] truncate" title={mir.projectTitle}>
                              {mir.projectTitle}
                            </TableCell>
                            <TableCell className="px-2.5 py-2.5 text-xs max-w-[160px] truncate" title={mir.warehouseName}>
                              {mir.warehouseName}
                            </TableCell>
                            <TableCell className="px-2.5 py-2.5 min-w-[110px]">
                              <div className="space-y-1">
                                <div className="flex items-center justify-between text-[10px] font-mono text-muted-foreground">
                                  <span>
                                    {mir.lines.length}{" "}
                                    {mir.lines.length === 1 ? "item" : "items"}
                                  </span>
                                  <span>{pct}%</span>
                                </div>
                                <div className="h-1.5 w-20 rounded-full bg-muted overflow-hidden">
                                  <div
                                    className={cn(
                                      "h-full rounded-full",
                                      pct >= 100
                                        ? "bg-emerald-500"
                                        : pct > 0
                                          ? "bg-amber-500"
                                          : "bg-blue-500/40",
                                    )}
                                    style={{ width: `${Math.max(4, pct)}%` }}
                                  />
                                </div>
                              </div>
                            </TableCell>
                            <TableCell className="px-2.5 py-2.5 whitespace-nowrap">
                              <MirStatusBadge status={mir.status} />
                            </TableCell>
                            <TableCell className="px-2.5 py-2.5 text-xs text-muted-foreground whitespace-nowrap">
                              {mir.requestedByUserName}
                            </TableCell>
                            <TableCell
                              className="px-2.5 py-2.5 text-right whitespace-nowrap"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <div className="inline-flex items-center justify-end gap-1.5">
                                {canApproveMir &&
                                  mir.status === "pending_approval" && (
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      className="h-7 text-xs gap-1"
                                      disabled={
                                        approveMirMutation.isPending ||
                                        (!isAdmin &&
                                          mir.requestedByUserId === user?.id)
                                      }
                                      onClick={() =>
                                        approveMirMutation.mutate(mir.id)
                                      }
                                    >
                                      <CheckCircle2 className="size-3" />
                                      Approve
                                    </Button>
                                  )}
                                {canDispatch &&
                                  [
                                    "open",
                                    "ready_for_dispatch",
                                    "partially_dispatched",
                                    "partially_dispatched_awaiting_stock",
                                  ].includes(mir.status) &&
                                  mir.lines.some(
                                    (l) =>
                                      Number(l.reservedQty) >
                                      Number(l.dispatchedQty),
                                  ) && (
                                    <Button
                                      size="sm"
                                      className="h-7 text-xs gap-1"
                                      onClick={() => {
                                        setDispatchMirTarget(mir);
                                        setIsDispatchSheetOpen(true);
                                      }}
                                    >
                                      <Truck className="size-3" />
                                      Dispatch
                                    </Button>
                                  )}
                                {(canRequestMir || canDispatch || isAdmin) &&
                                  ![
                                    "dispatched",
                                    "fulfilled_direct",
                                    "completed",
                                    "short_closed",
                                    "cancelled",
                                  ].includes(mir.status) && (
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      className="h-7 text-xs text-rose-600 hover:text-rose-700 hover:bg-rose-500/10"
                                      onClick={() => {
                                        setCancelMirTarget(mir);
                                        setCancelMirReason("");
                                        setCancelResolutionAction("");
                                      }}
                                    >
                                      Cancel
                                    </Button>
                                  )}
                              </div>
                            </TableCell>
                          </TableRow>
                          {isExpanded && (
                            <TableRow
                              key={`${mir.id}-lines`}
                              className="bg-muted/20 hover:bg-muted/20"
                            >
                              <TableCell colSpan={8} className="px-6 py-3">
                                <div className="space-y-2">
                                  {mir.requestCategory === "site_consumable" && (
                                    <div className="rounded-md border bg-card px-3 py-2 text-xs space-y-0.5">
                                      {mir.reason && (
                                        <p>
                                          <strong className="text-foreground">Reason:</strong>{" "}
                                          <span className="text-muted-foreground">{mir.reason}</span>
                                        </p>
                                      )}
                                      {mir.nonConsumableExceptionReason && (
                                        <p>
                                          <strong className="text-destructive">Non-Consumable Exception:</strong>{" "}
                                          <span className="text-muted-foreground">
                                            {mir.nonConsumableExceptionReason}
                                          </span>
                                        </p>
                                      )}
                                    </div>
                                  )}
                                  <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                                    Requested Line Items
                                  </p>
                                  <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                                    {mir.lines.map((line) => (
                                      <div
                                        key={line.id}
                                        className="rounded-md border bg-card px-3 py-2 text-xs flex items-center justify-between gap-2"
                                      >
                                        <div className="min-w-0">
                                          <p className="truncate font-semibold text-foreground text-xs">
                                            {line.itemName}
                                          </p>
                                          <p className="font-mono text-muted-foreground text-[11px]">
                                            {line.itemCode}
                                          </p>
                                        </div>
                                        <div className="text-right font-mono text-[11px] shrink-0">
                                          <span className="font-semibold text-foreground">
                                            {Number(line.dispatchedQty).toFixed(
                                              1,
                                            )}
                                          </span>
                                          <span className="text-muted-foreground">
                                            /
                                            {Number(line.requestedQty).toFixed(
                                              1,
                                            )}{" "}
                                            {line.unitSymbol}
                                          </span>
                                        </div>
                                      </div>
                                    ))}
                                  </div>
                                </div>
                              </TableCell>
                            </TableRow>
                          )}
                        </Fragment>
                      );
                    })
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        {/* TAB 4: DELIVERY CHALLANS */}
        <TabsContent value="challans" className="mt-0 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="w-56 min-w-0">
              <Select
                value={dcStatusFilter}
                onValueChange={(v) => updateParams({ dcStatus: v })}
              >
                <SelectTrigger className={SELECT_TRIGGER_CLASS}>
                  <SelectValue placeholder="All Statuses" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all" className="text-xs">
                    All Statuses
                  </SelectItem>
                  <SelectItem value="dispatched" className="text-xs">
                    Dispatched (In Transit)
                  </SelectItem>
                  <SelectItem value="verified" className="text-xs">
                    Verified
                  </SelectItem>
                  <SelectItem value="discrepancy_pending" className="text-xs">
                    Discrepancy Pending
                  </SelectItem>
                  <SelectItem value="resolved" className="text-xs">
                    Resolved
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {pendingDiscrepanciesCount > 0 &&
                dcStatusFilter !== "discrepancy_pending" && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-8 text-xs border-rose-500/30 text-rose-600 dark:text-rose-400"
                    onClick={() =>
                      updateParams({ dcStatus: "discrepancy_pending" })
                    }
                  >
                    <ShieldAlert className="size-3.5 mr-1.5" />
                    {pendingDiscrepanciesCount} Pending Discrepanc
                    {pendingDiscrepanciesCount === 1 ? "y" : "ies"}
                  </Button>
                )}
              {canDispatch && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-8 text-xs gap-1.5"
                  onClick={() => {
                    setMirStatusFilter("ready_for_dispatch");
                    updateParams({ tab: "mir" });
                  }}
                >
                  <Plus className="size-3.5" />
                  Create DC (via MIR Queue)
                </Button>
              )}
            </div>
          </div>

          <Card className="shadow-xs overflow-hidden">
            <CardContent className="p-0 overflow-x-auto">
              <Table>
                <TableHeader className="bg-muted/40">
                  <TableRow>
                    <TableHead className="text-xs">DC / MIR #</TableHead>
                    <TableHead className="text-xs">Project</TableHead>
                    <TableHead className="text-xs">Warehouse</TableHead>
                    <TableHead className="text-xs">Status</TableHead>
                    <TableHead className="text-xs">Dispatched</TableHead>
                    <TableHead className="text-xs">Verified</TableHead>
                    <TableHead className="text-right text-xs">
                      Documents / Actions
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {isLoadingChallans ? (
                    <TableRow>
                      <TableCell
                        colSpan={7}
                        className="text-center py-8 text-xs text-muted-foreground"
                      >
                        <Loader2 className="size-4 animate-spin mx-auto mb-1" />
                        Loading delivery challans…
                      </TableCell>
                    </TableRow>
                  ) : deliveryChallans.length === 0 ? (
                    <TableRow>
                      <TableCell
                        colSpan={7}
                        className="text-center py-8 text-xs text-muted-foreground"
                      >
                        No delivery challans found.
                      </TableCell>
                    </TableRow>
                  ) : (
                    deliveryChallans.map((dc) => (
                      <TableRow
                        key={dc.id}
                        className={
                          dc.status === "discrepancy_pending"
                            ? "bg-rose-500/5"
                            : "hover:bg-muted/30"
                        }
                      >
                        <TableCell className="py-2.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono text-xs font-semibold">
                              {dc.dcNumber}
                            </span>
                            {dc.sourceType === "po_direct" && (
                              <Badge
                                variant="secondary"
                                className="text-[10px] px-1.5 py-0 h-4 font-normal"
                              >
                                Direct Delivery
                              </Badge>
                            )}
                          </div>
                          <span className="font-mono text-[11px] text-muted-foreground">
                            {dc.mirNumber ?? dc.poNumber ?? "Direct PO"}
                          </span>
                        </TableCell>
                        <TableCell className="py-2.5 text-xs font-medium max-w-[180px] truncate">
                          {dc.projectTitle}
                        </TableCell>
                        <TableCell className="py-2.5 text-xs">
                          {dc.warehouseName ?? "Direct to Site"}
                        </TableCell>
                        <TableCell className="py-2.5">
                          <DcStatusBadge status={dc.status} />
                        </TableCell>
                        <TableCell className="py-2.5 text-xs">
                          <span className="font-mono block">
                            {new Date(dc.dispatchedAt).toLocaleDateString(
                              "en-IN",
                            )}
                          </span>
                          <span className="text-[11px] text-muted-foreground">
                            {dc.dispatchedByUserName}
                          </span>
                        </TableCell>
                        <TableCell className="py-2.5 font-mono text-xs text-muted-foreground">
                          {dc.verifiedAt
                            ? new Date(dc.verifiedAt).toLocaleDateString(
                                "en-IN",
                              )
                            : "—"}
                        </TableCell>
                        <TableCell className="py-2.5 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="h-7 text-xs px-2"
                              onClick={() => setViewDcTarget(dc)}
                            >
                              <Eye className="size-3 mr-1" />
                              View
                            </Button>
                            <Button
                              asChild
                              size="sm"
                              variant="outline"
                              className="h-7 text-xs px-2"
                            >
                              <a
                                href={deliveryChallanPdfUrl(dc.id)}
                                target="_blank"
                                rel="noreferrer"
                              >
                                <FileText className="size-3 mr-1" />
                                PDF
                              </a>
                            </Button>
                            {dc.hasPodPhoto && (
                              <Button
                                asChild
                                size="sm"
                                variant="outline"
                                className="h-7 text-xs px-2"
                              >
                                <a
                                  href={deliveryChallanPodPhotoUrl(dc.id)}
                                  target="_blank"
                                  rel="noreferrer"
                                >
                                  <ImageIcon className="size-3 mr-1" />
                                  POD
                                </a>
                              </Button>
                            )}
                            {canResolveDiscrepancy &&
                              dc.status === "discrepancy_pending" && (
                                <Button
                                  size="sm"
                                  variant="destructive"
                                  className="h-7 text-xs px-2 gap-1"
                                  onClick={() =>
                                    setResolveDiscrepancyTarget({
                                      dcId: dc.id,
                                      dcNumber: dc.dcNumber,
                                      rowVersion: dc.rowVersion,
                                    })
                                  }
                                >
                                  <ShieldAlert className="size-3" />
                                  Resolve Discrepancy
                                </Button>
                              )}
                          </div>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        {/* TAB 5: SITE RETURNS */}
        <TabsContent value="returns" className="mt-0 space-y-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {[
              { id: "all", label: "All Returns" },
              { id: "submitted", label: "Pending Acceptance" },
              { id: "accepted", label: "Accepted" },
            ].map((st) => (
              <Button
                key={st.id}
                type="button"
                size="sm"
                variant={returnStatusFilter === st.id ? "secondary" : "ghost"}
                className="h-7 px-2.5 text-[11px]"
                onClick={() => setReturnStatusFilter(st.id)}
              >
                {st.label}
              </Button>
            ))}
          </div>

          <Card className="shadow-xs overflow-hidden">
            <CardContent className="p-0 overflow-x-auto">
              <Table>
                <TableHeader className="bg-muted/40">
                  <TableRow>
                    <TableHead className="text-xs">Return #</TableHead>
                    <TableHead className="text-xs">Project</TableHead>
                    <TableHead className="text-xs">Warehouse</TableHead>
                    <TableHead className="text-xs">Reason & Items</TableHead>
                    <TableHead className="text-xs">Status</TableHead>
                    <TableHead className="text-xs">Submitted By</TableHead>
                    <TableHead className="text-right text-xs">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {isLoadingSiteReturns ? (
                    <TableRow>
                      <TableCell
                        colSpan={7}
                        className="text-center py-8 text-xs text-muted-foreground"
                      >
                        <Loader2 className="size-4 animate-spin mx-auto mb-1" />
                        Loading site returns…
                      </TableCell>
                    </TableRow>
                  ) : filteredSiteReturns.length === 0 ? (
                    <TableRow>
                      <TableCell
                        colSpan={7}
                        className="text-center py-8 text-xs text-muted-foreground"
                      >
                        No site return challans submitted.
                      </TableCell>
                    </TableRow>
                  ) : (
                    filteredSiteReturns.map((sr) => (
                      <TableRow key={sr.id} className="hover:bg-muted/30">
                        <TableCell className="py-2.5 font-mono text-xs font-semibold">
                          {sr.returnNumber}
                        </TableCell>
                        <TableCell className="py-2.5 text-xs font-medium">
                          {sr.projectTitle}
                        </TableCell>
                        <TableCell className="py-2.5 text-xs">
                          {sr.warehouseName}
                        </TableCell>
                        <TableCell className="py-2.5 text-xs max-w-[320px]">
                          <p className="truncate font-medium">{sr.reason}</p>
                          <div className="mt-1 flex flex-wrap gap-1">
                            {sr.lines.map((l) => {
                              const isDamaged = l.returnCondition === "damaged";
                              return (
                                <Badge
                                  key={l.id}
                                  variant={isDamaged ? "destructive" : "secondary"}
                                  className="font-mono text-[10px]"
                                  title={l.damageNotes ?? undefined}
                                >
                                  {l.itemCode} ({Number(l.quantity).toFixed(2)} {l.unitSymbol}) ·{" "}
                                  {isDamaged ? "DAMAGED" : "USABLE"}
                                </Badge>
                              );
                            })}
                          </div>
                        </TableCell>
                        <TableCell className="py-2.5">
                          <ReturnStatusBadge status={sr.status} />
                        </TableCell>
                        <TableCell className="py-2.5 text-xs text-muted-foreground">
                          {sr.submittedByUserName}
                        </TableCell>
                        <TableCell className="py-2.5 text-right">
                          {canDispatch && sr.status === "submitted" && (
                            <Button
                              size="sm"
                              className="h-7 text-xs gap-1"
                              disabled={acceptReturnMutation.isPending}
                              onClick={() => acceptReturnMutation.mutate(sr.id)}
                            >
                              <PackageCheck className="size-3" />
                              Accept Return
                            </Button>
                          )}
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        {/* TAB 6: STOCK LEDGER (with Direction/Source Filters & Net Movement Strip) */}
        <TabsContent value="ledger" className="mt-0 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 rounded-lg border bg-card p-0.5">
                {(
                  [
                    { id: "all", label: "All" },
                    { id: "in", label: "IN Only" },
                    { id: "out", label: "OUT Only" },
                  ] as const
                ).map((d) => (
                  <Button
                    key={d.id}
                    type="button"
                    size="sm"
                    variant={ledgerDirection === d.id ? "secondary" : "ghost"}
                    className="h-7 px-2.5 text-[11px]"
                    onClick={() => setLedgerDirection(d.id)}
                  >
                    {d.label}
                  </Button>
                ))}
              </div>
              <div className="w-48 min-w-0">
                <Select
                  value={ledgerSourceFilter}
                  onValueChange={setLedgerSourceFilter}
                >
                  <SelectTrigger className="w-full min-w-0 h-8 text-xs [&>span]:truncate">
                    <SelectValue placeholder="All Source Types" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all" className="text-xs">
                      All Source Types
                    </SelectItem>
                    {ledgerSourceTypes.map((st) => (
                      <SelectItem
                        key={st}
                        value={st}
                        className="text-xs capitalize"
                      >
                        {st.replace(/_/g, " ")}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3 text-xs font-mono">
              <span className="text-muted-foreground">
                Entries:{" "}
                <strong className="text-foreground">
                  {filteredLedger.length}
                </strong>
              </span>
              <span className="text-emerald-600 dark:text-emerald-400">
                +
                {ledgerSummary.totalIn.toLocaleString("en-IN", {
                  maximumFractionDigits: 2,
                })}{" "}
                IN
              </span>
              <span className="text-amber-600 dark:text-amber-400">
                -
                {ledgerSummary.totalOut.toLocaleString("en-IN", {
                  maximumFractionDigits: 2,
                })}{" "}
                OUT
              </span>
              <Badge variant="outline" className="font-mono text-[11px]">
                Net: {ledgerSummary.net >= 0 ? "+" : ""}
                {ledgerSummary.net.toLocaleString("en-IN", {
                  maximumFractionDigits: 2,
                })}
              </Badge>
            </div>
          </div>

          <Card className="shadow-xs overflow-hidden">
            <CardContent className="p-0 overflow-x-auto">
              <Table>
                <TableHeader className="bg-muted/40">
                  <TableRow>
                    <TableHead className="text-xs">Entry #</TableHead>
                    <TableHead className="text-xs">Date</TableHead>
                    <TableHead className="text-xs">Source & Ref</TableHead>
                    <TableHead className="text-xs">Warehouse</TableHead>
                    <TableHead className="text-xs">Item</TableHead>
                    <TableHead className="text-center text-xs">Dir</TableHead>
                    <TableHead className="text-right text-xs">Qty</TableHead>
                    <TableHead className="text-right text-xs">
                      Balance
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {isLoadingLedger ? (
                    <TableRow>
                      <TableCell
                        colSpan={8}
                        className="text-center py-8 text-xs text-muted-foreground"
                      >
                        <Loader2 className="size-4 animate-spin mx-auto mb-1" />
                        Loading stock ledger…
                      </TableCell>
                    </TableRow>
                  ) : filteredLedger.length === 0 ? (
                    <TableRow>
                      <TableCell
                        colSpan={8}
                        className="text-center py-8 text-xs text-muted-foreground"
                      >
                        No ledger entries matching criteria.
                      </TableCell>
                    </TableRow>
                  ) : (
                    filteredLedger.map((entry) => (
                      <TableRow key={entry.id} className="hover:bg-muted/30">
                        <TableCell className="py-2.5 font-mono text-xs font-semibold">
                          {entry.entryNumber}
                        </TableCell>
                        <TableCell className="py-2.5 font-mono text-[11px] text-muted-foreground">
                          {new Date(entry.postingDate).toLocaleString("en-IN", {
                            dateStyle: "short",
                            timeStyle: "short",
                          })}
                        </TableCell>
                        <TableCell className="py-2.5 max-w-[200px]">
                          <Badge
                            variant="outline"
                            className="text-[10px] capitalize mb-0.5"
                          >
                            {entry.sourceType.replace(/_/g, " ")}
                          </Badge>
                          <p className="text-[11px] text-muted-foreground truncate">
                            {entry.sourceReference}
                          </p>
                        </TableCell>
                        <TableCell className="py-2.5 text-xs">
                          {entry.warehouseName}
                        </TableCell>
                        <TableCell className="py-2.5 text-xs">
                          <span className="font-mono font-medium block">
                            {entry.itemCode}
                          </span>
                          <span className="text-muted-foreground truncate block max-w-[180px]">
                            {entry.itemName}
                          </span>
                        </TableCell>
                        <TableCell className="py-2.5 text-center">
                          {entry.direction === "in" ? (
                            <Badge
                              variant="outline"
                              className="text-[10px] gap-0.5 bg-emerald-500/10 text-emerald-600 border-emerald-500/20 dark:text-emerald-400"
                            >
                              <ArrowDownLeft className="size-2.5" /> IN
                            </Badge>
                          ) : (
                            <Badge
                              variant="outline"
                              className="text-[10px] gap-0.5 bg-amber-500/10 text-amber-600 border-amber-500/20 dark:text-amber-400"
                            >
                              <ArrowUpRight className="size-2.5" /> OUT
                            </Badge>
                          )}
                        </TableCell>
                        <TableCell className="py-2.5 text-right font-mono text-xs font-semibold tabular-nums">
                          {Number(entry.quantity).toLocaleString("en-IN", {
                            minimumFractionDigits: 2,
                          })}{" "}
                          <span className="text-[10px] font-normal text-muted-foreground">
                            {entry.unitSymbol}
                          </span>
                        </TableCell>
                        <TableCell className="py-2.5 text-right font-mono text-[11px] text-muted-foreground tabular-nums">
                          {entry.balanceBefore} →{" "}
                          <span className="font-semibold text-foreground">
                            {entry.balanceAfter}
                          </span>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        {/* TAB 7: TRANSFERS */}
        <TabsContent value="transfers" className="mt-0 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {[
                { id: "all", label: "All Transfers" },
                { id: "draft", label: "Draft" },
                { id: "dispatched", label: "Dispatched" },
                { id: "received", label: "Received" },
              ].map((st) => (
                <Button
                  key={st.id}
                  type="button"
                  size="sm"
                  variant={
                    transferStatusFilter === st.id ? "secondary" : "ghost"
                  }
                  className="h-7 px-2.5 text-[11px]"
                  onClick={() => setTransferStatusFilter(st.id)}
                >
                  {st.label}
                </Button>
              ))}
            </div>
            {canTransfer && (
              <Button
                size="sm"
                className="h-8 text-xs"
                onClick={() => setIsTransferDialogOpen(true)}
              >
                <ArrowRightLeft className="size-3.5 mr-1.5" />
                New Transfer
              </Button>
            )}
          </div>

          <Card className="shadow-xs overflow-hidden">
            <CardContent className="p-0 overflow-x-auto">
              <Table>
                <TableHeader className="bg-muted/40">
                  <TableRow>
                    <TableHead className="text-xs">Transfer #</TableHead>
                    <TableHead className="text-xs">Status</TableHead>
                    <TableHead className="text-xs">Source → Dest</TableHead>
                    <TableHead className="text-xs">Challan / Vehicle</TableHead>
                    <TableHead className="text-xs">Dispatched</TableHead>
                    <TableHead className="text-xs">Received</TableHead>
                    <TableHead className="text-right text-xs">
                      Actions
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {isLoadingTransfers ? (
                    <TableRow>
                      <TableCell
                        colSpan={7}
                        className="text-center py-8 text-xs text-muted-foreground"
                      >
                        <Loader2 className="size-4 animate-spin mx-auto mb-1" />
                        Loading transfers…
                      </TableCell>
                    </TableRow>
                  ) : filteredTransfers.length === 0 ? (
                    <TableRow>
                      <TableCell
                        colSpan={7}
                        className="text-center py-8 text-xs text-muted-foreground"
                      >
                        No stock transfers recorded.
                      </TableCell>
                    </TableRow>
                  ) : (
                    filteredTransfers.map((trf) => (
                      <TableRow key={trf.id} className="hover:bg-muted/30">
                        <TableCell className="py-2.5">
                          <span className="font-mono text-xs font-semibold block">
                            {trf.transferNumber}
                          </span>
                          <span className="text-[10px] text-muted-foreground">
                            {(trf.lines ?? []).length} line
                            {(trf.lines ?? []).length === 1 ? "" : "s"}
                          </span>
                        </TableCell>
                        <TableCell className="py-2.5">
                          <TransferStatusBadge status={trf.status} />
                        </TableCell>
                        <TableCell className="py-2.5 text-xs">
                          <span>
                            {trf.sourceWarehouseName} →{" "}
                            <strong>{trf.destinationWarehouseName}</strong>
                          </span>
                          {trf.projectTitle && (
                            <span className="block text-[11px] text-muted-foreground">
                              Proj: {trf.projectTitle}
                            </span>
                          )}
                        </TableCell>
                        <TableCell className="py-2.5 text-xs text-muted-foreground">
                          {trf.challanNumber
                            ? `CH: ${trf.challanNumber}`
                            : "No challan"}
                          {trf.vehicleNumber && ` (${trf.vehicleNumber})`}
                        </TableCell>
                        <TableCell className="py-2.5 font-mono text-xs text-muted-foreground">
                          {trf.dispatchedAt
                            ? new Date(trf.dispatchedAt).toLocaleDateString(
                                "en-IN",
                              )
                            : "—"}
                        </TableCell>
                        <TableCell className="py-2.5 font-mono text-xs text-muted-foreground">
                          {trf.receivedAt
                            ? new Date(trf.receivedAt).toLocaleDateString(
                                "en-IN",
                              )
                            : "—"}
                        </TableCell>
                        <TableCell className="py-2.5 text-right">
                          {trf.status === "draft" && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() =>
                                dispatchTransferMutation.mutate(trf.id)
                              }
                              disabled={dispatchTransferMutation.isPending}
                              className="gap-1 h-7 text-xs"
                            >
                              <Send className="size-3" /> Dispatch
                            </Button>
                          )}
                          {trf.status === "dispatched" && (
                            <Button
                              size="sm"
                              onClick={() => {
                                setSelectedTransfer(trf);
                                setReceiveForm({
                                  lines: (trf.lines || []).map((l) => ({
                                    transferLineId: l.id,
                                    receivedQuantity: l.dispatchedQuantity,
                                  })),
                                  notes: "",
                                });
                                setIsReceiveDialogOpen(true);
                              }}
                              className="gap-1 h-7 text-xs"
                            >
                              <PackageCheck className="size-3" /> Receive
                            </Button>
                          )}
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        {/* TAB 8: BOQ RESERVATIONS */}
        <TabsContent value="reservations" className="mt-0">
          <Card className="shadow-xs overflow-hidden">
            <CardContent className="p-0 overflow-x-auto">
              <Table>
                <TableHeader className="bg-muted/40">
                  <TableRow>
                    <TableHead className="text-xs">Reservation #</TableHead>
                    <TableHead className="text-xs">Project</TableHead>
                    <TableHead className="text-xs">Warehouse</TableHead>
                    <TableHead className="text-xs">Item</TableHead>
                    <TableHead className="text-right text-xs">
                      Reserved Qty
                    </TableHead>
                    <TableHead className="text-xs">Status</TableHead>
                    <TableHead className="text-right text-xs">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {isLoadingReservations ? (
                    <TableRow>
                      <TableCell
                        colSpan={7}
                        className="text-center py-8 text-xs text-muted-foreground"
                      >
                        <Loader2 className="size-4 animate-spin mx-auto mb-1" />
                        Loading reservations…
                      </TableCell>
                    </TableRow>
                  ) : filteredReservations.length === 0 ? (
                    <TableRow>
                      <TableCell
                        colSpan={7}
                        className="text-center py-8 text-xs text-muted-foreground"
                      >
                        {reservations.length === 0
                          ? "No active stock reservations."
                          : "No stock reservations match your current filter."}
                      </TableCell>
                    </TableRow>
                  ) : (
                    filteredReservations.map((res) => (
                      <TableRow key={res.id} className="hover:bg-muted/30">
                        <TableCell className="py-2.5 font-mono text-xs font-semibold">
                          {res.reservationNumber}
                        </TableCell>
                        <TableCell className="py-2.5 text-xs font-medium">
                          {res.projectTitle}
                        </TableCell>
                        <TableCell className="py-2.5 text-xs">
                          {res.warehouseName}
                        </TableCell>
                        <TableCell className="py-2.5 text-xs max-w-[220px]">
                          <span className="font-mono font-medium block">
                            {res.itemCode}
                          </span>
                          <span className="text-muted-foreground truncate block">
                            {res.itemName}
                          </span>
                        </TableCell>
                        <TableCell className="py-2.5 text-right font-mono text-xs font-semibold text-amber-600 dark:text-amber-400 tabular-nums">
                          {Number(res.quantityReserved).toLocaleString(
                            "en-IN",
                            { minimumFractionDigits: 2 },
                          )}{" "}
                          <span className="text-[10px] font-normal text-muted-foreground">
                            {res.unitSymbol}
                          </span>
                        </TableCell>
                        <TableCell className="py-2.5">
                          <Badge
                            variant="outline"
                            className="text-[10px] capitalize"
                          >
                            {res.status}
                          </Badge>
                        </TableCell>
                        <TableCell className="py-2.5 text-right">
                          {res.status === "active" && (
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-7 text-xs text-destructive hover:text-destructive"
                              onClick={() => setReleaseReservationId(res.id)}
                              disabled={releaseReservationMutation.isPending}
                            >
                              Release
                            </Button>
                          )}
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        {/* TAB 9: WAREHOUSES */}
        <TabsContent value="warehouses" className="mt-0">
          <Card className="shadow-xs overflow-hidden">
            <CardContent className="p-0 overflow-x-auto">
              <Table>
                <TableHeader className="bg-muted/40">
                  <TableRow>
                    <TableHead className="text-xs">Code</TableHead>
                    <TableHead className="text-xs">Name</TableHead>
                    <TableHead className="text-xs">Type</TableHead>
                    <TableHead className="text-xs">Project</TableHead>
                    <TableHead className="text-xs">Location</TableHead>
                    <TableHead className="text-xs">In-Charge</TableHead>
                    <TableHead className="text-xs">Status</TableHead>
                    <TableHead className="text-right text-xs">
                      Quick Scope
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredWarehouses.length === 0 ? (
                    <TableRow>
                      <TableCell
                        colSpan={8}
                        className="text-center py-10 text-xs text-muted-foreground"
                      >
                        {warehouses.length === 0
                          ? "No warehouses configured yet."
                          : "No warehouses match your current search."}
                      </TableCell>
                    </TableRow>
                  ) : (
                    filteredWarehouses.map((wh) => (
                    <TableRow key={wh.id} className="hover:bg-muted/30">
                      <TableCell className="py-2.5 font-mono text-xs font-semibold">
                        {wh.code}
                      </TableCell>
                      <TableCell className="py-2.5 font-medium text-xs">
                        {wh.name}
                      </TableCell>
                      <TableCell className="py-2.5">
                        <Badge
                          variant="outline"
                          className="text-[10px] capitalize"
                        >
                          {wh.warehouseType.replace(/_/g, " ")}
                        </Badge>
                      </TableCell>
                      <TableCell className="py-2.5 text-xs text-muted-foreground">
                        {wh.projectTitle ?? "—"}
                      </TableCell>
                      <TableCell className="py-2.5 text-xs text-muted-foreground">
                        {wh.addressLine1}, {wh.city}, {wh.state}
                      </TableCell>
                      <TableCell className="py-2.5 text-xs text-muted-foreground">
                        {wh.inChargeUserName ?? "—"}
                      </TableCell>
                      <TableCell className="py-2.5">
                        {wh.isActive === 1 ? (
                          <Badge
                            variant="outline"
                            className="text-[10px] bg-emerald-500/10 text-emerald-600 border-emerald-500/20 dark:text-emerald-400"
                          >
                            Active
                          </Badge>
                        ) : (
                          <Badge
                            variant="outline"
                            className="text-[10px] bg-rose-500/10 text-rose-600 border-rose-500/20 dark:text-rose-400"
                          >
                            Inactive
                          </Badge>
                        )}
                      </TableCell>
                      <TableCell className="py-2.5 text-right">
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 text-xs"
                          onClick={() =>
                            updateParams({
                              tab: "balances",
                              warehouseId: wh.id,
                            })
                          }
                        >
                          View Stock
                        </Button>
                      </TableCell>
                    </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* ── Stock Item Workspace Detail Sheet ── */}
      <Sheet
        open={Boolean(selectedBalance)}
        onOpenChange={(open) => {
          if (!open) setSelectedBalanceId(null);
        }}
      >
        <SheetContent
          side="right"
          className="w-full p-0 sm:max-w-xl flex flex-col gap-0"
        >
          {selectedBalance &&
            (() => {
              const onHand = Number(selectedBalance.quantityOnHand);
              const reserved = Number(selectedBalance.quantityReserved);
              const avail = Number(selectedBalance.quantityAvailable);
              const inTransit = Number(selectedBalance.inTransitQty ?? 0);
              const totalVis = Math.max(1, onHand + inTransit);
              const availPct = Math.max(0, (avail / totalVis) * 100);
              const resPct = Math.max(0, (reserved / totalVis) * 100);
              const transitPct = Math.max(0, (inTransit / totalVis) * 100);
              const isMain = selectedBalance.locationType === "main";
              const isLow = Boolean(selectedBalance.lowStockAlertActive);
              const uuidCopyKey = `sheet-uuid-${selectedBalance.id}`;

              return (
                <>
                  <SheetHeader className="border-b bg-muted/20 px-6 py-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge
                        variant="outline"
                        className="font-mono text-[11px]"
                      >
                        {selectedBalance.itemCode}
                      </Badge>
                      <Badge variant="secondary" className="text-[10px]">
                        {selectedBalance.brandName ?? "Generic"}
                      </Badge>
                      {isMain && isLow && (
                        <Badge
                          variant="outline"
                          className="text-[10px] bg-rose-500/10 text-rose-600 border-rose-500/20 dark:text-rose-400"
                        >
                          Low Stock Alert
                        </Badge>
                      )}
                    </div>
                    <SheetTitle className="text-base mt-1 leading-snug">
                      {selectedBalance.itemName}
                    </SheetTitle>
                    <SheetDescription className="text-xs flex flex-wrap items-center gap-2">
                      <span>
                        {selectedBalance.warehouseName} (
                        {selectedBalance.warehouseCode} ·{" "}
                        {selectedBalance.locationCode})
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          void copyText(
                            uuidCopyKey,
                            selectedBalance.itemId,
                            "Item UUID",
                          )
                        }
                        className="inline-flex items-center gap-1 font-mono text-[10px] text-primary hover:underline"
                      >
                        {copiedKey === uuidCopyKey ? (
                          <Check className="size-3 text-emerald-500" />
                        ) : (
                          <Copy className="size-3" />
                        )}
                        Copy UUID
                      </button>
                    </SheetDescription>
                  </SheetHeader>

                  <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
                    {/* Stock Breakdown Grid */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                      <div className="rounded-lg border bg-card p-3">
                        <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                          On Hand
                        </p>
                        <p className="mt-1 font-mono text-base font-semibold">
                          {onHand.toLocaleString("en-IN", {
                            maximumFractionDigits: 2,
                          })}
                        </p>
                        <p className="text-[10px] text-muted-foreground">
                          {selectedBalance.unitSymbol}
                        </p>
                      </div>
                      <div className="rounded-lg border bg-card p-3">
                        <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                          Available
                        </p>
                        <p className="mt-1 font-mono text-base font-semibold text-emerald-600 dark:text-emerald-400">
                          {avail.toLocaleString("en-IN", {
                            maximumFractionDigits: 2,
                          })}
                        </p>
                        <p className="text-[10px] text-muted-foreground">
                          Free to issue
                        </p>
                      </div>
                      <div className="rounded-lg border bg-card p-3">
                        <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                          Reserved
                        </p>
                        <p className="mt-1 font-mono text-base font-semibold text-amber-600 dark:text-amber-400">
                          {reserved.toLocaleString("en-IN", {
                            maximumFractionDigits: 2,
                          })}
                        </p>
                        <p className="text-[10px] text-muted-foreground">
                          BOQ locked
                        </p>
                      </div>
                      <div className="rounded-lg border bg-card p-3">
                        <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                          In Transit
                        </p>
                        <p className="mt-1 font-mono text-base font-semibold text-blue-600 dark:text-blue-400">
                          {inTransit.toLocaleString("en-IN", {
                            maximumFractionDigits: 2,
                          })}
                        </p>
                        <p className="text-[10px] text-muted-foreground">
                          Dispatched
                        </p>
                      </div>
                    </div>

                    {/* Visual Distribution Bar */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-medium text-foreground">
                          Stock Distribution
                        </span>
                        <span className="font-mono text-muted-foreground">
                          Min: {selectedBalance.minStock ?? "—"} · Max:{" "}
                          {selectedBalance.maxStock ?? "—"}
                        </span>
                      </div>
                      <div className="h-2.5 w-full rounded-full bg-muted overflow-hidden flex">
                        {availPct > 0 && (
                          <div
                            className="h-full bg-emerald-500"
                            style={{ width: `${availPct}%` }}
                          />
                        )}
                        {resPct > 0 && (
                          <div
                            className="h-full bg-amber-500"
                            style={{ width: `${resPct}%` }}
                          />
                        )}
                        {transitPct > 0 && (
                          <div
                            className="h-full bg-blue-500"
                            style={{ width: `${transitPct}%` }}
                          />
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-3 text-[10px] text-muted-foreground">
                        <span className="inline-flex items-center gap-1">
                          <span className="size-2 rounded-full bg-emerald-500" />
                          Available
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <span className="size-2 rounded-full bg-amber-500" />
                          Reserved
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <span className="size-2 rounded-full bg-blue-500" />
                          In Transit
                        </span>
                      </div>
                    </div>

                    <Separator />

                    {/* Quick Actions */}
                    <div className="space-y-2.5">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                        Quick Actions
                      </p>
                      <div className="grid grid-cols-2 gap-2">
                        {canTransfer && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-8 text-xs justify-start"
                            onClick={() => {
                              setSelectedBalanceId(null);
                              openPrefilledTransfer(
                                selectedBalance.warehouseId,
                                selectedBalance.itemId,
                              );
                            }}
                          >
                            <ArrowRightLeft className="size-3.5 mr-2 text-blue-600" />
                            Transfer Stock
                          </Button>
                        )}
                        {canAdjust && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-8 text-xs justify-start"
                            onClick={() => {
                              setSelectedBalanceId(null);
                              openPrefilledMovement(
                                selectedBalance.warehouseId,
                                selectedBalance.itemId,
                                "adjustment",
                              );
                            }}
                          >
                            <Plus className="size-3.5 mr-2 text-amber-600" />
                            Post Movement
                          </Button>
                        )}
                        {isMain && canManageThreshold && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-8 text-xs justify-start"
                            onClick={() => {
                              setThresholdTarget({
                                warehouseId: selectedBalance.warehouseId,
                                itemId: selectedBalance.itemId,
                                itemCode: selectedBalance.itemCode,
                                itemName: selectedBalance.itemName,
                                brandOfferingId:
                                  selectedBalance.brandOfferingId,
                                brandName: selectedBalance.brandName,
                                unitSymbol: selectedBalance.unitSymbol,
                                minStock: selectedBalance.minStock ?? "0",
                                maxStock: selectedBalance.maxStock ?? "0",
                              });
                              setIsThresholdDialogOpen(true);
                            }}
                          >
                            <SlidersHorizontal className="size-3.5 mr-2" />
                            Set Min/Max
                          </Button>
                        )}
                        {isMain && canRequestReplenishment && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-8 text-xs justify-start"
                            onClick={() => {
                              const suggested = Math.max(
                                1,
                                Number(selectedBalance.maxStock ?? 0) - avail,
                              );
                              setReplenishTarget({
                                warehouseId: selectedBalance.warehouseId,
                                itemId: selectedBalance.itemId,
                                itemCode: selectedBalance.itemCode,
                                itemName: selectedBalance.itemName,
                                brandOfferingId:
                                  selectedBalance.brandOfferingId,
                                brandName: selectedBalance.brandName,
                                unitSymbol: selectedBalance.unitSymbol,
                                minStock: selectedBalance.minStock ?? "0",
                                maxStock: selectedBalance.maxStock ?? "0",
                              });
                              setReplenishQty(String(suggested));
                              setIsReplenishDialogOpen(true);
                            }}
                          >
                            <RefreshCw className="size-3.5 mr-2 text-amber-600" />
                            Request Replenish
                          </Button>
                        )}
                      </div>
                    </div>

                    <Separator />

                    {/* Cross-Warehouse Availability */}
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between">
                        <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                          Stock Across All Warehouses (
                          {crossWarehouseBalances.length})
                        </p>
                      </div>
                      <div className="space-y-2">
                        {crossWarehouseBalances.map((other) => {
                          const isCurrent = other.id === selectedBalance.id;
                          const otherAvail = Number(other.quantityAvailable);
                          return (
                            <div
                              key={other.id}
                              className={cn(
                                "rounded-lg border p-3 flex items-center justify-between gap-2 text-xs",
                                isCurrent
                                  ? "border-primary/40 bg-primary/5"
                                  : "bg-card",
                              )}
                            >
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <span className="font-medium text-foreground truncate">
                                    {other.warehouseName}
                                  </span>
                                  {isCurrent && (
                                    <Badge
                                      variant="secondary"
                                      className="h-4 px-1 text-[9px]"
                                    >
                                      Current
                                    </Badge>
                                  )}
                                </div>
                                <p className="font-mono text-[11px] text-muted-foreground">
                                  {other.warehouseCode} · {other.locationCode}
                                </p>
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                <div className="text-right font-mono">
                                  <p className="font-semibold text-emerald-600 dark:text-emerald-400">
                                    {otherAvail.toLocaleString("en-IN", {
                                      maximumFractionDigits: 2,
                                    })}{" "}
                                    {other.unitSymbol}
                                  </p>
                                  <p className="text-[10px] text-muted-foreground">
                                    On hand:{" "}
                                    {Number(other.quantityOnHand).toFixed(1)}
                                  </p>
                                </div>
                                {!isCurrent &&
                                  canTransfer &&
                                  otherAvail > 0 && (
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      className="h-7 px-2 text-[11px]"
                                      onClick={() => {
                                        setSelectedBalanceId(null);
                                        setTransferForm({
                                          sourceWarehouseId: other.warehouseId,
                                          destinationWarehouseId:
                                            selectedBalance.warehouseId,
                                          challanNumber: "",
                                          vehicleNumber: "",
                                          transporterName: "",
                                          notes: "",
                                          lines: [
                                            {
                                              itemId: other.itemId,
                                              dispatchedQuantity: "1",
                                              notes: "",
                                            },
                                          ],
                                        });
                                        setIsTransferDialogOpen(true);
                                      }}
                                    >
                                      Pull
                                    </Button>
                                  )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  <SheetFooter className="border-t bg-muted/20 px-6 py-3 shrink-0 flex-row items-center justify-between sm:justify-between">
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-8 text-xs"
                      onClick={() => {
                        const whId = selectedBalance.warehouseId;
                        const code = selectedBalance.itemCode;
                        setSelectedBalanceId(null);
                        updateParams({
                          tab: "ledger",
                          warehouseId: whId,
                          search: code,
                        });
                      }}
                    >
                      <History className="size-3.5 mr-1.5" />
                      Audit Ledger History
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-8 text-xs"
                      onClick={() => setSelectedBalanceId(null)}
                    >
                      Close
                    </Button>
                  </SheetFooter>
                </>
              );
            })()}
        </SheetContent>
      </Sheet>

      {/* ── Dialogs & Sheets ── */}

      <SetThresholdDialog
        threshold={thresholdTarget}
        open={isThresholdDialogOpen}
        onOpenChange={setIsThresholdDialogOpen}
      />

      <DispatchMirSheet
        mir={dispatchMirTarget}
        open={isDispatchSheetOpen}
        onOpenChange={setIsDispatchSheetOpen}
      />

      <Dialog
        open={Boolean(cancelMirTarget)}
        onOpenChange={(open) => !open && setCancelMirTarget(null)}
      >
        <DialogContent className="sm:max-w-md p-0 overflow-hidden gap-0">
          <DialogHeader className="border-b bg-rose-500/5 px-6 py-4">
            <DialogTitle className="text-base">
              Cancel MIR — {cancelMirTarget?.mirNumber}
            </DialogTitle>
            <DialogDescription className="text-xs">
              Releases un-dispatched store reservations. MIRs tied to active POs require Purchase Manager resolution.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 px-6 py-4">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Cancellation Reason</Label>
              <Input
                value={cancelMirReason}
                onChange={(e) => setCancelMirReason(e.target.value)}
                placeholder="Optional reason (min 5 chars if provided)"
                className="h-9 text-xs"
              />
            </div>
            {(isAdmin ||
              p.includes("procurement.purchase_order.amend") ||
              p.includes("procurement.purchase_order.approve")) && (
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">
                  PO Resolution (if linked to active PO)
                </Label>
                <Select
                  value={cancelResolutionAction || "none"}
                  onValueChange={(v) =>
                    setCancelResolutionAction(
                      v === "none"
                        ? ""
                        : (v as
                            | "reallocate_to_store"
                            | "amend_or_short_close_po"),
                    )
                  }
                >
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue placeholder="None (no linked PO)" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">None (no linked PO)</SelectItem>
                    <SelectItem value="reallocate_to_store">
                      Reallocate PO to Store Replenishment
                    </SelectItem>
                    <SelectItem value="amend_or_short_close_po">
                      Short-Close / Cancel Linked PO
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>
          <DialogFooter className="bg-muted/20 px-6 py-3">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setCancelMirTarget(null)}
            >
              Back
            </Button>
            <Button
              variant="destructive"
              size="sm"
              disabled={cancelMirMutation.isPending}
              onClick={() => cancelMirMutation.mutate()}
            >
              {cancelMirMutation.isPending && (
                <Loader2 className="size-3.5 animate-spin mr-1.5" />
              )}
              Confirm Cancel MIR
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <CreateConsumableMirSheet
        open={isConsumableMirOpen}
        onOpenChange={setIsConsumableMirOpen}
        warehouses={warehouses}
      />

      {/* Release Reservation Confirmation Dialog */}
      <Dialog
        open={Boolean(releaseReservationId)}
        onOpenChange={(open) => !open && setReleaseReservationId(null)}
      >
        <DialogContent className="sm:max-w-md p-0 overflow-hidden gap-0">
          <DialogHeader className="border-b bg-rose-500/5 px-6 py-4">
            <DialogTitle className="text-base">
              Release Stock Reservation?
            </DialogTitle>
            <DialogDescription className="text-xs">
              This will return the reserved quantity back to free available
              warehouse stock.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="bg-muted/20 px-6 py-3">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setReleaseReservationId(null)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              size="sm"
              disabled={releaseReservationMutation.isPending}
              onClick={() => {
                if (releaseReservationId) {
                  releaseReservationMutation.mutate(releaseReservationId);
                }
              }}
            >
              {releaseReservationMutation.isPending && (
                <Loader2 className="size-3.5 animate-spin mr-1.5" />
              )}
              Release Reservation
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Replenishment Request Dialog */}
      <Dialog
        open={isReplenishDialogOpen}
        onOpenChange={setIsReplenishDialogOpen}
      >
        <DialogContent className="sm:max-w-md p-0 overflow-hidden gap-0">
          <DialogHeader className="border-b bg-muted/20 px-6 py-4">
            <DialogTitle className="text-base">
              Request Replenishment
            </DialogTitle>
            <DialogDescription className="text-xs">
              <span className="font-mono font-medium text-foreground">
                {replenishTarget?.itemCode}
              </span>{" "}
              · {replenishTarget?.itemName}
            </DialogDescription>
          </DialogHeader>
          <div className="px-6 py-5 space-y-4">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">
                Requested Quantity ({replenishTarget?.unitSymbol}) *
              </Label>
              <Input
                type="number"
                min="0.0001"
                step="0.0001"
                className="h-9 text-sm font-mono"
                value={replenishQty}
                onChange={(e) => setReplenishQty(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Notes (optional)</Label>
              <Textarea
                rows={2}
                className="text-sm"
                placeholder="Urgency, preferred vendor, or project reference…"
                value={replenishNotes}
                onChange={(e) => setReplenishNotes(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter className="border-t bg-muted/20 px-6 py-3">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setIsReplenishDialogOpen(false)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              disabled={
                !replenishQty ||
                Number(replenishQty) <= 0 ||
                replenishmentMutation.isPending
              }
              onClick={() =>
                replenishmentMutation.mutate({
                  warehouseId: replenishTarget!.warehouseId,
                  itemId: replenishTarget!.itemId,
                  brandOfferingId: replenishTarget!.brandOfferingId,
                  requestedQty: replenishQty,
                  notes: replenishNotes || undefined,
                })
              }
            >
              {replenishmentMutation.isPending && (
                <Loader2 className="size-3.5 animate-spin mr-1.5" />
              )}
              Submit to Purchase
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Add Warehouse Dialog */}
      <Dialog
        open={isWarehouseDialogOpen}
        onOpenChange={setIsWarehouseDialogOpen}
      >
        <DialogContent className="sm:max-w-lg max-h-[90vh] flex flex-col p-0 overflow-hidden gap-0">
          <DialogHeader className="border-b bg-muted/20 px-6 py-4 shrink-0">
            <DialogTitle className="text-base">Add New Warehouse</DialogTitle>
            <DialogDescription className="text-xs">
              Create a central warehouse, regional depot, or project site store.
            </DialogDescription>
          </DialogHeader>
          <div className="flex-1 overflow-y-auto px-6 py-5 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="min-w-0 space-y-1.5">
                <Label className="text-xs font-semibold">Code *</Label>
                <Input
                  className="h-9 text-sm font-mono"
                  value={warehouseForm.code}
                  onChange={(e) =>
                    setWarehouseForm((p) => ({ ...p, code: e.target.value }))
                  }
                  placeholder="WH-VADODARA"
                />
              </div>
              <div className="min-w-0 space-y-1.5">
                <Label className="text-xs font-semibold">Name *</Label>
                <Input
                  className="h-9 text-sm"
                  value={warehouseForm.name}
                  onChange={(e) =>
                    setWarehouseForm((p) => ({ ...p, name: e.target.value }))
                  }
                  placeholder="Main Warehouse"
                />
              </div>
            </div>
            <div className="min-w-0 space-y-1.5">
              <Label className="text-xs font-semibold">Warehouse Type *</Label>
              <Select
                value={warehouseForm.warehouseType}
                onValueChange={(v) =>
                  setWarehouseForm((p) => ({
                    ...p,
                    warehouseType: v as typeof warehouseForm.warehouseType,
                  }))
                }
              >
                <SelectTrigger className={SELECT_TRIGGER_CLASS}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="central_warehouse" className="text-xs">
                    Central Warehouse
                  </SelectItem>
                  <SelectItem value="regional_depot" className="text-xs">
                    Regional Depot
                  </SelectItem>
                  <SelectItem value="project_site_store" className="text-xs">
                    Project Site Store
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Address Line 1 *</Label>
              <Input
                className="h-9 text-sm"
                placeholder="Plot / GIDC / Industrial Estate"
                value={warehouseForm.addressLine1}
                onChange={(e) =>
                  setWarehouseForm((p) => ({
                    ...p,
                    addressLine1: e.target.value,
                  }))
                }
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
              <div className="min-w-0 space-y-1.5">
                <Label className="text-xs font-semibold">City *</Label>
                <Input
                  className="h-9 text-sm"
                  value={warehouseForm.city}
                  onChange={(e) =>
                    setWarehouseForm((p) => ({ ...p, city: e.target.value }))
                  }
                />
              </div>
              <div className="min-w-0 space-y-1.5">
                <Label className="text-xs font-semibold">State *</Label>
                <Input
                  className="h-9 text-sm"
                  value={warehouseForm.state}
                  onChange={(e) =>
                    setWarehouseForm((p) => ({ ...p, state: e.target.value }))
                  }
                />
              </div>
              <div className="min-w-0 space-y-1.5">
                <Label className="text-xs font-semibold">Postal Code</Label>
                <Input
                  className="h-9 text-sm font-mono"
                  placeholder="390001"
                  value={warehouseForm.postalCode}
                  onChange={(e) =>
                    setWarehouseForm((p) => ({
                      ...p,
                      postalCode: e.target.value,
                    }))
                  }
                />
              </div>
            </div>
          </div>
          <DialogFooter className="border-t bg-muted/20 px-6 py-3 shrink-0">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setIsWarehouseDialogOpen(false)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              disabled={
                createWarehouseMutation.isPending || !isWarehouseFormValid
              }
              onClick={() => createWarehouseMutation.mutate(warehouseForm)}
            >
              {createWarehouseMutation.isPending && (
                <Loader2 className="size-3.5 animate-spin mr-1.5" />
              )}
              Create Warehouse
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Post GRN Dialog */}
      <Dialog open={isPostGrnDialogOpen} onOpenChange={setIsPostGrnDialogOpen}>
        <DialogContent className="sm:max-w-md p-0 overflow-hidden gap-0">
          <DialogHeader className="border-b bg-muted/20 px-6 py-4">
            <DialogTitle className="text-base">Post GRN to Stock</DialogTitle>
            <DialogDescription className="text-xs">
              Post an inspected and accepted goods receipt line into warehouse
              stock.
            </DialogDescription>
          </DialogHeader>
          <div className="px-6 py-5 space-y-4">
            <div className="min-w-0 space-y-1.5">
              <Label className="text-xs font-semibold">Warehouse *</Label>
              <SearchableSelect
                value={grnForm.warehouseId}
                onValueChange={(v) =>
                  setGrnForm((p) => ({ ...p, warehouseId: v }))
                }
                options={warehouseOptions}
                placeholder="Select destination warehouse…"
                searchPlaceholder="Search warehouses…"
              />
            </div>
            <div className="min-w-0 space-y-1.5">
              <Label className="text-xs font-semibold">
                Goods Receipt Line ID *
              </Label>
              <Input
                value={grnForm.goodsReceiptLineId}
                onChange={(e) =>
                  setGrnForm((p) => ({
                    ...p,
                    goodsReceiptLineId: e.target.value,
                  }))
                }
                placeholder="UUID of the GRN line"
                className="h-9 font-mono text-xs"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Notes</Label>
              <Textarea
                rows={2}
                className="text-sm"
                placeholder="QC remarks or bin reference…"
                value={grnForm.notes}
                onChange={(e) =>
                  setGrnForm((p) => ({ ...p, notes: e.target.value }))
                }
              />
            </div>
          </div>
          <DialogFooter className="border-t bg-muted/20 px-6 py-3">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setIsPostGrnDialogOpen(false)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              disabled={
                postGrnMutation.isPending ||
                !grnForm.warehouseId ||
                !grnForm.goodsReceiptLineId
              }
              onClick={() => postGrnMutation.mutate(grnForm)}
            >
              {postGrnMutation.isPending && (
                <Loader2 className="size-3.5 animate-spin mr-1.5" />
              )}
              Post to Inventory
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Receive Transfer Dialog */}
      <Dialog open={isReceiveDialogOpen} onOpenChange={setIsReceiveDialogOpen}>
        <DialogContent className="sm:max-w-lg max-h-[90vh] flex flex-col p-0 overflow-hidden gap-0">
          <DialogHeader className="border-b bg-muted/20 px-6 py-4 shrink-0">
            <DialogTitle className="text-base">
              Receive Transfer —{" "}
              <span className="font-mono">
                {selectedTransfer?.transferNumber}
              </span>
            </DialogTitle>
            <DialogDescription className="text-xs">
              Confirm quantities received at{" "}
              {selectedTransfer?.destinationWarehouseName}.
            </DialogDescription>
          </DialogHeader>
          <div className="flex-1 overflow-y-auto px-6 py-5 space-y-3.5">
            {receiveForm.lines.map((line, idx) => (
              <div
                key={line.transferLineId}
                className="flex items-center gap-3 rounded-lg border bg-muted/20 p-3"
              >
                <span className="text-xs font-mono text-muted-foreground w-6 shrink-0">
                  #{idx + 1}
                </span>
                <div className="flex-1 min-w-0 space-y-1">
                  <Label className="text-xs font-semibold">
                    Received Quantity
                  </Label>
                  <Input
                    type="number"
                    min="0"
                    step="0.0001"
                    className="h-9 text-sm font-mono"
                    value={line.receivedQuantity}
                    onChange={(e) =>
                      setReceiveForm((prev) => ({
                        ...prev,
                        lines: prev.lines.map((l, i) =>
                          i === idx
                            ? { ...l, receivedQuantity: e.target.value }
                            : l,
                        ),
                      }))
                    }
                  />
                </div>
              </div>
            ))}
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Receipt Notes</Label>
              <Textarea
                rows={2}
                className="text-sm"
                placeholder="Condition upon arrival or short-receipt remarks…"
                value={receiveForm.notes}
                onChange={(e) =>
                  setReceiveForm((p) => ({ ...p, notes: e.target.value }))
                }
              />
            </div>
          </div>
          <DialogFooter className="border-t bg-muted/20 px-6 py-3 shrink-0">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setIsReceiveDialogOpen(false)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              disabled={
                receiveTransferMutation.isPending || !isReceiveFormValid
              }
              onClick={() =>
                receiveTransferMutation.mutate({
                  transferId: selectedTransfer!.id,
                  payload: receiveForm,
                })
              }
            >
              {receiveTransferMutation.isPending && (
                <Loader2 className="size-3.5 animate-spin mr-1.5" />
              )}
              Confirm Receipt
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* New Transfer Challan Dialog (Fixed Overflow + Multi-Line + Item Picker) */}
      <Dialog
        open={isTransferDialogOpen}
        onOpenChange={setIsTransferDialogOpen}
      >
        <DialogContent className="sm:max-w-2xl max-h-[90vh] flex flex-col p-0 overflow-hidden gap-0">
          <DialogHeader className="border-b bg-muted/20 px-6 py-4 shrink-0">
            <DialogTitle className="text-base">
              New Stock Transfer Challan
            </DialogTitle>
            <DialogDescription className="text-xs">
              Transfer material between warehouses, depots, or project site
              stores.
            </DialogDescription>
          </DialogHeader>

          <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
            {/* Route Section */}
            <div className="space-y-3">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Transfer Route
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div className="min-w-0 space-y-1.5">
                  <Label className="text-xs font-semibold">
                    Source Warehouse *
                  </Label>
                  <SearchableSelect
                    value={transferForm.sourceWarehouseId}
                    onValueChange={(v) =>
                      setTransferForm((p) => ({ ...p, sourceWarehouseId: v }))
                    }
                    options={warehouseOptions}
                    placeholder="Select source warehouse…"
                    searchPlaceholder="Search warehouses…"
                  />
                </div>
                <div className="min-w-0 space-y-1.5">
                  <Label className="text-xs font-semibold">
                    Destination Warehouse *
                  </Label>
                  <SearchableSelect
                    value={transferForm.destinationWarehouseId}
                    onValueChange={(v) =>
                      setTransferForm((p) => ({
                        ...p,
                        destinationWarehouseId: v,
                      }))
                    }
                    options={warehouseOptions}
                    placeholder="Select destination…"
                    searchPlaceholder="Search warehouses…"
                  />
                </div>
              </div>

              {sameTransferWarehouse && (
                <Alert variant="destructive" className="py-2">
                  <AlertDescription className="text-xs">
                    Source and destination warehouses must be different.
                  </AlertDescription>
                </Alert>
              )}
            </div>

            <Separator />

            {/* Multi-line Item Builder */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Items to Transfer ({transferForm.lines.length})
                </p>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs"
                  onClick={() =>
                    setTransferForm((p) => ({
                      ...p,
                      lines: [
                        ...p.lines,
                        { itemId: "", dispatchedQuantity: "1", notes: "" },
                      ],
                    }))
                  }
                >
                  <Plus className="size-3 mr-1" />
                  Add Line
                </Button>
              </div>

              <div className="space-y-2.5">
                {transferForm.lines.map((line, idx) => {
                  const catalogMatch = catalogItems.find(
                    (c) => c.itemId === line.itemId,
                  );
                  const sourceAvail =
                    catalogMatch && transferForm.sourceWarehouseId
                      ? (catalogMatch.availableByWarehouse[
                          transferForm.sourceWarehouseId
                        ] ?? 0)
                      : null;
                  const exceedsAvail =
                    sourceAvail !== null &&
                    Number(line.dispatchedQuantity) > sourceAvail;

                  return (
                    <div
                      key={idx}
                      className="rounded-lg border bg-muted/20 p-3 space-y-2.5"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-mono font-semibold text-muted-foreground">
                          Line #{idx + 1}
                        </span>
                        {transferForm.lines.length > 1 && (
                          <Button
                            type="button"
                            size="icon-sm"
                            variant="ghost"
                            className="size-6 text-muted-foreground hover:text-destructive"
                            onClick={() =>
                              setTransferForm((p) => ({
                                ...p,
                                lines: p.lines.filter((_, i) => i !== idx),
                              }))
                            }
                          >
                            <Trash2 className="size-3.5" />
                          </Button>
                        )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                        <div className="sm:col-span-8 min-w-0 space-y-1">
                          <Label className="text-xs font-semibold">
                            Inventory Item *
                          </Label>
                          <InventoryItemPicker
                            value={line.itemId}
                            warehouseId={
                              transferForm.sourceWarehouseId || undefined
                            }
                            items={catalogItems}
                            onChange={(nextItemId) =>
                              setTransferForm((p) => ({
                                ...p,
                                lines: p.lines.map((l, i) =>
                                  i === idx ? { ...l, itemId: nextItemId } : l,
                                ),
                              }))
                            }
                          />
                        </div>
                        <div className="sm:col-span-4 min-w-0 space-y-1">
                          <Label className="text-xs font-semibold">
                            Dispatch Qty *
                          </Label>
                          <Input
                            type="number"
                            min="0.0001"
                            step="0.0001"
                            className="h-9 text-sm font-mono"
                            value={line.dispatchedQuantity}
                            onChange={(e) =>
                              setTransferForm((p) => ({
                                ...p,
                                lines: p.lines.map((l, i) =>
                                  i === idx
                                    ? {
                                        ...l,
                                        dispatchedQuantity: e.target.value,
                                      }
                                    : l,
                                ),
                              }))
                            }
                          />
                        </div>
                      </div>

                      {exceedsAvail && (
                        <p className="text-[11px] text-amber-600 dark:text-amber-400 flex items-center gap-1">
                          <AlertTriangle className="size-3 shrink-0" />
                          Exceeds visible available stock at source (
                          {sourceAvail?.toFixed(2)}{" "}
                          {catalogMatch?.unitSymbol ?? ""})
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            <Separator />

            {/* Logistics */}
            <div className="space-y-3">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Logistics & Remarks
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                <div className="min-w-0 space-y-1.5">
                  <Label className="text-xs font-semibold">
                    Challan Number
                  </Label>
                  <Input
                    className="h-9 text-sm font-mono"
                    placeholder="Optional"
                    value={transferForm.challanNumber}
                    onChange={(e) =>
                      setTransferForm((p) => ({
                        ...p,
                        challanNumber: e.target.value,
                      }))
                    }
                  />
                </div>
                <div className="min-w-0 space-y-1.5">
                  <Label className="text-xs font-semibold">
                    Vehicle Number
                  </Label>
                  <Input
                    className="h-9 text-sm font-mono"
                    placeholder="GJ-06-XX-0000"
                    value={transferForm.vehicleNumber}
                    onChange={(e) =>
                      setTransferForm((p) => ({
                        ...p,
                        vehicleNumber: e.target.value,
                      }))
                    }
                  />
                </div>
                <div className="min-w-0 space-y-1.5">
                  <Label className="text-xs font-semibold">Transporter</Label>
                  <Input
                    className="h-9 text-sm"
                    placeholder="Optional"
                    value={transferForm.transporterName}
                    onChange={(e) =>
                      setTransferForm((p) => ({
                        ...p,
                        transporterName: e.target.value,
                      }))
                    }
                  />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Notes</Label>
                <Textarea
                  rows={2}
                  className="text-sm resize-none"
                  placeholder="Transfer purpose or special handling instructions…"
                  value={transferForm.notes}
                  onChange={(e) =>
                    setTransferForm((p) => ({ ...p, notes: e.target.value }))
                  }
                />
              </div>
            </div>
          </div>

          <DialogFooter className="border-t bg-muted/20 px-6 py-3 shrink-0 flex-row items-center justify-between sm:justify-between">
            <span className="text-xs font-mono text-muted-foreground">
              {transferForm.lines.length} line
              {transferForm.lines.length === 1 ? "" : "s"} · Qty:{" "}
              {transferForm.lines
                .reduce((s, l) => s + (Number(l.dispatchedQuantity) || 0), 0)
                .toLocaleString("en-IN", { maximumFractionDigits: 2 })}
            </span>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setIsTransferDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button
                size="sm"
                disabled={
                  createTransferMutation.isPending ||
                  !transferForm.sourceWarehouseId ||
                  !transferForm.destinationWarehouseId ||
                  sameTransferWarehouse ||
                  !transferValidLines
                }
                onClick={() =>
                  createTransferMutation.mutate({
                    sourceWarehouseId: transferForm.sourceWarehouseId,
                    destinationWarehouseId: transferForm.destinationWarehouseId,
                    challanNumber: transferForm.challanNumber || undefined,
                    vehicleNumber: transferForm.vehicleNumber || undefined,
                    transporterName: transferForm.transporterName || undefined,
                    notes: transferForm.notes || undefined,
                    lines: transferForm.lines,
                  })
                }
              >
                {createTransferMutation.isPending && (
                  <Loader2 className="size-3.5 animate-spin mr-1.5" />
                )}
                Create Transfer
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Stock Movement / Document Wide Slide-Over Sheet */}
      <Sheet
        open={isDocumentDialogOpen}
        onOpenChange={setIsDocumentDialogOpen}
      >
        <SheetContent
          side="right"
          className="w-full sm:max-w-3xl lg:max-w-4xl flex flex-col p-0 overflow-hidden gap-0"
        >
          <SheetHeader className="border-b bg-muted/20 px-6 py-4 shrink-0">
            <SheetTitle className="text-base">
              Post Stock Movement Document
            </SheetTitle>
            <SheetDescription className="text-xs">
              Record an opening balance, unused site return, or audited inventory
              adjustment. Standard project dispatches must use{" "}
              <strong>MIR → DC → Photo POD</strong>.
            </SheetDescription>
          </SheetHeader>

          <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
            {/* Document Type Cards */}
            <div className="space-y-2">
              <Label className="text-xs font-semibold">Document Type *</Label>
              <div
                className={cn(
                  "grid gap-2",
                  allowedDocTypes.length >= 4
                    ? "grid-cols-2 sm:grid-cols-4"
                    : "grid-cols-1 sm:grid-cols-3",
                )}
              >
                {allowedDocTypes.map((docType) => {
                  const meta = DOC_TYPE_META[docType];
                  const isSelected = documentForm.documentType === docType;
                  return (
                    <button
                      key={docType}
                      type="button"
                      onClick={() =>
                        setDocumentForm((p) => {
                          const currentWh =
                            p.documentType === "site_issue"
                              ? p.sourceWarehouseId
                              : p.destinationWarehouseId;
                          return {
                            ...p,
                            documentType: docType,
                            sourceWarehouseId:
                              docType === "site_issue" ? currentWh : "",
                            destinationWarehouseId:
                              docType === "site_issue" ? "" : currentWh,
                          };
                        })
                      }
                      className={cn(
                        "rounded-lg border p-2.5 text-left transition-all",
                        isSelected
                          ? "border-primary bg-primary/5 ring-1 ring-primary/30"
                          : "border-border bg-card hover:bg-muted/40",
                      )}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-xs font-semibold text-foreground truncate">
                          {meta.label}
                        </span>
                        <Badge
                          variant="outline"
                          className={cn(
                            "h-4 px-1 text-[9px] font-mono shrink-0",
                            meta.direction === "in"
                              ? "bg-emerald-500/10 text-emerald-600 border-emerald-500/20 dark:text-emerald-400"
                              : "bg-amber-500/10 text-amber-600 border-amber-500/20 dark:text-amber-400",
                          )}
                        >
                          {meta.direction.toUpperCase()}
                        </Badge>
                      </div>
                      <p className="mt-1 text-[10px] text-muted-foreground truncate">
                        {meta.shortDesc}
                      </p>
                    </button>
                  );
                })}
              </div>
              <div className="flex items-start gap-2 rounded-lg border border-primary/20 bg-primary/5 px-3 py-2 text-[11px] text-muted-foreground">
                <Info className="size-3.5 text-primary shrink-0 mt-0.5" />
                <span>{activeDocMeta.hint}</span>
              </div>
            </div>

            {/* Header Section: 2-3 Column Responsive Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3.5">
              <div className="sm:col-span-5 min-w-0 space-y-1.5">
                {activeDocMeta.needsSource ? (
                  <>
                    <Label className="text-xs font-semibold">
                      Source Warehouse (MAIN){" "}
                      <span className="text-destructive">*</span>
                    </Label>
                    <SearchableSelect
                      value={documentForm.sourceWarehouseId}
                      onValueChange={(v) =>
                        setDocumentForm((p) => ({
                          ...p,
                          sourceWarehouseId: v,
                          destinationWarehouseId: "",
                        }))
                      }
                      options={warehouseOptions}
                      placeholder="Select source warehouse…"
                      searchPlaceholder="Search warehouses…"
                      allowClear
                    />
                  </>
                ) : (
                  <>
                    <Label className="text-xs font-semibold">
                      Destination Warehouse (MAIN){" "}
                      <span className="text-destructive">*</span>
                    </Label>
                    <SearchableSelect
                      value={documentForm.destinationWarehouseId}
                      onValueChange={(v) =>
                        setDocumentForm((p) => ({
                          ...p,
                          sourceWarehouseId: "",
                          destinationWarehouseId: v,
                        }))
                      }
                      options={warehouseOptions}
                      placeholder="Select warehouse…"
                      searchPlaceholder="Search warehouses…"
                      allowClear
                    />
                  </>
                )}
              </div>

              <div className="sm:col-span-3 min-w-0 space-y-1.5">
                <Label className="text-xs font-semibold">
                  Document Date *
                </Label>
                <Input
                  type="date"
                  className="h-9 text-xs"
                  value={documentForm.documentDate}
                  onChange={(e) =>
                    setDocumentForm((p) => ({
                      ...p,
                      documentDate: e.target.value,
                    }))
                  }
                />
              </div>

              <div className="sm:col-span-4 min-w-0 space-y-1.5">
                <Label className="text-xs font-semibold">
                  Reference # (optional)
                </Label>
                <Input
                  className="h-9 text-xs font-mono"
                  placeholder="e.g. OPN-2026-01"
                  value={documentForm.referenceNumber}
                  onChange={(e) =>
                    setDocumentForm((p) => ({
                      ...p,
                      referenceNumber: e.target.value,
                    }))
                  }
                />
              </div>
            </div>

            {/* Admin-Only Site Issue Project & Destination Section */}
            {documentForm.documentType === "site_issue" && canSiteIssue && (
              <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-amber-700 dark:text-amber-300">
                    <ShieldAlert className="size-4 shrink-0" />
                    System Administrator Emergency / Migration Override (MAIN → SITE)
                  </div>
                  {documentForm.projectId && (
                    <Badge variant="outline" className="font-mono text-[11px]">
                      Destination: SITE —{" "}
                      {activeProjects.find((p) => p.id === documentForm.projectId)?.title ??
                        "Project Site"}
                    </Badge>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3.5">
                  <div className="sm:col-span-6 min-w-0 space-y-1.5">
                    <Label className="text-xs font-semibold">
                      Project (Destination SITE) <span className="text-destructive">*</span>
                    </Label>
                    <SearchableSelect
                      value={documentForm.projectId}
                      onValueChange={(v) =>
                        setDocumentForm((p) => ({ ...p, projectId: v }))
                      }
                      options={projectOptions}
                      placeholder="Select target project…"
                      searchPlaceholder="Search project code or title…"
                      allowClear
                    />
                  </div>
                  <div className="sm:col-span-6 min-w-0 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <Label className="text-xs font-semibold">
                        Emergency / Migration Reason *
                      </Label>
                      <span className="text-[10px] font-mono text-muted-foreground">
                        {documentForm.reason.trim().length}/10 min chars
                      </span>
                    </div>
                    <Textarea
                      rows={2}
                      className="text-xs resize-none bg-background"
                      placeholder="Why is a direct MAIN -> SITE override needed instead of MIR -> DC -> POD? (min 10 chars)"
                      value={documentForm.reason}
                      onChange={(e) =>
                        setDocumentForm((p) => ({ ...p, reason: e.target.value }))
                      }
                    />
                  </div>
                </div>
              </div>
            )}

            <Separator />

            {/* Multi-line Inline Items Section */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Movement Lines ({documentForm.lines.length})
                  </p>
                  {documentHasDuplicateLines && (
                    <p className="text-[11px] text-destructive mt-0.5">
                      Each (Item, Brand/Offering) combination can appear only once per document.
                    </p>
                  )}
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs"
                  onClick={() =>
                    setDocumentForm((p) => ({
                      ...p,
                      lines: [
                        ...p.lines,
                        { itemId: "", brandOfferingId: "", quantity: "1", unitRate: "", notes: "" },
                      ],
                    }))
                  }
                >
                  <Plus className="size-3 mr-1" />
                  Add Line
                </Button>
              </div>

              <div className="space-y-2.5">
                {documentForm.lines.map((line, idx) => {
                  const catalogMatch = catalogItems.find(
                    (c) => c.itemId === line.itemId,
                  );
                  const matchingMainRow = documentTargetWarehouseId && line.itemId
                    ? allBalances.find(
                        (b) =>
                          b.warehouseId === documentTargetWarehouseId &&
                          b.locationType === "main" &&
                          b.itemId === line.itemId &&
                          (b.brandOfferingId ?? "") === (line.brandOfferingId || ""),
                      )
                    : undefined;
                  const whAvail = matchingMainRow
                    ? Number(matchingMainRow.quantityAvailable) || 0
                    : catalogMatch && documentTargetWarehouseId && !line.brandOfferingId
                      ? (catalogMatch.availableByWarehouse[documentTargetWarehouseId] ?? 0)
                      : documentTargetWarehouseId && line.itemId
                        ? 0
                        : null;
                  const exceedsIssueAvail =
                    documentForm.documentType === "site_issue" &&
                    whAvail !== null &&
                    Number(line.quantity) > whAvail;
                  const lineAmount =
                    line.unitRate && Number(line.quantity) > 0
                      ? Number(line.quantity) * Number(line.unitRate)
                      : null;

                  return (
                    <div
                      key={idx}
                      className="rounded-lg border bg-muted/20 p-3 space-y-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="text-[11px] font-mono font-semibold text-muted-foreground">
                            Line #{idx + 1}
                          </span>
                          {whAvail !== null && (
                            <Badge variant="outline" className="font-mono text-[10px] h-5">
                              MainFree:{" "}
                              {whAvail.toLocaleString("en-IN", {
                                maximumFractionDigits: 2,
                              })}{" "}
                              {catalogMatch?.unitSymbol ?? ""}
                            </Badge>
                          )}
                        </div>
                        <div className="flex items-center gap-2">
                          {lineAmount !== null && (
                            <span className="text-[11px] font-mono font-medium text-foreground">
                              ₹
                              {lineAmount.toLocaleString("en-IN", {
                                minimumFractionDigits: 2,
                                maximumFractionDigits: 2,
                              })}
                            </span>
                          )}
                          {documentForm.lines.length > 1 && (
                            <Button
                              type="button"
                              size="icon-sm"
                              variant="ghost"
                              className="size-6 text-muted-foreground hover:text-destructive"
                              onClick={() =>
                                setDocumentForm((p) => ({
                                  ...p,
                                  lines: p.lines.filter((_, i) => i !== idx),
                                }))
                              }
                            >
                              <Trash2 className="size-3.5" />
                            </Button>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                        <div className="sm:col-span-4 min-w-0 space-y-1">
                          <Label className="text-xs font-semibold">
                            Inventory Item *
                          </Label>
                          <InventoryItemPicker
                            value={line.itemId}
                            warehouseId={documentTargetWarehouseId || undefined}
                            items={catalogItems}
                            enableMasterSearch={hasMoreMasterItems}
                            onChange={(nextItemId) =>
                              setDocumentForm((p) => ({
                                ...p,
                                lines: p.lines.map((l, i) =>
                                  i === idx
                                    ? { ...l, itemId: nextItemId, brandOfferingId: "" }
                                    : l,
                                ),
                              }))
                            }
                          />
                        </div>

                        <div className="sm:col-span-4 min-w-0 space-y-1">
                          <Label className="text-xs font-semibold">
                            Brand / Offering
                          </Label>
                          <StockLineBrandOfferingPicker
                            itemId={line.itemId}
                            value={line.brandOfferingId}
                            onChange={(nextOfferingId) =>
                              setDocumentForm((p) => ({
                                ...p,
                                lines: p.lines.map((l, i) =>
                                  i === idx ? { ...l, brandOfferingId: nextOfferingId } : l,
                                ),
                              }))
                            }
                          />
                        </div>

                        <div className="sm:col-span-2 min-w-0 space-y-1">
                          <Label className="text-xs font-semibold">
                            Quantity *
                          </Label>
                          <div className="relative">
                            <Input
                              type="number"
                              min="0.0001"
                              step="0.0001"
                              className={cn(
                                "h-9 text-sm font-mono",
                                catalogMatch?.unitSymbol && "pr-11",
                              )}
                              value={line.quantity}
                              onChange={(e) =>
                                setDocumentForm((p) => ({
                                  ...p,
                                  lines: p.lines.map((l, i) =>
                                    i === idx
                                      ? { ...l, quantity: e.target.value }
                                      : l,
                                  ),
                                }))
                              }
                            />
                            {catalogMatch?.unitSymbol && (
                              <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] font-mono text-muted-foreground">
                                {catalogMatch.unitSymbol}
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="sm:col-span-2 min-w-0 space-y-1">
                          <Label className="text-xs font-semibold">
                            Unit Rate (₹)
                          </Label>
                          <Input
                            type="number"
                            min="0"
                            step="0.01"
                            placeholder="Optional"
                            className="h-9 text-sm font-mono"
                            value={line.unitRate}
                            onChange={(e) =>
                              setDocumentForm((p) => ({
                                ...p,
                                lines: p.lines.map((l, i) =>
                                  i === idx
                                    ? { ...l, unitRate: e.target.value }
                                    : l,
                                ),
                              }))
                            }
                          />
                        </div>
                      </div>

                      {exceedsIssueAvail && (
                        <p className="text-[11px] text-amber-600 dark:text-amber-400 flex items-center gap-1">
                          <AlertTriangle className="size-3 shrink-0" />
                          Exceeds available MAIN stock at source ({whAvail?.toFixed(2)}{" "}
                          {catalogMatch?.unitSymbol ?? ""})
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {documentForm.documentType !== "site_issue" && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label className="text-xs font-semibold">
                    Notes / Count Reason *
                  </Label>
                  {documentForm.notes.trim().length > 0 &&
                    documentForm.notes.trim().length < 3 && (
                      <span className="text-[10px] text-amber-600 dark:text-amber-400">
                        Enter at least 3 characters
                      </span>
                    )}
                </div>
                <Textarea
                  rows={2}
                  className="text-sm resize-none"
                  placeholder="Explain the opening stock count ref, physical surplus, or site return details…"
                  value={documentForm.notes}
                  onChange={(e) =>
                    setDocumentForm((p) => ({ ...p, notes: e.target.value }))
                  }
                />
              </div>
            )}
          </div>

          <SheetFooter className="border-t bg-muted/20 px-6 py-3 shrink-0 flex-row items-center justify-between sm:justify-between">
            <div className="flex flex-wrap items-center gap-3 text-xs font-mono text-muted-foreground">
              <span>
                {documentForm.lines.length} line
                {documentForm.lines.length === 1 ? "" : "s"} · Qty:{" "}
                {documentForm.lines
                  .reduce((s, l) => s + (Number(l.quantity) || 0), 0)
                  .toLocaleString("en-IN", { maximumFractionDigits: 2 })}
              </span>
              {documentTotalValue > 0 && (
                <span className="text-foreground font-semibold">
                  · ₹
                  {documentTotalValue.toLocaleString("en-IN", {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}
                </span>
              )}
              {!documentHasTargetWarehouse && (
                <span className="text-amber-600 dark:text-amber-400 font-sans">
                  Select warehouse
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setIsDocumentDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={
                  createDocumentMutation.isPending ||
                  !documentHasTargetWarehouse ||
                  !documentValidLines ||
                  documentHasDuplicateLines ||
                  !documentSiteIssueValid ||
                  !documentNotesValid
                }
                onClick={() =>
                  createDocumentMutation.mutate({
                    documentType: documentForm.documentType,
                    sourceWarehouseId:
                      documentForm.documentType === "site_issue"
                        ? documentForm.sourceWarehouseId || undefined
                        : undefined,
                    destinationWarehouseId:
                      documentForm.documentType !== "site_issue"
                        ? documentForm.destinationWarehouseId || undefined
                        : undefined,
                    projectId:
                      documentForm.documentType === "site_issue"
                        ? documentForm.projectId || undefined
                        : undefined,
                    documentDate: documentForm.documentDate,
                    referenceNumber: documentForm.referenceNumber || undefined,
                    reason:
                      documentForm.documentType === "site_issue"
                        ? documentForm.reason.trim()
                        : undefined,
                    notes:
                      documentForm.documentType === "site_issue"
                        ? documentForm.reason.trim()
                        : documentForm.notes.trim(),
                    lines: documentForm.lines.map((l) => ({
                      itemId: l.itemId,
                      brandOfferingId: l.brandOfferingId || null,
                      quantity: l.quantity.trim(),
                      unitRate: l.unitRate.trim() || undefined,
                      notes: l.notes || undefined,
                    })),
                  })
                }
              >
                {createDocumentMutation.isPending && (
                  <Loader2 className="size-3.5 animate-spin mr-1.5" />
                )}
                Post Document
              </Button>
            </div>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      <ResolveDiscrepancyDialog
        target={resolveDiscrepancyTarget}
        onOpenChange={(open) => {
          if (!open) setResolveDiscrepancyTarget(null);
        }}
      />

      {/* Delivery Challan Quick View Sheet */}
      <Sheet
        open={Boolean(viewDcTarget)}
        onOpenChange={(open) => {
          if (!open) setViewDcTarget(null);
        }}
      >
        <SheetContent
          side="right"
          className="flex w-full flex-col p-0 sm:max-w-2xl"
        >
          {viewDcTarget && (
            <>
              <SheetHeader className="shrink-0 border-b border-border bg-card px-6 py-4">
                <div className="flex flex-wrap items-center gap-2">
                  <SheetTitle className="font-mono text-base">
                    {viewDcTarget.dcNumber}
                  </SheetTitle>
                  <DcStatusBadge status={viewDcTarget.status} />
                </div>
                <SheetDescription className="text-xs">
                  {viewDcTarget.projectTitle} ·{" "}
                  {viewDcTarget.warehouseName ?? "Direct to Site"}
                </SheetDescription>
              </SheetHeader>
              <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5 text-xs">
                <div className="grid grid-cols-2 gap-3 rounded-lg border bg-muted/20 p-3">
                  <div>
                    <p className="text-[10px] uppercase text-muted-foreground">
                      Reference
                    </p>
                    <p className="font-mono font-medium">
                      {viewDcTarget.mirNumber ??
                        viewDcTarget.poNumber ??
                        "Direct PO"}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] uppercase text-muted-foreground">
                      Dispatched At
                    </p>
                    <p className="font-mono">
                      {new Date(viewDcTarget.dispatchedAt).toLocaleString(
                        "en-IN",
                        { timeZone: "Asia/Kolkata" },
                      )}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] uppercase text-muted-foreground">
                      Vehicle / Transporter
                    </p>
                    <p>
                      {viewDcTarget.vehicleNumber
                        ? viewDcTarget.vehicleNumber.toUpperCase()
                        : "—"}{" "}
                      {viewDcTarget.transporterName
                        ? `· ${viewDcTarget.transporterName}`
                        : ""}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] uppercase text-muted-foreground">
                      Receiver
                    </p>
                    <p>{viewDcTarget.receiverName ?? "Assigned Site Engineer"}</p>
                  </div>
                </div>

                <div className="space-y-2">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Dispatched Line Items ({viewDcTarget.lines.length})
                  </p>
                  <div className="divide-y rounded-lg border">
                    {viewDcTarget.lines.map((line) => (
                      <div
                        key={line.id}
                        className="flex items-center justify-between gap-3 px-3 py-2"
                      >
                        <div className="min-w-0">
                          <p className="truncate font-medium text-foreground">
                            {line.itemName}
                          </p>
                          <p className="font-mono text-[11px] text-muted-foreground">
                            {line.itemCode}
                          </p>
                        </div>
                        <div className="shrink-0 font-mono text-xs font-semibold">
                          {Number(line.dispatchedQty).toFixed(2)}{" "}
                          <span className="text-muted-foreground">
                            {line.unitSymbol}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
              <SheetFooter className="shrink-0 flex-row justify-end gap-2 border-t border-border bg-card px-6 py-3">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setViewDcTarget(null)}
                >
                  Close
                </Button>
                <Button asChild size="sm">
                  <a
                    href={deliveryChallanPdfUrl(viewDcTarget.id)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    <FileText className="size-3.5 mr-1.5" />
                    Open A5 PDF
                  </a>
                </Button>
              </SheetFooter>
            </>
          )}
        </SheetContent>
      </Sheet>
    </main>
  );
}

function CreateConsumableMirSheet({
  open,
  onOpenChange,
  warehouses,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  warehouses: Warehouse[];
}) {
  const queryClient = useQueryClient();
  const [projectId, setProjectId] = useState("");
  const [projectStructureId, setProjectStructureId] = useState<string | null>(null);
  const [projectFloorId, setProjectFloorId] = useState<string | null>(null);
  const [warehouseId, setWarehouseId] = useState("");
  const [reason, setReason] = useState("");
  const [nonConsumableExceptionReason, setNonConsumableExceptionReason] = useState("");
  const [selectedItemId, setSelectedItemId] = useState("");
  const [lines, setLines] = useState<
    Array<{
      itemId: string;
      code: string;
      name: string;
      itemType: "standard" | "consumable";
      unitId: string;
      unitSymbol: string;
      requestedQty: string;
    }>
  >([]);

  const projectsList = useQuery({
    ...projectsQuery({
      status: "started",
      page: 1,
      pageSize: 100,
      sort: "projectNumber",
      direction: "asc",
    }),
    enabled: open,
  });

  const catalogQuery = useQuery({
    ...consumableCatalogQuery(open),
  });

  const activeCatalogItems = catalogQuery.data ?? [];
  const activeWhId = warehouseId || warehouses.find((w) => w.warehouseType === "central_warehouse")?.id || warehouses[0]?.id || "";
  const hasNonConsumable = lines.some((l) => l.itemType !== "consumable");

  const reset = () => {
    setProjectId("");
    setProjectStructureId(null);
    setProjectFloorId(null);
    setWarehouseId("");
    setReason("");
    setNonConsumableExceptionReason("");
    setSelectedItemId("");
    setLines([]);
  };

  const mutation = useMutation({
    mutationFn: () =>
      createMir({
        requestCategory: "site_consumable",
        projectId,
        warehouseId: activeWhId,
        projectStructureId,
        projectFloorId,
        reason: reason.trim(),
        nonConsumableExceptionReason: hasNonConsumable
          ? nonConsumableExceptionReason.trim() || undefined
          : undefined,
        lines: lines.map((l) => ({
          itemId: l.itemId,
          unitId: l.unitId,
          requestedQty: Number(l.requestedQty).toFixed(4),
        })),
      }),
    onSuccess: async (mir) => {
      await queryClient.invalidateQueries({ queryKey: ["inventory"] });
      toast.success(`Site consumable MIR ${mir.mirNumber} submitted for approval.`);
      reset();
      onOpenChange(false);
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, "Failed to submit site consumable MIR."));
    },
  });

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!next) reset();
        onOpenChange(next);
      }}
    >
      <SheetContent side="right" className="w-full sm:max-w-2xl flex flex-col p-0">
        <SheetHeader className="border-b px-6 py-4">
          <SheetTitle className="text-base">Request Site Consumables (MIR)</SheetTitle>
          <SheetDescription className="text-xs">
            Create an unquoted site consumable Material Issue Request against a started project. Non-consumable items require PM/Management approval &amp; exception reason.
          </SheetDescription>
        </SheetHeader>

        <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Started Project *</Label>
              <SearchableSelect
                value={projectId}
                onValueChange={(next) => {
                  setProjectId(next);
                  setProjectStructureId(null);
                  setProjectFloorId(null);
                }}
                options={(projectsList.data?.items ?? []).map((proj) => ({
                  value: proj.id,
                  label: `${proj.projectNumber} · ${proj.title}`,
                  meta: proj.siteName || proj.customerName,
                  keywords: [proj.projectNumber, proj.title, proj.customerName, proj.siteName],
                }))}
                placeholder="Choose project…"
                searchPlaceholder="Search project…"
              />
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Source Warehouse *</Label>
              <SearchableSelect
                value={activeWhId}
                onValueChange={setWarehouseId}
                options={warehouses
                  .filter((w) => w.isActive === 1)
                  .map((wh) => ({
                    value: wh.id,
                    label: `${wh.name} (${wh.code})`,
                    meta: wh.city || undefined,
                    keywords: [wh.code, wh.name, wh.city ?? ""],
                  }))}
                placeholder="Choose warehouse…"
                searchPlaceholder="Search warehouses…"
              />
            </div>
          </div>

          {projectId && (
            <ProjectLocationPicker
              projectId={projectId}
              structureId={projectStructureId}
              floorId={projectFloorId}
              onChange={(next) => {
                setProjectStructureId(next.projectStructureId);
                setProjectFloorId(next.projectFloorId);
              }}
            />
          )}

          <div className="space-y-1.5">
            <Label className="text-xs font-semibold">Reason *</Label>
            <Textarea
              rows={2}
              className="text-xs"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Explain why these consumables are required at site (min 5 characters)…"
            />
          </div>

          <div className="space-y-2 rounded-lg border p-3">
            <Label className="text-xs font-semibold">Consumable Items</Label>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex-1 min-w-[220px]">
                <SearchableSelect
                  value={selectedItemId}
                  onValueChange={setSelectedItemId}
                  disabled={!projectId}
                  options={[...activeCatalogItems]
                    .sort((a, b) =>
                      a.itemType === b.itemType
                        ? a.code.localeCompare(b.code)
                        : a.itemType === "consumable"
                          ? -1
                          : 1,
                    )
                    .filter((item) => !lines.some((l) => l.itemId === item.id))
                    .map((item) => ({
                      value: item.id,
                      label: `${item.code} · ${item.name} (${item.unitSymbol})`,
                      meta: item.itemType === "consumable" ? "Consumable" : "Standard (Requires Exception)",
                      keywords: [item.code, item.name, item.unitSymbol, item.itemType],
                    }))}
                  placeholder={
                    projectId
                      ? "Search item (consumables prioritized)…"
                      : "Select a project first…"
                  }
                  searchPlaceholder="Search item code or name…"
                  emptyText="No eligible catalog items match."
                />
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-9 text-xs"
                disabled={!selectedItemId}
                onClick={() => {
                  const found = activeCatalogItems.find((i) => i.id === selectedItemId);
                  if (!found) return;
                  setLines((prev) => [
                    ...prev,
                    {
                      itemId: found.id,
                      code: found.code,
                      name: found.name,
                      itemType: found.itemType,
                      unitId: found.unitId,
                      unitSymbol: found.unitSymbol,
                      requestedQty: "1",
                    },
                  ]);
                  setSelectedItemId("");
                }}
              >
                <Plus className="mr-1 size-3.5" />
                Add
              </Button>
            </div>

            {lines.length > 0 && (
              <div className="space-y-2 pt-2">
                {lines.map((line, idx) => (
                  <div
                    key={line.itemId}
                    className="flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs"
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
                    <div className="flex items-center gap-1.5">
                      <Input
                        inputMode="decimal"
                        className="h-8 w-24 text-right font-mono text-xs"
                        value={line.requestedQty}
                        onChange={(e) => {
                          const val = e.target.value;
                          setLines((prev) =>
                            prev.map((l, i) => (i === idx ? { ...l, requestedQty: val } : l)),
                          );
                        }}
                      />
                      <span className="w-10 text-muted-foreground">{line.unitSymbol}</span>
                      <Button
                        type="button"
                        size="icon-sm"
                        variant="ghost"
                        onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                      >
                        <X className="size-3.5" />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {hasNonConsumable && (
            <Alert variant="destructive">
              <AlertTriangle className="size-4" />
              <AlertTitle className="text-xs font-semibold">
                Non-Consumable Exception Required
              </AlertTitle>
              <AlertDescription className="mt-1 space-y-2 text-xs">
                <p>
                  Standard items require Project Manager or Management override with a written exception reason.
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

          {mutation.isError && (
            <Alert variant="destructive">
              <AlertDescription className="text-xs">
                {getApiErrorMessage(mutation.error)}
              </AlertDescription>
            </Alert>
          )}
        </div>

        <SheetFooter className="border-t bg-card px-6 py-3">
          <div className="flex w-full items-center justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={
                mutation.isPending ||
                !projectId ||
                !activeWhId ||
                reason.trim().length < 5 ||
                lines.length === 0 ||
                lines.some((l) => !(Number(l.requestedQty) > 0)) ||
                (hasNonConsumable && nonConsumableExceptionReason.trim().length < 5)
              }
              onClick={() => mutation.mutate()}
            >
              {mutation.isPending ? "Submitting…" : "Submit Site Consumable MIR"}
            </Button>
          </div>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
