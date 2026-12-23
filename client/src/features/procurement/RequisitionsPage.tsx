import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertTriangle,
  ClipboardList,
  Copy,
  Loader2,
  MessageSquare,
  Package,
  Plus,
  RotateCcw,
  ShoppingCart,
  TrendingUp,
} from "lucide-react";
import { useMemo, useState } from "react";
import {
  useNavigate,
  useOutletContext,
  useSearchParams,
  Link,
} from "react-router-dom";
import { toast } from "sonner";
import type { CurrentUser } from "@/api/auth";
import { getApiErrorMessage } from "@/api/client";
import {
  createRequisitionFromConsumableMir,
  createRequisitionFromSrr,
  inventoryQueryKeys,
  replenishmentRequestsQuery,
  siteConsumableShortagesQuery,
} from "@/api/inventory";
import {
  procurementRequisitionsQuery,
  type ProcurementRequisition,
  type RequisitionStatus,
} from "@/api/procurement";
import { priceInquiriesQuery } from "@/api/priceInquiry";
import {
  buildRfqInquiryMessage,
  buildWhatsAppInquiryUrl,
  copyTextWithFallback,
} from "@/lib/rfqInquiryMessage";
import { CreateRequisitionSheet } from "./CreateRequisitionSheet";
import { PriceInquirySheet } from "./PriceInquirySheet";
import { PriceComparisonSheet } from "./PriceComparisonSheet";
import {
  ListToolbar,
  type ActiveFilterChip,
} from "@/components/data-table/ListToolbar";
import {
  ServerDataTable,
  type ServerColumn,
} from "@/components/data-table/ServerDataTable";
import { StatusBadge } from "@/components/data-table/StatusBadge";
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
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  FLOATING_BAR,
  STAGGER_CONTAINER,
  STAGGER_ITEM,
  TRANSITION_FAST,
} from "@/lib/motion";

type Sort =
  | "requisitionNumber"
  | "title"
  | "status"
  | "requiredBy"
  | "updatedAt";
const statuses: RequisitionStatus[] = ["pending_approval", "open", "sourcing", "selected"];
type ProcurementTab =
  | "requisitions"
  | "replenishment"
  | "consumable-shortages"
  | "inquiries";

