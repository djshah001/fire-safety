import { Fragment, useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  ClipboardPlus,
  Columns3,
  EyeOff,
  FileSpreadsheet,
  Filter,
  History,
  Layers,
  Loader2,
  PackageCheck,
  RefreshCw,
  Search,
  ShoppingCart,
  Truck,
  X,
} from "lucide-react";
import { getApiErrorMessage } from "@/api/client";
import { createMir, warehousesQuery } from "@/api/inventory";
import {
  projectBoqItemHistoryQuery,
  projectBoqStatusExcelUrl,
  projectBoqStatusQuery,
  type BoqStatusCode,
  type ProjectBoqStatusItem,
  type ProjectBoqStatusSortField,
} from "@/api/projects";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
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
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetToolbar,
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
import { cn } from "@/lib/utils";
import {
  SEMANTIC_BADGE_CLASSES,
  SEMANTIC_DOT_CLASSES,
  type SemanticTone,
} from "../projectBadgeStyles";

const BOQ_STATUS_ORDER: BoqStatusCode[] = [
  "available",
  "partial",
  "pending_delivery",
  "awaiting_purchase",
  "disputed",
  "complete",
];

const BOQ_STATUS_META: Record<
  BoqStatusCode,
  { label: string; shortLabel: string; tone: SemanticTone; badgeClass: string }
> = {
  complete: {
    label: "Complete",
    shortLabel: "Complete",
    tone: "success",
    badgeClass: SEMANTIC_BADGE_CLASSES.success,
  },
  available: {
    label: "Available",
    shortLabel: "Available",
    tone: "progress",
    badgeClass: SEMANTIC_BADGE_CLASSES.progress,
  },
  partial: {
    label: "Partial",
    shortLabel: "Partial",
    tone: "attention",
    badgeClass: SEMANTIC_BADGE_CLASSES.attention,
  },
  pending_delivery: {
    label: "Pending Delivery",
    shortLabel: "In Transit / Ordered",
    tone: "progress",
    badgeClass: SEMANTIC_BADGE_CLASSES.progress,
  },
  disputed: {
    label: "Disputed",
    shortLabel: "Disputed",
    tone: "danger",
    badgeClass: SEMANTIC_BADGE_CLASSES.danger,
  },
  awaiting_purchase: {
    label: "Awaiting Purchase",
    shortLabel: "Needs Purchase",
    tone: "neutral",
    badgeClass: SEMANTIC_BADGE_CLASSES.neutral,
  },
};

type PageSizeOption = "15" | "25" | "50" | "all";
type HistoryTab = "all" | "fulfillment" | "procurement";

type OptionalColKey =
  | "section"
  | "requested"
  | "inTransit"
  | "consumed"
  | "onSite"
  | "onOrder"
  | "storeAvailable"
  | "shortage";

const DEFAULT_VISIBLE_COLS: Record<OptionalColKey, boolean> = {
  section: true,
  requested: true,
  inTransit: true,
  consumed: true,
  onSite: true,
  onOrder: true,
  storeAvailable: true,
  shortage: true,
};

const OPTIONAL_COLUMN_LABELS: Array<[OptionalColKey, string]> = [
  ["section", "BOQ Section"],
  ["requested", "Requested (MIR)"],
  ["inTransit", "In Transit"],
  ["consumed", "Consumed"],
  ["onSite", "At Site"],
  ["onOrder", "On Order"],
  ["storeAvailable", "Store Available"],
  ["shortage", "Shortage"],
];

const BOQ_STATUS_RANK: Record<BoqStatusCode, number> = {
  disputed: 1,
  awaiting_purchase: 2,
  partial: 3,
  available: 4,
  pending_delivery: 5,
  complete: 6,
};

function sanitizeQtyInput(raw: string): string | null {
  if (raw === "") return "";
  if (!/^(?:\d+(?:\.\d{0,4})?|\.\d{1,4})?$/.test(raw)) return null;
  return raw;
}

function formatQty(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === "") return "0";
  const num = Number(value);
  if (!Number.isFinite(num)) return String(value);
  return num.toLocaleString("en-IN", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 4,
  });
}

