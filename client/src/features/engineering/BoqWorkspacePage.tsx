import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useBlocker, useOutletContext, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  AlertTriangle,
  ArrowLeft,
  ClipboardList,
  FileSpreadsheet,
  Plus,
  RefreshCw,
  Save,
  Send,
  ShieldCheck,
  Wand2,
} from "lucide-react";
import type {
  PdfTemplateStyle,
  SharedDocumentData,
  SharedDocumentLine,
} from "@fire-safety/shared/pdf-templates";

import type { CurrentUser } from "@/api/auth";
import { getApiErrorMessage } from "@/api/client";
import { siteLayoutQuery } from "@/api/siteLayout";
import {
  applyBoqTemplate,
  boqCatalogQuery,
  boqCustomerExcelUrl,
  boqPdfUrl,
  boqTechnicalExcelUrl,
  boqWorkspaceQuery,
  createBoqRevision,
  reviewBoq,
  submitBoq,
  syncBoqLines,
  type BoqRevision,
  type BoqTemplateSummary,
} from "@/api/engineering";
import { StatusBadge } from "@/components/data-table/StatusBadge";
import {
  DocumentTemplateSwitcher,
  ExportPdfTemplateMenu,
  FullscreenToggleButton,
  LiveDocumentPreview,
  LivePreviewToggleButton,
  useFullscreenEscapeExit,
  useIsDesktopXl,
} from "@/components/shared/LiveDocumentPreview";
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
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { cn } from "@/lib/utils";
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { TooltipProvider } from "@/components/ui/tooltip";
import {
  InlineBoqGrid,
  makeClientId,
  toSyncLinesPayload,
  type InlineBoqLineValue,
} from "./components/InlineBoqGrid";
import { BoqExcelImportSheet } from "./boq-import/BoqExcelImportSheet";
import {
  ResolveDraftCustomSheet,
  type DraftLineResolveTarget,
} from "./boq-import/ResolveDraftCustomSheet";

type Modal =
  | "create"
  | "switch-template"
  | "bulk-section"
  | "bulk-quantity"
  | "bulk-delete"
  | "return-design-head";

