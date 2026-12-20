import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Link,
  useBlocker,
  useLocation,
  useNavigate,
  useParams,
} from "react-router-dom";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Copy,
  Layers,
  Loader2,
  Plus,
  Save,
  Search,
  X,
} from "lucide-react";

import { getApiErrorMessage } from "@/api/client";
import {
  boqTemplateCatalogQuery,
  boqTemplateDetailQuery,
  boqTemplateOptionsQuery,
  cloneBoqTemplate,
  saveBoqTemplate,
  syncBoqTemplateItems,
  type BoqCatalogItem,
  type BoqTemplateStatus,
} from "@/api/engineering";
import {
  InlineBoqGrid,
  makeClientId,
  toSyncLinesPayload,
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
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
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
  const queryClient = useQueryClient();

  const basePath = location.pathname.startsWith("/masters")
    ? "/masters/boq-templates"
    : "/engineering/boq-templates";

  const options = useQuery(boqTemplateOptionsQuery);
  const detail = useQuery(boqTemplateDetailQuery(templateId));

  // Catalog search & filtering
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [familyId, setFamilyId] = useState("");
  const [catalogPage, setCatalogPage] = useState(1);
  const [selectedCatalogIds, setSelectedCatalogIds] = useState<Set<string>>(
    () => new Set(),
  );

  // Builder UI controls
  const [metaOpen, setMetaOpen] = useState(true);
  const [mobileTab, setMobileTab] = useState<"catalog" | "lines">("catalog");
  const [targetSection, setTargetSection] = useState("General");
  const [customSections, setCustomSections] = useState<string[]>([]);
  const [externalInsertRequest, setExternalInsertRequest] = useState<{
    nonce: number;
    items: BoqCatalogItem[];
    section?: string;
  } | null>(null);
  const [gridDirty, setGridDirty] = useState(false);
  const [gridSectionOrder, setGridSectionOrder] = useState<string[]>([]);

  const skipBlockerRef = useRef(false);
  const initializedForIdRef = useRef<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setCatalogPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const catalog = useQuery(
    boqTemplateCatalogQuery({
      search: debouncedSearch || undefined,
      categoryId: categoryId || undefined,
      familyId: familyId || undefined,
      page: catalogPage,
      limit: CATALOG_LIMIT,
    }),
  );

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
    if (!detail.data || initializedForIdRef.current === `${detail.data.id}:${detail.data.rowVersion}`) return;
    initializedForIdRef.current = `${detail.data.id}:${detail.data.rowVersion}`;
    setGridDirty(false);
    setGridSectionOrder(detail.data.sectionOrder ?? []);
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
      await queryClient.invalidateQueries({ queryKey: ["engineering", "boq-templates"] });
      toast.success(isEdit ? "BOQ template updated." : "BOQ template created.");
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
      await queryClient.invalidateQueries({ queryKey: ["engineering", "boq-templates"] });
      toast.success(`Cloned "${cloned.name}" as draft.`);
      navigate(`${basePath}/${cloned.id}/edit`);
      window.setTimeout(() => {
        skipBlockerRef.current = false;
      }, 0);
    },
    onError: (error) => toast.error(getApiErrorMessage(error)),
  });

  const syncItemsMutation = useMutation({
    mutationFn: async ({
      lines,
      sectionOrder,
    }: {
      lines: InlineBoqLineValue[];
      sectionOrder?: string[];
    }) => {
      if (!templateId || !detail.data) throw new Error("Template detail not loaded.");
      return syncBoqTemplateItems(templateId, {
        rowVersion: detail.data.rowVersion,
        sectionOrder: sectionOrder ?? (gridSectionOrder.length > 0 ? gridSectionOrder : undefined),
        lines: toSyncLinesPayload(lines),
      });
    },
    async onSuccess() {
      setGridDirty(false);
      initializedForIdRef.current = null;
      await queryClient.invalidateQueries({ queryKey: ["engineering", "boq-templates"] });
      toast.success("Template lines saved.");
    },
    onError: (error) => toast.error(getApiErrorMessage(error)),
  });

  const watchedItems = form.watch("items");
  const watchedName = form.watch("name");
  const watchedStatus = form.watch("status");

  const sectionSummary = useMemo(
    () => summarizeTemplateSections(watchedItems),
    [watchedItems],
  );
  const occurrenceByItemId = useMemo(
    () => countTemplateItemOccurrences(watchedItems),
    [watchedItems],
  );
  const availableSections = useMemo(() => {
    const set = new Set<string>([
      ...DEFAULT_TEMPLATE_SECTIONS,
      ...customSections,
      ...watchedItems.map((l) => l.section.trim()).filter(Boolean),
    ]);
    return [...set];
  }, [customSections, watchedItems]);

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

  const gridResetKey = isEdit && detail.data ? `${detail.data.id}:${detail.data.rowVersion}` : "new";
  const fullCatalogForCombobox = useMemo(
    () => (options.data?.items && options.data.items.length > 0 ? options.data.items : (catalog.data?.items ?? [])),
    [options.data?.items, catalog.data?.items],
  );

  const visibleFamilies = useMemo(() => {
    const all = options.data?.families ?? [];
    return categoryId ? all.filter((f) => f.categoryId === categoryId) : all;
  }, [options.data?.families, categoryId]);

  const catalogItems = catalog.data?.items ?? [];
  const catalogTotal = catalog.data?.total ?? 0;
  const catalogPages = Math.max(1, Math.ceil(catalogTotal / CATALOG_LIMIT));

  const selectedCatalogObjects = useMemo(
    () => catalogItems.filter((item) => selectedCatalogIds.has(item.id)),
    [catalogItems, selectedCatalogIds],
  );

  function handleAddSingleItem(item: BoqCatalogItem) {
    setExternalInsertRequest({ nonce: Date.now() + Math.random(), items: [item], section: targetSection });
    toast.success(`Added ${item.code} to ${targetSection}.`);
  }

  function handleBulkAddSelected() {
    if (selectedCatalogObjects.length === 0) return;
    setExternalInsertRequest({
      nonce: Date.now() + Math.random(),
      items: selectedCatalogObjects,
      section: targetSection,
    });
    toast.success(
      `Added ${selectedCatalogObjects.length} item${selectedCatalogObjects.length === 1 ? "" : "s"} to ${targetSection}.`,
    );
    setSelectedCatalogIds(new Set());
  }

  const handleGridLinesChange = useCallback(
    (nextLines: InlineBoqLineValue[], dirtyFlag: boolean, nextSectionOrder?: string[]) => {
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
    setCustomSections((prev) => (prev.includes(trimmed) ? prev : [...prev, trimmed]));
    setTargetSection(trimmed);
    toast.success(`Section "${trimmed}" added.`);
  }, []);

  if (options.isPending || (isEdit && detail.isPending)) {
    return (
      <main className="mx-auto w-full max-w-[1800px] space-y-5 p-4 sm:p-6 lg:p-8">
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-44 w-full" />
        <Skeleton className="h-96 w-full" />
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
    <main className="mx-auto w-full max-w-[1800px] space-y-5 p-4 pb-20 sm:p-6 lg:p-8">
      {/* Sticky Header Bar */}
      <div className="sticky top-0 z-20 -mx-4 border-b bg-background/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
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
                    (isEdit ? detail.data?.name ?? "Edit BOQ Template" : "New BOQ Template")}
                </h1>
                {detail.data?.code && (
                  <Badge variant="outline" className="font-mono text-[11px]">
                    {detail.data.code}
                  </Badge>
                )}
                <StatusBadge status={watchedStatus} />
                {isDirty && (
                  <Badge variant="secondary" className="text-[10px]">
                    Unsaved changes
                  </Badge>
                )}
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <Badge variant="outline" className="text-[11px] font-normal">
                  <Layers className="mr-1 size-3" />
                  {sectionSummary.length} section{sectionSummary.length === 1 ? "" : "s"}
                </Badge>
                <Badge variant="outline" className="text-[11px] font-normal">
                  {watchedItems.length} line item{watchedItems.length === 1 ? "" : "s"}
                </Badge>
                <span className="hidden sm:inline">
                  Technical scope only — zero commercial pricing (`B-25`).
                </span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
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
            <Button asChild type="button" variant="outline" size="sm">
              <Link to={basePath}>Cancel</Link>
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={!isDirty || saveMutation.isPending}
              onClick={() => void form.handleSubmit((values) => saveMutation.mutate(values))()}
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

      {rootErrorMessage && (
        <Alert variant="destructive">
          <AlertTitle className="text-xs font-semibold">
            Could not save template
          </AlertTitle>
          <AlertDescription className="text-xs">{rootErrorMessage}</AlertDescription>
        </Alert>
      )}

      {/* Template Metadata Collapsible Card */}
      <Collapsible open={metaOpen} onOpenChange={setMetaOpen}>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3">
            <div>
              <CardTitle className="text-base">Template Metadata</CardTitle>
              <CardDescription className="text-xs">
                Configure template identity, market sector, optional lead purpose, and technical notes.
              </CardDescription>
            </div>
            <CollapsibleTrigger asChild>
              <Button type="button" variant="ghost" size="sm">
                {metaOpen ? (
                  <>
                    <ChevronUp className="mr-1 size-4" />
                    Hide
                  </>
                ) : (
                  <>
                    <ChevronDown className="mr-1 size-4" />
                    Show
                  </>
                )}
              </Button>
            </CollapsibleTrigger>
          </CardHeader>
          <CollapsibleContent>
            <CardContent className="grid gap-4 pt-0 sm:grid-cols-2 lg:grid-cols-4">
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="tpl-name" className="text-xs font-semibold">
                  Template Name <span className="text-destructive">*</span>
                </Label>
                <Input
                  id="tpl-name"
                  placeholder="e.g. Industrial Hydrant & Sprinkler Standard"
                  {...form.register("name")}
                />
                {form.formState.errors.name && (
                  <p className="text-[11px] text-destructive">
                    {form.formState.errors.name.message}
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="tpl-code" className="text-xs font-semibold">
                  Template Code (optional)
                </Label>
                <Input
                  id="tpl-code"
                  placeholder="Auto-generated if blank"
                  className="font-mono uppercase"
                  {...form.register("code")}
                />
                {form.formState.errors.code && (
                  <p className="text-[11px] text-destructive">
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
                      onValueChange={(value) => field.onChange(value as BoqTemplateStatus)}
                    >
                      <SelectTrigger className="w-full text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="active">Active (available on BOQ creation)</SelectItem>
                        <SelectItem value="draft">Draft</SelectItem>
                        <SelectItem value="inactive">Inactive</SelectItem>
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
                        .filter((s) => s.status === "active" || s.id === field.value)
                        .map((sector) => ({
                          value: sector.id,
                          label: sector.name,
                        }))}
                      placeholder="Choose active market sector…"
                      searchPlaceholder="Search market sectors…"
                      triggerClassName="text-xs"
                    />
                  )}
                />
                {form.formState.errors.sectorId && (
                  <p className="text-[11px] text-destructive">
                    {form.formState.errors.sectorId.message}
                  </p>
                )}
              </div>

              <div className="space-y-1.5 sm:col-span-2">
                <Label className="text-xs font-semibold">Lead Purpose (optional)</Label>
                <Controller
                  control={form.control}
                  name="purposeId"
                  render={({ field }) => (
                    <SearchableSelect
                      value={field.value ? field.value : "__none__"}
                      onValueChange={(val) => field.onChange(val === "__none__" ? "" : val)}
                      options={[
                        { value: "__none__", label: "All lead purposes (default fallback)" },
                        ...(options.data?.purposes ?? [])
                          .filter((p) => p.status === "active" || p.id === field.value)
                          .map((purpose) => ({
                            value: purpose.id,
                            label: purpose.name,
                          })),
                      ]}
                      placeholder="All lead purposes"
                      searchPlaceholder="Search lead purposes…"
                      triggerClassName="text-xs"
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
                  placeholder="Standard fire protection equipment checklist and assumptions for this sector…"
                  {...form.register("description")}
                />
              </div>
            </CardContent>
          </CollapsibleContent>
        </Card>
      </Collapsible>

      {/* Mobile Tab Switcher */}
      <div className="lg:hidden">
        <Tabs
          value={mobileTab}
          onValueChange={(value) => setMobileTab(value as "catalog" | "lines")}
        >
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="catalog">Catalog Explorer</TabsTrigger>
            <TabsTrigger value="lines">
              Template Lines ({watchedItems.length})
            </TabsTrigger>
          </TabsList>
        </Tabs>
      </div>

      {/* Responsive Split-Pane Builder */}
      <div className="grid gap-5 lg:grid-cols-12">
        {/* LEFT PANEL — Catalog Item Explorer */}
        <Card
          className={cn(
            "lg:col-span-5 flex flex-col",
            mobileTab !== "catalog" && "hidden lg:flex",
          )}
        >
          <CardHeader className="pb-3 space-y-3">
            <div>
              <CardTitle className="text-base">Catalog Item Explorer</CardTitle>
              <CardDescription className="text-xs">
                Search technical masters, filter by category/family, and add individually or in bulk.
              </CardDescription>
            </div>

            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
              <Input
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search item code, name, family, specification…"
                className="h-9 pl-8 pr-8 text-xs"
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
                  className="absolute right-2.5 top-2.5 text-muted-foreground hover:text-foreground"
                >
                  <X className="size-4" />
                </button>
              )}
            </div>

            <div className="grid gap-2 sm:grid-cols-2">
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
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-1.5">
                <span className="text-muted-foreground">Target section:</span>
                <Select value={targetSection} onValueChange={setTargetSection}>
                  <SelectTrigger className="h-7 w-40 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {availableSections.map((sec) => (
                      <SelectItem key={sec} value={sec}>
                        {sec}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {(searchInput || categoryId || familyId) && (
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
                    setCatalogPage(1);
                  }}
                >
                  Clear filters
                </Button>
              )}
            </div>
          </CardHeader>

          <CardContent className="flex-1 flex flex-col gap-3 pt-0">
            {selectedCatalogIds.size > 0 && (
              <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary/30 bg-primary/5 p-2.5 text-xs">
                <span className="font-medium">
                  {selectedCatalogIds.size} selected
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
                    className="h-7 px-2.5 text-xs"
                    onClick={handleBulkAddSelected}
                  >
                    <Plus className="mr-1 size-3.5" />
                    Add {selectedCatalogIds.size} to {targetSection}
                  </Button>
                </div>
              </div>
            )}

            <div className="max-h-[34rem] space-y-2 overflow-y-auto pr-1">
              {catalog.isPending ? (
                <div className="space-y-2">
                  <Skeleton className="h-14 w-full" />
                  <Skeleton className="h-14 w-full" />
                  <Skeleton className="h-14 w-full" />
                </div>
              ) : catalogItems.length === 0 ? (
                <div className="rounded-lg border border-dashed p-6 text-center text-xs text-muted-foreground">
                  No active items match this search/filter.
                </div>
              ) : (
                catalogItems.map((item) => {
                  const checked = selectedCatalogIds.has(item.id);
                  const countInTemplate = occurrenceByItemId.get(item.id) ?? 0;
                  return (
                    <div
                      key={item.id}
                      className={cn(
                        "flex items-start gap-2.5 rounded-lg border p-2.5 text-xs transition-colors",
                        checked ? "border-primary bg-primary/5" : "hover:bg-muted/30",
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
                          <Badge variant="outline" className="font-mono text-[10px]">
                            {item.code}
                          </Badge>
                          <span className="font-medium text-foreground">
                            {item.name}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                          <span>{item.categoryName}</span>
                          {item.familyName && <span>· {item.familyName}</span>}
                          <Badge variant="secondary" className="h-4 px-1.5 text-[10px]">
                            {item.unitSymbol}
                          </Badge>
                          {countInTemplate > 0 && (
                            <Badge variant="outline" className="h-4 px-1.5 text-[10px]">
                              In template (×{countInTemplate})
                            </Badge>
                          )}
                        </div>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 shrink-0 px-2 text-xs"
                        onClick={() => handleAddSingleItem(item)}
                      >
                        <Plus className="mr-1 size-3" />
                        Add
                      </Button>
                    </div>
                  );
                })
              )}
            </div>

            {catalogPages > 1 && (
              <div className="flex items-center justify-between border-t pt-2.5 text-xs text-muted-foreground">
                <span>
                  {catalogTotal} items · Page {catalogPage}/{catalogPages}
                </span>
                <div className="flex items-center gap-1.5">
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
                    onClick={() => setCatalogPage((p) => Math.min(catalogPages, p + 1))}
                  >
                    Next
                  </Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        {/* RIGHT PANEL — Structured Inline Spreadsheet Template Editor */}
        <Card
          className={cn(
            "lg:col-span-7 flex flex-col",
            mobileTab !== "lines" && "hidden lg:flex",
          )}
        >
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Inline Template BOQ Grid</CardTitle>
            <CardDescription className="text-xs">
              Edit rows inline, pick items via combobox, nest bundled accessories (Alt+A / +Accessory), and add technical notes.
            </CardDescription>
          </CardHeader>

          <CardContent className="flex-1 pt-0">
            <InlineBoqGrid
              lines={initialGridLines}
              resetKey={gridResetKey}
              catalogItems={fullCatalogForCombobox}
              sections={availableSections}
              sectionOrder={detail.data?.sectionOrder}
              availableCategories={options.data?.categories}
              defaultSection={targetSection}
              isSaving={syncItemsMutation.isPending}
              showSaveButton={isEdit}
              saveLabel="Save Template Lines"
              emptyHint="Click + Add Section or + Add Item to build sections and BOQ lines."
              externalInsertRequest={externalInsertRequest}
              onLinesChange={handleGridLinesChange}
              onDirtyChange={setGridDirty}
              onAddSection={handleGridAddSection}
              onSave={
                isEdit
                  ? async (nextLines, nextSectionOrder) => {
                      await syncItemsMutation.mutateAsync({
                        lines: nextLines,
                        sectionOrder: nextSectionOrder,
                      });
                    }
                  : undefined
              }
            />
          </CardContent>
        </Card>
      </div>

      {/* Unsaved Changes Navigation Guard Dialog */}
      <Dialog
        open={blocker.state === "blocked"}
        onOpenChange={(open) => {
          if (!open && blocker.state === "blocked") blocker.reset();
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Discard unsaved changes?</DialogTitle>
            <DialogDescription>
              You have unsaved edits to this BOQ template. Leaving now will discard them.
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
    </main>
  );
}