function formatInr(value: string | null | undefined): string {
  if (value === null || value === undefined || value === "") return "—";
  const num = Number(value);
  if (!Number.isFinite(num)) return value;
  return `₹${num.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function computeProgressPct(netDelivered: string, approved: string): number {
  const approvedNum = Number(approved);
  if (!Number.isFinite(approvedNum) || approvedNum <= 0) return 0;
  const deliveredNum = Number(netDelivered);
  if (!Number.isFinite(deliveredNum) || deliveredNum <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round((deliveredNum / approvedNum) * 100)));
}

function defaultRequiredByDate(): string {
  return new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
}

function itemScopeKey(row: Pick<ProjectBoqStatusItem, "itemId" | "brandOfferingId">): string {
  return `${row.itemId}:${row.brandOfferingId ?? "none"}`;
}

function deriveRoutingKind(qty: number, storeAvailable: number): "store" | "purchase" | "mixed" {
  if (storeAvailable <= 0) return "purchase";
  if (qty <= storeAvailable + 1e-6) return "store";
  return "mixed";
}

export function ProjectBoqStatusSection({
  projectId,
  enabled,
  canRequestMaterials = false,
}: {
  projectId: string;
  enabled: boolean;
  canRequestMaterials?: boolean;
}) {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | BoqStatusCode>("all");
  const [sectionFilter, setSectionFilter] = useState<string>("all");
  const [groupBySection, setGroupBySection] = useState(false);
  const [sortField, setSortField] = useState<ProjectBoqStatusSortField>("default");
  const [sortDirection, setSortDirection] = useState<"asc" | "desc">("asc");
  const [visibleCols, setVisibleCols] = useState<Record<OptionalColKey, boolean>>(
    DEFAULT_VISIBLE_COLS,
  );
  const [hideComplete, setHideComplete] = useState(false);
  const [actionableOnly, setActionableOnly] = useState(false);
  const [pageSize, setPageSize] = useState<PageSizeOption>("25");
  const [page, setPage] = useState(1);

  const [selectedItem, setSelectedItem] =
    useState<ProjectBoqStatusItem | null>(null);
  const [historyTab, setHistoryTab] = useState<HistoryTab>("all");

  // Pattern A: inline BOQ request state
  const [requestMode, setRequestMode] = useState(false);
  const [draftQtyByKey, setDraftQtyByKey] = useState<Record<string, string>>({});
  const [reviewSheetOpen, setReviewSheetOpen] = useState(false);
  const [mirWarehouseId, setMirWarehouseId] = useState("");
  const [mirRequiredBy, setMirRequiredBy] = useState(defaultRequiredByDate);
  const [mirNotes, setMirNotes] = useState("");

  const statusQuery = useQuery(projectBoqStatusQuery(projectId, enabled));
  const warehouses = useQuery({
    ...warehousesQuery(false),
    enabled: Boolean(enabled && (requestMode || reviewSheetOpen)),
  });

  useEffect(() => {
    if (!mirWarehouseId && warehouses.data && warehouses.data.length > 0) {
      const central =
        warehouses.data.find((w) => w.warehouseType === "central_warehouse") ??
        warehouses.data[0];
      if (central) {
        setMirWarehouseId(central.id);
      }
    }
  }, [mirWarehouseId, warehouses.data]);

  const historyQuery = useQuery(
    projectBoqItemHistoryQuery(
      projectId,
      selectedItem?.itemId,
      selectedItem?.brandOfferingId ?? null,
      Boolean(selectedItem),
    ),
  );

  const allItems = useMemo(
    () => statusQuery.data?.items ?? [],
    [statusQuery.data?.items],
  );

  const availableSections = useMemo(() => {
    if (statusQuery.data?.sections && statusQuery.data.sections.length > 0) {
      return statusQuery.data.sections;
    }
    const set = new Set<string>();
    for (const r of allItems) {
      if (r.section) set.add(r.section);
    }
    return Array.from(set);
  }, [statusQuery.data?.sections, allItems]);

  const summary = useMemo(() => {
    const counts: Record<BoqStatusCode, number> = {
      complete: 0,
      available: 0,
      partial: 0,
      pending_delivery: 0,
      disputed: 0,
      awaiting_purchase: 0,
    };
    let actionableCount = 0;
    let totalProgressPctSum = 0;
    for (const row of allItems) {
      counts[row.status] = (counts[row.status] ?? 0) + 1;
      if (Number(row.requestable) > 0 || Number(row.disputedQty) > 0) {
        actionableCount += 1;
      }
      totalProgressPctSum += computeProgressPct(row.netDelivered, row.approved);
    }
    const overallDeliveryPct =
      allItems.length > 0 ? Math.round(totalProgressPctSum / allItems.length) : 0;
    return {
      total: allItems.length,
      counts,
      actionableCount,
      overallDeliveryPct,
    };
  }, [allItems]);

  const filteredItems = useMemo(() => {
    const term = search.trim().toLowerCase();
    const list = allItems.filter((row) => {
      if (statusFilter !== "all" && row.status !== statusFilter) return false;
      if (sectionFilter !== "all" && (row.section || "General") !== sectionFilter) {
        return false;
      }
      if (hideComplete && row.status === "complete") return false;
      if (
        actionableOnly &&
        Number(row.requestable) <= 0 &&
        Number(row.disputedQty) <= 0
      ) {
        return false;
      }
      if (!term) return true;
      return (
        row.itemCode.toLowerCase().includes(term) ||
        row.itemName.toLowerCase().includes(term) ||
        (row.section ?? "").toLowerCase().includes(term) ||
        (row.brandName ?? "").toLowerCase().includes(term)
      );
    });

    if (sortField === "default") return list;
    const dir = sortDirection === "desc" ? -1 : 1;
    return [...list].sort((a, b) => {
      let cmp = 0;
      const shortageA = Number(
        a.shortageQty ?? Math.max(0, Number(a.requestable) - Number(a.storeAvailable)),
      );
      const shortageB = Number(
        b.shortageQty ?? Math.max(0, Number(b.requestable) - Number(b.storeAvailable)),
      );
      switch (sortField) {
        case "itemCode":
          cmp = a.itemCode.localeCompare(b.itemCode);
          break;
        case "itemName":
          cmp = a.itemName.localeCompare(b.itemName);
          break;
        case "section":
          cmp = (a.section ?? "General").localeCompare(b.section ?? "General");
          break;
        case "approved":
          cmp = Number(a.approved) - Number(b.approved);
          break;
        case "requested":
          cmp = Number(a.requested) - Number(b.requested);
          break;
        case "inTransit":
          cmp = Number(a.inTransit) - Number(b.inTransit);
          break;
        case "delivered":
          cmp = Number(a.netDelivered) - Number(b.netDelivered);
          break;
        case "consumed":
          cmp = Number(a.consumed) - Number(b.consumed);
          break;
        case "onSite":
          cmp = Number(a.onSite) - Number(b.onSite);
          break;
        case "onOrder":
          cmp = Number(a.onOrder) - Number(b.onOrder);
          break;
        case "storeAvailable":
          cmp = Number(a.storeAvailable) - Number(b.storeAvailable);
          break;
        case "requestable":
          cmp = Number(a.requestable) - Number(b.requestable);
          break;
        case "shortage":
          cmp = shortageA - shortageB;
          break;
        case "deliveryPct":
          cmp =
            computeProgressPct(a.netDelivered, a.approved) -
            computeProgressPct(b.netDelivered, b.approved);
          break;
        case "status":
          cmp = BOQ_STATUS_RANK[a.status] - BOQ_STATUS_RANK[b.status];
          break;
        default:
          cmp = 0;
      }
      return cmp !== 0 ? cmp * dir : a.itemCode.localeCompare(b.itemCode);
    });
  }, [
    allItems,
    search,
    statusFilter,
    sectionFilter,
    hideComplete,
    actionableOnly,
    sortField,
    sortDirection,
  ]);

  const numericPageSize =
    pageSize === "all"
      ? Math.max(filteredItems.length, 1)
      : Number(pageSize);
  const totalPages = Math.max(
    1,
    Math.ceil(filteredItems.length / numericPageSize),
  );
  const currentPage = Math.min(page, totalPages);

  const pagedItems = useMemo(() => {
    const sliced =
      pageSize === "all"
        ? filteredItems
        : filteredItems.slice(
            (currentPage - 1) * numericPageSize,
            (currentPage - 1) * numericPageSize + numericPageSize,
          );
    if (!groupBySection) return sliced;
    return [...sliced].sort((a, b) =>
      (a.section ?? "General").localeCompare(b.section ?? "General"),
    );
  }, [filteredItems, pageSize, currentPage, numericPageSize, groupBySection]);

  const filteredTotals = useMemo(() => {
    const units = new Set<string>();
    let approved = 0;
    let requested = 0;
    let inTransit = 0;
    let netDelivered = 0;
    let consumed = 0;
    let onSite = 0;
    let onOrder = 0;
    let storeAvailable = 0;
    let requestable = 0;
    let shortage = 0;
    for (const r of filteredItems) {
      if (r.unitSymbol) units.add(r.unitSymbol);
      approved += Number(r.approved);
      requested += Number(r.requested);
      inTransit += Number(r.inTransit);
      netDelivered += Number(r.netDelivered);
      consumed += Number(r.consumed);
      onSite += Number(r.onSite);
      onOrder += Number(r.onOrder);
      storeAvailable += Number(r.storeAvailable);
      requestable += Number(r.requestable);
      shortage += Number(
        r.shortageQty ?? Math.max(0, Number(r.requestable) - Number(r.storeAvailable)),
      );
    }
    return {
      singleUnit: units.size === 1 ? Array.from(units)[0]! : null,
      unitCount: units.size,
      approved,
      requested,
      inTransit,
      netDelivered,
      consumed,
      onSite,
      onOrder,
      storeAvailable,
      requestable,
      shortage,
    };
  }, [filteredItems]);

  const rangeStart =
    filteredItems.length === 0
      ? 0
      : pageSize === "all"
        ? 1
        : (currentPage - 1) * numericPageSize + 1;
  const rangeEnd =
    filteredItems.length === 0
      ? 0
      : pageSize === "all"
        ? filteredItems.length
        : Math.min(filteredItems.length, currentPage * numericPageSize);

  const hasActiveFilters =
    search.trim().length > 0 ||
    statusFilter !== "all" ||
    sectionFilter !== "all" ||
    hideComplete ||
    actionableOnly;

  function resetFilters() {
    setSearch("");
    setStatusFilter("all");
    setSectionFilter("all");
    setHideComplete(false);
    setActionableOnly(false);
    setSortField("default");
    setPage(1);
  }

  function handleSort(field: ProjectBoqStatusSortField) {
    if (sortField === field) {
      setSortDirection((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortField(field);
      setSortDirection(field === "itemCode" || field === "section" || field === "status" ? "asc" : "desc");
    }
    setPage(1);
  }

  function renderSortIcon(field: ProjectBoqStatusSortField) {
    if (sortField !== field) {
      return <ArrowUpDown className="ml-1 inline size-3 opacity-45" />;
    }
    return sortDirection === "asc" ? (
      <ArrowUp className="ml-1 inline size-3 text-primary" />
    ) : (
      <ArrowDown className="ml-1 inline size-3 text-primary" />
    );
  }

  function openItemHistory(row: ProjectBoqStatusItem) {
    setHistoryTab("all");
    setSelectedItem(row);
  }

  const fulfillmentEvents = historyQuery.data?.fulfillmentHistory ?? [];
  const procurementEvents = historyQuery.data?.procurementHistory ?? [];
  const showCommercialCols = Boolean(
    historyQuery.data?.canViewCommercial &&
      procurementEvents.some(
        (evt) => "vendorName" in evt || "unitRate" in evt || "lineTotal" in evt,
      ),
  );

  const selectedProgressPct = selectedItem
    ? computeProgressPct(selectedItem.netDelivered, selectedItem.approved)
    : 0;

  const quotationRevisionId = statusQuery.data?.quotationRevisionId ?? null;

  const draftSummary = useMemo(() => {
    const selected: Array<{
      key: string;
      row: ProjectBoqStatusItem;
      qty: number;
      routing: "store" | "purchase" | "mixed";
    }> = [];
    const errorsByKey = new Map<string, string>();
    let storeCount = 0;
    let purchaseCount = 0;

    for (const row of allItems) {
      const key = itemScopeKey(row);
      const raw = draftQtyByKey[key];
      if (raw === undefined || raw.trim() === "") continue;
      const qty = Number(raw);
      const cap = Number(row.requestable);
      if (Number.isNaN(qty) || qty < 0) {
        errorsByKey.set(key, "Invalid qty");
        continue;
      }
      if (qty === 0) continue;
      if (qty > cap + 1e-6) {
        errorsByKey.set(key, `Max ${formatQty(cap)}`);
        continue;
      }
      if (!row.quotationLineIds[0] && !row.variationLineIds?.[0]) {
        errorsByKey.set(key, "Missing scope line");
        continue;
      }
      const routing = deriveRoutingKind(qty, Number(row.storeAvailable));
      if (routing === "store") storeCount += 1;
      else if (routing === "purchase") purchaseCount += 1;
      else {
        storeCount += 1;
        purchaseCount += 1;
      }
      selected.push({ key, row, qty, routing });
    }

    return {
      selected,
      errorsByKey,
      hasErrors: errorsByKey.size > 0,
      storeCount,
      purchaseCount,
    };
  }, [allItems, draftQtyByKey]);

  const submitBoqMirMutation = useMutation({
    mutationFn: () => {
      if (!quotationRevisionId) {
        throw new Error("An accepted quotation is required for BOQ MIRs.");
      }
      const combinedNotes = [
        mirRequiredBy ? `Required by: ${mirRequiredBy}` : "",
        mirNotes.trim(),
      ]
        .filter(Boolean)
        .join("\n");
      return createMir({
        requestCategory: "boq_scope",
        projectId,
        quotationRevisionId,
        warehouseId: mirWarehouseId,
        notes: combinedNotes || undefined,
        lines: draftSummary.selected.map(({ row, qty }) => ({
          quotationLineId: row.quotationLineIds[0] ?? null,
          variationLineId: row.quotationLineIds[0]
            ? null
            : (row.variationLineIds?.[0] ?? null),
          itemId: row.itemId,
          brandOfferingId: row.brandOfferingId,
          unitId: row.unitId,
          requestedQty: qty.toFixed(4),
        })),
      });
    },
    onSuccess: (mir) => {
      toast.success(
        `MIR ${mir.mirNumber} submitted (${mir.status.replace(/_/g, " ")})`,
      );
      setReviewSheetOpen(false);
      setRequestMode(false);
      setDraftQtyByKey({});
      setMirNotes("");
      setMirRequiredBy(defaultRequiredByDate());
      queryClient.invalidateQueries({
        queryKey: ["projects", "boq-status", projectId],
      });
      queryClient.invalidateQueries({ queryKey: ["projects", projectId] });
      queryClient.invalidateQueries({ queryKey: ["inventory"] });
      queryClient.invalidateQueries({
        queryKey: ["procurement", "fulfillment-plan"],
      });
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, "Failed to submit material request"));
    },
  });

  function toggleRequestMode() {
    setRequestMode((prev) => {
      const next = !prev;
      if (!next) {
        setDraftQtyByKey({});
        setReviewSheetOpen(false);
      }
      return next;
    });
  }

  function fillVisibleMax(mode: "all" | "store_only") {
    const patch: Record<string, string> = {};
    for (const row of pagedItems) {
      const cap = Number(row.requestable);
      if (cap <= 0) continue;
      const qty =
        mode === "store_only"
          ? Math.min(cap, Math.max(0, Number(row.storeAvailable)))
          : cap;
      if (qty > 0) {
        patch[itemScopeKey(row)] = String(Number(qty.toFixed(4)));
      }
    }
    setDraftQtyByKey((prev) => ({ ...prev, ...patch }));
  }

  const optionalVisibleCount = OPTIONAL_COLUMN_LABELS.filter(([k]) => visibleCols[k]).length;
  const colSpanCount = 4 + optionalVisibleCount + (requestMode ? 1 : 0);

  const excelExportUrl = projectBoqStatusExcelUrl(projectId, {
    search,
    status: statusFilter === "all" ? undefined : statusFilter,
    section: sectionFilter === "all" ? undefined : sectionFilter,
    hideComplete,
    actionableOnly,
    sort: sortField,
    direction: sortDirection,
  });

  return (
    <>
      <section className="overflow-hidden rounded-lg border border-border bg-card shadow-xs">
        {/* Header + Controls */}
        <div className="space-y-3 border-b border-border bg-card/80 px-4 py-3.5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <PackageCheck className="size-4 text-primary" />
                <h2 className="text-sm font-semibold text-foreground">
                  BOQ Material Status
                </h2>
                {summary.total > 0 && (
                  <Badge variant="outline" className="h-5 px-2 text-[11px] font-medium">
                    {summary.total} {summary.total === 1 ? "line" : "lines"} ·{" "}
                    {summary.overallDeliveryPct}% avg delivered
                  </Badge>
                )}
              </div>
              <p className="text-xs text-muted-foreground">
                Approved BOQ quantities vs. store requests, transit, net site deliveries, consumption, and order status. Click any item row for timeline history.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {canRequestMaterials && quotationRevisionId && summary.total > 0 && (
                <Button
                  type="button"
                  size="sm"
                  variant={requestMode ? "secondary" : "default"}
                  className={cn(
                    "h-8 gap-1.5 text-xs",
                    requestMode && "border border-primary/40 bg-primary/10 text-primary",
                  )}
                  onClick={toggleRequestMode}
                >
                  <ClipboardPlus className="size-3.5" />
                  {requestMode ? "Exit Request Mode" : "Request BOQ Materials"}
                </Button>
              )}

              {summary.total > 0 && (
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 gap-1.5 text-xs"
                  asChild
                >
                  <a href={excelExportUrl}>
                    <FileSpreadsheet className="size-3.5" />
                    Export Excel
                  </a>
                </Button>
              )}

              <Button
                size="sm"
                variant="outline"
                className="h-8 gap-1.5 text-xs"
                onClick={() => void statusQuery.refetch()}
                disabled={statusQuery.isFetching}
              >
                <RefreshCw
                  className={cn(
                    "size-3.5",
                    statusQuery.isFetching && "animate-spin",
                  )}
                />
                Refresh
              </Button>
            </div>
          </div>

          {requestMode && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-primary/25 bg-primary/5 px-3 py-2 text-xs">
              <span className="text-muted-foreground">
                Enter <strong className="text-foreground">Request Qty</strong> up to each row&apos;s Requestable limit. Available stock routes to{" "}
                <strong className="text-emerald-700 dark:text-emerald-400">Store Dispatch</strong>; shortages route cleanly to{" "}
                <strong className="text-amber-700 dark:text-amber-400">Awaiting Stock → Purchase</strong>.
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-6 px-2 text-xs"
                  onClick={() => fillVisibleMax("all")}
                >
                  Max Visible
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-6 px-2 text-xs"
                  onClick={() => fillVisibleMax("store_only")}
                >
                  Store Avail Visible
                </Button>
                {Object.keys(draftQtyByKey).length > 0 && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-6 px-2 text-xs text-muted-foreground"
                    onClick={() => setDraftQtyByKey({})}
                  >
                    Reset
                  </Button>
                )}
              </div>
            </div>
          )}

          {/* Status Summary Filter Chips */}
          {summary.total > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setStatusFilter("all");
                  setPage(1);
                }}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors",
                  statusFilter === "all"
                    ? "border-primary/40 bg-primary/10 text-primary"
                    : "border-border bg-background/60 text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                )}
              >
                All
                <span className="font-mono text-[11px] tabular-nums">
                  {summary.total}
                </span>
              </button>

              {BOQ_STATUS_ORDER.map((code) => {
                const count = summary.counts[code];
                const meta = BOQ_STATUS_META[code];
                const isSelected = statusFilter === code;
                return (
                  <button
                    key={code}
                    type="button"
                    onClick={() => {
                      setStatusFilter(isSelected ? "all" : code);
                      if (code === "complete" && hideComplete) {
                        setHideComplete(false);
                      }
                      setPage(1);
                    }}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors",
                      isSelected
                        ? meta.badgeClass
                        : "border-border bg-background/60 text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                      count === 0 && !isSelected && "opacity-60",
                    )}
                  >
                    <span
                      className={cn(
                        "size-1.5 shrink-0 rounded-full",
                        SEMANTIC_DOT_CLASSES[meta.tone],
                      )}
                    />
                    {meta.label}
                    <span className="font-mono text-[11px] tabular-nums">
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Dense Filter Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative w-64 max-w-full">
                <Search className="pointer-events-none absolute top-2 left-2.5 size-3.5 text-muted-foreground" />
                <Input
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setPage(1);
                  }}
                  placeholder="Search code, item name, or brand..."
                  className="h-8 pr-7 pl-8 text-xs"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearch("");
                      setPage(1);
                    }}
                    className="absolute top-2 right-2 text-muted-foreground hover:text-foreground"
                    aria-label="Clear search"
                  >
                    <X className="size-3.5" />
                  </button>
                )}
              </div>

              <Select
                value={statusFilter}
                onValueChange={(value) => {
                  const next = value as "all" | BoqStatusCode;
                  setStatusFilter(next);
                  if (next === "complete" && hideComplete) {
                    setHideComplete(false);
                  }
                  setPage(1);
                }}
              >
                <SelectTrigger className="h-8 w-44 text-xs">
                  <SelectValue placeholder="Status" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">
                    All statuses ({summary.total})
                  </SelectItem>
                  {BOQ_STATUS_ORDER.map((code) => (
                    <SelectItem key={code} value={code}>
                      {BOQ_STATUS_META[code].label} ({summary.counts[code]})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Select
                value={sectionFilter}
                onValueChange={(value) => {
                  setSectionFilter(value);
                  setPage(1);
                }}
              >
                <SelectTrigger className="h-8 w-44 text-xs">
                  <SelectValue placeholder="All sections" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">
                    All sections ({availableSections.length})
                  </SelectItem>
                  {availableSections.map((sec) => (
                    <SelectItem key={sec} value={sec}>
                      {sec}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Button
                type="button"
                size="sm"
                variant={groupBySection ? "secondary" : "outline"}
                className={cn(
                  "h-8 gap-1.5 text-xs",
                  groupBySection && "border-primary/40 bg-primary/10 text-primary",
                )}
                onClick={() => setGroupBySection((prev) => !prev)}
              >
                <Layers className="size-3.5" />
                Group Sections
              </Button>

              <Button
                type="button"
                size="sm"
                variant={actionableOnly ? "secondary" : "outline"}
                className={cn(
                  "h-8 gap-1.5 text-xs",
                  actionableOnly && "border-primary/40 bg-primary/10 text-primary",
                )}
                onClick={() => {
                  setActionableOnly((prev) => !prev);
                  setPage(1);
                }}
              >
                <Filter className="size-3.5" />
                Actionable ({summary.actionableCount})
              </Button>

              <Button
                type="button"
                size="sm"
                variant={hideComplete ? "secondary" : "outline"}
                className={cn(
                  "h-8 gap-1.5 text-xs",
                  hideComplete && "border-primary/40 bg-primary/10 text-primary",
                )}
                onClick={() => {
                  setHideComplete((prev) => !prev);
                  if (!hideComplete && statusFilter === "complete") {
                    setStatusFilter("all");
                  }
                  setPage(1);
                }}
              >
                <EyeOff className="size-3.5" />
                Hide Complete
              </Button>

              {hasActiveFilters && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-8 px-2 text-xs text-muted-foreground hover:text-foreground"
                  onClick={resetFilters}
                >
                  Clear filters
                </Button>
              )}
            </div>

            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Popover>
                <PopoverTrigger asChild>
                  <Button type="button" size="sm" variant="outline" className="h-8 gap-1.5 text-xs">
                    <Columns3 className="size-3.5" />
                    Columns
                  </Button>
                </PopoverTrigger>
                <PopoverContent align="end" className="w-56 p-3 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-foreground">Visible Columns</span>
                    <button
                      type="button"
                      className="text-[11px] text-primary hover:underline"
                      onClick={() => setVisibleCols(DEFAULT_VISIBLE_COLS)}
                    >
                      Reset
                    </button>
                  </div>
                  <div className="space-y-1.5">
                    {OPTIONAL_COLUMN_LABELS.map(([key, label]) => (
                      <label
                        key={key}
                        className="flex cursor-pointer items-center gap-2 text-xs text-foreground"
                      >
                        <Checkbox
                          checked={visibleCols[key]}
                          onCheckedChange={(checked) =>
                            setVisibleCols((prev) => ({
                              ...prev,
                              [key]: Boolean(checked),
                            }))
                          }
                        />
                        <span>{label}</span>
                      </label>
                    ))}
                  </div>
                </PopoverContent>
              </Popover>

              <span>Rows</span>
              <Select
                value={pageSize}
                onValueChange={(value) => {
                  setPageSize(value as PageSizeOption);
                  setPage(1);
                }}
              >
                <SelectTrigger className="h-8 w-20 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="15">15</SelectItem>
                  <SelectItem value="25">25</SelectItem>
                  <SelectItem value="50">50</SelectItem>
                  <SelectItem value="all">All</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        </div>

        {statusQuery.isError && (
          <div className="p-4">
            <Alert variant="destructive">
              <AlertDescription className="text-xs">
                Failed to load BOQ material status.
              </AlertDescription>
            </Alert>
          </div>
        )}

        {/* Table with bounded scroll + sticky header */}
        <div className="max-h-[640px] overflow-auto">
          <Table>
            <TableHeader className="sticky top-0 z-10 border-b border-border bg-muted/90 backdrop-blur-xs">
              <TableRow className="hover:bg-transparent">
                <TableHead className="min-w-[260px] px-3 py-2.5 text-xs">
                  <button
                    type="button"
                    className="inline-flex items-center font-semibold hover:text-foreground"
                    onClick={() => handleSort("itemCode")}
                  >
                    Item / Brand &amp; Progress
                    {renderSortIcon("itemCode")}
                  </button>
                </TableHead>
                {visibleCols.section && (
                  <TableHead className="min-w-[140px] px-3 py-2.5 text-xs">
                    <button
                      type="button"
                      className="inline-flex items-center font-semibold hover:text-foreground"
                      onClick={() => handleSort("section")}
                    >
                      Section
                      {renderSortIcon("section")}
                    </button>
                  </TableHead>
                )}
                <TableHead className="px-3 py-2.5 text-right text-xs">
                  <button
                    type="button"
                    className="inline-flex items-center font-semibold hover:text-foreground"
                    onClick={() => handleSort("approved")}
                  >
                    Approved
                    {renderSortIcon("approved")}
                  </button>
                </TableHead>
                {visibleCols.requested && (
                  <TableHead className="px-3 py-2.5 text-right text-xs">
                    <button
                      type="button"
                      className="inline-flex items-center font-semibold hover:text-foreground"
                      onClick={() => handleSort("requested")}
                    >
                      Requested
                      {renderSortIcon("requested")}
                    </button>
                  </TableHead>
                )}
                {visibleCols.inTransit && (
                  <TableHead className="px-3 py-2.5 text-right text-xs">
                    <button
                      type="button"
                      className="inline-flex items-center font-semibold hover:text-foreground"
                      onClick={() => handleSort("inTransit")}
                    >
                      In transit
                      {renderSortIcon("inTransit")}
                    </button>
                  </TableHead>
                )}
                <TableHead className="px-3 py-2.5 text-right text-xs">
                  <button
                    type="button"
                    className="inline-flex items-center font-semibold hover:text-foreground"
                    onClick={() => handleSort("delivered")}
                  >
                    Delivered
                    {renderSortIcon("delivered")}
                  </button>
                </TableHead>
                {visibleCols.consumed && (
                  <TableHead className="px-3 py-2.5 text-right text-xs">
                    <button
                      type="button"
                      className="inline-flex items-center font-semibold hover:text-foreground"
                      onClick={() => handleSort("consumed")}
                    >
                      Consumed
                      {renderSortIcon("consumed")}
                    </button>
                  </TableHead>
                )}
                {visibleCols.onSite && (
                  <TableHead className="px-3 py-2.5 text-right text-xs">
                    <button
                      type="button"
                      className="inline-flex items-center font-semibold hover:text-foreground"
                      onClick={() => handleSort("onSite")}
                    >
                      At site
                      {renderSortIcon("onSite")}
                    </button>
                  </TableHead>
                )}
                {visibleCols.onOrder && (
                  <TableHead className="px-3 py-2.5 text-right text-xs">
                    <button
                      type="button"
                      className="inline-flex items-center font-semibold hover:text-foreground"
                      onClick={() => handleSort("onOrder")}
                    >
                      On order
                      {renderSortIcon("onOrder")}
                    </button>
                  </TableHead>
                )}
                {visibleCols.storeAvailable && (
                  <TableHead className="px-3 py-2.5 text-right text-xs">
                    <button
                      type="button"
                      className="inline-flex items-center font-semibold hover:text-foreground"
                      onClick={() => handleSort("storeAvailable")}
                    >
                      Store available
                      {renderSortIcon("storeAvailable")}
                    </button>
                  </TableHead>
                )}
                <TableHead className="px-3 py-2.5 text-right text-xs">
                  <button
                    type="button"
                    className="inline-flex items-center font-semibold hover:text-foreground"
                    onClick={() => handleSort("requestable")}
                  >
                    Requestable
                    {renderSortIcon("requestable")}
                  </button>
                </TableHead>
                {visibleCols.shortage && (
                  <TableHead className="px-3 py-2.5 text-right text-xs">
                    <button
                      type="button"
                      className="inline-flex items-center font-semibold hover:text-foreground"
                      onClick={() => handleSort("shortage")}
                    >
                      Shortage
                      {renderSortIcon("shortage")}
                    </button>
                  </TableHead>
                )}
                {requestMode && (
                  <TableHead className="min-w-[210px] px-3 py-2.5 text-right text-xs">
                    Request Qty &amp; Route
                  </TableHead>
                )}
                <TableHead className="px-3 py-2.5 text-xs">
                  <button
                    type="button"
                    className="inline-flex items-center font-semibold hover:text-foreground"
                    onClick={() => handleSort("status")}
                  >
                    Status
                    {renderSortIcon("status")}
                  </button>
                </TableHead>
                <TableHead className="w-10 px-2 py-2.5 text-right text-xs">
                  <span className="sr-only">History</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {statusQuery.isPending ? (
                Array.from({ length: 6 }, (_, idx) => (
                  <TableRow key={idx}>
                    <TableCell colSpan={colSpanCount} className="px-3 py-2.5">
                      <Skeleton className="h-6 w-full" />
                    </TableCell>
                  </TableRow>
                ))
              ) : pagedItems.length === 0 ? (
                <TableRow>
                  <TableCell
                    colSpan={colSpanCount}
                    className="px-3 py-10 text-center text-xs text-muted-foreground"
                  >
                    {allItems.length === 0 ? (
                      "No accepted BOQ items found for this project."
                    ) : (
                      <div className="flex flex-col items-center gap-2">
                        <span>No BOQ items match your current filters.</span>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-7 text-xs"
                          onClick={resetFilters}
                        >
                          Reset filters
                        </Button>
                      </div>
                    )}
                  </TableCell>
                </TableRow>
              ) : (
                <>
                  {pagedItems.map((row, rowIdx) => {
                    const prevSection =
                      rowIdx > 0 ? (pagedItems[rowIdx - 1]?.section ?? "General") : null;
                    const curSection = row.section ?? "General";
                    const showSectionBanner = groupBySection && curSection !== prevSection;
                    const statusInfo = BOQ_STATUS_META[row.status];
                    const hasReturns = Number(row.returned) > 0;
                    const hasDisputed = Number(row.disputedQty) > 0;
                    const isRequestable = Number(row.requestable) > 0;
                    const shortageVal = Number(
                      row.shortageQty ?? Math.max(0, Number(row.requestable) - Number(row.storeAvailable)),
                    );
                    const pct = computeProgressPct(row.netDelivered, row.approved);
                    const rowKey = itemScopeKey(row);
                    const draftRaw = draftQtyByKey[rowKey] ?? "";
                    const draftNum = Number(draftRaw);
                    const draftError = draftSummary.errorsByKey.get(rowKey);
                    const showRoutingPill =
                      requestMode &&
                      isRequestable &&
                      draftRaw.trim() !== "" &&
                      !Number.isNaN(draftNum) &&
                      draftNum > 0 &&
                      !draftError;
                    const routingKind = showRoutingPill
                      ? deriveRoutingKind(draftNum, Number(row.storeAvailable))
                      : null;
                    return (
                      <Fragment key={rowKey}>
                        {showSectionBanner && (
                          <TableRow key={`sec:${curSection}:${rowIdx}`} className="bg-muted/50 hover:bg-muted/50">
                            <TableCell colSpan={colSpanCount} className="px-3 py-1.5 text-xs font-semibold text-foreground">
                              {curSection}
                            </TableCell>
                          </TableRow>
                        )}
                        <TableRow
                          onClick={() => {
                            if (!requestMode) openItemHistory(row);
                          }}
                          className={cn(
                            "group transition-colors duration-150",
                            requestMode
                              ? showRoutingPill
                                ? "bg-primary/4 hover:bg-primary/8"
                                : "hover:bg-muted/35"
                              : "cursor-pointer hover:bg-muted/50",
                          )}
                        >
                          <TableCell className="px-3 py-2.5">
                            <div className="flex flex-col gap-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-mono text-xs font-semibold text-foreground">
                                  {row.itemCode}
                                </span>
                                <span className="text-xs font-medium text-foreground">
                                  {row.itemName}
                                </span>
                                {row.isVariationOnly && (
                                  <Badge variant="secondary" className="text-[10px]">
                                    Variation
                                  </Badge>
                                )}
                              </div>
                              <div className="flex items-center gap-2">
                                <span className="text-[11px] text-muted-foreground">
                                  {row.brandName ?? "Any / Generic brand"} ·{" "}
                                  {row.unitSymbol}
                                </span>
                                <div
                                  className="flex items-center gap-1.5"
                                  title={`${pct}% delivered`}
                                >
                                  <div className="h-1.5 w-16 overflow-hidden rounded-full bg-muted">
                                    <div
                                      className={cn(
                                        "h-full rounded-full transition-all",
                                        pct >= 100
                                          ? "bg-emerald-500"
                                          : pct > 0
                                            ? "bg-blue-500"
                                            : "bg-muted-foreground/30",
                                      )}
                                      style={{ width: `${pct}%` }}
                                    />
                                  </div>
                                  <span className="font-mono text-[10px] text-muted-foreground tabular-nums">
                                    {pct}%
                                  </span>
                                </div>
                              </div>
                            </div>
                          </TableCell>
                          {visibleCols.section && (
                            <TableCell className="px-3 py-2.5 text-xs text-muted-foreground">
                              {curSection}
                            </TableCell>
                          )}
                          <TableCell
                            className="px-3 py-2.5 text-right font-mono text-xs font-medium tabular-nums"
                            title={
                              Number(row.variationApproved ?? 0) !== 0
                                ? `Base BOQ ${formatQty(row.baseApproved ?? row.approved)}, Variation ${Number(row.variationApproved) > 0 ? "+" : ""}${formatQty(row.variationApproved ?? "0")}`
                                : undefined
                            }
                          >
                            <div>{formatQty(row.approved)}</div>
                            {Number(row.variationApproved ?? 0) !== 0 && (
                              <div className="text-[10px] font-normal text-muted-foreground">
                                {formatQty(row.baseApproved ?? "0")}{" "}
                                {Number(row.variationApproved) > 0 ? "+" : ""}
                                {formatQty(row.variationApproved ?? "0")} Var
                              </div>
                            )}
                          </TableCell>
                          {visibleCols.requested && (
                            <TableCell
                              className={cn(
                                "px-3 py-2.5 text-right font-mono text-xs tabular-nums",
                                Number(row.requested) === 0 && "text-muted-foreground",
                              )}
                            >
                              {formatQty(row.requested)}
                            </TableCell>
                          )}
                          {visibleCols.inTransit && (
                            <TableCell
                              className={cn(
                                "px-3 py-2.5 text-right font-mono text-xs tabular-nums",
                                Number(row.inTransit) === 0
                                  ? "text-muted-foreground"
                                  : "text-blue-600 dark:text-blue-400",
                              )}
                            >
                              {formatQty(row.inTransit)}
                            </TableCell>
                          )}
                          <TableCell
                            className="px-3 py-2.5 text-right font-mono text-xs tabular-nums"
                            title={
                              hasReturns
                                ? `Gross delivered ${formatQty(row.grossDelivered)}, returned to store ${formatQty(row.returned)}`
                                : undefined
                            }
                          >
                            <div
                              className={cn(
                                Number(row.netDelivered) === 0 &&
                                  "text-muted-foreground",
                              )}
                            >
                              {formatQty(row.netDelivered)}
                            </div>
                            {hasReturns && (
                              <div className="text-[10px] text-muted-foreground">
                                (-{formatQty(row.returned)} ret)
                              </div>
                            )}
                          </TableCell>
                          {visibleCols.consumed && (
                            <TableCell
                              className={cn(
                                "px-3 py-2.5 text-right font-mono text-xs tabular-nums",
                                Number(row.consumed) === 0 && "text-muted-foreground",
                              )}
                            >
                              {formatQty(row.consumed)}
                            </TableCell>
                          )}
                          {visibleCols.onSite && (
                            <TableCell
                              className={cn(
                                "px-3 py-2.5 text-right font-mono text-xs font-medium tabular-nums",
                                Number(row.onSite) === 0 && "text-muted-foreground",
                              )}
                            >
                              {formatQty(row.onSite)}
                            </TableCell>
                          )}
                          {visibleCols.onOrder && (
                            <TableCell
                              className={cn(
                                "px-3 py-2.5 text-right font-mono text-xs tabular-nums",
                                Number(row.onOrder) === 0 && "text-muted-foreground",
                              )}
                            >
                              {formatQty(row.onOrder)}
                            </TableCell>
                          )}
                          {visibleCols.storeAvailable && (
                            <TableCell
                              className={cn(
                                "px-3 py-2.5 text-right font-mono text-xs tabular-nums",
                                Number(row.storeAvailable) === 0 &&
                                  "text-muted-foreground",
                              )}
                            >
                              {formatQty(row.storeAvailable)}
                            </TableCell>
                          )}
                          <TableCell
                            className={cn(
                              "px-3 py-2.5 text-right font-mono text-xs font-semibold tabular-nums",
                              isRequestable ? "text-primary" : "text-muted-foreground",
                            )}
                          >
                            {formatQty(row.requestable)}
                          </TableCell>
                          {visibleCols.shortage && (
                            <TableCell
                              className={cn(
                                "px-3 py-2.5 text-right font-mono text-xs tabular-nums",
                                shortageVal > 0
                                  ? "font-medium text-amber-700 dark:text-amber-400"
                                  : "text-muted-foreground",
                              )}
                            >
                              {formatQty(shortageVal)}
                            </TableCell>
                          )}
                          {requestMode && (
                            <TableCell
                              className="px-3 py-2 text-right"
                              onClick={(e) => e.stopPropagation()}
                            >
                              {isRequestable ? (
                                <div className="flex flex-col items-end gap-1">
                                  <div className="flex items-center justify-end gap-1">
                                    <Input
                                      type="text"
                                      inputMode="decimal"
                                      placeholder="0"
                                      aria-label={`Request qty for ${row.itemCode}`}
                                      value={draftRaw}
                                      onChange={(e) => {
                                        const clean = sanitizeQtyInput(e.target.value);
                                        if (clean === null) return;
                                        setDraftQtyByKey((prev) => ({
                                          ...prev,
                                          [rowKey]: clean,
                                        }));
                                      }}
                                      className={cn(
                                        "h-7 w-24 text-right font-mono text-xs tabular-nums",
                                        draftError &&
                                          "border-destructive focus-visible:ring-destructive",
                                      )}
                                    />
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="outline"
                                      className="h-7 px-2 text-[11px]"
                                      onClick={() =>
                                        setDraftQtyByKey((prev) => ({
                                          ...prev,
                                          [rowKey]: String(Number(row.requestable)),
                                        }))
                                      }
                                    >
                                      Max
                                    </Button>
                                  </div>
                                  {draftError ? (
                                    <span className="text-[10px] font-medium text-destructive">
                                      {draftError}
                                    </span>
                                  ) : routingKind === "store" ? (
                                    <Badge
                                      variant="outline"
                                      className={cn(
                                        "h-4.5 px-1.5 text-[10px] font-medium",
                                        SEMANTIC_BADGE_CLASSES.success,
                                      )}
                                    >
                                      Store Dispatch
                                    </Badge>
                                  ) : routingKind === "purchase" ? (
                                    <Badge
                                      variant="outline"
                                      className={cn(
                                        "h-4.5 px-1.5 text-[10px] font-medium",
                                        SEMANTIC_BADGE_CLASSES.attention,
                                      )}
                                    >
                                      Awaiting Stock → Purchase
                                    </Badge>
                                  ) : routingKind === "mixed" ? (
                                    <Badge
                                      variant="outline"
                                      className={cn(
                                        "h-4.5 px-1.5 text-[10px] font-medium",
                                        SEMANTIC_BADGE_CLASSES.progress,
                                      )}
                                    >
                                      Partial Store · Rest Purchase
                                    </Badge>
                                  ) : null}
                                </div>
                              ) : (
                                <span className="text-xs text-muted-foreground">—</span>
                              )}
                            </TableCell>
                          )}
                          <TableCell className="px-3 py-2.5">
                            <div className="flex flex-col items-start gap-1">
                              <Badge
                                variant="outline"
                                className={cn(
                                  "gap-1.5 px-2 py-0.5 text-xs font-medium whitespace-nowrap",
                                  statusInfo.badgeClass,
                                )}
                              >
                                <span
                                  className={cn(
                                    "size-1.5 rounded-full",
                                    SEMANTIC_DOT_CLASSES[statusInfo.tone],
                                  )}
                                />
                                {statusInfo.label}
                              </Badge>
                              {hasDisputed && (
                                <span className="text-[10px] font-medium text-destructive">
                                  {formatQty(row.disputedQty)} disputed
                                </span>
                              )}
                            </div>
                          </TableCell>
                          <TableCell className="px-2 py-2.5 text-right">
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-sm"
                              className="size-7 text-muted-foreground opacity-70 transition-opacity group-hover:opacity-100 hover:text-foreground"
                              onClick={(e) => {
                                e.stopPropagation();
                                openItemHistory(row);
                              }}
                              title="Inspect fulfillment & procurement timeline"
                            >
                              <History className="size-3.5" />
                              <span className="sr-only">View history</span>
                            </Button>
                          </TableCell>
                        </TableRow>
                      </Fragment>
                    );
                  })}
                  {filteredItems.length > 0 && (
                    <TableRow className="border-t-2 border-border bg-muted/40 font-medium hover:bg-muted/40">
                      <TableCell className="px-3 py-2 text-xs text-foreground">
                        Totals ({filteredItems.length} rows
                        {filteredTotals.singleUnit
                          ? ` · ${filteredTotals.singleUnit}`
                          : filteredTotals.unitCount > 1
                            ? ` · ${filteredTotals.unitCount} UoMs mixed`
                            : ""}
                        )
                      </TableCell>
                      {visibleCols.section && (
                        <TableCell className="px-3 py-2 text-xs text-muted-foreground">—</TableCell>
                      )}
                      <TableCell className="px-3 py-2 text-right font-mono text-xs tabular-nums">
                        {formatQty(filteredTotals.approved)}
                      </TableCell>
                      {visibleCols.requested && (
                        <TableCell className="px-3 py-2 text-right font-mono text-xs tabular-nums">
                          {formatQty(filteredTotals.requested)}
                        </TableCell>
                      )}
                      {visibleCols.inTransit && (
                        <TableCell className="px-3 py-2 text-right font-mono text-xs tabular-nums">
                          {formatQty(filteredTotals.inTransit)}
                        </TableCell>
                      )}
                      <TableCell className="px-3 py-2 text-right font-mono text-xs tabular-nums">
                        {formatQty(filteredTotals.netDelivered)}
                      </TableCell>
                      {visibleCols.consumed && (
                        <TableCell className="px-3 py-2 text-right font-mono text-xs tabular-nums">
                          {formatQty(filteredTotals.consumed)}
                        </TableCell>
                      )}
                      {visibleCols.onSite && (
                        <TableCell className="px-3 py-2 text-right font-mono text-xs tabular-nums">
                          {formatQty(filteredTotals.onSite)}
                        </TableCell>
                      )}
                      {visibleCols.onOrder && (
                        <TableCell className="px-3 py-2 text-right font-mono text-xs tabular-nums">
                          {formatQty(filteredTotals.onOrder)}
                        </TableCell>
                      )}
                      {visibleCols.storeAvailable && (
                        <TableCell className="px-3 py-2 text-right font-mono text-xs tabular-nums">
                          {formatQty(filteredTotals.storeAvailable)}
                        </TableCell>
                      )}
                      <TableCell className="px-3 py-2 text-right font-mono text-xs text-primary tabular-nums">
                        {formatQty(filteredTotals.requestable)}
                      </TableCell>
                      {visibleCols.shortage && (
                        <TableCell className="px-3 py-2 text-right font-mono text-xs text-amber-700 dark:text-amber-400 tabular-nums">
                          {formatQty(filteredTotals.shortage)}
                        </TableCell>
                      )}
                      {requestMode && <TableCell className="px-3 py-2" />}
                      <TableCell className="px-3 py-2" />
                      <TableCell className="px-2 py-2" />
                    </TableRow>
                  )}
                </>
              )}
            </TableBody>
          </Table>
        </div>

        {/* Pagination Footer */}
        {filteredItems.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-muted/20 px-4 py-2.5 text-xs text-muted-foreground">
            <div>
              Showing{" "}
              <span className="font-mono font-medium text-foreground tabular-nums">
                {rangeStart}–{rangeEnd}
              </span>{" "}
              of{" "}
              <span className="font-mono font-medium text-foreground tabular-nums">
                {filteredItems.length}
              </span>{" "}
              {filteredItems.length === 1 ? "item" : "items"}
              {hasActiveFilters && allItems.length !== filteredItems.length && (
                <span> (filtered from {allItems.length})</span>
              )}
            </div>

            {pageSize !== "all" && totalPages > 1 && (
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 gap-1 px-2 text-xs"
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  disabled={currentPage <= 1}
                >
                  <ChevronLeft className="size-3.5" />
                  Prev
                </Button>
                <span className="px-2 font-mono text-xs tabular-nums">
                  Page {currentPage} / {totalPages}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 gap-1 px-2 text-xs"
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  disabled={currentPage >= totalPages}
                >
                  Next
                  <ChevronRight className="size-3.5" />
                </Button>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Sticky Pattern A Action Bar */}
      {requestMode && (draftSummary.selected.length > 0 || draftSummary.hasErrors) && (
        <div className="sticky bottom-3 z-30 mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-background/95 px-4 py-3 shadow-xl backdrop-blur-md">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Badge
              variant="secondary"
              className="font-mono text-xs font-semibold tabular-nums"
            >
              {draftSummary.selected.length}{" "}
              {draftSummary.selected.length === 1 ? "item" : "items"} selected
            </Badge>
            <span className="text-muted-foreground">
              {draftSummary.storeCount} Store / {draftSummary.purchaseCount} Purchase
            </span>
            {draftSummary.hasErrors && (
              <span className="font-medium text-destructive">
                · Fix invalid quantities before submitting
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-8 text-xs"
              onClick={() => setDraftQtyByKey({})}
            >
              Clear
            </Button>
            <Button
              type="button"
              size="sm"
              className="h-8 gap-1.5 text-xs"
              disabled={
                draftSummary.selected.length === 0 || draftSummary.hasErrors
              }
              onClick={() => setReviewSheetOpen(true)}
            >
              Review &amp; Submit
              <ArrowRight className="size-3.5" />
            </Button>
          </div>
        </div>
      )}

      {/* Pattern A: Compact Review & Submit BOQ MIR Sheet */}
      <Sheet open={reviewSheetOpen} onOpenChange={setReviewSheetOpen}>
        <SheetContent size="lg">
          <SheetHeader>
            <SheetTitle className="flex items-center gap-2 text-base">
              <ClipboardPlus className="size-4 text-primary" />
              Review &amp; Submit BOQ Material Request
            </SheetTitle>
            <SheetDescription>
              {draftSummary.selected.length}{" "}
              {draftSummary.selected.length === 1 ? "item" : "items"} selected ·{" "}
              {draftSummary.storeCount} Store / {draftSummary.purchaseCount} Purchase
            </SheetDescription>
          </SheetHeader>

          <SheetBody className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">
                  Source Warehouse *
                </Label>
                <SearchableSelect
                  value={mirWarehouseId}
                  onValueChange={setMirWarehouseId}
                  placeholder="Select source warehouse..."
                  searchPlaceholder="Search warehouses..."
                  options={(warehouses.data ?? []).map((w) => ({
                    value: w.id,
                    label: `${w.code} — ${w.name}`,
                  }))}
                  triggerClassName="h-9 text-xs"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="boq-mir-req-by" className="text-xs font-semibold">
                  Required By Date
                </Label>
                <Input
                  id="boq-mir-req-by"
                  type="date"
                  value={mirRequiredBy}
                  onChange={(e) => setMirRequiredBy(e.target.value)}
                  className="h-9 text-xs"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="boq-mir-notes" className="text-xs font-semibold">
                Notes for Store / Purchase
              </Label>
              <Textarea
                id="boq-mir-notes"
                rows={2}
                value={mirNotes}
                onChange={(e) => setMirNotes(e.target.value)}
                placeholder="Floor, zone, staging location, or delivery instructions..."
                className="text-sm"
              />
            </div>

            <div className="overflow-x-auto rounded-md border border-border">
              <Table>
                <TableHeader className="bg-muted/40">
                  <TableRow>
                    <TableHead className="px-3 py-2 text-xs">Item</TableHead>
                    <TableHead className="px-3 py-2 text-right text-xs">
                      Request Qty
                    </TableHead>
                    <TableHead className="px-3 py-2 text-xs">Routing</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {draftSummary.selected.map(({ key, row, qty, routing }) => (
                    <TableRow key={key}>
                      <TableCell className="px-3 py-2 text-xs">
                        <div className="font-mono font-semibold">
                          {row.itemCode}
                        </div>
                        <div className="text-muted-foreground">
                          {row.itemName}
                          {row.brandName ? ` · ${row.brandName}` : ""}
                        </div>
                      </TableCell>
                      <TableCell className="px-3 py-2 text-right font-mono text-xs font-semibold tabular-nums">
                        {formatQty(qty)} {row.unitSymbol}
                      </TableCell>
                      <TableCell className="px-3 py-2">
                        <Badge
                          variant="outline"
                          className={cn(
                            "text-[11px] font-medium",
                            routing === "store"
                              ? SEMANTIC_BADGE_CLASSES.success
                              : routing === "purchase"
                                ? SEMANTIC_BADGE_CLASSES.attention
                                : SEMANTIC_BADGE_CLASSES.progress,
                          )}
                        >
                          {routing === "store"
                            ? "Store Dispatch"
                            : routing === "purchase"
                              ? "Awaiting Stock → Purchase"
                              : "Partial Store · Rest Purchase"}
                        </Badge>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </SheetBody>

          <SheetFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setReviewSheetOpen(false)}
            >
              Back
            </Button>
            <Button
              type="button"
              size="sm"
              className="gap-1.5"
              disabled={
                submitBoqMirMutation.isPending ||
                !mirWarehouseId ||
                draftSummary.selected.length === 0 ||
                draftSummary.hasErrors
              }
              onClick={() => submitBoqMirMutation.mutate()}
            >
              {submitBoqMirMutation.isPending && (
                <Loader2 className="size-3.5 animate-spin" />
              )}
              Submit MIR
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      {/* Upgraded BOQ Item History Sheet */}
      <Sheet
        open={Boolean(selectedItem)}
        onOpenChange={(open) => {
          if (!open) setSelectedItem(null);
        }}
      >
        <SheetContent size="3xl">
          <SheetHeader>
            <div className="flex flex-wrap items-center gap-2">
              <SheetTitle className="flex items-center gap-2 text-base">
                <History className="size-4 text-primary" />
                {selectedItem
                  ? `${selectedItem.itemCode} — ${selectedItem.itemName}`
                  : "Item Fulfillment History"}
              </SheetTitle>
              {selectedItem && (
                <Badge
                  variant="outline"
                  className={cn(
                    "gap-1.5 px-2 py-0.5 text-xs font-medium",
                    BOQ_STATUS_META[selectedItem.status].badgeClass,
                  )}
                >
                  <span
                    className={cn(
                      "size-1.5 rounded-full",
                      SEMANTIC_DOT_CLASSES[
                        BOQ_STATUS_META[selectedItem.status].tone
                      ],
                    )}
                  />
                  {BOQ_STATUS_META[selectedItem.status].label}
                </Badge>
              )}
            </div>
            <SheetDescription>
              {selectedItem?.brandName ?? "Any / Generic brand"} · Unit:{" "}
              {selectedItem?.unitSymbol ?? "—"}
              {selectedItem && Number(selectedItem.disputedQty) > 0 && (
                <span className="ml-2 font-medium text-destructive">
                  · {formatQty(selectedItem.disputedQty)} {selectedItem.unitSymbol}{" "}
                  under delivery discrepancy
                </span>
              )}
            </SheetDescription>
          </SheetHeader>

          {selectedItem && (
            <>
              <SheetToolbar className="space-y-3">
                {/* Progress Bar + Summary */}
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-foreground">
                      Delivery Reconciliation ({formatQty(selectedItem.netDelivered)}{" "}
                      / {formatQty(selectedItem.approved)}{" "}
                      {selectedItem.unitSymbol})
                    </span>
                    <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
                      <span>
                        Requested:{" "}
                        <strong className="font-mono text-foreground tabular-nums">
                          {formatQty(selectedItem.requested)}
                        </strong>
                      </span>
                      <span>
                        In Transit:{" "}
                        <strong className="font-mono text-foreground tabular-nums">
                          {formatQty(selectedItem.inTransit)}
                        </strong>
                      </span>
                      <span>
                        On Order:{" "}
                        <strong className="font-mono text-foreground tabular-nums">
                          {formatQty(selectedItem.onOrder)}
                        </strong>
                      </span>
                      <span>
                        Store Avail:{" "}
                        <strong className="font-mono text-foreground tabular-nums">
                          {formatQty(selectedItem.storeAvailable)}
                        </strong>
                      </span>
                    </div>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                    <div
                      className={cn(
                        "h-full rounded-full transition-all",
                        selectedProgressPct >= 100
                          ? "bg-emerald-500"
                          : selectedProgressPct > 0
                            ? "bg-blue-500"
                            : "bg-muted-foreground/30",
                      )}
                      style={{ width: `${selectedProgressPct}%` }}
                    />
                  </div>
                </div>

                {/* 6 Core Metric Cards */}
                <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                  {[
                    ["Approved", formatQty(selectedItem.approved), false],
                    ["Delivered (Net)", formatQty(selectedItem.netDelivered), false],
                    ["Returned", formatQty(selectedItem.returned), false],
                    ["Consumed", formatQty(selectedItem.consumed), false],
                    ["At Site", formatQty(selectedItem.onSite), false],
                    [
                      "Requestable",
                      formatQty(selectedItem.requestable),
                      Number(selectedItem.requestable) > 0,
                    ],
                  ].map(([label, val, highlight]) => (
                    <div
                      key={String(label)}
                      className={cn(
                        "rounded-md border px-2.5 py-2",
                        highlight
                          ? "border-primary/40 bg-primary/8"
                          : "border-border bg-card/80",
                      )}
                    >
                      <div className="text-[11px] text-muted-foreground">
                        {label}
                      </div>
                      <div
                        className={cn(
                          "font-mono text-sm font-semibold tabular-nums",
                          highlight ? "text-primary" : "text-foreground",
                        )}
                      >
                        {val}
                      </div>
                    </div>
                  ))}
                </div>

                {/* Timeline Tabs */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      [
                        "all",
                        `All Events (${fulfillmentEvents.length + procurementEvents.length})`,
                      ],
                      ["fulfillment", `Fulfillment (${fulfillmentEvents.length})`],
                      ["procurement", `Procurement (${procurementEvents.length})`],
                    ] as const
                  ).map(([tabKey, tabLabel]) => (
                    <Button
                      key={tabKey}
                      type="button"
                      size="sm"
                      variant={historyTab === tabKey ? "secondary" : "ghost"}
                      className={cn(
                        "h-7 px-2.5 text-xs",
                        historyTab === tabKey &&
                          "border border-border bg-background font-medium shadow-2xs",
                      )}
                      onClick={() => setHistoryTab(tabKey)}
                    >
                      {tabLabel}
                    </Button>
                  ))}
                </div>
              </SheetToolbar>

              <SheetBody className="space-y-6">
                {historyQuery.isPending ? (
                  <div className="space-y-3">
                    <Skeleton className="h-28 w-full" />
                    <Skeleton className="h-28 w-full" />
                  </div>
                ) : historyQuery.isError ? (
                  <Alert variant="destructive">
                    <AlertDescription className="text-xs">
                      Unable to load item fulfillment and procurement history.
                    </AlertDescription>
                  </Alert>
                ) : (
                  <>
                    {(historyTab === "all" || historyTab === "fulfillment") && (
                      <section className="space-y-2.5">
                        <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                          <Truck className="size-3.5" />
                          Fulfillment Timeline (MIR → DC → POD → Returns)
                        </h3>
                        <div className="overflow-x-auto rounded-md border border-border">
                          <Table>
                            <TableHeader className="bg-muted/40">
                              <TableRow>
                                <TableHead className="px-3 py-2 text-xs">
                                  Date
                                </TableHead>
                                <TableHead className="px-3 py-2 text-xs">
                                  Stage
                                </TableHead>
                                <TableHead className="px-3 py-2 text-xs">
                                  Document #
                                </TableHead>
                                <TableHead className="px-3 py-2 text-right text-xs">
                                  Qty
                                </TableHead>
                                <TableHead className="px-3 py-2 text-xs">
                                  Actor
                                </TableHead>
                                <TableHead className="px-3 py-2 text-xs">
                                  Status
                                </TableHead>
                              </TableRow>
                            </TableHeader>
                            <TableBody>
                              {fulfillmentEvents.length === 0 ? (
                                <TableRow>
                                  <TableCell
                                    colSpan={6}
                                    className="px-3 py-6 text-center text-xs text-muted-foreground"
                                  >
                                    No MIRs, Delivery Challans, PODs, or Site Returns recorded yet.
                                  </TableCell>
                                </TableRow>
                              ) : (
                                fulfillmentEvents.map((evt, idx) => (
                                  <TableRow
                                    key={`${evt.eventType}:${evt.documentId}:${idx}`}
                                  >
                                    <TableCell className="px-3 py-2 font-mono text-xs text-muted-foreground tabular-nums">
                                      {new Date(evt.date).toLocaleDateString(
                                        "en-IN",
                                      )}
                                    </TableCell>
                                    <TableCell className="px-3 py-2 text-xs font-medium capitalize">
                                      {evt.eventType.replace(/_/g, " ")}
                                    </TableCell>
                                    <TableCell className="px-3 py-2 font-mono text-xs">
                                      {evt.documentNumber}
                                      {evt.parentDocumentNumber && (
                                        <span className="ml-1 text-[11px] text-muted-foreground">
                                          ({evt.parentDocumentNumber})
                                        </span>
                                      )}
                                    </TableCell>
                                    <TableCell className="px-3 py-2 text-right font-mono text-xs tabular-nums">
                                      {evt.eventType === "pod_verified" ? (
                                        <div>
                                          <span>
                                            {formatQty(evt.verifiedQuantity)} ok
                                          </span>
                                          {Number(evt.damagedQuantity ?? 0) >
                                            0 && (
                                            <div className="text-[10px] text-destructive">
                                              {formatQty(evt.damagedQuantity)}{" "}
                                              damaged/short
                                            </div>
                                          )}
                                        </div>
                                      ) : (
                                        formatQty(evt.quantity)
                                      )}
                                    </TableCell>
                                    <TableCell className="px-3 py-2 text-xs text-muted-foreground">
                                      {evt.actorName ?? "—"}
                                    </TableCell>
                                    <TableCell className="px-3 py-2 text-xs capitalize">
                                      {evt.status.replace(/_/g, " ")}
                                    </TableCell>
                                  </TableRow>
                                ))
                              )}
                            </TableBody>
                          </Table>
                        </div>
                      </section>
                    )}

                    {(historyTab === "all" || historyTab === "procurement") && (
                      <section className="space-y-2.5">
                        <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                          <ShoppingCart className="size-3.5" />
                          Procurement Timeline (Requisition → PO → GRN)
                        </h3>
                        <div className="overflow-x-auto rounded-md border border-border">
                          <Table>
                            <TableHeader className="bg-muted/40">
                              <TableRow>
                                <TableHead className="px-3 py-2 text-xs">
                                  Date
                                </TableHead>
                                <TableHead className="px-3 py-2 text-xs">
                                  Stage
                                </TableHead>
                                <TableHead className="px-3 py-2 text-xs">
                                  Document #
                                </TableHead>
                                <TableHead className="px-3 py-2 text-xs">
                                  Route / Brand
                                </TableHead>
                                <TableHead className="px-3 py-2 text-right text-xs">
                                  Qty
                                </TableHead>
                                {showCommercialCols && (
                                  <>
                                    <TableHead className="px-3 py-2 text-xs">
                                      Vendor
                                    </TableHead>
                                    <TableHead className="px-3 py-2 text-right text-xs">
                                      Unit Rate
                                    </TableHead>
                                    <TableHead className="px-3 py-2 text-right text-xs">
                                      Line / PO Value
                                    </TableHead>
                                  </>
                                )}
                                <TableHead className="px-3 py-2 text-xs">
                                  Actor
                                </TableHead>
                                <TableHead className="px-3 py-2 text-xs">
                                  Status
                                </TableHead>
                              </TableRow>
                            </TableHeader>
                            <TableBody>
                              {procurementEvents.length === 0 ? (
                                <TableRow>
                                  <TableCell
                                    colSpan={showCommercialCols ? 10 : 7}
                                    className="px-3 py-6 text-center text-xs text-muted-foreground"
                                  >
                                    No BOQ procurement requisitions, POs, or GRNs linked to this item yet.
                                  </TableCell>
                                </TableRow>
                              ) : (
                                procurementEvents.map((evt, idx) => (
                                  <TableRow
                                    key={`${evt.eventType}:${evt.documentId}:${idx}`}
                                  >
                                    <TableCell className="px-3 py-2 font-mono text-xs text-muted-foreground tabular-nums">
                                      {new Date(evt.date).toLocaleDateString(
                                        "en-IN",
                                      )}
                                    </TableCell>
                                    <TableCell className="px-3 py-2 text-xs font-medium uppercase">
                                      {evt.eventType}
                                    </TableCell>
                                    <TableCell className="px-3 py-2 font-mono text-xs">
                                      {evt.documentNumber}
                                      {evt.poNumber &&
                                        evt.eventType === "grn" && (
                                          <span className="ml-1 text-[11px] text-muted-foreground">
                                            ({evt.poNumber})
                                          </span>
                                        )}
                                    </TableCell>
                                    <TableCell className="px-3 py-2 text-xs text-muted-foreground">
                                      {evt.destinationType
                                        ? evt.destinationType.replace(/_/g, " ")
                                        : "—"}
                                      {evt.brandOffered
                                        ? ` · ${evt.brandOffered}`
                                        : ""}
                                    </TableCell>
                                    <TableCell className="px-3 py-2 text-right font-mono text-xs tabular-nums">
                                      {evt.eventType === "grn" ? (
                                        <div>
                                          <span>
                                            {formatQty(evt.acceptedQuantity)} acc
                                          </span>
                                          <div className="text-[10px] text-muted-foreground">
                                            of {formatQty(evt.quantity)} delv
                                          </div>
                                        </div>
                                      ) : (
                                        formatQty(evt.quantity)
                                      )}
                                    </TableCell>
                                    {showCommercialCols && (
                                      <>
                                        <TableCell className="px-3 py-2 text-xs">
                                          {evt.vendorName ?? "—"}
                                        </TableCell>
                                        <TableCell className="px-3 py-2 text-right font-mono text-xs tabular-nums">
                                          {formatInr(evt.unitRate)}
                                        </TableCell>
                                        <TableCell className="px-3 py-2 text-right font-mono text-xs tabular-nums">
                                          {formatInr(
                                            evt.lineTotal ?? evt.poTotalValue,
                                          )}
                                        </TableCell>
                                      </>
                                    )}
                                    <TableCell className="px-3 py-2 text-xs text-muted-foreground">
                                      {evt.actorName ?? "—"}
                                    </TableCell>
                                    <TableCell className="px-3 py-2 text-xs capitalize">
                                      {evt.status.replace(/_/g, " ")}
                                    </TableCell>
                                  </TableRow>
                                ))
                              )}
                            </TableBody>
                          </Table>
                        </div>
                      </section>
                    )}
                  </>
                )}
              </SheetBody>

              <SheetFooter className="sm:justify-between">
                <span className="text-xs text-muted-foreground">
                  {fulfillmentEvents.length} fulfillment ·{" "}
                  {procurementEvents.length} procurement events
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setSelectedItem(null)}
                >
                  Close
                </Button>
              </SheetFooter>
            </>
          )}
        </SheetContent>
      </Sheet>
    </>
  );
}
