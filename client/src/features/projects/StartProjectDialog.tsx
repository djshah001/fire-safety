import { Decimal } from "decimal.js";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import axios from "axios";
import { AlertTriangle, FolderKanban, Loader2, Lock, Plus, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { Link, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { getApiErrorMessage, type ApiErrorEnvelope } from "@/api/client";
import {
  systemPacksQuery,
  type PaymentTriggerGateCode,
  type PaymentTriggerType,
} from "@/api/execution";
import {
  startProjectFormSchema,
  type StartProjectFormValues,
} from "./startProjectSchema";
import {
  previewDesignJobPacks,
  projectStartOptionsQuery,
  startProject,
} from "@/api/projects";
import { siteLayoutQuery } from "@/api/siteLayout";
import { SiteLayoutBuilder } from "@/components/site-layout/SiteLayoutBuilder";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  SearchableMultiSelect,
  SearchableSelect,
  type SearchableSelectOption,
} from "@/components/ui/searchable-select";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { SEMANTIC_BADGE_CLASSES } from "./projectBadgeStyles";

function dateAfter(days: number) {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return date.toISOString().slice(0, 10);
}

export { startProjectFormSchema, type StartProjectFormValues };

type DraftScheduleRow = {
  localId: string;
  title: string;
  billingPercentage: string;
  triggerType: PaymentTriggerType;
  requiredGateType: PaymentTriggerGateCode | null;
};

function defaultDraftScheduleRows(): DraftScheduleRow[] {
  return [
    {
      localId: "adv",
      title: "Advance / Mobilization Payment",
      billingPercentage: "50.00",
      triggerType: "on_project_start",
      requiredGateType: null,
    },
    {
      localId: "pod",
      title: "Material Delivery at Site (POD)",
      billingPercentage: "30.00",
      triggerType: "on_gate_verified",
      requiredGateType: "pod_delivery",
    },
    {
      localId: "noc",
      title: "Installation, Testing & Fire NOC",
      billingPercentage: "15.00",
      triggerType: "on_gate_verified",
      requiredGateType: "noc_accepted",
    },
    {
      localId: "hnd",
      title: "Final Commissioning & Handover",
      billingPercentage: "5.00",
      triggerType: "on_gate_verified",
      requiredGateType: "handover_certified",
    },
  ];
}

export function StartProjectDialog({
  jobId,
  jobTitle,
}: {
  jobId: string;
  jobTitle: string;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const [duplicateProjectId, setDuplicateProjectId] = useState<string | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());
  const lastSubmittedSignatureRef = useRef<string | null>(null);
  const [selectedPackIds, setSelectedPackIds] = useState<string[]>([]);
  const [paceFactor, setPaceFactor] = useState<number>(1.0);
  const [scheduleRows, setScheduleRows] = useState<DraftScheduleRow[]>(() =>
    defaultDraftScheduleRows(),
  );
  const [selectedStructureIds, setSelectedStructureIds] = useState<string[]>([]);
  const [selectedFloorIds, setSelectedFloorIds] = useState<string[]>([]);
  const [scopeInitializedForSiteId, setScopeInitializedForSiteId] = useState<
    string | null
  >(null);
  const [markSingleArea, setMarkSingleArea] = useState(false);
  const [quickLayoutOpen, setQuickLayoutOpen] = useState(false);

  const options = useQuery(projectStartOptionsQuery(jobId, open));
  const packsQuery = useQuery(systemPacksQuery(open));
  const siteId = options.data?.context.siteId;
  const siteLayout = useQuery({
    ...siteLayoutQuery(siteId ?? ""),
    enabled: open && Boolean(siteId),
  });

  useEffect(() => {
    if (!siteId || !siteLayout.data) return;
    if (
      scopeInitializedForSiteId !== siteId ||
      (selectedStructureIds.length === 0 && siteLayout.data.structures.length > 0 && quickLayoutOpen)
    ) {
      setSelectedStructureIds(siteLayout.data.structures.map((s) => s.id));
      setSelectedFloorIds(
        siteLayout.data.structures.flatMap((s) => s.floors.map((f) => f.id)),
      );
      setScopeInitializedForSiteId(siteId);
    }
  }, [siteId, siteLayout.data, scopeInitializedForSiteId, selectedStructureIds.length, quickLayoutOpen]);

  const buildDefaultValues = (): StartProjectFormValues => ({
    title: jobTitle,
    designRevisionId: "",
    boqRevisionId: "none",
    manualFulfillmentPlan: false,
    projectManagerUserId: "",
    memberUserIds: [],
    startDate: dateAfter(0),
    targetCompletionDate: dateAfter(30),
    contractualCompletionDate: "",
    ldEnabled: false,
    ldRatePercentPerWeek: "0.50",
    ldCapPercent: "5.00",
    retentionPercent: "0.00",
    startReason: "",
    allowBackdateOverride: false,
    backdateOverrideReason: "",
    billingMode: "payment_schedule",
  });

  const form = useForm<StartProjectFormValues>({
    resolver: zodResolver(startProjectFormSchema) as never,
    defaultValues: buildDefaultValues(),
    mode: "onChange",
  });

  const watchedValues = useWatch({ control: form.control });
  const designRevisionId = watchedValues.designRevisionId ?? "";
  const boqRevisionId = watchedValues.boqRevisionId ?? "none";
  const projectManagerUserId = watchedValues.projectManagerUserId ?? "";
  const memberUserIds = watchedValues.memberUserIds ?? [];
  const startDateVal = watchedValues.startDate ?? "";
  const billingModeVal = watchedValues.billingMode ?? "payment_schedule";
  const ldEnabled = Boolean(watchedValues.ldEnabled);
  const allowBackdateOverride = Boolean(watchedValues.allowBackdateOverride);

  const corePackIds = useMemo(
    () => (packsQuery.data ?? []).filter((p) => p.isCore).map((p) => p.id),
    [packsQuery.data],
  );
  const allPreviewPackIds = useMemo(
    () => Array.from(new Set([...corePackIds, ...selectedPackIds])),
    [corePackIds, selectedPackIds],
  );

  const packPreviewQuery = useQuery({
    queryKey: [
      "projects",
      "start-pack-preview",
      jobId,
      allPreviewPackIds,
      startDateVal,
      paceFactor,
    ] as const,
    enabled:
      open &&
      Boolean(options.data?.acceptedQuotation) &&
      allPreviewPackIds.length > 0 &&
      /^\d{4}-\d{2}-\d{2}$/.test(startDateVal),
    queryFn: () =>
      previewDesignJobPacks(jobId, {
        packIds: allPreviewPackIds,
        anchorStartDate: startDateVal,
        paceFactor,
      }),
  });

  const schedulePctSum = useMemo(
    () =>
      scheduleRows.reduce(
        (s, r) => s.plus(new Decimal(r.billingPercentage || "0")),
        new Decimal(0),
      ),
    [scheduleRows],
  );

  const scheduleBreakdown = useMemo(() => {
    const q = options.data?.acceptedQuotation;
    const total = new Decimal(q?.grandTotal ?? "0");
    const cashPct = new Decimal(q?.cashPercentage ?? "0");
    const cashTotal = cashPct.gt(0)
      ? total.mul(cashPct).div(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
      : new Decimal("0.00");
    const nonCashTotal = total.minus(cashTotal).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    const nonCashRatio = total.gt(0) ? nonCashTotal.div(total) : new Decimal(1);

    let rAmt = new Decimal(0);
    let rNonCash = new Decimal(0);
    return {
      total: total.toFixed(2),
      nonCashTotal: nonCashTotal.toFixed(2),
      cashTotal: cashTotal.toFixed(2),
      rows: scheduleRows.map((row, idx) => {
        const pct = new Decimal(row.billingPercentage || "0");
        const isLast = idx === scheduleRows.length - 1 && schedulePctSum.eq(100);
        const amt = isLast
          ? total.minus(rAmt).toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
          : total.mul(pct).div(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
        rAmt = rAmt.plus(amt);
        const nc = isLast
          ? Decimal.max(0, Decimal.min(amt, nonCashTotal.minus(rNonCash).toDecimalPlaces(2, Decimal.ROUND_HALF_UP)))
          : amt.mul(nonCashRatio).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
        rNonCash = rNonCash.plus(nc);
        const c = amt.minus(nc).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
        return {
          ...row,
          amount: amt.toFixed(2),
          nonCashAmount: nc.toFixed(2),
          cashAmount: c.toFixed(2),
        };
      }),
    };
  }, [options.data?.acceptedQuotation, scheduleRows, schedulePctSum]);

  const handleNormalizeSchedule = () => {
    if (scheduleRows.length === 0) return;
    const sum = scheduleRows.reduce(
      (s, r) => s.plus(new Decimal(r.billingPercentage || "0")),
      new Decimal(0),
    );
    let running = new Decimal(0);
    setScheduleRows((prev) =>
      prev.map((row, idx) => {
        if (idx === prev.length - 1) {
          return {
            ...row,
            billingPercentage: new Decimal(100)
              .minus(running)
              .toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
              .toFixed(2),
          };
        }
        const pct = sum.gt(0)
          ? new Decimal(row.billingPercentage || "0")
              .mul(100)
              .div(sum)
              .toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
          : new Decimal(100).div(prev.length).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
        running = running.plus(pct);
        return { ...row, billingPercentage: pct.toFixed(2) };
      }),
    );
  };

  // Rotate idempotency key when payload changes after an earlier failed submission attempt
  useEffect(() => {
    if (!lastSubmittedSignatureRef.current) return;
    const currentSignature = JSON.stringify(watchedValues);
    if (currentSignature !== lastSubmittedSignatureRef.current) {
      lastSubmittedSignatureRef.current = null;
      setIdempotencyKey(crypto.randomUUID());
    }
  }, [watchedValues]);

  const matchingBoqs = useMemo(
    () =>
      options.data?.boqRevisions.filter(
        (boq) => !designRevisionId || boq.designRevisionId === designRevisionId,
      ) ?? [],
    [options.data, designRevisionId],
  );

  const memberOptions = useMemo<SearchableSelectOption[]>(
    () =>
      (options.data?.eligibleMembers ?? []).map((member) => ({
        value: member.id,
        label: member.name,
        meta: member.isOnLeave ? `${member.email} · On Leave` : member.email,
        keywords: [member.email, member.isOnLeave ? "leave" : "active"],
      })),
    [options.data],
  );

  const teamMemberOptions = useMemo(
    () => memberOptions.filter((opt) => opt.value !== projectManagerUserId),
    [memberOptions, projectManagerUserId],
  );

  const isBackdatedOver30Days = useMemo(() => {
    if (!startDateVal) return false;
    const today = new Date();
    const chosen = new Date(`${startDateVal}T00:00:00Z`);
    const diffDays = Math.floor((today.getTime() - chosen.getTime()) / 86400000);
    return diffDays > 30;
  }, [startDateVal]);

  const mutation = useMutation({
    mutationFn: async (values: StartProjectFormValues) => {
      const signature = JSON.stringify(values);
      lastSubmittedSignatureRef.current = signature;
      return startProject(jobId, {
        title: values.title.trim(),
        designRevisionId: values.designRevisionId,
        boqRevisionId: values.boqRevisionId === "none" ? undefined : values.boqRevisionId,
        manualFulfillmentPlan:
          values.boqRevisionId === "none" ? values.manualFulfillmentPlan : false,
        projectManagerUserId: values.projectManagerUserId,
        memberUserIds: values.memberUserIds.filter(
          (id) => id !== values.projectManagerUserId,
        ),
        startDate: values.startDate,
        targetCompletionDate: values.targetCompletionDate,
        contractualCompletionDate: values.contractualCompletionDate?.trim() || undefined,
        ldEnabled: values.ldEnabled,
        ldRatePercentPerWeek: values.ldRatePercentPerWeek,
        ldCapPercent: values.ldCapPercent,
        retentionPercent: values.retentionPercent,
        startReason: values.startReason.trim(),
        ...(values.allowBackdateOverride &&
        (values.backdateOverrideReason?.trim().length ?? 0) >= 5
          ? {
              allowBackdateOverride: true,
              backdateOverrideReason: values.backdateOverrideReason!.trim(),
            }
          : {}),
        billingMode: values.billingMode,
        selectedPackIds,
        paceFactor,
        ...(values.billingMode === "payment_schedule"
          ? {
              paymentScheduleRows: scheduleRows.map((r) => ({
                title: r.title.trim(),
                billingPercentage: new Decimal(r.billingPercentage || "0").toFixed(2),
                triggerType: r.triggerType,
                requiredGateType:
                  r.triggerType === "on_gate_verified" ? r.requiredGateType : null,
              })),
            }
          : {}),
        ...(siteLayout.data && siteLayout.data.structures.length > 0
          ? {
              scopedSiteStructureIds: selectedStructureIds,
              scopedSiteFloorIds: selectedFloorIds,
            }
          : {
              markSingleArea,
            }),
        idempotencyKey,
      });
    },
    async onSuccess(result) {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["projects"] }),
        queryClient.invalidateQueries({ queryKey: ["notifications"] }),
      ]);
      toast.success(
        "Project started from the approved design and accepted quotation baseline.",
      );
      lastSubmittedSignatureRef.current = null;
      setIdempotencyKey(crypto.randomUUID());
      form.reset(buildDefaultValues());
      setOpen(false);
      navigate(`/projects/${result.project.id}`);
    },
    async onError(error) {
      if (axios.isAxiosError<ApiErrorEnvelope>(error) && error.response?.status === 409) {
        const refreshed = await options.refetch();
        if (refreshed.data?.existingProjectId) {
          setDuplicateProjectId(refreshed.data.existingProjectId);
          return;
        }
      }
      toast.error(getApiErrorMessage(error));
    },
  });

  const handleSheetOpenChange = (next: boolean) => {
    if (next) {
      setDuplicateProjectId(null);
      lastSubmittedSignatureRef.current = null;
      setIdempotencyKey(crypto.randomUUID());
      setSelectedPackIds([]);
      setPaceFactor(1.0);
      setScheduleRows(defaultDraftScheduleRows());
      form.reset(buildDefaultValues());
      setOpen(true);
      return;
    }
    if (form.formState.isDirty && !mutation.isPending) {
      setConfirmDiscardOpen(true);
      return;
    }
    setOpen(false);
  };

  const confirmDiscardAndClose = () => {
    setConfirmDiscardOpen(false);
    lastSubmittedSignatureRef.current = null;
    form.reset(buildDefaultValues());
    setOpen(false);
  };

  const existingProjectLinkId =
    duplicateProjectId ?? options.data?.existingProjectId ?? null;

  return (
    <>
      <Sheet open={open} onOpenChange={handleSheetOpenChange}>
        <SheetTrigger asChild>
          <Button size="sm" className="h-8 text-xs">
            <FolderKanban className="mr-1.5 size-3.5" />
            Start project
          </Button>
        </SheetTrigger>
        <SheetContent
          side="right"
          className="flex w-full flex-col gap-0 overflow-hidden p-0 sm:max-w-4xl"
        >
          <SheetHeader className="shrink-0 border-b px-6 py-4 pr-12">
            <SheetTitle className="text-base font-semibold">
              Start Project
            </SheetTitle>
            <SheetDescription className="text-xs">
              Both a customer-approved design and an accepted quotation revision
              are required to start a project.
            </SheetDescription>
          </SheetHeader>

          {options.isPending ? (
            <div className="flex-1 space-y-3 overflow-y-auto px-6 py-5">
              <Skeleton className="h-12" />
              <Skeleton className="h-32" />
              <Skeleton className="h-12" />
            </div>
          ) : options.isError ? (
            <div className="flex-1 overflow-y-auto px-6 py-5">
              <Alert variant="destructive">
                <AlertTitle>Cannot load project-start options</AlertTitle>
                <AlertDescription className="text-xs">
                  {getApiErrorMessage(options.error)}
                </AlertDescription>
              </Alert>
            </div>
          ) : existingProjectLinkId ? (
            <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
              <Alert>
                <AlertTitle>Project already started</AlertTitle>
                <AlertDescription className="text-xs">
                  This opportunity already has a linked project. Duplicate project
                  creation is blocked.
                </AlertDescription>
              </Alert>
              <Button
                type="button"
                className="h-9 w-full text-xs"
                onClick={() => {
                  setOpen(false);
                  navigate(`/projects/${existingProjectLinkId}`);
                }}
              >
                Open existing project
              </Button>
            </div>
          ) : !options.data.context.siteId ||
            options.data.context.siteStatus !== "active" ? (
            <div className="flex-1 overflow-y-auto px-6 py-5">
              <Alert variant="destructive">
                <AlertTitle>Active site required</AlertTitle>
                <AlertDescription className="text-xs">
                  Link an active customer site to the opportunity before project
                  start.
                </AlertDescription>
              </Alert>
            </div>
          ) : !options.data.acceptedQuotation ? (
            <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
              <Alert variant="destructive">
                <AlertTitle>Accepted quotation required</AlertTitle>
                <AlertDescription className="text-xs">
                  A project can only be started after a quotation revision has
                  been formally accepted by the customer. Approve, issue, and
                  record customer acceptance in the Quotations workspace first.
                </AlertDescription>
              </Alert>
              <Button
                asChild
                variant="outline"
                className="h-9 w-full text-xs"
                onClick={() => setOpen(false)}
              >
                <Link to={`/engineering/design-jobs/${jobId}/quotations`}>
                  Open Quotations Workspace
                </Link>
              </Button>
            </div>
          ) : (
            <form
              className="flex min-h-0 flex-1 flex-col"
              onSubmit={form.handleSubmit((values) => mutation.mutate(values))}
            >
              <div className="grid flex-1 gap-4 overflow-y-auto px-6 py-5 sm:grid-cols-2">
                <Alert className="border-emerald-500/30 bg-emerald-500/5 sm:col-span-2">
                  <AlertTitle className="text-xs font-semibold">
                    Accepted Quotation: R
                    {options.data.acceptedQuotation.revisionNumber} ·{" "}
                    {options.data.acceptedQuotation.title}
                  </AlertTitle>
                  <AlertDescription className="font-mono text-xs tabular-nums">
                    {options.data.acceptedQuotation.currency}{" "}
                    {options.data.acceptedQuotation.grandTotal} · Evidence:{" "}
                    {options.data.acceptedQuotation.evidenceReference}
                  </AlertDescription>
                </Alert>

                <div className="space-y-1.5">
                  <Label htmlFor="sp-title" className="text-xs font-semibold">
                    Project title *
                  </Label>
                  <Input
                    id="sp-title"
                    className="h-9 text-sm"
                    {...form.register("title")}
                  />
                  {form.formState.errors.title && (
                    <p className="text-xs text-destructive">
                      {form.formState.errors.title.message}
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold">Customer site</Label>
                  <Input
                    className="h-9 text-sm"
                    value={`${options.data.context.customerName} · ${options.data.context.siteName}`}
                    readOnly
                  />
                </div>

                {/* Project Building Scope Selector */}
                {siteId && (
                  <div className="space-y-2 rounded-lg border bg-card p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <Label className="text-xs font-semibold">
                          Project Building Scope (Towers & Floors)
                        </Label>
                        <p className="text-[11px] text-muted-foreground">
                          Snapshot in-scope structures and floors for DPRs, MIRs, and snags.
                        </p>
                      </div>
                      {siteLayout.data && siteLayout.data.structures.length > 0 && (
                        <Badge variant="secondary" className="text-[11px]">
                          {selectedStructureIds.length}/{siteLayout.data.structures.length} Structures ·{" "}
                          {selectedFloorIds.length} Floors
                        </Badge>
                      )}
                    </div>

                    {siteLayout.isLoading ? (
                      <div className="flex items-center gap-2 text-xs text-muted-foreground">
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        Loading site layout...
                      </div>
                    ) : !siteLayout.data || siteLayout.data.structures.length === 0 ? (
                      <div className="space-y-2.5">
                        <Alert className="border-amber-500/40 bg-amber-500/10 text-amber-200">
                          <AlertTriangle className="h-4 w-4 text-amber-400" />
                          <AlertTitle className="text-xs font-semibold">
                            Site layout is pending (0 structures)
                          </AlertTitle>
                          <AlertDescription className="text-xs text-amber-100/90">
                            Generate towers & floors now or mark as a single-area site before starting.
                          </AlertDescription>
                        </Alert>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => setQuickLayoutOpen((v) => !v)}
                          >
                            {quickLayoutOpen
                              ? "Hide Quick Layout Builder"
                              : "Quick Generate Building Layout"}
                          </Button>
                          <label className="flex cursor-pointer items-center gap-2 text-xs">
                            <Checkbox
                              checked={markSingleArea}
                              onCheckedChange={(checked) =>
                                setMarkSingleArea(checked === true)
                              }
                            />
                            <span>Mark as Single-Area / No Floors</span>
                          </label>
                        </div>
                        {quickLayoutOpen && (
                          <div className="rounded-md border bg-background p-2.5">
                            <SiteLayoutBuilder mode="live" siteId={siteId} />
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                        {siteLayout.data.structures.map((structure) => {
                          const isStructChecked = selectedStructureIds.includes(
                            structure.id,
                          );
                          const floorIds = structure.floors.map((f) => f.id);
                          const checkedFloorCount = floorIds.filter((id) =>
                            selectedFloorIds.includes(id),
                          ).length;
                          return (
                            <div
                              key={structure.id}
                              className="rounded-md border bg-muted/20 p-2"
                            >
                              <label className="flex cursor-pointer items-center justify-between gap-2 text-xs font-medium">
                                <span className="flex items-center gap-2">
                                  <Checkbox
                                    checked={isStructChecked}
                                    onCheckedChange={(checked) => {
                                      if (checked === true) {
                                        setSelectedStructureIds((prev) =>
                                          Array.from(new Set([...prev, structure.id])),
                                        );
                                        setSelectedFloorIds((prev) =>
                                          Array.from(new Set([...prev, ...floorIds])),
                                        );
                                      } else {
                                        setSelectedStructureIds((prev) =>
                                          prev.filter((id) => id !== structure.id),
                                        );
                                        setSelectedFloorIds((prev) =>
                                          prev.filter((id) => !floorIds.includes(id)),
                                        );
                                      }
                                    }}
                                  />
                                  <span>{structure.name}</span>
                                  <Badge variant="outline" className="text-[10px] capitalize">
                                    {structure.structureType}
                                  </Badge>
                                </span>
                                <span className="text-[11px] text-muted-foreground">
                                  {checkedFloorCount}/{structure.floors.length} floors
                                </span>
                              </label>
                              {isStructChecked && structure.floors.length > 0 && (
                                <div className="mt-2 flex flex-wrap gap-1.5 pl-6">
                                  {structure.floors.map((floor) => {
                                    const floorChecked = selectedFloorIds.includes(
                                      floor.id,
                                    );
                                    return (
                                      <button
                                        key={floor.id}
                                        type="button"
                                        onClick={() => {
                                          setSelectedFloorIds((prev) =>
                                            floorChecked
                                              ? prev.filter((id) => id !== floor.id)
                                              : [...prev, floor.id],
                                          );
                                        }}
                                        className={`rounded border px-2 py-0.5 text-[11px] transition-colors ${
                                          floorChecked
                                            ? "border-primary/50 bg-primary/15 text-primary font-medium"
                                            : "border-border bg-background text-muted-foreground"
                                        }`}
                                      >
                                        {floor.name}
                                      </button>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold">
                    Approved design revision *
                  </Label>
                  <Controller
                    control={form.control}
                    name="designRevisionId"
                    render={({ field }) => (
                      <Select
                        value={field.value}
                        onValueChange={(value) => {
                          field.onChange(value);
                          form.setValue("boqRevisionId", "none", { shouldDirty: true });
                        }}
                      >
                        <SelectTrigger className="h-9 text-xs">
                          <SelectValue placeholder="Choose exact revision" />
                        </SelectTrigger>
                        <SelectContent>
                          {options.data.designRevisions.map((revision) => (
                            <SelectItem
                              value={revision.id}
                              key={revision.id}
                              className="text-xs"
                            >
                              R{revision.revisionNumber} · {revision.title}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  />
                  {form.formState.errors.designRevisionId && (
                    <p className="text-xs text-destructive">
                      {form.formState.errors.designRevisionId.message}
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold">
                    Approved BOQ (optional)
                  </Label>
                  <Controller
                    control={form.control}
                    name="boqRevisionId"
                    render={({ field }) => (
                      <Select value={field.value} onValueChange={field.onChange}>
                        <SelectTrigger className="h-9 text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="none" className="text-xs">
                            No BOQ linked at start
                          </SelectItem>
                          {matchingBoqs.map((boq) => (
                            <SelectItem
                              value={boq.id}
                              key={boq.id}
                              className="text-xs"
                            >
                              R{boq.revisionNumber} · {boq.title}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  />
                  {boqRevisionId === "none" && (
                    <Controller
                      control={form.control}
                      name="manualFulfillmentPlan"
                      render={({ field }) => (
                        <label className="mt-2 flex cursor-pointer items-start gap-2 rounded-md border bg-muted/30 p-2 text-xs">
                          <Checkbox
                            checked={field.value}
                            onCheckedChange={(checked) => field.onChange(checked === true)}
                          />
                          <span className="leading-snug">
                            Confirm manual procurement / material planning without
                            an approved BOQ revision
                          </span>
                        </label>
                      )}
                    />
                  )}
                  {form.formState.errors.manualFulfillmentPlan && (
                    <p className="text-xs text-destructive">
                      {form.formState.errors.manualFulfillmentPlan.message}
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="sp-start" className="text-xs font-semibold">
                    Actual start date *
                  </Label>
                  <Input
                    id="sp-start"
                    type="date"
                    className="h-9 font-mono text-sm tabular-nums"
                    {...form.register("startDate")}
                  />
                  {form.formState.errors.startDate && (
                    <p className="text-xs text-destructive">
                      {form.formState.errors.startDate.message}
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="sp-target" className="text-xs font-semibold">
                    Target completion date *
                  </Label>
                  <Input
                    id="sp-target"
                    type="date"
                    className="h-9 font-mono text-sm tabular-nums"
                    {...form.register("targetCompletionDate")}
                  />
                  {form.formState.errors.targetCompletionDate && (
                    <p className="text-xs text-destructive">
                      {form.formState.errors.targetCompletionDate.message}
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="sp-contract-date" className="text-xs font-semibold">
                    Contractual completion date (Optional)
                  </Label>
                  <Input
                    id="sp-contract-date"
                    type="date"
                    className="h-9 font-mono text-sm tabular-nums"
                    {...form.register("contractualCompletionDate")}
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="sp-retention" className="text-xs font-semibold">
                    Retention % (Optional)
                  </Label>
                  <Input
                    id="sp-retention"
                    className="h-9 font-mono text-sm tabular-nums"
                    {...form.register("retentionPercent")}
                  />
                  {form.formState.errors.retentionPercent && (
                    <p className="text-xs text-destructive">
                      {form.formState.errors.retentionPercent.message}
                    </p>
                  )}
                </div>

                <div className="space-y-2 rounded-md border bg-muted/20 p-3 sm:col-span-2">
                  <Controller
                    control={form.control}
                    name="ldEnabled"
                    render={({ field }) => (
                      <label className="flex cursor-pointer items-center gap-2 text-xs font-medium">
                        <Checkbox
                          checked={field.value}
                          onCheckedChange={(checked) => field.onChange(checked === true)}
                        />
                        Apply Liquidated Damages (LD) Clause
                      </label>
                    )}
                  />
                  {ldEnabled && (
                    <div className="grid grid-cols-2 gap-2.5">
                      <div className="space-y-1">
                        <Label className="text-xs">LD Rate (%/week)</Label>
                        <Input
                          className="h-8 font-mono text-xs tabular-nums"
                          {...form.register("ldRatePercentPerWeek")}
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-xs">LD Cap (%)</Label>
                        <Input
                          className="h-8 font-mono text-xs tabular-nums"
                          {...form.register("ldCapPercent")}
                        />
                      </div>
                    </div>
                  )}
                </div>

                {isBackdatedOver30Days && (
                  <div className="space-y-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 sm:col-span-2">
                    <Controller
                      control={form.control}
                      name="allowBackdateOverride"
                      render={({ field }) => (
                        <label className="flex cursor-pointer items-center gap-2 text-xs font-medium">
                          <Checkbox
                            checked={field.value}
                            onCheckedChange={(checked) => field.onChange(checked === true)}
                          />
                          Management / Admin backdate override (&gt; 30 days)
                        </label>
                      )}
                    />
                    {allowBackdateOverride && (
                      <div className="space-y-1">
                        <Input
                          placeholder="Backdate authorization reason (min 5 chars)..."
                          className="h-8 text-xs"
                          {...form.register("backdateOverrideReason")}
                        />
                        {form.formState.errors.backdateOverrideReason && (
                          <p className="text-xs text-destructive">
                            {form.formState.errors.backdateOverrideReason.message}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                )}

                <div className="space-y-1.5 sm:col-span-2">
                  <Label className="text-xs font-semibold">Project Manager *</Label>
                  <Controller
                    control={form.control}
                    name="projectManagerUserId"
                    render={({ field }) => (
                      <SearchableSelect
                        value={field.value}
                        onValueChange={(nextManagerId) => {
                          field.onChange(nextManagerId);
                          form.setValue(
                            "memberUserIds",
                            memberUserIds.filter((id) => id !== nextManagerId),
                            { shouldDirty: true },
                          );
                        }}
                        options={memberOptions}
                        placeholder="Select project manager"
                        searchPlaceholder="Search manager name or email..."
                        emptyText="No eligible manager found."
                        renderOption={(opt) => {
                          const rawMember = options.data?.eligibleMembers.find(
                            (m) => m.id === opt.value,
                          );
                          return (
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2">
                                <span className="truncate text-xs font-medium text-foreground">
                                  {opt.label}
                                </span>
                                {rawMember?.isOnLeave && (
                                  <Badge
                                    variant="outline"
                                    className={cn(
                                      "h-4 rounded-md px-1.5 text-xs font-medium",
                                      SEMANTIC_BADGE_CLASSES.attention,
                                    )}
                                  >
                                    On Leave
                                  </Badge>
                                )}
                              </div>
                              <p className="truncate font-mono text-xs text-muted-foreground">
                                {rawMember?.email ?? opt.meta}
                              </p>
                            </div>
                          );
                        }}
                      />
                    )}
                  />
                  {form.formState.errors.projectManagerUserId && (
                    <p className="text-xs text-destructive">
                      {form.formState.errors.projectManagerUserId.message}
                    </p>
                  )}
                </div>

                <div className="space-y-2 sm:col-span-2">
                  <Label className="text-xs font-semibold">
                    Project Team Members ({memberUserIds.length} selected)
                  </Label>
                  <Controller
                    control={form.control}
                    name="memberUserIds"
                    render={({ field }) => (
                      <SearchableMultiSelect
                        values={field.value}
                        onValuesChange={field.onChange}
                        options={teamMemberOptions}
                        placeholder="Search and assign project team members..."
                        searchPlaceholder="Search team member name or email..."
                        emptyText="No matching team members."
                        renderOption={(opt) => {
                          const rawMember = options.data?.eligibleMembers.find(
                            (m) => m.id === opt.value,
                          );
                          return (
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2">
                                <span className="truncate text-xs font-medium text-foreground">
                                  {opt.label}
                                </span>
                                {rawMember?.isOnLeave && (
                                  <Badge
                                    variant="outline"
                                    className={cn(
                                      "h-4 rounded-md px-1.5 text-xs font-medium",
                                      SEMANTIC_BADGE_CLASSES.attention,
                                    )}
                                  >
                                    On Leave
                                  </Badge>
                                )}
                              </div>
                              <p className="truncate font-mono text-xs text-muted-foreground">
                                {rawMember?.email ?? opt.meta}
                              </p>
                            </div>
                          );
                        }}
                      />
                    )}
                  />
                  {memberUserIds.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {memberUserIds.map((uid) => {
                        const member = options.data?.eligibleMembers.find(
                          (m) => m.id === uid,
                        );
                        if (!member) return null;
                        return (
                          <Badge
                            key={uid}
                            variant="secondary"
                            className="gap-1 rounded-md pr-1 text-xs font-normal"
                          >
                            <span>{member.name}</span>
                            {member.isOnLeave && (
                              <span className="text-amber-600 dark:text-amber-400">
                                (Leave)
                              </span>
                            )}
                            <button
                              type="button"
                              aria-label={`Remove ${member.name}`}
                              onClick={() =>
                                form.setValue(
                                  "memberUserIds",
                                  memberUserIds.filter((id) => id !== uid),
                                  { shouldDirty: true },
                                )
                              }
                              className="rounded-sm p-0.5 hover:bg-muted"
                            >
                              <X className="size-3" />
                            </button>
                          </Badge>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Section 1: Systems in Scope */}
                <div className="space-y-3 rounded-md border border-border bg-card p-4 sm:col-span-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                        1. Systems in Scope
                      </h3>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        Core packs are always included. Select fire safety systems covered by this contract.
                      </p>
                    </div>
                    <Badge variant="outline" className="font-mono text-xs tabular-nums">
                      {allPreviewPackIds.length} pack(s)
                    </Badge>
                  </div>

                  {packsQuery.isPending ? (
                    <Skeleton className="h-24" />
                  ) : (
                    <div className="grid gap-2 sm:grid-cols-2">
                      {(packsQuery.data ?? []).map((pack) => {
                        const checked = pack.isCore || selectedPackIds.includes(pack.id);
                        return (
                          <label
                            key={pack.id}
                            className={cn(
                              "flex cursor-pointer items-start gap-2.5 rounded-md border p-2.5 text-xs transition-colors",
                              checked
                                ? "border-primary/40 bg-primary/5"
                                : "border-border hover:bg-muted/40",
                              pack.isCore && "cursor-default",
                            )}
                          >
                            <Checkbox
                              checked={checked}
                              disabled={pack.isCore}
                              onCheckedChange={(v) => {
                                if (pack.isCore) return;
                                setSelectedPackIds((prev) =>
                                  v === true
                                    ? Array.from(new Set([...prev, pack.id]))
                                    : prev.filter((id) => id !== pack.id),
                                );
                              }}
                              className="mt-0.5"
                            />
                            <div className="min-w-0 flex-1 space-y-0.5">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-medium text-foreground">{pack.name}</span>
                                <span className="font-mono text-xs text-muted-foreground">
                                  {pack.code}
                                </span>
                                {pack.isCore && (
                                  <Badge variant="secondary" className="gap-1 px-1.5 py-0 text-xs">
                                    <Lock className="size-2.5" />
                                    Core
                                  </Badge>
                                )}
                              </div>
                              <p className="text-xs text-muted-foreground">
                                {pack.tasks.length} task(s)
                                {pack.description ? ` · ${pack.description}` : ""}
                              </p>
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Section 2: Pace & Schedule Preview */}
                <div className="space-y-3 rounded-md border border-border bg-card p-4 sm:col-span-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                        2. Pace &amp; Working-Day Schedule Preview
                      </h3>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        Excludes Sundays and active company holidays (IST).
                      </p>
                    </div>
                    <div className="inline-flex rounded-md border border-border bg-muted/40 p-0.5">
                      {[
                        { label: "Fast 0.75x", value: 0.75 },
                        { label: "Standard 1.0x", value: 1.0 },
                        { label: "Large 1.5x", value: 1.5 },
                      ].map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => setPaceFactor(opt.value)}
                          className={cn(
                            "rounded-sm px-2.5 py-1 text-xs font-medium transition-colors",
                            paceFactor === opt.value
                              ? "bg-card text-foreground shadow-sm"
                              : "text-muted-foreground hover:text-foreground",
                          )}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {packPreviewQuery.data && (
                    <div className="space-y-2.5">
                      {packPreviewQuery.data.hasPastTargetDates && (
                        <Alert className="border-amber-500/40 bg-amber-500/10">
                          <AlertTriangle className="size-4 text-amber-600" />
                          <AlertDescription className="text-xs">
                            Notice: Anchor start date places one or more planned dates in the past relative to today (IST).
                          </AlertDescription>
                        </Alert>
                      )}
                      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                        {packPreviewQuery.data.milestones.map((ms) => (
                          <div
                            key={ms.packId}
                            className="rounded-md border border-border bg-muted/20 p-2.5 text-xs"
                          >
                            <div className="flex items-center justify-between gap-1">
                              <span className="font-medium text-foreground">{ms.packName}</span>
                              <span className="font-mono text-xs text-muted-foreground tabular-nums">
                                {ms.progressWeight}%
                              </span>
                            </div>
                            <p className="mt-1 font-mono text-xs text-muted-foreground tabular-nums">
                              Target {ms.targetDate} · {ms.durationDays}d
                            </p>
                          </div>
                        ))}
                      </div>
                      {packPreviewQuery.data.skippedTasks.length > 0 && (
                        <p className="text-xs text-muted-foreground">
                          Pruned cross-system tasks not required by selected packs:{" "}
                          {packPreviewQuery.data.skippedTasks.map((s) => s.code).join(", ")}
                        </p>
                      )}
                      <div className="flex items-center justify-between text-xs text-muted-foreground">
                        <span>
                          Snapped start:{" "}
                          <span className="font-mono text-foreground tabular-nums">
                            {packPreviewQuery.data.snappedStartDate}
                          </span>{" "}
                          → Projected finish:{" "}
                          <span className="font-mono text-foreground tabular-nums">
                            {packPreviewQuery.data.projectedEndDate}
                          </span>
                        </span>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-7 text-xs"
                          onClick={() =>
                            form.setValue(
                              "targetCompletionDate",
                              packPreviewQuery.data.projectedEndDate,
                              { shouldDirty: true },
                            )
                          }
                        >
                          Sync Target Completion
                        </Button>
                      </div>
                    </div>
                  )}
                </div>

                {/* Section 3: Separate Payment Schedule */}
                <div className="space-y-3 rounded-md border border-border bg-card p-4 sm:col-span-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                        3. Payment Schedule &amp; Cash / Non-Cash Split
                      </h3>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        Billing checkpoints stay independent from execution task durations.
                      </p>
                    </div>
                    <Select
                      value={billingModeVal}
                      onValueChange={(v) =>
                        form.setValue(
                          "billingMode",
                          v as "payment_schedule" | "legacy_milestone",
                          { shouldDirty: true },
                        )
                      }
                    >
                      <SelectTrigger className="h-8 w-56 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="payment_schedule" className="text-xs">
                          Payment Schedule (Recommended)
                        </SelectItem>
                        <SelectItem value="legacy_milestone" className="text-xs">
                          Legacy Execution Milestones
                        </SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  {billingModeVal === "payment_schedule" && (
                    <div className="space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-muted/30 px-3 py-2 text-xs">
                        <span className="font-mono tabular-nums">
                          Total: INR {scheduleBreakdown.total} · Non-Cash Ceiling: INR{" "}
                          {scheduleBreakdown.nonCashTotal} · Cash: INR {scheduleBreakdown.cashTotal}
                        </span>
                        <div className="flex items-center gap-2">
                          <span
                            className={cn(
                              "font-mono font-semibold tabular-nums",
                              schedulePctSum.eq(100) ? "text-emerald-600" : "text-destructive",
                            )}
                          >
                            Sum: {schedulePctSum.toFixed(2)}%
                          </span>
                          {!schedulePctSum.eq(100) && (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="h-7 text-xs"
                              onClick={handleNormalizeSchedule}
                            >
                              Normalize to 100%
                            </Button>
                          )}
                        </div>
                      </div>

                      <div className="space-y-2">
                        {scheduleBreakdown.rows.map((row, idx) => (
                          <div
                            key={row.localId}
                            className="grid grid-cols-12 items-center gap-2 rounded-md border p-2"
                          >
                            <Input
                              value={row.title}
                              onChange={(e) =>
                                setScheduleRows((prev) =>
                                  prev.map((r, i) =>
                                    i === idx ? { ...r, title: e.target.value } : r,
                                  ),
                                )
                              }
                              className="col-span-12 h-8 text-xs sm:col-span-4"
                              placeholder="Payment stage title"
                            />
                            <Input
                              type="number"
                              step="0.01"
                              value={row.billingPercentage}
                              onChange={(e) =>
                                setScheduleRows((prev) =>
                                  prev.map((r, i) =>
                                    i === idx ? { ...r, billingPercentage: e.target.value } : r,
                                  ),
                                )
                              }
                              className="col-span-4 h-8 text-right font-mono text-xs tabular-nums sm:col-span-2"
                            />
                            <Select
                              value={
                                row.triggerType === "on_gate_verified"
                                  ? `gate:${row.requiredGateType ?? "pod_delivery"}`
                                  : row.triggerType
                              }
                              onValueChange={(val) =>
                                setScheduleRows((prev) =>
                                  prev.map((r, i) => {
                                    if (i !== idx) return r;
                                    if (val.startsWith("gate:")) {
                                      return {
                                        ...r,
                                        triggerType: "on_gate_verified",
                                        requiredGateType: val.slice(5) as PaymentTriggerGateCode,
                                      };
                                    }
                                    return {
                                      ...r,
                                      triggerType: val as PaymentTriggerType,
                                      requiredGateType: null,
                                    };
                                  }),
                                )
                              }
                            >
                              <SelectTrigger className="col-span-8 h-8 text-xs sm:col-span-3">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="on_project_start" className="text-xs">
                                  On Project Start
                                </SelectItem>
                                <SelectItem value="gate:pod_delivery" className="text-xs">
                                  When All Materials Delivered (POD)
                                </SelectItem>
                                <SelectItem value="gate:noc_accepted" className="text-xs">
                                  When Fire NOC Accepted
                                </SelectItem>
                                <SelectItem value="gate:handover_certified" className="text-xs">
                                  When Handover Certified
                                </SelectItem>
                              </SelectContent>
                            </Select>
                            <div className="col-span-10 text-right font-mono text-xs tabular-nums text-muted-foreground sm:col-span-2">
                              NC {row.nonCashAmount}
                              {Number(row.cashAmount) > 0 ? ` · C ${row.cashAmount}` : ""}
                            </div>
                            <Button
                              type="button"
                              size="icon"
                              variant="ghost"
                              className="col-span-2 size-8 sm:col-span-1"
                              disabled={scheduleRows.length <= 1}
                              onClick={() =>
                                setScheduleRows((prev) => prev.filter((_, i) => i !== idx))
                              }
                            >
                              <Trash2 className="size-3.5 text-muted-foreground" />
                            </Button>
                          </div>
                        ))}
                      </div>

                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-8 text-xs"
                        onClick={() =>
                          setScheduleRows((prev) => [
                            ...prev,
                            {
                              localId: crypto.randomUUID(),
                              title: `Stage ${prev.length + 1}`,
                              billingPercentage: "0.00",
                              triggerType: "on_gate_verified",
                              requiredGateType: "handover_certified",
                            },
                          ])
                        }
                      >
                        <Plus className="mr-1.5 size-3.5" />
                        Add Payment Stage
                      </Button>
                    </div>
                  )}
                </div>

                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="sp-reason" className="text-xs font-semibold">
                    Start reason / authority *
                  </Label>
                  <Textarea
                    id="sp-reason"
                    rows={2}
                    maxLength={1000}
                    className="text-sm"
                    placeholder="Why work is authorized to begin from this approved design and accepted quotation"
                    {...form.register("startReason")}
                  />
                  {form.formState.errors.startReason && (
                    <p className="text-xs text-destructive">
                      {form.formState.errors.startReason.message}
                    </p>
                  )}
                </div>

                {mutation.isError && !existingProjectLinkId && (
                  <Alert className="sm:col-span-2" variant="destructive">
                    <AlertDescription className="text-xs">
                      {getApiErrorMessage(mutation.error)}
                    </AlertDescription>
                  </Alert>
                )}
              </div>

              <SheetFooter className="shrink-0 flex-row justify-end gap-2 border-t bg-card px-6 py-3">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-9 text-xs"
                  onClick={() => handleSheetOpenChange(false)}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  className="h-9 text-xs"
                  disabled={mutation.isPending}
                >
                  {mutation.isPending && (
                    <Loader2 className="mr-1.5 size-3.5 animate-spin" />
                  )}
                  {mutation.isPending ? "Starting..." : "Start project"}
                </Button>
              </SheetFooter>
            </form>
          )}
        </SheetContent>
      </Sheet>

      <Dialog open={confirmDiscardOpen} onOpenChange={setConfirmDiscardOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Discard unsaved project start details?</DialogTitle>
            <DialogDescription>
              Closing this sheet will clear the details you entered for starting the project.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setConfirmDiscardOpen(false)}
            >
              Keep Editing
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={confirmDiscardAndClose}
            >
              Discard
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
