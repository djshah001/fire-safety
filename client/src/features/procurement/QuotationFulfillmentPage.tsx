import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import {
  AlertTriangle,
  ArrowRight,
  Boxes,
  CheckCircle2,
  ClipboardList,
  EyeOff,
  Loader2,
  PackageCheck,
  RotateCcw,
  Search,
  ShoppingCart,
  Trash2,
  X,
} from "lucide-react";

import { currentUserQuery } from "@/api/auth";
import { getApiErrorMessage } from "@/api/client";
import {
  acceptedQuotationsQuery,
  createMir,
  createRequisitionFromFulfillmentPlan,
  fulfillmentPlanQuery,
  fulfillmentPlanQueryKeys,
  inventoryQueryKeys,
  warehousesQuery,
  type FulfillmentPlanLine,
} from "@/api/inventory";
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
  SheetBody,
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
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import {
  SEMANTIC_BADGE_CLASSES,
  SEMANTIC_DOT_CLASSES,
  type SemanticTone,
} from "../projects/projectBadgeStyles";

type EditableLineState = {
  storeIssueQty: string;
  projectAllocationQty: string;
  storeReplenishmentQty: string;
  destinationType: "warehouse" | "direct_to_site";
};

type FulfillmentFilter =
  | "all"
  | "needs_action"
  | "store_ready"
  | "shortage"
  | "requested_by_site"
  | "fulfilled";

type LineStatusMeta = {
  label: string;
  tone: SemanticTone;
};

function fmtQty(value: string | number | null | undefined) {
  const n = Number(value ?? 0);
  return Number.isNaN(n)
    ? String(value ?? "0")
    : n.toLocaleString("en-IN", { maximumFractionDigits: 4 });
}

function planLineKey(line: FulfillmentPlanLine): string {
  return line.quotationLineId ?? `var:${line.variationLineId ?? line.itemId}`;
}

function defaultRequiredByDate(): string {
  return new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
}

function derivePlanLineStatus(line: FulfillmentPlanLine): LineStatusMeta {
  const quoted = Number(line.quotedQty);
  const verified = Number(line.alreadyVerifiedAtSiteQty);
  const disputed = Number(line.disputedDeliveryQty ?? 0);
  const awaitingSite = Number(line.awaitingStockMirQty ?? 0);
  const inTransit = Number(line.inTransitFromStoreQty ?? 0);
  const openPo = Number(line.openPoProjectRemainingQty ?? 0);
  const openReq = Number(line.alreadyInRequisitionsQty ?? 0);
  const remNeed = Number(line.remainingProjectNeed);
  const suggestedMir = Number(line.suggestedStoreIssueQty);

  if (quoted > 0 && verified >= quoted) {
    return { label: "Fulfilled", tone: "success" };
  }
  if (disputed > 0) {
    return { label: "Disputed POD", tone: "danger" };
  }
  if (awaitingSite > 0 && remNeed > 0) {
    return { label: "Site Waiting · Buy", tone: "attention" };
  }
  if (awaitingSite > 0) {
    return { label: "Site Waiting · Ordered", tone: "progress" };
  }
  if (suggestedMir > 0) {
    return { label: "Ready in Store", tone: "progress" };
  }
  if (remNeed > 0) {
    return { label: "Needs Purchase", tone: "attention" };
  }
  if (inTransit > 0 || openPo > 0 || openReq > 0) {
    return { label: "Ordered / Transit", tone: "progress" };
  }
  return { label: "Covered", tone: "success" };
}

