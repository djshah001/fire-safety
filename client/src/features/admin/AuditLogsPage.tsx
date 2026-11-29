import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { FileSearch, RefreshCw, ShieldAlert } from "lucide-react";

import { auditLogsQuery, employeesQuery } from "@/api/admin";
import { getApiErrorMessage } from "@/api/client";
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
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

export function AuditLogsPage() {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [targetType, setTargetType] = useState("");
  const [actorUserId, setActorUserId] = useState("all");
  const [overrideOnly, setOverrideOnly] = useState(false);

  const usersQuery = useQuery(employeesQuery({ page: 1, pageSize: 100 }));
  const query = useQuery(
    auditLogsQuery({
      page,
      pageSize: 25,
      search: search.trim() || undefined,
      targetType: targetType.trim() || undefined,
      actorUserId: actorUserId === "all" ? undefined : actorUserId,
      administratorOverrideOnly: overrideOnly || undefined,
    }),
  );

  const items = query.data?.items ?? [];
  const total = query.data?.total ?? 0;
  const maxPage = Math.max(1, Math.ceil(total / 25));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
            <FileSearch className="size-6 text-primary" />
            Audit Logs
          </h1>
          <p className="text-sm text-muted-foreground">
            Immutable operational &amp; security trail, including audited System Administrator overrides.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
          <RefreshCw className={`mr-1.5 size-3.5 ${query.isFetching ? "animate-spin" : ""}`} />
          Refresh
        </Button>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Filters</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1">
            <Label className="text-xs font-semibold">Search Action / Metadata</Label>
            <Input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="e.g. merged, invoice, override…"
              className="h-9"
            />
          </div>
          <div className="space-y-1">
            <Label className="text-xs font-semibold">Target Type</Label>
            <Input
              value={targetType}
              onChange={(e) => {
                setTargetType(e.target.value);
                setPage(1);
              }}
              placeholder="e.g. customer, user, invoice"
              className="h-9 font-mono text-xs"
            />
          </div>
          <div className="space-y-1">
            <Label className="text-xs font-semibold">Actor</Label>
            <Select
              value={actorUserId}
              onValueChange={(v) => {
                setActorUserId(v);
                setPage(1);
              }}
            >
              <SelectTrigger className="h-9">
                <SelectValue placeholder="All employees" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All employees</SelectItem>
                {(usersQuery.data?.items ?? []).map((u) => (
                  <SelectItem key={u.id} value={u.id}>
                    {u.name} ({u.email})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-end pb-2">
            <label className="flex items-center gap-2 text-xs font-semibold cursor-pointer">
              <Checkbox
                checked={overrideOnly}
                onCheckedChange={(c) => {
                  setOverrideOnly(Boolean(c));
                  setPage(1);
                }}
              />
              <ShieldAlert className="size-3.5 text-amber-600" />
              Admin Overrides Only
            </label>
          </div>
        </CardContent>
      </Card>

      {query.isError && (
        <Alert variant="destructive">
          <AlertDescription>{getApiErrorMessage(query.error)}</AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader className="flex-row items-center justify-between">
          <div>
            <CardTitle className="text-base">Audit Trail</CardTitle>
            <CardDescription>{total} matching audit event(s)</CardDescription>
          </div>
          <Badge variant="outline" className="font-mono text-xs">
            Page {page} / {maxPage}
          </Badge>
        </CardHeader>
        <CardContent>
          {query.isLoading ? (
            <Skeleton className="h-40 w-full" />
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Occurred At</TableHead>
                    <TableHead>Actor</TableHead>
                    <TableHead>Action</TableHead>
                    <TableHead>Target</TableHead>
                    <TableHead>Details</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {items.map((row) => {
                    const isOverride =
                      row.metadata &&
                      typeof row.metadata === "object" &&
                      (row.metadata as Record<string, unknown>).administratorOverride === true;
                    return (
                      <TableRow key={row.id}>
                        <TableCell className="whitespace-nowrap font-mono text-xs">
                          {new Intl.DateTimeFormat("en-IN", {
                            dateStyle: "short",
                            timeStyle: "medium",
                          }).format(new Date(row.occurredAt))}
                        </TableCell>
                        <TableCell className="text-xs">
                          <div className="font-medium">{row.actorName ?? "System / Worker"}</div>
                          <div className="text-muted-foreground">{row.actorEmail ?? row.requestId}</div>
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono text-xs">{row.action}</span>
                            {isOverride && (
                              <Badge variant="destructive" className="text-[10px]">
                                Admin Override
                              </Badge>
                            )}
                          </div>
                        </TableCell>
                        <TableCell className="font-mono text-xs">
                          <div>{row.targetType}</div>
                          <div className="text-[10px] text-muted-foreground">{row.targetId}</div>
                        </TableCell>
                        <TableCell className="max-w-xs truncate font-mono text-[11px] text-muted-foreground">
                          {row.metadata ? JSON.stringify(row.metadata) : "—"}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
          <div className="mt-4 flex items-center justify-end gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              Previous
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={page >= maxPage}
              onClick={() => setPage((p) => p + 1)}
            >
              Next
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