export function RequisitionsPage() {
  const { user } = useOutletContext<{ user: CurrentUser }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [creating, setCreating] = useState(false);
  const [priceInquiryOpen, setPriceInquiryOpen] = useState(false);
  const [comparisonInquiryId, setComparisonInquiryId] = useState<string | null>(
    null,
  );
  const canCreate = user.permissions.includes("procurement.requisition.create");
  const canReadStock =
    user.permissions.includes("system.access.all") ||
    user.permissions.includes("inventory.stock.read");
  const canReadShortages =
    user.permissions.includes("system.access.all") ||
    user.permissions.includes("procurement.sourcing.read") ||
    user.permissions.includes("procurement.requisition.create");

  const rawTab = params.get("tab") ?? "requisitions";
  const activeTab: ProcurementTab =
    rawTab === "replenishment" && canReadStock
      ? "replenishment"
      : rawTab === "consumable-shortages" && canReadShortages
        ? "consumable-shortages"
        : rawTab === "inquiries"
          ? "inquiries"
          : "requisitions";

  const search = params.get("search") ?? "";
  const status = statuses.includes(params.get("status") as RequisitionStatus)
    ? (params.get("status") as RequisitionStatus)
    : undefined;
  const page = Math.max(1, Number(params.get("page")) || 1);
  const pageSize = [10, 20, 50, 100].includes(Number(params.get("pageSize")))
    ? Number(params.get("pageSize"))
    : 20;
  const sort = (
    [
      "requisitionNumber",
      "title",
      "status",
      "requiredBy",
      "updatedAt",
    ].includes(params.get("sort") ?? "")
      ? params.get("sort")
      : "updatedAt"
  ) as Sort;
  const direction = params.get("direction") === "asc" ? "asc" : "desc";
  const query = useQuery(
    procurementRequisitionsQuery({
      search: search || undefined,
      status,
      page,
      pageSize,
      sort,
      direction,
    }),
  );
  const inquiriesQuery = useQuery({
    ...priceInquiriesQuery({ pageSize: 10 }),
    enabled: activeTab === "inquiries",
  });
  const srrQuery = useQuery(
    replenishmentRequestsQuery(
      { status: "open" },
      canReadStock && activeTab === "replenishment",
    ),
  );
  const consumableShortagesQuery = useQuery(
    siteConsumableShortagesQuery(canReadShortages),
  );
  const [convertingMirId, setConvertingMirId] = useState<string | null>(null);
  const consumableToReqMutation = useMutation({
    mutationFn: (mirId: string) => {
      setConvertingMirId(mirId);
      return createRequisitionFromConsumableMir({ mirId });
    },
    onSuccess: (res) => {
      toast.success(
        `Consumable shortage requisition ${res.requisitionNumber} created!`,
      );
      setConvertingMirId(null);
      queryClient.invalidateQueries({
        queryKey: ["procurement", "requisitions"],
      });
      queryClient.invalidateQueries({
        queryKey: inventoryQueryKeys.siteConsumableShortages,
      });
      queryClient.invalidateQueries({ queryKey: ["inventory"] });
      navigate(`/procurement/requisitions/${res.requisitionId}`);
    },
    onError: (err) => {
      setConvertingMirId(null);
      toast.error(
        getApiErrorMessage(
          err,
          "Failed to create requisition from consumable MIR",
        ),
      );
    },
  });
  const [selectedSrrIds, setSelectedSrrIds] = useState<string[]>([]);
  const srrToReqMutation = useMutation({
    mutationFn: () => createRequisitionFromSrr({ srrIds: selectedSrrIds }),
    onSuccess: (res) => {
      toast.success(
        `Replenishment requisition ${res.requisitionNumber} created!`,
      );
      setSelectedSrrIds([]);
      queryClient.invalidateQueries({
        queryKey: ["procurement", "requisitions"],
      });
      queryClient.invalidateQueries({
        queryKey: inventoryQueryKeys.replenishmentRequests({ status: "open" }),
      });
      navigate(`/procurement/requisitions/${res.requisitionId}`);
    },
    onError: (err) => {
      toast.error(
        getApiErrorMessage(err, "Failed to convert replenishment requests"),
      );
    },
  });
  const update = (values: Record<string, string | number | undefined>) => {
    const next = new URLSearchParams(params);
    Object.entries(values).forEach(([key, value]) =>
      value === undefined || value === "" || value === "all"
        ? next.delete(key)
        : next.set(key, String(value)),
    );
    if (!("page" in values) && !("tab" in values)) next.delete("page");
    setParams(next, { replace: true });
  };

  const activeChips: ActiveFilterChip[] = status
    ? [
        {
          key: "status",
          label: `State: ${status}`,
          onRemove: () => update({ status: undefined }),
        },
      ]
    : [];

  const columns = useMemo<Array<ServerColumn<ProcurementRequisition, Sort>>>(
    () => [
      {
        key: "requisition",
        label: "Requisition",
        sort: "requisitionNumber",
        className: "min-w-64",
        cell: (item) => (
          <div>
            <div className="flex flex-wrap items-center gap-1.5">
              <p className="font-mono text-xs font-semibold text-foreground">
                {item.requisitionNumber}
              </p>
              {item.requestCategory === "site_consumable" && (
                <Badge variant="secondary" className="h-4 px-1 text-[9px]">
                  Site Consumable
                </Badge>
              )}
            </div>
            <p className="text-xs text-muted-foreground">{item.title}</p>
          </div>
        ),
      },
      {
        key: "project",
        label: "Project & Quotation",
        cell: (item) => (
          <div className="space-y-0.5">
            <p className="font-mono text-xs font-medium text-foreground">
              {item.projectNumber ?? "Store Stock"}
            </p>
            <p className="text-xs text-muted-foreground">
              {item.projectTitle ?? "Replenishment"}
            </p>
            {item.quotationNumber && (
              <Badge
                variant="outline"
                className="h-4 px-1.5 font-mono text-[10px]"
              >
                {item.quotationNumber} Rev {item.quotationRevisionNumber ?? 1}
              </Badge>
            )}
          </div>
        ),
      },
      {
        key: "status",
        label: "State",
        sort: "status",
        cell: (item) => <StatusBadge status={item.status} />,
      },
      {
        key: "offers",
        label: "RFQ / offers",
        cell: (item) => (
          <div>
            <p className="font-mono text-xs">
              {item.rfqNumber ?? "Not created"}
            </p>
            <p className="text-xs text-muted-foreground tabular-nums">
              {item.offerCount} submitted
            </p>
          </div>
        ),
      },
      {
        key: "required",
        label: "Required by",
        sort: "requiredBy",
        className: "whitespace-nowrap font-mono text-xs tabular-nums",
        cell: (item) =>
          new Date(`${item.requiredBy}T00:00:00`).toLocaleDateString(),
      },
    ],
    [],
  );

  return (
    <main className="mx-auto w-full max-w-[1800px] p-4 pb-24 sm:p-6 lg:p-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-primary">
            Procurement
          </p>
          <h1 className="mt-1.5 text-2xl sm:text-3xl font-semibold tracking-tight">
            Requisitions & sourcing
          </h1>
          <p className="mt-1.5 max-w-3xl text-sm text-muted-foreground">
            Create demand from an accepted quotation with live Store stock
            visibility, compare normalized vendor offers, and preserve the
            supplier-selection reason.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button asChild size="sm" variant="outline" className="h-9 text-xs">
            <Link to="/procurement/fulfillment">
              Quotation Fulfillment Planner
            </Link>
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="h-9 text-xs"
            onClick={() => setPriceInquiryOpen(true)}
          >
            <MessageSquare className="mr-1.5 size-3.5" />
            Inquire Vendor Prices
          </Button>
          {canCreate && (
            <>
              <Separator
                orientation="vertical"
                className="hidden h-6 sm:block"
              />
              <Button
                size="sm"
                className="h-9 text-xs"
                onClick={() => setCreating(true)}
              >
                <Plus className="mr-1.5 size-3.5" />
                New requisition
              </Button>
            </>
          )}
        </div>
      </div>

      <Tabs
        value={activeTab}
        onValueChange={(value) =>
          update({ tab: value === "requisitions" ? undefined : value })
        }
        className="mt-6"
      >
        {canReadShortages &&
          (consumableShortagesQuery.data?.length ?? 0) > 0 &&
          activeTab !== "consumable-shortages" && (
            <Alert className="mb-4 border-amber-500/40 bg-amber-500/5">
              <AlertTriangle className="size-4 text-amber-600" />
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <AlertTitle className="text-xs font-semibold">
                    Site Consumable Shortages Waiting on Purchase (
                    {consumableShortagesQuery.data!.length})
                  </AlertTitle>
                  <AlertDescription className="text-xs text-muted-foreground">
                    Approved project consumable MIRs are in{" "}
                    <code>awaiting_stock</code> due to zero or partial Store stock.
                  </AlertDescription>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-8 text-xs"
                  onClick={() => update({ tab: "consumable-shortages" })}
                >
                  Review Shortages →
                </Button>
              </div>
            </Alert>
          )}

        <TabsList className="h-auto w-full justify-start gap-2 overflow-x-auto rounded-none border-b bg-transparent p-0">
          <TabsTrigger
            value="requisitions"
            className="relative rounded-none bg-transparent px-3 py-2 text-xs font-medium text-muted-foreground shadow-none hover:text-foreground data-[state=active]:bg-transparent data-[state=active]:text-foreground data-[state=active]:shadow-none"
          >
            Requisitions
            {query.data && (
              <Badge
                variant="secondary"
                className="ml-1.5 h-5 px-1.5 font-mono text-[10px] tabular-nums"
              >
                {query.data.total}
              </Badge>
            )}
            {activeTab === "requisitions" && (
              <motion.span
                layoutId="procurement-active-tab-indicator"
                transition={TRANSITION_FAST}
                className="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-primary"
              />
            )}
          </TabsTrigger>

          {canReadStock && (
            <TabsTrigger
              value="replenishment"
              className="relative rounded-none bg-transparent px-3 py-2 text-xs font-medium text-muted-foreground shadow-none hover:text-foreground data-[state=active]:bg-transparent data-[state=active]:text-foreground data-[state=active]:shadow-none"
            >
              Store Replenishment
              {srrQuery.data && (
                <Badge
                  variant="secondary"
                  className="ml-1.5 h-5 px-1.5 font-mono text-[10px] tabular-nums"
                >
                  {srrQuery.data.length}
                </Badge>
              )}
              {activeTab === "replenishment" && (
                <motion.span
                  layoutId="procurement-active-tab-indicator"
                  transition={TRANSITION_FAST}
                  className="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-primary"
                />
              )}
            </TabsTrigger>
          )}

          {canReadShortages && (
            <TabsTrigger
              value="consumable-shortages"
              className="relative rounded-none bg-transparent px-3 py-2 text-xs font-medium text-muted-foreground shadow-none hover:text-foreground data-[state=active]:bg-transparent data-[state=active]:text-foreground data-[state=active]:shadow-none"
            >
              Site Consumable Shortages
              {consumableShortagesQuery.data && (
                <Badge
                  variant={
                    consumableShortagesQuery.data.length > 0
                      ? "default"
                      : "secondary"
                  }
                  className="ml-1.5 h-5 px-1.5 font-mono text-[10px] tabular-nums"
                >
                  {consumableShortagesQuery.data.length}
                </Badge>
              )}
              {activeTab === "consumable-shortages" && (
                <motion.span
                  layoutId="procurement-active-tab-indicator"
                  transition={TRANSITION_FAST}
                  className="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-primary"
                />
              )}
            </TabsTrigger>
          )}

          <TabsTrigger
            value="inquiries"
            className="relative rounded-none bg-transparent px-3 py-2 text-xs font-medium text-muted-foreground shadow-none hover:text-foreground data-[state=active]:bg-transparent data-[state=active]:text-foreground data-[state=active]:shadow-none"
          >
            Price Inquiries
            {inquiriesQuery.data && (
              <Badge
                variant="secondary"
                className="ml-1.5 h-5 px-1.5 font-mono text-[10px] tabular-nums"
              >
                {
                  inquiriesQuery.data.items.filter((i) => i.status === "active")
                    .length
                }
              </Badge>
            )}
            {activeTab === "inquiries" && (
              <motion.span
                layoutId="procurement-active-tab-indicator"
                transition={TRANSITION_FAST}
                className="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-primary"
              />
            )}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="requisitions" className="mt-4 space-y-4">
          <motion.div
            key="tab-requisitions"
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={TRANSITION_FAST}
            className="space-y-4"
          >
            <ListToolbar
              search={search}
              onSearch={(value) => update({ search: value })}
              searchPlaceholder="Search requisition #, project #, title, or RFQ #…"
              activeChips={activeChips}
              activeFilters={activeChips.length}
              onClear={() => update({ status: undefined })}
              quickFilters={
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    size="sm"
                    variant={!status ? "default" : "outline"}
                    className="h-7 text-xs"
                    onClick={() => update({ status: undefined })}
                  >
                    All
                  </Button>
                  {statuses.map((quick) => (
                    <Button
                      key={quick}
                      size="sm"
                      variant={status === quick ? "default" : "outline"}
                      className="h-7 text-xs capitalize"
                      onClick={() =>
                        update({ status: status === quick ? undefined : quick })
                      }
                    >
                      {quick}
                    </Button>
                  ))}
                </div>
              }
            >
              <div className="space-y-2">
                <Label className="text-xs font-semibold">
                  Requisition status
                </Label>
                <Select
                  value={status ?? "all"}
                  onValueChange={(value) => update({ status: value })}
                >
                  <SelectTrigger className="h-9 w-full text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All states</SelectItem>
                    {statuses.map((value) => (
                      <SelectItem key={value} value={value}>
                        {value}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </ListToolbar>

            <Card className="overflow-hidden shadow-xs">
              <CardHeader className="flex-row items-center justify-between border-b bg-card/60 p-4 pb-3">
                <div>
                  <CardTitle className="text-sm font-semibold">
                    Assigned Requisitions
                  </CardTitle>
                  <CardDescription className="text-xs">
                    {query.data
                      ? `${query.data.total} visible record${query.data.total === 1 ? "" : "s"}`
                      : "Loading requisitions…"}
                  </CardDescription>
                </div>
                <Badge variant="outline" className="font-mono text-[11px]">
                  Page {page}
                </Badge>
              </CardHeader>

              <CardContent className="p-0">
                {query.isError ? (
                  <Alert className="m-4" variant="destructive">
                    <AlertDescription>
                      {getApiErrorMessage(
                        query.error,
                        "Requisitions are unavailable or outside your assignment.",
                      )}
                    </AlertDescription>
                  </Alert>
                ) : (
                  <ServerDataTable
                    columns={columns}
                    rows={query.data?.items ?? []}
                    rowKey={(item) => item.id}
                    loading={query.isPending}
                    empty={
                      <div className="grid min-h-48 place-items-center p-6 text-center">
                        <div>
                          <ClipboardList className="mx-auto size-6 text-muted-foreground/40" />
                          <p className="mt-2 text-xs font-semibold text-foreground">
                            No assigned requisitions in this view
                          </p>
                          <p className="mt-0.5 text-[11px] text-muted-foreground">
                            Try clearing active filters or create a requisition
                            from an accepted quotation.
                          </p>
                        </div>
                      </div>
                    }
                    sort={sort}
                    direction={direction}
                    onSort={(nextSort, nextDirection) =>
                      update({ sort: nextSort, direction: nextDirection })
                    }
                    page={page}
                    pageSize={pageSize}
                    total={query.data?.total ?? 0}
                    onPageChange={(nextPage) => update({ page: nextPage })}
                    onPageSizeChange={(nextSize) =>
                      update({ pageSize: nextSize, page: 1 })
                    }
                    onRowClick={(item) =>
                      navigate(`/procurement/requisitions/${item.id}`)
                    }
                  />
                )}
              </CardContent>
            </Card>
          </motion.div>
        </TabsContent>

        {canReadStock && (
          <TabsContent value="replenishment" className="mt-4">
            <motion.div
              key="tab-replenishment"
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={TRANSITION_FAST}
            >
              <Card className="overflow-hidden shadow-xs">
                <CardHeader className="flex-row items-center justify-between border-b bg-card/60 p-4 pb-3">
                  <div>
                    <CardTitle className="text-sm font-semibold">
                      Store Replenishment Queue
                    </CardTitle>
                    <CardDescription className="text-xs">
                      Low-stock replenishment requests submitted by Storekeepers
                      for Purchase sourcing.
                    </CardDescription>
                  </div>
                  <Badge variant="outline" className="font-mono text-[11px]">
                    {srrQuery.data?.length ?? 0} open
                  </Badge>
                </CardHeader>
                <CardContent className="p-0">
                  {srrQuery.isPending ? (
                    <div className="space-y-3 p-6">
                      <Skeleton className="h-10 w-full" />
                      <Skeleton className="h-10 w-full" />
                    </div>
                  ) : (srrQuery.data ?? []).length === 0 ? (
                    <div className="grid min-h-48 place-items-center p-6 text-center">
                      <div>
                        <Package className="mx-auto size-6 text-muted-foreground/40" />
                        <p className="mt-2 text-xs font-semibold text-foreground">
                          No open replenishment requests
                        </p>
                        <p className="mt-0.5 text-[11px] text-muted-foreground">
                          Storekeepers submit SRR items here when warehouse
                          stock falls below minimum thresholds.
                        </p>
                      </div>
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <Table>
                        <TableHeader className="sticky top-0 z-10 border-b bg-background/95 backdrop-blur-xs">
                          <TableRow className="hover:bg-transparent">
                            <TableHead className="w-10 px-3 py-2 text-center" />
                            <TableHead className="px-3 py-2 text-xs font-semibold">
                              SRR #
                            </TableHead>
                            <TableHead className="px-3 py-2 text-xs font-semibold">
                              Warehouse
                            </TableHead>
                            <TableHead className="px-3 py-2 text-xs font-semibold">
                              Item & Make
                            </TableHead>
                            <TableHead className="px-3 py-2 text-right text-xs font-semibold">
                              Requested Qty
                            </TableHead>
                            <TableHead className="px-3 py-2 text-right text-xs font-semibold">
                              Free / Min / Max
                            </TableHead>
                            <TableHead className="px-3 py-2 text-xs font-semibold">
                              Requested By
                            </TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {(srrQuery.data ?? []).map((srr) => {
                            const checked = selectedSrrIds.includes(srr.id);
                            return (
                              <TableRow
                                key={srr.id}
                                className="transition-colors duration-150 hover:bg-muted/40"
                              >
                                <TableCell className="px-3 py-2 text-center">
                                  <Checkbox
                                    aria-label={`Select ${srr.srrNumber}`}
                                    checked={checked}
                                    onCheckedChange={(val) =>
                                      setSelectedSrrIds((prev) =>
                                        val === true
                                          ? [...prev, srr.id]
                                          : prev.filter((id) => id !== srr.id),
                                      )
                                    }
                                  />
                                </TableCell>
                                <TableCell className="px-3 py-2 font-mono text-xs font-semibold">
                                  {srr.srrNumber}
                                </TableCell>
                                <TableCell className="px-3 py-2 text-xs">
                                  {srr.warehouseName}
                                </TableCell>
                                <TableCell className="px-3 py-2 text-xs">
                                  <span className="font-mono font-medium">
                                    {srr.itemCode}
                                  </span>{" "}
                                  · {srr.itemName}
                                  {srr.brandName && (
                                    <span className="ml-1 text-muted-foreground">
                                      ({srr.brandName})
                                    </span>
                                  )}
                                </TableCell>
                                <TableCell className="px-3 py-2 text-right font-mono text-xs font-semibold tabular-nums">
                                  {Number(srr.requestedQty).toFixed(2)}{" "}
                                  {srr.unitSymbol}
                                </TableCell>
                                <TableCell className="px-3 py-2 text-right font-mono text-xs text-muted-foreground tabular-nums">
                                  {Number(srr.currentFreeQty).toFixed(0)} /{" "}
                                  {Number(srr.minStock).toFixed(0)} /{" "}
                                  {Number(srr.maxStock).toFixed(0)}
                                </TableCell>
                                <TableCell className="px-3 py-2 text-xs text-muted-foreground">
                                  {srr.requestedByUserName}
                                </TableCell>
                              </TableRow>
                            );
                          })}
                        </TableBody>
                      </Table>
                    </div>
                  )}
                </CardContent>
              </Card>
            </motion.div>
          </TabsContent>
        )}

        {canReadShortages && (
          <TabsContent value="consumable-shortages" className="mt-4">
            <motion.div
              key="tab-consumable-shortages"
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={TRANSITION_FAST}
            >
              <Card className="overflow-hidden shadow-xs">
                <CardHeader className="flex-row items-center justify-between border-b bg-card/60 p-4 pb-3">
                  <div>
                    <CardTitle className="text-sm font-semibold">
                      Out-of-Stock Site Consumable MIR Queue
                    </CardTitle>
                    <CardDescription className="text-xs">
                      Approved project consumable MIRs waiting for warehouse stock. Convert once into a Purchase Requisition—posting the resulting GRN FIFO-unlocks the MIR automatically.
                    </CardDescription>
                  </div>
                  <Badge variant="outline" className="font-mono text-[11px]">
                    {consumableShortagesQuery.data?.length ?? 0} waiting
                  </Badge>
                </CardHeader>
                <CardContent className="p-0">
                  {consumableShortagesQuery.isPending ? (
                    <div className="space-y-3 p-6">
                      <Skeleton className="h-10 w-full" />
                      <Skeleton className="h-10 w-full" />
                    </div>
                  ) : (consumableShortagesQuery.data ?? []).length === 0 ? (
                    <div className="grid min-h-48 place-items-center p-6 text-center">
                      <div>
                        <ShoppingCart className="mx-auto size-6 text-muted-foreground/40" />
                        <p className="mt-2 text-xs font-semibold text-foreground">
                          No site consumable shortages waiting
                        </p>
                        <p className="mt-0.5 text-[11px] text-muted-foreground">
                          Approved site consumable MIRs with zero or partial warehouse stock appear here for sourcing.
                        </p>
                      </div>
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <Table>
                        <TableHeader className="sticky top-0 z-10 border-b bg-background/95 backdrop-blur-xs">
                          <TableRow className="hover:bg-transparent">
                            <TableHead className="px-3 py-2 text-xs font-semibold">
                              MIR #
                            </TableHead>
                            <TableHead className="px-3 py-2 text-xs font-semibold">
                              Project &amp; Warehouse
                            </TableHead>
                            <TableHead className="px-3 py-2 text-xs font-semibold">
                              Item &amp; Shortfall Qty
                            </TableHead>
                            <TableHead className="px-3 py-2 text-xs font-semibold">
                              Reason
                            </TableHead>
                            <TableHead className="px-3 py-2 text-xs font-semibold">
                              Requested By
                            </TableHead>
                            <TableHead className="px-3 py-2 text-right text-xs font-semibold">
                              Action
                            </TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {(consumableShortagesQuery.data ?? []).map((mir) => {
                            const hasRemainingToOrder = mir.lines.some(
                              (l) => Number(l.netShortfallToOrder) > 0,
                            );
                            const isConverting =
                              consumableToReqMutation.isPending &&
                              convertingMirId === mir.mirId;
                            return (
                              <TableRow
                                key={mir.mirId}
                                className="transition-colors duration-150 hover:bg-muted/40"
                              >
                                <TableCell className="px-3 py-2.5 align-top font-mono text-xs font-semibold">
                                  <div>{mir.mirNumber}</div>
                                  <Badge
                                    variant="outline"
                                    className="mt-1 px-1.5 py-0 text-[10px] capitalize"
                                  >
                                    {mir.status.replace(/_/g, " ")}
                                  </Badge>
                                </TableCell>
                                <TableCell className="px-3 py-2.5 align-top text-xs">
                                  <div className="font-mono font-medium text-foreground">
                                    {mir.projectNumber}
                                  </div>
                                  <div className="text-muted-foreground">
                                    {mir.projectTitle}
                                  </div>
                                  <div className="mt-0.5 text-[11px] text-muted-foreground">
                                    Store: {mir.warehouseName}
                                  </div>
                                </TableCell>
                                <TableCell className="px-3 py-2.5 align-top text-xs">
                                  <div className="space-y-1">
                                    {mir.lines.map((line) => (
                                      <div
                                        key={line.mirLineId}
                                        className="flex flex-wrap items-center gap-1.5"
                                      >
                                        <span className="font-mono font-medium">
                                          {line.itemCode}
                                        </span>
                                        <span>· {line.itemName}</span>
                                        <Badge
                                          variant="secondary"
                                          className="h-4 px-1.5 font-mono text-[10px] tabular-nums"
                                        >
                                          Short:{" "}
                                          {Number(line.shortfallQty).toLocaleString(
                                            "en-IN",
                                            { maximumFractionDigits: 4 },
                                          )}{" "}
                                          {line.unitSymbol}
                                        </Badge>
                                        {Number(line.alreadyRequisitionedQty) >
                                          0 && (
                                          <span className="font-mono text-[10px] text-muted-foreground">
                                            (Req:{" "}
                                            {Number(
                                              line.alreadyRequisitionedQty,
                                            ).toLocaleString("en-IN", {
                                              maximumFractionDigits: 4,
                                            })}
                                            )
                                          </span>
                                        )}
                                      </div>
                                    ))}
                                  </div>
                                </TableCell>
                                <TableCell className="max-w-xs px-3 py-2.5 align-top text-xs">
                                  <p>{mir.reason || "—"}</p>
                                  {mir.nonConsumableExceptionReason && (
                                    <p className="mt-1 rounded bg-amber-500/10 px-1.5 py-0.5 text-[11px] text-amber-800 dark:text-amber-300">
                                      Exception:{" "}
                                      {mir.nonConsumableExceptionReason}
                                    </p>
                                  )}
                                </TableCell>
                                <TableCell className="px-3 py-2.5 align-top text-xs text-muted-foreground">
                                  <div>{mir.requestedByUserName}</div>
                                  <div className="font-mono text-[11px] tabular-nums">
                                    {new Date(mir.createdAt).toLocaleDateString(
                                      "en-IN",
                                    )}
                                  </div>
                                </TableCell>
                                <TableCell className="px-3 py-2.5 text-right align-top">
                                  {!hasRemainingToOrder ? (
                                    <Badge
                                      variant="secondary"
                                      className="px-2 py-0.5 text-[11px]"
                                    >
                                      Requisition Open
                                    </Badge>
                                  ) : canCreate ? (
                                    <Button
                                      type="button"
                                      size="sm"
                                      className="h-7 gap-1 text-xs"
                                      disabled={
                                        consumableToReqMutation.isPending
                                      }
                                      onClick={() =>
                                        consumableToReqMutation.mutate(
                                          mir.mirId,
                                        )
                                      }
                                    >
                                      {isConverting ? (
                                        <Loader2 className="size-3 animate-spin" />
                                      ) : (
                                        <ShoppingCart className="size-3" />
                                      )}
                                      Create Requisition
                                    </Button>
                                  ) : (
                                    <span className="text-[11px] text-muted-foreground">
                                      Awaiting Buyer
                                    </span>
                                  )}
                                </TableCell>
                              </TableRow>
                            );
                          })}
                        </TableBody>
                      </Table>
                    </div>
                  )}
                </CardContent>
              </Card>
            </motion.div>
          </TabsContent>
        )}

        <TabsContent value="inquiries" className="mt-4">
          <motion.div
            key="tab-inquiries"
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={TRANSITION_FAST}
            className="space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold tracking-tight">
                  Active Price Inquiries & Comparisons
                </h2>
                <p className="text-xs text-muted-foreground">
                  Recent inquiries sent to vendors via WhatsApp & self-fill
                  links
                </p>
              </div>
              <Button
                size="sm"
                variant="outline"
                className="h-8 text-xs"
                onClick={() => setPriceInquiryOpen(true)}
              >
                <Plus className="mr-1 size-3.5" /> New Inquiry
              </Button>
            </div>

            {inquiriesQuery.isPending ? (
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
                <Skeleton className="h-32 rounded-xl" />
                <Skeleton className="h-32 rounded-xl" />
                <Skeleton className="h-32 rounded-xl" />
              </div>
            ) : !inquiriesQuery.data ||
              inquiriesQuery.data.items.length === 0 ? (
              <div className="rounded-xl border-2 border-dashed p-8 text-center">
                <MessageSquare className="mx-auto size-6 text-muted-foreground/40" />
                <p className="mt-2 text-xs font-semibold text-foreground">
                  No price inquiries created yet
                </p>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  Create a vendor price inquiry to compare unit rates before
                  converting to formal RFQ offers.
                </p>
                <Button
                  size="sm"
                  variant="outline"
                  className="mt-4 h-8 text-xs"
                  onClick={() => setPriceInquiryOpen(true)}
                >
                  <Plus className="mr-1.5 size-3.5" /> Inquire Vendor Prices
                </Button>
              </div>
            ) : (
              <motion.div
                variants={STAGGER_CONTAINER}
                initial="hidden"
                animate="show"
                className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3"
              >
                {inquiriesQuery.data.items.map((pi) => (
                  <motion.div
                    key={pi.id}
                    variants={STAGGER_ITEM}
                    className="space-y-3 rounded-xl border bg-card p-4 shadow-xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <span className="font-mono text-[11px] font-medium uppercase text-primary">
                          {pi.inquiryCode}
                        </span>
                        <h3 className="mt-0.5 line-clamp-1 text-sm font-semibold">
                          {pi.title}
                        </h3>
                      </div>
                      <Badge
                        variant={
                          pi.status === "active" ? "default" : "secondary"
                        }
                        className="text-[10px]"
                      >
                        {pi.status}
                      </Badge>
                    </div>
                    <div className="flex items-center justify-between text-xs text-muted-foreground">
                      <span className="tabular-nums">
                        {pi.items.length} item{pi.items.length === 1 ? "" : "s"}
                      </span>
                      {pi.responseDueDate && (
                        <span className="font-mono text-[11px] tabular-nums">
                          Due: {pi.responseDueDate}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        size="sm"
                        variant="secondary"
                        className="h-8 flex-1 text-xs"
                        onClick={() => setComparisonInquiryId(pi.id)}
                      >
                        <TrendingUp className="mr-1.5 size-3.5 text-primary" />
                        View &amp; Compare Prices
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-8 px-2.5 text-xs"
                        aria-label={`Copy inquiry message for ${pi.inquiryCode}`}
                        title="Copy Inquiry Message"
                        onClick={async () => {
                          const msg = buildRfqInquiryMessage({
                            companyName: pi.companyName,
                            inquiryCode: pi.inquiryCode,
                            requiredByDate: pi.requiredByDate ?? pi.responseDueDate,
                            deliveryCity: pi.deliveryCity,
                            items: pi.items,
                          });
                          const ok = await copyTextWithFallback(msg);
                          if (ok) toast.success("Inquiry message copied!");
                          else toast.error("Could not copy inquiry message.");
                        }}
                      >
                        <Copy className="mr-1 size-3.5" />
                        Copy Msg
                      </Button>
                      <Button
                        type="button"
                        size="icon"
                        variant="outline"
                        className="size-8 text-emerald-600 hover:bg-emerald-50 hover:text-emerald-700 dark:hover:bg-emerald-950"
                        aria-label={`Open ${pi.inquiryCode} in WhatsApp`}
                        title="Open in WhatsApp"
                        onClick={() => {
                          const msg = buildRfqInquiryMessage({
                            companyName: pi.companyName,
                            inquiryCode: pi.inquiryCode,
                            requiredByDate: pi.requiredByDate ?? pi.responseDueDate,
                            deliveryCity: pi.deliveryCity,
                            items: pi.items,
                          });
                          window.open(
                            buildWhatsAppInquiryUrl(null, msg),
                            "_blank",
                            "noopener,noreferrer",
                          );
                        }}
                      >
                        <MessageSquare className="size-3.5" />
                      </Button>
                    </div>
                  </motion.div>
                ))}
              </motion.div>
            )}
          </motion.div>
        </TabsContent>
      </Tabs>

      <AnimatePresence>
        {activeTab === "replenishment" &&
          canReadStock &&
          selectedSrrIds.length > 0 && (
            <motion.div
              {...FLOATING_BAR}
              className="fixed bottom-4 left-1/2 z-30 flex -translate-x-1/2 flex-wrap items-center gap-2 rounded-2xl border border-border/80 bg-background/95 px-4 py-2.5 shadow-2xl backdrop-blur-md"
            >
              <Badge
                variant="secondary"
                className="font-mono text-xs font-semibold tabular-nums"
              >
                {selectedSrrIds.length} SRR selected
              </Badge>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-8 text-xs"
                onClick={() => setSelectedSrrIds([])}
              >
                <RotateCcw className="mr-1 size-3.5" />
                Clear
              </Button>
              {canCreate && (
                <Button
                  type="button"
                  size="sm"
                  className="h-8 text-xs"
                  disabled={srrToReqMutation.isPending}
                  onClick={() => srrToReqMutation.mutate()}
                >
                  {srrToReqMutation.isPending && (
                    <Loader2 className="mr-1.5 size-3.5 animate-spin" />
                  )}
                  Convert to Requisition / PO
                </Button>
              )}
            </motion.div>
          )}
      </AnimatePresence>

      <PriceInquirySheet
        open={priceInquiryOpen}
        onOpenChange={setPriceInquiryOpen}
        onInquiryCreated={(inquiry) => {
          setPriceInquiryOpen(false);
          setComparisonInquiryId(inquiry.id);
        }}
      />

      <PriceComparisonSheet
        inquiryId={comparisonInquiryId}
        open={Boolean(comparisonInquiryId)}
        onOpenChange={(open) => {
          if (!open) setComparisonInquiryId(null);
        }}
      />

      <CreateRequisitionSheet
        open={creating}
        onOpenChange={setCreating}
        user={user}
      />
    </main>
  );
}