export function BoqWorkspacePage() {
  const { jobId } = useParams();
  const { user } = useOutletContext<{ user: CurrentUser }>();
  const queryClient = useQueryClient();
  const workspace = useQuery(boqWorkspaceQuery(jobId));
  const catalog = useQuery(boqCatalogQuery(jobId));

  const [modal, setModal] = useState<Modal>();
  const [boq, setBoq] = useState<BoqRevision>();
  const [designRevisionId, setDesignRevisionId] = useState("");
  const [conflictBanner, setConflictBanner] = useState<string | null>(null);
  const [gridDirty, setGridDirty] = useState(false);
  const [customSections, setCustomSections] = useState<string[]>([]);
  const [showLivePreview, setShowLivePreview] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [templateOverride, setTemplateOverride] = useState<PdfTemplateStyle | undefined>();
  const [liveDraftByBoqId, setLiveDraftByBoqId] = useState<
    Record<string, { lines: InlineBoqLineValue[]; sectionOrder: string[] }>
  >({});
  const [saveTriggerNonce, setSaveTriggerNonce] = useState(0);
  const skipBlockerRef = useRef(false);
  const isDesktopXl = useIsDesktopXl();
  useFullscreenEscapeExit(isFullscreen, () => setIsFullscreen(false));

  // Template switch state
  const [switchTemplateId, setSwitchTemplateId] = useState("");
  const [createTemplateId, setCreateTemplateId] = useState("");
  const [createStartBlank, setCreateStartBlank] = useState(false);
  const [switchMode, setSwitchMode] = useState<"append" | "replace">("append");
  const [importSheetRevision, setImportSheetRevision] = useState<BoqRevision | null>(null);
  const [resolveDraftState, setResolveDraftState] = useState<{
    boqId: string;
    boqRowVersion: number;
    target: DraftLineResolveTarget;
  } | null>(null);

  useEffect(() => {
    if (!gridDirty) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [gridDirty]);

  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      !skipBlockerRef.current &&
      gridDirty &&
      currentLocation.pathname !== nextLocation.pathname,
  );

  const invalidate = () =>
    queryClient.invalidateQueries({
      queryKey: ["engineering", "design-job", jobId, "boqs"],
    });

  const handleMutationError = (error: unknown) => {
    const msg = getApiErrorMessage(error);
    if (
      typeof error === "object" &&
      error !== null &&
      "response" in error &&
      (error as { response?: { status?: number } }).response?.status === 409
    ) {
      setConflictBanner(
        "Another update changed this BOQ version (409 Conflict). Reload the latest BOQ before retrying — your unsaved inline rows remain preserved.",
      );
    }
    toast.error(msg);
  };

  const close = () => {
    setModal(undefined);
    setBoq(undefined);
  };

  const syncLinesMutation = useMutation({
    mutationFn: async ({
      revision,
      lines,
      sectionOrder,
    }: {
      revision: BoqRevision;
      lines: InlineBoqLineValue[];
      sectionOrder?: string[];
    }) => {
      if (!jobId) throw new Error("BOQ workspace is unavailable.");
      return syncBoqLines(jobId, revision.id, {
        rowVersion: revision.rowVersion,
        sectionOrder: sectionOrder ?? revision.sectionOrder ?? undefined,
        lines: toSyncLinesPayload(lines),
      });
    },
    async onSuccess(result) {
      setConflictBanner(null);
      setGridDirty(false);
      await invalidate();
      toast.success(`Saved ${result.technicalLines.length} BOQ line(s).`);
    },
    onError: handleMutationError,
  });

  const formMutation = useMutation({
    mutationFn: async (form: FormData) => {
      if (!jobId || !workspace.data || !modal) {
        throw new Error("BOQ workspace is unavailable.");
      }
      if (modal === "create") {
        const source = workspace.data.boqs[0];
        return createBoqRevision(jobId, {
          designRevisionId,
          templateId: createStartBlank ? undefined : (createTemplateId || undefined),
          startBlank: createStartBlank,
          sourceBoqRevisionId:
            source && source.status === "returned"
              ? source.id
              : undefined,
          title: String(form.get("title")),
          changeSummary: String(form.get("changeSummary")),
        });
      }
      if (!boq) throw new Error("BOQ revision is unavailable.");

      if (modal === "switch-template") {
        return applyBoqTemplate(jobId, boq.id, {
          expectedVersion: boq.rowVersion,
          templateId: switchTemplateId,
          mode: switchMode,
        });
      }

      return reviewBoq(jobId, boq.id, {
        decision: "returned",
        reason: String(form.get("reason")),
        expectedVersion: boq.rowVersion,
      });
    },
    async onSuccess() {
      setConflictBanner(null);
      if (modal === "switch-template") {
        setGridDirty(false);
      }
      await invalidate();
      close();
      toast.success("BOQ updated.");
    },
    onError: handleMutationError,
  });

  const workflow = useMutation({
    mutationFn: async ({
      revision,
      action,
    }: {
      revision: BoqRevision;
      action: "submit-quantity" | "approve-design-head";
    }) => {
      if (!jobId) return;
      if (action === "submit-quantity") {
        return submitBoq(jobId, revision.id, revision.rowVersion);
      }
      return reviewBoq(jobId, revision.id, {
        decision: "approved",
        expectedVersion: revision.rowVersion,
      });
    },
    async onSuccess() {
      setConflictBanner(null);
      await invalidate();
      toast.success("BOQ moved to the next workflow stage.");
    },
    onError: handleMutationError,
  });

  const workspaceBoqs = workspace.data?.boqs ?? [];
  const primaryBoq = workspaceBoqs.find((b) => b.canEditQuantity) ?? workspaceBoqs[0];
  const effectivePdfTemplate: PdfTemplateStyle =
    templateOverride ?? workspace.data?.documentBranding?.defaultPdfTemplate ?? "professional";

  const previewDocumentData = useMemo<SharedDocumentData | null>(() => {
    const job = workspace.data?.job;
    if (!primaryBoq || !job) return null;
    const draft = liveDraftByBoqId[primaryBoq.id];
    const sourceLines = draft
      ? draft.lines.map((l, idx) => ({
          id: l.id ?? l.clientId,
          clientId: l.clientId,
          parentLineId: l.parentLineId ?? null,
          parentClientId: l.parentClientId ?? null,
          lineVisibility: l.lineVisibility,
          section: l.section,
          categoryName: l.categoryName ?? null,
          categoryDisplayOrder: l.categoryDisplayOrder ?? null,
          lineNumber: idx + 1,
          sortOrder: idx + 1,
          itemCode: l.itemCode,
          itemName: l.itemName,
          specification: l.specification ?? "",
          variantLabel: l.variantLabel ?? null,
          familyId: l.familyId ?? null,
          familyCode: l.familyCode ?? null,
          familyName: l.familyName ?? null,
          familyScopeDescription: l.familyScopeDescription ?? null,
          groupVariantsInDocuments: l.familyGroupVariantsInDocuments ?? false,
          groupVariantsInPdf: l.familyGroupVariantsInPdf ?? false,
          sharedBoqDescription: l.familyScopeDescription ?? null,
          specificationValues: l.specificationValues ?? null,
          familySpecsMeta: l.familySpecsMeta ?? [],
          hasCustomSpecificationOverride: l.hasCustomSpecificationOverride ?? false,
          brandName: null,
          quantity: l.quantity || "0",
          unitSymbol: l.unitSymbol || "NOS",
          isRateOnly: Boolean(l.isRateOnly),
          tenderSectionPath: l.tenderSectionPath ?? null,
          tenderItemCode: l.tenderItemCode ?? null,
        }))
      : primaryBoq.technicalLines.map((l, idx) => ({
          id: l.id,
          clientId: l.id,
          parentLineId: l.parentLineId ?? null,
          parentClientId: l.parentLineId ?? null,
          lineVisibility: l.lineVisibility ?? "customer",
          section: l.section,
          categoryName: l.categoryName ?? null,
          categoryDisplayOrder: l.categoryDisplayOrder ?? null,
          lineNumber: l.lineNumber ?? idx + 1,
          sortOrder: l.sortOrder ?? idx + 1,
          itemCode: l.itemCode,
          itemName: l.itemName,
          specification: l.specification ?? "",
          variantLabel: l.variantLabel ?? null,
          familyId: l.familyId ?? null,
          familyCode: l.familyCode ?? null,
          familyName: l.familyName ?? null,
          familyScopeDescription: l.familyScopeDescription ?? l.sharedBoqDescription ?? null,
          groupVariantsInDocuments: l.familyGroupVariantsInDocuments ?? false,
          groupVariantsInPdf: l.familyGroupVariantsInPdf ?? false,
          sharedBoqDescription: l.sharedBoqDescription ?? null,
          specificationValues: l.specificationValues ?? null,
          familySpecsMeta: l.familySpecsMeta ?? [],
          hasCustomSpecificationOverride: l.hasCustomSpecificationOverride ?? false,
          brandName: l.brand ?? null,
          quantity: String(l.quantity),
          unitSymbol: l.unitSymbol,
          isRateOnly: Boolean(l.isRateOnly),
          tenderSectionPath: l.tenderSectionPath ?? null,
          tenderItemCode: l.tenderItemCode ?? null,
        }));

    const childrenByParent = new Map<string, SharedDocumentLine[]>();
    const mapToDocLine = (entry: (typeof sourceLines)[number]): SharedDocumentLine => ({
      section: entry.section,
      categoryName: entry.categoryName,
      categoryDisplayOrder: entry.categoryDisplayOrder,
      lineNumber: entry.lineNumber,
      sortOrder: entry.sortOrder,
      lineVisibility: entry.lineVisibility,
      itemCode: entry.itemCode,
      itemName:
        entry.lineVisibility === "internal_bundled"
          ? `↳ [Bundled] ${entry.itemName}`
          : entry.itemName,
      specification: entry.specification,
      variantLabel: entry.variantLabel,
      familyId: entry.familyId,
      familyCode: entry.familyCode,
      familyName: entry.familyName,
      familyScopeDescription: entry.familyScopeDescription,
      groupVariantsInDocuments: entry.groupVariantsInDocuments,
      groupVariantsInPdf: entry.groupVariantsInPdf,
      sharedBoqDescription: entry.sharedBoqDescription,
      specificationValues: entry.specificationValues,
      familySpecsMeta: entry.familySpecsMeta,
      hasCustomSpecificationOverride: entry.hasCustomSpecificationOverride,
      brandName: entry.brandName,
      quantity: entry.quantity,
      unitSymbol: entry.unitSymbol,
      isRateOnly: Boolean(entry.isRateOnly),
      tenderSectionPath: entry.tenderSectionPath ?? null,
      tenderItemCode: entry.tenderItemCode ?? null,
      unitRate: "0",
      supplyRate: "0",
      labourRate: "0",
      miscellaneousRate: "0",
      markupPercent: "0",
      markupAmount: "0",
      quotedUnitRate: "0",
      discountAmount: "0",
      lineTotal: "0",
    });

    for (const entry of sourceLines) {
      if (entry.lineVisibility === "internal_bundled") {
        const pKey = entry.parentClientId || entry.parentLineId;
        if (pKey) {
          const arr = childrenByParent.get(pKey) ?? [];
          arr.push(mapToDocLine(entry));
          childrenByParent.set(pKey, arr);
        }
      }
    }

    const lines: SharedDocumentLine[] = sourceLines
      .filter((entry) => entry.lineVisibility !== "internal_bundled")
      .map((entry) => ({
        ...mapToDocLine(entry),
        bundledChildren:
          childrenByParent.get(entry.clientId) ??
          (entry.id ? childrenByParent.get(entry.id) : undefined) ??
          [],
      }));

    return {
      documentTitle: "BILL OF QUANTITIES - TECHNICAL",
      quotationNumber: `BOQ R${primaryBoq.revisionNumber}`,
      revisionNumber: primaryBoq.revisionNumber,
      showPrices: false,
      template: effectivePdfTemplate,
      headerMode: workspace.data?.documentBranding?.headerMode,
      sectionBandColor: workspace.data?.documentBranding?.sectionBandColor,
      sectionOrder: draft ? draft.sectionOrder : (primaryBoq.sectionOrder ?? null),
      preview: primaryBoq.status !== "approved",
      details: {
        senderName: workspace.data?.documentBranding?.senderName,
        senderTagline: workspace.data?.documentBranding?.senderTagline ?? undefined,
        senderAddress: workspace.data?.documentBranding?.senderAddress ?? undefined,
        senderContact: workspace.data?.documentBranding?.senderContact ?? undefined,
        senderGstin: workspace.data?.documentBranding?.senderGstin ?? undefined,
      },
      customerName: job.customerName ?? job.title,
      title: primaryBoq.title,
      currency: primaryBoq.estimateCurrency,
      validityDays: 7,
      exclusions: "",
      deliveryTerms: "",
      paymentTerms: "",
      subtotal: "0",
      grandTotal: "0",
      lineDiscountTotal: "0",
      additionalDiscount: "0",
      taxLabel: null,
      taxAmount: "0",
      roundingAdjustment: "0",
      lines,
    };
  }, [
    primaryBoq,
    liveDraftByBoqId,
    effectivePdfTemplate,
    workspace.data?.documentBranding,
    workspace.data?.job,
  ]);

  const siteLayout = useQuery(siteLayoutQuery(workspace.data?.job.siteId));

  if (workspace.isPending) {
    return (
      <main className="mx-auto w-full max-w-[1800px] space-y-5 p-4 sm:p-6 lg:p-8">
        <Skeleton className="h-8 w-72" />
        <Skeleton className="h-36" />
        <Skeleton className="h-96" />
      </main>
    );
  }

  if (workspace.isError) {
    return (
      <main className="mx-auto max-w-4xl p-6">
        <Button asChild variant="ghost">
          <Link to={`/engineering/design-jobs/${jobId}`}>
            <ArrowLeft />
            Design job
          </Link>
        </Button>
        <Alert className="mt-6" variant="destructive">
          <AlertTitle>BOQ unavailable</AlertTitle>
          <AlertDescription>
            {getApiErrorMessage(workspace.error)}
          </AlertDescription>
        </Alert>
      </main>
    );
  }

  const {
    job,
    boqs,
    eligibleDesignRevisions,
    availableTemplates,
    canCreateBoq,
  } = workspace.data;
  const latestDesignId = eligibleDesignRevisions[0]?.id;
  const isAdmin = user.permissions.includes("system.access.all");
  const hasApprovedBoq = boqs.some((item) => item.status === "approved");
  const canCreate =
    canCreateBoq ??
    ((user.id === job.designerUserId || isAdmin) &&
      Boolean(latestDesignId) &&
      !boqs.some((item) => item.status === "draft") &&
      !hasApprovedBoq &&
      (boqs.length === 0 || boqs[0]!.status === "returned"));

  return (
    <TooltipProvider delayDuration={150}>
      <div className={isFullscreen ? "fixed inset-0 z-40 flex flex-col bg-background" : undefined}>
        {isFullscreen && primaryBoq && (
          <header className="h-12 shrink-0 border-b border-border bg-background px-4 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <span className="font-mono text-xs font-semibold text-primary">
                BOQ R{primaryBoq.revisionNumber}
              </span>
              <span className="truncate text-sm font-medium text-foreground">
                {primaryBoq.title}
              </span>
            </div>
            <div className="flex items-center gap-2">
              {primaryBoq.canEditQuantity && (
                <Button
                  type="button"
                  size="sm"
                  className="h-8 text-xs"
                  disabled={syncLinesMutation.isPending}
                  onClick={() => setSaveTriggerNonce((n) => n + 1)}
                >
                  <Save className="mr-1.5 size-3.5" />
                  Save
                </Button>
              )}
              <DocumentTemplateSwitcher
                value={effectivePdfTemplate}
                onChange={setTemplateOverride}
              />
              {jobId && (
                <ExportPdfTemplateMenu
                  professionalUrl={boqPdfUrl(jobId, primaryBoq.id, "professional")}
                  localUrl={boqPdfUrl(jobId, primaryBoq.id, "local")}
                  extraItems={
                    <DropdownMenuItem asChild>
                      <a href={boqCustomerExcelUrl(jobId, primaryBoq.id)}>
                        <FileSpreadsheet className="mr-2 size-3.5" />
                        Export Customer Excel
                      </a>
                    </DropdownMenuItem>
                  }
                />
              )}
              <LivePreviewToggleButton
                active={showLivePreview}
                onToggle={() => setShowLivePreview((prev) => !prev)}
              />
              <FullscreenToggleButton
                isFullscreen={isFullscreen}
                onToggle={() => setIsFullscreen(false)}
              />
            </div>
          </header>
        )}
        <div className={isFullscreen ? "flex-1 overflow-y-auto" : undefined}>
          <main
            className={
              isFullscreen
                ? "mx-auto w-full max-w-[1800px] p-4 pb-16"
                : "mx-auto w-full max-w-[1800px] p-4 sm:p-6 lg:p-8 pb-24"
            }
          >
        <Button asChild className="-ml-2 mb-2" variant="ghost">
          <Link to={`/engineering/design-jobs/${jobId}`}>
            <ArrowLeft className="h-4 w-4 mr-1.5" />
            {job.title}
          </Link>
        </Button>

        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-primary">
              Engineering · {job.leadNumber}
            </p>
            <h1 className="mt-1 text-2xl sm:text-3xl font-semibold tracking-tight">
              Technical BOQ
            </h1>
            <p className="mt-1.5 max-w-3xl text-sm text-muted-foreground leading-relaxed">
              Manage technical scope quantities, sections, and item ordering.
              Submit directly to the Design Head for approval — pricing and
              brand defaults are handled in Quotation.
            </p>
          </div>
          {canCreate && (
            <Button
              onClick={() => {
                setDesignRevisionId(latestDesignId!);
                const sectorTemplates = availableTemplates.filter(
                  (template) =>
                    template.sectorId === job.sectorId ||
                    template.sectorName === job.sectorName,
                );
                setCreateTemplateId(sectorTemplates.length === 1 ? sectorTemplates[0]!.id : "");
                setCreateStartBlank(false);
                setModal("create");
              }}
            >
              <Plus className="h-4 w-4 mr-1.5" />
              Create BOQ from template
            </Button>
          )}
        </div>

        {siteLayout.data && (
          <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
            <Badge variant="outline" className="font-normal">
              Site:{" "}
              {siteLayout.data.summary.activeStructureCount > 0
                ? `${siteLayout.data.summary.totalTowers > 0 ? `${siteLayout.data.summary.totalTowers} Tower${siteLayout.data.summary.totalTowers === 1 ? "" : "s"}` : `${siteLayout.data.summary.activeStructureCount} Structure${siteLayout.data.summary.activeStructureCount === 1 ? "" : "s"}`} · ${siteLayout.data.summary.activeFloorCount} Levels`
                : siteLayout.data.summary.layoutStatus === "not_applicable"
                  ? "No Building Layout Needed"
                  : "Layout Pending"}
            </Badge>
          </div>
        )}

        {job.designerUserId && job.designerUserId === job.designHeadUserId && (
          <Alert className="mt-4">
            <ShieldCheck className="h-4 w-4 text-primary" />
            <AlertTitle className="text-xs font-semibold">
              Self-assigned Design Head job
            </AlertTitle>
            <AlertDescription className="text-xs mt-0.5">
              Self-assigned job: you can prepare and submit CAD revisions and
              Technical BOQs, while internal approval requires another
              authorized reviewer (or audited administrator override).
            </AlertDescription>
          </Alert>
        )}

        {conflictBanner && (
          <Alert variant="destructive" className="mt-5">
            <AlertTriangle className="h-4 w-4" />
            <AlertTitle className="text-xs font-semibold">
              Concurrent edit conflict (409)
            </AlertTitle>
            <AlertDescription className="mt-1 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span>{conflictBanner}</span>
              <Button
                size="sm"
                variant="outline"
                onClick={async () => {
                  await invalidate();
                  setConflictBanner(null);
                }}
              >
                <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                Reload latest BOQ
              </Button>
            </AlertDescription>
          </Alert>
        )}

        {eligibleDesignRevisions.length === 0 && (
          <Alert className="mt-5">
            <AlertTitle className="text-xs font-semibold">
              Customer-approved design required
            </AlertTitle>
            <AlertDescription className="text-xs">
              Approve an exact design package before creating its sector-based
              BOQ.
            </AlertDescription>
          </Alert>
        )}

        <div
          className={
            showLivePreview && isDesktopXl && previewDocumentData
              ? "mt-6 grid grid-cols-[minmax(0,1.35fr)_minmax(420px,1fr)] gap-6 items-start"
              : undefined
          }
        >
        <section className={showLivePreview && isDesktopXl && previewDocumentData ? "space-y-6 min-w-0" : "mt-6 space-y-6"}>
          {boqs.length === 0 ? (
            <Card className="border-dashed">
              <CardContent className="py-16 text-center text-muted-foreground">
                <ClipboardList className="mx-auto mb-3 h-8 w-8 text-muted-foreground/60" />
                <p className="font-medium text-foreground">
                  No BOQ revision has been created
                </p>
                <p className="mt-1 text-xs max-w-md mx-auto">
                  If creation is blocked, ask the purchase manager to configure
                  a template for this lead’s market sector.
                </p>
              </CardContent>
            </Card>
          ) : (
            boqs.map((revision) => {
              const allSections = [
                ...new Set([
                  ...customSections,
                  ...revision.technicalLines.map((l) => l.section),
                ]),
              ].sort();
              const gridLines: InlineBoqLineValue[] = revision.technicalLines.map((line) => ({
                id: line.id,
                clientId: line.id || makeClientId(),
                parentLineId: line.parentLineId ?? null,
                parentClientId: line.parentLineId ?? null,
                lineVisibility: line.lineVisibility ?? "customer",
                itemId: line.itemId,
                itemCode: line.itemCode,
                itemName: line.itemName,
                specification: line.specification ?? null,
                variantLabel: line.variantLabel ?? null,
                categoryName: line.categoryName ?? null,
                categoryDisplayOrder: line.categoryDisplayOrder ?? null,
                familyId: line.familyId ?? null,
                familyCode: line.familyCode ?? null,
                familyName: line.familyName ?? null,
                familyScopeDescription: line.familyScopeDescription ?? null,
                familyGroupVariantsInDocuments: line.familyGroupVariantsInDocuments ?? false,
                familyGroupVariantsInPdf: line.familyGroupVariantsInPdf ?? false,
                specificationValues: line.specificationValues ?? null,
                familySpecsMeta: line.familySpecsMeta ?? [],
                hasCustomSpecificationOverride: line.hasCustomSpecificationOverride ?? false,
                unitId: line.unitId,
                unitSymbol: line.unitSymbol,
                allowFractional: line.allowFractional,
                itemType: line.itemType,
                catalogScope: line.catalogScope ?? "master",
                isRateOnly: line.isRateOnly ?? false,
                tenderSectionPath: line.tenderSectionPath ?? null,
                tenderItemCode: line.tenderItemCode ?? null,
                tenderDescription: line.tenderDescription ?? null,
                matchedVia: line.matchedVia ?? null,
                section: line.section,
                quantity: String(line.quantity),
                notes: line.notes ?? "",
              }));

              const draftCustomCount = revision.technicalLines.filter(
                (l) => l.catalogScope === "draft_custom",
              ).length;
              const canImportExcel =
                revision.canEditQuantity &&
                (user.permissions.includes("engineering.boq.import") ||
                  user.permissions.includes("system.access.all"));

              return (
                <Card key={revision.id} className="shadow-xs overflow-hidden">
                  <CardHeader className="border-b bg-card/60 pb-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge
                            variant="secondary"
                            className="font-mono text-xs font-semibold"
                          >
                            BOQ R{revision.revisionNumber}
                          </Badge>
                          <StatusBadge status={revision.status} />
                        </div>
                        <CardTitle className="text-lg font-semibold pt-1">
                          {revision.title}
                        </CardTitle>
                        <CardDescription className="text-xs">
                          {revision.templateNameSnapshot ?? "Legacy BOQ"} ·{" "}
                          {revision.changeSummary}
                        </CardDescription>
                        <div className="flex flex-wrap items-center gap-1.5 pt-1 text-[11px] text-muted-foreground">
                          <Badge
                            variant={
                              revision.status === "draft"
                                ? "default"
                                : "secondary"
                            }
                            className="text-[10px]"
                          >
                            1. Draft
                          </Badge>
                          <span>→</span>
                          <Badge
                            variant={
                              revision.status === "design_head_review" ||
                              revision.status === "submitted"
                                ? "default"
                                : revision.status === "approved"
                                  ? "secondary"
                                  : "outline"
                            }
                            className="text-[10px]"
                          >
                            2. Design Head Review
                          </Badge>
                          <span>→</span>
                          <Badge
                            variant={
                              revision.status === "approved"
                                ? "default"
                                : revision.status === "returned"
                                  ? "destructive"
                                  : "outline"
                            }
                            className="text-[10px]"
                          >
                            3.{" "}
                            {revision.status === "returned"
                              ? "Returned"
                              : "Approved"}
                          </Badge>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {canImportExcel && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setImportSheetRevision(revision)}
                          >
                            <FileSpreadsheet className="h-3.5 w-3.5 mr-1.5" />
                            Import Excel
                          </Button>
                        )}
                        {revision.canEditQuantity && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setBoq(revision);
                              setSwitchTemplateId(
                                revision.templateId ??
                                  availableTemplates[0]?.id ??
                                  "",
                              );
                              setSwitchMode("append");
                              setModal("switch-template");
                            }}
                          >
                            <Wand2 className="h-3.5 w-3.5 mr-1.5" />
                            Apply / Change Template
                          </Button>
                        )}

                        <LivePreviewToggleButton
                          active={showLivePreview}
                          onToggle={() => setShowLivePreview((prev) => !prev)}
                        />
                        <DocumentTemplateSwitcher
                          value={effectivePdfTemplate}
                          onChange={setTemplateOverride}
                        />
                        <ExportPdfTemplateMenu
                          label="BOQ PDF"
                          professionalUrl={boqPdfUrl(job.id, revision.id, "professional")}
                          localUrl={boqPdfUrl(job.id, revision.id, "local")}
                          extraItems={
                            <>
                              <DropdownMenuItem asChild>
                                <a href={boqCustomerExcelUrl(job.id, revision.id)}>
                                  <FileSpreadsheet className="mr-2 size-3.5" />
                                  Export Customer Excel
                                </a>
                              </DropdownMenuItem>
                              <DropdownMenuItem asChild>
                                <a href={boqTechnicalExcelUrl(job.id, revision.id)}>
                                  <FileSpreadsheet className="mr-2 size-3.5" />
                                  Export Technical Excel (All Rows)
                                </a>
                              </DropdownMenuItem>
                            </>
                          }
                        />
                        <FullscreenToggleButton
                          isFullscreen={isFullscreen}
                          onToggle={() => setIsFullscreen((prev) => !prev)}
                        />

                        {revision.canEditQuantity && (
                          <Button
                            size="sm"
                            disabled={
                              workflow.isPending ||
                              gridDirty ||
                              syncLinesMutation.isPending ||
                              revision.technicalLines.length === 0 ||
                              revision.technicalLines.some(
                                (line) => !line.isRateOnly && Number(line.quantity) <= 0,
                              )
                            }
                            onClick={() =>
                              workflow.mutate({
                                revision,
                                action: "submit-quantity",
                              })
                            }
                          >
                            <Send className="h-3.5 w-3.5 mr-1.5" />
                            Send to Design Head
                          </Button>
                        )}

                        {revision.canDesignHeadReview && (
                          <>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setBoq(revision);
                                setModal("return-design-head");
                              }}
                            >
                              Return
                            </Button>
                            <Button
                              size="sm"
                              disabled={workflow.isPending}
                              onClick={() =>
                                workflow.mutate({
                                  revision,
                                  action: "approve-design-head",
                                })
                              }
                            >
                              <ShieldCheck className="h-3.5 w-3.5 mr-1.5" />
                              Approve BOQ
                            </Button>
                          </>
                        )}
                      </div>
                    </div>
                  </CardHeader>

                  <CardContent className="space-y-4 p-4 sm:p-6">
                    {draftCustomCount > 0 && (
                      <Alert className="border-amber-500/40 bg-amber-500/10">
                        <AlertTriangle className="h-4 w-4 text-amber-600" />
                        <AlertTitle className="text-xs font-semibold">
                          {draftCustomCount} Draft Custom line(s) require resolution before Quotation Acceptance
                        </AlertTitle>
                        <AlertDescription className="text-xs">
                          Click <strong>Resolve</strong> on any Draft Custom badge below to promote the item to
                          Master Catalog or map it to an existing Master item.
                        </AlertDescription>
                      </Alert>
                    )}

                    <InlineBoqGrid
                      lines={gridLines}
                      resetKey={`${revision.id}:${revision.rowVersion}`}
                      catalogItems={catalog.data ?? []}
                      configurableFamilies={workspace.data?.families}
                      boqStatus={revision.status}
                      canReactivateInactive={
                        user.permissions.includes("system.access.all") ||
                        user.permissions.includes("procurement.item.manage")
                      }
                      sections={allSections}
                      sectionOrder={revision.sectionOrder}
                      availableCategories={workspace.data?.categories}
                      defaultSection={allSections[0] ?? "General"}
                      readOnly={!revision.canEditQuantity}
                      isSaving={syncLinesMutation.isPending}
                      saveLabel="Save BOQ Changes"
                      emptyHint="Click + Add Section or Apply / Change Template to build technical BOQ lines."
                      saveTriggerNonce={revision.id === primaryBoq?.id ? saveTriggerNonce : undefined}
                      onDirtyChange={revision.canEditQuantity ? setGridDirty : undefined}
                      onLinesChange={(nextLines, _dirty, nextOrder) => {
                        setLiveDraftByBoqId((prev) => ({
                          ...prev,
                          [revision.id]: { lines: nextLines, sectionOrder: nextOrder },
                        }));
                      }}
                      onAddSection={
                        revision.canEditQuantity
                          ? (sec) =>
                              setCustomSections((prev) =>
                                prev.includes(sec) ? prev : [...prev, sec],
                              )
                          : undefined
                      }
                      onResolveDraftLine={(line) => {
                        if (!line.id) return;
                        setResolveDraftState({
                          boqId: revision.id,
                          boqRowVersion: revision.rowVersion,
                          target: {
                            lineId: line.id,
                            itemCode: line.itemCode,
                            itemName: line.itemName,
                            specification: line.specification ?? '',
                            unitId: line.unitId,
                            unitSymbol: line.unitSymbol,
                            tenderDescription: line.tenderDescription ?? null,
                          },
                        });
                      }}
                      onSave={
                        revision.canEditQuantity
                          ? async (nextLines, nextSectionOrder) => {
                              await syncLinesMutation.mutateAsync({
                                revision,
                                lines: nextLines,
                                sectionOrder: nextSectionOrder,
                              });
                            }
                          : undefined
                      }
                    />

                    {/* Reviews Banner */}
                    {revision.reviews.length > 0 && (
                      <div className="grid gap-3 sm:grid-cols-2 pt-2">
                        {revision.reviews.map((review) => (
                          <Alert key={review.reviewStage}>
                            <ShieldCheck className="h-4 w-4" />
                            <AlertTitle className="capitalize text-xs font-semibold">
                              {review.reviewStage} Review: {review.decision}
                            </AlertTitle>
                            <AlertDescription className="text-xs text-muted-foreground">
                              {review.reason || "Approved without notes."}
                            </AlertDescription>
                          </Alert>
                        ))}
                      </div>
                    )}
                  </CardContent>
                </Card>
              );
            })
          )}
        </section>

        {showLivePreview && isDesktopXl && previewDocumentData && (
          <aside className="sticky top-14 max-h-[calc(100vh-5rem)] overflow-y-auto rounded-md border border-border bg-muted/40 p-4">
            <LiveDocumentPreview
              data={previewDocumentData}
              template={effectivePdfTemplate}
              documentBranding={workspace.data?.documentBranding}
            />
          </aside>
        )}
        </div>

        {showLivePreview && !isDesktopXl && previewDocumentData && (
          <Sheet open={showLivePreview} onOpenChange={setShowLivePreview}>
            <SheetContent side="right" size="xl">
              <SheetHeader>
                <SheetTitle>Live BOQ Document Preview</SheetTitle>
                <SheetDescription>
                  Switch between Professional and Local layouts cleanly before exporting.
                </SheetDescription>
              </SheetHeader>
              <SheetBody className="bg-muted/20 p-4">
                <LiveDocumentPreview
                  data={previewDocumentData}
                  template={effectivePdfTemplate}
                  documentBranding={workspace.data?.documentBranding}
                />
              </SheetBody>
            </SheetContent>
          </Sheet>
        )}

        <BoqDialog
          modal={modal}
          eligible={eligibleDesignRevisions}
          designRevisionId={designRevisionId}
          setDesignRevisionId={setDesignRevisionId}
          templates={availableTemplates}
          jobSectorId={job.sectorId}
          jobSectorName={job.sectorName}
          createTemplateId={createTemplateId}
          setCreateTemplateId={setCreateTemplateId}
          createStartBlank={createStartBlank}
          setCreateStartBlank={setCreateStartBlank}
          switchTemplateId={switchTemplateId}
          setSwitchTemplateId={setSwitchTemplateId}
          switchMode={switchMode}
          setSwitchMode={setSwitchMode}
          selectedCount={0}
          error={
            formMutation.isError
              ? getApiErrorMessage(formMutation.error)
              : undefined
          }
          busy={formMutation.isPending}
          onClose={close}
          onSubmit={(form) => formMutation.mutate(form)}
        />

        <Dialog
          open={blocker.state === "blocked"}
          onOpenChange={(open) => {
            if (!open && blocker.state === "blocked") blocker.reset();
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Discard unsaved BOQ edits?</DialogTitle>
              <DialogDescription>
                You have unsaved inline edits on this BOQ revision. Leaving now will discard them.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => blocker.state === "blocked" && blocker.reset()}
              >
                Stay on Page
              </Button>
              <Button
                type="button"
                variant="destructive"
                onClick={() => blocker.state === "blocked" && blocker.proceed()}
              >
                Leave &amp; Discard
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {importSheetRevision && jobId && (
          <BoqExcelImportSheet
            open={Boolean(importSheetRevision)}
            onOpenChange={(nextOpen) => {
              if (!nextOpen) setImportSheetRevision(null);
            }}
            jobId={jobId}
            revision={importSheetRevision}
            catalogItems={catalog.data ?? []}
            onCommitted={async () => {
              setGridDirty(false);
              await invalidate();
            }}
          />
        )}

        {jobId && resolveDraftState && (
          <ResolveDraftCustomSheet
            open={Boolean(resolveDraftState)}
            onOpenChange={(nextOpen) => {
              if (!nextOpen) setResolveDraftState(null);
            }}
            jobId={jobId}
            boqId={resolveDraftState.boqId}
            boqRowVersion={resolveDraftState.boqRowVersion}
            target={resolveDraftState.target}
            catalogItems={catalog.data ?? []}
            categories={workspace.data?.categories ?? []}
            families={workspace.data?.families ?? []}
            onResolved={async () => {
              await invalidate();
            }}
          />
        )}
      </main>
        </div>
      </div>
    </TooltipProvider>
  );
}

