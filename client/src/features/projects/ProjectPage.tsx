import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { motion } from "framer-motion";
import {
  ArrowLeft,
  CalendarDays,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FileCheck2,
  FileText,
  FolderOpen,
  Gauge,
  GitPullRequest,
  Image as ImageIcon,
  IndianRupee,
  ListTodo,
  Loader2,
  Receipt,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Truck,
  UserPlus,
  Users,
  Wrench,
} from "lucide-react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { currentUserQuery } from "@/api/auth";
import { getApiErrorMessage } from "@/api/client";
import { projectDocumentsTreeQuery } from "@/api/platform";
import { ConnectedDocumentFolderBrowser } from "@/components/DocumentFolderBrowser";
import {
  createSiteReturn,
  deliveryChallanPdfUrl,
  deliveryChallanPodPhotoUrl,
  deliveryChallansQuery,
  siteReturnsQuery,
  stockBalancesQuery,
  verifyPod,
  warehousesQuery,
  type DeliveryChallan,
} from "@/api/inventory";
import {
  addProjectMember,
  eligibleProjectMembersQuery,
  projectQuery,
  removeProjectMember,
} from "@/api/projects";
import { StatusBadge } from "@/components/data-table/StatusBadge";
import { MutationRetryAlert } from "@/components/feedback/MutationRetryAlert";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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
import { TRANSITION_FAST } from "@/lib/motion";
import { cn } from "@/lib/utils";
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
import { SEMANTIC_BADGE_CLASSES } from "./projectBadgeStyles";

