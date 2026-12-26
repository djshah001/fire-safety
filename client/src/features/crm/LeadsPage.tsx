import { useEffect, useMemo, useRef, useState } from "react";
import { useOutletContext, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { motion, AnimatePresence } from "framer-motion";
import { toast } from "sonner";
import {
  BellPlus,
  Briefcase,
  Building2,
  Check,
  ChevronDown,
  CircleDot,
  Compass,
  Copy,
  FileUp,
  FolderKanban,
  Layers,
  Loader2,
  Mail,
  MapPin,
  Phone,
  Plus,
  RefreshCw,
  Settings2,
  Sparkles,
  UserRoundCheck,
  Users,
  X,
} from "lucide-react";

import type { CurrentUser } from "@/api/auth";
import {
  assigneesQuery,
  bulkAssignLeads,
  bulkCreateReminders,
  changeLeadStage,
  createLead,
  createLeadClassification,
  createServiceCategory,
  leadClassificationsQuery,
  leadFilterOptionsQuery,
  leadQuery,
  leadsQuery,
  serviceCategoriesQuery,
  updateLead,
  type DuplicateHint,
  type Lead,
  type LeadSortField,
  type LeadStage,
} from "@/api/crm";
import { getApiErrorMessage } from "@/api/client";
import {
  ListToolbar,
  type ActiveFilterChip,
} from "@/components/data-table/ListToolbar";
import {
  ServerDataTable,
  type ServerColumn,
} from "@/components/data-table/ServerDataTable";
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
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
import { Separator } from "@/components/ui/separator";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { AuthorizeDesignDialog } from "@/features/crm/AuthorizeDesignDialog";
import { ConvertLeadDialog } from "@/features/crm/ConvertLeadDialog";
import { CrmImportDialog } from "@/features/crm/CrmImportDialog";
import { LeadWorkPanel } from "@/features/crm/LeadWorkPanel";
import {
  mergeServiceOptions,
  ServiceCategoryBadges,
  ServiceCategoryMultiSelect,
} from "@/features/crm/ServiceCategoryMultiSelect";
import { useHotkeys } from "@/hooks/useHotkeys";
import { cn } from "@/lib/utils";

const ACTIVE_STAGES: LeadStage[] = [
  "new",
  "contacted",
  "qualified",
  "design_authorized",
  "commercial_negotiation",
];

const TERMINAL_STAGES: LeadStage[] = ["won", "lost", "on_hold"];

const ALL_STAGES: LeadStage[] = [...ACTIVE_STAGES, ...TERMINAL_STAGES];

const STAGE_DOT_COLORS: Record<LeadStage, string> = {
  new: "bg-sky-500",
  contacted: "bg-indigo-500",
  qualified: "bg-violet-500",
  design_authorized: "bg-amber-500",
  commercial_negotiation: "bg-orange-500",
  won: "bg-emerald-500",
  lost: "bg-rose-500",
  on_hold: "bg-zinc-400",
};

const BULK_BAR_MOTION = {
  initial: { opacity: 0, y: 20, scale: 0.98 },
  animate: { opacity: 1, y: 0, scale: 1 },
  exit: { opacity: 0, y: 20, scale: 0.98 },
  transition: { duration: 0.18, ease: "easeOut" as const },
};

const SELECT_TRIGGER_CLASS = "w-full min-w-0 h-9 text-xs [&>span]:truncate";

const formatStage = (stage: string) =>
  stage.replaceAll("_", " ").replace(/^./, (letter) => letter.toUpperCase());

function getInitials(name?: string | null) {
  const trimmed = name?.trim();
  if (!trimmed) return "?";
  const parts = trimmed.split(/\s+/);
  const first = parts[0] ?? "";
  if (parts.length === 1) return first.slice(0, 2).toUpperCase();
  const last = parts[parts.length - 1] ?? "";
  return `${first[0] ?? ""}${last[0] ?? ""}`.toUpperCase();
}

export function LeadsPage() {
  const { user } = useOutletContext<{ user: CurrentUser }>();
  const currentUserId =
    "id" in user && typeof (user as { id?: unknown }).id === "string"
      ? (user as { id: string }).id
      : undefined;

  const canWrite = user.permissions.includes("crm.lead.write");
  const canQualify = user.permissions.includes("crm.lead.qualify");
  const canAssign = user.permissions.includes("crm.lead.assign");
  const canUploadOpportunityDocs =
    canWrite || canQualify || user.permissions.includes("system.access.all");
  const canManageCategories = user.permissions.includes(
    "crm.service_category.manage",
  );
  const canAuthorizeDesign = user.permissions.includes(
    "crm.lead.authorize_design",
  );

  const [params, setParams] = useSearchParams();
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [modal, setModal] = useState<
    "create" | "category" | "purpose" | "sector"
  >();
  const [createServiceCategoryIds, setCreateServiceCategoryIds] = useState<
    string[]
  >([]);
  const [editingLead, setEditingLead] = useState<Lead>();
  const [editServiceCategoryIds, setEditServiceCategoryIds] = useState<
    string[]
  >([]);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const selectedId = params.get("selectedId") || undefined;
  const setSelectedId = (id?: string) => {
    const next = new URLSearchParams(params);
    if (id) next.set("selectedId", id);
    else next.delete("selectedId");
    setParams(next, { replace: true });
  };
  const [showConvertDialog, setShowConvertDialog] = useState(false);
  const [duplicates, setDuplicates] = useState<DuplicateHint[]>([]);
  const [lostLead, setLostLead] = useState<Lead>();
  const [lostReason, setLostReason] = useState("");
  const [showImport, setShowImport] = useState(false);
  const [showAuthorizeDesign, setShowAuthorizeDesign] = useState(false);
  const [selectedLeads, setSelectedLeads] = useState<Map<string, Lead>>(
    new Map(),
  );
  const [bulkAction, setBulkAction] = useState<"assign" | "reminder">();
  const [bulkAssigneeId, setBulkAssigneeId] = useState("");

  const search = params.get("search") ?? "";
  const stage = (
    ALL_STAGES.includes(params.get("stage") as LeadStage)
      ? params.get("stage")
      : undefined
  ) as LeadStage | undefined;
  const serviceCategoryId = params.get("serviceCategoryId") || undefined;
  const purposeId = params.get("purposeId") || undefined;
  const sectorId = params.get("sectorId") || undefined;
  const source = params.get("source") || undefined;
  const ownerUserId = params.get("ownerUserId") || undefined;
  const updatedByUserId = params.get("updatedByUserId") || undefined;
  const converted = (
    params.get("converted") === "yes" || params.get("converted") === "no"
      ? params.get("converted")
      : undefined
  ) as "yes" | "no" | undefined;
  const hasDesignJob = (
    params.get("hasDesignJob") === "yes" || params.get("hasDesignJob") === "no"
      ? params.get("hasDesignJob")
      : undefined
  ) as "yes" | "no" | undefined;
  const createdFrom = params.get("createdFrom") || undefined;
  const createdTo = params.get("createdTo") || undefined;
  const updatedFrom = params.get("updatedFrom") || undefined;
  const updatedTo = params.get("updatedTo") || undefined;

  const page = Math.max(1, Number(params.get("page")) || 1);
  const pageSize = [10, 20, 50, 100].includes(Number(params.get("pageSize")))
    ? Number(params.get("pageSize"))
    : 20;
  const sort = (
    [
      "leadNumber",
      "inquiryName",
      "stage",
      "ownerName",
      "source",
      "createdAt",
      "updatedAt",
    ].includes(params.get("sort") ?? "")
      ? params.get("sort")
      : "updatedAt"
  ) as LeadSortField;
  const direction = params.get("direction") === "asc" ? "asc" : "desc";

  const leads = useQuery(
    leadsQuery({
      search: search || undefined,
      stage,
      serviceCategoryId,
      purposeId,
      sectorId,
      source,
      ownerUserId,
      updatedByUserId,
      converted,
      hasDesignJob,
      createdFrom,
      createdTo,
      updatedFrom,
      updatedTo,
      page,
      pageSize,
      sort,
      direction,
    }),
  );
  const categories = useQuery(serviceCategoriesQuery());
  const purposes = useQuery(leadClassificationsQuery("purposes"));
  const sectors = useQuery(leadClassificationsQuery("sectors"));
  const filterOptions = useQuery(leadFilterOptionsQuery);
  const assignees = useQuery({ ...assigneesQuery, enabled: canAssign });
  const selectedLead = useQuery(leadQuery(selectedId));
  const queryClient = useQueryClient();

  const creation = useMutation({
    mutationFn: (form: FormData) =>
      createLead({
        inquiryName: String(form.get("inquiryName")),
        companyName: String(form.get("companyName")) || undefined,
        contactName: String(form.get("contactName")),
        phone: String(form.get("phone")) || undefined,
        email: String(form.get("email")) || undefined,
        address: String(form.get("address")) || undefined,
        source: String(form.get("source")),
        serviceCategoryIds: createServiceCategoryIds,
        purposeId: String(form.get("purposeId")),
        sectorId: String(form.get("sectorId")),
        ownerUserId: String(form.get("ownerUserId")) || undefined,
        estimatedTowers: form.get("estimatedTowers")
          ? Number(form.get("estimatedTowers"))
          : undefined,
        estimatedFloors: form.get("estimatedFloors")
          ? Number(form.get("estimatedFloors"))
          : undefined,
      }),
    async onSuccess(result) {
      setDuplicates(result.duplicateHints);
      await queryClient.invalidateQueries({ queryKey: ["crm", "leads"] });
      setSelectedId(result.lead.id);
      if (result.duplicateHints.length === 0) {
        setCreateServiceCategoryIds([]);
        setModal(undefined);
      }
      toast.success("Lead created.");
    },
  });

  const leadUpdate = useMutation({
    mutationFn: (form: FormData) => {
      if (!editingLead) throw new Error("Lead is unavailable.");
      const ownerValue = form.get("ownerUserId");
      return updateLead(editingLead.id, {
        expectedVersion: editingLead.rowVersion,
        inquiryName: String(form.get("inquiryName")),
        companyName: String(form.get("companyName")) || null,
        contactName: String(form.get("contactName")),
        phone: String(form.get("phone")) || null,
        email: String(form.get("email")) || null,
        address: String(form.get("address")) || null,
        source: String(form.get("source")),
        serviceCategoryIds: editServiceCategoryIds,
        purposeId: String(form.get("purposeId")),
        sectorId: String(form.get("sectorId")),
        ...(canAssign && ownerValue ? { ownerUserId: String(ownerValue) } : {}),
        estimatedTowers: form.get("estimatedTowers")
          ? Number(form.get("estimatedTowers"))
          : null,
        estimatedFloors: form.get("estimatedFloors")
          ? Number(form.get("estimatedFloors"))
          : null,
      });
    },
    async onSuccess(updated) {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["crm", "leads"] }),
        queryClient.invalidateQueries({ queryKey: ["crm", "opportunities"] }),
        queryClient.invalidateQueries({
          queryKey: ["engineering", "design-jobs"],
        }),
      ]);
      queryClient.setQueryData(["crm", "lead", updated.id], updated);
      setEditingLead(undefined);
      toast.success("Lead updated.");
    },
  });

  const categoryCreation = useMutation({
    mutationFn: (form: FormData) =>
      createServiceCategory({
        code: String(form.get("code")),
        name: String(form.get("name")),
      }),
    async onSuccess() {
      await queryClient.invalidateQueries({
        queryKey: ["crm", "service-categories"],
      });
      setModal(undefined);
      toast.success("Service category added.");
    },
  });

  const classificationCreation = useMutation({
    mutationFn: (form: FormData) =>
      createLeadClassification(modal === "purpose" ? "purposes" : "sectors", {
        code: String(form.get("code")),
        name: String(form.get("name")),
      }),
    async onSuccess() {
      await queryClient.invalidateQueries({
        queryKey: ["crm", "classifications"],
      });
      setModal(undefined);
      toast.success("Lead classification added.");
    },
  });

  const stageChange = useMutation({
    mutationFn: (input: {
      lead: Lead;
      stage: "contacted" | "on_hold" | "lost" | "resume";
      reason?: string;
    }) =>
      changeLeadStage({
        leadId: input.lead.id,
        expectedVersion: input.lead.rowVersion,
        stage: input.stage,
        reason: input.reason,
      }),
    async onSuccess(lead) {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["crm", "leads"] }),
        queryClient.invalidateQueries({ queryKey: ["crm", "opportunities"] }),
        queryClient.invalidateQueries({
          queryKey: ["engineering", "design-jobs"],
        }),
      ]);
      queryClient.setQueryData(["crm", "lead", lead.id], lead);
      setLostLead(undefined);
      setLostReason("");
      toast.success("Lead stage updated.");
    },
  });

  const bulkAssignment = useMutation({
    mutationFn: () =>
      bulkAssignLeads({
        targets: [...selectedLeads.values()].map((lead) => ({
          id: lead.id,
          expectedVersion: lead.rowVersion,
        })),
        assigneeUserId: bulkAssigneeId,
      }),
    async onSuccess(result) {
      toast.success(
        `${result.updated} lead${result.updated === 1 ? "" : "s"} assigned.`,
      );
      setSelectedLeads(new Map());
      setBulkAction(undefined);
      setSelectedId(undefined);
      await queryClient.invalidateQueries({ queryKey: ["crm", "leads"] });
    },
  });

  const bulkReminder = useMutation({
    mutationFn: (form: FormData) =>
      bulkCreateReminders({
        targets: [...selectedLeads.values()].map((lead) => ({
          id: lead.id,
          expectedVersion: lead.rowVersion,
        })),
        title: String(form.get("title")),
        assigneeUserId:
          !form.get("assigneeUserId") || form.get("assigneeUserId") === "self"
            ? undefined
            : String(form.get("assigneeUserId")),
        timezone:
          Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Kolkata",
        dueAt: new Date(String(form.get("dueAt"))).toISOString(),
        recurrence: String(form.get("recurrence")) as
          | "none"
          | "daily"
          | "weekly"
          | "monthly",
      }),
    async onSuccess(result) {
      toast.success(
        `${result.created} reminder${result.created === 1 ? "" : "s"} scheduled.`,
      );
      setSelectedLeads(new Map());
      setBulkAction(undefined);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["crm", "reminders"] }),
        queryClient.invalidateQueries({ queryKey: ["crm", "lead"] }),
      ]);
    },
  });

  const actionParam = params.get("action");

  useEffect(() => {
    if (actionParam === "create") {
      if (canWrite) {
        setDuplicates([]);
        setCreateServiceCategoryIds([]);
        setModal("create");
      }
      const next = new URLSearchParams(params);
      next.delete("action");
      setParams(next, { replace: true });
    }
  }, [actionParam, canWrite, params, setParams]);

  useHotkeys({
    c: () => {
      if (canWrite && !modal) {
        setDuplicates([]);
        setCreateServiceCategoryIds([]);
        creation.reset();
        setModal("create");
      }
    },
    f: () => {
      searchInputRef.current?.focus();
    },
    escape: () => {
      if (selectedId) {
        setSelectedId(undefined);
      } else if (selectedLeads.size > 0) {
        setSelectedLeads(new Map());
      }
    },
  });

  function updateFilter(name: string, value?: string) {
    setSelectedLeads(new Map());
    const next = new URLSearchParams(params);
    if (value && value !== "all") next.set(name, value);
    else next.delete(name);
    next.delete("page");
    setParams(next, { replace: true });
  }

  function clearAllFilters() {
    setSelectedLeads(new Map());
    const next = new URLSearchParams(params);
    [
      "search",
      "stage",
      "serviceCategoryId",
      "purposeId",
      "sectorId",
      "source",
      "ownerUserId",
      "updatedByUserId",
      "converted",
      "hasDesignJob",
      "createdFrom",
      "createdTo",
      "updatedFrom",
      "updatedTo",
      "page",
    ].forEach((key) => next.delete(key));
    setParams(next, { replace: true });
  }

  function updateList(values: Record<string, string | number>) {
    setSelectedLeads(new Map());
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(values))
      next.set(key, String(value));
    setParams(next, { replace: true });
  }

  async function copyValue(key: string, value: string, label: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      toast.success(`${label} copied`);
      window.setTimeout(() => {
        setCopiedKey((current) => (current === key ? null : current));
      }, 1400);
    } catch {
      toast.error("Unable to copy to clipboard");
    }
  }

  const userNameMap = useMemo(
    () => new Map((filterOptions.data?.users ?? []).map((u) => [u.id, u.name])),
    [filterOptions.data?.users],
  );
  const categoryNameMap = useMemo(
    () => new Map((categories.data ?? []).map((c) => [c.id, c.name])),
    [categories.data],
  );
  const purposeNameMap = useMemo(
    () => new Map((purposes.data ?? []).map((p) => [p.id, p.name])),
    [purposes.data],
  );
  const sectorNameMap = useMemo(
    () => new Map((sectors.data ?? []).map((s) => [s.id, s.name])),
    [sectors.data],
  );

  // Page-level pipeline summary metrics
  const pageMetrics = useMemo(() => {
    const items = leads.data?.items ?? [];
    const activeCount = items.filter((l) =>
      ACTIVE_STAGES.includes(l.stage),
    ).length;
    const convertedCount = items.filter((l) => Boolean(l.opportunityId)).length;
    const designCount = items.filter((l) => Boolean(l.designJobId)).length;
    const onLeaveCount = items.filter((l) => Boolean(l.ownerIsOnLeave)).length;
    return { activeCount, convertedCount, designCount, onLeaveCount };
  }, [leads.data?.items]);

  const activeChips: ActiveFilterChip[] = [
    stage
      ? {
          key: "stage",
          label: `Stage: ${formatStage(stage)}`,
          onRemove: () => updateFilter("stage"),
        }
      : null,
    serviceCategoryId
      ? {
          key: "serviceCategoryId",
          label: `Service: ${categoryNameMap.get(serviceCategoryId) ?? "Selected"}`,
          onRemove: () => updateFilter("serviceCategoryId"),
        }
      : null,
    purposeId
      ? {
          key: "purposeId",
          label: `Purpose: ${purposeNameMap.get(purposeId) ?? "Selected"}`,
          onRemove: () => updateFilter("purposeId"),
        }
      : null,
    sectorId
      ? {
          key: "sectorId",
          label: `Sector: ${sectorNameMap.get(sectorId) ?? "Selected"}`,
          onRemove: () => updateFilter("sectorId"),
        }
      : null,
    source
      ? {
          key: "source",
          label: `Source: ${source}`,
          onRemove: () => updateFilter("source"),
        }
      : null,
    ownerUserId
      ? {
          key: "ownerUserId",
          label: `Owner: ${userNameMap.get(ownerUserId) ?? "Selected"}`,
          onRemove: () => updateFilter("ownerUserId"),
        }
      : null,
    updatedByUserId
      ? {
          key: "updatedByUserId",
          label: `Last edited by: ${userNameMap.get(updatedByUserId) ?? "Selected"}`,
          onRemove: () => updateFilter("updatedByUserId"),
        }
      : null,
    converted
      ? {
          key: "converted",
          label: converted === "yes" ? "Converted only" : "Unconverted only",
          onRemove: () => updateFilter("converted"),
        }
      : null,
    hasDesignJob
      ? {
          key: "hasDesignJob",
          label: hasDesignJob === "yes" ? "Design authorized" : "No design job",
          onRemove: () => updateFilter("hasDesignJob"),
        }
      : null,
    createdFrom || createdTo
      ? {
          key: "createdRange",
          label: `Created: ${createdFrom ?? "…"} → ${createdTo ?? "…"}`,
          onRemove: () => {
            const next = new URLSearchParams(params);
            next.delete("createdFrom");
            next.delete("createdTo");
            next.delete("page");
            setParams(next, { replace: true });
          },
        }
      : null,
    updatedFrom || updatedTo
      ? {
          key: "updatedRange",
          label: `Updated: ${updatedFrom ?? "…"} → ${updatedTo ?? "…"}`,
          onRemove: () => {
            const next = new URLSearchParams(params);
            next.delete("updatedFrom");
            next.delete("updatedTo");
            next.delete("page");
            setParams(next, { replace: true });
          },
        }
      : null,
  ].filter((chip): chip is ActiveFilterChip => Boolean(chip));

  const columns: Array<ServerColumn<Lead, LeadSortField>> = [
    {
      key: "lead",
      label: "Lead / Inquiry",
      sort: "inquiryName",
      className: "min-w-[245px]",
      cell: (lead) => {
        const numKey = `num-${lead.id}`;
        return (
          <div className="space-y-1">
            <p className="font-semibold text-xs text-foreground leading-snug line-clamp-1">
              {lead.inquiryName}
            </p>
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
              <button
                type="button"
                title="Copy lead number"
                onClick={(e) => {
                  e.stopPropagation();
                  void copyValue(numKey, lead.leadNumber, "Lead number");
                }}
                className="inline-flex items-center gap-1 font-mono font-medium text-foreground/85 hover:text-primary transition-colors"
              >
                <span>{lead.leadNumber}</span>
                {copiedKey === numKey ? (
                  <Check className="size-2.5 text-emerald-500" />
                ) : (
                  <Copy className="size-2.5 opacity-40 hover:opacity-100" />
                )}
              </button>
              {lead.companyName && (
                <>
                  <span className="opacity-40">•</span>
                  <span className="inline-flex items-center gap-1 truncate max-w-[140px]">
                    <Building2 className="size-2.5 shrink-0 opacity-60" />
                    <span className="truncate">{lead.companyName}</span>
                  </span>
                </>
              )}
              <Badge
                variant="outline"
                className="text-[10px] px-1.5 py-0 h-4 font-normal bg-muted/40"
              >
                {lead.source}
              </Badge>
            </div>
          </div>
        );
      },
    },
    {
      key: "classification",
      label: "Service & Sector",
      className: "min-w-[205px]",
      cell: (lead) => (
        <div className="space-y-1">
          <ServiceCategoryBadges
            services={lead.serviceCategories}
            fallbackName={lead.serviceCategoryName}
            maxVisible={2}
          />
          <p className="text-[11px] text-muted-foreground truncate max-w-[215px]">
            {lead.purposeName} · {lead.sectorName}
          </p>
        </div>
      ),
    },
    {
      key: "contact",
      label: "Contact Person",
      className: "min-w-[185px]",
      cell: (lead) => {
        const primaryContact = lead.phone || lead.email;
        const contactKey = `contact-${lead.id}`;
        return (
          <div className="space-y-0.5">
            <p className="text-xs font-medium text-foreground truncate max-w-[180px]">
              {lead.contactName}
            </p>
            {primaryContact ? (
              <button
                type="button"
                title={`Copy ${lead.phone ? "phone" : "email"}`}
                onClick={(e) => {
                  e.stopPropagation();
                  void copyValue(
                    contactKey,
                    primaryContact,
                    lead.phone ? "Phone" : "Email",
                  );
                }}
                className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground font-mono max-w-[180px] transition-colors"
              >
                {lead.phone ? (
                  <Phone className="size-2.5 shrink-0 opacity-60" />
                ) : (
                  <Mail className="size-2.5 shrink-0 opacity-60" />
                )}
                <span className="truncate">{primaryContact}</span>
                {copiedKey === contactKey && (
                  <Check className="size-2.5 shrink-0 text-emerald-500" />
                )}
              </button>
            ) : (
              <p className="text-[11px] text-muted-foreground">—</p>
            )}
          </div>
        );
      },
    },
    {
      key: "owner",
      label: "Owner",
      sort: "ownerName",
      className: "min-w-[155px]",
      cell: (lead) => (
        <div className="flex items-center gap-2">
          <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[10px] font-semibold text-primary">
            {getInitials(lead.ownerName)}
          </span>
          <div className="min-w-0">
            <p className="text-xs font-medium text-foreground truncate max-w-[120px]">
              {lead.ownerName ?? "Unassigned"}
            </p>
            {lead.ownerIsOnLeave && (
              <Badge
                variant="outline"
                className="mt-0.5 text-[9px] text-amber-600 dark:text-amber-400 border-amber-500/40 bg-amber-500/10 px-1 py-0 h-3.5"
              >
                On Leave
              </Badge>
            )}
          </div>
        </div>
      ),
    },
    {
      key: "stage",
      label: "Stage",
      sort: "stage",
      className: "min-w-[155px]",
      cell: (lead) => (
        <div className="flex flex-col items-start gap-1">
          <StatusBadge status={lead.stage} />
          {(lead.opportunityId || lead.designJobId) && (
            <div className="flex flex-wrap items-center gap-1 text-[10px]">
              {lead.opportunityId && (
                <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/20 bg-emerald-500/10 px-1.5 py-0.5 font-medium text-emerald-600 dark:text-emerald-400">
                  <Briefcase className="size-2.5" />
                  Opportunity
                </span>
              )}
              {lead.designJobId && (
                <span className="inline-flex items-center gap-1 rounded-md border border-primary/25 bg-primary/10 px-1.5 py-0.5 font-medium text-primary">
                  <Compass className="size-2.5" />
                  Design
                </span>
              )}
            </div>
          )}
        </div>
      ),
    },
    {
      key: "updated",
      label: "Last Change",
      sort: "updatedAt",
      className: "min-w-[155px] tabular-nums text-xs",
      cell: (lead) => (
        <div className="space-y-0.5">
          <p className="font-mono text-[11px] text-foreground">
            {new Date(lead.updatedAt).toLocaleDateString("en-IN", {
              day: "2-digit",
              month: "short",
              year: "2-digit",
            })}{" "}
            ·{" "}
            {new Date(lead.updatedAt).toLocaleTimeString([], {
              hour: "2-digit",
              minute: "2-digit",
            })}
          </p>
          <p className="text-[11px] text-muted-foreground truncate max-w-[150px]">
            by {lead.lastModifiedByName ?? lead.createdByName ?? "System"}
          </p>
        </div>
      ),
    },
  ];

  const isTerminalSelected = Boolean(stage && TERMINAL_STAGES.includes(stage));
  const isMyLeadsActive = Boolean(
    currentUserId && ownerUserId === currentUserId,
  );
  const totalPages = Math.max(
    1,
    Math.ceil((leads.data?.total ?? 0) / pageSize),
  );

  return (
    <main className="mx-auto w-full max-w-[1800px] space-y-6 p-4 sm:p-6 lg:p-8">
      {/* Page Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <p className="text-xs font-semibold uppercase tracking-wider text-primary">
              CRM & Pipeline
            </p>
            <span className="hidden sm:inline-flex items-center gap-1 rounded-md border bg-muted/40 px-1.5 py-0.5 text-[10px] font-mono text-muted-foreground">
              C: New · F: Search · Esc: Close
            </span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-foreground">
            Leads Register
          </h1>
          <p className="max-w-2xl text-sm text-muted-foreground leading-relaxed">
            Track inbound inquiries, qualify opportunities, authorize design
            jobs, and manage sales follow-ups from one register.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            className="h-8 text-xs"
            disabled={leads.isFetching}
            onClick={() =>
              queryClient.invalidateQueries({ queryKey: ["crm", "leads"] })
            }
          >
            <RefreshCw
              className={cn(
                "size-3.5 mr-1.5",
                leads.isFetching && "animate-spin",
              )}
            />
            Refresh
          </Button>
          {canManageCategories && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm" className="h-8 text-xs">
                  <Settings2 className="size-3.5 mr-1.5" />
                  Configure
                  <ChevronDown className="size-3 ml-1 opacity-60" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-48">
                <DropdownMenuItem onClick={() => setModal("category")}>
                  <Plus className="size-3.5 mr-2" />
                  Service Category
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => setModal("purpose")}>
                  <Plus className="size-3.5 mr-2" />
                  Lead Purpose
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => setModal("sector")}>
                  <Plus className="size-3.5 mr-2" />
                  Market Sector
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {canWrite && (
            <Button
              onClick={() => setShowImport(true)}
              variant="outline"
              size="sm"
              className="h-8 text-xs"
            >
              <FileUp className="size-3.5 mr-1.5" />
              Import
            </Button>
          )}
          {canWrite && (
            <Button
              onClick={() => {
                setDuplicates([]);
                setCreateServiceCategoryIds([]);
                creation.reset();
                setModal("create");
              }}
              size="sm"
              className="h-8 text-xs shadow-xs"
            >
              <Plus className="size-3.5 mr-1.5" />
              Add Lead
            </Button>
          )}
        </div>
      </div>

      {/* Pipeline KPI Strip */}
      <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="shadow-2xs border-border/70 bg-card/80 transition-colors hover:border-border">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 p-4 pb-1.5">
            <CardDescription className="text-[11px] uppercase font-semibold tracking-wider">
              Matching Leads
            </CardDescription>
            <div className="flex size-7 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <Users className="size-3.5" />
            </div>
          </CardHeader>
          <CardContent className="px-4 pb-3.5">
            <div className="text-2xl font-semibold tabular-nums">
              {leads.data ? leads.data.total.toLocaleString("en-IN") : "—"}
            </div>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              {activeChips.length > 0
                ? `${activeChips.length} active filter${activeChips.length === 1 ? "" : "s"} applied`
                : "Across entire visible register"}
            </p>
          </CardContent>
        </Card>

        <Card
          role="button"
          tabIndex={0}
          onClick={() => updateFilter("stage")}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") updateFilter("stage");
          }}
          className={cn(
            "shadow-2xs border-border/70 bg-card/80 cursor-pointer transition-all hover:border-primary/40",
            !stage && "ring-1 ring-primary/20",
          )}
        >
          <CardHeader className="flex flex-row items-center justify-between space-y-0 p-4 pb-1.5">
            <CardDescription className="text-[11px] uppercase font-semibold tracking-wider">
              Active on Page
            </CardDescription>
            <div className="flex size-7 items-center justify-center rounded-lg bg-sky-500/10 text-sky-600 dark:text-sky-400">
              <Sparkles className="size-3.5" />
            </div>
          </CardHeader>
          <CardContent className="px-4 pb-3.5">
            <div className="text-2xl font-semibold tabular-nums text-sky-600 dark:text-sky-400">
              {pageMetrics.activeCount}
            </div>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              {pageMetrics.onLeaveCount > 0
                ? `${pageMetrics.onLeaveCount} owned by staff on leave`
                : "In open qualification stages"}
            </p>
          </CardContent>
        </Card>

        <Card
          role="button"
          tabIndex={0}
          onClick={() =>
            updateFilter("converted", converted === "yes" ? undefined : "yes")
          }
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ")
              updateFilter(
                "converted",
                converted === "yes" ? undefined : "yes",
              );
          }}
          className={cn(
            "shadow-2xs border-border/70 bg-card/80 cursor-pointer transition-all hover:border-emerald-500/40",
            converted === "yes" && "border-emerald-500/50 bg-emerald-500/5",
          )}
        >
          <CardHeader className="flex flex-row items-center justify-between space-y-0 p-4 pb-1.5">
            <CardDescription className="text-[11px] uppercase font-semibold tracking-wider">
              Converted (Page)
            </CardDescription>
            <div className="flex size-7 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
              <Briefcase className="size-3.5" />
            </div>
          </CardHeader>
          <CardContent className="px-4 pb-3.5">
            <div className="text-2xl font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
              {pageMetrics.convertedCount}
            </div>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              {converted === "yes"
                ? "Filtering converted leads (click to clear)"
                : "Click to filter converted leads"}
            </p>
          </CardContent>
        </Card>

        <Card
          role="button"
          tabIndex={0}
          onClick={() =>
            updateFilter(
              "hasDesignJob",
              hasDesignJob === "yes" ? undefined : "yes",
            )
          }
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ")
              updateFilter(
                "hasDesignJob",
                hasDesignJob === "yes" ? undefined : "yes",
              );
          }}
          className={cn(
            "shadow-2xs border-border/70 bg-card/80 cursor-pointer transition-all hover:border-amber-500/40",
            hasDesignJob === "yes" && "border-amber-500/50 bg-amber-500/5",
          )}
        >
          <CardHeader className="flex flex-row items-center justify-between space-y-0 p-4 pb-1.5">
            <CardDescription className="text-[11px] uppercase font-semibold tracking-wider">
              Design Jobs (Page)
            </CardDescription>
            <div className="flex size-7 items-center justify-center rounded-lg bg-amber-500/10 text-amber-600 dark:text-amber-400">
              <FolderKanban className="size-3.5" />
            </div>
          </CardHeader>
          <CardContent className="px-4 pb-3.5">
            <div className="text-2xl font-semibold tabular-nums text-amber-600 dark:text-amber-400">
              {pageMetrics.designCount}
            </div>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              {hasDesignJob === "yes"
                ? "Filtering design jobs (click to clear)"
                : "Click to filter design authorized"}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Filter Toolbar */}
      <ListToolbar
        search={search}
        searchInputRef={searchInputRef}
        searchPlaceholder="Search by lead #, inquiry, company, contact, phone, email, or source…"
        onSearch={(value) => updateFilter("search", value)}
        activeFilters={activeChips.length}
        activeChips={activeChips}
        onClear={clearAllFilters}
        quickFilters={
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              variant={!stage ? "secondary" : "ghost"}
              className="h-7 px-2.5 text-[11px]"
              onClick={() => updateFilter("stage")}
            >
              All Stages
            </Button>
            {ACTIVE_STAGES.map((item) => (
              <Button
                key={item}
                type="button"
                size="sm"
                variant={stage === item ? "secondary" : "ghost"}
                className="h-7 px-2.5 text-[11px] gap-1.5"
                onClick={() =>
                  updateFilter("stage", stage === item ? undefined : item)
                }
              >
                <span
                  className={cn(
                    "size-1.5 rounded-full shrink-0",
                    STAGE_DOT_COLORS[item],
                  )}
                />
                {formatStage(item)}
              </Button>
            ))}

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  size="sm"
                  variant={isTerminalSelected ? "secondary" : "ghost"}
                  className="h-7 px-2.5 text-[11px] gap-1.5"
                >
                  {isTerminalSelected && stage && (
                    <span
                      className={cn(
                        "size-1.5 rounded-full shrink-0",
                        STAGE_DOT_COLORS[stage],
                      )}
                    />
                  )}
                  {isTerminalSelected ? formatStage(stage!) : "Closed / Hold"}
                  <ChevronDown className="size-3 opacity-60" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-40">
                {TERMINAL_STAGES.map((item) => (
                  <DropdownMenuItem
                    key={item}
                    className="gap-2 text-xs"
                    onClick={() =>
                      updateFilter("stage", stage === item ? undefined : item)
                    }
                  >
                    <span
                      className={cn(
                        "size-2 rounded-full shrink-0",
                        STAGE_DOT_COLORS[item],
                      )}
                    />
                    {formatStage(item)}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>

            {currentUserId && (
              <>
                <Separator orientation="vertical" className="mx-1 h-4" />
                <Button
                  type="button"
                  size="sm"
                  variant={isMyLeadsActive ? "default" : "outline"}
                  className="h-7 px-2.5 text-[11px]"
                  onClick={() =>
                    updateFilter(
                      "ownerUserId",
                      isMyLeadsActive ? undefined : currentUserId,
                    )
                  }
                >
                  My Leads
                </Button>
              </>
            )}
          </div>
        }
      >
        {/* Grouped Filter Popover */}
        <div className="space-y-4">
          <div className="space-y-2.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Classification
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="min-w-0 space-y-1.5">
                <Label className="text-xs font-semibold">
                  Service Category
                </Label>
                <Select
                  onValueChange={(value) =>
                    updateFilter("serviceCategoryId", value)
                  }
                  value={serviceCategoryId ?? "all"}
                >
                  <SelectTrigger className={SELECT_TRIGGER_CLASS}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all" className="text-xs">
                      All services
                    </SelectItem>
                    {categories.data?.map((item) => (
                      <SelectItem
                        key={item.id}
                        value={item.id}
                        className="text-xs"
                      >
                        {item.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="min-w-0 space-y-1.5">
                <Label className="text-xs font-semibold">Lead Purpose</Label>
                <Select
                  onValueChange={(value) => updateFilter("purposeId", value)}
                  value={purposeId ?? "all"}
                >
                  <SelectTrigger className={SELECT_TRIGGER_CLASS}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all" className="text-xs">
                      All purposes
                    </SelectItem>
                    {purposes.data?.map((item) => (
                      <SelectItem
                        key={item.id}
                        value={item.id}
                        className="text-xs"
                      >
                        {item.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="min-w-0 space-y-1.5">
                <Label className="text-xs font-semibold">Market Sector</Label>
                <Select
                  onValueChange={(value) => updateFilter("sectorId", value)}
                  value={sectorId ?? "all"}
                >
                  <SelectTrigger className={SELECT_TRIGGER_CLASS}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all" className="text-xs">
                      All sectors
                    </SelectItem>
                    {sectors.data?.map((item) => (
                      <SelectItem
                        key={item.id}
                        value={item.id}
                        className="text-xs"
                      >
                        {item.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="min-w-0 space-y-1.5">
                <Label className="text-xs font-semibold">Lead Source</Label>
                <Select
                  onValueChange={(value) => updateFilter("source", value)}
                  value={source ?? "all"}
                >
                  <SelectTrigger className={SELECT_TRIGGER_CLASS}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all" className="text-xs">
                      All sources
                    </SelectItem>
                    {filterOptions.data?.sources.map((item) => (
                      <SelectItem key={item} value={item} className="text-xs">
                        {item}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          </div>

          <Separator />

          <div className="space-y-2.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Ownership & Conversion
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="min-w-0 space-y-1.5">
                <Label className="text-xs font-semibold">Assigned Owner</Label>
                <SearchableSelect
                  onValueChange={(value) => updateFilter("ownerUserId", value)}
                  value={ownerUserId ?? "all"}
                  options={[
                    { value: "all", label: "All owners" },
                    ...(filterOptions.data?.users ?? []).map((item) => ({
                      value: item.id,
                      label: `${item.name}${item.isOnLeave ? " (On Leave)" : ""}`,
                    })),
                  ]}
                  placeholder="All owners"
                  searchPlaceholder="Search owners…"
                  triggerClassName={SELECT_TRIGGER_CLASS}
                />
              </div>

              <div className="min-w-0 space-y-1.5">
                <Label className="text-xs font-semibold">
                  Last Modified By
                </Label>
                <SearchableSelect
                  onValueChange={(value) =>
                    updateFilter("updatedByUserId", value)
                  }
                  value={updatedByUserId ?? "all"}
                  options={[
                    { value: "all", label: "Anyone" },
                    ...(filterOptions.data?.users ?? []).map((item) => ({
                      value: item.id,
                      label: item.name,
                    })),
                  ]}
                  placeholder="Anyone"
                  searchPlaceholder="Search users…"
                  triggerClassName={SELECT_TRIGGER_CLASS}
                />
              </div>

              <div className="min-w-0 space-y-1.5">
                <Label className="text-xs font-semibold">
                  Opportunity Conversion
                </Label>
                <Select
                  onValueChange={(value) => updateFilter("converted", value)}
                  value={converted ?? "all"}
                >
                  <SelectTrigger className={SELECT_TRIGGER_CLASS}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all" className="text-xs">
                      All leads
                    </SelectItem>
                    <SelectItem value="yes" className="text-xs">
                      Converted to Opportunity
                    </SelectItem>
                    <SelectItem value="no" className="text-xs">
                      Not yet converted
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="min-w-0 space-y-1.5">
                <Label className="text-xs font-semibold">
                  Design Authorization
                </Label>
                <Select
                  onValueChange={(value) => updateFilter("hasDesignJob", value)}
                  value={hasDesignJob ?? "all"}
                >
                  <SelectTrigger className={SELECT_TRIGGER_CLASS}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all" className="text-xs">
                      All
                    </SelectItem>
                    <SelectItem value="yes" className="text-xs">
                      Has Design Job
                    </SelectItem>
                    <SelectItem value="no" className="text-xs">
                      No Design Job
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          </div>

          <Separator />

          <div className="space-y-2.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Date Ranges
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="min-w-0 space-y-1.5">
                <Label className="text-xs font-semibold">Created From</Label>
                <Input
                  type="date"
                  className="h-9 text-xs"
                  value={createdFrom ?? ""}
                  onChange={(e) => updateFilter("createdFrom", e.target.value)}
                />
              </div>
              <div className="min-w-0 space-y-1.5">
                <Label className="text-xs font-semibold">Created To</Label>
                <Input
                  type="date"
                  className="h-9 text-xs"
                  value={createdTo ?? ""}
                  onChange={(e) => updateFilter("createdTo", e.target.value)}
                />
              </div>
              <div className="min-w-0 space-y-1.5">
                <Label className="text-xs font-semibold">
                  Last Updated From
                </Label>
                <Input
                  type="date"
                  className="h-9 text-xs"
                  value={updatedFrom ?? ""}
                  onChange={(e) => updateFilter("updatedFrom", e.target.value)}
                />
              </div>
              <div className="min-w-0 space-y-1.5">
                <Label className="text-xs font-semibold">Last Updated To</Label>
                <Input
                  type="date"
                  className="h-9 text-xs"
                  value={updatedTo ?? ""}
                  onChange={(e) => updateFilter("updatedTo", e.target.value)}
                />
              </div>
            </div>
          </div>
        </div>
      </ListToolbar>

      {/* Full-Width Leads Table */}
      <Card className="shadow-xs overflow-hidden border-border/80">
        <CardHeader className="border-b bg-card/60 px-4 py-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-sm font-semibold">
                Assigned Leads
              </CardTitle>
              <CardDescription className="text-xs">
                {leads.data
                  ? `${leads.data.total.toLocaleString("en-IN")} visible record${leads.data.total === 1 ? "" : "s"} · Click any row to open workspace`
                  : "Loading records…"}
              </CardDescription>
            </div>
            <div className="flex items-center gap-2">
              {selectedLeads.size > 0 && (
                <Badge
                  variant="secondary"
                  className="text-[11px] font-medium bg-primary/10 text-primary"
                >
                  {selectedLeads.size} selected
                </Badge>
              )}
              <Badge variant="outline" className="text-[11px] font-mono">
                Page {page} / {totalPages}
              </Badge>
            </div>
          </div>
        </CardHeader>

        <CardContent className="p-0">
          {leads.isError ? (
            <Alert className="m-4" variant="destructive">
              <AlertDescription className="text-xs">
                {getApiErrorMessage(leads.error)}
              </AlertDescription>
            </Alert>
          ) : (
            <ServerDataTable
              columns={columns}
              rows={leads.data?.items ?? []}
              rowKey={(lead) => lead.id}
              loading={leads.isPending}
              empty={
                <EmptyLeads
                  hasFilters={activeChips.length > 0 || Boolean(search)}
                  canWrite={canWrite}
                  onClear={clearAllFilters}
                  onCreate={() => {
                    setDuplicates([]);
                    setCreateServiceCategoryIds([]);
                    creation.reset();
                    setModal("create");
                  }}
                />
              }
              sort={sort}
              direction={direction}
              onSort={(nextSort, nextDirection) =>
                updateList({
                  sort: nextSort,
                  direction: nextDirection,
                  page: 1,
                })
              }
              page={page}
              pageSize={pageSize}
              total={leads.data?.total ?? 0}
              onPageChange={(nextPage) => updateList({ page: nextPage })}
              onPageSizeChange={(nextSize) =>
                updateList({ pageSize: nextSize, page: 1 })
              }
              onRowClick={(lead) => setSelectedId(lead.id)}
              selection={
                canWrite || canAssign
                  ? {
                      selectedKeys: new Set(selectedLeads.keys()),
                      rowLabel: (lead) => lead.inquiryName,
                      onToggle: (lead, selected) =>
                        setSelectedLeads((current) => {
                          const next = new Map(current);
                          if (selected) next.set(lead.id, lead);
                          else next.delete(lead.id);
                          return next;
                        }),
                      onToggleAll: (pageRows, selected) =>
                        setSelectedLeads((current) => {
                          const next = new Map(current);
                          pageRows.forEach((lead) => {
                            if (selected) next.set(lead.id, lead);
                            else next.delete(lead.id);
                          });
                          return next;
                        }),
                    }
                  : undefined
              }
            />
          )}
        </CardContent>
      </Card>

      {/* Unified Slide-Over Lead Workspace Sheet */}
      <Sheet
        open={Boolean(selectedId)}
        onOpenChange={(open) => {
          if (!open) setSelectedId(undefined);
        }}
      >
        <SheetContent
          side="right"
          className="w-full p-0 sm:max-w-2xl flex flex-col gap-0"
        >
          {selectedLead.isPending ? (
            <div className="p-6 space-y-4">
              <Skeleton className="h-5 w-28" />
              <Skeleton className="h-7 w-64" />
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-48 w-full" />
            </div>
          ) : selectedLead.isError ? (
            <div className="p-6">
              <Alert variant="destructive">
                <AlertDescription className="text-xs">
                  {getApiErrorMessage(selectedLead.error)}
                </AlertDescription>
              </Alert>
            </div>
          ) : selectedLead.data ? (
            <LeadWorkPanel
              lead={selectedLead.data}
              canWrite={canWrite}
              canAssign={canAssign}
              canUploadOpportunityDocs={canUploadOpportunityDocs}
              canAuthorizeDesign={canAuthorizeDesign}
              assignees={assignees.data ?? []}
              stageChangePending={stageChange.isPending}
              stageChangeError={stageChange.isError ? stageChange.error : null}
              onEdit={(leadToEdit) => {
                leadUpdate.reset();
                setEditServiceCategoryIds(
                  leadToEdit.serviceCategoryIds ??
                    (leadToEdit.serviceCategoryId
                      ? [leadToEdit.serviceCategoryId]
                      : []),
                );
                setEditingLead(leadToEdit);
              }}
              onStageChange={(input) => stageChange.mutate(input)}
              onMarkLost={(lead) => {
                setLostReason("");
                setLostLead(lead);
              }}
              onConvert={() => setShowConvertDialog(true)}
              onAuthorizeDesign={() => setShowAuthorizeDesign(true)}
            />
          ) : null}
        </SheetContent>
      </Sheet>

      {/* Floating Animated Bulk Action Bar */}
      <AnimatePresence>
        {selectedLeads.size > 0 && (
          <motion.div
            {...BULK_BAR_MOTION}
            className="fixed bottom-4 left-1/2 z-30 flex w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 items-center justify-between gap-2 rounded-2xl border border-border/80 bg-background/95 px-4 py-2.5 shadow-2xl backdrop-blur-md"
          >
            <div className="flex items-center gap-2.5">
              <span className="flex size-6 items-center justify-center rounded-full bg-primary text-[11px] font-bold text-primary-foreground">
                {selectedLeads.size}
              </span>
              <span className="text-xs font-medium text-foreground">
                lead{selectedLeads.size === 1 ? "" : "s"} selected
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              {canAssign && (
                <Button
                  onClick={() => {
                    setBulkAssigneeId("");
                    bulkAssignment.reset();
                    setBulkAction("assign");
                  }}
                  size="sm"
                  variant="outline"
                  className="h-8 text-xs"
                >
                  <UserRoundCheck className="size-3.5 mr-1.5" />
                  Assign
                </Button>
              )}
              {canWrite && (
                <Button
                  onClick={() => {
                    bulkReminder.reset();
                    setBulkAction("reminder");
                  }}
                  size="sm"
                  className="h-8 text-xs"
                >
                  <BellPlus className="size-3.5 mr-1.5" />
                  Reminder
                </Button>
              )}
              <Button
                aria-label="Clear selection"
                onClick={() => setSelectedLeads(new Map())}
                size="icon-sm"
                variant="ghost"
                className="size-8"
              >
                <X className="size-4" />
              </Button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Bulk Assign Dialog */}
      <Dialog
        onOpenChange={(open) => {
          if (!open) setBulkAction(undefined);
        }}
        open={bulkAction === "assign"}
      >
        <DialogContent className="sm:max-w-md p-0 overflow-hidden gap-0">
          <DialogHeader className="border-b bg-muted/20 px-6 py-4">
            <DialogTitle className="text-base">
              Assign Selected Leads
            </DialogTitle>
            <DialogDescription className="text-xs">
              Replace the owner for {selectedLeads.size} selected lead
              {selectedLeads.size === 1 ? "" : "s"}.
            </DialogDescription>
          </DialogHeader>

          <div className="px-6 py-5 space-y-3">
            <div className="min-w-0 space-y-1.5">
              <Label className="text-xs font-semibold">
                New Assigned Owner
              </Label>
              <SearchableSelect
                onValueChange={setBulkAssigneeId}
                value={bulkAssigneeId}
                options={(assignees.data ?? []).map((assignee) => ({
                  value: assignee.id,
                  label: `${assignee.name}${assignee.isOnLeave ? " · On Leave" : ""}`,
                  meta: assignee.email,
                }))}
                placeholder="Choose active CRM employee…"
                searchPlaceholder="Search CRM employees…"
                triggerClassName={SELECT_TRIGGER_CLASS}
              />
            </div>

            {bulkAssignment.isError && (
              <ErrorMessage error={bulkAssignment.error} />
            )}
          </div>

          <DialogFooter className="border-t bg-muted/20 px-6 py-3">
            <Button
              onClick={() => setBulkAction(undefined)}
              type="button"
              variant="outline"
              size="sm"
            >
              Cancel
            </Button>
            <Button
              disabled={!bulkAssigneeId || bulkAssignment.isPending}
              onClick={() => bulkAssignment.mutate()}
              type="button"
              size="sm"
            >
              {bulkAssignment.isPending && (
                <Loader2 className="size-3.5 mr-1.5 animate-spin" />
              )}
              Assign {selectedLeads.size} Lead
              {selectedLeads.size === 1 ? "" : "s"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Bulk Reminder Dialog */}
      <Dialog
        onOpenChange={(open) => {
          if (!open) setBulkAction(undefined);
        }}
        open={bulkAction === "reminder"}
      >
        <DialogContent className="max-h-[90vh] flex flex-col p-0 overflow-hidden gap-0 sm:max-w-lg">
          <form
            className="flex flex-col min-h-0 flex-1"
            onSubmit={(event) => {
              event.preventDefault();
              bulkReminder.mutate(new FormData(event.currentTarget));
            }}
          >
            <DialogHeader className="border-b bg-muted/20 px-6 py-4 shrink-0">
              <DialogTitle className="text-base">
                Schedule Batch Reminders
              </DialogTitle>
              <DialogDescription className="text-xs">
                Create a linked follow-up for each of the {selectedLeads.size}{" "}
                selected leads.
              </DialogDescription>
            </DialogHeader>

            <div className="flex-1 overflow-y-auto px-6 py-5">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="min-w-0 space-y-1.5 sm:col-span-2">
                  <Label
                    htmlFor="bulk-reminder-title"
                    className="text-xs font-semibold"
                  >
                    Reminder Title <span className="text-destructive">*</span>
                  </Label>
                  <Input
                    id="bulk-reminder-title"
                    minLength={3}
                    name="title"
                    placeholder="e.g. Follow up on proposal"
                    className="h-9 text-sm"
                    required
                  />
                </div>

                <div className="min-w-0 space-y-1.5">
                  <Label
                    htmlFor="bulk-reminder-due"
                    className="text-xs font-semibold"
                  >
                    Due At <span className="text-destructive">*</span>
                  </Label>
                  <Input
                    id="bulk-reminder-due"
                    name="dueAt"
                    type="datetime-local"
                    className="h-9 text-sm"
                    required
                  />
                </div>

                <SelectField
                  items={[
                    { label: "One time", value: "none" },
                    { label: "Daily", value: "daily" },
                    { label: "Weekly", value: "weekly" },
                    { label: "Monthly", value: "monthly" },
                  ]}
                  label="Recurrence"
                  name="recurrence"
                  placeholder="Choose recurrence"
                  required
                  defaultValue="none"
                />

                {canAssign && (
                  <div className="min-w-0 sm:col-span-2">
                    <SelectField
                      items={[
                        { label: "Assign to me", value: "self" },
                        ...(assignees.data?.map((assignee) => ({
                          label: `${assignee.name}${assignee.isOnLeave ? " (On Leave)" : ""}`,
                          value: assignee.id,
                        })) ?? []),
                      ]}
                      label="Assignee"
                      name="assigneeUserId"
                      placeholder="Assign to me"
                      defaultValue="self"
                    />
                  </div>
                )}
              </div>

              {bulkReminder.isError && (
                <ErrorMessage error={bulkReminder.error} />
              )}
            </div>

            <DialogFooter className="border-t bg-muted/20 px-6 py-3 shrink-0">
              <Button
                onClick={() => setBulkAction(undefined)}
                type="button"
                variant="outline"
                size="sm"
              >
                Cancel
              </Button>
              <Button disabled={bulkReminder.isPending} type="submit" size="sm">
                {bulkReminder.isPending && (
                  <Loader2 className="size-3.5 mr-1.5 animate-spin" />
                )}
                Schedule {selectedLeads.size}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <CrmImportDialog
        onCommitted={() =>
          queryClient.invalidateQueries({ queryKey: ["crm", "leads"] })
        }
        onOpenChange={setShowImport}
        open={showImport}
        type="open_leads"
      />

      <AuthorizeDesignDialog
        lead={selectedLead.data}
        onOpenChange={setShowAuthorizeDesign}
        open={showAuthorizeDesign}
      />

      {/* New Lead Modal (Pinned Header/Footer + Sectioned Form Layout) */}
      {modal === "create" && (
        <Modal
          description="Record inquiry details, service lines, market classification, and sales ownership."
          title="New Lead Entry"
          maxWidthClass="sm:max-w-2xl"
          onClose={() => setModal(undefined)}
        >
          <form
            className="flex flex-col min-h-0 flex-1"
            onSubmit={(event) => {
              event.preventDefault();
              creation.mutate(new FormData(event.currentTarget));
            }}
          >
            <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
              {/* Section 1: Inquiry & Contact */}
              <FormSection
                icon={<Building2 className="size-3.5" />}
                title="Inquiry & Contact Details"
              >
                <div className="grid gap-3.5 sm:grid-cols-2">
                  <Field
                    label="Inquiry / Lead Name"
                    name="inquiryName"
                    placeholder="e.g. Plant Fire Hydrant Expansion"
                    required
                  />
                  <Field
                    label="Company Name (optional)"
                    name="companyName"
                    placeholder="Organization or client name"
                  />
                  <Field
                    label="Contact Person"
                    name="contactName"
                    placeholder="Primary decision maker"
                    required
                  />
                  <Field
                    label="Lead Source"
                    name="source"
                    placeholder="Referral, website, walk-in…"
                    required
                  />
                  <Field
                    label="Phone"
                    name="phone"
                    placeholder="+91 98765 43210"
                  />
                  <Field
                    label="Email"
                    name="email"
                    type="email"
                    placeholder="contact@company.com"
                  />
                </div>
                <p className="text-[11px] text-muted-foreground">
                  Provide at least a phone number or an email address along with
                  the contact person.
                </p>
              </FormSection>

              <Separator />

              {/* Section 2: Service Scope & Classification */}
              <FormSection
                icon={<Layers className="size-3.5" />}
                title="Service Scope & Classification"
              >
                <div className="grid gap-3.5 sm:grid-cols-2">
                  <div className="min-w-0 sm:col-span-2">
                    <ServiceCategoryMultiSelect
                      id="create-lead-services"
                      options={mergeServiceOptions(categories.data, undefined)}
                      value={createServiceCategoryIds}
                      onChange={setCreateServiceCategoryIds}
                      required
                    />
                  </div>
                  <SelectField
                    items={
                      purposes.data?.map((item) => ({
                        label: item.name,
                        value: item.id,
                      })) ?? []
                    }
                    label="Lead Purpose"
                    name="purposeId"
                    placeholder="Choose purpose…"
                    required
                  />
                  <SelectField
                    items={
                      sectors.data?.map((item) => ({
                        label: item.name,
                        value: item.id,
                      })) ?? []
                    }
                    label="Market Sector"
                    name="sectorId"
                    placeholder="Choose sector…"
                    required
                  />
                  {canAssign && (
                    <div className="min-w-0 sm:col-span-2">
                      <SelectField
                        items={
                          assignees.data?.map((item) => ({
                            label: `${item.name}${item.isOnLeave ? " (On Leave)" : ""}`,
                            value: item.id,
                          })) ?? []
                        }
                        label="Assigned Owner"
                        name="ownerUserId"
                        placeholder="Assign to me (default)"
                      />
                    </div>
                  )}
                </div>
              </FormSection>

              <Separator />

              {/* Section 3: Site Address */}
              <FormSection
                icon={<MapPin className="size-3.5" />}
                title="Site / Customer Location"
              >
                <div className="space-y-1.5">
                  <Label
                    htmlFor="lead-address"
                    className="text-xs font-semibold"
                  >
                    Address (optional)
                  </Label>
                  <Textarea
                    id="lead-address"
                    name="address"
                    rows={2}
                    className="text-sm resize-none"
                    placeholder="Street, industrial estate, area, city, pincode…"
                  />
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="lead-est-towers" className="text-xs font-semibold">
                      Estimated Towers / Blocks (optional)
                    </Label>
                    <Input
                      id="lead-est-towers"
                      name="estimatedTowers"
                      type="text"
                      inputMode="numeric"
                      placeholder="e.g. 3"
                      className="h-9 font-mono text-sm tabular-nums"
                      onInput={(e) => {
                        e.currentTarget.value = e.currentTarget.value.replace(/[^0-9]/g, "");
                      }}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="lead-est-floors" className="text-xs font-semibold">
                      Estimated Floors (optional)
                    </Label>
                    <Input
                      id="lead-est-floors"
                      name="estimatedFloors"
                      type="text"
                      inputMode="numeric"
                      placeholder="e.g. 14"
                      className="h-9 font-mono text-sm tabular-nums"
                      onInput={(e) => {
                        e.currentTarget.value = e.currentTarget.value.replace(/[^0-9]/g, "");
                      }}
                    />
                  </div>
                </div>
              </FormSection>

              {duplicates.length > 0 && <DuplicateNotice items={duplicates} />}
              {creation.isError && <ErrorMessage error={creation.error} />}
            </div>

            <ModalActions
              pending={creation.isPending}
              disabled={createServiceCategoryIds.length === 0}
              helperText={
                createServiceCategoryIds.length === 0
                  ? "Select at least 1 service category"
                  : `${createServiceCategoryIds.length} service${createServiceCategoryIds.length === 1 ? "" : "s"} selected`
              }
              submit="Create Lead"
              onCancel={() => setModal(undefined)}
            />
          </form>
        </Modal>
      )}

      {/* Edit Lead Modal */}
      {editingLead && (
        <Modal
          description={`Update inquiry details, service lines, and ownership for ${editingLead.leadNumber}.`}
          title="Edit Lead"
          maxWidthClass="sm:max-w-2xl"
          onClose={() => setEditingLead(undefined)}
        >
          <form
            className="flex flex-col min-h-0 flex-1"
            onSubmit={(event) => {
              event.preventDefault();
              leadUpdate.mutate(new FormData(event.currentTarget));
            }}
          >
            <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
              <FormSection
                icon={<Building2 className="size-3.5" />}
                title="Inquiry & Contact Details"
              >
                <div className="grid gap-3.5 sm:grid-cols-2">
                  <Field
                    label="Inquiry / Lead Name"
                    name="inquiryName"
                    defaultValue={editingLead.inquiryName}
                    required
                  />
                  <Field
                    label="Company Name (optional)"
                    name="companyName"
                    defaultValue={editingLead.companyName ?? ""}
                  />
                  <Field
                    label="Contact Person"
                    name="contactName"
                    defaultValue={editingLead.contactName}
                    required
                  />
                  <Field
                    label="Lead Source"
                    name="source"
                    defaultValue={editingLead.source}
                    required
                  />
                  <Field
                    label="Phone"
                    name="phone"
                    defaultValue={editingLead.phone ?? ""}
                  />
                  <Field
                    label="Email"
                    name="email"
                    type="email"
                    defaultValue={editingLead.email ?? ""}
                  />
                </div>
              </FormSection>

              <Separator />

              <FormSection
                icon={<Layers className="size-3.5" />}
                title="Service Scope & Classification"
              >
                <div className="grid gap-3.5 sm:grid-cols-2">
                  <div className="min-w-0 sm:col-span-2">
                    <ServiceCategoryMultiSelect
                      id="edit-lead-services"
                      options={mergeServiceOptions(
                        categories.data,
                        editingLead.serviceCategories,
                      )}
                      value={editServiceCategoryIds}
                      onChange={setEditServiceCategoryIds}
                      required
                    />
                  </div>
                  <SelectField
                    items={
                      purposes.data?.map((item) => ({
                        label: item.name,
                        value: item.id,
                      })) ?? []
                    }
                    label="Lead Purpose"
                    name="purposeId"
                    placeholder="Choose purpose…"
                    defaultValue={editingLead.purposeId}
                    required
                  />
                  <SelectField
                    items={
                      sectors.data?.map((item) => ({
                        label: item.name,
                        value: item.id,
                      })) ?? []
                    }
                    label="Market Sector"
                    name="sectorId"
                    placeholder="Choose sector…"
                    defaultValue={editingLead.sectorId}
                    required
                  />
                  {canAssign && (
                    <div className="min-w-0 sm:col-span-2">
                      <SelectField
                        items={
                          assignees.data?.map((item) => ({
                            label: `${item.name}${item.isOnLeave ? " (On Leave)" : ""}`,
                            value: item.id,
                          })) ?? []
                        }
                        label="Assigned Owner"
                        name="ownerUserId"
                        placeholder="Keep current owner"
                        defaultValue={editingLead.ownerUserId}
                      />
                    </div>
                  )}
                </div>
              </FormSection>

              <Separator />

              <FormSection
                icon={<MapPin className="size-3.5" />}
                title="Site / Customer Location"
              >
                <div className="space-y-1.5">
                  <Label
                    htmlFor="edit-lead-address"
                    className="text-xs font-semibold"
                  >
                    Address (optional)
                  </Label>
                  <Textarea
                    id="edit-lead-address"
                    name="address"
                    rows={2}
                    className="text-sm resize-none"
                    defaultValue={editingLead.address ?? ""}
                    placeholder="Street, industrial estate, area, city, pincode…"
                  />
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="edit-lead-est-towers" className="text-xs font-semibold">
                      Estimated Towers / Blocks (optional)
                    </Label>
                    <Input
                      id="edit-lead-est-towers"
                      name="estimatedTowers"
                      type="text"
                      inputMode="numeric"
                      defaultValue={editingLead.estimatedTowers ? String(editingLead.estimatedTowers) : ""}
                      placeholder="e.g. 3"
                      className="h-9 font-mono text-sm tabular-nums"
                      onInput={(e) => {
                        e.currentTarget.value = e.currentTarget.value.replace(/[^0-9]/g, "");
                      }}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="edit-lead-est-floors" className="text-xs font-semibold">
                      Estimated Floors (optional)
                    </Label>
                    <Input
                      id="edit-lead-est-floors"
                      name="estimatedFloors"
                      type="text"
                      inputMode="numeric"
                      defaultValue={editingLead.estimatedFloors ? String(editingLead.estimatedFloors) : ""}
                      placeholder="e.g. 14"
                      className="h-9 font-mono text-sm tabular-nums"
                      onInput={(e) => {
                        e.currentTarget.value = e.currentTarget.value.replace(/[^0-9]/g, "");
                      }}
                    />
                  </div>
                </div>
              </FormSection>

              {leadUpdate.isError && <ErrorMessage error={leadUpdate.error} />}
            </div>

            <ModalActions
              pending={leadUpdate.isPending}
              disabled={editServiceCategoryIds.length === 0}
              helperText={
                editServiceCategoryIds.length === 0
                  ? "Select at least 1 service category"
                  : undefined
              }
              submit="Save Changes"
              onCancel={() => setEditingLead(undefined)}
            />
          </form>
        </Modal>
      )}

      {/* New Service Category Modal */}
      {modal === "category" && (
        <Modal
          description="Add an active service category for ERP quotation and lead capture."
          title="New Service Category"
          maxWidthClass="sm:max-w-md"
          onClose={() => setModal(undefined)}
        >
          <form
            className="flex flex-col min-h-0 flex-1"
            onSubmit={(event) => {
              event.preventDefault();
              categoryCreation.mutate(new FormData(event.currentTarget));
            }}
          >
            <div className="flex-1 overflow-y-auto px-6 py-5 space-y-3.5">
              <Field
                label="Code"
                name="code"
                placeholder="FIRE_ALARM"
                className="font-mono"
                required
              />
              <Field
                label="Display Name"
                name="name"
                placeholder="Fire Alarm Systems"
                required
              />
              {categoryCreation.isError && (
                <ErrorMessage error={categoryCreation.error} />
              )}
            </div>

            <ModalActions
              pending={categoryCreation.isPending}
              submit="Add Service"
              onCancel={() => setModal(undefined)}
            />
          </form>
        </Modal>
      )}

      {/* Purpose / Sector Modal */}
      {(modal === "purpose" || modal === "sector") && (
        <Modal
          description={
            modal === "purpose"
              ? "Add a selectable business reason for enquiries."
              : "Add a market sector linked to sector-based BOQ templates."
          }
          title={modal === "purpose" ? "New Lead Purpose" : "New Market Sector"}
          maxWidthClass="sm:max-w-md"
          onClose={() => setModal(undefined)}
        >
          <form
            className="flex flex-col min-h-0 flex-1"
            onSubmit={(event) => {
              event.preventDefault();
              classificationCreation.mutate(new FormData(event.currentTarget));
            }}
          >
            <div className="flex-1 overflow-y-auto px-6 py-5 space-y-3.5">
              <Field
                label="Classification Code"
                name="code"
                className="font-mono"
                placeholder={
                  modal === "purpose" ? "ANNUAL_RENEWAL" : "EDUCATION"
                }
                required
              />
              <Field
                label="Classification Name"
                name="name"
                placeholder={
                  modal === "purpose"
                    ? "Annual Maintenance Contract"
                    : "Educational Institutions"
                }
                required
              />
              {classificationCreation.isError && (
                <ErrorMessage error={classificationCreation.error} />
              )}
            </div>

            <ModalActions
              pending={classificationCreation.isPending}
              submit="Add Classification"
              onCancel={() => setModal(undefined)}
            />
          </form>
        </Modal>
      )}

      <ConvertLeadDialog
        lead={selectedLead.data}
        onOpenChange={setShowConvertDialog}
        open={showConvertDialog}
      />

      {/* Mark Lead Lost Modal */}
      <Dialog
        onOpenChange={(open) => {
          if (!open) setLostLead(undefined);
        }}
        open={Boolean(lostLead)}
      >
        <DialogContent className="sm:max-w-md p-0 overflow-hidden gap-0">
          {lostLead && (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                stageChange.mutate({
                  lead: lostLead,
                  stage: "lost",
                  reason: lostReason.trim(),
                });
              }}
            >
              <DialogHeader className="border-b bg-rose-500/5 px-6 py-4">
                <DialogTitle className="text-base">
                  Mark Lead as Lost
                </DialogTitle>
                <DialogDescription className="text-xs">
                  Record why{" "}
                  <span className="font-mono font-medium text-foreground">
                    {lostLead.leadNumber}
                  </span>{" "}
                  will not progress. The reason remains permanently audited.
                </DialogDescription>
              </DialogHeader>

              <div className="px-6 py-5 space-y-2">
                <div className="flex items-center justify-between">
                  <Label
                    htmlFor="lost-reason"
                    className="text-xs font-semibold"
                  >
                    Loss Reason <span className="text-destructive">*</span>
                  </Label>
                  <span
                    className={cn(
                      "text-[10px] font-mono",
                      lostReason.trim().length >= 3
                        ? "text-muted-foreground"
                        : "text-destructive font-medium",
                    )}
                  >
                    {lostReason.trim().length}/1000
                  </span>
                </div>
                <Textarea
                  id="lost-reason"
                  minLength={3}
                  maxLength={1000}
                  rows={3}
                  className="text-sm"
                  placeholder="Competitor price, project cancelled, non-responsive…"
                  onChange={(event) => setLostReason(event.target.value)}
                  value={lostReason}
                  required
                />

                {stageChange.isError && (
                  <ErrorMessage error={stageChange.error} />
                )}
              </div>

              <DialogFooter className="border-t bg-muted/20 px-6 py-3">
                <Button
                  onClick={() => setLostLead(undefined)}
                  type="button"
                  variant="outline"
                  size="sm"
                >
                  Cancel
                </Button>
                <Button
                  disabled={
                    stageChange.isPending || lostReason.trim().length < 3
                  }
                  type="submit"
                  variant="destructive"
                  size="sm"
                >
                  {stageChange.isPending ? (
                    <>
                      <Loader2 className="size-3.5 mr-1.5 animate-spin" />{" "}
                      Updating…
                    </>
                  ) : (
                    "Mark Lost"
                  )}
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </main>
  );
}

function FormSection({
  icon,
  title,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
        <span className="text-primary">{icon}</span>
        <span>{title}</span>
      </div>
      {children}
    </div>
  );
}

function EmptyLeads({
  hasFilters,
  canWrite,
  onClear,
  onCreate,
}: {
  hasFilters: boolean;
  canWrite: boolean;
  onClear: () => void;
  onCreate: () => void;
}) {
  return (
    <div className="grid min-h-56 place-items-center p-8 text-center">
      <div className="max-w-xs space-y-2.5">
        <div className="mx-auto flex size-10 items-center justify-center rounded-full bg-muted/60">
          <CircleDot className="size-5 text-muted-foreground/70" />
        </div>
        <div>
          <p className="text-sm font-semibold text-foreground">
            {hasFilters ? "No matching leads found" : "No leads registered yet"}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {hasFilters
              ? "Try relaxing your stage, owner, or date filters to broaden results."
              : "Create your first inquiry to start tracking pipeline progression."}
          </p>
        </div>
        <div className="flex items-center justify-center gap-2 pt-1">
          {hasFilters && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 text-xs"
              onClick={onClear}
            >
              Clear Filters
            </Button>
          )}
          {canWrite && (
            <Button
              type="button"
              size="sm"
              className="h-8 text-xs"
              onClick={onCreate}
            >
              <Plus className="size-3.5 mr-1.5" />
              Add Lead
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

function Field({
  label,
  name,
  className,
  required,
  ...input
}: { label: string; name: string } & React.ComponentProps<typeof Input>) {
  return (
    <div className="min-w-0 space-y-1.5">
      <Label htmlFor={`lead-${name}`} className="text-xs font-semibold">
        {label}
        {required && <span className="text-destructive ml-0.5">*</span>}
      </Label>
      <Input
        id={`lead-${name}`}
        name={name}
        required={required}
        className={cn("h-9 text-sm", className)}
        {...input}
      />
    </div>
  );
}

function SelectField({
  label,
  name,
  items,
  placeholder,
  required,
  defaultValue,
  value,
  onValueChange,
}: {
  label: string;
  name: string;
  items: Array<{ label: string; value: string }>;
  placeholder: string;
  required?: boolean;
  defaultValue?: string;
  value?: string;
  onValueChange?: (value: string) => void;
}) {
  const id = `lead-${name}`;
  const [internalValue, setInternalValue] = useState(defaultValue ?? "");
  const resolvedValue = value ?? internalValue;
  return (
    <div className="min-w-0 space-y-1.5">
      <Label htmlFor={id} className="text-xs font-semibold">
        {label}
        {required && <span className="text-destructive ml-0.5">*</span>}
      </Label>
      <SearchableSelect
        id={id}
        name={name}
        required={required}
        value={resolvedValue}
        onValueChange={(next) => {
          if (value === undefined) setInternalValue(next);
          onValueChange?.(next);
        }}
        options={items}
        placeholder={placeholder}
        searchPlaceholder={`Search ${label.toLowerCase()}…`}
        triggerClassName={SELECT_TRIGGER_CLASS}
      />
    </div>
  );
}

function Modal({
  title,
  description,
  maxWidthClass = "sm:max-w-xl",
  onClose,
  children,
}: {
  title: string;
  description: string;
  maxWidthClass?: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      open
    >
      <DialogContent
        className={cn(
          "max-h-[90vh] flex flex-col p-0 overflow-hidden gap-0",
          maxWidthClass,
        )}
      >
        <DialogHeader className="border-b bg-muted/20 px-6 py-4 shrink-0">
          <DialogTitle className="text-base">{title}</DialogTitle>
          <DialogDescription className="text-xs">
            {description}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col min-h-0 flex-1">{children}</div>
      </DialogContent>
    </Dialog>
  );
}

function ModalActions({
  pending,
  disabled,
  helperText,
  submit,
  onCancel,
}: {
  pending: boolean;
  disabled?: boolean;
  helperText?: string;
  submit: string;
  onCancel: () => void;
}) {
  return (
    <DialogFooter className="border-t bg-muted/20 px-6 py-3 shrink-0 flex-row items-center justify-between sm:justify-between gap-2">
      <span className="text-[11px] text-muted-foreground truncate">
        {helperText ?? ""}
      </span>
      <div className="flex items-center gap-2 shrink-0">
        <Button onClick={onCancel} type="button" variant="outline" size="sm">
          Cancel
        </Button>
        <Button disabled={pending || disabled} type="submit" size="sm">
          {pending ? (
            <>
              <Loader2 className="size-3.5 mr-1.5 animate-spin" /> Saving…
            </>
          ) : (
            submit
          )}
        </Button>
      </div>
    </DialogFooter>
  );
}

function ErrorMessage({ error }: { error: unknown }) {
  return (
    <Alert className="mt-4" variant="destructive">
      <AlertDescription className="text-xs">
        {getApiErrorMessage(error)}
      </AlertDescription>
    </Alert>
  );
}

function DuplicateNotice({ items }: { items: DuplicateHint[] }) {
  return (
    <Alert className="mt-4 bg-amber-500/10 border-amber-500/25">
      <AlertTitle className="text-xs font-semibold text-amber-700 dark:text-amber-400">
        Possible duplicates detected (records were not merged)
      </AlertTitle>
      <AlertDescription className="mt-1 text-xs text-muted-foreground">
        <ul className="list-disc pl-4 space-y-0.5">
          {items.map((item) => (
            <li key={`${item.type}-${item.id}`}>
              {item.label} — {item.reason}
            </li>
          ))}
        </ul>
      </AlertDescription>
    </Alert>
  );
}
