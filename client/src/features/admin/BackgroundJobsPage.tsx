import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Cog, RefreshCw, RotateCcw } from "lucide-react";
import { toast } from "sonner";

import { outboxJobsQuery, retryOutboxJob } from "@/api/admin";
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
import { Input } from "@/components/ui/input";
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

type JobStatusFilter = "all" | "pending" | "processing" | "failed" | "completed" | "cancelled";

export function BackgroundJobsPage() {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<JobStatusFilter>("all");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);

  const query = useQuery(
    outboxJobsQuery({ status, search: search.trim() || undefined, page, pageSize: 25 }),
  );

  const retryMutation = useMutation({
    mutationFn: (jobId: string) => retryOutboxJob(jobId),
    onSuccess: () => {
      toast.success("Job requeued for worker processing.");
      void queryClient.invalidateQueries({ queryKey: ["admin", "jobs"] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const summary = query.data?.summary ?? {
    pending: 0,
    processing: 0,
    failed: 0,
    completed: 0,
    cancelled: 0,
  };
  const items = query.data?.items ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
            <Cog className="size-6 text-primary" />
            Background Worker Jobs
          </h1>
          <p className="text-sm text-muted-foreground">
            Monitor persisted worker outbox tasks, email dispatches, alerts, and retry failed executions.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
          <RefreshCw className={`mr-1.5 size-3.5 ${query.isFetching ? "animate-spin" : ""}`} />
          Refresh
        </Button>
      </div>

      <div className="grid gap-3 sm:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="text-xs">Pending</CardDescription>
            <CardTitle className="font-mono text-2xl">{summary.pending}</CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="text-xs">Processing</CardDescription>
            <CardTitle className="font-mono text-2xl">{summary.processing}</CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="text-xs">Failed</CardDescription>
            <CardTitle className="font-mono text-2xl text-destructive">{summary.failed}</CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="text-xs">Completed</CardDescription>
            <CardTitle className="font-mono text-2xl">{summary.completed}</CardTitle>
          </CardHeader>
        </Card>
      </div>

      {query.isError && (
        <Alert variant="destructive">
          <AlertDescription>{getApiErrorMessage(query.error)}</AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader className="gap-3 sm:flex-row sm:items-center sm:justify-between">
          <Tabs
            value={status}
            onValueChange={(v) => {
              setStatus(v as JobStatusFilter);
              setPage(1);
            }}
          >
            <TabsList className="h-9 flex-wrap">
              <TabsTrigger value="all" className="text-xs">All</TabsTrigger>
              <TabsTrigger value="failed" className="text-xs">Failed ({summary.failed})</TabsTrigger>
              <TabsTrigger value="pending" className="text-xs">Pending ({summary.pending})</TabsTrigger>
              <TabsTrigger value="processing" className="text-xs">Processing</TabsTrigger>
              <TabsTrigger value="completed" className="text-xs">Completed</TabsTrigger>
            </TabsList>
          </Tabs>
          <Input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Filter by type or error…"
            className="h-9 w-full sm:w-64"
          />
        </CardHeader>
        <CardContent>
          {query.isLoading ? (
            <Skeleton className="h-40 w-full" />
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Job Type</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Attempts</TableHead>
                    <TableHead>Due At</TableHead>
                    <TableHead>Last Error</TableHead>
                    <TableHead className="text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {items.map((job) => (
                    <TableRow key={job.id}>
                      <TableCell>
                        <div className="font-mono text-xs font-semibold">{job.type}</div>
                        <div className="font-mono text-[10px] text-muted-foreground">{job.dedupKey}</div>
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant={
                            job.status === "failed"
                              ? "destructive"
                              : job.status === "completed"
                                ? "default"
                                : "secondary"
                          }
                        >
                          {job.status}
                        </Badge>
                      </TableCell>
                      <TableCell className="font-mono text-xs">
                        {job.attempts} / {job.maxAttempts}
                      </TableCell>
                      <TableCell className="whitespace-nowrap font-mono text-xs">
                        {new Intl.DateTimeFormat("en-IN", {
                          dateStyle: "short",
                          timeStyle: "short",
                        }).format(new Date(job.dueAt))}
                      </TableCell>
                      <TableCell className="max-w-xs truncate text-xs text-destructive">
                        {job.lastError ?? "—"}
                      </TableCell>
                      <TableCell className="text-right">
                        {(job.status === "failed" || job.status === "cancelled") && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={retryMutation.isPending}
                            onClick={() => retryMutation.mutate(job.id)}
                          >
                            <RotateCcw className="mr-1 size-3.5" />
                            Retry Job
                          </Button>
                        )}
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
