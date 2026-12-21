import { useRef, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Building2,
  FileCheck2,
  Loader2,
  Plus,
  ShieldCheck,
} from "lucide-react";
import { useForm } from "react-hook-form";
import { useNavigate, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { z } from "zod";
import {
  amcContractsQuery,
  amcLookupsQuery,
  createAmcContract,
  createAmcFromProject,
  type AmcContractStatus,
  type AmcContractSummary,
  type AmcContractType,
} from "@/api/amc";
import { currentUserQuery } from "@/api/auth";
import { getApiErrorMessage } from "@/api/client";
import { DataExchangeToolbar } from "@/components/data-exchange/DataExchangeToolbar";
import {
  ListToolbar,
  type ActiveFilterChip,
} from "@/components/data-table/ListToolbar";
import {
  ServerDataTable,
  type ServerColumn,
} from "@/components/data-table/ServerDataTable";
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
import { Textarea } from "@/components/ui/textarea";
import { useHotkeys } from "@/hooks/useHotkeys";
import { cn } from "@/lib/utils";
import {
  amcStatusTone,
  daysUntilDate,
  formatAmcInr,
  formatAmcLabel,
} from "./amcFormat";
import { AmcModuleNav } from "./AmcModuleNav";

type Sort =
  | "amcNumber"
  | "startDate"
  | "endDate"
  | "contractValue"
  | "status"
  | "createdAt";

const contractFormSchema = z
  .object({
    mode: z.enum(["standalone", "project"]),
    sourceProjectId: z.string().optional(),
    customerId: z.string().optional(),
    siteId: z.string().optional(),
    contractType: z.enum(["comprehensive", "non_comprehensive"]),
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter YYYY-MM-DD date"),
    endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter YYYY-MM-DD date"),
    visitFrequency: z.enum(["monthly", "quarterly", "half_yearly"]),
    billingFrequency: z.enum(["upfront", "quarterly", "half_yearly"]),
    contractValue: z
      .string()
      .trim()
      .refine(
        (v) => /^\d+(\.\d{1,2})?$/.test(v) && Number(v) >= 0,
        "Enter valid INR value",
      ),
    defaultTechnicianUserId: z.string().optional(),
    termsNotes: z.string().max(4000).optional(),
  })
  .refine((v) => v.endDate >= v.startDate, {
    message: "End date must be on or after start date",
    path: ["endDate"],
  })
  .refine((v) => v.mode === "project" || (v.customerId && v.siteId), {
    message: "Customer and site are required for standalone AMC",
    path: ["siteId"],
  })
  .refine((v) => v.mode === "standalone" || Boolean(v.sourceProjectId), {
    message: "Select a completed project to import from",
    path: ["sourceProjectId"],
  });

type ContractFormValues = z.infer<typeof contractFormSchema>;

export function AmcContractsPage() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const searchInputRef = useRef<HTMLInputElement>(null);

  const userQuery = useQuery(currentUserQuery);
  const canManage =
    userQuery.data?.permissions.includes("system.access.all") ||
    userQuery.data?.permissions.includes("amc.contract.manage");

  const page = Number(params.get("page") ?? 1) || 1;
  const search = params.get("search") ?? "";
  const status = (params.get("status") ?? undefined) as
    | AmcContractStatus
    | undefined;
  const contractType = (params.get("contractType") ?? undefined) as
    | AmcContractType
    | undefined;
  const sort = (params.get("sort") as Sort | null) ?? "createdAt";
  const direction = (params.get("direction") === "asc" ? "asc" : "desc") as
    | "asc"
    | "desc";

  const [createOpen, setCreateOpen] = useState(false);

  const contractsQuery = useQuery(
    amcContractsQuery({
      page,
      limit: 20,
      sort,
      direction,
      search: search || undefined,
      status,
      contractType,
    }),
  );

  const lookupsQuery = useQuery({
    ...amcLookupsQuery(),
    enabled: createOpen,
  });

  const today = new Date().toISOString().slice(0, 10);
  const oneYearEnd = (() => {
    const d = new Date(`${today}T00:00:00Z`);
    d.setUTCFullYear(d.getUTCFullYear() + 1);
    d.setUTCDate(d.getUTCDate() - 1);
    return d.toISOString().slice(0, 10);
  })();

  const form = useForm<ContractFormValues>({
    resolver: zodResolver(contractFormSchema),
    defaultValues: {
      mode: "standalone",
      sourceProjectId: "",
      customerId: "",
      siteId: "",
      contractType: "comprehensive",
      startDate: today,
      endDate: oneYearEnd,
      visitFrequency: "quarterly",
      billingFrequency: "quarterly",
      contractValue: "36000.00",
      defaultTechnicianUserId: "",
      termsNotes: "",
    },
  });

  const watchedMode = form.watch("mode");
  const watchedCustomerId = form.watch("customerId");

  const createMutation = useMutation({
    mutationFn: async (values: ContractFormValues) => {
      if (values.mode === "project" && values.sourceProjectId) {
        return createAmcFromProject(values.sourceProjectId, {
          contractType: values.contractType,
          startDate: values.startDate,
          endDate: values.endDate,
          visitFrequency: values.visitFrequency,
          billingFrequency: values.billingFrequency,
          contractValue: values.contractValue,
          defaultTechnicianUserId: values.defaultTechnicianUserId || null,
          termsNotes: values.termsNotes?.trim() || null,
        });
      }
      return createAmcContract({
        customerId: values.customerId!,
        siteId: values.siteId!,
        contractType: values.contractType,
        startDate: values.startDate,
        endDate: values.endDate,
        visitFrequency: values.visitFrequency,
        billingFrequency: values.billingFrequency,
        contractValue: values.contractValue,
        defaultTechnicianUserId: values.defaultTechnicianUserId || null,
        termsNotes: values.termsNotes?.trim() || null,
      });
    },
    onSuccess: (contract) => {
      queryClient.invalidateQueries({ queryKey: ["amc"] });
      toast.success(`Created AMC draft ${contract.amcNumber}.`);
      setCreateOpen(false);
      form.reset();
      navigate(`/amc/contracts/${contract.id}`);
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, "Could not create AMC contract."));
    },
  });

  useHotkeys({
    f: () => searchInputRef.current?.focus(),
    ...(canManage ? { c: () => setCreateOpen(true) } : {}),
  });

  const updateParams = (
    next: Record<string, string | undefined>,
    resetPage = true,
  ) => {
    const merged = new URLSearchParams(params);
    for (const [k, v] of Object.entries(next)) {
      if (!v || v === "all") merged.delete(k);
      else merged.set(k, v);
    }
    if (resetPage) merged.delete("page");
    setParams(merged);
  };

  const activeChips: ActiveFilterChip[] = [
    ...(status
      ? [
          {
            key: "status",
            label: `Status: ${formatAmcLabel(status)}`,
            onRemove: () => updateParams({ status: undefined }),
          },
        ]
      : []),
    ...(contractType
      ? [
          {
            key: "contractType",
            label: `Coverage: ${formatAmcLabel(contractType)}`,
            onRemove: () => updateParams({ contractType: undefined }),
          },
        ]
      : []),
  ];

  const columns: ServerColumn<AmcContractSummary, Sort>[] = [
    {
      key: "amcNumber",
      label: "AMC Contract",
      sort: "amcNumber",
      className: "min-w-44",
      cell: (item) => (
        <div className="space-y-0.5">
          <div className="flex items-center gap-1.5">
            <span className="font-mono text-xs font-semibold">
              {item.amcNumber}
            </span>
            {item.sourceProjectNumber && (
              <Badge variant="outline" className="text-xs font-mono">
                {item.sourceProjectNumber}
              </Badge>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            {item.customerName} · {item.siteName}
          </p>
        </div>
      ),
    },
    {
      key: "contractType",
      label: "Coverage & Schedule",
      cell: (item) => (
        <div className="space-y-0.5">
          <Badge variant="secondary" className="text-xs font-medium">
            {formatAmcLabel(item.contractType)}
          </Badge>
          <p className="text-xs text-muted-foreground">
            {formatAmcLabel(item.visitFrequency)} PM ·{" "}
            {formatAmcLabel(item.billingFrequency)} Billing
          </p>
        </div>
      ),
    },
    {
      key: "period",
      label: "Term",
      sort: "endDate",
      cell: (item) => {
        const remaining = daysUntilDate(item.endDate);
        return (
          <div className="space-y-0.5 font-mono text-xs tabular-nums">
            <p>
              {item.startDate} → {item.endDate}
            </p>
            {item.status === "active" && remaining <= 60 && (
              <p
                className={cn(
                  "text-xs font-sans font-medium",
                  remaining <= 30
                    ? "text-rose-600 dark:text-rose-400"
                    : "text-amber-600 dark:text-amber-400",
                )}
              >
                {remaining < 0
                  ? `Expired ${Math.abs(remaining)}d ago`
                  : `Expires in ${remaining}d`}
              </p>
            )}
          </div>
        );
      },
    },
    {
      key: "status",
      label: "Status",
      sort: "status",
      cell: (item) => (
        <Badge
          variant="outline"
          className={cn(
            "text-xs font-medium",
            amcStatusTone[item.status] ?? "",
          )}
        >
          {formatAmcLabel(item.status)}
        </Badge>
      ),
    },
    {
      key: "contractValue",
      label: "Value",
      sort: "contractValue",
      className: "text-right font-mono text-xs tabular-nums",
      cell: (item) => (
        <span className="font-semibold">
          {formatAmcInr(item.contractValue)}
        </span>
      ),
    },
  ];

  const availableSites = (lookupsQuery.data?.sites ?? []).filter(
    (s) => !watchedCustomerId || s.customerId === watchedCustomerId,
  );

  const pageRows = contractsQuery.data?.items ?? [];
  const totalContracts = contractsQuery.data?.total ?? 0;
  const activeOnPage = pageRows.filter((c) => c.status === "active").length;
  const expiringSoonOnPage = pageRows.filter(
    (c) => c.status === "active" && daysUntilDate(c.endDate) <= 60,
  ).length;
  const pageValueInr = pageRows.reduce(
    (acc, c) => acc + (Number(c.contractValue) || 0),
    0,
  );

  return (
    <main className="mx-auto w-full max-w-[1800px] space-y-5 p-4 sm:p-6 lg:p-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">
            AMC Contracts &amp; Service Agreements
          </h1>
          <p className="text-xs text-muted-foreground">
            Manage post-handover and standalone Annual Maintenance Contracts,
            installed site equipment, PM visits, and renewal schedules.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <DataExchangeToolbar
            module="active-amcs"
            currentFilters={{
              status,
              contractType,
              search: search || undefined,
              sort,
              direction,
            }}
            queryKeysToInvalidate={[
              ["amc"],
              ["platform", "dashboard"],
            ]}
          />
          {canManage && (
            <Button
              size="sm"
              className="h-9 gap-1.5 text-xs"
              onClick={() => setCreateOpen(true)}
            >
              <Plus className="size-3.5" />
              New AMC Contract
            </Button>
          )}
        </div>
      </div>

      <AmcModuleNav active="contracts" />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border bg-card px-4 py-3">
          <p className="text-xs text-muted-foreground">Matching Contracts</p>
          <p className="mt-0.5 font-mono text-lg font-semibold tabular-nums">
            {totalContracts}
          </p>
        </div>
        <div className="rounded-xl border bg-card px-4 py-3">
          <p className="text-xs text-muted-foreground">Active (This View)</p>
          <p className="mt-0.5 font-mono text-lg font-semibold text-emerald-600 tabular-nums dark:text-emerald-400">
            {activeOnPage}
          </p>
        </div>
        <div className="rounded-xl border bg-card px-4 py-3">
          <p className="text-xs text-muted-foreground">Expiring Within 60d</p>
          <p
            className={cn(
              "mt-0.5 font-mono text-lg font-semibold tabular-nums",
              expiringSoonOnPage > 0
                ? "text-amber-600 dark:text-amber-400"
                : "text-foreground",
            )}
          >
            {expiringSoonOnPage}
          </p>
        </div>
        <div className="rounded-xl border bg-card px-4 py-3">
          <p className="text-xs text-muted-foreground">Page Contract Value</p>
          <p className="mt-0.5 font-mono text-lg font-semibold tabular-nums">
            {formatAmcInr(pageValueInr)}
          </p>
        </div>
      </div>

      <ListToolbar
        search={search}
        searchInputRef={searchInputRef}
        searchPlaceholder="Search AMC number, customer, or site..."
        onSearch={(value) => updateParams({ search: value || undefined })}
        activeFilters={activeChips.length}
        activeChips={activeChips}
        onClear={() =>
          updateParams({
            search: undefined,
            status: undefined,
            contractType: undefined,
          })
        }
        quickFilters={
          <div className="flex flex-wrap items-center gap-1">
            {[
              { label: "All", value: undefined },
              { label: "Draft", value: "draft" as AmcContractStatus },
              { label: "Active", value: "active" as AmcContractStatus },
              { label: "Expired", value: "expired" as AmcContractStatus },
              { label: "Renewed", value: "renewed" as AmcContractStatus },
            ].map((item) => (
              <Button
                key={item.label}
                type="button"
                size="sm"
                variant={status === item.value ? "secondary" : "ghost"}
                className="h-7 px-2.5 text-xs"
                onClick={() => updateParams({ status: item.value })}
              >
                {item.label}
              </Button>
            ))}
          </div>
        }
      >
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label className="text-xs font-semibold">Coverage Type</Label>
            <Select
              value={contractType ?? "all"}
              onValueChange={(v) => updateParams({ contractType: v })}
            >
              <SelectTrigger className="h-9 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all" className="text-xs">
                  All coverage types
                </SelectItem>
                <SelectItem value="comprehensive" className="text-xs">
                  Comprehensive
                </SelectItem>
                <SelectItem value="non_comprehensive" className="text-xs">
                  Non-Comprehensive
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
      </ListToolbar>

      {contractsQuery.isError && (
        <Alert variant="destructive">
          <AlertDescription className="text-xs">
            {getApiErrorMessage(
              contractsQuery.error,
              "Failed to load AMC contracts.",
            )}
          </AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3">
          <div>
            <CardTitle className="flex items-center gap-2 text-sm font-semibold">
              <ShieldCheck className="size-4 text-primary" />
              Contracts Register
            </CardTitle>
            <CardDescription className="text-xs">
              {contractsQuery.data?.total ?? 0} total contracts matching filters
            </CardDescription>
          </div>
          <Badge variant="outline" className="font-mono text-xs">
            Page {page}
          </Badge>
        </CardHeader>
        <CardContent className="p-0">
          <ServerDataTable
            columns={columns}
            rows={contractsQuery.data?.items ?? []}
            rowKey={(item) => item.id}
            total={contractsQuery.data?.total ?? 0}
            page={page}
            pageSize={20}
            sort={sort}
            direction={direction}
            loading={contractsQuery.isLoading}
            onSort={(col, dir) =>
              updateParams({ sort: col, direction: dir }, false)
            }
            onPageChange={(nextPage) =>
              updateParams({ page: String(nextPage) }, false)
            }
            onPageSizeChange={() => {}}
            onRowClick={(item) => navigate(`/amc/contracts/${item.id}`)}
            empty={
              <div className="flex flex-col items-center justify-center gap-2 py-10 text-center">
                <ShieldCheck className="size-8 text-muted-foreground/60" />
                <p className="text-sm font-semibold">No AMC contracts found</p>
                <p className="max-w-sm text-xs text-muted-foreground">
                  Convert a completed project from Handover or create a
                  standalone AMC for a site.
                </p>
              </div>
            }
          />
        </CardContent>
      </Card>

      <Sheet open={createOpen} onOpenChange={setCreateOpen}>
        <SheetContent side="right" size="lg">
          <SheetHeader>
            <SheetTitle className="flex items-center gap-2">
              <ShieldCheck className="size-4 text-primary" />
              Create AMC Contract
            </SheetTitle>
            <SheetDescription>
              Create a standalone service agreement or import installed
              equipment from a handed-over project.
            </SheetDescription>
          </SheetHeader>

          <SheetBody>
            <form
              id="amc-create-form"
              className="space-y-4"
              onSubmit={form.handleSubmit((vals) => createMutation.mutate(vals))}
            >
              <div className="grid grid-cols-2 gap-2 rounded-xl border bg-muted/25 p-1">
                <Button
                  type="button"
                  variant={watchedMode === "standalone" ? "default" : "ghost"}
                  size="sm"
                  className="h-9 gap-1.5 text-xs"
                  onClick={() => form.setValue("mode", "standalone")}
                >
                  <Building2 className="size-3.5" />
                  Standalone Client
                </Button>
                <Button
                  type="button"
                  variant={watchedMode === "project" ? "default" : "ghost"}
                  size="sm"
                  className="h-9 gap-1.5 text-xs"
                  onClick={() => form.setValue("mode", "project")}
                >
                  <FileCheck2 className="size-3.5" />
                  From Completed Project
                </Button>
              </div>

              {watchedMode === "project" ? (
                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold">
                    Operationally Completed Project
                  </Label>
                  <SearchableSelect
                    value={form.watch("sourceProjectId") || ""}
                    onValueChange={(v) => form.setValue("sourceProjectId", v)}
                    options={(lookupsQuery.data?.completedProjects ?? []).map(
                      (p) => ({
                        value: p.id,
                        label: `${p.projectNumber} — ${p.title}`,
                      }),
                    )}
                    placeholder="Select handed-over project..."
                    searchPlaceholder="Search completed projects..."
                    triggerClassName="h-9 text-xs"
                  />
                  {form.formState.errors.sourceProjectId && (
                    <p className="text-xs text-destructive">
                      {form.formState.errors.sourceProjectId.message}
                    </p>
                  )}
                </div>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5 sm:col-span-2">
                    <Label className="text-xs font-semibold">Customer</Label>
                    <SearchableSelect
                      value={form.watch("customerId") || ""}
                      onValueChange={(v) => {
                        form.setValue("customerId", v);
                        form.setValue("siteId", "");
                      }}
                      options={(lookupsQuery.data?.customers ?? []).map((c) => ({
                        value: c.id,
                        label: c.displayName,
                      }))}
                      placeholder="Select customer..."
                      searchPlaceholder="Search customers..."
                      triggerClassName="h-9 text-xs"
                    />
                  </div>

                  <div className="space-y-1.5 sm:col-span-2">
                    <Label className="text-xs font-semibold">
                      Site Location
                    </Label>
                    <SearchableSelect
                      value={form.watch("siteId") || ""}
                      onValueChange={(v) => form.setValue("siteId", v)}
                      options={availableSites.map((s) => ({
                        value: s.id,
                        label: s.name,
                      }))}
                      placeholder="Select site..."
                      searchPlaceholder="Search site locations..."
                      triggerClassName="h-9 text-xs"
                    />
                    {form.formState.errors.siteId && (
                      <p className="text-xs text-destructive">
                        {form.formState.errors.siteId.message}
                      </p>
                    )}
                  </div>
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5 sm:col-span-2">
                  <Label className="text-xs font-semibold">Coverage Type</Label>
                  <Select
                    value={form.watch("contractType")}
                    onValueChange={(v) =>
                      form.setValue("contractType", v as AmcContractType)
                    }
                  >
                    <SelectTrigger className="h-9 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="comprehensive" className="text-xs">
                        Comprehensive (PM + Breakdown + Spares Included)
                      </SelectItem>
                      <SelectItem value="non_comprehensive" className="text-xs">
                        Non-Comprehensive (PM &amp; Labour Only; Spares Billable)
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold">Start Date</Label>
                  <Input
                    type="date"
                    className="h-9 font-mono text-xs"
                    {...form.register("startDate")}
                  />
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold">End Date</Label>
                  <Input
                    type="date"
                    className="h-9 font-mono text-xs"
                    {...form.register("endDate")}
                  />
                  {form.formState.errors.endDate && (
                    <p className="text-xs text-destructive">
                      {form.formState.errors.endDate.message}
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold">
                    Visit Frequency
                  </Label>
                  <Select
                    value={form.watch("visitFrequency")}
                    onValueChange={(v) =>
                      form.setValue(
                        "visitFrequency",
                        v as ContractFormValues["visitFrequency"],
                      )
                    }
                  >
                    <SelectTrigger className="h-9 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="monthly" className="text-xs">
                        Monthly
                      </SelectItem>
                      <SelectItem value="quarterly" className="text-xs">
                        Quarterly
                      </SelectItem>
                      <SelectItem value="half_yearly" className="text-xs">
                        Half-Yearly
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold">
                    Billing Frequency
                  </Label>
                  <Select
                    value={form.watch("billingFrequency")}
                    onValueChange={(v) =>
                      form.setValue(
                        "billingFrequency",
                        v as ContractFormValues["billingFrequency"],
                      )
                    }
                  >
                    <SelectTrigger className="h-9 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="upfront" className="text-xs">
                        Upfront
                      </SelectItem>
                      <SelectItem value="quarterly" className="text-xs">
                        Quarterly
                      </SelectItem>
                      <SelectItem value="half_yearly" className="text-xs">
                        Half-Yearly
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold">
                    Contract Value (INR)
                  </Label>
                  <Input
                    className="h-9 font-mono text-xs tabular-nums"
                    {...form.register("contractValue")}
                  />
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold">
                    Default Technician
                  </Label>
                  <SearchableSelect
                    value={form.watch("defaultTechnicianUserId") || "none"}
                    onValueChange={(v) =>
                      form.setValue(
                        "defaultTechnicianUserId",
                        v === "none" ? "" : v,
                      )
                    }
                    options={[
                      { value: "none", label: "Unassigned" },
                      ...(lookupsQuery.data?.users ?? []).map((u) => ({
                        value: u.id,
                        label: u.name,
                      })),
                    ]}
                    placeholder="Assign later..."
                    searchPlaceholder="Search technicians..."
                    triggerClassName="h-9 text-xs"
                  />
                </div>

                <div className="space-y-1.5 sm:col-span-2">
                  <Label className="text-xs font-semibold">
                    Terms &amp; Notes
                  </Label>
                  <Textarea
                    rows={3}
                    className="text-xs"
                    placeholder="Response SLA, consumables exclusions..."
                    {...form.register("termsNotes")}
                  />
                </div>
              </div>
            </form>
          </SheetBody>

          <SheetFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setCreateOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              form="amc-create-form"
              size="sm"
              disabled={createMutation.isPending}
            >
              {createMutation.isPending && (
                <Loader2 className="mr-1.5 size-3.5 animate-spin" />
              )}
              Create Draft AMC
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </main>
  );
}
