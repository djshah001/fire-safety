import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  RefreshCw,
} from "lucide-react";

import { getApiErrorMessage } from "@/api/client";
import { pendingApprovalsQuery, type PendingApprovalItem } from "@/api/platform";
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
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";

type ModuleFilter = "all" | "engineering" | "procurement" | "execution" | "finance" | "amc";

const MODULE_LABELS: Record<ModuleFilter, string> = {
  all: "All Pending",
  engineering: "Engineering",
  procurement: "Procurement",
  execution: "Execution",
  finance: "Finance",
  amc: "AMC",
};

function formatDateTime(iso: string) {
  try {
    return new Intl.DateTimeFormat("en-IN", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function escalationBadge(item: PendingApprovalItem) {
  if (item.escalationState === "escalated") {
    return (
      <Badge variant="destructive" className="gap-1 text-[10px]">
        <AlertTriangle className="size-3" />
        Escalated ({item.ageBusinessDays}d)
      </Badge>
    );
  }
  if (item.escalationState === "reminder_sent" || item.ageBusinessDays >= 1) {
    return (
      <Badge variant="secondary" className="gap-1 text-[10px]">
        <Clock className="size-3" />
        {item.ageBusinessDays}d pending
      </Badge>
    );
  }
  return (
    <Badge variant="outline" className="text-[10px]">
      Due today
    </Badge>
  );
}

export function ApprovalsInboxPage() {
  const [moduleFilter, setModuleFilter] = useState<ModuleFilter>("all");
  const query = useQuery(pendingApprovalsQuery(moduleFilter, 150));

  const items = query.data?.items ?? [];
  const counts = query.data?.countsByModule ?? {
    engineering: 0,
    procurement: 0,
    execution: 0,
    finance: 0,
    amc: 0,
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
            <ClipboardCheck className="size-6 text-primary" />
            Approvals Inbox
          </h1>
          <p className="text-sm text-muted-foreground">
            Unified queue of pending decisions eligible for your review. Non-admin self-authored records are automatically excluded.
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => void query.refetch()}
          disabled={query.isFetching}
        >
          <RefreshCw className={`mr-1.5 size-3.5 ${query.isFetching ? "animate-spin" : ""}`} />
          Refresh
        </Button>
      </div>

      {query.isError && (
        <Alert variant="destructive">
          <AlertTitle>Could not load pending approvals</AlertTitle>
          <AlertDescription>{getApiErrorMessage(query.error)}</AlertDescription>
        </Alert>
      )}

      <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="text-xs">Total Pending</CardDescription>
            <CardTitle className="font-mono text-2xl tabular-nums">
              {query.data?.total ?? 0}
            </CardTitle>
          </CardHeader>
        </Card>
        {(["engineering", "procurement", "execution", "finance", "amc"] as const).map((mod) => (
          <Card key={mod}>
            <CardHeader className="pb-2">
              <CardDescription className="text-xs capitalize">{mod}</CardDescription>
              <CardTitle className="font-mono text-2xl tabular-nums">
                {counts[mod]}
              </CardTitle>
            </CardHeader>
          </Card>
        ))}
      </div>

      <Card>
        <CardHeader className="gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="text-base">Pending Review Items</CardTitle>
            <CardDescription>
              Oldest pending items appear first; items pending &ge; 2 business days trigger supervisor escalation.
            </CardDescription>
          </div>
          <Tabs
            value={moduleFilter}
            onValueChange={(v) => setModuleFilter(v as ModuleFilter)}
          >
            <TabsList className="h-9 flex-wrap">
              {(Object.keys(MODULE_LABELS) as ModuleFilter[]).map((key) => (
                <TabsTrigger key={key} value={key} className="text-xs">
                  {MODULE_LABELS[key]}
                  {key !== "all" && counts[key] > 0 ? ` (${counts[key]})` : ""}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        </CardHeader>
        <CardContent>
          {query.isLoading ? (
            <div className="space-y-2">
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
            </div>
          ) : items.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 text-center">
              <CheckCircle2 className="mb-3 size-10 text-emerald-600/80" />
              <p className="text-sm font-medium">All caught up</p>
              <p className="mt-1 text-xs text-muted-foreground">
                No pending approvals match this filter right now.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Document</TableHead>
                    <TableHead>Module</TableHead>
                    <TableHead>Submitted By</TableHead>
                    <TableHead className="text-right">Amount</TableHead>
                    <TableHead>Aging &amp; SLA</TableHead>
                    <TableHead className="text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {items.map((item) => (
                    <TableRow key={`${item.entityType}-${item.id}`}>
                      <TableCell>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono text-xs font-semibold">
                            {item.documentNumber}
                          </span>
                          {item.requiresAdminOverride && (
                            <Badge variant="outline" className="text-[10px]">
                              Admin override
                            </Badge>
                          )}
                        </div>
                        <div className="text-sm font-medium">{item.title}</div>
                        <div className="text-xs text-muted-foreground">
                          {item.subtitle}
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge variant="secondary" className="capitalize">
                          {item.module}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-xs">
                        <div>{item.submittedByName ?? "Internal Staff"}</div>
                        <div className="text-muted-foreground">
                          {formatDateTime(item.submittedAt)}
                        </div>
                      </TableCell>
                      <TableCell className="text-right font-mono text-xs tabular-nums">
                        {item.amount ? `${item.currency ?? "INR"} ${item.amount}` : "—"}
                      </TableCell>
                      <TableCell>{escalationBadge(item)}</TableCell>
                      <TableCell className="text-right">
                        <Button asChild size="sm" variant="default">
                          <Link to={item.href}>
                            Review
                            <ArrowRight className="ml-1 size-3.5" />
                          </Link>
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
