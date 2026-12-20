import { useMemo } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowRight,
  ChevronDown,
  ExternalLink,
  FileCheck2,
  FileSpreadsheet,
} from "lucide-react";

import { getApiErrorMessage } from "@/api/client";
import {
  purchaseOrdersQuery,
  type PurchaseOrder,
  type PurchaseOrderStatus,
} from "@/api/purchaseOrders";
import {
  ListToolbar,
  type ActiveFilterChip,
} from "@/components/data-table/ListToolbar";
import {
  ServerDataTable,
  type ServerColumn,
} from "@/components/data-table/ServerDataTable";
import { StatusBadge } from "@/components/data-table/StatusBadge";
import { Alert, AlertDescription } from "@/components/ui/alert";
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
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";

type Sort =
  | "poNumber"
  | "title"
  | "status"
  | "grandTotal"
  | "deliveryDueDate"
  | "createdAt"
  | "updatedAt";

const ACTIVE_STATUSES: PurchaseOrderStatus[] = [
  "draft",
  "pending_approval",
  "approved",
  "issued",
  "partially_delivered",
  "delivered",
];

const TERMINAL_STATUSES: PurchaseOrderStatus[] = [
  "short_closed",
  "closed",
  "cancelled",
];

const VALID_STATUSES: PurchaseOrderStatus[] = [
  ...ACTIVE_STATUSES,
  ...TERMINAL_STATUSES,
];

const formatStatus = (val: string) =>
  val.replaceAll("_", " ").replace(/^./, (c) => c.toUpperCase());

function formatCurrency(currency: string, value: string) {
  const num = Number(value);
  if (Number.isNaN(num)) return `${currency} ${value}`;
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: currency || "INR",
    maximumFractionDigits: 2,
  }).format(num);
}