const PROJECT_TABS = [
  { value: "overview", label: "Overview", icon: FileCheck2 },
  { value: "materials", label: "Materials", icon: Truck },
  { value: "tasks", label: "Tasks", icon: ListTodo },
  { value: "dpr", label: "DPR", icon: FileText },
  { value: "delays", label: "Delays", icon: Clock },
  { value: "variations", label: "Variations", icon: GitPullRequest },
  { value: "expenses", label: "Expenses", icon: Receipt },
  { value: "inspections", label: "Inspections", icon: ClipboardCheck },
  { value: "tests", label: "Tests", icon: Gauge },
  { value: "snags", label: "Punch List", icon: Wrench },
  { value: "handover", label: "Handover", icon: ShieldCheck },
  { value: "documents", label: "Documents", icon: FolderOpen },
  {
    value: "finance",
    label: "Finance",
    icon: IndianRupee,
    requiresFinance: true,
  },
] as const;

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
  const canViewFinance =
    perms.includes("system.access.all") ||
    perms.some((p) => p.startsWith("finance."));

  const rawTab = searchParams.get("tab") || "overview";
  const currentTab =
    rawTab === "finance" && !canViewFinance ? "overview" : rawTab;

  // Team member dialog states
  const [addMemberOpen, setAddMemberOpen] = useState(false);
  const [selectedUserId, setSelectedUserId] = useState("");
  const [selectedRole, setSelectedRole] = useState("member");
  const [memberToRemove, setMemberToRemove] = useState<{
    userId: string;
    name: string;
  } | null>(null);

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

  const query = useQuery(projectQuery(projectId));
  const eligibleQuery = useQuery(
    eligibleProjectMembersQuery(projectId, addMemberOpen),
  );
  const challansQuery = useQuery({
    ...deliveryChallansQuery({ projectId }),
    enabled: Boolean(projectId) && currentTab === "materials",
  });
  const returnsQuery = useQuery({
    ...siteReturnsQuery({ projectId }),
    enabled: Boolean(projectId) && currentTab === "materials",
  });
  const warehouses = useQuery({
    ...warehousesQuery(false),
    enabled: returnSheetOpen,
  });
  const siteBalancesQuery = useQuery({
    ...stockBalancesQuery({ warehouseId: returnWarehouseId || undefined }),
    enabled: Boolean(returnSheetOpen && returnWarehouseId),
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
      queryClient.invalidateQueries({ queryKey: ["inventory", "balances"] });
      queryClient.invalidateQueries({
        queryKey: ["inventory", "material-issue-requests"],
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
        `Site return ${ret.returnNumber} submitted to Store for acceptance`,
      );
      setReturnSheetOpen(false);
      setReturnReason("");
      setReturnQtyByKey({});
      queryClient.invalidateQueries({
        queryKey: ["inventory", "site-returns"],
      });
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, "Failed to submit site return"));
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
    mutationFn: (userId: string) => removeProjectMember(projectId!, userId),
    onSuccess: () => {
      toast.success("Team member removed");
      setMemberToRemove(null);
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

  if (query.isPending) {
    return (
      <main className="mx-auto max-w-6xl space-y-5 p-6">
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

  const handleTabChange = (value: string) => {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set("tab", value);
        return next;
      },
      { replace: true },
    );
  };

  return (
    <TooltipProvider delayDuration={150}>
      <main className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6 lg:p-8">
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
            </div>
            <div className="flex flex-wrap gap-2">
              <StatusBadge status={project.status} />
              <StatusBadge status={project.commercialState} />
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

        {/* Execution Workspace Tabs (Single-Row Scrollable Underline Bar) */}
        <Tabs
          value={currentTab}
          onValueChange={handleTabChange}
          className="space-y-5"
        >
          <div className="overflow-x-auto border-b">
            <TabsList className="h-10 w-max justify-start gap-1 rounded-none bg-transparent p-0">
              {PROJECT_TABS.filter((tab) => {
                if (!("requiresFinance" in tab && tab.requiresFinance)) {
                  return true;
                }
                return canViewFinance;
              }).map((tab) => {
                const Icon = tab.icon;
                const isActive = currentTab === tab.value;
                return (
                  <TabsTrigger
                    key={tab.value}
                    value={tab.value}
                    className="relative h-10 rounded-none border-b-2 border-transparent bg-transparent px-3 py-2 text-xs font-medium text-muted-foreground shadow-none transition-colors hover:text-foreground data-[state=active]:bg-transparent data-[state=active]:text-foreground data-[state=active]:shadow-none"
                  >
                    <Icon className="size-3.5" />
                    <span>{tab.label}</span>
                    {isActive && (
                      <motion.span
                        layoutId="project-active-tab-indicator"
                        transition={TRANSITION_FAST}
                        className="absolute inset-x-0 -bottom-0.5 h-0.5 bg-primary"
                      />
                    )}
                  </TabsTrigger>
                );
              })}
            </TabsList>
          </div>

          {/* Tab 1: Overview */}
          <TabsContent value="overview" className="space-y-6">
            <motion.div
              key="tab-overview"
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={TRANSITION_FAST}
              className="space-y-6"
            >
              <div className="grid gap-4 md:grid-cols-3">
                <Card>
                  <CardHeader className="pb-2">
                    <CardDescription className="text-xs">
                      Started
                    </CardDescription>
                    <CardTitle className="flex items-center gap-2 font-mono text-base tabular-nums">
                      <CalendarDays className="size-4 text-muted-foreground" />
                      {new Date(
                        `${project.startDate}T00:00:00`,
                      ).toLocaleDateString()}
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="text-xs text-muted-foreground">
                    {project.startReason}
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader className="pb-2">
                    <CardDescription className="text-xs">
                      Target completion
                    </CardDescription>
                    <CardTitle className="font-mono text-base tabular-nums">
                      {new Date(
                        `${project.targetCompletionDate}T00:00:00`,
                      ).toLocaleDateString()}
                    </CardTitle>
                  </CardHeader>
                </Card>

                <Card>
                  <CardHeader className="pb-2">
                    <CardDescription className="text-xs">
                      Commercial baseline
                    </CardDescription>
                    <CardTitle className="font-mono text-base tabular-nums">
                      {commercialBaseline
                        ? `Quotation R${commercialBaseline.quotationRevisionNumber}`
                        : "Not yet accepted"}
                    </CardTitle>
                  </CardHeader>
                  {commercialBaseline && (
                    <CardContent className="space-y-2 text-xs text-muted-foreground">
                      <p className="tabular-nums">
                        Accepted{" "}
                        {new Date(
                          commercialBaseline.acceptedAt,
                        ).toLocaleString()}
                      </p>
                      <div className="space-y-1 text-xs">
                        <div className="flex items-center justify-between">
                          <span>Original Contract</span>
                          <span className="font-mono font-medium text-foreground tabular-nums">
                            ₹
                            {Number(
                              commercialBaseline.originalContractValue ||
                                commercialBaseline.quotationGrandTotal ||
                                0,
                            ).toLocaleString("en-IN", {
                              minimumFractionDigits: 2,
                            })}
                          </span>
                        </div>
                        {Number(commercialBaseline.variationCostDelta || 0) !==
                          0 && (
                          <>
                            <div className="flex items-center justify-between text-amber-600 dark:text-amber-400">
                              <span>Variation Delta</span>
                              <span className="font-mono font-medium tabular-nums">
                                {Number(
                                  commercialBaseline.variationCostDelta,
                                ) >= 0
                                  ? "+"
                                  : ""}
                                ₹
                                {Number(
                                  commercialBaseline.variationCostDelta,
                                ).toLocaleString("en-IN", {
                                  minimumFractionDigits: 2,
                                })}
                              </span>
                            </div>
                            <div className="flex items-center justify-between border-t pt-1 font-semibold text-foreground">
                              <span>Revised Value</span>
                              <span className="font-mono tabular-nums">
                                ₹
                                {Number(
                                  commercialBaseline.revisedContractValue ||
                                    commercialBaseline.originalContractValue ||
                                    0,
                                ).toLocaleString("en-IN", {
                                  minimumFractionDigits: 2,
                                })}
                              </span>
                            </div>
                          </>
                        )}
                      </div>
                      {(perms.includes("system.access.all") ||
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
                    </CardContent>
                  )}
                </Card>
              </div>

              <div className="grid gap-4 lg:grid-cols-2">
                <Card>
                  <CardHeader className="pb-3">
                    <CardTitle className="flex items-center gap-2 text-base">
                      <FileCheck2 className="size-4 text-primary" />
                      Design baseline
                    </CardTitle>
                    <CardDescription className="text-xs">
                      Immutable technical authority used to start this project.
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    {designBaseline ? (
                      <div className="space-y-2 text-xs sm:text-sm">
                        <p className="font-medium">
                          <span className="font-mono">
                            R{designBaseline.designRevisionNumber}
                          </span>{" "}
                          · {designBaseline.designTitle}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          Customer evidence: {designBaseline.customerEvidence}
                        </p>
                        <Badge
                          variant="outline"
                          className={cn(
                            "text-[11px]",
                            designBaseline.boqRevisionId
                              ? SEMANTIC_BADGE_CLASSES.success
                              : SEMANTIC_BADGE_CLASSES.neutral,
                          )}
                        >
                          {designBaseline.boqRevisionId
                            ? "Approved BOQ linked"
                            : "No BOQ required at start"}
                        </Badge>
                      </div>
                    ) : (
                      <Alert variant="destructive">
                        <AlertDescription className="text-xs">
                          Design baseline is unavailable.
                        </AlertDescription>
                      </Alert>
                    )}
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader className="pb-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <CardTitle className="flex items-center gap-2 text-base">
                          <Users className="size-4 text-primary" />
                          Assigned team
                        </CardTitle>
                        <CardDescription className="text-xs">
                          Only explicit members can open this project.
                        </CardDescription>
                      </div>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 gap-1.5 text-xs"
                        onClick={() => setAddMemberOpen(true)}
                      >
                        <UserPlus className="size-3.5" />
                        Add Member
                      </Button>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-2.5">
                    {members.map((member) => (
                      <div
                        className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5"
                        key={member.userId}
                      >
                        <div className="min-w-0">
                          <p className="truncate text-xs font-medium sm:text-sm">
                            {member.name}
                          </p>
                          <p className="truncate text-[11px] text-muted-foreground">
                            {member.email}
                          </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          <Badge
                            variant="outline"
                            className={cn(
                              "text-[11px] capitalize",
                              SEMANTIC_BADGE_CLASSES.neutral,
                            )}
                          >
                            {member.role.replaceAll("_", " ")}
                          </Badge>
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
                              <TooltipContent>
                                Remove {member.name}
                              </TooltipContent>
                            </Tooltip>
                          )}
                        </div>
                      </div>
                    ))}
                  </CardContent>
                </Card>
              </div>
            </motion.div>
          </TabsContent>

          {/* Tab 2: Milestones & Tasks */}
          <TabsContent value="tasks">
            <MilestonesTasksTab projectId={projectId!} members={members} />
          </TabsContent>

          {/* Tab 3: Daily Progress Reports */}
          <TabsContent value="dpr">
            <DailyProgressReportsTab projectId={projectId!} />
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

          {/* Tab 11: Materials & Deliveries (Site POD & Returns) */}
          <TabsContent value="materials" className="space-y-6">
            <motion.div
              key="tab-materials"
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={TRANSITION_FAST}
              className="space-y-6"
            >
              <Card className="overflow-hidden">
                <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 border-b bg-muted/20 px-4 py-3">
                  <div>
                    <CardTitle className="flex items-center gap-2 text-sm font-semibold">
                      <Truck className="size-4 text-primary" />
                      Incoming Delivery Challans (POD)
                    </CardTitle>
                    <CardDescription className="text-xs">
                      Verify material delivered from Store against physical
                      signed Delivery Challans.
                    </CardDescription>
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
                </CardHeader>
                <CardContent className="p-0">
                  <div className="overflow-x-auto">
                    <Table>
                      <TableHeader className="bg-muted/40">
                        <TableRow>
                          <TableHead className="text-xs">DC #</TableHead>
                          <TableHead className="text-xs">MIR #</TableHead>
                          <TableHead className="text-xs">Warehouse</TableHead>
                          <TableHead className="text-xs">Status</TableHead>
                          <TableHead className="text-xs">
                            Dispatched By
                          </TableHead>
                          <TableHead className="text-xs">
                            Dispatched At
                          </TableHead>
                          <TableHead className="text-xs">Verified At</TableHead>
                          <TableHead className="text-right text-xs">
                            Action
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {challansQuery.isPending ? (
                          Array.from({ length: 3 }, (_, idx) => (
                            <TableRow key={idx}>
                              <TableCell colSpan={8} className="py-2.5">
                                <Skeleton className="h-5 w-full" />
                              </TableCell>
                            </TableRow>
                          ))
                        ) : (challansQuery.data ?? []).length === 0 ? (
                          <TableRow>
                            <TableCell
                              colSpan={8}
                              className="py-10 text-center text-xs text-muted-foreground"
                            >
                              <Truck className="mx-auto mb-2 size-6 opacity-40" />
                              No delivery challans dispatched for this project
                              yet.
                            </TableCell>
                          </TableRow>
                        ) : (
                          (challansQuery.data ?? []).map((dc) => (
                            <TableRow
                              key={dc.id}
                              className="transition-colors duration-150 hover:bg-muted/30"
                            >
                              <TableCell className="py-2.5 font-mono text-xs font-semibold tabular-nums">
                                {dc.dcNumber}
                              </TableCell>
                              <TableCell className="py-2.5 font-mono text-xs tabular-nums">
                                {dc.mirNumber}
                              </TableCell>
                              <TableCell className="py-2.5 text-xs">
                                {dc.warehouseName}
                              </TableCell>
                              <TableCell className="py-2.5">
                                <Badge
                                  variant="outline"
                                  className={cn(
                                    "px-2 py-0.5 text-[11px] font-medium capitalize",
                                    dcToneClasses[dc.status] ??
                                      SEMANTIC_BADGE_CLASSES.neutral,
                                  )}
                                >
                                  {dc.status.replace(/_/g, " ")}
                                </Badge>
                              </TableCell>
                              <TableCell className="py-2.5 text-xs text-muted-foreground">
                                {dc.dispatchedByUserName}
                              </TableCell>
                              <TableCell className="py-2.5 font-mono text-xs text-muted-foreground tabular-nums">
                                {new Date(dc.dispatchedAt).toLocaleDateString(
                                  "en-IN",
                                )}
                              </TableCell>
                              <TableCell className="py-2.5 font-mono text-xs text-muted-foreground tabular-nums">
                                {dc.verifiedAt
                                  ? new Date(dc.verifiedAt).toLocaleDateString(
                                      "en-IN",
                                    )
                                  : "—"}
                              </TableCell>
                              <TableCell className="py-2.5 text-right">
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
                                      perms.includes(
                                        "inventory.pod.verify",
                                      )) && (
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
                                              verifiedReceivedQty:
                                                l.dispatchedQty,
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
                                </div>
                              </TableCell>
                            </TableRow>
                          ))
                        )}
                      </TableBody>
                    </Table>
                  </div>
                </CardContent>
              </Card>

              {(returnsQuery.data ?? []).length > 0 && (
                <Card className="overflow-hidden">
                  <CardHeader className="border-b bg-muted/20 px-4 py-3">
                    <CardTitle className="flex items-center gap-2 text-sm font-semibold">
                      <RotateCcw className="size-4 text-primary" />
                      Site-to-Store Return Challans
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="p-0">
                    <div className="overflow-x-auto">
                      <Table>
                        <TableHeader className="bg-muted/40">
                          <TableRow>
                            <TableHead className="text-xs">Return #</TableHead>
                            <TableHead className="text-xs">Warehouse</TableHead>
                            <TableHead className="text-xs">Reason</TableHead>
                            <TableHead className="text-xs">Lines</TableHead>
                            <TableHead className="text-xs">Status</TableHead>
                            <TableHead className="text-xs">Date</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {(returnsQuery.data ?? []).map((ret) => (
                            <TableRow
                              key={ret.id}
                              className="transition-colors duration-150 hover:bg-muted/30"
                            >
                              <TableCell className="py-2.5 font-mono text-xs font-semibold tabular-nums">
                                {ret.returnNumber}
                              </TableCell>
                              <TableCell className="py-2.5 text-xs">
                                {ret.warehouseName}
                              </TableCell>
                              <TableCell className="py-2.5 text-xs">
                                {ret.reason}
                              </TableCell>
                              <TableCell className="py-2.5 font-mono text-xs tabular-nums">
                                {ret.lines
                                  .map(
                                    (l) =>
                                      `${l.itemCode}: ${Number(l.quantity).toFixed(2)} ${l.unitSymbol}`,
                                  )
                                  .join(", ")}
                              </TableCell>
                              <TableCell className="py-2.5">
                                <Badge
                                  variant="outline"
                                  className={cn(
                                    "px-2 py-0.5 text-[11px] font-medium capitalize",
                                    returnToneClasses[ret.status] ??
                                      SEMANTIC_BADGE_CLASSES.neutral,
                                  )}
                                >
                                  {ret.status.replace(/_/g, " ")}
                                </Badge>
                              </TableCell>
                              <TableCell className="py-2.5 font-mono text-xs text-muted-foreground tabular-nums">
                                {new Date(ret.submittedAt).toLocaleDateString(
                                  "en-IN",
                                )}
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  </CardContent>
                </Card>
              )}
            </motion.div>
          </TabsContent>

          {/* Tab 11.5: Documents */}
          <TabsContent value="documents">
            <ConnectedDocumentFolderBrowser
              queryOptionsFn={projectDocumentsTreeQuery(
                project.id,
                currentTab === "documents",
              )}
              title="Project Document Repository"
              description="Permission-scoped project attachments and immutable PDFs organized by module folder."
            />
          </TabsContent>

          {/* Tab 12: Finance (RBAC-Gated) */}
          {canViewFinance && (
            <TabsContent value="finance">
              <ProjectFinanceTab projectId={project.id} />
            </TabsContent>
          )}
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
                  <p className="text-[11px] text-destructive">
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
                            <p className="text-[11px] text-muted-foreground">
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
                        <p className="text-[11px] text-destructive">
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
                <Select
                  value={returnWarehouseId}
                  onValueChange={setReturnWarehouseId}
                >
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue placeholder="Select warehouse..." />
                  </SelectTrigger>
                  <SelectContent>
                    {(warehouses.data ?? []).map((wh) => (
                      <SelectItem key={wh.id} value={wh.id} className="text-xs">
                        {wh.code} - {wh.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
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
                <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Site Stock Available to Return
                </p>
                {(siteBalancesQuery.data ?? []).filter(
                  (b) =>
                    b.locationType === "site" &&
                    b.projectId === projectId &&
                    Number(b.quantityOnHand) > 0,
                ).length === 0 ? (
                  <p className="py-3 text-xs text-muted-foreground">
                    No verified material currently held at this project site
                    location.
                  </p>
                ) : (
                  (siteBalancesQuery.data ?? [])
                    .filter(
                      (b) =>
                        b.locationType === "site" &&
                        b.projectId === projectId &&
                        Number(b.quantityOnHand) > 0,
                    )
                    .map((b) => {
                      const key = `${b.itemId}:${b.brandOfferingId ?? ""}`;
                      return (
                        <div
                          key={b.id}
                          className="flex items-center justify-between gap-3 rounded-lg border p-3"
                        >
                          <div>
                            <p className="font-mono text-xs font-semibold">
                              {b.itemCode}
                            </p>
                            <p className="text-xs font-medium">{b.itemName}</p>
                            <p className="text-[11px] text-muted-foreground tabular-nums">
                              {b.brandName ?? "Generic"} · At site:{" "}
                              <span className="font-mono">
                                {Number(b.quantityOnHand).toFixed(2)}{" "}
                                {b.unitSymbol}
                              </span>
                            </p>
                          </div>
                          <Input
                            type="number"
                            min="0"
                            max={b.quantityOnHand}
                            step="0.0001"
                            placeholder="0"
                            className="h-8 w-28 text-right font-mono text-xs tabular-nums"
                            value={returnQtyByKey[key] ?? ""}
                            onChange={(e) =>
                              setReturnQtyByKey((prev) => ({
                                ...prev,
                                [key]: e.target.value,
                              }))
                            }
                          />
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
                      b.locationType === "site" &&
                      b.projectId === projectId &&
                      Number(b.quantityOnHand) > 0,
                  );
                  const lines = siteRows
                    .map((b) => {
                      const key = `${b.itemId}:${b.brandOfferingId ?? ""}`;
                      const qty = Number(returnQtyByKey[key] ?? "0");
                      if (qty <= 0) return null;
                      return {
                        itemId: b.itemId,
                        brandOfferingId: b.brandOfferingId,
                        quantity: qty.toFixed(4),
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

        {/* Add Team Member Dialog */}
        <Dialog open={addMemberOpen} onOpenChange={setAddMemberOpen}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle className="text-base font-semibold">
                Add Team Member
              </DialogTitle>
              <DialogDescription className="text-xs">
                Select an active company employee to add to this project.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-4 py-2">
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Employee *</Label>
                <Select
                  value={selectedUserId}
                  onValueChange={setSelectedUserId}
                >
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue placeholder="Select active employee" />
                  </SelectTrigger>
                  <SelectContent>
                    {!eligibleQuery.data || eligibleQuery.data.length === 0 ? (
                      <SelectItem value="none" disabled className="text-xs">
                        No other eligible employees found
                      </SelectItem>
                    ) : (
                      eligibleQuery.data.map((emp) => (
                        <SelectItem
                          key={emp.id}
                          value={emp.id}
                          className="text-xs"
                        >
                          {emp.name} ({emp.email})
                        </SelectItem>
                      ))
                    )}
                  </SelectContent>
                </Select>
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

            <DialogFooter>
              <Button
                variant="outline"
                size="sm"
                className="h-9 text-xs"
                onClick={() => setAddMemberOpen(false)}
              >
                Cancel
              </Button>
              <Button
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
                {addMemberMutation.isPending ? "Adding..." : "Add to Team"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Confirm Remove Member Dialog */}
        <Dialog
          open={Boolean(memberToRemove)}
          onOpenChange={(open) => !open && setMemberToRemove(null)}
        >
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle className="text-base font-semibold">
                Remove Team Member
              </DialogTitle>
              <DialogDescription className="text-xs">
                Remove {memberToRemove?.name} from this project? They will
                immediately lose assigned access to this project workspace.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-9 text-xs"
                onClick={() => setMemberToRemove(null)}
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
                    removeMemberMutation.mutate(memberToRemove.userId);
                  }
                }}
              >
                {removeMemberMutation.isPending && (
                  <Loader2 className="mr-1.5 size-3.5 animate-spin" />
                )}
                {removeMemberMutation.isPending
                  ? "Removing..."
                  : "Remove Member"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </main>
    </TooltipProvider>
  );
}
