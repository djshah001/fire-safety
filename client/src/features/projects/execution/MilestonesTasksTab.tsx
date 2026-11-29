import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import {
  CalendarDays,
  Clock,
  Flag,
  ListTodo,
  Loader2,
  Plus,
  Sliders,
  User,
} from 'lucide-react';
import { toast } from 'sonner';
import { getApiErrorMessage } from '@/api/client';
import {
  createProjectMilestone,
  createProjectTask,
  projectMilestonesQuery,
  projectTasksQuery,
  updateProjectTask,
  type MilestoneStatus,
  type ProjectMilestone,
  type ProjectTask,
  type TaskStatus,
} from '@/api/execution';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { TRANSITION_FAST } from '@/lib/motion';
import { cn } from '@/lib/utils';
import {
  SEMANTIC_BADGE_CLASSES,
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
};

const taskStatusBadges: Record<
  TaskStatus,
  { label: string; tone: SemanticTone }
> = {
  not_started: { label: 'Not Started', tone: 'neutral' },
  in_progress: { label: 'In Progress', tone: 'progress' },
  completed: { label: 'Completed', tone: 'success' },
  blocked: { label: 'Blocked', tone: 'danger' },
};

const PROGRESS_PRESETS = [0, 25, 50, 75, 100] as const;