export function PurchaseOrdersPage() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();

  const search = params.get("search") ?? "";
  const statusParam = params.get("status") as PurchaseOrderStatus | null;
  const status = VALID_STATUSES.includes(statusParam as PurchaseOrderStatus)
    ? (statusParam as PurchaseOrderStatus)
    : undefined;

  const page = Math.max(1, Number(params.get("page")) || 1);
  const pageSize = [10, 20, 50, 100].includes(Number(params.get("pageSize")))
    ? Number(params.get("pageSize"))
    : 20;

  const sortParam = params.get("sort");
  const sort = (
    [
      "poNumber",
      "title",
      "status",
      "grandTotal",
      "deliveryDueDate",
      "createdAt",
      "updatedAt",
    ].includes(sortParam ?? "")
      ? sortParam
      : "updatedAt"
  ) as Sort;
  const direction = params.get("direction") === "asc" ? "asc" : "desc";

  const query = useQuery(
    purchaseOrdersQuery({
      search: search || undefined,
      status,
      page,
      pageSize,
      sort,
      direction,
    }),
  );

  const update = (values: Record<string, string | number | undefined>) => {
    const next = new URLSearchParams(params);
    Object.entries(values).forEach(([key, value]) => {
      if (value === undefined || value === "" || value === "all") {
        next.delete(key);
      } else {
        next.set(key, String(value));
      }
    });
    if (!("page" in values)) {
      next.delete("page");
    }
    setParams(next, { replace: true });
  };

  const activeChips: ActiveFilterChip[] = status
    ? [
        {
          key: "status",
          label: `Status: ${formatStatus(status)}`,
          onRemove: () => update({ status: undefined }),
        },
      ]
    : [];

  const isTerminalSelected = Boolean(
    status && TERMINAL_STATUSES.includes(status),
  );

  const columns = useMemo<Array<ServerColumn<PurchaseOrder, Sort>>>(
    () => [
      {
        key: "poNumber",
        label: "PO Number",
        sort: "poNumber",
        className: "min-w-44",
        cell: (item) => (
          <div>
            <div className="flex items-center gap-1.5 font-mono text-xs font-semibold text-foreground tabular-nums">
              <span>{item.poNumber}</span>
              <Badge
                variant="outline"
                className="px-1 py-0 font-mono text-[10px]"
              >
                R{String(item.currentRevisionNumber).padStart(2, "0")}
              </Badge>
            </div>
            <p className="mt-0.5 line-clamp-1 text-xs text-muted-foreground">
              {item.title}
            </p>
          </div>
        ),
      },
      {
        key: "vendor",
        label: "Vendor",
        className: "min-w-48",
        cell: (item) => (
          <div>
            <p className="text-xs font-medium text-foreground">
              {item.vendorName}
            </p>
            <p className="font-mono text-[11px] text-muted-foreground">
              {item.vendorCode}
            </p>
          </div>
        ),
      },
      {
        key: "project",
        label: "Project",
        className: "min-w-48",
        cell: (item) => (
          <div>
            <p className="text-xs font-medium text-foreground">
              {item.projectTitle}
            </p>
            <p className="font-mono text-[11px] text-muted-foreground">
              {item.projectNumber}
            </p>
          </div>
        ),
      },
      {
        key: "status",
        label: "Status",
        sort: "status",
        cell: (item) => <StatusBadge status={item.status} />,
      },
      {
        key: "grandTotal",
        label: "Grand Total",
        sort: "grandTotal",
        className: "whitespace-nowrap text-right font-mono tabular-nums",
        cell: (item) => (
          <div className="text-right">
            <span className="text-xs font-semibold text-foreground">
              {formatCurrency(item.currency, item.grandTotal)}
            </span>
            <p className="text-[11px] text-muted-foreground">
              Tax: {formatCurrency(item.currency, item.taxAmount)}
            </p>
          </div>
        ),
      },
      {
        key: "deliveryDueDate",
        label: "Due Date",
        sort: "deliveryDueDate",
        className: "whitespace-nowrap font-mono text-xs tabular-nums",
        cell: (item) =>
          item.deliveryDueDate
            ? new Date(`${item.deliveryDueDate}T00:00:00`).toLocaleDateString(
                undefined,
                { dateStyle: "medium" },
              )
            : "—",
      },
      {
        key: "actions",
        label: "",
        className: "w-12 text-right",
        cell: (item) => (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                className="size-7 text-muted-foreground hover:text-foreground"
                aria-label={`Open ${item.poNumber}`}
                onClick={(e) => {
                  e.stopPropagation();
                  navigate(`/procurement/purchase-orders/${item.id}`);
                }}
              >
                <ExternalLink className="size-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Open PO workspace</TooltipContent>
          </Tooltip>
        ),
      },
    ],
    [navigate],
  );

  return (
    <TooltipProvider delayDuration={150}>
      <main className="mx-auto w-full max-w-[1800px] p-4 sm:p-6 lg:p-8">
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-primary">
              Procurement · Commercial &amp; Fulfillment
            </p>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight sm:text-3xl">
              Purchase Orders
            </h1>
            <p className="mt-1.5 max-w-3xl text-sm text-muted-foreground">
              Authoritative vendor commitments with immutable revisions, signed
              PDF issuance, and line-level goods receipt inspection.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" className="h-8 text-xs" asChild>
              <Link to="/procurement/requisitions">
                <FileSpreadsheet className="mr-1.5 size-3.5" />
                Sourcing &amp; Requisitions
              </Link>
            </Button>
          </div>
        </div>

        {/* Toolbar & Filters */}
        <div className="mt-6">
          <ListToolbar
            search={search}
            searchPlaceholder="Search by PO #, title, vendor, or project…"
            onSearch={(val) => update({ search: val })}
            activeFilters={activeChips.length}
            activeChips={activeChips}
            onClear={() => update({ status: undefined })}
            quickFilters={
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant={!status ? "secondary" : "ghost"}
                  className="h-7 px-2.5 text-[11px]"
                  onClick={() => update({ status: undefined })}
                >
                  All POs
                </Button>
                {ACTIVE_STATUSES.map((item) => (
                  <Button
                    key={item}
                    type="button"
                    size="sm"
                    variant={status === item ? "secondary" : "ghost"}
                    className="h-7 px-2.5 text-[11px]"
                    onClick={() =>
                      update({ status: status === item ? undefined : item })
                    }
                  >
                    {formatStatus(item)}
                  </Button>
                ))}
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      type="button"
                      size="sm"
                      variant={isTerminalSelected ? "secondary" : "ghost"}
                      className="h-7 px-2.5 text-[11px]"
                    >
                      {isTerminalSelected
                        ? formatStatus(status!)
                        : "Closed / Cancelled"}
                      <ChevronDown className="ml-1 size-3 opacity-60" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" className="w-40">
                    {TERMINAL_STATUSES.map((item) => (
                      <DropdownMenuItem
                        key={item}
                        onClick={() =>
                          update({ status: status === item ? undefined : item })
                        }
                      >
                        {formatStatus(item)}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            }
          >
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Order Status</Label>
              <Select
                value={status ?? "all"}
                onValueChange={(val) => update({ status: val })}
              >
                <SelectTrigger className="h-9 w-full text-xs">
                  <SelectValue placeholder="All statuses" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all" className="text-xs">
                    All statuses
                  </SelectItem>
                  {VALID_STATUSES.map((item) => (
                    <SelectItem key={item} value={item} className="text-xs">
                      {formatStatus(item)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </ListToolbar>
        </div>

        {/* Data Table Card */}
        <Card className="mt-4 overflow-hidden shadow-xs">
          <CardHeader className="flex-row items-center justify-between border-b bg-card/60 p-4 pb-3">
            <div>
              <CardTitle className="text-sm font-semibold">
                Purchase Orders Register
              </CardTitle>
              <CardDescription className="text-xs">
                {query.data
                  ? `${query.data.total} visible order${query.data.total === 1 ? "" : "s"}`
                  : "Loading purchase orders…"}
              </CardDescription>
            </div>
            <Badge variant="outline" className="font-mono text-[11px]">
              Page {page}
            </Badge>
          </CardHeader>

          <CardContent className="p-0">
            {query.isError ? (
              <Alert className="m-4" variant="destructive">
                <AlertDescription className="text-xs">
                  {getApiErrorMessage(
                    query.error,
                    "Purchase orders are unavailable or outside your assignment.",
                  )}
                </AlertDescription>
              </Alert>
            ) : (
              <ServerDataTable<PurchaseOrder, Sort>
                columns={columns}
                rows={query.data?.items ?? []}
                rowKey={(item) => item.id}
                loading={query.isPending}
                sort={sort}
                direction={direction}
                onSort={(newSort, newDir) =>
                  update({ sort: newSort, direction: newDir, page: 1 })
                }
                page={page}
                pageSize={pageSize}
                total={query.data?.total ?? 0}
                onPageChange={(newPage) => update({ page: newPage })}
                onPageSizeChange={(newPageSize) =>
                  update({ pageSize: newPageSize, page: 1 })
                }
                onRowClick={(item) =>
                  navigate(`/procurement/purchase-orders/${item.id}`)
                }
                empty={
                  <div className="flex flex-col items-center justify-center p-12 text-center">
                    <div className="flex size-12 items-center justify-center rounded-full bg-muted">
                      <FileCheck2 className="size-6 text-muted-foreground" />
                    </div>
                    <h3 className="mt-4 text-sm font-semibold">
                      No purchase orders found
                    </h3>
                    <p className="mt-1 max-w-md text-xs text-muted-foreground">
                      Purchase orders are generated from approved vendor
                      selections in Requisitions.
                    </p>
                    <Button
                      className="mt-4 h-8 text-xs"
                      size="sm"
                      variant="outline"
                      asChild
                    >
                      <Link to="/procurement/requisitions">
                        Go to Requisitions
                        <ArrowRight className="ml-1.5 size-3.5" />
                      </Link>
                    </Button>
                  </div>
                }
              />
            )}
          </CardContent>
        </Card>
      </main>
    </TooltipProvider>
  );
}
