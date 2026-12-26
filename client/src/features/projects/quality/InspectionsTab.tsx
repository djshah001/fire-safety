import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CalendarDays,
  Loader2,
  Plus,
  User,
} from 'lucide-react';
import { toast } from 'sonner';
import { getApiErrorMessage } from '@/api/client';
import { ProjectLocationPicker } from '@/components/site-layout/ProjectLocationPicker';
import {
  checklistTemplatesQueryOptions,
  createInspection,
  createPunchItemFromQualityFailure,
  executeInspection,
  projectInspectionsQueryOptions,
  reviewInspection,
  type ChecklistCategory,
  type InspectionStatus,
  type QualityInspection,
} from '@/api/quality';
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
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import {
  SEMANTIC_BADGE_CLASSES,
  type SemanticTone,
} from '../projectBadgeStyles';

const inspectionStatusBadges: Record<
  InspectionStatus,
  { label: string; tone: SemanticTone }
> = {
  scheduled: { label: 'Scheduled', tone: 'neutral' },
  in_progress: { label: 'In Progress', tone: 'progress' },
  passed: { label: 'Passed', tone: 'success' },
  failed_with_punch_items: { label: 'Failed (Snags Logged)', tone: 'danger' },
  rejected: { label: 'Rejected', tone: 'danger' },
};