export function MilestonesTasksTab({
  projectId,
  members,
}: {
  projectId: string;
  members: Array<{ userId: string; name: string }>;
}) {
  const queryClient = useQueryClient();
  const milestonesQuery = useQuery(projectMilestonesQuery(projectId));
  const tasksQuery = useQuery(projectTasksQuery(projectId));

  // Dialog states
  const [milestoneDialogOpen, setMilestoneDialogOpen] = useState(false);
  const [taskDialogOpen, setTaskDialogOpen] = useState(false);
  const [progressDialogOpen, setProgressDialogOpen] = useState(false);
  const [selectedTask, setSelectedTask] = useState<ProjectTask | null>(null);

  // Form states - Milestone
  const [msName, setMsName] = useState('');
  const [msDescription, setMsDescription] = useState('');
  const [msTargetDate, setMsTargetDate] = useState('');
  const [msBillingPercentage, setMsBillingPercentage] = useState('0');

  // Form states - Task
  const [taskMilestoneId, setTaskMilestoneId] = useState<string>('none');
  const [taskDependsOnId, setTaskDependsOnId] = useState<string>('none');
  const [taskTitle, setTaskTitle] = useState('');
  const [taskDescription, setTaskDescription] = useState('');
  const [taskAssigneeId, setTaskAssigneeId] = useState<string>('none');
  const [taskPlannedStart, setTaskPlannedStart] = useState('');
  const [taskPlannedEnd, setTaskPlannedEnd] = useState('');
  const [taskWeightage, setTaskWeightage] = useState('1.0');
  const [taskPlannedQty, setTaskPlannedQty] = useState('');
  const [taskUnit, setTaskUnit] = useState('');

  // Form states - Update Progress
  const [updateProgressPct, setUpdateProgressPct] = useState(0);
  const [updateActualQty, setUpdateActualQty] = useState('0');
  const [updateStatus, setUpdateStatus] = useState<TaskStatus>('in_progress');
  const [updateBlockedReason, setUpdateBlockedReason] = useState('');

  const createMilestoneMutation = useMutation({
    mutationFn: (input: {
      name: string;
      description?: string;
      targetDate: string;
      billingPercentage: number;
    }) => createProjectMilestone(projectId, input),
    onSuccess: () => {
      toast.success('Milestone created successfully');
      setMilestoneDialogOpen(false);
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

  const createTaskMutation = useMutation({
    mutationFn: (input: {
      milestoneId?: string | null;
      dependsOnTaskId?: string | null;
      title: string;
      description?: string;
      assignedUserId?: string | null;
      plannedStartDate: string;
      plannedEndDate: string;
      weightage: number;
      plannedQuantity?: number | null;
      unitSymbol?: string | null;
    }) => createProjectTask(projectId, input),
    onSuccess: () => {
      toast.success('Task created successfully');
      setTaskDialogOpen(false);
      setTaskDependsOnId('none');
      setTaskTitle('');
      setTaskDescription('');
      setTaskPlannedStart('');
      setTaskPlannedEnd('');
      setTaskWeightage('1.0');
      setTaskPlannedQty('');
      setTaskUnit('');
      queryClient.invalidateQueries({
        queryKey: ['projects', projectId, 'tasks'],
      });
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, 'Failed to create task'));
    },
  });

  const updateTaskMutation = useMutation({
    mutationFn: (input: {
      taskId: string;
      progressPercentage: number;
      actualQuantity?: number;
      status: TaskStatus;
      blockedReason?: string | null;
    }) =>
      updateProjectTask(projectId, input.taskId, {
        progressPercentage: input.progressPercentage,
        actualQuantity: input.actualQuantity,
        status: input.status,
        blockedReason: input.blockedReason,
      }),
    onSuccess: () => {
      toast.success('Task progress updated');
      setProgressDialogOpen(false);
      queryClient.invalidateQueries({
        queryKey: ['projects', projectId, 'tasks'],
      });
      queryClient.invalidateQueries({
        queryKey: ['projects', projectId, 'milestones'],
      });
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, 'Failed to update task progress'));
    },
  });

  const openProgressDialog = (task: ProjectTask) => {
    setSelectedTask(task);
    setUpdateProgressPct(task.progressPercentage);
    setUpdateActualQty(task.actualQuantity || '0');
    setUpdateStatus(task.status);
    setUpdateBlockedReason(task.blockedReason || '');
    setProgressDialogOpen(true);
  };

  const milestones: ProjectMilestone[] = milestonesQuery.data || [];
  const tasksData = tasksQuery.data;
  const tasks: ProjectTask[] = tasksData?.tasks || [];
  const overallProgress = tasksData?.overallProgress ?? 0;

  return (
    <motion.div
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={TRANSITION_FAST}
      className="space-y-6"
    >
      {/* Overall Progress Banner */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base font-semibold">
                Project Execution Progress
              </CardTitle>
              <CardDescription className="text-xs">
                Weighted completion calculated across all authorized execution
                tasks.
              </CardDescription>
            </div>
            <div className="text-right">
              <span className="font-mono text-2xl font-bold tracking-tight text-primary tabular-nums sm:text-3xl">
                {overallProgress}%
              </span>
              <p className="text-[11px] text-muted-foreground">
                Overall Weighted Completion
              </p>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <div className="h-2.5 w-full overflow-hidden rounded-full bg-secondary">
            <div
              className="h-full bg-primary transition-all duration-300"
              style={{
                width: `${Math.min(100, Math.max(0, overallProgress))}%`,
              }}
            />
          </div>
        </CardContent>
      </Card>

      {/* Milestones Section */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Flag className="size-4 text-primary" />
            <h2 className="text-base font-semibold">Key Milestones</h2>
          </div>
          <Button
            onClick={() => setMilestoneDialogOpen(true)}
            size="sm"
            className="h-8 text-xs"
          >
            <Plus className="mr-1.5 size-3.5" />
            Add Milestone
          </Button>
        </div>

        {milestones.length === 0 ? (
          <div className="rounded-xl border-2 border-dashed p-8 text-center">
            <Flag className="mx-auto mb-2.5 size-8 text-muted-foreground/50" />
            <p className="text-sm font-semibold text-foreground">
              No milestones created yet
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Define delivery checkpoints such as Rough-in, Equipment Mounting,
              or Commissioning.
            </p>
            <Button
              size="sm"
              className="mt-4 h-8 text-xs"
              onClick={() => setMilestoneDialogOpen(true)}
            >
              <Plus className="mr-1.5 size-3.5" />
              Add Milestone
            </Button>
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {milestones.map((ms) => {
              const badge = milestoneStatusBadges[ms.status] || {
                label: ms.status,
                tone: 'neutral' as SemanticTone,
              };
              return (
                <Card key={ms.id}>
                  <CardHeader className="pb-2">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <span className="font-mono text-xs font-semibold text-primary tabular-nums">
                          {ms.milestoneNumber}
                        </span>
                        <CardTitle className="mt-0.5 text-sm font-semibold">
                          {ms.name}
                        </CardTitle>
                      </div>
                      <Badge
                        variant="outline"
                        className={cn(
                          'px-2 py-0.5 text-[11px] font-medium',
                          SEMANTIC_BADGE_CLASSES[badge.tone],
                        )}
                      >
                        {badge.label}
                      </Badge>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-2 text-xs">
                    {ms.description && (
                      <p className="text-xs text-muted-foreground">
                        {ms.description}
                      </p>
                    )}
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                      <span className="flex items-center gap-1 font-mono tabular-nums">
                        <CalendarDays className="size-3.5" />
                        Target: {ms.targetDate}
                      </span>
                      {Number(ms.billingPercentage) > 0 && (
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono font-medium text-foreground tabular-nums">
                            Billing: {ms.billingPercentage}%
                          </span>
                          {ms.billingStatus === 'ready_for_invoicing' && (
                            <Badge
                              variant="outline"
                              className={cn(
                                'px-1.5 py-0 text-[10px]',
                                SEMANTIC_BADGE_CLASSES.success,
                              )}
                            >
                              Ready for Invoicing
                            </Badge>
                          )}
                          {ms.billingStatus === 'invoiced' && (
                            <Badge
                              variant="outline"
                              className={cn(
                                'px-1.5 py-0 text-[10px]',
                                SEMANTIC_BADGE_CLASSES.progress,
                              )}
                            >
                              Invoiced
                            </Badge>
                          )}
                        </div>
                      )}
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </div>

      {/* Tasks Section */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ListTodo className="size-4 text-primary" />
            <h2 className="text-base font-semibold">Execution Tasks</h2>
          </div>
          <Button
            onClick={() => setTaskDialogOpen(true)}
            size="sm"
            className="h-8 text-xs"
          >
            <Plus className="mr-1.5 size-3.5" />
            Add Task
          </Button>
        </div>

        {tasks.length === 0 ? (
          <div className="rounded-xl border-2 border-dashed p-8 text-center">
            <ListTodo className="mx-auto mb-2.5 size-8 text-muted-foreground/50" />
            <p className="text-sm font-semibold text-foreground">
              No execution tasks planned yet
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Break down project scope into measurable work packages with planned
              dates and assignees.
            </p>
            <Button
              size="sm"
              className="mt-4 h-8 text-xs"
              onClick={() => setTaskDialogOpen(true)}
            >
              <Plus className="mr-1.5 size-3.5" />
              Add Task
            </Button>
          </div>
        ) : (
          <div className="space-y-2.5">
            {tasks.map((task) => {
              const badge = taskStatusBadges[task.status] || {
                label: task.status,
                tone: 'neutral' as SemanticTone,
              };
              return (
                <Card
                  key={task.id}
                  className="transition-colors duration-150 hover:bg-muted/20"
                >
                  <CardContent className="p-3.5">
                    <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                      <div className="space-y-1 md:max-w-md">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono text-xs font-semibold text-primary tabular-nums">
                            {task.taskNumber}
                          </span>
                          {task.milestoneName && (
                            <Badge
                              variant="outline"
                              className={cn(
                                'px-1.5 py-0 text-[10px]',
                                SEMANTIC_BADGE_CLASSES.neutral,
                              )}
                            >
                              {task.milestoneName}
                            </Badge>
                          )}
                          {task.dependsOnTaskId && (
                            <Badge
                              variant="outline"
                              className={cn(
                                'px-1.5 py-0 font-mono text-[10px]',
                                SEMANTIC_BADGE_CLASSES.attention,
                              )}
                            >
                              Depends on:{' '}
                              {tasks.find((t) => t.id === task.dependsOnTaskId)
                                ?.taskNumber ?? 'Task'}
                            </Badge>
                          )}
                          <Badge
                            variant="outline"
                            className={cn(
                              'px-2 py-0.5 text-[11px] font-medium',
                              SEMANTIC_BADGE_CLASSES[badge.tone],
                            )}
                          >
                            {badge.label}
                          </Badge>
                        </div>
                        <h4 className="text-sm font-medium">{task.title}</h4>
                        {task.description && (
                          <p className="text-xs text-muted-foreground">
                            {task.description}
                          </p>
                        )}
                        {task.blockedReason && (
                          <p className="text-xs font-medium text-destructive">
                            Blocked: {task.blockedReason}
                          </p>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
                        <div className="flex items-center gap-1">
                          <User className="size-3.5" />
                          <span>{task.assignedUserName || 'Unassigned'}</span>
                        </div>
                        <div className="flex items-center gap-1 font-mono tabular-nums">
                          <Clock className="size-3.5" />
                          <span>
                            {task.plannedStartDate} → {task.plannedEndDate}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <div className="w-24">
                            <div className="flex justify-between text-[10px] tabular-nums">
                              <span>Progress</span>
                              <span className="font-mono font-semibold text-foreground">
                                {task.progressPercentage}%
                              </span>
                            </div>
                            <div className="mt-1 h-2 w-full rounded-full bg-secondary">
                              <div
                                className="h-full rounded-full bg-primary"
                                style={{ width: `${task.progressPercentage}%` }}
                              />
                            </div>
                          </div>
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-8 text-xs"
                            onClick={() => openProgressDialog(task)}
                          >
                            <Sliders className="mr-1 size-3.5" />
                            Update
                          </Button>
                        </div>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </div>

      {/* Dialog: Add Milestone */}
      <Dialog open={milestoneDialogOpen} onOpenChange={setMilestoneDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base font-semibold">
              Add Project Milestone
            </DialogTitle>
            <DialogDescription className="text-xs">
              Create a critical delivery checkpoint or milestone stage.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3.5 py-2">
            <div className="space-y-1.5">
              <Label htmlFor="ms-name" className="text-xs font-semibold">
                Milestone Name *
              </Label>
              <Input
                id="ms-name"
                className="h-9 text-sm"
                placeholder="e.g. Piping & Conduit Installation"
                value={msName}
                onChange={(e) => setMsName(e.target.value)}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label
                  htmlFor="ms-target-date"
                  className="text-xs font-semibold"
                >
                  Target Date *
                </Label>
                <Input
                  id="ms-target-date"
                  type="date"
                  className="h-9 font-mono text-xs tabular-nums"
                  value={msTargetDate}
                  onChange={(e) => setMsTargetDate(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ms-billing" className="text-xs font-semibold">
                  Billing Milestone %
                </Label>
                <Input
                  id="ms-billing"
                  type="number"
                  min="0"
                  max="100"
                  step="5"
                  placeholder="0"
                  className="h-9 font-mono text-xs tabular-nums"
                  value={msBillingPercentage}
                  onChange={(e) => setMsBillingPercentage(e.target.value)}
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ms-desc" className="text-xs font-semibold">
                Description
              </Label>
              <Textarea
                id="ms-desc"
                rows={2}
                className="text-sm"
                placeholder="Scope and acceptance criteria for this milestone..."
                value={msDescription}
                onChange={(e) => setMsDescription(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              className="h-9 text-xs"
              onClick={() => setMilestoneDialogOpen(false)}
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
              {createMilestoneMutation.isPending
                ? 'Saving...'
                : 'Create Milestone'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog: Add Task */}
      <Dialog open={taskDialogOpen} onOpenChange={setTaskDialogOpen}>
        <DialogContent className="flex max-h-[85vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-lg">
          <DialogHeader className="shrink-0 border-b px-6 py-4 pr-12">
            <DialogTitle className="text-base font-semibold">
              Add Execution Task
            </DialogTitle>
            <DialogDescription className="text-xs">
              Assign a work package with planned dates and progress weighting.
            </DialogDescription>
          </DialogHeader>
          <div className="flex-1 space-y-3.5 overflow-y-auto px-6 py-5">
            <div className="space-y-1.5">
              <Label htmlFor="task-title" className="text-xs font-semibold">
                Task Title *
              </Label>
              <Input
                id="task-title"
                className="h-9 text-sm"
                placeholder="e.g. Lay 65mm MS riser pipe in Shaft B"
                value={taskTitle}
                onChange={(e) => setTaskTitle(e.target.value)}
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">
                  Milestone (Optional)
                </Label>
                <Select
                  value={taskMilestoneId}
                  onValueChange={setTaskMilestoneId}
                >
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue placeholder="Select milestone" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none" className="text-xs">
                      No Milestone
                    </SelectItem>
                    {milestones.map((ms) => (
                      <SelectItem key={ms.id} value={ms.id} className="text-xs">
                        {ms.milestoneNumber} - {ms.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">
                  Predecessor Task (Optional)
                </Label>
                <Select
                  value={taskDependsOnId}
                  onValueChange={setTaskDependsOnId}
                >
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue placeholder="Select predecessor task" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none" className="text-xs">
                      No Dependency
                    </SelectItem>
                    {tasks.map((t) => (
                      <SelectItem key={t.id} value={t.id} className="text-xs">
                        {t.taskNumber} - {t.title}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">
                Assigned Engineer / Member
              </Label>
              <Select value={taskAssigneeId} onValueChange={setTaskAssigneeId}>
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue placeholder="Select assignee" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none" className="text-xs">
                    Unassigned
                  </SelectItem>
                  {members.map((m) => (
                    <SelectItem
                      key={m.userId}
                      value={m.userId}
                      className="text-xs"
                    >
                      {m.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="task-start" className="text-xs font-semibold">
                  Start Date *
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
                  End Date *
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
            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="task-weight" className="text-xs font-semibold">
                  Weightage
                </Label>
                <Input
                  id="task-weight"
                  type="number"
                  step="0.5"
                  min="0.1"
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
                  step="1"
                  placeholder="e.g. 50"
                  className="h-9 font-mono text-xs tabular-nums"
                  value={taskPlannedQty}
                  onChange={(e) => setTaskPlannedQty(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="task-unit" className="text-xs font-semibold">
                  Unit
                </Label>
                <Input
                  id="task-unit"
                  placeholder="m / Nos"
                  className="h-9 text-xs"
                  value={taskUnit}
                  onChange={(e) => setTaskUnit(e.target.value)}
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="task-desc" className="text-xs font-semibold">
                Description
              </Label>
              <Textarea
                id="task-desc"
                rows={2}
                className="text-sm"
                placeholder="Details of the work package..."
                value={taskDescription}
                onChange={(e) => setTaskDescription(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter className="shrink-0 border-t bg-card px-6 py-3">
            <Button
              variant="outline"
              size="sm"
              className="h-9 text-xs"
              onClick={() => setTaskDialogOpen(false)}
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
                createTaskMutation.isPending
              }
              onClick={() =>
                createTaskMutation.mutate({
                  milestoneId:
                    taskMilestoneId !== 'none' ? taskMilestoneId : null,
                  dependsOnTaskId:
                    taskDependsOnId !== 'none' ? taskDependsOnId : null,
                  title: taskTitle.trim(),
                  description: taskDescription.trim() || undefined,
                  assignedUserId:
                    taskAssigneeId !== 'none' ? taskAssigneeId : null,
                  plannedStartDate: taskPlannedStart,
                  plannedEndDate: taskPlannedEnd,
                  weightage: Number(taskWeightage) || 1.0,
                  plannedQuantity: taskPlannedQty
                    ? Number(taskPlannedQty)
                    : null,
                  unitSymbol: taskUnit.trim() || null,
                })
              }
            >
              {createTaskMutation.isPending && (
                <Loader2 className="mr-1.5 size-3.5 animate-spin" />
              )}
              {createTaskMutation.isPending ? 'Saving...' : 'Create Task'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog: Update Progress */}
      <Dialog open={progressDialogOpen} onOpenChange={setProgressDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base font-semibold">
              Update Task Progress
            </DialogTitle>
            <DialogDescription className="font-mono text-xs">
              {selectedTask?.taskNumber}: {selectedTask?.title}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label htmlFor="task-progress-pct" className="text-xs font-semibold">
                  Completion Percentage
                </Label>
                <div className="flex items-center gap-1.5">
                  <Input
                    id="task-progress-pct"
                    type="number"
                    min={0}
                    max={100}
                    step={5}
                    className="h-8 w-20 text-right font-mono text-xs font-semibold tabular-nums"
                    value={updateProgressPct}
                    onChange={(e) =>
                      setUpdateProgressPct(
                        Math.min(100, Math.max(0, Number(e.target.value) || 0)),
                      )
                    }
                  />
                  <span className="font-mono text-xs text-muted-foreground">
                    %
                  </span>
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {PROGRESS_PRESETS.map((preset) => (
                  <Button
                    key={preset}
                    type="button"
                    size="sm"
                    variant={updateProgressPct === preset ? 'default' : 'outline'}
                    className="h-7 flex-1 font-mono text-xs tabular-nums"
                    onClick={() => {
                      setUpdateProgressPct(preset);
                      if (preset === 100) setUpdateStatus('completed');
                      else if (preset > 0 && updateStatus === 'not_started') {
                        setUpdateStatus('in_progress');
                      }
                    }}
                  >
                    {preset}%
                  </Button>
                ))}
              </div>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Task Status</Label>
              <Select
                value={updateStatus}
                onValueChange={(val) => setUpdateStatus(val as TaskStatus)}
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
            <div className="space-y-1.5">
              <Label htmlFor="actual-qty" className="text-xs font-semibold">
                Actual Installed Quantity
              </Label>
              <Input
                id="actual-qty"
                type="number"
                step="0.1"
                className="h-9 font-mono text-xs tabular-nums"
                value={updateActualQty}
                onChange={(e) => setUpdateActualQty(e.target.value)}
              />
            </div>
            {updateStatus === 'blocked' && (
              <div className="space-y-1.5">
                <Label htmlFor="blocked-reason" className="text-xs font-semibold">
                  Obstacle / Blocked Reason *
                </Label>
                <Textarea
                  id="blocked-reason"
                  rows={2}
                  className="text-sm"
                  placeholder="Describe why this task is paused (e.g. awaiting client clearance or fittings)..."
                  value={updateBlockedReason}
                  onChange={(e) => setUpdateBlockedReason(e.target.value)}
                />
              </div>
            )}
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              className="h-9 text-xs"
              onClick={() => setProgressDialogOpen(false)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              className="h-9 text-xs"
              disabled={updateTaskMutation.isPending}
              onClick={() =>
                updateTaskMutation.mutate({
                  taskId: selectedTask!.id,
                  progressPercentage: updateProgressPct,
                  actualQuantity: Number(updateActualQty) || 0,
                  status: updateStatus,
                  blockedReason:
                    updateStatus === 'blocked'
                      ? updateBlockedReason.trim()
                      : null,
                })
              }
            >
              {updateTaskMutation.isPending && (
                <Loader2 className="mr-1.5 size-3.5 animate-spin" />
              )}
              {updateTaskMutation.isPending ? 'Updating...' : 'Save Progress'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </motion.div>
  );
}
