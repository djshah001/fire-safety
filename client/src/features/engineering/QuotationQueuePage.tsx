import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ExternalLink, FileSpreadsheet, FileText } from "lucide-react";
import { useNavigate, useSearchParams } from "react-router-dom";

import { getApiErrorMessage } from "@/api/client";
import { designJobFilterOptionsQuery } from "@/api/engineering";
import {
  quotationQueueExcelUrl,
  quotationQueueQuery,
  type QuotationQueueItem,
  type QuotationQueueSortField,
  type QuotationQueueStatusFilter,
} from "@/api/quotations";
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
import { Separator } from "@/components/ui/separator";

const statuses: QuotationQueueStatusFilter[] = [
  "not_prepared",
  "draft",
  "submitted",
  "returned",
  "approved",
  "issued",
  "accepted",
  "declined",
];
const commercialStates = [
  "unawarded",
  "quoted",
  "awarded",
  "lost",
  "on_hold",
] as const;
type CommercialState = (typeof commercialStates)[number];
type Sort = QuotationQueueSortField;

const todayIsoDate = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

export function QuotationQueuePage() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const search = params.get("search") ?? "";
  const status = statuses.includes(params.get("status") as QuotationQueueStatusFilter)
    ? (params.get("status") as QuotationQueueStatusFilter)
    : undefined;
  const commercialState = commercialStates.includes(
    params.get("commercialState") as CommercialState,
  )
    ? (params.get("commercialState") as CommercialState)
    : undefined;
  const sectorId = params.get("sectorId") || undefined;
  const assigneeUserId = params.get("assigneeUserId") || undefined;
  const page = Math.max(1, Number(params.get("page")) || 1);
  const pageSize = [10, 20, 50, 100].includes(Number(params.get("pageSize")))
    ? Number(params.get("pageSize"))
    : 20;
  const sort = (
    [
      "quotationNumber",
      "title",
      "status",
      "commercialState",
      "revisionNumber",
      "updatedAt",
      "grandTotal",
    ].includes(params.get("sort") ?? "")
      ? params.get("sort")
      : "updatedAt"
  ) as Sort;
  const direction = params.get("direction") === "asc" ? "asc" : "desc";

  const filterOptions = useQuery(designJobFilterOptionsQuery);
  const query = useQuery(
    quotationQueueQuery({
      search: search || undefined,
      status,
      commercialState,
      sectorId,
      assigneeUserId,
      page,
      pageSize,
      sort,
      direction,
    }),
  );

  const update = (values: Record<string, string | number | undefined>) => {
    const next = new URLSearchParams(params);
    Object.entries(values).forEach(([key, value]) =>
      value === undefined || value === "" || value === "all"
        ? next.delete(key)
        : next.set(key, String(value)),
    );
    if (!("page" in values)) next.delete("page");
    setParams(next, { replace: true });
  };

  const activeChips: ActiveFilterChip[] = [];
  if (status) {
    activeChips.push({
      key: "status",
      label: `Quote: ${status.replaceAll("_", " ")}`,
      onRemove: () => update({ status: undefined }),
    });
  }
  if (commercialState) {
    activeChips.push({
      key: "commercialState",
      label: `Commercial: ${commercialState.replaceAll("_", " ")}`,
      onRemove: () => update({ commercialState: undefined }),
    });
  }
  if (sectorId) {
    const sectorName =
      filterOptions.data?.sectors.find((s) => s.id === sectorId)?.name ??
      "Sector";
    activeChips.push({
      key: "sectorId",
      label: `Sector: ${sectorName}`,
      onRemove: () => update({ sectorId: undefined }),
    });
  }
  if (assigneeUserId) {
    const assigneeName =
      filterOptions.data?.users.find((u) => u.id === assigneeUserId)?.name ??
      "Assignee";
    activeChips.push({
      key: "assigneeUserId",
      label: `Assignee: ${assigneeName}`,
      onRemove: () => update({ assigneeUserId: undefined }),
    });
  }

  const columns: Array<ServerColumn<QuotationQueueItem, Sort>> = [
    {
      key: "number",
      label: "Quotation",
      sort: "quotationNumber",
      className: "min-w-44",
      cell: (row) =>
        row.quotationNumber ? (
          <div>
            <p className="font-mono text-xs font-semibold">
              {row.quotationNumber}
            </p>
            <p className="text-xs text-muted-foreground">
              Revision {row.revisionNumber}
              {row.revisionCount && row.revisionCount > 1
                ? ` (${row.revisionCount} total)`
                : ""}
            </p>
          </div>
        ) : (
          <div className="space-y-0.5">
            <Badge variant="outline">Not prepared</Badge>
            <p className="text-[11px] text-muted-foreground">
              {row.approvedBoqRevisionNumber
                ? `BOQ R${row.approvedBoqRevisionNumber} ready`
                : "Awaiting BOQ approval"}
            </p>
          </div>
        ),
    },
    {
      key: "job",
      label: "Design job / Customer",
      sort: "title",
      className: "min-w-64",
      cell: (row) => (
        <div>
          <p className="font-medium text-sm">{row.jobTitle}</p>
          <p className="text-xs text-muted-foreground">
            {row.leadNumber}
            {row.customerName ? ` · ${row.customerName}` : ""}
            {row.sectorName ? ` · ${row.sectorName}` : ""}
          </p>
        </div>
      ),
    },
    {
      key: "status",
      label: "Quote status",
      sort: "status",
      cell: (row) => {
        const isExpired =
          row.status === "issued" &&
          Boolean(row.validUntil) &&
          row.validUntil! < todayIsoDate;
        const zeroCount = row.zeroRateCount ?? 0;
        const missingMake = row.missingOfferingCount ?? 0;
        return (
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              {row.status ? (
                <StatusBadge status={row.status} />
              ) : (
                <Badge
                  variant={row.approvedBoqRevisionNumber ? "secondary" : "outline"}
                  className="text-xs"
                >
                  {row.approvedBoqRevisionNumber ? "Ready to Quote" : "Pending BOQ"}
                </Badge>
              )}
              {isExpired && (
                <Badge variant="destructive" className="text-[10px]">
                  Expired
                </Badge>
              )}
            </div>
            {row.status ? (
              <p className="text-[11px] text-muted-foreground tabular-nums">
                {row.lineCount ?? 0} lines
                {missingMake > 0 ? ` · ${missingMake} missing make` : ""}
                {zeroCount > 0 ? ` · ${zeroCount} rate needed` : ""}
                {row.validUntil && row.status === "issued"
                  ? ` · Valid ${row.validUntil}`
                  : ""}
              </p>
            ) : null}
          </div>
        );
      },
    },
    {
      key: "commercial",
      label: "Commercial state",
      sort: "commercialState",
      cell: (row) => <StatusBadge status={row.opportunityCommercialState} />,
    },
    {
      key: "total",
      label: "Total",
      sort: "grandTotal",
      className: "text-right tabular-nums font-mono text-xs",
      cell: (row) =>
        row.grandTotal
          ? `${row.currency} ${Number(row.grandTotal).toLocaleString("en-IN", { minimumFractionDigits: 2 })}`
          : "—",
    },
    {
      key: "updated",
      label: "Updated",
      sort: "updatedAt",
      className: "tabular-nums text-xs",
      cell: (row) => {
        const dt = row.updatedAt ?? row.jobUpdatedAt;
        return dt ? new Date(dt).toLocaleDateString() : "—";
      },
    },
    {
      key: "action",
      label: "",
      className: "w-36 text-right",
      cell: (row) => {
        const cta =
          !row.status && row.approvedBoqRevisionNumber
            ? "Prepare"
            : row.status === "submitted"
              ? "Review"
              : row.status === "approved"
                ? "Issue"
                : row.status === "issued"
                  ? "Decision"
                  : "Open";
        return (
          <Button
            size="sm"
            variant={!row.status && row.approvedBoqRevisionNumber ? "default" : "outline"}
            onClick={(event) => {
              event.stopPropagation();
              navigate(`/engineering/design-jobs/${row.jobId}/quotations`);
            }}
          >
            {cta} <ExternalLink className="ml-1.5 size-3.5" />
          </Button>
        );
      },
    },
  ];

  const queueExportUrl = quotationQueueExcelUrl({
    search: search || undefined,
    status,
    commercialState,
    sectorId,
    assigneeUserId,
    sort,
    direction,
  });

  const qSummary = query.data?.quoteSummary;

  return (
    <main className="mx-auto w-full max-w-[1800px] p-4 sm:p-6 lg:p-8">
      <div>
        <p className="text-xs font-semibold uppercase tracking-wider text-primary">
          Engineering · Commercial preparation
        </p>
        <h1 className="mt-1.5 text-2xl sm:text-3xl font-semibold tracking-tight">
          Quotations
        </h1>
        <p className="mt-1.5 max-w-3xl text-sm text-muted-foreground">
          Versioned selling scope, approval, demo-labelled issue snapshots and
          customer decisions for assigned opportunities.
        </p>
      </div>

      <Alert className="mt-5">
        <FileText className="size-4" />
        <AlertTitle className="text-xs font-semibold">
          Demo document mode
        </AlertTitle>
        <AlertDescription className="text-xs">
          Production tax, rounding, numbering and company template settings are
          not confirmed. Issued PDFs are preserved but visibly labelled “DEMO /
          NOT FOR PRODUCTION”. Customer PDFs omit internal Supply, Markup, and
          Miscellaneous columns.
        </AlertDescription>
      </Alert>

      <div className="mt-5 grid gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
        {([
          ["not_prepared", "Ready to Quote", qSummary?.readyToQuote ?? 0, "Approved BOQ, no quote"],
          ["draft", "Draft", qSummary?.draft ?? 0, "Pricing in progress"],
          ["submitted", "In Review", qSummary?.submitted ?? 0, "Awaiting approval"],
          ["returned", "Returned", qSummary?.returned ?? 0, "Needs commercial fix"],
          ["issued", "Issued", qSummary?.issued ?? 0, "Sent to customer"],
          ["accepted", "Accepted", qSummary?.accepted ?? 0, "Ready for project"],
        ] as const).map(([statusKey, title, countVal, hint]) => {
          const active = status === statusKey;
          return (
            <button
              key={statusKey}
              type="button"
              onClick={() =>
                update({ status: active ? undefined : statusKey })
              }
              className={`rounded-lg border px-3.5 py-2.5 text-left transition-colors ${
                active
                  ? "border-primary bg-primary/5 ring-1 ring-primary/30"
                  : "border-border bg-card hover:bg-muted/40"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-muted-foreground">{title}</span>
                <span className="font-mono text-base font-semibold tabular-nums">{countVal}</span>
              </div>
              <p className="mt-0.5 text-[11px] text-muted-foreground">{hint}</p>
            </button>
          );
        })}
      </div>

      <div className="mt-4">
        <ListToolbar
          search={search}
          onSearch={(value) => update({ search: value })}
          searchPlaceholder="Search quotation #, job title, lead #, or customer…"
          activeChips={activeChips}
          activeFilters={activeChips.length}
          onClear={() =>
            update({
              status: undefined,
              commercialState: undefined,
              sectorId: undefined,
              assigneeUserId: undefined,
            })
          }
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
              {(
                [
                  "not_prepared",
                  "draft",
                  "submitted",
                  "approved",
                  "issued",
                  "accepted",
                ] as QuotationQueueStatusFilter[]
              ).map((quick) => (
                <Button
                  key={quick}
                  size="sm"
                  variant={status === quick ? "default" : "outline"}
                  className="h-7 text-xs capitalize"
                  onClick={() =>
                    update({ status: status === quick ? undefined : quick })
                  }
                >
                  {quick.replaceAll("_", " ")}
                </Button>
              ))}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    size="sm"
                    variant={
                      status === "returned" || status === "declined"
                        ? "default"
                        : "outline"
                    }
                    className="h-7 text-xs"
                  >
                    {status === "returned"
                      ? "Returned"
                      : status === "declined"
                        ? "Declined"
                        : "Returned / Declined"}
                    <ChevronDown className="ml-1 size-3 opacity-70" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-40">
                  <DropdownMenuItem
                    onClick={() =>
                      update({
                        status: status === "returned" ? undefined : "returned",
                      })
                    }
                  >
                    Returned
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() =>
                      update({
                        status: status === "declined" ? undefined : "declined",
                      })
                    }
                  >
                    Declined
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          }
        >
          <div className="space-y-4">
            <div className="space-y-3">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Status &amp; Commercial
              </p>
              <div className="space-y-2">
                <Label className="text-xs font-semibold">Quotation status</Label>
                <Select
                  value={status ?? "all"}
                  onValueChange={(value) => update({ status: value })}
                >
                  <SelectTrigger className="h-9 w-full text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All statuses</SelectItem>
                    {statuses.map((value) => (
                      <SelectItem key={value} value={value}>
                        {value.replaceAll("_", " ")}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label className="text-xs font-semibold">Commercial state</Label>
                <Select
                  value={commercialState ?? "all"}
                  onValueChange={(value) => update({ commercialState: value })}
                >
                  <SelectTrigger className="h-9 w-full text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All commercial states</SelectItem>
                    {commercialStates.map((value) => (
                      <SelectItem key={value} value={value}>
                        {value.replaceAll("_", " ")}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <Separator />
            <div className="space-y-3">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Scope &amp; Team
              </p>
              <div className="space-y-2">
                <Label className="text-xs font-semibold">Market sector</Label>
                <Select
                  value={sectorId ?? "all"}
                  onValueChange={(value) => update({ sectorId: value })}
                >
                  <SelectTrigger className="h-9 w-full text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All sectors</SelectItem>
                    {(filterOptions.data?.sectors ?? []).map((sector) => (
                      <SelectItem key={sector.id} value={sector.id}>
                        {sector.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label className="text-xs font-semibold">
                  Design engineer / head
                </Label>
                <Select
                  value={assigneeUserId ?? "all"}
                  onValueChange={(value) => update({ assigneeUserId: value })}
                >
                  <SelectTrigger className="h-9 w-full text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All assignees</SelectItem>
                    {(filterOptions.data?.users ?? []).map((member) => (
                      <SelectItem key={member.id} value={member.id}>
                        {member.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          </div>
        </ListToolbar>
      </div>

      <Card className="mt-4 overflow-hidden shadow-xs">
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-2 border-b bg-card/60 p-4 pb-3">
          <div>
            <CardTitle className="text-sm font-semibold">
              Assigned Quotations
            </CardTitle>
            <CardDescription className="text-xs">
              {query.data
                ? `${query.data.total} visible record${query.data.total === 1 ? "" : "s"}${
                    qSummary ? ` · Active pipeline INR ${Number(qSummary.pipelineValue).toLocaleString("en-IN", { minimumFractionDigits: 2 })}` : ""
                  }`
                : "Loading quotations…"}
            </CardDescription>
          </div>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="outline" className="h-8 gap-1.5 text-xs" asChild>
              <a href={queueExportUrl}>
                <FileSpreadsheet className="size-3.5" />
                Export Excel
              </a>
            </Button>
            <Badge variant="outline" className="font-mono text-[11px]">
              Page {page}
            </Badge>
          </div>
        </CardHeader>

        <CardContent className="p-0">
          {query.isError ? (
            <Alert className="m-4" variant="destructive">
              <AlertTitle>Quotations unavailable</AlertTitle>
              <AlertDescription>
                {getApiErrorMessage(
                  query.error,
                  "Quotations are unavailable or outside your assignment.",
                )}
              </AlertDescription>
            </Alert>
          ) : (
            <ServerDataTable
              columns={columns}
              rows={query.data?.items ?? []}
              rowKey={(row) => row.jobId}
              loading={query.isPending}
              empty={
                <div className="grid min-h-48 place-items-center p-6 text-center">
                  <div>
                    <FileText className="mx-auto size-6 text-muted-foreground/40" />
                    <p className="mt-2 text-xs font-semibold text-foreground">
                      No assigned quotation workspaces in this view
                    </p>
                    <p className="mt-0.5 text-[11px] text-muted-foreground">
                      Try clearing your active filters or search query.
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
              onRowClick={(row) =>
                navigate(`/engineering/design-jobs/${row.jobId}/quotations`)
              }
            />
          )}
        </CardContent>
      </Card>
    </main>
  );
}