function BoqDialog({
  modal,
  eligible,
  designRevisionId,
  setDesignRevisionId,
  templates,
  switchTemplateId,
  setSwitchTemplateId,
  switchMode,
  setSwitchMode,
  jobSectorId,
  jobSectorName,
  createTemplateId,
  setCreateTemplateId,
  createStartBlank,
  setCreateStartBlank,
  selectedCount,
  error,
  busy,
  onClose,
  onSubmit,
}: {
  modal?: Exclude<Modal, "add-item">;
  eligible: Array<{ id: string; revisionNumber: number; title: string }>;
  designRevisionId: string;
  setDesignRevisionId: (value: string) => void;
  templates: BoqTemplateSummary[];
  switchTemplateId: string;
  setSwitchTemplateId: (value: string) => void;
  switchMode: "append" | "replace";
  setSwitchMode: (value: "append" | "replace") => void;
  jobSectorId?: string;
  jobSectorName?: string;
  createTemplateId: string;
  setCreateTemplateId: (value: string) => void;
  createStartBlank: boolean;
  setCreateStartBlank: (value: boolean) => void;
  selectedCount: number;
  error?: string;
  busy: boolean;
  onClose: () => void;
  onSubmit: (form: FormData) => void;
}) {
  const returning = modal === "return-design-head";
  const isSheetModal = modal === "create" || modal === "switch-template";
  const selectedTemplate = templates.find((t) => t.id === switchTemplateId);
  const titleMap: Record<Exclude<Modal, "add-item">, string> = {
    create: "Create Technical BOQ from Template",
    "switch-template": "Switch or Append BOQ Template",
    "bulk-section": `Assign Section (${selectedCount} items)`,
    "bulk-quantity": `Set Quantity (${selectedCount} items)`,
    "bulk-delete": `Remove ${selectedCount} Selected Item(s)?`,
    "return-design-head": "Return BOQ to Designer",
  };
  const description =
    modal === "create"
      ? "The lead market sector selects the initial template for technical scope and quantities."
      : modal === "switch-template"
        ? "Choose an active company BOQ template to replace current draft lines or append missing items."
        : returning
          ? "The submitted revision remains immutable; the designer can create a corrected revision."
          : "Server-side decimal validation and optimistic version checks apply.";

  const fieldsContent = (
    <div className="space-y-4">
      {modal === "create" && (
        <>
          <SelectField
            label="Customer-approved Design *"
            value={designRevisionId}
            onValueChange={setDesignRevisionId}
            items={eligible.map((item) => ({
              value: item.id,
              label: `R${item.revisionNumber} · ${item.title}`,
            }))}
          />
          <Field
            label="BOQ Title *"
            name="title"
            placeholder="e.g. Main Building Fire Protection BOQ"
            required
          />
          <TextField
            label="Change Summary *"
            name="changeSummary"
            placeholder="Initial technical scope from approved design baseline…"
            required
          />
          <div className="space-y-2">
            <Label>BOQ Starting Template *</Label>
            {(() => {
              const sectorTemplates = templates.filter(
                (template) =>
                  template.sectorId === jobSectorId ||
                  template.sectorName === jobSectorName,
              );
              const allTemplates = sectorTemplates.length > 1 ? sectorTemplates : templates;
              return (
                <>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {allTemplates.map((template) => (
                      <button
                        key={template.id}
                        type="button"
                        onClick={() => {
                          setCreateTemplateId(template.id);
                          setCreateStartBlank(false);
                        }}
                        className={cn(
                          "rounded-lg border p-3 text-left text-xs transition-colors",
                          !createStartBlank && createTemplateId === template.id
                            ? "border-primary bg-primary/10"
                            : "border-border bg-card hover:bg-muted/40",
                        )}
                      >
                        <span className="font-mono text-[10px] text-muted-foreground">
                          {template.code}
                        </span>
                        <p className="mt-1 font-semibold text-foreground">{template.name}</p>
                        <p className="mt-0.5 text-[11px] text-muted-foreground">
                          {template.sectorName} · {template.itemCount} items
                        </p>
                      </button>
                    ))}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant={createStartBlank ? "default" : "outline"}
                      onClick={() => {
                        setCreateStartBlank(true);
                        setCreateTemplateId("");
                      }}
                    >
                      Start Blank
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant={createStartBlank ? "outline" : "ghost"}
                      onClick={() => {
                        setCreateStartBlank(true);
                        setCreateTemplateId("");
                      }}
                    >
                      Import External Excel after creation
                    </Button>
                  </div>
                  {templates.length > allTemplates.length && (
                    <p className="text-[11px] text-muted-foreground">
                      Showing current sector templates. Other sectors remain available from the BOQ Templates page.
                    </p>
                  )}
                </>
              );
            })()}
          </div>
        </>
      )}

      {modal === "switch-template" && (
        <>
          <SelectField
            label="Target Template *"
            value={switchTemplateId}
            onValueChange={setSwitchTemplateId}
            items={templates.map((t) => ({
              value: t.id,
              label: `${t.sectorName} · ${t.name} (${t.itemCount} items)`,
            }))}
          />
          {selectedTemplate && (
            <div className="rounded-xl border bg-muted/30 p-3.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-semibold text-foreground">
                  {selectedTemplate.name}
                </p>
                <span className="font-mono text-xs text-muted-foreground">
                  {selectedTemplate.itemCount} items
                </span>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                Sector: {selectedTemplate.sectorName}
              </p>
            </div>
          )}
          <SelectField
            label="Application Mode"
            value={switchMode}
            onValueChange={(v) => setSwitchMode(v as "append" | "replace")}
            items={[
              {
                value: "append",
                label: "Append missing items (keep existing quantities)",
              },
              {
                value: "replace",
                label: "Replace existing items (reset draft lines)",
              },
            ]}
          />
          {switchMode === "replace" && (
            <Alert variant="destructive">
              <AlertTriangle className="size-4" />
              <AlertTitle className="text-xs font-semibold">
                Replace deletes current draft lines
              </AlertTitle>
              <AlertDescription className="text-xs">
                All current quantities in this draft revision will be cleared
                and replaced with the selected template items at 0 quantity.
              </AlertDescription>
            </Alert>
          )}
        </>
      )}

      {modal === "bulk-section" && (
        <Field
          label="Section / Group Name"
          name="sectionName"
          placeholder="e.g. Pump house, Hydrant riser"
          required
        />
      )}

      {modal === "bulk-quantity" && (
        <Field
          label="Quantity (enter 0 to clear)"
          name="quantity"
          inputMode="decimal"
          defaultValue="0"
          required
        />
      )}

      {modal === "bulk-delete" && (
        <Alert variant="destructive">
          <AlertDescription className="text-xs">
            This removes {selectedCount} item(s) from this draft BOQ and
            renumbers remaining rows sequentially.
          </AlertDescription>
        </Alert>
      )}

      {returning && (
        <TextField
          label="Return Reason *"
          name="reason"
          placeholder="Specify technical points to revise…"
          minLength={3}
          required
        />
      )}

      {error && (
        <Alert variant="destructive">
          <AlertDescription className="text-xs">{error}</AlertDescription>
        </Alert>
      )}
    </div>
  );

  const submitLabel = returning
    ? "Return BOQ"
    : modal === "bulk-delete"
      ? "Remove Selected"
      : modal === "switch-template"
        ? "Apply Template"
        : modal === "create"
          ? "Create BOQ"
          : "Save";

  const submitDisabled =
    busy ||
    (modal === "create" && (!designRevisionId || (!createStartBlank && !createTemplateId))) ||
    (modal === "switch-template" && !switchTemplateId);

  if (isSheetModal) {
    return (
      <Sheet
        open={Boolean(modal)}
        onOpenChange={(open) => {
          if (!open) onClose();
        }}
      >
        <SheetContent side="right" size="lg">
          <form
            className="flex h-full min-h-0 flex-col"
            onSubmit={(event) => {
              event.preventDefault();
              onSubmit(new FormData(event.currentTarget));
            }}
          >
            <SheetHeader>
              <SheetTitle>{modal ? titleMap[modal] : ""}</SheetTitle>
              <SheetDescription>{description}</SheetDescription>
            </SheetHeader>
            <SheetBody>{fieldsContent}</SheetBody>
            <SheetFooter>
              <Button type="button" variant="outline" size="sm" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={submitDisabled}>
                {submitLabel}
              </Button>
            </SheetFooter>
          </form>
        </SheetContent>
      </Sheet>
    );
  }

  return (
    <Dialog
      open={Boolean(modal)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent size="md" className="gap-0 overflow-hidden p-0">
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            onSubmit(new FormData(event.currentTarget));
          }}
        >
          <DialogHeader className="border-b border-border/80 px-6 py-4">
            <DialogTitle>{modal ? titleMap[modal] : ""}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>

          <DialogBody>{fieldsContent}</DialogBody>

          <DialogFooter className="bg-muted/25 px-6 py-3.5">
            <Button type="button" variant="outline" size="sm" onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="submit"
              size="sm"
              variant={modal === "bulk-delete" ? "destructive" : "default"}
              disabled={submitDisabled}
            >
              {submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Field({
  label,
  name,
  ...props
}: { label: string; name: string } & React.ComponentProps<typeof Input>) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={`boq-${name}`} className="text-xs font-semibold">
        {label}
      </Label>
      <Input
        id={`boq-${name}`}
        name={name}
        className="h-9 text-sm"
        {...props}
      />
    </div>
  );
}

function TextField({
  label,
  name,
  ...props
}: { label: string; name: string } & React.ComponentProps<typeof Textarea>) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={`boq-${name}`} className="text-xs font-semibold">
        {label}
      </Label>
      <Textarea
        id={`boq-${name}`}
        name={name}
        rows={3}
        className="text-sm"
        {...props}
      />
    </div>
  );
}

function SelectField({
  label,
  value,
  onValueChange,
  items,
}: {
  label: string;
  value: string;
  onValueChange: (value: string) => void;
  items: Array<{ value: string; label: string }>;
}) {
  return (
    <div className="space-y-1.5">
      <Label className="text-xs font-semibold">{label}</Label>
      <SearchableSelect
        value={value}
        onValueChange={onValueChange}
        options={items}
        placeholder="Select…"
        searchPlaceholder="Search…"
        triggerClassName="h-9 text-sm"
      />
    </div>
  );
}
