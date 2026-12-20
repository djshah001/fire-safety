import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Clock,
  Layers,
  Loader2,
  Lock,
  Plus,
  Trash2,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { getApiErrorMessage, isStaleVersionError } from '@/api/client';
import {
  applyPacksToProject,
  createProjectMilestone,
  createProjectTask,
  previewProjectPacks,
  projectMilestonesQuery,
  projectPaymentScheduleQuery,
  projectTasksQuery,
  removePackFromProject,
  reorderProjectMilestones,
  reviewCompleteMilestone,
  systemPacksQuery,
  updateProjectTask,
  type MilestoneStatus,
  type ProjectMilestone,
  type ProjectTask,
  type TaskStatus,
} from '@/api/execution';
import { ConcurrencyConflictDialog } from '@/components/feedback/ConcurrencyConflictDialog';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { SearchableSelect } from '@/components/ui/searchable-select';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import {
  SEMANTIC_BADGE_CLASSES,
  SEMANTIC_DOT_CLASSES,
  type SemanticTone,
} from '../projectBadgeStyles';

const milestoneStatusBadges: Record<
  MilestoneStatus,
  { label: string; tone: SemanticTone }
> = {
  pending: { label: 'Pending', tone: 'neutral' },
  in_progress: { label: 'In Progress', tone: 'progress' },
  completed: { label: 'Completed', tone: 'success' },
  delayed: { label: 'Delayed', tone: 'danger' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
};

const taskStatusBadges: Record<
  TaskStatus,
  { label: string; tone: SemanticTone }
> = {
  not_started: { label: 'Not Started', tone: 'neutral' },
  in_progress: { label: 'In Progress', tone: 'progress' },
  completed: { label: 'Completed', tone: 'success' },
  blocked: { label: 'Blocked', tone: 'danger' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
};

const PROGRESS_PRESETS = [0, 25, 50, 75, 100] as const;

export function MilestonesTasksTab({
  projectId,
  members,
}: {
  projectId: string;
  members: Array<{ userId: string; name: string }>;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const milestonesQuery = useQuery(projectMilestonesQuery(projectId));
  const tasksQuery = useQuery(projectTasksQuery(projectId));
  const packsQuery = useQuery(systemPacksQuery());
  const paymentScheduleQuery = useQuery(projectPaymentScheduleQuery(projectId));

  // Sheet states
  const [milestoneSheetOpen, setMilestoneSheetOpen] = useState(false);
  const [applyPackSheetOpen, setApplyPackSheetOpen] = useState(false);
  const [packIdsToApply, setPackIdsToApply] = useState<string[]>([]);
  const [packAnchorDate, setPackAnchorDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [packPaceFactor, setPackPaceFactor] = useState<number>(1.0);
  const [taskSheetOpen, setTaskSheetOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<ProjectTask | null>(null);
  const [conflictOpen, setConflictOpen] = useState(false);

  // Form states - Milestone
  const [msName, setMsName] = useState('');
  const [msDescription, setMsDescription] = useState('');
  const [msTargetDate, setMsTargetDate] = useState('');
  const [msBillingPercentage, setMsBillingPercentage] = useState('0');

  // Form states - Unified Task Create / Inspector Sheet
  const [taskMilestoneId, setTaskMilestoneId] = useState<string>('none');
  const [taskDependsOnId, setTaskDependsOnId] = useState<string>('none');
  const [taskTitle, setTaskTitle] = useState('');
  const [taskDescription, setTaskDescription] = useState('');
  const [taskAssigneeId, setTaskAssigneeId] = useState<string>('none');
  const [taskPlannedStart, setTaskPlannedStart] = useState('');
  const [taskPlannedEnd, setTaskPlannedEnd] = useState('');
  const [taskActualStart, setTaskActualStart] = useState('');
  const [taskActualEnd, setTaskActualEnd] = useState('');
  const [taskWeightage, setTaskWeightage] = useState('1.0');
  const [taskPlannedQty, setTaskPlannedQty] = useState('');
  const [taskActualQty, setTaskActualQty] = useState('0');
  const [taskUnit, setTaskUnit] = useState('');
  const [taskProgressPct, setTaskProgressPct] = useState(0);
  const [taskStatus, setTaskStatus] = useState<TaskStatus>('not_started');
  const [taskBlockedReason, setTaskBlockedReason] = useState('');

  const createMilestoneMutation = useMutation({
    mutationFn: (input: {
      name: string;
      description?: string;
      targetDate: string;
      billingPercentage: number;
    }) => createProjectMilestone(projectId, input),
    onSuccess: () => {
      toast.success('Milestone created');
      setMilestoneSheetOpen(false);
      setMsName('');
      setMsDescription('');
      setMsTargetDate('');
      setMsBillingPercentage('0');
      queryClient.invalidateQueries({
        queryKey: ['projects', projectId, 'milestones'],
      });
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, 'Failed to create milestone'));
    },
  });

  const reorderMilestonesMutation = useMutation({
    mutationFn: (orderedIds: string[]) =>
      reorderProjectMilestones(projectId, orderedIds),
    onSuccess: () => {
      toast.success('Milestone sequence updated');
      queryClient.invalidateQueries({
        queryKey: ['projects', projectId, 'milestones'],
      });
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, 'Failed to reorder milestones'));
    },
  });

  const reviewCompleteMilestoneMutation = useMutation({
    mutationFn: (ms: ProjectMilestone) =>
      reviewCompleteMilestone(projectId, ms.id, {
        expectedVersion: ms.rowVersion,
      }),
    onSuccess: (ms) => {
      toast.success(`${ms.milestoneNumber} marked complete`);
      queryClient.invalidateQueries({
        queryKey: ['projects', projectId, 'milestones'],
      });
      queryClient.invalidateQueries({
        queryKey: ['projects', projectId, 'pnl'],
      });
      queryClient.invalidateQueries({
        queryKey: ['projects', projectId, 'workspace-summary'],
      });
    },
    onError: (err) => {
      if (isStaleVersionError(err)) {
        setConflictOpen(true);
        return;
      }
      toast.error(getApiErrorMessage(err, 'Failed to complete milestone'));
    },
  });

  const createTaskMutation = useMutation({
    mutationFn: (input: Parameters<typeof createProjectTask>[1]) =>
      createProjectTask(projectId, input),
    onSuccess: () => {
      toast.success('Execution task created');
      setTaskSheetOpen(false);
      setEditingTask(null);
      queryClient.invalidateQueries({
        queryKey: ['projects', projectId, 'tasks'],
      });
      queryClient.invalidateQueries({
        queryKey: ['projects', projectId, 'workspace-summary'],
      });
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, 'Failed to create execution task'));
    },
  });

  const updateTaskMutation = useMutation({
    mutationFn: (input: {
      taskId: string;
      patch: Parameters<typeof updateProjectTask>[2];
    }) => updateProjectTask(projectId, input.taskId, input.patch),
    onSuccess: () => {
      toast.success('Execution task updated');
      setTaskSheetOpen(false);
      setEditingTask(null);
      queryClient.invalidateQueries({
        queryKey: ['projects', projectId, 'tasks'],
      });
      queryClient.invalidateQueries({
        queryKey: ['projects', projectId, 'milestones'],
      });
      queryClient.invalidateQueries({
        queryKey: ['projects', projectId, 'workspace-summary'],
      });
    },
    onError: (err) => {
      if (isStaleVersionError(err)) {
        setTaskSheetOpen(false);
        setConflictOpen(true);
        return;
      }
      toast.error(getApiErrorMessage(err, 'Failed to update task'));
    },
  });

  const corePackIds = new Set(
    (packsQuery.data ?? []).filter((p) => p.isCore).map((p) => p.id),
  );
  const appliedPackIds = new Set(
    (milestonesQuery.data ?? [])
      .map((m) => m.sourcePackId)
      .filter((id): id is string => Boolean(id)),
  );
  const unappliedNonCorePacks = (packsQuery.data ?? []).filter(
    (p) => !p.isCore && !appliedPackIds.has(p.id),
  );

  const packPreviewQuery = useQuery({
    queryKey: ['projects', projectId, 'pack-preview', packIdsToApply, packAnchorDate, packPaceFactor] as const,
    enabled:
      applyPackSheetOpen &&
      packIdsToApply.length > 0 &&
      /^\d{4}-\d{2}-\d{2}$/.test(packAnchorDate),
    queryFn: () =>
      previewProjectPacks(projectId, {
        packIds: packIdsToApply,
        anchorStartDate: packAnchorDate,
        paceFactor: packPaceFactor,
      }),
  });

  const applyPacksMutation = useMutation({
    mutationFn: () =>
      applyPacksToProject(projectId, {
        packIds: packIdsToApply,
        anchorStartDate: packAnchorDate,
        paceFactor: packPaceFactor,
        idempotencyKey: `apply-packs-${projectId}-${packIdsToApply.join(',')}-${packAnchorDate}-${packPaceFactor}`,
      }),
    onSuccess: () => {
      toast.success('System pack(s) applied to project');
      setApplyPackSheetOpen(false);
      setPackIdsToApply([]);
      queryClient.invalidateQueries({ queryKey: ['projects', projectId] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err, 'Failed to apply system packs')),
  });

  const removePackMutation = useMutation({
    mutationFn: (packId: string) => removePackFromProject(projectId, packId),
    onSuccess: (res) => {
      toast.success(`Removed pack ${res.removedPackCode} (${res.removedTaskCount} tasks cleared)`);
      queryClient.invalidateQueries({ queryKey: ['projects', projectId] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err, 'Cannot remove system pack')),
  });

  const openCreateTaskSheet = () => {
    setEditingTask(null);
    setTaskTitle('');
    setTaskDescription('');
    setTaskMilestoneId('none');
    setTaskDependsOnId('none');
    setTaskAssigneeId('none');
    setTaskPlannedStart('');
    setTaskPlannedEnd('');
    setTaskActualStart('');
    setTaskActualEnd('');
    setTaskWeightage('1.0');
    setTaskPlannedQty('');
    setTaskActualQty('0');
    setTaskUnit('');
    setTaskProgressPct(0);
    setTaskStatus('not_started');
    setTaskBlockedReason('');
    setTaskSheetOpen(true);
  };

  const openEditTaskSheet = (task: ProjectTask) => {
    setEditingTask(task);
    setTaskTitle(task.title);
    setTaskDescription(task.description ?? '');
    setTaskMilestoneId(task.milestoneId ?? 'none');
    setTaskDependsOnId(task.dependsOnTaskId ?? 'none');
    setTaskAssigneeId(task.assignedUserId ?? 'none');
    setTaskPlannedStart(task.plannedStartDate);
    setTaskPlannedEnd(task.plannedEndDate);
    setTaskActualStart(task.actualStartDate ?? '');
    setTaskActualEnd(task.actualEndDate ?? '');
    setTaskWeightage(task.weightage ?? '1.0');
    setTaskPlannedQty(task.plannedQuantity ?? '');
    setTaskActualQty(task.actualQuantity ?? '0');
    setTaskUnit(task.unitSymbol ?? '');
    setTaskProgressPct(task.progressPercentage);
    setTaskStatus(task.status);
    setTaskBlockedReason(task.blockedReason ?? '');
    setTaskSheetOpen(true);
  };

  const milestones: ProjectMilestone[] = milestonesQuery.data || [];
  const tasksData = tasksQuery.data;
  const tasks: ProjectTask[] = tasksData?.tasks || [];
  const overallProgress = tasksData?.overallProgress ?? 0;

  const milestoneOptions = [
    { value: 'none', label: 'No milestone' },
    ...milestones.map((ms) => ({
      value: ms.id,
      label: `${ms.milestoneNumber} — ${ms.name}`,
      meta: `Target ${ms.targetDate}`,
    })),
  ];

  const predecessorOptions = [
    { value: 'none', label: 'No dependency' },
    ...tasks
      .filter((t) => t.id !== editingTask?.id)
      .map((t) => ({
        value: t.id,
        label: `${t.taskNumber} — ${t.title}`,
        meta: `${t.plannedStartDate} → ${t.plannedEndDate}`,
      })),
  ];

  const memberOptions = [
    { value: 'none', label: 'Unassigned' },
    ...members.map((m) => ({
      value: m.userId,
      label: m.name,
    })),
  ];

  const handleSaveTask = () => {
    if (!editingTask) {
      createTaskMutation.mutate({
        milestoneId: taskMilestoneId !== 'none' ? taskMilestoneId : null,
        dependsOnTaskId: taskDependsOnId !== 'none' ? taskDependsOnId : null,
        title: taskTitle.trim(),
        description: taskDescription.trim() || undefined,
        assignedUserId: taskAssigneeId !== 'none' ? taskAssigneeId : null,
        plannedStartDate: taskPlannedStart,
        plannedEndDate: taskPlannedEnd,
        weightage: Number(taskWeightage) || 1.0,
        plannedQuantity: taskPlannedQty ? Number(taskPlannedQty) : null,
        unitSymbol: taskUnit.trim() || null,
      });
      return;
    }

    updateTaskMutation.mutate({
      taskId: editingTask.id,
      patch: {
        expectedVersion: editingTask.rowVersion,
        title: taskTitle.trim(),
        description: taskDescription.trim() || null,
        milestoneId: taskMilestoneId !== 'none' ? taskMilestoneId : null,
        dependsOnTaskId: taskDependsOnId !== 'none' ? taskDependsOnId : null,
        assignedUserId: taskAssigneeId !== 'none' ? taskAssigneeId : null,
        plannedStartDate: taskPlannedStart,
        plannedEndDate: taskPlannedEnd,
        actualStartDate: taskActualStart || null,
        actualEndDate: taskActualEnd || null,
        weightage: Number(taskWeightage) || 1.0,
        plannedQuantity: taskPlannedQty ? Number(taskPlannedQty) : null,
        actualQuantity: Number(taskActualQty) || 0,
        unitSymbol: taskUnit.trim() || null,
        progressPercentage: taskProgressPct,
        status: taskStatus,
        blockedReason:
          taskStatus === 'blocked' ? taskBlockedReason.trim() || null : null,
      },
    });
  };

  return (
    <TooltipProvider delayDuration={150}>
      <div className="space-y-6">
        {/* Flat Weighted Progress Summary */}
        <section className="rounded-md border border-border bg-card p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-foreground">
                Project Execution Progress
              </h2>
              <p className="text-xs text-muted-foreground">
                Weighted completion across {tasks.length} authorized task(s).
              </p>
            </div>
            <span className="font-mono text-xl font-semibold tabular-nums text-foreground">
              {overallProgress}%
            </span>
          </div>
          <div
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={overallProgress}
            className="h-2 w-full overflow-hidden rounded-full bg-muted"
          >
            <div
              className="h-full bg-primary transition-all duration-200"
              style={{ width: `${Math.min(100, Math.max(0, overallProgress))}%` }}
            />
          </div>
          {paymentScheduleQuery.data?.billingMode === 'payment_schedule' && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2.5 text-xs text-muted-foreground">
              <span className="font-mono tabular-nums">
                Payment Schedule Active · Contract: INR{' '}
                {paymentScheduleQuery.data.summary.revisedContractValue} · Invoiced Non-Cash: INR{' '}
                {paymentScheduleQuery.data.summary.totalInvoicedNonCash}
              </span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 text-xs"
                onClick={() => navigate(`/projects/${projectId}?tab=finance`)}
              >
                Open Payment Schedule
              </Button>
            </div>
          )}
        </section>

        {/* Key Milestones Section */}
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-foreground">
              Key Milestones{' '}
              <span className="font-mono text-xs font-normal tabular-nums text-muted-foreground">
                ({milestones.length})
              </span>
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              {unappliedNonCorePacks.length > 0 && (
                <Button
                  type="button"
                  onClick={() => {
                    setPackIdsToApply([]);
                    setApplyPackSheetOpen(true);
                  }}
                  size="sm"
                  variant="outline"
                  className="h-8 text-xs"
                >
                  <Layers className="mr-1.5 size-3.5" />
                  + Add System Pack
                </Button>
              )}
              <Button
                onClick={() => setMilestoneSheetOpen(true)}
                size="sm"
                variant="outline"
                className="h-8 text-xs"
              >
                <Plus className="mr-1.5 size-3.5" />
                Add Milestone
              </Button>
            </div>
          </div>

          {milestones.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              No milestones defined yet. Add delivery checkpoints such as Rough-in, Equipment Mounting, or Commissioning.
            </p>
          ) : (
            <div className="overflow-x-auto rounded-md border border-border bg-card">
              <Table>
                <TableHeader className="sticky top-0 z-10 border-b border-border bg-background">
                  <TableRow>
                    <TableHead className="px-3 py-2 text-xs">Order</TableHead>
                    <TableHead className="px-3 py-2 text-xs">Milestone</TableHead>
                    <TableHead className="px-3 py-2 text-xs">Target Date</TableHead>
                    <TableHead className="px-3 py-2 text-xs">Billing</TableHead>
                    <TableHead className="px-3 py-2 text-xs">Status</TableHead>
                    <TableHead className="px-3 py-2 text-right text-xs">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {milestones.map((ms, idx) => {
                    const badge = milestoneStatusBadges[ms.status] || {
                      label: ms.status,
                      tone: 'neutral' as SemanticTone,
                    };
                    const moveMilestone = (delta: -1 | 1) => {
                      const target = idx + delta;
                      if (target < 0 || target >= milestones.length) return;
                      const copy = milestones.map((m) => m.id);
                      const [item] = copy.splice(idx, 1);
                      copy.splice(target, 0, item!);
                      reorderMilestonesMutation.mutate(copy);
                    };
                    return (
                      <TableRow key={ms.id} className="transition-colors duration-150 hover:bg-muted/40">
                        <TableCell className="px-3 py-2 text-xs">
                          <div className="flex items-center gap-0.5">
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  type="button"
                                  size="icon"
                                  variant="ghost"
                                  className="size-6"
                                  aria-label={`Move ${ms.milestoneNumber} up`}
                                  disabled={idx === 0 || reorderMilestonesMutation.isPending}
                                  onClick={() => moveMilestone(-1)}
                                >
                                  <ArrowUp className="size-3" />
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent>Move up</TooltipContent>
                            </Tooltip>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  type="button"
                                  size="icon"
                                  variant="ghost"
                                  className="size-6"
                                  aria-label={`Move ${ms.milestoneNumber} down`}
                                  disabled={
                                    idx === milestones.length - 1 ||
                                    reorderMilestonesMutation.isPending
                                  }
                                  onClick={() => moveMilestone(1)}
                                >
                                  <ArrowDown className="size-3" />
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent>Move down</TooltipContent>
                            </Tooltip>
                          </div>
                        </TableCell>
                        <TableCell className="px-3 py-2 text-sm">
                          <div className="flex items-baseline gap-2">
                            <span className="font-mono text-xs text-muted-foreground tabular-nums">
                              {ms.milestoneNumber}
                            </span>
                            <span className="font-medium text-foreground">{ms.name}</span>
                          </div>
                          {ms.description && (
                            <p className="text-xs text-muted-foreground line-clamp-1">
                              {ms.description}
                            </p>
                          )}
                        </TableCell>
                        <TableCell className="px-3 py-2 font-mono text-xs tabular-nums text-foreground">
                          {ms.targetDate}
                        </TableCell>
                        <TableCell className="px-3 py-2 text-xs">
                          {Number(ms.billingPercentage) > 0 ? (
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono font-medium tabular-nums text-foreground">
                                {ms.billingPercentage}%
                              </span>
                              {ms.billingStatus === 'ready_for_invoicing' && (
                                <Badge variant="outline" className="rounded-md text-xs font-normal">
                                  Ready to Invoice
                                </Badge>
                              )}
                              {ms.billingStatus === 'invoiced' && (
                                <Badge variant="outline" className="rounded-md text-xs font-normal text-muted-foreground">
                                  Invoiced
                                </Badge>
                              )}
                            </div>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </TableCell>
                        <TableCell className="px-3 py-2 text-xs">
                          <span
                            className={cn(
                              'inline-flex items-center gap-1.5',
                              badge.tone === 'danger' ? 'text-destructive font-medium' : 'text-foreground',
                            )}
                          >
                            {badge.tone === 'danger' ? (
                              <AlertTriangle className="size-3.5 shrink-0" />
                            ) : (
                              <span
                                className={cn(
                                  'size-2 shrink-0 rounded-full',
                                  SEMANTIC_DOT_CLASSES[badge.tone],
                                )}
                              />
                            )}
                            <span>{badge.label}</span>
                          </span>
                        </TableCell>
                        <TableCell className="px-3 py-2 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            {ms.sourcePackId && !corePackIds.has(ms.sourcePackId) && (
                              (() => {
                                const msTasks = tasks.filter((t) => t.milestoneId === ms.id);
                                const hasActive = msTasks.some(
                                  (t) => t.progressPercentage > 0 || t.status === 'completed',
                                );
                                return (
                                  <Tooltip>
                                    <TooltipTrigger asChild>
                                      <span>
                                        <Button
                                          type="button"
                                          size="xs"
                                          variant="ghost"
                                          className="text-destructive hover:text-destructive"
                                          disabled={hasActive || removePackMutation.isPending}
                                          onClick={() => removePackMutation.mutate(ms.sourcePackId!)}
                                        >
                                          <Trash2 className="mr-1 size-3" />
                                          Remove Pack
                                        </Button>
                                      </span>
                                    </TooltipTrigger>
                                    <TooltipContent className="text-xs">
                                      {hasActive
                                        ? 'Pack cannot be removed once task progress or completed work exists.'
                                        : 'Remove unused system pack tasks and milestone'}
                                    </TooltipContent>
                                  </Tooltip>
                                );
                              })()
                            )}
                            {ms.status !== 'completed' && ms.status !== 'cancelled' && (
                              <Button
                                type="button"
                                size="xs"
                                variant="outline"
                                disabled={reviewCompleteMilestoneMutation.isPending}
                                onClick={() => reviewCompleteMilestoneMutation.mutate(ms)}
                              >
                                <CheckCircle2 className="mr-1 size-3" />
                                Verify &amp; Complete
                              </Button>
                            )}
                          </div>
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

        {/* Full-Width Dense Execution Tasks Table */}
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-foreground">
                Execution Tasks{' '}
                <span className="font-mono text-xs font-normal tabular-nums text-muted-foreground">
                  ({tasks.length})
                </span>
              </h2>
              <p className="text-xs text-muted-foreground">
                Click any task row to inspect or update progress, quantities, dates, dependencies, and status.
              </p>
            </div>
            <Button onClick={openCreateTaskSheet} size="sm" className="h-8 text-xs">
              <Plus className="mr-1.5 size-3.5" />
              Add Task
            </Button>
          </div>

          {tasks.length === 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-card px-4 py-4">
              <p className="text-xs text-muted-foreground">
                No execution tasks planned yet. Add measurable tasks with quantities, weightage, and target dates.
              </p>
              <Button size="sm" className="h-8 text-xs" onClick={openCreateTaskSheet}>
                + Add Task
              </Button>
            </div>
          ) : (
            <div className="overflow-x-auto rounded-md border border-border bg-card">
              <Table>
                <TableHeader className="sticky top-0 z-10 border-b border-border bg-background">
                  <TableRow>
                    <TableHead className="px-3 py-2 text-xs">Task</TableHead>
                    <TableHead className="px-3 py-2 text-xs">Assignee</TableHead>
                    <TableHead className="px-3 py-2 text-xs">Qty &amp; Unit</TableHead>
                    <TableHead className="px-3 py-2 text-xs">Progress &amp; Weight</TableHead>
                    <TableHead className="px-3 py-2 text-xs">Schedule</TableHead>
                    <TableHead className="px-3 py-2 text-xs">Dependency</TableHead>
                    <TableHead className="px-3 py-2 text-xs">Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {tasks.map((task) => {
                    const badge = taskStatusBadges[task.status] || {
                      label: task.status,
                      tone: 'neutral' as SemanticTone,
                    };
                    const isSelected = editingTask?.id === task.id && taskSheetOpen;
                    const predecessorLabel = task.dependsOnTaskId
                      ? task.dependsOnTaskNumber
                        ? `${task.dependsOnTaskNumber}${task.dependsOnTaskTitle ? ` · ${task.dependsOnTaskTitle}` : ''}`
                        : (tasks.find((t) => t.id === task.dependsOnTaskId)?.taskNumber ?? 'Linked task')
                      : null;
                    const milestoneLabel =
                      task.milestoneCode || task.milestoneNumber
                        ? `${task.milestoneCode || task.milestoneNumber}${task.milestoneName ? ` · ${task.milestoneName}` : ''}`
                        : task.milestoneName;

                    return (
                      <TableRow
                        key={task.id}
                        data-selected={isSelected ? 'true' : undefined}
                        onClick={() => openEditTaskSheet(task)}
                        className={cn(
                          'cursor-pointer transition-colors duration-150 hover:bg-muted/50',
                          isSelected && 'bg-muted/60',
                        )}
                      >
                        <TableCell className="px-3 py-2 text-sm align-top">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono text-xs text-muted-foreground tabular-nums">
                              {task.taskNumber}
                            </span>
                            <span className="font-medium text-foreground">{task.title}</span>
                            {task.progressSource === 'system_hook' && (
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <Badge variant="secondary" className="gap-1 px-1.5 py-0 text-xs font-normal">
                                    Auto-updated
                                  </Badge>
                                </TooltipTrigger>
                                <TooltipContent className="text-xs">
                                  Updated automatically by warehouse POD delivery, site return, Fire NOC, or handover hook ({task.autoHookType ?? 'hook'}).
                                </TooltipContent>
                              </Tooltip>
                            )}
                            {(task.requiredTestTypes?.length ?? 0) > 0 && (
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <span className="inline-flex items-center gap-1 rounded-md border border-border px-1.5 py-0.5 text-xs text-muted-foreground">
                                    <Lock className="size-3" />
                                    Test Gate
                                  </span>
                                </TooltipTrigger>
                                <TooltipContent className="text-xs">
                                  Requires verified test report(s): {task.requiredTestTypes!.join(', ')}
                                </TooltipContent>
                              </Tooltip>
                            )}
                            {task.isExternalWait && (
                              <div className="inline-flex items-center gap-1">
                                <Badge
                                  variant="outline"
                                  className={cn('gap-1 px-1.5 py-0 text-xs', SEMANTIC_BADGE_CLASSES.attention)}
                                >
                                  <Clock className="size-3" />
                                  External Wait{task.externalWaitParty ? ` · ${task.externalWaitParty}` : ''}
                                </Badge>
                                <Button
                                  type="button"
                                  size="xs"
                                  variant="ghost"
                                  className="h-5 px-1.5 text-xs"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    navigate(`/projects/${projectId}?tab=delays`);
                                  }}
                                >
                                  Log Delay
                                </Button>
                              </div>
                            )}
                            {task.status === 'blocked' && (
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <Badge
                                    variant="outline"
                                    className={cn('gap-1 px-1.5 py-0 text-xs', SEMANTIC_BADGE_CLASSES.danger)}
                                  >
                                    <AlertTriangle className="size-3 shrink-0" />
                                    Blocked
                                  </Badge>
                                </TooltipTrigger>
                                <TooltipContent className="max-w-xs text-xs">
                                  {task.blockedReason || 'Task is marked blocked'}
                                </TooltipContent>
                              </Tooltip>
                            )}
                          </div>
                          {milestoneLabel && (
                            <p className="mt-0.5 text-xs text-muted-foreground">{milestoneLabel}</p>
                          )}
                        </TableCell>
                        <TableCell className="px-3 py-2 text-sm align-top">
                          {task.assignedUserName ? (
                            <span className="text-foreground">{task.assignedUserName}</span>
                          ) : (
                            <span className="text-xs text-muted-foreground">Unassigned</span>
                          )}
                        </TableCell>
                        <TableCell className="px-3 py-2 font-mono text-xs tabular-nums align-top">
                          {task.plannedQuantity || Number(task.actualQuantity) > 0 ? (
                            <span>
                              {task.actualQuantity || '0'} / {task.plannedQuantity ?? '—'}
                              {task.unitSymbol ? ` ${task.unitSymbol}` : ''}
                            </span>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </TableCell>
                        <TableCell className="px-3 py-2 text-xs align-top">
                          <div className="w-32 space-y-1">
                            <div className="flex items-center justify-between font-mono tabular-nums">
                              <span className="font-medium text-foreground">{task.progressPercentage}%</span>
                              <span className="text-muted-foreground">Wt: {task.weightage}%</span>
                            </div>
                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                              <div
                                className="h-full bg-primary"
                                style={{ width: `${task.progressPercentage}%` }}
                              />
                            </div>
                          </div>
                        </TableCell>
                        <TableCell className="px-3 py-2 font-mono text-xs tabular-nums align-top">
                          <div className="text-foreground">
                            {task.plannedStartDate} → {task.plannedEndDate}
                          </div>
                          {(task.actualStartDate || task.actualEndDate) && (
                            <div className="text-xs text-muted-foreground">
                              Actual: {task.actualStartDate || '—'} → {task.actualEndDate || 'Ongoing'}
                            </div>
                          )}
                        </TableCell>
                        <TableCell className="px-3 py-2 text-xs align-top">
                          {predecessorLabel ? (
                            <span className="font-mono text-foreground">{predecessorLabel}</span>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </TableCell>
                        <TableCell className="px-3 py-2 text-xs align-top">
                          <span
                            className={cn(
                              'inline-flex items-center gap-1.5',
                              badge.tone === 'danger' ? 'font-medium text-destructive' : 'text-foreground',
                            )}
                          >
                            {badge.tone === 'danger' ? (
                              <AlertTriangle className="size-3.5 shrink-0" />
                            ) : (
                              <span
                                className={cn(
                                  'size-2 shrink-0 rounded-full',
                                  SEMANTIC_DOT_CLASSES[badge.tone],
                                )}
                              />
                            )}
                            <span>{badge.label}</span>
                          </span>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </section>

        {/* Sheet: Add Milestone */}
        <Sheet open={milestoneSheetOpen} onOpenChange={setMilestoneSheetOpen}>
          <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-lg">
            <SheetHeader className="shrink-0 border-b px-6 py-4 pr-12">
              <SheetTitle className="text-base font-semibold">
                Add Project Milestone
              </SheetTitle>
              <SheetDescription className="text-xs">
                Milestones group deliverables cleanly and anchor billing checkpoints.
              </SheetDescription>
            </SheetHeader>
            <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
              <div className="space-y-1.5">
                <Label htmlFor="ms-name" className="text-xs font-semibold">
                  Milestone Name *
                </Label>
                <Input
                  id="ms-name"
                  className="h-9 text-sm"
                  placeholder="e.g. Pump Room Hydrant Commissioning"
                  value={msName}
                  onChange={(e) => setMsName(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ms-desc" className="text-xs font-semibold">
                  Scope Summary
                </Label>
                <Textarea
                  id="ms-desc"
                  rows={3}
                  className="text-sm"
                  placeholder="Key deliverable boundaries or inspection criteria..."
                  value={msDescription}
                  onChange={(e) => setMsDescription(e.target.value)}
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="ms-date" className="text-xs font-semibold">
                    Target Date *
                  </Label>
                  <Input
                    id="ms-date"
                    type="date"
                    className="h-9 font-mono text-xs tabular-nums"
                    value={msTargetDate}
                    onChange={(e) => setMsTargetDate(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="ms-bill" className="text-xs font-semibold">
                    Contract Billing %
                  </Label>
                  <Input
                    id="ms-bill"
                    type="number"
                    min="0"
                    max="100"
                    className="h-9 font-mono text-xs tabular-nums"
                    value={msBillingPercentage}
                    onChange={(e) => setMsBillingPercentage(e.target.value)}
                  />
                </div>
              </div>
            </div>
            <SheetFooter className="shrink-0 flex-row justify-end gap-2 border-t border-border bg-card px-6 py-3">
              <Button
                variant="outline"
                size="sm"
                className="h-9 text-xs"
                onClick={() => setMilestoneSheetOpen(false)}
              >
                Cancel
              </Button>
              <Button
                size="sm"
                className="h-9 text-xs"
                disabled={
                  !msName.trim() ||
                  !msTargetDate ||
                  createMilestoneMutation.isPending
                }
                onClick={() =>
                  createMilestoneMutation.mutate({
                    name: msName.trim(),
                    description: msDescription.trim() || undefined,
                    targetDate: msTargetDate,
                    billingPercentage: Number(msBillingPercentage) || 0,
                  })
                }
              >
                {createMilestoneMutation.isPending && (
                  <Loader2 className="mr-1.5 size-3.5 animate-spin" />
                )}
                {createMilestoneMutation.isPending ? 'Saving...' : 'Create Milestone'}
              </Button>
            </SheetFooter>
          </SheetContent>
        </Sheet>

        {/* Unified Sheet: Create / Inspect / Edit Execution Task */}
        <Sheet
          open={taskSheetOpen}
          onOpenChange={(nextOpen) => {
            setTaskSheetOpen(nextOpen);
            if (!nextOpen) setEditingTask(null);
          }}
        >
          <SheetContent
            side="right"
            className="flex w-full flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl"
          >
            <SheetHeader className="shrink-0 border-b px-6 py-4 pr-12">
              <SheetTitle className="text-base font-semibold">
                {editingTask
                  ? `${editingTask.taskNumber} — Task Inspector & Editor`
                  : 'Add Execution Task'}
              </SheetTitle>
              <SheetDescription className="text-xs">
                {editingTask
                  ? 'Inspect and update task assignment, quantities, progress, schedule dates, dependencies, and status.'
                  : 'Assign measurable work packages to team members with target start/end dates and quantities.'}
              </SheetDescription>
            </SheetHeader>

            <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
              <div className="space-y-1.5">
                <Label htmlFor="task-title" className="text-xs font-semibold">
                  Task Title *
                </Label>
                <Input
                  id="task-title"
                  className="h-9 text-sm"
                  placeholder="e.g. Lay 150mm MS Riser Pipework"
                  value={taskTitle}
                  onChange={(e) => setTaskTitle(e.target.value)}
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold">
                    Milestone (Optional)
                  </Label>
                  <SearchableSelect
                    value={taskMilestoneId}
                    onValueChange={setTaskMilestoneId}
                    options={milestoneOptions}
                    placeholder="Select milestone"
                    searchPlaceholder="Search milestones..."
                    emptyText="No matching milestones."
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold">
                    Predecessor Task (Optional)
                  </Label>
                  <SearchableSelect
                    value={taskDependsOnId}
                    onValueChange={setTaskDependsOnId}
                    options={predecessorOptions}
                    placeholder="Select predecessor task"
                    searchPlaceholder="Search predecessor task..."
                    emptyText="No other tasks found."
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">
                  Assigned Engineer / Member
                </Label>
                <SearchableSelect
                  value={taskAssigneeId}
                  onValueChange={setTaskAssigneeId}
                  options={memberOptions}
                  placeholder="Select assignee"
                  searchPlaceholder="Search project member..."
                  emptyText="No matching members."
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="task-start" className="text-xs font-semibold">
                    Planned Start Date *
                  </Label>
                  <Input
                    id="task-start"
                    type="date"
                    className="h-9 font-mono text-xs tabular-nums"
                    value={taskPlannedStart}
                    onChange={(e) => setTaskPlannedStart(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="task-end" className="text-xs font-semibold">
                    Planned End Date *
                  </Label>
                  <Input
                    id="task-end"
                    type="date"
                    className="h-9 font-mono text-xs tabular-nums"
                    value={taskPlannedEnd}
                    onChange={(e) => setTaskPlannedEnd(e.target.value)}
                  />
                </div>
              </div>

              {editingTask && (
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="task-actual-start" className="text-xs font-semibold">
                      Actual Start Date
                    </Label>
                    <Input
                      id="task-actual-start"
                      type="date"
                      className="h-9 font-mono text-xs tabular-nums"
                      value={taskActualStart}
                      onChange={(e) => setTaskActualStart(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="task-actual-end" className="text-xs font-semibold">
                      Actual End Date
                    </Label>
                    <Input
                      id="task-actual-end"
                      type="date"
                      className="h-9 font-mono text-xs tabular-nums"
                      value={taskActualEnd}
                      onChange={(e) => setTaskActualEnd(e.target.value)}
                    />
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="space-y-1.5">
                  <Label htmlFor="task-weight" className="text-xs font-semibold">
                    Weightage *
                  </Label>
                  <Input
                    id="task-weight"
                    type="number"
                    step="0.1"
                    className="h-9 font-mono text-xs tabular-nums"
                    value={taskWeightage}
                    onChange={(e) => setTaskWeightage(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="task-qty" className="text-xs font-semibold">
                    Planned Qty
                  </Label>
                  <Input
                    id="task-qty"
                    type="number"
                    className="h-9 font-mono text-xs tabular-nums"
                    placeholder="e.g. 200"
                    value={taskPlannedQty}
                    onChange={(e) => setTaskPlannedQty(e.target.value)}
                  />
                </div>
                {editingTask && (
                  <div className="space-y-1.5">
                    <Label htmlFor="task-actual-qty" className="text-xs font-semibold">
                      Actual Qty
                    </Label>
                    <Input
                      id="task-actual-qty"
                      type="number"
                      step="0.1"
                      className="h-9 font-mono text-xs tabular-nums"
                      value={taskActualQty}
                      onChange={(e) => setTaskActualQty(e.target.value)}
                    />
                  </div>
                )}
                <div className="space-y-1.5">
                  <Label htmlFor="task-unit" className="text-xs font-semibold">
                    Unit
                  </Label>
                  <Input
                    id="task-unit"
                    className="h-9 text-xs"
                    placeholder="Mtrs / Nos."
                    value={taskUnit}
                    onChange={(e) => setTaskUnit(e.target.value)}
                  />
                </div>
              </div>

              {editingTask && (
                <>
                  <Separator />
                  {editingTask.progressSource === 'system_hook' ? (
                    <Alert>
                      <AlertDescription className="text-xs">
                        This task is system-driven ({editingTask.autoHookType ?? 'system_hook'}) and advances automatically upon verified POD deliveries, site returns, Fire NOC acceptance, or handover certification.
                      </AlertDescription>
                    </Alert>
                  ) : null}
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <Label htmlFor="task-progress-pct" className="text-xs font-semibold">
                        Completion % &amp; Status
                      </Label>
                      <div className="flex items-center gap-1.5">
                        <Input
                          id="task-progress-pct"
                          type="number"
                          min={0}
                          max={100}
                          step={5}
                          disabled={editingTask.progressSource === 'system_hook'}
                          className="h-8 w-20 text-right font-mono text-xs font-semibold tabular-nums"
                          value={taskProgressPct}
                          onChange={(e) =>
                            setTaskProgressPct(
                              Math.min(100, Math.max(0, Number(e.target.value) || 0)),
                            )
                          }
                        />
                        <span className="font-mono text-xs text-muted-foreground">%</span>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {PROGRESS_PRESETS.map((preset) => (
                        <Button
                          key={preset}
                          type="button"
                          size="sm"
                          disabled={editingTask.progressSource === 'system_hook'}
                          variant={taskProgressPct === preset ? 'default' : 'outline'}
                          className="h-7 flex-1 font-mono text-xs tabular-nums"
                          onClick={() => {
                            setTaskProgressPct(preset);
                            if (preset === 100) setTaskStatus('completed');
                            else if (preset > 0 && taskStatus === 'not_started') {
                              setTaskStatus('in_progress');
                            }
                          }}
                        >
                          {preset}%
                        </Button>
                      ))}
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs font-semibold">Task Status</Label>
                      <Select
                        value={taskStatus}
                        disabled={editingTask.progressSource === 'system_hook'}
                        onValueChange={(val) => setTaskStatus(val as TaskStatus)}
                      >
                        <SelectTrigger className="h-9 text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="not_started" className="text-xs">
                            Not Started
                          </SelectItem>
                          <SelectItem value="in_progress" className="text-xs">
                            In Progress
                          </SelectItem>
                          <SelectItem value="completed" className="text-xs">
                            Completed
                          </SelectItem>
                          <SelectItem value="blocked" className="text-xs">
                            Blocked
                          </SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    {taskStatus === 'blocked' && (
                      <div className="space-y-1.5">
                        <Label htmlFor="blocked-reason" className="text-xs font-semibold">
                          Obstacle / Blocked Reason *
                        </Label>
                        <Textarea
                          id="blocked-reason"
                          rows={2}
                          className="text-sm"
                          placeholder="Describe why this task is blocked (e.g. awaiting client clearance or fittings)..."
                          value={taskBlockedReason}
                          onChange={(e) => setTaskBlockedReason(e.target.value)}
                        />
                      </div>
                    )}
                  </div>
                </>
              )}

              <div className="space-y-1.5">
                <Label htmlFor="task-desc" className="text-xs font-semibold">
                  Execution Notes
                </Label>
                <Textarea
                  id="task-desc"
                  rows={2}
                  className="text-sm"
                  placeholder="Optional technical scope or installation notes..."
                  value={taskDescription}
                  onChange={(e) => setTaskDescription(e.target.value)}
                />
              </div>
            </div>

            <SheetFooter className="shrink-0 flex-row justify-end gap-2 border-t border-border bg-card px-6 py-3">
              <Button
                variant="outline"
                size="sm"
                className="h-9 text-xs"
                onClick={() => setTaskSheetOpen(false)}
              >
                Cancel
              </Button>
              <Button
                size="sm"
                className="h-9 text-xs"
                disabled={
                  !taskTitle.trim() ||
                  !taskPlannedStart ||
                  !taskPlannedEnd ||
                  createTaskMutation.isPending ||
                  updateTaskMutation.isPending
                }
                onClick={handleSaveTask}
              >
                {(createTaskMutation.isPending || updateTaskMutation.isPending) && (
                  <Loader2 className="mr-1.5 size-3.5 animate-spin" />
                )}
                {editingTask ? 'Save Changes' : 'Create Task'}
              </Button>
            </SheetFooter>
          </SheetContent>
        </Sheet>

        <ConcurrencyConflictDialog
          open={conflictOpen}
          onOpenChange={setConflictOpen}
          isReloading={tasksQuery.isFetching || milestonesQuery.isFetching}
          onReload={async () => {
            await Promise.all([
              queryClient.invalidateQueries({ queryKey: ['projects', projectId, 'tasks'] }),
              queryClient.invalidateQueries({ queryKey: ['projects', projectId, 'milestones'] }),
            ]);
            setConflictOpen(false);
          }}
        />

        {/* Add System Pack Sheet */}
        <Sheet open={applyPackSheetOpen} onOpenChange={setApplyPackSheetOpen}>
          <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-2xl">
            <SheetHeader className="shrink-0 border-b border-border bg-card px-6 py-4 pr-12">
              <SheetTitle className="text-base font-semibold">Add System Pack(s)</SheetTitle>
              <SheetDescription className="text-xs">
                Appends standard milestones and tasks without altering already-completed work.
              </SheetDescription>
            </SheetHeader>
            <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold">Anchor Start Date</Label>
                  <Input
                    type="date"
                    className="h-9 font-mono text-xs tabular-nums"
                    value={packAnchorDate}
                    onChange={(e) => setPackAnchorDate(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold">Pace Factor</Label>
                  <div className="inline-flex h-9 w-full rounded-md border border-border bg-muted/40 p-0.5">
                    {[
                      { label: '0.75x', value: 0.75 },
                      { label: '1.0x', value: 1.0 },
                      { label: '1.5x', value: 1.5 },
                    ].map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setPackPaceFactor(opt.value)}
                        className={cn(
                          'flex-1 rounded-sm text-xs font-medium',
                          packPaceFactor === opt.value
                            ? 'bg-card text-foreground shadow-sm'
                            : 'text-muted-foreground',
                        )}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <Label className="text-xs font-semibold">Available System Packs</Label>
                {unappliedNonCorePacks.map((pack) => {
                  const checked = packIdsToApply.includes(pack.id);
                  return (
                    <label
                      key={pack.id}
                      className="flex cursor-pointer items-start gap-2.5 rounded-md border border-border p-3 text-xs hover:bg-muted/40"
                    >
                      <Checkbox
                        checked={checked}
                        onCheckedChange={(v) =>
                          setPackIdsToApply((prev) =>
                            v === true ? [...prev, pack.id] : prev.filter((id) => id !== pack.id),
                          )
                        }
                        className="mt-0.5"
                      />
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-foreground">{pack.name}</span>
                          <span className="font-mono text-muted-foreground">{pack.code}</span>
                        </div>
                        <p className="text-muted-foreground">{pack.tasks.length} task(s)</p>
                      </div>
                    </label>
                  );
                })}
              </div>

              {packPreviewQuery.data && (
                <div className="space-y-2 rounded-md border border-border bg-muted/20 p-3 text-xs">
                  <p className="font-semibold text-foreground">
                    Schedule Preview · Projected End:{' '}
                    <span className="font-mono tabular-nums">
                      {packPreviewQuery.data.projectedEndDate}
                    </span>
                  </p>
                  <ul className="space-y-1 text-muted-foreground">
                    {packPreviewQuery.data.milestones.map((m) => (
                      <li key={m.packId} className="flex justify-between font-mono tabular-nums">
                        <span>{m.packName}</span>
                        <span>Target {m.targetDate}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
            <SheetFooter className="shrink-0 flex-row justify-end gap-2 border-t border-border bg-card px-6 py-3">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-9 text-xs"
                onClick={() => setApplyPackSheetOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                size="sm"
                className="h-9 text-xs"
                disabled={packIdsToApply.length === 0 || applyPacksMutation.isPending}
                onClick={() => applyPacksMutation.mutate()}
              >
                {applyPacksMutation.isPending && <Loader2 className="mr-1.5 size-3.5 animate-spin" />}
                Apply System Pack(s)
              </Button>
            </SheetFooter>
          </SheetContent>
        </Sheet>
      </div>
    </TooltipProvider>
  );
}
