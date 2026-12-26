import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowLeft,
  Ban,
  CheckCircle2,
  FileText,
  Image as ImageIcon,
  Loader2,
  Lock,
  MoreHorizontal,
  PackageMinus,
  PauseCircle,
  PlayCircle,
  RotateCcw,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { currentUserQuery } from "@/api/auth";
import { getApiErrorMessage, isStaleVersionError } from "@/api/client";
import { projectTasksQuery } from "@/api/execution";
import { projectDocumentsTreeQuery } from "@/api/platform";
import { ConnectedDocumentFolderBrowser } from "@/components/DocumentFolderBrowser";
import { ConcurrencyConflictDialog } from "@/components/feedback/ConcurrencyConflictDialog";
import {
  acceptSiteReturn,
  createSiteReturn,
  deliveryChallanPdfUrl,
  deliveryChallanPodPhotoUrl,
  deliveryChallansQuery,
  inventoryDiscrepanciesQuery,
  mirQuery,
  projectSiteBalancesQuery,
  rejectSiteReturn,
  siteReturnsQuery,
  verifyPod,
  warehousesQuery,
  type DeliveryChallan,
  type SiteReturn,
} from "@/api/inventory";
import {
  addProjectMember,
  closeProjectDlp,
  createProjectReviewDelegate,
  eligibleProjectMembersQuery,
  projectLocationsQuery,
  projectQuery,
  projectReviewDelegatesQuery,
  projectWorkspaceSummaryQuery,
  releaseProjectReservedStock,
  removeProjectMember,
  reopenProjectDlp,
  revokeProjectReviewDelegate,
  transferProjectPm,
  updateProjectCommercialTerms,
  updateProjectStatus,
} from "@/api/projects";
import { StatusBadge } from "@/components/data-table/StatusBadge";
import { MutationRetryAlert } from "@/components/feedback/MutationRetryAlert";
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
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
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { BuildingProgressMatrixTab } from "./components/BuildingProgressMatrixTab";
import { DailyProgressReportsTab } from "./execution/DailyProgressReportsTab";
import { DelaysTab } from "./execution/DelaysTab";
import { ExpensesTab } from "./execution/ExpensesTab";
import { MilestonesTasksTab } from "./execution/MilestonesTasksTab";
import { VariationsTab } from "./execution/VariationsTab";
import { ProjectFinanceTab } from "@/features/finance/ProjectFinanceTab";
import { HandoverTab } from "./quality/HandoverTab";
import { InspectionsTab } from "./quality/InspectionsTab";
import { PunchItemsTab } from "./quality/PunchItemsTab";
import { TestReportsTab } from "./quality/TestReportsTab";
import { CancellationSettlementSheet } from "./components/CancellationSettlementSheet";
import {
  ResolveDiscrepancyDialog,
  type ResolveDiscrepancyTarget,
} from "@/features/inventory/components/ResolveDiscrepancyDialog";
import { ProjectBoqStatusSection } from "./components/ProjectBoqStatusSection";
import { ProjectConsumablesTab } from "./components/ProjectConsumablesTab";
import { SEMANTIC_BADGE_CLASSES } from "./projectBadgeStyles";
import {
  PROJECT_NAV_GROUPS,
  getAllowedProjectNavItems,
  getAvailableLifecycleActions,
  resolveActiveProjectTab,
  resolveDefaultProjectTab,
  type ProjectLifecycleActionId,
  type ProjectTabValue,
} from "./projectNavigation";

const dcToneClasses: Record<string, string> = {
  verified: SEMANTIC_BADGE_CLASSES.success,
  dispatched: SEMANTIC_BADGE_CLASSES.progress,
  discrepancy_pending: SEMANTIC_BADGE_CLASSES.danger,
};

const returnToneClasses: Record<string, string> = {
  accepted: SEMANTIC_BADGE_CLASSES.success,
  pending: SEMANTIC_BADGE_CLASSES.attention,
  submitted: SEMANTIC_BADGE_CLASSES.progress,
  rejected: SEMANTIC_BADGE_CLASSES.danger,
};