export function InspectionsTab({ projectId }: { projectId: string }) {
  const queryClient = useQueryClient();
  const [isScheduleOpen, setIsScheduleOpen] = useState(false);
  const [executingInspection, setExecutingInspection] =
    useState<QualityInspection | null>(null);
  const [reviewingInspection, setReviewingInspection] =
    useState<QualityInspection | null>(null);

  // Form states for scheduling
  const [scheduleCategory, setScheduleCategory] =
    useState<ChecklistCategory>('hydrant_piping');
  const [scheduleTitle, setScheduleTitle] = useState('');
  const [scheduleDate, setScheduleDate] = useState(
    new Date().toISOString().slice(0, 10),
  );
  const [scheduleTemplateId, setScheduleTemplateId] = useState<string>('none');
  const [scheduleWitness, setScheduleWitness] = useState('');
  const [projectStructureId, setProjectStructureId] = useState<string | null>(null);
  const [projectFloorId, setProjectFloorId] = useState<string | null>(null);

  // Form states for executing checklist
  const [checklistResults, setChecklistResults] = useState<
    Array<{
      itemKey: string;
      title: string;
      status: 'pass' | 'fail' | 'na';
      remarks: string;
    }>
  >([]);
  const [executeSummaryRemarks, setExecuteSummaryRemarks] = useState('');
  const [executeStatus, setExecuteStatus] = useState<
    'in_progress' | 'passed' | 'failed_with_punch_items' | 'rejected'
  >('passed');

  // Form states for review
  const [reviewStatus, setReviewStatus] = useState<
    'passed' | 'failed_with_punch_items' | 'rejected'
  >('passed');
  const [reviewRemarks, setReviewRemarks] = useState('');

  // Punch item creation from failed inspection
  const [punchSourceInspection, setPunchSourceInspection] =
    useState<QualityInspection | null>(null);
  const [punchTitle, setPunchTitle] = useState('');
  const [punchLocation, setPunchLocation] = useState('');
  const [punchDescription, setPunchDescription] = useState('');
  const [punchSeverity, setPunchSeverity] = useState<
    'critical' | 'major' | 'minor'
  >('major');

  const inspectionsQuery = useQuery(projectInspectionsQueryOptions(projectId));
  const templatesQuery = useQuery({
    ...checklistTemplatesQueryOptions(scheduleCategory),
    enabled: isScheduleOpen,
  });

  const scheduleMutation = useMutation({
    mutationFn: (payload: {
      templateId?: string | null;
      title: string;
      category: ChecklistCategory;
      inspectionDate: string;
      witnessName?: string | null;
      projectStructureId?: string | null;
      projectFloorId?: string | null;
    }) => createInspection(projectId, payload),
    onSuccess: () => {
      toast.success('Inspection scheduled successfully');
      setIsScheduleOpen(false);
      setScheduleTitle('');
      setScheduleWitness('');
      setProjectStructureId(null);
      setProjectFloorId(null);
      queryClient.invalidateQueries({
        queryKey: ['projects', projectId, 'inspections'],
      });
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, 'Failed to schedule inspection'));
    },
  });

  const executeMutation = useMutation({
    mutationFn: (payload: {
      inspectionId: string;
      data: {
        results: Array<{
          itemKey: string;
          title: string;
          status: 'pass' | 'fail' | 'na';
          remarks?: string | null;
        }>;
        summaryRemarks?: string | null;
        status:
          | 'in_progress'
          | 'passed'
          | 'failed_with_punch_items'
          | 'rejected';
      };
    }) => executeInspection(projectId, payload.inspectionId, payload.data),
    onSuccess: () => {
      toast.success('Inspection execution updated');
      setExecutingInspection(null);
      queryClient.invalidateQueries({
        queryKey: ['projects', projectId, 'inspections'],
      });
    },
    onError: (err) => {
      toast.error(
        getApiErrorMessage(err, 'Failed to record inspection execution'),
      );
    },
  });

  const reviewMutation = useMutation({
    mutationFn: (payload: {
      inspectionId: string;
      data: {
        status: 'passed' | 'failed_with_punch_items' | 'rejected';
        summaryRemarks?: string | null;
      };
    }) => reviewInspection(projectId, payload.inspectionId, payload.data),
    onSuccess: () => {
      toast.success('Inspection reviewed and signed off');
      setReviewingInspection(null);
      queryClient.invalidateQueries({
        queryKey: ['projects', projectId, 'inspections'],
      });
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, 'Failed to sign off inspection'));
    },
  });

  const createPunchMutation = useMutation({
    mutationFn: (payload: {
      sourceInspectionId: string;
      title: string;
      description: string;
      location: string;
      severity: 'critical' | 'major' | 'minor';
    }) => createPunchItemFromQualityFailure(projectId, payload),
    onSuccess: () => {
      toast.success('Punch item created & linked to failed inspection');
      setPunchSourceInspection(null);
      setPunchTitle('');
      setPunchLocation('');
      setPunchDescription('');
      queryClient.invalidateQueries({
        queryKey: ['projects', projectId, 'punch-items'],
      });
      queryClient.invalidateQueries({
        queryKey: ['projects', projectId, 'handover'],
      });
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, 'Failed to create punch item'));
    },
  });

  const handleOpenExecute = (inspection: QualityInspection) => {
    setExecutingInspection(inspection);
    if (inspection.results && inspection.results.length > 0) {
      setChecklistResults(
        inspection.results.map((r) => ({
          itemKey: r.itemKey,
          title: r.title,
          status: r.status,
          remarks: r.remarks ?? '',
        })),
      );
    } else {
      setChecklistResults([
        {
          itemKey: 'visual_check',
          title: 'Visual & Alignment Check',
          status: 'pass',
          remarks: '',
        },
        {
          itemKey: 'material_spec',
          title: 'Material Specification Verification',
          status: 'pass',
          remarks: '',
        },
        {
          itemKey: 'pressure_integrity',
          title: 'Pressure & Joint Integrity',
          status: 'pass',
          remarks: '',
        },
      ]);
    }
    setExecuteSummaryRemarks(inspection.summaryRemarks ?? '');
    setExecuteStatus(
      inspection.status === 'scheduled'
        ? 'passed'
        : (inspection.status as typeof executeStatus),
    );
  };

  const handleOpenReview = (inspection: QualityInspection) => {
    setReviewingInspection(inspection);
    setReviewStatus(
      inspection.status === 'passed' ? 'passed' : 'failed_with_punch_items',
    );
    setReviewRemarks(inspection.summaryRemarks ?? '');
  };

  const inspections = inspectionsQuery.data ?? [];
  const totalChecklist = checklistResults.length;
  const passCount = checklistResults.filter((r) => r.status === 'pass').length;
  const failCount = checklistResults.filter((r) => r.status === 'fail').length;
  const checkedCount = passCount + failCount + checklistResults.filter((r) => r.status === 'na').length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold tracking-tight">
            Quality Inspections
          </h2>
          <p className="text-xs text-muted-foreground">
            Execute site checklists, record witness sign-offs, and escalate
            failed checkpoints into tracked punch items.
          </p>
        </div>
        <Button
          size="sm"
          className="h-8 gap-1.5 text-xs"
          onClick={() => setIsScheduleOpen(true)}
        >
          <Plus className="size-3.5" />
          Schedule Inspection
        </Button>
      </div>

      {inspections.length === 0 ? (
        <div className="rounded-md border border-border bg-card px-6 py-10 text-center">
          <p className="text-sm font-semibold text-foreground">
            No inspections recorded
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Schedule site quality inspections using standardized engineering
            checklists.
          </p>
          <Button
            size="sm"
            className="mt-4 h-8 text-xs"
            onClick={() => setIsScheduleOpen(true)}
          >
            <Plus className="mr-1.5 size-3.5" />
            Schedule Inspection
          </Button>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {inspections.map((ins) => {
            const badge = inspectionStatusBadges[ins.status] ?? {
              label: ins.status,
              tone: 'neutral' as SemanticTone,
            };
            const hasFailed =
              ins.status === 'failed_with_punch_items' ||
              ins.status === 'rejected' ||
              (ins.results ?? []).some((r) => r.status === 'fail');
            const needsExecution =
              ins.status === 'scheduled' || ins.status === 'in_progress';

            return (
              <Card key={ins.id} className="flex flex-col justify-between">
                <CardHeader className="pb-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-mono text-xs font-semibold text-primary tabular-nums">
                        {ins.inspectionNumber}
                      </p>
                      <CardTitle className="mt-0.5 text-sm font-semibold">
                        {ins.title}
                      </CardTitle>
                    </div>
                    <div className="flex flex-col items-end gap-1">
                      <Badge
                        variant="outline"
                        className={cn(
                          'rounded-md px-2 py-0.5 text-xs font-medium',
                          SEMANTIC_BADGE_CLASSES[badge.tone],
                        )}
                      >
                        {badge.label}
                      </Badge>
                      {(ins.executorOutcome || ins.reviewerDecision) && (
                        <span className="text-xs text-muted-foreground">
                          Exec: {ins.executorOutcome ?? '-'} · Rev:{' '}
                          {ins.reviewerDecision ?? 'pending'}
                        </span>
                      )}
                    </div>
                  </div>
                  <CardDescription className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1 text-xs">
                    <span className="flex items-center gap-1 font-mono tabular-nums">
                      <CalendarDays className="size-3" />
                      {ins.inspectionDate}
                    </span>
                    <span className="flex items-center gap-1">
                      <User className="size-3" />
                      {ins.inspectorName ?? 'Inspector'}
                    </span>
                    {ins.witnessName && <span>Witness: {ins.witnessName}</span>}
                  </CardDescription>
                </CardHeader>

                <CardContent className="space-y-3">
                  <div className="rounded-md border bg-muted/40 p-2.5 text-xs">
                    <p className="font-medium text-foreground">
                      Category:{' '}
                      <span className="capitalize">
                        {ins.category.replaceAll('_', ' ')}
                      </span>
                    </p>
                    {ins.summaryRemarks && (
                      <p className="mt-1 text-muted-foreground">
                        {ins.summaryRemarks}
                      </p>
                    )}
                    {ins.results && ins.results.length > 0 && (
                      <div className="mt-2 flex items-center gap-3 border-t border-border pt-2 font-mono text-xs tabular-nums text-muted-foreground">
                        <span>Items: {ins.results.length}</span>
                        <span className="font-medium text-emerald-600 dark:text-emerald-400">
                          Pass:{' '}
                          {ins.results.filter((r) => r.status === 'pass').length}
                        </span>
                        {ins.results.some((r) => r.status === 'fail') && (
                          <span className="font-medium text-rose-600 dark:text-rose-400">
                            Fail:{' '}
                            {
                              ins.results.filter((r) => r.status === 'fail')
                                .length
                            }
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                    {hasFailed && (
                      <Button
                        variant="destructive"
                        size="sm"
                        className="h-8 text-xs"
                        onClick={() => {
                          const failedTitles = (ins.results ?? [])
                            .filter((r) => r.status === 'fail')
                            .map((r) => r.title)
                            .join(', ');
                          setPunchSourceInspection(ins);
                          setPunchTitle(
                            `Rectify ${ins.inspectionNumber}: ${ins.title}`,
                          );
                          setPunchLocation(ins.category.replaceAll('_', ' '));
                          setPunchDescription(
                            failedTitles
                              ? `Failed checklist items: ${failedTitles}. ${ins.summaryRemarks ?? ''}`
                              : ins.summaryRemarks ||
                                  `Snag raised from failed inspection ${ins.inspectionNumber}.`,
                          );
                          setPunchSeverity('major');
                        }}
                      >
                        <AlertTriangle className="mr-1 size-3.5" />
                        Log Punch Item
                      </Button>
                    )}
                    <Button
                      variant={needsExecution && !hasFailed ? 'default' : 'outline'}
                      size="sm"
                      className="h-8 text-xs"
                      onClick={() => handleOpenExecute(ins)}
                    >
                      {needsExecution ? 'Fill Checklist' : 'Edit Checklist'}
                    </Button>
                    <Button
                      variant={
                        !needsExecution && ins.status !== 'passed' && !hasFailed
                          ? 'default'
                          : 'outline'
                      }
                      size="sm"
                      className="h-8 text-xs"
                      onClick={() => handleOpenReview(ins)}
                    >
                      Sign Off
                    </Button>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* Schedule Sheet */}
      <Sheet open={isScheduleOpen} onOpenChange={setIsScheduleOpen}>
        <SheetContent
          side="right"
          className="flex w-full flex-col gap-0 p-0 sm:max-w-2xl"
        >
          <SheetHeader className="shrink-0 border-b border-border bg-card px-6 py-4 pr-12">
            <SheetTitle className="text-base font-semibold">
              Schedule Inspection
            </SheetTitle>
            <SheetDescription className="text-xs">
              Assign category and checklist template for site verification.
            </SheetDescription>
          </SheetHeader>

          <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Category</Label>
              <Select
                value={scheduleCategory}
                onValueChange={(val) =>
                  setScheduleCategory(val as ChecklistCategory)
                }
              >
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="hydrant_piping" className="text-xs">
                    Hydrant Piping
                  </SelectItem>
                  <SelectItem value="fire_alarm" className="text-xs">
                    Fire Alarm & Detection
                  </SelectItem>
                  <SelectItem value="sprinkler_system" className="text-xs">
                    Sprinkler System
                  </SelectItem>
                  <SelectItem value="fire_pump" className="text-xs">
                    Fire Pump House
                  </SelectItem>
                  <SelectItem value="extinguishers" className="text-xs">
                    Fire Extinguishers
                  </SelectItem>
                  <SelectItem value="general" className="text-xs">
                    General Site Safety
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">
                Checklist Template
              </Label>
              <SearchableSelect
                value={scheduleTemplateId}
                onValueChange={setScheduleTemplateId}
                placeholder="Select template (optional)"
                searchPlaceholder="Search checklist template..."
                options={[
                  {
                    value: 'none',
                    label: 'No template (Manual checklist)',
                  },
                  ...(templatesQuery.data ?? []).map((tpl) => ({
                    value: tpl.id,
                    label: `${tpl.code} - ${tpl.title}`,
                  })),
                ]}
                triggerClassName="h-9 text-xs"
              />
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Inspection Title</Label>
              <Input
                className="h-9 text-sm"
                placeholder="e.g. 5th Floor Hydrant Riser Pressure & Joint Check"
                value={scheduleTitle}
                onChange={(e) => setScheduleTitle(e.target.value)}
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Scheduled Date</Label>
                <Input
                  type="date"
                  className="h-9 font-mono text-xs tabular-nums"
                  value={scheduleDate}
                  onChange={(e) => setScheduleDate(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">
                  Witness Name (Optional)
                </Label>
                <Input
                  className="h-9 text-sm"
                  placeholder="Client / Safety Officer"
                  value={scheduleWitness}
                  onChange={(e) => setScheduleWitness(e.target.value)}
                />
              </div>
              <ProjectLocationPicker
                projectId={projectId}
                structureId={projectStructureId}
                floorId={projectFloorId}
                onChange={(next) => {
                  setProjectStructureId(next.projectStructureId);
                  setProjectFloorId(next.projectFloorId);
                }}
              />
            </div>
          </div>

          <SheetFooter className="shrink-0 flex-row justify-end gap-2 border-t border-border bg-card px-6 py-3">
            <Button
              variant="outline"
              size="sm"
              className="h-9 text-xs"
              onClick={() => setIsScheduleOpen(false)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              className="h-9 text-xs"
              disabled={!scheduleTitle.trim() || scheduleMutation.isPending}
              onClick={() => {
                scheduleMutation.mutate({
                  category: scheduleCategory,
                  title: scheduleTitle.trim(),
                  inspectionDate: scheduleDate,
                  templateId:
                    scheduleTemplateId === 'none' ? null : scheduleTemplateId,
                  witnessName: scheduleWitness.trim() || null,
                  projectStructureId,
                  projectFloorId,
                });
              }}
            >
              {scheduleMutation.isPending && (
                <Loader2 className="mr-1.5 size-3.5 animate-spin" />
              )}
              {scheduleMutation.isPending ? 'Scheduling...' : 'Schedule'}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      {/* Execute Inspection Checklist Sheet */}
      <Sheet
        open={Boolean(executingInspection)}
        onOpenChange={(open) => !open && setExecutingInspection(null)}
      >
        <SheetContent
          side="right"
          className="flex w-full flex-col gap-0 p-0 sm:max-w-2xl"
        >
          <SheetHeader className="shrink-0 border-b bg-card px-6 py-4 pr-12">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono text-xs font-semibold text-primary tabular-nums">
                {executingInspection?.inspectionNumber}
              </span>
              <Badge
                variant="outline"
                className={cn(
                  'rounded-md font-mono text-xs tabular-nums',
                  failCount > 0
                    ? SEMANTIC_BADGE_CLASSES.danger
                    : SEMANTIC_BADGE_CLASSES.success,
                )}
              >
                {checkedCount}/{totalChecklist} · {passCount} Pass · {failCount}{' '}
                Fail
              </Badge>
            </div>
            <SheetTitle className="text-base font-semibold">
              Execute Inspection Checklist
            </SheetTitle>
            <SheetDescription className="text-xs">
              {executingInspection?.title}
            </SheetDescription>
          </SheetHeader>

          <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
            <div className="space-y-3">
              <Label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Checklist Items
              </Label>
              {checklistResults.map((item, index) => (
                <div
                  key={item.itemKey}
                  className="space-y-2.5 rounded-lg border p-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-medium sm:text-sm">
                      {item.title}
                    </span>
                    <div className="flex items-center gap-1">
                      <Button
                        type="button"
                        size="sm"
                        variant={item.status === 'pass' ? 'default' : 'outline'}
                        className="h-7 text-xs"
                        onClick={() => {
                          const next = [...checklistResults];
                          next[index]!.status = 'pass';
                          setChecklistResults(next);
                        }}
                      >
                        Pass
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant={
                          item.status === 'fail' ? 'destructive' : 'outline'
                        }
                        className="h-7 text-xs"
                        onClick={() => {
                          const next = [...checklistResults];
                          next[index]!.status = 'fail';
                          setChecklistResults(next);
                        }}
                      >
                        Fail
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant={
                          item.status === 'na' ? 'secondary' : 'outline'
                        }
                        className="h-7 text-xs"
                        onClick={() => {
                          const next = [...checklistResults];
                          next[index]!.status = 'na';
                          setChecklistResults(next);
                        }}
                      >
                        N/A
                      </Button>
                    </div>
                  </div>
                  <Input
                    placeholder="Remarks or observation notes..."
                    value={item.remarks}
                    onChange={(e) => {
                      const next = [...checklistResults];
                      next[index]!.remarks = e.target.value;
                      setChecklistResults(next);
                    }}
                    className="h-8 text-xs"
                  />
                </div>
              ))}
            </div>

            <Separator />

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Overall Status</Label>
              <Select
                value={executeStatus}
                onValueChange={(val) =>
                  setExecuteStatus(val as typeof executeStatus)
                }
              >
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="passed" className="text-xs">
                    Passed
                  </SelectItem>
                  <SelectItem
                    value="failed_with_punch_items"
                    className="text-xs"
                  >
                    Failed with Punch Items
                  </SelectItem>
                  <SelectItem value="in_progress" className="text-xs">
                    In Progress
                  </SelectItem>
                  <SelectItem value="rejected" className="text-xs">
                    Rejected
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Summary Remarks</Label>
              <Textarea
                rows={3}
                className="text-sm"
                placeholder="Overall inspection findings and conclusions..."
                value={executeSummaryRemarks}
                onChange={(e) => setExecuteSummaryRemarks(e.target.value)}
              />
            </div>
          </div>

          <SheetFooter className="shrink-0 flex-row justify-end gap-2 border-t bg-card px-6 py-3">
            <Button
              variant="outline"
              size="sm"
              className="h-9 text-xs"
              onClick={() => setExecutingInspection(null)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              className="h-9 text-xs"
              disabled={executeMutation.isPending}
              onClick={() => {
                if (!executingInspection) return;
                executeMutation.mutate({
                  inspectionId: executingInspection.id,
                  data: {
                    results: checklistResults.map((r) => ({
                      itemKey: r.itemKey,
                      title: r.title,
                      status: r.status,
                      remarks: r.remarks || null,
                    })),
                    summaryRemarks: executeSummaryRemarks || null,
                    status: executeStatus,
                  },
                });
              }}
            >
              {executeMutation.isPending && (
                <Loader2 className="mr-1.5 size-3.5 animate-spin" />
              )}
              {executeMutation.isPending ? 'Saving...' : 'Save Results'}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      {/* Review Dialog */}
      <Dialog
        open={Boolean(reviewingInspection)}
        onOpenChange={(open) => !open && setReviewingInspection(null)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base font-semibold">
              Review & Sign Off Inspection
            </DialogTitle>
            <DialogDescription className="font-mono text-xs">
              Independent verification for{' '}
              {reviewingInspection?.inspectionNumber}.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Sign-off Status</Label>
              <Select
                value={reviewStatus}
                onValueChange={(val) =>
                  setReviewStatus(val as typeof reviewStatus)
                }
              >
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="passed" className="text-xs">
                    Passed & Approved
                  </SelectItem>
                  <SelectItem
                    value="failed_with_punch_items"
                    className="text-xs"
                  >
                    Failed (Punch Items Mandatory)
                  </SelectItem>
                  <SelectItem value="rejected" className="text-xs">
                    Rejected
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Review Remarks</Label>
              <Textarea
                rows={3}
                className="text-sm"
                placeholder="Sign-off notes..."
                value={reviewRemarks}
                onChange={(e) => setReviewRemarks(e.target.value)}
              />
            </div>
          </div>

          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              className="h-9 text-xs"
              onClick={() => setReviewingInspection(null)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              className="h-9 text-xs"
              disabled={reviewMutation.isPending}
              onClick={() => {
                if (!reviewingInspection) return;
                reviewMutation.mutate({
                  inspectionId: reviewingInspection.id,
                  data: {
                    status: reviewStatus,
                    summaryRemarks: reviewRemarks || null,
                  },
                });
              }}
            >
              {reviewMutation.isPending && (
                <Loader2 className="mr-1.5 size-3.5 animate-spin" />
              )}
              {reviewMutation.isPending ? 'Signing Off...' : 'Confirm Sign Off'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Log Punch Item from Failed Inspection Sheet */}
      <Sheet
        open={Boolean(punchSourceInspection)}
        onOpenChange={(open) => !open && setPunchSourceInspection(null)}
      >
        <SheetContent
          side="right"
          className="flex w-full flex-col gap-0 p-0 sm:max-w-lg"
        >
          <SheetHeader className="shrink-0 border-b border-border bg-card px-6 py-4 pr-12">
            <SheetTitle className="text-base font-semibold">
              Log Punch Item from Failed Inspection
            </SheetTitle>
            <SheetDescription className="text-xs">
              Link a tracked snag directly to{' '}
              <span className="font-mono">
                {punchSourceInspection?.inspectionNumber}
              </span>
              . Closing critical/major snags will require a passed re-inspection.
            </SheetDescription>
          </SheetHeader>
          <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Snag Title *</Label>
              <Input
                className="h-9 text-sm"
                value={punchTitle}
                onChange={(e) => setPunchTitle(e.target.value)}
              />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Location *</Label>
                <Input
                  className="h-9 text-sm"
                  value={punchLocation}
                  onChange={(e) => setPunchLocation(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Severity *</Label>
                <Select
                  value={punchSeverity}
                  onValueChange={(val) =>
                    setPunchSeverity(val as typeof punchSeverity)
                  }
                >
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="critical" className="text-xs">
                      Critical
                    </SelectItem>
                    <SelectItem value="major" className="text-xs">
                      Major
                    </SelectItem>
                    <SelectItem value="minor" className="text-xs">
                      Minor
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Description *</Label>
              <Textarea
                rows={3}
                className="text-sm"
                value={punchDescription}
                onChange={(e) => setPunchDescription(e.target.value)}
              />
            </div>
          </div>
          <SheetFooter className="shrink-0 flex-row justify-end gap-2 border-t border-border bg-card px-6 py-3">
            <Button
              variant="outline"
              size="sm"
              className="h-9 text-xs"
              onClick={() => setPunchSourceInspection(null)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              className="h-9 text-xs"
              disabled={
                !punchTitle.trim() ||
                !punchLocation.trim() ||
                !punchDescription.trim() ||
                createPunchMutation.isPending
              }
              onClick={() => {
                if (!punchSourceInspection) return;
                createPunchMutation.mutate({
                  sourceInspectionId: punchSourceInspection.id,
                  title: punchTitle.trim(),
                  description: punchDescription.trim(),
                  location: punchLocation.trim(),
                  severity: punchSeverity,
                });
              }}
            >
              {createPunchMutation.isPending && (
                <Loader2 className="mr-1.5 size-3.5 animate-spin" />
              )}
              {createPunchMutation.isPending
                ? 'Creating...'
                : 'Create Linked Punch Item'}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </div>
  );
}
