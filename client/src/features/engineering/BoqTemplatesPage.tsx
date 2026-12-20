import { useMemo } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  ClipboardList,
  Copy,
  Layers,
  Pencil,
  Plus,
  PowerOff,
} from "lucide-react";
import { toast } from "sonner";

import { getApiErrorMessage } from "@/api/client";
import {
  boqTemplateOptionsQuery,
  boqTemplatesQuery,
  cloneBoqTemplate,
  updateBoqTemplateStatus,
  type BoqTemplate,
  type BoqTemplateStatus,
} from "@/api/engineering";
import { ListToolbar, type ActiveFilterChip } from "@/components/data-table/ListToolbar";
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

const PAGE_SIZE = 25;

export function BoqTemplatesPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();

  const basePath = location.pathname.startsWith("/masters")
    ? "/masters/boq-templates"
    : "/engineering/boq-templates";

  const search = searchParams.get("search") ?? "";
  const sectorId = searchParams.get("sectorId") ?? "";
  const purposeId = searchParams.get("purposeId") ?? "";
  const statusParam = searchParams.get("status") ?? "";
  const status: BoqTemplateStatus | undefined =
    statusParam === "draft" || statusParam === "active" || statusParam === "inactive"
      ? statusParam
      : undefined;
  const page = Math.max(1, Number(searchParams.get("page") ?? "1") || 1);

  const templates = useQuery(
    boqTemplatesQuery({
      search: search || undefined,
      sectorId: sectorId || undefined,
      purposeId: purposeId || undefined,
      status,
      page,
      pageSize: PAGE_SIZE,
    }),
  );
  const options = useQuery(boqTemplateOptionsQuery);

  const updateParams = (patch: Record<string, string | undefined>, resetPage = true) => {
    const next = new URLSearchParams(searchParams);
    for (const [key, val] of Object.entries(patch)) {
      if (val) next.set(key, val);
      else next.delete(key);
    }
    if (resetPage) next.delete("page");
    setSearchParams(next, { replace: true });
  };

  const cloneMutation = useMutation({
    mutationFn: (template: BoqTemplate) => cloneBoqTemplate(template.id),
    async onSuccess(cloned) {
      await queryClient.invalidateQueries({ queryKey: ["engineering", "boq-templates"] });
      toast.success(`Cloned "${cloned.name}" as draft.`);
      navigate(`${basePath}/${cloned.id}/edit`);
    },
    onError: (error) => toast.error(getApiErrorMessage(error)),
  });

  const statusMutation = useMutation({
    mutationFn: (vars: { template: BoqTemplate; nextStatus: BoqTemplateStatus }) =>
      updateBoqTemplateStatus(vars.template.id, {
        status: vars.nextStatus,
        expectedVersion: vars.template.rowVersion,
      }),
    async onSuccess(updated) {
      await queryClient.invalidateQueries({ queryKey: ["engineering", "boq-templates"] });
      toast.success(
        updated.status === "active"
          ? `"${updated.name}" activated.`
          : `"${updated.name}" deactivated.`,
      );
    },
    onError: (error) => toast.error(getApiErrorMessage(error)),
  });

  const sectorNameById = useMemo(
    () => new Map((options.data?.sectors ?? []).map((s) => [s.id, s.name])),
    [options.data?.sectors],
  );
  const purposeNameById = useMemo(
    () => new Map((options.data?.purposes ?? []).map((p) => [p.id, p.name])),
    [options.data?.purposes],
  );

  const activeChips: ActiveFilterChip[] = [];
  if (sectorId) {
    activeChips.push({
      key: "sectorId",
      label: `Sector: ${sectorNameById.get(sectorId) ?? sectorId}`,
      onRemove: () => updateParams({ sectorId: undefined }),
    });
  }
  if (purposeId) {
    activeChips.push({
      key: "purposeId",
      label: `Purpose: ${purposeNameById.get(purposeId) ?? purposeId}`,
      onRemove: () => updateParams({ purposeId: undefined }),
    });
  }
  if (status) {
    activeChips.push({
      key: "status",
      label: `Status: ${status}`,
      onRemove: () => updateParams({ status: undefined }),
    });
  }

  const rows = templates.data?.items ?? [];
  const total = templates.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  if (templates.isError || options.isError) {
    return (
      <main className="mx-auto max-w-4xl p-6">
        <Alert variant="destructive">
          <AlertDescription>
            {getApiErrorMessage(templates.error ?? options.error)}
          </AlertDescription>
        </Alert>
      </main>
    );
  }

  return (
    <main className="mx-auto w-full max-w-[1800px] space-y-5 p-4 sm:p-6 lg:p-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-primary">
            Engineering configuration
          </p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight sm:text-3xl">
            BOQ templates
          </h1>
          <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
            Standardized technical BOQ scopes grouped by market sector, lead purpose, and engineering sections (no commercial rates).
          </p>
        </div>
        <Button asChild size="sm">
          <Link to={`${basePath}/new`}>
            <Plus className="mr-1.5 size-4" />
            New template
          </Link>
        </Button>
      </div>

      <ListToolbar
        search={search}
        onSearch={(value) => updateParams({ search: value || undefined })}
        searchPlaceholder="Search template code, name, description, or sector…"
        activeChips={activeChips}
        activeFilters={activeChips.length}
        onClear={() => setSearchParams(new URLSearchParams(), { replace: true })}
        quickFilters={
          <Select
            value={status ?? "__all__"}
            onValueChange={(value) =>
              updateParams({ status: value === "__all__" ? undefined : value })
            }
          >
            <SelectTrigger className="h-9 w-36 text-xs">
              <SelectValue placeholder="All statuses" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__all__">All statuses</SelectItem>
              <SelectItem value="active">Active</SelectItem>
              <SelectItem value="draft">Draft</SelectItem>
              <SelectItem value="inactive">Inactive</SelectItem>
            </SelectContent>
          </Select>
        }
      >
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label className="text-xs font-semibold">Market Sector</Label>
            <Select
              value={sectorId || "__all__"}
              onValueChange={(value) =>
                updateParams({ sectorId: value === "__all__" ? undefined : value })
              }
            >
              <SelectTrigger className="w-full text-xs">
                <SelectValue placeholder="All market sectors" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__all__">All market sectors</SelectItem>
                {(options.data?.sectors ?? []).map((sector) => (
                  <SelectItem key={sector.id} value={sector.id}>
                    {sector.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs font-semibold">Lead Purpose</Label>
            <Select
              value={purposeId || "__all__"}
              onValueChange={(value) =>
                updateParams({ purposeId: value === "__all__" ? undefined : value })
              }
            >
              <SelectTrigger className="w-full text-xs">
                <SelectValue placeholder="All lead purposes" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__all__">All lead purposes</SelectItem>
                {(options.data?.purposes ?? []).map((purpose) => (
                  <SelectItem key={purpose.id} value={purpose.id}>
                    {purpose.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      </ListToolbar>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Configured templates</CardTitle>
          <CardDescription>
            {total} technical template{total === 1 ? "" : "s"}
          </CardDescription>
        </CardHeader>
        <CardContent className="px-0">
          {templates.isPending ? (
            <div className="space-y-3 px-6 py-4">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Template</TableHead>
                    <TableHead>Sector &amp; Purpose</TableHead>
                    <TableHead>Scope</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={5} className="h-36 text-center text-muted-foreground">
                        <ClipboardList className="mx-auto mb-2 size-5" />
                        No BOQ templates match the current filters.
                      </TableCell>
                    </TableRow>
                  ) : (
                    rows.map((template) => {
                      const nextStatus: BoqTemplateStatus =
                        template.status === "active" ? "inactive" : "active";
                      return (
                        <TableRow key={template.id}>
                          <TableCell className="max-w-xs">
                            <div className="flex items-center gap-2">
                              <Badge variant="outline" className="font-mono text-[10px] shrink-0">
                                {template.code}
                              </Badge>
                              <Link
                                to={`${basePath}/${template.id}/edit`}
                                className="font-medium hover:underline truncate"
                              >
                                {template.name}
                              </Link>
                            </div>
                            {template.description && (
                              <p className="mt-0.5 truncate text-xs text-muted-foreground">
                                {template.description}
                              </p>
                            )}
                          </TableCell>
                          <TableCell>
                            <p className="text-sm font-medium">{template.sectorName}</p>
                            <p className="text-xs text-muted-foreground">
                              {template.purposeName ?? "All purposes"}
                            </p>
                          </TableCell>
                          <TableCell>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Badge variant="secondary" className="text-xs">
                                <Layers className="mr-1 size-3" />
                                {template.sectionCount} section{template.sectionCount === 1 ? "" : "s"}
                              </Badge>
                              <Badge variant="outline" className="text-xs">
                                {template.itemCount} item{template.itemCount === 1 ? "" : "s"}
                              </Badge>
                            </div>
                          </TableCell>
                          <TableCell>
                            <StatusBadge status={template.status} />
                          </TableCell>
                          <TableCell>
                            <div className="flex items-center justify-end gap-1">
                              <Button
                                asChild
                                size="sm"
                                variant="ghost"
                                aria-label={`Edit ${template.name}`}
                              >
                                <Link to={`${basePath}/${template.id}/edit`}>
                                  <Pencil className="mr-1 size-3.5" />
                                  Edit
                                </Link>
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                disabled={cloneMutation.isPending}
                                aria-label={`Clone ${template.name}`}
                                onClick={() => cloneMutation.mutate(template)}
                              >
                                <Copy className="mr-1 size-3.5" />
                                Clone
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                disabled={statusMutation.isPending}
                                aria-label={
                                  template.status === "active"
                                    ? `Deactivate ${template.name}`
                                    : `Activate ${template.name}`
                                }
                                onClick={() =>
                                  statusMutation.mutate({ template, nextStatus })
                                }
                              >
                                {template.status === "active" ? (
                                  <>
                                    <PowerOff className="mr-1 size-3.5" />
                                    Deactivate
                                  </>
                                ) : (
                                  <>
                                    <CheckCircle2 className="mr-1 size-3.5" />
                                    Activate
                                  </>
                                )}
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      );
                    })
                  )}
                </TableBody>
              </Table>
            </div>
          )}

          {totalPages > 1 && (
            <div className="flex items-center justify-between border-t px-6 py-3 text-xs text-muted-foreground">
              <span>
                Page {page} of {totalPages}
              </span>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={page <= 1}
                  onClick={() => updateParams({ page: String(page - 1) }, false)}
                >
                  Previous
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={page >= totalPages}
                  onClick={() => updateParams({ page: String(page + 1) }, false)}
                >
                  Next
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </main>
  );
}