export function ProjectPage() {
  const { projectId } = useParams();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();

  const { data: currentUser } = useQuery(currentUserQuery);
  const perms = currentUser?.permissions ?? [];
  const isAdmin = perms.includes("system.access.all");
  const canViewFinance =
    isAdmin || perms.some((p) => p.startsWith("finance."));
  const canRequestMaterials =
    isAdmin || perms.includes("inventory.request.create");
  const canApproveMir =
    isAdmin ||
    perms.includes("inventory.reservation.manage") ||
    perms.includes("inventory.discrepancy.resolve") ||
    perms.includes("project.variation.approve") ||
    perms.includes("project.expense.review");
  const canResolveDiscrepancy =
    isAdmin || perms.includes("inventory.discrepancy.resolve");

  const rawTab = searchParams.get("tab");
  const rawMaterialsView = searchParams.get("materialsView");
  const materialsView: "boq" | "consumables" | "deliveries" =
    rawMaterialsView === "consumables" || rawMaterialsView === "deliveries"
      ? rawMaterialsView
      : "boq";
  const setMaterialsView = (view: "boq" | "consumables" | "deliveries") => {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (view === "boq") next.delete("materialsView");
        else next.set("materialsView", view);
        return next;
      },
      { replace: true },
    );
  };
  const navRef = useRef<HTMLElement>(null);
  const [docFolder, setDocFolder] = useState<string>("all");
  const [docPage, setDocPage] = useState<number>(1);
  const [hasUnsavedTabChanges, setHasUnsavedTabChanges] = useState(false);
  const [pendingTabSwitch, setPendingTabSwitch] = useState<ProjectTabValue | null>(null);
  const [conflictOpen, setConflictOpen] = useState(false);

  // Team member dialog states
  const [addMemberOpen, setAddMemberOpen] = useState(false);
  const [selectedUserId, setSelectedUserId] = useState("");
  const [selectedRole, setSelectedRole] = useState("member");
  const [memberToRemove, setMemberToRemove] = useState<{
    userId: string;
    name: string;
  } | null>(null);
  const [reassignToUserId, setReassignToUserId] = useState("");
  const [transferPmOpen, setTransferPmOpen] = useState(false);
  const [newPmUserId, setNewPmUserId] = useState("");
  const [transferPmReason, setTransferPmReason] = useState("");
  const [delegatesOpen, setDelegatesOpen] = useState(false);
  const [delegateDelegatorId, setDelegateDelegatorId] = useState("");
  const [delegateUserId, setDelegateUserId] = useState("");
  const [delegatePermission, setDelegatePermission] = useState("project.delay.review");
  const [delegateFrom, setDelegateFrom] = useState(() => new Date().toISOString().slice(0, 10));
  const [delegateTo, setDelegateTo] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 14);
    return d.toISOString().slice(0, 10);
  });
  const [delegateReason, setDelegateReason] = useState("");
  const mobileSubTabRef = useRef<HTMLDivElement>(null);

  // Materials / POD states
  const [podSheetOpen, setPodSheetOpen] = useState(false);
  const [selectedDc, setSelectedDc] = useState<DeliveryChallan | null>(null);
  const [podPhotoFile, setPodPhotoFile] = useState<File | null>(null);
  const [podNotes, setPodNotes] = useState("");
  const [podLines, setPodLines] = useState<
    Array<{
      dcLineId: string;
      verifiedReceivedQty: string;
      damagedOrShortQty: string;
      lineRemarks: string;
    }>
  >([]);

  // Site Return states
  const [returnSheetOpen, setReturnSheetOpen] = useState(false);
  const [returnWarehouseId, setReturnWarehouseId] = useState("");
  const [returnReason, setReturnReason] = useState("");
  const [returnQtyByKey, setReturnQtyByKey] = useState<Record<string, string>>(
    {},
  );
  const [returnConditionByKey, setReturnConditionByKey] = useState<
    Record<string, "usable" | "damaged">
  >({});
  const [damageNotesByKey, setDamageNotesByKey] = useState<
    Record<string, string>
  >({});
  const [returnAttemptKey, setReturnAttemptKey] = useState(() =>
    crypto.randomUUID(),
  );
  const [rejectReturnTarget, setRejectReturnTarget] =
    useState<SiteReturn | null>(null);
  const [rejectReturnReason, setRejectReturnReason] = useState("");

  // Project lifecycle / DLP dialogs
  const [statusDialogOpen, setStatusDialogOpen] = useState(false);
  const [targetProjectStatus, setTargetProjectStatus] = useState<
    "on_hold" | "started" | "cancelled"
  >("on_hold");
  const [statusReason, setStatusReason] = useState("");
  const [dlpDialogOpen, setDlpDialogOpen] = useState(false);
  const [dlpAction, setDlpAction] = useState<"reopen" | "close">("reopen");
  const [dlpNotes, setDlpNotes] = useState("");
  const [releaseStockOpen, setReleaseStockOpen] = useState(false);
  const [releaseStockReason, setReleaseStockReason] = useState("");
  const [settlementSheetOpen, setSettlementSheetOpen] = useState(false);
  const [termsOpen, setTermsOpen] = useState(false);
  const [termContractDate, setTermContractDate] = useState("");
  const [termLdEnabled, setTermLdEnabled] = useState(false);
  const [termLdRate, setTermLdRate] = useState("0.50");
  const [termLdCap, setTermLdCap] = useState("5.00");
  const [termRetention, setTermRetention] = useState("0.00");
  const [resolveDiscrepancyTarget, setResolveDiscrepancyTarget] =
    useState<ResolveDiscrepancyTarget | null>(null);

  const query = useQuery(projectQuery(projectId));
  const summaryQuery = useQuery(projectWorkspaceSummaryQuery(projectId, Boolean(projectId)));
  const locationsQuery = useQuery(projectLocationsQuery(projectId));
  const allowedTabs = getAllowedProjectNavItems({
    visibleTabs: query.data?.accessScope?.visibleTabs,
    permissions: perms,
  });
  const defaultTab = resolveDefaultProjectTab({
    permissions: perms,
    allowedTabs,
    accessScope: query.data?.accessScope,
  });
  const currentTab = resolveActiveProjectTab({
    rawTab,
    allowedTabs,
    defaultTab,
  });

  const isFullMember =
    Boolean(query.data?.accessScope?.isMember) ||
    Boolean(query.data?.accessScope?.isAdmin);
  const canManageDelegates =
    perms.includes("system.access.all") ||
    perms.includes("project.status.manage") ||
    perms.includes("project.closure.exception");

  const eligibleQuery = useQuery(
    eligibleProjectMembersQuery(projectId, addMemberOpen || transferPmOpen || delegatesOpen),
  );
  const delegatesQuery = useQuery(
    projectReviewDelegatesQuery(projectId, Boolean(projectId) && (isFullMember || delegatesOpen)),
  );
  const removeMemberTasksQuery = useQuery({
    ...projectTasksQuery(projectId),
    enabled: Boolean(projectId) && Boolean(memberToRemove) && perms.includes("project.execution.read"),
  });
  const challansQuery = useQuery({
    ...deliveryChallansQuery({ projectId }),
    enabled: Boolean(projectId) && currentTab === "materials",
  });
  const discrepanciesQuery = useQuery({
    ...inventoryDiscrepanciesQuery({ projectId }),
    enabled: Boolean(projectId) && currentTab === "materials",
  });
  const returnsQuery = useQuery({
    ...siteReturnsQuery({ projectId }),
    enabled: Boolean(projectId) && currentTab === "materials",
  });
  const projectMirsQuery = useQuery({
    ...mirQuery({ projectId }),
    enabled: Boolean(projectId) && currentTab === "materials",
  });
  const warehouses = useQuery({
    ...warehousesQuery(false),
    enabled: returnSheetOpen,
  });
  const siteBalancesQuery = useQuery({
    ...projectSiteBalancesQuery(projectId),
    enabled: Boolean(projectId) && (returnSheetOpen || currentTab === "materials"),
  });

  useEffect(() => {
    if (returnSheetOpen && !returnWarehouseId && warehouses.data?.length) {
      const defaultWh =
        warehouses.data.find((w) => w.warehouseType === "central_warehouse")
          ?.id ?? warehouses.data[0]?.id;
      if (defaultWh) {
        setReturnWarehouseId(defaultWh);
      }
    }
  }, [returnSheetOpen, returnWarehouseId, warehouses.data]);

  const verifyPodMutation = useMutation({
    mutationFn: ({ dcId, formData }: { dcId: string; formData: FormData }) =>
      verifyPod(dcId, formData),
    onSuccess: (updatedDc) => {
      toast.success(
        `POD recorded for ${updatedDc.dcNumber} (${updatedDc.status.replace(/_/g, " ")})`,
      );
      setPodSheetOpen(false);
      setPodPhotoFile(null);
      setPodNotes("");
      queryClient.invalidateQueries({
        queryKey: ["inventory", "delivery-challans"],
      });
      queryClient.invalidateQueries({
        queryKey: ["projects", "boq-status", projectId],
      });
      queryClient.invalidateQueries({
        queryKey: ["projects", "boq-status-history", projectId],
      });
      queryClient.invalidateQueries({ queryKey: ["inventory", "balances"] });
      queryClient.invalidateQueries({
        queryKey: ["inventory", "material-issue-requests"],
      });
      queryClient.invalidateQueries({
        queryKey: ["projects", "boq-status", projectId],
      });
      queryClient.invalidateQueries({
        queryKey: ["projects", "boq-status-history", projectId],
      });
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, "POD verification failed"));
    },
  });

  const siteReturnMutation = useMutation({
    mutationFn: createSiteReturn,
    onSuccess: (ret) => {
      toast.success(
        `Site return ${ret.returnNumber} submitted (stock moved to IN_TRANSIT_RETURN for Store receipt)`,
      );
      setReturnSheetOpen(false);
      setReturnReason("");
      setReturnQtyByKey({});
      setReturnConditionByKey({});
      setDamageNotesByKey({});
      setReturnAttemptKey(crypto.randomUUID());
      queryClient.invalidateQueries({
        queryKey: ["inventory", "site-returns"],
      });
      queryClient.invalidateQueries({
        queryKey: ["inventory", "projects", projectId],
      });
      queryClient.invalidateQueries({
        queryKey: ["projects", "boq-status", projectId],
      });
      queryClient.invalidateQueries({
        queryKey: ["projects", "boq-status-history", projectId],
      });
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, "Failed to submit site return"));
    },
  });

  const acceptReturnMutation = useMutation({
    mutationFn: (returnId: string) => acceptSiteReturn(returnId),
    onSuccess: (ret) => {
      toast.success(`Site return ${ret.returnNumber} received into Store`);
      queryClient.invalidateQueries({ queryKey: ["inventory", "site-returns"] });
      queryClient.invalidateQueries({ queryKey: ["inventory", "balances"] });
      queryClient.invalidateQueries({ queryKey: ["inventory", "projects", projectId] });
      queryClient.invalidateQueries({ queryKey: ["projects", "boq-status", projectId] });
      queryClient.invalidateQueries({ queryKey: ["projects", "boq-status-history", projectId] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err, "Failed to accept site return")),
  });

  const rejectReturnMutation = useMutation({
    mutationFn: ({ returnId, reason }: { returnId: string; reason: string }) =>
      rejectSiteReturn(returnId, reason),
    onSuccess: (ret) => {
      toast.success(`Site return ${ret.returnNumber} rejected back to Site stock`);
      setRejectReturnTarget(null);
      setRejectReturnReason("");
      queryClient.invalidateQueries({ queryKey: ["inventory", "site-returns"] });
      queryClient.invalidateQueries({ queryKey: ["inventory", "projects", projectId] });
      queryClient.invalidateQueries({ queryKey: ["projects", "boq-status", projectId] });
      queryClient.invalidateQueries({ queryKey: ["projects", "boq-status-history", projectId] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err, "Failed to reject site return")),
  });

  const statusMutation = useMutation({
    mutationFn: () =>
      updateProjectStatus(projectId!, {
        status: targetProjectStatus,
        reason: statusReason.trim(),
        expectedVersion: query.data!.project.rowVersion,
      }),
    onSuccess: () => {
      toast.success(`Project status updated to ${targetProjectStatus.replace(/_/g, " ")}`);
      setStatusDialogOpen(false);
      setStatusReason("");
      queryClient.invalidateQueries({ queryKey: projectQuery(projectId).queryKey });
    },
    onError: (err) => {
      if (isStaleVersionError(err)) {
        setStatusDialogOpen(false);
        setConflictOpen(true);
        return;
      }
      toast.error(getApiErrorMessage(err, "Failed to update project status"));
    },
  });

  const dlpMutation = useMutation({
    mutationFn: () =>
      dlpAction === "reopen"
        ? reopenProjectDlp(projectId!, {
            reason: dlpNotes.trim(),
            expectedVersion: query.data!.project.rowVersion,
          })
        : closeProjectDlp(projectId!, {
            notes: dlpNotes.trim() || undefined,
            expectedVersion: query.data!.project.rowVersion,
          }),
    onSuccess: () => {
      toast.success(
        dlpAction === "reopen"
          ? "Project reopened for DLP warranty remediation"
          : "DLP warranty window closed cleanly",
      );
      setDlpDialogOpen(false);
      setDlpNotes("");
      queryClient.invalidateQueries({ queryKey: projectQuery(projectId).queryKey });
    },
    onError: (err) => {
      if (isStaleVersionError(err)) {
        setDlpDialogOpen(false);
        setConflictOpen(true);
        return;
      }
      toast.error(getApiErrorMessage(err, "DLP transition blocked"));
    },
  });

  const addMemberMutation = useMutation({
    mutationFn: (input: { userId: string; role?: string }) =>
      addProjectMember(projectId!, input),
    onSuccess: () => {
      toast.success("Team member added successfully");
      setAddMemberOpen(false);
      setSelectedUserId("");
      setSelectedRole("member");
      queryClient.invalidateQueries({
        queryKey: projectQuery(projectId).queryKey,
      });
      queryClient.invalidateQueries({
        queryKey: eligibleProjectMembersQuery(projectId).queryKey,
      });
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, "Failed to add team member"));
    },
  });

  const removeMemberMutation = useMutation({
    mutationFn: ({
      userId,
      reassignTo,
    }: {
      userId: string;
      reassignTo?: string;
    }) => removeProjectMember(projectId!, userId, reassignTo),
    onSuccess: () => {
      toast.success("Team member removed");
      setMemberToRemove(null);
      setReassignToUserId("");
      queryClient.invalidateQueries({
        queryKey: projectQuery(projectId).queryKey,
      });
      queryClient.invalidateQueries({
        queryKey: eligibleProjectMembersQuery(projectId).queryKey,
      });
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, "Failed to remove team member"));
    },
  });

  const transferPmMutation = useMutation({
    mutationFn: () =>
      transferProjectPm(projectId!, {
        newPmUserId,
        reason: transferPmReason.trim(),
      }),
    onSuccess: () => {
      toast.success("Project Manager transferred");
      setTransferPmOpen(false);
      setNewPmUserId("");
      setTransferPmReason("");
      queryClient.invalidateQueries({
        queryKey: projectQuery(projectId).queryKey,
      });
    },
    onError: (err) =>
      toast.error(getApiErrorMessage(err, "Failed to transfer PM")),
  });

  const createDelegateMutation = useMutation({
    mutationFn: () =>
      createProjectReviewDelegate({
        projectId: projectId!,
        delegatorUserId: delegateDelegatorId || currentUser!.id,
        delegateUserId,
        permissionCode: delegatePermission,
        validFrom: delegateFrom,
        validTo: delegateTo,
        reason: delegateReason.trim() || undefined,
      }),
    onSuccess: () => {
      toast.success("Review delegate assigned");
      setDelegatesOpen(false);
      setDelegateUserId("");
      setDelegateReason("");
      queryClient.invalidateQueries({
        queryKey: projectReviewDelegatesQuery(projectId).queryKey,
      });
    },
    onError: (err) =>
      toast.error(getApiErrorMessage(err, "Failed to create review delegate")),
  });

  const revokeDelegateMutation = useMutation({
    mutationFn: (delegationId: string) =>
      revokeProjectReviewDelegate(delegationId),
    onSuccess: () => {
      toast.success("Review delegation revoked");
      queryClient.invalidateQueries({
        queryKey: projectReviewDelegatesQuery(projectId).queryKey,
      });
    },
    onError: (err) =>
      toast.error(getApiErrorMessage(err, "Failed to revoke delegation")),
  });

  const releaseStockMutation = useMutation({
    mutationFn: () =>
      releaseProjectReservedStock(projectId!, {
        expectedVersion: query.data!.project.rowVersion,
        reason: releaseStockReason.trim(),
      }),
    onSuccess: (res) => {
      toast.success(`Released ${res.releasedCount} reserved stock allocation(s)`);
      setReleaseStockOpen(false);
      setReleaseStockReason("");
      queryClient.invalidateQueries({ queryKey: ["inventory", "balances"] });
      queryClient.invalidateQueries({
        queryKey: ["inventory", "material-issue-requests"],
      });
      queryClient.invalidateQueries({
        queryKey: ["projects", "boq-status", projectId],
      });
      queryClient.invalidateQueries({
        queryKey: ["projects", "boq-status-history", projectId],
      });
    },
    onError: (err) =>
      toast.error(getApiErrorMessage(err, "Failed to release reserved stock")),
  });

  const updateTermsMutation = useMutation({
    mutationFn: () =>
      updateProjectCommercialTerms(projectId!, {
        contractualCompletionDate: termContractDate || undefined,
        ldEnabled: termLdEnabled,
        ldRatePercentPerWeek: termLdRate,
        ldCapPercent: termLdCap,
        retentionPercent: termRetention,
      }),
    onSuccess: () => {
      toast.success("Commercial terms updated");
      setTermsOpen(false);
      queryClient.invalidateQueries({
        queryKey: projectQuery(projectId).queryKey,
      });
    },
    onError: (err) =>
      toast.error(getApiErrorMessage(err, "Failed to update commercial terms")),
  });

  if (query.isPending) {
    return (
      <main className="mx-auto w-full max-w-[1800px] space-y-5 p-4 sm:p-6 lg:p-8">
        <Skeleton className="h-9 w-60" />
        <Skeleton className="h-40" />
        <Skeleton className="h-72" />
      </main>
    );
  }

  if (query.isError) {
    return (
      <main className="mx-auto max-w-4xl p-6">
        <Button asChild variant="ghost" size="sm">
          <Link to="/projects">
            <ArrowLeft className="mr-2 size-4" />
            Projects
          </Link>
        </Button>
        <Alert className="mt-6" variant="destructive">
          <AlertTitle>Project unavailable</AlertTitle>
          <AlertDescription>
            {getApiErrorMessage(
              query.error,
              "This project is outside your assignment.",
            )}
          </AlertDescription>
        </Alert>
      </main>
    );
  }

  const { project, members, designBaseline, commercialBaseline } = query.data;
  const summary = summaryQuery.data;

  const navBadgeFor = (tab: ProjectTabValue): { text: string; tone: "attention" | "danger" | "info" } | null => {
    if (!summary) return null;
    if (tab === "dpr" && summary.pendingReviewsBreakdown?.dpr) {
      return { text: String(summary.pendingReviewsBreakdown.dpr), tone: "attention" };
    }
    if (tab === "delays" && summary.pendingReviewsBreakdown?.delays) {
      return { text: String(summary.pendingReviewsBreakdown.delays), tone: "attention" };
    }
    if (tab === "variations" && summary.pendingReviewsBreakdown?.variations) {
      return { text: String(summary.pendingReviewsBreakdown.variations), tone: "attention" };
    }
    if (tab === "expenses" && summary.pendingReviewsBreakdown?.expenses) {
      return { text: String(summary.pendingReviewsBreakdown.expenses), tone: "attention" };
    }
    if (tab === "inspections" && summary.pendingReviewsBreakdown?.quality) {
      return { text: String(summary.pendingReviewsBreakdown.quality), tone: "attention" };
    }
    if (tab === "tasks" && summary.overdueMilestonesCount && summary.overdueMilestonesCount > 0) {
      return { text: `${summary.overdueMilestonesCount} due`, tone: "danger" };
    }
    if (tab === "snags" && summary.openCriticalMajorSnagsCount && summary.openCriticalMajorSnagsCount > 0) {
      return { text: String(summary.openCriticalMajorSnagsCount), tone: "danger" };
    }
    if (tab === "finance" && summary.readyToInvoiceMilestonesCount && summary.readyToInvoiceMilestonesCount > 0) {
      return { text: String(summary.readyToInvoiceMilestonesCount), tone: "info" };
    }
    if (tab === "handover" && summary.handoverReadiness) {
      return {
        text: `${summary.handoverReadiness.acceptedDocsCount}/${summary.handoverReadiness.totalRequiredDocs}`,
        tone: summary.handoverReadiness.isReadyForOperationalCompletion ? "info" : "attention",
      };
    }
    return null;
  };

  const applyTabChange = (value: ProjectTabValue) => {
    setHasUnsavedTabChanges(false);
    setPendingTabSwitch(null);
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set("tab", value);
        return next;
      },
      { replace: true },
    );
  };

  const handleTabChange = (value: string) => {
    const nextTab = value as ProjectTabValue;
    if (nextTab === currentTab) return;
    if (hasUnsavedTabChanges) {
      setPendingTabSwitch(nextTab);
      return;
    }
    applyTabChange(nextTab);
  };

  const handleNavKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const buttons = Array.from(
      navRef.current?.querySelectorAll<HTMLButtonElement>("button[data-nav-tab]") ?? [],
    );
    if (buttons.length === 0) return;
    const idx = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (idx === -1) return;
    event.preventDefault();
    const nextIdx =
      event.key === "ArrowDown"
        ? (idx + 1) % buttons.length
        : (idx - 1 + buttons.length) % buttons.length;
    buttons[nextIdx]?.focus();
  };

  const visibleGroups = PROJECT_NAV_GROUPS.map((group) => ({
    ...group,
    items: allowedTabs.filter((tab) => tab.group === group.id),
  })).filter((group) => group.items.length > 0);
  const activeGroup =
    visibleGroups.find((g) => g.items.some((i) => i.value === currentTab)) ?? visibleGroups[0];

  const firstPendingReviewTab: ProjectTabValue = summary?.pendingReviewsBreakdown?.dpr
    ? "dpr"
    : summary?.pendingReviewsBreakdown?.delays
      ? "delays"
      : summary?.pendingReviewsBreakdown?.variations
        ? "variations"
        : summary?.pendingReviewsBreakdown?.expenses
          ? "expenses"
          : summary?.pendingReviewsBreakdown?.quality
            ? "inspections"
            : "overview";

  return (
    <TooltipProvider delayDuration={150}>
      <main className="mx-auto w-full max-w-[1800px] space-y-6 p-4 sm:p-6 lg:p-8">
        {/* Back button and Header */}
        <div>
          <Button
            asChild
            className="-ml-2 h-8 text-xs"
            variant="ghost"
            size="sm"
          >
            <Link to="/projects">
              <ArrowLeft className="mr-1.5 size-3.5" />
              Projects
            </Link>
          </Button>
          <div className="mt-2 flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="font-mono text-xs font-semibold text-primary tabular-nums">
                {project.projectNumber}
              </p>
              <h1 className="mt-1 text-2xl font-semibold tracking-tight sm:text-3xl">
                {project.title}
              </h1>
              <p className="mt-1 text-xs text-muted-foreground sm:text-sm">
                {project.customerName} · {project.siteName}
              </p>
              {locationsQuery.data && locationsQuery.data.summary.inScopeStructures > 0 && (
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  <Badge variant="secondary" className="text-[11px] font-normal">
                    {locationsQuery.data.summary.inScopeTowers > 0
                      ? `${locationsQuery.data.summary.inScopeTowers} Tower${locationsQuery.data.summary.inScopeTowers === 1 ? "" : "s"}`
                      : `${locationsQuery.data.summary.inScopeStructures} Structure${locationsQuery.data.summary.inScopeStructures === 1 ? "" : "s"}`}{" "}
                    · {locationsQuery.data.summary.inScopeFloors} Floor{locationsQuery.data.summary.inScopeFloors === 1 ? "" : "s"}
                    {locationsQuery.data.summary.siteStructuresCount > locationsQuery.data.summary.inScopeStructures
                      ? ` (of ${locationsQuery.data.summary.siteStructuresCount} on Site)`
                      : ""}
                  </Badge>
                </div>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge status={project.status} />
              <StatusBadge status={project.commercialState} />
              {(() => {
                const lifecycleActions = getAvailableLifecycleActions({
                  status: project.status,
                  canManageStatus:
                    perms.includes("system.access.all") ||
                    perms.includes("project.status.manage"),
                  canReopenDlp:
                    perms.includes("system.access.all") ||
                    perms.includes("project.reopen"),
                });
                if (lifecycleActions.length === 0) return null;

                const triggerLifecycleAction = (actionId: ProjectLifecycleActionId) => {
                  switch (actionId) {
                    case "put_on_hold":
                      setTargetProjectStatus("on_hold");
                      setStatusReason("");
                      setStatusDialogOpen(true);
                      break;
                    case "resume":
                      setTargetProjectStatus("started");
                      setStatusReason("");
                      setStatusDialogOpen(true);
                      break;
                    case "release_stock":
                      setReleaseStockReason("");
                      setReleaseStockOpen(true);
                      break;
                    case "cancel_and_settle":
                      setSettlementSheetOpen(true);
                      break;
                    case "cancel":
                      setTargetProjectStatus("cancelled");
                      setStatusReason("");
                      setStatusDialogOpen(true);
                      break;
                    case "reopen_dlp":
                      setDlpAction("reopen");
                      setDlpNotes("");
                      setDlpDialogOpen(true);
                      break;
                    case "close_dlp":
                      setDlpAction("close");
                      setDlpNotes("");
                      setDlpDialogOpen(true);
                      break;
                  }
                };

                const iconForAction = (id: ProjectLifecycleActionId) => {
                  switch (id) {
                    case "put_on_hold":
                      return <PauseCircle className="mr-2 size-3.5" />;
                    case "resume":
                      return <PlayCircle className="mr-2 size-3.5" />;
                    case "release_stock":
                      return <PackageMinus className="mr-2 size-3.5" />;
                    case "reopen_dlp":
                      return <ShieldAlert className="mr-2 size-3.5" />;
                    case "close_dlp":
                      return <Lock className="mr-2 size-3.5" />;
                    case "cancel_and_settle":
                    case "cancel":
                      return <Ban className="mr-2 size-3.5" />;
                  }
                };

                return (
                  <DropdownMenu>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <DropdownMenuTrigger asChild>
                          <Button
                            type="button"
                            size="icon"
                            variant="outline"
                            className="size-8"
                            aria-label="Project lifecycle actions"
                          >
                            <MoreHorizontal className="size-4" />
                          </Button>
                        </DropdownMenuTrigger>
                      </TooltipTrigger>
                      <TooltipContent>Project lifecycle actions</TooltipContent>
                    </Tooltip>
                    <DropdownMenuContent align="end" className="w-48">
                      {lifecycleActions.map((act) => (
                        <div key={act.id}>
                          {act.separatorBefore && <DropdownMenuSeparator />}
                          <DropdownMenuItem
                            className={cn(
                              "text-xs",
                              act.destructive &&
                                "text-destructive focus:text-destructive",
                            )}
                            onClick={() => triggerLifecycleAction(act.id)}
                          >
                            {iconForAction(act.id)}
                            <span>{act.label}</span>
                          </DropdownMenuItem>
                        </div>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                );
              })()}
            </div>
          </div>
        </div>

        {/* Commercial State Notice */}
        {project.commercialState !== "awarded" && (
          <Alert>
            <AlertTitle className="text-xs font-semibold">
              Project started before commercial award
            </AlertTitle>
            <AlertDescription className="text-xs">
              Quotation acceptance or customer PO is not a project-start
              requirement. The commercial state remains{" "}
              {project.commercialState}; procurement and execution proceed
              independently.
            </AlertDescription>
          </Alert>
        )}

        {/* Execution Workspace: Responsive Mobile Group Switcher + Sticky Desktop Left Rail */}
        <Tabs
          value={currentTab}
          onValueChange={handleTabChange}
          className="space-y-4 lg:space-y-0"
        >
          {/* Mobile / Tablet < lg Group Selector & Sub-Tab Strip */}
          <div className="space-y-2 border-b border-border pb-3 lg:hidden">
            <div className="flex items-center gap-2">
              <Select
                value={activeGroup?.id ?? ""}
                onValueChange={(nextGroupId) => {
                  const grp = visibleGroups.find((g) => g.id === nextGroupId);
                  const firstTab = grp?.items[0]?.value;
                  if (firstTab) handleTabChange(firstTab);
                }}
              >
                <SelectTrigger aria-label="Workspace section group" className="h-9 w-full max-w-xs rounded-md text-xs font-medium">
                  <SelectValue placeholder="Select section" />
                </SelectTrigger>
                <SelectContent>
                  {visibleGroups.map((group) => (
                    <SelectItem key={group.id} value={group.id} className="text-xs">
                      {group.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {activeGroup && (
              <div ref={mobileSubTabRef} className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                {activeGroup.items.map((tab) => {
                  const Icon = tab.icon;
                  const isActive = currentTab === tab.value;
                  const badge = navBadgeFor(tab.value);
                  return (
                    <button
                      key={tab.value}
                      type="button"
                      ref={(el) => {
                        if (isActive && el && typeof el.scrollIntoView === "function") {
                          el.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "nearest" });
                        }
                      }}
                      aria-current={isActive ? "page" : undefined}
                      onClick={() => handleTabChange(tab.value)}
                      className={cn(
                        "inline-flex shrink-0 items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors",
                        isActive
                          ? "border-border border-l-2 border-l-primary bg-muted text-foreground"
                          : "border-transparent text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                      )}
                    >
                      <Icon className="size-3.5 shrink-0" />
                      <span>{tab.label}</span>
                      {badge && (
                        <span
                          className={cn(
                            "font-mono text-xs tabular-nums",
                            badge.tone === "danger"
                              ? "font-medium text-destructive"
                              : "text-muted-foreground",
                          )}
                        >
                          {badge.text}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="lg:flex lg:items-start lg:gap-6">
            {/* Desktop Sticky IDE Left Sub-Navigation Rail */}
            <aside className="hidden lg:sticky lg:top-6 lg:block lg:w-56 lg:shrink-0 lg:border-r lg:border-border lg:bg-background lg:pr-3">
              <nav
                ref={navRef}
                aria-label="Project sections"
                onKeyDown={handleNavKeyDown}
                className="pb-4"
              >
                {visibleGroups.map((group, idx) => (
                  <div key={group.id}>
                    <p
                      className={cn(
                        "px-2.5 pb-1 text-xs font-medium uppercase tracking-wider text-muted-foreground",
                        idx === 0 ? "pt-1" : "pt-4",
                      )}
                    >
                      {group.label}
                    </p>
                    <div className="space-y-0.5">
                      {group.items.map((tab) => {
                        const Icon = tab.icon;
                        const isActive = currentTab === tab.value;
                        const badge = navBadgeFor(tab.value);
                        return (
                          <button
                            key={tab.value}
                            type="button"
                            data-nav-tab={tab.value}
                            aria-current={isActive ? "page" : undefined}
                            onClick={() => handleTabChange(tab.value)}
                            className={cn(
                              "flex h-8 w-full items-center justify-between gap-2 rounded-md px-2.5 text-left text-sm transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                              isActive
                                ? "border-l-2 border-primary bg-muted font-medium text-foreground"
                                : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                            )}
                          >
                            <span className="flex min-w-0 items-center gap-2">
                              <Icon className="size-3.5 shrink-0" />
                              <span className="truncate">{tab.label}</span>
                            </span>
                            {badge && (
                              <span
                                className={cn(
                                  "shrink-0 font-mono text-xs tabular-nums",
                                  badge.tone === "danger"
                                    ? "font-medium text-destructive"
                                    : "text-muted-foreground",
                                )}
                              >
                                {badge.text}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </nav>
            </aside>

            <div className="min-w-0 flex-1 space-y-5">

          {/* Tab 1: Overview */}
          <TabsContent value="overview" className="space-y-6">
            <div className="space-y-6">
              {(() => {
                const attentionItems: Array<{
                  id: string;
                  label: string;
                  countLabel: string;
                  isDanger?: boolean;
                  targetTab: ProjectTabValue;
                }> = [];
                if (summary?.pendingReviewsCount && summary.pendingReviewsCount > 0) {
                  attentionItems.push({
                    id: "reviews",
                    label: "Pending reviews",
                    countLabel: `${summary.pendingReviewsCount} awaiting`,
                    targetTab: firstPendingReviewTab,
                  });
                }
                if (summary?.overdueMilestonesCount && summary.overdueMilestonesCount > 0) {
                  attentionItems.push({
                    id: "overdue",
                    label: "Overdue milestones",
                    countLabel: `${summary.overdueMilestonesCount} overdue`,
                    isDanger: true,
                    targetTab: "tasks",
                  });
                }
                if (summary?.openCriticalMajorSnagsCount && summary.openCriticalMajorSnagsCount > 0) {
                  attentionItems.push({
                    id: "snags",
                    label: "Open critical/major snags",
                    countLabel: `${summary.openCriticalMajorSnagsCount} open`,
                    isDanger: true,
                    targetTab: "snags",
                  });
                }
                if (summary?.readyToInvoiceMilestonesCount && summary.readyToInvoiceMilestonesCount > 0) {
                  attentionItems.push({
                    id: "invoice",
                    label: "Ready to invoice",
                    countLabel: `${summary.readyToInvoiceMilestonesCount} milestone(s)`,
                    targetTab: canViewFinance ? "finance" : "tasks",
                  });
                }
                if (attentionItems.length === 0) return null;
                return (
                  <section
                    aria-label="Needs attention"
                    className="rounded-md border border-border bg-muted/40"
                  >
                    <div className="flex flex-wrap items-center divide-y divide-border sm:divide-x sm:divide-y-0">
                      <span className="px-3 py-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">
                        Needs Attention
                      </span>
                      {attentionItems.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => handleTabChange(item.targetTab)}
                          className="flex items-center gap-2 px-3 py-2 text-xs transition-colors hover:bg-muted"
                        >
                          {item.isDanger ? (
                            <AlertTriangle className="size-3.5 shrink-0 text-destructive" />
                          ) : (
                            <span className="size-2 shrink-0 rounded-full bg-amber-500" />
                          )}
                          <span className={cn("font-medium", item.isDanger ? "text-destructive" : "text-foreground")}>
                            {item.label}:
                          </span>
                          <span className="font-mono tabular-nums text-muted-foreground">
                            {item.countLabel}
                          </span>
                        </button>
                      ))}
                    </div>
                  </section>
                );
              })()}
              {/* Flat Summary Figures Strip (Original Contract, Variations, Revised Value, Start / Target / Contractual Dates) */}
              <section
                aria-label="Project key figures"
                className="overflow-hidden rounded-md border border-border bg-card"
              >
                <div className="grid divide-y divide-border sm:grid-cols-2 sm:divide-x lg:grid-cols-4 lg:divide-y-0">
                  <div className="space-y-1 px-4 py-3">
                    <p className="text-xs text-muted-foreground">
                      Original Contract
                    </p>
                    <p className="font-mono text-xl font-semibold text-foreground tabular-nums">
                      {commercialBaseline
                        ? `₹${Number(
                            commercialBaseline.originalContractValue ||
                              commercialBaseline.quotationGrandTotal ||
                              0,
                          ).toLocaleString("en-IN", {
                            minimumFractionDigits: 2,
                          })}`
                        : "—"}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {commercialBaseline
                        ? `Quotation R${commercialBaseline.quotationRevisionNumber}`
                        : "Not yet accepted"}
                    </p>
                  </div>

                  <div className="space-y-1 px-4 py-3">
                    <p className="text-xs text-muted-foreground">
                      Variations &amp; Revised Value
                    </p>
                    <p className="font-mono text-xl font-semibold text-foreground tabular-nums">
                      {commercialBaseline
                        ? `₹${Number(
                            commercialBaseline.revisedContractValue ||
                              commercialBaseline.originalContractValue ||
                              0,
                          ).toLocaleString("en-IN", {
                            minimumFractionDigits: 2,
                          })}`
                        : "—"}
                    </p>
                    <p
                      className={cn(
                        "font-mono text-xs tabular-nums",
                        Number(commercialBaseline?.variationCostDelta || 0) !== 0
                          ? "text-amber-700 dark:text-amber-400"
                          : "text-muted-foreground",
                      )}
                    >
                      Variations:{" "}
                      {Number(commercialBaseline?.variationCostDelta || 0) >= 0
                        ? "+"
                        : ""}
                      ₹
                      {Number(
                        commercialBaseline?.variationCostDelta || 0,
                      ).toLocaleString("en-IN", {
                        minimumFractionDigits: 2,
                      })}
                    </p>
                  </div>

                  <div className="space-y-1 px-4 py-3">
                    <p className="text-xs text-muted-foreground">Start Date</p>
                    <p className="font-mono text-xl font-semibold text-foreground tabular-nums">
                      {new Date(
                        `${project.startDate}T00:00:00`,
                      ).toLocaleDateString("en-IN")}
                    </p>
                    <p className="line-clamp-1 text-xs text-muted-foreground">
                      {project.startReason}
                    </p>
                  </div>

                  <div className="space-y-1 px-4 py-3">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs text-muted-foreground">
                        Target / Contractual
                      </p>
                      {(perms.includes("system.access.all") ||
                        perms.includes("project.manage") ||
                        perms.includes("project.closure.exception")) &&
                        commercialBaseline && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-6 px-2 text-xs"
                            onClick={() => {
                              setTermContractDate(
                                commercialBaseline.contractualCompletionDate ??
                                  project.targetCompletionDate,
                              );
                              setTermLdEnabled(Boolean(commercialBaseline.ldEnabled));
                              setTermLdRate(commercialBaseline.ldRatePercentPerWeek ?? "0.50");
                              setTermLdCap(commercialBaseline.ldCapPercent ?? "5.00");
                              setTermRetention(commercialBaseline.retentionPercent ?? "0.00");
                              setTermsOpen(true);
                            }}
                          >
                            Terms
                          </Button>
                        )}
                    </div>
                    <p className="font-mono text-xl font-semibold text-foreground tabular-nums">
                      {new Date(
                        `${project.targetCompletionDate}T00:00:00`,
                      ).toLocaleDateString("en-IN")}
                    </p>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      {commercialBaseline?.contractualCompletionDate && (
                        <span className="font-mono tabular-nums">
                          Contract:{" "}
                          {new Date(
                            `${commercialBaseline.contractualCompletionDate}T00:00:00`,
                          ).toLocaleDateString("en-IN")}
                        </span>
                      )}
                      {commercialBaseline?.ldEnabled && (
                        <span className="font-mono tabular-nums">
                          · LD {commercialBaseline.ldRatePercentPerWeek ?? "0.50"}%/wk
                        </span>
                      )}
                      {Number(commercialBaseline?.retentionPercent ?? 0) > 0 && (
                        <span className="font-mono tabular-nums">
                          · Retention {commercialBaseline?.retentionPercent}%
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Immutable Design & Commercial Authority Row */}
                <div className="grid divide-y divide-border border-t border-border md:grid-cols-2 md:divide-x md:divide-y-0">
                  <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs">
                    <div className="min-w-0 space-y-0.5">
                      <p className="font-medium text-foreground">
                        Design Baseline
                        {designBaseline && (
                          <span className="ml-2 font-mono text-muted-foreground tabular-nums">
                            R{designBaseline.designRevisionNumber}
                          </span>
                        )}
                      </p>
                      <p className="truncate text-muted-foreground">
                        {designBaseline
                          ? `${designBaseline.designTitle} · ${designBaseline.customerEvidence}`
                          : "Design baseline is unavailable."}
                      </p>
                    </div>
                    {designBaseline && (
                      <Badge
                        variant="outline"
                        className={cn(
                          "rounded-md text-xs",
                          designBaseline.boqRevisionId
                            ? SEMANTIC_BADGE_CLASSES.success
                            : SEMANTIC_BADGE_CLASSES.neutral,
                        )}
                      >
                        {designBaseline.boqRevisionId
                          ? "Approved BOQ linked"
                          : "No BOQ required"}
                      </Badge>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs">
                    <div className="min-w-0 space-y-0.5">
                      <p className="font-medium text-foreground">
                        Commercial Authority
                        {commercialBaseline && (
                          <span className="ml-2 font-mono text-muted-foreground tabular-nums">
                            Quotation R{commercialBaseline.quotationRevisionNumber}
                          </span>
                        )}
                      </p>
                      <p className="text-muted-foreground tabular-nums">
                        {commercialBaseline
                          ? `Accepted ${new Date(commercialBaseline.acceptedAt).toLocaleString("en-IN")}`
                          : "No accepted quotation bound."}
                      </p>
                    </div>
                    {commercialBaseline &&
                      (perms.includes("system.access.all") ||
                        perms.includes("procurement.sourcing.read") ||
                        perms.includes("inventory.request.create")) && (
                        <Button
                          asChild
                          size="sm"
                          variant="outline"
                          className="h-7 text-xs"
                        >
                          <Link
                            to={`/procurement/fulfillment?quotationRevisionId=${commercialBaseline.quotationRevisionId}`}
                          >
                            Open Fulfillment Plan
                          </Link>
                        </Button>
                      )}
                  </div>
                </div>
              </section>

              <Separator />

              {/* Flat Assigned Project Team Section */}
              <section aria-label="Assigned project team" className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-semibold text-foreground">
                      Assigned Project Team{" "}
                      <span className="font-mono text-xs font-normal tabular-nums text-muted-foreground">
                        ({members.length})
                      </span>
                    </h2>
                    <p className="text-xs text-muted-foreground">
                      Explicit project roster governing workspace access and operational accountability.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-8 text-xs"
                      onClick={() => {
                        setNewPmUserId("");
                        setTransferPmReason("");
                        setTransferPmOpen(true);
                      }}
                    >
                      Transfer PM
                    </Button>
                    <Button
                      size="sm"
                      className="h-8 text-xs"
                      onClick={() => setAddMemberOpen(true)}
                    >
                      + Add Member
                    </Button>
                  </div>
                </div>

                {members.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    No members assigned to this project yet.
                  </p>
                ) : (
                  <div className="overflow-x-auto rounded-md border border-border bg-card">
                    <Table>
                      <TableHeader className="sticky top-0 z-10 border-b border-border bg-background">
                        <TableRow>
                          <TableHead className="px-3 py-2 text-xs">Member</TableHead>
                          <TableHead className="px-3 py-2 text-xs">Project Role</TableHead>
                          <TableHead className="px-3 py-2 text-xs">Account Status</TableHead>
                          <TableHead className="px-3 py-2 text-right text-xs">Actions</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {members.map((member) => {
                          const isPm = member.role === "project_manager";
                          return (
                            <TableRow key={member.userId} className="transition-colors duration-150 hover:bg-muted/40">
                              <TableCell className="px-3 py-2 text-sm">
                                <p className="font-medium text-foreground">{member.name}</p>
                                <p className="text-xs text-muted-foreground">{member.email}</p>
                              </TableCell>
                              <TableCell className="px-3 py-2 text-sm">
                                <span
                                  className={cn(
                                    "capitalize",
                                    isPm ? "font-medium text-foreground" : "text-muted-foreground",
                                  )}
                                >
                                  {member.role.replaceAll("_", " ")}
                                </span>
                              </TableCell>
                              <TableCell className="px-3 py-2 text-xs">
                                <span className="inline-flex items-center gap-1.5 text-foreground">
                                  <span className="size-2 rounded-full bg-emerald-500" />
                                  Active
                                </span>
                              </TableCell>
                              <TableCell className="px-3 py-2 text-right">
                                {members.length > 1 && (
                                  <Tooltip>
                                    <TooltipTrigger asChild>
                                      <Button
                                        size="icon"
                                        variant="ghost"
                                        className="size-7 text-muted-foreground hover:text-destructive"
                                        aria-label={`Remove ${member.name}`}
                                        disabled={removeMemberMutation.isPending}
                                        onClick={() =>
                                          setMemberToRemove({
                                            userId: member.userId,
                                            name: member.name,
                                          })
                                        }
                                      >
                                        <Trash2 className="size-3.5" />
                                      </Button>
                                    </TooltipTrigger>
                                    <TooltipContent>Remove {member.name}</TooltipContent>
                                  </Tooltip>
                                )}
                              </TableCell>
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </section>

              <Separator />

              {/* Flat Active Review Delegates Section */}
              <section aria-label="Time-bound review delegates" className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-semibold text-foreground">
                      Time-Bound Review Delegates
                    </h2>
                    <p className="text-xs text-muted-foreground">
                      Audited review authority delegations (max 30 days) for DPRs, delays, expenses, variations, and quality.
                    </p>
                  </div>
                  {(canManageDelegates || isFullMember) && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-8 text-xs"
                      onClick={() => {
                        setDelegateDelegatorId(currentUser?.id ?? "");
                        setDelegateUserId("");
                        setDelegateReason("");
                        setDelegatesOpen(true);
                      }}
                    >
                      + Assign Delegate
                    </Button>
                  )}
                </div>

                {(delegatesQuery.data ?? []).length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    No active or historical review delegations recorded on this project.
                  </p>
                ) : (
                  <div className="overflow-x-auto rounded-md border border-border bg-card">
                    <Table>
                      <TableHeader className="sticky top-0 z-10 border-b border-border bg-background">
                        <TableRow>
                          <TableHead className="px-3 py-2 text-xs">Delegator → Delegate</TableHead>
                          <TableHead className="px-3 py-2 text-xs">Permission Scope</TableHead>
                          <TableHead className="px-3 py-2 text-xs">Validity Window</TableHead>
                          <TableHead className="px-3 py-2 text-xs">Status</TableHead>
                          <TableHead className="px-3 py-2 text-right text-xs">Actions</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {(delegatesQuery.data ?? []).map((del) => (
                          <TableRow key={del.id} className="transition-colors duration-150 hover:bg-muted/40">
                            <TableCell className="px-3 py-2 text-sm font-medium text-foreground">
                              {del.delegatorName ?? "Delegator"} → {del.delegateName ?? "Delegate"}
                            </TableCell>
                            <TableCell className="px-3 py-2 font-mono text-xs text-muted-foreground">
                              {del.permissionCode}
                            </TableCell>
                            <TableCell className="px-3 py-2 font-mono text-xs tabular-nums text-muted-foreground">
                              {del.validFrom} – {del.validTo}
                            </TableCell>
                            <TableCell className="px-3 py-2 text-xs">
                              <span className="inline-flex items-center gap-1.5">
                                <span
                                  className={cn(
                                    "size-2 rounded-full",
                                    del.isActive ? "bg-emerald-500" : "bg-muted-foreground/60",
                                  )}
                                />
                                <span>{del.isActive ? "Active" : "Expired / Revoked"}</span>
                              </span>
                            </TableCell>
                            <TableCell className="px-3 py-2 text-right">
                              {del.isActive && (
                                <Button
                                  size="xs"
                                  variant="ghost"
                                  className="text-destructive hover:text-destructive"
                                  disabled={revokeDelegateMutation.isPending}
                                  onClick={() => revokeDelegateMutation.mutate(del.id)}
                                >
                                  Revoke
                                </Button>
                              )}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </section>
              {(discrepanciesQuery.data ?? []).length > 0 && (
                <section className="overflow-hidden rounded-md border border-border bg-card">
                  <div className="border-b border-border px-4 py-3">
                    <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
                      <AlertTriangle className="size-4 text-amber-500" />
                      POD Discrepancy Reports (Quarantined)
                    </h2>
                  </div>
                  <div className="overflow-x-auto">
                    <Table>
                      <TableHeader className="sticky top-0 z-10 border-b border-border bg-background">
                        <TableRow>
                          <TableHead className="px-3 py-2 text-xs">DC #</TableHead>
                          <TableHead className="px-3 py-2 text-xs">Owner</TableHead>
                          <TableHead className="px-3 py-2 text-xs">Discrepant Lines</TableHead>
                          <TableHead className="px-3 py-2 text-xs">Status</TableHead>
                          <TableHead className="px-3 py-2 text-right text-xs">
                            Resolution
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {(discrepanciesQuery.data ?? []).map((disc) => (
                          <TableRow key={disc.id} className="transition-colors duration-150 hover:bg-muted/40">
                            <TableCell className="px-3 py-2 font-mono text-xs font-semibold tabular-nums">
                              {disc.dcNumber}
                            </TableCell>
                            <TableCell className="px-3 py-2 text-xs">
                              {disc.ownerName}
                            </TableCell>
                            <TableCell className="px-3 py-2 font-mono text-xs tabular-nums">
                              {disc.discrepantItemsJsonb
                                .map((l) => `${l.damagedOrShortQty} short/dmg`)
                                .join(", ")}
                            </TableCell>
                            <TableCell className="px-3 py-2">
                              <Badge
                                variant="outline"
                                className={cn(
                                  "px-2 py-0.5 text-xs font-medium capitalize",
                                  disc.status === "resolved"
                                    ? SEMANTIC_BADGE_CLASSES.success
                                    : SEMANTIC_BADGE_CLASSES.danger,
                                )}
                              >
                                {disc.status}
                                {disc.resolutionType
                                  ? ` (${disc.resolutionType.replace(/_/g, " ")})`
                                  : ""}
                              </Badge>
                            </TableCell>
                            <TableCell className="px-3 py-2 text-right">
                              {disc.status === "open" ? (
                                canResolveDiscrepancy ? (
                                  <Button
                                    size="sm"
                                    variant="destructive"
                                    className="h-7 gap-1 text-xs"
                                    onClick={() =>
                                      setResolveDiscrepancyTarget({
                                        dcId: disc.dcId,
                                        dcNumber: disc.dcNumber,
                                      })
                                    }
                                  >
                                    <ShieldAlert className="size-3" />
                                    Resolve Discrepancy
                                  </Button>
                                ) : (
                                  <span className="text-xs text-muted-foreground">
                                    Pending store resolution
                                  </span>
                                )
                              ) : (
                                <span className="text-xs text-muted-foreground">
                                  {disc.resolutionNotes}
                                </span>
                              )}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </section>
              )}
            </div>
          </TabsContent>

          {/* Tab 1.5: Building Progress (Tower × Floor Matrix) */}
          <TabsContent value="building-progress">
            <BuildingProgressMatrixTab projectId={projectId!} />
          </TabsContent>

          {/* Tab 2: Milestones & Tasks */}
          <TabsContent value="tasks">
            <MilestonesTasksTab projectId={projectId!} members={members} />
          </TabsContent>

          {/* Tab 3: Daily Progress Reports */}
          <TabsContent value="dpr">
            <DailyProgressReportsTab
              projectId={projectId!}
              onDirtyChange={setHasUnsavedTabChanges}
            />
          </TabsContent>

          {/* Tab 4: Delays */}
          <TabsContent value="delays">
            <DelaysTab projectId={projectId!} />
          </TabsContent>

          {/* Tab 5: Variations */}
          <TabsContent value="variations">
            <VariationsTab projectId={projectId!} />
          </TabsContent>

          {/* Tab 6: Expenses */}
          <TabsContent value="expenses">
            <ExpensesTab projectId={projectId!} />
          </TabsContent>

          {/* Tab 7: Inspections */}
          <TabsContent value="inspections">
            <InspectionsTab projectId={projectId!} />
          </TabsContent>

          {/* Tab 8: Test Reports */}
          <TabsContent value="tests">
            <TestReportsTab projectId={projectId!} />
          </TabsContent>

          {/* Tab 9: Punch List */}
          <TabsContent value="snags">
            <PunchItemsTab projectId={projectId!} members={members} />
          </TabsContent>

          {/* Tab 10: Handover */}
          <TabsContent value="handover">
            <HandoverTab projectId={projectId!} />
          </TabsContent>

          {/* Tab 11: Materials & Deliveries (BOQ Materials, Consumables & Non-BOQ, Deliveries & Returns) */}
          <TabsContent value="materials" className="space-y-4">
            {(() => {
              const pendingConsumableCount = (projectMirsQuery.data ?? []).filter(
                (m) =>
                  m.requestCategory === "site_consumable" &&
                  m.status === "pending_approval",
              ).length;
              const pendingDeliveryCount =
                (challansQuery.data ?? []).filter(
                  (dc) => dc.status === "dispatched",
                ).length +
                (discrepanciesQuery.data ?? []).filter(
                  (disc) => disc.status === "open",
                ).length;

              return (
                <Tabs
                  value={materialsView}
                  onValueChange={(v) =>
                    setMaterialsView(v as "boq" | "consumables" | "deliveries")
                  }
                  className="space-y-5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-2">
                    <TabsList className="h-auto bg-muted/60 p-1">
                      <TabsTrigger value="boq" className="h-8 px-3 text-xs">
                        BOQ Materials
                      </TabsTrigger>
                      <TabsTrigger
                        value="consumables"
                        className="h-8 gap-1.5 px-3 text-xs"
                      >
                        Consumables &amp; Non-BOQ
                        {pendingConsumableCount > 0 && (
                          <Badge
                            variant="secondary"
                            className="h-5 px-1.5 font-mono text-xs tabular-nums"
                          >
                            {pendingConsumableCount}
                          </Badge>
                        )}
                      </TabsTrigger>
                      <TabsTrigger
                        value="deliveries"
                        className="h-8 gap-1.5 px-3 text-xs"
                      >
                        Deliveries &amp; Returns
                        {pendingDeliveryCount > 0 && (
                          <Badge
                            variant="secondary"
                            className="h-5 px-1.5 font-mono text-xs tabular-nums"
                          >
                            {pendingDeliveryCount}
                          </Badge>
                        )}
                      </TabsTrigger>
                    </TabsList>

                    {commercialBaseline &&
                      (isAdmin ||
                        perms.includes("procurement.sourcing.read") ||
                        perms.includes("procurement.requisition.create") ||
                        perms.includes("inventory.request.create")) && (
                        <Button
                          asChild
                          size="sm"
                          variant="outline"
                          className="h-8 text-xs"
                        >
                          <Link
                            to={`/procurement/fulfillment?quotationRevisionId=${commercialBaseline.quotationRevisionId}`}
                          >
                            Open Fulfillment Planner
                          </Link>
                        </Button>
                      )}
                  </div>

                  <TabsContent value="boq" className="mt-0 space-y-6">
                    {projectId && (
                      <ProjectBoqStatusSection
                        projectId={projectId}
                        enabled={
                          currentTab === "materials" && materialsView === "boq"
                        }
                        canRequestMaterials={canRequestMaterials}
                      />
                    )}
                  </TabsContent>

                  <TabsContent value="consumables" className="mt-0 space-y-6">
                    {projectId && (
                      <ProjectConsumablesTab
                        projectId={projectId}
                        projectNumber={project.projectNumber}
                        enabled={
                          currentTab === "materials" &&
                          materialsView === "consumables"
                        }
                        canRequestMaterials={canRequestMaterials}
                        canApproveMir={canApproveMir}
                        isAdmin={isAdmin}
                        currentUserId={currentUser?.id}
                      />
                    )}
                  </TabsContent>

                  <TabsContent value="deliveries" className="mt-0 space-y-6">
                    <section className="overflow-hidden rounded-md border border-border bg-card">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
                  <div>
                    <h2 className="text-sm font-semibold text-foreground">
                      Incoming Delivery Challans (POD)
                    </h2>
                    <p className="text-xs text-muted-foreground">
                      Verify material delivered from Store against physical signed Delivery Challans.
                    </p>
                  </div>
                  {(perms.includes("system.access.all") ||
                    perms.includes("inventory.site_return.create") ||
                    perms.includes("inventory.pod.verify")) && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-8 gap-1.5 text-xs"
                      onClick={() => {
                        const defaultWh =
                          warehouses.data?.find(
                            (w) => w.warehouseType === "central_warehouse",
                          )?.id ??
                          warehouses.data?.[0]?.id ??
                          "";
                        if (defaultWh) setReturnWarehouseId(defaultWh);
                        setReturnSheetOpen(true);
                      }}
                    >
                      <RotateCcw className="size-3.5" />
                      Return Leftover Stock to Store
                    </Button>
                  )}
                </div>
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader className="sticky top-0 z-10 border-b border-border bg-background">
                      <TableRow>
                        <TableHead className="px-3 py-2 text-xs">DC #</TableHead>
                        <TableHead className="px-3 py-2 text-xs">MIR #</TableHead>
                        <TableHead className="px-3 py-2 text-xs">Warehouse</TableHead>
                        <TableHead className="px-3 py-2 text-xs">Status</TableHead>
                        <TableHead className="px-3 py-2 text-xs">
                          Dispatched By
                        </TableHead>
                        <TableHead className="px-3 py-2 text-xs">
                          Dispatched At
                        </TableHead>
                        <TableHead className="px-3 py-2 text-xs">Verified At</TableHead>
                        <TableHead className="px-3 py-2 text-right text-xs">
                          Action
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {challansQuery.isPending ? (
                        Array.from({ length: 3 }, (_, idx) => (
                          <TableRow key={idx}>
                            <TableCell colSpan={8} className="px-3 py-2">
                              <Skeleton className="h-5 w-full" />
                            </TableCell>
                          </TableRow>
                        ))
                      ) : (challansQuery.data ?? []).length === 0 ? (
                        <TableRow>
                          <TableCell
                            colSpan={8}
                            className="px-3 py-8 text-center text-xs text-muted-foreground"
                          >
                            No delivery challans dispatched for this project yet.
                          </TableCell>
                        </TableRow>
                      ) : (
                        (challansQuery.data ?? []).map((dc) => (
                          <TableRow
                            key={dc.id}
                            className="transition-colors duration-150 hover:bg-muted/40"
                          >
                            <TableCell className="px-3 py-2 font-mono text-xs font-semibold tabular-nums">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span>{dc.dcNumber}</span>
                                {dc.sourceType === "po_direct" && (
                                  <Badge
                                    variant="secondary"
                                    className="font-sans text-xs font-normal"
                                  >
                                    Direct Delivery
                                  </Badge>
                                )}
                              </div>
                            </TableCell>
                            <TableCell className="px-3 py-2 font-mono text-xs tabular-nums">
                              {dc.mirNumber ?? dc.poNumber ?? "Direct PO"}
                            </TableCell>
                            <TableCell className="px-3 py-2 text-xs">
                              {dc.warehouseName ?? "Direct to Site"}
                            </TableCell>
                            <TableCell className="px-3 py-2">
                              <Badge
                                variant="outline"
                                className={cn(
                                  "px-2 py-0.5 text-xs font-medium capitalize",
                                  dcToneClasses[dc.status] ??
                                    SEMANTIC_BADGE_CLASSES.neutral,
                                )}
                              >
                                {dc.status.replace(/_/g, " ")}
                              </Badge>
                            </TableCell>
                            <TableCell className="px-3 py-2 text-xs text-muted-foreground">
                              {dc.dispatchedByUserName}
                            </TableCell>
                            <TableCell className="px-3 py-2 font-mono text-xs text-muted-foreground tabular-nums">
                              {new Date(dc.dispatchedAt).toLocaleDateString("en-IN")}
                            </TableCell>
                            <TableCell className="px-3 py-2 font-mono text-xs text-muted-foreground tabular-nums">
                              {dc.verifiedAt
                                ? new Date(dc.verifiedAt).toLocaleDateString("en-IN")
                                : "—"}
                            </TableCell>
                            <TableCell className="px-3 py-2 text-right">
                              <div className="flex items-center justify-end gap-1.5">
                                {dc.hasPdf && (
                                  <Button
                                    asChild
                                    size="sm"
                                    variant="outline"
                                    className="h-7 px-2 text-xs"
                                  >
                                    <a
                                      href={deliveryChallanPdfUrl(dc.id)}
                                      target="_blank"
                                      rel="noreferrer"
                                    >
                                      <FileText className="mr-1 size-3" />
                                      PDF
                                    </a>
                                  </Button>
                                )}
                                {dc.hasPodPhoto && (
                                  <Button
                                    asChild
                                    size="sm"
                                    variant="outline"
                                    className="h-7 px-2 text-xs"
                                  >
                                    <a
                                      href={deliveryChallanPodPhotoUrl(dc.id)}
                                      target="_blank"
                                      rel="noreferrer"
                                    >
                                      <ImageIcon className="mr-1 size-3" />
                                      POD
                                    </a>
                                  </Button>
                                )}
                                {dc.status === "dispatched" &&
                                  (perms.includes("system.access.all") ||
                                    perms.includes("inventory.pod.verify")) && (
                                    <Button
                                      size="sm"
                                      className="h-7 gap-1 text-xs"
                                      onClick={() => {
                                        setSelectedDc(dc);
                                        setPodPhotoFile(null);
                                        setPodNotes("");
                                        setPodLines(
                                          dc.lines.map((l) => ({
                                            dcLineId: l.id,
                                            verifiedReceivedQty: l.dispatchedQty,
                                            damagedOrShortQty: "0",
                                            lineRemarks: "",
                                          })),
                                        );
                                        setPodSheetOpen(true);
                                      }}
                                    >
                                      <CheckCircle2 className="size-3" />
                                      Verify POD
                                    </Button>
                                  )}
                                {canResolveDiscrepancy &&
                                  dc.status === "discrepancy_pending" && (
                                    <Button
                                      size="sm"
                                      variant="destructive"
                                      className="h-7 gap-1 text-xs"
                                      onClick={() =>
                                        setResolveDiscrepancyTarget({
                                          dcId: dc.id,
                                          dcNumber: dc.dcNumber,
                                          rowVersion: dc.rowVersion,
                                        })
                                      }
                                    >
                                      <ShieldAlert className="size-3" />
                                      Resolve Discrepancy
                                    </Button>
                                  )}
                              </div>
                            </TableCell>
                          </TableRow>
                        ))
                      )}
                    </TableBody>
                  </Table>
                </div>
              </section>

              {(returnsQuery.data ?? []).length > 0 && (
                <section className="overflow-hidden rounded-md border border-border bg-card">
                  <div className="border-b border-border px-4 py-3">
                    <h2 className="text-sm font-semibold text-foreground">
                      Site-to-Store Return Challans
                    </h2>
                  </div>
                  <div className="overflow-x-auto">
                    <Table>
                      <TableHeader className="sticky top-0 z-10 border-b border-border bg-background">
                        <TableRow>
                          <TableHead className="px-3 py-2 text-xs">Return #</TableHead>
                          <TableHead className="px-3 py-2 text-xs">Warehouse</TableHead>
                          <TableHead className="px-3 py-2 text-xs">Reason</TableHead>
                          <TableHead className="px-3 py-2 text-xs">Lines</TableHead>
                          <TableHead className="px-3 py-2 text-xs">Status</TableHead>
                          <TableHead className="px-3 py-2 text-xs">Date</TableHead>
                          <TableHead className="px-3 py-2 text-right text-xs">
                            Actions
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {(returnsQuery.data ?? []).map((ret) => (
                          <TableRow
                            key={ret.id}
                            className="transition-colors duration-150 hover:bg-muted/40"
                          >
                            <TableCell className="px-3 py-2 font-mono text-xs font-semibold tabular-nums">
                              {ret.returnNumber}
                            </TableCell>
                            <TableCell className="px-3 py-2 text-xs">
                              {ret.warehouseName}
                            </TableCell>
                            <TableCell className="px-3 py-2 text-xs">
                              {ret.reason}
                              {ret.rejectionReason && (
                                <p className="mt-0.5 text-xs text-destructive">
                                  Rejected: {ret.rejectionReason}
                                </p>
                              )}
                            </TableCell>
                            <TableCell className="px-3 py-2 font-mono text-xs tabular-nums">
                              {ret.lines
                                .map(
                                  (l) =>
                                    `${l.itemCode}: ${Number(l.quantity).toFixed(2)} ${l.unitSymbol}`,
                                )
                                .join(", ")}
                            </TableCell>
                            <TableCell className="px-3 py-2">
                              <Badge
                                variant="outline"
                                className={cn(
                                  "px-2 py-0.5 text-xs font-medium capitalize",
                                  returnToneClasses[ret.status] ??
                                    SEMANTIC_BADGE_CLASSES.neutral,
                                )}
                              >
                                {ret.status === "submitted"
                                  ? "in transit return"
                                  : ret.status.replace(/_/g, " ")}
                              </Badge>
                            </TableCell>
                            <TableCell className="px-3 py-2 font-mono text-xs text-muted-foreground tabular-nums">
                              {new Date(ret.submittedAt).toLocaleDateString("en-IN")}
                            </TableCell>
                            <TableCell className="px-3 py-2 text-right">
                              {ret.status === "submitted" &&
                                (perms.includes("system.access.all") ||
                                  perms.includes("inventory.dispatch.execute")) && (
                                  <div className="flex justify-end gap-1.5">
                                    <Button
                                      size="sm"
                                      className="h-7 text-xs"
                                      disabled={acceptReturnMutation.isPending}
                                      onClick={() =>
                                        acceptReturnMutation.mutate(ret.id)
                                      }
                                    >
                                      Accept
                                    </Button>
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      className="h-7 text-xs text-destructive"
                                      onClick={() => {
                                        setRejectReturnTarget(ret);
                                        setRejectReturnReason("");
                                      }}
                                    >
                                      Reject
                                    </Button>
                                  </div>
                                )}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </section>
              )}
              {(discrepanciesQuery.data ?? []).length > 0 && (
                <section className="overflow-hidden rounded-md border border-border bg-card">
                  <div className="border-b border-border px-4 py-3">
                    <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
                      <AlertTriangle className="size-4 text-amber-500" />
                      POD Discrepancy Reports (Quarantined)
                    </h2>
                  </div>
                  <div className="overflow-x-auto">
                    <Table>
                      <TableHeader className="sticky top-0 z-10 border-b border-border bg-background">
                        <TableRow>
                          <TableHead className="px-3 py-2 text-xs">DC #</TableHead>
                          <TableHead className="px-3 py-2 text-xs">Owner</TableHead>
                          <TableHead className="px-3 py-2 text-xs">Discrepant Lines</TableHead>
                          <TableHead className="px-3 py-2 text-xs">Status</TableHead>
                          <TableHead className="px-3 py-2 text-right text-xs">
                            Resolution
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {(discrepanciesQuery.data ?? []).map((disc) => (
                          <TableRow key={disc.id} className="transition-colors duration-150 hover:bg-muted/40">
                            <TableCell className="px-3 py-2 font-mono text-xs font-semibold tabular-nums">
                              {disc.dcNumber}
                            </TableCell>
                            <TableCell className="px-3 py-2 text-xs">
                              {disc.ownerName}
                            </TableCell>
                            <TableCell className="px-3 py-2 font-mono text-xs tabular-nums">
                              {disc.discrepantItemsJsonb
                                .map((l) => `${l.damagedOrShortQty} short/dmg`)
                                .join(", ")}
                            </TableCell>
                            <TableCell className="px-3 py-2">
                              <Badge
                                variant="outline"
                                className={cn(
                                  "px-2 py-0.5 text-xs font-medium capitalize",
                                  disc.status === "resolved"
                                    ? SEMANTIC_BADGE_CLASSES.success
                                    : SEMANTIC_BADGE_CLASSES.danger,
                                )}
                              >
                                {disc.status}
                                {disc.resolutionType
                                  ? ` (${disc.resolutionType.replace(/_/g, " ")})`
                                  : ""}
                              </Badge>
                            </TableCell>
                            <TableCell className="px-3 py-2 text-right">
                              {disc.status === "open" ? (
                                canResolveDiscrepancy ? (
                                  <Button
                                    size="sm"
                                    variant="destructive"
                                    className="h-7 gap-1 text-xs"
                                    onClick={() =>
                                      setResolveDiscrepancyTarget({
                                        dcId: disc.dcId,
                                        dcNumber: disc.dcNumber,
                                      })
                                    }
                                  >
                                    <ShieldAlert className="size-3" />
                                    Resolve Discrepancy
                                  </Button>
                                ) : (
                                  <span className="text-xs text-muted-foreground">
                                    Pending store resolution
                                  </span>
                                )
                              ) : (
                                <span className="text-xs text-muted-foreground">
                                  {disc.resolutionNotes}
                                </span>
                              )}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </section>
              )}
                  </TabsContent>
                </Tabs>
              );
            })()}
          </TabsContent>

          {/* Tab 11.5: Documents */}
          <TabsContent value="documents">
            <ConnectedDocumentFolderBrowser
              queryOptionsFn={projectDocumentsTreeQuery(
                project.id,
                currentTab === "documents",
                {
                  folder: docFolder === "all" ? undefined : docFolder,
                  page: docPage,
                  pageSize: 50,
                },
              )}
              title="Project Document Repository"
              description="Permission-scoped project attachments and immutable PDFs organized by module folder."
              selectedFolderKey={docFolder}
              onSelectFolderKey={(nextFolder) => {
                setDocFolder(nextFolder);
                setDocPage(1);
              }}
              page={docPage}
              pageSize={50}
              onPageChange={setDocPage}
            />
          </TabsContent>

          {/* Tab 12: Finance (RBAC-Gated) */}
          {canViewFinance && (
            <TabsContent value="finance">
              <ProjectFinanceTab projectId={project.id} />
            </TabsContent>
          )}
            </div>
          </div>
        </Tabs>

        {/* Verify POD Sheet */}
        <Sheet open={podSheetOpen} onOpenChange={setPodSheetOpen}>
          <SheetContent
            side="right"
            className="flex w-full flex-col gap-0 p-0 sm:max-w-2xl"
          >
            <SheetHeader className="shrink-0 border-b bg-card px-6 py-4 pr-12">
              <SheetTitle className="font-mono text-base font-semibold">
                Verify Delivery (POD) — {selectedDc?.dcNumber}
              </SheetTitle>
              <SheetDescription className="text-xs">
                Upload the signed physical Delivery Challan photo and confirm
                quantities received at site.
              </SheetDescription>
            </SheetHeader>

            <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">
                  Signed DC Photo * (PDF, JPEG, or PNG up to 20 MiB)
                </Label>
                <Input
                  type="file"
                  className="h-9 text-xs"
                  accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                  onChange={(e) => setPodPhotoFile(e.target.files?.[0] ?? null)}
                />
                {!podPhotoFile && (
                  <p className="text-xs text-destructive">
                    Required: attach photo/scan of signed Delivery Challan
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">
                  Verification Notes (Optional)
                </Label>
                <Textarea
                  rows={2}
                  className="text-sm"
                  placeholder="Site condition remarks or receiver notes..."
                  value={podNotes}
                  onChange={(e) => setPodNotes(e.target.value)}
                />
              </div>

              <Separator />

              <div className="space-y-3">
                {podLines.map((line, idx) => {
                  const dcLine = selectedDc?.lines[idx];
                  const dispatchedQty = Number(dcLine?.dispatchedQty ?? 0);
                  const verified = Number(line.verifiedReceivedQty);
                  const damaged = Number(line.damagedOrShortQty);
                  const isValid =
                    verified >= 0 &&
                    damaged >= 0 &&
                    Math.abs(verified + damaged - dispatchedQty) < 0.0001;

                  return (
                    <div
                      key={line.dcLineId}
                      className="space-y-2.5 rounded-lg border p-3"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="font-mono text-xs font-semibold">
                            {dcLine?.itemCode}
                          </p>
                          <p className="text-xs font-medium">
                            {dcLine?.itemName}
                          </p>
                          {dcLine?.brandName && (
                            <p className="text-xs text-muted-foreground">
                              {dcLine.brandName}
                            </p>
                          )}
                        </div>
                        <span className="font-mono text-xs text-muted-foreground tabular-nums">
                          Dispatched: {dispatchedQty.toFixed(2)}{" "}
                          {dcLine?.unitSymbol}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-3">
                        <div className="space-y-1">
                          <Label className="text-xs font-semibold">
                            Verified Received Qty
                          </Label>
                          <Input
                            type="number"
                            min="0"
                            max={dispatchedQty}
                            step="0.0001"
                            className="h-8 font-mono text-xs tabular-nums"
                            value={line.verifiedReceivedQty}
                            onChange={(e) =>
                              setPodLines((prev) =>
                                prev.map((l, i) =>
                                  i === idx
                                    ? {
                                        ...l,
                                        verifiedReceivedQty: e.target.value,
                                      }
                                    : l,
                                ),
                              )
                            }
                          />
                        </div>
                        <div className="space-y-1">
                          <Label className="text-xs font-semibold">
                            Damaged / Short Qty
                          </Label>
                          <Input
                            type="number"
                            min="0"
                            max={dispatchedQty}
                            step="0.0001"
                            className="h-8 font-mono text-xs tabular-nums"
                            value={line.damagedOrShortQty}
                            onChange={(e) =>
                              setPodLines((prev) =>
                                prev.map((l, i) =>
                                  i === idx
                                    ? {
                                        ...l,
                                        damagedOrShortQty: e.target.value,
                                      }
                                    : l,
                                ),
                              )
                            }
                          />
                        </div>
                      </div>
                      <Input
                        placeholder="Line remarks (optional)"
                        className="h-8 text-xs"
                        value={line.lineRemarks}
                        onChange={(e) =>
                          setPodLines((prev) =>
                            prev.map((l, i) =>
                              i === idx
                                ? { ...l, lineRemarks: e.target.value }
                                : l,
                            ),
                          )
                        }
                      />
                      {!isValid && (
                        <p className="text-xs text-destructive">
                          Verified + Damaged must equal Dispatched (
                          {dispatchedQty.toFixed(2)})
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
              {verifyPodMutation.isError && selectedDc && podPhotoFile && (
                <MutationRetryAlert
                  error={verifyPodMutation.error}
                  isPending={verifyPodMutation.isPending}
                  onRetry={() => {
                    const formData = new FormData();
                    formData.append("photo", podPhotoFile);
                    formData.append("rowVersion", String(selectedDc.rowVersion));
                    formData.append("idempotencyKey", `pod-${selectedDc.id}-v${selectedDc.rowVersion}`);
                    if (podNotes.trim()) {
                      formData.append("verificationNotes", podNotes.trim());
                    }
                    formData.append(
                      "lines",
                      JSON.stringify(
                        podLines.map((l) => ({
                          dcLineId: l.dcLineId,
                          verifiedReceivedQty: Number(l.verifiedReceivedQty).toFixed(4),
                          damagedOrShortQty: Number(l.damagedOrShortQty).toFixed(4),
                          ...(l.lineRemarks.trim() ? { lineRemarks: l.lineRemarks.trim() } : {}),
                        })),
                      ),
                    );
                    verifyPodMutation.mutate({ dcId: selectedDc.id, formData });
                  }}
                />
              )}
            </div>

            <SheetFooter className="shrink-0 flex-row justify-end gap-2 border-t bg-card px-6 py-3">
              <Button
                variant="outline"
                size="sm"
                className="h-9 text-xs"
                onClick={() => setPodSheetOpen(false)}
              >
                Cancel
              </Button>
              <Button
                size="sm"
                className="h-9 text-xs"
                disabled={
                  !podPhotoFile ||
                  verifyPodMutation.isPending ||
                  podLines.some((l, idx) => {
                    const d = Number(
                      selectedDc?.lines[idx]?.dispatchedQty ?? 0,
                    );
                    const v = Number(l.verifiedReceivedQty);
                    const dmg = Number(l.damagedOrShortQty);
                    return v < 0 || dmg < 0 || Math.abs(v + dmg - d) > 0.0001;
                  })
                }
                onClick={() => {
                  if (!selectedDc || !podPhotoFile) return;
                  const formData = new FormData();
                  formData.append("photo", podPhotoFile);
                  formData.append("rowVersion", String(selectedDc.rowVersion));
                  formData.append("idempotencyKey", `pod-${selectedDc.id}-v${selectedDc.rowVersion}`);
                  if (podNotes.trim()) {
                    formData.append("verificationNotes", podNotes.trim());
                  }
                  formData.append(
                    "lines",
                    JSON.stringify(
                      podLines.map((l) => ({
                        dcLineId: l.dcLineId,
                        verifiedReceivedQty: Number(
                          l.verifiedReceivedQty,
                        ).toFixed(4),
                        damagedOrShortQty: Number(l.damagedOrShortQty).toFixed(
                          4,
                        ),
                        ...(l.lineRemarks.trim()
                          ? { lineRemarks: l.lineRemarks.trim() }
                          : {}),
                      })),
                    ),
                  );
                  verifyPodMutation.mutate({ dcId: selectedDc.id, formData });
                }}
              >
                {verifyPodMutation.isPending && (
                  <Loader2 className="mr-1.5 size-3.5 animate-spin" />
                )}
                {verifyPodMutation.isPending
                  ? "Submitting..."
                  : "Submit POD Verification"}
              </Button>
            </SheetFooter>
          </SheetContent>
        </Sheet>

        {/* Return Leftover Stock Sheet */}
        <Sheet open={returnSheetOpen} onOpenChange={setReturnSheetOpen}>
          <SheetContent
            side="right"
            className="flex w-full flex-col gap-0 p-0 sm:max-w-2xl"
          >
            <SheetHeader className="shrink-0 border-b bg-card px-6 py-4 pr-12">
              <SheetTitle className="text-base font-semibold">
                Return Leftover Stock to Store
              </SheetTitle>
              <SheetDescription className="text-xs">
                Submit a Site-to-Store Return Challan for unused material
                currently at this project site.
              </SheetDescription>
            </SheetHeader>

            <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">
                  Destination Store Warehouse *
                </Label>
                <SearchableSelect
                  value={returnWarehouseId}
                  onValueChange={setReturnWarehouseId}
                  options={(warehouses.data ?? []).map((wh) => ({
                    value: wh.id,
                    label: `${wh.code} - ${wh.name}`,
                  }))}
                  placeholder="Select warehouse..."
                  searchPlaceholder="Search warehouse..."
                  triggerClassName="h-9 text-xs"
                />
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Return Reason *</Label>
                <Textarea
                  rows={2}
                  className="text-sm"
                  placeholder="e.g. Excess pipe length remaining after completion"
                  value={returnReason}
                  onChange={(e) => setReturnReason(e.target.value)}
                />
              </div>

              <Separator />

              <div className="space-y-2.5">
                <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Site Stock Available to Return (Excludes Pending DPR Reservations)
                </p>
                {(siteBalancesQuery.data ?? []).filter(
                  (b) =>
                    (!returnWarehouseId || b.warehouseId === returnWarehouseId) &&
                    Number(b.returnableQty) > 0,
                ).length === 0 ? (
                  <p className="py-3 text-xs text-muted-foreground">
                    No unreserved material currently available at site for return to this warehouse.
                  </p>
                ) : (
                  (siteBalancesQuery.data ?? [])
                    .filter(
                      (b) =>
                        (!returnWarehouseId || b.warehouseId === returnWarehouseId) &&
                        Number(b.returnableQty) > 0,
                    )
                    .map((b) => {
                      const key = `${b.itemId}:${b.brandOfferingId ?? ""}`;
                      const cond = returnConditionByKey[key] ?? "usable";
                      return (
                        <div
                          key={`${b.warehouseId}-${key}`}
                          className="space-y-2.5 rounded-lg border p-3"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <div>
                              <p className="font-mono text-xs font-semibold">
                                {b.itemCode}
                              </p>
                              <p className="text-xs font-medium">{b.itemName}</p>
                              <p className="text-xs text-muted-foreground tabular-nums">
                                {b.brandName ?? "Generic"} · Site:{" "}
                                <span className="font-mono">
                                  {Number(b.siteOnHand).toFixed(2)}
                                </span>
                                {" · "}DPR Reserved:{" "}
                                <span className="font-mono">
                                  {Number(b.pendingDprReserved).toFixed(2)}
                                </span>
                                {" · "}Returnable:{" "}
                                <span className="font-mono font-semibold text-foreground">
                                  {Number(b.returnableQty).toFixed(2)} {b.unitSymbol}
                                </span>
                              </p>
                            </div>
                            <div className="flex items-center gap-2">
                              <Select
                                value={cond}
                                onValueChange={(v) =>
                                  setReturnConditionByKey((prev) => ({
                                    ...prev,
                                    [key]: v as "usable" | "damaged",
                                  }))
                                }
                              >
                                <SelectTrigger className="h-8 w-44 text-xs">
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="usable" className="text-xs">
                                    Usable (to Main Store)
                                  </SelectItem>
                                  <SelectItem value="damaged" className="text-xs">
                                    Damaged (to Quarantine)
                                  </SelectItem>
                                </SelectContent>
                              </Select>
                              <Input
                                type="number"
                                min="0"
                                max={b.returnableQty}
                                step="0.0001"
                                placeholder="0"
                                className="h-8 w-24 text-right font-mono text-xs tabular-nums"
                                value={returnQtyByKey[key] ?? ""}
                                onChange={(e) =>
                                  setReturnQtyByKey((prev) => ({
                                    ...prev,
                                    [key]: e.target.value,
                                  }))
                                }
                              />
                            </div>
                          </div>
                          {cond === "damaged" && Number(returnQtyByKey[key] ?? 0) > 0 && (
                            <div className="space-y-1">
                              <Input
                                placeholder="Damage description / inspection notes..."
                                className="h-8 text-xs"
                                value={damageNotesByKey[key] ?? ""}
                                onChange={(e) =>
                                  setDamageNotesByKey((prev) => ({
                                    ...prev,
                                    [key]: e.target.value,
                                  }))
                                }
                              />
                              <p className="text-xs text-muted-foreground">
                                Damaged returns move to DAMAGED quarantine and do not reopen free BOQ replacement capacity.
                              </p>
                            </div>
                          )}
                        </div>
                      );
                    })
                )}
              </div>
            </div>

            <SheetFooter className="shrink-0 flex-row justify-end gap-2 border-t bg-card px-6 py-3">
              <Button
                variant="outline"
                size="sm"
                className="h-9 text-xs"
                onClick={() => setReturnSheetOpen(false)}
              >
                Cancel
              </Button>
              <Button
                size="sm"
                className="h-9 text-xs"
                disabled={
                  !returnWarehouseId ||
                  returnReason.trim().length < 3 ||
                  siteReturnMutation.isPending
                }
                onClick={() => {
                  const siteRows = (siteBalancesQuery.data ?? []).filter(
                    (b) =>
                      (!returnWarehouseId || b.warehouseId === returnWarehouseId) &&
                      Number(b.returnableQty) > 0,
                  );
                  const lines = siteRows
                    .map((b) => {
                      const key = `${b.itemId}:${b.brandOfferingId ?? ""}`;
                      const qty = Number(returnQtyByKey[key] ?? "0");
                      if (qty <= 0) return null;
                      const cond = returnConditionByKey[key] ?? "usable";
                      return {
                        itemId: b.itemId,
                        brandOfferingId: b.brandOfferingId,
                        quantity: qty.toFixed(4),
                        returnCondition: cond,
                        damageNotes:
                          cond === "damaged" && damageNotesByKey[key]?.trim()
                            ? damageNotesByKey[key]!.trim()
                            : undefined,
                      };
                    })
                    .filter((l): l is NonNullable<typeof l> => Boolean(l));

                  if (lines.length === 0) {
                    toast.error(
                      "Enter a positive return quantity for at least one site item.",
                    );
                    return;
                  }
                  siteReturnMutation.mutate({
                    projectId: projectId!,
                    warehouseId: returnWarehouseId,
                    reason: returnReason.trim(),
                    idempotencyKey: returnAttemptKey,
                    lines,
                  });
                }}
              >
                {siteReturnMutation.isPending && (
                  <Loader2 className="mr-1.5 size-3.5 animate-spin" />
                )}
                {siteReturnMutation.isPending
                  ? "Submitting..."
                  : "Submit Return Challan"}
              </Button>
            </SheetFooter>
          </SheetContent>
        </Sheet>

        {/* Add Team Member Sheet */}
        <Sheet open={addMemberOpen} onOpenChange={setAddMemberOpen}>
          <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-lg">
            <SheetHeader className="shrink-0 border-b px-6 py-4 pr-12">
              <SheetTitle className="text-base font-semibold">
                Add Team Member
              </SheetTitle>
              <SheetDescription className="text-xs">
                Select an active company employee to assign to {project.projectNumber}.
              </SheetDescription>
            </SheetHeader>

            <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Employee *</Label>
                <SearchableSelect
                  value={selectedUserId}
                  onValueChange={setSelectedUserId}
                  options={(eligibleQuery.data ?? []).map((emp) => ({
                    value: emp.id,
                    label: emp.name,
                    meta: emp.email,
                  }))}
                  placeholder="Select active employee"
                  searchPlaceholder="Search employee name or email..."
                  emptyText="No other eligible employees found."
                  triggerClassName="h-9 text-xs"
                />
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Project Role</Label>
                <Select value={selectedRole} onValueChange={setSelectedRole}>
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="member" className="text-xs">
                      Team Member
                    </SelectItem>
                    <SelectItem value="project_manager" className="text-xs">
                      Project Manager
                    </SelectItem>
                    <SelectItem value="site_engineer" className="text-xs">
                      Site Engineer
                    </SelectItem>
                    <SelectItem value="design" className="text-xs">
                      Design Engineer
                    </SelectItem>
                    <SelectItem value="purchase" className="text-xs">
                      Purchase Executive
                    </SelectItem>
                    <SelectItem value="sales" className="text-xs">
                      Sales Liaison
                    </SelectItem>
                    <SelectItem value="viewer" className="text-xs">
                      Viewer (Read-Only)
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <SheetFooter className="shrink-0 flex-row justify-end gap-2 border-t border-border bg-card px-6 py-3">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-9 text-xs"
                onClick={() => setAddMemberOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                size="sm"
                className="h-9 text-xs"
                disabled={
                  !selectedUserId ||
                  selectedUserId === "none" ||
                  addMemberMutation.isPending
                }
                onClick={() => {
                  addMemberMutation.mutate({
                    userId: selectedUserId,
                    role: selectedRole,
                  });
                }}
              >
                {addMemberMutation.isPending && (
                  <Loader2 className="mr-1.5 size-3.5 animate-spin" />
                )}
                {addMemberMutation.isPending ? "Adding..." : "Save Member"}
              </Button>
            </SheetFooter>
          </SheetContent>
        </Sheet>

        {/* Remove Member Sheet (with open-work reassignment) */}
        <Sheet
          open={Boolean(memberToRemove)}
          onOpenChange={(open) => {
            if (!open) {
              setMemberToRemove(null);
              setReassignToUserId("");
            }
          }}
        >
          <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-lg">
            <SheetHeader className="shrink-0 border-b px-6 py-4 pr-12">
              <SheetTitle className="text-base font-semibold">
                Remove Team Member
              </SheetTitle>
              <SheetDescription className="text-xs">
                Remove {memberToRemove?.name} from {project.projectNumber} and optionally hand over open project work.
              </SheetDescription>
            </SheetHeader>
            <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
              {(() => {
                const openTaskCount = (removeMemberTasksQuery.data?.tasks ?? []).filter(
                  (t) =>
                    t.assignedUserId === memberToRemove?.userId &&
                    t.status !== "completed" &&
                    t.status !== "cancelled",
                ).length;
                if (openTaskCount === 0) return null;
                return (
                  <Alert>
                    <AlertTriangle className="size-4 text-amber-600" />
                    <AlertTitle className="text-xs font-semibold">
                      Open tasks assigned ({openTaskCount})
                    </AlertTitle>
                    <AlertDescription className="text-xs">
                      {memberToRemove?.name} currently owns {openTaskCount} open task(s). Choose a teammate below to reassign them cleanly.
                    </AlertDescription>
                  </Alert>
                );
              })()}
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">
                  Reassign Open Work To (Required if member owns open items)
                </Label>
                <SearchableSelect
                  value={reassignToUserId}
                  onValueChange={setReassignToUserId}
                  placeholder="No reassignment (blocked if open items exist)"
                  searchPlaceholder="Search teammate..."
                  options={members
                    .filter((m) => m.userId !== memberToRemove?.userId)
                    .map((m) => ({
                      value: m.userId,
                      label: `${m.name} (${m.role.replaceAll("_", " ")})`,
                      meta: m.email,
                    }))}
                />
              </div>
            </div>
            <SheetFooter className="shrink-0 flex-row justify-end gap-2 border-t border-border bg-card px-6 py-3">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-9 text-xs"
                onClick={() => {
                  setMemberToRemove(null);
                  setReassignToUserId("");
                }}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                className="h-9 text-xs"
                disabled={removeMemberMutation.isPending}
                onClick={() => {
                  if (memberToRemove) {
                    removeMemberMutation.mutate({
                      userId: memberToRemove.userId,
                      reassignTo: reassignToUserId || undefined,
                    });
                  }
                }}
              >
                {removeMemberMutation.isPending && (
                  <Loader2 className="mr-1.5 size-3.5 animate-spin" />
                )}
                {removeMemberMutation.isPending ? "Removing..." : "Confirm Removal"}
              </Button>
            </SheetFooter>
          </SheetContent>
        </Sheet>

        {/* Project Status Transition Dialog */}
        <Dialog open={statusDialogOpen} onOpenChange={setStatusDialogOpen}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle className="text-base font-semibold">
                {targetProjectStatus === "on_hold"
                  ? "Put Project on Hold"
                  : targetProjectStatus === "started"
                    ? "Resume Project Execution"
                    : "Cancel Project"}
              </DialogTitle>
              <DialogDescription className="text-xs">
                {targetProjectStatus === "cancelled"
                  ? "Cancelling permanently freezes execution and is blocked once operational or commercial activity exists."
                  : targetProjectStatus === "on_hold"
                    ? "Holding the project blocks new operational writes across DPRs, MIRs, quality, and invoicing until resumed."
                    : "Resuming restores normal execution and commercial mutations."}
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-3 py-2">
              <Label className="text-xs font-semibold">Reason *</Label>
              <Textarea
                rows={3}
                className="text-sm"
                placeholder="Enter auditable reason (min 5 characters)..."
                value={statusReason}
                onChange={(e) => setStatusReason(e.target.value)}
              />
            </div>
            <DialogFooter>
              <Button
                variant="outline"
                size="sm"
                className="h-9 text-xs"
                onClick={() => setStatusDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button
                size="sm"
                variant={targetProjectStatus === "cancelled" ? "destructive" : "default"}
                className="h-9 text-xs"
                disabled={statusReason.trim().length < 5 || statusMutation.isPending}
                onClick={() => statusMutation.mutate()}
              >
                {statusMutation.isPending && (
                  <Loader2 className="mr-1.5 size-3.5 animate-spin" />
                )}
                Confirm
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* DLP Reopen / Close Dialog */}
        <Dialog open={dlpDialogOpen} onOpenChange={setDlpDialogOpen}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle className="text-base font-semibold">
                {dlpAction === "reopen"
                  ? "Reopen Project for DLP Remediation"
                  : "Close DLP Warranty Window"}
              </DialogTitle>
              <DialogDescription className="text-xs">
                {dlpAction === "reopen"
                  ? "Only DLP-marked quality records and warranty-cost Store MIR/DCs are allowed while reopened."
                  : "Validates zero open DLP punch items, zero unverified warranty DCs, and zero excess warranty site stock before storing an immutable snapshot."}
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-3 py-2">
              <Label className="text-xs font-semibold">
                {dlpAction === "reopen" ? "Reopen Reason *" : "Closure Notes (Optional)"}
              </Label>
              <Textarea
                rows={3}
                className="text-sm"
                placeholder={
                  dlpAction === "reopen"
                    ? "Describe defect / warranty remediation scope..."
                    : "Warranty sign-off remarks..."
                }
                value={dlpNotes}
                onChange={(e) => setDlpNotes(e.target.value)}
              />
            </div>
            <DialogFooter>
              <Button
                variant="outline"
                size="sm"
                className="h-9 text-xs"
                onClick={() => setDlpDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button
                size="sm"
                className="h-9 text-xs"
                disabled={
                  (dlpAction === "reopen" && dlpNotes.trim().length < 5) ||
                  dlpMutation.isPending
                }
                onClick={() => dlpMutation.mutate()}
              >
                {dlpMutation.isPending && (
                  <Loader2 className="mr-1.5 size-3.5 animate-spin" />
                )}
                {dlpAction === "reopen" ? "Reopen DLP" : "Close DLP"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Reject Site Return Dialog */}
        <Dialog
          open={Boolean(rejectReturnTarget)}
          onOpenChange={(open) => !open && setRejectReturnTarget(null)}
        >
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle className="text-base font-semibold">
                Reject Site Return — {rejectReturnTarget?.returnNumber}
              </DialogTitle>
              <DialogDescription className="text-xs">
                Stock will reverse from IN_TRANSIT_RETURN back to SITE stock at the project.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-3 py-2">
              <Label className="text-xs font-semibold">Rejection Reason *</Label>
              <Textarea
                rows={3}
                className="text-sm"
                placeholder="Explain physical mismatch or damaged items..."
                value={rejectReturnReason}
                onChange={(e) => setRejectReturnReason(e.target.value)}
              />
            </div>
            <DialogFooter>
              <Button
                variant="outline"
                size="sm"
                className="h-9 text-xs"
                onClick={() => setRejectReturnTarget(null)}
              >
                Cancel
              </Button>
              <Button
                size="sm"
                variant="destructive"
                className="h-9 text-xs"
                disabled={
                  rejectReturnReason.trim().length < 3 ||
                  rejectReturnMutation.isPending
                }
                onClick={() =>
                  rejectReturnTarget &&
                  rejectReturnMutation.mutate({
                    returnId: rejectReturnTarget.id,
                    reason: rejectReturnReason.trim(),
                  })
                }
              >
                Confirm Reject
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Transfer PM Sheet */}
        <Sheet open={transferPmOpen} onOpenChange={setTransferPmOpen}>
          <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-lg">
            <SheetHeader className="shrink-0 border-b px-6 py-4 pr-12">
              <SheetTitle className="text-base font-semibold">
                Transfer Project Manager
              </SheetTitle>
              <SheetDescription className="text-xs">
                Reassign primary project-manager accountability for {project.projectNumber}.
              </SheetDescription>
            </SheetHeader>
            <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
              <div className="rounded-md border border-border bg-muted/40 p-3 text-xs">
                <p className="font-medium text-foreground">Current Project Manager(s)</p>
                <p className="mt-0.5 text-muted-foreground">
                  {members
                    .filter((m) => m.role === "project_manager")
                    .map((m) => `${m.name} (${m.email})`)
                    .join(", ") || "None assigned"}
                </p>
                <p className="mt-2 text-muted-foreground">
                  Transferring promotes the selected employee to <span className="font-medium text-foreground">Project Manager</span> and records an audited handover entry.
                </p>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">New Project Manager *</Label>
                <SearchableSelect
                  value={newPmUserId}
                  onValueChange={setNewPmUserId}
                  placeholder="Select employee..."
                  searchPlaceholder="Search employee name or email..."
                  options={(eligibleQuery.data ?? []).map((u) => ({
                    value: u.id,
                    label: u.name,
                    meta: u.email,
                  }))}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Transfer Reason * (min 5 chars)</Label>
                <Textarea
                  rows={3}
                  className="text-sm"
                  placeholder="Reason for PM handover or reassignment..."
                  value={transferPmReason}
                  onChange={(e) => setTransferPmReason(e.target.value)}
                />
              </div>
            </div>
            <SheetFooter className="shrink-0 flex-row justify-end gap-2 border-t border-border bg-card px-6 py-3">
              <Button variant="outline" size="sm" className="h-9 text-xs" onClick={() => setTransferPmOpen(false)}>
                Cancel
              </Button>
              <Button
                size="sm"
                className="h-9 text-xs"
                disabled={!newPmUserId || transferPmReason.trim().length < 5 || transferPmMutation.isPending}
                onClick={() => transferPmMutation.mutate()}
              >
                Confirm Transfer
              </Button>
            </SheetFooter>
          </SheetContent>
        </Sheet>

        {/* Assign Review Delegate Sheet */}
        <Sheet open={delegatesOpen} onOpenChange={setDelegatesOpen}>
          <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-lg">
            <SheetHeader className="shrink-0 border-b px-6 py-4 pr-12">
              <SheetTitle className="text-base font-semibold">
                Assign Review Authority Delegate
              </SheetTitle>
              <SheetDescription className="text-xs">
                Grant time-bounded review delegation (maximum 30 days) scoped to {project.projectNumber}. Self-delegation is blocked.
              </SheetDescription>
            </SheetHeader>
            <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
              {canManageDelegates && (
                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold">Delegator *</Label>
                  <SearchableSelect
                    value={delegateDelegatorId || currentUser?.id || ""}
                    onValueChange={(nextDelegator) => {
                      setDelegateDelegatorId(nextDelegator);
                      if (delegateUserId === nextDelegator) setDelegateUserId("");
                    }}
                    placeholder="Select delegator..."
                    searchPlaceholder="Search delegator..."
                    options={(eligibleQuery.data ?? []).map((u) => ({
                      value: u.id,
                      label: u.name,
                      meta: u.email,
                    }))}
                  />
                </div>
              )}
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Delegate User *</Label>
                <SearchableSelect
                  value={delegateUserId}
                  onValueChange={setDelegateUserId}
                  placeholder="Select teammate..."
                  searchPlaceholder="Search teammate name or email..."
                  options={(eligibleQuery.data ?? [])
                    .filter((u) => u.id !== (delegateDelegatorId || currentUser?.id))
                    .map((u) => ({
                      value: u.id,
                      label: u.name,
                      meta: u.email,
                    }))}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Permission *</Label>
                <Select value={delegatePermission} onValueChange={setDelegatePermission}>
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="project.delay.review" className="text-xs">
                      Delay Review (project.delay.review)
                    </SelectItem>
                    <SelectItem value="project.daily_report.review" className="text-xs">
                      DPR Review (project.daily_report.review)
                    </SelectItem>
                    <SelectItem value="project.expense.review" className="text-xs">
                      Expense Review (project.expense.review)
                    </SelectItem>
                    <SelectItem value="project.task.manage" className="text-xs">
                      Task Management (project.task.manage)
                    </SelectItem>
                    <SelectItem value="project.quality.review" className="text-xs">
                      Quality Review (project.quality.review)
                    </SelectItem>
                    <SelectItem value="project.variation.review" className="text-xs">
                      Variation Tech Review (project.variation.review)
                    </SelectItem>
                    <SelectItem value="project.variation.approve" className="text-xs">
                      Variation Client Approval (project.variation.approve)
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold">Valid From *</Label>
                  <Input type="date" className="h-9 font-mono text-xs tabular-nums" value={delegateFrom} onChange={(e) => setDelegateFrom(e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold">Valid To * (&le; 30d)</Label>
                  <Input type="date" className="h-9 font-mono text-xs tabular-nums" value={delegateTo} onChange={(e) => setDelegateTo(e.target.value)} />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Reason (Optional)</Label>
                <Input className="h-9 text-xs" placeholder="Leave handover or temporary supervision..." value={delegateReason} onChange={(e) => setDelegateReason(e.target.value)} />
              </div>
            </div>
            <SheetFooter className="shrink-0 flex-row justify-end gap-2 border-t border-border bg-card px-6 py-3">
              <Button variant="outline" size="sm" className="h-9 text-xs" onClick={() => setDelegatesOpen(false)}>
                Cancel
              </Button>
              <Button
                size="sm"
                className="h-9 text-xs"
                disabled={!delegateUserId || createDelegateMutation.isPending}
                onClick={() => createDelegateMutation.mutate()}
              >
                {createDelegateMutation.isPending && <Loader2 className="mr-1.5 size-3.5 animate-spin" />}
                Assign Delegate
              </Button>
            </SheetFooter>
          </SheetContent>
        </Sheet>

        {/* Release Reserved Stock Dialog */}
        <Dialog open={releaseStockOpen} onOpenChange={setReleaseStockOpen}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle className="text-base font-semibold">
                Release Reserved Store Stock
              </DialogTitle>
              <DialogDescription className="text-xs">
                Frees MAIN warehouse reservations held by this on-hold project.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-2 py-2">
              <Label className="text-xs font-semibold">Release Reason * (min 5 chars)</Label>
              <Textarea rows={3} className="text-sm" value={releaseStockReason} onChange={(e) => setReleaseStockReason(e.target.value)} />
            </div>
            <DialogFooter>
              <Button variant="outline" size="sm" className="h-9 text-xs" onClick={() => setReleaseStockOpen(false)}>
                Cancel
              </Button>
              <Button
                size="sm"
                variant="destructive"
                className="h-9 text-xs"
                disabled={releaseStockReason.trim().length < 5 || releaseStockMutation.isPending}
                onClick={() => releaseStockMutation.mutate()}
              >
                Release Reservations
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Commercial Terms Sheet */}
        <Sheet open={termsOpen} onOpenChange={setTermsOpen}>
          <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-lg">
            <SheetHeader className="shrink-0 border-b px-6 py-4 pr-12">
              <SheetTitle className="text-base font-semibold">
                Contractual Terms &amp; LD / Retention
              </SheetTitle>
              <SheetDescription className="text-xs">
                Configure contractual completion date, liquidated damages, and retention %.
              </SheetDescription>
            </SheetHeader>
            <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5 text-xs">
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Contractual Completion Date</Label>
                <Input type="date" className="h-9 font-mono text-xs tabular-nums" value={termContractDate} onChange={(e) => setTermContractDate(e.target.value)} />
              </div>
              <label className="flex cursor-pointer items-center gap-2 rounded-md border border-border p-2.5">
                <Checkbox
                  checked={termLdEnabled}
                  onCheckedChange={(checked) => setTermLdEnabled(checked === true)}
                />
                <span>Enable Liquidated Damages (LD) Clause</span>
              </label>
              <div className="grid grid-cols-3 gap-2.5">
                <div className="space-y-1.5">
                  <Label className="text-xs">LD %/wk</Label>
                  <Input className="h-8 font-mono text-xs tabular-nums" value={termLdRate} onChange={(e) => setTermLdRate(e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs">LD Cap %</Label>
                  <Input className="h-8 font-mono text-xs tabular-nums" value={termLdCap} onChange={(e) => setTermLdCap(e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs">Retention %</Label>
                  <Input className="h-8 font-mono text-xs tabular-nums" value={termRetention} onChange={(e) => setTermRetention(e.target.value)} />
                </div>
              </div>
            </div>
            <SheetFooter className="shrink-0 flex-row justify-end gap-2 border-t border-border bg-card px-6 py-3">
              <Button variant="outline" size="sm" className="h-9 text-xs" onClick={() => setTermsOpen(false)}>
                Cancel
              </Button>
              <Button size="sm" className="h-9 text-xs" disabled={updateTermsMutation.isPending} onClick={() => updateTermsMutation.mutate()}>
                Save Terms
              </Button>
            </SheetFooter>
          </SheetContent>
        </Sheet>

        <ResolveDiscrepancyDialog
          target={resolveDiscrepancyTarget}
          onOpenChange={(open) => {
            if (!open) setResolveDiscrepancyTarget(null);
          }}
        />

        <CancellationSettlementSheet
          open={settlementSheetOpen}
          onOpenChange={setSettlementSheetOpen}
          projectId={project.id}
          projectNumber={project.projectNumber}
          expectedVersion={project.rowVersion}
        />

        <Dialog
          open={Boolean(pendingTabSwitch)}
          onOpenChange={(open) => {
            if (!open) setPendingTabSwitch(null);
          }}
        >
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Discard unsaved changes?</DialogTitle>
              <DialogDescription>
                You have unsaved edits on the current tab. Switching sections will discard unsaved draft inputs.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setPendingTabSwitch(null)}>
                Stay Here
              </Button>
              <Button
                variant="destructive"
                onClick={() => pendingTabSwitch && applyTabChange(pendingTabSwitch)}
              >
                Discard &amp; Switch
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <ConcurrencyConflictDialog
          open={conflictOpen}
          onOpenChange={setConflictOpen}
          isReloading={query.isFetching}
          onReload={async () => {
            await Promise.all([
              queryClient.invalidateQueries({ queryKey: projectQuery(projectId).queryKey }),
              queryClient.invalidateQueries({ queryKey: projectWorkspaceSummaryQuery(projectId).queryKey }),
            ]);
            setConflictOpen(false);
          }}
        />
      </main>
    </TooltipProvider>
  );
}
