import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Link,
  useBlocker,
  useLocation,
  useNavigate,
  useOutletContext,
  useParams,
} from "react-router-dom";
import type { CurrentUser } from "@/api/auth";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import {
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  Copy,
  FileSpreadsheet,
  FolderPlus,
  Layers,
  Loader2,
  PackageSearch,
  PencilLine,
  Plus,
  Save,
  Search,
  ShieldCheck,
  X,
} from "lucide-react";

import { getApiErrorMessage } from "@/api/client";
import {
  boqTemplateCatalogQuery,
  boqTemplateDetailQuery,
  boqTemplateExcelUrl,
  boqTemplateOptionsQuery,
  cloneBoqTemplate,
  saveBoqTemplate,
  type BoqCatalogItem,
  type BoqTemplateStatus,
} from "@/api/engineering";
import {
  InlineBoqGrid,
  makeClientId,
  type InlineBoqLineValue,
} from "./components/InlineBoqGrid";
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
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import {
  boqTemplateBuilderSchema,
  countTemplateItemOccurrences,
  DEFAULT_TEMPLATE_SECTIONS,
  summarizeTemplateSections,
  type BoqTemplateBuilderFormValues,
} from "./boqTemplateBuilderHelpers";

const CATALOG_LIMIT = 30;

export function BoqTemplateBuilderPage() {
  const { templateId } = useParams<{ templateId?: string }>();
  const isEdit = Boolean(templateId);
  const location = useLocation();
  const navigate = useNavigate();
  const outletCtx = useOutletContext<{ user?: CurrentUser } | undefined>();
  const queryClient = useQueryClient();
  const canReactivateInactive = Boolean(
    outletCtx?.user?.permissions?.includes("system.access.all") ||
      outletCtx?.user?.permissions?.includes("procurement.item.manage"),
  );

  const basePath = location.pathname.startsWith("/masters")
    ? "/masters/boq-templates"
    : "/engineering/boq-templates";

  const options = useQuery(boqTemplateOptionsQuery);
  const detail = useQuery(boqTemplateDetailQuery(templateId));

  // Catalog drawer search & filtering
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [familyId, setFamilyId] = useState("");
  const [hideAdded, setHideAdded] = useState(false);
  const [catalogPage, setCatalogPage] = useState(1);
  const [selectedCatalogIds, setSelectedCatalogIds] = useState<Set<string>>(
    () => new Set(),
  );

  // Builder UI controls
  const [metaOpen, setMetaOpen] = useState(!isEdit);
  const [targetSection, setTargetSection] = useState("General");
  const [customSections, setCustomSections] = useState<string[]>([]);
  const [addingSection, setAddingSection] = useState(false);
  const [newSectionName, setNewSectionName] = useState("");
  const [externalInsertRequest, setExternalInsertRequest] = useState<{
    nonce: number;
    items: BoqCatalogItem[];
    section?: string;
  } | null>(null);
  const [gridDirty, setGridDirty] = useState(false);
  const [gridSectionOrder, setGridSectionOrder] = useState<string[]>([]);

  const skipBlockerRef = useRef(false);
  const initializedForIdRef = useRef<string | null>(null);
  const newSectionInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setCatalogPage(1);
    }, 280);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    if (addingSection) {
      newSectionInputRef.current?.focus();
    }
  }, [addingSection]);

  const catalog = useQuery({
    ...boqTemplateCatalogQuery({
      search: debouncedSearch || undefined,
      categoryId: categoryId || undefined,
      familyId: familyId || undefined,
      page: catalogPage,
      limit: CATALOG_LIMIT,
    }),
    enabled: catalogOpen || !options.data?.items?.length,
  });

  const form = useForm<BoqTemplateBuilderFormValues>({
    resolver: zodResolver(boqTemplateBuilderSchema),
    defaultValues: {
      name: "",
      code: "",
      sectorId: "",
      purposeId: "",
      description: "",
      status: "active",
      items: [],
    },
  });

  useEffect(() => {
    if (!isEdit) {
      if (initializedForIdRef.current !== "__new__") {
        initializedForIdRef.current = "__new__";
        setGridDirty(false);
        setGridSectionOrder([]);
        setMetaOpen(true);
        form.reset({
          name: "",
          code: "",
          sectorId: "",
          purposeId: "",
          description: "",
          status: "active",
          items: [],
        });
      }
      return;
    }
    if (
      !detail.data ||
      initializedForIdRef.current === `${detail.data.id}:${detail.data.rowVersion}`
    ) {
      return;
    }
    initializedForIdRef.current = `${detail.data.id}:${detail.data.rowVersion}`;
    setGridDirty(false);
    setGridSectionOrder(detail.data.sectionOrder ?? []);
    setMetaOpen(false);
    if (detail.data.sectionOrder?.length) {
      setTargetSection(detail.data.sectionOrder[0]!);
    } else if (detail.data.items.length > 0) {
      setTargetSection(detail.data.items[0]!.section || "General");
    }
    form.reset({
      name: detail.data.name,
      code: detail.data.code,
      sectorId: detail.data.sectorId,
      purposeId: detail.data.purposeId ?? "",
      description: detail.data.description ?? "",
      status: detail.data.status,
      items: detail.data.items.map((item) => ({
        id: item.id,
        clientId: item.id,
        parentLineId: item.parentLineId ?? null,
        parentClientId: item.parentLineId ?? null,
        lineVisibility: item.lineVisibility ?? "customer",
        itemId: item.itemId,
        itemCode: item.itemCode,
        itemName: item.itemName,
        specification: item.specification ?? null,
        categoryName: item.categoryName ?? null,
        unitId: item.unitId,
        unitSymbol: item.unitSymbol,
        allowFractional: item.allowFractional,
        section: item.section,
        defaultQuantity: String(item.defaultQuantity ?? "1"),
        notes: item.notes ?? "",
      })),
    });
  }, [isEdit, detail.data, form]);

  const isDirty = form.formState.isDirty || gridDirty;

  useEffect(() => {
    if (!isDirty) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [isDirty]);

  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      !skipBlockerRef.current &&
      isDirty &&
      currentLocation.pathname !== nextLocation.pathname,
  );

  const saveMutation = useMutation({
    mutationFn: async (values: BoqTemplateBuilderFormValues) =>
      saveBoqTemplate(templateId, {
        sectorId: values.sectorId,
        purposeId: values.purposeId ? values.purposeId : null,
        code: values.code.trim() ? values.code.trim().toUpperCase() : undefined,
        name: values.name.trim(),
        description: values.description?.trim() ? values.description.trim() : null,
        status: values.status,
        sectionOrder: gridSectionOrder.length > 0 ? gridSectionOrder : undefined,
        expectedVersion: detail.data?.rowVersion,
        items: values.items.map((line) => ({
          clientId: line.clientId,
          parentClientId: line.parentClientId ?? null,
          lineVisibility: line.lineVisibility ?? "customer",
          itemId: line.itemId,
          section: line.section.trim() || "General",
          defaultQuantity: line.defaultQuantity.trim(),
          notes: line.notes?.trim() ? line.notes.trim() : null,
        })),
      }),
    async onSuccess(saved) {
      skipBlockerRef.current = true;
      initializedForIdRef.current = null;
      setGridDirty(false);
      await queryClient.invalidateQueries({
        queryKey: ["engineering", "boq-templates"],
      });
      toast.success(isEdit ? "BOQ template saved." : "BOQ template created.");
      navigate(`${basePath}/${saved.id}/edit`, { replace: true });
      window.setTimeout(() => {
        skipBlockerRef.current = false;
      }, 0);
    },
    onError: (error) => toast.error(getApiErrorMessage(error)),
  });

  const cloneMutation = useMutation({
    mutationFn: async () => {
      if (!templateId) throw new Error("Template ID missing.");
      return cloneBoqTemplate(templateId);
    },
    async onSuccess(cloned) {
      skipBlockerRef.current = true;
      initializedForIdRef.current = null;
      await queryClient.invalidateQueries({
        queryKey: ["engineering", "boq-templates"],
      });
      toast.success(`Cloned "${cloned.name}" as draft.`);
      navigate(`${basePath}/${cloned.id}/edit`);
      window.setTimeout(() => {
        skipBlockerRef.current = false;
      }, 0);
    },
    onError: (error) => toast.error(getApiErrorMessage(error)),
  });

  const watchedItems = form.watch("items");
  const watchedName = form.watch("name");
  const watchedCode = form.watch("code");
  const watchedSectorId = form.watch("sectorId");
  const watchedPurposeId = form.watch("purposeId");
  const watchedStatus = form.watch("status");

  const sectionSummary = useMemo(
    () => summarizeTemplateSections(watchedItems),
    [watchedItems],
  );
  const occurrenceByItemId = useMemo(
    () => countTemplateItemOccurrences(watchedItems),
    [watchedItems],
  );
  const bundledCount = useMemo(
    () => watchedItems.filter((l) => l.lineVisibility === "internal_bundled").length,
    [watchedItems],
  );
  const customerLineCount = watchedItems.length - bundledCount;

  const availableSections = useMemo(() => {
    const set = new Set<string>([
      ...DEFAULT_TEMPLATE_SECTIONS,
      ...customSections,
      ...watchedItems.map((l) => l.section.trim()).filter(Boolean),
    ]);
    return [...set];
  }, [customSections, watchedItems]);

  const activeSectorName = useMemo(
    () =>
      (options.data?.sectors ?? []).find((s) => s.id === watchedSectorId)?.name ??
      "",
    [options.data?.sectors, watchedSectorId],
  );
  const activePurposeName = useMemo(
    () =>
      (options.data?.purposes ?? []).find((p) => p.id === watchedPurposeId)
        ?.name ?? "All purposes",
    [options.data?.purposes, watchedPurposeId],
  );

  const step1Done = watchedName.trim().length >= 2 && Boolean(watchedSectorId);
  const step2Done = watchedItems.length > 0;
  const readyToSave = step1Done && step2Done;

  const initialGridLines = useMemo<InlineBoqLineValue[]>(() => {
    if (!isEdit || !detail.data) return [];
    return detail.data.items.map((item) => ({
      id: item.id,
      clientId: item.id || makeClientId(),
      parentLineId: item.parentLineId ?? null,
      parentClientId: item.parentLineId ?? null,
      lineVisibility: item.lineVisibility ?? "customer",
      itemId: item.itemId,
      itemCode: item.itemCode,
      itemName: item.itemName,
      specification: item.specification ?? null,
      variantLabel: item.variantLabel ?? null,
      categoryName: item.categoryName ?? null,
      categoryDisplayOrder: item.categoryDisplayOrder ?? null,
      familyId: item.familyId ?? null,
      familyGroupVariantsInPdf: item.familyGroupVariantsInPdf ?? false,
      unitId: item.unitId,
      unitSymbol: item.unitSymbol,
      allowFractional: item.allowFractional,
      itemType: item.itemType,
      section: item.section,
      quantity: String(item.defaultQuantity ?? "1"),
      notes: item.notes ?? "",
    }));
  }, [isEdit, detail.data]);

  const gridResetKey =
    isEdit && detail.data ? `${detail.data.id}:${detail.data.rowVersion}` : "new";
  const fullCatalogForCombobox = useMemo(
    () =>
      options.data?.items && options.data.items.length > 0
        ? options.data.items
        : (catalog.data?.items ?? []),
    [options.data?.items, catalog.data?.items],
  );

  const visibleFamilies = useMemo(() => {
    const all = options.data?.families ?? [];
    return categoryId ? all.filter((f) => f.categoryId === categoryId) : all;
  }, [options.data?.families, categoryId]);

  const rawCatalogItems = catalog.data?.items ?? [];
  const catalogItems = useMemo(
    () =>
      hideAdded
        ? rawCatalogItems.filter((it) => (occurrenceByItemId.get(it.id) ?? 0) === 0)
        : rawCatalogItems,
    [rawCatalogItems, hideAdded, occurrenceByItemId],
  );
  const catalogTotal = catalog.data?.total ?? 0;
  const catalogPages = Math.max(1, Math.ceil(catalogTotal / CATALOG_LIMIT));

  const selectedCatalogObjects = useMemo(
    () => rawCatalogItems.filter((item) => selectedCatalogIds.has(item.id)),
    [rawCatalogItems, selectedCatalogIds],
  );

  const allVisibleSelected =
    catalogItems.length > 0 &&
    catalogItems.every((item) => selectedCatalogIds.has(item.id));

  function handleAddSingleItem(item: BoqCatalogItem) {
    setExternalInsertRequest({
      nonce: Date.now() + Math.random(),
      items: [item],
      section: targetSection,
    });
    toast.success(`Added ${item.code} to "${targetSection}".`);
  }

  function handleBulkAddSelected() {
    if (selectedCatalogObjects.length === 0) return;
    setExternalInsertRequest({
      nonce: Date.now() + Math.random(),
      items: selectedCatalogObjects,
      section: targetSection,
    });
    toast.success(
      `Added ${selectedCatalogObjects.length} item${selectedCatalogObjects.length === 1 ? "" : "s"} to "${targetSection}".`,
    );
    setSelectedCatalogIds(new Set());
  }

  function handleCreateInlineSection() {
    const trimmed = newSectionName.trim();
    if (!trimmed) return;
    setCustomSections((prev) =>
      prev.includes(trimmed) ? prev : [...prev, trimmed],
    );
    setTargetSection(trimmed);
    setNewSectionName("");
    setAddingSection(false);
    toast.success(`Target section set to "${trimmed}".`);
  }

  const handleGridLinesChange = useCallback(
    (
      nextLines: InlineBoqLineValue[],
      dirtyFlag: boolean,
      nextSectionOrder?: string[],
    ) => {
      setGridDirty(dirtyFlag);
      if (nextSectionOrder) {
        setGridSectionOrder(nextSectionOrder);
      }
      form.setValue(
        "items",
        nextLines
          .filter((l) => Boolean(l.itemId))
          .map((l) => ({
            id: l.id ?? null,
            clientId: l.clientId,
            parentLineId: l.parentLineId ?? null,
            parentClientId: l.parentClientId ?? null,
            lineVisibility: l.lineVisibility,
            itemId: l.itemId,
            itemCode: l.itemCode,
            itemName: l.itemName,
            specification: l.specification ?? null,
            categoryName: l.categoryName ?? null,
            unitId: l.unitId,
            unitSymbol: l.unitSymbol,
            allowFractional: l.allowFractional,
            section: l.section.trim() || "General",
            defaultQuantity: l.quantity.trim() || "1",
            notes: l.notes ?? "",
          })),
        { shouldDirty: dirtyFlag, shouldValidate: false },
      );
    },
    [form],
  );

  const handleGridAddSection = useCallback((trimmed: string) => {
    setCustomSections((prev) =>
      prev.includes(trimmed) ? prev : [...prev, trimmed],
    );
    setTargetSection(trimmed);
    toast.success(`Section "${trimmed}" added.`);
  }, []);

  const triggerSave = () => {
    void form.handleSubmit(
      (values) => saveMutation.mutate(values),
      (errors) => {
        if (errors.name || errors.code || errors.sectorId) {
          setMetaOpen(true);
        }
        toast.error(
          errors.name?.message ??
            errors.sectorId?.message ??
            errors.items?.message ??
            errors.items?.root?.message ??
            "Please fix highlighted validation errors before saving.",
        );
      },
    )();
  };

  if (options.isPending || (isEdit && detail.isPending)) {
    return (
      <main className="mx-auto w-full max-w-[1800px] space-y-5 p-4 sm:p-6 lg:p-8">
        <Skeleton className="h-14 w-full rounded-xl" />
        <Skeleton className="h-24 w-full rounded-xl" />
        <Skeleton className="h-[28rem] w-full rounded-xl" />
      </main>
    );
  }

  if (options.isError || (isEdit && detail.isError)) {
    return (
      <main className="mx-auto max-w-4xl p-6">
        <Alert variant="destructive">
          <AlertDescription>
            {getApiErrorMessage(options.error ?? detail.error)}
          </AlertDescription>
        </Alert>
      </main>
    );
  }

  const rootErrorMessage =
    form.formState.errors.items?.message ??
    form.formState.errors.items?.root?.message ??
    (saveMutation.isError ? getApiErrorMessage(saveMutation.error) : undefined);

  return (
    <main className="mx-auto w-full max-w-[1800px] space-y-4 p-4 pb-24 sm:p-6 lg:p-8">
      {/* 1. Sticky Unified Header Bar */}
      <div className="sticky top-0 z-20 -mx-4 border-b bg-background/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <Button asChild variant="ghost" size="sm" className="-ml-2 shrink-0">
              <Link to={basePath}>
                <ArrowLeft className="mr-1.5 size-4" />
                Templates
              </Link>
            </Button>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="truncate text-lg font-semibold sm:text-xl">
                  {watchedName.trim() ||
                    (isEdit
                      ? detail.data?.name ?? "Edit BOQ Template"
                      : "New BOQ Template")}
                </h1>
                {(detail.data?.code || watchedCode.trim()) && (
                  <Badge variant="outline" className="font-mono text-xs uppercase">
                    {watchedCode.trim() || detail.data?.code}
                  </Badge>
                )}
                <StatusBadge status={watchedStatus} />
                {isDirty && (
                  <Badge
                    variant="outline"
                    className="border-amber-500/40 bg-amber-500/10 text-xs text-amber-700 dark:text-amber-300"
                  >
                    Unsaved changes
                  </Badge>
                )}
              </div>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Technical scope only — zero commercial pricing (B-25). All edits save together.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="gap-1.5"
              onClick={() => setCatalogOpen(true)}
            >
              <PackageSearch className="size-4 text-primary" />
              Browse Catalog
            </Button>
            {isEdit && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={cloneMutation.isPending || saveMutation.isPending}
                onClick={() => cloneMutation.mutate()}
              >
                <Copy className="mr-1.5 size-3.5" />
                Clone
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              disabled={!isDirty || saveMutation.isPending}
              onClick={triggerSave}
            >
              {saveMutation.isPending ? (
                <Loader2 className="mr-1.5 size-3.5 animate-spin" />
              ) : (
                <Save className="mr-1.5 size-3.5" />
              )}
              Save Template
            </Button>
          </div>
        </div>
      </div>

      {/* 2. Guided Readiness & Live Summary Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card px-4 py-3 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setMetaOpen(true)}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 font-medium transition-colors",
              step1Done
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                : "border-primary/40 bg-primary/5 text-primary",
            )}
          >
            {step1Done ? (
              <CheckCircle2 className="size-3.5" />
            ) : (
              <Circle className="size-3.5" />
            )}
            1. Details &amp; Sector
          </button>

          <button
            type="button"
            onClick={() => setCatalogOpen(true)}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 font-medium transition-colors",
              step2Done
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                : "border-border bg-muted/40 text-muted-foreground hover:text-foreground",
            )}
          >
            {step2Done ? (
              <CheckCircle2 className="size-3.5" />
            ) : (
              <Circle className="size-3.5" />
            )}
            2. Add Items ({watchedItems.length})
          </button>

          <span
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 font-medium",
              readyToSave
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                : "border-border bg-muted/20 text-muted-foreground",
            )}
          >
            <ShieldCheck className="size-3.5" />
            {readyToSave ? "3. Ready to Save" : "3. Pending Setup"}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
          <Badge variant="outline" className="text-xs font-normal">
            <Layers className="mr-1 size-3" />
            {sectionSummary.length} section{sectionSummary.length === 1 ? "" : "s"}
          </Badge>
          <Badge variant="outline" className="font-mono text-xs font-normal">
            {customerLineCount} main
            {bundledCount > 0 ? ` · ${bundledCount} bundled` : ""}
          </Badge>
        </div>
      </div>

      {rootErrorMessage && (
        <Alert variant="destructive">
          <AlertTitle className="text-xs font-semibold">
            Could not save template
          </AlertTitle>
          <AlertDescription className="text-xs">{rootErrorMessage}</AlertDescription>
        </Alert>
      )}

      {/* 3. Smart Collapsible Template Details Card */}
      <Collapsible open={metaOpen} onOpenChange={setMetaOpen}>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-3 space-y-0 py-3.5">
            <div className="min-w-0">
              <CardTitle className="flex items-center gap-2 text-sm font-semibold">
                <PencilLine className="size-4 text-primary" />
                Template Details
              </CardTitle>
              {!metaOpen ? (
                <CardDescription className="mt-0.5 truncate text-xs">
                  {watchedName.trim() || "Untitled template"}
                  {activeSectorName ? ` · Sector: ${activeSectorName}` : " · Sector not set"}
                  {` · Purpose: ${activePurposeName}`}
                </CardDescription>
              ) : (
                <CardDescription className="mt-0.5 text-xs">
                  Configure template name, market sector, optional lead purpose, and scope notes.
                </CardDescription>
              )}
            </div>
            <CollapsibleTrigger asChild>
              <Button type="button" variant="outline" size="sm" className="shrink-0">
                {metaOpen ? (
                  <>
                    <ChevronUp className="mr-1 size-3.5" />
                    Collapse
                  </>
                ) : (
                  <>
                    <ChevronDown className="mr-1 size-3.5" />
                    Edit Details
                  </>
                )}
              </Button>
            </CollapsibleTrigger>
          </CardHeader>
          <CollapsibleContent>
            <CardContent className="grid gap-4 border-t pt-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="tpl-name" className="text-xs font-semibold">
                  Template Name <span className="text-destructive">*</span>
                </Label>
                <Input
                  id="tpl-name"
                  placeholder="e.g. Industrial Hydrant & Sprinkler Standard"
                  className="h-9 text-sm"
                  {...form.register("name")}
                />
                {form.formState.errors.name && (
                  <p className="text-xs text-destructive">
                    {form.formState.errors.name.message}
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="tpl-code" className="text-xs font-semibold">
                  Code (optional)
                </Label>
                <Input
                  id="tpl-code"
                  placeholder="Auto-generated if blank"
                  className="h-9 font-mono text-sm uppercase"
                  {...form.register("code")}
                />
                {form.formState.errors.code && (
                  <p className="text-xs text-destructive">
                    {form.formState.errors.code.message}
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Status</Label>
                <Controller
                  control={form.control}
                  name="status"
                  render={({ field }) => (
                    <Select
                      value={field.value}
                      onValueChange={(value) =>
                        field.onChange(value as BoqTemplateStatus)
                      }
                    >
                      <SelectTrigger className="h-9 w-full text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="active" className="text-xs">
                          Active (ready for BOQs)
                        </SelectItem>
                        <SelectItem value="draft" className="text-xs">
                          Draft
                        </SelectItem>
                        <SelectItem value="inactive" className="text-xs">
                          Inactive
                        </SelectItem>
                      </SelectContent>
                    </Select>
                  )}
                />
              </div>

              <div className="space-y-1.5 sm:col-span-2">
                <Label className="text-xs font-semibold">
                  Market Sector <span className="text-destructive">*</span>
                </Label>
                <Controller
                  control={form.control}
                  name="sectorId"
                  render={({ field }) => (
                    <SearchableSelect
                      value={field.value ?? ""}
                      onValueChange={field.onChange}
                      options={(options.data?.sectors ?? [])
                        .filter(
                          (s) => s.status === "active" || s.id === field.value,
                        )
                        .map((sector) => ({
                          value: sector.id,
                          label: sector.name,
                        }))}
                      placeholder="Choose active market sector…"
                      searchPlaceholder="Search market sectors…"
                      triggerClassName="h-9 text-xs"
                    />
                  )}
                />
                {form.formState.errors.sectorId && (
                  <p className="text-xs text-destructive">
                    {form.formState.errors.sectorId.message}
                  </p>
                )}
              </div>

              <div className="space-y-1.5 sm:col-span-2">
                <Label className="text-xs font-semibold">
                  Lead Purpose (optional)
                </Label>
                <Controller
                  control={form.control}
                  name="purposeId"
                  render={({ field }) => (
                    <SearchableSelect
                      value={field.value ? field.value : "__none__"}
                      onValueChange={(val) =>
                        field.onChange(val === "__none__" ? "" : val)
                      }
                      options={[
                        {
                          value: "__none__",
                          label: "All lead purposes (default fallback)",
                        },
                        ...(options.data?.purposes ?? [])
                          .filter(
                            (p) => p.status === "active" || p.id === field.value,
                          )
                          .map((purpose) => ({
                            value: purpose.id,
                            label: purpose.name,
                          })),
                      ]}
                      placeholder="All lead purposes"
                      searchPlaceholder="Search lead purposes…"
                      triggerClassName="h-9 text-xs"
                    />
                  )}
                />
              </div>

              <div className="space-y-1.5 sm:col-span-2 lg:col-span-4">
                <Label htmlFor="tpl-desc" className="text-xs font-semibold">
                  Description / Engineering Scope Notes (optional)
                </Label>
                <Textarea
                  id="tpl-desc"
                  rows={2}
                  className="text-xs"
                  placeholder="Standard fire protection equipment checklist and assumptions for this sector…"
                  {...form.register("description")}
                />
              </div>
            </CardContent>
          </CollapsibleContent>
        </Card>
      </Collapsible>

      {/* 4. Full-Width BOQ Scope & Section Editor */}
      <Card>
        <CardHeader className="space-y-3 pb-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <CardTitle className="text-base">
                Template Sections &amp; Line Items
              </CardTitle>
              <CardDescription className="text-xs">
                Full-width editor — organize sections, edit default quantities,
                nest bundled accessories (Alt+A), and add technical notes.
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {addingSection ? (
                <div className="flex items-center gap-1.5">
                  <Input
                    ref={newSectionInputRef}
                    value={newSectionName}
                    onChange={(e) => setNewSectionName(e.target.value)}
                    placeholder="Section name…"
                    className="h-8 w-44 text-xs"
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        handleCreateInlineSection();
                      }
                      if (e.key === "Escape") {
                        setAddingSection(false);
                        setNewSectionName("");
                      }
                    }}
                  />
                  <Button
                    type="button"
                    size="sm"
                    className="h-8 text-xs"
                    onClick={handleCreateInlineSection}
                  >
                    Add
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-8 px-2 text-xs"
                    onClick={() => {
                      setAddingSection(false);
                      setNewSectionName("");
                    }}
                  >
                    <X className="size-3.5" />
                  </Button>
                </div>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-8 gap-1.5 text-xs"
                  onClick={() => setAddingSection(true)}
                >
                  <FolderPlus className="size-3.5" />
                  New Section
                </Button>
              )}

              <Button
                type="button"
                size="sm"
                className="h-8 gap-1.5 text-xs"
                onClick={() => setCatalogOpen(true)}
              >
                <Plus className="size-3.5" />
                Add from Catalog
              </Button>
              {templateId && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-8 gap-1.5 text-xs"
                  asChild
                >
                  <a href={boqTemplateExcelUrl(templateId)}>
                    <FileSpreadsheet className="size-3.5" />
                    Export Excel
                  </a>
                </Button>
              )}
            </div>
          </div>

          {/* Section Quick-Target Chips */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
            <span className="shrink-0 text-xs font-medium text-muted-foreground">
              Active target section:
            </span>
            {availableSections.map((sec) => {
              const count =
                sectionSummary.find((s) => s.name === sec)?.count ?? 0;
              const isActive = targetSection === sec;
              return (
                <button
                  key={sec}
                  type="button"
                  onClick={() => setTargetSection(sec)}
                  className={cn(
                    "inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
                    isActive
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border bg-muted/30 text-foreground hover:bg-muted",
                  )}
                >
                  <span>{sec}</span>
                  {count > 0 && (
                    <span
                      className={cn(
                        "rounded-full px-1.5 font-mono text-xs tabular-nums",
                        isActive
                          ? "bg-primary-foreground/20 text-primary-foreground"
                          : "bg-background text-muted-foreground",
                      )}
                    >
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </CardHeader>

        <CardContent className="pt-0">
          {watchedItems.length === 0 && (
            <div className="mb-4 flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed bg-muted/15 px-6 py-8 text-center">
              <PackageSearch className="size-8 text-muted-foreground/60" />
              <div className="space-y-1">
                <p className="text-sm font-semibold">
                  Start building your template scope
                </p>
                <p className="max-w-md text-xs text-muted-foreground">
                  Open the Catalog Explorer to bulk-add standard fire safety
                  items directly into{" "}
                  <strong className="text-foreground">{targetSection}</strong>,
                  or add rows inline below.
                </p>
              </div>
              <Button
                type="button"
                size="sm"
                className="gap-1.5"
                onClick={() => setCatalogOpen(true)}
              >
                <PackageSearch className="size-4" />
                Open Catalog Explorer
              </Button>
            </div>
          )}

          <InlineBoqGrid
            lines={initialGridLines}
            resetKey={gridResetKey}
            catalogItems={fullCatalogForCombobox}
            configurableFamilies={options.data?.families}
            canReactivateInactive={canReactivateInactive}
            sections={availableSections}
            sectionOrder={detail.data?.sectionOrder}
            availableCategories={options.data?.categories}
            defaultSection={targetSection}
            showSaveButton={false}
            emptyHint="Click 'Add from Catalog' above or '+ Add Item' to insert technical BOQ lines."
            externalInsertRequest={externalInsertRequest}
            onLinesChange={handleGridLinesChange}
            onDirtyChange={setGridDirty}
            onAddSection={handleGridAddSection}
          />
        </CardContent>
      </Card>

      {/* 5. Sticky Bottom Unsaved Changes Bar */}
      {isDirty && (
        <div className="fixed bottom-4 left-1/2 z-30 flex w-[calc(100vw-2rem)] max-w-xl -translate-x-1/2 flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-background/95 px-4 py-2.5 shadow-2xl backdrop-blur-md">
          <div className="flex items-center gap-2 text-xs">
            <span className="size-2 rounded-full bg-amber-500" />
            <span className="font-semibold text-foreground">
              Unsaved changes
            </span>
            <span className="text-muted-foreground">
              · {watchedItems.length} item{watchedItems.length === 1 ? "" : "s"}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <Button asChild type="button" variant="ghost" size="sm" className="h-8 text-xs">
              <Link to={basePath}>Cancel</Link>
            </Button>
            <Button
              type="button"
              size="sm"
              className="h-8 gap-1.5 text-xs"
              disabled={saveMutation.isPending}
              onClick={triggerSave}
            >
              {saveMutation.isPending ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Save className="size-3.5" />
              )}
              Save Template
            </Button>
          </div>
        </div>
      )}

      {/* 6. Slide-Over Catalog Explorer Drawer */}
      <Sheet open={catalogOpen} onOpenChange={setCatalogOpen}>
        <SheetContent side="right" size="lg">
          <SheetHeader>
            <SheetTitle className="flex items-center gap-2">
              <PackageSearch className="size-4 text-primary" />
              Catalog Item Explorer
            </SheetTitle>
            <SheetDescription>
              Search master items, filter by category or family, and click{" "}
              <strong>Add</strong> or select multiple items to bulk-insert into{" "}
              <strong className="text-foreground">{targetSection}</strong>.
            </SheetDescription>
          </SheetHeader>

          <div className="shrink-0 space-y-3 border-b bg-muted/20 px-6 py-3.5">
            <div className="relative">
              <Search className="pointer-events-none absolute top-2.5 left-3 size-4 text-muted-foreground" />
              <Input
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search item code, name, family, specification…"
                className="h-9 pr-8 pl-9 text-xs"
                aria-label="Search catalog items"
              />
              {searchInput && (
                <button
                  type="button"
                  aria-label="Clear catalog search"
                  onClick={() => {
                    setSearchInput("");
                    setDebouncedSearch("");
                    setCatalogPage(1);
                  }}
                  className="absolute top-2.5 right-2.5 text-muted-foreground hover:text-foreground"
                >
                  <X className="size-4" />
                </button>
              )}
            </div>

            <div className="grid gap-2 sm:grid-cols-3">
              <SearchableSelect
                value={categoryId || "__all__"}
                onValueChange={(val) => {
                  setCategoryId(val === "__all__" ? "" : val);
                  setFamilyId("");
                  setCatalogPage(1);
                }}
                options={[
                  { value: "__all__", label: "All categories" },
                  ...(options.data?.categories ?? []).map((cat) => ({
                    value: cat.id,
                    label: cat.name,
                  })),
                ]}
                placeholder="All categories"
                searchPlaceholder="Search categories…"
                triggerClassName="h-8 text-xs"
              />

              <SearchableSelect
                value={familyId || "__all__"}
                onValueChange={(val) => {
                  setFamilyId(val === "__all__" ? "" : val);
                  setCatalogPage(1);
                }}
                options={[
                  { value: "__all__", label: "All item families" },
                  ...visibleFamilies.map((fam) => ({
                    value: fam.id,
                    label: fam.name,
                  })),
                ]}
                placeholder="All item families"
                searchPlaceholder="Search item families…"
                triggerClassName="h-8 text-xs"
              />

              <Select value={targetSection} onValueChange={setTargetSection}>
                <SelectTrigger className="h-8 w-full text-xs">
                  <SelectValue placeholder="Target section" />
                </SelectTrigger>
                <SelectContent>
                  {availableSections.map((sec) => (
                    <SelectItem key={sec} value={sec} className="text-xs">
                      → {sec}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-4">
                <label className="inline-flex cursor-pointer items-center gap-2">
                  <Checkbox
                    checked={allVisibleSelected}
                    onCheckedChange={(checked) => {
                      setSelectedCatalogIds((prev) => {
                        const copy = new Set(prev);
                        for (const item of catalogItems) {
                          if (checked === true) copy.add(item.id);
                          else copy.delete(item.id);
                        }
                        return copy;
                      });
                    }}
                  />
                  <span className="text-muted-foreground">
                    Select page ({catalogItems.length})
                  </span>
                </label>

                <label className="inline-flex cursor-pointer items-center gap-2">
                  <Checkbox
                    checked={hideAdded}
                    onCheckedChange={(checked) => setHideAdded(checked === true)}
                  />
                  <span className="text-muted-foreground">
                    Hide already added
                  </span>
                </label>
              </div>

              {(searchInput || categoryId || familyId || hideAdded) && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-xs"
                  onClick={() => {
                    setSearchInput("");
                    setDebouncedSearch("");
                    setCategoryId("");
                    setFamilyId("");
                    setHideAdded(false);
                    setCatalogPage(1);
                  }}
                >
                  Reset filters
                </Button>
              )}
            </div>
          </div>

          <SheetBody className="space-y-2.5">
            {selectedCatalogIds.size > 0 && (
              <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/30 bg-primary/10 px-3.5 py-2.5 text-xs backdrop-blur">
                <span className="font-semibold text-foreground">
                  {selectedCatalogIds.size} item
                  {selectedCatalogIds.size === 1 ? "" : "s"} selected
                </span>
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-7 px-2 text-xs"
                    onClick={() => setSelectedCatalogIds(new Set())}
                  >
                    Clear
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    className="h-7 gap-1 px-3 text-xs"
                    onClick={handleBulkAddSelected}
                  >
                    <Plus className="size-3.5" />
                    Add to {targetSection}
                  </Button>
                </div>
              </div>
            )}

            {catalog.isPending ? (
              <div className="space-y-2">
                <Skeleton className="h-16 w-full rounded-xl" />
                <Skeleton className="h-16 w-full rounded-xl" />
                <Skeleton className="h-16 w-full rounded-xl" />
              </div>
            ) : catalogItems.length === 0 ? (
              <div className="rounded-xl border border-dashed p-8 text-center text-xs text-muted-foreground">
                No active catalog items match the current filters.
              </div>
            ) : (
              catalogItems.map((item) => {
                const checked = selectedCatalogIds.has(item.id);
                const countInTemplate = occurrenceByItemId.get(item.id) ?? 0;
                return (
                  <div
                    key={item.id}
                    className={cn(
                      "flex items-start gap-3 rounded-xl border p-3 text-xs transition-colors",
                      checked
                        ? "border-primary bg-primary/5"
                        : "hover:bg-muted/30",
                    )}
                  >
                    <Checkbox
                      checked={checked}
                      aria-label={`Select ${item.name}`}
                      className="mt-0.5"
                      onCheckedChange={(next) => {
                        setSelectedCatalogIds((prev) => {
                          const copy = new Set(prev);
                          if (next === true) copy.add(item.id);
                          else copy.delete(item.id);
                          return copy;
                        });
                      }}
                    />
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant="outline" className="font-mono text-xs">
                          {item.code}
                        </Badge>
                        <span className="font-medium text-foreground">
                          {item.name}
                        </span>
                      </div>
                      {item.specification && (
                        <p className="line-clamp-2 text-xs text-muted-foreground">
                          {item.specification}
                        </p>
                      )}
                      <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                        <span>{item.categoryName}</span>
                        {item.familyName && <span>· {item.familyName}</span>}
                        <Badge variant="secondary" className="text-xs">
                          {item.unitSymbol}
                        </Badge>
                        {countInTemplate > 0 && (
                          <Badge
                            variant="outline"
                            className="border-emerald-500/40 bg-emerald-500/10 text-xs text-emerald-700 dark:text-emerald-300"
                          >
                            In template ×{countInTemplate}
                          </Badge>
                        )}
                      </div>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-8 shrink-0 gap-1 px-2.5 text-xs"
                      onClick={() => handleAddSingleItem(item)}
                    >
                      <Plus className="size-3.5" />
                      Add
                    </Button>
                  </div>
                );
              })
            )}
          </SheetBody>

          <SheetFooter className="justify-between">
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <span>
                {catalogTotal} total · Page {catalogPage} of {catalogPages}
              </span>
              {catalogPages > 1 && (
                <div className="flex items-center gap-1">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 px-2 text-xs"
                    disabled={catalogPage <= 1}
                    onClick={() => setCatalogPage((p) => Math.max(1, p - 1))}
                  >
                    Prev
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 px-2 text-xs"
                    disabled={catalogPage >= catalogPages}
                    onClick={() =>
                      setCatalogPage((p) => Math.min(catalogPages, p + 1))
                    }
                  >
                    Next
                  </Button>
                </div>
              )}
            </div>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => setCatalogOpen(false)}
            >
              Done Adding
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      {/* Unsaved Changes Navigation Guard Dialog */}
      <Dialog
        open={blocker.state === "blocked"}
        onOpenChange={(open) => {
          if (!open && blocker.state === "blocked") blocker.reset();
        }}
      >
        <DialogContent size="sm" className="gap-0 overflow-hidden p-0">
          <DialogHeader className="border-b border-border/80 px-6 py-4">
            <DialogTitle>Discard unsaved changes?</DialogTitle>
            <DialogDescription>
              You have unsaved edits to this BOQ template. Leaving now will
              discard them.
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="py-4 text-xs text-muted-foreground">
            Click <strong>Stay on Page</strong> to keep editing and save your
            template.
          </DialogBody>
          <DialogFooter className="bg-muted/25 px-6 py-3.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => blocker.state === "blocked" && blocker.reset()}
            >
              Stay on Page
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              onClick={() => blocker.state === "blocked" && blocker.proceed()}
            >
              Leave &amp; Discard
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </main>
  );
}
