import { useEffect, useMemo, useRef, useState } from "react";
import {
  Link,
  useBlocker,
  useLocation,
  useNavigate,
  useParams,
} from "react-router-dom";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Controller, useFieldArray, useForm } from "react-hook-form";
import { toast } from "sonner";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ChevronDown,
  ChevronUp,
  Copy,
  Layers,
  Loader2,
  Plus,
  Save,
  Search,
  Trash2,
  X,
} from "lucide-react";

import { getApiErrorMessage } from "@/api/client";
import {
  boqTemplateCatalogQuery,
  boqTemplateDetailQuery,
  boqTemplateOptionsQuery,
  cloneBoqTemplate,
  saveBoqTemplate,
  type BoqCatalogItem,
  type BoqTemplateStatus,
} from "@/api/engineering";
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
  appendCatalogItemsToLines,
  boqTemplateBuilderSchema,
  countTemplateItemOccurrences,
  DEFAULT_TEMPLATE_SECTIONS,
  duplicateTemplateLine,
  filterTemplateLines,
  moveTemplateLine,
  summarizeTemplateSections,
  toBuilderLine,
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
  const [newSectionName, setNewSectionName] = useState("");
  const [lineSearch, setLineSearch] = useState("");
  const [lineSectionFilter, setLineSectionFilter] = useState("__all__");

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

  const { fields, append, remove, replace } = useFieldArray({
    control: form.control,
    name: "items",
  });

  useEffect(() => {
    if (!isEdit) {
      if (initializedForIdRef.current !== "__new__") {
        initializedForIdRef.current = "__new__";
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
    if (!detail.data || initializedForIdRef.current === detail.data.id) return;
    initializedForIdRef.current = detail.data.id;
    form.reset({
      name: detail.data.name,
      code: detail.data.code,
      sectorId: detail.data.sectorId,
      purposeId: detail.data.purposeId ?? "",
      description: detail.data.description ?? "",
      status: detail.data.status,
      items: detail.data.items.map((item) => ({
        itemId: item.itemId,
        itemCode: item.itemCode,
        itemName: item.itemName,
        unitSymbol: item.unitSymbol,
        allowFractional: item.allowFractional,
        section: item.section,
        defaultQuantity: String(item.defaultQuantity ?? "1"),
        notes: item.notes ?? "",
      })),
    });
  }, [isEdit, detail.data, form]);

  const isDirty = form.formState.isDirty;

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
        expectedVersion: detail.data?.rowVersion,
        items: values.items.map((line) => ({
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

  const filteredLines = useMemo(
    () => filterTemplateLines(watchedItems, lineSearch, lineSectionFilter),
    [watchedItems, lineSearch, lineSectionFilter],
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
    append(toBuilderLine(item, targetSection));
    toast.success(`Added ${item.code} to ${targetSection}.`);
  }

  function handleBulkAddSelected() {
    if (selectedCatalogObjects.length === 0) return;
    const current = form.getValues("items");
    replace(appendCatalogItemsToLines(current, selectedCatalogObjects, targetSection));
    toast.success(
      `Added ${selectedCatalogObjects.length} item${selectedCatalogObjects.length === 1 ? "" : "s"} to ${targetSection}.`,
    );
    setSelectedCatalogIds(new Set());
  }

  function handleMoveLine(index: number, delta: -1 | 1) {
    const current = form.getValues("items");
    replace(moveTemplateLine(current, index, delta));
  }

  function handleDuplicateLine(index: number) {
    const current = form.getValues("items");
    replace(duplicateTemplateLine(current, index));
  }

  function handleCreateSection() {
    const trimmed = newSectionName.trim();
    if (!trimmed) return;
    if (!customSections.includes(trimmed)) {
      setCustomSections((prev) => [...prev, trimmed]);
    }
    setTargetSection(trimmed);
    setNewSectionName("");
    toast.success(`Section "${trimmed}" selected.`);
  }

  if (options.isPending || (isEdit && detail.isPending)) {
    return (
      <main className="mx-auto max-w-7xl space-y-5 p-6">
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
    <main className="mx-auto max-w-7xl space-y-5 p-4 pb-20 sm:p-6 lg:p-8">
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
                    <Select value={field.value || undefined} onValueChange={field.onChange}>
                      <SelectTrigger className="w-full text-xs">
                        <SelectValue placeholder="Choose active market sector…" />
                      </SelectTrigger>
                      <SelectContent>
                        {(options.data?.sectors ?? [])
                          .filter((s) => s.status === "active" || s.id === field.value)
                          .map((sector) => (
                            <SelectItem key={sector.id} value={sector.id}>
                              {sector.name}
                            </SelectItem>
                          ))}
                      </SelectContent>
                    </Select>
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
                    <Select
                      value={field.value ? field.value : "__none__"}
                      onValueChange={(val) => field.onChange(val === "__none__" ? "" : val)}
                    >
                      <SelectTrigger className="w-full text-xs">
                        <SelectValue placeholder="All lead purposes" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__none__">All lead purposes (default fallback)</SelectItem>
                        {(options.data?.purposes ?? [])
                          .filter((p) => p.status === "active" || p.id === field.value)
                          .map((purpose) => (
                            <SelectItem key={purpose.id} value={purpose.id}>
                              {purpose.name}
                            </SelectItem>
                          ))}
                      </SelectContent>
                    </Select>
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
              <Select
                value={categoryId || "__all__"}
                onValueChange={(val) => {
                  setCategoryId(val === "__all__" ? "" : val);
                  setFamilyId("");
                  setCatalogPage(1);
                }}
              >
                <SelectTrigger className="h-8 text-xs">
                  <SelectValue placeholder="All categories" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__all__">All categories</SelectItem>
                  {(options.data?.categories ?? []).map((cat) => (
                    <SelectItem key={cat.id} value={cat.id}>
                      {cat.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Select
                value={familyId || "__all__"}
                onValueChange={(val) => {
                  setFamilyId(val === "__all__" ? "" : val);
                  setCatalogPage(1);
                }}
              >
                <SelectTrigger className="h-8 text-xs">
                  <SelectValue placeholder="All item families" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__all__">All item families</SelectItem>
                  {visibleFamilies.map((fam) => (
                    <SelectItem key={fam.id} value={fam.id}>
                      {fam.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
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

        {/* RIGHT PANEL — Structured Template Line Editor */}
        <Card
          className={cn(
            "lg:col-span-7 flex flex-col",
            mobileTab !== "lines" && "hidden lg:flex",
          )}
        >
          <CardHeader className="pb-3 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <CardTitle className="text-base">Structured Template Lines</CardTitle>
                <CardDescription className="text-xs">
                  Group items into sections, reorder lines, set default quantities, and add technical scope remarks.
                </CardDescription>
              </div>
              <div className="flex items-center gap-1.5">
                <Input
                  value={newSectionName}
                  onChange={(e) => setNewSectionName(e.target.value)}
                  placeholder="New section name…"
                  className="h-8 w-40 text-xs"
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleCreateSection();
                    }
                  }}
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-8 text-xs"
                  disabled={!newSectionName.trim()}
                  onClick={handleCreateSection}
                >
                  <Plus className="mr-1 size-3.5" />
                  Add Section
                </Button>
              </div>
            </div>

            <div className="grid gap-2 sm:grid-cols-2">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
                <Input
                  value={lineSearch}
                  onChange={(e) => setLineSearch(e.target.value)}
                  placeholder="Filter added lines by item, code, or notes…"
                  className="h-8 pl-8 text-xs"
                />
              </div>
              <Select value={lineSectionFilter} onValueChange={setLineSectionFilter}>
                <SelectTrigger className="h-8 text-xs">
                  <SelectValue placeholder="All sections" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__all__">All sections ({watchedItems.length})</SelectItem>
                  {sectionSummary.map((sec) => (
                    <SelectItem key={sec.name} value={sec.name}>
                      {sec.name} ({sec.count})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </CardHeader>

          <CardContent className="flex-1 space-y-2.5 pt-0">
            {fields.length === 0 ? (
              <div className="rounded-lg border border-dashed p-10 text-center text-sm text-muted-foreground">
                <Layers className="mx-auto mb-2 size-6 opacity-60" />
                <p className="font-medium text-foreground">No template items added yet</p>
                <p className="mt-1 text-xs">
                  Search items in the Catalog Item Explorer on the left and click + Add or multi-select to bulk add.
                </p>
              </div>
            ) : filteredLines.length === 0 ? (
              <div className="rounded-lg border border-dashed p-8 text-center text-xs text-muted-foreground">
                No template lines match your filter.
              </div>
            ) : (
              <div className="max-h-[38rem] space-y-2.5 overflow-y-auto pr-1">
                {filteredLines.map(({ line, index }) => {
                  const field = fields[index];
                  const rowErrors = form.formState.errors.items?.[index];
                  return (
                    <div
                      key={field?.id ?? `${line.itemId}-${index}`}
                      className="rounded-lg border bg-card p-3 text-xs space-y-2.5"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono text-[11px] text-muted-foreground">
                              #{index + 1}
                            </span>
                            <Badge variant="outline" className="font-mono text-[10px]">
                              {line.itemCode}
                            </Badge>
                            <span className="font-medium text-sm text-foreground">
                              {line.itemName}
                            </span>
                            <Badge variant="secondary" className="h-4 px-1.5 text-[10px]">
                              {line.unitSymbol}
                            </Badge>
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <Button
                            type="button"
                            size="icon-sm"
                            variant="ghost"
                            aria-label={`Move ${line.itemName} up`}
                            disabled={index === 0}
                            onClick={() => handleMoveLine(index, -1)}
                          >
                            <ArrowUp className="size-3.5" />
                          </Button>
                          <Button
                            type="button"
                            size="icon-sm"
                            variant="ghost"
                            aria-label={`Move ${line.itemName} down`}
                            disabled={index === fields.length - 1}
                            onClick={() => handleMoveLine(index, 1)}
                          >
                            <ArrowDown className="size-3.5" />
                          </Button>
                          <Button
                            type="button"
                            size="icon-sm"
                            variant="ghost"
                            aria-label={`Duplicate ${line.itemName}`}
                            onClick={() => handleDuplicateLine(index)}
                          >
                            <Copy className="size-3.5" />
                          </Button>
                          <Button
                            type="button"
                            size="icon-sm"
                            variant="ghost"
                            aria-label={`Remove ${line.itemName}`}
                            onClick={() => remove(index)}
                          >
                            <Trash2 className="size-3.5 text-destructive" />
                          </Button>
                        </div>
                      </div>

                      <div className="grid gap-2.5 sm:grid-cols-12">
                        <div className="space-y-1 sm:col-span-4">
                          <Label className="text-[11px] text-muted-foreground">Section</Label>
                          <Controller
                            control={form.control}
                            name={`items.${index}.section`}
                            render={({ field: secField }) => (
                              <Select
                                value={secField.value || "General"}
                                onValueChange={secField.onChange}
                              >
                                <SelectTrigger className="h-8 w-full text-xs">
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
                            )}
                          />
                          {rowErrors?.section && (
                            <p className="text-[11px] text-destructive">
                              {rowErrors.section.message}
                            </p>
                          )}
                        </div>

                        <div className="space-y-1 sm:col-span-3">
                          <Label className="text-[11px] text-muted-foreground">
                            Default Qty ({line.unitSymbol})
                          </Label>
                          <Input
                            type="number"
                            min={line.allowFractional ? "0.0001" : "1"}
                            step={line.allowFractional ? "0.01" : "1"}
                            className="h-8 text-xs font-mono"
                            {...form.register(`items.${index}.defaultQuantity`)}
                          />
                          {rowErrors?.defaultQuantity && (
                            <p className="text-[11px] text-destructive">
                              {rowErrors.defaultQuantity.message}
                            </p>
                          )}
                        </div>

                        <div className="space-y-1 sm:col-span-5">
                          <Label className="text-[11px] text-muted-foreground">
                            Technical Notes / Scope Remark
                          </Label>
                          <Input
                            placeholder="Optional technical note…"
                            className="h-8 text-xs"
                            {...form.register(`items.${index}.notes`)}
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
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