export function QuotationFulfillmentPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const { data: user } = useQuery(currentUserQuery);

  const permissions = user?.permissions ?? [];
  const isAdmin = permissions.includes("system.access.all");
  const canReadPlan =
    isAdmin ||
    permissions.includes("procurement.sourcing.read") ||
    permissions.includes("procurement.requisition.create") ||
    permissions.includes("inventory.request.create");
  const canCreateMir = isAdmin || permissions.includes("inventory.request.create");
  const canCreateRequisition =
    isAdmin || permissions.includes("procurement.requisition.create");

  const [quotationRevisionId, setQuotationRevisionId] = useState(
    searchParams.get("quotationRevisionId") ?? "",
  );
  const [selectedWarehouseId, setSelectedWarehouseId] = useState(
    searchParams.get("warehouseId") ?? "",
  );
  const [edits, setEdits] = useState<Record<string, EditableLineState>>({});
  const initializedScopeRef = useRef<string>("");

  const [search, setSearch] = useState("");
  const [activeFilter, setActiveFilter] = useState<FulfillmentFilter>("all");
  const [hideFulfilled, setHideFulfilled] = useState(false);

  const [reqSheetOpen, setReqSheetOpen] = useState(false);
  const [reqTitle, setReqTitle] = useState("");
  const [reqRequiredBy, setReqRequiredBy] = useState(defaultRequiredByDate);
  const [reqDeliveryLocation, setReqDeliveryLocation] = useState("");
  const [reqNotes, setReqNotes] = useState("");

  const acceptedQuery = useQuery(acceptedQuotationsQuery(canReadPlan));
  const warehouses = useQuery(warehousesQuery(false));

  // Auto-select single accepted quotation when none chosen yet
  useEffect(() => {
    if (
      !quotationRevisionId &&
      acceptedQuery.data &&
      acceptedQuery.data.length === 1
    ) {
      const onlyId = acceptedQuery.data[0]!.quotationRevisionId;
      setQuotationRevisionId(onlyId);
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.set("quotationRevisionId", onlyId);
          return next;
        },
        { replace: true },
      );
    }
  }, [quotationRevisionId, acceptedQuery.data, setSearchParams]);

  // Default first active central warehouse once loaded and sync URL
  useEffect(() => {
    if (!selectedWarehouseId && warehouses.data && warehouses.data.length > 0) {
      const central =
        warehouses.data.find((w) => w.warehouseType === "central_warehouse") ??
        warehouses.data[0];
      if (central) {
        setSelectedWarehouseId(central.id);
        setSearchParams(
          (prev) => {
            const next = new URLSearchParams(prev);
            next.set("warehouseId", central.id);
            return next;
          },
          { replace: true },
        );
      }
    }
  }, [selectedWarehouseId, warehouses.data, setSearchParams]);

  const planQuery = useQuery(
    fulfillmentPlanQuery(
      canReadPlan ? quotationRevisionId || undefined : undefined,
      canReadPlan ? selectedWarehouseId || undefined : undefined,
    ),
  );

  const buildDefaultEdits = (lines: FulfillmentPlanLine[]) => {
    const next: Record<string, EditableLineState> = {};
    for (const line of lines) {
      next[planLineKey(line)] = {
        storeIssueQty: line.suggestedStoreIssueQty,
        projectAllocationQty: line.projectShortageQty,
        storeReplenishmentQty: line.suggestedStoreReplenishmentQty,
        destinationType: "warehouse",
      };
    }
    return next;
  };

  // Seed edits ONLY when switching quotation/warehouse (preserve edits across background refetches)
  useEffect(() => {
    if (!planQuery.data) return;
    const scopeKey = `${planQuery.data.quotationRevisionId}:${planQuery.data.warehouseId}`;
    if (initializedScopeRef.current !== scopeKey) {
      initializedScopeRef.current = scopeKey;
      setEdits(buildDefaultEdits(planQuery.data.lines));
    }
  }, [planQuery.data]);

  const lineValidation = useMemo(() => {
    const errors = new Map<string, { mirError?: string; poError?: string }>();
    let hasError = false;
    let positiveMirLines = 0;
    let positivePoLines = 0;

    for (const line of planQuery.data?.lines ?? []) {
      const k = planLineKey(line);
      const e = edits[k];
      const mirVal = Number(e?.storeIssueQty ?? line.suggestedStoreIssueQty ?? "0");
      const projVal = Number(e?.projectAllocationQty ?? line.projectShortageQty ?? "0");
      const storeVal = Number(
        e?.storeReplenishmentQty ?? line.suggestedStoreReplenishmentQty ?? "0",
      );
      const mirCap = Number(line.mirRequestableQty ?? line.remainingProjectNeed);
      const poCap = Number(line.remainingProjectNeed);

      const lineErr: { mirError?: string; poError?: string } = {};
      if (Number.isNaN(mirVal) || mirVal < 0) {
        lineErr.mirError = "Must be ≥ 0";
      } else if (mirVal > mirCap + 1e-6) {
        lineErr.mirError = `Max MIR ${fmtQty(mirCap)}`;
      }
      if (mirVal > 0 && !lineErr.mirError) {
        positiveMirLines += 1;
      }

      if (Number.isNaN(projVal) || projVal < 0 || Number.isNaN(storeVal) || storeVal < 0) {
        lineErr.poError = "Must be ≥ 0";
      } else if (projVal > poCap + 1e-6) {
        lineErr.poError = `Max shortage ${fmtQty(poCap)}`;
      }
      if (projVal + storeVal > 0 && !lineErr.poError) {
        positivePoLines += 1;
      }

      if (lineErr.mirError || lineErr.poError) {
        hasError = true;
        errors.set(k, lineErr);
      }
    }

    return { errors, hasError, positiveMirLines, positivePoLines };
  }, [planQuery.data?.lines, edits]);

  const progressStats = useMemo(() => {
    const lines = planQuery.data?.lines ?? [];
    let quoted = 0;
    let verified = 0;
    let inTransit = 0;
    let reservedOnly = 0;
    let awaitingStock = 0;
    let openOrdered = 0;
    let coveredLines = 0;

    for (const l of lines) {
      const q = Number(l.quotedQty);
      const ver = Math.min(q, Number(l.alreadyVerifiedAtSiteQty));
      const transit = Math.max(
        0,
        Math.min(q - ver, Number(l.inTransitFromStoreQty ?? 0)),
      );
      const resv = Math.max(
        0,
        Math.min(q - ver - transit, Number(l.reservedInMirQty ?? 0)),
      );
      const waitStock = Math.max(
        0,
        Math.min(q - ver - transit - resv, Number(l.awaitingStockMirQty ?? 0)),
      );
      const ordered = Math.max(
        0,
        Math.min(
          q - ver - transit - resv,
          Number(l.openPoProjectRemainingQty ?? 0) +
            Number(l.alreadyInRequisitionsQty ?? 0),
        ),
      );
      quoted += q;
      verified += ver;
      inTransit += transit;
      reservedOnly += resv;
      awaitingStock += waitStock;
      openOrdered += ordered;
      if (
        Number(l.remainingProjectNeed) <= 0 &&
        Number(l.mirRequestableQty ?? 0) <= 0
      ) {
        coveredLines += 1;
      }
    }
    const linePct =
      lines.length > 0 ? Math.round((coveredLines / lines.length) * 100) : 0;
    const pct = (v: number) =>
      quoted > 0 ? Math.round((v / quoted) * 1000) / 10 : 0;
    const verifiedPct = pct(verified);
    const inTransitPct = pct(inTransit);
    const reservedPct = pct(reservedOnly);
    const orderedPct = pct(openOrdered);

    return {
      totalLines: lines.length,
      coveredLines,
      linePct,
      quoted,
      verified,
      inTransit,
      reservedOnly,
      awaitingStock,
      openOrdered,
      pending: Math.max(0, quoted - verified - inTransit - reservedOnly - openOrdered),
      verifiedPct,
      inTransitPct,
      reservedPct,
      orderedPct: Math.min(
        Math.max(0, 100 - verifiedPct - inTransitPct - reservedPct),
        orderedPct,
      ),
    };
  }, [planQuery.data]);

  const filterCounts = useMemo(() => {
    const lines = planQuery.data?.lines ?? [];
    let needsAction = 0;
    let storeReady = 0;
    let shortage = 0;
    let requestedBySite = 0;
    let fulfilled = 0;
    for (const l of lines) {
      const rem = Number(l.remainingProjectNeed);
      const mirCap = Number(l.mirRequestableQty ?? l.remainingProjectNeed);
      const sugMir = Number(l.suggestedStoreIssueQty);
      const siteWait = Number(l.awaitingStockMirQty ?? 0);
      if (rem > 0 || mirCap > 0 || siteWait > 0) needsAction += 1;
      if (sugMir > 0) storeReady += 1;
      if (rem > 0) shortage += 1;
      if (siteWait > 0) requestedBySite += 1;
      if (rem <= 0 && mirCap <= 0) fulfilled += 1;
    }
    return {
      all: lines.length,
      needsAction,
      storeReady,
      shortage,
      requestedBySite,
      fulfilled,
    };
  }, [planQuery.data?.lines]);

  const filteredLines = useMemo(() => {
    const lines = planQuery.data?.lines ?? [];
    const term = search.trim().toLowerCase();
    return lines.filter((l) => {
      const rem = Number(l.remainingProjectNeed);
      const mirCap = Number(l.mirRequestableQty ?? l.remainingProjectNeed);
      const sugMir = Number(l.suggestedStoreIssueQty);
      const siteWait = Number(l.awaitingStockMirQty ?? 0);
      const isFulfilled = rem <= 0 && mirCap <= 0;

      if (hideFulfilled && isFulfilled) return false;
      if (activeFilter === "needs_action" && isFulfilled && siteWait <= 0) return false;
      if (activeFilter === "store_ready" && sugMir <= 0) return false;
      if (activeFilter === "shortage" && rem <= 0) return false;
      if (activeFilter === "requested_by_site" && siteWait <= 0) return false;
      if (activeFilter === "fulfilled" && !isFulfilled) return false;

      if (!term) return true;
      return (
        l.itemCode.toLowerCase().includes(term) ||
        l.itemName.toLowerCase().includes(term) ||
        (l.brandName ?? "").toLowerCase().includes(term)
      );
    });
  }, [planQuery.data?.lines, search, activeFilter, hideFulfilled]);

  const createMirMutation = useMutation({
    mutationFn: () => {
      const plan = planQuery.data!;
      const linesToIssue = plan.lines
        .map((line) => ({
          line,
          qty: Number(edits[planLineKey(line)]?.storeIssueQty ?? "0"),
          qtyStr: edits[planLineKey(line)]?.storeIssueQty ?? "0",
        }))
        .filter((entry) => entry.qty > 0);

      if (linesToIssue.length === 0) {
        throw new Error(
          "Enter a positive Store Issue quantity for at least one line.",
        );
      }

      return createMir({
        quotationRevisionId: plan.quotationRevisionId,
        projectId: plan.projectId,
        warehouseId: plan.warehouseId,
        notes: `Fulfillment MIR for ${plan.quotationNumber}`,
        lines: linesToIssue.map(({ line, qtyStr }) => ({
          quotationLineId: line.quotationLineId,
          variationLineId: line.quotationLineId ? null : (line.variationLineId ?? null),
          itemId: line.itemId,
          brandOfferingId: line.brandOfferingId,
          unitId: line.unitId,
          requestedQty: qtyStr,
        })),
      });
    },
    onSuccess: (mir) => {
      toast.success(`Material Issue Request ${mir.mirNumber} submitted to Store!`);
      initializedScopeRef.current = "";
      void queryClient.invalidateQueries({
        queryKey: fulfillmentPlanQueryKeys.plan(quotationRevisionId, selectedWarehouseId),
      });
      void queryClient.invalidateQueries({
        queryKey: inventoryQueryKeys.materialIssueRequests(),
      });
      void queryClient.invalidateQueries({
        queryKey: inventoryQueryKeys.balances(),
      });
      void queryClient.invalidateQueries({ queryKey: ["projects"] });
    },
    onError: (err) => {
      toast.error(
        getApiErrorMessage(err, "Failed to submit Material Issue Request."),
      );
    },
  });

  const createReqMutation = useMutation({
    mutationFn: () => {
      const plan = planQuery.data!;
      const reqLines = plan.lines
        .map((line) => {
          const e = edits[planLineKey(line)];
          const proj = Number(e?.projectAllocationQty ?? "0");
          const store = Number(e?.storeReplenishmentQty ?? "0");
          const dest = e?.destinationType ?? "warehouse";
          if (proj + store <= 0) return null;
          return {
            quotationLineId: line.quotationLineId,
            variationLineId: line.quotationLineId ? null : (line.variationLineId ?? null),
            projectAllocationQty: Number(e?.projectAllocationQty ?? "0").toFixed(4),
            storeReplenishmentQty:
              dest === "direct_to_site"
                ? "0.0000"
                : Number(e?.storeReplenishmentQty ?? "0").toFixed(4),
            destinationType: dest,
          };
        })
        .filter((item): item is NonNullable<typeof item> => Boolean(item));

      if (reqLines.length === 0) {
        throw new Error(
          "Enter a positive Project Shortage or Store Replenishment quantity for at least one line.",
        );
      }

      return createRequisitionFromFulfillmentPlan({
        quotationRevisionId: plan.quotationRevisionId,
        projectId: plan.projectId,
        title: reqTitle.trim() || undefined,
        requiredBy: reqRequiredBy || undefined,
        deliveryLocation: reqDeliveryLocation.trim() || undefined,
        notes: reqNotes.trim() || undefined,
        lines: reqLines,
      });
    },
    onSuccess: (res) => {
      toast.success(`Requisition ${res.requisitionNumber} created!`);
      initializedScopeRef.current = "";
      setReqSheetOpen(false);
      void queryClient.invalidateQueries({
        queryKey: fulfillmentPlanQueryKeys.plan(quotationRevisionId, selectedWarehouseId),
      });
      void queryClient.invalidateQueries({
        queryKey: ["procurement", "requisitions"],
      });
      void queryClient.invalidateQueries({ queryKey: ["projects"] });
      navigate(`/procurement/requisitions/${res.requisitionId}`);
    },
    onError: (err) => {
      toast.error(
        getApiErrorMessage(err, "Failed to create fulfillment requisition."),
      );
    },
  });

  const updateLineEdit = (
    line: FulfillmentPlanLine,
    patch: Partial<EditableLineState>,
  ) => {
    const k = planLineKey(line);
    setEdits((prev) => {
      const current = prev[k] ?? {
        storeIssueQty: line.suggestedStoreIssueQty,
        projectAllocationQty: line.projectShortageQty,
        storeReplenishmentQty: line.suggestedStoreReplenishmentQty,
        destinationType: "warehouse" as const,
      };
      const next = { ...current, ...patch };
      if (next.destinationType === "direct_to_site") {
        next.storeReplenishmentQty = "0.0000";
      }
      return { ...prev, [k]: next };
    });
  };

  function openRequisitionSheet() {
    if (!planQuery.data) return;
    setReqTitle(`${planQuery.data.quotationNumber} · ${planQuery.data.projectNumber} Fulfillment`);
    setReqRequiredBy(defaultRequiredByDate());
    setReqDeliveryLocation(`${planQuery.data.warehouseName} / ${planQuery.data.projectTitle}`);
    setReqNotes("");
    setReqSheetOpen(true);
  }

  function applyBulkDeliveryMode(mode: "warehouse" | "direct_to_site") {
    if (!planQuery.data) return;
    setEdits((prev) => {
      const next = { ...prev };
      for (const line of planQuery.data!.lines) {
        const k = planLineKey(line);
        const cur = next[k] ?? {
          storeIssueQty: line.suggestedStoreIssueQty,
          projectAllocationQty: line.projectShortageQty,
          storeReplenishmentQty: line.suggestedStoreReplenishmentQty,
          destinationType: "warehouse" as const,
        };
        next[k] = {
          ...cur,
          destinationType: mode,
          storeReplenishmentQty:
            mode === "direct_to_site" ? "0.0000" : cur.storeReplenishmentQty,
        };
      }
      return next;
    });
  }

  function zeroAllColumn(target: "mir" | "po") {
    if (!planQuery.data) return;
    setEdits((prev) => {
      const next = { ...prev };
      for (const line of planQuery.data!.lines) {
        const k = planLineKey(line);
        const cur = next[k] ?? {
          storeIssueQty: line.suggestedStoreIssueQty,
          projectAllocationQty: line.projectShortageQty,
          storeReplenishmentQty: line.suggestedStoreReplenishmentQty,
          destinationType: "warehouse" as const,
        };
        next[k] =
          target === "mir"
            ? { ...cur, storeIssueQty: "0" }
            : { ...cur, projectAllocationQty: "0", storeReplenishmentQty: "0" };
      }
      return next;
    });
  }

  const reqPreviewLines = useMemo(() => {
    return (planQuery.data?.lines ?? [])
      .map((line) => {
        const e = edits[planLineKey(line)];
        const proj = Number(e?.projectAllocationQty ?? 0);
        const dest = e?.destinationType ?? "warehouse";
        const store = dest === "direct_to_site" ? 0 : Number(e?.storeReplenishmentQty ?? 0);
        const total = proj + store;
        return total > 0
          ? { line, proj, store, dest, total }
          : null;
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));
  }, [planQuery.data?.lines, edits]);

  if (!canReadPlan) {
    return (
      <main className="mx-auto max-w-4xl p-6">
        <Alert variant="destructive">
          <AlertTitle>Access restricted</AlertTitle>
          <AlertDescription>
            Quotation fulfillment planning requires Purchase, Store Request, or Administrator permissions.
          </AlertDescription>
        </Alert>
      </main>
    );
  }

  return (
    <main className="mx-auto w-full max-w-[1800px] space-y-6 p-4 sm:p-6 lg:p-8">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-primary">
            Procurement · Store & PO Alignment
          </p>
          <h1 className="mt-1 flex items-center gap-2 text-2xl font-bold tracking-tight">
            <ShoppingCart className="h-6 w-6 text-primary" />
            Quotation Fulfillment Planner
          </h1>
          <p className="text-sm text-muted-foreground">
            Reconcile Accepted Quotation lines against Store free stock, open requisitions, active POs, and site deliveries.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button asChild variant="outline" size="sm">
            <Link to="/inventory">
              <Boxes className="mr-1.5 h-4 w-4" />
              Store Stock & MIR Queue
            </Link>
          </Button>
          {canCreateRequisition && (
            <Button asChild variant="outline" size="sm">
              <Link to="/procurement/requisitions">
                <ClipboardList className="mr-1.5 h-4 w-4" />
                Requisitions
              </Link>
            </Button>
          )}
        </div>
      </div>

      {/* Selector Bar */}
      <Card>
        <CardContent className="grid gap-4 p-4 md:grid-cols-2">
          <div className="space-y-1.5">
            <Label className="text-xs font-semibold">Accepted Quotation Revision *</Label>
            <SearchableSelect
              value={quotationRevisionId}
              onValueChange={(value) => {
                setQuotationRevisionId(value);
                setSearchParams(
                  (prev) => {
                    const next = new URLSearchParams(prev);
                    next.set("quotationRevisionId", value);
                    return next;
                  },
                  { replace: true },
                );
              }}
              options={(acceptedQuery.data ?? []).map((q) => ({
                value: q.quotationRevisionId,
                label: `${q.quotationNumber} R${q.revisionNumber} · ${q.projectNumber} (${q.projectTitle})`,
              }))}
              placeholder="Choose an accepted quotation & started project..."
              searchPlaceholder="Search quotation or project..."
              emptyText="No accepted quotations with started projects found."
            />
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs font-semibold">Source Warehouse *</Label>
            <SearchableSelect
              value={selectedWarehouseId}
              onValueChange={(value) => {
                setSelectedWarehouseId(value);
                setSearchParams(
                  (prev) => {
                    const next = new URLSearchParams(prev);
                    next.set("warehouseId", value);
                    return next;
                  },
                  { replace: true },
                );
              }}
              options={(warehouses.data ?? []).map((wh) => ({
                value: wh.id,
                label: `${wh.code} - ${wh.name}`,
              }))}
              placeholder="Select store warehouse..."
              searchPlaceholder="Search warehouses..."
            />
          </div>
        </CardContent>
      </Card>

      {planQuery.isError && (
        <Alert variant="destructive">
          <AlertTitle>Unable to load fulfillment plan</AlertTitle>
          <AlertDescription>
            {getApiErrorMessage(
              planQuery.error,
              "Check warehouse selection and quotation state.",
            )}
          </AlertDescription>
        </Alert>
      )}

      {planQuery.isPending && quotationRevisionId && selectedWarehouseId && (
        <Card>
          <CardContent className="flex items-center justify-center py-12 text-sm text-muted-foreground">
            <Loader2 className="mr-2 h-5 w-5 animate-spin" />
            Computing brand-exact stock availability, open requisitions, and PO shortages...
          </CardContent>
        </Card>
      )}

      {planQuery.data && (
        <>
          {filterCounts.requestedBySite > 0 && (
            <Alert className="border-amber-500/40 bg-amber-500/5">
              <AlertTriangle className="h-4 w-4 text-amber-600" />
              <AlertTitle className="text-xs font-semibold">
                Site Demand Waiting on Stock ({filterCounts.requestedBySite}{" "}
                {filterCounts.requestedBySite === 1 ? "line" : "lines"} with MIR Awaiting Stock)
              </AlertTitle>
              <AlertDescription className="text-xs text-muted-foreground">
                Rows tagged <strong className="text-foreground">Requested by Site</strong> already have an active{" "}
                <code>awaiting_stock</code> MIR raised by Site. Purchase only the shown shortage without raising duplicate MIRs—posting the GRN FIFO-unlocks those waiting MIRs automatically.
              </AlertDescription>
            </Alert>
          )}

          {/* Progress Tracker */}
          <Card>
            <CardHeader className="pb-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle className="text-base">
                    Project Fulfillment Tracker — {planQuery.data.projectNumber} ·{" "}
                    {planQuery.data.projectTitle}
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Quotation {planQuery.data.quotationNumber} · Checking store stock in{" "}
                    {planQuery.data.warehouseName} ·{" "}
                    <span className="font-medium text-foreground">
                      {progressStats.coveredLines} / {progressStats.totalLines} lines covered ({progressStats.linePct}%)
                    </span>
                  </CardDescription>
                </div>
                <Button asChild size="sm" variant="outline">
                  <Link to={`/projects/${planQuery.data.projectId}?tab=materials`}>
                    BOQ Material Status & PODs
                    <ArrowRight className="ml-1.5 h-3.5 w-3.5" />
                  </Link>
                </Button>
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex h-3 w-full overflow-hidden rounded-full bg-muted">
                {progressStats.verifiedPct > 0 && (
                  <div
                    className="bg-emerald-500 transition-all"
                    style={{ width: `${progressStats.verifiedPct}%` }}
                    title={`Verified at Site: ${progressStats.verifiedPct}%`}
                  />
                )}
                {progressStats.inTransitPct > 0 && (
                  <div
                    className="bg-blue-500 transition-all"
                    style={{ width: `${progressStats.inTransitPct}%` }}
                    title={`Dispatched (In-Transit): ${progressStats.inTransitPct}%`}
                  />
                )}
                {progressStats.reservedPct > 0 && (
                  <div
                    className="bg-amber-500 transition-all"
                    style={{ width: `${progressStats.reservedPct}%` }}
                    title={`Reserved in Store (MIR): ${progressStats.reservedPct}%`}
                  />
                )}
                {progressStats.orderedPct > 0 && (
                  <div
                    className="bg-violet-500/80 transition-all"
                    style={{ width: `${progressStats.orderedPct}%` }}
                    title={`Open PO / Requisitioned: ${progressStats.orderedPct}%`}
                  />
                )}
              </div>
              <div className="flex flex-wrap gap-4 text-xs text-muted-foreground">
                <span className="flex items-center gap-1.5">
                  <span className="size-2.5 rounded-full bg-emerald-500" />
                  Delivered (Net):{" "}
                  <strong className="font-mono text-foreground">{fmtQty(progressStats.verified)}</strong>
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="size-2.5 rounded-full bg-blue-500" />
                  In Transit:{" "}
                  <strong className="font-mono text-foreground">{fmtQty(progressStats.inTransit)}</strong>
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="size-2.5 rounded-full bg-amber-500" />
                  Reserved in Store:{" "}
                  <strong className="font-mono text-foreground">{fmtQty(progressStats.reservedOnly)}</strong>
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="size-2.5 rounded-full bg-violet-500/80" />
                  Open PO / Req:{" "}
                  <strong className="font-mono text-foreground">{fmtQty(progressStats.openOrdered)}</strong>
                </span>
                {progressStats.awaitingStock > 0 && (
                  <span className="flex items-center gap-1.5">
                    <span className="size-2.5 rounded-full bg-orange-500" />
                    Site Waiting (Stock):{" "}
                    <strong className="font-mono text-foreground">{fmtQty(progressStats.awaitingStock)}</strong>
                  </span>
                )}
                <span className="flex items-center gap-1.5">
                  <span className="size-2.5 rounded-full bg-muted-foreground/40" />
                  Unprocured Need:{" "}
                  <strong className="font-mono text-foreground">{fmtQty(progressStats.pending)}</strong>
                </span>
              </div>
            </CardContent>
          </Card>

          {/* Line-by-Line Matrix Card with Filters & Bulk Actions */}
          <Card className="overflow-hidden">
            <div className="space-y-3 border-b border-border bg-card/80 p-4">
              {/* Filter Chips */}
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    ["all", "All Lines", filterCounts.all],
                    ["needs_action", "Needs Action", filterCounts.needsAction],
                    ["store_ready", "Ready in Store", filterCounts.storeReady],
                    ...(canCreateRequisition
                      ? ([["shortage", "Shortage (PO)", filterCounts.shortage]] as const)
                      : ([] as const)),
                    ["requested_by_site", "Requested by Site", filterCounts.requestedBySite],
                    ["fulfilled", "Fulfilled", filterCounts.fulfilled],
                  ] as const
                ).map(([key, label, count]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => {
                      setActiveFilter(key);
                      if (key === "fulfilled" && hideFulfilled) {
                        setHideFulfilled(false);
                      }
                    }}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors",
                      activeFilter === key
                        ? "border-primary/40 bg-primary/10 text-primary"
                        : "border-border bg-background/60 text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                      count === 0 && activeFilter !== key && "opacity-60",
                    )}
                  >
                    {label}
                    <span className="font-mono text-[11px] tabular-nums">{count}</span>
                  </button>
                ))}
              </div>

              {/* Search + Bulk Helpers */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative w-64 max-w-full">
                    <Search className="pointer-events-none absolute top-2 left-2.5 size-3.5 text-muted-foreground" />
                    <Input
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Filter item code, name, brand..."
                      className="h-8 pr-7 pl-8 text-xs"
                    />
                    {search && (
                      <button
                        type="button"
                        onClick={() => setSearch("")}
                        className="absolute top-2 right-2 text-muted-foreground hover:text-foreground"
                        aria-label="Clear search"
                      >
                        <X className="size-3.5" />
                      </button>
                    )}
                  </div>

                  <Button
                    type="button"
                    size="sm"
                    variant={hideFulfilled ? "secondary" : "outline"}
                    className={cn(
                      "h-8 gap-1.5 text-xs",
                      hideFulfilled && "border-primary/40 bg-primary/10 text-primary",
                    )}
                    onClick={() => {
                      setHideFulfilled((prev) => !prev);
                      if (!hideFulfilled && activeFilter === "fulfilled") {
                        setActiveFilter("all");
                      }
                    }}
                  >
                    <EyeOff className="size-3.5" />
                    Hide Fulfilled
                  </Button>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-8 gap-1.5 text-xs"
                    onClick={() =>
                      setEdits(buildDefaultEdits(planQuery.data!.lines))
                    }
                  >
                    <RotateCcw className="size-3.5" />
                    Reset Suggested
                  </Button>
                  {canCreateMir && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-8 gap-1 text-xs text-muted-foreground"
                      onClick={() => zeroAllColumn("mir")}
                    >
                      <Trash2 className="size-3" />
                      Clear MIR
                    </Button>
                  )}
                  {canCreateRequisition && (
                    <>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-8 gap-1 text-xs text-muted-foreground"
                        onClick={() => zeroAllColumn("po")}
                      >
                        <Trash2 className="size-3" />
                        Clear PO
                      </Button>
                      <Select
                        onValueChange={(v) =>
                          applyBulkDeliveryMode(v as "warehouse" | "direct_to_site")
                        }
                      >
                        <SelectTrigger className="h-8 w-44 text-xs">
                          <SelectValue placeholder="Bulk Delivery Mode..." />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="warehouse">
                            All → To Warehouse
                          </SelectItem>
                          <SelectItem value="direct_to_site">
                            All → Direct to Site
                          </SelectItem>
                        </SelectContent>
                      </Select>
                    </>
                  )}
                </div>
              </div>
            </div>

            <CardContent className="p-0">
              <div className="max-h-[620px] overflow-auto">
                <Table>
                  <TableHeader className="sticky top-0 z-10 border-b border-border bg-muted/90 backdrop-blur-xs">
                    <TableRow className="hover:bg-transparent">
                      <TableHead className="min-w-[220px]">Item & Make</TableHead>
                      <TableHead className="text-right">Quoted / Covered</TableHead>
                      <TableHead className="text-right">Free Stock</TableHead>
                      <TableHead className="text-right">Incoming Store PO</TableHead>
                      <TableHead className="text-right">Rem. Need</TableHead>
                      <TableHead className="min-w-[130px] text-right">
                        Issue from Store (MIR)
                      </TableHead>
                      {canCreateRequisition && (
                        <>
                          <TableHead className="min-w-[130px] text-right">
                            PO: Project Shortage
                          </TableHead>
                          <TableHead className="min-w-[130px] text-right">
                            PO: Store Max Replen.
                          </TableHead>
                          <TableHead className="min-w-[135px]">Delivery Mode</TableHead>
                          <TableHead className="text-right">Total PO Qty</TableHead>
                        </>
                      )}
                      <TableHead className="min-w-[130px]">Status</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredLines.length === 0 ? (
                      <TableRow>
                        <TableCell
                          colSpan={canCreateRequisition ? 11 : 7}
                          className="py-10 text-center text-xs text-muted-foreground"
                        >
                          No quotation lines match the current filter.
                        </TableCell>
                      </TableRow>
                    ) : (
                      filteredLines.map((line) => {
                        const rowKey = planLineKey(line);
                        const e = edits[rowKey];
                        const dest = e?.destinationType ?? "warehouse";
                        const issueVal =
                          e?.storeIssueQty ?? line.suggestedStoreIssueQty;
                        const projVal =
                          e?.projectAllocationQty ?? line.projectShortageQty;
                        const replenVal =
                          dest === "direct_to_site"
                            ? "0"
                            : (e?.storeReplenishmentQty ??
                              line.suggestedStoreReplenishmentQty);
                        const totalPo = Number(projVal || 0) + Number(replenVal || 0);
                        const isLowStock =
                          Number(line.minStock) > 0 &&
                          Number(line.freeAvailable) +
                            Number(line.incomingStoreOpenPoQty) <
                            Number(line.minStock);
                        const err = lineValidation.errors.get(rowKey);
                        const statusMeta = derivePlanLineStatus(line);
                        const mirCap = Number(
                          line.mirRequestableQty ?? line.remainingProjectNeed,
                        );
                        const remNeed = Number(line.remainingProjectNeed);

                        return (
                          <TableRow key={rowKey}>
                            <TableCell>
                              <div className="space-y-0.5">
                                <span className="block font-mono text-xs font-semibold">
                                  {line.itemCode}
                                </span>
                                <span className="text-xs font-medium">
                                  {line.itemName}
                                </span>
                                <div className="flex flex-wrap items-center gap-1">
                                  <Badge variant="outline" className="text-[10px]">
                                    {line.brandName ?? "Generic"}
                                  </Badge>
                                  {line.isVariationOnly && (
                                    <Badge variant="secondary" className="text-[10px]">
                                      Added via Variation
                                    </Badge>
                                  )}
                                  {isLowStock && (
                                    <Badge className="gap-0.5 bg-red-100 text-[10px] text-red-800 dark:bg-red-950 dark:text-red-300">
                                      <AlertTriangle className="h-2.5 w-2.5" />
                                      Below Min ({fmtQty(line.minStock)})
                                    </Badge>
                                  )}
                                </div>
                              </div>
                            </TableCell>
                            <TableCell className="text-right font-mono text-xs tabular-nums">
                              <div className="font-medium">
                                {fmtQty(line.quotedQty)} {line.unitSymbol}
                              </div>
                              {Number(line.variationApprovedQty ?? 0) !== 0 && (
                                <span className="block text-[10px] text-muted-foreground">
                                  {fmtQty(line.baseQuotedQty ?? "0")}{" "}
                                  {Number(line.variationApprovedQty) > 0 ? "+" : ""}
                                  {fmtQty(line.variationApprovedQty ?? "0")} Var
                                </span>
                              )}
                              {Number(line.alreadyVerifiedAtSiteQty) > 0 && (
                                <span className="block text-[10px] text-emerald-700 dark:text-emerald-400">
                                  Delv: {fmtQty(line.alreadyVerifiedAtSiteQty)}
                                </span>
                              )}
                              {Number(line.awaitingStockMirQty ?? 0) > 0 && (
                                <Badge className="mt-0.5 border-amber-500/30 bg-amber-500/15 text-[10px] font-medium text-amber-800 dark:text-amber-300">
                                  Requested by Site:{" "}
                                  {fmtQty(line.awaitingStockMirQty ?? "0")}
                                </Badge>
                              )}
                              {Number(line.inTransitFromStoreQty ?? 0) > 0 && (
                                <span className="block text-[10px] text-blue-600 dark:text-blue-400">
                                  Transit: {fmtQty(line.inTransitFromStoreQty)}
                                </span>
                              )}
                              {Number(line.openPoProjectRemainingQty ?? 0) > 0 && (
                                <span className="block text-[10px] text-muted-foreground">
                                  Open PO: {fmtQty(line.openPoProjectRemainingQty)}
                                </span>
                              )}
                              {Number(line.alreadyInRequisitionsQty ?? 0) > 0 && (
                                <span className="block text-[10px] text-muted-foreground">
                                  Open Req: {fmtQty(line.alreadyInRequisitionsQty)}
                                </span>
                              )}
                            </TableCell>
                            <TableCell className="text-right font-mono text-xs tabular-nums">
                              <span
                                className={cn(
                                  "block font-semibold",
                                  Number(line.freeAvailable) > 0
                                    ? "text-emerald-700 dark:text-emerald-400"
                                    : "text-muted-foreground",
                                )}
                              >
                                {fmtQty(line.freeAvailable)}
                              </span>
                              <span className="text-[10px] text-muted-foreground">
                                OH {fmtQty(line.warehouseOnHand)} / Res{" "}
                                {fmtQty(line.warehouseReserved)}
                              </span>
                            </TableCell>
                            <TableCell className="text-right font-mono text-xs text-muted-foreground tabular-nums">
                              {fmtQty(line.incomingStoreOpenPoQty)}
                              {Number(line.maxStock) > 0 && (
                                <span className="block text-[10px]">
                                  Max: {fmtQty(line.maxStock)}
                                </span>
                              )}
                            </TableCell>
                            <TableCell className="text-right font-mono text-xs tabular-nums">
                              <span
                                className={cn(
                                  "block font-semibold",
                                  remNeed > 0
                                    ? "text-foreground"
                                    : "text-muted-foreground",
                                )}
                              >
                                {fmtQty(line.remainingProjectNeed)}
                              </span>
                              {Math.abs(mirCap - remNeed) > 0.0001 && (
                                <span className="block text-[10px] text-muted-foreground">
                                  MIR Cap: {fmtQty(mirCap)}
                                </span>
                              )}
                            </TableCell>
                            <TableCell className="text-right">
                              <div className="space-y-1">
                                <Input
                                  type="number"
                                  min="0"
                                  step="0.0001"
                                  disabled={!canCreateMir || mirCap <= 0}
                                  className={cn(
                                    "h-8 text-right font-mono text-xs",
                                    err?.mirError &&
                                      "border-destructive focus-visible:ring-destructive",
                                  )}
                                  value={issueVal}
                                  onChange={(ev) =>
                                    updateLineEdit(line, {
                                      storeIssueQty: ev.target.value,
                                    })
                                  }
                                />
                                {err?.mirError && (
                                  <span className="block text-[10px] font-medium text-destructive">
                                    {err.mirError}
                                  </span>
                                )}
                              </div>
                            </TableCell>
                            {canCreateRequisition && (
                              <>
                                <TableCell className="text-right">
                                  <div className="space-y-1">
                                    <Input
                                      type="number"
                                      min="0"
                                      step="0.0001"
                                      disabled={!canCreateRequisition || remNeed <= 0}
                                      className={cn(
                                        "h-8 text-right font-mono text-xs",
                                        err?.poError &&
                                          "border-destructive focus-visible:ring-destructive",
                                      )}
                                      value={projVal}
                                      onChange={(ev) =>
                                        updateLineEdit(line, {
                                          projectAllocationQty: ev.target.value,
                                        })
                                      }
                                    />
                                    {err?.poError && (
                                      <span className="block text-[10px] font-medium text-destructive">
                                        {err.poError}
                                      </span>
                                    )}
                                  </div>
                                </TableCell>
                                <TableCell className="text-right">
                                  <Input
                                    type="number"
                                    min="0"
                                    step="0.0001"
                                    disabled={
                                      !canCreateRequisition || dest === "direct_to_site"
                                    }
                                    title={
                                      dest === "direct_to_site"
                                        ? "Store replenishment is disabled for Direct to Site delivery"
                                        : undefined
                                    }
                                    className="h-8 text-right font-mono text-xs"
                                    value={replenVal}
                                    onChange={(ev) =>
                                      updateLineEdit(line, {
                                        storeReplenishmentQty: ev.target.value,
                                      })
                                    }
                                  />
                                </TableCell>
                                <TableCell>
                                  <Select
                                    value={dest}
                                    disabled={!canCreateRequisition}
                                    onValueChange={(v) =>
                                      updateLineEdit(line, {
                                        destinationType: v as
                                          | "warehouse"
                                          | "direct_to_site",
                                      })
                                    }
                                  >
                                    <SelectTrigger className="h-8 text-xs">
                                      <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                      <SelectItem value="warehouse">To Warehouse</SelectItem>
                                      <SelectItem value="direct_to_site">
                                        Direct to Site
                                      </SelectItem>
                                    </SelectContent>
                                  </Select>
                                </TableCell>
                                <TableCell className="text-right font-mono text-xs font-bold tabular-nums">
                                  {fmtQty(totalPo)} {line.unitSymbol}
                                </TableCell>
                              </>
                            )}
                            <TableCell>
                              <Badge
                                variant="outline"
                                className={cn(
                                  "gap-1.5 px-2 py-0.5 text-[11px] font-medium whitespace-nowrap",
                                  SEMANTIC_BADGE_CLASSES[statusMeta.tone],
                                )}
                              >
                                <span
                                  className={cn(
                                    "size-1.5 rounded-full",
                                    SEMANTIC_DOT_CLASSES[statusMeta.tone],
                                  )}
                                />
                                {statusMeta.label}
                              </Badge>
                            </TableCell>
                          </TableRow>
                        );
                      })
                    )}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>

          {/* Actions Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-muted-foreground">
              Showing {filteredLines.length} of {planQuery.data.lines.length} BOQ lines
              {lineValidation.hasError && (
                <span className="ml-2 font-medium text-destructive">
                  · Fix highlighted quantity limits before submitting
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-3">
              {canCreateMir && (
                <Button
                  variant="outline"
                  disabled={
                    createMirMutation.isPending ||
                    lineValidation.hasError ||
                    lineValidation.positiveMirLines === 0
                  }
                  onClick={() => createMirMutation.mutate()}
                  className="gap-2"
                >
                  {createMirMutation.isPending ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <PackageCheck className="h-4 w-4 text-emerald-600" />
                  )}
                  Request Available from Store (MIR) ({lineValidation.positiveMirLines})
                </Button>
              )}
              {canCreateRequisition && (
                <Button
                  disabled={
                    createReqMutation.isPending ||
                    lineValidation.hasError ||
                    lineValidation.positivePoLines === 0
                  }
                  onClick={openRequisitionSheet}
                  className="gap-2"
                >
                  {createReqMutation.isPending ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <ShoppingCart className="h-4 w-4" />
                  )}
                  Create Requisition ({lineValidation.positivePoLines} lines)
                </Button>
              )}
            </div>
          </div>

          {/* Review & Confirm Requisition Sheet */}
          <Sheet open={reqSheetOpen} onOpenChange={setReqSheetOpen}>
            <SheetContent size="xl">
              <SheetHeader>
                <SheetTitle className="flex items-center gap-2 text-base">
                  <ShoppingCart className="size-4 text-primary" />
                  Review & Create Fulfillment Requisition
                </SheetTitle>
                <SheetDescription>
                  {planQuery.data.quotationNumber} · {planQuery.data.projectNumber} (
                  {reqPreviewLines.length}{" "}
                  {reqPreviewLines.length === 1 ? "line" : "lines"} selected)
                </SheetDescription>
              </SheetHeader>

              <SheetBody className="space-y-5">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5 sm:col-span-2">
                    <Label htmlFor="req-title" className="text-xs font-semibold">
                      Requisition Title *
                    </Label>
                    <Input
                      id="req-title"
                      value={reqTitle}
                      onChange={(e) => setReqTitle(e.target.value)}
                      placeholder="Shortage & stock replenishment title..."
                      className="h-9 text-sm"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="req-date" className="text-xs font-semibold">
                      Required By *
                    </Label>
                    <Input
                      id="req-date"
                      type="date"
                      value={reqRequiredBy}
                      onChange={(e) => setReqRequiredBy(e.target.value)}
                      className="h-9 text-sm"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="req-loc" className="text-xs font-semibold">
                      Delivery Location *
                    </Label>
                    <Input
                      id="req-loc"
                      value={reqDeliveryLocation}
                      onChange={(e) => setReqDeliveryLocation(e.target.value)}
                      placeholder="Warehouse or project site address..."
                      className="h-9 text-sm"
                    />
                  </div>
                  <div className="space-y-1.5 sm:col-span-2">
                    <Label htmlFor="req-notes" className="text-xs font-semibold">
                      Notes for Purchase Team
                    </Label>
                    <Textarea
                      id="req-notes"
                      rows={2}
                      value={reqNotes}
                      onChange={(e) => setReqNotes(e.target.value)}
                      placeholder="Optional delivery schedule or priority notes..."
                      className="text-sm"
                    />
                  </div>
                </div>

                <div className="overflow-x-auto rounded-md border border-border">
                  <Table>
                    <TableHeader className="bg-muted/40">
                      <TableRow>
                        <TableHead className="px-3 py-2 text-xs">Item</TableHead>
                        <TableHead className="px-3 py-2 text-right text-xs">
                          Project Shortage
                        </TableHead>
                        <TableHead className="px-3 py-2 text-right text-xs">
                          Store Replen.
                        </TableHead>
                        <TableHead className="px-3 py-2 text-xs">Delivery</TableHead>
                        <TableHead className="px-3 py-2 text-right text-xs">
                          Total
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {reqPreviewLines.map(({ line, proj, store, dest, total }) => (
                        <TableRow key={planLineKey(line)}>
                          <TableCell className="px-3 py-2 text-xs">
                            <span className="font-mono font-semibold">
                              {line.itemCode}
                            </span>{" "}
                            · {line.itemName}
                          </TableCell>
                          <TableCell className="px-3 py-2 text-right font-mono text-xs tabular-nums">
                            {fmtQty(proj)}
                          </TableCell>
                          <TableCell className="px-3 py-2 text-right font-mono text-xs tabular-nums">
                            {fmtQty(store)}
                          </TableCell>
                          <TableCell className="px-3 py-2 text-xs capitalize">
                            {dest === "direct_to_site" ? "Direct to Site" : "Warehouse"}
                          </TableCell>
                          <TableCell className="px-3 py-2 text-right font-mono text-xs font-semibold tabular-nums">
                            {fmtQty(total)} {line.unitSymbol}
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
                  onClick={() => setReqSheetOpen(false)}
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  disabled={
                    createReqMutation.isPending ||
                    reqTitle.trim().length < 2 ||
                    reqDeliveryLocation.trim().length < 3 ||
                    !reqRequiredBy
                  }
                  onClick={() => createReqMutation.mutate()}
                  className="gap-1.5"
                >
                  {createReqMutation.isPending ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="size-4" />
                  )}
                  Confirm & Create Requisition
                </Button>
              </SheetFooter>
            </SheetContent>
          </Sheet>
        </>
      )}
    </main>
  );
}
